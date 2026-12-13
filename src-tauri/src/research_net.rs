//! Resolve research traffic once and connect to that exact, public IP.
//! Chrome's SOCKS proxy covers redirects, subresources and WebSockets too.
use crate::core::*;
use std::net::{IpAddr, Ipv4Addr};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, copy_bidirectional},
    net::{TcpListener, TcpStream, lookup_host},
};
use tokio_util::sync::CancellationToken;
use url::Url;

fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a, b, _, _] = v.octets();
            !(v.is_private()
                || v.is_loopback()
                || v.is_link_local()
                || v.is_unspecified()
                || v.is_documentation()
                || a == 0
                || a >= 224
                || matches!((a, b), (100, 64..=127) | (198, 18..=19)))
        }
        IpAddr::V6(v) => {
            if let Some(v4) = v.to_ipv4() {
                return public(IpAddr::V4(v4));
            }
            let seg = v.segments();
            if seg[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
                return public(IpAddr::V4(Ipv4Addr::from(
                    (u32::from(seg[6]) << 16) + u32::from(seg[7]),
                )));
            }
            (0x2000..0x4000).contains(&seg[0])
                && !(seg[0] == 0x2001 && matches!(seg[1], 0 | 0xdb8))
                && seg[0] != 0x2002
        }
    }
}
fn allowed(host: &str) -> bool {
    let h = host
        .trim_end_matches('.')
        .trim_matches(['[', ']'])
        .to_ascii_lowercase();
    if let Ok(ip) = h.parse::<IpAddr>() {
        return public(ip);
    }
    h.contains('.')
        && ![
            ".localhost",
            ".local",
            ".internal",
            ".lan",
            ".home",
            ".corp",
            ".intranet",
            ".home.arpa",
        ]
        .iter()
        .any(|suffix| h.ends_with(suffix))
        && !matches!(h.as_str(), "accounts.google.com" | "tauri.localhost")
        && h.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.'))
}
pub fn url(raw: &str) -> Result<Url> {
    let raw = raw.trim();
    let no = || bad("Only public web addresses without credentials can open here.");
    if raw.len() > 2048 || raw.is_empty() || raw.contains('\\') {
        return Err(no());
    }
    let u = if raw.contains("://") {
        Url::parse(raw)
    } else {
        Url::parse(&format!("https://{raw}"))
    }
    .map_err(|_| no())?;
    if !matches!(u.scheme(), "http" | "https")
        || !u.username().is_empty()
        || u.password().is_some()
        || !allowed(u.host_str().unwrap_or_default())
    {
        return Err(no());
    }
    Ok(u)
}
pub fn carries(u: &Url) -> bool {
    if matches!(
        u.host_str(),
        Some("html.duckduckgo.com" | "duckduckgo.com" | "www.duckduckgo.com")
    ) && matches!(u.path(), "/" | "/html" | "/html/")
        && u.fragment().is_none()
    {
        return false;
    }
    u.query().is_some()
        || u.fragment().is_some()
        || u.path()
            .split('/')
            .any(|p| p.len() >= 32 && p.bytes().any(|c| !c.is_ascii_lowercase() && c != b'.'))
}
async fn relay(mut stream: TcpStream) -> Result<()> {
    let no = || bad("Research request denied.");
    if stream.read_u8().await? != 5 {
        return Err(no());
    }
    let mut methods = vec![0; stream.read_u8().await? as usize];
    stream.read_exact(&mut methods).await?;
    if !methods.contains(&0) {
        return Err(no());
    }
    stream.write_all(&[5, 0]).await?;
    let mut request = [0; 4];
    stream.read_exact(&mut request).await?;
    if request[..3] != [5, 1, 0] {
        return Err(no());
    }
    let host = match request[3] {
        1 => Ipv4Addr::from(stream.read_u32().await?).to_string(),
        3 => {
            let mut b = vec![0; stream.read_u8().await? as usize];
            stream.read_exact(&mut b).await?;
            String::from_utf8(b).map_err(|_| no())?
        }
        4 => std::net::Ipv6Addr::from(stream.read_u128().await?).to_string(),
        _ => return Err(no()),
    };
    let port = stream.read_u16().await?;
    if !allowed(&host) || !matches!(port, 80 | 443) {
        return Err(no());
    }
    let addrs: Vec<_> = lookup_host((host.as_str(), port)).await?.collect();
    if addrs.is_empty() || addrs.iter().any(|a| !public(a.ip())) {
        return Err(no());
    }
    let mut remote = TcpStream::connect(&addrs[..]).await?;
    stream.write_all(&[5, 0, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
    copy_bidirectional(&mut stream, &mut remote).await?;
    Ok(())
}
pub async fn proxy(stop: CancellationToken) -> Result<String> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let addr = listener.local_addr()?.to_string();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _=stop.cancelled()=>break,
                accept=listener.accept()=>{
                    let Ok((stream,_))=accept else{break};
                    let token=stop.clone();
                    tokio::spawn(async move{tokio::select!{_=token.cancelled()=>{},_=relay(stream)=>{}}});
                }
            }
        }
    });
    Ok(addr)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_local_destinations() {
        for raw in [
            "localhost",
            "http://127.1",
            "http://0x7f000001",
            "http://[::1]",
            "http://[::ffff:7f00:1]",
            "http://[64:ff9b::a00:1]",
            "192.168.3.4",
            "10.0.0.1",
            "a.internal.",
            "http://me@x.org",
            "file:///tmp/x",
            "javascript:alert(1)",
            "https://accounts.google.com",
        ] {
            assert!(url(raw).is_err(), "{raw}")
        }
        assert!(url("https://example.com").is_ok());
    }
    #[test]
    fn outside_data_requires_consent() {
        assert!(!carries(&url("html.duckduckgo.com/html/?q=price").unwrap()));
        assert!(carries(&url("example.com/?q=price").unwrap()));
        assert!(carries(&url("example.com/#price").unwrap()));
        assert!(carries(
            &url("example.com/AbCDEFGHIJKLMN01234567890123456789").unwrap()
        ));
    }
}
