# Windows verification inputs

Run the app checks in a disposable Windows x64 user profile with Python 3.11 or later. Use the project setup and sidecar instructions for the candidate NSIS build. Record the candidate commit and the installer SHA-256 before installing it. [Meetily build instructions](../../docs/BUILDING.md)

## 일반 PR 검증

GitHub Actions의 **Validation Check**에서 main을 선택하고 PR 번호를 입력한다. CLI에서는 아래 명령의 42를 열린 PR 번호로 바꾼다.

```sh
gh workflow run pr-main-check.yml --repo tepero80/meetily-ko --ref main -f pr_number=42
```

실행 요약에서 main·PR head·병합 후보 SHA, 설치본 SHA-256, 네 검사 결과를 확인한다. 같은 실행의 Artifacts에 설치본과 화면·JSON 증거가 14일간 보관된다. 앱의 네트워크를 차단한 한국어 전사는 공개 표본 115자에서 CER 0%를 요구한다. PR이나 main이 변경되면 새로 실행한다. 오류를 재검사할 때도 전체 실행을 시작해 설치본과 증거의 시도를 일치시킨다.

이 경로는 읽기 전용이다. 공식 릴리스 확인·승격은 별도 워크플로에서 수행한다. 이 워크플로 자체를 변경한 경우 관리자가 검토한 같은 저장소의 PR head를 명시적으로 선택해 병합 전에 시험할 수 있다. 이때 설치본 검증 스크립트와 기준 데이터는 여전히 PR의 main 기준 커밋에서 읽는다.

일반 PR의 병합을 승인받으면 대상 저장소·PR 번호·대상 브랜치를 확인한다. 병합 직전에 main과 PR head를 검증 결과와 대조하고, 검증한 head를 지정해 GitHub 일반 병합을 실행한다. 병합 뒤에는 두 부모 커밋과 파일 트리가 검증 후보와 일치하는지 확인한다.

## Windows build prerequisites

The Tauri CLI probes MSVC, the Windows SDK, Rust and WebView2. On a Windows machine missing the C++ workload, install from an elevated prompt and reopen the terminal. The workstation also needs Git, Node, pnpm 9.15.9, and the build project's CMake and sidecar tools. [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/) · [Microsoft installer arguments](https://learn.microsoft.com/en-us/visualstudio/install/use-command-line-parameters-to-install-visual-studio?view=visualstudio)

```powershell
winget install --exact --id Microsoft.VisualStudio.2022.BuildTools --override '--wait --passive --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended'
winget install --exact --id Rustlang.Rustup
rustup default stable-msvc
```

```powershell
# From frontend/
corepack pnpm@9.15.9 install --frozen-lockfile
corepack pnpm@9.15.9 exec tauri info
```

The installed check captures the Korean NSIS welcome screen and opens the installed app twice. It exercises first run, the missing-device permission guidance, model setup, recording and the resulting meeting, import, transcript search, minutes, Markdown clipboard export, preferences, the native tray menu and error states with synthetic data. The permission-guidance case substitutes an empty audio-device inventory in WebView2 without changing Windows permissions or capturing audio. The tray and installer captures need an interactive Windows desktop. On a disposable GitHub-hosted VM the verifier starts Explorer as the test account so the installed app can register its notification icon. The controller verifies the executable that owns the opened menu. A missing capture or untranslated text in a rendered alert, toast or status leaves the installed UI check failed.

## Previous profile

With the previous installed version, create two synthetic meetings. Save a Korean title, timed segments and speaker names, notes, a readable summary and an audio file. Leave the second meeting without a summary. Exit the app before preserving the baseline folder. Preserve the media along with `meeting_minutes.sqlite`.

Copy or import the baseline into a second folder through the candidate's app-data path. Open both meetings and play the known sample, then exit and reopen. Run this read-only comparison after reopening to catch missing or duplicated rows, changed notes or summary, and broken media references. The baseline and candidate folders must each contain their own audio files. The script covers database and file preservation. Playback and visible UI behavior are separate observations.

```powershell
python scripts/windows-validation/profile_check.py $baselineProfile $candidateProfile
```

## Korean speech fixture

The manifest pins three Google FLEURS `ko_kr` development utterances and their reference text under CC BY 4.0. The helper verifies the archive and each original WAV, then converts the original float WAVs to mono 16-bit PCM at the same 16 kHz sample rate. [Original dataset and attribution](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd/data/ko_kr)

```powershell
$fixture = Get-Content scripts/windows-validation/fleurs-ko-dev.json -Raw | ConvertFrom-Json
curl.exe --fail --location --output korean-dev.tar.gz $fixture.archive
python scripts/windows-validation/fleurs_check.py prepare korean-dev.tar.gz korean-samples
```

In the test profile, download the multilingual local Whisper model before the offline run and record its hash. With network access off for the app, use its import UI to transcribe each of the prepared WAVs with Korean selected. Record the three resulting meeting IDs by sample ID, close the app, and reopen those meetings. Save the evidence that the version under test performed a local import. Score the persisted transcripts with the threshold fixed from the first accepted **app** baseline. The script requires all three meetings, visible Korean text, and the final phrase of sample `1559`.

```powershell
python scripts/windows-validation/fleurs_check.py score-db $candidateDatabase --meeting "1648=$meeting1648" --meeting "1574=$meeting1574" --meeting "1559=$meeting1559" --max-cer $approvedCerPercent
```

For PR #1 the approved installed-app ceiling is 0% CER across the three pinned samples (115 normalized reference characters). Record the measured edit count and use `MEETILY_WHISPER_MAX_CER=0` for this acceptance run.

An independent Windows smoke test ran the three prepared files through the official Whisper.cpp v1.8.3 CPU CLI with `ggml-small.bin` (`1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b`) in Korean. The output retained the final phrase and had 5 character edits over 115 reference characters (4.35%). This result covers the fixture and Whisper model. The required app check uses the installed candidate's decoding, Whisper and SQLite paths. [Whisper.cpp v1.8.3](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.8.3)

## Manual summary and upstream update gate

Use the [Windows Codex test executable](manual-summary.md) to observe actual process launches from the installed app. Run `node frontend/scripts/check-korean-ui.cjs` for the static UI prerequisite and inspect the installed screens for text rendered at runtime.

```powershell
node --test scripts/upstream-gate.test.mjs
```

The suite uses a disposable bare repository and exercises the GitHub promotion decision without writing to GitHub. Each failed or absent Windows check holds the update. Moved targets, stale or mismatched artifacts, missing scenario results, and an absent strict ruleset with an empty bypass list also hold it. The local ref-race test exercises the same atomic push used by the workflow.

The [scheduled update workflow](../../.github/workflows/upstream-update.yml) prepares a PR against current main, builds an unsigned NSIS candidate and verifies the installer on a separate Windows runner. The installer and app run as a disposable standard user. The trusted controller checks evidence from the same run and attempt against the candidate SHA and installer digest before publishing `meetily/upstream-windows`. A release that changes the workflow, validation code, or fixtures is held before the candidate is published for independent review.

Before enabling automatic promotion, run the workflow once with `MEETILY_UPSTREAM_AUTO_MERGE` unset and inspect the Windows evidence. Confirm that the repository permits GitHub Actions to create PRs, that the expected GitHub Actions app publishes the check, and that the active `main` ruleset requires it in strict mode with no bypass for the workflow actor. Set `MEETILY_UPSTREAM_STATUS_APP_ID` to that rule's actual integration ID and `MEETILY_WHISPER_MAX_CER` to the approved installed-app baseline ceiling. Confirm failure and missing evidence block a disposable PR before setting `MEETILY_UPSTREAM_AUTO_MERGE` to `enabled`.

The installed check initializes a fresh database with the pinned official v0.5.0 executable and seeds synthetic rows into a disposable copy. Its legacy fixture includes one relocated AAC recording and one meeting whose recording folder is missing. It checks that importing without consent leaves the destination database absent and that an explicit text-only import keeps the missing-media meeting's transcript and summary along with the intact AAC. It checks fixture-defined values and hashes, including the unchanged legacy source, before and after restarting. Keep the legacy source and relocated AAC recording outside the candidate app profile.

The recording finalization case needs a disposable audio loopback setup. Configure `MEETILY_TEST_RECORDING_MIC` and `MEETILY_TEST_RECORDING_SYSTEM` with the runner's test device names and route default Windows playback to the chosen output so the sample plays into the fixture. The check starts and stops the actual recording from the app, follows the app's navigation to the saved meeting, and verifies the last spoken phrase in the committed transcript with zero Codex calls. Without the loopback setup, recovery, manual Codex and restart observations can still run, and the required recording check remains failed. Do not send captured recordings to a live provider from this runner.

Promotion uses a fast-forward push of the verified two-parent revision with an explicit lease against the verified `main` SHA. The workflow uses its own credential for the push and ordinary branch rules still apply. If GitHub hides the bypass list, the optional `MEETILY_RULESET_INSPECTION_TOKEN` in the trusted finishing job can read the ruleset; the controller uses it only for that read. Missing evidence that the list is empty holds promotion. Verify that the repository accepts a protected fast-forward from the workflow credential without bypass. A rule requiring the PR merge mechanism can reject this path, in which case automatic promotion must remain disabled.
