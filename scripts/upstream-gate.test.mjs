import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { requiredWindowsEvidence, requiredWindowsScreens } from './windows-validation/evidence-contract.mjs';
import { runtimeKoreanViolations, untranslatedActions } from './windows-validation/runtime-korean.mjs';
import { evaluateCandidate } from './upstream-gate.mjs';
import { prepareCandidate, promoteCandidate } from './upstream-candidate.mjs';
import { promotionErrors, pushVerifiedHead, requiredStatus } from './upstream-github.mjs';

const candidate = {
  baseSha: 'a'.repeat(40), headSha: 'b'.repeat(40),
  upstreamSha: 'c'.repeat(40), mergeSha: 'd'.repeat(40),
};
const digest = 'e'.repeat(64);
const proof = {
  ...candidate,
  installerSha256: digest,
  checks: [
    'windows-install-korean-ui', 'existing-meeting-data',
    'offline-korean-whisper', 'manual-codex-summary',
  ].map((name) => ({
    name, conclusion: 'success', mergeSha: candidate.mergeSha,
    installerSha256: digest, evidenceSha256: 'f'.repeat(64),
  })),
};

const currentGitHub = {
  mainSha: candidate.baseSha,
  pullHeadSha: candidate.headSha,
  windowsResult: 'success',
  installerSha256: digest,
  autoMerge: 'enabled',
  statusAppId: 123,
  rulesets: [{ id: 1234, enforcement: 'active', bypass_actors: [] }],
  rules: [{
    type: 'required_status_checks',
    ruleset_id: 1234,
    parameters: {
      strict_required_status_checks_policy: true,
      required_status_checks: [{ context: requiredStatus, integration_id: 123 }],
    },
  }],
};
// The production workflow uses the checked-out merge as the exact PR head.
const workflowCandidate = { ...candidate, headSha: candidate.mergeSha };
const workflowProof = { ...proof, headSha: workflowCandidate.headSha };
const liveGitHub = { ...currentGitHub, pullHeadSha: workflowCandidate.headSha };
liveGitHub.rulesets[0].rules = liveGitHub.rules;

test('GitHub promotion requires complete evidence and a strict rule for the expected check source', () => {
  assert.deepEqual(promotionErrors(workflowCandidate, workflowProof, liveGitHub), []);
  for (const [current, message] of [
    [{ mainSha: '0'.repeat(40) }, /changed/],
    [{ pullHeadSha: '0'.repeat(40) }, /changed/],
    [{ windowsResult: 'skipped' }, /did not run/],
    [{ installerSha256: '0'.repeat(64) }, /built installer/],
    [{ statusAppId: 456 }, /expected GitHub App/],
    [{ rules: [] }, /expected GitHub App/],
    [{ rulesets: [] }, /bypass/],
    [{ rulesets: [{ id: 1234, enforcement: 'active' }] }, /bypass/],
    [{ rulesets: [{ id: 1234, enforcement: 'active', bypass_actors: [{ actor_type: 'Integration' }] }] }, /bypass/],
    [{ autoMerge: undefined }, /disabled/],
  ]) {
    assert.match(promotionErrors(workflowCandidate, workflowProof, { ...liveGitHub, ...current }).join(), message);
  }
});

test('allows all four successful checks for the exact merge candidate', () => {
  assert.deepEqual(evaluateCandidate(candidate, proof), []);
});

for (const check of proof.checks) {
  for (const conclusion of ['failure', 'skipped', 'cancelled', 'timed_out', null]) {
    test(`blocks ${check.name} with ${conclusion ?? 'missing evidence'}`, () => {
      const checks = proof.checks.filter((entry) => entry.name !== check.name);
      if (conclusion) checks.push({ ...check, conclusion });
      assert.match(evaluateCandidate(candidate, { ...proof, checks }).join(), new RegExp(check.name));
      assert.match(promotionErrors(workflowCandidate, { ...workflowProof, checks }, liveGitHub).join(),
        new RegExp(check.name));
    });
  }
}

test('blocks missing proof, moved main, changed head, and mismatched installation build', () => {
  assert.equal(evaluateCandidate(candidate, null).length, 1);
  assert.equal(evaluateCandidate({ ...candidate, baseSha: '1'.repeat(40) }, proof).length, 1);
  assert.equal(evaluateCandidate({ ...candidate, headSha: '2'.repeat(40) }, proof).length, 1);
  assert.equal(evaluateCandidate(candidate, { ...proof, installerSha256: '3'.repeat(64) }).length, 4);
});

test('installed Korean proof must include the added native and application screen families', () => {
  const report = { installed: true, screens: requiredWindowsScreens, screenFailures: {}, runtimeViolations: [] };
  assert.equal(requiredWindowsEvidence('windows-install-korean-ui', report), true);
  for (const screen of [
    'installer-korean', 'permissions-korean', 'recording-korean', 'recording-saved-korean',
    'search-korean', 'export-korean', 'tray-korean',
  ]) {
    assert.ok(requiredWindowsScreens.includes(screen), 'Screen is required: ' + screen);
  }
  for (const screen of requiredWindowsScreens) {
    assert.equal(requiredWindowsEvidence('windows-install-korean-ui', {
      ...report, screens: requiredWindowsScreens.filter(name => name !== screen),
    }), false);
  }
  assert.equal(requiredWindowsEvidence('windows-install-korean-ui', {
    ...report, screenFailures: { 'tray-korean': 'Missing app menu' },
  }), false);
  assert.equal(requiredWindowsEvidence('windows-install-korean-ui', {
    ...report, runtimeViolations: undefined,
  }), false);
  assert.equal(requiredWindowsEvidence('windows-install-korean-ui', {
    ...report, runtimeViolations: runtimeKoreanViolations(['회의록을 작성하지 못했습니다. Failed to read the file.']),
  }), false);
  assert.deepEqual(untranslatedActions(['양식', 'Template', 'Codex CLI', 'Stop recording']), ['Template', 'Stop recording']);
  assert.deepEqual(runtimeKoreanViolations([
    '회의록을 작성하지 못했습니다. Failed to read the file.',
    'Permission denied',
    'Codex 로그인을 확인하세요.',
    '회의록을 만들지 못했습니다. codex login status로 확인하세요.',
    'Meetily KO 열기',
  ]), ['회의록을 작성하지 못했습니다. Failed to read the file.', 'Permission denied']);
});

test('requires legacy text without media and an actual Stop to persist and open a recording', () => {
  for (const [name, metrics] of [
    ['existing-meeting-data', {
      release: 'v0.5.0', originalUnchanged: true, resumed: true, relocatedAac: true,
    }],
    ['offline-korean-whisper', { passed: true, networkBlocked: false }],
  ]) {
    assert.equal(requiredWindowsEvidence(name, metrics), false);
  }
  const summary = {
    before: 0, afterDoubleClick: 1, afterRelaunch: 1, afterFailure: 2, afterRetry: 3,
    recoveryCommitted: true, wholeInputVerified: true, previousSummaryPreserved: true,
    recordingFinalizationVerified: true,
  };
  assert.equal(requiredWindowsEvidence('manual-codex-summary', summary), false);
  const recordingFinalization = { openedFromStop: true, lastPhrasePersisted: true, beforeStop: 0, beforeCommit: 0, afterOpen: 0 };
  assert.equal(requiredWindowsEvidence('manual-codex-summary', { ...summary, recordingFinalization }), true);
  for (const [field, value] of Object.entries(recordingFinalization)) {
    assert.equal(requiredWindowsEvidence('manual-codex-summary', {
      ...summary, recordingFinalization: { ...recordingFinalization, [field]: !value },
    }), false);
  }
});

for (const required of proof.checks) {
  for (const [field, value] of [['mergeSha', '0'.repeat(40)], ['installerSha256', '0'.repeat(64)]]) {
    test('blocks ' + required.name + ' with mismatched ' + field, () => {
      const checks = proof.checks.map(check => check.name === required.name ? { ...check, [field]: value } : check);
      assert.match(promotionErrors(workflowCandidate, { ...workflowProof, checks }, liveGitHub).join(), new RegExp(required.name));
    });
  }
}

test('blocks duplicate or mismatched check evidence', () => {
  assert.equal(evaluateCandidate(candidate, { ...proof, checks: [...proof.checks, proof.checks[0]] }).length, 1);
  const checks = proof.checks.map((check, index) => index ? check : { ...check, mergeSha: '4'.repeat(40) });
  assert.equal(evaluateCandidate(candidate, { ...proof, checks }).length, 1);
});

test('bare Git main moves only after the verified merge is eligible', () => {
  const directory = mkdtempSync(join(tmpdir(), 'meetily-gate-'));
  const git = (...args) => execFileSync('git', [
    '-C', directory, '-c', 'user.name=Meetily Test',
    '-c', 'user.email=meetily-test@localhost', ...args,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '--bare', '--initial-branch=main');
  const tree = git('hash-object', '-t', 'tree', '-w', '--stdin');
  const root = git('commit-tree', tree, '-m', 'base upstream');
  const base = git('commit-tree', tree, '-p', root, '-m', 'Korean fork');
  const upstream = git('commit-tree', tree, '-p', root, '-m', 'next official release');
  git('update-ref', 'refs/heads/main', base);
  const proposal = prepareCandidate(directory, upstream, 'v0.5.1');
  assert.deepEqual(prepareCandidate(directory, upstream, 'v0.5.1'), proposal);
  const liveProof = {
    ...proof, ...proposal,
    checks: proof.checks.map((check) => ({ ...check, mergeSha: proposal.mergeSha })),
  };
  const fail = { ...liveProof, checks: [{ ...liveProof.checks[0], conclusion: 'failure' }, ...liveProof.checks.slice(1)] };
  const missing = { ...liveProof, checks: liveProof.checks.slice(1) };
  for (const evidence of [fail, missing, null]) {
    assert.throws(() => promoteCandidate(directory, proposal, evidence));
    assert.equal(git('rev-parse', 'main'), base);
  }
  const moved = git('commit-tree', tree, '-p', base, '-m', 'unrelated change');
  git('update-ref', 'refs/heads/main', moved, base);
  assert.throws(() => promoteCandidate(directory, proposal, liveProof), /main moved/);
  git('update-ref', 'refs/heads/main', base, moved);
  promoteCandidate(directory, proposal, liveProof);
  assert.equal(git('rev-parse', 'main'), proposal.mergeSha);
  assert.equal(prepareCandidate(directory, upstream, 'v0.5.1'), null);
});

test('the promotion push refuses a concurrent main change even when the new tip is a parent of the candidate', () => {
  const remote = mkdtempSync(join(tmpdir(), 'meetily-remote-'));
  const checkout = mkdtempSync(join(tmpdir(), 'meetily-promoter-'));
  const git = (directory, ...args) => execFileSync('git', ['-C', directory, '-c', 'user.name=Meetily Test',
    '-c', 'user.email=meetily-test@localhost', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(remote, 'init', '--bare', '--initial-branch=main');
  git(checkout, 'init', '--initial-branch=main');
  git(checkout, 'remote', 'add', 'origin', remote);
  const tree = git(checkout, 'hash-object', '-t', 'tree', '-w', '--stdin');
  const base = git(checkout, 'commit-tree', tree, '-m', 'verified base');
  const upstream = git(checkout, 'commit-tree', tree, '-p', base, '-m', 'concurrent advance');
  const head = git(checkout, 'commit-tree', tree, '-p', base, '-p', upstream, '-m', 'verified merge');
  git(checkout, 'push', 'origin', base + ':refs/heads/main');
  const verified = { baseSha: base, upstreamSha: upstream, headSha: head, mergeSha: head };
  git(checkout, 'push', 'origin', upstream + ':refs/heads/main');
  assert.throws(() => pushVerifiedHead(checkout, 'main', verified), /stale info/);
  assert.equal(git(remote, 'rev-parse', 'main'), upstream);

  git(remote, 'update-ref', 'refs/heads/main', base, upstream);
  pushVerifiedHead(checkout, 'main', verified);
  assert.equal(git(remote, 'rev-parse', 'main'), head);
});
