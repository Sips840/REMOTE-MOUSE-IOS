/* Ember web app. Plain JavaScript, no build step. */
(function () {
  "use strict";

  // ===================================================================== utils
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (k === "dataset") Object.assign(node.dataset, v);
      else node.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "i");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", "#i-" + name);
    svg.append(use);
    return svg;
  }

  function debounce(fn, ms) {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  }

  const pad = (n) => String(n).padStart(2, "0");
  const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const localDateTime = (d) => `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

  function relTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    const diff = (Date.now() - d.getTime()) / 1000;
    if (diff < 60) return "just now";
    if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
    if (diff < 86400 && d.getDate() === new Date().getDate()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    if (diff < 172800) return "yesterday";
    if (diff < 604800) return d.toLocaleDateString([], { weekday: "long" });
    return d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
  }
  const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem("ember." + key); return v === null ? fallback : JSON.parse(v); }
      catch (e) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem("ember." + key, JSON.stringify(value)); } catch (e) { /* storage full: non-fatal */ }
    },
    del(key) { try { localStorage.removeItem("ember." + key); } catch (e) { /* ignore */ } },
  };

  // ======================================================== api + offline state
  class ApiError extends Error {
    constructor(message, status) { super(message); this.status = status; }
  }

  async function api(path, opts = {}) {
    const init = { method: opts.method || "GET", headers: {} };
    if (opts.json !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.json);
    } else if (opts.body) {
      init.body = opts.body;
    }
    let res;
    try {
      res = await fetch(path, init);
    } catch (e) {
      setOffline(true);
      throw new ApiError("Can't reach the Ember server. Is it still running?", 0);
    }
    setOffline(false);
    if (!res.ok) {
      let detail = `Request failed (${res.status})`;
      try { const j = await res.json(); if (j.detail) detail = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail); }
      catch (e) { /* not json */ }
      throw new ApiError(detail, res.status);
    }
    if (opts.raw) return res;
    const type = res.headers.get("content-type") || "";
    return type.includes("application/json") ? res.json() : res.text();
  }

  function setOffline(off) {
    if (state.offline === off) return;
    state.offline = off;
    $("#offline-banner").hidden = !off;
    document.body.classList.toggle("offline", off);
    if (!off) refreshHealth();
  }

  // ==================================================== toasts, overlay, files
  function toast(message, opts = {}) {
    const type = opts.type || "info";
    const node = el("div", { class: `toast ${type}`, role: type === "error" ? "alert" : "status" }, el("span", { text: message }));
    if (opts.action) {
      node.append(el("button", {
        class: "btn small act", text: opts.action.label,
        onclick: () => { opts.action.fn(); node.remove(); },
      }));
    }
    node.append(el("button", { class: "x", "aria-label": "Dismiss", onclick: () => node.remove() }, icon("x")));
    $("#toasts").append(node);
    const ms = opts.timeout || (opts.action ? 8000 : type === "error" ? 7000 : 3500);
    setTimeout(() => node.remove(), ms);
    return node;
  }
  const toastError = (e, prefix) => toast((prefix ? prefix + ": " : "") + (e && e.message ? e.message : String(e)), { type: "error" });

  const overlay = {
    show(text, determinate) {
      $("#overlay-text").textContent = text;
      const fill = $("#overlay-fill");
      fill.style.width = "0";
      fill.classList.toggle("indeterminate", !determinate);
      $("#overlay").hidden = false;
    },
    progress(frac) {
      const fill = $("#overlay-fill");
      fill.classList.remove("indeterminate");
      fill.style.width = Math.round(Math.min(1, frac) * 100) + "%";
    },
    hide() { $("#overlay").hidden = true; },
  };

  /* Download from the API with a progress overlay and the server's file name. */
  async function download(url, label) {
    overlay.show(label || "Preparing your file...", false);
    try {
      const res = await api(url, { raw: true });
      const total = Number(res.headers.get("content-length")) || 0;
      const name = res.headers.get("x-ember-filename") || decodeURIComponent(url.split("/").pop().split("?")[0]) || "ember-export";
      let blob;
      if (res.body && total) {
        const reader = res.body.getReader();
        const chunks = [];
        let got = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          got += value.length;
          overlay.progress(got / total);
        }
        blob = new Blob(chunks, { type: res.headers.get("content-type") || "application/octet-stream" });
      } else {
        blob = await res.blob();
      }
      const a = el("a", { href: URL.createObjectURL(blob), download: name });
      document.body.append(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      toast(`Saved ${name}. A copy is also kept in your Ember exports folder.`, { type: "success", timeout: 5000 });
    } catch (e) {
      toastError(e, "Export failed");
    } finally {
      overlay.hide();
    }
  }

  /* Upload with real progress (fetch can't report upload progress). */
  function upload(url, file, fieldName, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url);
      xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      xhr.onload = () => {
        let body = {};
        try { body = JSON.parse(xhr.responseText); } catch (e) { /* ignore */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(body);
        else reject(new ApiError(body.detail || `Upload failed (${xhr.status})`, xhr.status));
      };
      xhr.onerror = () => { setOffline(true); reject(new ApiError("Can't reach the Ember server.", 0)); };
      const form = new FormData();
      form.append(fieldName || "file", file);
      xhr.send(form);
    });
  }

  function pickFile(accept) {
    return new Promise((resolve) => {
      const input = $("#file-picker");
      input.value = "";
      input.accept = accept || "";
      input.onchange = () => resolve(input.files[0] || null);
      input.click();
    });
  }

  // ===================================================================== state
  const state = {
    settings: null,
    health: null,
    offline: false,
    view: store.get("view", "active"),
    query: "",
    from: "",
    to: "",
    conversations: [],
    currentId: store.get("lastConversation", null),
    messages: [],
    busy: false,
    panel: null,
  };
  let orb = null;

  // ==================================================================== health
  async function refreshHealth() {
    try {
      state.health = await api("/api/health");
      renderPill();
    } catch (e) {
      renderPill();
    }
  }

  function renderPill() {
    const pill = $("#model-pill");
    pill.className = "pill";
    pill.title = "";
    if (state.offline) {
      pill.textContent = "Server offline";
      pill.classList.add("bad");
    } else if (state.health && state.health.model_ready) {
      const short = { nvidia: "NVIDIA", ollama: "Ollama (offline)", custom: "Local server" }[state.health.provider] || state.health.provider;
      pill.textContent = short + " ready";
      pill.title = "Model: " + (state.health.model || "") + ". Click for system check.";
      pill.classList.add("ok");
    } else {
      pill.textContent = "Built-in commands only";
      pill.classList.add("warn");
    }
    $("#setup-card").hidden = !!(state.health && state.health.model_ready);
    if (!pill.title) pill.title = "Open settings and system check";
  }

  async function loadSettings() {
    state.settings = await api("/api/settings");
    store.set("settings", state.settings);
    applySettings();
  }

  function applySettings() {
    const s = state.settings || store.get("settings", null);
    if (!s) return;
    state.settings = s;
    const name = s.assistant_name || "Ember";
    $("#brand-name").textContent = name.toUpperCase();
    $("#welcome-name").textContent = name;
    $("#welcome-wake").textContent = s.wake_word ? s.wake_word[0].toUpperCase() + s.wake_word.slice(1) : name;
    $("#wake-label").textContent = s.wake_word || "off";
    $("#speak-toggle").checked = !!s.speak_replies;
    document.title = name;
  }

  // ================================================================== sidebar
  async function loadConversations() {
    const params = new URLSearchParams({ view: state.view });
    if (state.query) params.set("q", state.query);
    if (state.from) params.set("from", state.from);
    if (state.to) params.set("to", state.to);
    try {
      const data = await api("/api/conversations?" + params);
      state.conversations = data.conversations;
      if (state.view === "active" && !state.query && !state.from && !state.to) store.set("cache.conversations", data.conversations);
    } catch (e) {
      state.conversations = store.get("cache.conversations", []);
    }
    renderConversations();
  }

  function highlight(text, q) {
    const span = el("span");
    if (!q || !text) { span.textContent = text || ""; return span; }
    const idx = text.toLowerCase().indexOf(q.toLowerCase());
    if (idx < 0) { span.textContent = text; return span; }
    span.append(text.slice(0, idx), el("mark", { text: text.slice(idx, idx + q.length) }), text.slice(idx + q.length));
    return span;
  }

  function renderConversations() {
    const list = $("#conv-list");
    list.replaceChildren();
    const convs = state.conversations;
    $("#conv-count").textContent = `${convs.length} ${state.view === "trash" ? "in trash" : "conversation" + (convs.length === 1 ? "" : "s")}`;
    if (!convs.length) {
      const msg = state.query || state.from || state.to ? "Nothing matches that search."
        : { active: "No conversations yet.", pinned: "Pin a conversation to keep it here.",
            archived: "Archived conversations show up here.", trash: "Trash is empty. Deleted items stay here for 30 days." }[state.view];
      const box = el("div", { class: "empty" }, el("div", { text: msg }));
      if (state.query || state.from || state.to) box.append(el("button", { class: "btn small", text: "Clear search", onclick: clearFilters }));
      else if (state.view === "active") box.append(el("button", { class: "btn small", text: "Start talking", onclick: () => $("#input").focus() }));
      list.append(box);
      return;
    }
    for (const c of convs) {
      const row = el("div", {
        class: "conv" + (c.id === state.currentId ? " active" : ""), tabindex: 0, role: "button",
        onclick: (e) => { if (!e.target.closest(".more")) openConversation(c.id); },
        onkeydown: (e) => { if (e.key === "Enter") openConversation(c.id); },
      },
        el("div", { class: "conv-t" }, c.pinned ? el("span", { class: "pin", text: "PIN" }) : null, el("span", { text: c.title })),
        el("div", { class: "conv-s" }, highlight(c.snippet || c.preview || "No messages yet", state.query)),
        el("div", { class: "conv-d", text: `${relTime(c.updated_at)}, ${c.message_count} message${c.message_count === 1 ? "" : "s"}` }),
        el("button", { class: "icon-btn more", "aria-label": "Conversation actions", onclick: (e) => convMenu(e, c) }, icon("more")),
      );
      list.append(row);
    }
  }

  function clearFilters() {
    state.query = state.from = state.to = "";
    $("#history-search").value = "";
    $("#filter-from").value = "";
    $("#filter-to").value = "";
    loadConversations();
  }

  // Shared floating context menu
  function floatingMenu(anchorEvent, items) {
    closeFloating();
    const menu = el("div", { class: "menu", id: "floating-menu", role: "menu" });
    for (const it of items) {
      if (it === "-") { menu.append(el("hr")); continue; }
      menu.append(el("button", { class: it.danger ? "danger" : "", text: it.label, role: "menuitem",
        onclick: () => { closeFloating(); it.fn(); } }));
    }
    document.body.append(menu);
    const r = anchorEvent.currentTarget.getBoundingClientRect();
    menu.style.position = "fixed";
    menu.style.top = Math.min(r.bottom + 4, window.innerHeight - menu.offsetHeight - 8) + "px";
    menu.style.left = Math.min(r.left, window.innerWidth - menu.offsetWidth - 8) + "px";
    menu.style.right = "auto";
    anchorEvent.stopPropagation();
    const first = menu.querySelector("button");
    if (first) first.focus();
  }
  function closeFloating() {
    const m = $("#floating-menu");
    if (m) m.remove();
    $("#export-menu").hidden = true;
  }

  function convMenu(e, c) {
    if (state.view === "trash") {
      floatingMenu(e, [
        { label: "Restore", fn: () => restoreConversation(c.id) },
        { label: "Delete forever", danger: true, fn: () => purgeConversation(c) },
      ]);
      return;
    }
    floatingMenu(e, [
      { label: "Rename", fn: () => renameConversation(c) },
      { label: c.pinned ? "Unpin" : "Pin", fn: () => patchConversation(c.id, { pinned: !c.pinned }, c.pinned ? "Unpinned" : "Pinned") },
      { label: c.archived ? "Move back to chats" : "Archive", fn: () => patchConversation(c.id, { archived: !c.archived }, c.archived ? "Moved back to chats" : "Archived") },
      "-",
      { label: "Export as PDF", fn: () => download(`/api/conversations/${c.id}/export?format=pdf`, "Building PDF...") },
      { label: "Export as Word", fn: () => download(`/api/conversations/${c.id}/export?format=docx`, "Building Word document...") },
      { label: "Export as CSV", fn: () => download(`/api/conversations/${c.id}/export?format=csv`, "Building CSV...") },
      "-",
      { label: "Delete", danger: true, fn: () => deleteConversation(c) },
    ]);
  }

  async function patchConversation(id, body, message) {
    try {
      const conv = await api(`/api/conversations/${id}`, { method: "PATCH", json: body });
      if (id === state.currentId) setTitle(conv.title);
      if (message) toast(message, { type: "success" });
      loadConversations();
      return conv;
    } catch (e) { toastError(e, "Couldn't update the conversation"); }
  }

  function renameConversation(c) {
    if (c.id !== state.currentId) {
      const title = window.prompt("Rename conversation", c.title);
      if (title && title.trim()) patchConversation(c.id, { title: title.trim() }, "Renamed");
      return;
    }
    startTitleEdit();
  }

  async function deleteConversation(c) {
    try {
      await api(`/api/conversations/${c.id}`, { method: "DELETE" });
      if (c.id === state.currentId) newConversation(true);
      loadConversations();
      toast(`"${c.title}" moved to trash.`, { action: { label: "Undo", fn: () => restoreConversation(c.id, true) } });
    } catch (e) { toastError(e, "Couldn't delete"); }
  }

  async function restoreConversation(id, reopen) {
    try {
      await api(`/api/conversations/${id}/restore`, { method: "POST" });
      toast("Conversation restored.", { type: "success" });
      await loadConversations();
      if (reopen) openConversation(id);
    } catch (e) { toastError(e, "Couldn't restore"); }
  }

  async function purgeConversation(c) {
    if (!window.confirm(`Delete "${c.title}" forever? This can't be undone.`)) return;
    try {
      await api(`/api/conversations/${c.id}/purge`, { method: "DELETE" });
      toast("Deleted forever.", { type: "success" });
      loadConversations();
    } catch (e) { toastError(e, "Couldn't delete"); }
  }

  // ============================================================ conversation
  function setTitle(t) {
    $("#conv-title").textContent = t || "New conversation";
  }

  async function openConversation(id) {
    if (state.busy) { toast("Please wait for the current reply to finish."); return; }
    stopSpeaking();
    try {
      const data = await api(`/api/conversations/${id}`);
      state.currentId = id;
      state.messages = data.messages;
      store.set("lastConversation", id);
      store.set("cache.conv." + id, data);
      setTitle(data.conversation.title);
    } catch (e) {
      const cached = store.get("cache.conv." + id, null);
      if (cached && e.status === 0) {
        state.currentId = id;
        state.messages = cached.messages;
        setTitle(cached.conversation.title + " (cached)");
      } else {
        if (e.status === 404) { store.del("lastConversation"); newConversation(true); }
        toastError(e, "Couldn't open that conversation");
        return;
      }
    }
    renderMessages();
    restoreDraft();
    renderConversations();
    $("#sidebar").classList.remove("open");
  }

  function newConversation(silent) {
    stopSpeaking();
    state.currentId = null;
    state.messages = [];
    store.del("lastConversation");
    setTitle("New conversation");
    renderMessages();
    restoreDraft();
    renderConversations();
    if (!silent) $("#input").focus();
    $("#sidebar").classList.remove("open");
  }

  function renderMessages() {
    const list = $("#messages");
    list.replaceChildren(...state.messages.map(renderMessage));
    $("#stage").classList.toggle("has-messages", state.messages.length > 0);
    document.body.classList.toggle("has-messages", state.messages.length > 0);
    scrollToEnd();
  }

  function scrollToEnd() {
    const stage = $("#stage");
    requestAnimationFrame(() => { stage.scrollTop = stage.scrollHeight; });
  }

  function renderMessage(m) {
    if (m.role === "tool") {
      const ok = !m.tool_payload || m.tool_payload.ok !== false;
      return el("li", { class: "toolchip" + (ok ? "" : " fail"), dataset: { id: m.id } },
        icon("tool"), el("b", { text: (m.tool_name || "action").replace(/_/g, " ") }), el("span", { text: m.content }));
    }
    const isError = m.source === "error";
    const li = el("li", { class: `msg ${m.role}${isError ? " error" : ""}`, dataset: { id: m.id } });
    const bubble = el("div", { class: "bubble", text: m.content });
    li.append(bubble);
    const payload = m.tool_payload || {};
    if (isError && payload.hint) li.append(el("div", { class: "hint", text: payload.hint }));
    const next = el("div", { class: "next" });
    if (payload.action === "open_settings") next.append(el("button", { class: "chip", text: "Open settings", onclick: () => openPanel("settings") }));
    if (payload.action === "retry") next.append(el("button", { class: "chip", text: "Try again", onclick: () => retryLast() }));
    for (const step of payload.next_steps || []) {
      next.append(el("button", { class: "chip", text: step, onclick: () => applyNextStep(step) }));
    }
    if (next.childElementCount) li.append(next);

    const tools = el("span", { class: "tools" });
    if (m.role === "assistant") tools.append(el("button", { title: "Read aloud", "aria-label": "Read aloud", onclick: () => speak(m.content, true) }, icon("speaker")));
    tools.append(
      el("button", { title: "Copy", "aria-label": "Copy", onclick: () => copyText(m.content) }, icon("copy")),
      el("button", { title: "Edit", "aria-label": "Edit", onclick: () => editMessage(m, li) }, icon("edit")),
      el("button", { title: "Delete", "aria-label": "Delete", onclick: () => deleteMessage(m) }, icon("trash")),
    );
    li.append(el("div", { class: "meta" },
      el("span", { text: `${m.role === "user" ? "You" : (state.settings && state.settings.assistant_name) || "Ember"}${m.source === "voice" ? " (voice)" : ""}, ${clock(m.created_at)}` }),
      m.updated_at !== m.created_at ? el("span", { text: "edited" }) : null, tools));
    return li;
  }

  function applyNextStep(step) {
    if (/settings/i.test(step)) return openPanel("settings");
    if (/calendar/i.test(step)) return openPanel("calendar");
    if (/fix it/i.test(step)) return sendText("fix it");
    if (/undo/i.test(step)) return openPanel("calendar");
    $("#input").value = step.replace(/^Say '|'.*$/g, "");
    $("#input").focus();
    autoGrow();
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast("Copied.", { type: "success" }); }
    catch (e) { toast("Your browser blocked copying. Select the text and press Ctrl+C.", { type: "error" }); }
  }

  function editMessage(m, li) {
    const bubble = li.querySelector(".bubble");
    const area = el("textarea", { class: "edit" });
    area.value = m.content;
    const save = async () => {
      const content = area.value.trim();
      if (!content) { toast("A message can't be empty.", { type: "error" }); return; }
      try {
        const updated = await api(`/api/messages/${m.id}`, { method: "PATCH", json: { content } });
        Object.assign(m, updated);
        li.replaceWith(renderMessage(m));
        toast("Saved.", { type: "success" });
      } catch (e) { toastError(e, "Couldn't save"); }
    };
    const actions = el("div", { class: "edit-actions" },
      el("button", { class: "btn small primary", text: "Save", onclick: save }),
      el("button", { class: "btn small", text: "Cancel", onclick: () => li.replaceWith(renderMessage(m)) }));
    area.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
      if (e.key === "Escape") li.replaceWith(renderMessage(m));
    });
    bubble.replaceWith(area);
    li.querySelector(".meta").replaceWith(actions);
    area.focus();
  }

  async function deleteMessage(m) {
    try {
      const removed = await api(`/api/messages/${m.id}`, { method: "DELETE" });
      state.messages = state.messages.filter((x) => x.id !== m.id);
      renderMessages();
      toast("Message deleted.", { action: { label: "Undo", fn: async () => {
        try {
          const restored = await api("/api/messages/restore", { method: "POST", json: removed });
          state.messages.push(restored);
          state.messages.sort((a, b) => a.id - b.id);
          renderMessages();
        } catch (e) { toastError(e, "Couldn't undo"); }
      } } });
    } catch (e) { toastError(e, "Couldn't delete"); }
  }

  function retryLast() {
    const lastUser = [...state.messages].reverse().find((m) => m.role === "user");
    if (lastUser) sendText(lastUser.content, lastUser.source);
  }

  // ================================================================ sending
  const STAGES = { routing: "Understanding", thinking: "Thinking", tool: "Using a tool", fallback: "Switching model", reply: "Reply" };

  function progressStart() {
    $("#turn-progress").hidden = false;
    $("#progress-steps").replaceChildren();
    const fill = $("#progress-fill");
    fill.style.width = "8%";
    fill.classList.remove("indeterminate");
  }
  function progressStep(label, frac) {
    const steps = $("#progress-steps");
    $$("span.now", steps).forEach((s) => { s.classList.remove("now"); s.classList.add("done"); });
    steps.append(el("span", { class: "now", text: label }));
    $("#progress-fill").style.width = Math.round(frac * 100) + "%";
  }
  function progressEnd() {
    $$("#progress-steps span.now").forEach((s) => { s.classList.remove("now"); s.classList.add("done"); });
    $("#progress-fill").style.width = "100%";
    setTimeout(() => { $("#turn-progress").hidden = true; }, 700);
  }

  function setOrb(stateName, label) {
    if (orb) orb.setState(stateName);
    const lbl = $("#orb-state");
    lbl.textContent = label || { idle: "Ready", listening: "Listening", thinking: "Thinking", tool: "Using a tool", speaking: "Speaking", error: "Something went wrong" }[stateName];
    lbl.classList.toggle("live", stateName !== "idle");
  }

  function setBusy(b) {
    state.busy = b;
    $("#send-btn").disabled = b;
    $("#input").setAttribute("aria-busy", b ? "true" : "false");
  }

  async function sendText(text, source) {
    text = (text || "").trim();
    if (!text) { toast("Type or say something first."); return; }
    if (state.busy) { toast("Still working on the last request."); return; }
    stopSpeaking();
    setBusy(true);
    progressStart();
    setOrb("thinking", "Thinking");
    const typing = el("li", { class: "typing", "aria-label": "Ember is thinking" }, el("span"), el("span"), el("span"));
    let finalReply = null;
    let gotError = null;
    let stepCount = 0;
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, conversation_id: state.currentId, source: source || "text" }),
      });
      setOffline(false);
      if (!res.ok) {
        let detail = `Request failed (${res.status})`;
        try { detail = (await res.json()).detail || detail; } catch (e) { /* ignore */ }
        if (res.status === 404) { newConversation(true); }
        throw new ApiError(detail, res.status);
      }
      clearDraft();
      $("#input").value = "";
      autoGrow();
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let ev;
          try { ev = JSON.parse(line); } catch (e) { continue; }
          stepCount++;
          if (ev.type === "conversation") {
            const isNew = state.currentId !== ev.conversation.id;
            state.currentId = ev.conversation.id;
            store.set("lastConversation", state.currentId);
            setTitle(ev.conversation.title);
            if (isNew) state.messages = [];
          } else if (ev.type === "message" || ev.type === "tool") {
            typing.remove();
            state.messages.push(ev.message);
            $("#messages").append(renderMessage(ev.message));
            $("#stage").classList.add("has-messages");
            document.body.classList.add("has-messages");
            if (ev.message.role === "user") $("#messages").append(typing);
            if (ev.message.role === "assistant") finalReply = ev.message;
            scrollToEnd();
          } else if (ev.type === "status") {
            progressStep(ev.label || STAGES[ev.stage] || ev.stage, Math.min(0.9, 0.15 + stepCount * 0.12));
            setOrb(ev.stage === "tool" ? "tool" : "thinking", ev.label);
          } else if (ev.type === "error") {
            gotError = ev;
          } else if (ev.type === "done") {
            store.set("cache.conv." + state.currentId, { conversation: ev.conversation, messages: state.messages });
          }
        }
      }
    } catch (e) {
      gotError = { error: e.message, hint: e.status === 0 ? "Start Ember again, then press Retry." : "" };
      if (e.status === 0) setOffline(true);
      // Keep what the user typed so nothing is lost.
      if (!$("#input").value) { $("#input").value = text; autoGrow(); saveDraft(); }
    } finally {
      typing.remove();
      setBusy(false);
      progressEnd();
      loadConversations();
      loadStats();
    }
    if (gotError) {
      setOrb("error");
      toast(gotError.error + (gotError.hint ? " " + gotError.hint : ""), { type: "error",
        action: finalReply ? { label: "Settings", fn: () => openPanel("settings") } : { label: "Retry", fn: () => sendText(text, source) } });
      setTimeout(() => setOrb(handsFree.active ? "listening" : "idle", handsFree.active ? "Say \"" + wakeWord() + "\"" : undefined), 2500);
      return;
    }
    if (finalReply && (source === "voice" || $("#speak-toggle").checked)) speak(finalReply.content);
    else setOrb(handsFree.active ? "listening" : "idle", handsFree.active ? "Say \"" + wakeWord() + "\"" : undefined);
  }

  // ======================================================= drafts (autosave)
  const draftKey = () => "draft." + (state.currentId || "new");
  const saveDraft = debounce(() => {
    const v = $("#input").value;
    if (v.trim()) { store.set(draftKey(), v); $("#draft-state").textContent = "Draft saved"; }
    else { store.del(draftKey()); $("#draft-state").textContent = ""; }
  }, 400);
  function restoreDraft() {
    $("#input").value = store.get(draftKey(), "");
    $("#draft-state").textContent = $("#input").value ? "Draft restored" : "";
    autoGrow();
  }
  function clearDraft() {
    store.del(draftKey());
    store.del("draft.new");
    $("#draft-state").textContent = "";
  }
  function autoGrow() {
    const ta = $("#input");
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 180) + "px";
  }

  // ================================================================== title
  function startTitleEdit() {
    if (!state.currentId) { toast("Send a message first, then you can rename the conversation."); return; }
    const h = $("#conv-title");
    const original = h.textContent;
    h.contentEditable = "true";
    h.focus();
    document.getSelection().selectAllChildren(h);
    const finish = async (save) => {
      h.contentEditable = "false";
      h.removeEventListener("keydown", onKey);
      h.removeEventListener("blur", onBlur);
      const title = h.textContent.trim();
      if (!save || !title || title === original) { h.textContent = original; return; }
      await patchConversation(state.currentId, { title }, "Renamed");
    };
    const onKey = (e) => {
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      if (e.key === "Escape") { e.preventDefault(); finish(false); }
    };
    const onBlur = () => finish(true);
    h.addEventListener("keydown", onKey);
    h.addEventListener("blur", onBlur);
  }

  // ================================================================== voice
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const wakeWord = () => ((state.settings && state.settings.wake_word) || "ember").toLowerCase();
  const useWhisper = () => state.settings && state.settings.stt_engine === "whisper";

  const ptt = { rec: null, active: false };
  const handsFree = { rec: null, active: false, awakeUntil: 0, paused: false, whisper: null };
  const recorder = { active: null };

  function setInterim(text) { $("#interim").textContent = text || ""; }

  function micAvailable() {
    return useWhisper() ? !!(navigator.mediaDevices && (window.AudioContext || window.webkitAudioContext)) : !!SR;
  }

  function micError(err) {
    const map = {
      "not-allowed": "Microphone access was blocked. Allow it in the browser's address bar, then try again.",
      "service-not-allowed": "Microphone access was blocked. Allow it in the browser's address bar, then try again.",
      "audio-capture": "No microphone found. Plug one in or check Windows sound settings.",
      network: "Browser speech needs the internet. Turn on Offline speech in Settings to use Whisper instead.",
      "no-speech": null,
      aborted: null,
    };
    const msg = err in map ? map[err] : `Speech recognition error: ${err}`;
    if (msg) toast(msg, { type: "error", action: err === "network" ? { label: "Settings", fn: () => openPanel("settings") } : null });
  }

  function togglePushToTalk() {
    if (state.busy) { toast("Still working on the last request."); return; }
    if (!micAvailable()) {
      toast(SR ? "Offline speech needs a newer browser." : "This browser has no speech engine. Use Chrome or Edge, or turn on Offline speech in Settings.",
        { type: "error", action: { label: "Settings", fn: () => openPanel("settings") } });
      return;
    }
    if (useWhisper()) return recorder.active ? stopRecording() : startRecording();
    if (ptt.active) { ptt.rec && ptt.rec.stop(); return; }
    stopSpeaking();
    const wasHandsFree = handsFree.active;
    if (wasHandsFree) pauseHandsFree();
    const rec = new SR();
    rec.lang = navigator.language || "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    let finalText = "";
    rec.onstart = () => { ptt.active = true; $("#mic-btn").classList.add("listening"); setOrb("listening"); };
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
        else interim += e.results[i][0].transcript;
      }
      setInterim(finalText + interim);
    };
    rec.onerror = (e) => micError(e.error);
    rec.onend = () => {
      ptt.active = false;
      ptt.rec = null;
      $("#mic-btn").classList.remove("listening");
      setInterim("");
      if (finalText.trim()) sendText(finalText, "voice");
      else if (!state.busy) setOrb("idle");
      if (wasHandsFree) resumeHandsFree();
    };
    ptt.rec = rec;
    try { rec.start(); } catch (e) { micError(e.message); }
  }

  /* Offline push-to-talk: capture raw audio, stop on silence, send WAV to Whisper. */
  async function startRecording() {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      micError("not-allowed");
      return;
    }
    stopSpeaking();
    const wasHandsFree = handsFree.active;
    if (wasHandsFree) pauseHandsFree();
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(stream);
    const node = ctx.createScriptProcessor(4096, 1, 1);
    src.connect(node);
    node.connect(ctx.destination);
    const frames = [];
    const started = performance.now();
    let lastLoud = performance.now();
    let heard = false;
    const recent = [];  // last ~2 s of loudness, to learn the background (music, fans)
    node.onaudioprocess = (e) => {
      const data = new Float32Array(e.inputBuffer.getChannelData(0));
      frames.push(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      const rms = Math.sqrt(sum / data.length);
      if (orb) orb.setLevel(Math.min(1, rms * 8));
      const now = performance.now();
      recent.push(rms);
      if (recent.length > 24) recent.shift();
      const background = Math.min(...recent);
      if (rms > Math.max(0.015, background * 1.8)) { lastLoud = now; heard = true; }
      // stop 1.5 s after you stop talking, after 5 s of nothing, or at 20 s
      if ((heard && now - lastLoud > 1500) || (!heard && now - started > 5000) || now - started > 20000) stopRecording();
    };
    recorder.active = { ctx, src, node, stream, frames, wasHandsFree, rate: ctx.sampleRate, heard: () => heard };
    $("#mic-btn").classList.add("listening");
    setOrb("listening", "Listening (offline)");
    setInterim("Speak now. I'll stop when you pause, or tap the mic.");
  }

  function stopRecording() {
    const r = recorder.active;
    if (!r) return;
    recorder.active = null;
    try { r.node.disconnect(); r.src.disconnect(); r.ctx.close(); } catch (e) { /* ignore */ }
    r.stream.getTracks().forEach((t) => t.stop());
    $("#mic-btn").classList.remove("listening");
    if (orb) orb.setLevel(0);
    transcribeRecording(r);
  }

  async function transcribeRecording(r) {
    const resume = () => { if (r.wasHandsFree) resumeHandsFree(); };
    if (!r.heard()) {
      setInterim("");
      setOrb("idle");
      toast("I didn't hear anything. Check your microphone and try again.");
      resume();
      return;
    }
    setOrb("thinking", "Transcribing");
    setInterim("Transcribing on this PC... (the first time downloads the speech model, about 150 MB)");
    try {
      const wav = encodeWav(r.frames, r.rate);
      const res = await upload("/api/transcribe", new File([wav], "clip.wav", { type: "audio/wav" }), "audio");
      setInterim("");
      showIgnored(res);
      if (res.text) await sendText(res.text, "voice");
      else if (res.ignored && res.ignored.length) { toast("I only heard other voices (music or people nearby), so I ignored them."); setOrb("idle"); }
      else { toast("I didn't catch that. Try again a little closer to the mic."); setOrb("idle"); }
    } catch (e) {
      setInterim("");
      setOrb("idle");
      toast(e.message, { type: "error", action: e.status === 501 ? { label: "Use browser speech", fn: () => saveSettings({ stt_engine: "browser" }) } : null });
    } finally {
      resume();
    }
  }

  // ---- hands-free: listen for the wake word
  function editDistance(a, b) {
    const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      for (let j = 1; j <= b.length; j++) {
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
    }
    return dp[a.length][b.length];
  }

  /* Find the wake word in what was heard ("Amber" still counts for "ember").
     Returns the command after it, "" if only the wake word was said, or null. */
  function afterWakeWord(said) {
    const ww = wakeWord().replace(/[^a-z0-9 ]/g, "").trim();
    if (!ww) return null;
    const words = said.split(/\s+/).filter(Boolean);
    const wwWords = ww.split(" ");
    for (let i = 0; i + wwWords.length <= words.length; i++) {
      const chunk = words.slice(i, i + wwWords.length).join(" ").toLowerCase().replace(/[^a-z0-9 ]/g, "");
      const close = chunk === ww || (ww.length >= 5 && editDistance(chunk, ww) <= 1);
      if (close) return words.slice(i + wwWords.length).join(" ").replace(/^[\s,.!?:]+/, "").trim();
    }
    return null;
  }

  /* One final phrase heard in hands-free mode (from either speech engine). */
  function handleHeard(said) {
    said = (said || "").trim();
    if (!said) return;
    const awake = Date.now() < handsFree.awakeUntil;
    const command = afterWakeWord(said);
    if (command !== null && command.length > 1) {
      handsFree.awakeUntil = 0;
      setInterim("");
      sendText(command, "voice");
    } else if (command !== null) {
      handsFree.awakeUntil = Date.now() + 8000;
      setOrb("listening", "I'm listening");
      setInterim("");
    } else if (awake) {
      handsFree.awakeUntil = 0;
      setInterim("");
      sendText(said, "voice");
    } else {
      setInterim("");
    }
  }

  function startHandsFree() {
    if (useWhisper()) return startHandsFreeWhisper();
    if (!SR) {
      toast("Hands-free needs Chrome or Edge, or Offline speech (Whisper) in Settings.", { type: "error",
        action: { label: "Settings", fn: () => openPanel("settings") } });
      $("#handsfree").checked = false;
      return;
    }
    handsFree.active = true;
    store.set("handsfree", true);
    runHandsFree();
    setOrb("listening", `Say "${wakeWord()}"`);
    toast(`Hands-free on. Say "${wakeWord()}" followed by a command.`, { type: "success" });
  }

  function runHandsFree() {
    if (!handsFree.active || handsFree.paused || handsFree.rec || handsFree.whisper) return;
    const rec = new SR();
    rec.lang = navigator.language || "en-US";
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const said = e.results[i][0].transcript.trim();
        if (!e.results[i].isFinal) {
          if (afterWakeWord(said) !== null || Date.now() < handsFree.awakeUntil) setInterim(said);
          continue;
        }
        handleHeard(said);
      }
    };
    rec.onerror = (e) => {
      if (["not-allowed", "service-not-allowed", "audio-capture", "network"].includes(e.error)) {
        micError(e.error);
        stopHandsFree();
      }
    };
    rec.onend = () => {
      handsFree.rec = null;
      // Browsers stop continuous recognition after a while: restart quietly.
      if (handsFree.active && !handsFree.paused) setTimeout(runHandsFree, 300);
    };
    handsFree.rec = rec;
    try { rec.start(); } catch (e) { handsFree.rec = null; }
  }

  /* Offline hands-free: detect phrases by loudness, transcribe each on this PC. */
  async function startHandsFreeWhisper() {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      micError("not-allowed");
      $("#handsfree").checked = false;
      return;
    }
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(stream);
    const node = ctx.createScriptProcessor(4096, 1, 1);
    src.connect(node);
    node.connect(ctx.destination);  // required for processing; outputs silence
    const vad = { pre: [], frames: [], speaking: false, loud: 0, quiet: 0, floor: 0.01, pending: false };
    const frameSec = 4096 / ctx.sampleRate;
    node.onaudioprocess = (e) => {
      const data = new Float32Array(e.inputBuffer.getChannelData(0));
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      const rms = Math.sqrt(sum / data.length);
      const blocked = handsFree.paused || state.busy || vad.pending || ("speechSynthesis" in window && speechSynthesis.speaking);
      if (!vad.speaking) vad.floor = vad.floor * 0.95 + rms * 0.05;
      const threshold = Math.max(0.012, vad.floor * 2.5);
      if (orb && !blocked) orb.setLevel(Math.min(1, rms * 8));
      if (blocked) { vad.speaking = false; vad.frames = []; vad.pre = []; vad.loud = 0; return; }
      if (!vad.speaking) {
        vad.pre.push(data);
        if (vad.pre.length > 4) vad.pre.shift();
        if (rms > threshold) {
          if (++vad.loud >= 2) { vad.speaking = true; vad.frames = vad.pre.slice(); vad.quiet = 0; }
        } else vad.loud = 0;
        return;
      }
      vad.frames.push(data);
      vad.quiet = rms < threshold ? vad.quiet + 1 : 0;
      const dur = vad.frames.length * frameSec;
      if (vad.quiet * frameSec > 0.8 || dur > 12) {
        const frames = vad.frames;
        vad.speaking = false; vad.frames = []; vad.pre = []; vad.loud = 0;
        if (dur - vad.quiet * frameSec < 0.35) return;  // a click or cough
        vad.pending = true;
        setInterim("...");
        const wav = encodeWav(frames, ctx.sampleRate);
        upload("/api/transcribe", new File([wav], "phrase.wav", { type: "audio/wav" }), "audio")
          .then((r) => { showIgnored(r); handleHeard(r.text); })
          .catch((err) => {
            setInterim("");
            if (err.status === 501) {
              toast(err.message, { type: "error" });
              stopHandsFree();
            }
          })
          .finally(() => { vad.pending = false; });
      }
    };
    handsFree.whisper = { ctx, stream, node, src };
    handsFree.active = true;
    store.set("handsfree", true);
    setOrb("listening", `Say "${wakeWord()}"`);
    toast(`Hands-free on (offline speech). Say "${wakeWord()}" followed by a command.`, { type: "success" });
  }

  function stopHandsFreeWhisper() {
    const w = handsFree.whisper;
    if (!w) return;
    try { w.node.disconnect(); w.src.disconnect(); w.ctx.close(); } catch (e) { /* ignore */ }
    w.stream.getTracks().forEach((t) => t.stop());
    handsFree.whisper = null;
    if (orb) orb.setLevel(0);
  }

  /* 16 kHz mono 16-bit WAV, small enough to send quickly. */
  function encodeWav(frames, rate) {
    const total = frames.reduce((n, f) => n + f.length, 0);
    const ratio = rate / 16000;
    const outLen = Math.floor(total / ratio);
    const pcm = new Int16Array(outLen);
    const flat = new Float32Array(total);
    let off = 0;
    for (const f of frames) { flat.set(f, off); off += f.length; }
    for (let i = 0; i < outLen; i++) {
      const start = Math.floor(i * ratio), end = Math.min(total, Math.floor((i + 1) * ratio));
      let acc = 0;
      for (let j = start; j < end; j++) acc += flat[j];
      const v = Math.max(-1, Math.min(1, acc / Math.max(1, end - start)));
      pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
    const buf = new ArrayBuffer(44 + pcm.length * 2);
    const dv = new DataView(buf);
    const w = (o, str) => { for (let i = 0; i < str.length; i++) dv.setUint8(o + i, str.charCodeAt(i)); };
    w(0, "RIFF"); dv.setUint32(4, 36 + pcm.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, 16000, true); dv.setUint32(28, 32000, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    w(36, "data"); dv.setUint32(40, pcm.length * 2, true);
    new Int16Array(buf, 44).set(pcm);
    return new Blob([buf], { type: "audio/wav" });
  }

  function pauseHandsFree() {
    handsFree.paused = true;
    if (handsFree.rec) { try { handsFree.rec.abort(); } catch (e) { /* ignore */ } handsFree.rec = null; }
  }
  function resumeHandsFree() {
    handsFree.paused = false;
    if (handsFree.active) setTimeout(runHandsFree, 250);
  }
  function stopHandsFree() {
    stopHandsFreeWhisper();
    handsFree.active = false;
    store.set("handsfree", false);
    $("#handsfree").checked = false;
    pauseHandsFree();
    handsFree.paused = false;
    setInterim("");
    if (!state.busy) setOrb("idle");
  }

  // ---- text to speech
  function speak(text, force) {
    if (!("speechSynthesis" in window) || !text) { setOrb("idle"); return; }
    if (!force && !$("#speak-toggle").checked && !handsFree.active) { setOrb("idle"); return; }
    stopSpeaking();
    const u = new SpeechSynthesisUtterance(text.slice(0, 1200));
    const s = state.settings || {};
    const voice = speechSynthesis.getVoices().find((v) => v.name === s.voice_name);
    if (voice) u.voice = voice;
    u.rate = Number(s.voice_rate) || 1;
    // Pause wake-word listening so Ember doesn't hear itself.
    u.onstart = () => { if (handsFree.active) pauseHandsFree(); setOrb("speaking"); };
    u.onend = u.onerror = () => {
      if (handsFree.active) { resumeHandsFree(); setOrb("listening", `Say "${wakeWord()}"`); }
      else setOrb("idle");
    };
    speechSynthesis.speak(u);
  }
  function stopSpeaking() {
    if ("speechSynthesis" in window && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
  }

  // ================================================================= panels
  const PANELS = {
    calendar: { title: "Calendar", render: renderCalendar },
    notes: { title: "Notes", render: renderNotes },
    sheets: { title: "Spreadsheet doctor", render: renderSheets },
    activity: { title: "Activity log", render: renderActivity },
    settings: { title: "Settings", render: renderSettings },
  };

  function openPanel(name, arg) {
    const p = PANELS[name];
    if (!p) return;
    state.panel = name;
    $("#panel-title").textContent = p.title;
    $("#panel").hidden = false;
    $("#scrim").hidden = false;
    store.set("panel", name);
    const body = $("#panel-body");
    body.replaceChildren(el("div", { class: "empty" }, el("div", { class: "spinner", style: "margin:0 auto" })));
    Promise.resolve(p.render(body, arg)).catch((e) => {
      body.replaceChildren(el("div", { class: "empty" }, el("div", { text: e.message || "Something went wrong." }),
        el("button", { class: "btn small", text: "Try again", onclick: () => openPanel(name, arg) })));
    });
  }
  function closePanel() {
    state.panel = null;
    $("#panel").hidden = true;
    $("#scrim").hidden = true;
    store.del("panel");
  }

  // ---------------------------------------------------------------- calendar
  async function renderCalendar(body, opts = {}) {
    const range = opts.range || store.get("cal.range", "upcoming");
    const q = opts.q || "";
    store.set("cal.range", range);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const params = new URLSearchParams();
    if (range === "upcoming") params.set("start", localDate(today));
    if (range === "past") params.set("end", localDate(today));
    if (q) params.set("q", q);
    const { events } = await api("/api/events?" + params);
    if (range === "past") events.reverse();

    const form = eventForm(null, () => renderCalendar(body, { range, q }));
    const search = el("input", { type: "search", placeholder: "Search events", value: q, "aria-label": "Search events" });
    search.addEventListener("input", debounce(() => renderCalendar(body, { range, q: search.value }), 300));
    const rangeSel = el("select", { "aria-label": "Which events" },
      ...[["upcoming", "Upcoming"], ["past", "Past"], ["all", "All"]].map(([v, l]) => el("option", { value: v, text: l, selected: v === range })));
    rangeSel.addEventListener("change", () => renderCalendar(body, { range: rangeSel.value, q: search.value }));

    const list = el("div", { class: "list" });
    if (!events.length) {
      list.append(el("div", { class: "empty", text: q ? "No events match." : "No events here yet. Add one above, import a calendar file, or say \"add lunch with Sam tomorrow at 1\"." }));
    }
    let lastDay = "";
    for (const ev of events) {
      const d = new Date(ev.starts_at);
      const day = d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
      if (day !== lastDay) { list.append(el("div", { class: "day-head", text: day })); lastDay = day; }
      list.append(el("div", { class: "item" },
        el("span", { class: "when", text: d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) }),
        el("div", { class: "grow" }, el("div", { class: "t", text: ev.title }),
          ev.location || ev.notes ? el("div", { class: "s", text: [ev.location, ev.notes].filter(Boolean).join(", ") }) : null),
        el("button", { class: "icon-btn", title: "Edit", "aria-label": "Edit event", onclick: () => {
          const f = eventForm(ev, () => renderCalendar(body, { range, q }));
          form.replaceWith(f);
          f.querySelector("input").focus();
          body.scrollTop = 0;
        } }, icon("edit")),
        el("button", { class: "icon-btn", title: "Delete", "aria-label": "Delete event", onclick: async () => {
          try {
            await api(`/api/events/${ev.id}`, { method: "DELETE" });
            renderCalendar(body, { range, q });
            toast(`Removed "${ev.title}".`, { action: { label: "Undo", fn: async () => {
              await api(`/api/events/${ev.id}/restore`, { method: "POST" });
              renderCalendar(body, { range, q });
            } } });
          } catch (e) { toastError(e, "Couldn't delete"); }
        } }, icon("trash"))));
    }

    body.replaceChildren(
      form,
      el("div", { class: "row" }, el("div", { class: "grow" }, search), rangeSel),
      list,
      el("div", { class: "section" }, el("h3", { text: "Import and export" }),
        el("div", { class: "row" },
          el("button", { class: "btn small", text: "Import .ics file", onclick: () => importIcs(body) }),
          el("button", { class: "btn small", text: "Export .ics", onclick: () => download("/api/calendar/export?format=ics", "Exporting calendar...") }),
          el("button", { class: "btn small", text: "Export CSV", onclick: () => download("/api/calendar/export?format=csv", "Exporting calendar...") })),
        el("div", { class: "muted", text: "Tip: in Google Calendar or Outlook, export your calendar as .ics and import it here. Ember then answers \"what's on my calendar\" offline." })),
    );
  }

  function eventForm(ev, done) {
    const start = ev ? ev.starts_at.slice(0, 16) : localDateTime(new Date(Date.now() + 3600e3 - (Date.now() % 3600e3)));
    const f = {
      title: el("input", { placeholder: "What's happening?", value: ev ? ev.title : "", required: true, maxlength: 200 }),
      start: el("input", { type: "datetime-local", value: start, required: true }),
      end: el("input", { type: "datetime-local", value: ev && ev.ends_at ? ev.ends_at.slice(0, 16) : "" }),
      location: el("input", { placeholder: "Location (optional)", value: ev ? ev.location : "" }),
    };
    const err = el("div", { class: "bad-text", role: "alert" });
    const save = el("button", { class: "btn primary small", type: "submit", text: ev ? "Save changes" : "Add event" });
    const form = el("form", { class: "card section" },
      el("h3", { text: ev ? "Edit event" : "New event" }),
      el("label", { class: "field" }, "Title", f.title),
      el("div", { class: "grid2" }, el("label", { class: "field" }, "Starts", f.start), el("label", { class: "field" }, "Ends (optional)", f.end)),
      el("label", { class: "field" }, "Location", f.location),
      err,
      el("div", { class: "row" }, save, ev ? el("button", { class: "btn small", type: "button", text: "Cancel", onclick: done }) : null));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      err.textContent = "";
      if (!f.title.value.trim()) { err.textContent = "Give the event a title."; f.title.focus(); return; }
      if (f.end.value && f.end.value < f.start.value) { err.textContent = "The end time is before the start."; return; }
      save.disabled = true;
      save.textContent = "Saving...";
      const payload = { title: f.title.value.trim(), starts_at: f.start.value, ends_at: f.end.value || null, location: f.location.value.trim() };
      try {
        if (ev) await api(`/api/events/${ev.id}`, { method: "PATCH", json: payload });
        else await api("/api/events", { method: "POST", json: payload });
        toast(ev ? "Event updated." : "Event added.", { type: "success" });
        done();
      } catch (e2) {
        err.textContent = e2.message;
        save.disabled = false;
        save.textContent = ev ? "Save changes" : "Add event";
      }
    });
    return form;
  }

  async function importIcs(body) {
    const file = await pickFile(".ics,text/calendar");
    if (!file) return;
    overlay.show(`Importing ${file.name}...`, true);
    try {
      const r = await upload("/api/calendar/import", file, "file", (p) => overlay.progress(p));
      toast(`Imported ${r.added} event${r.added === 1 ? "" : "s"}${r.skipped ? `, skipped ${r.skipped} already in your calendar` : ""}.`, { type: "success" });
      renderCalendar(body, { range: "all" });
    } catch (e) { toastError(e, "Import failed"); }
    finally { overlay.hide(); }
  }

  // ------------------------------------------------------------------ notes
  async function renderNotes(body, opts = {}) {
    const q = opts.q || "";
    const { notes } = await api("/api/notes" + (q ? "?q=" + encodeURIComponent(q) : ""));
    const selectedId = opts.selected || store.get("notes.selected", null);
    const selected = notes.find((n) => n.id === selectedId) || null;

    const search = el("input", { type: "search", placeholder: "Search notes", value: q, "aria-label": "Search notes" });
    search.addEventListener("input", debounce(() => renderNotes(body, { q: search.value, selected: selectedId }), 300));
    const list = el("div", { class: "list" });
    if (!notes.length) list.append(el("div", { class: "empty", text: q ? "No notes match." : "No notes yet. Create one, or say \"take a note that...\"." }));
    for (const n of notes) {
      list.append(el("div", { class: "item selectable" + (selected && n.id === selected.id ? " active" : ""), tabindex: 0, dataset: { note: n.id },
        onclick: () => { store.set("notes.selected", n.id); renderNotes(body, { q, selected: n.id }); } },
        el("div", { class: "grow" }, el("div", { class: "t", text: n.title }), el("div", { class: "s", text: n.body })),
        el("span", { class: "muted", style: "font-size:11px;white-space:nowrap", text: relTime(n.updated_at) })));
    }

    const create = el("button", { class: "btn primary small", onclick: async () => {
      try {
        const n = await api("/api/notes", { method: "POST", json: { title: "", body: "" } });
        store.set("notes.selected", n.id);
        renderNotes(body, { selected: n.id });
      } catch (e) { toastError(e, "Couldn't create a note"); }
    } }, icon("plus"), "New note");
    const exportSel = el("select", { "aria-label": "Export notes" },
      el("option", { value: "", text: "Export all..." }),
      ...[["pdf", "PDF"], ["docx", "Word"], ["md", "Markdown"], ["csv", "CSV"], ["json", "JSON"]].map(([v, l]) => el("option", { value: v, text: l })));
    exportSel.addEventListener("change", () => {
      if (exportSel.value) download(`/api/notes/export?format=${exportSel.value}${q ? "&q=" + encodeURIComponent(q) : ""}`, "Exporting notes...");
      exportSel.value = "";
    });

    body.replaceChildren(
      el("div", { class: "row" }, create, el("div", { class: "grow" }, search), exportSel),
      selected ? noteEditor(selected, body, q) : null,
      list);
  }

  function noteEditor(note, body, q) {
    const title = el("input", { value: note.title, "aria-label": "Note title", maxlength: 200 });
    const text = el("textarea", { "aria-label": "Note text", placeholder: "Write here. Changes save automatically." });
    text.value = note.body;
    const status = el("span", { class: "save-state", text: `Saved ${relTime(note.updated_at)}` });
    let pending = null;
    const save = async () => {
      status.textContent = "Saving...";
      try {
        const n = await api(`/api/notes/${note.id}`, { method: "PATCH", json: { title: title.value, body: text.value } });
        Object.assign(note, n);
        status.textContent = "All changes saved";
        const item = body.querySelector(`[data-note="${note.id}"]`);
        if (item) { item.querySelector(".t").textContent = n.title; item.querySelector(".s").textContent = n.body; }
      } catch (e) {
        status.textContent = "Not saved. Retrying when you type again.";
        status.className = "save-state bad-text";
      }
    };
    const queue = () => { status.className = "save-state"; status.textContent = "Editing..."; clearTimeout(pending); pending = setTimeout(save, 600); };
    title.addEventListener("input", queue);
    text.addEventListener("input", queue);
    const exp = (fmt) => download(`/api/notes/export?format=${fmt}&ids=${note.id}`, "Exporting note...");
    return el("div", { class: "card note-editor" }, title, text,
      el("div", { class: "row" }, status, el("div", { class: "grow" }),
        el("button", { class: "btn small", text: "PDF", onclick: () => exp("pdf") }),
        el("button", { class: "btn small", text: "Word", onclick: () => exp("docx") }),
        el("button", { class: "btn small danger", text: "Delete", onclick: async () => {
          clearTimeout(pending);
          try {
            await api(`/api/notes/${note.id}`, { method: "DELETE" });
            store.del("notes.selected");
            renderNotes(body, { q });
            toast(`Deleted "${note.title}".`, { action: { label: "Undo", fn: async () => {
              await api(`/api/notes/${note.id}/restore`, { method: "POST" });
              renderNotes(body, { q, selected: note.id });
            } } });
          } catch (e) { toastError(e, "Couldn't delete"); }
        } })));
  }

  // ----------------------------------------------------------------- sheets
  function renderSheets(body) {
    const drop = el("div", { class: "drop", tabindex: 0, role: "button" },
      el("div", { style: "font-size:15px;color:var(--text);margin-bottom:4px", text: "Drop an Excel file here" }),
      el("div", { text: "or click to choose a .xlsx file. Ember finds #VALUE! errors and numbers typed as text (like \"35 USD\"), then saves a fixed copy. Your original is never changed." }));
    const out = el("div", { class: "section" });
    const progress = el("div", { class: "progress-bar", hidden: true }, el("div", { class: "progress-fill" }));
    const handle = async (file) => {
      if (!file) return;
      if (!/\.xlsx?m?$/i.test(file.name) || /\.xls$/i.test(file.name)) {
        toast("Please choose an .xlsx or .xlsm file. Old .xls files need saving as .xlsx first.", { type: "error" });
        return;
      }
      progress.hidden = false;
      const fill = progress.firstChild;
      fill.style.width = "0";
      out.replaceChildren(el("div", { class: "muted", text: `Uploading ${file.name}...` }));
      try {
        const report = await upload("/api/sheets/check", file, "file", (p) => {
          fill.style.width = Math.round(p * 80) + "%";
          if (p >= 1) { fill.classList.add("indeterminate"); out.firstChild.textContent = "Checking every cell..."; }
        });
        fill.classList.remove("indeterminate");
        fill.style.width = "100%";
        showSheetReport(out, report);
        toast("Check complete.", { type: "success" });
      } catch (e) {
        out.replaceChildren(el("div", { class: "bad-text", text: e.message }));
        toastError(e, "Check failed");
      } finally {
        setTimeout(() => { progress.hidden = true; }, 600);
      }
    };
    drop.addEventListener("click", async () => handle(await pickFile(".xlsx,.xlsm")));
    drop.addEventListener("keydown", async (e) => { if (e.key === "Enter") handle(await pickFile(".xlsx,.xlsm")); });
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); handle(e.dataTransfer.files[0]); });
    body.replaceChildren(drop, progress, out);
  }

  function showSheetReport(out, report) {
    const rows = [];
    for (const s of report.sheets) {
      for (const t of s.text_numbers) rows.push([s.sheet, t.cell, `"${t.text}" is text`, `becomes ${t.number}` + (t.used_by.length ? `, fixes ${t.used_by.join(", ")}` : "")]);
      for (const er of s.errors) rows.push([s.sheet, er.cell, er.error, er.formula || ""]);
    }
    const table = rows.length ? el("table", { class: "report" },
      el("thead", {}, el("tr", {}, ...["Sheet", "Cell", "Problem", "Fix"].map((h) => el("th", { text: h })))),
      el("tbody", {}, ...rows.map((r) => el("tr", {}, ...r.map((c, i) => el("td", { class: i === 1 ? "mono" : "", text: c })))))) : null;
    const actions = el("div", { class: "row" });
    if (report.fixable) {
      const fixBtn = el("button", { class: "btn primary small", text: "Fix and save a copy" });
      fixBtn.addEventListener("click", async () => {
        fixBtn.disabled = true;
        fixBtn.textContent = "Fixing...";
        try {
          const r = await api("/api/sheets/fix", { method: "POST", json: { upload_id: report.upload_id } });
          actions.replaceChildren(
            el("span", { class: "ok-text", text: r.summary }),
            el("button", { class: "btn primary small", text: `Download ${r.output_name}`, onclick: () => download(r.download_url, "Downloading...") }));
          toast("Fixed copy ready.", { type: "success", action: { label: "Download", fn: () => download(r.download_url) } });
        } catch (e) {
          fixBtn.disabled = false;
          fixBtn.textContent = "Fix and save a copy";
          toastError(e, "Fix failed");
        }
      });
      actions.append(fixBtn);
    } else if (report.errors) {
      actions.append(el("span", { class: "warn-text", text: "These errors need a human look (for example a deleted column). Check the formulas listed above." }));
    }
    out.replaceChildren(el("div", { class: "card" }, el("strong", { text: report.file }), el("div", { text: report.summary })), table, actions);
  }

  // --------------------------------------------------------------- activity
  async function renderActivity(body, opts = {}) {
    const q = opts.q || "";
    const { actions } = await api("/api/actions?limit=300" + (q ? "&q=" + encodeURIComponent(q) : ""));
    const search = el("input", { type: "search", placeholder: "Search actions", value: q, "aria-label": "Search actions" });
    search.addEventListener("input", debounce(() => renderActivity(body, { q: search.value }), 300));
    const list = el("div", { class: "list" });
    if (!actions.length) list.append(el("div", { class: "empty", text: "Every action Ember takes on your PC is listed here." }));
    for (const a of actions) {
      list.append(el("div", { class: "item" },
        el("span", { class: "dot " + (a.ok ? "ok" : "fail"), style: "margin-top:6px;width:9px;height:9px;border-radius:50%;flex:none" }),
        el("div", { class: "grow" }, el("div", { class: "t", text: a.tool.replace(/_/g, " ") }), el("div", { class: "s", text: a.summary })),
        el("span", { class: "muted", style: "font-size:11px;white-space:nowrap", text: relTime(a.created_at) }),
        a.conversation_id ? el("button", { class: "btn small", text: "Open chat", onclick: () => { closePanel(); openConversation(a.conversation_id); } }) : null));
    }
    body.replaceChildren(el("div", { class: "row" }, el("div", { class: "grow" }, search)), list);
  }

  // --------------------------------------------------------------- settings
  async function saveSettings(changes, quiet) {
    try {
      state.settings = await api("/api/settings", { method: "PUT", json: changes });
      store.set("settings", state.settings);
      applySettings();
      renderVoiceChip();
      await refreshHealth();
      if (!quiet) toast("Settings saved.", { type: "success" });
      return true;
    } catch (e) {
      toastError(e, "Couldn't save settings");
      return false;
    }
  }

  async function renderSettings(body) {
    await loadSettings();
    const s = state.settings;
    const providers = s._providers;
    const field = (label, input, help) => el("label", { class: "field" }, label, input, help ? el("span", { class: "help", text: help }) : null);
    const sel = (value, options) => el("select", {}, ...options.map(([v, l]) => el("option", { value: v, text: l, selected: v === value })));

    // ---- brain
    const provider = sel(s.provider, Object.entries(providers).map(([k, p]) => [k, p.label]));
    const fallback = sel(s.fallback_provider, Object.entries(providers).map(([k, p]) => [k, k === "none" ? "No fallback" : p.label]));
    const nvKey = el("input", { type: "password", value: s.nvidia_api_key, placeholder: "nvapi-...", autocomplete: "off" });
    const nvModel = el("input", { value: s.nvidia_model, list: "nv-models" });
    const olUrl = el("input", { value: s.ollama_base_url });
    const olModel = el("input", { value: s.ollama_model, list: "ol-models" });
    const cuUrl = el("input", { value: s.custom_base_url });
    const cuModel = el("input", { value: s.custom_model });
    const cuKey = el("input", { type: "password", value: s.custom_api_key, autocomplete: "off" });
    const nvList = el("datalist", { id: "nv-models" });
    const olList = el("datalist", { id: "ol-models" });
    const loadModels = async (name, list, btn, key, url) => {
      btn.disabled = true;
      btn.textContent = "Loading...";
      try {
        const r = await api("/api/models", { method: "POST", json: { provider: name, api_key: key && key.value, base_url: url && url.value } });
        list.replaceChildren(...r.models.map((m) => el("option", { value: m })));
        toast(`Found ${r.models.length} models. Click the model box to pick one.`, { type: "success" });
      } catch (e) { toastError(e); }
      finally { btn.disabled = false; btn.textContent = "Load models"; }
    };
    const nvBtn = el("button", { class: "btn small", type: "button", text: "Load models" });
    nvBtn.onclick = () => loadModels("nvidia", nvList, nvBtn, nvKey);
    const olBtn = el("button", { class: "btn small", type: "button", text: "Load models" });
    olBtn.onclick = () => loadModels("ollama", olList, olBtn, null, olUrl);

    const nvBox = el("div", { class: "card section" }, el("strong", { text: "NVIDIA (free key)" }),
      field("API key", nvKey, "Free at build.nvidia.com: sign in, open any model, press 'Get API Key'. Stored only on this PC."),
      el("div", { class: "row" }, el("div", { class: "grow" }, field("Model", nvModel)), nvBtn), nvList);
    const olBox = el("div", { class: "card section" }, el("strong", { text: "Ollama (offline)" }),
      field("Server", olUrl, "Install from ollama.com, then run: ollama pull " + (s.ollama_model || "qwen3:4b")),
      el("div", { class: "row" }, el("div", { class: "grow" }, field("Model", olModel)), olBtn), olList);
    const cuBox = el("div", { class: "card section" }, el("strong", { text: "Custom OpenAI-compatible server" }),
      field("Server", cuUrl, "For LM Studio, llama.cpp, vLLM and similar."), field("Model", cuModel), field("API key (optional)", cuKey));
    const syncBoxes = () => {
      const used = new Set([provider.value, fallback.value]);
      nvBox.hidden = !used.has("nvidia");
      olBox.hidden = !used.has("ollama");
      cuBox.hidden = !used.has("custom");
    };
    provider.addEventListener("change", syncBoxes);
    fallback.addEventListener("change", syncBoxes);
    syncBoxes();

    // ---- voice
    const name = el("input", { value: s.assistant_name, maxlength: 30 });
    const wake = el("input", { value: s.wake_word, maxlength: 30 });
    const stt = sel(s.stt_engine, [["browser", "Browser speech (Chrome/Edge, needs internet)"], ["whisper", "Offline Whisper on this PC"]]);
    const voices = ("speechSynthesis" in window ? speechSynthesis.getVoices() : []);
    const voice = sel(s.voice_name, [["", "System default"], ...voices.map((v) => [v.name, `${v.name} (${v.lang})`])]);
    const rate = el("input", { type: "range", min: 0.5, max: 2, step: 0.1, value: s.voice_rate });
    const speakReplies = el("input", { type: "checkbox", checked: s.speak_replies });
    const testVoice = el("button", { class: "btn small", type: "button", text: "Test voice", onclick: () => {
      state.settings.voice_name = voice.value;
      state.settings.voice_rate = Number(rate.value);
      speak(`Hi, I'm ${name.value || "Ember"}. This is how I sound.`, true);
    } });

    // ---- actions
    const dry = el("input", { type: "checkbox", checked: s.dry_run_actions });
    const fast = el("input", { type: "checkbox", checked: s.fast_replies });
    const strictness = sel(s.voice_lock_strictness, [["relaxed", "Relaxed (fewer missed words)"], ["balanced", "Balanced"], ["strict", "Strict (ignores more background)"]]);
    const voiceLockBox = el("div", { class: "card section" });
    const asApp = el("input", { type: "checkbox", checked: s.open_as_app });
    const searchEngine = el("input", { value: s.search_engine });
    const aliasBox = el("div", { class: "list" });
    const addAlias = (k = "", v = "") => {
      const row = el("div", { class: "alias-row" },
        el("input", { placeholder: "Name you say", value: k }),
        el("input", { placeholder: "Path, app or https:// address", value: v }),
        el("button", { class: "icon-btn", type: "button", "aria-label": "Remove", onclick: () => row.remove() }, icon("x")));
      aliasBox.append(row);
    };
    Object.entries(s.app_aliases || {}).forEach(([k, v]) => addAlias(k, v));

    const collect = () => {
      const aliases = {};
      $$(".alias-row", aliasBox).forEach((r) => {
        const [k, v] = $$("input", r).map((i) => i.value.trim());
        if (k && v) aliases[k] = v;
      });
      return {
        provider: provider.value, fallback_provider: fallback.value,
        nvidia_api_key: nvKey.value, nvidia_model: nvModel.value.trim(),
        ollama_base_url: olUrl.value.trim(), ollama_model: olModel.value.trim(),
        custom_base_url: cuUrl.value.trim(), custom_model: cuModel.value.trim(), custom_api_key: cuKey.value,
        assistant_name: name.value, wake_word: wake.value, stt_engine: stt.value, voice_name: voice.value,
        voice_rate: Number(rate.value), speak_replies: speakReplies.checked, dry_run_actions: dry.checked,
        open_as_app: asApp.checked, fast_replies: fast.checked, voice_lock_strictness: strictness.value,
        search_engine: searchEngine.value.trim(), app_aliases: aliases, onboarded: true,
      };
    };
    const saveBtn = el("button", { class: "btn primary", type: "button", text: "Save settings" });
    saveBtn.onclick = async () => {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving...";
      const ok = await saveSettings(collect());
      saveBtn.disabled = false;
      saveBtn.textContent = "Save settings";
      if (ok) renderChecks(checks, true);
    };

    // ---- data + checks
    const checks = el("div", { class: "section" });
    const dataSection = el("div", { class: "section" }, el("h3", { text: "Your data" }),
      el("div", { class: "muted" }, "Everything is stored on this PC in ", el("code", { text: s._data_dir })),
      el("div", { class: "row" },
        el("button", { class: "btn small", type: "button", text: "Download full backup", onclick: () => download("/api/backup", "Creating backup...") }),
        el("button", { class: "btn small", type: "button", text: "Restore from backup", onclick: restoreBackup })),
      el("div", { class: "muted", text: "Backups never include your API keys." }),
      el("label", { class: "field inline" }, el("span", {}, "Open as its own app window",
        el("span", { class: "help", style: "display:block", text: "Uses Chrome, Edge or Chromium app mode when one is installed." })), asApp),
      state.health && state.health.can_quit ? el("div", { class: "row" },
        el("button", { class: "btn small danger", type: "button", text: "Quit Ember", onclick: quitEmber }),
        el("span", { class: "muted", text: "Stops the background server. Start it again from your app menu." })) : null);

    body.replaceChildren(
      el("div", { class: "section" }, el("h3", { text: "Brain" }),
        el("div", { class: "grid2" }, field("Main model", provider), field("When it's unreachable, use", fallback)),
        nvBox, olBox, cuBox,
        el("label", { class: "field inline" }, el("span", {}, "Fast replies",
          el("span", { class: "help", style: "display:block", text: "Ask 'thinking' models (like Nemotron 3.5) to answer straight away. Quicker, and avoids replies that run out of room." })), fast)),
      el("div", { class: "section" }, el("h3", { text: "Voice" }),
        el("div", { class: "grid2" }, field("Assistant name", name), field("Wake word", wake, "Say it before a command in hands-free mode.")),
        field("Speech recognition", stt, s.stt_engine === "whisper" || !SR ? "Offline Whisper needs: pip install -r requirements-voice.txt" : ""),
        el("div", { class: "grid2" }, field("Voice", voice), field("Speaking speed", rate)),
        el("label", { class: "field inline" }, "Read replies aloud", speakReplies),
        el("div", { class: "row" }, testVoice),
        voiceLockBox),
      el("div", { class: "section" }, el("h3", { text: "Actions on this PC" }),
        el("label", { class: "field inline" }, el("span", {}, "Practice mode", el("span", { class: "help", style: "display:block", text: "Describe actions instead of doing them. Good for trying Ember out." })), dry),
        field("Web search address", searchEngine, "Use {query} where the search words go."),
        el("div", { class: "field" }, "App shortcuts", el("span", { class: "help", text: `Teach Ember names for apps, files or sites ("budget" opens your budget file). Built in: ${(s._known_apps || []).join(", ")}.` })),
        aliasBox,
        el("div", {}, el("button", { class: "btn small", type: "button", text: "Add shortcut", onclick: () => addAlias() }))),
      el("div", { class: "row", style: "position:sticky;bottom:-28px;background:var(--panel);padding:10px 0;border-top:1px solid var(--line)" }, saveBtn,
        el("span", { class: "muted", text: "Ctrl+S also saves" })),
      dataSection,
      checks);
    body.onkeydown = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveBtn.click(); } };
    renderChecks(checks, false);
    renderVoiceLock(voiceLockBox, strictness);
  }

  async function renderChecks(box, probe) {
    box.replaceChildren(el("h3", { text: "System check" }),
      el("div", { class: "muted", text: probe ? "Testing connections..." : "" }));
    const run = el("button", { class: "btn small", type: "button", text: "Test connections now", onclick: () => renderChecks(box, true) });
    try {
      const { checks } = await api("/api/doctor?probe=" + (probe ? "true" : "false"));
      box.replaceChildren(el("h3", { text: "System check" }), ...checks.map((c) => el("div", { class: "check" },
        el("span", { class: "dot " + c.level }),
        el("div", { class: "grow" }, el("div", {}, el("strong", { text: c.name + ": " }), c.detail), c.fix ? el("div", { class: "fix", text: c.fix }) : null))), run);
    } catch (e) {
      box.replaceChildren(el("h3", { text: "System check" }), el("div", { class: "bad-text", text: e.message }), run);
    }
  }

  async function quitEmber() {
    if (!window.confirm("Quit Ember? Your conversations are saved.")) return;
    stopHandsFree();
    try { await api("/api/shutdown", { method: "POST" }); } catch (e) { /* it is going away */ }
    closePanel();
    toast("Ember has stopped. Start it again from your app menu or with the ember command.", { timeout: 12000 });
    setTimeout(() => setOffline(true), 800);
  }

  async function restoreBackup() {
    const file = await pickFile(".json,application/json");
    if (!file) return;
    overlay.show(`Restoring ${file.name}...`, true);
    try {
      const r = await upload("/api/backup/import", file, "file", (p) => overlay.progress(p));
      const c = r.imported;
      toast(`Restored ${c.conversations} conversations, ${c.messages} messages, ${c.notes} notes and ${c.events} events.`, { type: "success", timeout: 6000 });
      loadConversations();
    } catch (e) { toastError(e, "Restore failed"); }
    finally { overlay.hide(); }
  }

  // ================================================================ dashboard
  function setBar(id, value, max) {
    const elx = $(id);
    if (elx) elx.style.width = (max ? Math.round((value / max) * 100) : 0) + "%";
  }

  function setGauge(id, value, label) {
    const g = $(id);
    if (!g) return;
    const ok = typeof value === "number" && !Number.isNaN(value);
    const v = ok ? Math.max(0, Math.min(100, value)) : 0;
    g.querySelector(".val").style.strokeDashoffset = String(251.3 * (1 - v / 100));
    g.querySelector(".g-num").textContent = ok ? (label || Math.round(v) + "%") : "--";
    const invert = id === "#g-bat";  // low battery is the bad case
    const level = invert ? (v < 15 ? "bad" : v < 30 ? "warn" : "") : (v > 90 ? "bad" : v > 75 ? "warn" : "");
    g.classList.toggle("warn", ok && level === "warn");
    g.classList.toggle("bad", ok && level === "bad");
  }

  function renderStats(st) {
    const t = st.today || {};
    const typed = Math.max(0, (t.requests || 0) - (t.voice || 0));
    $("#k-requests").textContent = t.requests || 0;
    $("#k-voice").textContent = t.voice || 0;
    $("#k-typed").textContent = typed;
    setBar("#k-voice-bar", t.voice || 0, t.requests);
    setBar("#k-typed-bar", typed, t.requests);
    const fail = Math.max(0, (t.actions || 0) - (t.actions_ok || 0));
    $("#k-actions").textContent = t.actions || 0;
    $("#k-ok").textContent = t.actions_ok || 0;
    $("#k-fail").textContent = fail;
    setBar("#k-ok-bar", t.actions_ok || 0, t.actions);
    setBar("#k-fail-bar", fail, t.actions);
    $("#k-reply").textContent = st.avg_reply_seconds == null ? "--" : st.avg_reply_seconds + " s";
    $("#k-convs").textContent = (st.totals && st.totals.conversations) || 0;

    const week = st.week || [];
    const max = Math.max(1, ...week.map((d) => Math.max(d.voice, d.typed)));
    const todayIso = localDate(new Date());
    $("#week-chart").replaceChildren(...week.map((d) => {
      const day = new Date(d.date + "T12:00");
      return el("div", { class: "day" + (d.date === todayIso ? " today" : ""), title: `${d.date}: ${d.voice} voice, ${d.typed} typed, ${d.actions} actions` },
        el("span", { class: "n", text: d.voice + d.typed || "" }),
        el("div", { class: "bars" },
          el("i", { class: "b voice", style: `height:${(d.voice / max) * 100}%` }),
          el("i", { class: "b typed", style: `height:${(d.typed / max) * 100}%` })),
        el("span", { class: "d", text: day.toLocaleDateString([], { weekday: "short" }) }));
    }));

    const sys = st.system || {};
    setGauge("#g-cpu", sys.cpu);
    setGauge("#g-mem", sys.memory);
    setGauge("#g-bat", sys.battery, sys.battery == null ? null : sys.battery + "%" + (sys.plugged ? "+" : ""));
    if (sys.battery == null) $("#g-bat .g-num").textContent = "AC";
    $("#k-disk").textContent = sys.disk_free_gb == null ? "--" : sys.disk_free_gb + " GB";
    const model = state.health && state.health.model ? state.health.model.split("/").pop() : "built-in only";
    $("#k-model").textContent = model;
    $("#k-model").title = model;

    const up = $("#upcoming");
    up.replaceChildren(...(st.upcoming || []).map((ev) => {
      const d = new Date(ev.starts_at);
      const isToday = localDate(d) === todayIso;
      return el("li", { title: ev.title },
        el("span", { class: "when", text: isToday ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString([], { weekday: "short", day: "numeric" }) }),
        el("span", { class: "what", text: ev.title }),
        ev.location ? el("span", { class: "sub", text: ev.location }) : null);
    }));
    if (!up.childElementCount) up.append(el("li", { class: "empty-row", text: "Nothing coming up. Say \"add lunch tomorrow at 1\"." }));

    const ra = $("#recent-actions");
    ra.replaceChildren(...(st.recent_actions || []).map((a) => el("li", { title: a.summary },
      el("span", { class: "ring-dot" + (a.ok ? "" : " fail") }),
      el("span", { class: "what", text: a.summary || a.tool }),
      el("span", { class: "sub", text: `${a.tool.replace(/_/g, " ")}, ${relTime(a.created_at)}` }))));
    if (!ra.childElementCount) ra.append(el("li", { class: "empty-row", text: "Actions Ember takes on your PC appear here." }));
  }

  async function loadStats() {
    try {
      const st = await api("/api/stats");
      store.set("cache.stats", st);
      renderStats(st);
    } catch (e) {
      const cached = store.get("cache.stats", null);
      if (cached) renderStats(cached);
    }
  }

  function tickClock() {
    const now = new Date();
    $("#clock-time").textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
    $("#clock-date").textContent = now.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  }

  function renderVoiceChip() {
    const chip = $("#voice-chip");
    const s = state.settings || {};
    const engine = s.stt_engine === "whisper" ? "Offline voice" : "Browser voice";
    const locked = s.voice_lock && s._voice_enrolled;
    chip.textContent = engine + (locked ? " + voice lock" : "");
    chip.className = "pill " + (locked ? "cyan" : "");
    chip.title = locked ? "Ember only acts on your voice. Music and other people are ignored." : "Click to set up voice lock (ignore music and other voices).";
  }

  function showIgnored(res) {
    if (!res || !res.ignored || !res.ignored.length) return;
    const box = $("#interim");
    const note = el("span", { class: "ignored", text: "Ignored (not your voice): " + res.ignored.join(" / ").slice(0, 140) });
    box.append(note);
    setTimeout(() => note.remove(), 5000);
  }

  // ============================================================== voice lock
  const ENROLL_LINES = [
    "Ember, what's on my calendar for tomorrow afternoon?",
    "Please open Spotify and play something relaxing.",
    "The quick brown fox jumps over the lazy dog by the river.",
  ];

  /* Record one clip with a live level meter. Stops after you pause, or at maxMs. */
  async function recordClip(maxMs, onLevel) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(stream);
    const node = ctx.createScriptProcessor(4096, 1, 1);
    src.connect(node);
    node.connect(ctx.destination);
    const frames = [];
    const started = performance.now();
    let lastLoud = started, heard = false;
    return new Promise((resolve) => {
      const finish = () => {
        node.onaudioprocess = null;
        try { node.disconnect(); src.disconnect(); ctx.close(); } catch (e) { /* ignore */ }
        stream.getTracks().forEach((tr) => tr.stop());
        if (onLevel) onLevel(0);
        resolve({ wav: encodeWav(frames, ctx.sampleRate), heard });
      };
      node.onaudioprocess = (e) => {
        const data = new Float32Array(e.inputBuffer.getChannelData(0));
        frames.push(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
        const rms = Math.sqrt(sum / data.length);
        if (onLevel) onLevel(Math.min(1, rms * 8));
        const now = performance.now();
        if (rms > 0.02) { lastLoud = now; heard = true; }
        if ((heard && now - lastLoud > 1300) || now - started > maxMs) finish();
      };
    });
  }

  async function renderVoiceLock(box, strictness) {
    let st;
    try { st = await api("/api/voice/status"); } catch (e) { box.replaceChildren(el("div", { class: "bad-text", text: e.message })); return; }
    const head = el("div", {}, el("strong", { text: "Voice lock" }),
      el("div", { class: "help muted", style: "font-size:12px", text: "Teach Ember your voice so it ignores music, the TV and other people. Your voice is turned into numbers on this PC; no audio is kept." }));
    if (!st.installed || !st.stt_installed) {
      box.replaceChildren(head, el("div", { class: "warn-text", text: "Needs offline speech. Re-run the installer with offline speech: ./install.sh --voice (Linux) or Install Ember.cmd (Windows), then restart Ember." }));
      return;
    }
    if (!st.model_ready) {
      const bar = el("div", { class: "meter" }, el("div"));
      const btn = el("button", { class: "btn small primary", type: "button", text: "Download voice model (26 MB)" });
      const msg = el("span", { class: "muted" });
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await api("/api/voice/model", { method: "POST" });
          const poll = async () => {
            const s2 = await api("/api/voice/status");
            const d = s2.download || {};
            if (d.total) bar.firstChild.style.width = Math.round((d.downloaded / d.total) * 100) + "%";
            msg.textContent = d.total ? `${(d.downloaded / 1e6).toFixed(1)} of ${(d.total / 1e6).toFixed(1)} MB` : "Starting...";
            if (s2.model_ready) { toast("Voice model ready.", { type: "success" }); renderVoiceLock(box, strictness); return; }
            if (d.state === "error") { msg.textContent = d.error; msg.className = "bad-text"; btn.disabled = false; return; }
            setTimeout(poll, 500);
          };
          poll();
        } catch (e) { toastError(e); btn.disabled = false; }
      };
      box.replaceChildren(head, el("div", { class: "row" }, btn, msg), bar);
      return;
    }
    if (!st.enrolled) {
      box.replaceChildren(head, el("div", { class: "row" },
        el("button", { class: "btn small primary", type: "button", text: "Teach Ember my voice", onclick: () => runEnrollment(box, strictness) }),
        el("span", { class: "muted", text: "Takes about 30 seconds. Turn music off first." })));
      return;
    }
    const lock = el("input", { type: "checkbox", checked: st.voice_lock });
    lock.addEventListener("change", () => saveSettings({ voice_lock: lock.checked }).then(renderVoiceChip));
    const result = el("span", { class: "muted" });
    const testBtn = el("button", { class: "btn small", type: "button", text: "Test it" });
    testBtn.onclick = async () => {
      testBtn.disabled = true;
      result.className = "muted";
      result.textContent = "Say anything for a few seconds...";
      try {
        const clip = await recordClip(5000);
        if (!clip.heard) { result.textContent = "I didn't hear anything."; return; }
        const form = new FormData();
        form.append("audio", new File([clip.wav], "test.wav", { type: "audio/wav" }));
        const r = await api("/api/voice/test", { method: "POST", body: form });
        result.className = r.match ? "ok-text" : "warn-text";
        result.textContent = r.match ? `That's you (match ${Math.round(r.score * 100)}%).` : `That didn't sound like you (match ${Math.round(r.score * 100)}%, needs ${Math.round(r.threshold * 100)}%).`;
      } catch (e) { result.textContent = e.message; result.className = "bad-text"; }
      finally { testBtn.disabled = false; }
    };
    box.replaceChildren(head,
      el("label", { class: "field inline" }, el("span", {}, "Only listen to my voice",
        el("span", { class: "help", style: "display:block", text: "Words from music, videos or other people are dropped before Ember acts." })), lock),
      el("label", { class: "field" }, "How strict", strictness),
      el("div", { class: "row" }, testBtn,
        el("button", { class: "btn small", type: "button", text: "Re-train", onclick: () => runEnrollment(box, strictness) }),
        el("button", { class: "btn small danger", type: "button", text: "Forget my voice", onclick: async () => {
          if (!window.confirm("Delete your voice profile and turn voice lock off?")) return;
          try { await api("/api/voice/profile", { method: "DELETE" }); await loadSettings(); renderVoiceChip(); renderVoiceLock(box, strictness); toast("Voice profile deleted.", { type: "success" }); }
          catch (e) { toastError(e); }
        } })),
      result);
  }

  async function runEnrollment(box, strictness) {
    const wasHandsFree = handsFree.active;
    if (wasHandsFree) pauseHandsFree();
    stopSpeaking();
    const clips = [];
    const steps = el("div", { class: "enroll-steps" }, ...ENROLL_LINES.map(() => el("span")));
    const line = el("div", { class: "enroll-line" });
    const meter = el("div", { class: "meter" }, el("div"));
    const status = el("div", { class: "muted" });
    const go = el("button", { class: "btn small primary", type: "button" });
    const cancel = el("button", { class: "btn small", type: "button", text: "Cancel" });
    let cancelled = false;
    cancel.onclick = () => { cancelled = true; if (wasHandsFree) resumeHandsFree(); renderVoiceLock(box, strictness); };
    box.replaceChildren(el("strong", { text: "Teach Ember your voice" }), steps, line, meter, status, el("div", { class: "row" }, go, cancel));
    const show = (i) => {
      $$("span", steps).forEach((sp, j) => { sp.className = j < i ? "done" : j === i ? "now" : ""; });
      line.textContent = `"${ENROLL_LINES[i]}"`;
      status.textContent = `Sentence ${i + 1} of ${ENROLL_LINES.length}. Press Record, read it out in your normal voice, then pause.`;
      go.textContent = "Record";
      go.disabled = false;
    };
    let i = 0;
    show(0);
    go.onclick = async () => {
      go.disabled = true;
      go.textContent = "Listening...";
      status.textContent = "Read the sentence now.";
      try {
        const clip = await recordClip(9000, (v) => { meter.firstChild.style.width = Math.round(v * 100) + "%"; });
        if (cancelled) return;
        if (!clip.heard) { status.textContent = "I didn't hear you. Check the mic and press Record again."; go.disabled = false; go.textContent = "Record again"; return; }
        clips.push(clip.wav);
        i += 1;
        if (i < ENROLL_LINES.length) { show(i); return; }
        $$("span", steps).forEach((sp) => { sp.className = "done"; });
        line.textContent = "Learning your voice...";
        status.textContent = "";
        const form = new FormData();
        clips.forEach((w, k) => form.append("clips", new File([w], `clip${k}.wav`, { type: "audio/wav" })));
        await api("/api/voice/enroll", { method: "POST", body: form });
        await loadSettings();
        renderVoiceChip();
        toast("Voice lock is on. Ember will now ignore music and other voices.", { type: "success", timeout: 6000 });
        if (wasHandsFree) resumeHandsFree();
        renderVoiceLock(box, strictness);
      } catch (e) {
        status.textContent = e.message;
        status.className = "bad-text";
        clips.length = 0;
        i = 0;
        go.disabled = false;
        go.textContent = "Start again";
        go.onclick = () => runEnrollment(box, strictness);
      }
    };
  }

  // =================================================================== wiring
  function wire() {
    const input = $("#input");
    $("#composer").addEventListener("submit", (e) => { e.preventDefault(); sendText(input.value, "text"); });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendText(input.value, "text"); }
    });
    input.addEventListener("input", () => { autoGrow(); saveDraft(); });
    $("#mic-btn").addEventListener("click", togglePushToTalk);
    $("#handsfree").addEventListener("change", (e) => (e.target.checked ? startHandsFree() : stopHandsFree()));
    $("#speak-toggle").addEventListener("change", (e) => {
      if (!e.target.checked) stopSpeaking();
      saveSettings({ speak_replies: e.target.checked }, true);
    });
    $("#conv-title").addEventListener("click", startTitleEdit);
    $("#model-pill").addEventListener("click", () => openPanel("settings"));
    $("#voice-chip").addEventListener("click", () => openPanel("settings"));

    $("#history-search").addEventListener("input", debounce((e) => { state.query = e.target.value.trim(); loadConversations(); }, 250));
    $("#filter-from").addEventListener("change", (e) => { state.from = e.target.value; loadConversations(); });
    $("#filter-to").addEventListener("change", (e) => { state.to = e.target.value; loadConversations(); });
    $$("[data-range]").forEach((b) => b.addEventListener("click", () => {
      const r = b.dataset.range;
      const today = new Date();
      if (r === "clear") { state.from = state.to = ""; }
      else if (r === "today") { state.from = state.to = localDate(today); }
      else { state.from = localDate(new Date(Date.now() - Number(r) * 86400e3)); state.to = localDate(today); }
      $("#filter-from").value = state.from;
      $("#filter-to").value = state.to;
      loadConversations();
    }));
    $$(".tabs [data-view]").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === state.view);
      b.addEventListener("click", () => {
        state.view = b.dataset.view;
        store.set("view", state.view);
        $$(".tabs [data-view]").forEach((x) => x.classList.toggle("active", x === b));
        loadConversations();
      });
    });

    document.addEventListener("click", (e) => {
      const t = e.target.closest("[data-action],[data-panel],[data-suggest],[data-export]");
      if (!e.target.closest(".menu") && !e.target.closest("[data-action='export-menu']")) closeFloating();
      if (!t) return;
      if (t.dataset.panel) return openPanel(t.dataset.panel);
      if (t.dataset.suggest) return sendText(t.dataset.suggest, "text");
      if (t.dataset.export) {
        closeFloating();
        if (!state.currentId) { toast("Nothing to export yet. Start a conversation first."); return; }
        return download(`/api/conversations/${state.currentId}/export?format=${t.dataset.export}`, "Building your export...");
      }
      switch (t.dataset.action) {
        case "new-chat": return newConversation();
        case "close-panel": return closePanel();
        case "retry-health": return refreshHealth().then(loadConversations);
        case "backup": return download("/api/backup", "Creating backup...");
        case "toggle-sidebar": return $("#sidebar").classList.toggle("open");
        case "export-menu": {
          const m = $("#export-menu");
          m.hidden = !m.hidden;
          if (!m.hidden) m.querySelector("button").focus();
          return;
        }
      }
    });
    $("#scrim").addEventListener("click", closePanel);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if ($("#floating-menu") || !$("#export-menu").hidden) return closeFloating();
        if (state.panel) return closePanel();
        if (ptt.active && ptt.rec) return ptt.rec.abort();
        stopSpeaking();
      }
      if ((e.ctrlKey || e.metaKey) && e.code === "Space") { e.preventDefault(); togglePushToTalk(); }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "o") { e.preventDefault(); newConversation(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $("#history-search").focus(); }
    });

    window.addEventListener("beforeunload", () => {
      const v = $("#input").value;
      if (v.trim()) store.set(draftKey(), v);
    });
    if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = () => { /* voices load lazily */ };
  }

  async function init() {
    orb = window.EmberOrb ? new window.EmberOrb($("#orb")) : null;
    applySettings();  // cached settings first, so the UI is ready instantly
    wire();
    if (!SR && !(navigator.mediaDevices && window.AudioContext)) {
      $("#mic-btn").disabled = true;
      $("#mic-btn").title = "No speech engine in this browser. Use Chrome or Edge.";
    }
    try {
      await loadSettings();
    } catch (e) { /* offline banner already shown */ }
    await refreshHealth();
    await loadConversations();
    if (state.currentId) await openConversation(state.currentId);
    else restoreDraft();
    if (store.get("handsfree", false) && (SR || useWhisper())) { $("#handsfree").checked = true; startHandsFree(); }
    const panel = store.get("panel", null);
    if (panel) openPanel(panel);
    setInterval(() => { if (!state.busy) refreshHealth(); }, 15000);
    tickClock();
    setInterval(tickClock, 1000);
    renderVoiceChip();
    loadStats();
    setInterval(() => { if (!state.busy && !document.hidden) loadStats(); }, 8000);
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => { /* optional */ });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
