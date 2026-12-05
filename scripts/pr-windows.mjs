import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { proofFromArtifacts } from './upstream-github.mjs';
import { windowsCheckErrors } from './upstream-gate.mjs';

const revision = /^[0-9a-f]{40}$/;

export function pullNumber(input) {
  if (!/^[1-9]\d*$/.test(input) || !Number.isSafeInteger(Number(input))) {
    throw new Error('Enter a positive integer PR number.');
  }
  return Number(input);
}

export function identityFor(pull, main, merge, number, repository) {
  if (pull.number !== number || pull.state !== 'open' || pull.base.ref !== 'main' ||
      pull.base.repo.full_name !== repository || pull.mergeable !== true) {
    throw new Error('An open, mergeable PR targeting this repository’s main branch is required.');
  }
  const { sha: head } = pull.head;
  if (![main, head, merge.sha].every(value => typeof value === 'string' && revision.test(value)) ||
      pull.base.sha !== main || pull.merge_commit_sha !== merge.sha ||
      merge.parents?.length !== 2 || merge.parents[0].sha !== main || merge.parents[1].sha !== head) {
    throw new Error('The merge candidate does not match the current main and PR head.');
  }
  return { number, base: main, head, merge: merge.sha };
}

async function resolve(number) {
  const repository = process.env.GITHUB_REPOSITORY;
  const api = path => JSON.parse(execFileSync('gh', ['api', 'repos/' + repository + '/' + path], { encoding: 'utf8' }));
  let pull = api('pulls/' + number);
  for (let i = 0; pull.state === 'open' && pull.mergeable === null && i < 5; i++) {
    await delay(1500);
    pull = api('pulls/' + number);
  }
  if (pull.mergeable !== true || !revision.test(pull.merge_commit_sha ?? '')) {
    throw new Error('GitHub has no verifiable merge commit for this PR.');
  }
  const main = api('git/ref/heads/main').object.sha;
  const merge = api('git/commits/' + pull.merge_commit_sha);
  const identity = identityFor(pull, main, merge, number, repository);
  // A maintainer can exercise workflow changes on their own PR before the first merge.
  const controllerSha = process.env.GITHUB_SHA;
  const ref = process.env.GITHUB_REF;
  const fromMain = ref === 'refs/heads/main' && controllerSha === identity.base;
  const fromReviewedHead = ref === 'refs/heads/' + pull.head.ref && controllerSha === identity.head &&
    pull.head.repo?.full_name === repository;
  if (!fromMain && !fromReviewedHead) throw new Error('Dispatch from current main or the selected same-repository PR head.');
  return identity;
}

export function requireZeroCer(metrics) {
  const manifest = JSON.parse(readFileSync(new URL('./windows-validation/fleurs-ko-dev.json', import.meta.url)));
  assert.equal(metrics.maxCerPercent, 0);
  assert.equal(metrics.corpusCerPercent, 0);
  assert.equal(metrics.samples?.length, manifest.samples.length);
  for (const { id, transcript } of manifest.samples) {
    const row = metrics.samples.find(sample => sample.sample === id);
    const reference = transcript.normalize('NFC').replace(/[\s\p{P}]/gu, '');
    assert.ok(row, 'Missing FLEURS sample ' + id);
    assert.equal(row.referenceCharacters, [...reference].length);
    assert.equal(row.edits, 0);
  }
}

export function verifyReport(expected, current, digest, directory, runId, attempt) {
  assert.deepEqual(current, expected, 'The PR or main moved. Run a new verification.');
  assert.match(digest ?? '', /^[0-9a-f]{64}$/, 'Missing build digest');
  const proof = proofFromArtifacts({}, directory, runId, attempt);
  assert.equal(proof.installerSha256, digest, 'Evidence belongs to another installer.');
  const errors = windowsCheckErrors(current.merge, digest, proof.checks);
  if (errors.length) throw new Error(errors.join('\n'));
  requireZeroCer(proof.checks.find(check => check.name === 'offline-korean-whisper').metrics);
  return proof.checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const current = await resolve(pullNumber(process.env.PR_NUMBER));
  const { number, base, head, merge } = current;
  const command = process.argv[2];
  if (command === 'resolve') {
    appendFileSync(process.env.GITHUB_OUTPUT, 'identity=' + JSON.stringify(current) + '\nmerge=' + merge + '\nbase=' + base + '\n');
  } else if (command === 'report') {
    const digest = process.env.INSTALLER_SHA256;
    const checks = verifyReport(JSON.parse(process.env.PR_IDENTITY), current, digest, 'evidence',
      process.env.GITHUB_RUN_ID, process.env.GITHUB_RUN_ATTEMPT);
    const summary = [
      '## PR #' + number + ' Windows 검증 통과', '',
      'main `' + base + '` · PR head `' + head + '`', '',
      '검사 워크플로 커밋 `' + process.env.GITHUB_SHA + '` (' +
        (process.env.GITHUB_REF === 'refs/heads/main' ? 'main' : '관리자가 선택한 PR 브랜치에서 시험 실행') + ')', '',
      '병합 후보 `' + merge + '`', '', '설치본 SHA-256 `' + digest + '`', '',
      '| 검사 | 결과 | 증거 SHA-256 |', '| --- | --- | --- |',
      ...checks.map(check => '| ' + check.name + ' | 통과 | `' + check.evidenceSha256 + '` |'),
      '', '이 기록은 위 커밋과 설치본에만 유효합니다.',
    ];
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
  } else {
    throw new Error('Expected resolve or report.');
  }
}
