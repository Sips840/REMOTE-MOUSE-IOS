namespace RemotePad;

// The control panel page: one self contained document, no frameworks or CDNs. Everything dynamic goes in through
// textContent. {{nonce}} is swapped for the CSP nonce of each response.
static partial class Panel
{
    const string Expired = """
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light"><title>RemotePad</title></head>
<body><p>This link was already used or has expired. Open RemotePad again from the app menu.</p></body></html>
""";

    const string Html = """
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>RemotePad</title>
<link rel="icon" href="icon.png">
<style nonce="{{nonce}}">
:root {
  --bg1: #41454C; --bg2: #26292E;
  --card1: #383C42; --card2: #2C2F34; --well: #25282C;
  --ink: #ECECEC; --dim: #9AA0A6; --accent: #F0913A; --accent-ink: #F5A35A; --on-accent: #1F2125;
  --hi: rgba(255,255,255,.055); --lo: rgba(0,0,0,.55); --line: rgba(255,255,255,.07);
  --danger: #FF7B6B; --ok: #5BD68A; --glow: rgba(255,255,255,.85);
  --raised: 8px 8px 18px var(--lo), -6px -6px 16px var(--hi);
  --raised-sm: 4px 4px 9px var(--lo), -3px -3px 8px var(--hi);
  --inset: inset 4px 4px 9px var(--lo), inset -3px -3px 8px var(--hi);
  --radius: 22px;
  color-scheme: dark;
}
@media (prefers-color-scheme: light) {
  :root {
    --bg1: #E9EAEC; --bg2: #D2D4D8;
    --card1: #EEF0F2; --card2: #DFE1E5; --well: #DADCE0;
    --ink: #26292E; --dim: #5F656E; --accent-ink: #A8550F; --on-accent: #1F2125;
    --hi: rgba(255,255,255,.95); --lo: rgba(130,136,148,.5); --line: rgba(0,0,0,.07);
    --danger: #BF3B29; --ok: #17924F; --glow: rgba(255,255,255,1);
    color-scheme: light;
  }
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html { background: var(--bg2); }
body {
  margin: 0; min-height: 100vh; color: var(--ink);
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Ubuntu, Cantarell, "Noto Sans", sans-serif;
  background: linear-gradient(165deg, var(--bg1) 0%, var(--bg2) 70%) fixed;
  -webkit-font-smoothing: antialiased;
}
button, input { font: inherit; color: inherit; }
h1, h2, h3, p { margin: 0; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }

.top {
  position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: 16px;
  padding: 14px clamp(16px, 3vw, 28px); background: linear-gradient(180deg, var(--bg1), color-mix(in srgb, var(--bg1) 85%, transparent));
  backdrop-filter: blur(8px); border-bottom: 1px solid var(--line);
}
.brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
.logo { width: 42px; height: 42px; border-radius: 12px; box-shadow: var(--raised-sm); flex: none; }
.brand h1 { font-size: 19px; font-weight: 650; letter-spacing: .2px; }
.sub { color: var(--dim); font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; }
.spacer { flex: 1; }
.pill {
  display: inline-flex; align-items: center; gap: 9px; padding: 8px 16px 8px 13px; border-radius: 999px;
  background: linear-gradient(145deg, var(--card1), var(--card2)); box-shadow: var(--raised-sm); font-weight: 600; white-space: nowrap;
}
.dot { width: 10px; height: 10px; border-radius: 50%; background: var(--dim); flex: none; }
.pill.connected .dot { background: var(--ok); box-shadow: 0 0 10px var(--ok); }
.pill.pairing .dot { background: var(--accent); box-shadow: 0 0 10px var(--accent); animation: blink 1.4s ease-in-out infinite; }
.pill.offline .dot { background: var(--danger); box-shadow: 0 0 10px var(--danger); }
.ver { color: var(--dim); font-size: 12.5px; font-variant-numeric: tabular-nums; }
@keyframes blink { 50% { opacity: .35; } }

.banner {
  margin: 16px clamp(16px, 3vw, 28px) 0; padding: 14px 18px; border-radius: 16px; display: flex; align-items: center; gap: 14px;
  background: linear-gradient(145deg, var(--card1), var(--card2)); box-shadow: var(--raised-sm); border-left: 4px solid var(--danger);
}
.banner p { flex: 1; }
.banner strong { display: block; }

main {
  display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px;
  padding: 22px clamp(16px, 3vw, 28px) 8px; max-width: 1280px; margin: 0 auto;
}
@media (max-width: 860px) { main { grid-template-columns: minmax(0, 1fr); gap: 18px; } }
.card {
  background: linear-gradient(145deg, var(--card1), var(--card2)); border-radius: var(--radius); box-shadow: var(--raised);
  padding: 20px 22px 22px; display: flex; flex-direction: column; gap: 14px; min-width: 0;
}
.card > header { display: flex; align-items: center; gap: 10px; min-height: 34px; flex-wrap: wrap; }
.card > header h2 { font-size: 15px; font-weight: 650; flex: 1; letter-spacing: .2px; }
.ic { width: 20px; height: 20px; fill: none; stroke: var(--accent); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; flex: none; }
.muted { color: var(--dim); }
.small { font-size: 12.5px; }

.btn {
  position: relative; border: 0; border-radius: 12px; padding: 8px 14px; cursor: pointer; white-space: nowrap;
  background: linear-gradient(145deg, var(--card1), var(--card2)); box-shadow: var(--raised-sm); font-weight: 560;
  transition: box-shadow .15s, transform .15s, color .15s;
}
.btn:hover { color: var(--accent-ink); }
.btn:active { box-shadow: var(--inset); transform: translateY(1px); }
.btn:disabled { cursor: default; opacity: .6; }
.btn.small { padding: 5px 11px; border-radius: 10px; font-size: 12.5px; }
.btn.primary { background: linear-gradient(145deg, #F6A257, #E5822B); color: var(--on-accent); }
.btn.primary:hover { color: var(--on-accent); filter: brightness(1.05); }
.btn.danger { color: var(--danger); }
.btn.busy { color: transparent !important; }
.btn.busy::after {
  content: ""; position: absolute; inset: 0; margin: auto; width: 14px; height: 14px; border-radius: 50%;
  border: 2px solid var(--dim); border-top-color: var(--accent); animation: spin .7s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
.actions { display: flex; gap: 10px; flex-wrap: wrap; }

.hero { display: flex; align-items: center; gap: 14px; padding: 14px 16px; border-radius: 16px; box-shadow: var(--inset); background: var(--well); }
.hero .big { font-size: 18px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hero .ic { width: 30px; height: 30px; }
.hero > div { min-width: 0; }
.hero.on .ic { stroke: var(--ok); filter: drop-shadow(0 0 6px color-mix(in srgb, var(--ok) 60%, transparent)); }
dl.kv { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 7px 16px; margin: 0; }
dl.kv dt { color: var(--dim); }
dl.kv dd { margin: 0; overflow-wrap: anywhere; }
.mono { font-family: ui-monospace, "SF Mono", "Cascadia Mono", "Ubuntu Mono", Consolas, monospace; font-size: 12.5px; }
.warn .mono { white-space: nowrap; }
.path { overflow-wrap: anywhere; }
.tight { list-style: none; margin: 0; padding: 10px 12px; display: grid; gap: 6px; border-radius: 12px; background: var(--well); box-shadow: var(--inset); }
.tight li { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 12px; font-size: 12.5px; }
.tight li span:last-child { color: var(--dim); }
@media (max-width: 560px) { .tight li { grid-template-columns: minmax(0, 1fr); gap: 0; } }
.warn { padding: 10px 12px; border-radius: 12px; background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--ink); }

.pin { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 18px 10px 20px; border-radius: 18px; background: var(--well); box-shadow: var(--inset); }
.digits { display: flex; gap: 10px; }
.digits span {
  width: 52px; height: 66px; display: grid; place-items: center; border-radius: 14px; font-size: 34px; font-weight: 700;
  font-variant-numeric: tabular-nums; background: linear-gradient(145deg, var(--card1), var(--card2)); box-shadow: var(--raised-sm);
  animation: pulse 2.2s ease-in-out infinite;
}
.digits span.gap { margin-left: 14px; }
@keyframes pulse { 50% { box-shadow: var(--raised-sm), 0 0 16px color-mix(in srgb, var(--accent) 45%, transparent); color: var(--accent-ink); } }
.steps { margin: 0; padding-left: 20px; display: grid; gap: 6px; }
.steps b { color: var(--accent-ink); font-weight: 600; }

.drop {
  border-radius: 18px; padding: 22px 16px; text-align: center; display: grid; gap: 10px; justify-items: center;
  background: var(--well); box-shadow: var(--inset); border: 2px dashed color-mix(in srgb, var(--dim) 45%, transparent);
  transition: border-color .15s, background .15s;
}
.drop.over { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 10%, var(--well)); }
.drop .ic { width: 34px; height: 34px; }

.list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.list.scroll { max-height: 290px; overflow: auto; padding: 4px 6px 6px 4px; margin: -4px -6px -6px -4px; }
.item { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 14px; background: linear-gradient(145deg, var(--card1), var(--card2)); box-shadow: var(--raised-sm); min-width: 0; }
.item .grow { flex: 1; min-width: 0; }
.item .name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item .meta { color: var(--dim); font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item .meta.err { color: var(--danger); white-space: normal; }
.item .meta.ok { color: var(--ok); }
.badge { font-size: 11.5px; font-weight: 650; padding: 2px 8px; border-radius: 999px; color: var(--ok); box-shadow: var(--inset); margin-left: 6px; vertical-align: 1px; }
.bar { height: 6px; border-radius: 6px; background: var(--well); box-shadow: var(--inset); margin-top: 6px; overflow: hidden; }
.bar i { display: block; height: 100%; width: 0; border-radius: 6px; background: linear-gradient(90deg, #E5822B, #F6A257); transition: width .2s; }
.empty { color: var(--dim); padding: 10px 2px; }

.row { display: flex; align-items: center; gap: 14px; }
.row .grow { flex: 1; min-width: 0; }
.label { font-weight: 600; }
.switch {
  width: 52px; height: 30px; border-radius: 999px; border: 0; padding: 0; position: relative; cursor: pointer; flex: none;
  background: var(--well); box-shadow: var(--inset); transition: background .2s;
}
.switch::after {
  content: ""; position: absolute; top: 4px; left: 4px; width: 22px; height: 22px; border-radius: 50%;
  background: linear-gradient(145deg, var(--card1), var(--card2)); box-shadow: 2px 2px 5px var(--lo), -1px -1px 3px var(--hi);
  transition: transform .2s, background .2s, box-shadow .2s;
}
.switch[aria-checked="true"] { background: color-mix(in srgb, var(--accent) 70%, var(--well)); }
.switch[aria-checked="true"]::after { transform: translateX(22px); background: #FFFFFF; box-shadow: 0 0 10px var(--glow), 0 0 3px var(--glow); }
.switch:disabled { opacity: .6; cursor: default; }
hr { border: 0; border-top: 1px solid var(--line); margin: 2px 0; width: 100%; }
.code { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 12px; background: var(--well); box-shadow: var(--inset); }
.code code { flex: 1; overflow-wrap: anywhere; }

.feed { list-style: none; margin: 0; padding: 0; max-height: 330px; overflow: auto; display: grid; gap: 2px; }
.feed li { display: grid; grid-template-columns: 12px minmax(0, 1fr) auto; gap: 10px; align-items: baseline; padding: 7px 4px; border-bottom: 1px solid var(--line); }
.feed li:last-child { border-bottom: 0; }
.feed .k { width: 8px; height: 8px; border-radius: 50%; background: var(--dim); align-self: center; }
.feed .k.good { background: var(--ok); }
.feed .k.warm { background: var(--accent); }
.feed .k.bad { background: var(--danger); }
.feed time { color: var(--dim); font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.feed li.fresh { animation: fresh 1.2s ease-out; }
@keyframes fresh { from { background: color-mix(in srgb, var(--accent) 16%, transparent); } }
pre.log {
  margin: 0; height: 330px; overflow: auto; padding: 12px 14px; border-radius: 14px; background: var(--well); box-shadow: var(--inset);
  white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.5;
}
.check { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; color: var(--dim); }
.check .switch { width: 40px; height: 24px; }
.check .switch::after { width: 16px; height: 16px; }
.check .switch[aria-checked="true"]::after { transform: translateX(16px); }

footer.bottom { display: flex; gap: 12px; flex-wrap: wrap; justify-content: center; padding: 18px 16px 30px; }

#toasts { position: fixed; right: 18px; bottom: 18px; display: grid; gap: 10px; z-index: 20; max-width: min(420px, calc(100vw - 36px)); }
.toast {
  padding: 12px 16px; border-radius: 14px; background: linear-gradient(145deg, var(--card1), var(--card2)); box-shadow: var(--raised);
  border-left: 4px solid var(--ok); animation: up .2s ease-out;
}
.toast.err { border-left-color: var(--danger); }
@keyframes up { from { transform: translateY(8px); opacity: 0; } }
dialog {
  border: 0; border-radius: var(--radius); padding: 24px; width: min(420px, calc(100vw - 32px)); color: var(--ink);
  background: linear-gradient(145deg, var(--card1), var(--card2)); box-shadow: var(--raised);
}
dialog::backdrop { background: rgba(0,0,0,.45); backdrop-filter: blur(3px); }
dialog h3 { font-size: 17px; margin-bottom: 8px; }
dialog .actions { justify-content: flex-end; margin-top: 20px; }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
@media (max-width: 560px) {
  .top { flex-wrap: wrap; gap: 10px; }
  .spacer { display: none; }
  .ver { display: none; }
  .digits { gap: 6px; }
  .digits span { width: 40px; height: 54px; font-size: 27px; }
  .digits span.gap { margin-left: 8px; }
}
</style>
</head>
<body>
<svg width="0" height="0" class="sr" aria-hidden="true">
  <symbol id="i-link" viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/></symbol>
  <symbol id="i-key" viewBox="0 0 24 24"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/></symbol>
  <symbol id="i-up" viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></symbol>
  <symbol id="i-down" viewBox="0 0 24 24"><path d="M12 4v12M7 11l5 5 5-5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></symbol>
  <symbol id="i-phone" viewBox="0 0 24 24"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18h2"/></symbol>
  <symbol id="i-gear" viewBox="0 0 24 24"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></symbol>
  <symbol id="i-pulse" viewBox="0 0 24 24"><path d="M3 12h4l3-7 4 14 3-7h4"/></symbol>
  <symbol id="i-doc" viewBox="0 0 24 24"><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/></symbol>
</svg>

<header class="top">
  <div class="brand">
    <img class="logo" src="icon.png" alt="" width="42" height="42">
    <div><h1>RemotePad</h1><span class="sub" id="host">Control panel</span></div>
  </div>
  <div class="spacer"></div>
  <div class="pill" id="pill" role="status" aria-live="polite"><span class="dot"></span><span id="pillText">Starting</span></div>
  <span class="ver" id="ver"></span>
</header>

<div class="banner" id="offline" role="alert" hidden>
  <p><strong id="offTitle">RemotePad isn't running</strong><span class="muted" id="offText">Start it from the app menu. This window reconnects by itself while RemotePad comes back.</span></p>
  <button class="btn" id="retry" type="button">Try again</button>
</div>

<main>
  <section class="card" aria-labelledby="h-conn">
    <header><svg class="ic" aria-hidden="true"><use href="#i-link"/></svg><h2 id="h-conn">Connection</h2></header>
    <div class="hero" id="phoneHero">
      <svg class="ic" aria-hidden="true"><use href="#i-phone"/></svg>
      <div><div class="big" id="phoneName">Waiting for your phone</div><div class="muted small" id="phoneSub">Open RemotePad on your phone to connect</div></div>
    </div>
    <dl class="kv">
      <dt>This laptop</dt><dd id="laptop">...</dd>
      <dt>Address</dt><dd id="addr" class="mono">...</dd>
      <dt>File transfer</dt><dd id="files">...</dd>
      <dt>Discovery</dt><dd id="disc">...</dd>
      <dt>Running for</dt><dd id="uptime">...</dd>
    </dl>
    <p class="warn small" id="inputWarn" hidden>Mouse and keyboard control needs a one time setup: run <span class="mono">remotepad --install</span> in a terminal.</p>
  </section>

  <section class="card" aria-labelledby="h-pair">
    <header><svg class="ic" aria-hidden="true"><use href="#i-key"/></svg><h2 id="h-pair">Pairing</h2></header>
    <div id="pinBox" class="pin" hidden aria-live="assertive">
      <p><strong id="pinPhone"></strong> <span class="muted">wants to pair</span></p>
      <div class="digits" id="digits" aria-hidden="true"></div>
      <p class="sr" id="pinSr"></p>
      <p class="muted">Type this PIN on your phone</p>
    </div>
    <div id="pinHint">
      <ol class="steps">
        <li>Open <b>RemotePad</b> on your phone</li>
        <li>Go to <b>Devices</b></li>
        <li>Tap <b id="hintHost">this laptop</b></li>
      </ol>
      <p class="muted small" id="hintAddr"></p>
    </div>
  </section>

  <section class="card" aria-labelledby="h-send">
    <header><svg class="ic" aria-hidden="true"><use href="#i-up"/></svg><h2 id="h-send">Send to phone</h2></header>
    <div class="drop" id="drop">
      <svg class="ic" aria-hidden="true"><use href="#i-up"/></svg>
      <p>Drop files anywhere on this window</p>
      <button class="btn primary" type="button" id="pick">Choose files</button>
      <input type="file" id="file" multiple hidden>
      <p class="muted small">Up to 4 GB each. The phone gets them right away, or when it next connects within an hour.</p>
    </div>
    <ul class="list" id="uploads" aria-live="polite"></ul>
  </section>

  <section class="card" aria-labelledby="h-recv">
    <header><svg class="ic" aria-hidden="true"><use href="#i-down"/></svg><h2 id="h-recv">Received files</h2>
      <button class="btn small" type="button" id="recvRefresh">Refresh</button>
      <button class="btn small" type="button" id="recvOpen">Open folder</button></header>
    <ul class="list scroll" id="recv"></ul>
    <p class="muted small mono path" id="recvDir"></p>
  </section>

  <section class="card" aria-labelledby="h-phones">
    <header><svg class="ic" aria-hidden="true"><use href="#i-phone"/></svg><h2 id="h-phones">Paired phones</h2>
      <button class="btn small danger" type="button" id="forget" hidden>Forget all</button></header>
    <ul class="list" id="devices"></ul>
  </section>

  <section class="card" aria-labelledby="h-set">
    <header><svg class="ic" aria-hidden="true"><use href="#i-gear"/></svg><h2 id="h-set">Settings</h2></header>
    <div class="row">
      <div class="grow"><div class="label" id="l-startup">Start at login</div><div class="muted small" id="d-startup">RemotePad starts in the background when you log in</div></div>
      <button class="switch" type="button" role="switch" aria-checked="false" id="startup" aria-labelledby="l-startup" aria-describedby="d-startup"></button>
    </div>
    <div class="row">
      <div class="grow"><div class="label" id="l-notify">Notifications</div><div class="muted small" id="d-notify">Pairing PIN, phone connected and files received</div></div>
      <button class="switch" type="button" role="switch" aria-checked="false" id="notify" aria-labelledby="l-notify" aria-describedby="d-notify"></button>
    </div>
    <div id="helpers" hidden>
      <hr>
      <div class="row"><div class="grow label">Helper tools</div><button class="btn small" type="button" id="helpRescan">Check again</button></div>
      <p class="muted small" id="helpSum"></p>
      <ul class="tight" id="helpList"></ul>
      <div class="code" id="helpCmdBox" hidden><code class="mono" id="helpCmd"></code><button class="btn small" type="button" id="helpCopy">Copy</button></div>
      <p class="muted small" id="helpHow" hidden>Run it in a terminal, then press Check again. Nothing else needs a restart.</p>
    </div>
  </section>

  <section class="card" aria-labelledby="h-act">
    <header><svg class="ic" aria-hidden="true"><use href="#i-pulse"/></svg><h2 id="h-act">Activity</h2></header>
    <ul class="feed" id="feed" aria-live="polite"></ul>
    <p class="empty" id="feedEmpty">Nothing yet. Connections, pairing and files show up here as they happen.</p>
  </section>

  <section class="card" aria-labelledby="h-log">
    <header><svg class="ic" aria-hidden="true"><use href="#i-doc"/></svg><h2 id="h-log">Log</h2>
      <label class="check small"><span>Auto refresh</span><button class="switch" type="button" role="switch" aria-checked="true" id="logAuto" aria-label="Auto refresh the log"></button></label>
      <button class="btn small" type="button" id="logCopy">Copy</button>
      <button class="btn small" type="button" id="logOpen">Open file</button></header>
    <pre class="log mono" id="log" tabindex="0" aria-label="Today's log"></pre>
  </section>
</main>

<footer class="bottom">
  <button class="btn" type="button" id="openRecv">Open received folder</button>
  <button class="btn" type="button" id="restart">Restart RemotePad</button>
  <button class="btn danger" type="button" id="quit">Quit RemotePad</button>
</footer>

<div id="toasts" aria-live="polite"></div>

<dialog id="ask" aria-labelledby="askTitle" aria-describedby="askText">
  <h3 id="askTitle"></h3>
  <p class="muted" id="askText"></p>
  <div class="actions"><button class="btn" type="button" id="askNo">Cancel</button><button class="btn" type="button" id="askYes"></button></div>
</dialog>

<script nonce="{{nonce}}">
'use strict';
const $ = (s) => document.querySelector(s);
let status = null, skew = 0, down = false, quitting = false, restarting = false;
const seen = new Set();

function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of kids) if (c != null) e.append(c);
  return e;
}

async function api(path, body) {
  const opt = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  let r;
  try {
    r = await fetch(path, opt);
  } catch (e) {
    setDown(true);
    throw new Error("RemotePad isn't answering");
  }
  let data = {};
  try { data = await r.json(); } catch (e) { /* not JSON */ }
  if (!r.ok) {
    if (r.status === 404 || r.status === 403) setDown(true);
    throw new Error(data.error || `Something went wrong (${r.status})`);
  }
  return data;
}

function toast(text, bad) {
  const t = el('div', { class: 'toast' + (bad ? ' err' : ''), role: bad ? 'alert' : 'status', text });
  $('#toasts').append(t);
  setTimeout(() => t.remove(), bad ? 6000 : 3500);
}

async function busy(btn, fn) {
  if (btn.disabled) return;
  btn.disabled = true;
  btn.classList.add('busy');
  try {
    const r = await fn();
    if (r && r.msg) toast(r.msg);
    return r;
  } catch (e) {
    toast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.classList.remove('busy');
  }
}

function ask(title, text, yes, danger) {
  return new Promise((done) => {
    const d = $('#ask');
    $('#askTitle').textContent = title;
    $('#askText').textContent = text;
    const y = $('#askYes');
    y.textContent = yes;
    y.className = 'btn ' + (danger ? 'danger' : 'primary');
    d.returnValue = '';
    d.onclose = () => done(d.returnValue === 'yes');
    d.showModal();
    $('#askNo').focus();
  });
}
$('#askNo').onclick = () => $('#ask').close('no');
$('#askYes').onclick = () => $('#ask').close('yes');

function size(b) {
  if (b < 1024) return b + ' B';
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do { b /= 1024; i++; } while (b >= 1024 && i < u.length - 1);
  return (b < 10 ? b.toFixed(1) : Math.round(b)) + ' ' + u[i];
}
const nowMs = () => Date.now() + skew;
function ago(iso) {
  const t = Date.parse(iso);
  if (!t || t < 0) return 'never';
  const s = Math.max(0, (nowMs() - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  if (s < 172800) return 'yesterday';
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
function day(iso) { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); }
function clock(iso) { return new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
function span(sec) {
  sec = Math.max(0, Math.floor(sec));
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  if (d) return `${d} d ${h} h`;
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min`;
  return `${sec} s`;
}

function setDown(on) {
  if (on === down) return;
  down = on;
  $('#offline').hidden = !on;
  if (on) {
    $('#offTitle').textContent = quitting ? 'RemotePad has quit' : restarting ? 'RemotePad is restarting' : "RemotePad isn't running";
    $('#offText').textContent = quitting ? ' Start it again from the app menu.' : restarting ? ' This window reconnects in a moment.'
      : ' Start it from the app menu. This window reconnects by itself while RemotePad comes back.';
    $('#pill').className = 'pill offline';
    $('#pillText').textContent = quitting ? 'Quit' : restarting ? 'Restarting' : 'Not running';
  } else if (restarting) {
    restarting = false;
    toast('RemotePad restarted');
  }
}

let pending = null;
function refreshSoon() {
  clearTimeout(pending);
  pending = setTimeout(refresh, 120);
}
async function refresh() {
  try {
    status = await api('api/status');
  } catch (e) {
    return;
  }
  setDown(false);
  skew = Date.parse(status.now) - Date.now();
  render();
}

const discText = { Avahi: 'On, the phone finds this laptop by itself (Avahi)', mDNS: 'On, the phone finds this laptop by itself', off: "Off, type this laptop's address on the phone", starting: 'Starting' };

function render() {
  const s = status;
  const win = s.platform === 'windows';
  $('#ver').textContent = 'v' + s.version;
  $('#host').textContent = `${s.host} \u00b7 ${s.os}`;
  const pill = $('#pill');
  pill.className = 'pill ' + s.state;
  $('#pillText').textContent = s.state === 'connected' ? 'Connected' : s.state === 'pairing' ? 'Pairing' : 'Waiting for phone';

  const hero = $('#phoneHero');
  hero.classList.toggle('on', !!s.phone);
  $('#phoneName').textContent = s.phone ? s.phone.name : 'Waiting for your phone';
  $('#phoneSub').textContent = s.phone ? `From ${s.phone.ip}, connected ${ago(s.phone.since)}` : 'Open RemotePad on your phone to connect';
  $('#laptop').textContent = `${s.host} (${s.user})`;
  const addr = $('#addr');
  addr.textContent = '';
  if (!s.addresses.length) addr.textContent = 'No network connection';
  for (const a of s.addresses) addr.append(el('div', { text: `${a.ip}:${s.port}  (${a.nic})` }));
  $('#files').textContent = s.files ? `On, port ${s.port + 1}` : `Off, couldn't open port ${s.port + 1}`;
  $('#disc').textContent = discText[s.discovery] || s.discovery;
  $('#inputWarn').hidden = s.input;
  tick();

  const pin = s.pin;
  $('#pinBox').hidden = !pin;
  $('#pinHint').hidden = !!pin;
  if (pin) {
    $('#pinPhone').textContent = pin.phone || 'A phone';
    const digits = $('#digits');
    if (digits.dataset.code !== pin.code) {
      digits.dataset.code = pin.code;
      digits.textContent = '';
      [...pin.code].forEach((c, i) => digits.append(el('span', { class: i === 3 ? 'gap' : '', text: c })));
      $('#pinSr').textContent = 'PIN ' + [...pin.code].join(' ');
    }
  }
  $('#hintHost').textContent = s.host;
  $('#hintAddr').textContent = s.addresses.length ? `Not in the list? Add it by address: ${s.addresses[0].ip}` : '';

  const list = $('#devices');
  list.textContent = '';
  for (const d of s.devices) {
    const name = el('div', { class: 'name', text: d.name || 'Unnamed phone' });
    if (d.current) name.append(el('span', { class: 'badge', text: 'Connected' }));
    const rm = el('button', { class: 'btn small danger', type: 'button', text: 'Remove', 'aria-label': `Remove ${d.name}` });
    rm.onclick = async () => {
      if (!await ask(`Remove ${d.name}?`, d.current ? 'It is connected right now and will be disconnected. To use it again it has to pair with a new PIN.' : 'To use it again it has to pair with a new PIN.', 'Remove', true)) return;
      await busy(rm, () => api('api/devices/remove', { id: d.id }));
      refresh();
    };
    list.append(el('li', { class: 'item' },
      el('div', { class: 'grow' }, name, el('div', { class: 'meta', text: `Paired ${day(d.pairedAt)} \u00b7 last seen ${d.current ? 'now' : ago(d.lastSeen)}` })),
      rm));
  }
  if (!s.devices.length) list.append(el('li', { class: 'empty', text: 'No phones paired yet.' }));
  $('#forget').hidden = s.devices.length < 2;

  $('#l-startup').textContent = win ? 'Start with Windows' : 'Start at login';
  setSwitch($('#startup'), s.startup);
  setSwitch($('#notify'), s.notify);
  $('#recvDir').textContent = s.received;
}

function tick() {
  if (!status || down) return;
  $('#uptime').textContent = span((nowMs() - Date.parse(status.started)) / 1000);
}
setInterval(tick, 1000);
setInterval(() => { if (!document.hidden) refresh(); }, 10000);

function setSwitch(b, on) { b.setAttribute('aria-checked', on ? 'true' : 'false'); }
for (const id of ['startup', 'notify']) {
  const b = $('#' + id);
  b.onclick = () => busy(b, async () => {
    const on = b.getAttribute('aria-checked') !== 'true';
    const r = await api('api/settings', { [id]: on });
    setSwitch(b, on);
    refreshSoon();
    return r;
  });
}

$('#forget').onclick = async () => {
  if (!await ask('Forget all phones?', 'Every paired phone has to pair again with a PIN. The one connected now is disconnected.', 'Forget all', true)) return;
  await busy($('#forget'), () => api('api/devices/forget', {}));
  refresh();
};

// Activity
const kindClass = { connected: 'good', paired: 'good', received: 'good', sent: 'good', started: 'good', pairing: 'warm', offer: 'warm', 'pair-failed': 'bad', error: 'bad' };
function addEvent(e, fresh) {
  if (seen.has(e.id)) return;
  seen.add(e.id);
  const feed = $('#feed');
  const li = el('li', { class: fresh ? 'fresh' : '' },
    el('span', { class: 'k ' + (kindClass[e.kind] || '') }),
    el('span', { text: e.text }),
    el('time', { datetime: e.at, text: clock(e.at) }));
  feed.prepend(li);
  while (feed.children.length > 200) feed.lastElementChild.remove();
  $('#feedEmpty').hidden = true;
}

let es = null, firstBatch = true;
function connect() {
  if (es) es.close();
  firstBatch = true;
  es = new EventSource('api/events');
  es.onopen = () => {
    setDown(false);
    refresh();
    loadReceived();
    loadLog();
    setTimeout(() => { firstBatch = false; }, 400);
  };
  es.onmessage = (m) => {
    let e;
    try { e = JSON.parse(m.data); } catch (x) { return; }
    if (e.kind !== 'state') addEvent(e, !firstBatch);
    if (firstBatch) return;
    refreshSoon();
    if (e.kind === 'received') loadReceived();
  };
  es.onerror = async () => {
    if (es.readyState === EventSource.CLOSED) {
      setDown(true);
      setTimeout(connect, 3000);
      return;
    }
    try {
      const r = await fetch('api/status');
      if (!r.ok) setDown(true);
    } catch (x) {
      setDown(true);
    }
  };
}
$('#retry').onclick = () => { connect(); refresh(); };

// Send to phone
const drop = $('#drop');
$('#pick').onclick = () => $('#file').click();
$('#file').onchange = (e) => { send([...e.target.files]); e.target.value = ''; };
let depth = 0;
window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; drop.classList.add('over'); } });
window.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; drop.classList.remove('over'); } });
window.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  depth = 0;
  drop.classList.remove('over');
  const files = [];
  const items = [...(e.dataTransfer.items || [])];
  if (items.length) {
    for (const it of items) {
      if (it.kind !== 'file') continue;
      const entry = it.webkitGetAsEntry && it.webkitGetAsEntry();
      const f = it.getAsFile();
      if (entry && entry.isDirectory) toast(`${f ? f.name : 'A folder'} is a folder; only files can be sent`, true);
      else if (f) files.push(f);
    }
  } else files.push(...e.dataTransfer.files);
  send(files);
});
function hasFiles(e) { return e.dataTransfer && [...e.dataTransfer.types].includes('Files'); }

let queue = Promise.resolve();
function send(files) {
  for (const f of files) {
    const bar = el('i');
    const meta = el('div', { class: 'meta', text: `${size(f.size)} \u00b7 waiting` });
    const row = el('li', { class: 'item' }, el('div', { class: 'grow' }, el('div', { class: 'name', text: f.name }), meta, el('div', { class: 'bar' }, bar)));
    $('#uploads').prepend(row);
    while ($('#uploads').children.length > 8) $('#uploads').lastElementChild.remove();
    queue = queue.then(() => upload(f, meta, bar));
  }
}
function fail(meta, bar, msg) {
  meta.textContent = msg;
  meta.className = 'meta err';
  bar.parentElement.hidden = true;
}
async function upload(f, meta, bar) {
  if (f.size > 4 * 1024 * 1024 * 1024) return fail(meta, bar, `Too big: files can be at most 4 GB, this one is ${size(f.size)}`);
  try {
    await api('api/upload/check', { size: f.size });
  } catch (e) {
    return fail(meta, bar, e.message);
  }
  meta.textContent = `${size(f.size)} \u00b7 uploading`;
  await new Promise((done) => {
    const x = new XMLHttpRequest();
    x.open('POST', 'api/upload?name=' + encodeURIComponent(f.name));
    x.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      const p = e.loaded / e.total;
      bar.style.width = (p * 100).toFixed(1) + '%';
      meta.textContent = `${size(e.loaded)} of ${size(e.total)} \u00b7 ${Math.floor(p * 100)}%`;
    };
    x.onload = () => {
      let d = {};
      try { d = JSON.parse(x.responseText); } catch (e) { /* not JSON */ }
      if (x.status === 200) {
        bar.style.width = '100%';
        meta.textContent = `${size(f.size)} \u00b7 ${d.msg}`;
        meta.className = 'meta' + (d.sent ? ' ok' : '');
      } else {
        fail(meta, bar, d.error || `Upload failed (${x.status})`);
      }
      done();
    };
    x.onerror = () => { fail(meta, bar, "Upload failed: RemotePad stopped answering, or the file can't be read"); done(); };
    x.send(f);
  });
}

// Received files
async function loadReceived() {
  let r;
  try { r = await api('api/received'); } catch (e) { return; }
  const list = $('#recv');
  list.textContent = '';
  for (const f of r.items) {
    const open = el('button', { class: 'btn small', type: 'button', text: 'Open', 'aria-label': `Open ${f.name}` });
    const show = el('button', { class: 'btn small', type: 'button', text: 'Show', 'aria-label': `Show ${f.name} in its folder` });
    open.onclick = () => busy(open, () => api('api/open', { what: 'file', name: f.name }));
    show.onclick = () => busy(show, () => api('api/open', { what: 'reveal', name: f.name }));
    list.append(el('li', { class: 'item' },
      el('div', { class: 'grow' }, el('div', { class: 'name', text: f.name, title: f.name }), el('div', { class: 'meta', text: `${size(f.size)} \u00b7 ${ago(f.mod)}` })),
      open, show));
  }
  if (!r.items.length) list.append(el('li', { class: 'empty', text: 'Nothing received yet. Files you send from your phone land here.' }));
  else if (r.total > r.items.length) list.append(el('li', { class: 'empty small', text: `and ${r.total - r.items.length} older files in the folder` }));
}
$('#recvRefresh').onclick = () => busy($('#recvRefresh'), loadReceived);
for (const id of ['#recvOpen', '#openRecv']) $(id).onclick = () => busy($(id), () => api('api/open', { what: 'received' }));

// Helpers (Linux)
async function loadHelpers(rescan) {
  const r = await api('api/helpers' + (rescan ? '?rescan=1' : ''));
  $('#helpers').hidden = !r.supported;
  if (!r.supported) return;
  const list = $('#helpList');
  list.textContent = '';
  for (const h of r.missing) list.append(el('li', {}, el('span', { class: 'mono', text: h.pkg }), el('span', { text: h.what })));
  list.hidden = !r.missing.length;
  $('#helpSum').textContent = r.missing.length ? 'Not installed. Everything else works without them; each one unlocks:' : 'All installed. Every feature is available.';
  $('#helpCmdBox').hidden = !r.command;
  $('#helpHow').hidden = !r.command;
  $('#helpCmd').textContent = r.command || '';
}
$('#helpRescan').onclick = () => busy($('#helpRescan'), () => loadHelpers(true));
$('#helpCopy').onclick = () => copy($('#helpCmd').textContent, 'Command copied');

async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const t = el('textarea', { class: 'sr' });
    t.value = text;
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    if (!ok) return toast("Couldn't copy, select the text and copy it by hand", true);
  }
  toast(done);
}

// Log
let logBusy = false;
async function loadLog() {
  if (logBusy) return;
  logBusy = true;
  try {
    const r = await api('api/log');
    const pre = $('#log');
    const atEnd = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 30;
    const text = r.lines.join('\n') || 'The log is empty so far.';
    if (pre.textContent !== text) {
      pre.textContent = text;
      if (atEnd) pre.scrollTop = pre.scrollHeight;
    }
  } catch (e) {
    /* shown by the offline banner */
  } finally {
    logBusy = false;
  }
}
$('#logAuto').onclick = () => setSwitch($('#logAuto'), $('#logAuto').getAttribute('aria-checked') !== 'true');
setInterval(() => { if (!document.hidden && !down && $('#logAuto').getAttribute('aria-checked') === 'true') loadLog(); }, 3000);
$('#logCopy').onclick = () => copy($('#log').textContent, 'Log copied');
$('#logOpen').onclick = () => busy($('#logOpen'), () => api('api/open', { what: 'log' }));

// Footer
$('#restart').onclick = () => busy($('#restart'), async () => {
  restarting = true;
  const r = await api('api/restart', {});
  setDown(true);
  return r;
});
$('#quit').onclick = async () => {
  if (!await ask('Quit RemotePad?', 'Your phone disconnects and can\'t reach this laptop until RemotePad runs again.', 'Quit', true)) return;
  await busy($('#quit'), async () => {
    quitting = true;
    const r = await api('api/quit', {});
    setDown(true);
    if (es) es.close();
    setTimeout(() => window.close(), 1500);
    return r;
  });
};

refresh().then(() => loadHelpers(false)).catch(() => {});
connect();
</script>
</body>
</html>
""";
}
