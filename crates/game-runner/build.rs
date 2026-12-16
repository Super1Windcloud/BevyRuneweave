//! Select external assets or embed a game archive and optional Windows resources.
use std::{env, fs, path::PathBuf};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("cargo:rerun-if-env-changed=RUNEWEAVE_GAME_ZIP");
    let archive = PathBuf::from(env::var("OUT_DIR")?).join("game.zip");
    match env::var_os("RUNEWEAVE_GAME_ZIP").filter(|v| !v.is_empty()) {
        Some(path) => {
            println!("cargo:rerun-if-changed={}", path.display());
            fs::copy(path, archive)?;
        }
        None => fs::write(archive, [])?,
    }

    #[cfg(any(windows, target_os = "macos"))]
    if env::var("CARGO_CFG_TARGET_OS")? == "windows" {
        println!("cargo:rerun-if-env-changed=RUNEWEAVE_GAME_ICON");
        println!("cargo:rerun-if-env-changed=RUNEWEAVE_GAME_TITLE");
        println!("cargo:rerun-if-env-changed=RUNEWEAVE_GAME_VERSION");
        if let Ok(icon) = env::var("RUNEWEAVE_GAME_ICON") {
            println!("cargo:rerun-if-changed={icon}");
            let title = env::var("RUNEWEAVE_GAME_TITLE")?;
            let version = env::var("RUNEWEAVE_GAME_VERSION")?;
            let mut resources = winres::WindowsResource::new();
            resources
                .set_icon(&icon)
                .set("ProductName", &title)
                .set("FileDescription", &title)
                .set("ProductVersion", &version)
                .set("FileVersion", &version);
            // Windows also stores a numeric version in VS_FIXEDFILEINFO.
            let mut numeric = 0_u64;
            for (index, part) in version
                .split(['-', '+'])
                .next()
                .unwrap_or_default()
                .split('.')
                .take(4)
                .enumerate()
            {
                numeric |= u64::from(part.parse::<u16>().unwrap_or_default()) << (48 - index * 16);
            }
            resources
                .set_version_info(winres::VersionInfo::FILEVERSION, numeric)
                .set_version_info(winres::VersionInfo::PRODUCTVERSION, numeric);
            #[cfg(windows)]
            resources.compile()?;
            #[cfg(target_os = "macos")]
            {
                // winres normally runs the Windows SDK's rc.exe. lld-link can use
                // an equivalent .res compiled on the host by LLVM.
                let out = PathBuf::from(env::var("OUT_DIR")?);
                resources.write_resource_file(out.join("game.rc"))?;
                let status = std::process::Command::new("llvm-rc")
                    .current_dir(&out)
                    .args([
                        "/no-preprocess",
                        "/C",
                        "65001",
                        "/FO",
                        "game.res",
                        "game.rc",
                    ])
                    .status()?;
                if !status.success() {
                    return Err("llvm-rc failed to compile game resources".into());
                }
                println!(
                    "cargo:rustc-link-arg-bin=game-runner={}",
                    out.join("game.res").display()
                );
            }
        }
    }
    Ok(())
}
