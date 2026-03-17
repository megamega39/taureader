use sevenz_rust::SevenZReader;
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::path::PathBuf;
use std::sync::Mutex;
use zip::ZipArchive;

pub struct ArchiveCache {
    pub zip_handles: Mutex<HashMap<String, std::sync::Arc<Mutex<ZipArchive<File>>>>>,
    pub zip_order: Mutex<VecDeque<String>>,
    pub sevenz_handles: Mutex<HashMap<String, std::sync::Arc<Mutex<SevenZReader<File>>>>>,
    pub sevenz_order: Mutex<VecDeque<String>>,
    // Proposal C: Data Cache
    pub data_cache: Mutex<HashMap<String, Vec<u8>>>,
    pub data_order: Mutex<VecDeque<String>>,
    pub max_data_cache: usize,
    // Proposal D: Temp Dir
    pub temp_dir: Mutex<Option<(String, PathBuf)>>,
    pub extraction_cache: Mutex<HashMap<String, PathBuf>>,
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
            max_data_cache: 10,
            temp_dir: Mutex::new(None),
            extraction_cache: Mutex::new(HashMap::new()),
        }
    }

    pub fn get_zip_handle(
        &self,
        path: &str,
    ) -> Result<std::sync::Arc<Mutex<ZipArchive<File>>>, String> {
        let mut handles = self.zip_handles.lock().unwrap();
        let mut order = self.zip_order.lock().unwrap();

        if let Some(handle) = handles.get(path) {
            // Move to back of order (most recent)
            if let Some(pos) = order.iter().position(|p| p == path) {
                order.remove(pos);
            }
            order.push_back(path.to_string());
            return Ok(handle.clone());
        }

        // Not in cache, open new
        let file = File::open(path).map_err(|e| e.to_string())?;
        let archive = ZipArchive::new(file).map_err(|e| e.to_string())?;
        let handle = std::sync::Arc::new(Mutex::new(archive));

        handles.insert(path.to_string(), handle.clone());
        order.push_back(path.to_string());

        // Prune if too many
        if order.len() > 10 {
            if let Some(oldest) = order.pop_front() {
                handles.remove(&oldest);
            }
        }

        Ok(handle)
    }

    pub fn get_sevenz_handle(
        &self,
        path: &str,
    ) -> Result<std::sync::Arc<Mutex<SevenZReader<File>>>, String> {
        let mut handles = self.sevenz_handles.lock().unwrap();
        let mut order = self.sevenz_order.lock().unwrap();

        if let Some(handle) = handles.get(path) {
            if let Some(pos) = order.iter().position(|p| p == path) {
                order.remove(pos);
            }
            order.push_back(path.to_string());
            return Ok(handle.clone());
        }

        let file = File::open(path).map_err(|e| e.to_string())?;
        let len = file.metadata().map_err(|e| e.to_string())?.len();
        let reader = SevenZReader::new(file, len, "".into()).map_err(|e| e.to_string())?;
        let handle = std::sync::Arc::new(Mutex::new(reader));

        handles.insert(path.to_string(), handle.clone());
        order.push_back(path.to_string());

        if order.len() > 10 {
            if let Some(oldest) = order.pop_front() {
                handles.remove(&oldest);
            }
        }

        Ok(handle)
    }

    pub fn get_cached_data(&self, path: &str) -> Option<Vec<u8>> {
        let data_cache = self.data_cache.lock().unwrap();
        data_cache.get(path).cloned()
    }

    pub fn add_cached_data(&self, path: String, data: Vec<u8>) {
        let mut data_cache = self.data_cache.lock().unwrap();
        let mut data_order = self.data_order.lock().unwrap();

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
        let guard = self.temp_dir.lock().unwrap();
        if let Some((cached_archive, temp_root)) = &*guard {
            if cached_archive == archive_path {
                let p = temp_root.join(inner_path.replace('/', "\\").trim_start_matches('\\'));
                if p.exists() && p.is_file() {
                    return Some(p);
                }
            }
        }
        None
    }

    pub fn set_temp_root(&self, archive_path: String, temp_root: PathBuf) {
        let mut guard = self.temp_dir.lock().unwrap();
        // Simple logic: if changing archive, we could clean up old one, but for now just update
        *guard = Some((archive_path, temp_root));
    }

    pub fn get_extraction_path(&self, archive_path: &str) -> Option<PathBuf> {
        let guard = self.extraction_cache.lock().unwrap();
        guard.get(archive_path).cloned()
    }

    pub fn set_extraction_path(&self, archive_path: String, temp_path: PathBuf) {
        let mut guard = self.extraction_cache.lock().unwrap();
        guard.insert(archive_path, temp_path);
    }
}
