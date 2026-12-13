//! Only the two trading domains are accepted. Build the schemas in the
//! host so the webview cannot substitute a different message with the same name.
use crate::core::*;
use alloy_dyn_abi::TypedData;
use alloy_primitives::{Address, B256, eip191_hash_message, hex};
use chacha20poly1305::aead::OsRng;
use k256::ecdsa::SigningKey;
use serde::Deserialize;
use serde_json::{Value as V, json};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Venue {
    Hl,
    Dv,
}
#[derive(Deserialize)]
pub struct Request {
    venue: Venue,
    slot: String,
    #[serde(flatten)]
    action: Action,
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
enum Action {
    Create { expiry: u64 },
    Adopt { key: String, expiry: u64 },
    Load,
    SignTypedData { typed: V },
    SignLogin { message: String },
    Forget,
}
const REFUSAL: &str = "That isn't something this trading key signs.";
fn digest(venue: Venue, mut typed: V) -> Result<B256> {
    let (name, version, chain, contract, kind, fields) = match venue {
        Venue::Hl => (
            "Exchange",
            "1",
            1337,
            "0x0000000000000000000000000000000000000000",
            "Agent",
            vec![("source", "string"), ("connectionId", "bytes32")],
        ),
        Venue::Dv => (
            "Matching",
            "1.0",
            1,
            "0xeb8d770ec18db98db922e9d83260a585b9f0dead",
            "Action",
            vec![
                ("subaccountId", "uint256"),
                ("nonce", "uint256"),
                ("module", "address"),
                ("data", "bytes"),
                ("expiry", "uint256"),
                ("owner", "address"),
                ("signer", "address"),
            ],
        ),
    };
    let domain = &typed["domain"];
    let schema: Vec<_> = fields
        .iter()
        .map(|(name, ty)| json!({"name":name,"type":ty}))
        .collect();
    if domain["name"] != name
        || domain["version"] != version
        || domain["chainId"] != chain
        || !s(&domain["verifyingContract"]).eq_ignore_ascii_case(contract)
        || typed["primaryType"] != kind
        || typed["types"][kind] != json!(schema)
        || domain.as_object().map(|d| d.len()) != Some(4)
        || typed["message"].as_object().map(|m| m.len()) != Some(fields.len())
    {
        return Err(bad(REFUSAL));
    }
    if matches!(venue, Venue::Dv)
        && !matches!(
            s(&typed["message"]["module"]).to_ascii_lowercase().as_str(),
            "0xb8d20c2b7a1ad2ee33bc50ef10876ed3035b5e7b"
                | "0x01259207a40925b794c8ac320456f7f6c8fe2636"
        )
    {
        return Err(bad(REFUSAL));
    }
    if matches!(venue, Venue::Hl) && !matches!(s(&typed["message"]["source"]), "a" | "b") {
        return Err(bad(REFUSAL));
    }
    for (field, ty) in fields {
        let v = &mut typed["message"][field];
        if ty == "uint256" && v.is_object() {
            let digits = s(&v["$big"]);
            if digits.is_empty() || digits.len() > 78 || !digits.bytes().all(|b| b.is_ascii_digit())
            {
                return Err(bad(REFUSAL));
            }
            *v = json!(digits);
        }
    }
    typed["types"] = json!({(kind):schema,"EIP712Domain":[{"name":"name","type":"string"},{"name":"version","type":"string"},
        {"name":"chainId","type":"uint256"},{"name":"verifyingContract","type":"address"}]});
    let data: TypedData = serde_json::from_value(typed).map_err(|_| bad(REFUSAL))?;
    data.eip712_signing_hash().map_err(|_| bad(REFUSAL))
}
fn parse(key: &str) -> Option<SigningKey> {
    let bytes = hex::decode(key.strip_prefix("0x")?).ok()?;
    if bytes.len() != 32 {
        return None;
    }
    SigningKey::from_slice(&bytes).ok()
}
fn sign(key: &SigningKey, hash: B256) -> Result {
    let (signature, recid) = key
        .sign_prehash_recoverable(hash.as_slice())
        .map_err(|_| bad(REFUSAL))?;
    Ok(json!(format!(
        "0x{}{:02x}",
        hex::encode(signature.to_bytes()),
        recid.to_byte() + 27
    )))
}
impl Host {
    pub fn keys(&self, r: Request) -> Result {
        if r.slot.is_empty()
            || r.slot.len() > 100
            || !r
                .slot
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b':' | b'_' | b'-'))
        {
            return Err(bad("Invalid key slot."));
        }
        let sc = self.scope();
        if !sc.signed() {
            return Err(Error::signed_out());
        }
        let slot = format!(
            "{}:{}",
            match r.venue {
                Venue::Hl => "hl",
                Venue::Dv => "dv",
            },
            r.slot
        );
        self.store.edit(|d|{
            sc.check()?;
            let records=&mut d["tradeKeys"];
            let rec=&records[&slot];
            let public=||fields(rec,&["address","expiry"]);
            let key=|| parse(s(&rec["key"])).ok_or_else(||bad("This computer's trading key is gone. Turn trading on again."));
            let (new,expiry)=match r.action {
                Action::Create{expiry}=>(SigningKey::random(&mut OsRng),expiry),
                Action::Adopt{key,expiry}=>{
                    let Some(k)=parse(&key) else {return Ok(V::Null)};
                    if !rec.is_null(){return Ok(public())}
                    (k,expiry)
                },
                Action::Load=>return Ok(if rec.is_null(){V::Null}else{public()}),
                Action::Forget=>{records.as_object_mut().unwrap().remove(&slot);return Ok(V::Null)},
                Action::SignTypedData{typed}=>return sign(&key()?,digest(r.venue,typed)?),
                Action::SignLogin{message}=>{
                    if !matches!(r.venue,Venue::Dv) || !(12..=14).contains(&message.len()) || !message.bytes().all(|c|c.is_ascii_digit()){return Err(bad(REFUSAL))}
                    return sign(&key()?,eip191_hash_message(message.as_bytes()))
                }
            };
            if !(1..100_000_000_000_000).contains(&expiry){return Err(bad("Invalid key expiry."))}
            let address=format!("{:#x}",Address::from_public_key(new.verifying_key()));
            records[slot]=json!({"key":hex::encode_prefixed(new.to_bytes()),"address":address,"expiry":expiry});
            Ok(json!({"address":address,"expiry":expiry}))
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn request(v: V) -> Request {
        serde_json::from_value(v).unwrap()
    }
    fn signed_host(dir: &std::path::Path) -> Host {
        let h = Host::test(dir, "https://example.test");
        h.store
            .edit(|d| {
                d["token"] = json!("cbk_test");
                d["tokenServer"] = json!("https://example.test");
                Ok(())
            })
            .unwrap();
        h
    }
    // Generated with viem's privateKeyToAccount, signTypedData and signMessage.
    fn vectors() -> V {
        serde_json::from_str(include_str!("../../tests/fixtures/viem.json")).unwrap()
    }
    #[test]
    fn both_signatures_match_viem_byte_for_byte() {
        let dir = tempfile::tempdir().unwrap();
        let host = signed_host(dir.path());
        let data = vectors();
        for venue in ["hl", "dv"] {
            let key = format!("0x{}", "01".repeat(32));
            let addr=host.keys(request(json!({"venue":venue,"slot":"key:0xabc","action":"adopt","key":key,"expiry":1900000000}))).unwrap();
            assert_eq!(addr, json!({"address":data["address"],"expiry":1900000000}));
            let sig=host.keys(request(json!({"venue":venue,"slot":"key:0xabc","action":"signTypedData","typed":data[venue]}))).unwrap();
            assert_eq!(sig, data["signatures"][venue]);
            let login=host.keys(request(json!({"venue":venue,"slot":"key:0xabc","action":"signLogin","message":"1733000000000"})));
            if venue == "dv" {
                assert_eq!(login.unwrap(), data["signatures"]["login"])
            } else {
                assert!(login.is_err())
            }
            assert!(
                !String::from_utf8_lossy(&std::fs::read(dir.path().join("vault.bin")).unwrap())
                    .contains(&key)
            );
        }
    }
    #[test]
    fn refuse_other_chains_schemas_and_modules() {
        let data = vectors();
        for (venue, mut value) in [
            (Venue::Hl, data["hl"].clone()),
            (Venue::Dv, data["dv"].clone()),
        ] {
            let mut other = value.clone();
            other["domain"]["chainId"] = json!(42161);
            assert!(digest(venue, other).is_err());
            let mut other = value.clone();
            other["primaryType"] = json!("Withdraw");
            assert!(digest(venue, other).is_err());
            value["domain"]["salt"] = json!("123");
            assert!(digest(venue, value).is_err());
        }
        let mut action = data["dv"].clone();
        action["message"]["module"] = data["address"].clone();
        assert!(digest(Venue::Dv, action).is_err());
        assert!(digest(Venue::Dv, data["hl"].clone()).is_err());
        assert!(digest(Venue::Hl, data["dv"].clone()).is_err());
    }
    #[test]
    fn legacy_adoption_is_once_and_sign_out_forgets_every_slot() {
        let dir = tempfile::tempdir().unwrap();
        let host = signed_host(dir.path());
        let adopt = |key: String| {
            host.keys(request(
                json!({"venue":"dv","slot":"key","action":"adopt","key":key,"expiry":1}),
            ))
            .unwrap()
        };
        assert!(adopt("0x01".into()).is_null());
        let first = adopt(format!("0x{}", "01".repeat(32)));
        assert_eq!(first, adopt(format!("0x{}", "02".repeat(32))));
        assert!(
            host.keys(request(
                json!({"venue":"hl","slot":"../../bad","action":"create","expiry":1})
            ))
            .is_err()
        );
        host.keys(request(
            json!({"venue":"hl","slot":"another","action":"create","expiry":1}),
        ))
        .unwrap();
        host.sign_out(&host.scope()).unwrap();
        assert_eq!(host.store.read(|d| d["tradeKeys"].clone()), json!({}));
        assert_eq!(
            host.keys(request(json!({"venue":"dv","slot":"key","action":"load"})))
                .unwrap_err()
                .status,
            401
        );
    }
}
