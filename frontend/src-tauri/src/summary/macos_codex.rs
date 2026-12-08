use std::env;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Finder launches apps without the user's shell profile. Give just the Codex child
/// the search paths needed by both a native CLI and an npm launcher using env node.
pub(crate) fn command(
    override_path: Option<&OsStr>,
    inherited_path: Option<&OsStr>,
    home: Option<&Path>,
) -> Option<Command> {
    let mut directories: Vec<PathBuf> = inherited_path
        .into_iter()
        .flat_map(env::split_paths)
        .filter(|dir| dir.is_absolute())
        .collect();
    let program = match override_path.map(Path::new) {
        Some(path) if path.is_absolute() && path.is_file() => {
            directories.insert(0, path.parent()?.to_owned());
            path
        }
        Some(_) => return None,
        None => Path::new("codex"),
    };
    if let Some(home) = home.filter(|dir| dir.is_absolute()) {
        directories.push(home.join(".local/bin"));
    }
    directories.extend(
        ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]
            .map(PathBuf::from),
    );
    let mut cmd = Command::new(program);
    cmd.env("PATH", env::join_paths(directories).ok()?);
    Some(cmd)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn finder_resolves_cli_and_interpreter_without_shell_setup() {
        let temp = Command::new("/usr/bin/mktemp").arg("-d").output().unwrap();
        assert!(temp.status.success());
        let home = PathBuf::from(String::from_utf8(temp.stdout).unwrap().trim());
        let bin = home.join(".local/bin");
        fs::create_dir_all(&bin).unwrap();
        let cli = bin.join("codex");
        fs::write(&cli, "#!/usr/bin/env meetily-test-node\n").unwrap();
        fs::set_permissions(&cli, fs::Permissions::from_mode(0o755)).unwrap();
        let node = bin.join("meetily-test-node");
        fs::write(&node, "#!/bin/sh\nprintf '회의록'\n").unwrap();
        fs::set_permissions(&node, fs::Permissions::from_mode(0o755)).unwrap();

        let finder_path = Some(OsStr::new("./relative::/usr/bin:/bin"));
        for (explicit, home_dir) in [(None, Some(home.as_path())), (Some(cli.as_os_str()), None)] {
            let mut cmd = command(explicit, finder_path, home_dir).unwrap();
            let (_, path) = cmd.get_envs().find(|(name, _)| *name == "PATH").unwrap();
            assert!(env::split_paths(path.unwrap()).all(|dir| dir.is_absolute()));
            let output = cmd.output().unwrap();
            assert!(output.status.success());
            assert_eq!(output.stdout, "회의록".as_bytes());
        }
        assert!(command(Some(OsStr::new("./codex")), finder_path, Some(&home)).is_none());
        assert!(command(Some(home.join("missing").as_os_str()), finder_path, Some(&home)).is_none());
        fs::remove_dir_all(home).unwrap();
    }
}
