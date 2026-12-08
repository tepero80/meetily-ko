//! Native command acceptance driver for scripts/macos-validation/speech.py.
use anyhow::{anyhow, ensure, Context, Result};
use app_lib::{
    audio::{import::start_import, recording_preferences::get_default_recordings_folder},
    database::manager::DatabaseManager,
    state::AppState,
    summary::commands::{api_generate_codex_summary, api_get_summary},
    whisper_engine::{WhisperEngine, WHISPER_ENGINE},
};
use std::{env, fs, path::PathBuf, sync::Arc, time::Duration};
use tauri::Manager;
use uuid::Uuid;

#[tokio::main]
async fn main() -> Result<()> {
    let mut args = env::args().skip(1);
    let mode = args.next().context("expected import, generate or reopen")?;
    let root = PathBuf::from(env::var("MEETILY_TEST_ROOT")?).canonicalize()?;
    let recordings = root.join("Movies/meetily-recordings");
    fs::create_dir_all(&recordings)?;
    ensure!(
        get_default_recordings_folder().canonicalize()? == recordings,
        "expected isolated recordings directory"
    );
    let db = root.join("meeting_minutes.sqlite");
    let legacy = root.join("meeting_minutes.db");
    let app = tauri::test::mock_app();
    app.manage(AppState {
        db_manager: DatabaseManager::new(db.to_str().unwrap(), legacy.to_str().unwrap()).await?,
    });
    let handle = app.handle();
    if mode == "import" {
        let engine = WhisperEngine::new_with_models_dir(Some(root.join("models")))?;
        *WHISPER_ENGINE.lock().unwrap() = Some(Arc::new(engine));
        let mut ids = Vec::new();
        for wav in args {
            let result = start_import(
                handle.clone(), wav, format!("한국어 음성 {}", ids.len() + 1),
                Some("ko".into()), Some("large-v3-turbo".into()), Some("localWhisper".into()),
            ).await?;
            ensure!(result.segments_count > 0, "no transcript segments persisted");
            ids.push(result.meeting_id);
        }
        fs::write(root.join("meeting-ids.json"), serde_json::to_vec(&ids)?)?;
        return Ok(());
    }
    let id = args.next().context("expected meeting ID")?;
    if mode == "generate" {
        let request = Uuid::new_v4().to_string();
        let submit = |request| api_generate_codex_summary(app.state(), id.clone(), request, None);
        let first = submit(request.clone()).await.map_err(|e| anyhow!(e))?;
        let duplicate = submit(request).await.map_err(|e| anyhow!(e))?;
        ensure!(first.process_id == duplicate.process_id, "duplicate request started another generation");
        let busy = submit(Uuid::new_v4().to_string()).await.unwrap_err();
        ensure!(busy.contains("작성 중"), "{busy}");
        fs::write(root.join("finish-codex"), "")?;
    } else {
        ensure!(mode == "reopen", "unknown driver mode");
    }
    tokio::time::timeout(Duration::from_secs(45), async {
        loop {
            let result = api_get_summary(handle.clone(), app.state(), id.clone(), None)
                .await.map_err(|e| anyhow!(e))?;
            if result.status == "completed" {
                let data = result.data.context("missing stored summary")?;
                ensure!(data["markdown"] == "한국어 회의록 검증 결과", "unexpected saved summary");
                return Ok(());
            }
            ensure!(mode == "generate" && matches!(result.status.as_str(), "processing" | "pending"),
                "unexpected summary state: {} {:?}", result.status, result.error);
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }).await?
}
