use serde::Serialize;
use serde_json::{json, Value};
use std::{
    cmp::Ordering,
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use sysinfo::{Disks, Networks, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
use tauri_plugin_opener::OpenerExt;

const MAX_APP_SCAN_DEPTH: usize = 6;

fn macos_app_roots(home: Option<&Path>) -> Vec<PathBuf> {
    let mut roots = vec![
        PathBuf::from("/Applications"),
        PathBuf::from("/System/Applications"),
    ];
    if let Some(home_dir) = home {
        roots.push(home_dir.join("Applications"));
    }
    roots.push(PathBuf::from("/System/Library/CoreServices/Applications"));
    roots
}

fn app_dedup_key(path: &Path) -> String {
    let resolved = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let raw = resolved.to_string_lossy();
    if cfg!(windows) || cfg!(target_os = "macos") {
        raw.to_ascii_lowercase()
    } else {
        raw.into_owned()
    }
}

fn scan_app_dir(
    dir: &Path,
    depth: usize,
    seen: &mut HashSet<String>,
    apps: &mut Vec<(String, String)>,
) {
    if depth >= MAX_APP_SCAN_DEPTH {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let file_name = entry.file_name();
        if file_name.to_string_lossy().starts_with('.') {
            continue;
        }
        let p = entry.path();
        let ext = p
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if matches!(ext.as_str(), "lnk" | "app" | "appref-ms") {
            let name = p
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .trim()
                .to_string();
            if !name.is_empty()
                && !name.to_ascii_lowercase().contains("uninstall")
                && seen.insert(app_dedup_key(&p))
            {
                apps.push((name, p.display().to_string()));
            }
            // Never descend into macOS .app bundles.
            continue;
        }
        if entry.file_type().map(|ft| ft.is_dir()).unwrap_or(false) {
            scan_app_dir(&p, depth + 1, seen, apps);
        }
    }
}

fn scan_installed_apps_in_roots(roots: &[PathBuf]) -> Vec<(String, String)> {
    let mut apps = Vec::new();
    let mut seen = HashSet::new();
    for root in roots {
        if root.is_dir() {
            scan_app_dir(root, 0, &mut seen, &mut apps);
        }
    }
    apps.sort_by(|a, b| {
        a.0.to_ascii_lowercase()
            .cmp(&b.0.to_ascii_lowercase())
            .then_with(|| a.1.cmp(&b.1))
    });
    apps
}

#[tauri::command]
pub fn launch_app(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    path: String,
) -> Result<(), String> {
    crate::require_main_or_pill_panel(&window)?;
    if !crate::app_icons::is_allowed_app_path(Path::new(&path)) {
        return Err("Choose an existing local application or shortcut.".into());
    }
    app.opener()
        .open_path(path, None::<String>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn installed_apps(window: tauri::WebviewWindow) -> Result<Vec<(String, String)>, String> {
    crate::require_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(|| {
        let mut roots = Vec::new();
        if cfg!(windows) {
            for key in ["ProgramData", "APPDATA"] {
                if let Some(root) = std::env::var_os(key) {
                    roots.push(Path::new(&root).join(r"Microsoft\Windows\Start Menu\Programs"));
                }
            }
        }
        if cfg!(target_os = "macos") {
            let home = std::env::var_os("HOME").map(PathBuf::from);
            roots.extend(macos_app_roots(home.as_deref()));
        }
        scan_installed_apps_in_roots(&roots)
    })
    .await
    .map_err(|_| "Failed to scan installed applications".to_string())
}

#[derive(Debug, Clone, Default)]
struct GpuSample {
    total: Option<f64>,
    by_pid: HashMap<u32, f64>,
    per_process_available: bool,
    warming_up: bool,
    note: Option<String>,
}

#[cfg(any(windows, test))]
fn parse_windows_gpu_instance(name: &str) -> Option<(u32, &str)> {
    // Format: pid_<PID>_luid_<adapter_luid>_phys_<phys>_eng_<eng>_engtype_<type>
    let after_pid = name.strip_prefix("pid_")?;
    let (pid_str, engine) = after_pid.split_once("_luid_")?;
    let pid = pid_str.parse::<u32>().ok()?;
    if pid == 0 || engine.is_empty() {
        return None;
    }
    Some((pid, engine))
}

#[cfg(any(windows, test))]
fn compute_windows_gpu_by_pid(pid_engines: &HashMap<(u32, String), f64>) -> HashMap<u32, f64> {
    let mut by_pid = HashMap::new();
    for (&(pid, _), &val) in pid_engines {
        if !val.is_finite() || val < 0.0 {
            continue;
        }
        let clamped = val.clamp(0.0, 100.0);
        by_pid
            .entry(pid)
            .and_modify(|cur: &mut f64| {
                if clamped > *cur {
                    *cur = clamped;
                }
            })
            .or_insert(clamped);
    }
    by_pid
}

#[cfg(any(target_os = "macos", test))]
fn parse_number_after_key(text: &str, key: &str) -> Option<f64> {
    let idx = text.find(key)?;
    let rest = text[idx + key.len()..].trim_start();
    let rest = rest
        .strip_prefix('=')
        .or_else(|| rest.strip_prefix(':'))?
        .trim_start();
    let end = rest
        .find(|c: char| !(c.is_ascii_digit() || c == '.'))
        .unwrap_or(rest.len());
    if end == 0 {
        return None;
    }
    let val = rest[..end].parse::<f64>().ok()?;
    val.is_finite().then_some(val)
}

#[cfg(any(target_os = "macos", test))]
fn parse_macos_ioreg_gpu_total(output: &str) -> Option<f64> {
    let mut primary_max: Option<f64> = None;
    let mut fallback_max: Option<f64> = None;
    for line in output.lines() {
        if !line.contains("PerformanceStatistics")
            && !line.contains("Device Utilization %")
            && !line.contains("GPU Activity(%)")
            && !line.contains("Renderer Utilization %")
            && !line.contains("Tiler Utilization %")
        {
            continue;
        }
        for key in ["\"Device Utilization %\"", "\"GPU Activity(%)\""] {
            if let Some(v) = parse_number_after_key(line, key) {
                let c = v.clamp(0.0, 100.0);
                primary_max = Some(primary_max.map_or(c, |m| m.max(c)));
            }
        }
        for key in ["\"Renderer Utilization %\"", "\"Tiler Utilization %\""] {
            if let Some(v) = parse_number_after_key(line, key) {
                let c = v.clamp(0.0, 100.0);
                fallback_max = Some(fallback_max.map_or(c, |m| m.max(c)));
            }
        }
    }
    primary_max.or(fallback_max)
}

#[cfg(any(target_os = "macos", test))]
fn parse_macos_creator_pid(line: &str) -> Option<u32> {
    let (_, after) = line.split_once("\"IOUserClientCreator\"")?;
    let (_, after_pid) = after.split_once("pid ")?;
    let digits: String = after_pid
        .chars()
        .take_while(|c| c.is_ascii_digit())
        .collect();
    let pid = digits.parse::<u32>().ok()?;
    (pid > 0).then_some(pid)
}

#[cfg(any(target_os = "macos", test))]
fn parse_macos_accumulated_gpu_times_ns(line: &str) -> (u64, bool) {
    let marker = "\"accumulatedGPUTime\"";
    let mut rest = line;
    let mut total = 0u64;
    let mut found = false;
    while let Some(idx) = rest.find(marker) {
        rest = &rest[idx + marker.len()..];
        let after_eq = match rest.trim_start().strip_prefix('=') {
            Some(s) => s.trim_start(),
            None => continue,
        };
        let digits: String = after_eq
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .collect();
        if let Ok(ns) = digits.parse::<u64>() {
            total = total.saturating_add(ns);
            found = true;
        }
    }
    (total, found)
}

#[cfg(any(target_os = "macos", test))]
fn parse_macos_ioreg_gpu_times(output: &str) -> (HashMap<u32, u64>, bool) {
    let mut times: HashMap<u32, u64> = HashMap::new();
    let mut saw_any_key = false;
    let mut current_pid: Option<u32> = None;
    let mut current_ns: u64 = 0;

    let flush = |pid_opt: &mut Option<u32>, ns: &mut u64, map: &mut HashMap<u32, u64>| {
        if let Some(pid) = pid_opt.take() {
            if *ns > 0 {
                map.entry(pid)
                    .and_modify(|v| *v = v.saturating_add(*ns))
                    .or_insert(*ns);
            }
        }
        *ns = 0;
    };

    for line in output.lines() {
        let trimmed = line.trim_start();
        if trimmed.contains("+-o ") {
            flush(&mut current_pid, &mut current_ns, &mut times);
            continue;
        }
        if let Some(pid) = parse_macos_creator_pid(trimmed) {
            current_pid = Some(pid);
        }
        if trimmed.contains("\"accumulatedGPUTime\"") {
            let (ns, found) = parse_macos_accumulated_gpu_times_ns(trimmed);
            if found {
                saw_any_key = true;
                current_ns = current_ns.saturating_add(ns);
            }
        }
    }
    flush(&mut current_pid, &mut current_ns, &mut times);
    (times, saw_any_key)
}

#[cfg(any(target_os = "macos", test))]
fn compute_macos_gpu_deltas(
    prev: &HashMap<u32, u64>,
    curr: &HashMap<u32, u64>,
    elapsed_secs: f64,
) -> HashMap<u32, f64> {
    let denom = elapsed_secs.max(0.1) * 1_000_000_000.0;
    let mut by_pid = HashMap::new();
    for (&pid, &ns) in curr {
        let Some(&prev_ns) = prev.get(&pid) else {
            continue;
        };
        if ns < prev_ns {
            continue;
        }
        let pct = ((ns - prev_ns) as f64 / denom) * 100.0;
        if pct.is_finite() {
            by_pid.insert(pid, pct.clamp(0.0, 100.0));
        }
    }
    by_pid
}

#[cfg(windows)]
mod gpu {
    use super::{compute_windows_gpu_by_pid, parse_windows_gpu_instance, GpuSample};
    use std::{collections::HashMap, ptr::null_mut};
    use windows_sys::Win32::System::Performance::*;

    pub const SOURCE_NAME: &str = "Windows PDH";

    pub struct Counter {
        query: usize,
        counter: usize,
        buf: Vec<u64>,
        engines: HashMap<String, f64>,
        pid_engines: HashMap<(u32, String), f64>,
        has_collected: bool,
    }
    impl Counter {
        pub fn new() -> Option<Self> {
            let (mut query, mut counter) = (null_mut(), null_mut());
            let path: Vec<u16> = r"\GPU Engine(*)\Utilization Percentage"
                .encode_utf16()
                .chain([0])
                .collect();
            // PDH owns both handles, which are used only under the sampler lock.
            unsafe {
                if PdhOpenQueryW(std::ptr::null(), 0, &mut query) != 0 {
                    return None;
                }
                if PdhAddEnglishCounterW(query, path.as_ptr(), 0, &mut counter) != 0 {
                    PdhCloseQuery(query);
                    return None;
                }
            }
            Some(Self {
                query: query as usize,
                counter: counter as usize,
                buf: Vec::new(),
                engines: HashMap::new(),
                pid_engines: HashMap::new(),
                has_collected: false,
            })
        }
        pub fn sample(&mut self, include_processes: bool) -> GpuSample {
            self.engines.clear();
            self.pid_engines.clear();
            let collected_ok = unsafe {
                if PdhCollectQueryData(self.query as _) != 0 {
                    return GpuSample {
                        note: Some("Windows GPU performance counters failed to collect.".into()),
                        ..Default::default()
                    };
                }
                let (mut bytes, mut count) = (0, 0);
                let handle = self.counter as _;
                let first_status = PdhGetFormattedCounterArrayW(
                    handle,
                    PDH_FMT_DOUBLE,
                    &mut bytes,
                    &mut count,
                    null_mut(),
                );
                if first_status != PDH_MORE_DATA || bytes == 0 {
                    if !self.has_collected {
                        self.has_collected = true;
                        return GpuSample {
                            per_process_available: true,
                            warming_up: true,
                            note: Some("Initializing Windows GPU counters…".into()),
                            ..Default::default()
                        };
                    }
                    return GpuSample {
                        total: Some(0.0),
                        per_process_available: true,
                        ..Default::default()
                    };
                }
                // PDH stores aligned items followed by UTF-16 instance names in the same buffer.
                // Using Vec<u64> preserves 8-byte alignment while keeping Counter Send.
                let words = (bytes as usize).div_ceil(std::mem::size_of::<u64>());
                if self.buf.len() < words {
                    self.buf.resize(words, 0);
                }
                let items_ptr = self.buf.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
                if PdhGetFormattedCounterArrayW(
                    handle,
                    PDH_FMT_DOUBLE,
                    &mut bytes,
                    &mut count,
                    items_ptr,
                ) != 0
                {
                    return GpuSample {
                        note: Some("Windows GPU performance counters returned no data.".into()),
                        ..Default::default()
                    };
                }
                let buf_start = self.buf.as_ptr() as usize;
                let buf_bytes = words * std::mem::size_of::<u64>();
                let buf_end = buf_start + buf_bytes;
                let max_items = buf_bytes / std::mem::size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>();
                let items = std::slice::from_raw_parts(items_ptr, (count as usize).min(max_items));
                let mut valid_items = 0usize;
                for item in items {
                    if item.FmtValue.CStatus > 1 || item.szName.is_null() {
                        continue;
                    }
                    let name_addr = item.szName as usize;
                    if name_addr < buf_start || name_addr >= buf_end {
                        continue;
                    }
                    let max_u16 = (buf_end - name_addr) / std::mem::size_of::<u16>();
                    let mut n = 0;
                    while n < max_u16 && *item.szName.add(n) != 0 {
                        n += 1;
                    }
                    let name = String::from_utf16_lossy(std::slice::from_raw_parts(item.szName, n));
                    let val = item.FmtValue.Anonymous.doubleValue;
                    if !val.is_finite() || val < 0.0 {
                        continue;
                    }
                    valid_items += 1;
                    let engine = name.split_once("_luid_").map_or(&*name, |(_, id)| id);
                    if let Some(entry) = self.engines.get_mut(engine) {
                        *entry += val;
                    } else {
                        self.engines.insert(engine.to_owned(), val);
                    }
                    if include_processes {
                        if let Some((pid, pid_engine)) = parse_windows_gpu_instance(&name) {
                            let key = (pid, pid_engine.to_owned());
                            if let Some(entry) = self.pid_engines.get_mut(&key) {
                                *entry += val;
                            } else {
                                self.pid_engines.insert(key, val);
                            }
                        }
                    }
                }
                valid_items > 0
            };

            let was_first = !self.has_collected;
            self.has_collected = true;
            let total = self
                .engines
                .values()
                .copied()
                .reduce(f64::max)
                .filter(|x| x.is_finite())
                .map(|x| x.clamp(0.0, 100.0));
            let by_pid = if include_processes && collected_ok {
                compute_windows_gpu_by_pid(&self.pid_engines)
            } else {
                HashMap::new()
            };
            GpuSample {
                total,
                by_pid,
                per_process_available: true,
                warming_up: was_first && !collected_ok,
                note: None,
            }
        }
    }
    impl Drop for Counter {
        fn drop(&mut self) {
            unsafe {
                PdhCloseQuery(self.query as _);
            }
        }
    }
}

#[cfg(target_os = "macos")]
mod gpu {
    use super::{
        compute_macos_gpu_deltas, parse_macos_ioreg_gpu_times, parse_macos_ioreg_gpu_total,
        GpuSample,
    };
    use std::{collections::HashMap, process::Command, time::Instant};

    pub const SOURCE_NAME: &str = "macOS IOAccelerator";

    pub struct Counter {
        prev_times: Option<(Instant, HashMap<u32, u64>)>,
    }

    impl Counter {
        pub fn new() -> Option<Self> {
            Some(Self { prev_times: None })
        }

        fn run_ioreg(depth: &str) -> Option<String> {
            let output = Command::new("/usr/sbin/ioreg")
                .args(["-r", "-d", depth, "-w", "0", "-c", "IOAccelerator"])
                .output()
                .ok()?;
            if !output.status.success() {
                return None;
            }
            Some(String::from_utf8_lossy(&output.stdout).into_owned())
        }

        pub fn sample(&mut self, include_processes: bool) -> GpuSample {
            let depth = if include_processes { "2" } else { "1" };
            let Some(stdout) = Self::run_ioreg(depth) else {
                return GpuSample {
                    note: Some("macOS IOAccelerator telemetry is unavailable.".into()),
                    ..Default::default()
                };
            };
            let total = parse_macos_ioreg_gpu_total(&stdout);
            if !include_processes {
                return GpuSample {
                    total,
                    ..Default::default()
                };
            }
            let (curr_times, saw_gpu_time) = parse_macos_ioreg_gpu_times(&stdout);
            if !saw_gpu_time {
                return GpuSample {
                    total,
                    per_process_available: false,
                    note: Some(
                        "Per-app GPU utilization is not exposed by this Mac's IOAccelerator driver."
                            .into(),
                    ),
                    ..Default::default()
                };
            }
            let now = Instant::now();
            if let Some((prev_at, ref prev_map)) = self.prev_times {
                let elapsed = now.duration_since(prev_at).as_secs_f64();
                let by_pid = compute_macos_gpu_deltas(prev_map, &curr_times, elapsed);
                self.prev_times = Some((now, curr_times));
                GpuSample {
                    total,
                    by_pid,
                    per_process_available: true,
                    warming_up: false,
                    note: None,
                }
            } else {
                self.prev_times = Some((now, curr_times));
                GpuSample {
                    total,
                    per_process_available: true,
                    warming_up: true,
                    note: Some("Measuring GPU time delta…".into()),
                    ..Default::default()
                }
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessEntry {
    pub pid: u32,
    pub name: String,
    pub raw_name: String,
    pub process_count: u32,
    pub cpu: f64,
    pub memory: u64,
    pub memory_percent: f64,
    pub gpu: Option<f64>,
    pub run_time: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessSnapshot {
    pub timestamp: u64,
    pub os: &'static str,
    pub total_memory: u64,
    pub used_memory: u64,
    pub available_memory: u64,
    pub swap_used: u64,
    pub swap_total: u64,
    pub cores: usize,
    pub process_count: usize,
    pub cpu_usage: f64,
    pub gpu_usage: Option<f64>,
    pub gpu_source: &'static str,
    pub gpu_per_process_available: bool,
    pub gpu_per_process_note: Option<String>,
    pub warming_up: bool,
    pub top_memory: Vec<ProcessEntry>,
    pub top_cpu: Vec<ProcessEntry>,
    pub top_gpu: Vec<ProcessEntry>,
    pub top_memory_processes: Vec<ProcessEntry>,
    pub top_cpu_processes: Vec<ProcessEntry>,
    pub top_gpu_processes: Vec<ProcessEntry>,
}

const TOP_PROCESS_LIMIT: usize = 5;

fn current_os_name() -> &'static str {
    if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "linux") {
        "linux"
    } else {
        "other"
    }
}

fn gpu_source_name() -> &'static str {
    #[cfg(windows)]
    {
        gpu::SOURCE_NAME
    }
    #[cfg(target_os = "macos")]
    {
        gpu::SOURCE_NAME
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        "Unavailable"
    }
}

fn is_idle_process(pid: u32, raw_name: &str) -> bool {
    if pid == 0 {
        return true;
    }
    let lower = raw_name.trim().to_ascii_lowercase();
    lower == "system idle process" || lower == "idle"
}

fn extract_macos_app_name_from_exe(exe: &Path) -> Option<String> {
    let raw = exe.to_string_lossy();
    let normalized = raw.replace('\\', "/");
    // Find the outermost `.app/Contents/` so helper bundles group under their parent app.
    let idx = normalized.find(".app/Contents/")?;
    let prefix = &normalized[..idx];
    let stem = prefix.rsplit('/').next().unwrap_or(prefix).trim();
    if stem.is_empty() {
        None
    } else {
        Some(stem.to_string())
    }
}

pub(crate) fn app_display_name(raw_name: &str, exe: Option<&Path>) -> String {
    if let Some(path) = exe {
        if let Some(app_name) = extract_macos_app_name_from_exe(path) {
            return app_name;
        }
    }
    let trimmed = raw_name.trim();
    if trimmed.len() > 4 && trimmed[trimmed.len() - 4..].eq_ignore_ascii_case(".exe") {
        return trimmed[..trimmed.len() - 4].to_string();
    }
    trimmed.to_string()
}

fn cmp_f64_desc(a: f64, b: f64) -> Ordering {
    b.partial_cmp(&a).unwrap_or(Ordering::Equal)
}

fn take_top_by<F>(items: &[ProcessEntry], limit: usize, cmp_fn: F) -> Vec<ProcessEntry>
where
    F: Fn(&ProcessEntry, &ProcessEntry) -> Ordering,
{
    if limit == 0 || items.is_empty() {
        return Vec::new();
    }
    let ord = |a: &ProcessEntry, b: &ProcessEntry| {
        cmp_fn(a, b)
            .then_with(|| {
                a.name
                    .to_ascii_lowercase()
                    .cmp(&b.name.to_ascii_lowercase())
            })
            .then_with(|| a.pid.cmp(&b.pid))
    };
    let mut ranked = items.to_vec();
    if ranked.len() > limit {
        ranked.select_nth_unstable_by(limit, ord);
        ranked.truncate(limit);
    }
    ranked.sort_by(ord);
    ranked
}

fn group_processes_by_app(raw: &[ProcessEntry], total_memory: u64) -> Vec<ProcessEntry> {
    let mut groups: HashMap<String, ProcessEntry> = HashMap::new();
    for entry in raw {
        let key = entry.name.to_ascii_lowercase();
        if let Some(acc) = groups.get_mut(&key) {
            let promote = entry.memory > acc.memory
                || (entry.memory == acc.memory && entry.cpu > acc.cpu)
                || (entry.memory == acc.memory && entry.cpu == acc.cpu && entry.pid < acc.pid);
            if promote {
                acc.pid = entry.pid;
                acc.name = entry.name.clone();
                acc.raw_name = entry.raw_name.clone();
            }
            acc.process_count = acc.process_count.saturating_add(entry.process_count);
            acc.cpu = (acc.cpu + entry.cpu).clamp(0.0, 100.0);
            acc.memory = acc.memory.saturating_add(entry.memory);
            acc.memory_percent = if total_memory > 0 {
                (acc.memory as f64 / total_memory as f64 * 100.0).clamp(0.0, 100.0)
            } else {
                0.0
            };
            acc.gpu = match (acc.gpu, entry.gpu) {
                (Some(a), Some(b)) => Some((a + b).clamp(0.0, 100.0)),
                (Some(a), None) => Some(a),
                (None, Some(b)) => Some(b),
                (None, None) => None,
            };
            acc.run_time = acc.run_time.max(entry.run_time);
        } else {
            groups.insert(key, entry.clone());
        }
    }
    groups.into_values().collect()
}

fn rank_top_sections(
    entries: &[ProcessEntry],
    gpu_per_process_available: bool,
) -> (Vec<ProcessEntry>, Vec<ProcessEntry>, Vec<ProcessEntry>) {
    let top_memory = take_top_by(entries, TOP_PROCESS_LIMIT, |a, b| {
        b.memory
            .cmp(&a.memory)
            .then_with(|| cmp_f64_desc(a.cpu, b.cpu))
    });
    let top_cpu = take_top_by(entries, TOP_PROCESS_LIMIT, |a, b| {
        cmp_f64_desc(a.cpu, b.cpu).then_with(|| b.memory.cmp(&a.memory))
    });
    let top_gpu = if gpu_per_process_available {
        let active: Vec<ProcessEntry> = entries
            .iter()
            .filter(|e| e.gpu.is_some_and(|v| v > 0.01))
            .cloned()
            .collect();
        take_top_by(&active, TOP_PROCESS_LIMIT, |a, b| {
            cmp_f64_desc(a.gpu.unwrap_or(0.0), b.gpu.unwrap_or(0.0))
                .then_with(|| cmp_f64_desc(a.cpu, b.cpu))
                .then_with(|| b.memory.cmp(&a.memory))
        })
    } else {
        Vec::new()
    };
    (top_memory, top_cpu, top_gpu)
}

const MIN_SAMPLE_INTERVAL: Duration = Duration::from_millis(900);
const MIN_PROCESS_SAMPLE_INTERVAL: Duration = Duration::from_millis(450);

#[derive(Clone, Default)]
pub struct Monitor {
    stats: Arc<Mutex<Option<Sampler>>>,
    procs: Arc<Mutex<Option<Sampler>>>,
}

impl Monitor {
    pub fn sample_stats(&self) -> Result<Value, String> {
        let mut lock = self.stats.lock().map_err(|_| "Monitor is unavailable")?;
        Ok(lock
            .get_or_insert_with(Sampler::new)
            .sample_cached(MIN_SAMPLE_INTERVAL))
    }

    pub fn sample_processes(&self, force: bool) -> Result<ProcessSnapshot, String> {
        let mut lock = self.procs.lock().map_err(|_| "Monitor is unavailable")?;
        Ok(lock
            .get_or_insert_with(Sampler::new)
            .sample_processes_cached(if force {
                Duration::from_millis(250)
            } else {
                MIN_PROCESS_SAMPLE_INTERVAL
            }))
    }
}

struct Sampler {
    system: System,
    net: Networks,
    disks: Disks,
    last: Option<Instant>,
    last_proc_sample: Option<Instant>,
    cached: Option<(Instant, Value)>,
    cached_processes: Option<(Instant, ProcessSnapshot)>,
    #[cfg(any(windows, target_os = "macos"))]
    gpu: Option<gpu::Counter>,
}
impl Sampler {
    fn new() -> Self {
        Self {
            system: System::new(),
            net: Networks::new_with_refreshed_list(),
            disks: Disks::new_with_refreshed_list(),
            last: None,
            last_proc_sample: None,
            cached: None,
            cached_processes: None,
            #[cfg(any(windows, target_os = "macos"))]
            gpu: gpu::Counter::new(),
        }
    }
    fn sample_cached(&mut self, min_interval: Duration) -> Value {
        if let Some((at, ref val)) = self.cached {
            if at.elapsed() < min_interval {
                return val.clone();
            }
        }
        let val = self.sample();
        self.cached = Some((Instant::now(), val.clone()));
        val
    }
    fn sample_gpu(&mut self, include_processes: bool) -> GpuSample {
        #[cfg(any(windows, target_os = "macos"))]
        {
            if let Some(ref mut counter) = self.gpu {
                return counter.sample(include_processes);
            }
            GpuSample {
                note: Some("GPU telemetry is unavailable on this system.".into()),
                ..Default::default()
            }
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        {
            let _ = include_processes;
            GpuSample {
                note: Some("Per-process GPU telemetry is supported on Windows and macOS.".into()),
                ..Default::default()
            }
        }
    }
    fn sample(&mut self) -> Value {
        self.system.refresh_cpu_usage();
        self.system.refresh_memory();
        self.net.refresh(true);
        let now = Instant::now();
        let (down_rate, up_rate) = if let Some(prev) = self.last.replace(now) {
            let seconds = now.duration_since(prev).as_secs_f64().max(0.1);
            let (mut down, mut up) = (0u64, 0u64);
            for (_, n) in &self.net {
                down = down.saturating_add(n.received());
                up = up.saturating_add(n.transmitted());
            }
            (down as f64 / seconds, up as f64 / seconds)
        } else {
            (0.0, 0.0)
        };
        let mut disks = Vec::new();
        for d in self.disks.list_mut() {
            if d.is_removable() {
                continue;
            }
            d.refresh();
            disks.push(
                json!({"name":d.mount_point(),"total":d.total_space(),"free":d.available_space()}),
            );
        }
        let gpu = self.sample_gpu(false).total;
        json!({"cpu":self.system.global_cpu_usage(),"cores":self.system.cpus().len(),"gpu":gpu,"used":self.system.used_memory(),"total":self.system.total_memory(),"down":down_rate,"up":up_rate,"disks":disks,"uptime":System::uptime()})
    }
    fn sample_processes_cached(&mut self, min_interval: Duration) -> ProcessSnapshot {
        if let Some((at, ref snapshot)) = self.cached_processes {
            if at.elapsed() < min_interval {
                return snapshot.clone();
            }
        }
        let snapshot = self.sample_processes();
        self.cached_processes = Some((Instant::now(), snapshot.clone()));
        snapshot
    }
    fn sample_processes(&mut self) -> ProcessSnapshot {
        self.system.refresh_cpu_usage();
        self.system.refresh_memory();
        self.system.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing()
                .with_memory()
                .with_cpu()
                .with_exe(UpdateKind::OnlyIfNotSet),
        );
        let gpu = self.sample_gpu(true);
        let first_proc_sample = self.last_proc_sample.replace(Instant::now()).is_none();
        let cores = self.system.cpus().len().max(1);
        let total_memory = self.system.total_memory();
        let used_memory = self.system.used_memory();
        let available_memory = self.system.available_memory();
        let swap_used = self.system.used_swap();
        let swap_total = self.system.total_swap();
        let cpu_usage = (self.system.global_cpu_usage() as f64).clamp(0.0, 100.0);

        let mut raw_entries = Vec::with_capacity(self.system.processes().len());
        for (pid, proc_) in self.system.processes() {
            let pid_u32 = pid.as_u32();
            let raw_name = proc_.name().to_string_lossy().into_owned();
            if is_idle_process(pid_u32, &raw_name) {
                continue;
            }
            let display = app_display_name(&raw_name, proc_.exe());
            let memory = proc_.memory();
            let memory_percent = if total_memory > 0 {
                (memory as f64 / total_memory as f64 * 100.0).clamp(0.0, 100.0)
            } else {
                0.0
            };
            let cpu = if first_proc_sample {
                0.0
            } else {
                ((proc_.cpu_usage() as f64) / cores as f64).clamp(0.0, 100.0)
            };
            let gpu_pct = if gpu.per_process_available {
                Some(gpu.by_pid.get(&pid_u32).copied().unwrap_or(0.0))
            } else {
                None
            };
            raw_entries.push(ProcessEntry {
                pid: pid_u32,
                name: display,
                raw_name,
                process_count: 1,
                cpu,
                memory,
                memory_percent,
                gpu: gpu_pct,
                run_time: proc_.run_time(),
            });
        }

        let process_count = raw_entries.len();
        let grouped_entries = group_processes_by_app(&raw_entries, total_memory);
        let (top_memory, top_cpu, top_gpu) =
            rank_top_sections(&grouped_entries, gpu.per_process_available);
        let (top_memory_processes, top_cpu_processes, top_gpu_processes) =
            rank_top_sections(&raw_entries, gpu.per_process_available);

        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        ProcessSnapshot {
            timestamp,
            os: current_os_name(),
            total_memory,
            used_memory,
            available_memory,
            swap_used,
            swap_total,
            cores,
            process_count,
            cpu_usage,
            gpu_usage: gpu.total,
            gpu_source: gpu_source_name(),
            gpu_per_process_available: gpu.per_process_available,
            gpu_per_process_note: gpu.note,
            warming_up: first_proc_sample || gpu.warming_up,
            top_memory,
            top_cpu,
            top_gpu,
            top_memory_processes,
            top_cpu_processes,
            top_gpu_processes,
        }
    }
}

#[tauri::command]
pub async fn machine_stats(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Monitor>,
) -> Result<Value, String> {
    crate::require_main_window(&window)?;
    let monitor = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || monitor.sample_stats())
        .await
        .map_err(|_| "Monitor task failed".to_string())?
}

#[tauri::command]
pub async fn machine_processes(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Monitor>,
    force: Option<bool>,
) -> Result<ProcessSnapshot, String> {
    crate::require_main_window(&window)?;
    let monitor = state.inner().clone();
    let force_refresh = force.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || monitor.sample_processes(force_refresh))
        .await
        .map_err(|_| "Process monitor task failed".to_string())?
}

#[test]
fn live_sample() {
    let mut s = Sampler::new();
    s.sample();
    std::thread::sleep(std::time::Duration::from_millis(350));
    let v = s.sample();
    assert!(v["total"].as_u64().unwrap() > 0);
    assert!(v["cores"].as_u64().unwrap() > 0);
    assert!((0.0..=100.0).contains(&v["cpu"].as_f64().unwrap()));
    println!("{v}");
}

#[test]
fn live_process_sample_returns_top_five_bounded() {
    let mut s = Sampler::new();
    let first = s.sample_processes();
    assert!(first.warming_up);
    std::thread::sleep(std::time::Duration::from_millis(300));
    let second = s.sample_processes();
    assert!(second.process_count > 0);
    assert!(second.top_memory.len() <= TOP_PROCESS_LIMIT);
    assert!(second.top_cpu.len() <= TOP_PROCESS_LIMIT);
    assert!(second.top_memory_processes.len() <= TOP_PROCESS_LIMIT);
    assert!(second.top_cpu_processes.len() <= TOP_PROCESS_LIMIT);
    for w in second.top_memory.windows(2) {
        assert!(w[0].memory >= w[1].memory);
    }
    for w in second.top_cpu.windows(2) {
        assert!(w[0].cpu >= w[1].cpu);
    }
}

#[test]
fn windows_pdh_gpu_instance_parses_pid_and_engine() {
    assert_eq!(
        parse_windows_gpu_instance("pid_4820_luid_0x00000000_0x0000abcd_phys_0_eng_0_engtype_3D"),
        Some((4820, "0x00000000_0x0000abcd_phys_0_eng_0_engtype_3D"))
    );
    assert_eq!(parse_windows_gpu_instance("pid_0_luid_0x0_phys_0"), None);
    assert_eq!(parse_windows_gpu_instance("invalid"), None);

    let mut pid_engines = HashMap::new();
    pid_engines.insert((100, "eng_3D".to_string()), 42.5);
    pid_engines.insert((100, "eng_Copy".to_string()), 12.0);
    pid_engines.insert((200, "eng_VideoDecode".to_string()), 130.0);
    let by_pid = compute_windows_gpu_by_pid(&pid_engines);
    assert_eq!(by_pid.get(&100), Some(&42.5));
    assert_eq!(by_pid.get(&200), Some(&100.0));
}

#[test]
fn macos_ioreg_gpu_total_and_per_pid_times_parse_cleanly() {
    let sample = r#"
+-o AGXAcceleratorG14G  <class AGXAcceleratorG14G, id 0x1000003a2, registered>
  | {
  |   "PerformanceStatistics" = {"Device Utilization %"=28,"Renderer Utilization %"=22,"Tiler Utilization %"=9}
  | }
  +-o AGXDeviceUserClient  <class AGXDeviceUserClient, id 0x100000811>
  |   {
  |     "IOUserClientCreator" = "pid 412, WindowServer"
  |     "AppUsage" = ({"API"="Metal","accumulatedGPUTime"=1000000000},{"API"="CoreAnimation","accumulatedGPUTime"=500000000})
  |   }
  +-o AGXDeviceUserClient  <class AGXDeviceUserClient, id 0x100000812>
      {
        "AppUsage" = ({"API"="Metal","accumulatedGPUTime"=250000000})
        "IOUserClientCreator" = "pid 999, Google Chrome Helper"
      }
"#;
    assert_eq!(parse_macos_ioreg_gpu_total(sample), Some(28.0));
    let (prev, saw) = parse_macos_ioreg_gpu_times(sample);
    assert!(saw);
    assert_eq!(prev.get(&412), Some(&1_500_000_000));
    assert_eq!(prev.get(&999), Some(&250_000_000));

    let mut curr = prev.clone();
    curr.insert(412, 2_000_000_000); // +0.5s over 2.0s => 25%
    curr.insert(999, 100_000_000); // decreased (client restarted) => ignored
    curr.insert(1234, 900_000_000); // brand new pid => skipped until baseline exists
    let deltas = compute_macos_gpu_deltas(&prev, &curr, 2.0);
    assert_eq!(deltas.get(&412), Some(&25.0));
    assert!(!deltas.contains_key(&999));
    assert!(!deltas.contains_key(&1234));
}

#[test]
fn app_display_name_groups_macos_bundles_and_strips_windows_exe() {
    assert_eq!(
        app_display_name(
            "Google Chrome Helper (Renderer)",
            Some(Path::new(
                "/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)"
            ))
        ),
        "Google Chrome"
    );
    assert_eq!(
        app_display_name(
            "Code.exe",
            Some(Path::new(r"C:\Program Files\VS Code\Code.exe"))
        ),
        "Code"
    );
    assert_eq!(app_display_name("node", None), "node");
    assert!(is_idle_process(0, "System Idle Process"));
    assert!(is_idle_process(4, "Idle"));
    assert!(!is_idle_process(42, "python3"));
}

#[test]
fn group_and_rank_top_sections_aggregates_apps_and_filters_inactive_gpu() {
    let total_mem = 1000u64;
    let raw = vec![
        ProcessEntry {
            pid: 10,
            name: "Chrome".into(),
            raw_name: "chrome.exe".into(),
            process_count: 1,
            cpu: 5.0,
            memory: 200,
            memory_percent: 20.0,
            gpu: Some(0.0),
            run_time: 100,
        },
        ProcessEntry {
            pid: 11,
            name: "chrome".into(),
            raw_name: "chrome.exe".into(),
            process_count: 1,
            cpu: 10.0,
            memory: 300,
            memory_percent: 30.0,
            gpu: Some(15.0),
            run_time: 250,
        },
        ProcessEntry {
            pid: 20,
            name: "Rust".into(),
            raw_name: "rustc.exe".into(),
            process_count: 1,
            cpu: 40.0,
            memory: 150,
            memory_percent: 15.0,
            gpu: Some(0.0),
            run_time: 40,
        },
    ];
    let grouped = group_processes_by_app(&raw, total_mem);
    assert_eq!(grouped.len(), 2);
    let (top_mem, top_cpu, top_gpu) = rank_top_sections(&grouped, true);
    assert_eq!(top_mem[0].memory, 500);
    assert_eq!(top_mem[0].process_count, 2);
    assert_eq!(top_mem[0].cpu, 15.0);
    assert_eq!(top_mem[0].gpu, Some(15.0));
    assert_eq!(top_mem[0].run_time, 250);
    assert_eq!(top_cpu[0].name, "Rust");
    assert_eq!(top_gpu.len(), 1);
    assert_eq!(top_gpu[0].name, "chrome");
}

#[test]
fn cached_sample_avoids_double_polling() {
    let mut s = Sampler::new();
    let first = s.sample_cached(Duration::from_millis(900));
    let second = s.sample_cached(Duration::from_millis(900));
    assert_eq!(first, second);
}

#[test]
fn macos_app_roots_include_system_user_and_core_services() {
    let roots = macos_app_roots(Some(Path::new("/Users/alice")));
    assert_eq!(
        roots,
        vec![
            PathBuf::from("/Applications"),
            PathBuf::from("/System/Applications"),
            PathBuf::from("/Users/alice/Applications"),
            PathBuf::from("/System/Library/CoreServices/Applications"),
        ]
    );
}

#[test]
fn scan_installed_apps_discovers_nested_bundles_without_descending_or_skipping_siblings() {
    let dir = tempfile::TempDir::new().unwrap();
    let root_a = dir.path().join("Applications");
    let root_b = dir.path().join("SystemApplications");
    std::fs::create_dir_all(root_a.join("Alpha.app/Contents/MacOS")).unwrap();
    // Nested helper .app inside an .app bundle must not be returned.
    std::fs::create_dir_all(root_a.join("Alpha.app/Contents/Helpers/Helper.app")).unwrap();
    std::fs::create_dir_all(root_a.join("Beta.app")).unwrap();
    std::fs::create_dir_all(root_a.join("Utilities/Gamma.app")).unwrap();
    std::fs::create_dir_all(root_a.join(".Hidden/Secret.app")).unwrap();
    std::fs::create_dir_all(root_a.join("Uninstall Foo.app")).unwrap();
    std::fs::create_dir_all(root_b.join("Safari.app")).unwrap();
    // Deeply nested .app at MAX_APP_SCAN_DEPTH - 1 must not skip its sibling.
    let deep = root_b.join("a/b/c/d/e");
    std::fs::create_dir_all(deep.join("DeepOne.app")).unwrap();
    std::fs::create_dir_all(deep.join("DeepTwo.app")).unwrap();

    let found = scan_installed_apps_in_roots(&[
        root_a.clone(),
        root_b.clone(),
        dir.path().join("NonExistent"),
    ]);
    let names: Vec<&str> = found.iter().map(|(n, _)| n.as_str()).collect();
    assert_eq!(
        names,
        vec!["Alpha", "Beta", "DeepOne", "DeepTwo", "Gamma", "Safari"]
    );
}
