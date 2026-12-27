use serde_json::{json, Value};
use std::{
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use sysinfo::{Disks, Networks, System};
use tauri_plugin_opener::OpenerExt;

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
        let mut apps = Vec::new();
        let mut roots = Vec::new();
        if cfg!(windows) {
            for key in ["ProgramData", "APPDATA"] {
                if let Some(root) = std::env::var_os(key) {
                    roots.push(Path::new(&root).join(r"Microsoft\Windows\Start Menu\Programs"));
                }
            }
        }
        if cfg!(target_os = "macos") {
            roots.push("/Applications".into());
        }
        for root in roots {
            let mut iter = walkdir::WalkDir::new(root).max_depth(6).into_iter();
            while let Some(entry) = iter.next() {
                let Ok(item) = entry else {
                    continue;
                };
                let p = item.path();
                let ext = p
                    .extension()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if matches!(ext.as_str(), "lnk" | "app" | "appref-ms") {
                    let name = p.file_stem().unwrap_or_default().to_string_lossy();
                    if !name.to_lowercase().contains("uninstall") {
                        apps.push((name.to_string(), p.display().to_string()));
                    }
                    if ext == "app" && item.file_type().is_dir() {
                        iter.skip_current_dir();
                    }
                }
            }
        }
        apps.sort();
        apps
    })
    .await
    .map_err(|_| "Failed to scan installed applications".to_string())
}

#[cfg(windows)]
mod gpu {
    use std::{collections::HashMap, ptr::null_mut};
    use windows_sys::Win32::System::Performance::*;
    pub struct Counter {
        query: usize,
        counter: usize,
        buf: Vec<u64>,
        engines: HashMap<String, f64>,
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
            })
        }
        pub fn sample(&mut self) -> Option<f64> {
            self.engines.clear();
            unsafe {
                if PdhCollectQueryData(self.query as _) != 0 {
                    return None;
                }
                let (mut bytes, mut count) = (0, 0);
                let handle = self.counter as _;
                if PdhGetFormattedCounterArrayW(
                    handle,
                    PDH_FMT_DOUBLE,
                    &mut bytes,
                    &mut count,
                    null_mut(),
                ) != PDH_MORE_DATA
                    || bytes == 0
                {
                    return None;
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
                    return None;
                }
                let buf_start = self.buf.as_ptr() as usize;
                let buf_bytes = words * std::mem::size_of::<u64>();
                let buf_end = buf_start + buf_bytes;
                let max_items = buf_bytes / std::mem::size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>();
                let items = std::slice::from_raw_parts(items_ptr, (count as usize).min(max_items));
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
                    let engine = name.split_once("_luid_").map_or(&*name, |(_, id)| id);
                    let val = item.FmtValue.Anonymous.doubleValue;
                    if !val.is_finite() {
                        continue;
                    }
                    if let Some(entry) = self.engines.get_mut(engine) {
                        *entry += val;
                    } else {
                        self.engines.insert(engine.to_owned(), val);
                    }
                }
            }
            self.engines
                .values()
                .copied()
                .reduce(f64::max)
                .filter(|x| x.is_finite())
                .map(|x| x.clamp(0., 100.))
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

const MIN_SAMPLE_INTERVAL: Duration = Duration::from_millis(900);

#[derive(Clone, Default)]
pub struct Monitor(Arc<Mutex<Option<Sampler>>>);

impl Monitor {
    pub fn sample_stats(&self) -> Result<Value, String> {
        let mut lock = self.0.lock().map_err(|_| "Monitor is unavailable")?;
        Ok(lock
            .get_or_insert_with(Sampler::new)
            .sample_cached(MIN_SAMPLE_INTERVAL))
    }
}

struct Sampler {
    system: System,
    net: Networks,
    disks: Disks,
    last: Option<Instant>,
    cached: Option<(Instant, Value)>,
    #[cfg(windows)]
    gpu: Option<gpu::Counter>,
}
impl Sampler {
    fn new() -> Self {
        Self {
            system: System::new(),
            net: Networks::new_with_refreshed_list(),
            disks: Disks::new_with_refreshed_list(),
            last: None,
            cached: None,
            #[cfg(windows)]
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
        #[cfg(windows)]
        let gpu = self.gpu.as_mut().and_then(|c| c.sample());
        #[cfg(not(windows))]
        let gpu: Option<f64> = None;
        json!({"cpu":self.system.global_cpu_usage(),"cores":self.system.cpus().len(),"gpu":gpu,"used":self.system.used_memory(),"total":self.system.total_memory(),"down":down_rate,"up":up_rate,"disks":disks,"uptime":System::uptime()})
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
fn cached_sample_avoids_double_polling() {
    let mut s = Sampler::new();
    let first = s.sample_cached(Duration::from_millis(900));
    let second = s.sample_cached(Duration::from_millis(900));
    assert_eq!(first, second);
}
