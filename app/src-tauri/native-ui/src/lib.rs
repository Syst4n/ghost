use serde_json::Value;
use tauri::{plugin::{Builder, PluginHandle, TauriPlugin}, State, Wry};

tauri::ios_plugin_binding!(init_plugin_groove_native);

struct GrooveNative(PluginHandle<Wry>);

#[tauri::command]
async fn present(native: State<'_, GrooveNative>, request: Value) -> Result<Value, String> {
    native.0.run_mobile_plugin_async("presentMenu", request).await.map_err(|error| error.to_string())
}

#[tauri::command]
async fn share(native: State<'_, GrooveNative>, text: String) -> Result<Value, String> {
    native.0.run_mobile_plugin_async("shareText", serde_json::json!({ "text": text })).await.map_err(|error| error.to_string())
}

#[tauri::command]
async fn record(native: State<'_, GrooveNative>, mode: String) -> Result<Value, String> {
    native.0.run_mobile_plugin_async("recordAudio", serde_json::json!({ "mode": mode })).await.map_err(|error| error.to_string())
}

#[tauri::command]
async fn copy(native: State<'_, GrooveNative>, text: String) -> Result<Value, String> {
    native.0.run_mobile_plugin_async("copyText", serde_json::json!({ "text": text })).await.map_err(|error| error.to_string())
}

#[tauri::command]
async fn haptic(native: State<'_, GrooveNative>, kind: String) -> Result<Value, String> {
    native.0.run_mobile_plugin_async("haptic", serde_json::json!({ "kind": kind })).await.map_err(|error| error.to_string())
}

#[tauri::command]
async fn back_gesture(native: State<'_, GrooveNative>, enabled: bool) -> Result<Value, String> {
    native.0.run_mobile_plugin_async("backGesture", serde_json::json!({ "enabled": enabled })).await.map_err(|error| error.to_string())
}

pub fn init() -> TauriPlugin<Wry> {
    use tauri::Manager;
    Builder::new("groove-native")
        .invoke_handler(tauri::generate_handler![present, share, record, copy, haptic, back_gesture])
        .setup(|app, api| {
            app.manage(GrooveNative(api.register_ios_plugin(init_plugin_groove_native)?));
            Ok(())
        })
        .build()
}
