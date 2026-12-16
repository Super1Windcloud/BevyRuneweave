//! Standalone desktop entry point. No launcher, network discovery or source tree required.
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{self, Cursor, Read},
    path::{Component, Path, PathBuf},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const ARCHIVE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/game.zip"));

fn cache_root() -> Result<PathBuf> {
    let root = match env::consts::OS {
        "windows" => env::var_os("LOCALAPPDATA").map(PathBuf::from),
        "macos" => env::var_os("HOME").map(|v| PathBuf::from(v).join("Library/Caches")),
        _ => env::var_os("XDG_CACHE_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| env::var_os("HOME").map(|v| PathBuf::from(v).join(".cache"))),
    };
    Ok(root
        .filter(|p| p.is_absolute())
        .ok_or("missing user cache directory")?
        .join("Runeweave/games"))
}

fn valid_file(path: &Path, size: u64, crc: u32) -> bool {
    let Ok(metadata) = path.symlink_metadata() else {
        return false;
    };
    if !metadata.is_file() || metadata.len() != size {
        return false;
    }
    fs::read(path).is_ok_and(|bytes| crc32fast::hash(&bytes) == crc)
}

// The archive includes engineConfig.json, so game identity and version are part of its digest.
fn unpack(bytes: &[u8], root: &Path) -> Result<PathBuf> {
    let destination = root.join(format!("{:x}", Sha256::digest(bytes)));
    fs::create_dir_all(&destination)?;
    let lock = fs::File::options()
        .create(true)
        .write(true)
        .truncate(false)
        .open(destination.join(".unpack.lock"))?;
    lock.lock()?;
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes))?;
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index)?;
        let relative = entry.enclosed_name().ok_or("unsafe archive path")?;
        if !entry.is_file()
            || relative
                .components()
                .any(|c| !matches!(c, Component::Normal(_)))
        {
            return Err("unexpected archive entry".into());
        }
        let path = destination.join(relative);
        if valid_file(&path, entry.size(), entry.crc32()) {
            continue;
        }
        let parent = path.parent().ok_or("missing parent directory")?;
        fs::create_dir_all(parent)?;
        let mut temp = tempfile::NamedTempFile::new_in(parent)?;
        io::copy(&mut entry, &mut temp)?;
        temp.persist(path)?;
    }
    Ok(destination)
}

fn script_path(assets: &Path, game_id: &str) -> Result<PathBuf> {
    let config: serde_json::Value =
        serde_json::from_slice(&fs::read(assets.join("engineConfig.json"))?)?;
    let entry = config["script"]["entry"]
        .as_str()
        .ok_or("missing script.entry")?;
    let extension = match config["script"]["language"].as_str() {
        Some("lua") => "lua",
        Some("js" | "typescript") => "js",
        _ => return Err("unsupported script.language".into()),
    };
    if config["schemaVersion"] != 1
        || config["name"].as_str() != Some(game_id)
        || !config["version"]
            .as_str()
            .is_some_and(|v| !v.trim().is_empty())
        || entry.contains(['\\', ':'])
        || entry.split('/').any(|p| matches!(p, "" | "." | ".."))
        || Path::new(entry).extension().and_then(|s| s.to_str()) != Some(extension)
    {
        return Err("invalid or mismatched engineConfig.json".into());
    }
    let path = assets.join(entry);
    if !path.canonicalize()?.starts_with(assets.canonicalize()?) {
        return Err("script escapes the assets directory".into());
    }
    let mut header = [0; 5];
    let mut file = fs::File::open(&path)?;
    file.read_exact(&mut header)?;
    // Header, 12-byte nonce, nonempty ciphertext and 16-byte authentication tag.
    if &header != b"RWSC\x01" || file.metadata()?.len() <= 5 + 12 + 16 {
        return Err("expected a packaged script".into());
    }
    Ok(path)
}

fn main() -> Result<()> {
    let id = option_env!("RUNEWEAVE_GAME_ID").ok_or("build with just package-game <project>")?;
    let assets = if ARCHIVE.is_empty() {
        let executable = env::current_exe()?;
        let directory = executable.parent().ok_or("missing executable directory")?;
        if cfg!(target_os = "macos") {
            directory
                .parent()
                .ok_or("missing Contents")?
                .join("Resources/assets")
        } else {
            directory.join("assets")
        }
    } else {
        unpack(ARCHIVE, &cache_root()?)?
    };
    let script = script_path(&assets, id)?;
    if env::args_os()
        .nth(1)
        .is_some_and(|arg| arg == "--check-package")
    {
        println!("Verified {}", script.display());
        return Ok(());
    }
    let mut app = bevy_runeweave::build_app_with_assets(assets, script)?;
    app.run();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn archive(name: &str, data: &[u8]) -> Result<Vec<u8>> {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        writer.start_file(name, zip::write::SimpleFileOptions::default())?;
        writer.write_all(data)?;
        Ok(writer.finish()?.into_inner())
    }

    #[test]
    fn checks_external_package_identity_and_entry() -> Result<()> {
        let root = tempfile::tempdir()?;
        let config = root.path().join("engineConfig.json");
        let script = root.path().join("game.js");
        let metadata = r#"{"schemaVersion":1,"name":"demo","version":"1","script":{"language":"typescript","entry":"game.js"}}"#;
        fs::write(&config, metadata)?;
        fs::write(&script, b"RWSC\x01")?;
        assert!(script_path(root.path(), "demo").is_err());
        fs::write(&script, [b"RWSC\x01".as_slice(), &[0; 29]].concat())?;
        assert_eq!(script_path(root.path(), "demo")?, script);
        assert!(script_path(root.path(), "other").is_err());
        fs::write(config, metadata.replace("game.js", "../game.js"))?;
        assert!(script_path(root.path(), "demo").is_err());
        Ok(())
    }

    #[test]
    fn repairs_corrupt_cache_and_keeps_versions_separate() -> Result<()> {
        let root = tempfile::tempdir()?;
        let bytes = archive("nested/file", b"first")?;
        let dir = unpack(&bytes, root.path())?;
        let file = dir.join("nested/file");
        fs::write(&file, b"wrong")?;
        assert_eq!(dir, unpack(&bytes, root.path())?);
        assert_eq!(fs::read(&file)?, b"first");
        fs::remove_file(&file)?;
        unpack(&bytes, root.path())?;
        let other = unpack(&archive("nested/file", b"second")?, root.path())?;
        assert_ne!(dir, other);
        assert_eq!(fs::read(file)?, b"first");
        Ok(())
    }

    #[test]
    fn rejects_archive_traversal() -> Result<()> {
        let root = tempfile::tempdir()?;
        assert!(unpack(&archive("../escape", b"bad")?, root.path()).is_err());
        assert!(!root.path().join("escape").exists());
        Ok(())
    }
}
