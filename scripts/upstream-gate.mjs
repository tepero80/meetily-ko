import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const requiredChecks = [
  'windows-install-korean-ui',
  'existing-meeting-data',
  'offline-korean-whisper',
  'manual-codex-summary',
];

const shaPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^[a-f0-9]{64}$/;

// Run on the controller's copy from the protected branch. The caller must
// supply the merge result and evidence from the trusted Windows job.
export function evaluateCandidate(candidate, proof) {
  if (!candidate || !shaPattern.test(candidate.baseSha) || !shaPattern.test(candidate.mergeSha) ||
      !shaPattern.test(candidate.upstreamSha) || !shaPattern.test(candidate.headSha)) {
    return ['invalid candidate identity'];
  }
  if (!proof || proof.baseSha !== candidate.baseSha || proof.mergeSha !== candidate.mergeSha ||
      proof.upstreamSha !== candidate.upstreamSha || proof.headSha !== candidate.headSha ||
      !digestPattern.test(proof.installerSha256) || !Array.isArray(proof.checks)) {
    return ['missing or stale verification evidence'];
  }
  return windowsCheckErrors(candidate.mergeSha, proof.installerSha256, proof.checks);
}

export function windowsCheckErrors(mergeSha, installerSha256, checks) {
  const errors = [];
  for (const name of requiredChecks) {
    const entries = checks.filter((check) => check?.name === name);
    if (entries.length !== 1 || entries[0].conclusion !== 'success' ||
        entries[0].mergeSha !== mergeSha ||
        entries[0].installerSha256 !== installerSha256 ||
        !digestPattern.test(entries[0].evidenceSha256)) {
      errors.push(`${name}: missing, duplicate, failed, or stale`);
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) throw new Error('Expected candidate and verification JSON paths');
    const [candidate, proof] = process.argv.slice(2).map((file) => JSON.parse(readFileSync(file, 'utf8')));
    const errors = evaluateCandidate(candidate, proof);
    if (errors.length) throw new Error(errors.join('\n'));
    console.log('All four Windows checks passed for the candidate and installer.');
  } catch (error) {
    console.error(`Upstream update blocked: ${error.message}`);
    process.exitCode = 1;
  }
}
