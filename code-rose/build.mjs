// Joins the page, the rose and the desk into one file. Usage: node build.mjs [page address] [locked notes .json]
import { readFileSync as r, writeFileSync as w } from 'node:fs';
const [, , url = 'https://claude.ai', data] = process.argv, d = import.meta.dirname + '/';
const js = `{\nconst $ = id => document.getElementById(id), HTML0 = $('ui').innerHTML, use = n => Promise.resolve(globalThis.claude?.use?.(n)).catch(() => null);\n${r(d + 'rose.js', 'utf8')}\n${r(d + 'app.js', 'utf8').replace('SHARE_URL', url)}`;
let shell = r(d + 'shell.html', 'utf8').trimEnd(); if (data) shell = shell.replace('{"sealed":{}}', () => r(data, 'utf8').trim());
if (/<\/script/i.test(js)) throw Error('a closing script tag inside the code would cut the page');
w(d + 'index.html', `${shell}\n<script id="app">\n${js}</script>\n</body></html>\n`);
