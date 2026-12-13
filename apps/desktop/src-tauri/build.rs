// Bakes the repository path into the development app (it runs the daemon from there;
// KIVOBOT_REPO overrides it at run time) and declares the app's own commands, so only the
// capability in capabilities/main.json can reach them.

fn main() {
    // The self-contained app (`bun run app:build`, T53) sets KIVOBOT_BAKE_REPO=0: it runs its
    // own compiled daemon and must not know where the repository is.
    let baked = if std::env::var("KIVOBOT_BAKE_REPO").as_deref() == Ok("0") {
        String::new()
    } else {
        let manifest = std::path::PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
        let repo = manifest.join("../../..").canonicalize().expect("the repository folder exists");
        repo.display().to_string()
    };
    println!("cargo:rustc-env=KIVOBOT_REPO_BAKED={baked}");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=KIVOBOT_BAKE_REPO");

    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "desktop_notify",
            "desktop_set_badge",
            "desktop_ready",
            "desktop_self_test_result",
            "desktop_retry",
            "desktop_status",
            "desktop_open_external",
            "desktop_updates_status",
            "desktop_updates_check",
            "desktop_updates_install",
            "desktop_updates_restart",
            "desktop_updates_set_automatic",
            "desktop_login_status",
            "desktop_login_set",
        ]),
    ))
    .expect("tauri build step");
}
