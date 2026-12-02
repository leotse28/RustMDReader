//! 构建脚本：为 Windows 可执行文件嵌入应用图标与版本资源，
//! 并扫描 web/ 目录生成内嵌资产表（新增静态资源无需改 main.rs）。

use std::path::Path;

/// 递归扫描 web/，生成 `$OUT_DIR/assets.rs`（EMBEDDED_ASSETS 表）。
fn gen_assets() {
    let root = Path::new("web");
    println!("cargo:rerun-if-changed=web");
    let mut files = Vec::new();
    fn walk(dir: &Path, root: &Path, out: &mut Vec<String>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(&p, root, out);
            } else if p.is_file() {
                let rel = p
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                out.push(rel);
            }
        }
    }
    walk(root, root, &mut files);
    files.sort();
    let mut code = String::from("// 由 build.rs 自动生成：web/ 目录全部静态资产。\n");
    code.push_str("pub static EMBEDDED_ASSETS: &[(&str, &[u8])] = &[\n");
    for rel in &files {
        code.push_str(&format!(
            "    ({:?}, include_bytes!(concat!(env!(\"CARGO_MANIFEST_DIR\"), \"/web/{}\"))),\n",
            rel, rel
        ));
    }
    code.push_str("];\n");
    let out = Path::new(&std::env::var("OUT_DIR").unwrap()).join("assets.rs");
    std::fs::write(out, code).expect("生成资产表失败");
}

fn main() {
    gen_assets();
    #[cfg(target_os = "windows")]
    {
        use winresource::WindowsResource;
        let mut res = WindowsResource::new();
        res.set_icon("assets/icon.ico");
        res.set("FileDescription", env!("CARGO_PKG_DESCRIPTION"));
        res.set("ProductName", "MD Reader");
        res.compile().expect("资源编译失败（需要 MSVC rc.exe 或 windres）");
    }
}
