use crate::import::strip_yaml_frontmatter;
use serde::Serialize;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize)]
pub struct ExternalMarkdownDoc {
    pub path: String,
    pub title: String,
    pub content: String,
    pub dir: String,
}

pub fn is_markdown_path(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown") || lower.ends_with(".mdown")
}

/// Find a Markdown document passed on the command line (file association / "Open with").
pub fn extract_markdown_arg(args: &[String]) -> Option<String> {
    for raw in args.iter().skip(1) {
        let arg = raw.trim().trim_matches('"');
        if arg.is_empty() || arg.starts_with('-') {
            continue;
        }
        if !is_markdown_path(arg) {
            continue;
        }
        let path = PathBuf::from(arg);
        if path.is_file() {
            return Some(path.to_string_lossy().to_string());
        }
    }
    None
}

pub fn read_external_markdown(path: &str) -> Result<ExternalMarkdownDoc, String> {
    if !is_markdown_path(path) {
        return Err("仅支持查看 Markdown 文档（.md / .markdown）".to_string());
    }
    let p = PathBuf::from(path);
    if !p.is_file() {
        return Err(format!("文件不存在：{path}"));
    }
    let bytes = std::fs::read(&p).map_err(|e| format!("读取文件失败：{e}"))?;
    let text = String::from_utf8(bytes).map_err(|_| "文件不是有效的 UTF-8 编码".to_string())?;
    let content = strip_yaml_frontmatter(&text)
        .trim_start_matches(['\n', '\r'])
        .to_string();
    let title = p
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "未命名文档".to_string());
    let dir = p
        .parent()
        .map(|d| d.to_string_lossy().to_string())
        .unwrap_or_default();
    Ok(ExternalMarkdownDoc {
        path: p.to_string_lossy().to_string(),
        title,
        content,
        dir,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_markdown_arguments() {
        let tmp = std::env::temp_dir().join(format!("clip-view-{}.md", std::process::id()));
        std::fs::write(&tmp, "# Hello\n\nBody").unwrap();
        let path_str = tmp.to_string_lossy().to_string();
        let found = extract_markdown_arg(&["clip-notes.exe".to_string(), path_str.clone()]);
        assert_eq!(found.as_deref(), Some(path_str.as_str()));
        assert!(extract_markdown_arg(&["clip-notes.exe".to_string()]).is_none());
        let doc = read_external_markdown(&path_str).unwrap();
        assert_eq!(doc.title, format!("clip-view-{}", std::process::id()));
        assert!(doc.content.contains("# Hello"));
        let _ = std::fs::remove_file(&tmp);
    }
}
