fn main() {
    let icon_path = if std::path::Path::new("icons/manateca.ico").exists() {
        "icons/manateca.ico"
    } else {
        "icons/icon.ico"
    };
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .windows_attributes(tauri_build::WindowsAttributes::new().window_icon_path(icon_path)),
    )
    .expect("build ManaTeca resources");
}
