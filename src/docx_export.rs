//! Markdown 渲染模型 → .docx 导出（docx-rs）。
//! 模型由前端遍历渲染 DOM 生成（块级 JSON：标题/段落/列表/引用/代码/表格/图片路径），
//! 本模块只做 JSON → OOXML 映射，不重复实现 Markdown 解析。

use docx_rs::{
    AbstractNumbering, AlignmentType, BreakType, Docx, Hyperlink, HyperlinkType, IndentLevel,
    Level, LevelJc, LevelText, NumberFormat, Numbering, NumberingId, Paragraph, Pic, Run,
    RunFonts, SpecialIndentType, Start, Style, StyleType, Table, TableCell, TableRow, VAlignType,
    WidthType,
};
use serde_json::Value;

const EMU_PER_PX: u32 = 9525;
const MAX_IMG_W_PX: u32 = 600;
const MAX_IMG_H_PX: u32 = 900;
const BULLETS: [&str; 3] = ["•", "◦", "▪"];
const MONO_FONTS: fn() -> RunFonts = || {
    RunFonts::new()
        .ascii("Consolas")
        .hi_ansi("Consolas")
        .east_asia("Consolas")
        .cs("Consolas")
};

fn as_bool(v: Option<&Value>) -> bool {
    v.and_then(|x| x.as_bool()).unwrap_or(false)
}

/// 显示尺寸：缺失/为 0 回退默认，宽超 600px 或高超 900px（A4 可排高度）时等比缩小
fn fit_dims(mut w: u32, mut h: u32) -> (u32, u32) {
    if w == 0 || h == 0 {
        return (400, 300);
    }
    if w > MAX_IMG_W_PX {
        h = h * MAX_IMG_W_PX / w;
        w = MAX_IMG_W_PX;
    }
    if h > MAX_IMG_H_PX {
        w = w * MAX_IMG_H_PX / h;
        h = MAX_IMG_H_PX;
    }
    (w, h)
}

/// mermaid 渲染出的 SVG → PNG 字节（2x 栅格化保证清晰度，宽度上限 1200px）。
/// 需 htmlLabels:false 的纯 SVG（foreignObject 中的 HTML 文字无法栅格化）。
fn svg_to_png(svg: &str) -> Result<(Vec<u8>, u32, u32), String> {
    let mut db = resvg::usvg::fontdb::Database::new();
    db.load_system_fonts();
    let opt = resvg::usvg::Options {
        fontdb: std::sync::Arc::new(db),
        ..Default::default()
    };
    let tree = resvg::usvg::Tree::from_str(svg, &opt).map_err(|e| format!("SVG 解析失败：{e}"))?;
    let size = tree.size();
    let sw = size.width();
    let sh = size.height();
    if sw <= 0.0 || sh <= 0.0 {
        return Err("SVG 尺寸无效".to_string());
    }
    let scale = (1200.0 / sw).min(2.0);
    let pw = ((sw * scale).ceil() as u32).max(1);
    let ph = ((sh * scale).ceil() as u32).max(1);
    let mut pixmap = resvg::tiny_skia::Pixmap::new(pw, ph).ok_or_else(|| "位图分配失败".to_string())?;
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::from_scale(scale, scale),
        &mut pixmap.as_mut(),
    );
    let png = pixmap.encode_png().map_err(|e| format!("PNG 编码失败：{e}"))?;
    Ok((png, pw, ph))
}

fn load_pic(src: &str, w: Option<&Value>, h: Option<&Value>) -> Result<Pic, String> {
    // 图片来源两种：阅读器内联的 data URI（自包含，优先）或本地文件路径
    let buf = if let Some(rest) = src.strip_prefix("data:") {
        let (mime, payload) = rest.split_once(',').ok_or_else(|| "图片数据无效".to_string())?;
        let mime = mime.split(';').next().unwrap_or("");
        if mime.contains("svg") {
            return Err("SVG 图片暂不支持嵌入 DOCX（如需图片请导出 PDF）".to_string());
        }
        if !mime.starts_with("image/") {
            return Err("不支持的图片格式".to_string());
        }
        use base64::Engine;
        base64::engine::general_purpose::STANDARD
            .decode(payload)
            .map_err(|_| "图片数据解码失败".to_string())?
    } else {
        let p = src.strip_prefix("file:///").unwrap_or(src);
        let p = p.trim_start_matches('/');
        let p = if p.contains('/') && !p.contains('\\') {
            p.replace('/', "\\")
        } else {
            p.to_string()
        };
        std::fs::read(&p)
            .map_err(|_| format!("图片缺失: {}", src.chars().take(60).collect::<String>()))?
    };
    // 尺寸缺失/为 0（懒加载未解码）时回退默认，避免导出 1px 图
    let w = w.and_then(|v| v.as_i64()).filter(|x| *x > 0).unwrap_or(0) as u32;
    let h = h.and_then(|v| v.as_i64()).filter(|x| *x > 0).unwrap_or(0) as u32;
    let (w, h) = fit_dims(w, h);
    Ok(Pic::new(&buf).size(w * EMU_PER_PX, h * EMU_PER_PX))
}

/// 等宽源码块段落（普通代码块与 mermaid 栅格化失败时的回退共用）
fn code_paragraph(text: &str) -> Paragraph {
    let mut p = Paragraph::new().indent(Some(200), None, None, None);
    for (i, line) in text.split('\n').enumerate() {
        if i > 0 {
            p = p.add_run(Run::new().add_break(BreakType::TextWrapping));
        }
        p = p.add_run(
            Run::new()
                .add_text(line)
                .fonts(MONO_FONTS())
                .size(19)
                .color("333333"),
        );
    }
    p
}

// 把模型 runs 追加进段落（保持顺序：文本 run / 换行 / 图片 / 超链接）
fn add_runs(mut p: Paragraph, runs: Option<&Value>) -> Paragraph {
    let Some(list) = runs.and_then(|r| r.as_array()) else { return p };
    for r in list {
        if r.get("br").is_some() {
            p = p.add_run(Run::new().add_break(BreakType::TextWrapping));
            continue;
        }
        if let Some(src) = r.get("img").and_then(|v| v.as_str()) {
            match load_pic(src, r.get("w"), r.get("h")) {
                Ok(pic) => p = p.add_run(Run::new().add_image(pic)),
                Err(msg) => p = p.add_run(Run::new().add_text(format!("[{msg}]")).color("999999")),
            }
            continue;
        }
        let text = r.get("text").and_then(|t| t.as_str()).unwrap_or("");
        if text.is_empty() {
            continue;
        }
        let mut run = Run::new().add_text(text);
        if as_bool(r.get("bold")) {
            run = run.bold();
        }
        if as_bool(r.get("italic")) {
            run = run.italic();
        }
        if as_bool(r.get("strike")) {
            run = run.strike();
        }
        if as_bool(r.get("code")) {
            run = run.fonts(MONO_FONTS()).size(20).color("C7254E");
        }
        if let Some(href) = r.get("href").and_then(|v| v.as_str()) {
            if !href.is_empty() {
                let link = Hyperlink::new(href, HyperlinkType::External)
                    .add_run(run.color("0563C1"));
                p = p.add_hyperlink(link);
                continue;
            }
        }
        p = p.add_run(run);
    }
    p
}

pub fn export_docx(path: &str, model: &Value) -> Result<(), String> {
    let blocks = model
        .get("blocks")
        .and_then(|b| b.as_array())
        .ok_or_else(|| "模型缺少 blocks".to_string())?;
    let mut doc = Docx::new();

    // 标题样式 Heading1-6（Word 内置样式名）
    let head_sizes = [32usize, 28, 26, 24, 24, 24];
    for (i, size) in head_sizes.iter().enumerate() {
        doc = doc.add_style(
            Style::new(format!("Heading{}", i + 1), StyleType::Paragraph)
                .name(format!("heading {}", i + 1))
                .bold()
                .size(*size),
        );
    }

    // 列表编号：abstract 1 = 项目符号，abstract 2 = 数字（各 3 层缩进）
    let mut bullet = AbstractNumbering::new(1);
    let mut decimal = AbstractNumbering::new(2);
    for lvl in 0..3usize {
        let ind = 720 + lvl as i32 * 480;
        bullet = bullet.add_level(
            Level::new(
                lvl,
                Start::new(1),
                NumberFormat::new("bullet"),
                LevelText::new(BULLETS[lvl]),
                LevelJc::new("left"),
            )
            .indent(Some(ind), Some(SpecialIndentType::Hanging(360)), None, None),
        );
        decimal = decimal.add_level(
            Level::new(
                lvl,
                Start::new(1),
                NumberFormat::new("decimal"),
                LevelText::new(format!("%{}.", lvl + 1)),
                LevelJc::new("left"),
            )
            .indent(Some(ind), Some(SpecialIndentType::Hanging(360)), None, None),
        );
    }
    doc = doc
        .add_abstract_numbering(bullet)
        .add_abstract_numbering(decimal)
        .add_numbering(Numbering::new(1, 1))
        .add_numbering(Numbering::new(2, 2));

    for b in blocks {
        match b.get("t").and_then(|t| t.as_str()).unwrap_or("") {
            "h" => {
                let level = b.get("level").and_then(|v| v.as_u64()).unwrap_or(1).clamp(1, 6) as usize;
                let mut p = add_runs(Paragraph::new(), b.get("runs")).style(&format!("Heading{level}"));
                if b.get("align").and_then(|v| v.as_str()) == Some("center") {
                    p = p.align(AlignmentType::Center);
                }
                doc = doc.add_paragraph(p);
            }
            "p" => {
                let mut p = add_runs(Paragraph::new(), b.get("runs"));
                if b.get("align").and_then(|v| v.as_str()) == Some("center") {
                    p = p.align(AlignmentType::Center);
                }
                doc = doc.add_paragraph(p);
            }
            "quote" => {
                let p = add_runs(Paragraph::new(), b.get("runs"))
                    .indent(Some(720), None, None, None)
                    .align(AlignmentType::Left);
                doc = doc.add_paragraph(p);
            }
            "li" => {
                let ordered = as_bool(b.get("ordered"));
                let level = b.get("level").and_then(|v| v.as_u64()).unwrap_or(0).clamp(0, 2) as usize;
                let p = add_runs(Paragraph::new(), b.get("runs")).numbering(
                    NumberingId::new(if ordered { 2 } else { 1 }),
                    IndentLevel::new(level),
                );
                doc = doc.add_paragraph(p);
            }
            "code" => {
                let text = b.get("text").and_then(|v| v.as_str()).unwrap_or("");
                doc = doc.add_paragraph(code_paragraph(text));
            }
            "mermaid" => {
                // 优先：前端 canvas 栅格化的 PNG data URI（样式保真）；
                // 回退：resvg 栅格化 SVG（不解析 <style>，可能丢色）；
                // 再回退：等宽源码块（占位文本带出原因）。
                let w0 = b.get("w").and_then(|v| v.as_i64()).filter(|x| *x > 0).unwrap_or(0) as u32;
                let h0 = b.get("h").and_then(|v| v.as_i64()).filter(|x| *x > 0).unwrap_or(0) as u32;
                let img = b.get("img").and_then(|v| v.as_str()).unwrap_or("");
                let svg = b.get("svg").and_then(|v| v.as_str()).unwrap_or("");
                let attempted: Result<Option<Pic>, String> = if !img.is_empty() {
                    load_pic(img, b.get("w"), b.get("h")).map(Some)
                } else if !svg.is_empty() {
                    svg_to_png(svg).map(|(buf, pw, ph)| {
                        let (dw, dh) = fit_dims(if w0 > 0 { w0 } else { pw }, if h0 > 0 { h0 } else { ph });
                        Some(Pic::new(&buf).size(dw * EMU_PER_PX, dh * EMU_PER_PX))
                    })
                } else {
                    Ok(None)
                };
                match attempted {
                    Ok(Some(pic)) => {
                        doc = doc.add_paragraph(
                            Paragraph::new()
                                .align(AlignmentType::Center)
                                .add_run(Run::new().add_image(pic)),
                        );
                    }
                    Ok(None) => {
                        let text = b.get("text").and_then(|v| v.as_str()).unwrap_or("");
                        doc = doc.add_paragraph(code_paragraph(text));
                    }
                    Err(msg) => {
                        let text = b.get("text").and_then(|v| v.as_str()).unwrap_or("");
                        doc = doc.add_paragraph(code_paragraph(&format!(
                            "[流程图未能转为图片：{msg}]\n\n{text}"
                        )));
                    }
                }
            }
            "table" => {
                let Some(rows) = b.get("rows").and_then(|v| v.as_array()) else { continue };
                let ncols = rows.iter().map(|r| r.as_array().map_or(1, |a| a.len().max(1))).max().unwrap_or(1);
                let mut trows = Vec::new();
                for row in rows {
                    let Some(cells) = row.as_array() else { continue };
                    let mut tcells = Vec::new();
                    for cell in cells {
                        let p = add_runs(Paragraph::new(), cell.get("runs"));
                        let mut c = TableCell::new().add_paragraph(p);
                        if as_bool(cell.get("header")) {
                            c = c.vertical_align(VAlignType::Center);
                        }
                        tcells.push(c);
                    }
                    trows.push(TableRow::new(tcells));
                }
                let grid = vec![(9000 / ncols) as usize; ncols];
                doc = doc.add_table(Table::new(trows).set_grid(grid).width(9000, WidthType::Dxa));
            }
            "hr" => {
                let p = Paragraph::new()
                    .align(AlignmentType::Center)
                    .add_run(Run::new().add_text("─────────────────").color("BBBBBB"));
                doc = doc.add_paragraph(p);
            }
            _ => {}
        }
    }

    let file = std::fs::File::create(path).map_err(|e| format!("无法创建文件：{e}"))?;
    doc.pack(file).map_err(|e| format!("DOCX 生成失败：{e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn svg_to_png_renders_shapes_and_text() {
        let svg = r##"<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" viewBox="0 0 120 40"><rect x="1" y="1" width="118" height="38" fill="#ffffff"/><text x="10" y="25" font-family="Arial" font-size="12" fill="#000000">Hi</text></svg>"##;
        let (png, w, h) = super::svg_to_png(svg).expect("栅格化失败");
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
        assert!(w >= 120 && h >= 40, "尺寸异常: {w}x{h}");
    }

    #[test]
    fn export_docx_from_dumped_model() {
        let Ok(p) = std::env::var("MMD_MODEL") else { return };
        let model: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&p).expect("read model")).expect("parse model");
        let out = std::env::temp_dir().join("mdreader-dump-export.docx");
        super::export_docx(out.to_str().unwrap(), &model).expect("export failed");
        let size = std::fs::metadata(&out).unwrap().len();
        println!("dump-export bytes: {size}");
    }

    #[test]
    fn svg_to_png_rejects_garbage() {
        assert!(super::svg_to_png("not a svg").is_err());
    }

    #[test]
    fn svg_to_png_real_file() {
        let Ok(p) = std::env::var("MMD_SVG") else { return };
        let svg = std::fs::read_to_string(&p).expect("read svg");
        match super::svg_to_png(&svg) {
            Ok((_, w, h)) => println!("OK {w}x{h}"),
            Err(e) => panic!("ERR: {e}"),
        }
    }

    #[test]
    fn export_docx_with_real_mermaid_svg() {
        let Ok(p) = std::env::var("MMD_SVG") else { return };
        let svg = std::fs::read_to_string(&p).expect("read svg");
        let model = serde_json::json!({"blocks": [
            {"t": "h", "level": 1, "runs": [{"text": "T"}]},
            {"t": "mermaid", "text": "flowchart LR\n A --> B", "svg": svg, "w": 420, "h": 1266}
        ]});
        let out = std::env::temp_dir().join("mdreader-mmd-test.docx");
        super::export_docx(out.to_str().unwrap(), &model).expect("export failed");
        let size = std::fs::metadata(&out).unwrap().len();
        println!("docx bytes: {size}");
        assert!(size > 30_000, "mermaid PNG 未嵌入？docx 仅 {size} 字节");
    }
}
