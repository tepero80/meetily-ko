use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{Connection, Executor, SqliteConnection};
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

use crate::audio::constants::AUDIO_EXTENSIONS;

fn user_error(message: &str) -> sqlx::Error {
    sqlx::Error::Protocol(message.into())
}

fn ensure_closed(source: &Path) -> sqlx::Result<()> {
    for suffix in ["-wal", "-journal"] {
        let mut sidecar = source.as_os_str().to_owned();
        sidecar.push(suffix);
        match fs::metadata(sidecar) {
            Ok(metadata) if metadata.len() > 0 => {
                return Err(user_error("이전 Meetily를 정상 종료한 뒤 새로 만든 복사본을 선택하세요. 아직 저장되지 않은 변경이 있습니다."));
            }
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }
    Ok(())
}

fn approved_folder(
    path: &Path,
    profile: &Path,
    recordings: Option<&Path>,
) -> sqlx::Result<Option<PathBuf>> {
    if path
        .components()
        .any(|component| matches!(component, Component::ParentDir))
    {
        return Err(user_error(
            "상위 폴더를 참조하는 이전 녹음 경로는 가져올 수 없습니다.",
        ));
    }
    let profile_relative =
        !path.has_root() && !matches!(path.components().next(), Some(Component::Prefix(_)));
    let original = if path.is_absolute() {
        match canonical_directory(path) {
            Err(sqlx::Error::Io(error)) if error.kind() == io::ErrorKind::PermissionDenied => None,
            result => result?,
        }
    } else if profile_relative {
        canonical_directory(&profile.join(path))?
    } else {
        None
    };

    if let Some(folder) = original {
        if folder.starts_with(profile) || recordings.is_some_and(|root| folder.starts_with(root)) {
            return Ok(Some(folder));
        }
        if profile_relative {
            return Err(user_error(
                "프로필 밖으로 연결된 녹음 폴더는 가져올 수 없습니다.",
            ));
        }
    }
    match recordings {
        Some(root) => relocated_folder(path, root),
        None => Ok(None),
    }
}

fn canonical_directory(path: &Path) -> sqlx::Result<Option<PathBuf>> {
    match path.canonicalize() {
        Ok(resolved) => Ok(resolved.is_dir().then_some(resolved)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn relocated_folder(path: &Path, root: &Path) -> sqlx::Result<Option<PathBuf>> {
    // Keep the longest matching suffix of the old directory path. The prefix
    // may belong to a different drive or Windows user's profile.
    let tail = path
        .components()
        .skip_while(|component| matches!(component, Component::Prefix(_) | Component::RootDir))
        .collect::<PathBuf>();
    if !tail
        .components()
        .all(|component| matches!(component, Component::Normal(_)))
    {
        return Ok(None);
    }
    let prefixes: Vec<_> = tail.ancestors().skip(1).collect();
    for ancestor in prefixes.into_iter().rev() {
        let suffix = tail.strip_prefix(ancestor).expect("ancestor prefix");
        if let Some(folder) = canonical_directory(&root.join(suffix))? {
            if folder.starts_with(root) {
                return Ok(Some(folder));
            }
            return Err(user_error(
                "선택한 복사본 밖으로 연결된 녹음 폴더는 가져올 수 없습니다.",
            ));
        }
    }
    Ok(None)
}

async fn copy_audio(source: &Path, target: &Path) -> sqlx::Result<bool> {
    let mut found = false;
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let path = entry.path();
        let is_audio = path
            .extension()
            .and_then(|value| value.to_str())
            .is_some_and(|extension| {
                AUDIO_EXTENSIONS.contains(&extension.to_ascii_lowercase().as_str())
            });
        if !is_audio {
            continue;
        }
        let resolved = path.canonicalize()?;
        if !entry.file_type()?.is_file() || !resolved.starts_with(source) {
            return Err(user_error(
                "다른 폴더로 연결된 녹음 파일은 가져올 수 없습니다.",
            ));
        }
        tokio::fs::create_dir_all(target).await?;
        tokio::fs::copy(resolved, target.join(entry.file_name())).await?;
        found = true;
    }
    Ok(found)
}

/// Import meeting data from Meetily CE v0.5. An empty staging DB receives the
/// current schema and only the meeting tables, never provider credentials.
pub(super) async fn import_community_profile(
    source: &Path,
    recordings: Option<&Path>,
    app_data: &Path,
    allow_missing_recordings: bool,
) -> sqlx::Result<()> {
    let source = source.canonicalize()?;
    let profile = source
        .parent()
        .ok_or_else(|| user_error("프로필 경로를 확인하세요."))?;
    let recordings = recordings.map(Path::canonicalize).transpose()?;
    if recordings.as_ref().is_some_and(|root| !root.is_dir()) {
        return Err(user_error("녹음 복사본이 들어 있는 폴더를 선택하세요."));
    }
    ensure_closed(&source)?;
    let staging = tempfile::tempdir_in(app_data)?;
    let snapshot = staging.path().join("source.sqlite");
    tokio::fs::copy(&source, &snapshot).await?;
    ensure_closed(&source)?;

    let media = tempfile::Builder::new()
        .prefix("imported-media-")
        .tempdir_in(app_data)?;
    let db = tempfile::NamedTempFile::new_in(app_data)?;
    let options = SqliteConnectOptions::new()
        .filename(db.path())
        .foreign_keys(true);
    let mut connection = SqliteConnection::connect_with(&options).await?;
    // SQLx's generic Acquire future does not satisfy Tauri's Send bound here.
    sqlx::migrate!("./migrations")
        .run_direct(&mut connection)
        .await?;
    sqlx::query("ATTACH DATABASE ? AS source")
        .bind(snapshot.to_string_lossy().as_ref())
        .execute(&mut connection)
        .await?;
    let integrity: String = sqlx::query_scalar("PRAGMA source.quick_check")
        .fetch_one(&mut connection)
        .await?;
    if integrity != "ok" {
        return Err(user_error(
            "데이터베이스 복사본이 손상되었습니다. 원본을 정상 종료하고 다시 복사하세요.",
        ));
    }

    let mut transaction = connection.begin().await?;
    transaction.execute(sqlx::raw_sql(
        "INSERT INTO meetings(id,title,created_at,updated_at)
         SELECT id,title,created_at,updated_at FROM source.meetings;
         INSERT INTO transcripts(id,meeting_id,transcript,timestamp,summary,action_items,key_points,audio_start_time,audio_end_time,duration,speaker)
         SELECT id,meeting_id,transcript,timestamp,summary,action_items,key_points,audio_start_time,audio_end_time,duration,speaker
         FROM source.transcripts ORDER BY rowid;
         INSERT INTO meeting_notes(meeting_id,notes_markdown,notes_json,created_at,updated_at)
         SELECT meeting_id,notes_markdown,notes_json,created_at,updated_at FROM source.meeting_notes;
         WITH summaries AS (
           SELECT *, CASE WHEN json_valid(result_backup) THEN
             CASE WHEN json_type(result_backup,'$.markdown') = 'text'
                    AND trim(json_extract(result_backup,'$.markdown')) != '' THEN result_backup END
           END AS backup_markdown FROM source.summary_processes
         ), restored AS (
           SELECT *, COALESCE(backup_markdown,result) AS saved_result FROM summaries
         ), classified AS (
           SELECT *, CASE WHEN lower(status) IN ('pending','processing') THEN
             CASE WHEN json_valid(saved_result) THEN
               CASE WHEN json_type(saved_result,'$.markdown') = 'text'
                      AND trim(json_extract(saved_result,'$.markdown')) != '' THEN 'completed' ELSE 'failed' END
               ELSE 'failed' END
             ELSE lower(status) END AS status_after_import FROM restored
         )
         INSERT INTO summary_processes(meeting_id,status,created_at,updated_at,error,result,start_time,end_time,chunk_count,processing_time,metadata)
         SELECT meeting_id,status_after_import,created_at,updated_at,
            CASE WHEN lower(status) IN ('pending','processing') THEN
              CASE WHEN status_after_import = 'failed' THEN '이전 앱에서 회의록 작성이 중단되었습니다. 다시 시도하세요.' END
              ELSE error END,
            saved_result,start_time,end_time,chunk_count,processing_time,metadata FROM classified;
         INSERT INTO transcript_chunks(meeting_id,meeting_name,transcript_text,model,model_name,chunk_size,overlap,created_at)
         SELECT meeting_id,meeting_name,transcript_text,model,model_name,chunk_size,overlap,created_at
         FROM source.transcript_chunks;",
    )).await?;

    let folders: Vec<(String, String)> = sqlx::query_as(
        "SELECT id,folder_path FROM source.meetings WHERE folder_path IS NOT NULL AND folder_path != '' ORDER BY id",
    ).fetch_all(&mut *transaction).await?;
    let mut matched_folders = HashMap::new();
    for (index, (meeting_id, path)) in folders.into_iter().enumerate() {
        if let Some(source_folder) =
            approved_folder(Path::new(&path), profile, recordings.as_deref())?
        {
            if matched_folders
                .get(&source_folder)
                .is_some_and(|previous| previous != &path)
            {
                return Err(user_error(
                    "서로 다른 이전 녹음 경로가 같은 복사본을 가리킵니다. 회의별 원래 폴더 구조를 유지한 복사본을 선택하세요.",
                ));
            }
            let target = media.path().join(index.to_string());
            if copy_audio(&source_folder, &target).await? {
                matched_folders.insert(source_folder, path);
                sqlx::query("UPDATE meetings SET folder_path = ? WHERE id = ?")
                    .bind(target.to_string_lossy().as_ref())
                    .bind(meeting_id)
                    .execute(&mut *transaction)
                    .await?;
                continue;
            }
        }
        if !allow_missing_recordings {
            transaction.rollback().await?;
            connection.close().await?;
            return Err(user_error(
                "일부 회의의 녹음을 찾을 수 없습니다. 녹음 복사본을 선택하거나, 녹음 없이 가져오는 옵션을 켠 뒤 다시 시도하세요.",
            ));
        }
    }
    transaction.commit().await?;
    connection.close().await?;

    db.persist_noclobber(app_data.join("meeting_minutes.sqlite"))
        .map_err(|err| err.error)?;
    if !matched_folders.is_empty() {
        let _ = media.keep();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn copies_aac_recording_from_the_relocated_folder() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("relocated");
        let target = temp.path().join("imported");
        fs::create_dir(&source).unwrap();
        fs::write(source.join("recording.AAC"), b"recording bytes").unwrap();
        fs::write(source.join("private.txt"), b"not a recording").unwrap();

        assert!(copy_audio(&source.canonicalize().unwrap(), &target)
            .await
            .unwrap());
        assert_eq!(
            fs::read(target.join("recording.AAC")).unwrap(),
            b"recording bytes"
        );
        assert!(!target.join("private.txt").exists());
    }

    #[test]
    fn resolves_relocated_recordings_without_the_original_folder() {
        let temp = tempfile::tempdir().unwrap();
        let profile = temp.path().join("database-copy");
        let copy = temp.path().join("relocated-recordings");
        let recording = copy.join("team").join("meeting-123");
        fs::create_dir_all(&profile).unwrap();
        fs::create_dir_all(&recording).unwrap();
        fs::create_dir_all(copy.join("meeting-123")).unwrap();
        let original = temp.path().join("old").join("team").join("meeting-123");
        assert!(!original.exists());
        assert_eq!(
            approved_folder(
                &original,
                &profile.canonicalize().unwrap(),
                Some(&copy.canonicalize().unwrap())
            )
            .unwrap(),
            Some(recording.canonicalize().unwrap())
        );
    }

    #[test]
    fn prefers_an_exact_recording_inside_the_profile() {
        let temp = tempfile::tempdir().unwrap();
        let profile = temp.path().join("database-copy");
        let original = profile.join("meeting-123");
        let copy = temp.path().join("relocated-recordings");
        fs::create_dir_all(&original).unwrap();
        fs::create_dir_all(copy.join("meeting-123")).unwrap();
        assert_eq!(
            approved_folder(
                &original,
                &profile.canonicalize().unwrap(),
                Some(&copy.canonicalize().unwrap()),
            )
            .unwrap(),
            Some(original.canonicalize().unwrap()),
        );
    }

    #[test]
    fn treats_unapproved_absolute_recordings_as_unavailable() {
        let temp = tempfile::tempdir().unwrap();
        let original = temp.path().join("unrelated").join("meeting-123");
        let profile = temp.path().join("database-copy");
        let copy = temp.path().join("relocated-recordings");
        for folder in [&original, &profile, &copy] {
            fs::create_dir_all(folder).unwrap();
        }
        assert_eq!(
            approved_folder(
                &original,
                &profile.canonicalize().unwrap(),
                Some(&copy.canonicalize().unwrap()),
            )
            .unwrap(),
            None,
        );
    }

    #[test]
    fn rejects_relative_recording_paths_that_escape_the_profile() {
        let root = tempfile::tempdir().unwrap();
        let profile = root.path().join("profile");
        fs::create_dir(&profile).unwrap();
        assert!(approved_folder(Path::new("../outside"), &profile, None).is_err());
    }

    #[tokio::test]
    async fn imports_transcript_notes_and_summary_with_missing_recordings() {
        let root = tempfile::tempdir().unwrap();
        let profile = root.path().join("profile");
        let recordings = root.path().join("copied-recordings");
        let present = recordings.join("team").join("present");
        let destination = root.path().join("target");
        fs::create_dir(&profile).unwrap();
        fs::create_dir_all(&present).unwrap();
        fs::create_dir_all(recordings.join("team").join("empty")).unwrap();
        fs::create_dir(&destination).unwrap();
        fs::write(present.join("recording.AAC"), b"recording bytes").unwrap();

        let source = profile.join("meeting_minutes.sqlite");
        let mut original = SqliteConnection::connect_with(
            &SqliteConnectOptions::new()
                .filename(&source)
                .create_if_missing(true),
        )
        .await
        .unwrap();
        for migration in sqlx::migrate!("./migrations")
            .iter()
            .take_while(|m| m.version <= 20251229000000)
        {
            original
                .execute(sqlx::raw_sql(&migration.sql))
                .await
                .unwrap();
        }
        let old_recordings = root.path().join("old-recordings");
        for (id, old_folder) in [
            ("present", old_recordings.join("team/present")),
            ("absent", old_recordings.join("team/absent")),
            ("empty", old_recordings.join("team/empty")),
            ("empty-alias", old_recordings.join("backup/team/empty")),
        ] {
            sqlx::query("INSERT INTO meetings(id,title,created_at,updated_at,folder_path) VALUES (?,?,'old','old',?)")
                .bind(id)
                .bind(id)
                .bind(old_folder.to_str().unwrap())
                .execute(&mut original)
                .await
                .unwrap();
        }
        original
            .execute(sqlx::raw_sql(
                "INSERT INTO transcripts(id,meeting_id,transcript,timestamp)
                   VALUES ('t1','absent','기존 전사','old');
                 INSERT INTO meeting_notes(meeting_id,notes_markdown,created_at,updated_at)
                   VALUES ('absent','기존 메모','old','old');
                 INSERT INTO summary_processes(meeting_id,status,created_at,updated_at,result)
                   VALUES ('absent','completed','old','old','{\"markdown\":\"기존 회의록\"}');
                 INSERT INTO transcript_chunks(meeting_id,transcript_text,model,model_name,created_at)
                   VALUES ('absent','기존 전사','ollama','legacy','old');",
            ))
            .await
            .unwrap();
        original.close().await.unwrap();
        let original_bytes = fs::read(&source).unwrap();

        let error = import_community_profile(&source, Some(&recordings), &destination, false)
            .await
            .unwrap_err();
        assert!(
            matches!(error, sqlx::Error::Protocol(message) if message.contains("녹음을 찾을 수 없습니다"))
        );
        assert_eq!(fs::read_dir(&destination).unwrap().count(), 0);

        import_community_profile(&source, Some(&recordings), &destination, true)
            .await
            .unwrap();
        assert_eq!(fs::read(&source).unwrap(), original_bytes);
        let mut imported = SqliteConnection::connect_with(
            &SqliteConnectOptions::new().filename(destination.join("meeting_minutes.sqlite")),
        )
        .await
        .unwrap();
        let folders: Vec<(String, Option<String>)> =
            sqlx::query_as("SELECT id,folder_path FROM meetings ORDER BY id")
                .fetch_all(&mut imported)
                .await
                .unwrap();
        assert_eq!(
            &folders[..3],
            &[
                ("absent".into(), None),
                ("empty".into(), None),
                ("empty-alias".into(), None),
            ],
        );
        let audio = Path::new(folders[3].1.as_deref().unwrap()).join("recording.AAC");
        assert!(audio
            .canonicalize()
            .unwrap()
            .starts_with(destination.canonicalize().unwrap()));
        assert_eq!(fs::read(audio).unwrap(), b"recording bytes");
        assert_eq!(
            fs::read(present.join("recording.AAC")).unwrap(),
            b"recording bytes"
        );

        let (transcript, notes, summary, summary_input): (String, String, String, String) =
            sqlx::query_as(
                "SELECT transcript, notes_markdown, json_extract(result, '$.markdown'), transcript_text
                 FROM meetings m
                 JOIN transcripts t ON t.meeting_id = m.id
                 JOIN meeting_notes n ON n.meeting_id = m.id
                 JOIN summary_processes s ON s.meeting_id = m.id
                 JOIN transcript_chunks c ON c.meeting_id = m.id
                 WHERE m.id = 'absent' AND s.status = 'completed'",
            )
            .fetch_one(&mut imported)
            .await
            .unwrap();
        assert_eq!(transcript, "기존 전사");
        assert_eq!(notes, "기존 메모");
        assert_eq!(summary, "기존 회의록");
        assert_eq!(summary_input, transcript);
    }
}
