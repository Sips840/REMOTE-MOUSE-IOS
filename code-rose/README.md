# Code rose

A rose made of glowing letters that grows while its code types itself, then types out a private note. One page, sent as a link.

- `shell.html`: page markup and styles
- `rose.js`: the listing and the WebGL rose
- `app.js`: writing desk, saving, locked links, exports, music
- `build.mjs`: joins them into `index.html` (`node build.mjs <page address> [data.json]`)

Notes are encrypted (AES-GCM) before they go into the page. The key is only in the link, after `#rose-`.
When republishing by hand, first read the live page and keep the JSON in its `#data` element (pass it as `data.json`), or existing links stop opening.

## The web address version

`node build.mjs web <page address ending in />` writes `rose/index.html`, a plain page for any static host such as GitHub Pages. Nobody needs a Claude account.
The note is packed into the link itself (`#note-...`), so nothing is stored on the host. Roses are kept in the writer's own browser. A sent link cannot be changed or withdrawn.
`rose/preview.jpg` is the picture chat apps show beside the link.
