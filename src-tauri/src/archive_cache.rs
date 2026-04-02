use sevenz_rust::SevenZReader;
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use zip::ZipArchive;

pub struct ArchiveCache {
    pub zip_handles: Mutex<HashMap<String, std::sync::Arc<Mutex<ZipArchive<File>>>>>,
    pub zip_order: Mutex<VecDeque<String>>,
    pub sevenz_handles: Mutex<HashMap<String, std::sync::Arc<Mutex<SevenZReader<File>>>>>,
    pub sevenz_order: Mutex<VecDeque<String>>,
    // Proposal C: Data Cache (Arc to avoid cloning large buffers)
    pub data_cache: Mutex<HashMap<String, Arc<Vec<u8>>>>,
    pub data_order: Mutex<VecDeque<String>>,
    pub max_data_cache: usize,
    // Proposal D: Temp Dir
    pub temp_dir: Mutex<Option<(String, PathBuf)>>,
    pub extraction_cache: Mutex<HashMap<String, PathBuf>>,
    pub extraction_order: Mutex<VecDeque<String>>,
    pub max_extraction_cache: usize,
}

impl ArchiveCache {
    pub fn new() -> Self {
        Self {
            zip_handles: Mutex::new(HashMap::new()),
            zip_order: Mutex::new(VecDeque::new()),
            sevenz_handles: Mutex::new(HashMap::new()),
            sevenz_order: Mutex::new(VecDeque::new()),
            data_cache: Mutex::new(HashMap::new()),
            data_order: Mutex::new(VecDeque::new()),
            max_data_cache: 200,
            temp_dir: Mutex::new(None),
            extraction_cache: Mutex::new(HashMap::new()),
            extraction_order: Mutex::new(VecDeque::new()),
            max_extraction_cache: 20,
        }
    }

    pub fn get_zip_handle(
        &self,
        path: &str,
    ) -> Result<std::sync::Arc<Mutex<ZipArchive<File>>>, String> {
        // Fast path: check cache under lock
        {
            let handles = self.zip_handles.lock().map_err(|e| e.to_string())?;
            let mut order = self.zip_order.lock().map_err(|e| e.to_string())?;
            if let Some(handle) = handles.get(path) {
                if let Some(pos) = order.iter().position(|p| p == path) {
                    order.remove(pos);
                }
                order.push_back(path.to_string());
                return Ok(handle.clone());
            }
        }

        // I/O outside lock
        let file = File::open(path).map_err(|e| e.to_string())?;
        let archive = ZipArchive::new(file).map_err(|e| e.to_string())?;
        let handle = std::sync::Arc::new(Mutex::new(archive));

        // Insert under lock (double-check for race)
        {
            let mut handles = self.zip_handles.lock().map_err(|e| e.to_string())?;
            let mut order = self.zip_order.lock().map_err(|e| e.to_string())?;
            if let Some(existing) = handles.get(path) {
                return Ok(existing.clone());
            }
            handles.insert(path.to_string(), handle.clone());
            order.push_back(path.to_string());
            if order.len() > 10 {
                if let Some(oldest) = order.pop_front() {
                    handles.remove(&oldest);
                }
            }
        }

        Ok(handle)
    }

    pub fn get_sevenz_handle(
        &self,
        path: &str,
    ) -> Result<std::sync::Arc<Mutex<SevenZReader<File>>>, String> {
        // Fast path: check cache under lock
        {
            let handles = self.sevenz_handles.lock().map_err(|e| e.to_string())?;
            let mut order = self.sevenz_order.lock().map_err(|e| e.to_string())?;
            if let Some(handle) = handles.get(path) {
                if let Some(pos) = order.iter().position(|p| p == path) {
                    order.remove(pos);
                }
                order.push_back(path.to_string());
                return Ok(handle.clone());
            }
        }

        // I/O outside lock
        let file = File::open(path).map_err(|e| e.to_string())?;
        let len = file.metadata().map_err(|e| e.to_string())?.len();
        let reader = SevenZReader::new(file, len, "".into()).map_err(|e| e.to_string())?;
        let handle = std::sync::Arc::new(Mutex::new(reader));

        // Insert under lock (double-check for race)
        {
            let mut handles = self.sevenz_handles.lock().map_err(|e| e.to_string())?;
            let mut order = self.sevenz_order.lock().map_err(|e| e.to_string())?;
            if let Some(existing) = handles.get(path) {
                return Ok(existing.clone());
            }
            handles.insert(path.to_string(), handle.clone());
            order.push_back(path.to_string());
            if order.len() > 10 {
                if let Some(oldest) = order.pop_front() {
                    handles.remove(&oldest);
                }
            }
        }

        Ok(handle)
    }

    pub fn get_cached_data(&self, path: &str) -> Option<Arc<Vec<u8>>> {
        let data_cache = self.data_cache.lock().ok()?;
        data_cache.get(path).cloned()
    }

    pub fn add_cached_data(&self, path: String, data: Arc<Vec<u8>>) {
        let Ok(mut data_cache) = self.data_cache.lock() else { return };
        let Ok(mut data_order) = self.data_order.lock() else { return };

        if !data_cache.contains_key(&path) {
            data_order.push_back(path.clone());
            if data_order.len() > self.max_data_cache {
                if let Some(oldest) = data_order.pop_front() {
                    data_cache.remove(&oldest);
                }
            }
        }
        data_cache.insert(path, data);
    }

    // Proposal D Helpers
    pub fn get_temp_file_path(&self, archive_path: &str, inner_path: &str) -> Option<PathBuf> {
        // Check temp_dir (current active archive)
        {
            let guard = self.temp_dir.lock().ok()?;
            if let Some((cached_archive, temp_root)) = &*guard {
                if cached_archive == archive_path {
                    let p = temp_root.join(inner_path.replace('/', "\\").trim_start_matches('\\'));
                    if p.exists() && p.is_file() {
                        return Some(p);
                    }
                }
            }
        }
        // Fallback: check extraction_cache (LRU 20 archives)
        {
            let cache = self.extraction_cache.lock().ok()?;
            if let Some(temp_root) = cache.get(archive_path) {
                let p = temp_root.join(inner_path.replace('/', "\\").trim_start_matches('\\'));
                if p.exists() && p.is_file() {
                    return Some(p);
                }
            }
        }
        None
    }

    pub fn set_temp_root(&self, archive_path: String, temp_root: PathBuf) {
        let Ok(mut guard) = self.temp_dir.lock() else { return };
        *guard = Some((archive_path, temp_root));
    }

    pub fn get_extraction_path(&self, archive_path: &str) -> Option<PathBuf> {
        let cache = self.extraction_cache.lock().ok()?;
        let mut order = self.extraction_order.lock().ok()?;
        if let Some(path) = cache.get(archive_path).cloned() {
            if let Some(pos) = order.iter().position(|p| p == archive_path) {
                order.remove(pos);
            }
            order.push_back(archive_path.to_string());
            Some(path)
        } else {
            None
        }
    }

    pub fn set_extraction_path(&self, archive_path: String, temp_path: PathBuf) {
        let Ok(mut cache) = self.extraction_cache.lock() else { return };
        let Ok(mut order) = self.extraction_order.lock() else { return };
        if let Some(pos) = order.iter().position(|p| p == &archive_path) {
            order.remove(pos);
        }
        order.push_back(archive_path.clone());
        cache.insert(archive_path.clone(), temp_path);
        while order.len() > self.max_extraction_cache {
            if let Some(oldest) = order.pop_front() {
                if let Some(old_path) = cache.remove(&oldest) {
                    // Clean up temp directory on LRU eviction
                    let _ = std::fs::remove_dir_all(&old_path);
                }
            }
        }
    }
}
