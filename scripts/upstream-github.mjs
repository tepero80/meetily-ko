import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { requiredWindowsEvidence } from './windows-validation/evidence-contract.mjs';
import { prepareOfficial } from './upstream-candidate.mjs';
import { evaluateCandidate, requiredChecks } from './upstream-gate.mjs';

export const requiredStatus = 'meetily/upstream-windows';
const sha = /^[a-f0-9]{40}$/;

export function promotionErrors(candidate, proof, current) {
  const errors = evaluateCandidate(candidate, proof);
  if (!candidate || candidate.headSha !== candidate.mergeSha ||
      current.mainSha !== candidate.baseSha || current.pullHeadSha !== candidate.headSha) {
    errors.push('The pull request or its base changed after verification.');
  }
  if (!proof || proof.installerSha256 !== current.installerSha256) {
    errors.push('The Windows evidence does not match the built installer.');
  }
  if (current.windowsResult !== 'success') {
    errors.push('The Windows validation job failed or did not run.');
  }
  if (current.autoMerge !== 'enabled') {
    errors.push('Automatic promotion is disabled.');
  }
  const ruleIds = strictStatusRules(current.rules, current.statusAppId).map(rule => rule.ruleset_id);
  if (!ruleIds.length) {
    errors.push('The default branch does not require this status from the expected GitHub App in strict mode.');
  } else if (!ruleIds.some(id => Number.isSafeInteger(id) && current.rulesets?.some(set =>
    set.id === id && set.enforcement === 'active' && Array.isArray(set.bypass_actors) &&
    set.bypass_actors.length === 0 && strictStatusRules(set.rules, current.statusAppId).length > 0))) {
    errors.push('An active strict ruleset with a visible, empty bypass list is required.');
  }
  return errors;
}

function strictStatusRules(rules, appId) {
  if (!Array.isArray(rules) || !Number.isSafeInteger(appId) || appId <= 0) return [];
  return rules.filter(rule => rule.type === 'required_status_checks' &&
    rule.parameters?.strict_required_status_checks_policy === true &&
    rule.parameters.required_status_checks?.some(check =>
      check.context === requiredStatus && check.integration_id === appId));
}

export function pushVerifiedHead(checkout, branch, candidate) {
  const { baseSha, upstreamSha, headSha, mergeSha } = candidate;
  if (![baseSha, upstreamSha, headSha, mergeSha].every(value => sha.test(value)) ||
      headSha !== mergeSha) throw new Error('The verified merge revision is invalid.');
  const git = (...args) => run('git', ['-C', checkout, ...args]);
  const parents = git('show', '-s', '--format=%P', headSha);
  if (parents !== baseSha + ' ' + upstreamSha) {
    throw new Error('The verified revision is not the expected fast-forward of the verified base.');
  }
  const ref = 'refs/heads/' + branch;
  // The remote compares the old ref under its lock. This lease cannot replace
  // any other base and the parent check guarantees a fast-forward.
  git('push', '--force-with-lease=' + ref + ':' + baseSha, 'origin', headSha + ':' + ref);
}

function run(command, args, options = {}) {
  return execFileSync(command, args, { encoding: 'utf8', ...options }).trim();
}

function api(endpoint, ...args) {
  return JSON.parse(run('gh', ['api', endpoint, ...args]));
}

function ghField(key, value) {
  return ['-f', key + '=' + String(value)];
}

function report(write) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, write + '\n');
}

export function proofFromArtifacts(candidate, directory, runId, runAttempt) {
  const installerSha256 = readFileSync(join(directory, 'installer.sha256'), 'utf8').trim();
  const checks = requiredChecks.map(name => {
    const body = readFileSync(join(directory, name + '.json'));
    const evidence = JSON.parse(body);
    if (evidence.name !== name || evidence.runId !== runId || evidence.runAttempt !== runAttempt) {
      throw new Error('Stale Windows evidence: ' + name);
    }
    if (!requiredWindowsEvidence(name, evidence.metrics)) {
      throw new Error('Required scenario evidence is missing: ' + name);
    }
    return {
      name, metrics: evidence.metrics, conclusion: evidence.conclusion, mergeSha: evidence.mergeSha,
      installerSha256: evidence.installerSha256,
      evidenceSha256: createHash('sha256').update(body).digest('hex'),
    };
  });
  return { ...candidate, installerSha256, checks };
}

async function prepare(repository, branch) {
  const bare = mkdtempSync(join(tmpdir(), 'meetily-upstream-'));
  const origin = 'https://github.com/' + repository + '.git';
  const git = (...args) => run('git', ['-C', bare, ...args]);
  git('init', '--bare', '--initial-branch=main');
  run('gh', ['auth', 'setup-git']);
  git('remote', 'add', 'origin', origin);
  git('fetch', '--no-tags', 'origin',
    'refs/heads/' + branch + ':refs/heads/main',
    'refs/tags/meetily-observed/*:refs/meetily/observed/*');
  if (git('rev-parse', 'refs/heads/main') !== process.env.GITHUB_SHA) {
    throw new Error('The scheduled controller revision is no longer the default branch tip.');
  }

  const candidate = await prepareOfficial(bare, (tag, commit) => {
    git('push', 'origin', commit + ':refs/tags/meetily-observed/' + tag);
  });
  if (!candidate) {
    report('No unapplied official Meetily release.');
    return;
  }

  const paths = git('diff', '--name-only', candidate.baseSha, candidate.mergeSha).split('\n');
  if (paths.some(path => /^(\.github\/|scripts\/(?:upstream-|windows-validation\/)|frontend\/scripts\/check-korean-ui\.cjs$)/.test(path))) {
    report('Hold ' + candidate.tag + ' (' + candidate.upstreamSha + '): verification definitions or fixtures changed. Independent review is required.');
    return;
  }

  const candidateBranch = 'meetily-upstream/' + candidate.tag + '/' + candidate.baseSha + '-' + candidate.upstreamSha;
  git('push', 'origin', candidate.mergeSha + ':refs/heads/' + candidateBranch);
  const owner = repository.split('/')[0];
  const existing = api('repos/' + repository + '/pulls',
    '-X', 'GET', ...ghField('state', 'open'), ...ghField('base', branch),
    ...ghField('head', owner + ':' + candidateBranch));
  const body = [
    'Official release ' + candidate.tag + ' (#' + candidate.releaseId + ')',
    'Upstream commit: ' + candidate.upstreamSha,
    'Fork base: ' + candidate.baseSha,
    'Windows candidate: ' + candidate.mergeSha,
    'Verification run: ' + process.env.GITHUB_SERVER_URL + '/' + repository +
      '/actions/runs/' + process.env.GITHUB_RUN_ID,
  ].join('\n\n');
  const pull = existing[0] ?? api('repos/' + repository + '/pulls',
    '-X', 'POST', ...ghField('title', 'Merge official Meetily ' + candidate.tag),
    ...ghField('head', candidateBranch), ...ghField('base', branch), ...ghField('body', body));
  if (!Number.isSafeInteger(pull.number) || pull.head.sha !== candidate.headSha) {
    throw new Error('The candidate pull request has an unexpected head.');
  }

  appendFileSync(process.env.GITHUB_OUTPUT,
    'candidate=' + JSON.stringify({ ...candidate, pullNumber: pull.number }) + '\nsha=' + candidate.mergeSha + '\n');
  report('Prepared #' + pull.number + ' for ' + candidate.tag + ', ' + candidate.mergeSha + '.');
}

function finish(repository, branch) {
  const candidate = JSON.parse(process.env.MEETILY_CANDIDATE);
  if (!sha.test(candidate.headSha) || !Number.isSafeInteger(candidate.pullNumber)) {
    throw new Error('Invalid candidate identity.');
  }
  const pullPath = 'repos/' + repository + '/pulls/' + candidate.pullNumber;
  const pull = api(pullPath);
  const base = api('repos/' + repository + '/git/ref/heads/' + encodeURIComponent(branch));
  const rules = api('repos/' + repository + '/rules/branches/' + encodeURIComponent(branch) + '?per_page=100');
  const statusAppId = Number(process.env.MEETILY_STATUS_APP_ID);
  const ruleIds = new Set(strictStatusRules(rules, statusAppId).map(rule => rule.ruleset_id)
    .filter(Number.isSafeInteger));
  const rulesets = [];
  for (const id of ruleIds) {
    try {
      const inspectionToken = process.env.MEETILY_RULESET_INSPECTION_TOKEN;
      rulesets.push(JSON.parse(run('gh',
        ['api', 'repos/' + repository + '/rulesets/' + id + '?includes_parents=true'],
        { env: { ...process.env, GH_TOKEN: inspectionToken || process.env.GH_TOKEN } })));
    } catch {
      report('Could not inspect ruleset ' + id + ' and its bypass list.');
    }
  }
  let proof;
  try {
    proof = proofFromArtifacts(candidate, process.env.MEETILY_EVIDENCE, process.env.GITHUB_RUN_ID, process.env.GITHUB_RUN_ATTEMPT);
  } catch (error) {
    report('Windows evidence unavailable: ' + error.message);
  }
  const errors = promotionErrors(candidate, proof, {
    mainSha: base.object.sha,
    pullHeadSha: pull.state === 'open' && !pull.draft && pull.base.ref === branch ? pull.head.sha : null,
    windowsResult: process.env.MEETILY_WINDOWS_RESULT,
    installerSha256: process.env.MEETILY_EXPECTED_INSTALLER_SHA256,
    autoMerge: process.env.MEETILY_AUTO_MERGE,
    statusAppId, rules, rulesets,
  });
  const runUrl = process.env.GITHUB_SERVER_URL + '/' + repository + '/actions/runs/' + process.env.GITHUB_RUN_ID;
  const status = api('repos/' + repository + '/statuses/' + candidate.headSha, '-X', 'POST',
    ...ghField('state', errors.length ? 'failure' : 'success'), ...ghField('context', requiredStatus),
    ...ghField('description', errors.length ? 'Upstream update held' : 'Four Windows checks passed'),
    ...ghField('target_url', runUrl));
  if (errors.length) {
    report('Held #' + candidate.pullNumber + ':\n' + errors.map(error => '- ' + error).join('\n'));
    process.exitCode = 1;
    return;
  }

  if (status.creator?.login !== 'github-actions[bot]') {
    throw new Error('The required status was not published by GitHub Actions.');
  }

  // Only the workflow credential can write the ref. The ruleset inspection
  // credential never participates in fetch, status publication or promotion.
  run('gh', ['auth', 'setup-git']);
  run('git', ['fetch', '--no-tags', 'origin', 'refs/pull/' + candidate.pullNumber + '/head']);
  if (run('git', ['rev-parse', 'FETCH_HEAD']) !== candidate.headSha) {
    throw new Error('The pull request head changed after verification.');
  }
  pushVerifiedHead(process.cwd(), branch, candidate);
  report('Promoted #' + candidate.pullNumber + ' as ' + candidate.headSha + '.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const repository = process.env.GITHUB_REPOSITORY;
    const branch = process.env.MEETILY_DEFAULT_BRANCH;
    if (repository !== 'tepero80/meetily-ko' || branch !== 'main') {
      throw new Error('Run this controller on the Meetily KO default branch.');
    }
    if (process.argv[2] === 'prepare') await prepare(repository, branch);
    else if (process.argv[2] === 'finish') finish(repository, branch);
    else throw new Error('Expected prepare or finish.');
  } catch (error) {
    console.error(error.message);
    if (process.env.GITHUB_STEP_SUMMARY) report('Upstream update held: ' + error.message);
    process.exitCode = 1;
  }
}
