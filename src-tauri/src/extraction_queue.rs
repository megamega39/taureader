//! 抽出待ち行列: 同一 (archive_path, inner_path) への同時リクエストをまとめ、
//! 重複抽出を避ける。

use crate::archive_cache::ArchiveCache;
use crate::archive::extract_single_entry;
use crate::error::Result;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::{Mutex, Notify, RwLock};

#[derive(Clone)]
enum ExtractionState {
    Pending,
    Ready(Result<Arc<Vec<u8>>>),
}

pub struct ExtractionQueue {
    in_flight: Mutex<HashMap<String, (Arc<Notify>, Arc<RwLock<ExtractionState>>)>>,
}

impl ExtractionQueue {
    pub fn new() -> Self {
        Self {
            in_flight: Mutex::new(HashMap::new()),
        }
    }

    /// フルファイル取得。同一キーへの同時リクエストは1回の抽出に集約する。
    pub async fn get_or_extract(
        &self,
        archive_path: &str,
        inner_path: &str,
        cache: Arc<ArchiveCache>,
    ) -> Result<Arc<Vec<u8>>> {
        let key = format!("{}!{}", archive_path, inner_path);

        if let Some(data) = cache.get_cached_data(&key) {
            return Ok(data);
        }

        let (notify, state) = {
            let mut guard = self.in_flight.lock().await;
            if let Some((notify, state)) = guard.get(&key) {
                let notify = Arc::clone(notify);
                let state = Arc::clone(state);
                drop(guard);
                loop {
                    let s = state.read().await;
                    if let ExtractionState::Ready(ref r) = *s {
                        return r.clone();
                    }
                    drop(s);
                    notify.notified().await;
                }
            }

            let notify = Arc::new(Notify::new());
            let state = Arc::new(RwLock::new(ExtractionState::Pending));
            guard.insert(key.clone(), (Arc::clone(&notify), Arc::clone(&state)));
            (notify, state)
        };

        // 抽出を開始
        let archive_path = archive_path.to_string();
        let inner_path = inner_path.to_string();
        let cache_clone = Arc::clone(&cache);
        let notify_clone = Arc::clone(&notify);

        let join = tokio::task::spawn_blocking(move || {
            extract_single_entry(&archive_path, &inner_path, cache_clone.as_ref())
        });

        let result = match join.await {
            Ok(r) => r.map(Arc::new),
            Err(e) => Err(crate::error::AppError::Internal(format!("Join error: {}", e))),
        };

        {
            let mut guard = state.write().await;
            *guard = ExtractionState::Ready(result.clone());
        }
        notify_clone.notify_waiters();

        if let Ok(ref data) = result {
            cache.add_cached_data(key.clone(), Arc::clone(data));
        }
        // 成功・失敗どちらの場合も in_flight から削除（メモリリーク防止）
        self.in_flight.lock().await.remove(&key);

        result
    }
}
