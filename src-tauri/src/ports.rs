use crate::app_icons::is_unc_or_device_path;
use crate::desktop::app_display_name;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
#[cfg(any(windows, target_os = "linux", test))]
use std::net::{Ipv4Addr, Ipv6Addr};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, Signal, System, UpdateKind};

#[derive(Default)]
pub struct PortsState {
    sys: Arc<Mutex<System>>,
    cache: Arc<Mutex<Option<CachedPorts>>>,
}

struct CachedPorts {
    updated: std::time::Instant,
    udp: bool,
    snapshot: PortSnapshot,
}

const MAX_CMDLINE_CHARS: usize = 280;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PortProtocol {
    Tcp,
    Udp,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PortCategory {
    Dev,
    Database,
    Other,
    System,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListeningPortEntry {
    pub port: u16,
    pub protocol: PortProtocol,
    pub address: String,
    pub ip_versions: Vec<String>,
    pub pid: u32,
    pub name: String,
    pub raw_name: String,
    pub exe_path: Option<String>,
    pub cmdline: Option<String>,
    pub cwd: Option<String>,
    pub memory: u64,
    pub cpu: f64,
    pub run_time: u64,
    pub category: PortCategory,
    pub is_loopback: bool,
    pub is_self: bool,
    pub can_terminate: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortSnapshot {
    pub timestamp: u64,
    pub entries: Vec<ListeningPortEntry>,
    pub dev_count: usize,
    pub total_count: usize,
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RawSocket {
    protocol: PortProtocol,
    address: String,
    ip_version: &'static str,
    port: u16,
    pid: u32,
}

#[cfg(any(windows, test))]
pub(crate) fn decode_win_port(raw: u32) -> u16 {
    u16::from_be((raw & 0xFFFF) as u16)
}

#[cfg(any(windows, test))]
pub(crate) fn decode_win_ipv4(raw: u32) -> String {
    Ipv4Addr::from(raw.to_ne_bytes()).to_string()
}

#[cfg(any(windows, test))]
pub(crate) fn decode_win_ipv6(bytes: [u8; 16]) -> String {
    Ipv6Addr::from(bytes).to_string()
}

fn is_loopback_address(addr: &str) -> bool {
    let clean = addr.trim().trim_matches(|c| c == '[' || c == ']');
    clean == "127.0.0.1"
        || clean == "::1"
        || clean.eq_ignore_ascii_case("localhost")
        || clean.starts_with("127.")
}

fn address_specificity_rank(addr: &str) -> u8 {
    if is_loopback_address(addr) {
        if addr == "127.0.0.1" {
            3
        } else {
            2
        }
    } else if addr == "0.0.0.0" {
        1
    } else if addr == "::" {
        0
    } else {
        4
    }
}

fn deduplicate_raw_sockets(
    raw: Vec<RawSocket>,
) -> Vec<(PortProtocol, u16, u32, String, Vec<String>)> {
    let mut map: HashMap<(PortProtocol, u16, u32), (String, Vec<String>)> = HashMap::new();
    for sock in raw {
        if sock.port == 0 {
            continue;
        }
        let key = (sock.protocol, sock.port, sock.pid);
        map.entry(key)
            .and_modify(|(addr, versions)| {
                if !versions.iter().any(|v| v == sock.ip_version) {
                    versions.push(sock.ip_version.to_string());
                }
                if address_specificity_rank(&sock.address) > address_specificity_rank(addr) {
                    *addr = sock.address.clone();
                }
            })
            .or_insert_with(|| (sock.address, vec![sock.ip_version.to_string()]));
    }
    let mut out = Vec::with_capacity(map.len());
    for ((protocol, port, pid), (address, mut ip_versions)) in map {
        ip_versions.sort();
        out.push((protocol, port, pid, address, ip_versions));
    }
    out
}

pub(crate) fn classify_port(port: u16, raw_name: &str, cmdline: Option<&str>) -> PortCategory {
    let name_l = raw_name.to_ascii_lowercase();
    let cmd_l = cmdline.unwrap_or("").to_ascii_lowercase();

    let matches_any = |needles: &[&str]| {
        needles
            .iter()
            .any(|n| name_l.contains(n) || cmd_l.contains(n))
    };

    const DB_NAMES: &[&str] = &[
        "postgres",
        "mysqld",
        "mariadbd",
        "redis-server",
        "mongod",
        "clickhouse",
        "minio",
        "qdrant",
        "meilisearch",
        "mssql",
        "sqlservr",
        "cockroach",
    ];
    const DB_PORTS: &[u16] = &[1433, 3306, 5432, 5433, 6379, 9200, 27017];
    if matches_any(DB_NAMES) || DB_PORTS.contains(&port) {
        return PortCategory::Database;
    }

    const SYS_NAMES: &[&str] = &[
        "svchost",
        "lsass",
        "services.exe",
        "wininit",
        "csrss",
        "spoolsv",
        "mdnsresponder",
        "rapportd",
        "controlcenter",
        "launchd",
        "systemd",
        "rpcbind",
    ];
    if name_l == "system" || name_l == "idle" || SYS_NAMES.iter().any(|n| name_l.contains(n)) {
        return PortCategory::System;
    }

    const DEV_EXACT_STEMS: &[&str] = &[
        "node", "bun", "deno", "go", "php", "ruby", "rails", "java", "next", "nuxt", "vite", "air",
        "cargo", "rustc", "tauri", "wrangler", "flask", "caddy", "nginx", "httpd",
    ];
    const DEV_SUBSTRINGS: &[&str] = &[
        "python",
        "uvicorn",
        "gunicorn",
        "dotnet",
        "esbuild",
        "webpack",
        "storybook",
        "docker",
        "wslrelay",
        "ngrok",
        "cloudflared",
    ];
    const COMMON_DEV_PORTS: &[u16] = &[1420, 4200, 4321, 5173, 5174, 6006, 8080, 8888];
    let name_stem = name_l.strip_suffix(".exe").unwrap_or(&name_l);
    let is_dev_name = DEV_EXACT_STEMS.contains(&name_stem)
        || DEV_SUBSTRINGS.iter().any(|n| name_l.contains(n))
        || cmd_l.contains("vite")
        || cmd_l.contains("next dev")
        || cmd_l.contains("webpack")
        || cmd_l.contains("uvicorn")
        || cmd_l.contains("nodemon")
        || cmd_l.contains("dev server")
        || cmd_l.contains("localhost:");
    let is_dev_port = COMMON_DEV_PORTS.contains(&port)
        || (3000..=3999).contains(&port)
        || (4000..=4999).contains(&port)
        || (5000..=5999).contains(&port)
        || (8000..=8999).contains(&port)
        || (9000..=9999).contains(&port);

    if is_dev_name || (is_dev_port && !name_l.is_empty()) {
        return PortCategory::Dev;
    }

    if port < 1024 {
        return PortCategory::System;
    }

    PortCategory::Other
}

pub(crate) fn is_protected_process(
    pid: u32,
    raw_name: &str,
    parent_pid: Option<u32>,
    self_pid: u32,
) -> bool {
    if pid <= 4 || pid == self_pid {
        return true;
    }
    let lower = raw_name.trim().to_ascii_lowercase();
    if lower.starts_with("msedgewebview2") && parent_pid == Some(self_pid) {
        return true;
    }
    const CRITICAL: &[&str] = &[
        "system",
        "system idle process",
        "idle",
        "svchost.exe",
        "svchost",
        "csrss.exe",
        "wininit.exe",
        "winlogon.exe",
        "lsass.exe",
        "services.exe",
        "smss.exe",
        "explorer.exe",
        "dwm.exe",
        "launchd",
        "windowserver",
        "kernel_task",
        "systemd",
        "init",
    ];
    CRITICAL.contains(&lower.as_str())
}

fn truncate_cmdline(
    parts: &[std::ffi::OsString],
    exe_path: Option<&str>,
    raw_name: &str,
) -> Option<String> {
    if parts.is_empty() {
        return None;
    }
    let joined = parts
        .iter()
        .map(|s| s.to_string_lossy())
        .collect::<Vec<_>>()
        .join(" ");
    let trimmed = joined.trim();
    if trimmed.is_empty() || trimmed == raw_name {
        return None;
    }
    if let Some(exe) = exe_path {
        if trimmed == exe {
            return None;
        }
    }
    if trimmed.chars().count() > MAX_CMDLINE_CHARS {
        let mut out: String = trimmed.chars().take(MAX_CMDLINE_CHARS - 1).collect();
        out.push('…');
        Some(out)
    } else {
        Some(trimmed.to_string())
    }
}

#[cfg(windows)]
fn collect_raw_sockets(include_udp: bool) -> (Vec<RawSocket>, Option<String>) {
    use std::ffi::c_void;
    use windows::Win32::Foundation::ERROR_INSUFFICIENT_BUFFER;
    use windows::Win32::NetworkManagement::IpHelper::{
        GetExtendedTcpTable, GetExtendedUdpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCP6TABLE_OWNER_PID,
        MIB_TCPROW_OWNER_PID, MIB_TCPTABLE_OWNER_PID, MIB_UDP6ROW_OWNER_PID,
        MIB_UDP6TABLE_OWNER_PID, MIB_UDPROW_OWNER_PID, MIB_UDPTABLE_OWNER_PID,
        TCP_TABLE_OWNER_PID_LISTENER, UDP_TABLE_OWNER_PID,
    };
    use windows::Win32::Networking::WinSock::{AF_INET, AF_INET6};

    fn fetch_table(
        mut call: impl FnMut(Option<*mut c_void>, &mut u32) -> u32,
    ) -> Result<Vec<u8>, u32> {
        let mut size: u32 = 0;
        let first = call(None, &mut size);
        if first != 0 && first != ERROR_INSUFFICIENT_BUFFER.0 {
            return Err(first);
        }
        if size == 0 {
            return Ok(Vec::new());
        }
        let mut buf = vec![0u8; size as usize + 1024];
        for _ in 0..3 {
            let mut len = buf.len() as u32;
            let rc = call(Some(buf.as_mut_ptr().cast::<c_void>()), &mut len);
            if rc == 0 {
                let actual = (len as usize).min(buf.len());
                buf.truncate(actual);
                return Ok(buf);
            }
            if rc != ERROR_INSUFFICIENT_BUFFER.0 {
                return Err(rc);
            }
            buf.resize(len as usize + 2048, 0);
        }
        Err(ERROR_INSUFFICIENT_BUFFER.0)
    }

    // A table with zero entries may contain only the count. Never form a reference
    // to a full table (including its first row) from an unaligned byte buffer.
    // Safety: T must be the corresponding integer-only Windows socket row type.
    unsafe fn table_rows<T: Copy>(buf: &[u8], header: usize) -> impl Iterator<Item = T> + '_ {
        let count = u32::from_ne_bytes(buf[..4].try_into().unwrap()) as usize;
        buf.get(header..)
            .unwrap_or_default()
            .chunks_exact(std::mem::size_of::<T>())
            .take(count)
            .map(|row| unsafe { row.as_ptr().cast::<T>().read_unaligned() })
    }

    let mut out = Vec::new();
    let mut warnings = Vec::new();

    // TCP IPv4
    match fetch_table(|ptr, len| unsafe {
        GetExtendedTcpTable(
            ptr,
            len,
            false,
            AF_INET.0 as u32,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        )
    }) {
        Ok(buf) if buf.len() >= std::mem::size_of::<u32>() => unsafe {
            let header = std::mem::offset_of!(MIB_TCPTABLE_OWNER_PID, table);
            for row in table_rows::<MIB_TCPROW_OWNER_PID>(&buf, header) {
                let port = decode_win_port(row.dwLocalPort);
                if port == 0 {
                    continue;
                }
                out.push(RawSocket {
                    protocol: PortProtocol::Tcp,
                    address: decode_win_ipv4(row.dwLocalAddr),
                    ip_version: "v4",
                    port,
                    pid: row.dwOwningPid,
                });
            }
        },
        Ok(_) => {}
        Err(rc) => warnings.push(format!("TCP v4 error {rc}")),
    }

    // TCP IPv6
    match fetch_table(|ptr, len| unsafe {
        GetExtendedTcpTable(
            ptr,
            len,
            false,
            AF_INET6.0 as u32,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        )
    }) {
        Ok(buf) if buf.len() >= std::mem::size_of::<u32>() => unsafe {
            let header = std::mem::offset_of!(MIB_TCP6TABLE_OWNER_PID, table);
            for row in table_rows::<MIB_TCP6ROW_OWNER_PID>(&buf, header) {
                let port = decode_win_port(row.dwLocalPort);
                if port == 0 {
                    continue;
                }
                out.push(RawSocket {
                    protocol: PortProtocol::Tcp,
                    address: decode_win_ipv6(row.ucLocalAddr),
                    ip_version: "v6",
                    port,
                    pid: row.dwOwningPid,
                });
            }
        },
        Ok(_) => {}
        Err(rc) => warnings.push(format!("TCP v6 error {rc}")),
    }

    if include_udp {
        // UDP IPv4
        match fetch_table(|ptr, len| unsafe {
            GetExtendedUdpTable(ptr, len, false, AF_INET.0 as u32, UDP_TABLE_OWNER_PID, 0)
        }) {
            Ok(buf) if buf.len() >= std::mem::size_of::<u32>() => unsafe {
                let header = std::mem::offset_of!(MIB_UDPTABLE_OWNER_PID, table);
                for row in table_rows::<MIB_UDPROW_OWNER_PID>(&buf, header) {
                    let port = decode_win_port(row.dwLocalPort);
                    if port == 0 {
                        continue;
                    }
                    out.push(RawSocket {
                        protocol: PortProtocol::Udp,
                        address: decode_win_ipv4(row.dwLocalAddr),
                        ip_version: "v4",
                        port,
                        pid: row.dwOwningPid,
                    });
                }
            },
            Ok(_) => {}
            Err(rc) => warnings.push(format!("UDP v4 error {rc}")),
        }

        // UDP IPv6
        match fetch_table(|ptr, len| unsafe {
            GetExtendedUdpTable(ptr, len, false, AF_INET6.0 as u32, UDP_TABLE_OWNER_PID, 0)
        }) {
            Ok(buf) if buf.len() >= std::mem::size_of::<u32>() => unsafe {
                let header = std::mem::offset_of!(MIB_UDP6TABLE_OWNER_PID, table);
                for row in table_rows::<MIB_UDP6ROW_OWNER_PID>(&buf, header) {
                    let port = decode_win_port(row.dwLocalPort);
                    if port == 0 {
                        continue;
                    }
                    out.push(RawSocket {
                        protocol: PortProtocol::Udp,
                        address: decode_win_ipv6(row.ucLocalAddr),
                        ip_version: "v6",
                        port,
                        pid: row.dwOwningPid,
                    });
                }
            },
            Ok(_) => {}
            Err(rc) => warnings.push(format!("UDP v6 error {rc}")),
        }
    }

    let note = if warnings.is_empty() {
        None
    } else {
        Some(warnings.join("; "))
    };
    (out, note)
}

#[cfg(any(target_os = "macos", test))]
fn parse_lsof_endpoint(raw: &str, ipv6: bool) -> Option<(String, u16, &'static str)> {
    let host_port = raw.split("->").next()?.trim();
    let (addr, port_str) = if let Some(stripped) = host_port.strip_prefix('[') {
        let (ipv6, rest) = stripped.split_once(']')?;
        let port_part = rest.strip_prefix(':')?;
        (ipv6.to_string(), port_part)
    } else {
        let (host, port_part) = host_port.rsplit_once(':')?;
        let addr = match host {
            "*" if ipv6 => "::",
            "*" => "0.0.0.0",
            _ => host,
        };
        (addr.to_string(), port_part)
    };
    let port = port_str.parse::<u16>().ok()?;
    let ip_version = if addr.contains(':') { "v6" } else { "v4" };
    Some((addr, port, ip_version))
}

#[cfg(target_os = "macos")]
fn collect_raw_sockets(include_udp: bool) -> (Vec<RawSocket>, Option<String>) {
    use tokio::process::Command;

    fn run_lsof(args: &[&str], protocol: PortProtocol) -> Vec<RawSocket> {
        let result = tauri::async_runtime::block_on(async {
            tokio::time::timeout(
                std::time::Duration::from_secs(3),
                Command::new("lsof").args(args).kill_on_drop(true).output(),
            )
            .await
        });
        let Ok(Ok(out)) = result else {
            return Vec::new();
        };
        let text = String::from_utf8_lossy(&out.stdout);
        let mut current_pid: Option<u32> = None;
        let mut ipv6 = false;
        let mut sockets = Vec::new();
        for line in text.lines() {
            if let Some(pid_str) = line.strip_prefix('p') {
                current_pid = pid_str.trim().parse::<u32>().ok();
            } else if line.starts_with('f') {
                ipv6 = false;
            } else if let Some(kind) = line.strip_prefix('t') {
                ipv6 = kind == "IPv6";
            } else if let Some(name) = line.strip_prefix('n') {
                if let (Some(pid), Some((address, port, ip_version))) =
                    (current_pid, parse_lsof_endpoint(name, ipv6))
                {
                    sockets.push(RawSocket {
                        protocol,
                        address,
                        ip_version,
                        port,
                        pid,
                    });
                }
            }
        }
        sockets
    }

    let mut out = run_lsof(
        &["-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pftn"],
        PortProtocol::Tcp,
    );
    if include_udp {
        out.extend(run_lsof(&["-nP", "-iUDP", "-F", "pftn"], PortProtocol::Udp));
    }
    (out, None)
}

#[cfg(target_os = "linux")]
fn collect_raw_sockets(include_udp: bool) -> (Vec<RawSocket>, Option<String>) {
    use std::fs;

    fn parse_proc_addr(hex: &str, is_v6: bool) -> Option<(String, u16)> {
        let (addr_hex, port_hex) = hex.split_once(':')?;
        let port = u16::from_str_radix(port_hex, 16).ok()?;
        if !is_v6 {
            let num = u32::from_str_radix(addr_hex, 16).ok()?;
            Some((Ipv4Addr::from(num.to_ne_bytes()).to_string(), port))
        } else if addr_hex.len() == 32 {
            let mut bytes = [0u8; 16];
            for chunk in 0..4 {
                let word = u32::from_str_radix(&addr_hex[chunk * 8..(chunk + 1) * 8], 16).ok()?;
                bytes[chunk * 4..(chunk + 1) * 4].copy_from_slice(&word.to_ne_bytes());
            }
            Some((Ipv6Addr::from(bytes).to_string(), port))
        } else {
            None
        }
    }

    let mut inode_to_pid: HashMap<u64, u32> = HashMap::new();
    if let Ok(proc_dir) = fs::read_dir("/proc") {
        for entry in proc_dir.flatten() {
            let Ok(pid) = entry.file_name().to_string_lossy().parse::<u32>() else {
                continue;
            };
            let fd_dir = entry.path().join("fd");
            let Ok(fds) = fs::read_dir(fd_dir) else {
                continue;
            };
            for fd in fds.flatten() {
                if let Ok(link) = fs::read_link(fd.path()) {
                    let s = link.to_string_lossy();
                    if let Some(rest) = s.strip_prefix("socket:[").and_then(|x| x.strip_suffix(']'))
                    {
                        if let Ok(inode) = rest.parse::<u64>() {
                            inode_to_pid.entry(inode).or_insert(pid);
                        }
                    }
                }
            }
        }
    }

    let mut out = Vec::new();
    let mut parse_file = |path: &str, protocol: PortProtocol, is_v6: bool, listen_only: bool| {
        let Ok(content) = fs::read_to_string(path) else {
            return;
        };
        for line in content.lines().skip(1) {
            let cols: Vec<&str> = line.split_whitespace().collect();
            if cols.len() < 10 {
                continue;
            }
            if listen_only && cols[3] != "0A" {
                continue;
            }
            let Some((address, port)) = parse_proc_addr(cols[1], is_v6) else {
                continue;
            };
            let Ok(inode) = cols[9].parse::<u64>() else {
                continue;
            };
            let pid = inode_to_pid.get(&inode).copied().unwrap_or(0);
            out.push(RawSocket {
                protocol,
                address,
                ip_version: if is_v6 { "v6" } else { "v4" },
                port,
                pid,
            });
        }
    };

    parse_file("/proc/net/tcp", PortProtocol::Tcp, false, true);
    parse_file("/proc/net/tcp6", PortProtocol::Tcp, true, true);
    if include_udp {
        parse_file("/proc/net/udp", PortProtocol::Udp, false, false);
        parse_file("/proc/net/udp6", PortProtocol::Udp, true, false);
    }
    (out, None)
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
fn collect_raw_sockets(_include_udp: bool) -> (Vec<RawSocket>, Option<String>) {
    (
        Vec::new(),
        Some("Port inspection is not supported on this platform.".to_string()),
    )
}

fn is_self_webview_descendant(sys: &System, pid: u32, raw_name: &str, self_pid: u32) -> bool {
    if !raw_name
        .trim()
        .to_ascii_lowercase()
        .starts_with("msedgewebview2")
    {
        return false;
    }
    let mut current = Pid::from_u32(pid);
    for _ in 0..4 {
        let Some(parent) = sys.process(current).and_then(|p| p.parent()) else {
            return false;
        };
        if parent.as_u32() == self_pid {
            return true;
        }
        current = parent;
    }
    false
}

fn snapshot_ports(sys: &mut System, include_udp: bool) -> PortSnapshot {
    let (raw, note) = collect_raw_sockets(include_udp);
    let deduped = deduplicate_raw_sockets(raw);

    let pids: Vec<Pid> = deduped
        .iter()
        .map(|(_, _, pid, _, _)| *pid)
        .filter(|&pid| pid > 0)
        .collect::<HashSet<_>>()
        .into_iter()
        .map(Pid::from_u32)
        .collect();

    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    if !pids.is_empty() {
        sys.refresh_processes_specifics(
            ProcessesToUpdate::Some(&pids),
            true,
            ProcessRefreshKind::nothing()
                .with_memory()
                .with_cpu()
                .with_exe(UpdateKind::OnlyIfNotSet)
                .with_cmd(UpdateKind::OnlyIfNotSet)
                .with_cwd(UpdateKind::OnlyIfNotSet),
        );

        // Ensure multi-hop ancestors of any msedgewebview2 processes are present
        // in `sys` so `is_self_webview_descendant` catches indirect children too.
        let mut to_check: Vec<Pid> = pids
            .iter()
            .copied()
            .filter(|pid| {
                sys.process(*pid)
                    .map(|p| {
                        p.name()
                            .to_string_lossy()
                            .trim()
                            .to_ascii_lowercase()
                            .starts_with("msedgewebview2")
                    })
                    .unwrap_or(false)
            })
            .filter_map(|pid| sys.process(pid).and_then(|p| p.parent()))
            .collect();
        let mut seen: HashSet<Pid> = pids.iter().copied().collect();
        for _ in 0..4 {
            let next_batch: Vec<Pid> = to_check
                .into_iter()
                .filter(|pid| seen.insert(*pid))
                .collect();
            if next_batch.is_empty() {
                break;
            }
            sys.refresh_processes_specifics(
                ProcessesToUpdate::Some(&next_batch),
                true,
                ProcessRefreshKind::nothing(),
            );
            to_check = next_batch
                .into_iter()
                .filter_map(|pid| sys.process(pid).and_then(|p| p.parent()))
                .collect();
        }
    }

    let self_pid = std::process::id();
    let mut entries = Vec::with_capacity(deduped.len());
    for (protocol, port, pid, address, ip_versions) in deduped {
        let proc_ = sys.process(Pid::from_u32(pid));
        let raw_name = proc_
            .map(|p| p.name().to_string_lossy().into_owned())
            .unwrap_or_else(|| {
                if pid <= 4 {
                    "System".to_string()
                } else {
                    format!("PID {pid}")
                }
            });
        let exe = proc_.and_then(|p| p.exe());
        let exe_path = exe.map(|p| p.to_string_lossy().into_owned());
        let name = app_display_name(&raw_name, exe);
        let cmdline = proc_.and_then(|p| truncate_cmdline(p.cmd(), exe_path.as_deref(), &raw_name));
        let cwd = proc_
            .and_then(|p| p.cwd())
            .map(|p| p.to_string_lossy().into_owned());
        let parent_pid = proc_.and_then(|p| p.parent()).map(|p| p.as_u32());
        let memory = proc_.map(|p| p.memory()).unwrap_or(0);
        let cpu = proc_
            .map(|p| ((p.cpu_usage() as f64) / cores as f64).clamp(0.0, 100.0))
            .unwrap_or(0.0);
        let run_time = proc_.map(|p| p.run_time()).unwrap_or(0);
        let category = classify_port(port, &raw_name, cmdline.as_deref());
        let is_loopback = is_loopback_address(&address);
        let is_self_webview = is_self_webview_descendant(sys, pid, &raw_name, self_pid);
        let is_self = pid == self_pid || is_self_webview;
        let can_terminate = pid > 0
            && proc_.is_some()
            && !is_self_webview
            && !is_protected_process(pid, &raw_name, parent_pid, self_pid);

        entries.push(ListeningPortEntry {
            port,
            protocol,
            address,
            ip_versions,
            pid,
            name,
            raw_name,
            exe_path,
            cmdline,
            cwd,
            memory,
            cpu,
            run_time,
            category,
            is_loopback,
            is_self,
            can_terminate,
        });
    }

    entries.sort_by(|a, b| {
        a.category
            .cmp(&b.category)
            .then_with(|| a.port.cmp(&b.port))
            .then_with(|| a.protocol.cmp(&b.protocol))
            .then_with(|| a.pid.cmp(&b.pid))
    });

    let dev_count = entries
        .iter()
        .filter(|e| matches!(e.category, PortCategory::Dev | PortCategory::Database))
        .count();
    let total_count = entries.len();
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    PortSnapshot {
        timestamp,
        entries,
        dev_count,
        total_count,
        note,
    }
}

#[tauri::command]
pub async fn machine_listening_ports(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, PortsState>,
    include_udp: Option<bool>,
) -> Result<PortSnapshot, String> {
    crate::require_main_window(&window)?;
    let udp = include_udp.unwrap_or(false);
    let sys_arc = state.sys.clone();
    let cache = state.cache.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut sys = sys_arc.lock().unwrap_or_else(|e| e.into_inner());
        let mut cached = cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = cached.as_ref() {
            if entry.udp == udp && entry.updated.elapsed().as_secs() < 1 {
                return entry.snapshot.clone();
            }
        }
        let snapshot = snapshot_ports(&mut sys, udp);
        *cached = Some(CachedPorts {
            updated: std::time::Instant::now(),
            udp,
            snapshot: snapshot.clone(),
        });
        snapshot
    })
    .await
    .map_err(|_| "Listening ports scan failed.".to_string())
}

#[tauri::command]
pub async fn terminate_local_process(
    window: tauri::WebviewWindow,
    pid: u32,
    force: Option<bool>,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    use tauri::Manager;
    window
        .state::<PortsState>()
        .cache
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();
    let force_kill = force.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let self_pid = std::process::id();
        if pid <= 4 || pid == self_pid {
            return Err("Refusing to terminate a protected system process or Luremo itself.".to_string());
        }
        let target_pid = Pid::from_u32(pid);
        let mut sys = System::new();
        sys.refresh_processes_specifics(
            ProcessesToUpdate::Some(&[target_pid]),
            true,
            ProcessRefreshKind::nothing(),
        );
        let (raw_name, parent_pid) = {
            let Some(proc_) = sys.process(target_pid) else {
                return Err(format!("Process {pid} is no longer running."));
            };
            (
                proc_.name().to_string_lossy().into_owned(),
                proc_.parent().map(|p| p.as_u32()),
            )
        };
        if raw_name.trim().to_ascii_lowercase().starts_with("msedgewebview2") {
            let mut ancestor = parent_pid.map(Pid::from_u32);
            for _ in 0..4 {
                let Some(aid) = ancestor else {
                    break;
                };
                if aid.as_u32() == self_pid {
                    return Err(format!("Refusing to terminate protected process \"{raw_name}\"."));
                }
                sys.refresh_processes_specifics(
                    ProcessesToUpdate::Some(&[aid]),
                    true,
                    ProcessRefreshKind::nothing(),
                );
                ancestor = sys.process(aid).and_then(|p| p.parent());
            }
        }
        if is_protected_process(pid, &raw_name, parent_pid, self_pid) {
            return Err(format!("Refusing to terminate protected process \"{raw_name}\"."));
        }
        let Some(proc_) = sys.process(target_pid) else {
            return Err(format!("Process {pid} is no longer running."));
        };
        let killed = if force_kill {
            proc_.kill()
        } else {
            proc_.kill_with(Signal::Term).unwrap_or_else(|| proc_.kill())
        };
        if killed {
            Ok(())
        } else {
            Err(format!(
                "Could not terminate \"{raw_name}\" (PID {pid}). It may require elevated privileges."
            ))
        }
    })
    .await
    .map_err(|_| "Process termination task failed.".to_string())?
}

#[tauri::command]
pub fn reveal_process_executable(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    crate::require_main_window(&window)?;
    let trimmed = path.trim();
    if trimmed.is_empty() || is_unc_or_device_path(trimmed) {
        return Err("Executable path is invalid or on a network share.".to_string());
    }
    let target = Path::new(trimmed);
    if !target.is_absolute() {
        return Err("Executable path must be absolute.".to_string());
    }
    if !target.exists() {
        return Err("Executable file no longer exists on disk.".to_string());
    }
    crate::os_nav::reveal_in_explorer(trimmed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lsof_wildcard_preserves_socket_family() {
        assert_eq!(
            parse_lsof_endpoint("*:8080", true),
            Some(("::".into(), 8080, "v6"))
        );
        assert_eq!(
            parse_lsof_endpoint("*:8080", false),
            Some(("0.0.0.0".into(), 8080, "v4"))
        );
    }

    #[cfg(windows)]
    #[test]
    fn tcp_listener_appears_and_disappears_on_refresh() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let present = || {
            collect_raw_sockets(false).0.iter().any(|row| {
                row.pid == std::process::id() && row.port == port && row.address == "127.0.0.1"
            })
        };
        assert!(present());
        drop(listener);
        assert!(!present());
    }

    #[test]
    fn decodes_windows_port_and_ip_byte_order() {
        // 3000 = 0x0BB8, big-endian in low 16 bits => 0xB80B
        assert_eq!(decode_win_port(0x0000_B80B), 3000);
        // 5173 = 0x1435 => 0x3514
        assert_eq!(decode_win_port(0x0000_3514), 5173);
        // 127.0.0.1 in network byte order stored in LE u32 = 0x0100007F
        assert_eq!(
            decode_win_ipv4(u32::from_ne_bytes([127, 0, 0, 1])),
            "127.0.0.1"
        );
        assert_eq!(
            decode_win_ipv6([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]),
            "::1"
        );
    }

    #[test]
    fn classifies_dev_database_system_and_other_ports() {
        assert_eq!(
            classify_port(5173, "node.exe", Some("vite --port 5173")),
            PortCategory::Dev
        );
        assert_eq!(classify_port(4000, "air.exe", None), PortCategory::Dev);
        assert_eq!(classify_port(3001, "bun", None), PortCategory::Dev);
        assert_eq!(classify_port(8090, "go.exe", None), PortCategory::Dev);
        assert_eq!(
            classify_port(5432, "postgres", None),
            PortCategory::Database
        );
        assert_eq!(
            classify_port(6379, "redis-server", None),
            PortCategory::Database
        );
        assert_eq!(
            classify_port(135, "svchost.exe", None),
            PortCategory::System
        );
        assert_eq!(classify_port(445, "System", None), PortCategory::System);
        assert_eq!(classify_port(55432, "customapp", None), PortCategory::Other);
        assert_eq!(
            classify_port(55433, "Corsair.Service.exe", None),
            PortCategory::Other
        );
        assert_eq!(
            classify_port(55434, "AirPlayXPCHelper", None),
            PortCategory::Other
        );
        assert_eq!(
            classify_port(55435, "Nextcloud.exe", None),
            PortCategory::Other
        );
    }

    #[test]
    fn protects_critical_and_self_processes_but_allows_dev_servers() {
        let self_pid = 4242;
        assert!(is_protected_process(
            0,
            "System Idle Process",
            None,
            self_pid
        ));
        assert!(is_protected_process(4, "System", None, self_pid));
        assert!(is_protected_process(self_pid, "luremo.exe", None, self_pid));
        assert!(is_protected_process(
            9001,
            "msedgewebview2.exe",
            Some(self_pid),
            self_pid
        ));
        assert!(is_protected_process(800, "svchost.exe", None, self_pid));
        assert!(is_protected_process(500, "launchd", None, self_pid));
        assert!(!is_protected_process(
            12345,
            "node.exe",
            Some(self_pid),
            self_pid
        ));
        assert!(!is_protected_process(12346, "python3", None, self_pid));
    }

    #[test]
    fn deduplicates_dual_stack_bindings_for_same_port_and_pid() {
        let raw = vec![
            RawSocket {
                protocol: PortProtocol::Tcp,
                address: "::1".to_string(),
                ip_version: "v6",
                port: 3000,
                pid: 777,
            },
            RawSocket {
                protocol: PortProtocol::Tcp,
                address: "127.0.0.1".to_string(),
                ip_version: "v4",
                port: 3000,
                pid: 777,
            },
        ];
        let deduped = deduplicate_raw_sockets(raw);
        assert_eq!(deduped.len(), 1);
        let (proto, port, pid, addr, versions) = &deduped[0];
        assert_eq!(*proto, PortProtocol::Tcp);
        assert_eq!(*port, 3000);
        assert_eq!(*pid, 777);
        assert_eq!(addr, "127.0.0.1");
        assert_eq!(versions, &vec!["v4".to_string(), "v6".to_string()]);
    }
}
