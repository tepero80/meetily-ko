# Windows verification inputs

Run the app checks in a disposable Windows x64 user profile with Python 3.11 or later. Use the project setup and sidecar instructions for the candidate NSIS build. Record the candidate commit and the installer SHA-256 before installing it. [Meetily build instructions](../../docs/BUILDING.md)

## 일반 PR 검증

먼저 `tepero80/meetily-ko`의 현재 `main`(base)과 PR 병합 후보를 비교한다. 변경된 모든 경로와 파일 모드, PR이 사용자에게 약속하는 동작을 보고 검사를 선택한다.

| 무엇이 바뀌었나 | 무엇을 확인하나 |
|---|---|
| 일반 파일인 [README](../../README.md)와 [Windows 사용자 시험 안내](../../docs/windows-user-trial.md) 중 하나 또는 둘만 추가하거나 본문을 수정했다. | 아래 문서 검증으로 변경된 주장을 확인한다. 패키징 설정이나 문서를 읽는 코드가 달라졌다면 [빌드 스크립트](build-candidate.ps1), [Next 설정](../../frontend/next.config.js), [Tauri 설정](../../frontend/src-tauri/tauri.conf.json)과 [Windows 리소스](../../frontend/src-tauri/tauri.windows.conf.json)를 따라 두 파일의 포함 여부를 다시 확인한다. |
| 파일을 이동·삭제했거나 모드를 바꿨다. 심볼릭 링크 또는 다른 경로가 섞였다. | 위 두 파일용 기준을 벗어나므로 전체 변경을 개별 검토한다. 운영 안내의 명령은 [PR #5](https://github.com/tepero80/meetily-ko/pull/5)처럼 실제 대상과 입력을 조회해 확인할 수 있다. |
| 앱, 모델, 설치 리소스, 빌드 또는 검사 코드가 바뀌었다. 문서가 설치본에 포함되는지 판별하기 어렵다. | 아래 Windows 설치본 검증을 수행한다. |

### 문서와 근거를 검증할 때

- 변경된 상대 링크는 후보 트리에서 열고, 명령은 대상 저장소·브랜치·입력을 확인한다. 설치본을 안내한다면 원본 Actions 실행과 시도 번호, 다운로드 가능 여부와 만료 시각을 확인한다. ZIP 안의 EXE 해시를 같은 실행의 증거와 대조한다. 링크나 해시가 잘못됐으면 바로잡고 재확인한다. 배포할 후보가 필요한데 유효한 설치본이 없으면 새로 빌드해 검증한다.
- 이전 Windows 결과를 인용할 때는 그 증거의 병합 후보와 실제 병합의 두 부모·파일 트리를 대조하고 이후 제품 입력의 변경을 확인한다. 수동 실행의 `head_sha`는 워크플로를 실행한 커밋일 수 있다. 성공과 해시는 시험한 설치본에 귀속한다. 실제 로그인으로 설치 앱에서 생성·재열람했다는 주장에는 그 설치본의 사용자 인수 기록이 필요하다. 테스트용 Codex, 앱 밖의 CLI 또는 DB 검사만 했다면 확인한 단계까지만 적는다.
- 예를 들어 [PR #4](https://github.com/tepero80/meetily-ko/pull/4/files)의 문서 두 개는 당시의 [PR #2 설치본 검사](https://github.com/tepero80/meetily-ko/actions/runs/47500540022)와 [PR #3의 중간 변경](https://github.com/tepero80/meetily-ko/pull/3/files)을 대조해 검토할 수 있다. 같은 PR에 Windows 번들 설정 수정이 들어가면 전체 설치본 검사로 전환한다.

PR 본문의 **Verification**에 대상 저장소와 base·head SHA, 선택한 검사와 이유, 확인한 파일·주장·결과, 인용한 원본 실행을 남긴다. 검사 시작부터 결과까지의 경과 시간과 리뷰에서 다시 요청받은 검사도 기록한다. [PR #4의 전체 검사](https://github.com/tepero80/meetily-ko/actions/runs/47598834285)는 73분 57초 걸렸다. 비교할 때 CI 실행 시간과 사람이 직접 검토한 시간을 구분한다. 병합 직전 base나 head가 바뀌면 새 후보로 다시 판정하고 검토한 head를 지정해 병합한다.

### Windows 설치본을 검증할 때

GitHub Actions의 **Validation Check**에서 main을 선택하고 PR 번호를 입력한다. CLI에서는 아래 명령의 42를 열린 PR 번호로 바꾼다.

```sh
gh workflow run pr-main-check.yml --repo tepero80/meetily-ko --ref main -f pr_number=42
```

실행 요약에서 main·PR head·병합 후보 SHA, 설치본 SHA-256, 네 검사 결과를 확인한다. 같은 실행의 Artifacts에 설치본과 화면·JSON 증거가 14일간 보관된다. 앱의 네트워크를 차단한 한국어 전사는 공개 표본 115자에서 CER 0%를 요구한다. PR이나 main이 변경되면 새로 실행한다. 오류를 재검사할 때도 전체 실행을 시작해 설치본과 증거의 시도를 일치시킨다.

이 경로는 읽기 전용이다. 공식 릴리스 확인·승격은 별도 워크플로에서 수행한다. 이 워크플로 자체를 변경한 경우 관리자가 검토한 같은 저장소의 PR head를 명시적으로 선택해 병합 전에 시험할 수 있다. 이때 설치본 검증 스크립트와 기준 데이터는 여전히 PR의 main 기준 커밋에서 읽는다.

검사 코드나 기준 데이터가 바뀌면 변경한 검사도 해당 환경에서 직접 실행하고 PR에 검토한 head와 결과를 남긴다. 설치본 검증 실행에서는 어떤 버전의 검사기가 쓰였는지 구분해 기록한다.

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
