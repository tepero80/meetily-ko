---
title: "Diagnose a missing MSVC linker before rebuilding the Windows desktop app"
date: "2026-12-04"
category: build-errors
module: "Windows desktop build"
problem_type: build_error
component: tooling
symptoms:
  - "Cargo could not find link.exe for the Windows MSVC target"
  - "The Visual Studio Build Tools installer exited with 1602"
root_cause: missing_tooling
resolution_type: environment_setup
severity: high
tags: [windows, rust, msvc, lld-link, tauri]
---

# Diagnose a missing MSVC linker before rebuilding the Windows desktop app

## Problem

On Windows x64, Cargo could not link the Meetily desktop app after a Visual Studio Build Tools installation attempt. The immediate goal was a runnable local executable for desktop verification.

## Symptoms

- The installation attempt exited with `1602` and Cargo reported that it could not find `link.exe`. Check which installer emitted the exit code when interpreting it. [Windows Installer error codes](https://learn.microsoft.com/en-us/windows/win32/msi/error-codes)
- After selecting LLVM's `lld-link.exe`, the native helper build reported missing `msvcrtd.lib` in one attempt and unresolved OpenMP symbols such as `__kmpc_global_thread_num` in another.

## What Didn't Work

- Retrying the full Tauri build with no usable linker repeated the toolchain failure. `cargo check` can diagnose Rust compilation issues while skipping final code generation. [Cargo check documentation](https://doc.rust-lang.org/cargo/commands/cargo-check.html)
- Selecting `lld-link.exe` alone left native CMake builds to choose their runtime and OpenMP library. The portable SDK inventory contained the release CRT. A native Debug configuration requested a library that inventory did not contain.

## Solution

Start with the [standard Windows source build](../../BUILDING.md). In the shell that runs Cargo, confirm the Rust host triple with `rustc -vV`, verify the build targets `x86_64-pc-windows-msvc`, and resolve the intended linker. If the C++ workload is already installed, try the x64 Visual Studio Developer PowerShell first.

For the portable recovery, stage x64 Windows SDK and Microsoft CRT headers and libraries in a separate workspace, using an organization-approved source such as `xwin`. Stage LLVM alongside them. With `rustc` already on `PATH`, set `$llvmBin` to LLVM's `bin` directory and `$sdkRoot` to the staged CRT and SDK root. Run this probe before building Meetily. [LLVM linker support](https://lld.llvm.org/windows_support.html) · [xwin](https://github.com/Jake-Shadle/xwin)

```powershell
$env:Path = "$llvmBin;$env:Path"
$env:LIB = @(
    (Join-Path $sdkRoot 'crt/lib/x86_64')
    (Join-Path $sdkRoot 'sdk/lib/ucrt/x86_64')
    (Join-Path $sdkRoot 'sdk/lib/um/x86_64')
) -join ';'
$linker = Join-Path $llvmBin 'lld-link.exe'
$env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER = $linker

$probeDir = Join-Path $env:TEMP ('meetily-link-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $probeDir | Out-Null
$probeSource = Join-Path $probeDir 'main.rs'
$probeExe = Join-Path $probeDir 'probe.exe'
Set-Content -LiteralPath $probeSource -Value 'fn main() {}' -Encoding utf8
rustc $probeSource --target x86_64-pc-windows-msvc -C "linker=$linker" -o $probeExe
if ($LASTEXITCODE) { throw "Rust link probe failed ($LASTEXITCODE)" }
& $probeExe
if ($LASTEXITCODE) { throw "Windows launch probe failed ($LASTEXITCODE)" }
```

For the app build, use the Rust version pinned in the [Windows build workflow](../../../.github/workflows/build-windows.yml). Supply CMake with `clang-cl`, the SDK and CRT include paths, LLVM's resource tools, and Ninja. The working local setup used `MultiThreadedDLL` and a Release configuration for CMake compiler probes. It put the LLVM OpenMP import library `libomp.lib` on the linker search path, built the release `llama-helper` with `cargo rustc --release --locked -p llama-helper -- -l dylib=libomp`, and made the matching `libomp.dll` available when launching. Follow the [sidecar staging layout](../../BUILDING.md#first-run-sidecar-setup) and the runtime resources from the [Tauri build script](../../../frontend/src-tauri/build.rs) and [Windows bundle configuration](../../../frontend/src-tauri/tauri.windows.conf.json).

For a debug build with a fresh frontend export, run `pnpm exec tauri build --debug --no-bundle` from `frontend/`. The retained log from the recovered build shows a debug `meetily.exe` and has no record of a fresh frontend export. The resulting executable opened the Korean app window. The later smoke run imported three public Korean samples and restored the saved summary after a restart. That verified a local executable. Installer validation requires the NSIS build and a clean Windows profile.

## Why This Works

The MSVC Rust target needs a compatible linker and the target SDK and CRT libraries. Resolving `lld-link.exe`, linking the probe, and running it check those dependencies before Tauri or application code enters the build. The native sidecar and Whisper have their own C/C++ build and runtime dependencies. Apply the project's [CPU portability settings](../../BUILDING.md#windows-distribution-builds) to the native build when its output must run on other hosts.

## Prevention

- Keep the link-and-launch probe as the first check when the Windows linker is unavailable. An error mentioning `msvcrtd.lib` points to the native CRT configuration or SDK library inventory. Unresolved `__kmpc_*` symbols point to the OpenMP link step.
- Record separate evidence for linking, launching the Tauri window, and exercising the app path. When using an export cache, rebuild it from the source under test before treating the window check as evidence for UI changes.

## Related Issues

- [Meetily Windows build and sidecar prerequisites](../../BUILDING.md)
