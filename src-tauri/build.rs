fn main() {
    // 图标（尤其是 Windows exe 内嵌资源）变化时强制重新运行构建脚本
    println!("cargo:rerun-if-changed=icons/icon.ico");
    println!("cargo:rerun-if-changed=tauri.conf.json");
    tauri_build::build()
}
