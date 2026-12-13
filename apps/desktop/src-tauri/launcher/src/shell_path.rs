//! The PATH the daemon gets. An app opened from the Finder or the Dock starts with a short
//! PATH (/usr/bin:/bin:/usr/sbin:/sbin), so the daemon would not find the agent programs.
//! The app asks the user's login shell for its PATH, then adds the usual folders.

use crate::platform::{self, System};
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const MARK: &str = "__KIVOBOT_PATH__";

/// The PATH a login shell sets, or None when the shell fails or takes longer than `timeout`.
pub fn login_shell_path(shell: &Path, timeout: Duration) -> Option<String> {
    let mut child = Command::new(shell)
        .arg("-l")
        .arg("-c")
        .arg(format!("printf '{MARK}%s{MARK}' \"$PATH\""))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < timeout => {
                std::thread::sleep(Duration::from_millis(20))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let mut out = String::new();
    child.stdout.take()?.read_to_string(&mut out).ok()?;
    marked(&out)
}

/// The text between the two marks, so a profile that prints a greeting does not matter.
fn marked(out: &str) -> Option<String> {
    let start = out.find(MARK)? + MARK.len();
    let end = start + out[start..].find(MARK)?;
    let path = &out[start..end];
    (!path.is_empty()).then(|| path.to_string())
}

/// The daemon's PATH: the login shell's, then the app's own, then the usual folders, each
/// folder once, in that order.
pub fn daemon_path(login: Option<&str>, current: Option<&str>, home: Option<&Path>) -> String {
    daemon_path_for(System::current(), login, current, home)
}

/// `daemon_path` for one system: its separator, its absolute folders, and its usual folders
/// (T55; Linux and Windows untested).
pub fn daemon_path_for(
    system: System,
    login: Option<&str>,
    current: Option<&str>,
    home: Option<&Path>,
) -> String {
    let sep = platform::path_separator(system);
    let mut seen = Vec::<String>::new();
    let parts = login
        .into_iter()
        .chain(current)
        .flat_map(|p| p.split(sep))
        .map(str::to_string)
        .chain(platform::usual_dirs(system, home));
    for part in parts {
        if !part.is_empty() && platform::is_absolute_for(system, &part) && !seen.contains(&part) {
            seen.push(part);
        }
    }
    seen.join(&sep.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_the_marked_part_only() {
        let out = format!("Welcome!\n{MARK}/a:/b{MARK}\nbye");
        assert_eq!(marked(&out).as_deref(), Some("/a:/b"));
        assert_eq!(marked("no marks"), None);
        assert_eq!(marked(&format!("{MARK}{MARK}")), None);
        assert_eq!(marked(&format!("{MARK}/a")), None);
    }

    #[test]
    fn merges_in_order_without_repeats() {
        let path = daemon_path_for(
            System::Mac,
            Some("/Users/me/.npm/bin:/opt/homebrew/bin:/usr/bin"),
            Some("/usr/bin:/bin:relative:"),
            Some(Path::new("/Users/me")),
        );
        assert_eq!(
            path,
            "/Users/me/.npm/bin:/opt/homebrew/bin:/usr/bin:/bin:/Users/me/.bun/bin:\
             /Users/me/.local/bin:/usr/local/bin:/usr/sbin:/sbin"
        );
    }

    #[test]
    fn works_with_nothing_known() {
        assert_eq!(
            daemon_path_for(System::Mac, None, None, None),
            "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        );
        if cfg!(target_os = "macos") {
            assert_eq!(
                daemon_path(None, None, None),
                daemon_path_for(System::Mac, None, None, None)
            );
        }
    }

    #[test]
    fn linux_has_no_homebrew_and_adds_snap() {
        assert_eq!(
            daemon_path_for(System::Linux, Some("/home/me/bin:/usr/bin"), None, None),
            "/home/me/bin:/usr/bin:/usr/local/bin:/bin:/usr/sbin:/sbin:/snap/bin"
        );
    }

    #[test]
    fn windows_splits_on_semicolons_and_keeps_drive_paths() {
        assert_eq!(
            daemon_path_for(
                System::Windows,
                None,
                Some("C:\\Windows\\system32;relative;C:\\Windows\\system32;D:\\tools"),
                Some(Path::new("C:\\Users\\me")),
            ),
            "C:\\Windows\\system32;D:\\tools;C:\\Users\\me\\.bun\\bin;\
             C:\\Users\\me\\AppData\\Roaming\\npm;C:\\Users\\me\\.local\\bin;\
             C:\\Users\\me\\scoop\\shims"
        );
    }

    #[cfg(unix)]
    #[test]
    fn asks_a_real_shell() {
        let path = login_shell_path(Path::new("/bin/sh"), Duration::from_secs(5));
        assert!(path.is_some_and(|p| p.contains('/')));
    }

    #[cfg(unix)]
    #[test]
    fn gives_up_on_a_missing_shell() {
        assert_eq!(login_shell_path(Path::new("/nonexistent/shell"), Duration::from_secs(1)), None);
    }
}
