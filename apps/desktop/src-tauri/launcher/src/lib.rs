//! The parts of the Mac app that find, start and stop kivobotd. Kept apart from the Tauri crate so
//! the tests build in seconds.

pub mod external;
pub mod health;
pub mod launch_line;
pub mod lookup;
pub mod platform;
pub mod process;
pub mod shell_path;
pub mod updates;

pub use external::{external_url, loggable};
pub use health::reachable;
pub use launch_line::{parse_launch_line, Launch};
pub use lookup::{
    bundled_daemon, daemon_source, find_bun, repo_dir, standard_bun_fallbacks, DaemonSource,
    LookupError, BUNDLED_DAEMON, DAEMON_ENTRY,
};
pub use platform::System;
pub use process::{
    pid_alive, spawn_daemon, stripped_for_bundled, DaemonCommand, DaemonProcess, DaemonProgram,
    LineWaiter, StopOutcome, WaitError, BUNDLED_ENV_REMOVED,
};
pub use shell_path::{daemon_path, daemon_path_for, login_shell_path};
