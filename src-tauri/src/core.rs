use crate::{
    agents::Turns, browser::Browser, connectors::Connections, providers::Providers,
    storage::Storage, updates::Updates,
};
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{Value as V, json};
use std::{collections::HashMap, path::PathBuf, sync::Arc, time::Duration};
use tauri::{AppHandle, Emitter};
use tokio_util::sync::CancellationToken;

pub type Result<T = V> = std::result::Result<T, Error>;
#[derive(Debug, Serialize, Clone)]
pub struct Error {
    pub error: String,
    pub status: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}
impl Error {
    pub fn new(status: u16, message: impl Into<String>) -> Self {
        Self {
            error: message.into(),
            status,
            kind: None,
        }
    }
    pub fn kind(mut self, kind: &str) -> Self {
        self.kind = Some(kind.to_string());
        self
    }
    pub fn changed() -> Self {
        Self::new(409, "The connected account changed.").kind("session-changed")
    }
    pub fn signed_out() -> Self {
        Self::new(401, "Sign in to Chance for this.").kind("signed-out")
    }
    pub fn offline() -> Self {
        Self::new(0, "Couldn't reach Chance. Check your connection.").kind("offline")
    }
}
impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "{}", self.error)
    }
}
impl std::error::Error for Error {}
impl From<std::io::Error> for Error {
    fn from(_: std::io::Error) -> Self {
        Self::new(500, "Couldn't read or write local app data.")
    }
}
pub fn bad(msg: impl Into<String>) -> Error {
    Error::new(400, msg)
}
pub fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}
pub fn uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}
pub fn zone() -> String {
    iana_time_zone::get_timezone().unwrap_or_else(|_| "UTC".into())
}
pub fn s(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
pub fn list(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
pub fn cut(v: &str, limit: usize) -> String {
    v.chars().take(limit).collect()
}
pub fn clean(v: &V, limit: usize) -> String {
    cut(s(v).trim(), limit)
        .chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\t' | '\r'))
        .collect()
}
pub fn enc(v: &str) -> String {
    url::form_urlencoded::byte_serialize(v.as_bytes()).collect()
}
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 100
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
}
pub fn id(v: &V) -> Result<&str> {
    let value = s(v);
    valid_id(value)
        .then_some(value)
        .ok_or_else(|| bad("Invalid identifier."))
}
pub fn fields(v: &V, keys: &[&str]) -> V {
    let mut out = json!({});
    for k in keys {
        if let Some(value) = v.get(k) {
            out[*k] = value.clone();
        }
    }
    out
}
pub fn choice(data: &V, agent: &str) -> V {
    let own = data["agentAi"][agent]["provider"].is_string();
    let mut c = if own {
        data["agentAi"][agent].clone()
    } else {
        data["ai"].clone()
    };
    c["own"] = json!(own);
    c
}

/// A request or turn stays bound to its original account across every await.
#[derive(Clone)]
pub struct Scope {
    pub server: String,
    pub token: Option<String>,
    pub cancel: CancellationToken,
}
impl Scope {
    pub fn check(&self) -> Result<()> {
        if self.cancel.is_cancelled() {
            Err(Error::changed())
        } else {
            Ok(())
        }
    }
    pub fn signed(&self) -> bool {
        self.token.is_some()
    }
}
pub struct Account {
    pub server: String,
    pub mock: bool,
    pub link: Option<V>,
    pub attempt: u64,
    pub cancel: CancellationToken,
    pub warning: Option<String>,
}
impl Account {
    pub fn rotate(&mut self) {
        self.cancel.cancel();
        self.cancel = CancellationToken::new();
        self.link = None;
        self.attempt += 1;
        self.warning = None;
    }
}
pub struct Inner {
    pub app: Option<AppHandle>,
    pub dir: PathBuf,
    pub store: Storage,
    pub account: Mutex<Account>,
    pub http: reqwest::Client,
    pub feeds: Mutex<HashMap<u64, CancellationToken>>,
    pub turns: Turns,
    pub providers: Providers,
    pub connections: Connections,
    pub browser: Browser,
    pub updates: Updates,
}
#[derive(Clone)]
pub struct Host(pub Arc<Inner>);
impl std::ops::Deref for Host {
    type Target = Inner;
    fn deref(&self) -> &Inner {
        &self.0
    }
}
impl Host {
    pub fn new(
        app: Option<AppHandle>,
        dir: PathBuf,
        store: Storage,
        server: String,
        mock: bool,
    ) -> Result<Self> {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(format!(
                "ChanceBrokerageDesktop/{} ({})",
                env!("CARGO_PKG_VERSION"),
                std::env::consts::OS
            ))
            .build()
            .map_err(|_| Error::offline())?;
        let account = Mutex::new(Account {
            server,
            mock,
            attempt: 0,
            link: None,
            cancel: CancellationToken::new(),
            warning: None,
        });
        Ok(Self(Arc::new(Inner {
            app,
            dir,
            store,
            account,
            http,
            feeds: Mutex::default(),
            turns: Turns::default(),
            providers: Providers::default(),
            connections: Connections::default(),
            browser: Browser::default(),
            updates: Updates::default(),
        })))
    }
    pub fn scope(&self) -> Scope {
        let a = self.account.lock();
        let token = self.store.read(|d| {
            if d["tokenServer"] == a.server {
                d["token"].as_str().map(str::to_owned)
            } else {
                None
            }
        });
        Scope {
            server: a.server.clone(),
            token,
            cancel: a.cancel.clone(),
        }
    }
    pub fn emit(&self, name: &str, args: V) {
        if let Some(app) = &self.app {
            let _ = app.emit_to("main", name, &args);
        }
        #[cfg(test)]
        self.turns.events.lock().push((name.to_string(), args));
    }
    pub fn session(&self) -> V {
        let a = self.account.lock();
        self.store.read(|d|{
            let signed=d["tokenServer"]==a.server && d["token"].is_string();
            let me=if signed {&d["me"]} else {&V::Null};
            json!({"phase": if signed {"signed-in"}else if a.link.is_some(){"linking"}else{"welcome"},
                "server":a.server,"account":me["account"],"hosted":me["hosting"]["active"]==true,
                "balance6":me["balance6"],"ownAi":me["aiSource"]["own"]==true,"accountId":me["id"],
                "ai":d["ai"],"onboarded":d["onboarded"]==true,"notify":d["notify"]!=false,
                "mock":a.mock,"importWarning":a.warning,"analytics":!cfg!(debug_assertions) && !a.mock})
        })
    }
    pub fn broadcast(&self) {
        self.emit("session", json!([self.session()]));
    }
    pub fn open(&self, url: &str) -> Result<()> {
        let u = url::Url::parse(url).map_err(|_| bad("Invalid link."))?;
        let local = cfg!(debug_assertions) && crate::api::loopback(&u) && u.scheme() == "http";
        if (u.scheme() != "https" && !local) || !u.username().is_empty() || u.password().is_some() {
            return Err(bad("Only secure links open outside the app."));
        }
        if let Some(app) = &self.app {
            use tauri_plugin_opener::OpenerExt;
            app.opener()
                .open_url(u.as_str(), None::<String>)
                .map_err(|_| bad("Couldn't open your browser."))?;
        }
        Ok(())
    }
    #[cfg(test)]
    pub fn test(dir: &std::path::Path, server: &str) -> Self {
        Self::new(
            None,
            dir.to_owned(),
            Storage::test(dir),
            server.to_string(),
            false,
        )
        .unwrap()
    }
}
