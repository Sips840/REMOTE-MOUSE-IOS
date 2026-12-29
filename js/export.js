// The scriptures of a world, bound as PDF, Word, plain text or a spreadsheet of the chronicle.
{
const T = globalThis.T, { S } = T;
const E = T.exporter = {};
const cap = s => s[0].toUpperCase() + s.slice(1);
const slug = s => s.normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'world';
E.name = (W, what, ext) => { const d = new Date(), z = n => String(n).padStart(2, '0'); return `${slug(W.name)}-${what}-year-${Math.floor(W.year)}-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}.${ext}`; };

// One neutral list of blocks feeds every format: [kind, text]
E.book = W => {
  const b = [['title', `The Scriptures of ${W.name}`], ['sub', `As they stood in year ${Math.floor(W.year)}. ${Math.round(S.pop(W))} souls, ${S.live(W).length} towns.`]];
  for (const p of W.peoples) {
    const live = S.alive(W, p); b.push(['h1', cap(p.name) + (live ? '' : ' (gone)')]);
    b.push(['p', p.seen ? `They speak of ${S.godName(p)}, who is ${S.moodWord(p.mood)}.${p.parent ? ` They parted from ${S.people(W, p.parent)?.name} in year ${Math.floor(p.born)}.` : ''}` : 'They never noticed the sky.']);
    p.laws.forEach((l, i) => { b.push(['law', `${i + 1}. ${l.text}`]); b.push(['note', `${l.gloss} ${l.why}${l.spoken && l.spoken !== l.text ? ` What was actually said: "${l.spoken}"` : ''}`]); });
  }
  if (W.you) { b.push(['h1', 'You'], ['p', 'You speak of something above, which has not given its name.'], ['law', `1. ${T.yourLaw(W)}`], ['note', T.yourProof(W)]); }
  if (W.finds.length) { b.push(['h1', 'What the astronomers found']); for (const f of W.finds) { b.push(['law', `${f.title} (year ${f.y})`]); b.push(['p', f.x]); } }
  b.push(['h1', 'The chronicle']);
  let c = -1; for (const e of W.log) { const q = Math.floor(e.y / 100); if (q !== c) { c = q; b.push(['h2', `Years ${q * 100} to ${q * 100 + 99}`]); } b.push(['p', `${e.y}. ${e.x}`]); }
  return b;
};
E.txt = W => E.book(W).map(([k, t]) => k === 'title' ? t.toUpperCase() + '\n' : k === 'h1' ? '\n\n' + t + '\n' + '='.repeat(t.length) : k === 'h2' ? '\n' + t : k === 'note' ? '   ' + t : t).join('\n') + '\n';
E.csv = W => { const q = s => { s = String(s); if (/^[=+\-@]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; }; const nm = (a, i) => a.find(x => x.id === i)?.name || ''; return '\ufeffyear,kind,people,town,event,seen at\r\n' + W.log.map(e => [e.y, e.t, nm(W.peoples, e.p), nm(W.villages, e.v), e.x, e.r ? new Date(e.r).toISOString() : 'while away'].map(q).join(',')).join('\r\n') + '\r\n'; };

const latin = s => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
E.pdf = W => {
  const ctx = document.createElement('canvas').getContext('2d'), PW = 420, PH = 595, MX = 48, top = 540, bot = 52, pages = []; let ops = [], y = top;
  const st = { title: ['F2', 27, 31, 0], sub: ['F3', 12, 16, 6], h1: ['F2', 18, 23, 22], h2: ['F2', 12, 16, 12], law: ['F2', 11.5, 15, 9], note: ['F3', 9.5, 12.5, 1], p: ['F1', 10.5, 14, 4] };
  const css = { F1: 'normal 400', F2: 'normal 700', F3: 'italic 400' };
  const esc = s => s.replace(/[\\()]/g, '\\$&');
  const newPage = () => { if (ops.length) pages.push(ops); ops = []; y = top; };
  const glyph = (g, x0, y0, s) => { ops.push('q 1 0.18 0.43 RG 5 w 1 J 1 j'); g.forEach(([a, b], i) => ops.push(`${(x0 + a * s).toFixed(1)} ${(y0 - b * s).toFixed(1)} ${i ? 'l' : 'm'}`)); ops.push('S Q'); };
  if (W.glyph) { glyph(W.glyph, PW / 2 - 45, 500, 90); y = 350; }
  for (const [k, raw] of E.book(W)) {
    const [f, sz, lh, gap] = st[k]; ctx.font = `${css[f]} ${sz}px "Times New Roman", Times, serif`;
    const lines = []; let cur = ''; for (const w of latin(raw).split(' ')) { const t = cur ? cur + ' ' + w : w; if (cur && ctx.measureText(t).width > PW - MX * 2 - 4) { lines.push(cur); cur = w; } else cur = t; } lines.push(cur);
    y -= gap; if (y - lh * Math.min(lines.length, 2) - (k[0] === 'h' ? 34 : 0) < bot) newPage();
    for (const l of lines) { if (y - lh < bot) newPage(); y -= lh; const x = k === 'title' || k === 'sub' ? (PW - ctx.measureText(l).width) / 2 : MX; ops.push(`BT /${f} ${sz} Tf ${k === 'h1' || k === 'title' ? '0.23 0.09 0.22' : '0.12 0.08 0.12'} rg ${x.toFixed(1)} ${y.toFixed(1)} Td (${esc(l)}) Tj ET`); }
  }
  newPage();
  const objs = [], add = s => objs.push(s), n = pages.length;
  add('<</Type/Catalog/Pages 2 0 R>>'); add(`<</Type/Pages/Count ${n}/Kids[${pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}]>>`);
  for (const f of ['Times-Roman', 'Times-Bold', 'Times-Italic']) add(`<</Type/Font/Subtype/Type1/BaseFont/${f}/Encoding/WinAnsiEncoding>>`);
  pages.forEach((o, i) => { const s = o.join('\n') + `\nBT /F3 9 Tf 0.4 0.3 0.4 rg ${PW / 2 - 6} 28 Td (${i + 1}) Tj ET`; add(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${PW} ${PH}]/Resources<</Font<</F1 3 0 R/F2 4 0 R/F3 5 0 R>>>>/Contents ${7 + i * 2} 0 R>>`); add(`<</Length ${s.length}>>\nstream\n${s}\nendstream`); });
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'; const at = []; objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(a => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  const u = new Uint8Array(out.length); for (let i = 0; i < out.length; i++) u[i] = out.charCodeAt(i); return new Blob([u], { type: 'application/pdf' });
};

let crcT; const crc = u => { crcT = crcT || Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }); let c = ~0; for (const b of u) c = crcT[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };
const zip = files => {
  const te = new TextEncoder(), parts = [], dir = []; let off = 0;
  for (const [name, text] of files) {
    const n = te.encode(name), d = te.encode(text), c = crc(d), h = new DataView(new ArrayBuffer(30)), e = new DataView(new ArrayBuffer(46));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(12, 0x21, true); h.setUint32(14, c, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true);
    e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(14, 0x21, true); e.setUint32(16, c, true); e.setUint32(20, d.length, true); e.setUint32(24, d.length, true); e.setUint16(28, n.length, true); e.setUint32(42, off, true);
    parts.push(h.buffer, n, d); dir.push(e.buffer, n); off += 30 + n.length + d.length;
  }
  const size = dir.reduce((a, x) => a + x.byteLength, 0), z = new DataView(new ArrayBuffer(22)); z.setUint32(0, 0x06054b50, true); z.setUint16(8, files.length, true); z.setUint16(10, files.length, true); z.setUint32(12, size, true); z.setUint32(16, off, true);
  return new Blob([...parts, ...dir, z.buffer], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
};
E.docx = W => {
  const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
  const ids = { title: 'Title', sub: 'Subtitle', h1: 'Heading1', h2: 'Heading2', law: 'Law', note: 'Source', p: 'Normal' };
  const style = (id, name, sz, x = '', pp = '') => `<w:style w:type="paragraph" w:styleId="${id}"${id === 'Normal' ? ' w:default="1"' : ''}><w:name w:val="${name}"/>${id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/>'}<w:pPr>${pp}</w:pPr><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/>${x}<w:sz w:val="${sz}"/></w:rPr></w:style>`;
  const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return zip([
    ['[Content_Types].xml', x + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>'],
    ['_rels/.rels', x + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/_rels/document.xml.rels', x + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ['word/styles.xml', x + `<w:styles ${ns}>${style('Normal', 'Normal', 22, '', '<w:spacing w:after="100"/>')}${style('Title', 'Title', 56, '<w:b/>', '<w:jc w:val="center"/>')}${style('Subtitle', 'Subtitle', 24, '<w:i/>', '<w:jc w:val="center"/>')}${style('Heading1', 'heading 1', 36, '<w:b/>', '<w:keepNext/><w:spacing w:before="420" w:after="120"/><w:outlineLvl w:val="0"/>')}${style('Heading2', 'heading 2', 26, '<w:b/>', '<w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/>')}${style('Law', 'Law', 24, '<w:b/>', '<w:keepNext/><w:spacing w:before="160" w:after="20"/>')}${style('Source', 'Source', 19, '<w:i/>')}</w:styles>`],
    ['word/document.xml', x + `<w:document ${ns}><w:body>${E.book(W).map(([k, t]) => `<w:p><w:pPr><w:pStyle w:val="${ids[k]}"/></w:pPr><w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`).join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="700" w:footer="700" w:gutter="0"/></w:sectPr></w:body></w:document>`]
  ]);
};

// Hand a file to whoever can take it: the Claude app, the iPhone share sheet, or a plain download.
const host = globalThis.claude?.use ? globalThis.claude.use('downloads').catch(() => null) : null;
E.save = async (filename, data) => {
  if (host) {
    const d = await Promise.race([host, new Promise(r => setTimeout(r, 9000, null))]);
    if (!d) throw Error('Saving files is not available in this view. Use Copy instead.');
    try { await d.save({ filename, data }); return true; } catch (e) { if (e?.code === 'declined') return false; if (e?.code === 'rate_limited') throw Error('A save is already waiting. Finish that one first.'); throw Error('The file could not be saved here. Use Copy instead.'); }
  }
  const blob = data instanceof Blob ? data : new Blob([data], { type: 'text/plain;charset=utf-8' });
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.maxTouchPoints > 1 && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); return true;
};
}
