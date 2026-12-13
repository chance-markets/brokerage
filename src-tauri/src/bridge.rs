//! Each provider turn gets its own authenticated, short-lived, loopback-only
//! MCP server. No endpoint can invoke a tool omitted from this turn's list.
use crate::{agents::Turn, core::*};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value as V, json};
use std::sync::Arc;
use subtle::ConstantTimeEq;
use tokio::{net::TcpListener, task::JoinHandle};

pub struct Bridge {
    pub url: String,
    pub token: String,
    task: JoinHandle<()>,
}
impl Drop for Bridge {
    fn drop(&mut self) {
        self.task.abort()
    }
}
struct Access {
    auth: String,
    authority: String,
    turn: Arc<Turn>,
}
fn error(id: &V, code: i32, message: &str) -> Response {
    Json(json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})).into_response()
}
async fn handle(State(access): State<Arc<Access>>, headers: HeaderMap, raw: Bytes) -> Response {
    let auth = headers
        .get("authorization")
        .map(|v| v.as_bytes())
        .unwrap_or_default();
    if !bool::from(auth.ct_eq(access.auth.as_bytes()))
        || headers.contains_key("origin")
        || headers.get("host").and_then(|v| v.to_str().ok()) != Some(access.authority.as_str())
    {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let Ok(body) = serde_json::from_slice::<V>(&raw) else {
        return error(&V::Null, -32700, "Invalid JSON");
    };
    let id = &body["id"];
    let p = &body["params"];
    let turn = &access.turn;
    if body["jsonrpc"] != "2.0" {
        return error(id, -32600, "Invalid request");
    }
    if turn.end.is_cancelled() {
        return StatusCode::GONE.into_response();
    }
    if id.is_null() {
        return StatusCode::ACCEPTED.into_response();
    }
    let result = match s(&body["method"]) {
        "initialize" => {
            let version = match s(&p["protocolVersion"]) {
                v @ ("2024-11-05" | "2025-03-26" | "2025-06-18" | "2025-11-25") => v,
                _ => "2025-11-25",
            };
            json!({"protocolVersion":version,"capabilities":{"tools":{}},"serverInfo":{"name":"brokerage","version":env!("CARGO_PKG_VERSION")}})
        }
        "ping" => json!({}),
        "tools/list" => {
            json!({"tools":turn.tools.iter().map(|t|json!({"name":t["name"],"title":t["title"].as_str().unwrap_or(s(&t["name"])),"description":t["description"],"inputSchema":t["input_schema"]})).collect::<Vec<_>>()})
        }
        "tools/call" => {
            let name = s(&p["name"]);
            let Some(tool) = turn.tools.iter().find(|t| t["name"] == name) else {
                return error(id, -32602, "Unknown tool");
            };
            let args = p.get("arguments").cloned().unwrap_or_else(|| json!({}));
            if !args.is_object() {
                return error(id, -32602, "Invalid arguments");
            }
            let output = tokio::select! {biased;_=turn.end.cancelled()=>return StatusCode::GONE.into_response(),out=turn.call(tool,args)=>out};
            let mut blocks = vec![json!({"type":"text","text":output["text"]})];
            if output["image"].is_object() {
                blocks.push(output["image"].clone())
            }
            json!({"content":blocks,"isError":output["isError"]==true})
        }
        _ => return error(id, -32601, "Unsupported method"),
    };
    Json(json!({"jsonrpc":"2.0","id":id,"result":result})).into_response()
}
pub async fn start(turn: Arc<Turn>) -> Result<Bridge> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let authority = listener.local_addr()?.to_string();
    let url = format!("http://{authority}/mcp");
    let token = URL_SAFE_NO_PAD.encode(
        [
            *uuid::Uuid::new_v4().as_bytes(),
            *uuid::Uuid::new_v4().as_bytes(),
        ]
        .concat(),
    );
    let server = Router::new()
        .route("/mcp", post(handle))
        .layer(DefaultBodyLimit::max(1_000_000))
        .with_state(Arc::new(Access {
            auth: format!("Bearer {token}"),
            authority,
            turn,
        }));
    let task = tokio::spawn(async move {
        let _ = axum::serve(listener, server).await;
    });
    Ok(Bridge { url, token, task })
}
