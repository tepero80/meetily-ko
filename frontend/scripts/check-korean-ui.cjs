const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const project = path.resolve(__dirname, '..');
const sourceDir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(project, 'src');
const displayAttributes = new Set(['alt', 'aria-label', 'description', 'label', 'placeholder', 'title']);
const nonProductFiles = new Set([
  'components/BlockNoteEditor/BasicBlockNoteTest.tsx',
  'components/UpdateDialog.tsx',
  'components/UpdateNotification.tsx',
]);
const passthrough = new Set([
  'Meetily KO',
  'OpenAI API',
  'http://localhost:8000/v1',
  'http://localhost:11434',
  'MP4, WAV, MP3, FLAC, OGG, MKV, WebM, WMA',
]);

function inspectFile(relativePath) {
  if (nonProductFiles.has(relativePath)) return [];

  const source = ts.createSourceFile(
    relativePath,
    fs.readFileSync(path.join(sourceDir, relativePath), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const findings = [];

  function inspectCopy(node) {
    const copy = node.text.trim().replace(/\s+/g, ' ');
    if (/[가-힣]/.test(copy) || passthrough.has(copy)) return;
    // Ignore standalone model names, acronyms and units. Runtime text and
    // platform-controlled dialogs are covered separately on the installed app.
    if (!(copy.match(/[A-Za-z]{2,}/g)?.length >= 2)) return;
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    findings.push(`${relativePath}:${line}: ${copy}`);
  }

  function visit(node) {
    if (ts.isJsxText(node)) {
      inspectCopy(node);
    } else if (ts.isJsxAttribute(node)
      && displayAttributes.has(node.name.getText(source))
      && node.initializer && ts.isStringLiteral(node.initializer)) {
      inspectCopy(node.initializer);
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
  return findings;
}

const findings = fs.readdirSync(sourceDir, { recursive: true })
  .map((name) => name.split(path.sep).join('/'))
  .filter((name) => /^(app|components)\/.+\.tsx$/.test(name))
  .flatMap(inspectFile);

if (findings.length > 0) {
  for (const finding of findings) console.error(finding);
  process.exitCode = 1;
}
