use crate::core::*;
use serde_json::{Value as V, json};

fn snapshot(team: &V) -> Option<V> {
    let agents = list(&team["agents"]);
    let mut chats = Vec::new();
    for t in list(&team["threads"]) {
        if !t["archivedAt"].is_null()
            || (t["room"].is_null() && !agents.iter().any(|a| a["id"] == t["agentId"]))
        {
            continue;
        }
        let mut messages = vec![];
        for m in list(&t["messages"]) {
            if m["hidden"] == true || !matches!(s(&m["role"]), "user" | "assistant") {
                continue;
            }
            let mut msg = fields(m, &["id", "text", "role", "by", "at"]);
            if m["from"].is_object() {
                msg["from"] = fields(&m["from"], &["agentId"])
            }
            let calls: Vec<_> = list(&m["calls"])
                .iter()
                .filter(|c| matches!(s(&c["state"]), "done" | "refused" | "denied"))
                .map(|c| fields(c, &["name", "args", "state", "summary", "result"]))
                .collect();
            if !calls.is_empty() {
                msg["calls"] = json!(calls)
            } else if s(&msg["text"]).trim().is_empty() {
                continue;
            }
            messages.push(msg)
        }
        if messages.is_empty() {
            continue;
        }
        let mut chat = fields(t, &["id", "agentId", "title"]);
        chat["main"] = json!(agents.iter().any(|a| a["threadId"] == t["id"]));
        if t["room"].is_object() {
            chat["room"] = fields(&t["room"], &["name", "members"])
        }
        chat["messages"] = json!(messages);
        chats.push(chat);
    }
    if chats.is_empty() && agents.iter().all(|a| a["starter"].is_string()) {
        return None;
    }
    let agents: Vec<_> = agents
        .iter()
        .map(|a| {
            fields(
                a,
                &[
                    "id",
                    "starter",
                    "name",
                    "title",
                    "look",
                    "instructions",
                    "access",
                    "limits",
                ],
            )
        })
        .collect();
    Some(json!({"agents":agents,"threads":chats}))
}
fn finish(d: &mut V, team: &V, body: &V, reply: &V) -> Result<()> {
    let rooms = list(&body["threads"])
        .iter()
        .filter(|x| x["room"].is_object())
        .count();
    if d["team"] != *team
        || d["me"]["account"]["wallet"] != team["claimWallet"]
        || reply["rooms"] != rooms
        || reply["chats"] != list(&body["threads"]).len() - rooms
        || !list(&body["agents"])
            .iter()
            .all(|a| valid_id(s(&reply["agents"][s(&a["id"])])))
    {
        return Err(bad("Incomplete team import."));
    }
    for a in list(&body["agents"]) {
        let old = s(&a["id"]);
        let new = s(&reply["agents"][old]);
        if old == new {
            continue;
        }
        for k in ["agentAi", "agentConnectors"] {
            if let Some(value) = d[k].as_object_mut().unwrap().remove(old)
                && d[k][new].is_null()
            {
                d[k][new] = value
            }
        }
    }
    d["team"] = json!({"agents":[],"threads":[]});
    Ok(())
}
impl Host {
    async fn carry(&self, sc: &Scope) -> Result<()> {
        let start = self.store.edit(|d| {
            sc.check()?;
            let Some(body) = snapshot(&d["team"]) else {
                return Ok(None);
            };
            let wallet = &d["me"]["account"]["wallet"];
            if s(wallet).is_empty()
                || (!d["team"]["claimWallet"].is_null() && d["team"]["claimWallet"] != *wallet)
            {
                return Err(Error::new(
                    409,
                    "Connect the original account to finish importing this computer’s team.",
                )
                .kind("owner"));
            }
            d["team"]["claimWallet"] = wallet.clone();
            Ok(Some((d["team"].clone(), body)))
        })?;
        let Some((team, body)) = start else {
            return Ok(());
        };
        let reply = self.post(sc, "/api/desktop/claim", &body).await?;
        self.store.edit(|d| {
            sc.check()?;
            finish(d, &team, &body, &reply)
        })
    }
    pub async fn claim(&self, sc: &Scope) {
        if !sc.signed() {
            return;
        }
        let result = self.carry(sc).await;
        let mut a = self.account.lock();
        if sc.check().is_ok() {
            a.warning=result.err().map(|e|if e.kind.as_deref()==Some("owner"){e.error}else{
                "Some agents or chats are still on this computer. Reopen the app to retry with the same account.".into()
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_clear_a_complete_unchanged_snapshot() {
        let team = json!({"agents":[{"id":"local"}],"claimWallet":"w","threads":[{"id":"t","agentId":"local","messages":[
            {"role":"user","text":"hidden","hidden":true},{"role":"user","text":"hello","pictures":["private"]}]}]});
        let mut d = json!({"me":{"account":{"wallet":"w"}},"team":team,"agentAi":{"local":{"provider":"codex"}},"agentConnectors":{"local":[]}});
        let body = snapshot(&team).unwrap();
        assert_eq!(
            body["threads"][0]["messages"],
            json!([{"role":"user","text":"hello"}])
        );
        let ok = json!({"agents":{"local":"account"},"rooms":0,"chats":1});
        assert!(finish(&mut d, &team, &body, &json!({"rooms":0,"chats":1})).is_err());
        assert!(
            finish(
                &mut d,
                &team,
                &body,
                &json!({"agents":{"local":"account"},"rooms":0,"chats":0})
            )
            .is_err()
        );
        d["team"]["changed"] = json!(true);
        assert!(finish(&mut d, &team, &body, &ok).is_err());
        d["team"] = team.clone();
        finish(&mut d, &team, &body, &ok).unwrap();
        assert_eq!(d["agentAi"]["account"]["provider"], "codex");
        assert_eq!(d["agentConnectors"]["account"], json!([]));
        assert!(snapshot(&d["team"]).is_none());
    }
}
