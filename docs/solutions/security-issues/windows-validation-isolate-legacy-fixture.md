---
title: "Prepare Windows legacy fixtures before running a candidate"
date: "2026-12-05"
category: security-issues
module: "Windows release validation"
problem_type: security_issue
component: tooling
symptoms:
  - "The Windows validation controller launched a legacy helper from a directory writable by the test account"
  - "The candidate could run before the expected legacy profile was captured"
root_cause: test_isolation
resolution_type: workflow_improvement
severity: high
tags: [windows, installer, fixtures, release-validation]
---

# Prepare Windows legacy fixtures before running a candidate

The official installer hash identifies the installer downloaded for the compatibility check. Files it installs inherit the permissions of the target directory. The Windows verifier used to install the candidate and the official release under the same disposable account, then run the installed FFmpeg from the validation controller. Both the trusted helper's execution identity and the order of fixture preparation mattered.

## Solution

[The Windows runner](../../../scripts/windows-validation/run-installed-checks.ps1) initializes the official release first. It runs the legacy fixture preparation step before starting the candidate installer, and grants the disposable account read access to the prepared inputs. [The desktop check](../../../scripts/windows-validation/installed-check.mjs) launches the legacy helper through the disposable-account launcher when running on that runner. The controller compares the migrated profile with the expected rows and audio hashes after opening the installed candidate.

A local preparation run produced three synthetic meetings, 122 transcript rows and one AAC recording without starting the candidate. On the hosted Windows runner, a short command launched with the disposable account, while the nested encoded PowerShell command failed with Windows error 87. The controller now passes a short path to a per-launch request file. A separate run installed the pinned official release and confirmed that the account could read the launcher and inputs while Windows denied write access. [Hosted fixture check](https://github.com/tepero80/meetily-ko/actions/runs/47468177469)

On the hosted Windows desktop, the controller could register a reference notification icon in its own Explorer session while the disposable account could not. With Explorer running as that account, Windows returned the icon bounds of the installed app even though the accessibility tree still omitted its name. The verifier checks the icon window owner, resolves its bounds through Explorer, and right-clicks it as the standard user. It accepts Korean labels only from a visible native menu owned by the installed executable. The evidence directory stays under the controller account. [Two-account observation](https://github.com/tepero80/meetily-ko/actions/runs/47479696254) · [Installed menu check](https://github.com/tepero80/meetily-ko/actions/runs/47480686474)

## Prevention

When adding a helper to a Windows release check, review its execution identity, the permissions of its installed directory, and when the expected output becomes read-only. Keep those checks alongside the installer digest verification.
