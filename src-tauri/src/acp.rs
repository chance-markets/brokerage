//! ACP client. Do not offer terminal or filesystem capabilities. Reject
//! permission prompts for anything outside this turn's list of Chance tools.
use crate::{
    core::*,
    providers::{self, Input, private_file},
    rpc::Pipe,
    streams::Output,
};
use serde_json::{Value as V, json};
use std::{fs, path::Path, time::Duration};
use tokio::time::timeout;

pub fn kimi_config() -> toml::Value {
    let raw = fs::read_to_string(providers::home("kimi").join("config.toml")).unwrap_or_default();
    let mut table = toml::from_str::<toml::Table>(&raw).unwrap_or_default();
    table.retain(|k, _| {
        matches!(
            k,
            "providers"
                | "models"
                | "thinking"
                | "loop_control"
                | "default_model"
                | "default_thinking"
                | "default_effort"
        )
    });
    for (k, v) in [
        ("default_permission_mode", "manual".into()),
        ("default_plan_mode", false.into()),
        ("merge_all_available_skills", false.into()),
        ("extra_skill_dirs", toml::Value::Array(vec![])),
        ("telemetry", false.into()),
    ] {
        table.insert(k.into(), v);
    }
    let mut tools = toml::Table::new();
    tools.insert(
        "enabled".into(),
        toml::Value::Array(vec!["mcp__brokerage__*".into()]),
    );
    table.insert("tools".into(), toml::Value::Table(tools));
    toml::Value::Table(table)
}
fn others(file: &Path) -> Vec<String> {
    let data = providers::read_json(file.to_owned());
    data["mcpServers"]
        .as_object()
        .into_iter()
        .flat_map(|m| m.keys())
        .filter(|k| k.as_str() != "brokerage")
        .cloned()
        .collect()
}
struct Client {
    pipe: Pipe,
    others: Vec<String>,
    capabilities: V,
}
async fn start(id: &str, path: &Path, cwd: &Path, key: &str, effort: &str) -> Result<Client> {
    let mut cmd = providers::cmd(path, id);
    cmd.current_dir(cwd);
    let mut foreign = vec![];
    let home = cwd.join(".provider").join(id);
    fs::create_dir_all(&home)?;
    if id != "copilot" {
        cmd.arg("acp");
    }
    match id {
        "opencode" => {
            let rules = json!([{"action":"*","resource":"*","effect":"deny"},{"action":"brokerage_*","resource":"*","effect":"allow"}]);
            let config = json!({"$schema":"https://opencode.ai/config.json","update":"disable","snapshots":false,"default_agent":"brokerage",
                "permissions":rules,"agents":{"brokerage":{"mode":"primary","description":"Use Chance tools only.","permissions":rules}}});
            fs::create_dir_all(home.join("opencode"))?;
            private_file(&home.join("opencode/opencode.json"), config.to_string())?;
            cmd.env("XDG_CONFIG_HOME", &home)
                .env("OPENCODE_DISABLE_AUTOUPDATE", "1");
        }
        "kimi" => {
            for part in ["credentials", "device_id", "region"] {
                let target = providers::home(id).join(part);
                let link = home.join(part);
                if target.exists() && fs::symlink_metadata(&link).is_err() {
                    #[cfg(unix)]
                    std::os::unix::fs::symlink(target, link)?;
                    #[cfg(windows)]
                    {
                        if target.is_dir() {
                            std::os::windows::fs::symlink_dir(target, link)?;
                        } else {
                            fs::copy(target, link)?;
                        }
                    }
                }
            }
            private_file(
                &home.join("config.toml"),
                toml::to_string(&kimi_config()).map_err(|_| bad("Invalid Kimi settings."))?,
            )?;
            cmd.env("KIMI_CODE_HOME", &home);
        }
        "cursor" => {
            for root in [crate::rpc::home(), cwd.to_owned()] {
                foreign.extend(others(&root.join(".cursor/mcp.json")))
            }
            let mut deny = ["Shell(*)", "Read(**)", "Write(**)", "WebFetch(*)"]
                .map(String::from)
                .to_vec();
            deny.extend(foreign.iter().map(|name| format!("Mcp({name}:*)")));
            fs::create_dir_all(cwd.join(".cursor"))?;
            private_file(
                &cwd.join(".cursor/cli.json"),
                json!({"permissions":{"allow":["Mcp(brokerage:*)"],"deny":deny}}).to_string(),
            )?;
            if !key.is_empty() {
                cmd.env("CURSOR_API_KEY", key);
            }
        }
        "copilot" => {
            foreign = others(&providers::home(id).join("mcp-config.json"));
            cmd.args([
                "--acp",
                "--no-auto-update",
                "--disable-builtin-mcps",
                "--deny-tool=shell",
                "--deny-tool=write",
                "--deny-tool=url",
            ]);
            for server in &foreign {
                cmd.arg(format!("--disable-mcp-server={server}"));
            }
            if !effort.is_empty() {
                cmd.arg(format!("--effort={effort}"));
            }
            if !key.is_empty() {
                cmd.env("COPILOT_GITHUB_TOKEN", key);
            }
        }
        _ => return Err(bad("Unknown ACP provider.")),
    }
    let mut pipe = Pipe::spawn(&mut cmd)?;
    let v=pipe.request("initialize",json!({"protocolVersion":1,"clientCapabilities":{"fs":{"readTextFile":false,"writeTextFile":false},"terminal":false},
        "clientInfo":{"name":"chance-brokerage","title":"Chance","version":"1"}})).await?;
    if v["agentCapabilities"]["mcpCapabilities"]["http"] == false {
        return Err(bad("Update this AI so it can reach Chance's tools."));
    }
    Ok(Client {
        pipe,
        others: foreign,
        capabilities: v["agentCapabilities"].clone(),
    })
}
fn option<'a>(session: &'a V, name: &str) -> (&'a str, Vec<&'a V>) {
    let Some(o) = list(&session["configOptions"])
        .iter()
        .find(|o| o["id"] == name || o["category"] == name)
    else {
        return ("", vec![]);
    };
    let mut opts = vec![];
    for v in list(&o["options"]) {
        if v["options"].is_array() {
            opts.extend(list(&v["options"]))
        } else {
            opts.push(v)
        }
    }
    (s(&o["id"]), opts)
}
pub async fn probe(id: &str, path: &Path) -> Result<(Vec<V>, Vec<V>)> {
    let tmp = tempfile::tempdir()?;
    let mut c = start(id, path, tmp.path(), "", "").await?;
    let v = c
        .pipe
        .request("session/new", json!({"cwd":tmp.path(),"mcpServers":[]}))
        .await?;
    let mut models = vec![];
    for o in option(&v, "model").1 {
        models.push(json!({"id":o["value"],"name":o.get("name").unwrap_or(&o["value"])}))
    }
    if models.is_empty() {
        for o in list(&v["models"]["availableModels"]) {
            models.push(json!({"id":o["modelId"],"name":o.get("name").unwrap_or(&o["modelId"])}))
        }
    }
    Ok((
        models,
        option(&v, "thought_level")
            .1
            .iter()
            .map(|v| v["value"].clone())
            .collect(),
    ))
}
fn allowed(call: &V, tools: &[V], others: &[String]) -> bool {
    if matches!(
        s(&call["kind"]),
        "read" | "edit" | "delete" | "move" | "search" | "execute" | "fetch"
    ) {
        return false;
    }
    let mut ours = false;
    for field in ["title", "name", "toolName", "server", "serverName"] {
        let text = s(&call[field]).to_ascii_lowercase();
        if matches!(field, "server" | "serverName") && !text.is_empty() && text != "brokerage" {
            return false;
        }
        for word in text
            .split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '_' | '.' | '-'))
            .filter(|v| !v.is_empty())
        {
            if (word.starts_with("mcp__") && !word.starts_with("mcp__brokerage__"))
                || others.iter().any(|o| {
                    let p = o.to_ascii_lowercase();
                    word == p
                        || word
                            .strip_prefix(&p)
                            .is_some_and(|x| x.starts_with(['_', '-', '.']))
                })
            {
                return false;
            }
            let bare = [
                "mcp__brokerage__",
                "brokerage__",
                "brokerage_",
                "brokerage-",
                "brokerage.",
            ]
            .iter()
            .find_map(|p| word.strip_prefix(p))
            .unwrap_or(word);
            ours |= tools
                .iter()
                .any(|t| s(&t["name"]).eq_ignore_ascii_case(bare));
        }
    }
    ours
}
async fn prompt(c: &mut Client, x: &Input<'_>, sid: &str) -> Result<Output> {
    let mut output = Output::default();
    output.session = sid.into();
    let request = c
        .pipe
        .send(
            "session/prompt",
            json!({"sessionId":sid,"prompt":[{"type":"text","text":x.prompt()}]}),
        )
        .await?;
    loop {
        let m = c.pipe.next().await?;
        let p = &m["params"];
        if m["method"].is_null() && m["id"] == request {
            if m["error"].is_object() {
                return Err(bad(
                    "The AI couldn't finish. Check its sign-in in Settings.",
                ));
            }
            if matches!(s(&m["result"]["stopReason"]), "refusal" | "cancelled") {
                output.error = Some("The AI stopped before it finished.".into())
            }
            return Ok(output);
        }
        if m["method"] == "session/update" && p["sessionId"] == sid {
            let u = &p["update"];
            match s(&u["sessionUpdate"]) {
                "agent_message_chunk" if u["content"]["type"] == "text" => {
                    let text = s(&u["content"]["text"]);
                    output.reply += text;
                    (x.text)(text);
                }
                "tool_call" | "tool_call_update" => {
                    output.reply.clear();
                    if matches!(s(&u["status"]), "in_progress" | "completed")
                        && u.get("title").is_some()
                        && !allowed(u, x.tools, &c.others)
                    {
                        return Err(bad(
                            "The AI started a tool outside Chance, so the turn was stopped.",
                        ));
                    }
                }
                _ => {}
            }
        } else if !m["id"].is_null() && m["method"].is_string() {
            let reply = if m["method"] == "session/request_permission" && p["sessionId"] == sid {
                let yes = allowed(&p["toolCall"], x.tools, &c.others);
                let kind = if yes { "allow_once" } else { "reject_once" };
                let outcome = list(&p["options"])
                    .iter()
                    .find(|v| v["kind"] == kind)
                    .map(|v| json!({"outcome":"selected","optionId":v["optionId"]}))
                    .unwrap_or_else(|| json!({"outcome":"cancelled"}));
                json!({"jsonrpc":"2.0","id":m["id"],"result":{"outcome":outcome}})
            } else {
                json!({"jsonrpc":"2.0","id":m["id"],"error":{"code":-32601,"message":"Unavailable"}})
            };
            c.pipe.write(reply.to_string()).await?;
        }
    }
}
pub async fn turn(id: &str, path: &Path, x: &Input<'_>) -> Result<Output> {
    let mut c = timeout(
        Duration::from_secs(30),
        start(id, path, x.cwd, x.key, x.effort),
    )
    .await
    .map_err(|_| bad("The AI didn't start in time."))??;
    let mut params = json!({"cwd":x.cwd,"mcpServers":[{"type":"http","name":"brokerage","url":x.url,"headers":[{"name":"Authorization","value":format!("Bearer {}",x.token)}]}]});
    let resume = !x.resume.is_empty();
    if resume && c.capabilities["loadSession"] != true {
        return Err(bad("The AI cannot resume this session."));
    }
    if resume {
        params["sessionId"] = json!(x.resume)
    }
    let session = c
        .pipe
        .request(
            if resume {
                "session/load"
            } else {
                "session/new"
            },
            params,
        )
        .await
        .map_err(|_| {
            bad(if resume {
                "Session not found."
            } else {
                "Couldn't start the AI. Check its sign-in."
            })
        })?;
    let sid = if resume {
        x.resume
    } else {
        s(&session["sessionId"])
    };
    if sid.is_empty() {
        return Err(bad("Missing AI session."));
    }
    for (kind, value) in [("model", x.model), ("thought_level", x.effort)] {
        if value.is_empty() || (kind == "thought_level" && id == "copilot") {
            continue;
        }
        let (key, opts) = option(&session, kind);
        if opts.iter().any(|v| v["value"] == value) {
            c.pipe
                .request(
                    "session/set_config_option",
                    json!({"sessionId":sid,"configId":key,"value":value}),
                )
                .await?;
        } else if kind == "model" {
            c.pipe
                .request(
                    "session/set_model",
                    json!({"sessionId":sid,"modelId":value}),
                )
                .await?;
        }
    }
    prompt(&mut c, x, sid).await
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_declared_tools() {
        let tools = [json!({"name":"get_balances"})];
        assert!(allowed(
            &json!({"title":"brokerage: get_balances"}),
            &tools,
            &[]
        ));
        for call in [
            json!({"title":"read","rawInput":{"q":"get_balances"}}),
            json!({"title":"mcp__other__get_balances"}),
            json!({"title":"get_balances_now"}),
            json!({"title":"get_balances","kind":"execute"}),
            json!({"title":"aws-mcp: get_balances"}),
        ] {
            assert!(!allowed(&call, &tools, &["aws-mcp".into()]))
        }
    }
}
