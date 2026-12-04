# Manual Codex summary integration check

Run from the app checkout on a Windows test profile with the candidate installed. Use synthetic meeting text and no company data.

```powershell
$fixtureDir = Join-Path $env:TEMP 'meetily-codex-v4'
New-Item -Path $fixtureDir -ItemType Directory -Force | Out-Null
$env:MEETILY_CODEX_PATH = Join-Path $fixtureDir 'codex.exe'
$env:MEETILY_CODEX_TEST_LOG = Join-Path $fixtureDir ('calls-' + [guid]::NewGuid() + '.txt')
$env:MEETILY_CODEX_TEST_LAST_SEGMENT = '최종 확인 발화'
$source = (Resolve-Path 'scripts/windows-validation/codex-double.cs').Path
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /codepage:65001 "/out:$env:MEETILY_CODEX_PATH" $source
```

Launch the candidate executable from this shell so it inherits the fixture environment. Select Codex CLI in summary settings. Record or import a short Korean fixture, append the marker to the last saved transcript row through the editor, and revisit the meeting. The call log should still be absent. Start the summary and rapidly click or press the button again. Expect exactly one line equal to `started`, one input line ending in `True`, and the Korean Markdown on the correct meeting. Save the input hash with the candidate's installer hash. Exit the candidate, launch it again from the same terminal and open the same meeting. The same Markdown should appear and the count should still be one.

Repeat with a previous profile that had automatic summaries enabled. Once finished, close this shell. The executable override applies only to processes started from this shell. Test an actual signed-in Codex CLI with a synthetic input separately.
