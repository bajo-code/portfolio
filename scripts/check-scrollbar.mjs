// bun scripts/check-scrollbar.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = ts.createSourceFile('main.tsx', readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
const app = source.statements.find(node => node.name?.text === 'App');
const sync = app.body.statements.find(node => node.name?.text === 'syncScrollbar');
const run = new Function(`${ts.transpile(sync.getText(source))}; return syncScrollbar`)();
const bar = { clientHeight: 184, style: {} }, thumb = { style: {} };
const list = { clientHeight: 400, scrollHeight: 800, scrollTop: 400 };
run(list, thumb, bar);
assert.equal(thumb.style.height, '92px');
assert.equal(thumb.style.transform, 'translateY(92px)');
list.scrollTop = 0;
run(list, thumb, bar);
assert.equal(thumb.style.transform, 'translateY(0px)');
list.scrollHeight = 400;
run(list, thumb, bar);
assert.equal(bar.style.display, 'none');
console.log('check-scrollbar: bottom, top and no overflow pass');
