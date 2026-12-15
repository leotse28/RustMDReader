//! 文件系统操作：扩展名集合、目录树、相对资源、原子保存，均与 Python 版对齐。

use base64::Engine;
use serde_json::{json, Value};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

pub const TEXT_EXT: &[&str] = &[
    ".md", ".markdown", ".mdown", ".mkd", ".mkdn", ".mdx", ".txt", ".text", ".rst",
];
pub const IMG_EXT: &[&str] = &[
    ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".bmp", ".ico", ".avif",
];

/// 与 Python 3.12 mimetypes（含 Windows 注册表）逐项一致；None → application/octet-stream。
fn mime_for(ext: &str) -> &'static str {
    match ext {
        ".png" => "image/png",
        ".jpg" | ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".svg" => "image/svg+xml",
        ".bmp" => "image/bmp",
        ".ico" => "image/x-icon",
        ".avif" => "image/avif",
        ".txt" => "text/plain",
        _ => "application/octet-stream",
    }
}

fn ext_lower(p: &Path) -> Option<String> {
    p.extension()
        .map(|e| format!(".{}", e.to_string_lossy().to_lowercase()))
}

pub fn is_text_file(p: &Path) -> bool {
    matches!(ext_lower(p).as_deref(), Some(e) if TEXT_EXT.contains(&e))
}

/// str(Path(x)) 的等价物：分隔符统一为反斜杠并折叠重复（保留 UNC 前缀）。
/// 必须按字符（而非字节）迭代，否则 UTF-8 多字节字符会被逐字节腐蚀。
pub fn norm_path(p: &Path) -> String {
    let s = p.to_string_lossy().replace('/', "\\");
    let mut out = String::with_capacity(s.len());
    let mut prev_bs = false;
    for (i, c) in s.chars().enumerate() {
        if c == '\\' {
            if prev_bs && i != 1 {
                continue;
            }
            prev_bs = true;
        } else {
            prev_bs = false;
        }
        out.push(c);
    }
    out
}

pub fn list_folder(folder: &Path) -> Value {
    let mut items: Vec<Value> = Vec::new();
    if let Ok(entries) = fs::read_dir(folder) {
        let mut list: Vec<PathBuf> = entries.filter_map(|e| e.ok()).map(|e| e.path()).collect();
        list.sort_by_key(|p| {
            (
                !p.is_dir(),
                p.file_name()
                    .map(|n| n.to_string_lossy().to_lowercase())
                    .unwrap_or_default(),
            )
        });
        for p in list {
            let name = p
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            if name.starts_with('.') {
                continue;
            }
            if p.is_dir() {
                items.push(json!({"type": "dir", "name": name, "path": norm_path(&p)}));
            } else if is_text_file(&p) {
                let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                items.push(json!({"type": "file", "name": name, "path": norm_path(&p), "size": size}));
            }
        }
    }
    let root_str = norm_path(folder);
    let name = folder
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| root_str.clone());
    json!({"folder": root_str, "name": name, "items": items})
}

pub fn read_asset(base_dir: &str, relative: &str) -> Option<String> {
    let rel = percent_encoding::percent_decode_str(relative)
        .decode_utf8_lossy()
        .into_owned();
    let candidate = Path::new(base_dir).join(&rel).canonicalize().ok()?;
    if !candidate.is_file() {
        return None;
    }
    let ext = ext_lower(&candidate)?;
    if !IMG_EXT.contains(&ext.as_str()) && !TEXT_EXT.contains(&ext.as_str()) {
        return None;
    }
    if fs::metadata(&candidate).ok()?.len() > 25 * 1024 * 1024 {
        return None;
    }
    let data = fs::read(&candidate).ok()?;
    Some(format!(
        "data:{};base64,{}",
        mime_for(&ext),
        base64::engine::general_purpose::STANDARD.encode(data)
    ))
}

/// 读取任意绝对路径的图片为 data URL（嵌入文档用；仅图片扩展名，≤25MB）。
pub fn read_image_abs(path: &str) -> Option<String> {
    let candidate = Path::new(path).canonicalize().ok()?;
    if !candidate.is_file() {
        return None;
    }
    let ext = ext_lower(&candidate)?;
    if !IMG_EXT.contains(&ext.as_str()) {
        return None;
    }
    if fs::metadata(&candidate).ok()?.len() > 25 * 1024 * 1024 {
        return None;
    }
    let data = fs::read(&candidate).ok()?;
    Some(format!(
        "data:{};base64,{}",
        mime_for(&ext),
        base64::engine::general_purpose::STANDARD.encode(data)
    ))
}

/// 相对路径文件是否存在（图片修复用；不读内容）。
pub fn file_exists(base_dir: &str, relative: &str) -> bool {
    let rel = percent_encoding::percent_decode_str(relative)
        .decode_utf8_lossy()
        .into_owned();
    Path::new(base_dir)
        .join(&rel)
        .canonicalize()
        .map(|p| p.is_file())
        .unwrap_or(false)
}

/// 在目录树中按文件名（不区分大小写）查找，深度受限，跳过隐藏目录。
pub fn find_files(base_dir: &str, name: &str, max_depth: u32) -> Vec<String> {
    let target = name.to_lowercase();
    let mut out = Vec::new();
    let mut budget = 20000usize;
    fn walk(dir: &Path, target: &str, depth: u32, max: u32, out: &mut Vec<String>, budget: &mut usize) {
        if depth > max || *budget == 0 {
            return;
        }
        let entries = match fs::read_dir(dir) {
            Ok(e) => e,
            Err(_) => return,
        };
        for e in entries.flatten() {
            if *budget == 0 {
                return;
            }
            *budget -= 1;
            let p = e.path();
            let fname = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            if p.is_dir() {
                if !fname.starts_with('.') {
                    walk(&p, target, depth + 1, max, out, budget);
                }
            } else if fname.to_lowercase() == target {
                out.push(norm_path(&p));
            }
        }
    }
    walk(Path::new(base_dir), &target, 0, max_depth.min(6), &mut out, &mut budget);
    out
}

/// 把 data URL 图片写回目录（提取嵌入图片用）：重名自动加 -1/-2 后缀，返回文件名。
pub fn write_asset(base_dir: &str, name: &str, data_url: &str) -> Result<String, String> {
    let rest = data_url.strip_prefix("data:image/").ok_or("仅支持图片 data URL")?;
    let (mime, b64) = rest.split_once(";base64,").ok_or("data URL 格式错误")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| format!("base64 解码失败: {e}"))?;
    if bytes.len() > 25 * 1024 * 1024 {
        return Err("图片超过 25MB".into());
    }
    let dir = Path::new(base_dir);
    if !dir.is_dir() {
        return Err("目录不存在".into());
    }
    let ext = match mime.split(';').next().unwrap_or("png") {
        "png" => "png",
        "jpeg" | "jpg" => "jpg",
        "gif" => "gif",
        "svg+xml" => "svg",
        "webp" => "webp",
        "bmp" => "bmp",
        "x-icon" | "vnd.microsoft.icon" => "ico",
        "avif" => "avif",
        other => other,
    }
    .to_string();
    let stem: String = Path::new(name)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "image".into())
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '_' })
        .collect();
    let stem = if stem.is_empty() { "image".to_string() } else { stem };
    let mut fname = format!("{stem}.{ext}");
    let mut n = 1;
    while dir.join(&fname).exists() {
        fname = format!("{stem}-{n}.{ext}");
        n += 1;
    }
    fs::write(dir.join(&fname), &bytes).map_err(|e| e.to_string())?;
    Ok(fname)
}

/// 原子写入 UTF-8（无 BOM、无换行转换）：先写 .tmp 再 replace。
pub fn save_file(path: &Path, content: &str) -> io::Result<()> {
    if path.file_name().is_none() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "invalid path"));
    }
    let tmp = PathBuf::from(format!("{}.tmp", path.display()));
    let write = || -> io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(content.as_bytes())?;
        let _ = f.sync_all();
        Ok(())
    };
    if let Err(e) = write() {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    match fs::rename(&tmp, path) {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(e)
        }
    }
}
