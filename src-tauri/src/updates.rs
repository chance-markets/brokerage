//! Only builds pinned to a Tauri update signing key may install updates.
//! Electron's feed and updater artifacts are intentionally incompatible.
use crate::core::*;
use parking_lot::Mutex;
use serde_json::{Value as V, json};
use tauri_plugin_updater::{Update, UpdaterExt};

pub struct Updates {
    state: Mutex<V>,
    pending: tokio::sync::Mutex<Option<(Update, Option<Vec<u8>>)>>,
}
impl Default for Updates {
    fn default() -> Self {
        let can = cfg!(all(target_os = "macos", not(debug_assertions))) && !tauri::is_dev();
        Self {
            state: Mutex::new(
                json!({"current":env!("CARGO_PKG_VERSION"),"next":null,"phase":"none","percent":null,"checkedAt":null,"can":can}),
            ),
            pending: Default::default(),
        }
    }
}
impl Host {
    fn progress(&self, phase: &str, percent: Option<u64>) -> V {
        let mut state = self.updates.state.lock();
        state["phase"] = json!(phase);
        state["percent"] = json!(percent);
        self.emit("update", json!([*state]));
        state.clone()
    }
    pub async fn update(&self, action: &str) -> Result {
        let state = self.updates.state.lock().clone();
        if action == "state" || state["can"] != true {
            return Ok(state);
        }
        let Ok(mut pending) = self.updates.pending.try_lock() else {
            return Ok(state);
        };
        let app = self.app.as_ref().ok_or_else(|| bad("No application."))?;
        let failed = |_| bad("Couldn't configure the update service.");
        match action {
            "check" if state["phase"] != "ready" => {
                let updater = app.updater().map_err(failed)?;
                self.progress("checking", None);
                if let Ok(found) = updater.check().await {
                    let mut view = self.updates.state.lock();
                    view["checkedAt"] = json!(now());
                    view["next"] = json!(found.as_ref().map(|u| &u.version));
                    *pending = found.map(|u| (u, None));
                }
                Ok(self.progress(
                    if pending.is_some() {
                        "available"
                    } else {
                        "none"
                    },
                    None,
                ))
            }
            "download" if let Some((update, None)) = pending.as_ref() => {
                self.progress("downloading", Some(0));
                let mut count = 0;
                let data = update
                    .download(
                        |n, total| {
                            count += n as u64;
                            self.progress(
                                "downloading",
                                total
                                    .filter(|v| *v > 0)
                                    .map(|size| (count * 100 / size).min(100)),
                            );
                        },
                        || {},
                    )
                    .await;
                if let Ok(bytes) = data {
                    pending.as_mut().unwrap().1 = Some(bytes);
                    Ok(self.progress("ready", None))
                } else {
                    Ok(self.progress("failed", None))
                }
            }
            "install" if let Some((update, Some(data))) = pending.as_ref() => {
                if update.install(data).is_err() {
                    pending.as_mut().unwrap().1 = None;
                    return Ok(self.progress("failed", None));
                }
                app.restart()
            }
            _ => Ok(state),
        }
    }
}
