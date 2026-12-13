//! An MCP session belongs to one operation. Initialization can negotiate an
//! older SSE transport. A tools/call is never replayed after an uncertain write.
use crate::{
    core::*,
    rpc::{self, Pipe},
};
use reqwest::{Client, RequestBuilder, Response};
use serde_json::{Value as V, json};
use std::time::Duration;
use url::Url;

fn transport() -> Error {
    Error::new(
        502,
        "The connector didn't answer. Check its address and try again.",
    )
}
async fn send(req: RequestBuilder) -> Result<Response> {
    let res = req.send().await.map_err(|_| transport())?;
    if res.status().is_success() {
        return Ok(res);
    }
    let code = res.status().as_u16();
    Err(Error::new(
        code,
        match code {
            401 | 403 => "Sign in to use this connector.",
            404 | 405 => "That link isn't a connector.",
            _ => "The connector didn't accept the request.",
        },
    ))
}
pub async fn read(mut res: Response) -> Result {
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| transport())? {
        if bytes.len() + chunk.len() > 8 * 1024 * 1024 {
            return Err(bad("The connector sent too much data."));
        }
        bytes.extend(chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| transport())
}
struct Events {
    res: Response,
    buffer: Vec<u8>,
}
impl Events {
    fn new(res: Response) -> Self {
        Self {
            res,
            buffer: vec![],
        }
    }
    async fn next(&mut self) -> Result<(String, String)> {
        let mut event = String::new();
        let mut data = String::new();
        loop {
            if let Some(pos) = self.buffer.iter().position(|b| *b == b'\n') {
                let line = self.buffer.drain(..=pos).collect::<Vec<_>>();
                let line = std::str::from_utf8(&line)
                    .map_err(|_| transport())?
                    .trim_end();
                if let Some(v) = line.strip_prefix("event:") {
                    event = v.trim().to_owned()
                }
                if let Some(v) = line.strip_prefix("data:") {
                    if !data.is_empty() {
                        data.push('\n')
                    }
                    data += v.trim_start()
                }
                if line.is_empty() && !data.is_empty() {
                    return Ok((event, data));
                }
            } else {
                let chunk = self
                    .res
                    .chunk()
                    .await
                    .map_err(|_| transport())?
                    .ok_or_else(transport)?;
                if self.buffer.len() + chunk.len() + data.len() > 8 * 1024 * 1024 {
                    return Err(transport());
                }
                self.buffer.extend(chunk);
            }
        }
    }
    async fn response(&mut self, id: u64) -> Result {
        loop {
            let (_, data) = self.next().await?;
            let value: V = serde_json::from_str(&data).map_err(|_| transport())?;
            if value["id"] == id && value["method"].is_null() {
                return Ok(value);
            }
        }
    }
}
enum Wire<'a> {
    Http {
        client: &'a Client,
        rec: &'a V,
        url: Url,
        events: Option<Events>,
        session: Option<String>,
        protocol: String,
        seq: u64,
    },
    Stdio(Pipe),
}
fn authorize(mut req: RequestBuilder, rec: &V) -> RequestBuilder {
    if rec["value"].is_string() {
        req = req.header(s(&rec["header"]), s(&rec["value"]))
    } else if let Some(token) = rec["oauth"]["access_token"].as_str() {
        req = req.bearer_auth(token)
    }
    req
}
impl<'a> Wire<'a> {
    async fn new(http: &'a Client, rec: &'a V, legacy: bool) -> Result<Self> {
        if rec["kind"] == "stdio" {
            let cmd = rpc::find(s(&rec["command"]))
                .ok_or_else(|| bad("That program isn't installed."))?;
            let mut cmd = rpc::command(&cmd);
            cmd.current_dir(rpc::home())
                .args(list(&rec["args"]).iter().map(s));
            if let Some(vars) = rec["env"].as_object() {
                for (k, v) in vars {
                    cmd.env(k, s(v));
                }
            }
            return Ok(Self::Stdio(Pipe::spawn(&mut cmd)?));
        }
        let mut url = Url::parse(s(&rec["url"])).map_err(|_| transport())?;
        let mut events = None;
        if legacy {
            let res = send(authorize(
                http.get(url.clone()).header("accept", "text/event-stream"),
                rec,
            ))
            .await?;
            let mut stream = Events::new(res);
            let (name, link) = stream.next().await?;
            let post = url.join(&link).map_err(|_| transport())?;
            if name != "endpoint"
                || post.origin() != url.origin()
                || !post.username().is_empty()
                || post.password().is_some()
            {
                return Err(transport());
            }
            url = post;
            events = Some(stream);
        }
        Ok(Self::Http {
            client: http,
            rec,
            url,
            events,
            session: None,
            protocol: String::new(),
            seq: 0,
        })
    }
    async fn request(&mut self, method: &str, params: V) -> Result {
        let notify = method == "notifications/initialized";
        let Self::Http {
            client,
            rec,
            url,
            events,
            session,
            protocol,
            seq,
        } = self
        else {
            if let Self::Stdio(pipe) = self {
                if notify {
                    pipe.write(json!({"jsonrpc":"2.0","method":method}).to_string())
                        .await?;
                    return Ok(V::Null);
                }
                return pipe.request(method, params).await;
            }
            unreachable!()
        };
        *seq += 1;
        let mut body = json!({"jsonrpc":"2.0","method":method,"params":params});
        if !notify {
            body["id"] = json!(seq)
        }
        let mut req = authorize(
            client
                .post(url.clone())
                .header("accept", "application/json, text/event-stream")
                .json(&body),
            rec,
        );
        if let Some(s) = session {
            req = req.header("Mcp-Session-Id", s.as_str())
        }
        if !protocol.is_empty() {
            req = req.header("MCP-Protocol-Version", protocol.as_str())
        }
        let res = send(req).await?;
        if notify {
            return Ok(V::Null);
        }
        if method == "initialize" {
            *session = res
                .headers()
                .get("Mcp-Session-Id")
                .and_then(|v| v.to_str().ok())
                .map(String::from)
        }
        let response = if let Some(stream) = events {
            stream.response(*seq).await?
        } else if res
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.starts_with("text/event-stream"))
        {
            Events::new(res).response(*seq).await?
        } else {
            read(res).await?
        };
        if response["id"] != *seq || response["jsonrpc"] != "2.0" {
            return Err(transport());
        }
        let out = rpc::result(response)?;
        if method == "initialize" {
            *protocol = s(&out["protocolVersion"]).to_string();
        }
        Ok(out)
    }
}
async fn connect<'a>(http: &'a Client, rec: &'a V) -> Result<Wire<'a>> {
    let mut legacy = false;
    loop {
        let mut wire = Wire::new(http, rec, legacy).await?;
        let init=wire.request("initialize",json!({"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"chance-brokerage-desktop","version":env!("CARGO_PKG_VERSION")}})).await;
        if !legacy
            && rec["kind"] == "http"
            && matches!(
                init,
                Err(Error {
                    status: 404 | 405,
                    ..
                })
            )
        {
            legacy = true;
            continue;
        }
        init?;
        wire.request("notifications/initialized", json!({})).await?;
        return Ok(wire);
    }
}
pub async fn run(client: &Client, rec: &V, call: Option<V>) -> Result {
    let ttl = if call.is_some() || rec["kind"] == "stdio" {
        120
    } else {
        30
    };
    tokio::time::timeout(Duration::from_secs(ttl),async{
        let mut wire=connect(client,rec).await?;
        if let Some(params)=call{return wire.request("tools/call",params).await}
        let mut tools=vec![];let mut params=json!({});
        for _ in 0..20 {
            let result=wire.request("tools/list",params).await?;
            for t in result["tools"].as_array().ok_or_else(transport)?{
                if tools.len()>=200{break}
                if s(&t["name"]).is_empty() || tools.iter().any(|other:&V|other["name"]==t["name"]){continue}
                let mut schema=t["inputSchema"].clone();if !schema.is_object(){schema=json!({})}schema["type"]=json!("object");
                tools.push(json!({"name":t["name"],"title":t.get("title").unwrap_or(&t["annotations"]["title"]),
                    "description":cut(s(&t["description"]),4000),"inputSchema":schema,"readOnly":t["annotations"]["readOnlyHint"]==true}))
            }
            if tools.len()>=200 || s(&result["nextCursor"]).is_empty(){break}
            params=json!({"cursor":result["nextCursor"]});
        }
        Ok(json!(tools))
    }).await.map_err(|_|Error::new(504,"The connector took too long to answer."))?
}
