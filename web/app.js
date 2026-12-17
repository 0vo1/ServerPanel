(function () {
  "use strict";

  /* ============================================================
     0. STATE & TINY HELPERS
  ============================================================ */
  const $ = id => document.getElementById(id);
  const S = {
    token: localStorage.getItem("sp_token") || "",
    site: "ServerPanel",
    templates: [], templateById: {}, outboundTypes: ["direct", "socks", "http"],
    locations: [], catalog: [],
    inbounds: [], clients: [], configs: [], settings: null, locationsMini: [],
    templatesLoaded: false,
    selInb: null, selCl: null, selLoc: null,
    filter: { inbLoc: "", inbProto: "", inbQ: "", clLoc: "", clQ: "", cfgLoc: "", cfgProto: "", cfgQ: "" },
    cfgTab: "links", cfgView: null,
    cpuHistory: [], lastOverview: null,
    speakerEnabled: true, drive: "C:", execSel: 0, termHist: [], termPos: -1,
  };

  function esc(s) {
    return String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    if (n < 1073741824) return (n / 1048576).toFixed(1) + " MB";
    return (n / 1073741824).toFixed(2) + " GB";
  }

  function fmtUptime(sec) {
    sec = Number(sec) || 0;
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
    if (d) return d + "d " + h + "h";
    if (h) return h + "h " + m + "m";
    return m + "m " + (sec % 60) + "s";
  }

  function fmtTime(ms) {
    if (!ms) return "—";
    const d = new Date(ms);
    return d.toLocaleDateString("en-GB", { year: "numeric", month: "2-digit", day: "2-digit" });
  }

  function fmtClock(ms) {
    const d = new Date(ms);
    return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  let audioCtx = null;
  function beep(freq, dur) {
    if (!S.speakerEnabled) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = "square"; o.frequency.value = freq || 800; g.gain.value = 0.035;
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + (dur || 0.04));
    } catch (e) { /* ignore */ }
  }

  let toastTimer = null;
  function toast(msg, type) {
    const el = $("toast");
    el.textContent = msg;
    el.className = "sp-toast" + (type === "err" ? " err" : type === "ok" ? " ok" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
  }

  async function api(method, path, body) {
    const opts = { method: method, headers: {} };
    if (S.token) opts.headers["Authorization"] = "Bearer " + S.token;
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(path, opts);
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (res.status === 401) { showLoginScreen(); throw new Error("Session expired. Log in again."); }
    if (!res.ok || (data && data.ok === false)) throw new Error((data && data.error) || ("HTTP " + res.status));
    return data || {};
  }

  async function copyText(text) {
    if (text === undefined || text === null) return;
    try {
      await navigator.clipboard.writeText(String(text));
      toast("Copied to clipboard", "ok");
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = String(text);
      ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); toast("Copied to clipboard", "ok"); }
      catch (e2) { toast("Copy failed — select the text manually", "err"); }
      ta.remove();
    }
    beep(980, 0.03);
  }

  function downloadText(name, text, mime) {
    const blob = new Blob([text], { type: mime || "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  async function authedDownload(url, name) {
    const res = await fetch(url, { headers: S.token ? { Authorization: "Bearer " + S.token } : {} });
    if (!res.ok) { toast("Download failed (HTTP " + res.status + ")", "err"); return; }
    const text = await res.text();
    downloadText(name, text);
    toast("Downloaded " + name, "ok");
  }

  /* ============================================================
     1. PIXEL ICONS
  ============================================================ */
  const ICONS = {
    logo: '<svg width="56" height="46" viewBox="0 0 16 13" shape-rendering="crispEdges">' +
      '<rect x="1" y="1" width="6" height="5" fill="#ffffff"/><rect x="8" y="1" width="6" height="5" fill="#55ffff"/>' +
      '<rect x="1" y="7" width="6" height="5" fill="#55ffff"/><rect x="8" y="7" width="6" height="5" fill="#ffffff"/>' +
      '<rect x="2" y="2" width="2" height="2" fill="#00aaaa"/><rect x="10" y="8" width="3" height="2" fill="#0000aa"/></svg>',
    avatar: '<svg width="42" height="42" viewBox="0 0 16 16" shape-rendering="crispEdges">' +
      '<rect x="5" y="2" width="6" height="5" fill="#ffffff" stroke="#000000" stroke-width="1"/>' +
      '<rect x="6" y="4" width="1" height="1" fill="#000000"/><rect x="9" y="4" width="1" height="1" fill="#000000"/>' +
      '<rect x="3" y="8" width="10" height="7" fill="#0000aa" stroke="#000000" stroke-width="1"/>' +
      '<rect x="7" y="9" width="2" height="4" fill="#55ffff"/></svg>',
    floppy: '<svg width="16" height="12" viewBox="0 0 16 12" shape-rendering="crispEdges">' +
      '<rect x="1" y="1" width="14" height="10" fill="none" stroke="#000" stroke-width="1.5"/>' +
      '<rect x="4" y="5" width="8" height="2" fill="#000"/><rect x="10" y="2" width="2" height="2" fill="#000"/></svg>',
    hdd: '<svg width="16" height="12" viewBox="0 0 16 12" shape-rendering="crispEdges">' +
      '<rect x="1" y="2" width="14" height="8" fill="none" stroke="#000" stroke-width="1.5"/>' +
      '<rect x="3" y="6" width="6" height="2" fill="#000"/><rect x="11" y="5" width="2" height="2" fill="#00aa00"/></svg>',
    exec: '<svg viewBox="0 0 32 32" shape-rendering="crispEdges">' +
      '<rect x="2" y="3" width="28" height="24" fill="#ffffff" stroke="#000000" stroke-width="2"/>' +
      '<rect x="4" y="5" width="24" height="7" fill="#0000aa"/><rect x="6" y="7" width="14" height="2" fill="#ffffff"/>' +
      '<rect x="6" y="15" width="20" height="2" fill="#000000"/><rect x="6" y="19" width="15" height="2" fill="#000000"/>' +
      '<rect x="6" y="23" width="10" height="2" fill="#000000"/><rect x="24" y="22" width="6" height="4" fill="#0000aa"/></svg>',
    dash: '<svg viewBox="0 0 32 32" shape-rendering="crispEdges">' +
      '<rect x="2" y="4" width="28" height="20" fill="#ffffff" stroke="#000000" stroke-width="2"/>' +
      '<rect x="5" y="7" width="22" height="14" fill="#0000aa"/>' +
      '<rect x="7" y="15" width="3" height="5" fill="#55ffff"/><rect x="12" y="11" width="3" height="9" fill="#ffffff"/>' +
      '<rect x="17" y="9" width="3" height="11" fill="#55ffff"/><rect x="22" y="13" width="3" height="7" fill="#ffffff"/>' +
      '<rect x="12" y="24" width="8" height="3" fill="#000000"/><rect x="8" y="27" width="16" height="2" fill="#000000"/></svg>',
    users: '<svg viewBox="0 0 32 32" shape-rendering="crispEdges">' +
      '<rect x="6" y="4" width="22" height="16" fill="#ffffff" stroke="#000000" stroke-width="2"/>' +
      '<rect x="4" y="8" width="22" height="16" fill="#ffffff" stroke="#000000" stroke-width="2"/>' +
      '<rect x="2" y="12" width="22" height="16" fill="#ffffff" stroke="#000000" stroke-width="2"/>' +
      '<rect x="4" y="14" width="18" height="3" fill="#0000aa"/><rect x="5" y="19" width="14" height="2" fill="#000000"/>' +
      '<rect x="5" y="23" width="10" height="2" fill="#000000"/></svg>',
    network: '<svg viewBox="0 0 32 32" shape-rendering="crispEdges">' +
      '<rect x="3" y="4" width="26" height="24" fill="#ffffff" stroke="#000000" stroke-width="2"/>' +
      '<rect x="6" y="7" width="20" height="7" fill="#0000aa"/><rect x="8" y="9" width="3" height="3" fill="#55ffff"/><rect x="13" y="9" width="3" height="3" fill="#55ff55"/><rect x="18" y="9" width="3" height="3" fill="#ffff55"/>' +
      '<rect x="6" y="17" width="20" height="7" fill="#aaaaaa"/><rect x="8" y="19" width="3" height="3" fill="#aa0000"/><rect x="13" y="19" width="3" height="3" fill="#000000"/><rect x="18" y="19" width="3" height="3" fill="#0000aa"/>' +
      '<rect x="11" y="26" width="10" height="3" fill="#000000"/></svg>',
    key: '<svg viewBox="0 0 32 32" shape-rendering="crispEdges">' +
      '<rect x="4" y="5" width="24" height="22" fill="#ffffff" stroke="#000000" stroke-width="2"/>' +
      '<rect x="7" y="8" width="18" height="5" fill="#0000aa"/><rect x="9" y="9" width="8" height="3" fill="#55ffff"/>' +
      '<rect x="8" y="16" width="7" height="7" fill="none" stroke="#000000" stroke-width="2"/>' +
      '<rect x="17" y="18" width="9" height="2" fill="#000000"/><rect x="22" y="20" width="2" height="3" fill="#000000"/></svg>',
    globe: '<svg viewBox="0 0 32 32" shape-rendering="crispEdges">' +
      '<rect x="3" y="3" width="26" height="26" fill="#ffffff" stroke="#000000" stroke-width="2"/>' +
      '<rect x="7" y="6" width="18" height="18" fill="#00aaaa" stroke="#000000" stroke-width="1"/>' +
      '<rect x="13" y="6" width="2" height="18" fill="#ffffff"/><rect x="7" y="14" width="18" height="2" fill="#ffffff"/>' +
      '<rect x="10" y="9" width="5" height="4" fill="#00aa00"/><rect x="17" y="17" width="6" height="4" fill="#00aa00"/>' +
      '<rect x="11" y="26" width="10" height="3" fill="#000000"/></svg>',
    power: '<svg viewBox="0 0 32 32" shape-rendering="crispEdges">' +
      '<rect x="3" y="3" width="26" height="26" fill="#ffffff" stroke="#000000" stroke-width="2"/>' +
      '<rect x="14" y="6" width="4" height="12" fill="#aa0000"/>' +
      '<rect x="9" y="10" width="3" height="9" fill="#000000"/><rect x="20" y="10" width="3" height="9" fill="#000000"/>' +
      '<rect x="11" y="18" width="10" height="3" fill="#000000"/><rect x="14" y="21" width="4" height="3" fill="#0000aa"/></svg>',
    control: '<svg viewBox="0 0 32 32" shape-rendering="crispEdges">' +
      '<rect x="3" y="3" width="26" height="26" fill="#ffffff" stroke="#000000" stroke-width="2"/>' +
      '<rect x="8" y="7" width="2" height="18" fill="#000000"/><rect x="6" y="11" width="6" height="4" fill="#0000aa" stroke="#000000" stroke-width="1"/>' +
      '<rect x="15" y="7" width="2" height="18" fill="#000000"/><rect x="13" y="18" width="6" height="4" fill="#0000aa" stroke="#000000" stroke-width="1"/>' +
      '<rect x="22" y="7" width="2" height="18" fill="#000000"/><rect x="20" y="9" width="6" height="4" fill="#0000aa" stroke="#000000" stroke-width="1"/></svg>',
    clip: '<svg viewBox="0 0 32 32" shape-rendering="crispEdges">' +
      '<rect x="5" y="6" width="22" height="23" fill="#aa5500" stroke="#000000" stroke-width="2"/>' +
      '<rect x="11" y="2" width="10" height="6" fill="#aaaaaa" stroke="#000000" stroke-width="2"/>' +
      '<rect x="8" y="10" width="16" height="16" fill="#ffffff" stroke="#000000" stroke-width="1"/>' +
      '<rect x="10" y="14" width="12" height="2" fill="#000000"/><rect x="10" y="18" width="12" height="2" fill="#000000"/><rect x="10" y="22" width="8" height="2" fill="#000000"/></svg>',
    notepad: '<svg viewBox="0 0 32 32" shape-rendering="crispEdges">' +
      '<rect x="5" y="5" width="22" height="24" fill="#ffffff" stroke="#000000" stroke-width="2"/>' +
      '<rect x="8" y="2" width="2" height="5" fill="#000000"/><rect x="13" y="2" width="2" height="5" fill="#000000"/>' +
      '<rect x="18" y="2" width="2" height="5" fill="#000000"/><rect x="23" y="2" width="2" height="5" fill="#000000"/>' +
      '<rect x="8" y="11" width="16" height="2" fill="#0000aa"/><rect x="8" y="16" width="16" height="1" fill="#000000"/>' +
      '<rect x="8" y="20" width="16" height="1" fill="#000000"/><rect x="8" y="24" width="11" height="1" fill="#000000"/></svg>',
    term: '<svg viewBox="0 0 32 32" shape-rendering="crispEdges">' +
      '<rect x="3" y="4" width="26" height="22" fill="#000000" stroke="#000000" stroke-width="2"/>' +
      '<text x="5" y="17" fill="#55ff55" font-family="monospace" font-size="9" font-weight="bold">C:\\&gt;</text>' +
      '<rect x="21" y="16" width="5" height="2" fill="#ffffff"/></svg>',
    clock: '<svg viewBox="0 0 32 32" shape-rendering="crispEdges">' +
      '<rect x="3" y="3" width="26" height="26" fill="#ffffff" stroke="#000000" stroke-width="2"/>' +
      '<rect x="15" y="7" width="2" height="9" fill="#000000"/><rect x="15" y="15" width="7" height="2" fill="#0000aa"/></svg>',
  };
  $("loginLogo").innerHTML = ICONS.logo;
  $("loginAvatarSlot").innerHTML = ICONS.avatar;

  /* ============================================================
     2. LOGIN SCREEN
  ============================================================ */
  const loginScreen = $("loginScreen"), dashboard = $("dashboard");
  let loginInfo = { siteName: "ServerPanel", passwordHint: "admin" };

  $("userTile").addEventListener("click", () => {
    $("userTile").classList.add("selected");
    $("passwordArea").classList.remove("hidden");
    $("loginPass").focus();
  });

  $("btnHint").addEventListener("click", e => {
    e.stopPropagation();
    beep(660, 0.04);
    const b = $("hintBalloon");
    b.innerHTML = "<b>Password hint:</b> " + esc(loginInfo.passwordHint || "(not set)");
    b.classList.toggle("hidden");
  });

  async function doLogin() {
    const pass = $("loginPass").value;
    if (!pass) { $("loginPass").focus(); return; }
    try {
      const res = await api("POST", "/api/login", { password: pass });
      S.token = res.token;
      localStorage.setItem("sp_token", res.token);
      beep(1040, 0.06);
      $("hintBalloon").classList.add("hidden");
      $("loginPass").value = "";
      enterDashboard();
    } catch (e) {
      beep(300, 0.1);
      const b = $("hintBalloon");
      b.innerHTML = "<b>Logon failed:</b> " + esc(e.message);
      b.classList.remove("hidden");
      $("loginPass").value = "";
      $("loginPass").focus();
    }
  }
  $("btnLogin").addEventListener("click", doLogin);
  $("loginPass").addEventListener("keydown", e => { if (e.key === "Enter") doLogin(); });
  $("welcomeTurnOff").addEventListener("click", () => location.reload());

  function showLoginScreen() {
    dashboard.classList.add("hidden");
    loginScreen.classList.remove("hidden");
    $("passwordArea").classList.add("hidden");
    $("hintBalloon").classList.add("hidden");
    $("userTile").classList.remove("selected");
  }

  function enterDashboard() {
    loginScreen.classList.add("hidden");
    dashboard.classList.remove("hidden");
    tileWindows();
    renderIconTray();
    renderExecFiles();
    updateClock();
    loadTemplates().catch(() => {});
    loadLocationsMini().catch(() => {});
    setInterval(clockTick, 1000);
    setInterval(pollTick, 8000);
  }

  async function loadTemplates() {
    if (S.templatesLoaded) return;
    const res = await api("GET", "/api/templates");
    S.templates = res.templates || [];
    S.templateById = {};
    S.templates.forEach(t => { S.templateById[t.id] = t; });
    S.outboundTypes = res.outboundTypes || S.outboundTypes;
    S.templatesLoaded = true;
  }

  async function loadLocationsMini() {
    const res = await api("GET", "/api/locations");
    S.locations = res.locations || [];
    S.catalog = res.catalog || [];
  }

  /* ============================================================
     3. WINDOW MANAGER / TILING ENGINE
  ============================================================ */
  const workspace = $("workspace"), iconArea = $("iconArea");
  const trayRightInfo = iconArea.querySelector(".tray-right-info");
  let activeWinId = "winExec", zoomedWinId = null, splitRatioX = 0.43;

  function getOpenTiledWindows() {
    return Array.from(workspace.querySelectorAll(".w1-win"))
      .filter(w => !w.classList.contains("hidden") && !w.classList.contains("minimized"));
  }
  function getMinimizedWindows() {
    return Array.from(workspace.querySelectorAll(".w1-win"))
      .filter(w => !w.classList.contains("hidden") && w.classList.contains("minimized"));
  }
  function setActiveWindow(id) {
    activeWinId = id;
    workspace.querySelectorAll(".w1-win").forEach(w => w.classList.toggle("active", w.id === id));
  }
  function addSplitter(x, h) {
    const sp = document.createElement("div");
    sp.className = "tile-splitter";
    sp.style.left = x + "px"; sp.style.top = "0px"; sp.style.height = h + "px";
    let drag = false;
    sp.addEventListener("mousedown", e => { drag = true; e.preventDefault(); });
    const mv = e => {
      if (!drag) return;
      const r = workspace.getBoundingClientRect();
      splitRatioX = Math.max(0.22, Math.min(0.78, (e.clientX - r.left) / r.width));
      tileWindows();
    };
    const up = () => { drag = false; };
    document.addEventListener("mousemove", mv);
    document.addEventListener("mouseup", up);
    sp._cleanup = () => { document.removeEventListener("mousemove", mv); document.removeEventListener("mouseup", up); };
    workspace.appendChild(sp);
  }
  function tileWindows() {
    workspace.querySelectorAll(".tile-splitter").forEach(s => { if (s._cleanup) s._cleanup(); s.remove(); });
    const W = workspace.clientWidth, H = workspace.clientHeight;
    if (!W || !H) return;
    const open = getOpenTiledWindows();
    workspace.querySelectorAll(".w1-win").forEach(w => {
      const zb = w.querySelector('[data-act="zoom"]');
      if (zb) zb.textContent = (zoomedWinId === w.id) ? "↓" : "↑";
    });
    if (!open.length) return;
    if (zoomedWinId) {
      const zw = $(zoomedWinId);
      if (zw && !zw.classList.contains("hidden") && !zw.classList.contains("minimized")) {
        open.forEach(w => {
          if (w.id === zoomedWinId) {
            w.style.left = "0px"; w.style.top = "0px";
            w.style.width = W + "px"; w.style.height = H + "px"; w.style.zIndex = 20;
          } else w.style.zIndex = 1;
        });
        return;
      }
      zoomedWinId = null;
    }
    if (open.length === 1) {
      open[0].style.left = "0px"; open[0].style.top = "0px";
      open[0].style.width = W + "px"; open[0].style.height = H + "px";
      open[0].style.zIndex = 5;
    } else if (open.length === 2) {
      const lw = Math.round(W * splitRatioX);
      open[0].style.left = "0px"; open[0].style.top = "0px";
      open[0].style.width = lw + "px"; open[0].style.height = H + "px";
      open[1].style.left = lw + "px"; open[1].style.top = "0px";
      open[1].style.width = (W - lw) + "px"; open[1].style.height = H + "px";
      addSplitter(lw - 2, H);
    } else {
      const lw = Math.round(W * splitRatioX);
      open[0].style.left = "0px"; open[0].style.top = "0px";
      open[0].style.width = lw + "px"; open[0].style.height = H + "px";
      addSplitter(lw - 2, H);
      const rc = open.length - 1;
      const eh = Math.floor(H / rc);
      for (let i = 1; i < open.length; i++) {
        const y = (i - 1) * eh;
        const h = (i === open.length - 1) ? (H - y) : eh;
        open[i].style.left = lw + "px"; open[i].style.top = y + "px";
        open[i].style.width = (W - lw) + "px"; open[i].style.height = h + "px";
      }
    }
  }

  function renderIconTray() {
    iconArea.querySelectorAll(".min-icon-slot").forEach(el => el.remove());
    getMinimizedWindows().forEach(w => {
      const slot = document.createElement("button");
      slot.className = "min-icon-slot"; slot.type = "button";
      slot.title = "Restore " + (w.dataset.title || w.id);
      slot.innerHTML = (ICONS[w.dataset.icon] || ICONS.exec) + "<span>" + esc(w.dataset.title || w.id) + "</span>";
      slot.addEventListener("click", () => restoreWindow(w.id));
      iconArea.insertBefore(slot, trayRightInfo);
    });
  }

  const OPENERS = {};
  function openAppWindow(id) {
    const w = $(id);
    if (!w) return;
    zoomedWinId = null;
    w.classList.remove("hidden", "minimized");
    setActiveWindow(id);
    tileWindows();
    renderIconTray();
    closeMenus();
    if (OPENERS[id]) {
      try { const p = OPENERS[id](); if (p && p.catch) p.catch(e => toast(e.message, "err")); }
      catch (e) { toast(e.message, "err"); }
    }
    if (id === "winTerm") setTimeout(() => $("termIn").focus(), 30);
  }
  function minimizeToIcon(id) {
    const w = $(id);
    if (!w) return;
    if (zoomedWinId === id) zoomedWinId = null;
    w.classList.add("minimized");
    const open = getOpenTiledWindows();
    if (open.length) setActiveWindow(open[0].id);
    tileWindows(); renderIconTray();
  }
  function restoreWindow(id) {
    const w = $(id);
    if (!w) return;
    w.classList.remove("hidden", "minimized");
    setActiveWindow(id);
    tileWindows(); renderIconTray();
  }
  function closeAppWindow(id) {
    if (id === "winExec") { showEndSessionDialog(); return; }
    const w = $(id);
    if (!w) return;
    if (zoomedWinId === id) zoomedWinId = null;
    w.classList.add("hidden");
    const open = getOpenTiledWindows();
    if (open.length) setActiveWindow(open[0].id);
    tileWindows(); renderIconTray();
  }
  function toggleZoom(id) {
    zoomedWinId = (zoomedWinId === id) ? null : id;
    setActiveWindow(id);
    tileWindows();
  }
  window.addEventListener("resize", tileWindows);

  const sysMenuPopup = $("sysMenuPopup");
  workspace.querySelectorAll(".w1-win").forEach(win => {
    win.addEventListener("mousedown", () => setActiveWindow(win.id));
    win.addEventListener("click", e => {
      const btn = e.target.closest("[data-act]");
      if (btn) {
        if (btn.dataset.act === "icon") minimizeToIcon(win.id);
        else if (btn.dataset.act === "zoom") toggleZoom(win.id);
        return;
      }
      const sysbox = e.target.closest(".w1-sysbox");
      if (sysbox && win.id !== "winExec") {
        e.stopPropagation();
        const r = sysbox.getBoundingClientRect();
        sysMenuPopup.style.left = r.left + "px";
        sysMenuPopup.style.top = r.bottom + "px";
        sysMenuPopup.innerHTML =
          '<div class="w1-dd-item" data-sm="icon">Icon</div>' +
          '<div class="w1-dd-item" data-sm="zoom">' + (zoomedWinId === win.id ? "Restore" : "Zoom") + "</div>" +
          '<div class="w1-dd-sep"></div>' +
          '<div class="w1-dd-item" data-sm="close">Close (Alt+F4)</div>' +
          '<div class="w1-dd-item" data-sm="about">About...</div>';
        sysMenuPopup.dataset.targetWin = win.id;
        sysMenuPopup.classList.remove("hidden");
      }
    });
    const sysbox = win.querySelector(".w1-sysbox");
    if (sysbox) sysbox.addEventListener("dblclick", e => {
      e.stopPropagation();
      sysMenuPopup.classList.add("hidden");
      closeAppWindow(win.id);
    });
    const title = win.querySelector(".w1-title-text");
    if (title) title.addEventListener("dblclick", () => toggleZoom(win.id));
  });

  sysMenuPopup.addEventListener("click", e => {
    const item = e.target.closest("[data-sm]");
    if (!item) return;
    const wid = sysMenuPopup.dataset.targetWin;
    sysMenuPopup.classList.add("hidden");
    if (item.dataset.sm === "icon") minimizeToIcon(wid);
    else if (item.dataset.sm === "zoom") toggleZoom(wid);
    else if (item.dataset.sm === "close") closeAppWindow(wid);
    else if (item.dataset.sm === "about") showAboutDialog();
  });

  document.addEventListener("click", e => {
    const op = e.target.closest("[data-open]");
    if (op) openAppWindow(op.dataset.open);
    if (!e.target.closest(".w1-menubar") && !e.target.closest(".w1-sysbox")) closeMenus();
  });

  /* ============================================================
     4. MENU BARS
  ============================================================ */
  const MENU_CONFIG = {
    winExec: [
      { label: "File", items: [
        { name: "Run...", fn: () => showRunDialog() },
        { name: "Open Selected", fn: () => openSelectedExecItem() },
        { sep: true },
        { name: "End Session...", fn: () => showEndSessionDialog() },
      ]},
      { label: "View", items: [
        { name: "All Files", fn: () => { S.execFilter = "all"; renderExecFiles(); } },
        { name: "Programs Only (.EXE)", fn: () => { S.execFilter = "exe"; renderExecFiles(); } },
      ]},
      { label: "Special", items: [
        { name: "System Dashboard", fn: () => openAppWindow("winDash") },
        { name: "Inbounds", fn: () => openAppWindow("winInbounds") },
        { name: "Clients", fn: () => openAppWindow("winClients") },
        { name: "Configs & Subscriptions", fn: () => openAppWindow("winConfigs") },
        { name: "Locations", fn: () => openAppWindow("winLocations") },
        { name: "InstaBox Keep-Alive", fn: () => openAppWindow("winKeep") },
        { name: "Control Panel", fn: () => openAppWindow("winControl") },
        { sep: true },
        { name: "Log Off...", fn: () => doLogOff() },
        { name: "About ServerPanel...", fn: () => showAboutDialog() },
      ]},
    ],
    winDash: [
      { label: "File", items: [
        { name: "Refresh", fn: () => { loadOverview().then(paintDash); } },
        { name: "Export Report to Notepad", fn: () => exportDashReport() },
        { sep: true },
        { name: "Close", fn: () => closeAppWindow("winDash") },
      ]},
      { label: "Tools", items: [
        { name: "Inbounds", fn: () => openAppWindow("winInbounds") },
        { name: "Clients", fn: () => openAppWindow("winClients") },
        { name: "Control Panel", fn: () => openAppWindow("winControl") },
        { name: "Terminal", fn: () => openAppWindow("winTerm") },
      ]},
    ],
    winInbounds: [
      { label: "File", items: [
        { name: "New Inbound...", fn: () => openInboundModal(null) },
        { name: "Edit Selected...", fn: () => openInboundModal(selectedInbound()) },
        { name: "Delete Selected", fn: () => deleteSelectedInbound() },
        { name: "Toggle Selected", fn: () => toggleSelectedInbound() },
        { sep: true },
        { name: "Close", fn: () => closeAppWindow("winInbounds") },
      ]},
      { label: "View", items: [
        { name: "Refresh", fn: () => loadInbounds() },
        { name: "Show Configs", fn: () => openAppWindow("winConfigs") },
      ]},
    ],
    winClients: [
      { label: "File", items: [
        { name: "New Client...", fn: () => openClientModal(null) },
        { name: "Edit Selected...", fn: () => openClientModal(selectedClient()) },
        { name: "Delete Selected", fn: () => deleteSelectedClient() },
        { sep: true },
        { name: "Close", fn: () => closeAppWindow("winClients") },
      ]},
      { label: "View", items: [{ name: "Refresh", fn: () => loadClients() }] },
    ],
    winConfigs: [
      { label: "File", items: [
        { name: "Refresh", fn: () => loadConfigs() },
        { name: "Export All (Base64)", fn: () => authedDownload("/api/export?format=base64", "serverpanel-sub.txt") },
        { name: "Export All (Clash YAML)", fn: () => authedDownload("/api/export?format=clash", "serverpanel-clash.yaml") },
        { name: "Export All (Sing-box JSON)", fn: () => authedDownload("/api/export?format=singbox", "serverpanel-singbox.json") },
        { sep: true },
        { name: "Close", fn: () => closeAppWindow("winConfigs") },
      ]},
      { label: "View", items: [
        { name: "Links", fn: () => { S.cfgTab = "links"; loadConfigs(); } },
        { name: "Subscriptions", fn: () => { S.cfgTab = "subs"; loadConfigs(); } },
      ]},
    ],
    winLocations: [
      { label: "File", items: [
        { name: "New Location...", fn: () => openLocationModal(null) },
        { name: "Edit Selected...", fn: () => openLocationModal(selectedLocation()) },
        { name: "Delete Selected", fn: () => deleteSelectedLocation() },
        { name: "Generate Missing Defaults", fn: () => generateDefaults() },
        { sep: true },
        { name: "Close", fn: () => closeAppWindow("winLocations") },
      ]},
      { label: "View", items: [{ name: "Refresh", fn: () => loadLocations() }] },
    ],
    winKeep: [
      { label: "Agent", items: [
        { name: "Save Settings", fn: () => saveKeepalive() },
        { name: "Start", fn: () => keepAction("start") },
        { name: "Stop", fn: () => keepAction("stop") },
        { name: "Restart", fn: () => keepAction("restart") },
        { sep: true },
        { name: "Refresh", fn: () => refreshKeep() },
        { name: "Close", fn: () => closeAppWindow("winKeep") },
      ]},
    ],
    winControl: [
      { label: "Preferences", items: [
        { name: "Apply Settings", fn: () => applyControl() },
        { name: "Refresh", fn: () => openControl() },
        { sep: true },
        { name: "Close", fn: () => closeAppWindow("winControl") },
      ]},
    ],
    winNotepad: [
      { label: "File", items: [
        { name: "New", fn: () => { $("notepadArea").value = ""; $("notepadTitle").textContent = "Notepad - (untitled)"; } },
        { name: "Download...", fn: () => downloadText("serverpanel.txt", $("notepadArea").value) },
        { sep: true },
        { name: "Close", fn: () => closeAppWindow("winNotepad") },
      ]},
      { label: "Edit", items: [
        { name: "Time/Date", fn: () => { $("notepadArea").value += "\n" + new Date().toLocaleString(); } },
      ]},
    ],
    winTerm: [
      { label: "Session", items: [
        { name: "Clear (CLS)", fn: () => { $("termHist").innerHTML = ""; } },
        { name: "Close", fn: () => closeAppWindow("winTerm") },
      ]},
    ],
  };

  function closeMenus() {
    document.querySelectorAll(".w1-menu-dd").forEach(d => d.classList.add("hidden"));
    document.querySelectorAll(".w1-menu-item").forEach(m => m.classList.remove("open"));
    sysMenuPopup.classList.add("hidden");
  }
  document.querySelectorAll(".w1-menubar").forEach(bar => {
    const cfg = MENU_CONFIG[bar.dataset.win] || [];
    cfg.forEach(menu => {
      const mi = document.createElement("div");
      mi.className = "w1-menu-item";
      mi.textContent = menu.label;
      const dd = document.createElement("div");
      dd.className = "w1-menu-dd hidden";
      menu.items.forEach(it => {
        if (it.sep) {
          const s = document.createElement("div"); s.className = "w1-dd-sep"; dd.appendChild(s);
        } else {
          const r = document.createElement("div"); r.className = "w1-dd-item"; r.textContent = it.name;
          r.addEventListener("click", e => { e.stopPropagation(); closeMenus(); it.fn(); });
          dd.appendChild(r);
        }
      });
      mi.appendChild(dd);
      mi.addEventListener("click", e => {
        e.stopPropagation();
        const wasOpen = !dd.classList.contains("hidden");
        closeMenus();
        if (!wasOpen) { dd.classList.remove("hidden"); mi.classList.add("open"); }
      });
      bar.appendChild(mi);
    });
  });

  /* ============================================================
     5. SP-DOS EXECUTIVE FILE SYSTEM
  ============================================================ */
  const README_TXT = [
    "SERVERPANEL 1.01 — ADMIN WORKSTATION NOTES",
    "===========================================",
    "",
    "* One panel, every protocol: VLESS (Reality/TLS/WS/gRPC/XHTTP/HTTPUpgrade),",
    "  VMess, Trojan, Shadowsocks (incl. 2022), WireGuard, SOCKS5, HTTP,",
    "  Hysteria2, TUIC v5, AnyTLS, NaiveProxy, MTProto and SSH.",
    "* Every location gets all 25 default configs automatically (12 built-in",
    "  locations, 300 ready configs on first boot). Add more from LOCATIONS.EXE.",
    "* Links, sub URLs and full client configs are generated per client:",
    "  Base64 URI list, Clash/Mihomo YAML and Sing-box JSON.",
    "* XRAY.EXE service is managed from CONTROL.EXE or the Terminal.",
    "* KEEP.EXE runs the InstaBox keep-alive agent so your box never pauses.",
  ].join("\n");

  const INSTALL_TXT = [
    "ONE-COMMAND LINUX INSTALL",
    "=========================",
    "",
    "bash <(curl -fsSL https://raw.githubusercontent.com/0vo1/ServerPanel/main/install.sh)",
    "",
    "With InstaBox keep-alive enabled during install:",
    "INSTABOX_API_KEY=... BOX_NAME=... bash <(curl -fsSL .../install.sh)",
    "",
    "Options (environment variables):",
    "  PANEL_PORT=2083     panel web port",
    "  PANEL_PASSWORD=...  admin password (random if empty)",
    "  PANEL_HOST=...      public IP/domain used in config links",
    "  REALITY_DEST=...    Reality camouflage target (default www.cloudflare.com:443)",
    "  SKIP_FIREWALL=1     do not open firewall ports",
    "",
    "The installer sets up Python, Xray-core, a self-signed TLS certificate,",
    "the systemd service and the firewall rules, then starts the panel.",
  ].join("\n");

  const KEEP_TXT = [
    "INSTABOX KEEP-ALIVE (KEEP.EXE)",
    "==============================",
    "",
    "InstaBox boxes pause after 30 idle minutes. This panel carries the",
    "keep-alive agent inside it: every 60 seconds it runs a tiny `true`",
    "command on your box through the InstaBox SDK, so the box stays awake.",
    "",
    "1. Create an API key at instabox.sh (Dashboard -> API keys).",
    "2. Open KEEP.EXE, enter the API key and the exact BOX_NAME.",
    "3. Press Apply & Start. Use the log window to confirm `OK` lines.",
    "",
    "The agent is auto-started by the panel after a reboot when it was on.",
  ].join("\n");

  const ABOUT_TXT = [
    "SERVERPANEL 1.01",
    "=================",
    "Retro Windows 1.01 EGA admin workstation for Linux VPN servers.",
    "",
    "Inspired by Aral-Panel (smart subscriptions, multi-format configs)",
    "and 3x-ui (Xray multi-protocol inbound management).",
    "",
    "Auto default configs: 25 templates x every enabled location.",
    "Protocols: VLESS, VMess, Trojan, Shadowsocks, WireGuard, SOCKS5, HTTP,",
    "Hysteria2, TUIC v5, AnyTLS, NaiveProxy, MTProto, SSH.",
  ].join("\n");

  const DRIVES = {
    "A:": { path: "A:\\START", files: [
      { name: "README.TXT", type: "txt", content: README_TXT },
      { name: "INSTALL.TXT", type: "txt", content: INSTALL_TXT },
      { name: "KEEPALIVE.TXT", type: "txt", content: KEEP_TXT },
      { name: "ABOUT.TXT", type: "txt", content: ABOUT_TXT },
    ]},
    "C:": { path: "C:\\SYSTEM", files: [
      { name: "SYSDASH.EXE", type: "exe", win: "winDash" },
      { name: "INBOUNDS.EXE", type: "exe", win: "winInbounds" },
      { name: "CLIENTS.EXE", type: "exe", win: "winClients" },
      { name: "LOCATIONS.EXE", type: "exe", win: "winLocations" },
      { name: "KEEP.EXE", type: "exe", win: "winKeep" },
    ]},
    "D:": { path: "D:\\NETWORK", files: [
      { name: "CONFIGS.EXE", type: "exe", win: "winConfigs" },
      { name: "SUBS.EXE", type: "exe", action: () => { S.cfgTab = "subs"; openAppWindow("winConfigs"); } },
      { name: "CONTROL.EXE", type: "exe", win: "winControl" },
    ]},
    "E:": { path: "E:\\TOOLS", files: [
      { name: "TERMINAL.EXE", type: "exe", win: "winTerm" },
      { name: "NOTEPAD.EXE", type: "exe", action: () => openNotepad("Notepad - (untitled)", "") },
    ]},
  };
  const ICON_FOR_FILE = { exe: ICONS.exec, txt: ICONS.notepad };

  function renderExecDrives() {
    $("execDrives").innerHTML = Object.keys(DRIVES).map(d =>
      '<button class="drive-btn' + (d === S.drive ? " active" : "") + '" data-drv="' + d + '" type="button">' +
      (d === "A:" ? ICONS.floppy : ICONS.hdd) + d + "</button>"
    ).join("") + '<span class="exec-path" id="execPath">' + esc(DRIVES[S.drive].path) + "</span>";
  }
  function renderExecFiles() {
    renderExecDrives();
    const files = DRIVES[S.drive].files.filter(f => S.execFilter === "exe" ? f.type === "exe" : true);
    $("execGrid").innerHTML = files.map((f, i) =>
      '<div class="exec-file ' + f.type + (i === S.execSel ? " selected" : "") + '" data-fidx="' + i + '">' +
      '<span style="width:16px;height:16px;display:inline-block">' + (ICONS[f.type] || "") + "</span>" +
      "<span>" + esc(f.name) + "</span></div>"
    ).join("");
  }
  function currentExecFiles() {
    return DRIVES[S.drive].files.filter(f => S.execFilter === "exe" ? f.type === "exe" : true);
  }
  function openSelectedExecItem() {
    const f = currentExecFiles()[S.execSel];
    if (!f) return;
    beep(900, 0.04);
    if (f.win) openAppWindow(f.win);
    else if (f.action) f.action();
    else if (f.content !== undefined) openNotepad("Notepad - " + f.name, f.content);
  }
  $("execDrives").addEventListener("click", e => {
    const b = e.target.closest(".drive-btn");
    if (!b) return;
    S.drive = b.dataset.drv; S.execSel = 0; renderExecFiles();
  });
  $("execGrid").addEventListener("click", e => {
    const el = e.target.closest(".exec-file");
    if (!el) return;
    S.execSel = Number(el.dataset.fidx);
    renderExecFiles();
  });
  $("execGrid").addEventListener("dblclick", e => {
    const el = e.target.closest(".exec-file");
    if (!el) return;
    S.execSel = Number(el.dataset.fidx);
    openSelectedExecItem();
  });

  /* ============================================================
     6. NOTEPAD & MODALS
  ============================================================ */
  function openNotepad(title, content) {
    $("notepadTitle").textContent = title;
    $("notepadArea").value = content || "";
    openAppWindow("winNotepad");
  }

  const genericModal = $("genericModal");
  let modalDefaultFn = null;
  function openModal(title, bodyHtml, buttons, wide) {
    $("gmDialog").classList.toggle("sp-dialog-wide", !!wide);
    $("gmTitle").textContent = title;
    $("gmBody").innerHTML = bodyHtml;
    const btnsEl = $("gmBtns");
    btnsEl.innerHTML = "";
    modalDefaultFn = null;
    (buttons || []).forEach(b => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "w1-btn" + (b.def ? " default" : "") + (b.danger ? " danger" : "") + (b.primary ? " primary" : "");
      btn.textContent = b.label;
      if (b.def) modalDefaultFn = b.fn;
      btn.addEventListener("click", async () => {
        try {
          const keep = await b.fn();
          if (keep !== false) closeModal();
        } catch (e) { toast(e.message, "err"); }
      });
      btnsEl.appendChild(btn);
    });
    genericModal.classList.remove("hidden");
    setTimeout(() => {
      const first = $("gmBody").querySelector("input:not([type=checkbox]):not([type=radio]),select,textarea");
      if (first) first.focus();
    }, 20);
  }
  function closeModal() { genericModal.classList.add("hidden"); modalDefaultFn = null; }
  genericModal.addEventListener("mousedown", e => { if (e.target === genericModal) closeModal(); });
  genericModal.addEventListener("keydown", e => {
    if (e.key === "Enter" && e.target.tagName !== "TEXTAREA" && modalDefaultFn) {
      e.preventDefault();
      modalDefaultFn();
    }
  });
  function showAlert(title, msg) {
    beep(600, 0.05);
    openModal(title, '<div style="line-height:1.5;white-space:pre-wrap">' + esc(msg) + "</div>",
      [{ label: "OK", def: true, fn: closeModal }]);
  }
  function confirmBox(title, msg, onOk) {
    openModal(title, '<div style="line-height:1.5;white-space:pre-wrap">' + esc(msg) + "</div>", [
      { label: "OK", def: true, primary: true, fn: async () => { await onOk(); } },
      { label: "Cancel", fn: () => {} },
    ]);
  }
  function showAboutDialog() {
    openModal("About ServerPanel",
      '<div style="display:flex;gap:14px;align-items:flex-start">' +
      '<div style="background:#0055aa;padding:6px;border:1px solid #000">' + ICONS.logo + "</div>" +
      '<div style="line-height:1.5"><b>ServerPanel 1.01</b><br>Full Protocol / Full Location Admin Panel<br>' +
      "25 config templates · 13 protocols · unlimited locations<br><br>" +
      "Xray-core manager + smart subscriptions + InstaBox keep-alive</div></div>",
      [{ label: "OK", def: true, fn: closeModal }]);
  }
  function showRunDialog() {
    const progs = { SYSDASH: "winDash", DASH: "winDash", INBOUNDS: "winInbounds", CLIENTS: "winClients", USERS: "winClients",
      CONFIGS: "winConfigs", LINKS: "winConfigs", LOCATIONS: "winLocations", GEO: "winLocations",
      KEEP: "winKeep", KEEPALIVE: "winKeep", CONTROL: "winControl", TERMINAL: "winTerm", NOTEPAD: "winNotepad" };
    openModal("Run", '<div style="margin-bottom:8px">Type a program name:</div>' +
      '<input class="w1-input" id="runCmdIn" value="SYSDASH" style="width:100%" placeholder="SYSDASH, INBOUNDS, CLIENTS, CONFIGS, LOCATIONS, KEEP, CONTROL, TERMINAL, NOTEPAD">',
      [
        { label: "OK", def: true, primary: true, fn: () => {
          const v = $("runCmdIn").value.trim().toUpperCase().replace(".EXE", "");
          const m = progs[v];
          closeModal();
          if (m) openAppWindow(m); else showAlert("Run", "Cannot find '" + v + "'.");
          return false;
        }},
        { label: "Cancel", fn: closeModal },
      ]);
  }
  function showEndSessionDialog() {
    beep(520, 0.06);
    openModal("End Session", "This will end your ServerPanel session.", [
      { label: "OK", def: true, fn: () => location.reload() },
      { label: "Cancel", fn: closeModal },
    ]);
  }
  function doLogOff() {
    beep(540, 0.06);
    localStorage.removeItem("sp_token");
    S.token = "";
    fetch("/api/logout", { method: "POST" }).catch(() => {});
    showLoginScreen();
  }
  $("btnLogOffTray").addEventListener("click", doLogOff);
  $("btnEndSessionTray").addEventListener("click", showEndSessionDialog);
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") { closeMenus(); closeModal(); }
    if (e.altKey && e.key.toLowerCase() === "r") { e.preventDefault(); showRunDialog(); }
    if (e.altKey && e.key === "F4" && activeWinId) { e.preventDefault(); closeAppWindow(activeWinId); }
  });

  /* ============================================================
     7. DASHBOARD
  ============================================================ */
  async function loadOverview() {
    const res = await api("GET", "/api/overview");
    S.lastOverview = res;
    S.cpuHistory.push(Number(res.system.cpu) || 0);
    while (S.cpuHistory.length > 24) S.cpuHistory.shift();
    return res;
  }

  OPENERS.winDash = async function () {
    $("bodyDash").innerHTML =
      '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; flex-wrap:wrap; gap:6px">' +
        '<b id="dashHeadline">SERVER: ... | MODE: ...</b>' +
        '<div style="display:flex; gap:6px">' +
          '<button class="w1-btn mini" id="dashRefreshBtn" type="button">Refresh</button>' +
          '<button class="w1-btn mini" id="dashExportBtn" type="button">Export Report</button>' +
          '<button class="w1-btn mini" id="dashCfgBtn" type="button">Configs</button>' +
        "</div>" +
      "</div>" +
      '<div class="w1-stat-row" id="dashStats"></div>' +
      '<div class="w1-charts-grid">' +
        '<div class="w1-box" style="margin:0"><div class="w1-box-title">Configs by Protocol Family</div><div class="ega-bars" id="dashBars"></div></div>' +
        '<div class="w1-box" style="margin:0"><div class="w1-box-title">CPU Usage History (%)</div>' +
          '<div class="w1-cpu-box"><svg viewBox="0 0 200 100" preserveAspectRatio="none">' +
            '<line x1="0" y1="25" x2="200" y2="25" stroke="#005500" stroke-width="1"/>' +
            '<line x1="0" y1="50" x2="200" y2="50" stroke="#005500" stroke-width="1"/>' +
            '<line x1="0" y1="75" x2="200" y2="75" stroke="#005500" stroke-width="1"/>' +
            '<polyline id="cpuPoly" fill="none" stroke="#55ff55" stroke-width="2" points=""></polyline>' +
          "</svg></div></div>" +
      "</div>" +
      '<div class="w1-box"><div class="w1-box-title">Services &amp; Resources</div><div class="sp-kv" id="dashSvc"></div></div>' +
      '<div class="w1-box" style="margin-bottom:0"><div class="w1-box-title">Recent System Events</div>' +
        '<div style="max-height:190px; overflow:auto"><table class="w1-table"><thead><tr><th>Time</th><th>Source</th><th>Event Description</th></tr></thead>' +
        '<tbody id="dashLogBody"></tbody></table></div></div>';
    $("dashRefreshBtn").addEventListener("click", () => { beep(880, 0.04); loadOverview().then(paintDash).catch(e => toast(e.message, "err")); });
    $("dashExportBtn").addEventListener("click", exportDashReport);
    $("dashCfgBtn").addEventListener("click", () => openAppWindow("winConfigs"));
    const res = await loadOverview();
    paintDash(res);
  };

  const BAR_LABELS = { "VLESS": "VLESS", "VMess": "VMess", "Trojan": "Trojan", "Shadowsocks": "SS",
    "WireGuard": "WG", "Hysteria2/TUIC/AnyTLS": "HY2/TQ", "SOCKS/HTTP/Naive": "PROXY", "MTProto/SSH": "TG/SSH" };

  function paintDash(res) {
    if (!res) res = S.lastOverview;
    if (!res) return;
    const c = res.counts, sys = res.system, xs = res.xray, ks = res.keepalive;
    $("dashHeadline").textContent = "SERVER: " + sys.hostname + " | XRAY: " +
      (xs.running ? "RUNNING" : (xs.installed ? "STOPPED" : "PANEL-ONLY")) + " | MODE: " + (res.keepalive.running ? "KEEP-ALIVE ON" : "NORMAL");
    $("dashStats").innerHTML = [
      ["Locations", c.locationsEnabled + " / " + c.locations, ""],
      ["Inbounds", c.inboundsEnabled + " / " + c.inbounds, ""],
      ["Live Configs", c.configs, ""],
      ["Clients", c.clientsEnabled + " / " + c.clients, ""],
      ["CPU Load", sys.cpu + "%", ""],
      ["Memory", sys.mem.percent + "%", ""],
      ["Traffic", fmtBytes(c.traffic), "small"],
      ["Uptime", fmtUptime(sys.uptime), "small"],
    ].map(s => '<div class="w1-stat-card"><div class="w1-stat-val ' + s[2] + '">' + esc(String(s[1])) + "</div><div class=\"w1-stat-lbl\">" + s[0] + "</div></div>").join("");

    const bars = res.byProtocol || [];
    const max = Math.max(1, ...bars.map(b => b.value));
    $("dashBars").innerHTML = bars.map(b =>
      '<div class="ega-bar" style="height:' + Math.max(3, Math.round(100 * b.value / max)) + '%" data-lbl="' +
      esc(BAR_LABELS[b.label] || b.label) + '" data-val="' + b.value + '" title="' + esc(b.label + ": " + b.value + " configs") + '"></div>'
    ).join("");

    const hist = S.cpuHistory.length ? S.cpuHistory : [0];
    const n = hist.length;
    $("cpuPoly").setAttribute("points", hist.map((v, i) => {
      const x = n === 1 ? 0 : (i * 200 / (n - 1));
      return x.toFixed(1) + "," + (100 - Math.max(0, Math.min(100, v))).toFixed(1);
    }).join(" "));

    $("dashSvc").innerHTML =
      '<div class="k">Xray-core</div><div class="v"><span class="sp-light ' + (xs.running ? "on" : xs.installed ? "warn" : "idle") + '"></span>' +
        (xs.running ? "RUNNING (pid " + xs.pid + ") · " + xs.mode : (xs.installed ? "STOPPED · binary " + esc(xs.binary) : "NOT INSTALLED · panel-only mode — run install.sh to add Xray-core")) + "</div>" +
      '<div class="k">Xray API</div><div class="v">127.0.0.1:' + xs.apiPort + " · config " + esc(xs.configPath) + "</div>" +
      '<div class="k">Keep-Alive (InstaBox)</div><div class="v"><span class="sp-light ' + (ks.running ? "on" : ks.enabled ? "warn" : "idle") + '"></span>' +
        (ks.running ? "RUNNING · box " + esc(ks.boxName) + " · every " + ks.interval + "s" : "stopped" + (ks.boxName ? " · box " + esc(ks.boxName) : "")) + "</div>" +
      '<div class="k">CPU / Load</div><div class="v">' + sys.cpuCount + " cores · load " + esc((sys.load || []).join(" / ")) + " · Python " + esc(sys.python) + "</div>" +
      '<div class="k">Memory</div><div class="v">' + fmtBytes(sys.mem.used) + " / " + fmtBytes(sys.mem.total) + " (" + sys.mem.percent + "%)</div>" +
      '<div class="k">Disk (data)</div><div class="v">' + fmtBytes(sys.disk.used) + " / " + fmtBytes(sys.disk.total) + " (" + sys.disk.percent + "%)</div>" +
      '<div class="k">Addresses</div><div class="v">' + esc((sys.ips || []).join(", ") || "—") + " · panel port " + sys.panelPort + "</div>" +
      '<div class="k">Platform</div><div class="v">' + esc(sys.platform) + "</div>";

    $("dashLogBody").innerHTML = (res.events || []).map(ev =>
      "<tr><td>" + fmtClock(ev.ts) + "</td><td>" + esc(ev.source) + "</td><td>" + esc(ev.message) + "</td></tr>"
    ).join("") || '<tr><td colspan="3">No events yet.</td></tr>';
  }

  function exportDashReport() {
    const r = S.lastOverview;
    if (!r) return;
    const c = r.counts, sys = r.system;
    const text = [
      "SERVERPANEL 1.01 — SYSTEM REPORT",
      "Date: " + new Date().toLocaleString(),
      "Host: " + sys.hostname + " | " + sys.platform,
      "",
      "Locations: " + c.locations + " (" + c.locationsEnabled + " enabled)",
      "Inbounds: " + c.inbounds + " (" + c.inboundsEnabled + " enabled, " + c.xrayInbounds + " Xray)",
      "Clients: " + c.clients + " (" + c.clientsEnabled + " enabled)",
      "Live configs: " + c.configs + " | Templates: " + c.templates + " | Protocols: " + c.protocols,
      "Traffic: " + fmtBytes(c.traffic),
      "Xray: " + (r.xray.running ? "RUNNING pid " + r.xray.pid : (r.xray.installed ? "STOPPED" : "NOT INSTALLED")),
      "Keep-alive: " + (r.keepalive.running ? "RUNNING box " + r.keepalive.boxName : "stopped"),
      "",
      "Configs by protocol family:",
    ].concat((r.byProtocol || []).map(b => "  " + b.label + ": " + b.value)).concat([
      "", "Recent events:",
    ]).concat((r.events || []).map(e => "  [" + fmtClock(e.ts) + "] " + e.source + ": " + e.message)).join("\n");
    openNotepad("Notepad - REPORT.TXT", text);
  }

  /* ============================================================
     8. INBOUNDS
  ============================================================ */
  const PROTOCOLS = ["vless", "vmess", "trojan", "shadowsocks", "wireguard", "socks", "http", "hysteria2", "tuic", "anytls", "naive", "mtproto", "ssh"];

  function selectedInbound() { return S.inbounds.find(i => i.id === S.selInb) || null; }
  function selectedClient() { return S.clients.find(c => c.id === S.selCl) || null; }
  function selectedLocation() { return S.locations.find(l => l.id === S.selLoc) || null; }
  function locOptions(selected, includeAll) {
    return (includeAll ? '<option value="">All locations</option>' : "") +
      S.locations.map(l => '<option value="' + l.id + '"' + (l.id === selected ? " selected" : "") + ">" + l.flag + " " + esc(l.name) + "</option>").join("");
  }

  OPENERS.winInbounds = async function () {
    await Promise.all([loadTemplates(), loadLocationsMini()]);
    $("bodyInbounds").innerHTML =
      '<div class="sp-toolbar">' +
        '<button class="w1-btn mini primary" onclick="SP.inbNew()" type="button">New...</button>' +
        '<button class="w1-btn mini" onclick="SP.inbEditSel()" type="button">Edit...</button>' +
        '<button class="w1-btn mini" onclick="SP.inbDelSel()" type="button">Delete</button>' +
        '<button class="w1-btn mini" onclick="SP.inbToggleSel()" type="button">Toggle</button>' +
        '<button class="w1-btn mini" onclick="SP.inbShowLink()" type="button">Link...</button>' +
        '<span class="sp-grow"></span>' +
        '<label>Location</label><select class="w1-select" id="inbLocFilter" onchange="SP.inbFilter()">' + locOptions(S.filter.inbLoc, true) + "</select>" +
        '<label>Protocol</label><select class="w1-select" id="inbProtoFilter" onchange="SP.inbFilter()"><option value="">All protocols</option>' +
          PROTOCOLS.map(p => '<option value="' + p + '"' + (S.filter.inbProto === p ? " selected" : "") + ">" + p + "</option>").join("") + "</select>" +
        '<input class="w1-input" id="inbSearch" placeholder="Search remark/port..." style="width:150px" value="' + esc(S.filter.inbQ) + '" oninput="SP.inbFilter()">' +
        '<button class="w1-btn mini" onclick="SP.loadInbounds()" type="button">Refresh</button>' +
      "</div>" +
      '<div class="sp-table-wrap" id="inbTableWrap" style="height:calc(100% - 44px)"></div>';
    await loadInbounds();
  };

  async function loadInbounds() {
    const qs = new URLSearchParams();
    if (S.filter.inbLoc) qs.set("locationId", S.filter.inbLoc);
    if (S.filter.inbProto) qs.set("protocol", S.filter.inbProto);
    if (S.filter.inbQ) qs.set("q", S.filter.inbQ);
    const res = await api("GET", "/api/inbounds?" + qs.toString());
    S.inbounds = res.inbounds || [];
    S.inbTotal = res.total || S.inbounds.length;
    paintInbounds(S.inbTotal);
  }

  function paintInbounds(total) {
    const wrap = $("inbTableWrap");
    if (!wrap) return;
    if (!S.inbounds.length) {
      wrap.innerHTML = '<div class="sp-center">No inbounds match this filter.<br>Create one with New... or generate defaults.</div>';
      return;
    }
    wrap.innerHTML = '<table class="w1-table"><thead><tr>' +
      "<th>Port</th><th>Flag</th><th>Location</th><th>Protocol</th><th>Transport</th><th>Security</th><th>Core</th><th>Remark</th><th>Clients</th><th>State</th><th>Src</th>" +
      "</tr></thead><tbody>" +
      S.inbounds.map(i =>
        '<tr data-iid="' + i.id + '" class="' + (i.id === S.selInb ? "selected" : "") + '" onclick="SP.inbSelect(\'' + i.id + '\')" ondblclick="SP.inbEditSel()">' +
        "<td>" + i.port + "</td><td>" + i.flag + "</td><td>" + esc(i.locationName) + "</td>" +
        "<td><b>" + esc(i.protocol) + "</b></td><td>" + esc(i.transport) + "</td><td>" + esc(i.security) + "</td>" +
        "<td>" + (i.core === "xray" ? "Xray" : '<span class="w1-badge ext">external</span>') + "</td>" +
        '<td title="' + esc(i.remark) + '">' + esc(i.remark) + "</td>" +
        "<td>" + i.clientsEnabled + " / " + i.clientCount + "</td>" +
        '<td><span class="w1-badge ' + (i.enabled ? "active" : "disabled") + '">' + (i.enabled ? "on" : "off") + "</span></td>" +
        "<td>" + (i.auto ? "auto" : "manual") + "</td></tr>"
      ).join("") + "</tbody></table>";
    const status = document.createElement("div");
    status.style.cssText = "padding:3px 8px;border-top:1px solid #000;background:#aaaaaa;font-size:11px;font-weight:bold";
    status.textContent = "Showing " + S.inbounds.length + " of " + (total || S.inbTotal || S.inbounds.length) + " inbounds · auto defaults: " + S.inbounds.filter(i => i.auto).length;
    wrap.appendChild(status);
  }

  function openInboundModal(inb) {
    if (!S.templatesLoaded) { loadTemplates().then(() => openInboundModal(inb)); return; }
    const isEdit = !!inb;
    const tpl = isEdit ? S.templateById[inb.templateId] : S.templates[0];
    const locId = isEdit ? inb.locationId : (S.settings && S.settings.defaultLocation) || (S.locations[0] && S.locations[0].id) || "";
    const tplOptions = S.templates.map(t => '<option value="' + t.id + '"' + (isEdit && inb.templateId === t.id ? " selected" : "") + ">" +
      esc(t.name) + " [" + (t.core === "xray" ? "Xray" : "external") + "]" + (t.multiUser ? " ★multi-user" : "") + "</option>").join("");
    const body =
      '<div class="sp-form-row"><label>Template</label><select class="w1-select" id="fTpl"' + (isEdit ? " disabled" : "") + ">" + tplOptions + "</select></div>" +
      '<div class="sp-form-row"><label>Location</label><select class="w1-select" id="fLoc">' + locOptions(locId, false) + "</select></div>" +
      '<div class="sp-form-row"><label>Port</label><input class="w1-input" id="fPort" type="number" min="1" max="65535" value="' + (isEdit ? inb.port : "") + '" placeholder="auto (21000+)"></div>' +
      '<div class="sp-form-row"><label>Remark</label><input class="w1-input" id="fRemark" value="' + esc(isEdit ? inb.remark : "") + '" placeholder="auto: flag + location | template"></div>' +
      (isEdit ? "" : '<div class="sp-form-row"><label>Client email</label><input class="w1-input" id="fEmail" placeholder="auto: default@code-template"></div>') +
      '<div class="sp-form-row"><label>Enabled</label><label class="w1-check"><input type="checkbox" id="fEnabled"' + (!isEdit || inb.enabled ? " checked" : "") + "> Active</label>" +
        '<span class="sp-hint">' + (tpl && tpl.core === "external" ? "External daemon: panel still generates links, sub and server config snippet." : "Written into the Xray config and served by Xray-core.") + "</span></div>" +
      '<div class="sp-form-section">Stream settings (optional overrides)</div>' +
      '<div class="sp-form-row"><label>SNI / serverName</label><input class="w1-input" id="fSni" value="' + esc(isEdit ? inb.serverName : "") + '" placeholder="auto (Reality dest / panel host)"></div>' +
      '<div class="sp-form-row"><label>Path</label><input class="w1-input" id="fPath" value="' + esc(isEdit ? inb.path : "") + '" placeholder="auto (ws / xhttp / httpupgrade)"></div>' +
      '<div class="sp-form-row"><label>Host header</label><input class="w1-input" id="fHost" value="' + esc(isEdit ? inb.hostHeader : "") + '" placeholder="optional"></div>' +
      '<div class="sp-form-row"><label>gRPC serviceName</label><input class="w1-input" id="fSvc" value="' + esc(isEdit ? inb.serviceName : "") + '" placeholder="auto"></div>' +
      '<div class="sp-form-row"><label>XHTTP mode</label><input class="w1-input" id="fMode" value="' + esc(isEdit ? inb.mode : "") + '" placeholder="auto / packet-up / stream-up"></div>' +
      '<div class="sp-form-row"><label>Reality dest</label><input class="w1-input" id="fDest" value="' + esc(isEdit ? inb.dest : "") + '" placeholder="www.cloudflare.com:443"></div>' +
      '<div class="sp-form-row"><label>ALPN</label><input class="w1-input" id="fAlpn" value="' + esc(isEdit ? inb.alpn : "") + '" placeholder="h2,http/1.1"></div>' +
      '<div class="sp-form-row"><label>Fingerprint</label><input class="w1-input" id="fFp" value="' + esc(isEdit ? (inb.fingerprint || "chrome") : "chrome") + '"></div>' +
      '<div class="sp-form-row"><label>Hysteria2 obfs</label><select class="w1-select" id="fObfs"><option value="">none</option><option value="salamander"' + (isEdit && inb.obfs === "salamander" ? " selected" : "") + ">salamander</option></select></div>" +
      '<div class="sp-form-row"><label>Obfs password</label><input class="w1-input" id="fObfsPw" value="' + esc(isEdit ? inb.obfsPassword : "") + '"></div>';
    openModal(isEdit ? "Edit Inbound" : "Create New Inbound", body, [
      { label: isEdit ? "Save" : "Create", def: true, primary: true, fn: async () => {
        const payload = {
          locationId: $("fLoc").value,
          remark: $("fRemark").value.trim(),
          port: $("fPort").value ? Number($("fPort").value) : 0,
          enabled: $("fEnabled").checked,
          serverName: $("fSni").value.trim(), path: $("fPath").value.trim(),
          hostHeader: $("fHost").value.trim(), serviceName: $("fSvc").value.trim(),
          mode: $("fMode").value.trim(), dest: $("fDest").value.trim(),
          alpn: $("fAlpn").value.trim(), fingerprint: $("fFp").value.trim(),
          obfs: $("fObfs").value, obfsPassword: $("fObfsPw").value.trim(),
        };
        if (isEdit) {
          await api("PUT", "/api/inbounds/" + inb.id, payload);
          toast("Inbound updated", "ok");
        } else {
          payload.templateId = $("fTpl").value;
          payload.email = $("fEmail").value.trim();
          const res = await api("POST", "/api/inbounds", payload);
          S.selInb = res.inbound.id;
          toast("Inbound created on port " + res.inbound.port, "ok");
        }
        beep(900, 0.04);
        await loadInbounds();
        loadLocationsMini().catch(() => {});
      }},
      { label: "Cancel", fn: () => {} },
    ], true);
  }

  function deleteSelectedInbound() {
    const inb = selectedInbound();
    if (!inb) { showAlert("Inbounds", "Select an inbound row first."); return; }
    confirmBox("Confirm Delete", "Delete inbound " + inb.remark + " (port " + inb.port + ")?\nIts clients and links will be removed.", async () => {
      await api("DELETE", "/api/inbounds/" + inb.id);
      S.selInb = null;
      toast("Inbound deleted", "ok");
      await loadInbounds();
    });
  }
  function toggleSelectedInbound() {
    const inb = selectedInbound();
    if (!inb) { showAlert("Inbounds", "Select an inbound row first."); return; }
    api("POST", "/api/inbounds/" + inb.id + "/toggle", {}).then(() => loadInbounds()).catch(e => toast(e.message, "err"));
  }
  async function showInboundLink() {
    const inb = selectedInbound();
    if (!inb) { showAlert("Inbounds", "Select an inbound row first."); return; }
    const res = await api("GET", "/api/inbounds/" + inb.id + "/link");
    showConfigViewer(res.config);
  }

  /* ============================================================
     9. CLIENTS
  ============================================================ */
  OPENERS.winClients = async function () {
    await loadLocationsMini();
    $("bodyClients").innerHTML =
      '<div class="sp-toolbar">' +
        '<button class="w1-btn mini primary" onclick="SP.clNew()" type="button">New...</button>' +
        '<button class="w1-btn mini" onclick="SP.clEditSel()" type="button">Edit...</button>' +
        '<button class="w1-btn mini" onclick="SP.clDelSel()" type="button">Delete</button>' +
        '<button class="w1-btn mini" onclick="SP.clToggleSel()" type="button">Toggle</button>' +
        '<button class="w1-btn mini" onclick="SP.clResetSel()" type="button">Reset Traffic</button>' +
        '<button class="w1-btn mini" onclick="SP.clCopyLink()" type="button">Copy Link</button>' +
        '<button class="w1-btn mini" onclick="SP.clCopySub()" type="button">Copy Sub</button>' +
        '<span class="sp-grow"></span>' +
        '<label>Location</label><select class="w1-select" id="clLocFilter" onchange="SP.clFilter()">' + locOptions(S.filter.clLoc, true) + "</select>" +
        '<input class="w1-input" id="clSearch" placeholder="Search email/protocol..." style="width:160px" value="' + esc(S.filter.clQ) + '" oninput="SP.clFilter()">' +
        '<button class="w1-btn mini" onclick="SP.loadClients()" type="button">Refresh</button>' +
      "</div>" +
      '<div class="sp-table-wrap" id="clTableWrap" style="height:calc(100% - 44px)"></div>';
    await loadClients();
  };

  async function loadClients() {
    const qs = new URLSearchParams();
    if (S.filter.clLoc) qs.set("locationId", S.filter.clLoc);
    if (S.filter.clQ) qs.set("q", S.filter.clQ);
    const res = await api("GET", "/api/clients?" + qs.toString());
    S.clients = res.clients || [];
    paintClients(res.total);
  }

  function paintClients(total) {
    const wrap = $("clTableWrap");
    if (!wrap) return;
    if (!S.clients.length) {
      wrap.innerHTML = '<div class="sp-center">No clients found.</div>';
      return;
    }
    wrap.innerHTML = '<table class="w1-table"><thead><tr>' +
      "<th>Email</th><th>Inbound</th><th>Protocol</th><th>Port</th><th>Location</th><th>Usage</th><th>Quota</th><th>Expiry</th><th>State</th>" +
      "</tr></thead><tbody>" +
      S.clients.map(c =>
        '<tr data-cid="' + c.id + '" class="' + (c.id === S.selCl ? "selected" : "") + '" onclick="SP.clSelect(\'' + c.id + '\')" ondblclick="SP.clEditSel()">' +
        '<td title="' + esc(c.email) + '">' + esc(c.email) + "</td>" +
        "<td>" + c.flag + " " + esc(c.template) + "</td>" +
        "<td>" + esc(c.protocol) + "</td><td>" + c.port + "</td><td>" + esc(c.code) + "</td>" +
        "<td>" + fmtBytes((c.up || 0) + (c.down || 0)) + "</td>" +
        "<td>" + (c.totalGB ? c.totalGB + " GB" : "unlimited") + "</td>" +
        "<td>" + (c.expiryTime ? fmtTime(c.expiryTime) : "never") + "</td>" +
        '<td><span class="w1-badge ' + (c.enabled && c.inboundEnabled ? "active" : "disabled") + '">' +
          (c.enabled && c.inboundEnabled ? "on" : (c.enabled ? "inbound off" : "off")) + "</span></td></tr>"
      ).join("") + "</tbody></table>";
    const status = document.createElement("div");
    status.style.cssText = "padding:3px 8px;border-top:1px solid #000;background:#aaaaaa;font-size:11px;font-weight:bold";
    status.textContent = "Showing " + S.clients.length + " of " + (total || S.clients.length) + " clients";
    wrap.appendChild(status);
  }

  function openClientModal(cl) {
    const isEdit = !!cl;
    if (!isEdit) {
      const multi = S.inbounds.filter(i => i.enabled && i.multiUser);
      if (!multi.length) {
        showAlert("New Client", "No enabled multi-user inbound is loaded.\nOpen Inbounds first, then create a VLESS / VMess / Trojan / WireGuard inbound.");
        return;
      }
      const opts = multi.map(i => '<option value="' + i.id + '">' + i.flag + " " + esc(i.template) + " · port " + i.port + " · " + esc(i.code) + "</option>").join("");
      const body =
        '<div class="sp-form-row"><label>Inbound</label><select class="w1-select" id="fcInb">' + opts + "</select></div>" +
        '<div class="sp-form-row"><label>Email</label><input class="w1-input" id="fcEmail" placeholder="auto: code-template-N@panel"></div>' +
        '<div class="sp-form-row"><label>Traffic quota (GB)</label><input class="w1-input" id="fcQuota" type="number" min="0" value="0" placeholder="0 = unlimited"></div>' +
        '<div class="sp-form-row"><label>Expiry date</label><input class="w1-input" id="fcExpiry" type="date"></div>' +
        '<div class="sp-form-row"><label>Device limit</label><input class="w1-input" id="fcLimit" type="number" min="0" value="0" placeholder="0 = unlimited"></div>' +
        '<div class="sp-note">The new client gets its own UUID / password / subId. Its link and subscription URL are ready immediately.</div>';
      openModal("Create New Client", body, [
        { label: "Create", def: true, primary: true, fn: async () => {
          const iid = $("fcInb").value;
          const payload = {
            email: $("fcEmail").value.trim(),
            totalGB: Number($("fcQuota").value || 0),
            limitIp: Number($("fcLimit").value || 0),
          };
          if ($("fcExpiry").value) payload.expiryTime = new Date($("fcExpiry").value + "T23:59:59").getTime();
          const res = await api("POST", "/api/inbounds/" + iid + "/clients", payload);
          toast("Client " + res.email + " created", "ok");
          beep(900, 0.04);
          await loadClients();
          loadInbounds().catch(() => {});
        }},
        { label: "Cancel", fn: () => {} },
      ], true);
      return;
    }
    const exp = cl.expiryTime ? new Date(cl.expiryTime).toISOString().slice(0, 10) : "";
    const body =
      '<div class="sp-form-row"><label>Inbound</label><input class="w1-input" value="' + cl.flag + " " + esc(cl.template) + " · port " + cl.port + '" disabled></div>' +
      '<div class="sp-form-row"><label>Email</label><input class="w1-input" id="fcEmail" value="' + esc(cl.email) + '"></div>' +
      '<div class="sp-form-row"><label>Traffic quota (GB)</label><input class="w1-input" id="fcQuota" type="number" min="0" value="' + (cl.totalGB || 0) + '"></div>' +
      '<div class="sp-form-row"><label>Expiry date</label><input class="w1-input" id="fcExpiry" type="date" value="' + exp + '"></div>' +
      '<div class="sp-form-row"><label>Device limit</label><input class="w1-input" id="fcLimit" type="number" min="0" value="' + (cl.limitIp || 0) + '"></div>' +
      '<div class="sp-form-row"><label>Enabled</label><label class="w1-check"><input type="checkbox" id="fcEnabled"' + (cl.enabled ? " checked" : "") + "> Active</label></div>" +
      '<div class="sp-note">Subscription URL:<br><span class="sp-mono sp-link">' + esc(cl.subUrl) + "</span></div>";
    openModal("Edit Client", body, [
      { label: "Save", def: true, primary: true, fn: async () => {
        const payload = {
          email: $("fcEmail").value.trim(),
          totalGB: Number($("fcQuota").value || 0),
          limitIp: Number($("fcLimit").value || 0),
          enabled: $("fcEnabled").checked,
          expiryTime: $("fcExpiry").value ? new Date($("fcExpiry").value + "T23:59:59").getTime() : 0,
        };
        await api("PUT", "/api/inbounds/" + cl.inboundId + "/clients/" + cl.id, payload);
        toast("Client updated", "ok");
        await loadClients();
        loadInbounds().catch(() => {});
      }},
      { label: "Cancel", fn: () => {} },
    ], true);
  }

  function deleteSelectedClient() {
    const cl = selectedClient();
    if (!cl) { showAlert("Clients", "Select a client row first."); return; }
    if (!cl.multiUser) { showAlert("Clients", "This protocol is single-user. Delete the whole inbound from Inbounds instead."); return; }
    confirmBox("Confirm Delete", "Delete client " + cl.email + "?\nIts link and subscription stop working immediately.", async () => {
      try {
        await api("DELETE", "/api/inbounds/" + cl.inboundId + "/clients/" + cl.id);
        S.selCl = null;
        toast("Client deleted", "ok");
        await loadClients();
        loadInbounds().catch(() => {});
      } catch (e) { toast(e.message, "err"); }
    });
  }
  function clientAction(action) {
    const cl = selectedClient();
    if (!cl) { showAlert("Clients", "Select a client row first."); return; }
    api("POST", "/api/inbounds/" + cl.inboundId + "/clients/" + cl.id + "/" + action, {})
      .then(() => { toast(action === "reset" ? "Traffic counters reset" : "Client toggled", "ok"); loadClients(); })
      .catch(e => toast(e.message, "err"));
  }

  /* ============================================================
     10. CONFIGS & SUBSCRIPTIONS
  ============================================================ */
  OPENERS.winConfigs = async function () {
    await loadLocationsMini();
    const tab = S.cfgTab;
    $("bodyConfigs").innerHTML =
      '<div class="sp-tabs">' +
        '<button class="sp-tab' + (tab === "links" ? " active" : "") + '" onclick="SP.cfgSetTab(\'links\')" type="button">Links &amp; Configs</button>' +
        '<button class="sp-tab' + (tab === "subs" ? " active" : "") + '" onclick="SP.cfgSetTab(\'subs\')" type="button">Subscriptions</button>' +
      "</div>" +
      '<div id="cfgLinksPane" class="' + (tab === "links" ? "" : "hidden") + '">' +
        '<div class="sp-toolbar">' +
          '<button class="w1-btn mini primary" onclick="SP.cfgGenerate()" type="button">Generate Defaults</button>' +
          '<label>Export</label><select class="w1-select" id="cfgExportFmt"><option value="base64">Base64 URI list</option><option value="clash">Clash / Mihomo YAML</option><option value="singbox">Sing-box JSON</option></select>' +
          '<button class="w1-btn mini" onclick="SP.cfgExport()" type="button">Download</button>' +
          '<span class="sp-grow"></span>' +
          '<label>Location</label><select class="w1-select" id="cfgLocFilter" onchange="SP.cfgFilter()">' + locOptions(S.filter.cfgLoc, true) + "</select>" +
          '<label>Protocol</label><select class="w1-select" id="cfgProtoFilter" onchange="SP.cfgFilter()"><option value="">All</option>' +
            PROTOCOLS.map(p => '<option value="' + p + '"' + (S.filter.cfgProto === p ? " selected" : "") + ">" + p + "</option>").join("") + "</select>" +
          '<input class="w1-input" id="cfgSearch" placeholder="Search..." style="width:130px" value="' + esc(S.filter.cfgQ) + '" oninput="SP.cfgFilter()">' +
          '<button class="w1-btn mini" onclick="SP.loadConfigs()" type="button">Refresh</button>' +
        "</div>" +
        '<div id="cfgInfo"></div>' +
        '<div class="sp-table-wrap" id="cfgTableWrap" style="height:calc(100% - 112px)"></div>' +
      "</div>" +
      '<div id="cfgSubsPane" class="' + (tab === "subs" ? "" : "hidden") + '"><div id="cfgSubsBody"></div></div>';
    await loadConfigs();
  };

  async function loadConfigs() {
    const qs = new URLSearchParams();
    if (S.filter.cfgLoc) qs.set("locationId", S.filter.cfgLoc);
    if (S.filter.cfgProto) qs.set("protocol", S.filter.cfgProto);
    if (S.filter.cfgQ) qs.set("q", S.filter.cfgQ);
    const res = await api("GET", "/api/configs?" + qs.toString());
    S.configs = res.configs || [];
    S.cfgMeta = res;
    paintConfigs();
    paintSubs();
  }

  function paintConfigs() {
    const wrap = $("cfgTableWrap");
    if (!wrap) return;
    const info = $("cfgInfo");
    if (info) {
      info.innerHTML = '<div class="sp-note">Auto default configs: <b>' + (S.cfgMeta.defaultsEnabled || 0) + " / " + (S.cfgMeta.expectedDefaults || 0) +
        "</b> · showing <b>" + S.configs.length + "</b> links · double-click a row to open the full link, subscription URLs and server config.</div>";
    }
    if (!S.configs.length) {
      wrap.innerHTML = '<div class="sp-center">No configs. Press Generate Defaults to create every template for every enabled location.</div>';
      return;
    }
    wrap.innerHTML = '<table class="w1-table"><thead><tr>' +
      "<th>#</th><th>Flag</th><th>Location</th><th>Config Type</th><th>Protocol</th><th>Port</th><th>Remark</th><th>Format</th><th>State</th><th>Copy</th><th>Sub</th>" +
      "</tr></thead><tbody>" +
      S.configs.map((c, idx) =>
        '<tr data-key="' + c.inboundId + ":" + c.clientId + '" onclick="SP.cfgSelect(this)" ondblclick="SP.cfgView(\'' + c.inboundId + "','" + c.clientId + '\')">' +
        "<td>" + (idx + 1) + "</td><td>" + c.flag + "</td><td>" + esc(c.locationName) + "</td>" +
        "<td>" + esc(c.template) + (c.core === "external" ? ' <span class="w1-badge ext">ext</span>' : "") + "</td>" +
        "<td>" + esc(c.protocol) + "</td><td>" + c.port + "</td>" +
        '<td title="' + esc(c.remark) + '">' + esc(c.remark) + "</td>" +
        "<td>" + (c.format === "wg-conf" ? "wireguard conf" : "URI") + "</td>" +
        '<td><span class="w1-badge ' + (c.enabled ? "active" : "disabled") + '">' + (c.enabled ? "on" : "off") + "</span></td>" +
        '<td><button class="w1-btn mini" onclick="event.stopPropagation();SP.cfgCopy(\'' + c.inboundId + "','" + c.clientId + '\')" type="button">Copy</button></td>' +
        '<td><button class="w1-btn mini" onclick="event.stopPropagation();SP.cfgCopySub(\'' + c.inboundId + "','" + c.clientId + '\')" type="button">Sub</button></td></tr>'
      ).join("") + "</tbody></table>";
  }

  function paintSubs() {
    const el = $("cfgSubsBody");
    if (!el || !S.cfgMeta) return;
    const base = S.cfgMeta.subBase;
    const allSub = S.cfgMeta.allSubUrl;
    el.innerHTML =
      '<div class="w1-box"><div class="w1-box-title">Panel-wide subscription (every config)</div>' +
      '<div class="sp-kv">' +
        '<div class="k">Base64 URI list</div><div class="v sp-mono sp-link">' + esc(allSub + "?format=base64") + '</div>' +
        '<div class="k">Clash / Mihomo YAML</div><div class="v sp-mono sp-link">' + esc(allSub + "?format=clash") + '</div>' +
        '<div class="k">Sing-box JSON</div><div class="v sp-mono sp-link">' + esc(allSub + "?format=singbox") + "</div>" +
      "</div>" +
      '<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">' +
        '<button class="w1-btn mini" onclick="SP.copyText(S.cfgMeta.allSubUrl+\'?format=base64\')" type="button">Copy Base64</button>' +
        '<button class="w1-btn mini" onclick="SP.copyText(S.cfgMeta.allSubUrl+\'?format=clash\')" type="button">Copy Clash</button>' +
        '<button class="w1-btn mini" onclick="SP.copyText(S.cfgMeta.allSubUrl+\'?format=singbox\')" type="button">Copy Sing-box</button>' +
        '<button class="w1-btn mini" onclick="SP.cfgExport()" type="button">Download...</button>' +
      "</div></div>" +
      '<div class="w1-box"><div class="w1-box-title">Per-client subscriptions</div>' +
      '<div class="sp-note">Every client (in the Clients window) has its own secret subscription URL: <b>' + esc(base) + "/sub/&lt;subId&gt;</b>.<br>" +
      "Append <b>?format=base64</b> (v2rayNG, Hiddify, Streisand, V2Box), <b>?format=clash</b> (Clash / Mihomo / FlClash) or <b>?format=singbox</b> (sing-box / Karing / NekoBox).<br>" +
      "In the Clients window select a client and use <b>Copy Sub</b> — or right-click style: open Edit to see its sub URL.</div>" +
      '<table class="w1-table"><thead><tr><th>Format</th><th>Best for</th><th>Content</th></tr></thead><tbody>' +
      "<tr><td>base64</td><td>v2rayNG, Hiddify, V2Box, Streisand</td><td>All share links, Base64 encoded, one per line</td></tr>" +
      "<tr><td>clash</td><td>Clash Meta, Mihomo, FlClash, Stash</td><td>Full YAML with proxies, PROXY group and MATCH rule</td></tr>" +
      "<tr><td>singbox</td><td>sing-box, Karing, NekoBox</td><td>Outbounds JSON with selector and route.final</td></tr>" +
      "</tbody></table></div>" +
      '<div class="w1-box"><div class="w1-box-title">Location endpoints</div>' +
      '<div class="sp-note">Client links use each location\'s <b>endpoint</b> host when set, otherwise the panel host (' + esc((S.settings && S.settings.host) || "auto — current browser host") +
      "). Change them in the Locations window if you point DNS or CDN records per location.</div></div>";
  }

  function showConfigViewer(entry) {
    if (!entry) return;
    const isWg = entry.format === "wg-conf";
    let body =
      '<div class="sp-form-row"><label>Remark</label><input class="w1-input" value="' + esc(entry.remark) + '" readonly></div>' +
      '<div class="sp-form-row"><label>Type</label><input class="w1-input" value="' + esc(entry.template + " · " + entry.core + " · port " + entry.port) + '" readonly></div>' +
      '<div class="sp-form-section">' + (isWg ? "WireGuard client config (copy into wg-quick / WireGuard app)" : "Share link") + "</div>" +
      '<textarea class="w1-textarea sp-mono" id="cfgViewText" rows="' + (isWg ? 9 : 3) + '" readonly>' + esc(entry.link) + "</textarea>" +
      '<div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">' +
        '<button class="w1-btn mini primary" onclick="SP.copyText(document.getElementById(\'cfgViewText\').value)" type="button">Copy ' + (isWg ? "Config" : "Link") + "</button>" +
        '<button class="w1-btn mini" onclick="SP.cfgDownloadCurrent()" type="button">Save to File</button>' +
      "</div>" +
      '<div class="sp-form-section">Subscription URLs (this client)</div>' +
      '<div class="sp-kv">' +
        '<div class="k">Base64</div><div class="v sp-mono sp-link">' + esc(entry.subUrl || "") + "</div>" +
        '<div class="k">Clash YAML</div><div class="v sp-mono sp-link">' + esc(entry.clashUrl || "") + "</div>" +
        '<div class="k">Sing-box JSON</div><div class="v sp-mono sp-link">' + esc(entry.singboxUrl || "") + "</div>" +
      "</div>" +
      '<div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">' +
        '<button class="w1-btn mini" onclick="SP.copyText(S.cfgView.subUrl)" type="button">Copy Sub (Base64)</button>' +
        '<button class="w1-btn mini" onclick="SP.copyText(S.cfgView.clashUrl)" type="button">Copy Sub (Clash)</button>' +
        '<button class="w1-btn mini" onclick="SP.copyText(S.cfgView.singboxUrl)" type="button">Copy Sub (Sing-box)</button>' +
      "</div>";
    if (entry.serverConfig && entry.serverConfig.text) {
      body += '<div class="sp-form-section">Server-side snippet — ' + esc(entry.serverConfig.file) + " (external daemon)</div>" +
        '<textarea class="w1-textarea sp-mono" id="cfgServerSnippet" rows="8" readonly>' + esc(entry.serverConfig.text) + "</textarea>" +
        '<button class="w1-btn mini" style="margin-top:6px" onclick="SP.copyText(document.getElementById(\'cfgServerSnippet\').value)" type="button">Copy Server Snippet</button>';
    } else if (entry.core === "xray") {
      body += '<div class="sp-note" style="margin-top:8px">Served directly by Xray-core — the inbound is written into ' + esc((S.lastOverview && S.lastOverview.xray.configPath) || "the Xray config") + ".</div>";
    }
    S.cfgView = entry;
    openModal("Config Viewer", body, [{ label: "Close", def: true, fn: () => {} }], true);
  }

  async function cfgViewByKey(inboundId, clientId) {
    try {
      const res = await api("GET", "/api/inbounds/" + inboundId + "/link?clientId=" + clientId);
      showConfigViewer(res.config);
    } catch (e) { toast(e.message, "err"); }
  }

  /* ============================================================
     11. LOCATIONS
  ============================================================ */
  OPENERS.winLocations = async function () {
    $("bodyLocations").innerHTML =
      '<div class="sp-toolbar">' +
        '<button class="w1-btn mini primary" onclick="SP.locNew()" type="button">New...</button>' +
        '<button class="w1-btn mini" onclick="SP.locEditSel()" type="button">Edit...</button>' +
        '<button class="w1-btn mini" onclick="SP.locDelSel()" type="button">Delete</button>' +
        '<button class="w1-btn mini" onclick="SP.locToggleSel()" type="button">Toggle</button>' +
        '<button class="w1-btn mini" onclick="SP.cfgGenerate()" type="button">Generate Defaults</button>' +
        '<span class="sp-grow"></span>' +
        '<button class="w1-btn mini" onclick="SP.loadLocations()" type="button">Refresh</button>' +
      "</div>" +
      '<div class="sp-note">Every enabled location automatically gets all 25 default configs (one per template). Set <b>Endpoint</b> to the IP/domain clients should connect to for this location — leave empty to use the panel host. <b>Outbound</b> routes this location\'s traffic: direct, or through a SOCKS5 / HTTP relay.</div>' +
      '<div class="sp-table-wrap" id="locTableWrap" style="height:calc(100% - 92px)"></div>';
    await loadLocations();
  };

  async function loadLocations() {
    const res = await api("GET", "/api/locations");
    S.locations = res.locations || [];
    S.catalog = res.catalog || [];
    const wrap = $("locTableWrap");
    if (!wrap) return;
    wrap.innerHTML = '<table class="w1-table"><thead><tr>' +
      "<th>Flag</th><th>Code</th><th>Name</th><th>Outbound</th><th>Relay</th><th>Endpoint</th><th>SNI</th><th>Inbounds</th><th>Configs</th><th>State</th>" +
      "</tr></thead><tbody>" +
      S.locations.map(l => {
        const ob = l.outbound || { type: "direct" };
        return '<tr data-lid="' + l.id + '" class="' + (l.id === S.selLoc ? "selected" : "") + '" onclick="SP.locSelect(\'' + l.id + '\')" ondblclick="SP.locEditSel()">' +
          "<td>" + l.flag + "</td><td><b>" + esc(l.code) + "</b></td><td>" + esc(l.name) + "</td>" +
          "<td>" + esc(ob.type) + "</td><td>" + (ob.type === "direct" ? "—" : esc((ob.address || "") + ":" + (ob.port || ""))) + "</td>" +
          "<td>" + esc(l.endpoint || "(panel host)") + "</td><td>" + esc(l.sni || "—") + "</td>" +
          "<td>" + l.inboundCount + "</td><td>" + l.configCount + "</td>" +
          '<td><span class="w1-badge ' + (l.enabled ? "active" : "disabled") + '">' + (l.enabled ? "on" : "off") + "</span></td></tr>";
      }).join("") + "</tbody></table>";
    const status = document.createElement("div");
    status.style.cssText = "padding:3px 8px;border-top:1px solid #000;background:#aaaaaa;font-size:11px;font-weight:bold";
    status.textContent = S.locations.length + " locations · " + S.locations.filter(l => l.enabled).length + " enabled · " + S.locations.reduce((a, l) => a + l.configCount, 0) + " configs";
    wrap.appendChild(status);
  }

  function openLocationModal(loc) {
    const isEdit = !!loc;
    const ob = (loc && loc.outbound) || { type: "direct", address: "", port: 0, user: "", pass: "" };
    const catOpts = '<option value="">— pick from catalog (fills fields) —</option>' +
      S.catalog.map(c => '<option value="' + esc(c.code) + '" data-name="' + esc(c.name) + '" data-flag="' + c.flag + '">' + c.flag + " " + esc(c.name) + " (" + esc(c.code) + ")</option>").join("");
    const body =
      (isEdit ? "" : '<div class="sp-form-row"><label>Country catalog</label><select class="w1-select" id="flCat">' + catOpts + "</select></div>") +
      '<div class="sp-form-row"><label>Flag</label><input class="w1-input" id="flFlag" value="' + esc(isEdit ? loc.flag : "🌐") + '" style="max-width:70px"></div>' +
      '<div class="sp-form-row"><label>Code</label><input class="w1-input" id="flCode" value="' + esc(isEdit ? loc.code : "") + '" placeholder="DE"></div>' +
      '<div class="sp-form-row"><label>Name</label><input class="w1-input" id="flName" value="' + esc(isEdit ? loc.name : "") + '" placeholder="Germany"></div>' +
      '<div class="sp-form-row"><label>Endpoint host</label><input class="w1-input" id="flEndpoint" value="' + esc(isEdit ? loc.endpoint : "") + '" placeholder="empty = panel host, or de.example.com"></div>' +
      '<div class="sp-form-row"><label>SNI override</label><input class="w1-input" id="flSni" value="' + esc(isEdit ? (loc.sni || "") : "") + '" placeholder="empty = endpoint host"></div>' +
      '<div class="sp-form-section">Outbound routing for this location</div>' +
      '<div class="sp-form-row"><label>Outbound type</label><select class="w1-select" id="flObType" onchange="SP.locObToggle()">' +
        S.outboundTypes.map(t => '<option value="' + t + '"' + (ob.type === t ? " selected" : "") + ">" + t + "</option>").join("") + "</select></div>" +
      '<div id="flRelayBox" class="' + (ob.type === "direct" ? "hidden" : "") + '">' +
        '<div class="sp-form-row"><label>Relay address</label><input class="w1-input" id="flObAddr" value="' + esc(ob.address || "") + '" placeholder="relay.example.com"></div>' +
        '<div class="sp-form-row"><label>Relay port</label><input class="w1-input" id="flObPort" type="number" value="' + (ob.port || "") + '" placeholder="1080"></div>' +
        '<div class="sp-form-row"><label>Relay user</label><input class="w1-input" id="flObUser" value="' + esc(ob.user || "") + '"></div>' +
        '<div class="sp-form-row"><label>Relay pass</label><input class="w1-input" id="flObPass" type="password" value="' + esc(ob.pass || "") + '"></div>' +
      "</div>" +
      '<div class="sp-form-row"><label>Enabled</label><label class="w1-check"><input type="checkbox" id="flEnabled"' + (!isEdit || loc.enabled ? " checked" : "") + "> Active</label></div>" +
      (isEdit ? "" : '<div class="sp-form-row"><label>Configs</label><label class="w1-check"><input type="checkbox" id="flGenerate" checked> Generate all 25 default configs for this location</label></div>');
    openModal(isEdit ? "Edit Location" : "Add Location", body, [
      { label: isEdit ? "Save" : "Add", def: true, primary: true, fn: async () => {
        const code = $("flCode").value.trim().toUpperCase();
        const name = $("flName").value.trim();
        if (!code || !name) { toast("Code and name are required", "err"); return false; }
        const otype = $("flObType").value;
        const payload = {
          code: code, name: name, flag: $("flFlag").value.trim() || "🌐",
          endpoint: $("flEndpoint").value.trim(), sni: $("flSni").value.trim(),
          enabled: $("flEnabled").checked,
          outbound: { type: otype, address: $("flObAddr").value.trim(), port: Number($("flObPort").value || 0),
            user: $("flObUser").value.trim(), pass: $("flObPass").value },
        };
        if (isEdit) {
          await api("PUT", "/api/locations/" + loc.id, payload);
          toast("Location updated", "ok");
        } else {
          payload.generate = $("flGenerate").checked;
          const res = await api("POST", "/api/locations", payload);
          S.selLoc = res.location.id;
          toast("Location added" + (res.created ? " with " + res.created + " configs" : ""), "ok");
        }
        beep(900, 0.04);
        await loadLocations();
      }},
      { label: "Cancel", fn: () => {} },
    ], true);
    if (!isEdit) {
      $("flCat").addEventListener("change", function () {
        const o = this.options[this.selectedIndex];
        if (!o || !o.value) return;
        $("flCode").value = o.value;
        $("flName").value = o.dataset.name || "";
        $("flFlag").value = o.dataset.flag || "🌐";
      });
    }
  }
  function locObToggle() {
    const box = $("flRelayBox");
    if (box) box.classList.toggle("hidden", $("flObType").value === "direct");
  }
  function deleteSelectedLocation() {
    const loc = selectedLocation();
    if (!loc) { showAlert("Locations", "Select a location row first."); return; }
    confirmBox("Confirm Delete", "Delete location " + loc.flag + " " + loc.name + "?\nAll " + loc.inboundCount + " inbounds and " + loc.configCount + " configs of this location will be removed.", async () => {
      await api("DELETE", "/api/locations/" + loc.id);
      S.selLoc = null;
      toast("Location deleted", "ok");
      await loadLocations();
    });
  }
  function toggleSelectedLocation() {
    const loc = selectedLocation();
    if (!loc) { showAlert("Locations", "Select a location row first."); return; }
    api("POST", "/api/locations/" + loc.id + "/toggle", {}).then(() => loadLocations()).catch(e => toast(e.message, "err"));
  }
  async function generateDefaults() {
    try {
      const res = await api("POST", "/api/defaults/generate", {});
      toast(res.created ? "Generated " + res.created + " default configs" : "All defaults already exist", "ok");
      beep(900, 0.04);
      if (S.cfgMeta) loadConfigs().catch(() => {});
    } catch (e) { toast(e.message, "err"); }
  }

  /* ============================================================
     12. INSTABOX KEEP-ALIVE
  ============================================================ */
  OPENERS.winKeep = async function () {
    $("bodyKeep").innerHTML =
      '<div class="sp-cols">' +
        '<div class="w1-box" style="margin:0"><div class="w1-box-title">Keep-alive agent status</div><div id="keepStatus" class="sp-kv"></div>' +
          '<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">' +
            '<button class="w1-btn mini primary" onclick="SP.keepAction(\'start\')" type="button">Start</button>' +
            '<button class="w1-btn mini" onclick="SP.keepAction(\'stop\')" type="button">Stop</button>' +
            '<button class="w1-btn mini" onclick="SP.keepAction(\'restart\')" type="button">Restart</button>' +
            '<button class="w1-btn mini" onclick="SP.refreshKeep()" type="button">Refresh</button>' +
          "</div></div>" +
        '<div class="w1-box" style="margin:0"><div class="w1-box-title">InstaBox settings</div>' +
          '<div class="sp-form-row"><label>API key</label><input class="w1-input" id="keepApiKey" type="password" autocomplete="off" placeholder="ibk_... (leave empty to keep saved key)"></div>' +
          '<div class="sp-form-row"><label>Box name</label><input class="w1-input" id="keepBoxName" placeholder="exact machine name on instabox.sh"></div>' +
          '<div class="sp-form-row"><label>Interval (sec)</label><input class="w1-input" id="keepInterval" type="number" min="10" value="60"></div>' +
          '<div style="display:flex;gap:6px;justify-content:flex-end"><button class="w1-btn mini primary" onclick="SP.saveKeepalive()" type="button">Apply &amp; Save</button></div>' +
        "</div>" +
      "</div>" +
      '<div class="sp-note">InstaBox machines pause after 30 idle minutes. <b>KEEP.EXE</b> runs a small agent every 60 seconds that executes a tiny <code>true</code> command on your box through the instabox-sdk, so the box stays awake. ' +
      "The agent is started/stopped by the panel, keeps running after logoff and restarts automatically with the panel when it was on. Log file: <code>data/keepalive.log</code></div>" +
      '<div class="w1-box" style="margin-bottom:0"><div class="w1-box-title">Agent log (live)</div><div class="sp-log" id="keepLog">Loading...</div></div>';
    await refreshKeep(true);
  };

  async function refreshKeep(fillInputs) {
    try {
      const res = await api("GET", "/api/keepalive/status");
      const s = res.status;
      if (!$("keepStatus")) return;
      $("keepStatus").innerHTML =
        '<div class="k">Agent</div><div class="v"><span class="sp-light ' + (s.running ? "on" : s.enabled ? "warn" : "off") + '"></span>' +
          (s.running ? "RUNNING · pid " + s.pid : (s.enabled ? "ENABLED but stopped" : "STOPPED")) + "</div>" +
        '<div class="k">Box name</div><div class="v">' + esc(s.boxName || "(not set)") + "</div>" +
        '<div class="k">Interval</div><div class="v">' + s.interval + " seconds</div>" +
        '<div class="k">API key</div><div class="v">' + (s.hasKey ? "saved " + esc(s.apiKeyMasked) : "not set") + "</div>" +
        '<div class="k">instabox-sdk</div><div class="v">' + (s.instaboxSdk ? "installed" : "not installed yet (agent installs it on first start)") + "</div>" +
        '<div class="k">Script</div><div class="v sp-mono">' + esc(s.scriptPath) + "</div>";
      $("keepLog").textContent = s.log || "(no output yet — press Start)";
      if (fillInputs) {
        $("keepBoxName").value = s.boxName || "";
        $("keepInterval").value = s.interval || 60;
        $("keepApiKey").placeholder = s.hasKey ? "saved: " + s.apiKeyMasked + " (leave empty to keep)" : "ibk_... paste your InstaBox API key";
      }
    } catch (e) { /* silent during polling */ }
  }

  async function saveKeepalive() {
    try {
      const payload = {
        boxName: $("keepBoxName").value.trim(),
        interval: Number($("keepInterval").value || 60),
      };
      const key = $("keepApiKey").value.trim();
      if (key) payload.apiKey = key;
      await api("POST", "/api/keepalive/configure", payload);
      $("keepApiKey").value = "";
      toast("Keep-alive settings saved", "ok");
      beep(900, 0.04);
      await refreshKeep(true);
    } catch (e) { toast(e.message, "err"); }
  }

  async function keepAction(action) {
    try {
      const res = await api("POST", "/api/keepalive/" + action, {});
      toast("Keep-alive " + action + " OK", "ok");
      beep(900, 0.04);
      await refreshKeep(false);
      return res;
    } catch (e) { toast(e.message, "err"); await refreshKeep(false); }
  }

  /* ============================================================
     13. CONTROL PANEL
  ============================================================ */
  const THEMES = {
    ega:   { "--desk-bg": "#00aaaa", "--icon-tray-bg": "#aaaaaa", "--active-title-bg": "#0000aa", "--active-title-fg": "#ffffff", "--win-bg": "#ffffff", "--win-fg": "#000000", "--border-color": "#000000", "--accent-blue": "#0000aa" },
    cga:   { "--desk-bg": "#000000", "--icon-tray-bg": "#ffffff", "--active-title-bg": "#000000", "--active-title-fg": "#ffffff", "--win-bg": "#ffffff", "--win-fg": "#000000", "--border-color": "#000000", "--accent-blue": "#000000" },
    herc:  { "--desk-bg": "#003300", "--icon-tray-bg": "#005500", "--active-title-bg": "#00aa00", "--active-title-fg": "#000000", "--win-bg": "#001a00", "--win-fg": "#55ff55", "--border-color": "#55ff55", "--accent-blue": "#55ff55" },
    amber: { "--desk-bg": "#331a00", "--icon-tray-bg": "#552a00", "--active-title-bg": "#ffaa00", "--active-title-fg": "#000000", "--win-bg": "#1a0c00", "--win-fg": "#ffaa00", "--border-color": "#ffaa00", "--accent-blue": "#ffaa00" },
  };

  function applyTheme(name) {
    const t = THEMES[name] || THEMES.ega;
    Object.keys(t).forEach(k => document.documentElement.style.setProperty(k, t[k]));
    localStorage.setItem("sp_theme", name);
  }

  OPENERS.winControl = openControl;
  async function openControl() {
    const [sres, xres] = await Promise.all([api("GET", "/api/settings"), api("GET", "/api/xray/status")]);
    S.settings = sres.settings;
    S.locationsMini = sres.locations || [];
    const s = sres.settings, xs = xres.status;
    const theme = localStorage.getItem("sp_theme") || "ega";
    const locOpts = S.locationsMini.map(l => '<option value="' + l.id + '"' + (l.id === s.defaultLocation ? " selected" : "") + ">" + l.flag + " " + esc(l.name) + "</option>").join("");
    $("bodyControl").innerHTML =
      '<div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(250px, 1fr)); gap:10px">' +
        '<div class="w1-box"><div class="w1-box-title">Screen Colors (EGA / CGA / CRT)</div>' +
          '<div style="display:flex;flex-direction:column;gap:5px">' +
            '<label class="w1-radio"><input type="radio" name="w1Theme" value="ega"' + (theme === "ega" ? " checked" : "") + "> EGA Default (1985 Cyan/Blue)</label>" +
            '<label class="w1-radio"><input type="radio" name="w1Theme" value="cga"' + (theme === "cga" ? " checked" : "") + "> CGA Monochrome (Black/White)</label>" +
            '<label class="w1-radio"><input type="radio" name="w1Theme" value="herc"' + (theme === "herc" ? " checked" : "") + "> Hercules Green Phosphor</label>" +
            '<label class="w1-radio"><input type="radio" name="w1Theme" value="amber"' + (theme === "amber" ? " checked" : "") + "> Amber CRT Monitor</label>" +
          "</div>" +
          '<div style="margin-top:8px"><label class="w1-check"><input type="checkbox" id="chkCrt"' + (localStorage.getItem("sp_crt") === "1" ? " checked" : "") + "> CRT Scanlines</label></div>" +
          '<div style="margin-top:6px"><label class="w1-check"><input type="checkbox" id="chkSound"' + (S.speakerEnabled ? " checked" : "") + "> PC Speaker Beeps</label></div>" +
        "</div>" +
        '<div class="w1-box"><div class="w1-box-title">Panel identity &amp; links</div>' +
          '<div class="sp-form-row"><label>Site name</label><input class="w1-input" id="cfgSiteName" value="' + esc(s.siteName) + '"></div>' +
          '<div class="sp-form-row"><label>Public host</label><input class="w1-input" id="cfgHost" value="' + esc(s.host) + '" placeholder="auto or vpn.example.com"></div>' +
          '<div class="sp-form-row"><label>Sub base URL</label><input class="w1-input" id="cfgSubBase" value="' + esc(s.subBase) + '" placeholder="empty = http://current-host"></div>' +
          '<div class="sp-form-row"><label>Default location</label><select class="w1-select" id="cfgDefLoc">' + locOpts + "</select></div>" +
          '<div class="sp-form-row"><label>Reality dest</label><input class="w1-input" id="cfgRealDest" value="' + esc(s.realityDest) + '"></div>' +
        "</div>" +
        '<div class="w1-box"><div class="w1-box-title">Xray-core service</div>' +
          '<div class="sp-kv" id="ctrlXray"></div>' +
          '<div class="sp-form-row" style="margin-top:8px"><label>Xray binary</label><input class="w1-input" id="cfgXrayBin" value="' + esc(s.xrayBin) + '" placeholder="auto-detect"></div>' +
          '<div class="sp-form-row"><label>Stats API port</label><input class="w1-input" id="cfgApiPort" type="number" value="' + s.xrayApiPort + '"></div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">' +
            '<button class="w1-btn mini primary" onclick="SP.xrayAction(\'restart\')" type="button">Restart Xray</button>' +
            '<button class="w1-btn mini" onclick="SP.xrayAction(\'start\')" type="button">Start</button>' +
            '<button class="w1-btn mini" onclick="SP.xrayAction(\'stop\')" type="button">Stop</button>' +
            '<button class="w1-btn mini" onclick="SP.viewXrayConfig()" type="button">View Config</button>' +
          "</div>" +
        "</div>" +
        '<div class="w1-box"><div class="w1-box-title">Admin password</div>' +
          '<div class="sp-form-row"><label>Hint</label><input class="w1-input" id="cfgHint" value="' + esc(s.passwordHint) + '"></div>' +
          '<div class="sp-form-row"><label>New password</label><input class="w1-input" id="cfgNewPass" type="password" autocomplete="new-password" placeholder="leave empty to keep current"></div>' +
          '<div class="sp-note">Minimum 4 characters. The installer generates a random password and saves it in <code>/etc/serverpanel/panel.env</code>.</div>' +
        "</div>" +
        '<div class="w1-box"><div class="w1-box-title">Subscription token</div>' +
          '<div class="sp-form-row"><label>Token</label><input class="w1-input sp-mono" value="' + esc(s.subToken) + '" readonly></div>' +
          '<div class="sp-form-row"><label>All-configs URL</label><input class="w1-input sp-mono" value="' + esc(sres.subBase + "/sub/all/" + s.subToken) + '" readonly></div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap"><button class="w1-btn mini" onclick="SP.rotateToken()" type="button">Rotate Token</button>' +
          '<button class="w1-btn mini" onclick="SP.copyText(\'' + esc(sres.subBase + "/sub/all/" + s.subToken) + '\')" type="button">Copy URL</button></div>' +
        "</div>" +
      "</div>" +
      '<div style="text-align:right"><button class="w1-btn default primary" id="btnApplyControl" onclick="SP.applyControl()" type="button">Apply</button></div>';
    $("ctrlXray").innerHTML =
      '<div class="k">State</div><div class="v"><span class="sp-light ' + (xs.running ? "on" : xs.installed ? "warn" : "idle") + '"></span>' +
        (xs.running ? "RUNNING · pid " + xs.pid + " · uptime " + fmtUptime(xs.uptime) : (xs.installed ? "STOPPED" : "NOT INSTALLED (panel-only mode)")) + "</div>" +
      '<div class="k">Binary</div><div class="v sp-mono">' + esc(xs.binary || "not found") + "</div>" +
      '<div class="k">Config file</div><div class="v sp-mono">' + esc(xs.configPath) + "</div>" +
      '<div class="k">API</div><div class="v">127.0.0.1:' + xs.apiPort + "</div>" +
      (xs.error ? '<div class="k">Last error</div><div class="v">' + esc(xs.error) + "</div>" : "");
  }

  async function applyControl() {
    beep(780, 0.05);
    const themeEl = document.querySelector('input[name="w1Theme"]:checked');
    const theme = themeEl ? themeEl.value : "ega";
    applyTheme(theme);
    document.body.classList.toggle("crt-on", $("chkCrt").checked);
    localStorage.setItem("sp_crt", $("chkCrt").checked ? "1" : "0");
    S.speakerEnabled = $("chkSound").checked;
    localStorage.setItem("sp_sound", S.speakerEnabled ? "1" : "0");
    const payload = {
      siteName: $("cfgSiteName").value.trim() || "ServerPanel",
      host: $("cfgHost").value.trim() || "auto",
      subBase: $("cfgSubBase").value.trim(),
      defaultLocation: $("cfgDefLoc").value,
      realityDest: $("cfgRealDest").value.trim() || "www.cloudflare.com:443",
      xrayBin: $("cfgXrayBin").value.trim(),
      xrayApiPort: Number($("cfgApiPort").value || 10085),
      passwordHint: $("cfgHint").value.trim(),
    };
    const np = $("cfgNewPass").value;
    if (np) payload.password = np;
    try {
      const res = await api("PUT", "/api/settings", payload);
      if (res.token) { S.token = res.token; localStorage.setItem("sp_token", res.token); }
      S.site = payload.siteName;
      document.title = payload.siteName + " 1.01 — Admin Workstation";
      $("cfgNewPass").value = "";
      toast("Settings applied", "ok");
      loadLocationsMini().catch(() => {});
    } catch (e) { toast(e.message, "err"); }
  }

  async function xrayAction(action) {
    try {
      const res = await api("POST", "/api/xray/" + action, {});
      if (res.ok === false) toast(res.error || "Xray action failed", "err");
      else toast("Xray " + action + " OK", "ok");
      openControl().catch(() => {});
    } catch (e) { toast(e.message, "err"); }
  }

  async function viewXrayConfig() {
    try {
      const res = await api("GET", "/api/xray/config");
      openNotepad("Notepad - XRAY-CONFIG.JSON", JSON.stringify(res.config, null, 2));
    } catch (e) { toast(e.message, "err"); }
  }

  async function rotateToken() {
    confirmBox("Rotate Subscription Token", "Rotate the panel-wide subscription token?\nOld /sub/all/<old-token> URLs will stop working. Per-client sub URLs are not affected.", async () => {
      await api("PUT", "/api/settings", { rotateSubToken: true });
      toast("Token rotated", "ok");
      await openControl();
    });
  }

  /* ============================================================
     14. TERMINAL
  ============================================================ */
  const termIn = $("termIn"), termHist = $("termHist"), termOut = $("termOut");
  function termPrint(text, cls) {
    const d = document.createElement("div");
    d.style.marginBottom = "3px";
    if (cls) d.className = cls;
    d.textContent = text;
    termHist.appendChild(d);
    termOut.scrollTop = termOut.scrollHeight;
  }
  termIn.addEventListener("keydown", async e => {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (S.termPos < S.termHist.length - 1) { S.termPos++; termIn.value = S.termHist[S.termHist.length - 1 - S.termPos] || ""; }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (S.termPos > 0) { S.termPos--; termIn.value = S.termHist[S.termHist.length - 1 - S.termPos] || ""; }
      else { S.termPos = -1; termIn.value = ""; }
      return;
    }
    if (e.key !== "Enter") return;
    const raw = termIn.value.trim();
    termIn.value = "";
    if (raw) { S.termHist.push(raw); S.termPos = -1; }
    termPrint("C:\\PANEL>" + raw);
    if (!raw) return;
    try {
      const res = await api("POST", "/api/terminal", { cmd: raw });
      if (res.clear) { termHist.innerHTML = ""; return; }
      if (res.output !== undefined) termPrint(String(res.output));
      if (res.status) termPrint("Xray: " + (res.status.running ? "RUNNING pid " + res.status.pid : (res.status.installed ? "STOPPED" : "NOT INSTALLED")), "warn");
      if (res.ok === false && res.error) termPrint("ERROR: " + res.error, "err");
    } catch (err) {
      termPrint("ERROR: " + err.message, "err");
    }
  });

  /* ============================================================
     15. CLOCK & POLLING
  ============================================================ */
  function updateClock() {
    const now = new Date();
    $("trayClockText").textContent = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  function clockTick() { updateClock(); }
  function isWinVisible(id) {
    const w = $(id);
    return w && !w.classList.contains("hidden") && !w.classList.contains("minimized");
  }
  async function pollTick() {
    if (!dashboard.classList.contains("hidden")) {
      if (isWinVisible("winDash")) {
        try { paintDash(await loadOverview()); } catch (e) { /* ignore */ }
      }
      if (isWinVisible("winKeep")) { try { await refreshKeep(false); } catch (e) { /* ignore */ } }
    }
    updateClock();
  }

  /* ============================================================
     16. PUBLIC HANDLERS (inline onclick) + BOOT
  ============================================================ */
  function selInbound() {
    const inb = selectedInbound();
    if (!inb) { showAlert("Inbounds", "Select an inbound row first."); return null; }
    return inb;
  }
  function selClient() {
    const cl = selectedClient();
    if (!cl) { showAlert("Clients", "Select a client row first."); return null; }
    return cl;
  }

  window.SP = {
    S: S,
    copyText: copyText,
    inbFilter() {
      S.filter.inbLoc = $("inbLocFilter").value;
      S.filter.inbProto = $("inbProtoFilter").value;
      S.filter.inbQ = $("inbSearch").value.trim();
      loadInbounds().catch(e => toast(e.message, "err"));
    },
    loadInbounds: () => loadInbounds().catch(e => toast(e.message, "err")),
    inbSelect(id) {     S.selInb = id; paintInbounds(S.inbTotal || 0); },
    inbNew() { openInboundModal(null); },
    inbEditSel() { const i = selInbound(); if (i) openInboundModal(i); },
    inbDelSel: deleteSelectedInbound,
    inbToggleSel: toggleSelectedInbound,
    inbShowLink() { showInboundLink().catch(e => toast(e.message, "err")); },

    clFilter() {
      S.filter.clLoc = $("clLocFilter").value;
      S.filter.clQ = $("clSearch").value.trim();
      loadClients().catch(e => toast(e.message, "err"));
    },
    loadClients: () => loadClients().catch(e => toast(e.message, "err")),
    clSelect(id) {
      S.selCl = id;
      const wrap = $("clTableWrap");
      if (wrap) wrap.querySelectorAll("tbody tr").forEach(tr => tr.classList.toggle("selected", tr.dataset.cid === id));
    },
    clNew: () => openClientModal(null),
    clEditSel() { const c = selClient(); if (c) openClientModal(c); },
    clDelSel: deleteSelectedClient,
    clToggleSel() { clientAction("toggle"); },
    clResetSel() { clientAction("reset"); },
    async clCopyLink() {
      const c = selClient(); if (!c) return;
      try {
        const res = await api("GET", "/api/inbounds/" + c.inboundId + "/link?clientId=" + c.id);
        await copyText(res.config.link);
      } catch (e) { toast(e.message, "err"); }
    },
    clCopySub() { const c = selClient(); if (c) copyText(c.subUrl); },

    cfgSetTab(tab) {
      S.cfgTab = tab;
      const lp = $("cfgLinksPane"), sp = $("cfgSubsPane");
      if (lp) lp.classList.toggle("hidden", tab !== "links");
      if (sp) sp.classList.toggle("hidden", tab !== "subs");
      document.querySelectorAll("#bodyConfigs .sp-tab").forEach((b, i) => b.classList.toggle("active", (i === 0) === (tab === "links")));
      if (tab === "links") loadConfigs().catch(e => toast(e.message, "err"));
    },
    cfgFilter() {
      S.filter.cfgLoc = $("cfgLocFilter").value;
      S.filter.cfgProto = $("cfgProtoFilter").value;
      S.filter.cfgQ = $("cfgSearch").value.trim();
      loadConfigs().catch(e => toast(e.message, "err"));
    },
    loadConfigs: () => loadConfigs().catch(e => toast(e.message, "err")),
    cfgGenerate: generateDefaults,
    cfgExport() {
      const fmt = ($("cfgExportFmt") && $("cfgExportFmt").value) || "base64";
      const names = { base64: "serverpanel-sub.txt", clash: "serverpanel-clash.yaml", singbox: "serverpanel-singbox.json" };
      authedDownload("/api/export?format=" + fmt, names[fmt]).catch(e => toast(e.message, "err"));
    },
    cfgSelect(tr) {
      const wrap = $("cfgTableWrap");
      if (wrap) wrap.querySelectorAll("tbody tr").forEach(x => x.classList.toggle("selected", x === tr));
    },
    cfgView(inbId, clId) { cfgViewByKey(inbId, clId); },
    findCfg(inbId, clId) { return S.configs.find(c => c.inboundId === inbId && c.clientId === clId); },
    cfgCopy(inbId, clId) { const c = this.findCfg(inbId, clId); if (c) copyText(c.link); },
    cfgCopySub(inbId, clId) { const c = this.findCfg(inbId, clId); if (c) copyText(c.subUrl); },
    cfgDownloadCurrent() {
      const c = S.cfgView;
      if (!c) return;
      const ext = c.format === "wg-conf" ? "conf" : "txt";
      downloadText("serverpanel-" + c.templateId + "-" + c.port + "." + ext, c.link);
    },

    loadLocations: () => loadLocations().catch(e => toast(e.message, "err")),
    locSelect(id) {
      S.selLoc = id;
      const wrap = $("locTableWrap");
      if (wrap) wrap.querySelectorAll("tbody tr").forEach(tr => tr.classList.toggle("selected", tr.dataset.lid === id));
    },
    locNew: () => openLocationModal(null),
    locEditSel() { const l = selectedLocation(); if (!l) { showAlert("Locations", "Select a location row first."); return; } openLocationModal(l); },
    locDelSel: deleteSelectedLocation,
    locToggleSel: toggleSelectedLocation,
    locObToggle: locObToggle,

    saveKeepalive: () => saveKeepalive(),
    refreshKeep: () => refreshKeep(false),
    keepAction: a => keepAction(a),

    applyControl: () => applyControl(),
    xrayAction: a => xrayAction(a),
    viewXrayConfig: () => viewXrayConfig(),
    rotateToken: () => rotateToken(),
  };

  /* ============================================================
     BOOT
  ============================================================ */
  async function boot() {
    const savedTheme = localStorage.getItem("sp_theme");
    if (savedTheme) applyTheme(savedTheme);
    if (localStorage.getItem("sp_crt") === "1") document.body.classList.add("crt-on");
    if (localStorage.getItem("sp_sound") === "0") S.speakerEnabled = false;

    try {
      const li = await fetch("/api/login-info").then(r => r.json());
      loginInfo = li;
      S.site = li.siteName || "ServerPanel";
      $("loginTopTitle").textContent = S.site.toUpperCase() + " ADMIN WORKSTATION";
      document.title = S.site + " 1.01 — Admin Workstation";
    } catch (e) { /* keep defaults */ }

    try {
      const sess = await fetch("/api/session", { headers: S.token ? { Authorization: "Bearer " + S.token } : {} }).then(r => r.json());
      if (sess.authenticated) {
        if (!S.token) {
          // cookie-authenticated: token equals session token only if we have it; fetch login is needed otherwise
          // cookie works for API calls, so just enter.
        }
        S.site = sess.siteName || S.site;
        enterDashboard();
        return;
      }
    } catch (e) { /* ignore */ }
    showLoginScreen();
  }

  boot();
})();
