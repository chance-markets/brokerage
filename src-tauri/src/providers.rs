use crate::{acp, core::*, rpc, streams::Output};
use base64::{Engine, engine::general_purpose::STANDARD};
use parking_lot::Mutex;
use regex::Regex;
use serde_json::{Value as V, json};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    time::{interval, timeout},
};
use tokio_util::sync::CancellationToken;

#[derive(Default)]
pub struct Providers {
    installing: Mutex<HashSet<String>>,
    signing: Mutex<HashMap<String, CancellationToken>>,
    notes: Mutex<HashMap<String, String>>,
    #[cfg(test)]
    pub fake: Mutex<Option<PathBuf>>,
}
impl Providers {
    pub fn cancel_all(&self) {
        for (_, ctl) in self.signing.lock().drain() {
            ctl.cancel()
        }
    }
    fn path(&self, id: &str) -> Option<PathBuf> {
        #[cfg(test)]
        if let Some(fake) = self.fake.lock().clone() {
            return Some(fake);
        }
        rpc::find(if id == "cursor" { "cursor-agent" } else { id })
    }
}
const IDS: [&str; 7] = [
    "claude", "codex", "grok", "opencode", "kimi", "cursor", "copilot",
];
fn info(id: &str) -> (&'static str, Option<&'static str>) {
    match id {
        "claude" => ("Claude", Some("Anthropic API key")),
        "codex" => ("Codex", Some("OpenAI API key")),
        "grok" => ("Grok", Some("xAI API key")),
        "opencode" => ("OpenCode", None),
        "kimi" => ("Kimi", None),
        "cursor" => ("Cursor", Some("Cursor API key")),
        "copilot" => ("GitHub Copilot", Some("GitHub token")),
        _ => unreachable!(),
    }
}
pub fn forget(d: &mut V, agent: &str) {
    let prefix = format!("{agent}:");
    d["sessions"]
        .as_object_mut()
        .unwrap()
        .retain(|k, _| k != agent && !k.starts_with(&prefix));
}
fn ai_choice(v: &V) -> Result {
    let p = &v["provider"];
    if !p.is_null() && !IDS.contains(&s(p)) {
        return Err(bad("Unknown provider."));
    }
    let model = clean(&v["model"], 80);
    let effort = clean(&v["effort"], 20);
    if [&model, &effort]
        .iter()
        .any(|x| x.starts_with('-') || x.contains(['\n', '\r']))
    {
        return Err(bad("Invalid model or effort."));
    }
    Ok(json!({"provider":p,"model":model,"effort":effort}))
}
pub fn home(id: &str) -> PathBuf {
    let (var, dir) = if id == "kimi" {
        ("KIMI_CODE_HOME", ".kimi-code")
    } else {
        ("COPILOT_HOME", ".copilot")
    };
    std::env::var_os(var)
        .map(PathBuf::from)
        .unwrap_or_else(|| rpc::home().join(dir))
}
pub fn read_json(file: PathBuf) -> V {
    fs::read(file)
        .ok()
        .and_then(|v| serde_json::from_slice(&v).ok())
        .unwrap_or_default()
}
pub fn cmd(path: &Path, id: &str) -> Command {
    let mut cmd = rpc::command(path);
    match id {
        "kimi" => {
            cmd.env("KIMI_CODE_HOME", home(id))
                .env("KIMI_CLI_NO_AUTO_UPDATE", "1");
        }
        "copilot" => {
            cmd.env("COPILOT_HOME", home(id))
                .env("COPILOT_AUTO_UPDATE", "false");
            for k in ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"] {
                if let Ok(value) = std::env::var(k) {
                    cmd.env("COPILOT_GITHUB_TOKEN", value);
                    break;
                }
            }
        }
        "grok" => {
            cmd.env("GROK_MEMORY", "0");
            for who in ["CLAUDE", "CURSOR"] {
                for key in ["AGENTS", "HOOKS", "MCPS", "RULES", "SKILLS"] {
                    cmd.env(format!("GROK_{who}_{key}_ENABLED"), "false");
                }
            }
        }
        _ => {}
    }
    cmd
}
async fn signed(path: &Path, id: &str) -> Option<bool> {
    let args: &[&str] = match id {
        "opencode" => return Some(true),
        "kimi" => return Some(home(id).join("credentials/kimi-code.json").exists()),
        "copilot" => {
            let config = read_json(home(id).join("config.json"));
            return Some(
                ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"]
                    .iter()
                    .any(|k| std::env::var_os(k).is_some())
                    || !list(&config["logged_in_users"]).is_empty()
                    || config["last_logged_in_user"].is_object(),
            );
        }
        "grok" => &["models"],
        "claude" => &["auth", "status"],
        "codex" => &["login", "status"],
        "cursor" => &["status"],
        _ => return None,
    };
    let r = rpc::output(cmd(path, id).args(args), 20).await.ok()?;
    let text = format!(
        "{} {}",
        String::from_utf8_lossy(&r.stdout),
        String::from_utf8_lossy(&r.stderr)
    )
    .to_lowercase();
    if !r.status.success()
        || [
            "not signed",
            "not logged",
            "not authenticated",
            "unauthenticated",
            "login required",
        ]
        .iter()
        .any(|v| text.contains(v))
    {
        return Some(false);
    }
    if id == "cursor" && !text.contains("logged in") && !text.contains("signed in") {
        return None;
    }
    Some(true)
}
async fn version(path: &Path) -> Option<String> {
    let r = rpc::output(rpc::command(path).arg("--version"), 15)
        .await
        .ok()?;
    if !r.status.success() {
        return None;
    }
    String::from_utf8_lossy(if r.stdout.is_empty() {
        &r.stderr
    } else {
        &r.stdout
    })
    .lines()
    .next()
    .map(|line| cut(line, 80))
}
async fn install(id: &str) -> Result<()> {
    // All installer commands are application constants. No renderer text is interpolated.
    let win = cfg!(windows);
    let script = match id {
        "claude" if win => "irm https://claude.ai/install.ps1 | iex",
        "claude" => "curl -fsSL https://claude.ai/install.sh | bash",
        "codex" if rpc::find("npm").is_some() => "npm install -g @openai/codex",
        "codex" if rpc::find("brew").is_some() => "brew install --cask codex",
        "codex" => return Err(bad("Install npm or Homebrew first.")),
        "grok" if win => "irm https://x.ai/cli/install.ps1 | iex",
        "grok" => "curl -fsSL https://x.ai/cli/install.sh | bash",
        "opencode" if win => "npm install -g @opencode/cli",
        "opencode" => "curl -fsSL https://opencode.ai/v2/install | bash",
        "kimi" if win => "irm https://code.kimi.com/kimi-code/install.ps1 | iex",
        "kimi" => "curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash",
        "cursor" if win => "irm 'https://cursor.com/install?win32=true' | iex",
        "cursor" => "curl -fsSL https://cursor.com/install | bash",
        "copilot" if win || rpc::find("npm").is_some() => "npm install -g @github/copilot",
        "copilot" => "curl -fsSL https://gh.io/copilot-install | bash",
        _ => return Err(bad("Unknown provider.")),
    };
    let mut command = if win {
        rpc::command(Path::new("powershell.exe"))
    } else {
        rpc::command(Path::new("/bin/bash"))
    };
    if win {
        command.args(["-NoProfile", "-Command"]);
    } else {
        command.args(["-o", "pipefail", "-c"]);
    }
    let result = rpc::output(command.arg(script), 600).await?;
    if !result.status.success() {
        return Err(bad(
            "The install didn't finish. Check your connection and try again.",
        ));
    }
    Ok(())
}
async fn login(host: &Host, id: &str, path: &Path) -> Result<()> {
    if id == "opencode" {
        return Ok(());
    }
    let dir = tempfile::tempdir()?;
    let browser = dir.path().join(if cfg!(windows) {
        "browser.cmd"
    } else {
        "browser.sh"
    });
    fs::write(
        &browser,
        if cfg!(windows) {
            r#"@echo off
setlocal EnableDelayedExpansion
set "address=%~1"
>>"%~dp0page" echo(!address!
"#
        } else {
            r#"#!/bin/sh
printf '%s\n' "$1" >> "$(dirname "$0")/page"
"#
        },
    )?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&browser, fs::Permissions::from_mode(0o700))?;
    }
    let mut cmd = cmd(path, id);
    if id == "claude" {
        cmd.args(["auth", "login", "--claudeai"]);
    } else {
        cmd.arg("login");
    }
    let mut child = cmd
        .env("BROWSER", &browser)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut stdout = BufReader::new(child.stdout.take().unwrap()).lines();
    let mut stderr = BufReader::new(child.stderr.take().unwrap()).lines();
    let url_re = Regex::new(r#"https://[^\s"'<>]+"#).unwrap();
    let code_re = Regex::new(r"\b[A-Z0-9]{4,5}-[A-Z0-9]{4,5}\b").unwrap();
    let (mut link, mut code) = (None::<String>, None::<String>);
    let (mut out, mut err, mut opened) = (true, true, false);
    let mut poll = interval(Duration::from_millis(250));
    let start = now();
    let mut check = start;
    let cancel = CancellationToken::new();
    {
        let mut active = host.providers.signing.lock();
        if active.contains_key(id) {
            return Err(bad("A sign-in is already in progress."));
        }
        active.insert(id.into(), cancel.clone());
    }
    let result = loop {
        let line = tokio::select! {
            _=cancel.cancelled()=>break Ok(()),
            status=child.wait()=>break if status.is_ok_and(|s|s.success()){Ok(())}else{Err(bad("The sign-in didn't finish. Try again."))},
            l=stdout.next_line(),if out=>{if let Ok(Some(line))=l{line}else{out=false;continue}},
            l=stderr.next_line(),if err=>{if let Ok(Some(line))=l{line}else{err=false;continue}},
            _=poll.tick()=>{
                if now()-start>600_000 {break Err(bad("The sign-in timed out."))}
                if !opened{
                    let capture=fs::read_to_string(dir.path().join("page")).ok().and_then(|v|v.lines().next().map(String::from));
                    let fallback=if id!="claude"&&now()-start>4000 {link.clone()}else{None};
                    if let Some(url)=capture.or(fallback) && url.starts_with("https://"){opened=host.open(&url).is_ok();}
                }
                if now()-check>3000{
                    check=now();
                    let done=tokio::select!{_=cancel.cancelled()=>break Ok(()),done=signed(path,id)=>done};
                    if done==Some(true){break Ok(())}
                }
                continue
            }
        };
        if link.is_none() {
            link = url_re.find(&line).map(|v| v.as_str().to_string())
        }
        let stripped = url_re.replace_all(&line, " ");
        if let Some(found) = code_re.find(&stripped) {
            code = Some(found.as_str().to_string());
        }
        if code.is_some() {
            host.emit("ai-progress", json!([id,{"code":code,"url":link}]))
        }
    };
    host.providers.signing.lock().remove(id);
    result
}
impl Host {
    async fn provider(&self, id: &str) -> V {
        let (name, key_name) = info(id);
        let path = self.providers.path(id);
        let (key, mut limit) = self
            .store
            .read(|d| (d["keys"][id].is_string(), d["limits"][id].clone()));
        let (version, signed) = if let Some(path) = path.as_ref() {
            tokio::join!(version(path), async {
                if key {
                    Some(true)
                } else {
                    signed(path, id).await
                }
            })
        } else {
            (None, Some(false))
        };
        if limit["status"] == "out" {
            if limit["resetsAt"].as_i64().is_some_and(|t| t <= now()) {
                limit = V::Null
            }
        } else if !["session", "week"]
            .iter()
            .any(|k| limit[*k]["resetsAt"].as_i64().unwrap_or(0) > now())
        {
            limit = V::Null
        }
        let auth = if key {
            Some("key")
        } else if signed == Some(true) {
            Some("account")
        } else {
            None
        };
        json!({"id":id,"name":name,"installed":path.is_some(),"version":version,"signedIn":signed,"auth":auth,
            "free":id=="opencode","keyName":key_name,"limit":limit,"installing":self.providers.installing.lock().contains(id),
            "note":self.providers.notes.lock().get(id)})
    }
    pub async fn ai(&self, r: V) -> Result {
        let action = s(&r["action"]);
        match action {
            "providers" => {
                return Ok(json!(
                    futures_util::future::join_all(IDS.map(|p| self.provider(p))).await
                ));
            }
            "choose" => {
                let next = ai_choice(&r["choice"])?;
                self.store.edit(|d| {
                    if next["provider"] != d["ai"]["provider"] {
                        d["sessions"] = json!({})
                    }
                    d["ai"] = next;
                    Ok(())
                })?;
                self.broadcast();
                return Ok(self.session());
            }
            "forAgent" | "chooseForAgent" => {
                let agent = id(&r["agentId"])?;
                if action == "forAgent" {
                    return Ok(self.store.read(|d| choice(d, agent)));
                }
                let c = ai_choice(&r["choice"])?;
                return self.store.edit(|d| {
                    let before = choice(d, agent);
                    if c["provider"].is_null() {
                        d["agentAi"].as_object_mut().unwrap().remove(agent);
                    } else {
                        d["agentAi"][agent] = c;
                    }
                    let next = choice(d, agent);
                    if before["provider"] != next["provider"] {
                        forget(d, agent)
                    }
                    Ok(next)
                });
            }
            _ => {}
        }
        let p = s(&r["id"]);
        if !IDS.contains(&p) {
            return Err(bad("Unknown provider."));
        }
        let result = match action {
            "cancelSignIn" => {
                if let Some(cancel) = self.providers.signing.lock().get(p) {
                    cancel.cancel()
                }
                return Ok(V::Null);
            }
            "install" => {
                let start = self.providers.installing.lock().insert(p.into());
                if !start {
                    return Ok(self.provider(p).await);
                }
                let result = install(p).await;
                self.providers.installing.lock().remove(p);
                result
            }
            "setKey" => {
                if info(p).1.is_none() {
                    return Err(bad("This provider doesn't take keys."));
                }
                let key = s(&r["key"]).trim();
                self.store.edit(|d| {
                    if key.is_empty() {
                        d["keys"].as_object_mut().unwrap().remove(p);
                    } else {
                        d["keys"][p] = json!(key)
                    }
                    Ok(())
                })
            }
            "signIn" | "models" => {
                let Some(path) = self.providers.path(p) else {
                    return if action == "models" {
                        Ok(json!({"models":[],"efforts":[]}))
                    } else {
                        Ok(self.provider(p).await)
                    };
                };
                if action == "models" {
                    return Ok(models(p, &path).await);
                }
                login(self, p, &path).await
            }
            _ => return Err(bad("Unknown AI action.")),
        };
        if let Err(e) = result {
            self.providers.notes.lock().insert(p.into(), e.error);
        } else {
            self.providers.notes.lock().remove(p);
        }
        Ok(self.provider(p).await)
    }
}
async fn models(id: &str, path: &Path) -> V {
    let mut models = vec![json!({"id":"","name":format!("{}'s default",info(id).0)})];
    let mut efforts = json!(["low", "medium", "high", "xhigh"]);
    match id {
        "claude" => {
            for (id, name) in [
                ("opus", "Opus"),
                ("sonnet", "Sonnet"),
                ("haiku", "Haiku"),
                ("fable", "Fable"),
            ] {
                models.push(json!({"id":id,"name":name}));
            }
            efforts = json!(["low", "medium", "high", "xhigh", "max"])
        }
        "codex" => {}
        "grok" => {
            efforts = json!(["low", "medium", "high"]);
            if let Ok(out) = rpc::output(cmd(path, id).arg("models"), 20).await {
                let mut seen = HashSet::new();
                for m in Regex::new(r"\bgrok-[\w.-]+")
                    .unwrap()
                    .find_iter(&String::from_utf8_lossy(&out.stdout))
                    .take(20)
                {
                    if seen.insert(m.as_str()) {
                        models.push(json!({"id":m.as_str(),"name":m.as_str()}))
                    }
                }
            }
        }
        "kimi" => {
            let own = acp::kimi_config();
            let mut options = vec![];
            if let Some(all) = own.get("models").and_then(toml::Value::as_table) {
                for (id, m) in all {
                    models.push(json!({"id":id,"name":m.get("display_name").and_then(toml::Value::as_str).unwrap_or(id)}));
                    if let Some(vals) = m.get("support_efforts").and_then(toml::Value::as_array) {
                        for x in vals.iter().filter_map(toml::Value::as_str) {
                            if !options.contains(&x) {
                                options.push(x)
                            }
                        }
                    }
                }
            }
            efforts = json!(options)
        }
        _ => {
            if id != "copilot" {
                efforts = json!([])
            }
            if let Ok(Ok((m, e))) = timeout(Duration::from_secs(30), acp::probe(id, path)).await {
                models.extend(m);
                if !e.is_empty() {
                    efforts = json!(e)
                }
            }
        }
    }
    json!({"models":models,"efforts":efforts})
}

pub struct Input<'a> {
    pub cwd: &'a Path,
    pub system: &'a str,
    pub prompt: &'a str,
    pub resume: &'a str,
    pub model: &'a str,
    pub effort: &'a str,
    pub url: &'a str,
    pub token: &'a str,
    pub tools: &'a [V],
    pub pictures: &'a [V],
    pub key: &'a str,
    pub text: &'a (dyn Fn(&str) + Send + Sync),
}
impl Input<'_> {
    pub fn prompt(&self) -> String {
        if self.resume.is_empty() {
            format!(
                "<instructions>\n{}\n</instructions>\n\n{}",
                self.system, self.prompt
            )
        } else {
            self.prompt.into()
        }
    }
}
pub fn private_file(path: &Path, data: impl AsRef<[u8]>) -> Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
    std::io::Write::write_all(&mut temp, data.as_ref())?;
    temp.persist(path).map_err(|e| e.error)?;
    Ok(())
}
fn picture(url: &V) -> Option<(&str, &str)> {
    let (kind, bytes) = s(url).strip_prefix("data:image/")?.split_once(";base64,")?;
    (matches!(kind, "png" | "jpeg" | "webp" | "gif")
        && bytes.len() <= 1_400_000
        && !bytes.is_empty())
    .then_some((kind, bytes))
}
pub fn pictures(v: &V) -> Vec<V> {
    list(v)
        .iter()
        .filter(|v| picture(v).is_some())
        .take(4)
        .cloned()
        .collect()
}
async fn grok_config(path: &Path, input: &Input<'_>) -> Result<()> {
    let dir = input.cwd.join(".grok");
    fs::create_dir_all(&dir)?;
    let names = rpc::output(
        cmd(path, "grok")
            .current_dir(input.cwd)
            .args(["mcp", "list", "--json"]),
        20,
    )
    .await?;
    let servers: V = serde_json::from_slice(&names.stdout).unwrap_or_default();
    let mut map = json!({"brokerage":{"url":input.url,"headers":{"Authorization":"Bearer ${BROKERAGE_MCP_TOKEN}"},"tool_timeout_sec":3600}});
    for server in list(&servers) {
        let key = s(&server["name"]);
        if key.is_empty() || key == "brokerage" {
            continue;
        }
        map[key] = fields(server, &["url", "command", "args"]);
        map[key]["enabled"] = json!(false);
    }
    let text =
        toml::to_string(&json!({"mcp_servers":map})).map_err(|_| bad("Invalid Grok settings."))?;
    private_file(&dir.join("config.toml"), text)
}
impl Host {
    pub fn runnable(&self, agent: &str) -> Result<()> {
        let ai = self.store.read(|d| choice(d, agent));
        let p = s(&ai["provider"]);
        if !IDS.contains(&p) {
            return Err(bad("Pick the AI your agents run on first, in Settings."));
        }
        if self.providers.path(p).is_none() {
            return Err(bad(format!(
                "{} isn't installed on this computer. Install it in Settings.",
                info(p).0
            )));
        }
        Ok(())
    }
    pub async fn run_provider(&self, id: &str, x: &Input<'_>) -> Result<Output> {
        let path = self
            .providers
            .path(id)
            .ok_or_else(|| bad("Install this AI in Settings."))?;
        let mut cmd = cmd(&path, id);
        cmd.current_dir(x.cwd);
        let temp = tempfile::tempdir_in(x.cwd)?;
        let mut stdin = None;
        match id {
            "claude" => {
                let sys = temp.path().join("system.md");
                private_file(&sys, x.system)?;
                let cfg = temp.path().join("mcp.json");
                private_file(&cfg,json!({"mcpServers":{"brokerage":{"type":"http","url":x.url,"headers":{"Authorization":format!("Bearer {}",x.token)}}}}).to_string())?;
                cmd.args([
                    "-p",
                    "--input-format",
                    if x.pictures.is_empty() {
                        "text"
                    } else {
                        "stream-json"
                    },
                    "--output-format",
                    "stream-json",
                    "--verbose",
                    "--include-partial-messages",
                    "--system-prompt-file",
                ])
                .arg(sys)
                .arg("--mcp-config")
                .arg(cfg)
                .args([
                    "--strict-mcp-config",
                    "--setting-sources=",
                    "--disable-slash-commands",
                    "--tools",
                    "",
                    "--allowedTools",
                    "mcp__brokerage",
                    "--permission-mode",
                    "dontAsk",
                ])
                .env("MCP_TOOL_TIMEOUT", "3600000");
                if !x.key.is_empty() {
                    cmd.env("ANTHROPIC_API_KEY", x.key);
                }
                for (k, v) in [
                    ("--model", x.model),
                    ("--effort", x.effort),
                    ("--resume", x.resume),
                ] {
                    if !v.is_empty() {
                        cmd.args([k, v]);
                    }
                }
                stdin = Some(if x.pictures.is_empty() {
                    x.prompt.to_string()
                } else {
                    let mut blocks = vec![json!({"type":"text","text":x.prompt})];
                    for (kind, data) in x.pictures.iter().filter_map(picture) {
                        blocks.push(json!({"type":"image","source":{"type":"base64","media_type":format!("image/{kind}"),"data":data}}));
                    }
                    json!({"type":"user","message":{"role":"user","content":blocks}}).to_string()
                        + "\n"
                })
            }
            "codex" => {
                cmd.args([
                    "exec",
                    "--json",
                    "--skip-git-repo-check",
                    "--ignore-user-config",
                    "-s",
                    "read-only",
                    "-C",
                ])
                .arg(x.cwd);
                for option in [
                    "approval_policy=\"never\"",
                    "web_search=\"disabled\"",
                    "mcp_servers.brokerage.bearer_token_env_var=\"BROKERAGE_MCP_TOKEN\"",
                    "mcp_servers.brokerage.default_tools_approval_mode=\"approve\"",
                    "mcp_servers.brokerage.tool_timeout_sec=3600",
                ] {
                    cmd.args(["-c", option]);
                }
                for feature in [
                    "shell_tool",
                    "unified_exec",
                    "apps",
                    "plugins",
                    "browser_use",
                    "computer_use",
                    "in_app_browser",
                    "image_generation",
                    "multi_agent",
                    "view_image",
                    "memories",
                ] {
                    cmd.arg("-c").arg(format!("features.{feature}=false"));
                }
                cmd.arg("-c")
                    .arg(format!("mcp_servers.brokerage.url={}", json!(x.url)))
                    .env("BROKERAGE_MCP_TOKEN", x.token);
                if !x.key.is_empty() {
                    cmd.env("CODEX_API_KEY", x.key);
                }
                if !x.model.is_empty() {
                    cmd.args(["-m", x.model]);
                }
                if !x.effort.is_empty() {
                    cmd.arg("-c")
                        .arg(format!("model_reasoning_effort={}", json!(x.effort)));
                }
                for (n, (kind, data)) in x.pictures.iter().filter_map(picture).enumerate() {
                    let file = temp.path().join(format!("{n}.{kind}"));
                    private_file(
                        &file,
                        STANDARD.decode(data).map_err(|_| bad("Invalid picture."))?,
                    )?;
                    cmd.arg("-i").arg(file);
                }
                if !x.resume.is_empty() {
                    cmd.args(["resume", x.resume]);
                }
                cmd.arg("-");
                stdin = Some(x.prompt());
            }
            "grok" => {
                grok_config(&path, x).await?;
                let file = temp.path().join("prompt.md");
                private_file(&file, x.prompt)?;
                cmd.arg("--prompt-file")
                    .arg(file)
                    .args([
                        "--output-format",
                        "streaming-messages-json",
                        "--include-partial-messages",
                        "--cwd",
                    ])
                    .arg(x.cwd)
                    .args([
                        "--system-prompt-override",
                        x.system,
                        "--tools",
                        "todo_write",
                        "--disable-web-search",
                        "--no-subagents",
                        "--permission-mode",
                        "dontAsk",
                        "--allow",
                        "MCPTool(brokerage__*)",
                    ])
                    .env("BROKERAGE_MCP_TOKEN", x.token);
                if !x.key.is_empty() {
                    cmd.env("XAI_API_KEY", x.key);
                }
                for (k, v) in [
                    ("-m", x.model),
                    ("--reasoning-effort", x.effort),
                    ("-r", x.resume),
                ] {
                    if !v.is_empty() {
                        cmd.args([k, v]);
                    }
                }
            }
            _ => return acp::turn(id, &path, x).await,
        }
        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| bad("Couldn't start the AI."))?;
        let stderr = tokio::spawn(rpc::drain(child.stderr.take().unwrap()));
        let mut input = child.stdin.take().unwrap();
        tokio::spawn(async move {
            if let Some(text) = stdin {
                let _ = input.write_all(text.as_bytes()).await;
            }
        });
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        let mut output = Output::default();
        while let Some(line) = lines.next_line().await? {
            if let Ok(e) = serde_json::from_str::<V>(&line) {
                let delta = output.line(&e);
                if !delta.is_empty() {
                    (x.text)(&delta)
                }
            }
        }
        let status = child.wait().await?;
        if !status.success() && output.error.is_none() && output.reply.is_empty() {
            let err = stderr.await.unwrap_or_default();
            output.error = Some(
                if err.contains("session") || err.contains("resume") {
                    "The session wasn't found."
                } else {
                    "The AI stopped before it answered. Check its sign-in in Settings."
                }
                .into(),
            );
        }
        if let Some(err) = &mut output.error {
            for secret in [x.key, x.token].into_iter().filter(|x| !x.is_empty()) {
                *err = err.replace(secret, "•••");
            }
        }
        Ok(output)
    }
}
