use base64::Engine;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

const NS_W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_WP: &str = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const NS_A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_PIC: &str = "http://schemas.openxmlformats.org/drawingml/2006/picture";

const REL_TYPE_PREFIX: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";

fn esc(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn normalize_rel_path(raw: &str) -> String {
    let mut s = percent_decode(raw.trim()).replace('\\', "/");
    loop {
        if let Some(rest) = s.strip_prefix("./") {
            s = rest.to_string();
        } else if let Some(rest) = s.strip_prefix("../") {
            s = rest.to_string();
        } else if let Some(rest) = s.strip_prefix('/') {
            s = rest.to_string();
        } else {
            break;
        }
    }
    s
}

fn sniff_image_ext(data: &[u8]) -> Option<&'static str> {
    if data.len() >= 8 && data[..8] == [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] {
        return Some("png");
    }
    if data.len() >= 3 && data[..3] == [0xFF, 0xD8, 0xFF] {
        return Some("jpeg");
    }
    if data.len() >= 6 && (&data[..6] == b"GIF87a" || &data[..6] == b"GIF89a") {
        return Some("gif");
    }
    if data.len() >= 2 && &data[..2] == b"BM" {
        return Some("bmp");
    }
    None
}

fn image_dimensions(data: &[u8], ext: &str) -> Option<(u32, u32)> {
    match ext {
        "png" => {
            if data.len() >= 24 {
                let w = u32::from_be_bytes([data[16], data[17], data[18], data[19]]);
                let h = u32::from_be_bytes([data[20], data[21], data[22], data[23]]);
                if w > 0 && h > 0 {
                    return Some((w, h));
                }
            }
        }
        "gif" => {
            if data.len() >= 10 {
                let w = u16::from_le_bytes([data[6], data[7]]) as u32;
                let h = u16::from_le_bytes([data[8], data[9]]) as u32;
                if w > 0 && h > 0 {
                    return Some((w, h));
                }
            }
        }
        "bmp" => {
            if data.len() >= 26 {
                let w = i32::from_le_bytes([data[18], data[19], data[20], data[21]]).unsigned_abs();
                let h = i32::from_le_bytes([data[22], data[23], data[24], data[25]]).unsigned_abs();
                if w > 0 && h > 0 {
                    return Some((w, h));
                }
            }
        }
        "jpeg" => {
            let mut i = 2usize;
            while i + 9 < data.len() {
                if data[i] != 0xFF {
                    i += 1;
                    continue;
                }
                let mut marker = data[i + 1];
                while marker == 0xFF && i + 2 < data.len() {
                    i += 1;
                    marker = data[i + 1];
                }
                if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
                    i += 2;
                    continue;
                }
                if marker == 0xD9 || marker == 0xDA {
                    break;
                }
                if i + 4 > data.len() {
                    break;
                }
                let seg_len = u16::from_be_bytes([data[i + 2], data[i + 3]]) as usize;
                if seg_len < 2 {
                    break;
                }
                let is_sof = (0xC0..=0xCF).contains(&marker)
                    && marker != 0xC4
                    && marker != 0xC8
                    && marker != 0xCC;
                if is_sof && i + 9 <= data.len() {
                    let h = u16::from_be_bytes([data[i + 5], data[i + 6]]) as u32;
                    let w = u16::from_be_bytes([data[i + 7], data[i + 8]]) as u32;
                    if w > 0 && h > 0 {
                        return Some((w, h));
                    }
                }
                if i + 2 + seg_len > data.len() {
                    break;
                }
                i += 2 + seg_len;
            }
        }
        _ => {}
    }
    None
}

/// Reads an image reference (local vault path or data URL) into bytes.
/// Returns `(dedupe_key, bytes, extension)`.
fn resolve_image(vault_root: &Path, src: &str) -> Option<(String, Vec<u8>, &'static str)> {
    let trimmed = src.trim().trim_matches('<').trim_matches('>');
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix("data:image/") {
        let (meta, b64) = rest.split_once(',')?;
        let ext = if meta.starts_with("png") {
            "png"
        } else if meta.starts_with("jpeg") || meta.starts_with("jpg") {
            "jpeg"
        } else if meta.starts_with("gif") {
            "gif"
        } else if meta.starts_with("bmp") {
            "bmp"
        } else {
            return None;
        };
        let data = base64::engine::general_purpose::STANDARD
            .decode(b64.trim())
            .ok()?;
        let key = format!("data:{}:{}", ext, data.len());
        return Some((key, data, ext));
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return None;
    }
    let normalized = normalize_rel_path(trimmed);
    if normalized.is_empty() {
        return None;
    }
    let full: PathBuf = vault_root.join(&normalized);
    let data = fs::read(&full).ok()?;
    let ext = sniff_image_ext(&data)?;
    Some((format!("file:{}", normalized), data, ext))
}

/* ============================ Markdown -> DOCX ============================ */

#[derive(Clone, Copy, Default)]
struct InlineStyle {
    bold: bool,
    italic: bool,
    strike: bool,
    code: bool,
    underline: bool,
    symbol: bool,
    color: Option<&'static str>,
}

impl InlineStyle {
    fn rpr(&self) -> String {
        let mut s = String::new();
        if self.code {
            s.push_str("<w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\" w:cs=\"Consolas\"/>");
        } else if self.symbol {
            s.push_str(
                "<w:rFonts w:ascii=\"Segoe UI Symbol\" w:hAnsi=\"Segoe UI Symbol\" w:cs=\"Segoe UI Symbol\"/>",
            );
        }
        if self.bold {
            s.push_str("<w:b/>");
        }
        if self.italic {
            s.push_str("<w:i/>");
        }
        if self.strike {
            s.push_str("<w:strike/>");
        }
        if let Some(color) = self.color {
            s.push_str(&format!("<w:color w:val=\"{}\"/>", color));
        }
        if self.code {
            s.push_str("<w:sz w:val=\"19\"/><w:szCs w:val=\"19\"/>");
        }
        if self.underline {
            s.push_str("<w:u w:val=\"single\"/>");
        }
        if self.code {
            s.push_str("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F2EFE9\"/>");
        }
        s
    }
}

#[derive(Clone, Default)]
struct Decor {
    border: &'static str,
    shading: Option<&'static str>,
    style: Option<&'static str>,
}

fn spacing(before: i32, after: i32, line: i32) -> String {
    format!(
        "<w:spacing w:before=\"{}\" w:after=\"{}\" w:line=\"{}\" w:lineRule=\"auto\"/>",
        before, after, line
    )
}

fn build_ppr(
    style: Option<&str>,
    decor: &Option<Decor>,
    spacing_xml: Option<&str>,
    ind: Option<&str>,
    jc: Option<&str>,
) -> String {
    let mut s = String::new();
    let style_id = style.or_else(|| decor.as_ref().and_then(|d| d.style));
    if let Some(st) = style_id {
        s.push_str(&format!("<w:pStyle w:val=\"{}\"/>", st));
    }
    if let Some(d) = decor {
        s.push_str(&format!(
            "<w:pBdr><w:left w:val=\"single\" w:sz=\"18\" w:space=\"10\" w:color=\"{}\"/></w:pBdr>",
            d.border
        ));
        if let Some(fill) = d.shading {
            s.push_str(&format!(
                "<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"{}\"/>",
                fill
            ));
        }
    }
    if let Some(sp) = spacing_xml {
        s.push_str(sp);
    }
    if let Some(ind) = ind {
        s.push_str(ind);
    } else if decor.is_some() {
        s.push_str("<w:ind w:left=\"240\"/>");
    }
    if let Some(jc) = jc {
        s.push_str(jc);
    }
    s
}

#[derive(Clone)]
struct MediaItem {
    name: String,
    data: Vec<u8>,
}

struct Relationship {
    id: String,
    rel_type: String,
    target: String,
    external: bool,
}

struct ImageInfo {
    rid: String,
    name: String,
    width: u32,
    height: u32,
}

struct Ctx<'a> {
    vault_root: &'a Path,
    media: Vec<MediaItem>,
    image_index: HashMap<String, ImageInfo>,
    rels: Vec<Relationship>,
    next_rid: usize,
    next_docpr: usize,
    body: String,
}

impl<'a> Ctx<'a> {
    fn new(vault_root: &'a Path) -> Self {
        Self {
            vault_root,
            media: Vec::new(),
            image_index: HashMap::new(),
            rels: Vec::new(),
            next_rid: 2, // rId1 is reserved for word/styles.xml
            next_docpr: 0,
            body: String::new(),
        }
    }

    fn add_rel(&mut self, rel_kind: &str, target: &str, external: bool) -> String {
        let id = format!("rId{}", self.next_rid);
        self.next_rid += 1;
        self.rels.push(Relationship {
            id: id.clone(),
            rel_type: format!("{}{}", REL_TYPE_PREFIX, rel_kind),
            target: target.to_string(),
            external,
        });
        id
    }

    fn push_paragraph(&mut self, ppr: &str, runs: &str) {
        self.body.push_str("<w:p>");
        if !ppr.is_empty() {
            self.body.push_str("<w:pPr>");
            self.body.push_str(ppr);
            self.body.push_str("</w:pPr>");
        }
        self.body.push_str(runs);
        self.body.push_str("</w:p>");
    }

    fn push_run(&self, out: &mut String, text: &str, style: InlineStyle) {
        if text.is_empty() {
            return;
        }
        out.push_str("<w:r>");
        let rpr = style.rpr();
        if !rpr.is_empty() {
            out.push_str("<w:rPr>");
            out.push_str(&rpr);
            out.push_str("</w:rPr>");
        }
        out.push_str("<w:t xml:space=\"preserve\">");
        for (idx, line) in text.split('\n').enumerate() {
            if idx > 0 {
                out.push_str("</w:t><w:br/><w:t xml:space=\"preserve\">");
            }
            out.push_str(&esc(line));
        }
        out.push_str("</w:t></w:r>");
    }

    fn flush_buf(&self, buf: &mut String, style: InlineStyle, out: &mut String) {
        if !buf.is_empty() {
            self.push_run(out, buf, style);
            buf.clear();
        }
    }

    fn push_image(&mut self, alt: &str, src: &str, out: &mut String) {
        let Some((key, data, ext)) = resolve_image(self.vault_root, src) else {
            let mut st = InlineStyle::default();
            st.italic = true;
            st.color = Some("8A847A");
            let label = if alt.trim().is_empty() {
                "[图片无法嵌入]".to_string()
            } else {
                format!("[图片：{}]", alt.trim())
            };
            self.push_run(out, &label, st);
            return;
        };
        let info = if let Some(existing) = self.image_index.get(&key) {
            ImageInfo {
                rid: existing.rid.clone(),
                name: existing.name.clone(),
                width: existing.width,
                height: existing.height,
            }
        } else {
            let dims = image_dimensions(&data, ext).unwrap_or((640, 360));
            let index = self.media.len() + 1;
            let name = format!("image{}.{}", index, ext);
            let rid = self.add_rel("image", &format!("media/{}", name), false);
            self.media.push(MediaItem {
                name: name.clone(),
                data,
            });
            let info = ImageInfo {
                rid,
                name,
                width: dims.0,
                height: dims.1,
            };
            self.image_index.insert(
                key,
                ImageInfo {
                    rid: info.rid.clone(),
                    name: info.name.clone(),
                    width: info.width,
                    height: info.height,
                },
            );
            info
        };
        out.push_str(&self.drawing_xml(&info));
    }

    fn drawing_xml(&mut self, info: &ImageInfo) -> String {
        self.next_docpr += 1;
        let id = self.next_docpr;
        let w = info.width.max(1) as f64;
        let h = info.height.max(1) as f64;
        let max_w = 560.0_f64;
        let max_h = 720.0_f64;
        let scale = (max_w / w).min(max_h / h).min(1.0);
        let cx = ((w * scale).round() as i64).max(1) * 9525;
        let cy = ((h * scale).round() as i64).max(1) * 9525;
        format!(
            "<w:r><w:drawing><wp:inline distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\">\
<wp:extent cx=\"{cx}\" cy=\"{cy}\"/><wp:effectExtent l=\"0\" t=\"0\" r=\"0\" b=\"0\"/>\
<wp:docPr id=\"{id}\" name=\"Picture {id}\"/>\
<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a=\"{NS_A}\" noChangeAspect=\"1\"/></wp:cNvGraphicFramePr>\
<a:graphic xmlns:a=\"{NS_A}\"><a:graphicData uri=\"{NS_PIC}\">\
<pic:pic xmlns:pic=\"{NS_PIC}\">\
<pic:nvPicPr><pic:cNvPr id=\"0\" name=\"{name}\"/><pic:cNvPicPr/></pic:nvPicPr>\
<pic:blipFill><a:blip r:embed=\"{rid}\"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>\
<pic:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm>\
<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></pic:spPr>\
</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>",
            cx = cx,
            cy = cy,
            id = id,
            name = esc(&info.name),
            rid = info.rid,
            NS_A = NS_A,
            NS_PIC = NS_PIC,
        )
    }

    fn render_inline(&mut self, text: &str, style: InlineStyle, out: &mut String) {
        let mut i = 0usize;
        let mut buf = String::new();
        while i < text.len() {
            let rest = &text[i..];
            if rest.starts_with('`') {
                if let Some(rel) = rest[1..].find('`') {
                    self.flush_buf(&mut buf, style, out);
                    let code = &rest[1..1 + rel];
                    let mut st = style;
                    st.code = true;
                    st.bold = false;
                    st.italic = false;
                    self.push_run(out, code, st);
                    i += 1 + rel + 1;
                    continue;
                }
            }
            if rest.starts_with("![") {
                if let Some((alt, src, consumed)) = parse_image_at(rest) {
                    self.flush_buf(&mut buf, style, out);
                    self.push_image(&alt, &src, out);
                    i += consumed;
                    continue;
                }
            }
            if rest.starts_with("[[") {
                if let Some(end) = rest.find("]]") {
                    self.flush_buf(&mut buf, style, out);
                    let inner = &rest[2..end];
                    let label = inner.rsplit('|').next().unwrap_or(inner);
                    let mut st = style;
                    st.color = Some("C0394B");
                    self.push_run(out, label.trim(), st);
                    i += end + 2;
                    continue;
                }
            }
            if rest.starts_with('[') {
                if let Some((label, url, consumed)) = parse_link_at(rest) {
                    self.flush_buf(&mut buf, style, out);
                    let rid = self.add_rel("hyperlink", &url, true);
                    out.push_str(&format!(
                        "<w:hyperlink r:id=\"{}\" w:history=\"1\">",
                        rid
                    ));
                    let mut st = style;
                    st.underline = true;
                    st.color = Some("C0394B");
                    self.render_inline(&label, st, out);
                    out.push_str("</w:hyperlink>");
                    i += consumed;
                    continue;
                }
            }
            if rest.starts_with("**") || rest.starts_with("__") {
                let delim = &rest[0..2];
                if let Some(pos) = rest[2..].find(delim) {
                    self.flush_buf(&mut buf, style, out);
                    let mut st = style;
                    st.bold = true;
                    self.render_inline(&rest[2..2 + pos], st, out);
                    i += 2 + pos + 2;
                    continue;
                }
            }
            if rest.starts_with("~~") {
                if let Some(pos) = rest[2..].find("~~") {
                    self.flush_buf(&mut buf, style, out);
                    let mut st = style;
                    st.strike = true;
                    self.render_inline(&rest[2..2 + pos], st, out);
                    i += 2 + pos + 2;
                    continue;
                }
            }
            if rest.starts_with('*') && !rest.starts_with("**") {
                if let Some(pos) = rest[1..].find('*') {
                    if pos > 0 {
                        self.flush_buf(&mut buf, style, out);
                        let mut st = style;
                        st.italic = true;
                        self.render_inline(&rest[1..1 + pos], st, out);
                        i += 1 + pos + 1;
                        continue;
                    }
                }
            }
            let ch = match rest.chars().next() {
                Some(c) => c,
                None => break,
            };
            buf.push(ch);
            i += ch.len_utf8();
        }
        self.flush_buf(&mut buf, style, out);
    }

    fn render_paragraph(&mut self, text: &str, decor: &Option<Decor>) {
        let mut runs = String::new();
        self.render_inline(text.trim(), InlineStyle::default(), &mut runs);
        let ppr = build_ppr(None, decor, None, None, None);
        self.push_paragraph(&ppr, &runs);
    }

    fn render_heading(&mut self, level: usize, text: &str, decor: &Option<Decor>) {
        let style = match level {
            1 => "Heading1",
            2 => "Heading2",
            3 => "Heading3",
            _ => "Heading4",
        };
        let mut runs = String::new();
        let mut st = InlineStyle::default();
        st.bold = true;
        self.render_inline(text.trim(), st, &mut runs);
        let ppr = build_ppr(Some(style), decor, None, None, None);
        self.push_paragraph(&ppr, &runs);
    }

    fn render_image_block(&mut self, alt: &str, src: &str, decor: &Option<Decor>) {
        let mut runs = String::new();
        self.push_image(alt, src, &mut runs);
        let ppr = build_ppr(
            None,
            decor,
            Some(&spacing(40, 120, 300)),
            None,
            Some("<w:jc w:val=\"center\"/>"),
        );
        self.push_paragraph(&ppr, &runs);
    }

    fn render_code_block(&mut self, lines: &[&str], decor: &Option<Decor>) {
        let mut runs = String::new();
        let mut st = InlineStyle::default();
        st.code = true;
        let mut body = String::new();
        for (idx, line) in lines.iter().enumerate() {
            if idx > 0 {
                body.push_str("</w:t><w:br/><w:t xml:space=\"preserve\">");
            }
            body.push_str(&esc(line));
        }
        if body.is_empty() {
            body.push(' ');
        }
        runs.push_str("<w:r><w:rPr>");
        runs.push_str(&st.rpr());
        runs.push_str("</w:rPr><w:t xml:space=\"preserve\">");
        runs.push_str(&body);
        runs.push_str("</w:t></w:r>");
        let ppr = build_ppr(
            Some("CodeBlock"),
            decor,
            None,
            None,
            None,
        );
        self.push_paragraph(&ppr, &runs);
    }

    fn render_list_item(
        &mut self,
        prefix: &str,
        content: &str,
        decor: &Option<Decor>,
        prefix_style: InlineStyle,
    ) {
        let mut runs = String::new();
        self.push_run(&mut runs, prefix, prefix_style);
        self.render_inline(content, InlineStyle::default(), &mut runs);
        let ppr = build_ppr(
            Some("ListParagraph"),
            decor,
            Some(&spacing(0, 60, 340)),
            Some("<w:ind w:left=\"420\" w:hanging=\"260\"/>"),
            None,
        );
        self.push_paragraph(&ppr, &runs);
    }

    fn render_table(&mut self, header: &[String], aligns: &[Option<&'static str>], rows: &[Vec<String>]) {
        let col_count = header
            .len()
            .max(aligns.len())
            .max(rows.iter().map(|r| r.len()).max().unwrap_or(0))
            .max(1);
        let total_width = 9000i32;
        let col_w = (total_width / col_count as i32).max(600);
        let mut tbl = String::new();
        tbl.push_str("<w:tbl><w:tblPr>");
        tbl.push_str("<w:tblW w:w=\"5000\" w:type=\"pct\"/>");
        tbl.push_str("<w:tblBorders>");
        for side in ["top", "left", "bottom", "right", "insideH", "insideV"] {
            tbl.push_str(&format!(
                "<w:{} w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"E5E1DA\"/>",
                side
            ));
        }
        tbl.push_str("</w:tblBorders>");
        tbl.push_str("<w:tblLayout w:type=\"autofit\"/>");
        tbl.push_str("<w:tblCellMar><w:top w:w=\"70\" w:type=\"dxa\"/><w:left w:w=\"110\" w:type=\"dxa\"/><w:bottom w:w=\"70\" w:type=\"dxa\"/><w:right w:w=\"110\" w:type=\"dxa\"/></w:tblCellMar>");
        tbl.push_str("<w:tblLook w:val=\"04A0\" w:firstRow=\"1\" w:lastRow=\"0\" w:firstColumn=\"1\" w:lastColumn=\"0\" w:noHBand=\"0\" w:noVBand=\"1\"/>");
        tbl.push_str("</w:tblPr><w:tblGrid>");
        for _ in 0..col_count {
            tbl.push_str(&format!("<w:gridCol w:w=\"{}\"/>", col_w));
        }
        tbl.push_str("</w:tblGrid>");

        let render_row = |cells: &[String], is_header: bool, tbl: &mut String, ctx: &mut Self| {
            tbl.push_str("<w:tr>");
            if is_header {
                tbl.push_str("<w:trPr><w:tblHeader/></w:trPr>");
            }
            for c in 0..col_count {
                let text = cells.get(c).map(|s| s.as_str()).unwrap_or("");
                let mut runs = String::new();
                let mut st = InlineStyle::default();
                st.bold = is_header;
                ctx.render_inline(text, st, &mut runs);
                tbl.push_str("<w:tc><w:tcPr>");
                tbl.push_str(&format!("<w:tcW w:w=\"{}\" w:type=\"dxa\"/>", col_w));
                if is_header {
                    tbl.push_str("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F7F6F3\"/>");
                }
                tbl.push_str("<w:vAlign w:val=\"top\"/></w:tcPr>");
                tbl.push_str("<w:p><w:pPr>");
                tbl.push_str(&spacing(20, 20, 280));
                if let Some(Some(align)) = aligns.get(c) {
                    tbl.push_str(&format!("<w:jc w:val=\"{}\"/>", align));
                }
                tbl.push_str("</w:pPr>");
                tbl.push_str(&runs);
                tbl.push_str("</w:p></w:tc>");
            }
            tbl.push_str("</w:tr>");
        };

        render_row(header, true, &mut tbl, self);
        for row in rows {
            render_row(row, false, &mut tbl, self);
        }
        tbl.push_str("</w:tbl>");
        self.body.push_str(&tbl);
        // Give a little breathing room after the table.
        let ppr = build_ppr(None, &None, Some(&spacing(0, 60, 120)), None, None);
        self.push_paragraph(&ppr, "");
    }

    fn render_callout(
        &mut self,
        kind: &str,
        title: &str,
        body_lines: &[String],
    ) {
        let (border, fill) = match kind {
            "tip" => ("10B981", "F0FAF5"),
            "warning" => ("F59E0B", "FFF8EC"),
            "important" => ("E04F5F", "FDF1F2"),
            _ => ("3B82F6", "F3F7FE"),
        };
        let decor = Some(Decor {
            border,
            shading: Some(fill),
            style: None,
        });
        if !title.trim().is_empty() {
            let mut runs = String::new();
            let mut st = InlineStyle::default();
            st.bold = true;
            self.render_inline(title.trim(), st, &mut runs);
            let ppr = build_ppr(None, &decor, Some(&spacing(100, 40, 340)), None, None);
            self.push_paragraph(&ppr, &runs);
        }
        self.render_blocks(body_lines, &decor);
    }

    fn render_blocks(&mut self, lines: &[String], decor: &Option<Decor>) {
        let mut i = 0usize;
        while i < lines.len() {
            let line = &lines[i];
            let trimmed = line.trim();
            if trimmed.is_empty() {
                i += 1;
                continue;
            }

            // Fenced code block
            if trimmed.starts_with("```") {
                let mut code_lines: Vec<&str> = Vec::new();
                i += 1;
                while i < lines.len() && !lines[i].trim().starts_with("```") {
                    code_lines.push(lines[i].as_str());
                    i += 1;
                }
                if i < lines.len() {
                    i += 1;
                }
                self.render_code_block(&code_lines, decor);
                continue;
            }

            // Toggle <details>
            if trimmed == "<details>" || trimmed.starts_with("<details ") {
                i += 1;
                let mut summary = "折叠内容".to_string();
                let mut inner: Vec<String> = Vec::new();
                while i < lines.len() && lines[i].trim() != "</details>" {
                    let cur = lines[i].trim();
                    if cur.starts_with("<summary>") && cur.ends_with("</summary>") && cur.len() >= 19 {
                        summary = cur[9..cur.len() - 10].to_string();
                    } else {
                        inner.push(lines[i].clone());
                    }
                    i += 1;
                }
                if i < lines.len() {
                    i += 1;
                }
                let mut runs = String::new();
                let mut st = InlineStyle::default();
                st.bold = true;
                self.push_run(&mut runs, "▸ ", st);
                self.render_inline(&summary, st, &mut runs);
                let ppr = build_ppr(None, decor, None, None, None);
                self.push_paragraph(&ppr, &runs);
                self.render_blocks(&inner, decor);
                continue;
            }

            // Columns block: flatten into sequential content
            if trimmed.starts_with("<div") && trimmed.contains("data-type=\"columns\"") {
                i += 1;
                let mut depth = 1;
                let mut filtered: Vec<String> = Vec::new();
                while i < lines.len() {
                    let t = lines[i].trim();
                    if t.starts_with("<div") && t.contains("data-type=\"columns\"") {
                        depth += 1;
                        i += 1;
                        continue;
                    }
                    if t == "</div>" {
                        depth -= 1;
                        i += 1;
                        if depth == 0 {
                            break;
                        }
                        continue;
                    }
                    if t == "<!-- column -->" || t == "<!-- /column -->" {
                        i += 1;
                        continue;
                    }
                    filtered.push(lines[i].clone());
                    i += 1;
                }
                self.render_blocks(&filtered, decor);
                continue;
            }

            // Link card: [link-card] url | title
            if trimmed.starts_with("[link-card]") {
                let rest = trimmed["[link-card]".len()..].trim();
                let (url, title) = match rest.split_once('|') {
                    Some((u, t)) => (u.trim(), t.trim()),
                    None => (rest, ""),
                };
                let mut runs = String::new();
                if !title.is_empty() {
                    let mut st = InlineStyle::default();
                    st.bold = true;
                    self.push_run(&mut runs, title, st);
                    self.push_run(&mut runs, "\n", InlineStyle::default());
                }
                if !url.is_empty() {
                    let rid = self.add_rel("hyperlink", url, true);
                    let mut st = InlineStyle::default();
                    st.underline = true;
                    st.color = Some("C0394B");
                    runs.push_str(&format!(
                        "<w:hyperlink r:id=\"{}\" w:history=\"1\">",
                        rid
                    ));
                    self.push_run(&mut runs, url, st);
                    runs.push_str("</w:hyperlink>");
                }
                let ppr = build_ppr(None, decor, None, None, None);
                self.push_paragraph(&ppr, &runs);
                i += 1;
                continue;
            }

            // Subpage card [[Target|Label]]
            if trimmed.starts_with("[[") && trimmed.ends_with("]]") && trimmed.len() > 4 {
                let inner = &trimmed[2..trimmed.len() - 2];
                let label = inner.rsplit('|').next().unwrap_or(inner).trim();
                let mut runs = String::new();
                let mut st = InlineStyle::default();
                st.color = Some("C0394B");
                self.push_run(&mut runs, &format!("↗ {}", label), st);
                let ppr = build_ppr(None, decor, None, None, None);
                self.push_paragraph(&ppr, &runs);
                i += 1;
                continue;
            }

            // Callout: > [!kind] title
            if trimmed.starts_with('>') {
                let after_gt = trimmed[1..].trim_start();
                if let Some(rest) = after_gt.strip_prefix("[!") {
                    if let Some(close) = rest.find(']') {
                        let kind_raw = rest[..close].trim().to_lowercase();
                        if matches!(kind_raw.as_str(), "info" | "tip" | "warning" | "important" | "note") {
                            let kind = if kind_raw == "note" { "info".to_string() } else { kind_raw };
                            let title = rest[close + 1..].trim().to_string();
                            let mut body_lines: Vec<String> = Vec::new();
                            i += 1;
                            while i < lines.len() && lines[i].trim_start().starts_with('>') {
                                let l = lines[i].trim_start();
                                let content = l.strip_prefix('>').unwrap_or(l);
                                let content = content.strip_prefix(' ').unwrap_or(content);
                                body_lines.push(content.to_string());
                                i += 1;
                            }
                            self.render_callout(&kind, &title, &body_lines);
                            continue;
                        }
                    }
                }
                // Blockquote
                let mut quote_lines: Vec<String> = Vec::new();
                while i < lines.len() && lines[i].trim_start().starts_with('>') {
                    let l = lines[i].trim_start();
                    let content = l.strip_prefix('>').unwrap_or(l);
                    let content = content.strip_prefix(' ').unwrap_or(content);
                    quote_lines.push(content.to_string());
                    i += 1;
                }
                let quote_decor = Some(Decor {
                    border: "E04F5F",
                    shading: None,
                    style: Some("Quote"),
                });
                self.render_blocks(&quote_lines, &quote_decor);
                continue;
            }

            // Horizontal rule
            if is_hr(trimmed) {
                let ppr = format!(
                    "{}<w:pBdr><w:bottom w:val=\"single\" w:sz=\"6\" w:space=\"1\" w:color=\"EEEEEE\"/></w:pBdr>{}",
                    build_ppr(None, &None, None, None, None),
                    spacing(80, 120, 240)
                );
                self.push_paragraph(&ppr, "");
                i += 1;
                continue;
            }

            // Table
            if trimmed.contains('|')
                && !is_table_sep(trimmed)
                && i + 1 < lines.len()
                && is_table_sep(lines[i + 1].trim())
            {
                let header = split_table_row(trimmed);
                let aligns: Vec<Option<&'static str>> = split_table_row(lines[i + 1].trim())
                    .iter()
                    .map(|c| parse_align(c))
                    .collect();
                i += 2;
                let mut rows: Vec<Vec<String>> = Vec::new();
                while i < lines.len() {
                    let t = lines[i].trim();
                    if t.is_empty() || !t.contains('|') || is_table_sep(t) {
                        break;
                    }
                    if t.starts_with("```") || t.starts_with("> [!") || t == "<details>" {
                        break;
                    }
                    rows.push(split_table_row(t));
                    i += 1;
                }
                self.render_table(&header, &aligns, &rows);
                continue;
            }

            // Headings
            if let Some((level, text)) = parse_heading(line) {
                self.render_heading(level, text, decor);
                i += 1;
                continue;
            }

            // Task list
            if is_task_line(line) {
                while i < lines.len() && is_task_line(&lines[i]) {
                    let t = lines[i].trim_start();
                    let rest = &t[3..];
                    let checked = rest.starts_with('x') || rest.starts_with('X');
                    let content = rest[2..].trim_start();
                    let mut prefix_style = InlineStyle::default();
                    prefix_style.symbol = true;
                    self.render_list_item(
                        if checked { "☑ " } else { "☐ " },
                        content,
                        decor,
                        prefix_style,
                    );
                    i += 1;
                }
                continue;
            }

            // Bullet list
            if is_bullet_line(line) {
                while i < lines.len() && is_bullet_line(&lines[i]) && !is_task_line(&lines[i]) {
                    let t = lines[i].trim_start();
                    let content = t[2..].trim_start();
                    self.render_list_item("• ", content, decor, InlineStyle::default());
                    i += 1;
                }
                continue;
            }

            // Ordered list
            if let Some((start_num, _)) = parse_ordered_item(line) {
                let mut num = start_num;
                while i < lines.len() {
                    if let Some((_, c)) = parse_ordered_item(&lines[i]) {
                        self.render_list_item(
                            &format!("{}. ", num),
                            c,
                            decor,
                            InlineStyle::default(),
                        );
                        num += 1;
                        i += 1;
                    } else {
                        break;
                    }
                }
                continue;
            }

            // Standalone image
            if trimmed.starts_with("![") {
                if let Some((alt, src, consumed)) = parse_image_at(trimmed) {
                    if consumed == trimmed.len() {
                        self.render_image_block(&alt, &src, decor);
                        i += 1;
                        continue;
                    }
                }
            }

            // Paragraph (one source line)
            self.render_paragraph(trimmed, decor);
            i += 1;
        }
    }

    fn finish(self) -> Result<Vec<u8>, String> {
        let document_xml = format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
<w:document xmlns:w=\"{}\" xmlns:r=\"{}\" xmlns:wp=\"{}\" xmlns:a=\"{}\" xmlns:pic=\"{}\"><w:body>{}\
<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"1440\" w:right=\"1440\" w:bottom=\"1440\" w:left=\"1440\" w:header=\"720\" w:footer=\"720\" w:gutter=\"0\"/></w:sectPr>\
</w:body></w:document>",
            NS_W, NS_R, NS_WP, NS_A, NS_PIC, self.body
        );

        let mut rels_xml = String::from(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>",
        );
        for rel in &self.rels {
            rels_xml.push_str(&format!(
                "<Relationship Id=\"{}\" Type=\"{}\" Target=\"{}\"{}/>",
                esc(&rel.id),
                esc(&rel.rel_type),
                esc(&rel.target),
                if rel.external { " TargetMode=\"External\"" } else { "" }
            ));
        }
        rels_xml.push_str("</Relationships>");

        let content_types = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\
<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\
<Default Extension=\"xml\" ContentType=\"application/xml\"/>\
<Default Extension=\"png\" ContentType=\"image/png\"/>\
<Default Extension=\"jpeg\" ContentType=\"image/jpeg\"/>\
<Default Extension=\"jpg\" ContentType=\"image/jpeg\"/>\
<Default Extension=\"gif\" ContentType=\"image/gif\"/>\
<Default Extension=\"bmp\" ContentType=\"image/bmp\"/>\
<Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>\
<Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/>\
</Types>";

        let root_rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">\
<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/>\
</Relationships>";

        let mut files: Vec<(String, Vec<u8>)> = vec![
            ("[Content_Types].xml".to_string(), content_types.as_bytes().to_vec()),
            ("_rels/.rels".to_string(), root_rels.as_bytes().to_vec()),
            ("word/document.xml".to_string(), document_xml.into_bytes()),
            ("word/styles.xml".to_string(), STYLES_XML.as_bytes().to_vec()),
            ("word/_rels/document.xml.rels".to_string(), rels_xml.into_bytes()),
        ];
        for item in self.media {
            files.push((format!("word/media/{}", item.name), item.data));
        }
        Ok(write_stored_zip(&files))
    }
}

const STYLES_XML: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\
<w:styles xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">\
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\" w:eastAsia=\"Microsoft YaHei\" w:cs=\"Calibri\"/><w:color w:val=\"23211F\"/><w:sz w:val=\"21\"/><w:szCs w:val=\"21\"/></w:rPr></w:rPrDefault>\
<w:pPrDefault><w:pPr><w:spacing w:after=\"150\" w:line=\"340\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults>\
<w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:qFormat/></w:style>\
<w:style w:type=\"paragraph\" w:styleId=\"Title\"><w:name w:val=\"Title\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:qFormat/>\
<w:pPr><w:spacing w:before=\"0\" w:after=\"260\" w:line=\"520\" w:lineRule=\"auto\"/></w:pPr>\
<w:rPr><w:b/><w:color w:val=\"1F1E1C\"/><w:sz w:val=\"44\"/><w:szCs w:val=\"44\"/></w:rPr></w:style>\
<w:style w:type=\"paragraph\" w:styleId=\"Heading1\"><w:name w:val=\"heading 1\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:qFormat/>\
<w:pPr><w:keepNext/><w:spacing w:before=\"300\" w:after=\"110\" w:line=\"360\" w:lineRule=\"auto\"/><w:outlineLvl w:val=\"0\"/></w:pPr>\
<w:rPr><w:b/><w:color w:val=\"1F1E1C\"/><w:sz w:val=\"38\"/><w:szCs w:val=\"38\"/></w:rPr></w:style>\
<w:style w:type=\"paragraph\" w:styleId=\"Heading2\"><w:name w:val=\"heading 2\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:qFormat/>\
<w:pPr><w:keepNext/><w:spacing w:before=\"260\" w:after=\"100\" w:line=\"360\" w:lineRule=\"auto\"/><w:outlineLvl w:val=\"1\"/></w:pPr>\
<w:rPr><w:b/><w:color w:val=\"1F1E1C\"/><w:sz w:val=\"32\"/><w:szCs w:val=\"32\"/></w:rPr></w:style>\
<w:style w:type=\"paragraph\" w:styleId=\"Heading3\"><w:name w:val=\"heading 3\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:qFormat/>\
<w:pPr><w:keepNext/><w:spacing w:before=\"220\" w:after=\"80\" w:line=\"340\" w:lineRule=\"auto\"/><w:outlineLvl w:val=\"2\"/></w:pPr>\
<w:rPr><w:b/><w:color w:val=\"1F1E1C\"/><w:sz w:val=\"28\"/><w:szCs w:val=\"28\"/></w:rPr></w:style>\
<w:style w:type=\"paragraph\" w:styleId=\"Heading4\"><w:name w:val=\"heading 4\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:qFormat/>\
<w:pPr><w:keepNext/><w:spacing w:before=\"200\" w:after=\"70\" w:line=\"340\" w:lineRule=\"auto\"/><w:outlineLvl w:val=\"3\"/></w:pPr>\
<w:rPr><w:b/><w:color w:val=\"1F1E1C\"/><w:sz w:val=\"24\"/><w:szCs w:val=\"24\"/></w:rPr></w:style>\
<w:style w:type=\"paragraph\" w:styleId=\"Quote\"><w:name w:val=\"Quote\"/><w:basedOn w:val=\"Normal\"/><w:qFormat/>\
<w:pPr><w:spacing w:before=\"100\" w:after=\"100\" w:line=\"340\" w:lineRule=\"auto\"/></w:pPr>\
<w:rPr><w:color w:val=\"767168\"/></w:rPr></w:style>\
<w:style w:type=\"paragraph\" w:styleId=\"CodeBlock\"><w:name w:val=\"CodeBlock\"/><w:basedOn w:val=\"Normal\"/>\
<w:pPr><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F7F7F7\"/><w:spacing w:before=\"100\" w:after=\"140\" w:line=\"270\" w:lineRule=\"auto\"/><w:ind w:left=\"120\" w:right=\"120\"/></w:pPr>\
<w:rPr><w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\" w:cs=\"Consolas\"/><w:sz w:val=\"19\"/><w:szCs w:val=\"19\"/></w:rPr></w:style>\
<w:style w:type=\"paragraph\" w:styleId=\"ListParagraph\"><w:name w:val=\"List Paragraph\"/><w:basedOn w:val=\"Normal\"/><w:qFormat/>\
<w:pPr><w:spacing w:before=\"0\" w:after=\"60\" w:line=\"340\" w:lineRule=\"auto\"/></w:pPr></w:style>\
</w:styles>";

fn is_hr(trimmed: &str) -> bool {
    let t = trimmed.trim();
    if t.len() < 3 {
        return false;
    }
    let mut chars = t.chars();
    let first = match chars.next() {
        Some(c) if c == '-' || c == '*' || c == '_' => c,
        _ => return false,
    };
    chars.all(|c| c == first)
}

fn parse_heading(line: &str) -> Option<(usize, &str)> {
    let trimmed = line.trim_start();
    let hashes = trimmed.chars().take_while(|c| *c == '#').count();
    if hashes == 0 || hashes > 4 {
        return None;
    }
    let rest = &trimmed[hashes..];
    if !rest.starts_with(' ') {
        return None;
    }
    Some((hashes, rest.trim_start()))
}

fn is_task_line(line: &str) -> bool {
    let t = line.trim_start();
    let Some(rest) = t.strip_prefix("- ").or_else(|| t.strip_prefix("* ")).or_else(|| t.strip_prefix("+ ")) else {
        return false;
    };
    rest.starts_with("[ ] ") || rest.starts_with("[x] ") || rest.starts_with("[X] ")
}

fn is_bullet_line(line: &str) -> bool {
    let t = line.trim_start();
    t.starts_with("- ") || t.starts_with("* ") || t.starts_with("+ ")
}

fn parse_ordered_item(line: &str) -> Option<(usize, &str)> {
    let t = line.trim_start();
    let digits: String = t.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    let rest = &t[digits.len()..];
    let rest = rest.strip_prefix(". ") ?;
    let num = digits.parse::<usize>().ok()?;
    Some((num, rest))
}

fn split_table_row(line: &str) -> Vec<String> {
    let mut s = line.trim();
    if let Some(rest) = s.strip_prefix('|') {
        s = rest;
    }
    if s.ends_with('|') && !s.ends_with("\\|") {
        s = &s[..s.len() - 1];
    }
    let mut cells = Vec::new();
    let mut cur = String::new();
    let chars: Vec<char> = s.chars().collect();
    let mut k = 0;
    while k < chars.len() {
        let ch = chars[k];
        if ch == '\\' && k + 1 < chars.len() && chars[k + 1] == '|' {
            cur.push('|');
            k += 2;
            continue;
        }
        if ch == '|' {
            cells.push(cur.trim().to_string());
            cur.clear();
            k += 1;
            continue;
        }
        cur.push(ch);
        k += 1;
    }
    cells.push(cur.trim().to_string());
    cells
}

fn is_table_sep(line: &str) -> bool {
    let t = line.trim();
    if !t.contains('|') || !t.contains('-') {
        return false;
    }
    t.chars().all(|c| c == '|' || c == '-' || c == ':' || c.is_whitespace())
}

fn parse_align(cell: &str) -> Option<&'static str> {
    let t = cell.trim();
    let left = t.starts_with(':');
    let right = t.ends_with(':');
    match (left, right) {
        (true, true) => Some("center"),
        (false, true) => Some("right"),
        (true, false) => Some("left"),
        _ => None,
    }
}

/// Parses `![alt](src)` at the start of `s`; returns `(alt, src, consumed_bytes)`.
fn parse_image_at(s: &str) -> Option<(String, String, usize)> {
    if !s.starts_with("![") {
        return None;
    }
    let rb = s.find("](")?;
    let alt = s[2..rb].to_string();
    let rest = &s[rb + 2..];
    let close = rest.find(')')?;
    let src = rest[..close].trim().to_string();
    if src.is_empty() {
        return None;
    }
    Some((alt, src, rb + 2 + close + 1))
}

/// Parses `[label](url)` at the start of `s`; returns `(label, url, consumed_bytes)`.
fn parse_link_at(s: &str) -> Option<(String, String, usize)> {
    if !s.starts_with('[') || s.starts_with("[[") {
        return None;
    }
    let rb = s.find("](")?;
    let label = s[1..rb].to_string();
    let rest = &s[rb + 2..];
    let close = rest.find(')')?;
    let url = rest[..close].trim().to_string();
    if url.is_empty() || url.chars().any(|c| c.is_whitespace()) {
        return None;
    }
    Some((label, url, rb + 2 + close + 1))
}

/* ============================ Minimal stored ZIP ============================ */

fn crc32(data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            if crc & 1 != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

fn write_stored_zip(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::new();
    let mut central: Vec<u8> = Vec::new();
    let mut count: u16 = 0;

    for (name, data) in files {
        let name_bytes = name.as_bytes();
        let crc = crc32(data);
        let size = data.len() as u32;
        let offset = out.len() as u32;
        let flags: u16 = 0x0800; // UTF-8 names

        // Local file header
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes());
        out.extend_from_slice(&flags.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // method: stored
        out.extend_from_slice(&0u16.to_le_bytes()); // mod time
        out.extend_from_slice(&0x0021u16.to_le_bytes()); // mod date 1980-01-01
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(data);

        // Central directory record
        central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes()); // version made by
        central.extend_from_slice(&20u16.to_le_bytes()); // version needed
        central.extend_from_slice(&flags.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0x0021u16.to_le_bytes());
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes()); // extra
        central.extend_from_slice(&0u16.to_le_bytes()); // comment
        central.extend_from_slice(&0u16.to_le_bytes()); // disk
        central.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        central.extend_from_slice(&0u32.to_le_bytes()); // external attrs
        central.extend_from_slice(&offset.to_le_bytes());
        central.extend_from_slice(name_bytes);
        count += 1;
    }

    let cd_offset = out.len() as u32;
    let cd_size = central.len() as u32;
    out.extend_from_slice(&central);

    // End of central directory
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

/// Builds a `.docx` document from a note title + Markdown body, embedding local images.
pub fn build_docx(vault_root: &Path, title: &str, markdown: &str) -> Result<Vec<u8>, String> {
    let normalized = markdown.replace("\r\n", "\n");
    let mut lines: Vec<String> = normalized.split('\n').map(|l| l.to_string()).collect();

    // Body commonly starts with `# <title>`; the docx already renders the title heading.
    if let Some(first_idx) = lines.iter().position(|l| !l.trim().is_empty()) {
        let trimmed = lines[first_idx].trim();
        if let Some(h) = trimmed.strip_prefix("# ") {
            if h.trim() == title.trim() {
                lines.remove(first_idx);
            }
        }
    }

    let mut ctx = Ctx::new(vault_root);
    // Title paragraph
    let mut title_runs = String::new();
    let mut title_style = InlineStyle::default();
    title_style.bold = true;
    ctx.push_run(&mut title_runs, title.trim(), title_style);
    let title_ppr = build_ppr(Some("Title"), &None, None, None, None);
    ctx.push_paragraph(&title_ppr, &title_runs);

    ctx.render_blocks(&lines, &None);
    ctx.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tiny_png() -> Vec<u8> {
        // 1x1 transparent PNG
        let b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
        base64::engine::general_purpose::STANDARD.decode(b64).unwrap()
    }

    #[test]
    fn builds_docx_with_embedded_image() {
        let root = std::env::temp_dir().join("clip_docx_test");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("assets")).unwrap();
        fs::write(root.join("assets/pic.png"), tiny_png()).unwrap();

        let md = "# 标题\n\n第一段 **加粗** 和 `code`\n\n> 引用内容\n\n- 项目一\n- 项目二\n\n![示意](assets/pic.png)\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n";
        let bytes = build_docx(&root, "标题", md).unwrap();
        assert_eq!(&bytes[..4], b"PK\x03\x04");
        // stored entries: names visible in the archive
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.contains("word/document.xml"));
        assert!(text.contains("word/media/image1.png"));
        assert!(text.contains("r:embed=\"rId2\""));

        // verify checksum/zip integrity with a simple parse of local headers
        let mut pos = 0usize;
        while pos + 30 <= bytes.len() && &bytes[pos..pos + 4] == b"PK\x03\x04" {
            let method = u16::from_le_bytes([bytes[pos + 8], bytes[pos + 9]]);
            assert_eq!(method, 0);
            let crc = u32::from_le_bytes([
                bytes[pos + 14],
                bytes[pos + 15],
                bytes[pos + 16],
                bytes[pos + 17],
            ]);
            let size = u32::from_le_bytes([
                bytes[pos + 18],
                bytes[pos + 19],
                bytes[pos + 20],
                bytes[pos + 21],
            ]) as usize;
            let name_len = u16::from_le_bytes([bytes[pos + 26], bytes[pos + 27]]) as usize;
            let extra_len = u16::from_le_bytes([bytes[pos + 28], bytes[pos + 29]]) as usize;
            let data_start = pos + 30 + name_len + extra_len;
            assert_eq!(crc32(&bytes[data_start..data_start + size]), crc);
            pos = data_start + size;
        }
        let _ = fs::remove_dir_all(&root);
    }
}
