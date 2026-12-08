# Apple Silicon Mac에서 Meetily KO 사용하기

이 시험판은 Apple Silicon용입니다. GitHub에 로그인한 뒤 [macOS 빌드 목록](https://github.com/tepero80/meetily-ko/actions/workflows/build-macos.yml)에서 사용할 커밋의 성공한 release 실행을 선택하세요. 실행 하단의 `meetily-macos-aarch64-release-…` 아티팩트를 내려받아 압축을 풉니다. DMG와 `SHA256SUMS`가 있는 폴더에서 `shasum -a 256 -c SHA256SUMS`를 실행하면 파일을 확인할 수 있습니다.

DMG를 열고 **Meetily KO**를 응용 프로그램 폴더로 복사한 뒤 Finder에서 엽니다. 기본 시험 빌드는 ad hoc 서명을 사용합니다. Apple 공증이 필요한 관리 기기에서는 조직의 설치 정책을 확인하세요.

초기 설정에서 Whisper 모델을 내려받고 한국어를 선택합니다. 파일로 먼저 써 보려면 녹음 권한 설정을 건너뛰고 한국어 음성 파일을 가져옵니다. 전사를 저장한 뒤 **회의록 작성**을 누르면 설정한 Codex CLI가 실행됩니다. 터미널에서 `codex login status`로 사용할 계정을 확인하세요. 음성은 이 컴퓨터에서 전사하고, 회의록 작성 시 전사문은 Codex 서비스로 전송됩니다.

Finder가 확인하는 CLI 경로에는 `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`이 포함됩니다. nvm 등 별도 경로에 설치했다면 앱을 종료하고, Codex가 동작하는 터미널에서 다음 명령으로 여세요.

```sh
MEETILY_CODEX_PATH="$(command -v codex)" "/Applications/Meetily KO.app/Contents/MacOS/meetily"
```

실제 회의를 녹음하려면 macOS의 **시스템 설정 → 개인정보 보호 및 보안**에서 마이크와 시스템 오디오 녹음 접근을 허용하세요. 시험 후에는 회의를 다시 열어 전사와 회의록을 확인할 수 있습니다. 이 포크의 앱 데이터는 `~/Library/Application Support/com.meetily.ko`에 저장됩니다.

### 자동 검증 범위

빌드 작업은 Apple Silicon에서 DMG를 마운트해 복사한 앱의 서명, 동봉 도구, 첫 실행과 재실행을 검사합니다. 공개 한국어 음성은 같은 소스에서 빌드한 Whisper 엔진으로 검사합니다. 내장 마이크와 회의 앱의 동시 녹음, macOS의 권한 선택, 개인 Codex 계정의 응답은 실제 사용자 환경에서 확인할 항목입니다.
