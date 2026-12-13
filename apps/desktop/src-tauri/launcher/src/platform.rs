//! What differs between macOS, Linux and Windows in the launcher (M3, T55). Only macOS is
//! built and tested. The Linux and Windows branches are written from the systems'
//! documentation and have never been compiled for those systems (docs/platforms.md).
//!
//! The choices that are plain data take a `System`, so the tests check every branch on this
//! Mac. The calls into the system (signals, process groups) are picked at compile time.

use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum System {
    Mac,
    Linux,
    Windows,
}

impl System {
    /// The system this program was built for. Any Unix that is not macOS takes Linux's
    /// branches.
    pub const fn current() -> System {
        if cfg!(target_os = "macos") {
            System::Mac
        } else if cfg!(windows) {
            System::Windows
        } else {
            System::Linux
        }
    }
}

/// The compiled daemon's file name next to the app's executable.
pub const fn bundled_daemon_name(system: System) -> &'static str {
    match system {
        System::Windows => "kivobotd.exe",
        _ => "kivobotd",
    }
}

/// The names `bun` has on PATH.
pub fn bun_names(system: System) -> &'static [&'static str] {
    match system {
        System::Windows => &["bun.exe"],
        _ => &["bun"],
    }
}

/// The variable that names the home folder.
pub fn home_var(system: System) -> &'static str {
    match system {
        System::Windows => "USERPROFILE",
        _ => "HOME",
    }
}

/// True when the PATH comes from the login shell. Windows has none.
pub fn asks_login_shell(system: System) -> bool {
    system != System::Windows
}

/// The shell to ask when SHELL is not set.
pub fn default_shell(system: System) -> &'static str {
    match system {
        System::Mac => "/bin/zsh",
        _ => "/bin/sh",
    }
}

/// The PATH separator.
pub fn path_separator(system: System) -> char {
    match system {
        System::Windows => ';',
        _ => ':',
    }
}

/// True for an absolute folder in that system's form: `/x` on Unix, `C:\x` or `\\server\x`
/// on Windows. Relative folders on PATH are dropped.
pub fn is_absolute_for(system: System, dir: &str) -> bool {
    match system {
        System::Windows => {
            let bytes = dir.as_bytes();
            dir.starts_with("\\\\")
                || (bytes.len() >= 3
                    && bytes[0].is_ascii_alphabetic()
                    && bytes[1] == b':'
                    && (bytes[2] == b'\\' || bytes[2] == b'/'))
        }
        _ => dir.starts_with('/'),
    }
}

/// The folders added after the PATH, in order. On macOS the same as before T55.
pub fn usual_dirs(system: System, home: Option<&Path>) -> Vec<String> {
    let mut out = Vec::new();
    let home_dirs: &[&str] = match system {
        System::Windows => &[".bun\\bin", "AppData\\Roaming\\npm", ".local\\bin", "scoop\\shims"],
        _ => &[".bun/bin", ".local/bin"],
    };
    if let Some(home) = home {
        for dir in home_dirs {
            out.push(join_for(system, home, dir));
        }
    }
    let fixed: &[&str] = match system {
        System::Mac => {
            &["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        }
        System::Linux => &["/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin", "/snap/bin"],
        System::Windows => &[],
    };
    out.extend(fixed.iter().map(|dir| dir.to_string()));
    out
}

fn join_for(system: System, home: &Path, dir: &str) -> String {
    let home = home.display().to_string();
    let sep = if system == System::Windows { '\\' } else { '/' };
    format!("{}{sep}{dir}", home.trim_end_matches(sep))
}

/// The Windows folder: `%SystemRoot%` when it is a full path with a drive, else `C:\Windows`.
pub fn windows_root(system_root: Option<&str>) -> String {
    match system_root {
        Some(root) if is_absolute_for(System::Windows, root) && !root.starts_with("\\\\") => {
            root.trim_end_matches(['\\', '/']).to_string()
        }
        _ => "C:\\Windows".to_string(),
    }
}

/// The full path of a program in the Windows folder's System32. A bare name such as
/// `taskkill.exe` is looked up in the app's own folder, the working folder and the PATH, so
/// a file of that name planted there would run instead.
pub fn windows_system_program(name: &str, system_root: Option<&str>) -> PathBuf {
    PathBuf::from(format!("{}\\System32\\{name}", windows_root(system_root)))
}

/// `%SystemRoot%` as this process has it.
fn system_root_var() -> Option<String> {
    std::env::var("SystemRoot").ok()
}

/// The program and arguments that open a web address in the default browser. rundll32 on
/// Windows reads no shell characters, unlike `cmd /c start`.
pub fn open_command(system: System, url: &str) -> (PathBuf, Vec<String>) {
    open_command_in(system, url, system_root_var().as_deref())
}

/// `open_command` with `%SystemRoot%` passed in, for the tests.
pub fn open_command_in(
    system: System,
    url: &str,
    system_root: Option<&str>,
) -> (PathBuf, Vec<String>) {
    match system {
        System::Mac => (PathBuf::from("/usr/bin/open"), vec![url.to_string()]),
        System::Windows => (
            windows_system_program("rundll32.exe", system_root),
            vec!["url.dll,FileProtocolHandler".to_string(), url.to_string()],
        ),
        System::Linux => (PathBuf::from("xdg-open"), vec![url.to_string()]),
    }
}

/// True when closing the window only hides it. A Mac app comes back from the Dock; Windows
/// and Linux have no such way back, so there closing the window quits.
pub fn close_hides_window(system: System) -> bool {
    system == System::Mac
}

// ---------- calls into the system ----------

/// Makes the child the head of its own process group (Unix) or console group (Windows).
pub fn new_process_group(command: &mut Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW);
    }
}

/// Asks the process to stop. Unix: SIGTERM to the pid. Windows has no polite stop for a
/// console program: `taskkill /T /F` ends it and its tree.
pub fn terminate(pid: u32) {
    #[cfg(unix)]
    unsafe {
        libc::kill(pid as libc::pid_t, libc::SIGTERM);
    }
    #[cfg(windows)]
    taskkill(pid);
}

/// SIGTERM to the process group `pgid`. Windows: the tree below it.
pub fn terminate_group(pgid: u32) {
    #[cfg(unix)]
    signal_group(pgid, libc::SIGTERM);
    #[cfg(windows)]
    taskkill(pgid);
}

/// SIGKILL to the process group `pgid`. Windows: the tree below it.
pub fn kill_group(pgid: u32) {
    #[cfg(unix)]
    signal_group(pgid, libc::SIGKILL);
    #[cfg(windows)]
    taskkill(pgid);
}

#[cfg(unix)]
fn signal_group(pgid: u32, signal: libc::c_int) {
    if pgid > 1 {
        unsafe { libc::kill(-(pgid as libc::pid_t), signal) };
    }
}

#[cfg(windows)]
fn taskkill(pid: u32) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let _ = Command::new(windows_system_program("taskkill.exe", system_root_var().as_deref()))
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .creation_flags(CREATE_NO_WINDOW)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
}

/// True while a process with this pid exists.
pub fn pid_alive(pid: u32) -> bool {
    #[cfg(unix)]
    {
        let rc = unsafe { libc::kill(pid as libc::pid_t, 0) };
        rc == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        Command::new(windows_system_program("tasklist.exe", system_root_var().as_deref()))
            .args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map(|out| String::from_utf8_lossy(&out.stdout).contains(&format!("\"{pid}\"")))
            .unwrap_or(false)
    }
}

/// True for a file this user may run. Windows has no run bit: a file with a program ending.
pub fn is_executable(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(path)
            .map(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    }
    #[cfg(windows)]
    {
        let program = path
            .extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| ["exe", "cmd", "bat", "com"].contains(&ext.to_ascii_lowercase().as_str()))
            .unwrap_or(false);
        program && path.is_file()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn this_mac_is_a_mac() {
        if cfg!(target_os = "macos") {
            assert_eq!(System::current(), System::Mac);
        }
    }

    #[test]
    fn names_per_system() {
        assert_eq!(bundled_daemon_name(System::Mac), "kivobotd");
        assert_eq!(bundled_daemon_name(System::Linux), "kivobotd");
        assert_eq!(bundled_daemon_name(System::Windows), "kivobotd.exe");
        assert_eq!(bun_names(System::Windows), &["bun.exe"]);
        assert_eq!(home_var(System::Windows), "USERPROFILE");
        assert_eq!(home_var(System::Linux), "HOME");
        assert!(!asks_login_shell(System::Windows));
        assert!(asks_login_shell(System::Linux));
        assert_eq!(default_shell(System::Mac), "/bin/zsh");
        assert_eq!(default_shell(System::Linux), "/bin/sh");
        assert_eq!(path_separator(System::Windows), ';');
    }

    #[test]
    fn absolute_folders_per_system() {
        assert!(is_absolute_for(System::Linux, "/usr/bin"));
        assert!(!is_absolute_for(System::Linux, "bin"));
        assert!(is_absolute_for(System::Windows, "C:\\Windows"));
        assert!(is_absolute_for(System::Windows, "d:/tools"));
        assert!(is_absolute_for(System::Windows, "\\\\server\\share"));
        assert!(!is_absolute_for(System::Windows, "/usr/bin"));
        assert!(!is_absolute_for(System::Windows, "tools"));
    }

    #[test]
    fn usual_folders_per_system() {
        assert_eq!(
            usual_dirs(System::Mac, Some(Path::new("/Users/me"))),
            [
                "/Users/me/.bun/bin",
                "/Users/me/.local/bin",
                "/opt/homebrew/bin",
                "/usr/local/bin",
                "/usr/bin",
                "/bin",
                "/usr/sbin",
                "/sbin"
            ]
        );
        assert_eq!(
            usual_dirs(System::Linux, Some(Path::new("/home/me"))),
            [
                "/home/me/.bun/bin",
                "/home/me/.local/bin",
                "/usr/local/bin",
                "/usr/bin",
                "/bin",
                "/usr/sbin",
                "/sbin",
                "/snap/bin"
            ]
        );
        assert_eq!(
            usual_dirs(System::Windows, Some(Path::new("C:\\Users\\me"))),
            [
                "C:\\Users\\me\\.bun\\bin",
                "C:\\Users\\me\\AppData\\Roaming\\npm",
                "C:\\Users\\me\\.local\\bin",
                "C:\\Users\\me\\scoop\\shims"
            ]
        );
        assert!(usual_dirs(System::Windows, None).is_empty());
    }

    #[test]
    fn opens_links_per_system() {
        let url = "https://example.com/?a=1&b=2";
        assert_eq!(
            open_command(System::Mac, url),
            (PathBuf::from("/usr/bin/open"), vec![url.into()])
        );
        assert_eq!(open_command(System::Linux, url), (PathBuf::from("xdg-open"), vec![url.into()]));
        assert_eq!(
            open_command_in(System::Windows, url, None),
            (
                PathBuf::from("C:\\Windows\\System32\\rundll32.exe"),
                vec!["url.dll,FileProtocolHandler".to_string(), url.to_string()]
            )
        );
        assert_eq!(
            open_command_in(System::Windows, url, Some("D:\\WinNT")).0,
            PathBuf::from("D:\\WinNT\\System32\\rundll32.exe")
        );
    }

    #[test]
    fn windows_programs_have_full_paths() {
        assert_eq!(windows_root(Some("D:\\WinNT")), "D:\\WinNT");
        assert_eq!(windows_root(Some("D:\\WinNT\\")), "D:\\WinNT");
        // Not set, empty, or not a full path with a drive: C:\Windows.
        assert_eq!(windows_root(None), "C:\\Windows");
        assert_eq!(windows_root(Some("")), "C:\\Windows");
        assert_eq!(windows_root(Some("Windows")), "C:\\Windows");
        assert_eq!(windows_root(Some("\\\\server\\share")), "C:\\Windows");
        for name in ["taskkill.exe", "tasklist.exe", "rundll32.exe"] {
            assert_eq!(
                windows_system_program(name, Some("D:\\WinNT")),
                PathBuf::from(format!("D:\\WinNT\\System32\\{name}"))
            );
            assert_eq!(
                windows_system_program(name, None),
                PathBuf::from(format!("C:\\Windows\\System32\\{name}"))
            );
        }
    }

    #[test]
    fn only_the_mac_hides_on_close() {
        assert!(close_hides_window(System::Mac));
        assert!(!close_hides_window(System::Linux));
        assert!(!close_hides_window(System::Windows));
    }
}
