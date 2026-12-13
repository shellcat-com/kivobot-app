//! The line kivobotd prints once it listens (apps/daemon/src/main.ts):
//! "KivoBot is running. Open <url>" when it started, or, with `--reuse`,
//! "KivoBot is already running. Open <url>" when another daemon holds the data folder.

const STARTED: &str = "KivoBot is running. Open ";
const REUSED: &str = "KivoBot is already running. Open ";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Launch {
    /// This process is the daemon. The app owns it and stops it on quit.
    Started(String),
    /// Another daemon runs. The app loads its link and never stops it.
    Reused(String),
}

impl Launch {
    pub fn url(&self) -> &str {
        match self {
            Launch::Started(url) | Launch::Reused(url) => url,
        }
    }

    /// `http://127.0.0.1:<port>`, the part of the link the window may stay on.
    pub fn origin(&self) -> String {
        origin_of(self.url()).unwrap_or_default()
    }
}

/// The launch line's link, or None for any other line. Only a loopback http link counts.
pub fn parse_launch_line(line: &str) -> Option<Launch> {
    let line = line.trim();
    let (url, make): (&str, fn(String) -> Launch) = match line.strip_prefix(STARTED) {
        Some(rest) => (rest, Launch::Started),
        None => (line.strip_prefix(REUSED)?, Launch::Reused),
    };
    if url.is_empty() || url.contains(char::is_whitespace) || origin_of(url).is_none() {
        return None;
    }
    Some(make(url.to_string()))
}

/// The scheme, host, and port of a loopback http link.
pub fn origin_of(url: &str) -> Option<String> {
    let rest = url.strip_prefix("http://")?;
    let end = rest.find(['/', '#', '?']).unwrap_or(rest.len());
    let authority = &rest[..end];
    let (host, port) = authority.rsplit_once(':')?;
    if host != "127.0.0.1" && host != "localhost" {
        return None;
    }
    let port: u16 = port.parse().ok()?;
    if port == 0 {
        return None;
    }
    Some(format!("http://{host}:{port}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_started_line() {
        let launch =
            parse_launch_line("KivoBot is running. Open http://127.0.0.1:47100/#k=abc_D-9\n");
        assert_eq!(launch, Some(Launch::Started("http://127.0.0.1:47100/#k=abc_D-9".into())));
        assert_eq!(launch.unwrap().origin(), "http://127.0.0.1:47100");
    }

    #[test]
    fn reads_a_reused_line() {
        let launch =
            parse_launch_line("KivoBot is already running. Open http://127.0.0.1:47460/#k=x");
        assert_eq!(launch, Some(Launch::Reused("http://127.0.0.1:47460/#k=x".into())));
    }

    #[test]
    fn ignores_other_lines() {
        for line in [
            "",
            "KivoBot is stopping (SIGTERM).",
            "KivoBot did not start. Another KivoBot is already running on this data folder.",
            "KivoBot is running. Open ",
            "KivoBot is running. Open https://127.0.0.1:47100/#k=a",
            "KivoBot is running. Open http://example.com:47100/#k=a",
            "KivoBot is running. Open http://127.0.0.1.evil.com:80/#k=a",
            "KivoBot is running. Open http://127.0.0.1/#k=a",
            "KivoBot is running. Open http://127.0.0.1:0/",
            "KivoBot is running. Open http://127.0.0.1:99999/",
            "KivoBot is running. Open http://127.0.0.1:47100/#k=a b",
            "log: KivoBot is running. Open http://127.0.0.1:47100/",
        ] {
            assert_eq!(parse_launch_line(line), None, "{line:?}");
        }
    }

    #[test]
    fn origin_takes_scheme_host_and_port() {
        assert_eq!(origin_of("http://localhost:5/x?y#z").as_deref(), Some("http://localhost:5"));
        assert_eq!(origin_of("http://127.0.0.1:47100").as_deref(), Some("http://127.0.0.1:47100"));
        assert_eq!(origin_of("http://user@127.0.0.1:1/"), None);
    }
}
