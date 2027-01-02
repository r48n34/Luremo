use std::{fs, path::Path};

pub(crate) fn is_reparse_or_symlink(meta: &fs::Metadata) -> bool {
    let is_symlink = meta.file_type().is_symlink();
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        is_symlink || (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0)
    }
    #[cfg(not(windows))]
    {
        is_symlink
    }
}

pub(crate) fn strip_windows_extended_prefix(path: &Path) -> String {
    let s = path.to_string_lossy().into_owned();
    #[cfg(windows)]
    {
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{rest}")
        } else {
            s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
        }
    }
    #[cfg(not(windows))]
    {
        s
    }
}

// Only remove regular files with our exact staging names, older than one day.
pub(crate) fn sweep_media_temps(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for item in entries.flatten() {
        let name = item.file_name();
        let Some(stem) = name.to_str().and_then(|s| s.strip_suffix(".tmp")) else {
            continue;
        };
        let Some(id) = stem
            .strip_prefix(".luremo-rec-")
            .or_else(|| stem.strip_prefix(".luremo-gif-"))
        else {
            continue;
        };
        if !(id.len() == 24 && id.bytes().all(|b| b.is_ascii_alphanumeric())
            || id.len() == 36 && uuid::Uuid::parse_str(id).is_ok())
        {
            continue;
        }
        let Ok(meta) = fs::symlink_metadata(item.path()) else {
            continue;
        };
        if meta.is_file()
            && !is_reparse_or_symlink(&meta)
            && meta
                .modified()
                .ok()
                .and_then(|t| t.elapsed().ok())
                .is_some_and(|age| age.as_secs() > 86400)
        {
            let _ = fs::remove_file(item.path());
        }
    }
}

// A name chosen before encoding may have been taken by a concurrent export.
pub(crate) fn persist_output(
    file: tempfile::NamedTempFile,
    dest: &Path,
    overwrite: bool,
) -> Result<fs::File, String> {
    if overwrite {
        file.persist(dest)
    } else {
        file.persist_noclobber(dest)
    }
    .map_err(|e| format!("Could not finalize output: {e}"))
}
