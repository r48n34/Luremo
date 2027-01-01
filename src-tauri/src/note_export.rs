use crate::app_icons::is_unc_or_device_path;
use crate::require_main_or_note_window;
use serde::Deserialize;
use std::fs;
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use tauri::WebviewWindow;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

const MAX_EXPORT_BYTES: usize = 20 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportNoteTextRequest {
    pub text: String,
    pub output_path: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportNoteDocxRequest {
    pub title: String,
    pub markdown: String,
    pub output_path: String,
}

fn validate_export_output_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Output path is empty.".to_string());
    }
    if is_unc_or_device_path(trimmed) {
        return Err("Network/UNC paths are not allowed.".to_string());
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err("Output path must be absolute.".to_string());
    }
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create output directory: {e}"))?;
        }
    }
    Ok(path)
}

#[tauri::command]
pub async fn export_note_txt(
    window: WebviewWindow,
    request: ExportNoteTextRequest,
) -> Result<String, String> {
    require_main_or_note_window(&window)?;
    if request.text.len() > MAX_EXPORT_BYTES {
        return Err("Note content is too large to export as TXT.".to_string());
    }
    let output_path = validate_export_output_path(&request.output_path)?;
    let out_str = output_path.to_string_lossy().into_owned();
    let text = request.text;
    tauri::async_runtime::spawn_blocking(move || {
        write_export_atomic(&output_path, text.as_bytes(), "TXT file")
    })
    .await
    .map_err(|e| format!("TXT export task failed: {e}"))??;
    Ok(out_str)
}

#[tauri::command]
pub async fn export_note_docx(
    window: WebviewWindow,
    request: ExportNoteDocxRequest,
) -> Result<String, String> {
    require_main_or_note_window(&window)?;
    if request.markdown.len() > MAX_EXPORT_BYTES {
        return Err("Note content is too large to export as Word document.".to_string());
    }
    let output_path = validate_export_output_path(&request.output_path)?;
    let out_str = output_path.to_string_lossy().into_owned();
    let title = request.title;
    let markdown = request.markdown;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = build_docx_bytes(&title, &markdown)?;
        write_export_atomic(&output_path, &bytes, "Word document")
    })
    .await
    .map_err(|e| format!("Word export task failed: {e}"))??;
    Ok(out_str)
}

fn write_export_atomic(output_path: &Path, bytes: &[u8], label: &str) -> Result<(), String> {
    let parent = output_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let mut tmp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|e| format!("Failed to stage {label}: {e}"))?;
    tmp.write_all(bytes)
        .and_then(|()| tmp.flush())
        .map_err(|e| format!("Failed to write {label}: {e}"))?;
    let guard = crate::vault_guard::commit();
    guard.ensure_saved(output_path)?;
    tmp.persist(output_path)
        .map_err(|e| format!("Failed to save {label}: {e}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Minimal, standards-compliant OOXML (.docx) generator from Markdown/MDX
// ---------------------------------------------------------------------------

fn xml_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            // Strip illegal XML 1.0 control characters while preserving tab/newline/cr.
            c if (c as u32) < 0x20 && c != '\t' && c != '\n' && c != '\r' => {}
            c => out.push(c),
        }
    }
    out
}

#[derive(Default, Clone, Copy)]
struct RunStyle {
    bold: bool,
    italic: bool,
    strike: bool,
    underline: bool,
    code: bool,
    highlight: bool,
    link: bool,
}

fn push_run(out: &mut String, text: &str, style: RunStyle) {
    if text.is_empty() {
        return;
    }
    out.push_str("<w:r>");
    if style.bold
        || style.italic
        || style.strike
        || style.underline
        || style.code
        || style.highlight
        || style.link
    {
        out.push_str("<w:rPr>");
        if style.code {
            out.push_str(
                r#"<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/><w:shd w:val="clear" w:color="auto" w:fill="F4F4F5"/>"#,
            );
        }
        if style.bold {
            out.push_str("<w:b/>");
        }
        if style.italic {
            out.push_str("<w:i/>");
        }
        if style.strike {
            out.push_str("<w:strike/>");
        }
        if style.underline {
            out.push_str(r#"<w:u w:val="single"/>"#);
        }
        if style.highlight {
            out.push_str(r#"<w:highlight w:val="yellow"/>"#);
        }
        if style.link {
            out.push_str(r#"<w:color w:val="2563EB"/>"#);
            if !style.underline {
                out.push_str(r#"<w:u w:val="single"/>"#);
            }
        }
        out.push_str("</w:rPr>");
    }
    out.push_str(r#"<w:t xml:space="preserve">"#);
    out.push_str(&xml_escape(text));
    out.push_str("</w:t></w:r>");
}

const MAX_INLINE_DEPTH: usize = 16;

/// Renders inline Markdown syntax into OOXML `<w:r>` runs.
fn render_inline_runs(out: &mut String, text: &str, base: RunStyle) {
    render_inline_runs_inner(out, text, base, 0);
}

fn render_inline_runs_inner(out: &mut String, text: &str, base: RunStyle, depth: usize) {
    if depth >= MAX_INLINE_DEPTH {
        push_run(out, text, base);
        return;
    }
    let bytes = text.as_bytes();
    let len = bytes.len();
    let mut i = 0;
    let mut plain_start = 0;
    // Once a delimiter fails to match from position `i`, no later position can match it either.
    let mut no_backtick = false;
    let mut no_wikilink_end = false;
    let mut no_rbracket = false;
    let mut no_rparen = false;
    let mut no_u_close = false;
    let mut no_dstar = false;
    let mut no_dunder = false;
    let mut no_tilde = false;
    let mut no_eq = false;
    let mut no_star = false;

    let flush_plain = |out: &mut String, start: usize, end: usize| {
        if end > start {
            push_run(out, &text[start..end], base);
        }
    };

    while i < len {
        // Inline code: `code`
        if bytes[i] == b'`' && !no_backtick {
            if let Some(rel_end) = text[i + 1..].find('`') {
                let end = i + 1 + rel_end;
                flush_plain(out, plain_start, i);
                let mut st = base;
                st.code = true;
                push_run(out, &text[i + 1..end], st);
                i = end + 1;
                plain_start = i;
                continue;
            }
            no_backtick = true;
        }

        // Wikilink: [[target|alias]] or [[target]]
        if i + 1 < len && bytes[i] == b'[' && bytes[i + 1] == b'[' && !no_wikilink_end {
            if let Some(rel_end) = text[i + 2..].find("]]") {
                let inner = &text[i + 2..i + 2 + rel_end];
                if !inner.contains('\n') {
                    flush_plain(out, plain_start, i);
                    let label = match inner.split_once('|') {
                        Some((_, alias)) if !alias.trim().is_empty() => alias.trim(),
                        _ => inner.trim(),
                    };
                    let mut st = base;
                    st.link = true;
                    push_run(out, label, st);
                    i = i + 2 + rel_end + 2;
                    plain_start = i;
                    continue;
                }
            } else {
                no_wikilink_end = true;
            }
        }

        // Markdown link: [label](url)
        if bytes[i] == b'[' && !no_rbracket {
            if let Some(close_bracket) = text[i + 1..].find(']') {
                let after_bracket = i + 1 + close_bracket + 1;
                if after_bracket < len && bytes[after_bracket] == b'(' && !no_rparen {
                    if let Some(close_paren) = text[after_bracket + 1..].find(')') {
                        let label = &text[i + 1..i + 1 + close_bracket];
                        let url = &text[after_bracket + 1..after_bracket + 1 + close_paren];
                        if !label.contains('\n') && !url.contains('\n') {
                            flush_plain(out, plain_start, i);
                            let mut st = base;
                            st.link = true;
                            push_run(out, if label.is_empty() { url } else { label }, st);
                            i = after_bracket + 1 + close_paren + 1;
                            plain_start = i;
                            continue;
                        }
                    } else {
                        no_rparen = true;
                    }
                }
            } else {
                no_rbracket = true;
            }
        }

        // Underline HTML tag: <u>...</u>
        if text[i..].starts_with("<u>") && !no_u_close {
            if let Some(rel_end) = text[i + 3..].find("</u>") {
                flush_plain(out, plain_start, i);
                let mut st = base;
                st.underline = true;
                render_inline_runs_inner(out, &text[i + 3..i + 3 + rel_end], st, depth + 1);
                i = i + 3 + rel_end + 4;
                plain_start = i;
                continue;
            }
            no_u_close = true;
        }

        // Bold: **text** or __text__
        if i + 1 < len
            && ((bytes[i] == b'*' && bytes[i + 1] == b'*' && !no_dstar)
                || (bytes[i] == b'_' && bytes[i + 1] == b'_' && !no_dunder))
        {
            let delim = &text[i..i + 2];
            if let Some(rel_end) = text[i + 2..].find(delim) {
                if rel_end > 0 {
                    flush_plain(out, plain_start, i);
                    let mut st = base;
                    st.bold = true;
                    render_inline_runs_inner(out, &text[i + 2..i + 2 + rel_end], st, depth + 1);
                    i = i + 2 + rel_end + 2;
                    plain_start = i;
                    continue;
                }
            } else if bytes[i] == b'*' {
                no_dstar = true;
            } else {
                no_dunder = true;
            }
        }

        // Strikethrough: ~~text~~
        if i + 1 < len && bytes[i] == b'~' && bytes[i + 1] == b'~' && !no_tilde {
            if let Some(rel_end) = text[i + 2..].find("~~") {
                if rel_end > 0 {
                    flush_plain(out, plain_start, i);
                    let mut st = base;
                    st.strike = true;
                    render_inline_runs_inner(out, &text[i + 2..i + 2 + rel_end], st, depth + 1);
                    i = i + 2 + rel_end + 2;
                    plain_start = i;
                    continue;
                }
            } else {
                no_tilde = true;
            }
        }

        // Highlight: ==text==
        if i + 1 < len && bytes[i] == b'=' && bytes[i + 1] == b'=' && !no_eq {
            if let Some(rel_end) = text[i + 2..].find("==") {
                if rel_end > 0 {
                    flush_plain(out, plain_start, i);
                    let mut st = base;
                    st.highlight = true;
                    render_inline_runs_inner(out, &text[i + 2..i + 2 + rel_end], st, depth + 1);
                    i = i + 2 + rel_end + 2;
                    plain_start = i;
                    continue;
                }
            } else {
                no_eq = true;
            }
        }

        // Italic: *text*
        if bytes[i] == b'*' && (i + 1 >= len || bytes[i + 1] != b'*') && !no_star {
            if let Some(rel_end) = text[i + 1..].find('*') {
                if rel_end > 0 && !text[i + 1..i + 1 + rel_end].starts_with(' ') {
                    flush_plain(out, plain_start, i);
                    let mut st = base;
                    st.italic = true;
                    render_inline_runs_inner(out, &text[i + 1..i + 1 + rel_end], st, depth + 1);
                    i = i + 1 + rel_end + 1;
                    plain_start = i;
                    continue;
                }
            } else {
                no_star = true;
            }
        }

        // Advance by one UTF-8 character.
        let ch = text[i..].chars().next().unwrap();
        i += ch.len_utf8();
    }

    flush_plain(out, plain_start, len);
}

fn is_horizontal_rule(trimmed: &str) -> bool {
    if trimmed.len() < 3 {
        return false;
    }
    let first = trimmed.chars().next().unwrap();
    if first != '-' && first != '*' && first != '_' {
        return false;
    }
    let mut count = 0usize;
    for ch in trimmed.chars() {
        if ch == first {
            count += 1;
        } else if ch != ' ' && ch != '\t' {
            return false;
        }
    }
    count >= 3
}

fn is_table_separator(line: &str) -> bool {
    let trimmed = line.trim();
    if !trimmed.contains('-') {
        return false;
    }
    let stripped = trimmed.trim_matches('|');
    if stripped.is_empty() {
        return false;
    }
    stripped.split('|').all(|cell| {
        let c = cell.trim();
        !c.is_empty()
            && c.chars().all(|ch| ch == '-' || ch == ':' || ch == ' ')
            && c.contains('-')
    })
}

fn split_table_row(line: &str) -> Vec<String> {
    let trimmed = line.trim();
    let inner = trimmed.strip_prefix('|').unwrap_or(trimmed);
    let inner = inner.strip_suffix('|').unwrap_or(inner);
    inner.split('|').map(|c| c.trim().to_string()).collect()
}

fn parse_fence_open(line: &str) -> Option<(char, usize)> {
    let trimmed = line.trim_start();
    if line.len() - trimmed.len() > 3 {
        return None;
    }
    let first = trimmed.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let count = trimmed.chars().take_while(|&c| c == first).count();
    if count >= 3 {
        Some((first, count))
    } else {
        None
    }
}

fn push_paragraph(body: &mut String, ppr: &str, text: &str, base: RunStyle) {
    body.push_str("<w:p>");
    if !ppr.is_empty() {
        body.push_str("<w:pPr>");
        body.push_str(ppr);
        body.push_str("</w:pPr>");
    }
    render_inline_runs(body, text, base);
    body.push_str("</w:p>");
}

fn render_markdown_to_word_body(title: &str, markdown: &str) -> String {
    let mut body = String::with_capacity(markdown.len() * 2 + 512);
    let normalized = markdown.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = normalized.split('\n').collect();
    let mut idx = 0usize;

    // Optional YAML frontmatter at line 0
    if lines.first().map(|l| l.trim()) == Some("---") {
        if let Some(end_rel) = lines[1..].iter().position(|l| l.trim() == "---") {
            let end_idx = 1 + end_rel;
            let mut fm_rows: Vec<(&str, &str)> = Vec::new();
            for &fm_line in &lines[1..end_idx] {
                if let Some((k, v)) = fm_line.split_once(':') {
                    let key = k.trim();
                    if !key.is_empty() {
                        fm_rows.push((key, v.trim()));
                    }
                }
            }
            if !fm_rows.is_empty() {
                body.push_str("<w:p><w:pPr><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F8FAFC\"/><w:pBdr><w:top w:val=\"single\" w:sz=\"4\" w:space=\"4\" w:color=\"E4E4E7\"/><w:bottom w:val=\"single\" w:sz=\"4\" w:space=\"4\" w:color=\"E4E4E7\"/><w:left w:val=\"single\" w:sz=\"4\" w:space=\"6\" w:color=\"E4E4E7\"/><w:right w:val=\"single\" w:sz=\"4\" w:space=\"6\" w:color=\"E4E4E7\"/></w:pBdr><w:spacing w:after=\"160\"/></w:pPr>");
                for (r_idx, (k, v)) in fm_rows.iter().enumerate() {
                    if r_idx > 0 {
                        body.push_str("<w:r><w:br/></w:r>");
                    }
                    push_run(
                        &mut body,
                        &format!("{k}: "),
                        RunStyle {
                            bold: true,
                            ..Default::default()
                        },
                    );
                    push_run(&mut body, v, RunStyle::default());
                }
                body.push_str("</w:p>");
            }
            idx = end_idx + 1;
        }
    }

    let mut has_any_content = false;

    while idx < lines.len() {
        let line = lines[idx];
        let trimmed = line.trim();

        if trimmed.is_empty() {
            idx += 1;
            continue;
        }

        // Skip top-level MDX import/export lines
        if (trimmed.starts_with("import ") && trimmed.contains(" from "))
            || trimmed.starts_with("export const ")
            || trimmed.starts_with("export default ")
        {
            idx += 1;
            continue;
        }

        // Fenced code block
        if let Some((fence_char, fence_len)) = parse_fence_open(line) {
            idx += 1;
            let mut code_lines: Vec<&str> = Vec::new();
            while idx < lines.len() {
                let cur = lines[idx];
                let cur_trimmed = cur.trim_start();
                let count = cur_trimmed.chars().take_while(|&c| c == fence_char).count();
                if count >= fence_len && cur_trimmed[count..].trim().is_empty() {
                    idx += 1;
                    break;
                }
                code_lines.push(cur);
                idx += 1;
            }
            has_any_content = true;
            body.push_str(
                r#"<w:p><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F4F4F5"/><w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="E4E4E7"/><w:bottom w:val="single" w:sz="4" w:space="6" w:color="E4E4E7"/><w:left w:val="single" w:sz="4" w:space="8" w:color="E4E4E7"/><w:right w:val="single" w:sz="4" w:space="8" w:color="E4E4E7"/></w:pBdr><w:spacing w:before="120" w:after="160" w:line="260" w:lineRule="auto"/></w:pPr>"#,
            );
            for (c_idx, c_line) in code_lines.iter().enumerate() {
                if c_idx > 0 {
                    body.push_str("<w:r><w:br/></w:r>");
                }
                body.push_str(
                    r#"<w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:t xml:space="preserve">"#,
                );
                body.push_str(&xml_escape(c_line));
                body.push_str("</w:t></w:r>");
            }
            body.push_str("</w:p>");
            continue;
        }

        // Headings (# to ######)
        let hashes = trimmed.chars().take_while(|&c| c == '#').count();
        if (1..=6).contains(&hashes) && trimmed.as_bytes().get(hashes) == Some(&b' ') {
            let heading_text = trimmed[hashes + 1..].trim();
            has_any_content = true;
            let style_id = match hashes {
                1 => "Heading1",
                2 => "Heading2",
                3 => "Heading3",
                _ => "Heading4",
            };
            push_paragraph(
                &mut body,
                &format!(r#"<w:pStyle w:val="{style_id}"/>"#),
                heading_text,
                RunStyle::default(),
            );
            idx += 1;
            continue;
        }

        // Horizontal rule
        if is_horizontal_rule(trimmed) {
            has_any_content = true;
            body.push_str(
                r#"<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D4D4D8"/></w:pBdr><w:spacing w:before="120" w:after="120"/></w:pPr></w:p>"#,
            );
            idx += 1;
            continue;
        }

        // GFM Table
        if trimmed.contains('|')
            && idx + 1 < lines.len()
            && is_table_separator(lines[idx + 1])
        {
            let headers = split_table_row(line);
            idx += 2;
            let mut rows: Vec<Vec<String>> = Vec::new();
            while idx < lines.len() {
                let row_line = lines[idx].trim();
                if row_line.is_empty() || !row_line.contains('|') {
                    break;
                }
                rows.push(split_table_row(row_line));
                idx += 1;
            }
            has_any_content = true;
            let col_count = headers
                .len()
                .max(rows.iter().map(|r| r.len()).max().unwrap_or(0))
                .max(1);
            body.push_str(
                r#"<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="D4D4D8"/><w:left w:val="single" w:sz="4" w:space="0" w:color="D4D4D8"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="D4D4D8"/><w:right w:val="single" w:sz="4" w:space="0" w:color="D4D4D8"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="D4D4D8"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="D4D4D8"/></w:tblBorders></w:tblPr>"#,
            );
            // Header row
            body.push_str("<w:tr><w:trPr><w:tblHeader/></w:trPr>");
            for c in 0..col_count {
                let cell = headers.get(c).map(|s| s.as_str()).unwrap_or("");
                body.push_str(
                    r#"<w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F4F4F5"/></w:tcPr>"#,
                );
                push_paragraph(
                    &mut body,
                    r#"<w:spacing w:before="40" w:after="40"/>"#,
                    cell,
                    RunStyle {
                        bold: true,
                        ..Default::default()
                    },
                );
                body.push_str("</w:tc>");
            }
            body.push_str("</w:tr>");
            // Body rows
            for row in rows {
                body.push_str("<w:tr>");
                for c in 0..col_count {
                    let cell = row.get(c).map(|s| s.as_str()).unwrap_or("");
                    body.push_str("<w:tc>");
                    push_paragraph(
                        &mut body,
                        r#"<w:spacing w:before="40" w:after="40"/>"#,
                        cell,
                        RunStyle::default(),
                    );
                    body.push_str("</w:tc>");
                }
                body.push_str("</w:tr>");
            }
            body.push_str("</w:tbl>");
            // Trailing spacer paragraph after table (required by Word if table is last element)
            body.push_str(r#"<w:p><w:pPr><w:spacing w:before="0" w:after="80"/></w:pPr></w:p>"#);
            continue;
        }

        // Blockquote
        if trimmed.starts_with('>') {
            let mut quote_lines: Vec<&str> = Vec::new();
            while idx < lines.len() {
                let cur = lines[idx].trim();
                if let Some(rest) = cur.strip_prefix('>') {
                    quote_lines.push(rest.trim_start());
                    idx += 1;
                } else {
                    break;
                }
            }
            has_any_content = true;
            let joined = quote_lines.join(" ");
            push_paragraph(
                &mut body,
                r#"<w:ind w:left="480"/><w:shd w:val="clear" w:color="auto" w:fill="F8FAFC"/><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="2563EB"/></w:pBdr><w:spacing w:before="80" w:after="120"/>"#,
                &joined,
                RunStyle {
                    italic: true,
                    ..Default::default()
                },
            );
            continue;
        }

        // Unordered / Task list item
        if let Some(rest) = trimmed
            .strip_prefix("- ")
            .or_else(|| trimmed.strip_prefix("* "))
            .or_else(|| trimmed.strip_prefix("+ "))
        {
            has_any_content = true;
            let indent_spaces = line.chars().take_while(|&c| c == ' ' || c == '\t').count();
            let left_twips = 360 + (indent_spaces / 2).min(6) * 240;
            let (prefix, item_text) = if let Some(t) = rest
                .strip_prefix("[x] ")
                .or_else(|| rest.strip_prefix("[X] "))
            {
                ("☑  ", t)
            } else if let Some(t) = rest.strip_prefix("[ ] ") {
                ("☐  ", t)
            } else {
                ("•  ", rest)
            };
            body.push_str(&format!(
                r#"<w:p><w:pPr><w:ind w:left="{left_twips}" w:hanging="240"/><w:spacing w:before="20" w:after="60"/></w:pPr>"#
            ));
            push_run(&mut body, prefix, RunStyle::default());
            render_inline_runs(&mut body, item_text, RunStyle::default());
            body.push_str("</w:p>");
            idx += 1;
            continue;
        }

        // Ordered list item: `1. text`
        if let Some(dot_pos) = trimmed.find(". ") {
            let num_part = &trimmed[..dot_pos];
            if !num_part.is_empty() && num_part.chars().all(|c| c.is_ascii_digit()) {
                has_any_content = true;
                let indent_spaces = line.chars().take_while(|&c| c == ' ' || c == '\t').count();
                let left_twips = 360 + (indent_spaces / 2).min(6) * 240;
                let item_text = &trimmed[dot_pos + 2..];
                body.push_str(&format!(
                    r#"<w:p><w:pPr><w:ind w:left="{left_twips}" w:hanging="280"/><w:spacing w:before="20" w:after="60"/></w:pPr>"#
                ));
                push_run(&mut body, &format!("{num_part}. "), RunStyle::default());
                render_inline_runs(&mut body, item_text, RunStyle::default());
                body.push_str("</w:p>");
                idx += 1;
                continue;
            }
        }

        // Regular paragraph (merge consecutive plain lines until blank or block start)
        let mut para_lines: Vec<&str> = vec![trimmed];
        idx += 1;
        while idx < lines.len() {
            let next = lines[idx];
            let next_trim = next.trim();
            if next_trim.is_empty()
                || parse_fence_open(next).is_some()
                || next_trim.starts_with('#')
                || next_trim.starts_with('>')
                || is_horizontal_rule(next_trim)
                || next_trim.starts_with("- ")
                || next_trim.starts_with("* ")
                || next_trim.starts_with("+ ")
                || (next_trim.contains('|')
                    && idx + 1 < lines.len()
                    && is_table_separator(lines[idx + 1]))
            {
                break;
            }
            para_lines.push(next_trim);
            idx += 1;
        }
        has_any_content = true;
        let joined = para_lines.join(" ");
        push_paragraph(
            &mut body,
            r#"<w:spacing w:before="40" w:after="120"/>"#,
            &joined,
            RunStyle::default(),
        );
    }

    if !has_any_content {
        push_paragraph(
            &mut body,
            r#"<w:pStyle w:val="Heading1"/>"#,
            if title.trim().is_empty() {
                "Note"
            } else {
                title.trim()
            },
            RunStyle::default(),
        );
    }

    body
}

pub fn build_docx_bytes(title: &str, markdown: &str) -> Result<Vec<u8>, String> {
    let body_xml = render_markdown_to_word_body(title, markdown);

    let document_xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    {body_xml}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>"#
    );

    let content_types_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>"#;

    let root_rels_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"#;

    let doc_rels_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"#;

    let styles_xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft YaHei" w:cs="Calibri"/>
        <w:sz w:val="22"/>
        <w:szCs w:val="22"/>
        <w:color w:val="18181B"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="120" w:line="276" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="240" w:after="120"/>
      <w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="E4E4E7"/></w:pBdr>
    </w:pPr>
    <w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/><w:color w:val="09090B"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="200" w:after="100"/>
    </w:pPr>
    <w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/><w:color w:val="09090B"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="160" w:after="80"/>
    </w:pPr>
    <w:rPr><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/><w:color w:val="09090B"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading4">
    <w:name w:val="heading 4"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="140" w:after="60"/>
    </w:pPr>
    <w:rPr><w:b/><w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="27272A"/></w:rPr>
  </w:style>
</w:styles>"#;

    let mut cursor = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut cursor);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        for (name, content) in [
            ("[Content_Types].xml", content_types_xml),
            ("_rels/.rels", root_rels_xml),
            ("word/_rels/document.xml.rels", doc_rels_xml),
            ("word/styles.xml", styles_xml),
            ("word/document.xml", document_xml.as_str()),
        ] {
            zip.start_file(name, opts)
                .map_err(|e| format!("Failed to add {name} to DOCX archive: {e}"))?;
            zip.write_all(content.as_bytes())
                .map_err(|e| format!("Failed to write {name} to DOCX archive: {e}"))?;
        }
        zip.finish()
            .map_err(|e| format!("Failed to finalize DOCX archive: {e}"))?;
    }

    Ok(cursor.into_inner())
}

#[cfg(test)]
mod tests {
    use super::{build_docx_bytes, validate_export_output_path};
    use std::io::Read;

    #[test]
    fn rejects_invalid_output_paths() {
        assert!(validate_export_output_path("").is_err());
        assert!(validate_export_output_path("relative/out.txt").is_err());
    }

    #[test]
    fn builds_valid_docx_archive_with_markdown_elements() {
        let md = "---\ntitle: Spec\n---\n\n# Heading 1\n\nHello **bold**, *italic*, `code`, ==mark==, and [[Wiki|Link]].\n\n- [x] Done\n- [ ] Todo\n\n| Col A | Col B |\n| --- | --- |\n| 1 | 2 |\n\n```rs\nfn main() {}\n```\n";
        let bytes = build_docx_bytes("Spec", md).expect("docx should build");
        assert!(bytes.starts_with(b"PK"));

        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        let mut doc_xml = String::new();
        archive
            .by_name("word/document.xml")
            .unwrap()
            .read_to_string(&mut doc_xml)
            .unwrap();

        assert!(doc_xml.contains("Heading1"));
        assert!(doc_xml.contains("<w:b/>"));
        assert!(doc_xml.contains("<w:i/>"));
        assert!(doc_xml.contains(r#"<w:highlight w:val="yellow"/>"#));
        assert!(doc_xml.contains("☑  "));
        assert!(doc_xml.contains("<w:tbl>"));
        assert!(doc_xml.contains("fn main() {}"));
    }

    #[test]
    fn deeply_nested_inline_markers_do_not_overflow() {
        let mut md = String::new();
        for _ in 0..100 {
            md.push_str("**<u>");
        }
        md.push_str("deep");
        for _ in 0..100 {
            md.push_str("</u>**");
        }
        let bytes = build_docx_bytes("Depth", &md).expect("deeply nested docx should build");
        assert!(bytes.starts_with(b"PK"));
    }

    #[test]
    fn repeated_unclosed_inline_markers_finish_linearly() {
        use super::{render_inline_runs_inner, RunStyle};
        let mut out = String::new();
        let md = format!("{}*`", "[".repeat(50_000));
        let started = std::time::Instant::now();
        render_inline_runs_inner(&mut out, &md, RunStyle::default(), 0);
        assert!(out.contains("[[[[["));
        assert!(
            started.elapsed() < std::time::Duration::from_millis(500),
            "expected linear-time inline parsing, took {:?}",
            started.elapsed()
        );
    }
}
