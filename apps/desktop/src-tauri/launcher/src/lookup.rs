//! Where the daemon is. The self-contained app (`bun run app:build`, T53) holds a compiled
//! daemon next to its own executable. The development app (`bun run desktop:build`) has none:
//! it runs the daemon with Bun from the repository it was built from.

use crate::platform::{self, System};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

/// The daemon's entry point inside the repository.
pub const DAEMON_ENTRY: &str = "apps/daemon/src/main.ts";
/// The compiled daemon's file name, next to the app's executable (Contents/MacOS on a Mac;
/// `kivobotd.exe` on Windows, T55).
pub const BUNDLED_DAEMON: &str = platform::bundled_daemon_name(System::current());

/// The compiled daemon next to `app_exe`, when it is there and can run.
pub fn bundled_daemon(app_exe: &Path) -> Option<PathBuf> {
    let candidate = app_exe.parent()?.join(BUNDLED_DAEMON);
    is_executable(&candidate).then_some(candidate)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LookupError {
    NoBun,
    NoRepo(PathBuf),
    /// The self-contained app has no compiled daemon that can run.
    Damaged,
}

/// Where the daemon comes from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DaemonSource {
    /// The app's own compiled daemon.
    Bundled(PathBuf),
    /// The repository, run with Bun.
    Repo(PathBuf),
}

/// Picks the daemon. `baked` is the repository path the build put in; the self-contained
/// build puts in none. That app runs only its own compiled daemon: when the daemon is missing
/// the app is damaged, and it never looks at `KIVOBOT_REPO`, a repository, or a Bun on PATH,
/// so nothing outside the app can stand in for it. The development app runs the repository.
pub fn daemon_source(
    app_exe: Option<&Path>,
    override_dir: Option<&OsStr>,
    baked: &str,
) -> Result<DaemonSource, LookupError> {
    if let Some(exe) = app_exe.and_then(bundled_daemon) {
        return Ok(DaemonSource::Bundled(exe));
    }
    if baked.is_empty() {
        return Err(LookupError::Damaged);
    }
    repo_dir(override_dir, Path::new(baked)).map(DaemonSource::Repo)
}

/// `~/.bun/bin/bun`, then `/opt/homebrew/bin/bun`: where bun lives when PATH misses it.
/// Linux has only the first, and Windows `~\.bun\bin\bun.exe` (T55).
pub fn standard_bun_fallbacks(home: Option<&Path>) -> Vec<PathBuf> {
    bun_fallbacks_for(System::current(), home)
}

pub fn bun_fallbacks_for(system: System, home: Option<&Path>) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(home) = home {
        for name in platform::bun_names(system) {
            out.push(home.join(".bun").join("bin").join(name));
        }
    }
    if system == System::Mac {
        out.push(PathBuf::from("/opt/homebrew/bin/bun"));
    }
    out
}

/// The first `bun` on PATH, else the first fallback that exists and can run.
pub fn find_bun(path_var: Option<&OsStr>, fallbacks: &[PathBuf]) -> Result<PathBuf, LookupError> {
    if let Some(path_var) = path_var {
        for dir in std::env::split_paths(path_var) {
            if dir.as_os_str().is_empty() || !dir.is_absolute() {
                continue;
            }
            for name in platform::bun_names(System::current()) {
                let candidate = dir.join(name);
                if is_executable(&candidate) {
                    return Ok(candidate);
                }
            }
        }
    }
    fallbacks.iter().find(|candidate| is_executable(candidate)).cloned().ok_or(LookupError::NoBun)
}

/// The repository: `KIVOBOT_REPO` when set, else the path baked in at build time. It must
/// hold the daemon's entry point.
pub fn repo_dir(override_dir: Option<&OsStr>, baked: &Path) -> Result<PathBuf, LookupError> {
    let dir = match override_dir {
        Some(dir) if !dir.is_empty() => PathBuf::from(dir),
        _ => baked.to_path_buf(),
    };
    if dir.join(DAEMON_ENTRY).is_file() {
        Ok(dir)
    } else {
        Err(LookupError::NoRepo(dir))
    }
}

fn is_executable(path: &Path) -> bool {
    platform::is_executable(path)
}

// The tests make Unix programs with a run bit, so they run on Unix only.
#[cfg(all(test, unix))]
pub(crate) mod tests {
    use super::*;
    use std::ffi::OsString;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;

    /// A fresh, empty folder under the system temp folder.
    pub(crate) fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "kivobot-launcher-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    pub(crate) fn write_exe(path: &Path, body: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, body).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn bun_on_path_comes_first() {
        let root = scratch("path-first");
        let on_path = root.join("a/bun");
        let fallback = root.join("home/.bun/bin/bun");
        write_exe(&on_path, "#!/bin/sh\n");
        write_exe(&fallback, "#!/bin/sh\n");
        let path_var = std::env::join_paths([root.join("empty"), root.join("a")]).unwrap();
        assert_eq!(find_bun(Some(&path_var), &[fallback]), Ok(on_path));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn falls_back_in_order_and_skips_files_that_cannot_run() {
        let root = scratch("fallbacks");
        let not_exe = root.join("a/bun");
        fs::create_dir_all(root.join("a")).unwrap();
        fs::write(&not_exe, "").unwrap();
        let first = root.join("home/.bun/bin/bun");
        let second = root.join("brew/bin/bun");
        write_exe(&second, "#!/bin/sh\n");
        let path_var = OsString::from(format!("{}:relative/dir:", root.join("a").display()));
        assert_eq!(find_bun(Some(&path_var), &[first.clone(), second.clone()]), Ok(second.clone()));
        write_exe(&first, "#!/bin/sh\n");
        assert_eq!(find_bun(None, &[first.clone(), second]), Ok(first));
        assert_eq!(find_bun(None, &[root.join("nope")]), Err(LookupError::NoBun));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn standard_fallbacks_are_home_then_homebrew() {
        let list = bun_fallbacks_for(System::Mac, Some(Path::new("/Users/someone")));
        assert_eq!(
            list,
            vec![
                PathBuf::from("/Users/someone/.bun/bin/bun"),
                PathBuf::from("/opt/homebrew/bin/bun")
            ]
        );
        assert_eq!(
            bun_fallbacks_for(System::Mac, None),
            vec![PathBuf::from("/opt/homebrew/bin/bun")]
        );
        if cfg!(target_os = "macos") {
            assert_eq!(standard_bun_fallbacks(None), bun_fallbacks_for(System::Mac, None));
        }
    }

    #[test]
    fn linux_and_windows_fallbacks_have_no_homebrew() {
        assert_eq!(
            bun_fallbacks_for(System::Linux, Some(Path::new("/home/someone"))),
            vec![PathBuf::from("/home/someone/.bun/bin/bun")]
        );
        assert!(bun_fallbacks_for(System::Linux, None).is_empty());
        let windows = bun_fallbacks_for(System::Windows, Some(Path::new("/home/someone")));
        assert_eq!(windows.len(), 1);
        assert!(windows[0].ends_with(".bun/bin/bun.exe"));
    }

    #[test]
    fn the_bundled_daemon_sits_next_to_the_app() {
        let root = scratch("bundled");
        let macos = root.join("KivoBot.app/Contents/MacOS");
        let app = macos.join("kivobot");
        write_exe(&app, "#!/bin/sh\n");
        assert_eq!(bundled_daemon(&app), None);
        fs::write(macos.join(BUNDLED_DAEMON), "").unwrap();
        // Present but not runnable: it does not count.
        assert_eq!(bundled_daemon(&app), None);
        write_exe(&macos.join(BUNDLED_DAEMON), "#!/bin/sh\n");
        assert_eq!(bundled_daemon(&app), Some(macos.join(BUNDLED_DAEMON)));
        assert_eq!(bundled_daemon(Path::new("/")), None);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_self_contained_app_without_its_daemon_is_damaged() {
        let root = scratch("damaged");
        let macos = root.join("KivoBot.app/Contents/MacOS");
        let app = macos.join("kivobot");
        write_exe(&app, "#!/bin/sh\n");
        // A real repository, which KIVOBOT_REPO names. The self-contained app must not use it.
        let repo = root.join("repo");
        fs::create_dir_all(repo.join("apps/daemon/src")).unwrap();
        fs::write(repo.join(DAEMON_ENTRY), "").unwrap();
        let named = Some(repo.as_os_str());

        assert_eq!(daemon_source(Some(&app), named, ""), Err(LookupError::Damaged));
        assert_eq!(daemon_source(Some(&app), None, ""), Err(LookupError::Damaged));
        assert_eq!(daemon_source(None, named, ""), Err(LookupError::Damaged));
        // A daemon that cannot run is as bad as none.
        fs::write(macos.join(BUNDLED_DAEMON), "").unwrap();
        assert_eq!(daemon_source(Some(&app), named, ""), Err(LookupError::Damaged));

        write_exe(&macos.join(BUNDLED_DAEMON), "#!/bin/sh\n");
        let bundled = DaemonSource::Bundled(macos.join(BUNDLED_DAEMON));
        assert_eq!(daemon_source(Some(&app), named, ""), Ok(bundled));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_development_app_runs_the_repository() {
        let root = scratch("dev-source");
        let app = root.join("KivoBot.app/Contents/MacOS/kivobot");
        write_exe(&app, "#!/bin/sh\n");
        let baked = root.join("baked");
        let baked_text = baked.to_str().unwrap();
        assert_eq!(
            daemon_source(Some(&app), None, baked_text),
            Err(LookupError::NoRepo(baked.clone()))
        );
        fs::create_dir_all(baked.join("apps/daemon/src")).unwrap();
        fs::write(baked.join(DAEMON_ENTRY), "").unwrap();
        assert_eq!(
            daemon_source(Some(&app), None, baked_text),
            Ok(DaemonSource::Repo(baked.clone()))
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn repo_override_wins_and_must_hold_the_daemon() {
        let baked = scratch("baked");
        let other = scratch("other");
        fs::create_dir_all(baked.join("apps/daemon/src")).unwrap();
        fs::write(baked.join(DAEMON_ENTRY), "").unwrap();
        assert_eq!(repo_dir(None, &baked), Ok(baked.clone()));
        assert_eq!(repo_dir(Some(OsStr::new("")), &baked), Ok(baked.clone()));
        assert_eq!(
            repo_dir(Some(other.as_os_str()), &baked),
            Err(LookupError::NoRepo(other.clone()))
        );
        fs::create_dir_all(other.join("apps/daemon/src")).unwrap();
        fs::write(other.join(DAEMON_ENTRY), "").unwrap();
        assert_eq!(repo_dir(Some(other.as_os_str()), &baked), Ok(other.clone()));
        fs::remove_dir_all(baked).unwrap();
        fs::remove_dir_all(other).unwrap();
    }
}
