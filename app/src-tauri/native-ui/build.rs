fn main() {
    tauri_plugin::Builder::new(&["present", "share", "record", "copy", "haptic", "back_gesture"])
        .ios_path("ios")
        .build();
}
