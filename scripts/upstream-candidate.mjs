import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { evaluateCandidate } from './upstream-gate.mjs';

const official = 'https://github.com/Zackriya-Solutions/meetily.git';
const releaseApi = 'https://api.github.com/repos/Zackriya-Solutions/meetily/releases';
const baselineTag = 'v0.5.0';
const stableTagPattern = /^v\d+\.\d+\.\d+$/;

function gitIn(repo) {
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  if (git('rev-parse', '--is-bare-repository') !== 'true') {
    throw new Error('Use a dedicated bare test repository for upstream automation.');
  }
  return git;
}

export function prepareCandidate(repo, upstreamSha, tag) {
  const git = gitIn(repo);
  if (!/^[a-f0-9]{40}$/.test(upstreamSha) || !stableTagPattern.test(tag)) {
    throw new Error('Invalid release identity.');
  }
  const baseSha = git('rev-parse', 'refs/heads/main^{commit}');
  const parents = git('merge-base', baseSha, upstreamSha);
  if (parents === upstreamSha) return null;
  const key = `refs/meetily/candidates/${tag}/${baseSha}-${upstreamSha}`;
  let mergeSha = git('for-each-ref', '--format=%(objectname)', key);
  if (!mergeSha) {
    const tree = git('merge-tree', '--write-tree', baseSha, upstreamSha);
    const date = git('show', '-s', '--format=%cI', baseSha);
    mergeSha = execFileSync('git', [
      '-C', repo, '-c', 'user.name=Meetily Update', '-c', 'user.email=meetily-update@localhost',
      'commit-tree', tree, '-p', baseSha, '-p', upstreamSha, '-m', 'Merge Meetily ' + tag,
    ], {
      encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    }).trim();
    git('update-ref', key, mergeSha, '0'.repeat(40));
  }
  return { tag, baseSha, upstreamSha, headSha: mergeSha, mergeSha };
}

export function promoteCandidate(repo, candidate, proof) {
  const errors = evaluateCandidate(candidate, proof);
  if (errors.length) throw new Error(errors.join('\n'));
  if (candidate.headSha !== candidate.mergeSha) {
    throw new Error('Local candidate tip does not match the verified merge.');
  }
  const git = gitIn(repo);
  const base = git('rev-parse', 'refs/heads/main^{commit}');
  if (base !== candidate.baseSha) throw new Error('main moved after verification.');
  const parents = git('rev-list', '--parents', '-n', '1', candidate.mergeSha).split(' ');
  if (parents.length !== 3 || parents[1] !== base || parents[2] !== candidate.upstreamSha) {
    throw new Error('Verified commit does not merge the expected release into main.');
  }
  git('update-ref', 'refs/heads/main', candidate.mergeSha, base);
}

export async function prepareOfficial(repo, recordTag = () => {}) {
  const git = gitIn(repo);
  const candidates = [];
  for (let page = 1; ; page++) {
    const reply = await fetch(`${releaseApi}?per_page=100&page=${page}`, {
      headers: { 'User-Agent': 'Meetily-Ko-Update-Checker' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!reply.ok) throw new Error(`Release API returned ${reply.status}`);
    const releases = await reply.json();
    for (const release of releases) {
      if (!release.draft && !release.prerelease && stableTagPattern.test(release.tag_name)) {
        candidates.push({ id: release.id, tag_name: release.tag_name });
      }
    }
    if (releases.length < 100) break;
  }
  const version = new Intl.Collator('en', { numeric: true });
  candidates.sort((left, right) => version.compare(left.tag_name, right.tag_name));
  for (const release of candidates) {
    const tag = release.tag_name;
    if (version.compare(tag, baselineTag) <= 0) continue;
    const source = `refs/tags/${tag}`;
    const observed = `refs/meetily/observed/${tag}`;
    const rows = git('ls-remote', official, source, `${source}^{}`).split('\n');
    const sha = (rows.find((line) => line.endsWith('^{}')) || rows[0]).split(/\s/)[0];
    if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error(`Missing official tag ${tag}`);
    const previous = git('for-each-ref', '--format=%(objectname)', observed);
    if (previous && previous !== sha) throw new Error(`Official tag moved: ${tag}`);
    if (!previous) {
      git('fetch', '--no-tags', official, source);
      if (git('rev-parse', 'FETCH_HEAD^{commit}') !== sha) throw new Error(`Tag changed during fetch: ${tag}`);
      git('update-ref', observed, sha, '0'.repeat(40));
    }
    recordTag(tag, sha);
    const candidate = prepareCandidate(repo, sha, tag);
    if (candidate) return { ...candidate, releaseId: release.id };
  }
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [action, repo, candidatePath, proofPath] = process.argv.slice(2);
    if (action === 'prepare' && repo) {
      console.log(JSON.stringify(await prepareOfficial(repo)));
    } else if (action === 'promote' && repo && candidatePath && proofPath) {
      const [candidate, proof] = [candidatePath, proofPath].map((file) => JSON.parse(readFileSync(file, 'utf8')));
      promoteCandidate(repo, candidate, proof);
    } else {
      throw new Error('Use prepare <bare-repo> or promote <bare-repo> <candidate.json> <proof.json>.');
    }
  } catch (error) {
    console.error(`Upstream update blocked: ${error.message}`);
    process.exitCode = 1;
  }
}
