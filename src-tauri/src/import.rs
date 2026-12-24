use crate::db::IndexDb;
use crate::vault::{create_note, now_ts, write_file_in_vault, SelfWriteTracker};
use flate2::read::DeflateDecoder;
use quick_xml::events::Event;
use quick_xml::reader::Reader;
use quick_xml::XmlVersion;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportResult {
    pub imported: usize,
    pub note_ids: Vec<String>,
    pub errors: Vec<String>,
}

/* ===================== Minimal ZIP reader (docx = zip archive) ===================== */

fn le16(data: &[u8], off: usize) -> Option<u16> {
    data.get(off..off + 2)
        .map(|b| u16::from_le_bytes([b[0], b[1]]))
}

fn le32(data: &[u8], off: usize) -> Option<u32> {
    data.get(off..off + 4)
        .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

fn find_eocd(data: &[u8]) -> Option<usize> {
    if data.len() < 22 {
        return None;
    }
    let min = data.len().saturating_sub(65557);
    let mut i = data.len() - 22;
    loop {
        if data[i] == 0x50 && data[i + 1] == 0x4b && data[i + 2] == 0x05 && data[i + 3] == 0x06 {
            return Some(i);
        }
        if i == min {
            return None;
        }
        i -= 1;
    }
}

const MAX_ZIP_ENTRY_BYTES: usize = 64 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES: usize = 256 * 1024 * 1024;

#[derive(Debug, Clone)]
struct ZipEntry {
    name: String,
    method: u16,
    comp_size: usize,
    local_off: usize,
}

fn decode_zip_entry_name(raw: &[u8], utf8_flag: bool) -> String {
    if utf8_flag {
        return String::from_utf8_lossy(raw).into_owned();
    }
    match std::str::from_utf8(raw) {
        Ok(s) => s.to_string(),
        Err(_) => {
            let (cow, _, _) = encoding_rs::GBK.decode(raw);
            cow.into_owned()
        }
    }
}

fn list_zip_entries(data: &[u8]) -> Option<Vec<ZipEntry>> {
    let eocd = find_eocd(data)?;
    let count = le16(data, eocd + 10)? as usize;
    let mut off = le32(data, eocd + 16)? as usize;
    let mut entries = Vec::with_capacity(count.min(4096));

    for _ in 0..count {
        if off + 46 > data.len() || le32(data, off)? != 0x0201_4b50 {
            return None;
        }
        let flags = le16(data, off + 8)?;
        let method = le16(data, off + 10)?;
        let comp_size = le32(data, off + 20)? as usize;
        let name_len = le16(data, off + 28)? as usize;
        let extra_len = le16(data, off + 30)? as usize;
        let comment_len = le16(data, off + 32)? as usize;
        let local_off = le32(data, off + 42)? as usize;
        let name_start = off + 46;
        let name_end = name_start + name_len;
        if name_end > data.len() {
            return None;
        }
        let name = decode_zip_entry_name(&data[name_start..name_end], flags & 0x0800 != 0);
        entries.push(ZipEntry {
            name,
            method,
            comp_size,
            local_off,
        });
        off = name_end + extra_len + comment_len;
    }
    Some(entries)
}

fn read_zip_entry_data(data: &[u8], entry: &ZipEntry) -> Option<Vec<u8>> {
    let off = entry.local_off;
    if off + 30 > data.len() || le32(data, off)? != 0x0403_4b50 {
        return None;
    }
    let l_name = le16(data, off + 26)? as usize;
    let l_extra = le16(data, off + 28)? as usize;
    let start = off + 30 + l_name + l_extra;
    let end = start.checked_add(entry.comp_size)?;
    if end > data.len() {
        return None;
    }
    let comp = &data[start..end];
    match entry.method {
        0 => {
            if comp.len() > MAX_ZIP_ENTRY_BYTES {
                return None;
            }
            Some(comp.to_vec())
        }
        8 => {
            let decoder = DeflateDecoder::new(comp);
            let mut out = Vec::with_capacity(entry.comp_size.min(1 << 20));
            let mut limited = decoder.take((MAX_ZIP_ENTRY_BYTES + 1) as u64);
            limited.read_to_end(&mut out).ok()?;
            if out.len() > MAX_ZIP_ENTRY_BYTES {
                return None;
            }
            Some(out)
        }
        _ => None,
    }
}

fn read_zip_entry(data: &[u8], wanted: &str) -> Option<Vec<u8>> {
    let entries = list_zip_entries(data)?;
    let entry = entries.iter().find(|e| e.name == wanted)?;
    read_zip_entry_data(data, entry)
}

/* ============================ DOCX -> Markdown ============================ */

fn attr_value(e: &quick_xml::events::BytesStart, name: &str) -> Option<String> {
    for a in e.attributes().flatten() {
        if a.key.local_name().as_ref() == name || a.key.as_ref() == name {
            if let Ok(v) = a.normalized_value(XmlVersion::Implicit1_0) {
                return Some(v.into_owned());
            }
        }
    }
    None
}

fn parse_rels(xml: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut reader = Reader::from_str(xml);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                if e.local_name().as_ref() == "Relationship" {
                    if let (Some(id), Some(target)) = (attr_value(&e, "Id"), attr_value(&e, "Target"))
                    {
                        if target.starts_with("http://") || target.starts_with("https://") {
                            map.insert(id, target);
                        }
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    map
}

fn decode_ref(name: &str) -> String {
    match name {
        "amp" => "&".to_string(),
        "lt" => "<".to_string(),
        "gt" => ">".to_string(),
        "quot" => "\"".to_string(),
        "apos" => "'".to_string(),
        _ => {
            if let Some(rest) = name.strip_prefix("#x").or_else(|| name.strip_prefix("#X")) {
                u32::from_str_radix(rest, 16)
                    .ok()
                    .and_then(char::from_u32)
                    .map(|c| c.to_string())
                    .unwrap_or_default()
            } else if let Some(rest) = name.strip_prefix('#') {
                rest.parse::<u32>()
                    .ok()
                    .and_then(char::from_u32)
                    .map(|c| c.to_string())
                    .unwrap_or_default()
            } else {
                String::new()
            }
        }
    }
}

struct DocxState {
    md: Vec<String>,
    para: String,
    style: String,
    is_list: bool,
    in_rpr: bool,
    in_text: bool,
    run_text: String,
    run_bold: bool,
    run_italic: bool,
    in_hyperlink: bool,
    hyperlink_start: usize,
    hyperlink_rid: String,
}

impl DocxState {
    fn new() -> Self {
        Self {
            md: Vec::new(),
            para: String::new(),
            style: String::new(),
            is_list: false,
            in_rpr: false,
            in_text: false,
            run_text: String::new(),
            run_bold: false,
            run_italic: false,
            in_hyperlink: false,
            hyperlink_start: 0,
            hyperlink_rid: String::new(),
        }
    }

    fn reset_para(&mut self) {
        self.para.clear();
        self.style.clear();
        self.is_list = false;
    }

    fn reset_run(&mut self) {
        self.run_text.clear();
        self.run_bold = false;
        self.run_italic = false;
    }

    fn flush_run(&mut self) {
        if self.run_text.is_empty() {
            return;
        }
        let text = std::mem::take(&mut self.run_text);
        let lead_ws: String = text
            .chars()
            .take_while(|c| c.is_whitespace())
            .collect();
        let trail_ws: String = text
            .chars()
            .rev()
            .take_while(|c| c.is_whitespace())
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        let core = text.trim();
        if core.is_empty() {
            self.para.push_str(&text);
            return;
        }
        self.para.push_str(&lead_ws);
        if self.run_bold && self.run_italic {
            self.para.push_str(&format!("***{}***", core));
        } else if self.run_bold {
            self.para.push_str(&format!("**{}**", core));
        } else if self.run_italic {
            self.para.push_str(&format!("*{}*", core));
        } else {
            self.para.push_str(core);
        }
        self.para.push_str(&trail_ws);
    }

    fn finish_para(&mut self) {
        let raw = std::mem::take(&mut self.para);
        let text = raw.trim_end();
        let style = self.style.to_lowercase();
        let is_list = self.is_list;
        self.style.clear();
        self.is_list = false;
        if text.trim().is_empty() {
            return;
        }

        let heading_level = if style == "title" {
            Some(1)
        } else if style.contains("heading") || style.contains("标题") {
            let digits: String = style.chars().filter(|c| c.is_ascii_digit()).collect();
            let level = digits.parse::<usize>().unwrap_or(1).clamp(1, 4);
            Some(level)
        } else {
            None
        };

        if let Some(level) = heading_level {
            let clean = text.trim().replace('\n', " ");
            self.md.push(format!("{} {}", "#".repeat(level), clean));
        } else if is_list {
            for line in text.lines() {
                let line = line.trim();
                if !line.is_empty() {
                    self.md.push(format!("- {}", line));
                }
            }
        } else {
            self.md.push(text.to_string());
        }
    }
}

pub fn parse_docx_document_xml(xml: &str, rels: &HashMap<String, String>) -> String {
    let mut reader = Reader::from_str(xml);
    let mut st = DocxState::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.local_name().as_ref().to_string();
                match name.as_str() {
                    "p" => {
                        st.reset_para();
                        st.review_para_style();
                    }
                    "pStyle" => {
                        if let Some(v) = attr_value(&e, "val") {
                            st.style = v;
                        }
                    }
                    "numPr" => st.is_list = true,
                    "r" => st.reset_run(),
                    "rPr" => st.in_rpr = true,
                    "b" => {
                        if st.in_rpr && !is_false_attr(&e) {
                            st.run_bold = true;
                        }
                    }
                    "i" => {
                        if st.in_rpr && !is_false_attr(&e) {
                            st.run_italic = true;
                        }
                    }
                    "t" => st.in_text = true,
                    "tab" => {
                        if st.in_text {
                            st.run_text.push(' ');
                        } else {
                            st.flush_run();
                            st.para.push(' ');
                        }
                    }
                    "br" | "cr" => {
                        st.flush_run();
                        st.para.push('\n');
                    }
                    "hyperlink" => {
                        st.in_hyperlink = true;
                        st.hyperlink_start = st.para.len();
                        st.hyperlink_rid = attr_value(&e, "id").unwrap_or_default();
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let name = e.local_name().as_ref().to_string();
                match name.as_str() {
                    "pStyle" => {
                        if let Some(v) = attr_value(&e, "val") {
                            st.style = v;
                        }
                    }
                    "numPr" => st.is_list = true,
                    "b" => {
                        if st.in_rpr && !is_false_attr(&e) {
                            st.run_bold = true;
                        }
                    }
                    "i" => {
                        if st.in_rpr && !is_false_attr(&e) {
                            st.run_italic = true;
                        }
                    }
                    "tab" => {
                        st.flush_run();
                        st.para.push(' ');
                    }
                    "br" | "cr" => {
                        st.flush_run();
                        st.para.push('\n');
                    }
                    _ => {}
                }
            }
            Ok(Event::End(e)) => {
                let name = e.local_name().as_ref().to_string();
                match name.as_str() {
                    "p" => {
                        st.flush_run();
                        st.finish_para();
                    }
                    "r" => st.flush_run(),
                    "rPr" => st.in_rpr = false,
                    "t" => st.in_text = false,
                    "hyperlink" => {
                        if st.in_hyperlink {
                            st.flush_run();
                            let link_text = st.para[st.hyperlink_start.min(st.para.len())..].to_string();
                            if let Some(target) = rels.get(&st.hyperlink_rid) {
                                let label = if link_text.trim().is_empty() {
                                    target.clone()
                                } else {
                                    link_text.trim().to_string()
                                };
                                st.para.truncate(st.hyperlink_start);
                                st.para.push_str(&format!("[{}]({})", label, target));
                            }
                            st.in_hyperlink = false;
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Text(e)) => {
                if st.in_text {
                    let text = e.xml_content(XmlVersion::Implicit1_0).into_owned();
                    st.run_text.push_str(&text);
                }
            }
            Ok(Event::GeneralRef(e)) => {
                if st.in_text {
                    let decoded = decode_ref(&e);
                    st.run_text.push_str(&decoded);
                }
            }
            Ok(Event::CData(e)) => {
                if st.in_text {
                    st.run_text.push_str(&e.xml10_content());
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    st.flush_run();
    st.finish_para();

    st.md
        .into_iter()
        .map(|p| p.trim_end().to_string())
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

impl DocxState {
    fn review_para_style(&mut self) {
        // styles are read via pStyle events after <w:p> starts; nothing to pre-read.
    }
}

fn is_false_attr(e: &quick_xml::events::BytesStart) -> bool {
    matches!(
        attr_value(e, "val").as_deref(),
        Some("0") | Some("false") | Some("off")
    )
}

pub fn docx_to_markdown(bytes: &[u8]) -> Result<String, String> {
    let doc = read_zip_entry(bytes, "word/document.xml")
        .ok_or_else(|| "无法读取 Word 文档内容（word/document.xml）".to_string())?;
    let xml = String::from_utf8_lossy(&doc).into_owned();
    let rels = read_zip_entry(bytes, "word/_rels/document.xml.rels")
        .map(|b| parse_rels(&String::from_utf8_lossy(&b)))
        .unwrap_or_default();
    let md = parse_docx_document_xml(&xml, &rels);
    Ok(md)
}

/* ============================ Import pipeline ============================ */

/// Split a document into `(frontmatter_block_with_delimiters, body)`.
pub fn split_yaml_frontmatter(raw: &str) -> (String, String) {
    let norm = raw.replace("\r\n", "\n");
    let trimmed = norm.strip_prefix('\u{feff}').unwrap_or(&norm);
    if trimmed.starts_with("---\n") {
        if let Some(end) = trimmed[4..].find("\n---\n") {
            let front = &trimmed[4..4 + end];
            // Only strip simple YAML metadata blocks (not horizontal rules in long docs)
            if front.lines().count() <= 30
                && front
                    .lines()
                    .all(|l| l.trim().is_empty() || l.contains(':') || l.trim_start().starts_with('-'))
            {
                let prefix = trimmed[..4 + end + 5].to_string();
                let body = trimmed[4 + end + 5..].to_string();
                return (prefix, body);
            }
        } else if trimmed.trim_end() == "---" {
            return (trimmed.to_string(), String::new());
        }
    }
    (String::new(), trimmed.to_string())
}

pub fn strip_yaml_frontmatter(raw: &str) -> String {
    split_yaml_frontmatter(raw).1
}

/// Convert an external Markdown / Word file into `(fallback_title, markdown_body)`.
pub fn read_import_document(path: &Path) -> Result<(String, String), String> {
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "无法识别文件名".to_string())?;
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();

    match ext.as_str() {
        "md" | "markdown" => {
            let bytes = fs::read(path).map_err(|e| format!("读取文件失败：{e}"))?;
            let text = String::from_utf8(bytes).map_err(|_| "Markdown 文件不是有效的 UTF-8 编码".to_string())?;
            let body = strip_yaml_frontmatter(&text);
            let body = body.trim_start_matches(['\n', '\r']).to_string();
            let body = if body.trim().is_empty() {
                format!("# {}\n\n", stem)
            } else if body.ends_with('\n') {
                body
            } else {
                format!("{}\n", body)
            };
            Ok((stem, body))
        }
        "docx" => {
            let bytes = fs::read(path).map_err(|e| format!("读取文件失败：{e}"))?;
            let md = docx_to_markdown(&bytes)?;
            if md.trim().is_empty() {
                return Err("Word 文档中没有可导入的文字内容".to_string());
            }
            Ok((stem, format!("{}\n", md)))
        }
        "doc" => Err("暂不支持旧版 .doc 格式，请在 Word 中另存为 .docx 后再导入".to_string()),
        _ => Err("仅支持 .md / .markdown / .docx 格式".to_string()),
    }
}

/* ============================ ZIP archive (Markdown + images) ============================ */

fn normalize_zip_entry_name(name: &str) -> Option<String> {
    let normalized = name.replace('\\', "/");
    let mut parts: Vec<&str> = Vec::new();
    for part in normalized.split('/') {
        match part {
            "" | "." => continue,
            ".." => return None,
            _ => {
                if part.contains(':') {
                    return None;
                }
                parts.push(part);
            }
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

fn is_junk_zip_entry(name: &str) -> bool {
    let parts: Vec<&str> = name.split('/').collect();
    if parts.iter().any(|p| *p == "__MACOSX") {
        return true;
    }
    if let Some(last) = parts.last() {
        if last.starts_with("._") || *last == ".DS_Store" || last.eq_ignore_ascii_case("Thumbs.db") {
            return true;
        }
    }
    false
}

fn file_ext_lower(name: &str) -> String {
    Path::new(name)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase()
}

fn is_image_extension(ext: &str) -> bool {
    matches!(
        ext,
        "png"
            | "jpg"
            | "jpeg"
            | "gif"
            | "webp"
            | "svg"
            | "bmp"
            | "avif"
            | "tif"
            | "tiff"
            | "ico"
            | "heic"
            | "heif"
    )
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn encode_markdown_path(rel: &str) -> String {
    let mut out = String::with_capacity(rel.len());
    for c in rel.chars() {
        match c {
            ' ' => out.push_str("%20"),
            '(' => out.push_str("%28"),
            ')' => out.push_str("%29"),
            '#' => out.push_str("%23"),
            '?' => out.push_str("%3F"),
            '%' => out.push_str("%25"),
            '[' => out.push_str("%5B"),
            ']' => out.push_str("%5D"),
            '<' => out.push_str("%3C"),
            '>' => out.push_str("%3E"),
            _ => out.push(c),
        }
    }
    out
}

fn sanitize_asset_component(part: &str) -> String {
    let invalid = ['<', '>', ':', '"', '|', '?', '*'];
    let mut cleaned: String = part
        .chars()
        .map(|c| {
            if invalid.contains(&c) || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    cleaned = cleaned
        .trim_end_matches(|c| c == '.' || c == ' ')
        .trim_start()
        .to_string();
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        "_".to_string()
    } else {
        cleaned
    }
}

/// Resolve an image reference relative to a Markdown entry inside the archive.
fn resolve_relative_entry(md_entry: &str, src: &str) -> Option<String> {
    let clean = src.split(['?', '#']).next().unwrap_or(src);
    let decoded = percent_decode(clean).replace('\\', "/");
    let mut parts: Vec<String> = md_entry.split('/').map(|s| s.to_string()).collect();
    parts.pop(); // drop file name, keep directory components
    for seg in decoded.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other.to_string()),
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

fn is_external_ref(src: &str) -> bool {
    let lower = src.to_ascii_lowercase();
    lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("data:")
        || lower.starts_with("asset:")
        || lower.starts_with("blob:")
        || lower.starts_with("file:")
        || lower.starts_with("//")
}

fn lookup_archive_image(
    src: &str,
    md_rel: &str,
    image_map: &HashMap<String, String>,
    lower_map: &HashMap<String, String>,
) -> Option<String> {
    if src.is_empty()
        || is_external_ref(src)
        || src.starts_with('/')
        || src.starts_with('\\')
        || src.starts_with('~')
    {
        return None;
    }
    let clean = src.split(['?', '#']).next().unwrap_or(src);
    let root_candidate = normalize_zip_entry_name(&percent_decode(clean).replace('\\', "/"));
    let candidates = [resolve_relative_entry(md_rel, clean), root_candidate];
    for cand in candidates.into_iter().flatten() {
        if let Some(rel) = image_map.get(&cand) {
            return Some(rel.clone());
        }
        if let Some(rel) = lower_map.get(&cand.to_lowercase()) {
            return Some(rel.clone());
        }
    }
    None
}

fn rewrite_archive_image_refs(
    markdown: &str,
    md_rel: &str,
    image_map: &HashMap<String, String>,
    lower_map: &HashMap<String, String>,
) -> String {
    let lookup = |src: &str| lookup_archive_image(src, md_rel, image_map, lower_map);
    let mut out = markdown.to_string();

    // Obsidian-style embeds: ![[image.png]] / ![[image.png|300]]
    let wiki_re = Regex::new(r"!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]").unwrap();
    out = wiki_re
        .replace_all(&out, |caps: &regex::Captures| {
            let whole = caps.get(0).map(|m| m.as_str()).unwrap_or("");
            let src = caps.get(1).map(|m| m.as_str().trim()).unwrap_or("");
            match lookup(src) {
                Some(rel) => {
                    let alt = Path::new(src)
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("image");
                    format!("![{}]({})", alt.replace(']', ""), encode_markdown_path(&rel))
                }
                None => whole.to_string(),
            }
        })
        .into_owned();

    // Standard Markdown images: ![alt](src)
    let md_img_re = Regex::new(r"!\[([^\]]*)\]\(([^)\s]+)\)").unwrap();
    out = md_img_re
        .replace_all(&out, |caps: &regex::Captures| {
            let whole = caps.get(0).map(|m| m.as_str()).unwrap_or("");
            let alt = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            let src = caps.get(2).map(|m| m.as_str()).unwrap_or("");
            match lookup(src) {
                Some(rel) => format!("![{}]({})", alt, encode_markdown_path(&rel)),
                None => whole.to_string(),
            }
        })
        .into_owned();

    // Inline HTML images: <img src="...">
    let html_img_re =
        Regex::new(r#"(?i)(<img\b[^>]*?\bsrc\s*=\s*)(?:"([^"]+)"|'([^']+)')"#).unwrap();
    out = html_img_re
        .replace_all(&out, |caps: &regex::Captures| {
            let whole = caps.get(0).map(|m| m.as_str()).unwrap_or("");
            let prefix = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            let (src, quote) = if let Some(m) = caps.get(2) {
                (m.as_str(), "\"")
            } else if let Some(m) = caps.get(3) {
                (m.as_str(), "'")
            } else {
                return whole.to_string();
            };
            match lookup(src) {
                Some(rel) => format!(
                    "{}{}{}{}",
                    prefix,
                    quote,
                    encode_markdown_path(&rel),
                    quote
                ),
                None => whole.to_string(),
            }
        })
        .into_owned();

    out
}

fn unique_import_asset_prefix(vault_root: &Path, stem: &str) -> String {
    let invalid = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];
    let mut base: String = stem
        .trim()
        .chars()
        .map(|c| if invalid.contains(&c) || c.is_control() { '_' } else { c })
        .collect();
    base = base.trim_matches('.').trim().to_string();
    if base.is_empty() {
        base = "zip".to_string();
    }
    let mut candidate = format!("assets/import_{base}");
    let mut idx = 2;
    while vault_root.join(&candidate).exists() {
        candidate = format!("assets/import_{base}_{idx}");
        idx += 1;
    }
    candidate
}

fn decode_archive_text(bytes: Vec<u8>) -> String {
    match String::from_utf8(bytes) {
        Ok(text) => text,
        Err(err) => {
            let raw = err.into_bytes();
            let (cow, _, _) = encoding_rs::GBK.decode(&raw);
            cow.into_owned()
        }
    }
}

/// Import a ZIP archive containing Markdown notes and their images.
/// Images are extracted to `vault/assets/import_<zipname>/...` and local image links in each
/// Markdown note are rewritten to those vault-relative paths.
fn import_zip_archive(
    vault_root: &Path,
    zip_path: &Path,
    folder: &str,
    db: &mut IndexDb,
    tracker: &mut SelfWriteTracker,
) -> Result<(Vec<String>, Vec<String>), String> {
    let data = fs::read(zip_path).map_err(|e| format!("读取压缩包失败：{e}"))?;
    let raw_entries = list_zip_entries(&data).ok_or_else(|| "无法解析 ZIP 压缩包".to_string())?;

    let mut md_items: Vec<(ZipEntry, String)> = Vec::new();
    let mut img_items: Vec<(ZipEntry, String)> = Vec::new();
    for entry in raw_entries {
        if entry.name.ends_with('/') {
            continue;
        }
        let Some(rel) = normalize_zip_entry_name(&entry.name) else {
            continue;
        };
        if is_junk_zip_entry(&rel) {
            continue;
        }
        let ext = file_ext_lower(&rel);
        if ext == "md" || ext == "markdown" {
            md_items.push((entry, rel));
        } else if is_image_extension(&ext) {
            img_items.push((entry, rel));
        }
    }
    if md_items.is_empty() {
        return Err("压缩包中没有 Markdown 文件".to_string());
    }

    let mut errors: Vec<String> = Vec::new();
    let mut image_map: HashMap<String, String> = HashMap::new();
    let mut lower_map: HashMap<String, String> = HashMap::new();
    let mut total_written: usize = 0;

    if !img_items.is_empty() {
        let stem = zip_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("zip");
        let asset_dir = unique_import_asset_prefix(vault_root, stem);
        let mut used_paths: std::collections::HashSet<String> = std::collections::HashSet::new();

        for (entry, rel) in &img_items {
            let bytes = match read_zip_entry_data(&data, entry) {
                Some(bytes) => bytes,
                None => {
                    errors.push(format!("图片 {} 无法读取或体积过大，已跳过", rel));
                    continue;
                }
            };
            if total_written.saturating_add(bytes.len()) > MAX_ZIP_TOTAL_BYTES {
                errors.push("压缩包内图片总大小超出限制，剩余图片已跳过".to_string());
                break;
            }
            let safe_rel = rel
                .split('/')
                .map(sanitize_asset_component)
                .collect::<Vec<_>>()
                .join("/");
            let rel_asset = format!("{}/{}", asset_dir, safe_rel);
            if !used_paths.insert(rel_asset.clone()) {
                continue;
            }
            let target = vault_root.join(&rel_asset);
            tracker.mark(&target);
            match write_file_in_vault(vault_root, &target, &bytes) {
                Ok(()) => {
                    tracker.mark(&target);
                    total_written += bytes.len();
                    image_map.insert(rel.clone(), rel_asset.clone());
                    lower_map.insert(rel.to_lowercase(), rel_asset);
                }
                Err(err) => errors.push(format!("写入图片 {} 失败：{err}", rel)),
            }
        }
    }

    let mut note_ids = Vec::new();
    for (entry, rel) in &md_items {
        let bytes = match read_zip_entry_data(&data, entry) {
            Some(bytes) => bytes,
            None => {
                errors.push(format!("{}：无法读取或体积过大", rel));
                continue;
            }
        };
        let text = decode_archive_text(bytes);
        let title = Path::new(rel)
            .file_stem()
            .and_then(|s| s.to_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "无标题笔记".to_string());
        let rewritten = rewrite_archive_image_refs(&text, rel, &image_map, &lower_map);
        let body = strip_yaml_frontmatter(&rewritten);
        let body = body.trim_start_matches(['\n', '\r']);
        let body = if body.trim().is_empty() {
            format!("# {}\n\n", title)
        } else if body.ends_with('\n') {
            body.to_string()
        } else {
            format!("{}\n", body)
        };
        match create_note(vault_root, folder, &title, Some(&body), db, tracker) {
            Ok(detail) => note_ids.push(detail.meta.id),
            Err(err) => errors.push(format!("{}：{}", rel, err)),
        }
    }

    Ok((note_ids, errors))
}

pub fn import_external_files(
    vault_root: &Path,
    paths: &[String],
    folder: &str,
    db: &mut IndexDb,
    tracker: &mut SelfWriteTracker,
) -> ImportResult {
    let mut result = ImportResult {
        imported: 0,
        note_ids: Vec::new(),
        errors: Vec::new(),
    };

    for p in paths {
        let path = Path::new(p);
        let label = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(p.as_str())
            .to_string();
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_lowercase();
        if ext == "zip" {
            match import_zip_archive(vault_root, path, folder, db, tracker) {
                Ok((ids, errors)) => {
                    result.imported += ids.len();
                    result.note_ids.extend(ids);
                    for err in errors {
                        result.errors.push(format!("{label}：{err}"));
                    }
                }
                Err(err) => result.errors.push(format!("{label}：{err}")),
            }
            continue;
        }
        match read_import_document(path) {
            Ok((title, body)) => match create_note(vault_root, folder, &title, Some(&body), db, tracker)
            {
                Ok(detail) => {
                    result.imported += 1;
                    result.note_ids.push(detail.meta.id);
                }
                Err(err) => result.errors.push(format!("{label}：{err}")),
            },
            Err(err) => result.errors.push(format!("{label}：{err}")),
        }
    }

    // Touch timestamp helper is unused here but keeps clock consistent with vault.
    let _ = now_ts();
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_stored_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut data: Vec<u8> = Vec::new();
        let mut central: Vec<u8> = Vec::new();
        for (name, content) in entries {
            let local_off = data.len() as u32;
            // local header
            data.extend_from_slice(&[0x50, 0x4b, 0x03, 0x04]);
            data.extend_from_slice(&20u16.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(&0u32.to_le_bytes()); // crc (ignored)
            data.extend_from_slice(&(content.len() as u32).to_le_bytes());
            data.extend_from_slice(&(content.len() as u32).to_le_bytes());
            data.extend_from_slice(&(name.len() as u16).to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(name.as_bytes());
            data.extend_from_slice(content);

            // central directory
            central.extend_from_slice(&[0x50, 0x4b, 0x01, 0x02]);
            central.extend_from_slice(&20u16.to_le_bytes());
            central.extend_from_slice(&20u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u32.to_le_bytes());
            central.extend_from_slice(&(content.len() as u32).to_le_bytes());
            central.extend_from_slice(&(content.len() as u32).to_le_bytes());
            central.extend_from_slice(&(name.len() as u16).to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&0u32.to_le_bytes());
            central.extend_from_slice(&local_off.to_le_bytes());
            central.extend_from_slice(name.as_bytes());
        }
        let cd_off = data.len() as u32;
        let cd_size = central.len() as u32;
        data.extend_from_slice(&central);
        data.extend_from_slice(&[0x50, 0x4b, 0x05, 0x06]);
        data.extend_from_slice(&0u16.to_le_bytes());
        data.extend_from_slice(&0u16.to_le_bytes());
        data.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        data.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        data.extend_from_slice(&cd_size.to_le_bytes());
        data.extend_from_slice(&cd_off.to_le_bytes());
        data.extend_from_slice(&0u16.to_le_bytes());
        data
    }

    #[test]
    fn parses_basic_docx_xml() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>项目计划</w:t></w:r></w:p>
    <w:p><w:r><w:t>第一段</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>加粗</w:t></w:r><w:r><w:t xml:space="preserve"> 结尾</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>条目一</w:t></w:r></w:p>
    <w:p><w:hyperlink r:id="rId5"><w:r><w:t>OpenAI</w:t></w:r></w:hyperlink></w:p>
    <w:p><w:r><w:t>A &amp; B</w:t></w:r></w:p>
  </w:body>
</w:document>"#;
        let rels = parse_rels(r#"<Relationships><Relationship Id="rId5" Target="https://openai.com"/></Relationships>"#);
        let md = parse_docx_document_xml(xml, &rels);
        assert!(md.contains("# 项目计划"), "md = {md}");
        assert!(md.contains("第一段**加粗** 结尾"), "md = {md}");
        assert!(md.contains("- 条目一"), "md = {md}");
        assert!(md.contains("[OpenAI](https://openai.com)"), "md = {md}");
        assert!(md.contains("A & B"), "md = {md}");
    }

    #[test]
    fn reads_docx_from_zip() {
        let xml = r#"<w:document xmlns:w="w"><w:body>
        <w:p><w:r><w:t>Hello </w:t></w:r><w:r><w:t>Word</w:t></w:r></w:p>
        </w:body></w:document>"#;
        let zip = build_stored_zip(&[("word/document.xml", xml.as_bytes())]);
        let md = docx_to_markdown(&zip).unwrap();
        assert_eq!(md, "Hello Word");
    }

    #[test]
    fn imports_zip_with_markdown_and_images() {
        let root = std::env::temp_dir().join("clip_zip_import_test");
        let _ = fs::remove_dir_all(&root);
        let db_path = root.join(".local_idx.db");
        let vault_dir = root.join("vault");
        fs::create_dir_all(&vault_dir).unwrap();

        let md = "# 旅行记录\n\n![风景](images/pic.png)\n\n![[images/other.png|300]]\n\n<img src=\"images/html pic.png\" width=\"120\" />\n";
        let zip = build_stored_zip(&[
            ("notes/旅行记录.md", md.as_bytes()),
            ("notes/images/pic.png", b"PNGDATA"),
            ("notes/images/other.png", b"OTHERDATA"),
            ("notes/images/html pic.png", b"HTMLDATA"),
            ("__MACOSX/notes/._旅行记录.md", b"junk"),
            ("__MACOSX/notes/._pic.png", b"junk"),
        ]);
        let zip_path = root.join("我的笔记包.zip");
        fs::write(&zip_path, &zip).unwrap();

        let mut db = IndexDb::open(&db_path).unwrap();
        let mut tracker = SelfWriteTracker::new();
        let result = import_external_files(
            &vault_dir,
            &[zip_path.to_string_lossy().to_string()],
            "",
            &mut db,
            &mut tracker,
        );
        assert_eq!(result.imported, 1, "errors = {:?}", result.errors);
        assert!(result.errors.is_empty(), "errors = {:?}", result.errors);
        assert_eq!(result.note_ids.len(), 1);

        let detail = crate::vault::read_note_detail(&vault_dir, &db, &result.note_ids[0]).unwrap();
        assert_eq!(detail.meta.title, "旅行记录");
        assert!(
            detail
                .content
                .contains("![风景](assets/import_我的笔记包/notes/images/pic.png)"),
            "content = {}",
            detail.content
        );
        assert!(
            detail
                .content
                .contains("![other.png](assets/import_我的笔记包/notes/images/other.png)"),
            "content = {}",
            detail.content
        );
        assert!(
            detail
                .content
                .contains("src=\"assets/import_我的笔记包/notes/images/html%20pic.png\""),
            "content = {}",
            detail.content
        );
        assert!(vault_dir
            .join("assets/import_我的笔记包/notes/images/pic.png")
            .exists());
        assert!(vault_dir
            .join("assets/import_我的笔记包/notes/images/html pic.png")
            .exists());
        assert!(!vault_dir
            .join("assets/import_我的笔记包/__MACOSX")
            .exists());

        // Second import of the same archive gets a fresh asset directory instead of overwriting.
        let mut db2 = IndexDb::open(&root.join("second.db")).unwrap();
        let mut tracker2 = SelfWriteTracker::new();
        let result2 = import_external_files(
            &vault_dir,
            &[zip_path.to_string_lossy().to_string()],
            "",
            &mut db2,
            &mut tracker2,
        );
        assert_eq!(result2.imported, 1, "errors = {:?}", result2.errors);
        let detail2 = crate::vault::read_note_detail(&vault_dir, &db2, &result2.note_ids[0]).unwrap();
        assert!(
            detail2
                .content
                .contains("assets/import_我的笔记包_2/notes/images/pic.png"),
            "content = {}",
            detail2.content
        );
        assert!(vault_dir
            .join("assets/import_我的笔记包_2/notes/images/pic.png")
            .exists());

        let _ = fs::remove_dir_all(&root);
    }
}
