//! One atomic, authenticated snapshot. Keep only the random wrapping key in the
//! platform keychain. Never fall back to writing unencrypted credentials.
use crate::core::*;
use chacha20poly1305::{
    KeyInit, XChaCha20Poly1305, XNonce,
    aead::{Aead, AeadCore, OsRng},
};
use parking_lot::Mutex;
use serde_json::{Value as V, json};
use std::{
    io::Write,
    path::{Path, PathBuf},
};
use zeroize::Zeroizing;

pub struct Storage {
    file: PathBuf,
    cipher: XChaCha20Poly1305,
    data: Mutex<V>,
}
fn unavailable() -> Error {
    Error::new(
        500,
        "Unlock your system keychain to open Chance. Your existing data has been preserved.",
    )
}
fn fresh() -> V {
    json!({"ai":{"provider":null,"model":"","effort":""},"agentAi":{},"keys":{},"tradeKeys":{},
        "sessions":{},"limits":{},"onboarded":false,"notify":true,"ran":[],"routineDone":{},
        "team":{"agents":[],"threads":[]},"connectors":[],"agentConnectors":{}})
}
impl Storage {
    pub fn open(dir: &Path, service: &str) -> Result<Self> {
        std::fs::create_dir_all(dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
        }
        let entry = keyring::Entry::new(service, "desktop-v1").map_err(|_| unavailable())?;
        let key = match entry.get_secret() {
            Ok(key) => Zeroizing::new(key),
            Err(keyring::Error::NoEntry) if !dir.join("vault.bin").try_exists()? => {
                let key = Zeroizing::new(XChaCha20Poly1305::generate_key(&mut OsRng).to_vec());
                entry.set_secret(&key).map_err(|_| unavailable())?;
                key
            }
            _ => return Err(unavailable()),
        };
        Self::with_key(dir, &key)
    }
    fn with_key(dir: &Path, key: &[u8]) -> Result<Self> {
        let file = dir.join("vault.bin");
        let cipher = XChaCha20Poly1305::new_from_slice(key).map_err(|_| unavailable())?;
        let data = if file.try_exists()? {
            let bytes = std::fs::read(&file)?;
            let (nonce, payload) = bytes.split_at_checked(24).ok_or_else(unavailable)?;
            let plain = Zeroizing::new(
                cipher
                    .decrypt(XNonce::from_slice(nonce), payload)
                    .map_err(|_| unavailable())?,
            );
            serde_json::from_slice(&plain).map_err(|_| unavailable())?
        } else {
            fresh()
        };
        Ok(Self {
            file,
            cipher,
            data: Mutex::new(data),
        })
    }
    pub fn read<T>(&self, f: impl FnOnce(&V) -> T) -> T {
        f(&self.data.lock())
    }
    pub fn edit<T>(&self, f: impl FnOnce(&mut V) -> Result<T>) -> Result<T> {
        let mut current = self.data.lock();
        let mut next = current.clone();
        let result = f(&mut next)?;
        if *current == next {
            return Ok(result);
        }
        let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
        let plain = Zeroizing::new(serde_json::to_vec(&next).map_err(|_| unavailable())?);
        let sealed = self
            .cipher
            .encrypt(&nonce, plain.as_slice())
            .map_err(|_| unavailable())?;
        let mut tmp = tempfile::NamedTempFile::new_in(self.file.parent().unwrap())?;
        tmp.write_all(&nonce)?;
        tmp.write_all(&sealed)?;
        tmp.as_file().sync_all()?;
        tmp.persist(&self.file).map_err(|e| e.error)?;
        *current = next;
        Ok(result)
    }
    #[cfg(test)]
    pub fn test(dir: &Path) -> Self {
        Self::with_key(dir, &[7; 32]).unwrap()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn encrypted_roundtrip_and_tamper_detection() {
        let dir = tempfile::tempdir().unwrap();
        let db = Storage::test(dir.path());
        db.edit(|d| {
            d["token"] = json!("cbk_never_on_disk");
            Ok(())
        })
        .unwrap();
        let mut bytes = std::fs::read(&db.file).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("cbk_never_on_disk"));
        assert!(Storage::test(dir.path()).read(|d| d["token"] == "cbk_never_on_disk"));
        bytes[30] ^= 1;
        std::fs::write(&db.file, bytes).unwrap();
        assert!(Storage::with_key(dir.path(), &[7; 32]).is_err());
    }
    #[test]
    fn failed_transactions_roll_back() {
        let dir = tempfile::tempdir().unwrap();
        let db = Storage::test(dir.path());
        let result: Result<()> = db.edit(|d| {
            d["token"] = json!("other");
            Err(bad("no"))
        });
        assert!(result.is_err());
        assert!(db.read(|d| d["token"].is_null()));
    }

    #[test]
    #[ignore = "creates and removes a single test entry in the OS keychain"]
    fn platform_keyring_reopens_only_its_own_vault() {
        struct TestEntry(keyring::Entry);
        impl Drop for TestEntry {
            fn drop(&mut self) {
                let _ = self.0.delete_credential();
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let service = format!("cc.chance.brokerage.test.{}", uuid());
        let saved = TestEntry(keyring::Entry::new(&service, "desktop-v1").unwrap());
        assert!(matches!(saved.0.get_secret(), Err(keyring::Error::NoEntry)));
        let store = Storage::open(dir.path(), &service).unwrap();
        store
            .edit(|data| {
                data["token"] = json!("fixture");
                Ok(())
            })
            .unwrap();
        drop(store);
        assert!(
            Storage::open(dir.path(), &service)
                .unwrap()
                .read(|data| data["token"] == "fixture")
        );
        saved.0.delete_credential().unwrap();
        assert!(Storage::open(dir.path(), &service).is_err());
        assert!(matches!(saved.0.get_secret(), Err(keyring::Error::NoEntry)));
    }
}
