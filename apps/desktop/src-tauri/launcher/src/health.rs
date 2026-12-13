//! Whether a daemon still answers at its address (T46). The app checks a daemon it reused for
//! a few seconds: one that stops at once (it was on its way out after another app crashed)
//! means the app starts its own instead of showing a dead page.

use std::net::{SocketAddr, TcpStream};
use std::time::Duration;

/// True when something accepts a connection at `http://127.0.0.1:<port>`.
pub fn reachable(origin: &str, timeout: Duration) -> bool {
    let Some(rest) = origin.strip_prefix("http://") else { return false };
    let Some((host, port)) = rest.rsplit_once(':') else { return false };
    if host != "127.0.0.1" && host != "localhost" {
        return false;
    }
    let Ok(port) = port.trim_end_matches('/').parse::<u16>() else { return false };
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, timeout).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn a_listening_port_is_reachable_and_a_closed_one_is_not() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let origin = format!("http://127.0.0.1:{port}");
        assert!(reachable(&origin, Duration::from_millis(500)));
        drop(listener);
        assert!(!reachable(&origin, Duration::from_millis(500)));
    }

    #[test]
    fn only_loopback_origins_are_checked() {
        assert!(!reachable("http://example.com:80", Duration::from_millis(100)));
        assert!(!reachable("not a url", Duration::from_millis(100)));
    }
}
