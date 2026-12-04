export const requiredWindowsScreens = [
  'installer-korean', 'initial-korean', 'profile-import-korean', 'profile-import-error', 'setup-korean', 'model-setup-korean',
  'home-korean', 'permissions-korean', 'recording-korean', 'recording-saved-korean', 'import-korean',
  'search-korean', 'export-korean', 'tray-korean', 'preferences-korean', 'recording-settings-korean',
  'transcription-settings-korean', 'summary-settings-korean', 'advanced-settings-korean',
  'legacy-transcript', 'legacy-summary', 'unfinished-summary', 'generated-summary', 'restored-summary', 'summary-error',
];

export function requiredWindowsEvidence(name, metrics) {
  if (!metrics) return false;
  switch (name) {
    case 'windows-install-korean-ui':
      return metrics.installed === true && Array.isArray(metrics.screens) &&
        metrics.screens.length === requiredWindowsScreens.length &&
        metrics.screenFailures && Object.keys(metrics.screenFailures).length === 0 &&
        Array.isArray(metrics.runtimeViolations) && metrics.runtimeViolations.length === 0 &&
        requiredWindowsScreens.every(screen => metrics.screens.includes(screen));
    case 'existing-meeting-data':
      return metrics.release === 'v0.5.0' && metrics.originalUnchanged === true &&
        metrics.resumed === true && metrics.relocatedAac === true && metrics.missingRecordingTextPreserved === true;
    case 'offline-korean-whisper':
      return metrics.passed === true && metrics.networkBlocked === true;
    case 'manual-codex-summary':
      return metrics.before === 0 && metrics.afterDoubleClick === 1 && metrics.afterRelaunch === 1 &&
        metrics.afterFailure === 2 && metrics.afterRetry === 3 && metrics.recoveryCommitted === true &&
        metrics.recordingFinalization?.openedFromStop === true && metrics.recordingFinalization.lastPhrasePersisted === true &&
        metrics.recordingFinalization.beforeStop === 0 && metrics.recordingFinalization.beforeCommit === 0 &&
        metrics.recordingFinalization.afterOpen === 0 &&
        metrics.wholeInputVerified === true && metrics.previousSummaryPreserved === true;
    default:
      return false;
  }
}
