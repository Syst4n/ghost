//! Files sent to Ghost Bot from outside the window (Mac): dropped on the Dock icon, "Open With > Ghost Bot", or
//! Finder's Services > Send to Ghost Bot (mac_services.rs). They land in the open bot's message box, the same as
//! files dropped on the window (ChatView `groove:drop-files`), so you can add words before sending.
//!
//! The page reads each file through `read_dropped_file`, which serves only files handed over this way: the page
//! can't use it to read anything else on the Mac.
//!
//! On Windows only the Ask box uses this: the files dropped or pasted into it (quick_ask.rs).
#![cfg_attr(windows, allow(dead_code))]

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

/// The largest file Ghost Bot takes this way (the hub's upload limit is about the same).
pub const MAX_FILE_BYTES: u64 = 200 * 1024 * 1024;
const MAX_FILES: usize = 20;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct HandedFile {
    pub path: String,
    pub name: String,
    pub size: u64,
}

/// Files handed over and not yet read by the page.
static HANDED: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);
/// Handed over before the page could listen (the app was launched by the drop).
static WAITING: Mutex<Vec<HandedFile>> = Mutex::new(Vec::new());

/// The plain files among `paths` (folders and missing files are skipped), at most MAX_FILES.
pub fn usable(paths: &[PathBuf]) -> Vec<HandedFile> {
    paths
        .iter()
        .filter_map(|path| {
            let meta = std::fs::metadata(path).ok()?;
            let name = path.file_name()?.to_string_lossy().into_owned();
            meta.is_file().then(|| HandedFile { path: path.to_string_lossy().into_owned(), name, size: meta.len() })
        })
        .take(MAX_FILES)
        .collect()
}

/// Paths of the `file://` links among `urls`.
pub fn file_paths(urls: &[tauri::Url]) -> Vec<PathBuf> {
    urls.iter().filter(|u| u.scheme() == "file").filter_map(|u| u.to_file_path().ok()).collect()
}

/// Keep the files the page may now read, skipping ones already waiting for it: macOS can deliver the same drop on
/// the Dock icon twice.
pub fn note_new(files: Vec<HandedFile>) -> Vec<HandedFile> {
    let Ok(mut handed) = HANDED.lock() else { return Vec::new() };
    let set = handed.get_or_insert_with(HashSet::new);
    files.into_iter().filter(|f| set.insert(PathBuf::from(&f.path))).collect()
}

/// Bring the window forward and give the files to the page.
pub fn hand_over(app: &AppHandle, paths: &[PathBuf]) {
    crate::show_main(app);
    let files = note_new(usable(paths));
    if files.is_empty() {
        return;
    }
    if crate::page_listens() {
        let _ = app.emit("groove-files", files);
    } else if let Ok(mut waiting) = WAITING.lock() {
        waiting.extend(files);
    }
}

/// The page asks once it listens: files handed over before then.
#[tauri::command]
pub fn pending_files() -> Vec<HandedFile> {
    WAITING.lock().map(|mut list| std::mem::take(&mut *list)).unwrap_or_default()
}

/// Whether the page may read `path`: only a file handed over and not read yet.
fn take_handed(path: &Path) -> bool {
    HANDED.lock().map(|mut handed| handed.as_mut().is_some_and(|set| set.remove(path))).unwrap_or(false)
}

/// The bytes of a handed-over file (once).
#[tauri::command]
pub fn read_dropped_file(path: String) -> Result<tauri::ipc::Response, String> {
    let path = PathBuf::from(path);
    if !take_handed(&path) {
        return Err("Ghost Bot was not given that file.".into());
    }
    let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
    if size > MAX_FILE_BYTES {
        return Err(format!("{} is larger than 200 MB.", path.display()));
    }
    std::fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ghost-files-test-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn only_plain_files_are_used() {
        let dir = scratch("usable");
        let file = dir.join("photo.jpg");
        std::fs::write(&file, b"12345").unwrap();
        let got = usable(&[file.clone(), dir.clone(), dir.join("missing.txt")]);
        assert_eq!(got, vec![HandedFile { path: file.to_string_lossy().into(), name: "photo.jpg".into(), size: 5 }]);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn file_links_become_paths() {
        let urls = [
            tauri::Url::parse("file:///Users/me/A%20B.pdf").unwrap(),
            tauri::Url::parse("groovebot://open/ghost").unwrap(),
        ];
        assert_eq!(file_paths(&urls), vec![PathBuf::from("/Users/me/A B.pdf")]);
    }

    #[test]
    fn a_file_delivered_twice_is_handed_over_once() {
        let file = HandedFile { path: "/tmp/ghost-twice-test.txt".into(), name: "ghost-twice-test.txt".into(), size: 1 };
        assert_eq!(note_new(vec![file.clone()]).len(), 1);
        assert_eq!(note_new(vec![file.clone()]).len(), 0);
        assert!(take_handed(Path::new(&file.path)));
        assert_eq!(note_new(vec![file]).len(), 1); // read since, so a new drop of it counts again
    }

    #[test]
    fn the_page_reads_only_handed_files_and_only_once() {
        let dir = scratch("read");
        let file = dir.join("note.txt");
        std::fs::write(&file, b"hi").unwrap();
        assert!(read_dropped_file(file.to_string_lossy().into()).is_err());
        HANDED.lock().unwrap().get_or_insert_with(HashSet::new).insert(file.clone());
        assert!(read_dropped_file(file.to_string_lossy().into()).is_ok());
        assert!(read_dropped_file(file.to_string_lossy().into()).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
