//! Which addresses the app hands to the system browser: http, https, and mailto only.

/// The address to open in the default browser, or None when it must not leave the app.
pub fn external_url(raw: &str) -> Option<String> {
    let url = raw.trim();
    if url.is_empty() || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let lower = url.to_ascii_lowercase();
    let rest =
        ["https://", "http://", "mailto:"].iter().find_map(|scheme| lower.strip_prefix(scheme))?;
    (!rest.is_empty()).then(|| url.to_string())
}

/// The address without its query or fragment, for the app's own log. Sign-in links carry
/// one-time values there.
pub fn loggable(url: &str) -> &str {
    let end = url.find(['?', '#']).unwrap_or(url.len());
    &url[..end]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_and_mail_links_leave_the_app() {
        for url in [
            "https://accounts.example.com/sign-in?x=1",
            "http://example.com",
            "HTTPS://Example.com/Path",
            "mailto:someone@example.com",
        ] {
            assert_eq!(external_url(url).as_deref(), Some(url), "{url}");
        }
    }

    #[test]
    fn anything_else_stays() {
        for url in [
            "",
            "about:blank",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "tauri://localhost/index.html",
            "x-apple.systempreferences:com.apple.preference.security",
            "-a Calculator",
            "https://",
            "https://exa mple.com",
            "https://example.com/\nnext",
            "ftp://example.com",
        ] {
            assert_eq!(external_url(url), None, "{url:?}");
        }
    }

    #[test]
    fn the_log_drops_query_and_fragment() {
        assert_eq!(
            loggable("https://a.example/sign-in?state=s3cret#x"),
            "https://a.example/sign-in"
        );
        assert_eq!(loggable("https://a.example/x"), "https://a.example/x");
    }
}
