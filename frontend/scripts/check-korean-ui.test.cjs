const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { test } = require('node:test');

const checker = join(__dirname, 'check-korean-ui.cjs');

function scan(t, sources) {
  const directory = mkdtempSync(join(tmpdir(), 'meetily-korean-copy-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const [name, contents] of Object.entries(sources)) {
    const file = join(directory, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
  }
  const result = spawnSync(process.execPath, [checker, directory], { encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

test('rejects English hook toasts, including a mixed message and a short action label', t => {
  const result = scan(t, {
    'hooks/useRecovery.ts': [
      "import { toast as notify } from 'sonner';",
      "import { recoveryError } from '@/lib/messages';",
      "const options = { description: '복구 오류입니다. Retry again.', action: { label: 'Retry', onClick: () => {} } };",
      "export function useRecovery() { notify.error(recoveryError, options); notify.error('복구 오류 Permission denied'); notify.error('복구 오류 Unavailable'); }",
    ].join('\n'),
    'lib/messages.ts': "export const recoveryError = 'Could not recover recordings';",
  });

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /lib\/messages\.ts:1: Could not recover recordings/);
  assert.match(result.stderr, /hooks\/useRecovery\.ts:3: Retry again\./);
  assert.match(result.stderr, /hooks\/useRecovery\.ts:3: Retry(?:\r?\n|$)/);
  assert.match(result.stderr, /복구 오류 Permission denied/);
  assert.match(result.stderr, /복구 오류 Unavailable/);
});

test('rejects the rendered error branch of a JSX expression and browser dialog', t => {
  const result = scan(t, {
    'components/Recovery.tsx': [
      "export function Recovery({ failed, path }) {",
      "  window.alert('Check recording settings');",
      "  return <button title={failed ? 'Try again' : '닫기'}>",
      '    {failed && `Error opening ${path}`}',
      "  </button>;",
      "}",
    ].join('\n'),
  });

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Check recording settings/);
  assert.match(result.stderr, /Try again/);
  assert.match(result.stderr, /Error opening/);
});

test('accepts Korean messages, model names, and English developer logs', t => {
  const result = scan(t, {
    'hooks/useRecovery.ts': [
      "import { toast } from 'sonner';",
      "const detail = '녹음을 복구하지 못했습니다';",
      "export function useRecovery(issue) {",
      "  console.error('Could not recover recordings', issue);",
      "  toast.error(detail, { description: 'Whisper 모델을 확인하세요.', action: { label: '다시 시도', onClick: () => {} } });",
      "}",
    ].join('\n'),
    'components/Model.tsx': "export function Model() { return <span title='Meetily KO'>Whisper</span>; }",
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
});
