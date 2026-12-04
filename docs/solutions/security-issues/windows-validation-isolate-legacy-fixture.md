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

A local preparation run produced three synthetic meetings, 122 transcript rows and one AAC recording without starting the candidate. The hosted runner still needs to exercise the disposable-account and Windows ACL behavior.

## Prevention

When adding a helper to a Windows release check, review its execution identity, the permissions of its installed directory, and when the expected output becomes read-only. Keep those checks alongside the installer digest verification.
