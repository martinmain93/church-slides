//! Where a band screen's socket is, from what a person has: a slides
//! computer found on the network, its address typed in, or a band link
//! (the same rules as `bandSocketUrl` in `src/lib/band/useBandConnection.ts`).
//!
//! - The slides computer: `http://192.168.1.20:7777/band` → `ws://…:7777/ws`.
//! - An online relay room: `https://relay…/r/<room>/band?k=<key>` →
//!   `wss://relay…/r/<room>/ws?k=<key>`.
//! - An organization's band link: `https://churchslides.app/live/#s=<server>&t=<token>`
//!   → `wss://<server>/band/v1/live`, the token as a subprotocol (kept out of
//!   the address). Only for a server this app trusts.

use url::Url;

/// The band screens' port on a slides computer, unless something else held it.
pub const BAND_PORT: u16 = 7777;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BandSocket {
    pub url: String,
    /// WebSocket subprotocols to offer (a hosted band link's token).
    pub protocols: Vec<String>,
}

/// The band socket of a slides computer at `host` (an address on this network).
pub fn computer_socket(host: &str, port: u16) -> BandSocket {
    let host = if host.contains(':') && !host.starts_with('[') { format!("[{host}]") } else { host.to_string() };
    BandSocket { url: format!("ws://{host}:{port}/ws"), protocols: Vec::new() }
}

/// What a person typed or pasted, as a band socket: an address
/// ("192.168.1.20", "192.168.1.20:7777") or any band link. `trusted` are the
/// account servers a hosted band link may point at.
pub fn socket_for(text: &str, trusted: &[String]) -> Option<BandSocket> {
    let text = text.trim();
    if text.is_empty() || text.contains(char::is_whitespace) {
        return None;
    }
    let with_scheme = if text.contains("://") { text.to_string() } else { format!("http://{text}") };
    let url = Url::parse(&with_scheme).ok()?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
        return None;
    }

    // An organization's band link: the server and token are in the fragment.
    if let Some(fragment) = url.fragment() {
        let params: Vec<(String, String)> = url::form_urlencoded::parse(fragment.as_bytes()).into_owned().collect();
        let get = |k: &str| params.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());
        if let (Some(server), Some(token)) = (get("s"), get("t")) {
            let origin = Url::parse(&server).ok()?.origin().ascii_serialization();
            if token.is_empty() || !trusted.iter().any(|t| t.trim_end_matches('/') == origin) {
                return None;
            }
            let ws = origin.replacen("https://", "wss://", 1).replacen("http://", "ws://", 1);
            return Some(BandSocket { url: format!("{ws}/band/v1/live"), protocols: vec!["csb".into(), token] });
        }
    }

    let ws = if url.scheme() == "https" { "wss" } else { "ws" };
    let host = url.host_str()?;
    let host = if host.contains(':') { format!("[{host}]") } else { host.to_string() };
    let segments: Vec<&str> = url.path_segments().map(|s| s.filter(|p| !p.is_empty()).collect()).unwrap_or_default();

    // An online relay room.
    if let ["r", room, "band" | "leader"] = segments.as_slice() {
        if !room.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()) {
            return None;
        }
        let key = url.query_pairs().find(|(k, _)| k == "k").map(|(_, v)| v.into_owned()).unwrap_or_default();
        let port = url.port().map(|p| format!(":{p}")).unwrap_or_default();
        let key: String = url::form_urlencoded::byte_serialize(key.as_bytes()).collect();
        return Some(BandSocket { url: format!("{ws}://{host}{port}/r/{room}/ws?k={key}"), protocols: Vec::new() });
    }

    // The slides computer: its address, or its band or leader page.
    if segments.is_empty() || matches!(segments.as_slice(), ["band"] | ["leader"]) {
        let port = url.port().unwrap_or(if text.contains("://") { url.port_or_known_default()? } else { BAND_PORT });
        return Some(BandSocket { url: format!("{ws}://{host}:{port}/ws"), protocols: Vec::new() });
    }
    None
}

/// Whether a slides computer at `host` has its band screens on at `port`.
/// Quick: a computer on this network answers at once or not at all.
pub async fn band_screens_on(host: &str, port: u16) -> bool {
    let Ok(http) = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(std::time::Duration::from_secs(2))
        .timeout(std::time::Duration::from_secs(3))
        .build()
    else {
        return false;
    };
    let host = if host.contains(':') { format!("[{host}]") } else { host.to_string() };
    http.get(format!("http://{host}:{port}/band")).send().await.is_ok_and(|r| r.status().as_u16() < 400)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> Option<String> {
        socket_for(text, &["https://api.churchslides.app".to_string()]).map(|s| s.url)
    }

    #[test]
    fn reads_each_kind_of_band_link() {
        assert_eq!(url("192.168.1.20").as_deref(), Some("ws://192.168.1.20:7777/ws"));
        assert_eq!(url(" 192.168.1.20:7780 ").as_deref(), Some("ws://192.168.1.20:7780/ws"));
        assert_eq!(url("http://192.168.1.20:7777/band").as_deref(), Some("ws://192.168.1.20:7777/ws"));
        assert_eq!(url("http://10.0.0.5:7777/leader?pin=1234").as_deref(), Some("ws://10.0.0.5:7777/ws"));
        assert_eq!(
            url("https://relay.example.workers.dev/r/ab12cd/band?k=s3cr%2Bt").as_deref(),
            Some("wss://relay.example.workers.dev/r/ab12cd/ws?k=s3cr%2Bt")
        );
        let hosted = socket_for("https://churchslides.app/live/#s=https://api.churchslides.app&t=tok_1", &["https://api.churchslides.app".into()]).unwrap();
        assert_eq!(hosted, BandSocket { url: "wss://api.churchslides.app/band/v1/live".into(), protocols: vec!["csb".into(), "tok_1".into()] });
        assert_eq!(computer_socket("192.168.1.9", 7777).url, "ws://192.168.1.9:7777/ws");
        assert_eq!(computer_socket("fe80::1", 7777).url, "ws://[fe80::1]:7777/ws");
    }

    #[test]
    fn refuses_what_isnt_a_band_link() {
        assert_eq!(url(""), None);
        assert_eq!(url("hello there"), None);
        assert_eq!(url("javascript:alert(1)"), None);
        assert_eq!(url("ftp://192.168.1.20/band"), None);
        assert_eq!(url("http://192.168.1.20:7777/settings"), None);
        assert_eq!(url("https://relay.example/r/AB!/band?k=x"), None);
        // A hosted link only to a server this app trusts.
        assert_eq!(url("https://churchslides.app/live/#s=https://evil.example&t=tok"), None);
        assert_eq!(url("https://churchslides.app/live/#s=https://api.churchslides.app&t="), None);
    }
}
