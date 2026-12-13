//! End-to-end tests across the same host, HTTP, provider and tool paths used by Tauri.
//! All accounts, device secrets, commands and remote responses are local fixtures.
#[cfg(unix)]
use crate::agents::Options;
use crate::core::*;
use axum::{
    Json, Router,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
#[cfg(unix)]
use parking_lot::Mutex;
use serde_json::{Value as V, json};
use std::{sync::Arc, time::Duration};
use tokio::time::{sleep, timeout};

async fn server(app: Router) -> String {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(l, app).await.unwrap() });
    url
}
fn sign_in(h: &Host) {
    let origin = h.scope().server;
    h.store
        .edit(|d| {
            d["token"] = json!("cbk_standin");
            d["tokenServer"] = json!(origin);
            d["device"] = json!("device");
            d["me"] = json!({"id":"fixture-owner"});
            Ok(())
        })
        .unwrap()
}
#[tokio::test]
async fn only_a_current_device_error_can_end_the_session() {
    let origin = server(
        Router::new()
            .route(
                "/api/unrelated",
                get(|| async { (StatusCode::UNAUTHORIZED, Json(json!({"error":"Other"}))) }),
            )
            .route(
                "/api/revoked",
                get(|headers: HeaderMap| async move {
                    assert_eq!(headers["authorization"], "Bearer cbk_standin");
                    (
                        StatusCode::UNAUTHORIZED,
                        Json(json!({"kind":"device","error":"revoked"})),
                    )
                }),
            ),
    )
    .await;
    let dir = tempfile::tempdir().unwrap();
    let h = Host::test(dir.path(), &origin);
    sign_in(&h);
    let stale = h.scope();
    assert_eq!(
        h.get(&stale, "/api/unrelated").await.unwrap_err().status,
        401
    );
    assert!(h.scope().signed());
    assert_eq!(
        h.get(&stale, "/api/revoked")
            .await
            .unwrap_err()
            .kind
            .as_deref(),
        Some("signed-out")
    );
    assert!(!h.scope().signed());
    sign_in(&h);
    assert_eq!(h.sign_out(&stale).unwrap_err().status, 409);
    assert!(h.scope().signed());
    assert!(!h.session().to_string().contains("cbk_standin"));
    let other = Host::test(dir.path(), "https://other.invalid");
    assert!(!other.scope().signed());
    assert!(other.session()["accountId"].is_null());
}
#[tokio::test]
async fn guest_private_routes_and_privileged_feeds_are_blocked() {
    let dir = tempfile::tempdir().unwrap();
    let h = Host::test(dir.path(), "https://example.test");
    for path in ["/api/me", "/api/oc/token/extra", "/api/pm/feed"] {
        assert_eq!(
            h.api(&h.scope(), path, &json!({"body":{}}))
                .await
                .unwrap_err()
                .status,
            401
        )
    }
    sign_in(&h);
    for path in ["/api/desktop/me", "/api/admin/test"] {
        assert_eq!(
            h.api(&h.scope(), path, &V::Null).await.unwrap_err().status,
            403
        )
    }
    assert_eq!(h.stream("/api/desktop/me").await.unwrap_err().status, 403);
}
#[tokio::test]
async fn signed_out_feed_receives_chunks_and_end() {
    let origin = server(Router::new().route(
        "/api/pm/prices",
        get(|headers: HeaderMap| async move {
            assert!(!headers.contains_key("authorization"));
            "data: €\n\n"
        }),
    ))
    .await;
    let dir = tempfile::tempdir().unwrap();
    let h = Host::test(dir.path(), &origin);
    let opened = h.stream("/api/pm/prices?ids=x").await.unwrap();
    timeout(Duration::from_secs(2), async {
        while h.turns.events.lock().len() < 2 {
            sleep(Duration::from_millis(5)).await
        }
    })
    .await
    .unwrap();
    let events = h.turns.events.lock();
    assert_eq!(events[0].1, json!([opened["id"], "data: €\n\n"]));
    assert_eq!(events[1].1, json!([opened["id"], null]));
    assert!(h.feeds.lock().is_empty())
}
#[tokio::test]
async fn guest_teams_limits_side_threads_and_rooms_persist() {
    let dir = tempfile::tempdir().unwrap();
    let h = Host::test(dir.path(), "https://example.test");
    let sc = h.scope();
    let agents = "/api/harness/agents";
    let team = h.api(&sc, agents, &V::Null).await.unwrap();
    let chief = &team["agents"][0];
    let other = &team["agents"][1];
    let path = format!("{agents}/chief");
    assert!(
        h.api(&sc, &path, &json!({"method":"DELETE"}))
            .await
            .is_err()
    );
    let mine = h
        .api(
            &sc,
            agents,
            &json!({"body":{"draft":{"name":"Pilot","look":"lime","instructions":"Compare"}}}),
        )
        .await
        .unwrap();
    let own = format!("{agents}/{}", s(&mine["agent"]["id"]));
    assert!(
        h.api(
            &sc,
            &own,
            &json!({"method":"PATCH","body":{"limits":{"perTrade":-5,"perDay":10}}})
        )
        .await
        .is_err()
    );
    let updated=h.api(&sc,&own,&json!({"method":"PATCH","body":{"limits":{"perTrade":"1,50","perDay":10},"access":{"perps":"full"}}})).await.unwrap();
    assert_eq!(updated["agent"]["limits"]["perTrade"], 1.5);
    assert_eq!(updated["agent"]["access"]["perps"], "ask");
    let side = h
        .api(
            &sc,
            &format!("{own}/chat"),
            &json!({"body":{"action":"fresh"}}),
        )
        .await
        .unwrap();
    let tid = s(&side["chat"]["id"]);
    assert!(!tid.is_empty());
    assert!(
        h.api(&sc, &format!("{path}?thread={tid}"), &V::Null)
            .await
            .is_err()
    );
    let room = h
        .api(
            &sc,
            "/api/harness/rooms",
            &json!({"body":{"members":[chief["id"],other["id"]]}}),
        )
        .await
        .unwrap();
    let room_path = format!("/api/harness/rooms/{}", s(&room["room"]["id"]));
    h.api(
        &sc,
        &format!("{room_path}/say"),
        &json!({"body":{"text":"@all hello"}}),
    )
    .await
    .unwrap();
    assert_eq!(
        h.api(&sc, &room_path, &V::Null).await.unwrap()["room"]["next"],
        chief["id"]
    );
    h.store
        .edit(|d| {
            crate::team::save(
                d,
                chief,
                &json!({"thread":room["room"]["id"],"reply":"First."}),
            )
        })
        .unwrap();
    let reloaded = Host::test(dir.path(), "https://example.test");
    let next = reloaded
        .api(&reloaded.scope(), &room_path, &V::Null)
        .await
        .unwrap();
    assert_eq!(next["room"]["next"], other["id"]);
    assert_eq!(next["chat"]["messages"][1]["text"], "First.");
}

#[cfg(unix)]
fn fake(h: &Host) {
    *h.providers.fake.lock() =
        Some(std::fs::canonicalize("../tests/fixtures/fake-turn.mjs").unwrap());
    h.store
        .edit(|d| {
            d["ai"]["provider"] = json!("claude");
            Ok(())
        })
        .unwrap();
}
#[cfg(unix)]
async fn answer(h: &Host, target: &V, response: V) {
    let call = timeout(Duration::from_secs(4), async {
        loop {
            if let Some(id) = h.turns.waits.lock().keys().next().cloned() {
                break id;
            }
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
    let message = json!({"action":"answer","target":target,"callId":call,"answer":response});
    assert_eq!(h.chat(message.clone()).await.unwrap()["ok"], true);
    assert_eq!(h.chat(message).await.unwrap()["ok"], false);
}
#[cfg(unix)]
#[tokio::test]
async fn provider_question_crosses_the_authenticated_bridge_and_resumes() {
    let dir = tempfile::tempdir().unwrap();
    let h = Host::test(dir.path(), "https://example.test");
    fake(&h);
    let t = json!({"agent":"chief"});
    let task = h
        .start(
            h.scope(),
            t.clone(),
            "run-question".into(),
            Options::default(),
        )
        .unwrap();
    assert!(
        h.start(h.scope(), t.clone(), "second".into(), Options::default())
            .is_err()
    );
    answer(&h, &t, json!({"reply":"blue"})).await;
    let result = timeout(Duration::from_secs(5), task)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(result.contains("blue"));
    assert!(h.turns.waits.lock().is_empty());
    assert!(
        h.turns
            .events
            .lock()
            .iter()
            .any(|(name, data)| name == "chat" && data[1]["delta"] == "Working")
    );
    let next = h
        .start(h.scope(), t, "again".into(), Options::default())
        .unwrap();
    assert_eq!(
        timeout(Duration::from_secs(5), next)
            .await
            .unwrap()
            .unwrap()
            .unwrap(),
        "Resumed"
    );
}
#[cfg(unix)]
#[tokio::test]
async fn linked_call_needs_explicit_consent_and_the_same_id() {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    let origin=server(Router::new()
        .route("/api/harness/agents/a",get(||async{Json(json!({"agent":{"id":"a","name":"Fixture"},"chat":{"messages":[]}}))}))
        .route("/api/desktop/agents/a/run",get(||async{Json(json!({"system":"Fixture","tools":[{"name":"fixture_tool","input_schema":{"type":"object"}}]}))}))
        .route("/api/desktop/agents/a/call",post(move |Json(body):Json<V>|async move{
            log.lock().push(body.clone());
            Json(if body["approved"]==true{json!({"state":"done","result":"Allowed"})}else{json!({"state":"ask","summary":"Run fixture?"})})
        })).route("/api/desktop/agents/a/turn",post(||async{Json(json!({"ok":true}))}))).await;
    let dir = tempfile::tempdir().unwrap();
    let h = Host::test(dir.path(), &origin);
    sign_in(&h);
    fake(&h);
    let t = json!({"agent":"a"});
    for allow in [true, false] {
        let task = h
            .start(
                h.scope(),
                t.clone(),
                "run-approval".into(),
                Options::default(),
            )
            .unwrap();
        answer(&h, &t, json!({"approve":allow})).await;
        assert_eq!(
            task.await.unwrap().unwrap(),
            if allow { "Allowed" } else { "Refused" }
        );
    }
    let log = seen.lock();
    assert_eq!(log.len(), 3);
    assert!(
        log[0]["approved"].is_null() && log[1]["approved"] == true && log[2]["approved"].is_null()
    );
    assert_eq!(log[0]["callId"], log[1]["callId"]);
    assert_eq!(log[0]["args"], log[1]["args"]);
}
#[cfg(unix)]
#[tokio::test]
async fn acp_discovery_streaming_permissions_and_device_login() {
    use crate::{acp, providers};
    let cmd = std::fs::canonicalize("../tests/fixtures/fake-acp.mjs").unwrap();
    let dir = tempfile::tempdir().unwrap();
    let h = Host::test(dir.path(), "https://example.test");
    let (models, efforts) = acp::probe("opencode", &cmd).await.unwrap();
    assert_eq!(models[1]["id"], "b");
    assert_eq!(efforts, vec![json!("low"), json!("max")]);
    let pieces = Mutex::new(String::new());
    let tools = [json!({"name":"get_balances"})];
    let input = providers::Input {
        system: "test",
        prompt: "check",
        model: "b",
        effort: "max",
        resume: "",
        url: "http://127.0.0.1:1/mcp",
        token: "fixture",
        tools: &tools,
        pictures: &[],
        key: "",
        cwd: dir.path(),
        text: &|v| pieces.lock().push_str(v),
    };
    let output = timeout(Duration::from_secs(6), acp::turn("opencode", &cmd, &input))
        .await
        .unwrap()
        .unwrap();
    assert!(pieces.lock().contains("Looking."));
    assert!(output.reply.contains("You have $40."));
    *h.providers.fake.lock() =
        Some(std::fs::canonicalize("../tests/fixtures/fake-login.mjs").unwrap());
    h.ai(json!({"action":"signIn","id":"claude"}))
        .await
        .unwrap();
    assert!(
        h.turns
            .events
            .lock()
            .iter()
            .any(|(name, data)| name == "ai-progress" && data[1]["code"] == "WXYZ-1234")
    );
}
#[cfg(unix)]
#[tokio::test]
async fn cancelling_a_question_releases_the_wait_and_child_process() {
    let dir = tempfile::tempdir().unwrap();
    let h = Host::test(dir.path(), "https://example.test");
    fake(&h);
    let t = json!({"agent":"chief"});
    let task = h
        .start(
            h.scope(),
            t.clone(),
            "run-question".into(),
            Options::default(),
        )
        .unwrap();
    timeout(Duration::from_secs(5), async {
        while h.turns.waits.lock().is_empty() {
            sleep(Duration::from_millis(5)).await
        }
    })
    .await
    .unwrap();
    h.chat(json!({"action":"stop","target":t})).await.unwrap();
    let error = timeout(Duration::from_secs(2), task)
        .await
        .unwrap()
        .unwrap()
        .unwrap_err();
    assert_eq!(error.kind.as_deref(), Some("stopped"));
    assert!(h.turns.waits.lock().is_empty())
}
#[tokio::test]
async fn device_link_cancel_retry_refresh_and_revoke() {
    use axum::routing::delete;
    use std::sync::atomic::{AtomicBool, Ordering};
    let revoked = Arc::new(AtomicBool::new(false));
    let seen = revoked.clone();
    let origin = server(Router::new()
        .route("/api/desktop/link", post(||async {
            Json(json!({"code":"EXAMPLE","device":"d1","secret":"fixture-only","every":1,"expiresAt":now()+60_000,"url":"https://other.invalid"}))
        }))
        .route("/api/desktop/link/poll", post(|Json(body):Json<V>|async move {
            assert_eq!(body,json!({"device":"d1","secret":"fixture-only"}));
            Json(json!({"status":"ready","token":"cbk_fixture","account":{"wallet":"owner"}}))
        }))
        .route("/api/desktop/me",get(|headers:HeaderMap|async move{
            assert_eq!(headers["authorization"],"Bearer cbk_fixture");
            Json(json!({"id":"linked","account":{"wallet":"owner"},"balance6":"18000000","hosting":{"active":true},"aiSource":{"own":true}}))
        }))
        .route("/api/desktop/devices/d1",delete(move|headers:HeaderMap|async move {
            assert_eq!(headers["authorization"],"Bearer cbk_fixture");
            seen.store(true,Ordering::SeqCst);
            StatusCode::NO_CONTENT
        }))).await;
    let dir = tempfile::tempdir().unwrap();
    let h = Host::test(dir.path(), &origin);
    let first = h.link("start").await.unwrap();
    assert!(first["secret"].is_null());
    assert_eq!(first["url"], format!("{origin}/connect"));
    assert_eq!(h.session()["phase"], "linking");
    h.link("cancel").await.unwrap();
    assert_eq!(h.session()["phase"], "welcome");
    let guest = h.scope();
    h.link("start").await.unwrap();
    timeout(Duration::from_secs(5), async {
        while h.session()["accountId"] != "linked" {
            sleep(Duration::from_millis(10)).await
        }
    })
    .await
    .unwrap();
    assert!(guest.check().is_err());
    let session = h.session();
    assert!(session["hosted"] == true && session["ownAi"] == true);
    assert_eq!(session["balance6"], "18000000");
    assert!(!session.to_string().contains("cbk_"));
    assert!(h.link("start").await.is_err());
    h.disconnect().await.unwrap();
    assert!(revoked.load(Ordering::SeqCst));
    assert_eq!(h.session()["phase"], "welcome");
    assert!(!Host::test(dir.path(), &origin).scope().signed());
}
