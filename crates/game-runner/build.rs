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

    #[cfg(windows)]
    {
        println!("cargo:rerun-if-env-changed=RUNEWEAVE_GAME_ICON");
        println!("cargo:rerun-if-env-changed=RUNEWEAVE_GAME_TITLE");
        println!("cargo:rerun-if-env-changed=RUNEWEAVE_GAME_VERSION");
        if let Ok(icon) = env::var("RUNEWEAVE_GAME_ICON") {
            println!("cargo:rerun-if-changed={icon}");
            let title = env::var("RUNEWEAVE_GAME_TITLE")?;
            let version = env::var("RUNEWEAVE_GAME_VERSION")?;
            winres::WindowsResource::new()
                .set_icon(&icon)
                .set("ProductName", &title)
                .set("FileDescription", &title)
                .set("ProductVersion", &version)
                .set("FileVersion", &version)
                .compile()?;
        }
    }
    Ok(())
}
