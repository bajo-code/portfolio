// The older links' moves (moveLegacyLinks in src/collection.ts), checked in Bun without a browser:
// bun scripts/check-legacy-links.mjs
// The module reads window and import.meta.env as it loads, so moveLegacyLinks and the path constants
// it uses are taken out of it with the TypeScript compiler and run against a stand-in window, at the
// root of a domain and under a folder (BASE_PATH=/portfolio/).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const path = new URL('../src/collection.ts', import.meta.url);
const source = ts.createSourceFile('collection.ts', readFileSync(path, 'utf8'), ts.ScriptTarget.ES2022, true);
const constants = ['aboutPath', 'polaroidsPath', 'letterPath', 'collectionsPath', 'sitePath', 'renamedIds'];
const parts = source.statements.filter((node) => (ts.isFunctionDeclaration(node) && node.name?.text === 'moveLegacyLinks')
  || (ts.isVariableStatement(node) && node.declarationList.declarations.some((d) => constants.includes(d.name.getText(source)))));
assert.equal(parts.length, constants.length + 1, `collection.ts declares moveLegacyLinks and ${constants.join(', ')}`);
const js = ts.transpileModule(parts.map((node) => node.getText(source)).join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const make = new Function('siteBase', 'window', `${js.replace(/^export /gm, '')}\nreturn moveLegacyLinks;`);

// The address the page ends on (null: left alone) for a link, at a site base.
function moved(base, pathname, hash = '') {
  let url = null;
  const window = { location: { pathname, hash }, history: { state: null, replaceState: (_state, _title, to) => { url = to; } } };
  make(base, window)();
  return url;
}

const cases = [
  ['today\'s path is left alone', '/collections/a', '', null],
  ['the row is left alone', '/collections', '', null],
  ['the root is left alone', '/', '', null],
  ['a trailing slash is dropped (Pages redirects /amo to /amo/)', '/amo/', '', '/amo'],
  ['a photobook with a trailing slash', '/collections/a/', '', '/collections/a'],
  ['the row with a trailing slash', '/collections/', '', '/collections'],
  ['old collection path', '/collection/a', '', '/collections'],
  ['old photobook path', '/collection/a/booklet', '', '/collections/a'],
  ['old letter path', '/collection/carta/letter/', '', '/amo'],
  ['hash route to a collection', '/', '#/a', '/collections'],
  ['hash route to a photobook', '/', '#/a/booklet', '/collections/a'],
  ['hash route to the letter', '/', '#/carta/letter', '/amo'],
  ['hash route to about', '/', '#/about', '/about'],
  ['hash route to polaroids', '/', '#/polaroids', '/polaroids'],
  ['the page\'s own file', '/index.html', '', '/'],
  ['a former id', '/collections/coleccion-02', '', '/collections/collection-02'],
  ['a former id with a trailing slash', '/collections/coleccion-06/', '', '/collections/collection-06'],
  ['old photobook path with a former id', '/collection/coleccion-03/booklet', '', '/collections/collection-03'],
  ['hash route to a photobook with a former id', '/', '#/coleccion-04/booklet', '/collections/collection-04'],
  ['hash route to a collection with a former id', '/', '#/coleccion-05', '/collections'],
  ['old letter path with today\'s id', '/collection/letter/letter', '', '/amo'],
];
for (const base of ['/', '/portfolio/']) {
  const prefix = base.replace(/\/$/, '');
  for (const [name, pathname, hash, to] of cases) {
    const at = pathname === '/' ? base : `${prefix}${pathname}`;
    assert.equal(moved(base, at, hash), to && `${prefix}${to}`, `${name} (base ${base})`);
  }
}
console.log(`check-legacy-links: ${cases.length * 2} cases pass`);
