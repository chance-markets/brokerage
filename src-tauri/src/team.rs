//! Guest teams use the same views and API paths as linked teams. A mutation is
//! committed together with its chat or connector changes in one vault edit.
use crate::{connectors, core::*};
use regex::Regex;
use serde_json::{Value as V, json};
use std::sync::LazyLock;
pub const WELCOME: &str = include_str!("../resources/welcome.txt");
pub static TOOLS: LazyLock<V> =
    LazyLock::new(|| serde_json::from_str(include_str!("../resources/tools.json")).unwrap());
static STARTERS: LazyLock<V> =
    LazyLock::new(|| serde_json::from_str(include_str!("../resources/starters.json")).unwrap());
const AGENTS: &str = "/api/harness/agents";
const ROOMS: &str = "/api/harness/rooms";
const LOOKS: [&str; 12] = [
    "chief",
    "scout",
    "trader",
    "tangerine",
    "lime",
    "jade",
    "cyan",
    "bubblegum",
    "peach",
    "sky",
    "lilac",
    "blank",
];
fn missing() -> Error {
    Error::new(404, "That agent or chat isn't here.")
}
fn agents(d: &V) -> &[V] {
    list(&d["team"]["agents"])
}
fn threads(d: &V) -> &[V] {
    list(&d["team"]["threads"])
}
fn thread(d: &V, key: &str) -> Result<usize> {
    threads(d)
        .iter()
        .position(|t| t["id"] == key)
        .ok_or_else(missing)
}
fn find<'a>(d: &'a V, key: &str) -> Result<&'a V> {
    agents(d)
        .iter()
        .find(|a| a["id"] == key || a["starter"] == key)
        .ok_or_else(missing)
}
fn new_chat(d: &mut V, agent: &V, welcome: bool) -> usize {
    let chats = d["team"]["threads"].as_array_mut().unwrap();
    let mut t = json!({"id":uuid(),"agentId":agent,"createdAt":now(),"messages":[]});
    if welcome {
        t["messages"] =
            json!([{"id":uuid(),"role":"user","text":WELCOME,"hidden":true,"at":now()}]);
    }
    chats.push(t);
    chats.len() - 1
}
fn add(d: &mut V, mut a: V, starter: Option<&str>) -> usize {
    let key = json!(uuid());
    let t = new_chat(d, &key, starter.is_none());
    a["id"] = key;
    a["threadId"] = d["team"]["threads"][t]["id"].clone();
    a["createdAt"] = json!(now());
    a["updatedAt"] = json!(now());
    a["model"] = json!("");
    a["routines"] = json!([]);
    a["skills"] = json!([]);
    if let Some(role) = starter {
        a["starter"] = json!(role);
        a["limits"] = json!({"perDay":null,"perTrade":null});
        a["access"] = json!({})
    }
    let team = d["team"]["agents"].as_array_mut().unwrap();
    team.push(a);
    team.len() - 1
}
fn init(d: &mut V) {
    if agents(d).is_empty() {
        for (role, a) in STARTERS.as_object().unwrap() {
            add(d, a.clone(), Some(role));
        }
    }
}
fn rules(a: &mut V, b: &V) -> Result<()> {
    static DECIMAL: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^([0-9]+([.,][0-9]{1,2})?|[.,][0-9]{1,2})$").unwrap());
    if let Some(limits) = b.get("limits") {
        for k in ["perTrade", "perDay"] {
            let err = || bad("Enter a positive dollar limit, or clear it for no limit.");
            let v = limits.get(k).ok_or_else(err)?;
            if v.is_null() || v == "" {
                a["limits"][k] = V::Null;
                continue;
            }
            let raw = if v.is_string() {
                s(v).trim().to_string()
            } else {
                v.to_string()
            };
            if !DECIMAL.is_match(&raw) {
                return Err(err());
            }
            let amount = raw.replace(',', ".").parse::<f64>().map_err(|_| err())?;
            if amount <= 0.0 || amount > 1_000_000.0 {
                return Err(err());
            }
            a["limits"][k] = json!(amount);
        }
    }
    for k in ["wallet", "perps", "predictions", "spot", "options"] {
        match s(&b["access"][k]) {
            "none" => a["access"][k] = json!("none"),
            "ask" | "full" => a["access"][k] = json!("ask"),
            _ => {}
        }
    }
    Ok(())
}
fn patch(a: &mut V, b: &V, create: bool) -> Result<()> {
    for (k, n) in [("name", 40), ("title", 80), ("instructions", 4000)] {
        if create || b.get(k).is_some() {
            let v = clean(&b[k], n);
            if k != "title" && v.is_empty() {
                return Err(bad("Give the agent a name and instructions."));
            }
            a[k] = json!(v)
        }
    }
    if create || b.get("look").is_some() {
        if !LOOKS.contains(&s(&b["look"])) {
            return Err(bad("Pick one of the available faces."));
        }
        a["look"] = b["look"].clone()
    }
    if let Some(v) = b.get("venues") {
        if !v.is_object() {
            return Err(bad("Unreadable venues."));
        }
        a["venues"] = json!({});
        for k in ["perps", "spot", "stocks", "predictions"] {
            if let Some(x) = v.get(k) {
                let mut ids = Vec::new();
                for id in x.as_array().ok_or_else(|| bad("Unreadable venues."))? {
                    if valid_id(s(id)) && s(id).len() <= 64 && !ids.contains(id) && ids.len() < 6 {
                        ids.push(id.clone())
                    }
                }
                if !ids.is_empty() {
                    a["venues"][k] = json!(ids)
                }
            }
        }
    }
    if let Some(research) = b.get("research") {
        if research.is_null() {
            a.as_object_mut().unwrap().remove("research");
        } else if research.is_array() {
            a["research"] = json!(
                ["markets", "filings", "web"]
                    .into_iter()
                    .filter(|v| list(research).contains(&json!(v)))
                    .collect::<Vec<_>>()
            )
        } else {
            return Err(bad("Unreadable research sources."));
        }
    }
    if b.get("pinned").is_some() {
        a["pinned"] = json!(b["pinned"] == true)
    }
    if !list(&b["routines"]).is_empty()
        || (a["starter"].is_string() && (b.get("limits").is_some() || b.get("access").is_some()))
    {
        return Err(Error::signed_out());
    }
    rules(a, b)?;
    a["updatedAt"] = json!(now());
    Ok(())
}
pub fn plain(text: &str) -> String {
    static LINKS: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"!?\[([^\]]*)\]\([^)]*\)").unwrap());
    LINKS
        .replace_all(text, "$1")
        .replace("**", "")
        .replace("__", "")
        .replace(['|', '\u{60}'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
fn moved(t: &V) -> i64 {
    list(&t["messages"])
        .last()
        .map(|m| &m["at"])
        .unwrap_or(&t["createdAt"])
        .as_i64()
        .unwrap_or_default()
}
fn person(a: &V) -> V {
    fields(a, &["id", "name", "title", "look"])
}
fn chat_summary(t: &V, main: bool) -> V {
    let msgs = list(&t["messages"]);
    let last = msgs
        .iter()
        .rev()
        .find(|m| m["hidden"] != true && (m["role"] == "user" || !s(&m["text"]).is_empty()));
    let line=last.map(|m|json!({"text":cut(&plain(s(&m["text"])),160),"at":m["at"],"mine":m["role"]=="user"&&m["from"].is_null(),"by":m["by"]}));
    let title = if main {
        "Main chat".to_string()
    } else if t["title"].is_string() {
        s(&t["title"]).into()
    } else {
        msgs.iter()
            .find(|m| m["role"] == "user" && m["hidden"] != true && m["from"].is_null())
            .map(|m| cut(&plain(s(&m["text"])), 48))
            .unwrap_or_else(|| "New chat".into())
    };
    json!({"id":t["id"],"main":main,"title":title,"at":moved(t),"last":line,
        "unread":last.is_some_and(|m|m["role"]=="assistant" && m["at"].as_i64()>t["readAt"].as_i64()),"waiting":0})
}
fn view(d: &V, a: &V) -> V {
    let mut chats: Vec<_> = threads(d)
        .iter()
        .filter(|t| t["agentId"] == a["id"] && t["room"].is_null() && t["archivedAt"].is_null())
        .collect();
    chats.sort_by_key(|t| (t["id"] != a["threadId"], -moved(t)));
    let chats: Vec<_> = chats
        .into_iter()
        .take(13)
        .map(|t| chat_summary(t, t["id"] == a["threadId"]))
        .collect();
    let mut result = a.clone();
    result["last"] = chats
        .iter()
        .max_by_key(|c| c["last"]["at"].as_i64())
        .map(|c| c["last"].clone())
        .unwrap_or_default();
    result["unread"] = json!(chats.iter().any(|c| c["unread"] == true));
    result["waiting"] = json!(0);
    result["chats"] = json!(chats);
    connectors::merge(d, &mut result);
    result
}
fn room_view(d: &V, t: &V) -> V {
    let mut v = chat_summary(t, false);
    v["members"] = json!(
        list(&t["room"]["members"])
            .iter()
            .filter_map(|k| find(d, s(k)).ok().map(person))
            .collect::<Vec<_>>()
    );
    v["name"] = t["room"]["name"].clone();
    v["next"] = t["room"]["queue"][0]["agentId"].clone();
    if let Ok(a) = find(d, s(&v["last"]["by"])) {
        v["last"]["name"] = a["name"].clone()
    }
    v
}
pub fn input(args: &V, whole: bool) -> V {
    let (n, max) = if whole { (40, 4000) } else { (8, 240) };
    let mut rows = Vec::new();
    if let Some(obj) = args.as_object() {
        for (k, v) in obj.iter().take(n) {
            let text = v
                .as_str()
                .map(String::from)
                .unwrap_or_else(|| v.to_string());
            let mut shown = cut(&text, max);
            if shown.len() < text.len() {
                shown.push_str("… (truncated)")
            }
            rows.push(json!([cut(&k.replace('_', " "), 60), shown]));
        }
        if obj.len() > n {
            rows.push(json!(["…", format!("{} more fields", obj.len() - n)]))
        }
    }
    json!(rows)
}
fn chat(d: &V, t: &V) -> V {
    let msgs = list(&t["messages"]);
    let mut shown = vec![];
    for m in msgs.iter().filter(|m| m["hidden"] != true) {
        let mut v = m.clone();
        if let Ok(a) = find(d, s(&m["by"])) {
            v["by"] = json!({"agentId":a["id"],"name":a["name"],"look":a["look"]})
        }
        if let Some(calls) = v["calls"].as_array_mut() {
            for c in calls {
                c["input"] = input(&c["args"], false);
                c["title"] = json!(
                    c["summary"]
                        .as_str()
                        .unwrap_or(s(&c["name"]))
                        .replace('_', " ")
                );
                c["decision"] = json!(if c["state"] == "denied" {
                    "ask"
                } else {
                    "auto"
                });
                c["app"] = V::Null;
                c["usd"] = V::Null;
                c["result"] = json!(cut(s(&c["result"]), 1500));
                c.as_object_mut().unwrap().remove("args");
            }
        }
        shown.push(v)
    }
    let owes = if t["room"].is_object() {
        !list(&t["room"]["queue"]).is_empty()
    } else {
        msgs.last()
            .is_some_and(|m| m["role"] == "user" && m["from"].is_null())
    };
    json!({"id":t["id"],"title":t["title"],"readAt":t["readAt"],"messages":shown,"needsStep":owes})
}
fn rooms(d: &V) -> V {
    let mut all: Vec<_> = threads(d)
        .iter()
        .filter(|t| t["room"].is_object() && t["archivedAt"].is_null())
        .collect();
    all.sort_by_key(|t| -moved(t));
    json!(all.into_iter().map(|t| room_view(d, t)).collect::<Vec<_>>())
}
fn edit_room(d: &mut V, existing: Option<usize>, b: &V) -> Result<usize> {
    let mut members = vec![];
    if existing.is_none() || b.get("members").is_some() {
        for k in list(&b["members"]) {
            if let Ok(a) = find(d, s(k))
                && !members.contains(&a["id"])
            {
                members.push(a["id"].clone())
            }
        }
        if !(2..=6).contains(&members.len()) {
            return Err(bad("Pick 2 to 6 agents for a room."));
        }
    }
    let mut name = clean(&b["name"], 40);
    let i = if let Some(i) = existing {
        if b.get("name").is_some() && name.is_empty() {
            return Err(bad("Give the room a name."));
        }
        i
    } else {
        if list(&rooms(d)).len() >= 12 {
            return Err(bad("You have 12 rooms already."));
        }
        if name.is_empty() {
            name = cut(
                &members
                    .iter()
                    .map(|id| s(&find(d, s(id)).unwrap()["name"]))
                    .collect::<Vec<_>>()
                    .join(", "),
                40,
            )
        }
        let i = new_chat(d, &members[0], false);
        d["team"]["threads"][i]["room"] = json!({"queue":[]});
        i
    };
    let t = &mut d["team"]["threads"][i];
    if !name.is_empty() {
        t["room"]["name"] = json!(name)
    }
    if !members.is_empty() {
        t["agentId"] = members[0].clone();
        t["room"]["queue"]
            .as_array_mut()
            .unwrap()
            .retain(|q| members.contains(&q["agentId"]));
        t["room"]["members"] = json!(members);
    }
    Ok(i)
}
fn push(t: &mut V, m: V) {
    let msgs = t["messages"].as_array_mut().unwrap();
    msgs.push(m);
    if msgs.len() > 400 {
        msgs.remove(0);
    }
}
fn say(d: &mut V, i: usize, text: &str) {
    let lower = text.to_lowercase();
    let members = list(&threads(d)[i]["room"]["members"]);
    let all = lower.split_whitespace().any(|word| {
        matches!(
            word.trim_end_matches(|c: char| !c.is_alphabetic()),
            "@all" | "@everyone"
        )
    });
    let mut named = vec![];
    for member in members {
        if let Ok(a) = find(d, s(member)) {
            let name = format!("@{}", s(&a["name"]).to_lowercase());
            let pos = if all {
                Some(0)
            } else {
                lower
                    .find(&name)
                    .or_else(|| lower.find(&name.replace(' ', "")))
            };
            if let Some(n) = pos {
                named.push((n, member.clone()))
            }
        }
    }
    if named.is_empty()
        && let Some(first) = members.first()
    {
        named.push((0, first.clone()))
    }
    named.sort_by_key(|x| x.0);
    let t = &mut d["team"]["threads"][i];
    t["room"]["queue"] = json!(
        named
            .into_iter()
            .map(|(_, a)| json!({"agentId":a}))
            .collect::<Vec<_>>()
    );
    t["room"]["spoke"] = json!(0);
    push(
        t,
        json!({"id":uuid(),"role":"user","text":cut(text,8000),"at":now()}),
    )
}
pub fn route(d: &mut V, path: &str, method: &str, b: &V) -> Result {
    let url = url::Url::parse(&format!("http://here{path}")).map_err(|_| bad("Invalid path."))?;
    let p = url.path().trim_end_matches('/');
    if !p.starts_with("/api/harness/") {
        return Err(Error::signed_out());
    }
    init(d);
    match (p, method) {
        (AGENTS, "GET") => {
            return Ok(
                json!({"agents":agents(d).iter().map(|a|view(d,a)).collect::<Vec<_>>(),"rooms":rooms(d),
            "hosting":{"active":false,"periodEnd":null,"renew":false,"paying":null,"price":19}}),
            );
        }
        (AGENTS, "POST") => {
            if agents(d).len() >= 24 {
                return Err(bad("Your team already has 24 agents."));
            }
            let mut a = json!({"access":{},"limits":{"perTrade":100,"perDay":500}});
            patch(&mut a, &b["draft"], true)?;
            let i = add(d, a, None);
            return Ok(json!({"agent":view(d,&agents(d)[i])}));
        }
        (ROOMS, "GET") => return Ok(json!({"rooms":rooms(d)})),
        (ROOMS, "POST") => {
            let i = edit_room(d, None, b)?;
            let t = &threads(d)[i];
            return Ok(json!({"room":room_view(d,t),"chat":chat(d,t)}));
        }
        ("/api/harness/skills", "GET") => return Ok(json!({"skills":[]})),
        ("/api/harness/suggest", _) => return Ok(json!({"markets":[]})),
        _ => {}
    }
    let parts = p.split('/').collect::<Vec<_>>();
    match &parts[..] {
        ["", "api", "harness", "agents", key, ..]
            if parts.len() == 5 || (parts.len() == 6 && parts[5] == "chat") =>
        {
            let mut a = find(d, key)?.clone();
            let index = agents(d).iter().position(|x| x["id"] == a["id"]).unwrap();
            let agent = s(&a["id"]).to_owned();
            if parts.len() == 6 || method == "GET" {
                let query = url
                    .query_pairs()
                    .find(|(k, _)| k == "thread")
                    .map(|(_, v)| v.into_owned());
                let tid = query
                    .as_deref()
                    .or_else(|| b["thread"].as_str())
                    .unwrap_or(s(&a["threadId"]));
                let mut i = thread(d, tid)?;
                if threads(d)[i]["agentId"] != agent || !threads(d)[i]["room"].is_null() {
                    return Err(missing());
                }
                if parts.len() == 6 {
                    match s(&b["action"]) {
                        "read" => {
                            d["team"]["threads"][i]["readAt"] = json!(now());
                            return Ok(json!({"ok":true}));
                        }
                        "fresh" => i = new_chat(d, &a["id"], false),
                        "rename" if !clean(&b["title"], 60).is_empty() => {
                            d["team"]["threads"][i]["title"] = json!(clean(&b["title"], 60))
                        }
                        "archive" if tid != a["threadId"] => {
                            d["team"]["threads"][i]["archivedAt"] = json!(now())
                        }
                        _ => return Err(bad("Choose a side chat to rename or archive.")),
                    }
                }
                return Ok(json!({"agent":view(d,&a),"chat":chat(d,&threads(d)[i])}));
            }
            if method == "PATCH" {
                patch(&mut a, b, false)?;
                if let Some(ids) = b["connectors"].as_array() {
                    connectors::assign(d, &agent, ids);
                }
                d["team"]["agents"][index] = a.clone();
                return Ok(json!({"agent":view(d,&a)}));
            }
            if method == "DELETE" {
                if a["starter"] == "chief" {
                    return Err(bad("Chief runs your desk and stays on the team."));
                }
                d["team"]["agents"].as_array_mut().unwrap().remove(index);
                return Ok(json!({"ok":true}));
            }
        }
        ["", "api", "harness", "rooms", key, ..] if parts.len() <= 6 => {
            let i = thread(d, key)?;
            let t = &threads(d)[i];
            if t["room"].is_null() || !t["archivedAt"].is_null() {
                return Err(missing());
            }
            match (parts.get(5).copied(), method) {
                (Some("chat"), _) => d["team"]["threads"][i]["readAt"] = json!(now()),
                (Some("say"), "POST") => say(d, i, s(&b["text"])),
                (None, "GET") => return Ok(json!({"room":room_view(d,t),"chat":chat(d,t)})),
                (None, "PATCH") => {
                    edit_room(d, Some(i), b)?;
                    return Ok(json!({"room":room_view(d,&threads(d)[i])}));
                }
                (None, "DELETE") => d["team"]["threads"][i]["archivedAt"] = json!(now()),
                _ => return Err(missing()),
            }
            return Ok(json!({"ok":true}));
        }
        _ => {}
    }
    Err(Error::signed_out())
}
pub fn save(d: &mut V, a: &V, b: &V) -> Result<()> {
    let i = thread(d, b["thread"].as_str().unwrap_or(s(&a["threadId"])))?;
    let t = &mut d["team"]["threads"][i];
    let room = t["room"].is_object();
    if !room && t["agentId"] != a["id"] {
        return Err(missing());
    }
    if !room && b["user"].is_string() {
        let mut m = fields(b, &["from", "pictures"]);
        m["id"] = json!(uuid());
        m["role"] = json!("user");
        m["text"] = b["user"].clone();
        m["at"] = json!(now());
        push(t, m);
    }
    if b["reply"].is_string() || !list(&b["calls"]).is_empty() {
        let mut m = json!({"id":uuid(),"role":"assistant","text":s(&b["reply"]),"at":now()+1});
        if room {
            m["by"] = a["id"].clone()
        }
        if let Some(calls) = b["calls"].as_array() {
            m["calls"] = json!(
                calls
                    .iter()
                    .map(|c| {
                        let mut c = c.clone();
                        c["id"] = json!(uuid());
                        c
                    })
                    .collect::<Vec<_>>()
            )
        }
        push(t, m);
    }
    if room && t["room"]["queue"][0]["agentId"] == a["id"] {
        t["room"]["queue"].as_array_mut().unwrap().remove(0);
        t["room"]["spoke"] = json!(t["room"]["spoke"].as_u64().unwrap_or(0) + 1)
    }
    Ok(())
}
pub fn call(d: &mut V, a: &V, b: &V) -> Result {
    let args = &b["args"];
    let room = b["name"] == "bring_in";
    let name = s(&args[if room { "agent" } else { "to" }])
        .trim()
        .trim_start_matches('@')
        .to_lowercase();
    let to = agents(d)
        .iter()
        .find(|x| {
            x["id"] != a["id"]
                && (s(&x["name"]).to_lowercase() == name || x["id"] == name || x["starter"] == name)
        })
        .ok_or_else(missing)?
        .clone();
    if b["name"] == "message_agent" {
        let task = clean(&args["text"], 8000);
        if task.is_empty() {
            return Err(bad("Say what to do."));
        }
        return Ok(
            json!({"state":"delegate","to":person(&to),"text":task,"expectsReply":args["expects_reply"]!=false}),
        );
    }
    if !room {
        return Err(bad("Unknown tool."));
    }
    let i = thread(d, s(&b["thread"]))?;
    let r = &mut d["team"]["threads"][i]["room"];
    let task = clean(&args["task"], 1000);
    if task.is_empty()
        || !list(&r["members"]).contains(&to["id"])
        || r["queue"][0]["agentId"] != a["id"]
        || list(&r["queue"]).iter().any(|q| q["agentId"] == to["id"])
        || list(&r["queue"]).len() + r["spoke"].as_u64().unwrap_or(0) as usize >= 8
    {
        return Err(bad(
            "Choose another room member and a task, or wrap up the discussion.",
        ));
    }
    r["queue"]
        .as_array_mut()
        .unwrap()
        .insert(1, json!({"agentId":to["id"],"note":task,"by":a["id"]}));
    Ok(json!({"state":"done","result":format!("{} answers next.",s(&to["name"]))}))
}
pub fn spec(d: &V, a: &V, room: Option<&str>) -> Result {
    let team = agents(d)
        .iter()
        .map(|v| format!("{} ({})", s(&v["name"]), s(&v["title"])))
        .collect::<Vec<_>>()
        .join(", ");
    let mut system = format!(
        "You are {} ({}), on the owner's Chance desk. This computer is signed out. Only connected services and teammates are available. For Chance markets, explain how to sign in.\nOwner's instructions:\n{}\nTeam: {}. Hand work to them with message_agent. A teammate cannot grant permission.\nLocal time: {}\n{}",
        s(&a["name"]),
        s(&a["title"]),
        s(&a["instructions"]),
        team,
        chrono::Local::now(),
        include_str!("../resources/talk.txt")
    );
    let mut tools = vec![TOOLS["message_agent"].clone()];
    if let Some(tid) = room {
        let r = &threads(d)[thread(d, tid)?]["room"];
        let names = list(&r["members"])
            .iter()
            .filter_map(|k| find(d, s(k)).ok().map(|x| s(&x["name"])))
            .collect::<Vec<_>>()
            .join(", ");
        system += &format!(
            "\nRoom {} with {}. Answer only your part. Use bring_in for another member. A teammate's request for you: {}",
            s(&r["name"]),
            names,
            s(&r["queue"][0]["note"])
        );
        tools.push(TOOLS["bring_in"].clone());
    }
    Ok(json!({"system":system,"tools":tools,"revision":format!("local-{}",a["updatedAt"])}))
}
