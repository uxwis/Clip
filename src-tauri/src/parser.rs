use regex::Regex;
use std::collections::BTreeSet;
use std::sync::OnceLock;

#[derive(Debug, Clone, Default)]
pub struct FrontmatterData {
    /// Stable logical id (UUID). Survives rename / move / cloud conflict copies.
    pub id: Option<String>,
    pub pinned: bool,
    pub created_at: Option<i64>,
    pub updated_at: Option<i64>,
    pub body: String,
}

fn tag_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    // Matches #tag or #parent/child preceded by start/whitespace/punctuation, not inside URLs
    RE.get_or_init(|| {
        Regex::new(r"(?:^|[\s(\[（【])#([\p{L}\p{N}_\-]+(?:/[\p{L}\p{N}_\-]+)*)").unwrap()
    })
}

fn wikilink_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[\[([^\[\]|\r\n]+?)(?:\|[^\[\]\r\n]+?)?\]\]").unwrap())
}

fn image_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"!\[[^\]]*\]\(([^)\s]+)\)").unwrap())
}

pub fn parse_frontmatter(raw: &str) -> FrontmatterData {
    let normalized = raw.replace("\r\n", "\n");
    if !normalized.starts_with("---\n") {
        return FrontmatterData {
            id: None,
            pinned: false,
            created_at: None,
            updated_at: None,
            body: normalized,
        };
    }

    if let Some(end_idx) = normalized[4..].find("\n---\n") {
        let fm_block = &normalized[4..4 + end_idx];
        let body = normalized[4 + end_idx + 5..].to_string();
        let mut data = FrontmatterData {
            id: None,
            pinned: false,
            created_at: None,
            updated_at: None,
            body,
        };
        for line in fm_block.lines() {
            let trimmed = line.trim();
            if let Some(val) = trimmed.strip_prefix("id:") {
                let clean = val
                    .trim()
                    .trim_matches('"')
                    .trim_matches('\'')
                    .trim()
                    .to_string();
                if is_valid_note_id(&clean) {
                    data.id = Some(clean);
                }
            } else if let Some(val) = trimmed.strip_prefix("pinned:") {
                data.pinned = val.trim().eq_ignore_ascii_case("true");
            } else if let Some(val) = trimmed.strip_prefix("created:") {
                data.created_at = val.trim().parse::<i64>().ok();
            } else if let Some(val) = trimmed.strip_prefix("updated:") {
                data.updated_at = val.trim().parse::<i64>().ok();
            }
        }
        return data;
    }

    FrontmatterData {
        id: None,
        pinned: false,
        created_at: None,
        updated_at: None,
        body: normalized,
    }
}

/// A note id is a lowercase hex UUID-like token. Anything else (path, garbage)
/// is rejected so a hand-edited frontmatter can't break identity resolution.
pub fn is_valid_note_id(id: &str) -> bool {
    if id.len() < 16 || id.len() > 64 {
        return false;
    }
    id.chars()
        .all(|c| c.is_ascii_hexdigit() || c == '-')
}

pub fn serialize_frontmatter(
    id: &str,
    pinned: bool,
    created_at: i64,
    updated_at: i64,
    body: &str,
) -> String {
    let clean_body = body.replace("\r\n", "\n");
    let has_meta = !id.is_empty() || pinned || created_at > 0 || updated_at > 0;
    if !has_meta {
        return clean_body;
    }
    if id.is_empty() {
        return format!(
            "---\npinned: {}\ncreated: {}\nupdated: {}\n---\n{}",
            pinned, created_at, updated_at, clean_body
        );
    }
    format!(
        "---\nid: {}\npinned: {}\ncreated: {}\nupdated: {}\n---\n{}",
        id, pinned, created_at, updated_at, clean_body
    )
}

pub fn extract_title(body: &str, file_stem: &str) -> String {
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(h1) = trimmed.strip_prefix("# ") {
            let clean = h1.trim();
            if !clean.is_empty() {
                return clean.to_string();
            }
        }
        break;
    }
    file_stem.to_string()
}

pub fn extract_tags(body: &str) -> Vec<String> {
    let mut tags = BTreeSet::new();
    let mut in_fence = false;

    for line in body.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        // Skip markdown headings like `# Title` or `## Section`
        if trimmed.starts_with('#')
            && trimmed
                .chars()
                .take_while(|c| *c == '#')
                .count()
                <= 6
            && trimmed
                .chars()
                .skip_while(|c| *c == '#')
                .next()
                .map(|c| c.is_whitespace())
                .unwrap_or(false)
        {
            continue;
        }

        // Strip inline code spans so `#not-a-tag` inside `code` is ignored
        let stripped = strip_inline_code(line);
        for cap in tag_regex().captures_iter(&stripped) {
            if let Some(m) = cap.get(1) {
                let tag = m.as_str().trim_end_matches(|c: char| !c.is_alphanumeric() && c != '_' && c != '-' && c != '/');
                if !tag.is_empty() && !tag.chars().all(|c| c.is_ascii_digit()) {
                    tags.insert(tag.to_string());
                }
            }
        }
    }

    tags.into_iter().collect()
}

pub fn extract_wikilinks(body: &str) -> Vec<String> {
    let mut links = BTreeSet::new();
    let mut in_fence = false;

    for line in body.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        let stripped = strip_inline_code(line);
        for cap in wikilink_regex().captures_iter(&stripped) {
            if let Some(m) = cap.get(1) {
                let target = m.as_str().trim();
                if !target.is_empty() {
                    links.insert(target.to_string());
                }
            }
        }
    }

    links.into_iter().collect()
}

pub fn extract_first_image(body: &str) -> Option<String> {
    for cap in image_regex().captures_iter(body) {
        if let Some(m) = cap.get(1) {
            let url = m.as_str().trim();
            if !url.is_empty() {
                return Some(url.to_string());
            }
        }
    }
    None
}

pub fn build_snippet_and_word_count(body: &str) -> (String, usize) {
    let mut lines_out = Vec::new();
    let mut skipped_h1 = false;
    let mut total_chars = 0usize;

    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if !skipped_h1 && trimmed.starts_with("# ") {
            skipped_h1 = true;
            continue;
        }
        if trimmed.starts_with("```") || trimmed == "---" {
            continue;
        }
        let cleaned = trimmed
            .trim_start_matches(|c: char| c == '#' || c == '>' || c == '-' || c == '*' || c == ' ')
            .replace("[ ] ", "")
            .replace("[x] ", "")
            .replace("[X] ", "")
            .replace("**", "")
            .replace("__", "")
            .replace("`", "")
            .replace("[[", "")
            .replace("]]", "");
        let cleaned = cleaned.trim();
        if cleaned.is_empty() || cleaned.starts_with("[!") {
            continue;
        }
        total_chars += cleaned.chars().filter(|c| !c.is_whitespace()).count();
        if lines_out.len() < 3 {
            lines_out.push(cleaned.to_string());
        }
    }

    // Also count remaining non-whitespace characters if body has more lines
    let full_count = body
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '#' && *c != '*')
        .count()
        .max(total_chars);

    let mut snippet = lines_out.join(" ");
    if snippet.chars().count() > 140 {
        snippet = snippet.chars().take(140).collect::<String>() + "...";
    }
    (snippet, full_count)
}

/// Cloud drives create conflict copies with wildly different naming schemes.
/// This returns the original note's file stem (without folder) when the given
/// stem looks like a conflict copy produced by a synced drive, otherwise None.
///
/// Covered schemes:
/// - 坚果云 / 百度网盘 / Windows: `标题 (冲突副本 2026-12-18)`, `标题 冲突副本 2026-12-18`,
///   `标题 - 副本`, `标题 的副本`, `标题(1)`, `标题 (2)`
/// - Dropbox: `标题 (Alice's conflicted copy 2026-12-18)`
/// - OneDrive: `标题-DESKTOP-ABC123`, `标题-LAPTOP-XYZ`
/// - iCloud / Google Drive: `标题 2`, `标题 (copy)`, `标题 copy`
pub fn detect_conflict_filename(file_stem: &str) -> Option<String> {
    // Strip trailing copy-number suffixes: ` (2)`, `（2）`, ` 2` (only when a space precedes it)
    if let Some(base) = strip_copy_number_suffix(file_stem) {
        return Some(base);
    }
    // Explicit conflict keywords from any vendor (坚果云/百度/iCloud/Google/Windows)
    for marker in [
        " (冲突副本",
        "（冲突副本",
        " 冲突副本",
        "(冲突副本",
        "（冲突副本",
        " - 副本",
        " 副本",
        " - 副本(",
        " 的副本",
        " (副本)",
        "（副本）",
    ] {
        if let Some(idx) = file_stem.find(marker) {
            if idx > 0 {
                let base = file_stem[..idx].trim_end_matches(|c: char| c == '(' || c == '（' || c == '-' || c.is_whitespace());
                if !base.is_empty() {
                    return Some(base.to_string());
                }
            }
        }
    }
    let lower = file_stem.to_lowercase();
    // Dropbox conflict pattern: `Title (User's conflicted copy 2026-12-18)`
    if let Some(idx) = lower.find("conflicted copy") {
        let prefix = &file_stem[..idx];
        let trimmed = prefix.trim_end_matches(|c: char| c == '(' || c == '（' || c.is_whitespace() || c == '\'');
        if let Some(paren) = trimmed.rfind('(') {
            let base = trimmed[..paren].trim();
            if !base.is_empty() {
                return Some(base.to_string());
            }
        }
        let trimmed = trimmed.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    // OneDrive / device-suffixed pattern: `Title-DESKTOP-XXXX` / `Title-LAPTOP-XXXX` / `Title-WIN-XXXX`
    if let Ok(re) = once_conflict_device_re() {
        if let Some(m) = re.captures(file_stem) {
            if let Some(base) = m.get(1) {
                let base = base.as_str().trim();
                if !base.is_empty() {
                    return Some(base.to_string());
                }
            }
        }
    }
    // Generic ` (copy)` / ` (copy 2)` / ` copy` suffix (Google Drive / macOS)
    if let Ok(re) = once_generic_copy_re() {
        if let Some(m) = re.captures(file_stem) {
            if let Some(base) = m.get(1) {
                let base = base
                    .as_str()
                    .trim_end_matches(|c: char| c.is_whitespace() || c == '-' || c == '_' || c == '(' || c == '（')
                    .trim();
                if !base.is_empty() {
                    return Some(base.to_string());
                }
            }
        }
    }
    None
}

fn once_generic_copy_re() -> Result<&'static Regex, ()> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)^(.+?)\s*[\(（]?\s*\bcopy\b\s*\d*\s*[\)）]?$").ok()
    })
    .as_ref()
    .ok_or(())
}

fn once_conflict_device_re() -> Result<&'static Regex, ()> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^(.+?)-(?:DESKTOP|LAPTOP|WIN|PC|MACBOOK|MAC)-[A-Za-z0-9-]+$").ok()
    })
    .as_ref()
    .ok_or(())
}

/// Matches `<base> (2)` / `<base>（2）` style duplicate suffixes that Windows
/// Explorer / some NAS clients append to copies. We intentionally do NOT
/// match a bare ` 2` suffix because `unique_note_path` produces those for
/// legitimate same-title notes.
fn strip_copy_number_suffix(file_stem: &str) -> Option<String> {
    static RE: OnceLock<Option<Regex>> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"^(.+?)\s*[\(（]\s*\d{1,3}\s*[\)）]$").ok());
    let re = re.as_ref()?;
    let caps = re.captures(file_stem)?;
    let base = caps.get(1)?.as_str().trim();
    if base.is_empty() || base.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some(base.to_string())
}

pub fn rewrite_wikilinks(body: &str, old_title: &str, new_title: &str) -> (String, bool) {
    if old_title == new_title || old_title.trim().is_empty() {
        return (body.to_string(), false);
    }
    let escaped = regex::escape(old_title);
    let pattern = format!(r"\[\[{}(\|[^\[\]\r\n]+?)?\]\]", escaped);
    let re = Regex::new(&pattern).unwrap();
    if !re.is_match(body) {
        return (body.to_string(), false);
    }
    let updated = re.replace_all(body, |caps: &regex::Captures| {
        if let Some(alias) = caps.get(1) {
            format!("[[{}{}]]", new_title, alias.as_str())
        } else {
            format!("[[{}]]", new_title)
        }
    });
    (updated.into_owned(), true)
}

fn strip_inline_code(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut in_code = false;
    for ch in line.chars() {
        if ch == '`' {
            in_code = !in_code;
            continue;
        }
        if !in_code {
            out.push(ch);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tags_and_ignores_headings_and_code() {
        let md = "# 我的标题\n\n记录一些想法 #工作/周报 和 #灵感。\n\n`#代码里的标签` 不算。\n\n```\n#代码块标签\n```\n";
        let tags = extract_tags(md);
        assert_eq!(tags, vec!["工作/周报".to_string(), "灵感".to_string()]);
    }

    #[test]
    fn parses_and_rewrites_wikilinks() {
        let md = "关联笔记：[[旧标题]] 以及 [[旧标题|自定义别名]]。";
        assert_eq!(extract_wikilinks(md), vec!["旧标题".to_string()]);
        let (rewritten, changed) = rewrite_wikilinks(md, "旧标题", "新标题");
        assert!(changed);
        assert_eq!(rewritten, "关联笔记：[[新标题]] 以及 [[新标题|自定义别名]]。");
    }

    #[test]
    fn detects_cloud_conflict_names() {
        assert_eq!(
            detect_conflict_filename("周报 (冲突副本 2026-12-18)"),
            Some("周报".to_string())
        );
        assert_eq!(
            detect_conflict_filename("周报 冲突副本 2026-12-18"),
            Some("周报".to_string())
        );
        assert_eq!(
            detect_conflict_filename("周报 - 副本"),
            Some("周报".to_string())
        );
        assert_eq!(
            detect_conflict_filename("周报(2)"),
            Some("周报".to_string())
        );
        assert_eq!(
            detect_conflict_filename("Plan (Alice's conflicted copy 2026-12-18)"),
            Some("Plan".to_string())
        );
        assert_eq!(
            detect_conflict_filename("笔记-DESKTOP-ABC123"),
            Some("笔记".to_string())
        );
        assert_eq!(
            detect_conflict_filename("Plan - copy"),
            Some("Plan".to_string())
        );
        // Our own same-title de-dup naming must NOT be treated as a conflict copy.
        assert_eq!(detect_conflict_filename("周报 2"), None);
        assert_eq!(detect_conflict_filename("普通笔记"), None);
    }

    #[test]
    fn frontmatter_roundtrips_stable_id() {
        let raw = serialize_frontmatter("3f2a9c1e-7b4d-4a6f-9c2e-8d1b5a7f0e33", true, 100, 200, "# T\n\nbody\n");
        assert!(raw.contains("id: 3f2a9c1e-7b4d-4a6f-9c2e-8d1b5a7f0e33"));
        let fm = parse_frontmatter(&raw);
        assert_eq!(fm.id.as_deref(), Some("3f2a9c1e-7b4d-4a6f-9c2e-8d1b5a7f0e33"));
        assert!(fm.pinned);
        assert_eq!(fm.created_at, Some(100));
        assert_eq!(fm.updated_at, Some(200));
        assert_eq!(fm.body, "# T\n\nbody\n");
    }
}
