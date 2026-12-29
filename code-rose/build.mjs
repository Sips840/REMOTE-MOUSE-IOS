// Joins the page, the rose and the desk into one file.
// claude.ai page:  node build.mjs <claude.ai page address> [locked notes .json]   writes code-rose/index.html
// plain web page:  node build.mjs web <page address>                              writes rose/index.html
import { readFileSync as r, writeFileSync as w, mkdirSync } from 'node:fs';
const [, , ...args] = process.argv, web = args[0] === 'web', [url = 'https://claude.ai', data] = web ? args.slice(1) : args, d = import.meta.dirname + '/';
if (web && !/^https:\/\/.+\/$/.test(url)) throw Error('the web page address must start with https:// and end with /');
const js = `{\nconst $ = id => document.getElementById(id), HTML0 = $('ui').innerHTML, use = n => Promise.resolve(globalThis.claude?.use?.(n)).catch(() => null);\n${r(d + 'rose.js', 'utf8')}\n${r(d + 'app.js', 'utf8').replace('SHARE_URL', url)}`;
let shell = r(d + 'shell.html', 'utf8').trimEnd(); if (data) shell = shell.replace('{"sealed":{}}', () => r(data, 'utf8').trim());
if (web) shell = shell.replace('</title>', `</title>\n<meta property="og:title" content="A rose for you">\n<meta property="og:description" content="Tap to watch it grow.">\n<meta property="og:type" content="website">\n<meta property="og:url" content="${url}">\n<meta property="og:image" content="${url}preview.jpg">\n<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n<meta name="twitter:card" content="summary_large_image">\n<link rel="icon" href="preview.jpg">`);
if (/<\/script/i.test(js)) throw Error('a closing script tag inside the code would cut the page');
const out = web ? d + '../rose/' : d; mkdirSync(out, { recursive: true });
w(out + 'index.html', `${shell}\n<script id="app">\n${js}</script>\n</body></html>\n`);
