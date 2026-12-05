param([Parameter(Mandatory)] [string] $Candidate)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$repo = (Resolve-Path -LiteralPath $Candidate).Path
$trusted = Split-Path (Split-Path $PSScriptRoot)
$artifact = Join-Path $env:RUNNER_TEMP 'meetily-candidate-installer'
New-Item -ItemType Directory -Path $artifact | Out-Null
if ((git -C $repo rev-parse HEAD) -ne $env:MEETILY_CANDIDATE_SHA) {
    throw 'The checkout does not match the merge candidate.'
}

Push-Location $repo
try {
    pnpm --dir (Join-Path $trusted 'frontend') install --frozen-lockfile --ignore-scripts
    $env:CMAKE_PROJECT_INCLUDE = (Join-Path $repo '.github/force-portable-ggml.cmake').Replace('\', '/')
    $env:RUSTFLAGS = '-C target-cpu=x86-64-v2'
    cargo build --locked --release -p llama-helper
    New-Item -ItemType Directory -Path 'frontend/src-tauri/binaries' -Force | Out-Null
    $sidecar = 'frontend/src-tauri/binaries/llama-helper-x86_64-pc-windows-msvc.exe'
    Copy-Item -LiteralPath 'target/release/llama-helper.exe' -Destination $sidecar
    Set-Location -LiteralPath 'frontend'
    pnpm install --frozen-lockfile
    node "$trusted/frontend/scripts/check-korean-ui.cjs" (Join-Path $repo 'frontend/src')
    $overlay = Join-Path $env:RUNNER_TEMP 'unsigned-validation.json'
    '{"bundle":{"createUpdaterArtifacts":false,"windows":{"signCommand":null}}}' |
        Set-Content -LiteralPath $overlay -Encoding utf8
    # Windows loads the verified ONNX Runtime DLLs bundled by build/onnxruntime.rs.
    $env:ORT_SKIP_DOWNLOAD = '1'
    pnpm exec tauri build --bundles nsis --config $overlay
} finally {
    Pop-Location
}

$installers = @(Get-ChildItem -LiteralPath "$repo/target/release/bundle/nsis" -Filter '*.exe' -File)
if ($installers.Count -ne 1) { throw 'Expected exactly one candidate Windows installer.' }
$installer = $installers[0]
Copy-Item -LiteralPath $installer.FullName -Destination "$artifact/meetily-setup.exe"
$digest = (Get-FileHash -LiteralPath $installer.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
"installerSha256=$digest" | Out-File -LiteralPath $env:GITHUB_OUTPUT -Append -Encoding utf8
