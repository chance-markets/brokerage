//! OAuth authorization code + S256 PKCE. The callback binds only to an
//! ephemeral loopback port. Token endpoints are pinned at registration.
use crate::{api::loopback, core::*, mcp};
use axum::{Router, extract::Query, http::StatusCode, routing::get};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use parking_lot::Mutex;
use reqwest::{Client, RequestBuilder};
use serde_json::{Value as V, json};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio::{net::TcpListener, sync::oneshot};
use url::Url;

fn failed() -> Error {
    Error::new(401, "The connector sign-in didn't finish. Try again.")
}
fn endpoint(raw: &str, local: bool) -> Result<Url> {
    let u = Url::parse(raw).map_err(|_| failed())?;
    if !u.username().is_empty()
        || u.password().is_some()
        || u.fragment().is_some()
        || !(u.scheme() == "https" || (local && loopback(&u) && u.scheme() == "http"))
        || (!local && loopback(&u))
    {
        return Err(failed());
    }
    Ok(u)
}
async fn fetch(req: RequestBuilder) -> Result {
    let res = req
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|_| failed())?;
    if !res.status().is_success() {
        return Err(failed());
    }
    mcp::read(res).await.map_err(|_| failed())
}
fn secret() -> String {
    URL_SAFE_NO_PAD.encode(
        [
            *uuid::Uuid::new_v4().as_bytes(),
            *uuid::Uuid::new_v4().as_bytes(),
        ]
        .concat(),
    )
}
async fn grant(http: &Client, mut oauth: V, mut form: Vec<(&str, String)>) -> Result {
    form.push(("client_id", s(&oauth["client_id"]).into()));
    form.push(("resource", s(&oauth["resource"]).into()));
    if let Some(secret) = oauth["client_secret"].as_str() {
        form.push(("client_secret", secret.to_owned()))
    }
    let tokens = fetch(http.post(s(&oauth["token_endpoint"])).form(&form)).await?;
    if s(&tokens["access_token"]).is_empty() {
        return Err(failed());
    }
    oauth["access_token"] = tokens["access_token"].clone();
    if tokens["refresh_token"].is_string() {
        oauth["refresh_token"] = tokens["refresh_token"].clone()
    }
    Ok(oauth)
}
pub async fn refresh(http: &Client, oauth: &V) -> Result {
    let token = oauth["refresh_token"].as_str().ok_or_else(failed)?;
    grant(
        http,
        oauth.clone(),
        vec![
            ("grant_type", "refresh_token".into()),
            ("refresh_token", token.into()),
        ],
    )
    .await
}
async fn metadata(http: &Client, resource: &Url) -> Result<(V, String)> {
    let local = loopback(resource);
    let mut info = V::Null;
    let mut paths = vec![
        format!("/.well-known/oauth-protected-resource{}", resource.path()),
        "/.well-known/oauth-protected-resource".into(),
    ];
    if let Ok(res) = http
        .get(resource.clone())
        .timeout(Duration::from_secs(10))
        .send()
        .await
        && let Some(challenge) = res
            .headers()
            .get("www-authenticate")
            .and_then(|v| v.to_str().ok())
        && let Some((_, tail)) = challenge.split_once("resource_metadata=\"")
        && let Some((url, _)) = tail.split_once('"')
        && let Ok(url) = endpoint(url, local)
        && url.origin() == resource.origin()
    {
        paths.insert(0, url.to_string());
    }
    for path in paths {
        let url = resource.join(&path).map_err(|_| failed())?;
        if let Ok(v) = fetch(http.get(url)).await {
            info = v;
            break;
        }
    }
    if let Some(raw) = info["resource"].as_str()
        && endpoint(raw, local)?.origin() != resource.origin()
    {
        return Err(failed());
    }
    let issuer = if let Some(raw) = info["authorization_servers"][0].as_str() {
        endpoint(raw, local)?
    } else {
        resource.join("/").unwrap()
    };
    let scope = list(&info["scopes_supported"])
        .iter()
        .filter_map(V::as_str)
        .collect::<Vec<_>>()
        .join(" ");
    let path = issuer.path().trim_end_matches('/');
    for path in [
        format!("/.well-known/oauth-authorization-server{path}"),
        format!("/.well-known/openid-configuration{path}"),
        format!("{path}/.well-known/openid-configuration"),
    ] {
        if let Ok(v) = fetch(http.get(issuer.join(&path).map_err(|_| failed())?)).await {
            if s(&v["issuer"]).trim_end_matches('/') != issuer.as_str().trim_end_matches('/') {
                return Err(failed());
            }
            if v["code_challenge_methods_supported"].is_array()
                && !list(&v["code_challenge_methods_supported"]).contains(&json!("S256"))
            {
                return Err(failed());
            }
            return Ok((v, scope));
        }
    }
    Err(failed())
}
async fn callback(
    listener: TcpListener,
    state: String,
    open: impl FnOnce() -> Result<()>,
) -> Result<String> {
    let (tx, mut rx) = oneshot::channel();
    let send = Arc::new(Mutex::new(Some(tx)));
    let callback = Router::new().route(
        "/callback",
        get(
            move |Query(params): Query<HashMap<String, String>>| async move {
                if params.get("state") != Some(&state) {
                    return (StatusCode::BAD_REQUEST, "That sign-in code doesn't match.");
                }
                let value = params.get("code").filter(|c| !c.is_empty()).cloned();
                let ok = value.is_some();
                if let Some(tx) = send.lock().take() {
                    let _ = tx.send(value);
                }
                (
                    StatusCode::OK,
                    if ok {
                        "Return to Chance to finish signing in."
                    } else {
                        "Sign-in cancelled."
                    },
                )
            },
        ),
    );
    open()?;
    let serve = axum::serve(listener, callback).into_future();
    tokio::pin!(serve);
    let code = tokio::select! {
        _=&mut serve=>return Err(failed()),
        code=&mut rx=>code.map_err(|_|failed())?.ok_or_else(failed)?
    };
    Ok(code)
}
pub async fn login(host: &Host, rec: &V) -> Result {
    authorize(host, rec, |url| host.open(url.as_str())).await
}
pub(super) async fn authorize(
    host: &Host,
    rec: &V,
    open: impl FnOnce(Url) -> Result<()>,
) -> Result {
    let resource = Url::parse(s(&rec["url"])).map_err(|_| failed())?;
    let local = loopback(&resource);
    let (meta, scope) = metadata(&host.http, &resource).await?;
    let mut auth = endpoint(s(&meta["authorization_endpoint"]), local)?;
    let token = endpoint(s(&meta["token_endpoint"]), local)?;
    let registration = endpoint(s(&meta["registration_endpoint"]), local)?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let redirect = format!("http://{}/callback", listener.local_addr()?);
    let client=fetch(host.http.post(registration).json(&json!({"client_name":"Chance Brokerage","redirect_uris":[redirect],"grant_types":["authorization_code","refresh_token"],"response_types":["code"],"token_endpoint_auth_method":"none"}))).await?;
    let client_id = client["client_id"].as_str().ok_or_else(failed)?;
    let state = secret();
    let verifier = secret();
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    auth.query_pairs_mut().extend_pairs([
        ("response_type", "code"),
        ("client_id", client_id),
        ("redirect_uri", &redirect),
        ("state", &state),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
        ("resource", resource.as_str()),
    ]);
    if !scope.is_empty() {
        auth.query_pairs_mut().append_pair("scope", &scope);
    }
    let code = callback(listener, state, || open(auth)).await?;
    let oauth = json!({"client_id":client_id,"client_secret":client["client_secret"],"resource":resource.as_str(),"token_endpoint":token.as_str()});
    grant(
        &host.http,
        oauth,
        vec![
            ("grant_type", "authorization_code".into()),
            ("code", code),
            ("code_verifier", verifier),
            ("redirect_uri", redirect),
        ],
    )
    .await
}
