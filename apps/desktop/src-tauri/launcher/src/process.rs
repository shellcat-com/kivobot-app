//! Starting and stopping kivobotd. The app runs `bun run apps/daemon/src/main.ts --reuse` from
//! the repository, or the self-contained app's compiled daemon with `--reuse` (T53), in its own
//! process group, reads the launch line, and on quit stops only a daemon it started: SIGTERM
//! to the pid, then SIGKILL to the group after the grace time. On Windows both steps are
//! `taskkill /T /F` (T55, untested; see platform.rs).

use crate::launch_line::{parse_launch_line, Launch};
use crate::lookup::DAEMON_ENTRY;
use crate::platform;
use std::collections::VecDeque;
use std::ffi::{OsStr, OsString};
use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// How many lines of the daemon's error output to keep for the error page.
const TAIL_LINES: usize = 20;

/// Which daemon to run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DaemonProgram {
    /// From the repository: `bun run apps/daemon/src/main.ts`, in the repository folder.
    Repo { bun: PathBuf, repo: PathBuf },
    /// The self-contained app's compiled daemon (T53), run in `cwd` (the home folder).
    Bundled { exe: PathBuf, cwd: PathBuf },
}

/// Variables the compiled daemon never gets from the app's environment. BUN_BE_BUN and
/// BUN_OPTIONS would make a compiled Bun program act as the `bun` command; BUN_INSTALL and
/// NODE_OPTIONS change what it loads; the two KIVOBOT ones name other folders for its files
/// (the daemon ignores them too). Every DYLD_ variable goes as well: see `stripped_for_bundled`.
pub const BUNDLED_ENV_REMOVED: [&str; 6] = [
    "BUN_BE_BUN",
    "BUN_OPTIONS",
    "BUN_INSTALL",
    "NODE_OPTIONS",
    "KIVOBOT_RESOURCES_DIR",
    "KIVOBOT_WEB_DIR",
];

/// True for a variable the compiled daemon must not get: one of `BUNDLED_ENV_REMOVED`, or any
/// DYLD_ variable (DYLD_INSERT_LIBRARIES and the like load other code into a program that has
/// no hardened runtime).
pub fn stripped_for_bundled(name: &OsStr) -> bool {
    let name = name.to_string_lossy();
    name.starts_with("DYLD_") || BUNDLED_ENV_REMOVED.contains(&name.as_ref())
}

pub struct DaemonCommand {
    pub program: DaemonProgram,
    /// Set on top of the app's own environment.
    pub env: Vec<(String, String)>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum WaitError {
    /// The process ended before it printed a launch line. Holds its last error lines.
    Exited { code: Option<i32>, tail: Vec<String> },
    /// No launch line in time. The process was stopped.
    Timeout,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StopOutcome {
    /// It had already ended.
    AlreadyGone,
    /// It ended after SIGTERM.
    Terminated,
    /// It ignored SIGTERM for the grace time and its group got SIGKILL.
    Killed,
}

/// A daemon process this app spawned.
pub struct DaemonProcess {
    child: Child,
    tail: Arc<Mutex<VecDeque<String>>>,
}

impl DaemonProcess {
    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    /// True while the process has not ended.
    pub fn is_running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    /// Its last lines of output, for an error page.
    pub fn tail(&self) -> Vec<String> {
        self.tail.lock().map(|t| t.iter().cloned().collect()).unwrap_or_default()
    }

    /// Waits up to `limit` for the process to end by itself. True when it ended.
    pub fn wait_exit(&mut self, limit: Duration) -> bool {
        let started = Instant::now();
        while self.is_running() {
            if started.elapsed() >= limit {
                return false;
            }
            thread::sleep(Duration::from_millis(25));
        }
        true
    }

    /// SIGTERM to the pid; after `grace`, SIGKILL to its process group. Then anything left in
    /// the group (a stray engine) gets SIGTERM.
    /// The group is the daemon's pid: it was spawned as the head of a new group.
    pub fn stop(mut self, grace: Duration) -> StopOutcome {
        let pid = self.pid();
        if !self.is_running() {
            platform::terminate_group(pid);
            return StopOutcome::AlreadyGone;
        }
        platform::terminate(pid);
        if self.wait_exit(grace) {
            platform::terminate_group(pid);
            return StopOutcome::Terminated;
        }
        platform::kill_group(pid);
        let _ = self.child.wait();
        StopOutcome::Killed
    }
}

/// Waits for the launch line of a spawned daemon.
pub struct LineWaiter {
    lines: mpsc::Receiver<Option<Launch>>,
    tail: Arc<Mutex<VecDeque<String>>>,
}

impl LineWaiter {
    /// The launch line, or why there is none. On `Exited`, call `DaemonProcess::wait_exit`
    /// to reap the process and read its code.
    pub fn wait(self, timeout: Duration) -> Result<Launch, WaitError> {
        match self.lines.recv_timeout(timeout) {
            Ok(Some(launch)) => Ok(launch),
            Ok(None) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                // Give the error reader a moment to take the last lines.
                thread::sleep(Duration::from_millis(100));
                Err(WaitError::Exited { code: None, tail: self.tail() })
            }
            Err(mpsc::RecvTimeoutError::Timeout) => Err(WaitError::Timeout),
        }
    }

    pub fn tail(&self) -> Vec<String> {
        self.tail.lock().map(|t| t.iter().cloned().collect()).unwrap_or_default()
    }
}

/// The daemon's program, arguments, folder, and environment. `inherited` holds the names of
/// the app's own variables: the compiled daemon loses the ones in `stripped_for_bundled`,
/// whether the app got them or `cmd.env` set them.
fn daemon_command(cmd: &DaemonCommand, inherited: impl Iterator<Item = OsString>) -> Command {
    let mut command = match &cmd.program {
        DaemonProgram::Repo { bun, repo } => {
            let mut command = Command::new(bun);
            command.arg("run").arg(DAEMON_ENTRY).current_dir(repo);
            command
        }
        DaemonProgram::Bundled { exe, cwd } => {
            let mut command = Command::new(exe);
            command.current_dir(cwd);
            command
        }
    };
    command.arg("--reuse").envs(cmd.env.iter().map(|(k, v)| (k, v)));
    if matches!(cmd.program, DaemonProgram::Bundled { .. }) {
        let set = cmd.env.iter().map(|(name, _)| OsString::from(name));
        for name in inherited.chain(set).filter(|name| stripped_for_bundled(name)) {
            command.env_remove(name);
        }
    }
    command
}

/// Spawns the daemon. The process is returned at once, so the app can stop it even while
/// it is still starting.
pub fn spawn_daemon(cmd: &DaemonCommand) -> std::io::Result<(DaemonProcess, LineWaiter)> {
    let mut command = daemon_command(cmd, std::env::vars_os().map(|(name, _)| name));
    platform::new_process_group(&mut command);
    let mut child = command
        .env("KIVOBOT_OPEN", "0")
        // The daemon stops itself if the app ends without Quit (a signal, a crash): T46. It
        // compares its parent with this pid from its first line, so an app that dies while
        // the daemon starts is noticed too.
        .env("KIVOBOT_EXIT_WITH_PARENT", "1")
        .env("KIVOBOT_PARENT_PID", std::process::id().to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;

    let tail = Arc::new(Mutex::new(VecDeque::with_capacity(TAIL_LINES)));
    let (tx, rx) = mpsc::channel();

    let stdout = child.stdout.take();
    let out_tail = Arc::clone(&tail);
    thread::spawn(move || {
        let Some(stdout) = stdout else {
            let _ = tx.send(None);
            return;
        };
        let mut sent = false;
        // Keep reading after the launch line, so the daemon never blocks on a full pipe.
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            if !sent {
                if let Some(launch) = parse_launch_line(&line) {
                    sent = true;
                    let _ = tx.send(Some(launch));
                    continue;
                }
            }
            push_tail(&out_tail, line);
        }
        if !sent {
            let _ = tx.send(None);
        }
    });

    let stderr = child.stderr.take();
    let err_tail = Arc::clone(&tail);
    thread::spawn(move || {
        let Some(mut stderr) = stderr else { return };
        let mut reader = BufReader::new(&mut stderr);
        let mut line = String::new();
        while matches!(reader.read_line(&mut line), Ok(n) if n > 0) {
            push_tail(&err_tail, line.trim_end().to_string());
            line.clear();
        }
        let mut rest = Vec::new();
        let _ = stderr.read_to_end(&mut rest);
    });

    Ok((DaemonProcess { child, tail: Arc::clone(&tail) }, LineWaiter { lines: rx, tail }))
}

fn push_tail(tail: &Mutex<VecDeque<String>>, line: String) {
    if line.trim().is_empty() {
        return;
    }
    if let Ok(mut tail) = tail.lock() {
        if tail.len() == TAIL_LINES {
            tail.pop_front();
        }
        tail.push_back(line);
    }
}

/// True while a process with this pid exists.
pub fn pid_alive(pid: u32) -> bool {
    platform::pid_alive(pid)
}

// The tests run shell scripts as fake daemons, so they run on Unix only.
#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::lookup::tests::{scratch, write_exe};
    use std::fs;

    /// A repository with the daemon's entry point and a fake `bun` script.
    fn fake(name: &str, script: &str) -> (PathBuf, DaemonCommand) {
        let root = scratch(name);
        let repo = root.join("repo");
        fs::create_dir_all(repo.join("apps/daemon/src")).unwrap();
        fs::write(repo.join(DAEMON_ENTRY), "").unwrap();
        let bun = root.join("bin/bun");
        write_exe(&bun, &format!("#!/bin/sh\n{script}\n"));
        let env = vec![("KIVOBOT_TEST_VALUE".to_string(), "seen".to_string())];
        (root, DaemonCommand { program: DaemonProgram::Repo { bun, repo }, env })
    }

    // The fake daemon checks it got `run <entry> --reuse`, KIVOBOT_OPEN=0, the extra env, and
    // the repository as its folder; it then prints the launch line.
    const CHECKS: &str = r#"[ "$1 $2 $3" = "run apps/daemon/src/main.ts --reuse" ] || exit 3
[ "$KIVOBOT_OPEN" = "0" ] || exit 4
[ "$KIVOBOT_TEST_VALUE" = "seen" ] || exit 5
[ -f apps/daemon/src/main.ts ] || exit 6"#;

    #[test]
    fn starts_reads_the_line_and_stops_by_sigterm() {
        let (root, cmd) = fake(
            "start",
            &format!(
                "{CHECKS}\necho 'some log line'\necho 'KivoBot is running. Open http://127.0.0.1:47460/#k=abc'\n\
                 trap 'exit 0' TERM\nwhile true; do sleep 0.05; done"
            ),
        );
        let (process, waiter) = spawn_daemon(&cmd).unwrap();
        let pid = process.pid();
        let launch = waiter.wait(Duration::from_secs(10)).unwrap();
        assert_eq!(launch, Launch::Started("http://127.0.0.1:47460/#k=abc".into()));
        assert!(pid_alive(pid));
        assert_eq!(process.stop(Duration::from_secs(5)), StopOutcome::Terminated);
        assert!(!pid_alive(pid));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn kills_the_group_when_sigterm_is_ignored() {
        // The child `sleep` stands for an engine in the daemon's group.
        let (root, cmd) = fake(
            "kill",
            "trap '' TERM\necho 'KivoBot is running. Open http://127.0.0.1:1/#k=a'\nsleep 30 &\necho \"child $!\" >&2\nwait",
        );
        let (process, waiter) = spawn_daemon(&cmd).unwrap();
        let pid = process.pid();
        waiter.wait(Duration::from_secs(10)).unwrap();
        let started = Instant::now();
        assert_eq!(process.stop(Duration::from_millis(300)), StopOutcome::Killed);
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(!pid_alive(pid));
        // The group is empty: SIGKILL reached the child too.
        thread::sleep(Duration::from_millis(100));
        let rc = unsafe { libc::kill(-(pid as libc::pid_t), 0) };
        assert_eq!(rc, -1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_reused_daemon_is_not_ours() {
        let (root, cmd) = fake(
            "reuse",
            &format!(
                "{CHECKS}\necho 'KivoBot is already running. Open http://127.0.0.1:47100/#k=z'"
            ),
        );
        let (mut process, waiter) = spawn_daemon(&cmd).unwrap();
        let launch = waiter.wait(Duration::from_secs(10)).unwrap();
        assert_eq!(launch, Launch::Reused("http://127.0.0.1:47100/#k=z".into()));
        assert!(process.wait_exit(Duration::from_secs(5)));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_failed_start_reports_its_last_lines() {
        let (root, cmd) = fake(
            "fail",
            "echo 'starting' \necho 'KivoBot did not start. The database is from a newer build.' >&2\nexit 1",
        );
        let (mut process, waiter) = spawn_daemon(&cmd).unwrap();
        let tail_before_wait = process.tail.clone();
        let err = waiter.wait(Duration::from_secs(10)).unwrap_err();
        assert_eq!(
            err,
            WaitError::Exited {
                code: None,
                tail: vec![
                    "starting".to_string(),
                    "KivoBot did not start. The database is from a newer build.".to_string()
                ]
            }
        );
        assert!(process.wait_exit(Duration::from_secs(5)));
        assert!(!process.is_running());
        // The process keeps the same last lines, for the page shown when it stops later.
        assert!(Arc::ptr_eq(&tail_before_wait, &process.tail));
        assert_eq!(process.tail().len(), 2);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_bundled_daemon_runs_by_itself_without_bun_overrides() {
        let root = scratch("bundled");
        let home = root.join("home");
        fs::create_dir_all(&home).unwrap();
        let exe = root.join("KivoBot.app/Contents/MacOS/kivobotd");
        // It gets only `--reuse`, runs in the home folder, and never sees the removed variables.
        write_exe(
            &exe,
            &format!(
                "#!/bin/sh\n[ \"$#\" = 1 ] && [ \"$1\" = --reuse ] || exit 3\n\
                 [ \"$(pwd -P)\" = \"$(cd '{}' && pwd -P)\" ] || exit 4\n\
                 [ -z \"$BUN_BE_BUN\" ] && [ -z \"$BUN_OPTIONS\" ] || exit 5\n\
                 [ \"$KIVOBOT_OPEN\" = 0 ] || exit 6\n\
                 [ -z \"$BUN_INSTALL\" ] && [ -z \"$NODE_OPTIONS\" ] || exit 7\n\
                 [ -z \"$KIVOBOT_RESOURCES_DIR\" ] && [ -z \"$KIVOBOT_WEB_DIR\" ] || exit 8\n\
                 [ \"$KIVOBOT_TEST_KEPT\" = yes ] || exit 9\n\
                 echo 'KivoBot is running. Open http://127.0.0.1:47630/#k=b'\n\
                 trap 'exit 0' TERM\nwhile true; do sleep 0.05; done\n",
                home.display()
            ),
        );
        // The app may have been opened with them set. No other test reads them.
        for name in BUNDLED_ENV_REMOVED {
            std::env::set_var(name, "/tmp/kivobot-test-planted");
        }
        let env = vec![
            ("KIVOBOT_TEST_KEPT".to_string(), "yes".to_string()),
            ("KIVOBOT_WEB_DIR".to_string(), "/tmp/kivobot-test-planted".to_string()),
        ];
        let cmd = DaemonCommand { program: DaemonProgram::Bundled { exe, cwd: home }, env };
        let (process, waiter) = spawn_daemon(&cmd).unwrap();
        let launch = waiter.wait(Duration::from_secs(10)).unwrap();
        assert_eq!(launch, Launch::Started("http://127.0.0.1:47630/#k=b".into()));
        assert_eq!(process.stop(Duration::from_secs(5)), StopOutcome::Terminated);
        fs::remove_dir_all(root).unwrap();
    }

    // macOS drops DYLD_ variables itself when it starts /bin/sh, so a fake daemon cannot show
    // this. The command is checked instead.
    #[test]
    fn the_bundled_daemon_loses_every_dyld_variable() {
        let inherited = || {
            ["DYLD_INSERT_LIBRARIES", "DYLD_LIBRARY_PATH", "DYLD_FRAMEWORK_PATH", "HOME", "PATH"]
                .into_iter()
                .map(OsString::from)
        };
        let removed = |command: &Command| -> Vec<String> {
            let mut names: Vec<String> = command
                .get_envs()
                .filter(|(_, value)| value.is_none())
                .map(|(name, _)| name.to_string_lossy().into_owned())
                .collect();
            names.sort();
            names
        };
        let env = vec![
            ("PATH".to_string(), "/usr/bin".to_string()),
            ("DYLD_PRINT_LIBRARIES".to_string(), "1".to_string()),
            ("NODE_OPTIONS".to_string(), "--require /tmp/x.js".to_string()),
        ];
        let bundled = DaemonCommand {
            program: DaemonProgram::Bundled { exe: "/a/kivobotd".into(), cwd: "/".into() },
            env: env.clone(),
        };
        let command = daemon_command(&bundled, inherited());
        assert_eq!(
            removed(&command),
            [
                "DYLD_FRAMEWORK_PATH",
                "DYLD_INSERT_LIBRARIES",
                "DYLD_LIBRARY_PATH",
                "DYLD_PRINT_LIBRARIES",
                "NODE_OPTIONS"
            ]
        );
        let path = command.get_envs().find(|(name, _)| *name == "PATH").and_then(|(_, v)| v);
        assert_eq!(path, Some(OsStr::new("/usr/bin")));

        // The development app's daemon is Bun from the repository: its environment is left alone.
        let repo = DaemonCommand {
            program: DaemonProgram::Repo { bun: "/a/bun".into(), repo: "/repo".into() },
            env,
        };
        assert!(removed(&daemon_command(&repo, inherited())).is_empty());

        assert!(stripped_for_bundled(OsStr::new("DYLD_")));
        assert!(stripped_for_bundled(OsStr::new("BUN_INSTALL")));
        assert!(!stripped_for_bundled(OsStr::new("MY_DYLD_PATH")));
        assert!(!stripped_for_bundled(OsStr::new("BUN_INSTALL_CACHE_DIR")));
        assert!(!stripped_for_bundled(OsStr::new("KIVOBOT_DATA_DIR")));
    }

    #[test]
    fn a_silent_daemon_times_out_and_can_be_stopped() {
        let (root, cmd) = fake("silent", "sleep 30");
        let (process, waiter) = spawn_daemon(&cmd).unwrap();
        let pid = process.pid();
        assert_eq!(waiter.wait(Duration::from_millis(300)), Err(WaitError::Timeout));
        assert_eq!(process.stop(Duration::from_secs(5)), StopOutcome::Terminated);
        assert!(!pid_alive(pid));
        fs::remove_dir_all(root).unwrap();
    }
}
