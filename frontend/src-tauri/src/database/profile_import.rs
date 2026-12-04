use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{Connection, Executor, SqliteConnection};
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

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
) -> sqlx::Result<PathBuf> {
    let original = if path.is_absolute() {
        path.to_owned()
    } else {
        profile.join(path)
    };

    if let Some(folder) = canonical_directory(&original)? {
        if folder.starts_with(profile) || recordings.is_some_and(|root| folder.starts_with(root)) {
            return Ok(folder);
        }
    }
    if let Some(root) = recordings {
        if let Some(folder) = relocated_folder(path, root)? {
            return Ok(folder);
        }
    }

    Err(user_error(
        "이전 녹음 폴더를 찾을 수 없습니다. 회의별 하위 폴더를 포함한 녹음 복사본을 선택하세요.",
    ))
}

fn canonical_directory(path: &Path) -> sqlx::Result<Option<PathBuf>> {
    match path.canonicalize() {
        Ok(resolved) => Ok(resolved.is_dir().then_some(resolved)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn relocated_folder(path: &Path, root: &Path) -> sqlx::Result<Option<PathBuf>> {
    use std::path::Component;

    // Keep the longest matching suffix of the old directory path. The prefix
    // may belong to a different drive or Windows user's profile.
    let tail = path
        .components()
        .skip_while(|component| matches!(component, Component::Prefix(_) | Component::RootDir))
        .collect::<PathBuf>();
    if !tail.components().all(|component| matches!(component, Component::Normal(_))) {
        return Ok(None);
    }
    let prefixes: Vec<_> = tail.ancestors().skip(1).collect();
    for ancestor in prefixes.into_iter().rev() {
        let suffix = tail.strip_prefix(ancestor).expect("ancestor prefix");
        if let Some(folder) = canonical_directory(&root.join(suffix))? {
            if folder.starts_with(root) {
                return Ok(Some(folder));
            }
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
    sqlx::migrate!("./migrations").run_direct(&mut connection).await?;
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
        let source_folder = approved_folder(Path::new(&path), profile, recordings.as_deref())?;
        if let Some(previous) = matched_folders.insert(source_folder.clone(), path.clone()) {
            if previous != path {
                return Err(user_error(
                    "서로 다른 이전 녹음 경로가 같은 복사본을 가리킵니다. 회의별 원래 폴더 구조를 유지한 복사본을 선택하세요.",
                ));
            }
        }
        let target = media.path().join(index.to_string());
        if copy_audio(&source_folder, &target).await? {
            sqlx::query("UPDATE meetings SET folder_path = ? WHERE id = ?")
                .bind(target.to_string_lossy().as_ref())
                .bind(meeting_id)
                .execute(&mut *transaction)
                .await?;
        }
    }
    transaction.commit().await?;
    connection.close().await?;

    db.persist_noclobber(app_data.join("meeting_minutes.sqlite"))
        .map_err(|err| err.error)?;
    let _ = media.keep();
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

        assert!(copy_audio(&source.canonicalize().unwrap(), &target).await.unwrap());
        assert_eq!(fs::read(target.join("recording.AAC")).unwrap(), b"recording bytes");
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
            approved_folder(&original, &profile.canonicalize().unwrap(), Some(&copy.canonicalize().unwrap())).unwrap(),
            recording.canonicalize().unwrap()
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
            original.canonicalize().unwrap(),
        );
    }

    #[test]
    fn rejects_unrelated_absolute_recordings() {
        let temp = tempfile::tempdir().unwrap();
        let original = temp.path().join("unrelated").join("meeting-123");
        let profile = temp.path().join("database-copy");
        let copy = temp.path().join("relocated-recordings");
        for folder in [&original, &profile, &copy] {
            fs::create_dir_all(folder).unwrap();
        }
        assert!(approved_folder(&original, &profile.canonicalize().unwrap(), Some(&copy.canonicalize().unwrap())).is_err());
    }
}
