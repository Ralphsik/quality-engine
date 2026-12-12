// Unit tests for app-audit AST diagnostic scripts on an ephemeral fixture repository.
// Run: node --test skills/app-audit/scripts/ast/audit-tools.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeImports, stronglyConnected } from './import-graph.mjs';
import { findDuplicates } from './duplicates.mjs';
import { findClientWrites } from './data-writes.mjs';
import { verifyMarkdown, githubSlug } from './verify-links.mjs';
import { inventory } from './inventory.mjs';

let root;

const FIXTURE = {
  'package.json': JSON.stringify({ name: 'demo', private: true, workspaces: ['app', 'lib'] }),
  '.gitignore': 'logs\n',
  'lib/package.json': JSON.stringify({ name: '@demo/lib', exports: { './a': './a.js' } }),
  'lib/a.js': "import { used } from '../app/used.js'\nexport const a = used\n",
  'app/package.json': JSON.stringify({ name: 'demo-app' }),
  'app/index.js': "import { a } from '@demo/lib/a'\nimport './used.js'\nimport './c1.js'\nimport './broken.js'\nexport default a\n",
  'app/used.js': "/** @param {import('./ghost.js').T} x */\nexport const used = 1\n",
  'app/c1.js': "import './c2.js'\n",
  'app/c2.js': "import './c1.js'\n",
  'app/dead.js': "import './cascade.js'\n",
  'app/cascade.js': 'export const c = 1\n',
  'app/testonly.js': 'export const t = 1\n',
  'app/__tests__/x.test.js': "import '../testonly.js'\n",
  'app/broken.js': "import Comp from './logs/Comp'\nexport default Comp\n",
  'app/orders.js': "const ref = doc(db, 'orders', id)\nawait updateDoc(ref, { status })\n",
  'app/d1.txt': 'same content\n',
  'lib/d2.txt': 'same content\n',
  'docs/ok.md': '# Title\n\n## Goal\n\n[a](../app/c1.js#L1) [b](#goal)\n\n---\n\n## 1. Next\n',
  'docs/ko.md': '# Title\n\n## 🚀 Emoji\n\n[x](../absent.js) [y](#nowhere) [z](../app/c1.js#L99)\n\n## 2. Missing separator\n',
};

before(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'quality-engine-ast-'));
  for (const [rel, content] of Object.entries(FIXTURE)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  fs.mkdirSync(path.join(root, 'app/logs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'app/logs/Comp.js'), 'export default 1\n');
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
});

after(() => fs.rmSync(root, { recursive: true, force: true }));

test('import-graph: dead files, cascade, test-only', () => {
  const result = analyzeImports(root);
  const dead = result.dead.map((d) => d.file).sort();
  assert.deepEqual(dead, ['app/dead.js', 'app/orders.js', 'app/testonly.js']);
  assert.equal(result.dead.find((d) => d.file === 'app/testonly.js').testOnly, true);
  assert.deepEqual(result.cascade.map((d) => d.file), ['app/cascade.js']);
});

test('import-graph: gitignored import and JSDoc comments', () => {
  const result = analyzeImports(root);
  const broken = result.unresolved.find((u) => u.from === 'app/broken.js');
  assert.match(broken.diagnosis, /^gitignored/);
  assert.equal(result.unresolved.some((u) => u.spec === './ghost.js'), false);
});

test('import-graph: file and package cycles', () => {
  const result = analyzeImports(root);
  assert.deepEqual(result.fileCycles, [['app/c1.js', 'app/c2.js']]);
  assert.deepEqual(result.packageCycles, [['app', 'lib']]);
  const edge = result.packageEdges.find((e) => e.from === 'app' && e.to === 'lib');
  assert.deepEqual([edge.total, edge.alias], [1, 1]);
});

test('stronglyConnected: acyclic graph', () => {
  assert.deepEqual(stronglyConnected(['a', 'b'], (n) => (n === 'a' ? ['b'] : [])), []);
});

test('duplicates: MD5 group', () => {
  assert.deepEqual(findDuplicates(root), [['app/d1.txt', 'lib/d2.txt']]);
});

test('data-writes: collection detected on preceding lines', () => {
  const writes = findClientWrites(root, { collection: 'orders' });
  assert.deepEqual(writes.map((w) => `${w.file}:${w.line}`), ['app/orders.js:2']);
});

test('verify-links: compliant document', () => {
  const report = verifyMarkdown(path.join(root, 'docs/ok.md'));
  assert.deepEqual([report.fileLinks, report.anchors, report.errors.length, report.warnings.length], [1, 1, 0, 0]);
});

test('verify-links: target, anchor, line, emoji and separator checks', () => {
  const report = verifyMarkdown(path.join(root, 'docs/ko.md'));
  assert.equal(report.errors.length, 4);
  assert.equal(report.warnings.length, 1);
});

test('githubSlug: preserves unicode letters and strips punctuation', () => {
  assert.equal(githubSlug('A. Code Dormant à Brancher (Pas à Supprimer)'), 'a-code-dormant-à-brancher-pas-à-supprimer');
});

test('inventory: lines and oversized files', () => {
  const result = inventory(root, { minLines: 3 });
  assert.equal(result.tracked, Object.keys(FIXTURE).length);
  assert.deepEqual(result.large.map((l) => l.file), ['app/index.js']);
});
