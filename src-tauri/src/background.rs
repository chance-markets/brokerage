//! Background jobs only operate on a captured account. Serialize wait reports
//! so an empty report cannot be overtaken by an older list of approvals.
use crate::{agents::Options, core::*, rpc, team};
use chrono::{Datelike, Days, TimeZone, Weekday};
use chrono_tz::Tz;
use serde_json::{Value as V, json};
use std::{collections::VecDeque, time::Duration};
use tauri::Manager;
use tokio::time::sleep;

// mac-notification-sys otherwise asks AppleScript for an app named "use_default".
// Register our bundle once, even if several alerts arrive together. Skip delivery
// if the bundle is unavailable instead of asking the user to locate an app.
#[cfg(target_os = "macos")]
fn mac_notifications_ready(identifier: &str) -> bool {
    static READY: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *READY.get_or_init(|| match mac_notification_sys::set_application(identifier) {
        Ok(()) => true,
        Err(error) => {
            eprintln!("Cannot register Chance for macOS notifications: {error}");
            false
        }
    })
}

fn next(schedule: &V, tz: &str, after: i64) -> Option<i64> {
    let kind = s(&schedule["kind"]);
    match kind {
        "once" => return schedule["at"].as_i64().filter(|v| *v > after),
        "every" => {
            return after.checked_add(schedule["minutes"].as_i64()?.max(15).checked_mul(60_000)?);
        }
        "weekdays" | "weekly" | "daily" => {}
        _ => return None,
    }
    let tz = tz.parse::<Tz>().unwrap_or(chrono_tz::UTC);
    let date = tz.timestamp_millis_opt(after).single()?.date_naive();
    let (h, m) = s(&schedule["time"]).split_once(':')?;
    for n in 0..9 {
        let current = date.checked_add_days(Days::new(n))?;
        let weekday = current.weekday();
        if (kind == "weekdays" && matches!(weekday, Weekday::Sun | Weekday::Sat))
            || (kind == "weekly" && schedule["day"] != weekday.num_days_from_sunday())
        {
            continue;
        }
        let local = current.and_hms_opt(h.parse().ok()?, m.parse().ok()?, 0)?;
        if let Some(time) = tz
            .from_local_datetime(&local)
            .earliest()
            .filter(|t| t.timestamp_millis() > after)
        {
            return Some(time.timestamp_millis());
        }
    }
    None
}
fn due(r: &V, a: &V, done: Option<i64>) -> Option<i64> {
    let zone = zone();
    let zone = a["timeZone"].as_str().unwrap_or(&zone);
    let due = r["nextAt"].as_i64().or_else(|| {
        next(
            &r["schedule"],
            zone,
            r["lastAt"].as_i64().or_else(|| a["createdAt"].as_i64())?,
        )
    })?;
    if let Some(done) = done.filter(|time| *time >= due) {
        next(&r["schedule"], zone, done)
    } else {
        Some(due)
    }
}
fn ring(r: &V, rung: &mut VecDeque<String>) -> bool {
    let id = s(&r["round"]).to_owned();
    if id.is_empty()
        || r["called"] == true
        || r["pings"] == false
        || r["endsAt"].as_i64().unwrap_or(0) <= now()
        || rung.contains(&id)
    {
        return false;
    }
    rung.push_back(id);
    if rung.len() > 200 {
        rung.pop_front();
    }
    true
}
impl Host {
    pub fn badge(&self) {
        let n = self.turns.waits.lock().len() as i64;
        if let Some(win) = self.app.as_ref().and_then(|a| a.get_webview_window("main")) {
            let _ = win.set_badge_count((n > 0).then_some(n));
        }
    }
    pub fn notify(&self, href: &str, title: &str, text: &str, urgent: bool) {
        let Some(app) = self.app.clone() else { return };
        if !self.store.read(|d| d["notify"] != false) {
            return;
        }
        if let Some(win) = app.get_webview_window("main")
            && win.is_focused().unwrap_or(false)
            && (!urgent || win.url().is_ok_and(|url| url.path() == href))
        {
            return;
        }
        let title = cut(title, 100);
        let body = cut(&team::plain(text), 240);
        #[cfg(target_os = "macos")]
        {
            if !mac_notifications_ready(&app.config().identifier) {
                return;
            }
            let path = href.to_owned();
            std::thread::spawn(move || {
                use mac_notification_sys::{Notification, NotificationResponse};
                let mut note = Notification::new();
                note.title(&title).message(&body).wait_for_click(true);
                if urgent {
                    note.sound("default");
                }
                if matches!(note.send(), Ok(NotificationResponse::Click)) {
                    crate::focus(&app, Some(&path));
                }
            });
        }
        #[cfg(not(target_os = "macos"))]
        {
            use tauri_plugin_notification::NotificationExt;
            let _ = app
                .notification()
                .builder()
                .title(title)
                .body(body)
                .extra("href", href)
                .show();
        }
    }
    pub async fn routines(&self, tick: bool) -> Result {
        let sc = self.scope();
        let local = sc.signed()
            && self.store.read(|d| {
                d["me"]["hosting"]["active"] != true || d["me"]["aiSource"]["own"] == true
            });
        let mut upcoming = vec![];
        if sc.signed()
            && (!tick || local)
            && let Ok(team) = self.get(&sc, "/api/harness/agents").await
        {
            for a in list(&team["agents"]) {
                let agent = id(&a["id"])?;
                for routine in list(&a["routines"]).iter().filter(|r| r["active"] == true) {
                    let key = id(&routine["id"])?;
                    let done = self.store.read(|d| d["routineDone"][key].as_i64());
                    let Some(at) = due(routine, a, done) else {
                        continue;
                    };
                    let mut row = json!({"at":at,"routine":routine["name"],"agent":a["name"]});
                    upcoming.push(row.clone());
                    if !tick
                        || !local
                        || at > now()
                        || self.busy(agent)
                        || self.runnable(agent).is_err()
                    {
                        continue;
                    }
                    self.store.edit(|d| {
                        sc.check()?;
                        d["routineDone"][key] = json!(at);
                        Ok(())
                    })?;
                    let text = format!(
                        "Routine \"{}\": {}",
                        s(&routine["name"]),
                        s(&routine["instruction"])
                    );
                    let start = self.start(
                        sc.clone(),
                        json!({"agent":agent}),
                        text,
                        Options::routine(routine.clone()),
                    );
                    row["result"] = json!(
                        start
                            .err()
                            .map(|e| e.error)
                            .unwrap_or_else(|| "started".into())
                    );
                    row["at"] = json!(now());
                    self.store.edit(|d| {
                        sc.check()?;
                        let ran = d["ran"].as_array_mut().unwrap();
                        ran.insert(0, row);
                        ran.truncate(30);
                        Ok(())
                    })?;
                }
            }
        }
        sc.check()?;
        upcoming.sort_by_key(|r| r["at"].as_i64());
        upcoming.truncate(10);
        Ok(self
            .store
            .read(|d| json!({"local":local,"next":upcoming,"ran":d["ran"]})))
    }
    pub async fn report(&self, sc: &Scope) {
        let _guard = self.turns.report.lock().await;
        let waits = self
            .turns
            .waits
            .lock()
            .values()
            .filter(|v| v.is_object())
            .cloned()
            .collect::<Vec<_>>();
        let _ = self
            .post(sc, "/api/desktop/runner", &json!({"waits":waits}))
            .await;
    }
    async fn job(&self, sc: Scope, job: V) {
        let t = &job["target"];
        let target = if t["roomId"].is_string() {
            json!({"room":t["roomId"]})
        } else {
            json!({"agent":t["agentId"],"thread":t["threadId"]})
        };
        for _ in 0..150 {
            if sc.check().is_err() {
                break;
            }
            match self.resume(sc.clone(), target.clone(), job.clone()).await {
                Ok(Some(handle)) => {
                    let _ = handle.await;
                    break;
                }
                Err(e) if e.status == 409 => sleep(Duration::from_secs(2)).await,
                _ => break,
            }
        }
        let _ = self
            .post(&sc, "/api/desktop/runner", &json!({"job":job["id"]}))
            .await;
        self.turns.jobs.lock().remove(s(&job["id"]));
    }
    pub fn background(&self) {
        tauri::async_runtime::spawn(rpc::read_path());
        let h = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut first = true;
            loop {
                let sc = h.scope();
                if sc.signed() {
                    let _ = h.refresh(&sc).await;
                    if first {
                        h.claim(&sc).await;
                        h.broadcast()
                    }
                }
                first = false;
                sleep(Duration::from_secs(300)).await;
            }
        });
        let h = self.clone();
        tauri::async_runtime::spawn(async move {
            sleep(Duration::from_secs(5)).await;
            loop {
                let _ = h.routines(true).await;
                sleep(Duration::from_secs(30)).await;
            }
        });
        let h = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let sc = h.scope();
                let began = now();
                let mut delay = 10;
                if sc.signed()
                    && let Ok(v) = h.get(&sc, "/api/desktop/runner?wait=20").await
                {
                    delay = 4;
                    if let Ok(key) = id(&v["job"]["id"])
                        && h.turns.jobs.lock().insert(key.into())
                    {
                        tokio::spawn({
                            let h = h.clone();
                            let job = v["job"].clone();
                            async move { h.job(sc, job).await }
                        });
                    }
                }
                sleep(Duration::from_millis(
                    (delay * 1000 - (now() - began)).max(0) as u64,
                ))
                .await
            }
        });
        let h = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                sleep(Duration::from_secs(15)).await;
                let sc = h.scope();
                if sc.signed() && h.turns.waits.lock().values().any(|w| w.is_object()) {
                    h.report(&sc).await;
                }
            }
        });
        let h = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut rung = VecDeque::new();
            loop {
                let sc = h.scope();
                if sc.signed()
                    && let Ok(v) = h.get(&sc, "/api/groups/live").await
                {
                    for group in list(&v["live"]) {
                        if ring(group, &mut rung)
                            && let Ok(key) = id(&group["group"])
                        {
                            h.notify(
                                &format!("/groups/{key}"),
                                s(&group["name"]),
                                "The round is open for your call.",
                                true,
                            )
                        }
                    }
                }
                sleep(Duration::from_secs(20)).await;
            }
        });
        let h = self.clone();
        tauri::async_runtime::spawn(async move {
            sleep(Duration::from_secs(15)).await;
            loop {
                let _ = h.update("check").await;
                sleep(Duration::from_secs(4 * 3600)).await
            }
        });
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "requires a locally registered Chance Brokerage.app bundle"]
    fn mac_notifications_register_the_packaged_app_once() {
        let config: V = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let identifier = config["identifier"].as_str().unwrap();
        assert!(mac_notifications_ready(identifier));
        assert!(mac_notifications_ready(identifier));
    }

    #[test]
    fn routines_only_once() {
        let r = json!({"schedule":{"kind":"every","minutes":30},"nextAt":1000});
        assert_eq!(due(&r, &V::Null, None), Some(1000));
        assert_eq!(due(&r, &V::Null, Some(1000)), Some(1801000));
        assert_eq!(next(&json!({"kind":"once","at":7}), "UTC", 7), None);
        assert_eq!(next(&json!({"kind":"price"}), "UTC", 0), None);
        assert_eq!(
            next(&json!({"kind":"daily","time":"09:00"}), "Europe/Warsaw", 0),
            Some(8 * 3600000)
        );
    }
    #[test]
    fn one_ping_per_open_round() {
        let mut rung = VecDeque::new();
        let r = json!({"round":"r1","endsAt":now()+5000});
        assert!(ring(&r, &mut rung));
        assert!(!ring(&r, &mut rung));
        for k in ["called", "pings"] {
            let mut ended = r.clone();
            ended["round"] = json!("r2");
            ended[k] = json!(k == "called");
            assert!(!ring(&ended, &mut rung))
        }
    }
}
