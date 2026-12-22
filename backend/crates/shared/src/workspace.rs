use std::{
    fs, io,
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join("workspaces")
}

pub fn task_dir(task_id: Uuid) -> PathBuf {
    root().join(task_id.to_string())
}

fn invalid_path() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, "unsafe workspace path")
}

pub fn safe_components(relative: &str) -> io::Result<Vec<&str>> {
    if relative.is_empty()
        || relative.starts_with('/')
        || relative.starts_with('\\')
        || relative.contains(':')
        || relative.contains('\0')
        || Path::new(relative).is_absolute()
    {
        return Err(invalid_path());
    }
    let parts: Vec<_> = relative.split(['/', '\\']).collect();
    if parts
        .iter()
        .any(|part| part.is_empty() || *part == "." || *part == "..")
    {
        return Err(invalid_path());
    }
    Ok(parts)
}

pub fn resolve_file(task_id: Uuid, relative: &str, create_parents: bool) -> io::Result<PathBuf> {
    let parts = safe_components(relative)?;
    let base = task_dir(task_id);
    if create_parents {
        fs::create_dir_all(&base)?;
    }
    let base = base.canonicalize()?;
    let mut parent = base.clone();
    for part in &parts[..parts.len() - 1] {
        parent.push(part);
        if create_parents && !parent.exists() {
            fs::create_dir(&parent)?;
        }
        let canonical = parent.canonicalize()?;
        if !canonical.starts_with(&base) {
            return Err(invalid_path());
        }
        parent = canonical;
    }
    let file = parent.join(parts[parts.len() - 1]);
    if let Ok(metadata) = fs::symlink_metadata(&file) {
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(invalid_path());
        }
        if !file.canonicalize()?.starts_with(&base) {
            return Err(invalid_path());
        }
    }
    Ok(file)
}

pub fn list_files(task_id: Uuid) -> io::Result<Vec<(String, u64)>> {
    let base = task_dir(task_id);
    if !base.exists() {
        return Ok(Vec::new());
    }
    let base = base.canonicalize()?;
    let mut files = Vec::new();
    walk(&base, &base, &mut files)?;
    files.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(files)
}

pub fn file_sha256_and_size(task_id: Uuid, relative: &str) -> io::Result<(String, u64)> {
    let path = resolve_file(task_id, relative, false)?;
    let bytes = fs::read(&path)?;
    Ok((crate::secrets::sha256_hex(&bytes), bytes.len() as u64))
}

fn walk(base: &Path, directory: &Path, files: &mut Vec<(String, u64)>) -> io::Result<()> {
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let metadata = fs::symlink_metadata(entry.path())?;
        if metadata.file_type().is_symlink() {
            continue;
        }
        let path = entry.path().canonicalize()?;
        if !path.starts_with(base) {
            continue;
        }
        if metadata.is_dir() {
            walk(base, &path, files)?;
        } else if metadata.is_file() {
            let name = path
                .strip_prefix(base)
                .map_err(|_| invalid_path())?
                .to_string_lossy()
                .replace('\\', "/");
            files.push((name, metadata.len()));
        }
    }
    Ok(())
}

pub fn mime_type(name: &str) -> &'static str {
    match Path::new(name)
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "json" => "application/json",
        "pdf" => "application/pdf",
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "txt" | "md" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_path_traversal_and_absolute_paths() {
        for path in [
            "../secret",
            "a/../secret",
            "a\\..\\secret",
            "/etc/passwd",
            "C:\\secret",
            "\\\\server\\share",
            "a//b",
        ] {
            assert!(safe_components(path).is_err(), "accepted {path}");
        }
        assert!(safe_components("src/main.rs").is_ok());
    }
}
