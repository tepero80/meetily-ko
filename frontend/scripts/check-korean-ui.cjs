const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const project = path.resolve(__dirname, '..');
const sourceDir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(project, 'src');
const displayAttributes = new Set([
  'alt', 'aria-description', 'aria-label', 'children', 'description', 'label',
  'message', 'placeholder', 'title', 'tooltip',
]);
// The Windows build does not mount the upstream update provider or the editor playground.
const nonProductFiles = new Set([
  'components/BlockNoteEditor/BasicBlockNoteTest.tsx',
  'components/UpdateDialog.tsx',
  'components/UpdateNotification.tsx',
]);
const passthrough = new Set([
  'Codex', 'Codex CLI', 'Meetily', 'Meetily KO', 'Ollama', 'OpenAI API', 'Whisper', 'large-v3-turbo',
  'http://localhost:8000/v1', 'http://localhost:11434',
  'MP4, WAV, MP3, FLAC, OGG, MKV, WebM, WMA',
]);
const toastMethods = new Set(['error', 'info', 'loading', 'message', 'success', 'warning']);
const messageCalls = new Set([
  'alert', 'confirm', 'window.alert', 'window.confirm', 'setError', 'setErrorMessage',
  'setOpenRouterError', 'setSummaryError', 'showPreflightError',
]);

const files = fs.readdirSync(sourceDir, { recursive: true })
  .map(name => name.split(path.sep).join('/'))
  .filter(name => /\.(?:ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name) &&
    !/\.(?:test|spec)\.tsx?$/.test(name) && !name.includes('/__tests__/') &&
    !nonProductFiles.has(name))
  .map(name => path.join(sourceDir, name));
if (!files.length) throw new Error('No frontend source files found in ' + sourceDir);
const program = ts.createProgram(files, {
  noResolve: true,
  noLib: true,
  jsx: ts.JsxEmit.Preserve,
  baseUrl: sourceDir,
  paths: { '@/*': ['*'] },
});
const checker = program.getTypeChecker();
const findings = new Set();

function inspectCopy(node, text, strict) {
  const parts = strict && /[가-힣]/.test(text) ? text.split(/\r?\n|[.:!?]\s+/) : [text];
  for (const part of parts) {
    const copy = part.trim().replace(/\s+/g, ' ');
    if (passthrough.has(copy)) continue;
    if (/[가-힣]/.test(copy)) {
      const rest = copy.replace(/\b(?:Codex CLI|OpenAI API|Meetily KO|codex login status)\b/g, '');
      const englishError = /\b(?:denied|error|failed|forbidden|invalid|retry|timeout|unavailable)\b/i;
      if (!strict || !(/\b[A-Za-z]{2,}[ \t]+[A-Za-z]{2,}\b/.test(rest) || englishError.test(rest))) continue;
    }
    const words = copy.match(/[A-Za-z]{2,}/g) ?? [];
    const standaloneUiWord = /^(?:error|failed|retry|warning|loading|saving|pausing|resuming|template|cancel|done|save)[.!…]*$/i.test(copy);
    if (words.length < 2 && !standaloneUiWord && !(strict && words.some(word => /[a-z]/.test(word)))) continue;
    const source = node.getSourceFile();
    const file = path.relative(sourceDir, source.fileName).split(path.sep).join('/');
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    findings.add(file + ':' + line + ': ' + copy);
  }
}

function inspectDisplay(node, strict = false, seen = new Set()) {
  if (!node || seen.has(node)) return;
  seen.add(node);

  if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) {
    inspectCopy(node, node.text, strict);
  } else if (ts.isTemplateExpression(node)) {
    inspectCopy(node, [node.head.text, ...node.templateSpans.map(span => span.literal.text)].join(' '), strict);
    for (const span of node.templateSpans) inspectDisplay(span.expression, false, seen);
  } else if (ts.isConditionalExpression(node)) {
    inspectDisplay(node.whenTrue, strict, seen);
    inspectDisplay(node.whenFalse, strict, seen);
  } else if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    if ([ts.SyntaxKind.PlusToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(operator)) {
      inspectDisplay(node.left, strict, seen);
      inspectDisplay(node.right, strict, seen);
    } else if (operator === ts.SyntaxKind.AmpersandAmpersandToken) {
      inspectDisplay(node.right, strict, seen);
    }
  } else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) {
    inspectDisplay(node.expression, strict, seen);
  } else if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
    const target = ts.isPropertyAccessExpression(node) ? node.name : node;
    const declaration = displayDeclaration(target);
    if (declaration && (ts.isVariableDeclaration(declaration) || ts.isPropertyAssignment(declaration))) {
      inspectDisplay(declaration.initializer, strict, seen);
    }
  }
}

function displayDeclaration(node) {
  const symbol = checker.getSymbolAtLocation(node);
  return symbol && ((symbol.flags & ts.SymbolFlags.Alias) ? checker.getAliasedSymbol(symbol) : symbol).valueDeclaration;
}

function inspectToastOptions(options, seen = new Set()) {
  if (!options || seen.has(options)) return;
  seen.add(options);
  if (ts.isIdentifier(options)) {
    const declaration = displayDeclaration(options);
    if (declaration && ts.isVariableDeclaration(declaration)) inspectToastOptions(declaration.initializer, seen);
    return;
  }
  if (!ts.isObjectLiteralExpression(options)) return;
  for (const prop of options.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const name = prop.name.getText().replace(/^['"]|['"]$/g, '');
    if (name === 'description' || name === 'label') inspectDisplay(prop.initializer, true);
    if (name === 'action' || name === 'cancel') inspectToastOptions(prop.initializer, seen);
  }
}

for (const source of program.getSourceFiles()) {
  const toastBindings = new Set();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== 'sonner') continue;
    const imports = statement.importClause?.namedBindings;
    if (!imports || !ts.isNamedImports(imports)) continue;
    for (const binding of imports.elements) {
      if ((binding.propertyName ?? binding.name).text === 'toast') {
        toastBindings.add(checker.getSymbolAtLocation(binding.name));
      }
    }
  }

  function isToast(node) {
    return toastBindings.size > 0 && ts.isIdentifier(node) && toastBindings.has(checker.getSymbolAtLocation(node));
  }

  function visit(node) {
    // This example displays literal analytics payload keys and values.
    if (source.fileName.endsWith('/AnalyticsDataModal.tsx') && ts.isJsxElement(node) &&
        node.openingElement.tagName.getText(source) === 'pre') return;
    if (ts.isJsxText(node)) {
      inspectDisplay(node);
    } else if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) {
      inspectDisplay(node.expression);
    } else if (ts.isJsxAttribute(node) && displayAttributes.has(node.name.getText(source))) {
      const value = node.initializer;
      inspectDisplay(value && ts.isJsxExpression(value) ? value.expression : value);
    } else if (ts.isCallExpression(node)) {
      const { expression, arguments: args } = node;
      if (isToast(expression) || (ts.isPropertyAccessExpression(expression) &&
          toastMethods.has(expression.name.text) && isToast(expression.expression))) {
        inspectDisplay(args[0], true);
        inspectToastOptions(args[1]);
      } else if (messageCalls.has(expression.getText(source))) {
        inspectDisplay(args[0], true);
      } else if (expression.getText(source) === 'setStatus' &&
          args[0]?.getText(source).startsWith('RecordingStatus.')) {
        inspectDisplay(args[1], true);
      }
    } else if (ts.isPropertyAssignment(node) && node.name.getText(source) === 'statusMessage') {
      inspectDisplay(node.initializer, true);
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
}

if (findings.size > 0) {
  for (const finding of findings) console.error(finding);
  process.exitCode = 1;
}
