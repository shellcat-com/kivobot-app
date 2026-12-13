//! The parts of auto-update and start at login (T57) that need no window: which update
//! addresses the app may use, where the app bundle is, whether macOS runs it from a
//! translocated copy, how the app relaunches after an update, and when the next automatic
//! check is due.

use std::path::{Path, PathBuf};
use std::time::Duration;

/// The argument the start-at-login LaunchAgent passes. The app then opens hidden, with the
/// daemon running.
pub const LOGIN_ARG: &str = "--kivobot-login";

/// With this argument the app prints its identifier and updater config as JSON and exits.
/// `update:feed` reads it before it signs an app.
pub const CONFIG_ARG: &str = "--kivobot-updater-config";

/// The first automatic check waits this long after the app opens, so it never slows the start.
pub const FIRST_CHECK_AFTER: Duration = Duration::from_secs(60);
/// Automatic checks after the first one.
pub const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);

/// The real app's identifier. Every other identifier is a test build.
pub const REAL_IDENTIFIER: &str = "app.kivobot.desktop";

/// True for a build with a test identifier. Only such a build obeys the settings for tests
/// (KIVOBOT_UPDATE_SELFTEST, KIVOBOT_UPDATE_LOG, KIVOBOT_LOGIN_SELFTEST) and passes variables
/// on when it relaunches. The real app ignores them all.
pub fn test_build(identifier: &str) -> bool {
    identifier != REAL_IDENTIFIER
}

/// A setting for tests: its value in a test build, nothing in the real app.
pub fn test_setting(identifier: &str, value: Option<String>) -> Option<String> {
    value.filter(|_| test_build(identifier))
}

/// Settings for tests that a test build keeps when it relaunches itself after an update.
/// macOS opens the new app through LaunchServices, which passes no variables of its own, so a
/// test run would otherwise come back on the real data folder. Nothing else is passed, and
/// the real app passes nothing at all.
pub const RELAUNCH_ENV: &[&str] = &[
    "KIVOBOT_DATA_DIR",
    "KIVOBOT_WORKSPACE_DIR",
    "KIVOBOT_PORT",
    "KIVOBOT_DEV",
    "KIVOBOT_ENGINES",
    "KIVOBOT_DESKTOP_THEME",
    "KIVOBOT_DESKTOP_OPEN_DRY_RUN",
    "KIVOBOT_UPDATE_SELFTEST",
    "KIVOBOT_UPDATE_LOG",
];

/// True for an address the updater may fetch: https anywhere, or plain http to this Mac only
/// (the local test feed). Anything else is refused before a request is made.
pub fn transport_allowed(scheme: &str, host: Option<&str>) -> bool {
    match scheme {
        "https" => host.is_some_and(|h| !h.is_empty()),
        "http" => matches!(host, Some("127.0.0.1" | "localhost" | "[::1]" | "::1")),
        _ => false,
    }
}

/// The `.app` folder that holds this executable (`…/KivoBot.app/Contents/MacOS/kivobot`).
/// None when the program does not run from an app bundle (a development binary).
pub fn bundle_of(exe: &Path) -> Option<PathBuf> {
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    let bundle = contents.parent()?;
    let named = |p: &Path, name: &str| p.file_name().is_some_and(|n| n == name);
    let is_app = bundle.extension().is_some_and(|e| e == "app");
    (named(macos, "MacOS") && named(contents, "Contents") && is_app).then(|| bundle.to_path_buf())
}

/// True when macOS runs the app from a random read-only copy. It does this for an app opened
/// straight from Downloads or a disk image. Such a copy can neither update itself nor start
/// at login, because its path changes every time.
pub fn translocated(path: &Path) -> bool {
    path.to_string_lossy().contains("/AppTranslocation/")
}

/// The LaunchAgent file writes the app's path into XML as it is. A path with XML's special
/// characters would break that file, so such a path is refused.
pub fn plist_safe(path: &Path) -> bool {
    let text = path.to_string_lossy();
    !text.contains(['<', '>', '&', '"', '\'']) && path.is_absolute()
}

/// True for a folder macOS or a program may empty at any time: the per-user temp folders and
/// /tmp. An app there is a copy someone unpacked for a moment, not an install.
pub fn temporary(path: &Path) -> bool {
    const ROOTS: &[&str] = &["/private/var/folders", "/var/folders", "/private/tmp", "/tmp"];
    ROOTS.iter().any(|root| path.starts_with(root))
}

/// The program the start-at-login LaunchAgent runs: the first string of ProgramArguments in
/// the file's text. None when the file has no such list.
pub fn agent_program(plist: &str) -> Option<String> {
    let list = plist.split_once("<key>ProgramArguments</key>")?.1;
    let list = list.split_once("</array>")?.0;
    let first = list.split_once("<string>")?.1.split_once("</string>")?.0;
    let text = first
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&");
    Some(text)
}

/// What the app does about the LaunchAgent when it opens.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum AgentFix {
    /// There is no LaunchAgent, or it runs this app, or this is not an app bundle.
    Keep,
    /// It runs another path (the app was moved, or the file was changed): write it again.
    Rewrite,
    /// It runs a path where nothing is, and this app runs from a translocated or temporary
    /// copy whose own path will not last, so there is no good path to write.
    Remove,
}

/// Compares the LaunchAgent's program with this app's executable (its real path). A
/// LaunchAgent that runs a path the app has left would start whatever sits there at login.
/// `program_there` says whether the LaunchAgent's program still exists. A translocated or
/// temporary copy leaves the login item of an installed copy alone (the smoke test and a
/// fresh download both run such copies next to an install).
pub fn agent_fix(program: Option<&str>, exe: &Path, program_there: bool) -> AgentFix {
    let Some(program) = program else { return AgentFix::Keep };
    let Some(bundle) = bundle_of(exe) else { return AgentFix::Keep };
    let lasting = !translocated(&bundle) && !temporary(&bundle) && plist_safe(exe);
    if Path::new(program) == exe {
        AgentFix::Keep
    } else if lasting {
        AgentFix::Rewrite
    } else if program_there && !temporary(Path::new(program)) && !translocated(Path::new(program)) {
        AgentFix::Keep
    } else {
        AgentFix::Remove
    }
}

/// The arguments for `/usr/bin/open` that start the updated app as a new process. A test
/// build passes the variables from `env` that are in RELAUNCH_ENV; the real app passes none.
/// The app's own arguments follow.
pub fn relaunch_args<I>(bundle: &Path, identifier: &str, env: I, args: &[String]) -> Vec<String>
where
    I: IntoIterator<Item = (String, String)>,
{
    let mut out = vec!["-n".to_string()];
    let test = test_build(identifier);
    let mut kept: Vec<(String, String)> =
        env.into_iter().filter(|(k, _)| test && RELAUNCH_ENV.contains(&k.as_str())).collect();
    kept.sort();
    for (key, value) in kept {
        out.push("--env".into());
        out.push(format!("{key}={value}"));
    }
    out.push(bundle.display().to_string());
    if !args.is_empty() {
        out.push("--args".into());
        out.extend(args.iter().cloned());
    }
    out
}

/// How long until the next automatic check, given how long the app has been open and when
/// the last check finished (both as time since the app opened).
pub fn next_check_in(open_for: Duration, last_check: Option<Duration>) -> Duration {
    let due = match last_check {
        None => FIRST_CHECK_AFTER,
        Some(last) => last + CHECK_EVERY,
    };
    due.saturating_sub(open_for)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn https_anywhere_and_http_only_to_this_mac() {
        assert!(transport_allowed("https", Some("releases.example.com")));
        assert!(transport_allowed("http", Some("127.0.0.1")));
        assert!(transport_allowed("http", Some("localhost")));
        assert!(transport_allowed("http", Some("[::1]")));
        assert!(!transport_allowed("http", Some("192.168.1.10")));
        assert!(!transport_allowed("http", Some("example.com")));
        assert!(!transport_allowed("http", Some("127.0.0.1.example.com")));
        assert!(!transport_allowed("file", None));
        assert!(!transport_allowed("ftp", Some("127.0.0.1")));
        assert!(!transport_allowed("https", None));
    }

    #[test]
    fn finds_the_app_bundle_of_its_executable() {
        let exe = Path::new("/Applications/KivoBot.app/Contents/MacOS/kivobot");
        assert_eq!(bundle_of(exe), Some(PathBuf::from("/Applications/KivoBot.app")));
        assert_eq!(bundle_of(Path::new("/repo/target/release/kivobot")), None);
        assert_eq!(bundle_of(Path::new("/x/KivoBot/Contents/MacOS/kivobot")), None);
    }

    #[test]
    fn a_translocated_copy_is_seen() {
        let path = Path::new("/private/var/folders/x/AppTranslocation/ABC/d/KivoBot.app");
        assert!(translocated(path));
        assert!(!translocated(Path::new("/Applications/KivoBot.app")));
    }

    #[test]
    fn plist_safe_refuses_xml_characters_and_relative_paths() {
        assert!(plist_safe(Path::new("/Applications/KivoBot.app/Contents/MacOS/kivobot")));
        assert!(!plist_safe(Path::new("/Users/a&b/KivoBot.app/Contents/MacOS/kivobot")));
        assert!(!plist_safe(Path::new("/tmp/<x>/kivobot")));
        assert!(!plist_safe(Path::new("KivoBot.app/Contents/MacOS/kivobot")));
    }

    #[test]
    fn relaunch_keeps_only_the_listed_variables_and_the_arguments() {
        let env = vec![
            ("KIVOBOT_PORT".to_string(), "47671".to_string()),
            ("HOME".to_string(), "/Users/x".to_string()),
            ("KIVOBOT_DATA_DIR".to_string(), "/tmp/data".to_string()),
            ("DYLD_INSERT_LIBRARIES".to_string(), "/tmp/evil.dylib".to_string()),
            ("KIVOBOT_RESOURCES_DIR".to_string(), "/tmp/res".to_string()),
        ];
        let args = relaunch_args(
            Path::new("/Applications/KivoBot.app"),
            "app.kivobot.desktop.t57test",
            env.clone(),
            &[LOGIN_ARG.to_string()],
        );
        // The real app passes no variable on, whatever it was started with.
        let real = relaunch_args(
            Path::new("/Applications/KivoBot.app"),
            REAL_IDENTIFIER,
            env,
            &[LOGIN_ARG.to_string()],
        );
        assert_eq!(real, vec!["-n", "/Applications/KivoBot.app", "--args", LOGIN_ARG]);
        let all = RELAUNCH_ENV.iter().map(|k| (k.to_string(), "1".to_string()));
        let real_all = relaunch_args(Path::new("/A.app"), REAL_IDENTIFIER, all, &[]);
        assert_eq!(real_all, vec!["-n", "/A.app"]);
        assert_eq!(
            args,
            vec![
                "-n",
                "--env",
                "KIVOBOT_DATA_DIR=/tmp/data",
                "--env",
                "KIVOBOT_PORT=47671",
                "/Applications/KivoBot.app",
                "--args",
                LOGIN_ARG,
            ]
        );
        let bare = relaunch_args(Path::new("/A.app"), "a.test", Vec::new(), &[]);
        assert_eq!(bare, vec!["-n", "/A.app"]);
    }

    #[test]
    fn only_a_test_build_obeys_the_settings_for_tests() {
        assert!(!test_build(REAL_IDENTIFIER));
        assert!(test_build("app.kivobot.desktop.t57test"));
        assert_eq!(test_setting(REAL_IDENTIFIER, Some("1".into())), None);
        assert_eq!(test_setting(REAL_IDENTIFIER, Some("/tmp/update.log".into())), None);
        assert_eq!(test_setting("app.kivobot.desktop.t57test", Some("1".into())), Some("1".into()));
        assert_eq!(test_setting("app.kivobot.desktop.t57test", None), None);
    }

    #[test]
    fn a_temporary_folder_is_seen() {
        assert!(temporary(Path::new("/private/var/folders/ab/T/x/KivoBot.app")));
        assert!(temporary(Path::new("/var/folders/ab/T/x/KivoBot.app")));
        assert!(temporary(Path::new("/tmp/KivoBot.app")));
        assert!(temporary(Path::new("/private/tmp/x/KivoBot.app")));
        assert!(!temporary(Path::new("/Applications/KivoBot.app")));
        assert!(!temporary(Path::new("/Users/x/tmp/KivoBot.app")));
        assert!(!temporary(Path::new("/tmpfiles/KivoBot.app")));
    }

    const AGENT: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>app.kivobot.desktop</string>
  <key>ProgramArguments</key>
  <array><string>/Applications/KivoBot.app/Contents/MacOS/kivobot</string><string>--kivobot-login</string></array>
  <key>RunAtLoad</key><true/>
</dict></plist>"#;

    #[test]
    fn reads_the_program_of_a_launch_agent() {
        assert_eq!(
            agent_program(AGENT).as_deref(),
            Some("/Applications/KivoBot.app/Contents/MacOS/kivobot")
        );
        assert_eq!(agent_program("<plist><dict></dict></plist>"), None);
        assert_eq!(agent_program("<key>ProgramArguments</key><array></array>"), None);
        let escaped = "<key>ProgramArguments</key><array><string>/a &amp; b/k</string></array>";
        assert_eq!(agent_program(escaped).as_deref(), Some("/a & b/k"));
    }

    #[test]
    fn a_launch_agent_for_another_path_is_rewritten_or_removed() {
        let here = Path::new("/Applications/KivoBot.app/Contents/MacOS/kivobot");
        let same = agent_program(AGENT);
        let same = same.as_deref();
        assert_eq!(agent_fix(None, here, false), AgentFix::Keep);
        assert_eq!(agent_fix(same, here, true), AgentFix::Keep);
        // The app was moved: the old path is written over, whether or not something is there.
        let old = Some("/Users/x/Downloads/KivoBot.app/Contents/MacOS/kivobot");
        assert_eq!(agent_fix(old, here, false), AgentFix::Rewrite);
        assert_eq!(agent_fix(old, here, true), AgentFix::Rewrite);
        // A translocated or temporary copy removes a LaunchAgent whose program is gone, or
        // is itself in a temporary folder, and leaves an installed copy's alone.
        let moved = Path::new(
            "/private/var/folders/a/AppTranslocation/B/d/KivoBot.app/Contents/MacOS/kivobot",
        );
        let temp = Path::new("/private/var/folders/a/T/x/KivoBot.app/Contents/MacOS/kivobot");
        assert_eq!(agent_fix(same, moved, false), AgentFix::Remove);
        assert_eq!(agent_fix(same, temp, false), AgentFix::Remove);
        assert_eq!(agent_fix(same, moved, true), AgentFix::Keep);
        assert_eq!(agent_fix(same, temp, true), AgentFix::Keep);
        let other_temp = Some("/private/var/folders/a/T/y/KivoBot.app/Contents/MacOS/kivobot");
        assert_eq!(agent_fix(other_temp, temp, true), AgentFix::Remove);
        // A development binary is not an install and never touches the file.
        let dev = Path::new("/repo/target/debug/kivobot");
        assert_eq!(agent_fix(same, dev, true), AgentFix::Keep);
    }

    #[test]
    fn the_first_check_waits_a_minute_then_every_six_hours() {
        assert_eq!(next_check_in(Duration::ZERO, None), FIRST_CHECK_AFTER);
        assert_eq!(next_check_in(Duration::from_secs(90), None), Duration::ZERO);
        let last = Duration::from_secs(100);
        assert_eq!(next_check_in(last, Some(last)), CHECK_EVERY);
        assert_eq!(next_check_in(last + CHECK_EVERY, Some(last)), Duration::ZERO);
    }
}
