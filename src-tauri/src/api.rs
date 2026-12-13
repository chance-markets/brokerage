use crate::{connectors, core::*, team};
use reqwest::{Method, Response};
use serde_json::{Value as V, json};
use std::{
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};
use tokio::time::{sleep, timeout};
use url::Url;

const PRODUCTION: &str = "https://app.chance.cc";
const MOCK: &str = "http://127.0.0.1:1420/__mock";
pub fn loopback(u: &Url) -> bool {
    matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}
pub fn server(mock: bool) -> String {
    if cfg!(debug_assertions) {
        if mock {
            return MOCK.into();
        }
        if let Some(u) = std::env::var("BROKERAGE_SERVER")
            .ok()
            .and_then(|v| Url::parse(&v).ok())
            && (u.scheme() == "https" || (u.scheme() == "http" && loopback(&u)))
        {
            return u.origin().ascii_serialization();
        }
    }
    PRODUCTION.into()
}
fn route(path: &str, internal: bool) -> Result<&str> {
    let no = || Error::new(403, "That isn't a route the app can call.");
    let raw = path.split('?').next().unwrap_or_default();
    if path.len() > 4000
        || !raw.starts_with("/api/")
        || path.contains('#')
        || raw.contains("//")
        || path.chars().any(|c| c.is_control())
    {
        return Err(no());
    }
    for (i, p) in raw.split('/').enumerate() {
        let plain = percent_encoding::percent_decode_str(p)
            .decode_utf8()
            .map_err(|_| no())?;
        if matches!(plain.as_ref(), "." | "..")
            || plain.contains(['%', '/', '\\', '?', '#'])
            || plain.chars().any(|c| c.is_control())
            || (!internal
                && i == 2
                && (plain.eq_ignore_ascii_case("desktop") || plain.eq_ignore_ascii_case("admin")))
        {
            return Err(no());
        }
    }
    Ok(raw)
}
fn public(raw: &str) -> bool {
    matches!(
        raw,
        "/api/pm/feed" | "/api/pm/prices" | "/api/oc/token" | "/api/oc/tokens" | "/api/oc/chart"
    )
}
fn connect_page(server: &str, asked: &str) -> String {
    let base = Url::parse(server).unwrap();
    Url::parse(asked)
        .ok()
        .filter(|u| {
            u.origin() == base.origin() && u.username().is_empty() && u.password().is_none()
        })
        .unwrap_or_else(|| base.join("/connect").unwrap())
        .into()
}
impl Host {
    fn request(
        &self,
        sc: &Scope,
        method: Method,
        path: &str,
        auth: bool,
    ) -> Result<reqwest::RequestBuilder> {
        sc.check()?;
        route(path, true)?;
        let url = Url::parse(&format!("{}{path}", sc.server)).map_err(|_| bad("Invalid path."))?;
        let mut req = self.http.request(method, url);
        if auth {
            req = req.bearer_auth(sc.token.as_ref().ok_or_else(Error::signed_out)?);
        }
        Ok(req)
    }
    async fn decode(&self, sc: &Scope, res: Response, auth: bool) -> Result {
        let status = res.status();
        let body = if status.as_u16() == 204 {
            json!({})
        } else {
            res.json::<V>().await.unwrap_or(V::Null)
        };
        sc.check()?;
        if status.is_success() {
            if body.is_null() {
                return Err(Error::new(502, "Chance returned an empty response."));
            }
            return Ok(body);
        }
        let mut err = Error::new(
            status.as_u16(),
            body["error"]
                .as_str()
                .unwrap_or("Something went wrong. Try again."),
        );
        err.kind = body["kind"].as_str().map(str::to_owned);
        if status.as_u16() == 401 && auth && body["kind"] == "device" {
            self.sign_out(sc)?;
            err = err.kind("signed-out")
        }
        Err(err)
    }
    async fn send(
        &self,
        sc: &Scope,
        method: Method,
        path: &str,
        body: Option<&V>,
        auth: bool,
        secs: u64,
    ) -> Result {
        let mut req = self
            .request(sc, method, path, auth)?
            .timeout(Duration::from_secs(secs));
        if let Some(data) = body {
            req = req.json(data)
        }
        tokio::select! {
            biased;
            _=sc.cancel.cancelled()=>Err(Error::changed()),
            response=req.send()=>self.decode(sc,response.map_err(|_|Error::offline())?,auth).await
        }
    }
    pub async fn get(&self, sc: &Scope, path: &str) -> Result {
        self.send(sc, Method::GET, path, None, true, 60).await
    }
    pub async fn post(&self, sc: &Scope, path: &str, body: &V) -> Result {
        self.send(
            sc,
            Method::POST,
            path,
            Some(body),
            true,
            if path.ends_with("/call") {
                300
            } else if path == "/api/desktop/runner" {
                8
            } else {
                60
            },
        )
        .await
    }
    pub async fn api(&self, sc: &Scope, path: &str, init: &V) -> Result {
        let raw = route(path, false)?;
        let body = init.get("body");
        let method = init["method"]
            .as_str()
            .unwrap_or(if body.is_some() { "POST" } else { "GET" })
            .to_ascii_uppercase();
        if !matches!(&*method, "GET" | "POST" | "PUT" | "PATCH" | "DELETE") {
            return Err(bad("Unsupported request method."));
        }
        if !sc.signed() && method == "GET" && body.is_none() && public(raw) {
            return self.send(sc, Method::GET, path, None, false, 60).await;
        }
        let p = raw.trim_end_matches('/');
        let b = body.unwrap_or(&V::Null);
        if (p == "/api/harness/connectors" || p.starts_with("/api/harness/connectors/"))
            && let Some(r) = self.connector_route(sc, path, p, &method, b).await?
        {
            return Ok(r);
        }
        sc.check()?;
        if !sc.signed() {
            return self.store.edit(|d| {
                sc.check()?;
                team::route(d, path, &method, b)
            });
        }
        let agent = p
            .strip_prefix("/api/harness/agents/")
            .is_some_and(|id| !id.contains('/'));
        let changes = agent && method == "PATCH" && b.get("connectors").is_some();
        let mut patch;
        let mut mine = vec![];
        let outgoing = if changes {
            let (here, there) = self.store.read(|d| {
                list(&b["connectors"])
                    .iter()
                    .filter(|v| v.is_string())
                    .cloned()
                    .partition::<Vec<_>, _>(|v| connectors::record(d, s(v)).is_some())
            });
            mine = here;
            patch = b.clone();
            patch["connectors"] = json!(there.into_iter().take(10).collect::<Vec<_>>());
            Some(&patch)
        } else {
            body
        };
        let mut out = self
            .send(sc, method.parse().unwrap(), path, outgoing, true, 60)
            .await?;
        if changes {
            let agent = id(&out["agent"]["id"])?;
            self.store.edit(|d| {
                sc.check()?;
                connectors::assign(d, agent, &mine);
                Ok(())
            })?;
        }
        self.store.read(|d| {
            if p == "/api/harness/agents"
                && method == "GET"
                && let Some(team) = out["agents"].as_array_mut()
            {
                for a in team {
                    connectors::merge(d, a)
                }
            }
            if agent && out["agent"].is_object() {
                connectors::merge(d, &mut out["agent"])
            }
        });
        sc.check()?;
        Ok(out)
    }
    pub fn sign_out(&self, sc: &Scope) -> Result<()> {
        {
            let mut a = self.account.lock();
            sc.check()?;
            self.store.edit(|d| {
                for k in ["token", "tokenServer", "device", "me"] {
                    d[k] = V::Null
                }
                for k in ["tradeKeys", "sessions", "routineDone"] {
                    d[k] = json!({})
                }
                d["ran"] = json!([]);
                Ok(())
            })?;
            a.rotate();
        }
        self.reset_account_activity();
        self.broadcast();
        Ok(())
    }
    fn reset_account_activity(&self) {
        self.turns.waits.lock().clear();
        self.badge();
        self.browser.reset();
        self.emit("browser-picture", json!([null]));
        self.browser_changed();
        self.close_feeds();
    }
    pub async fn disconnect(&self) -> Result<()> {
        let sc = self.scope();
        let device = self.store.read(|d| s(&d["device"]).to_owned());
        let revoke = if sc.signed() && valid_id(&device) {
            Some(self.request(
                &sc,
                Method::DELETE,
                &format!("/api/desktop/devices/{device}"),
                true,
            )?)
        } else {
            None
        };
        self.sign_out(&sc)?;
        if let Some(req) = revoke {
            let _ = req.timeout(Duration::from_secs(10)).send().await;
        }
        Ok(())
    }
    pub async fn refresh(&self, sc: &Scope) -> Result<()> {
        let me = self.get(sc, "/api/desktop/me").await?;
        self.store.edit(|d| {
            sc.check()?;
            d["me"] = fields(&me, &["account", "id", "balance6", "hosting", "aiSource"]);
            Ok(())
        })?;
        self.broadcast();
        Ok(())
    }
    pub async fn link(&self, action: &str) -> Result {
        match action {
            "disconnect" => {
                self.disconnect().await?;
                Ok(V::Null)
            }
            "open" => {
                let url = {
                    let a = self.account.lock();
                    a.link
                        .as_ref()
                        .filter(|_| !a.mock)
                        .map(|l| s(&l["url"]).to_owned())
                };
                if let Some(url) = url {
                    self.open(&url)?
                }
                Ok(V::Null)
            }
            "cancel" => {
                {
                    let mut a = self.account.lock();
                    a.attempt += 1;
                    a.link = None;
                }
                self.broadcast();
                Ok(V::Null)
            }
            "start" => {
                let sc = self.scope();
                if sc.signed() {
                    return Err(Error::new(409, "This computer is already connected."));
                }
                let attempt = {
                    let mut a = self.account.lock();
                    sc.check()?;
                    a.attempt += 1;
                    a.link = None;
                    a.attempt
                };
                let name = hostname::get()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .trim_end_matches(".local")
                    .to_string();
                let mut start = self
                    .send(
                        &sc,
                        Method::POST,
                        "/api/desktop/link",
                        Some(&json!({"name":format!("Chance on {name}")})),
                        false,
                        60,
                    )
                    .await?;
                if !start["device"].is_string()
                    || !start["secret"].is_string()
                    || !start["expiresAt"].is_i64()
                {
                    return Err(bad("Couldn't start a device link."));
                }
                start["url"] = json!(connect_page(&sc.server, s(&start["url"])));
                let mock = {
                    let mut a = self.account.lock();
                    sc.check()?;
                    if a.attempt != attempt {
                        return Err(Error::new(409, "This sign-in was cancelled."));
                    }
                    a.link = Some(start.clone());
                    a.mock
                };
                self.broadcast();
                if !mock {
                    let _ = self.open(s(&start["url"]));
                }
                let view = fields(&start, &["url", "code", "expiresAt"]);
                let host = self.clone();
                tokio::spawn(async move {
                    host.poll(sc, start, attempt).await;
                });
                Ok(view)
            }
            _ => Err(bad("Unknown link action.")),
        }
    }
    async fn poll(&self, sc: Scope, start: V, attempt: u64) {
        let body = fields(&start, &["device", "secret"]);
        let interval = Duration::from_secs(start["every"].as_u64().unwrap_or(2).clamp(1, 60));
        loop {
            sleep(interval).await;
            if self.account.lock().attempt != attempt {
                return;
            }
            if start["expiresAt"].as_i64().unwrap_or(0) <= now() {
                break;
            }
            match self
                .send(
                    &sc,
                    Method::POST,
                    "/api/desktop/link/poll",
                    Some(&body),
                    false,
                    30,
                )
                .await
            {
                Ok(r) if r["status"] == "ready" && s(&r["token"]).starts_with("cbk_") => {
                    {
                        let mut a = self.account.lock();
                        if a.attempt != attempt || sc.check().is_err() {
                            return;
                        }
                        if self
                            .store
                            .edit(|d| {
                                d["tokenServer"] = json!(sc.server);
                                d["token"] = r["token"].clone();
                                d["device"] = start["device"].clone();
                                d["me"] = json!({"account":r["account"]});
                                d["sessions"] = json!({});
                                d["tradeKeys"] = json!({});
                                Ok(())
                            })
                            .is_err()
                        {
                            break;
                        }
                        a.rotate();
                    }
                    self.reset_account_activity();
                    let linked = self.scope();
                    let _ = self.refresh(&linked).await;
                    self.claim(&linked).await;
                    self.broadcast();
                    return;
                }
                Err(e) if matches!(e.status, 404 | 410) => break,
                _ => {}
            }
        }
        {
            let mut a = self.account.lock();
            if a.attempt == attempt {
                a.link = None;
                a.attempt += 1;
            }
        }
        self.broadcast()
    }
    pub async fn preference(&self, name: &str, value: bool) -> Result {
        match name {
            "onboarded" | "notify" => self.store.edit(|d| {
                d[name] = json!(value);
                Ok(())
            })?,
            "mock" if cfg!(debug_assertions) => {
                self.disconnect().await?;
                self.store.edit(|d| {
                    d["mock"] = json!(value);
                    Ok(())
                })?;
                let mut a = self.account.lock();
                a.rotate();
                a.mock = value;
                a.server = server(value);
            }
            _ => return Err(bad("Unknown setting.")),
        }
        self.broadcast();
        Ok(self.session())
    }
    pub async fn stream(&self, path: &str) -> Result {
        static NEXT: AtomicU64 = AtomicU64::new(1);
        let sc = self.scope();
        if route(path, false)? != "/api/pm/prices" {
            return Err(Error::new(403, "That feed isn't available."));
        }
        let req = self
            .request(&sc, Method::GET, path, sc.signed())?
            .header("accept", "text/event-stream");
        let mut res = timeout(Duration::from_secs(30), req.send())
            .await
            .map_err(|_| Error::offline())?
            .map_err(|_| Error::offline())?;
        if !res.status().is_success() {
            return self.decode(&sc, res, sc.signed()).await;
        }
        sc.check()?;
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let cancel = sc.cancel.child_token();
        self.feeds.lock().insert(id, cancel.clone());
        let host = self.clone();
        tokio::spawn(async move {
            let mut bytes = Vec::new();
            loop {
                let chunk = tokio::select! {biased;_=cancel.cancelled()=>break,c=res.chunk()=>c};
                let Ok(Some(chunk)) = chunk else { break };
                bytes.extend_from_slice(&chunk);
                let n = match std::str::from_utf8(&bytes) {
                    Ok(_) => bytes.len(),
                    Err(e) if e.error_len().is_none() => e.valid_up_to(),
                    _ => break,
                };
                if n > 0 && !cancel.is_cancelled() {
                    host.emit(
                        "stream",
                        json!([id, std::str::from_utf8(&bytes[..n]).unwrap()]),
                    );
                    bytes.drain(..n);
                }
            }
            host.feeds.lock().remove(&id);
            host.emit("stream", json!([id, null]));
        });
        Ok(json!({"id":id,"status":200}))
    }
    pub fn close_feeds(&self) {
        for (_, ctl) in self.feeds.lock().drain() {
            ctl.cancel()
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_privileged_or_disguised_paths() {
        for p in [
            "/api/desktop",
            "/api/DESKTOP/me",
            "/api/%64esktop/link",
            "/api/desktop%2fcall",
            "/api/x/../desktop",
            "/api/%252e",
            "/api//foo",
            "http://other/api/x",
            "/api/foo\\bar",
            "/api/admin/users",
            "/api/a#b",
            "/api/..%2f",
        ] {
            assert!(route(p, false).is_err(), "{p}")
        }
        assert!(route("/api/harness/agents/a?ref=https://example.com", false).is_ok());
    }
    #[test]
    fn links_stay_on_origin() {
        assert_eq!(
            connect_page(PRODUCTION, "https://app.chance.cc.example.org/"),
            format!("{PRODUCTION}/connect")
        );
        assert_eq!(
            connect_page(PRODUCTION, &format!("{PRODUCTION}/connect?code=1")),
            format!("{PRODUCTION}/connect?code=1")
        );
    }
    #[test]
    fn guest_reads_are_exact() {
        for p in [
            "/api/oc/token",
            "/api/oc/tokens",
            "/api/pm/feed",
            "/api/pm/prices",
            "/api/oc/chart",
        ] {
            assert!(public(p))
        }
        for p in ["/api/pm/feed/", "/api/oc/tokens/keys", "/api/desktop/me"] {
            assert!(!public(p))
        }
    }
}
