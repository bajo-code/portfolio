// The info table's rows (infoRows in src/collection.ts), checked in node without a browser:
// node scripts/check-info-rows.mjs
// The module reads window and import.meta.env as it loads, so only datesOf and infoRows, which are
// pure, are taken out of it with the TypeScript compiler and run.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const path = new URL('../src/collection.ts', import.meta.url);
const source = ts.createSourceFile('collection.ts', readFileSync(path, 'utf8'), ts.ScriptTarget.ES2022, true);
const wanted = ['datesOf', 'infoRows'];
const parts = source.statements.filter((node) => ts.isFunctionDeclaration(node) && wanted.includes(node.name?.text));
assert.equal(parts.length, wanted.length, `collection.ts declares ${wanted.join(' and ')} as functions`);
// Run alone, they may use only each other and globals: name any other top-level binding they read.
// shortcut: matches by name (property names skipped), not by scope; a local shadowing a top-level
// name is flagged too, rename it or extract that binding as well.
const topLevel = new Set(source.statements.flatMap((node) => {
  if (ts.isVariableStatement(node)) return node.declarationList.declarations.map((d) => d.name.getText(source));
  if (ts.isImportDeclaration(node)) return node.importClause ? node.importClause.getText(source).replace(/[{}]|type /g, '').split(',').map((n) => n.trim().split(/\s+as\s+/).pop()) : [];
  if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) && node.name) return [node.name.text];
  return [];
}).filter((name) => !wanted.includes(name)));
const unknown = new Set();
const visit = (node) => {
  if (ts.isIdentifier(node) && topLevel.has(node.text) && !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)) unknown.add(node.text);
  ts.forEachChild(node, visit);
};
parts.forEach(visit);
assert.equal(unknown.size, 0, `${wanted.join(' and ')} read ${[...unknown].join(', ')} from collection.ts; extract them too (check-info-rows.mjs)`);
const js = ts.transpileModule(parts.map((node) => node.getText(source)).join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { infoRows } = await import(`data:text/javascript,${encodeURIComponent(js)}`);

const artists = [{ id: 'a', name: 'Ana', photos: [] }, { id: 'b', name: 'Bea', photos: [] }];
const cases = [
  ['dates on the row', { year: '2024 – 2026' }, false, null, [['Fechas', '2024 – 2026']]],
  ['a collection to come says Próximamente', { year: '2027', soon: true }, false, null, [['Fechas', 'Próximamente']]],
  ['no dates, no row', { year: '' }, false, null, []],
  ['no artists row on the row', { year: '2024', artists }, false, 'a', [['Fechas', '2024']]],
  ['reading, every artist', { year: '2024', artists }, true, null, [['Fechas', '2024'], ['Artistas', 'Todos']]],
  ['reading, the artist picked', { year: '2024', artists }, true, 'b', [['Fechas', '2024'], ['Artista', 'Bea']]],
  ['reading a collection without artists', { year: '2024', artists: [] }, true, null, [['Fechas', '2024']]],
];
for (const [name, album, reading, artist, rows] of cases) assert.deepEqual(infoRows(album, reading, artist), rows, name);
console.log(`check-info-rows: ${cases.length} cases pass`);
