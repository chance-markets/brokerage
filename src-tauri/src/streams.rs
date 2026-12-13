//! Provider stdout is a sequence of JSON values. Only text intended for the
//! user is emitted. A whole assistant message after deltas must not play twice.
use crate::core::*;
use chrono::{Days, Local, TimeZone};
use regex::Regex;
use serde_json::{Value as V, json};

#[derive(Default)]
pub struct Output {
    pub session: String,
    pub reply: String,
    pub error: Option<String>,
    pub limit: V,
    deltas: bool,
}
fn limit(info: &V) -> Option<V> {
    let status = match s(&info["status"]) {
        "rejected" => "out",
        "allowed_warning" => "warning",
        "allowed" => "allowed",
        _ => return None,
    };
    let mut v = json!({"at":now(),"status":status,"resetsAt":info["resetsAt"].as_i64().map(|n|n.saturating_mul(1000))});
    for (name, key) in [("five_hour", "session"), ("seven_day", "week")] {
        let w = &info["unifiedWindows"][name];
        let window = if w.is_null() && s(&info["rateLimitType"]).starts_with(name) {
            info
        } else {
            w
        };
        if let (Some(used), Some(reset)) =
            (window["utilization"].as_f64(), window["resetsAt"].as_i64())
        {
            v[key] = json!({"used":used,"resetsAt":reset.saturating_mul(1000)})
        }
    }
    Some(v)
}
pub fn out_of_plan(msg: &str, at: i64) -> Option<V> {
    let matches = |re: &str| Regex::new(re).unwrap();
    if !matches(r"(?i)usage limit|limit reached|hit your (usage )?limit|reached your (usage )?limit|out of (usage|credits|quota)|quota (exceeded|exhausted)|exceeded your (current )?quota").is_match(msg){return None}
    let value = |c: &regex::Captures<'_>, n| {
        c.get(n)
            .and_then(|v| v.as_str().parse::<i64>().ok())
            .unwrap_or(0)
    };
    let mut reset = None;
    if let Some(c)=matches(r"\|(\d{10})\b").captures(msg){reset=Some(value(&c,1)*1000)}
    else if let Some(c)=matches(r"(?i)try again in\s+(?:(\d{1,5})\s*days?)?\s*(?:(\d{1,5})\s*h(?:ours?)?)?\s*(?:(\d{1,5})\s*m(?:in(?:utes?)?)?)?").captures(msg){
        let minutes=(value(&c,1)*24+value(&c,2))*60+value(&c,3);if minutes>0{reset=Some(at+minutes*60_000)}
    }else if let Some(c)=matches(r"(?i)(?:resets?|try again at|until)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?").captures(msg){
        let mut hour=value(&c,1) as u32;
        if let Some(part)=c.get(3){hour=hour%12+if part.as_str().eq_ignore_ascii_case("pm"){12}else{0}}
        if let Some(day)=Local.timestamp_millis_opt(at).single()
          && let Some(t)=day.date_naive().and_hms_opt(hour,value(&c,2) as u32,0).and_then(|t|Local.from_local_datetime(&t).earliest()){
              reset=if t.timestamp_millis()<=at{t.checked_add_days(Days::new(1)).map(|d|d.timestamp_millis())}else{Some(t.timestamp_millis())}
          }
    }
    Some(json!({"status":"out","resetsAt":reset,"at":at}))
}
impl Output {
    pub fn line(&mut self, e: &V) -> String {
        let kind = s(&e["type"]);
        if let Some(id) = e["session_id"].as_str().or(e["sessionId"].as_str()) {
            self.session = id.to_owned()
        }
        if let Some(x) = limit(if kind == "rate_limit_event" {
            &e["rate_limit_info"]
        } else {
            &e["api_error_params"]["rate_limit_info"]
        }) {
            self.limit = x
        }
        match kind {
            "thread.started" => self.session = s(&e["thread_id"]).to_string(),
            "item.completed" if e["item"]["type"] == "agent_message" => {
                self.reply = s(&e["item"]["text"]).to_owned();
                return format!("{}\n\n", self.reply);
            }
            "stream_event"
                if e["event"]["type"] == "content_block_delta"
                    && e["event"]["delta"]["type"] == "text_delta" =>
            {
                self.deltas = true;
                return s(&e["event"]["delta"]["text"]).to_string();
            }
            "assistant" | "message" => {
                let msg = e.get("message").unwrap_or(e);
                if msg["role"].is_string() && msg["role"] != "assistant" {
                    return String::new();
                }
                let v = &msg["content"];
                let text = v.as_str().map(String::from).unwrap_or_else(|| {
                    list(v)
                        .iter()
                        .filter(|x| x["type"] == "text")
                        .map(|x| s(&x["text"]))
                        .collect()
                });
                if !text.is_empty() {
                    self.reply = text.clone();
                }
                if !self.deltas {
                    return text;
                }
            }
            "error" | "turn.failed" | "result"
                if kind != "result"
                    || e["is_error"] == true
                    || s(&e["subtype"]).starts_with("error") =>
            {
                let message = [
                    &e["result"],
                    &e["error"]["message"],
                    &e["error"],
                    &e["message"],
                    &e["errors"][0],
                    &e["errors"][0]["message"],
                ]
                .into_iter()
                .find_map(|x| x.as_str().filter(|x| !x.is_empty()))
                .unwrap_or("The AI couldn't finish.");
                self.error = Some(cut(message, 400));
            }
            "result" if e["result"].is_string() => self.reply = s(&e["result"]).to_owned(),
            _ => {}
        }
        String::new()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_duplicate_deltas() {
        let mut o = Output::default();
        assert_eq!(o.line(&json!({"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"hello"}}})),"hello");
        assert_eq!(
            o.line(
                &json!({"type":"assistant","message":{"content":[{"type":"text","text":"hello"}]}})
            ),
            ""
        );
        assert_eq!(o.reply, "hello");
    }
    #[test]
    fn codex_and_limits() {
        let mut o = Output::default();
        o.line(&json!({"type":"thread.started","thread_id":"abc"}));
        assert_eq!(
            o.line(&json!({"type":"item.completed","item":{"type":"agent_message","text":"ok"}})),
            "ok\n\n"
        );
        assert_eq!(o.session, "abc");
        o.line(&json!({"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":30,"unifiedWindows":{"five_hour":{"utilization":0.9,"resetsAt":24}}}}));
        assert_eq!(o.limit["session"]["resetsAt"], 24000);
        assert_eq!(o.limit["status"], "out");
        assert_eq!(
            out_of_plan("Usage limit, try again in 1 hour 20 minutes", 0).unwrap()["resetsAt"],
            4800000
        );
        assert!(out_of_plan("Not signed in", 0).is_none());
    }
}
