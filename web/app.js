(function () {
  "use strict";

  /* ============================================================
     helpers & state
  ============================================================ */
  const $ = (id) => document.getElementById(id);
  const S = {
    token: localStorage.getItem("sp_token") || "",
    page: "dashboard",
    templates: [], templateById: {}, templatesLoaded: false,
    configs: [], cfgMeta: null,
    clients: [], inbounds: [], locations: [], catalog: [],
    overview: null, keepStatus: null,
    cfgQ: "", cfgProto: "",
    userQ: "", showDefaultUsers: false,
    termHist: [], termPos: -1,
    pollTimer: null,
  };

  function esc(s) {
    return String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({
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
    if (d) return d + " روز " + h + " ساعت";
    if (h) return h + " ساعت " + m + " دقیقه";
    return m + " دقیقه";
  }
  function fmtDate(ms) {
    if (!ms) return "بدون تاریخ";
    try { return new Date(ms).toLocaleDateString("fa-IR"); } catch (e) { return new Date(ms).toLocaleDateString(); }
  }

  let toastTimer = null;
  function toast(msg, type) {
    const el = $("toast");
    el.textContent = msg;
    el.className = "toast" + (type === "err" ? " err" : type === "ok" ? " ok" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 3000);
  }

  async function api(method, path, body) {
    const opts = { method, headers: {} };
    if (S.token) opts.headers["Authorization"] = "Bearer " + S.token;
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(path, opts);
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (res.status === 401) { showLogin(); throw new Error("نشست منقضی شد. دوباره وارد شوید."); }
    if (!res.ok || (data && data.ok === false)) throw new Error((data && data.error) || ("خطای " + res.status));
    return data || {};
  }

  /* Robust copy: works on https/localhost and also on plain http (IP:port). */
  async function copyText(text) {
    if (text === undefined || text === null) return;
    text = String(text);
    let ok = false;
    if (navigator.clipboard && window.isSecureContext) {
      try { await navigator.clipboard.writeText(text); ok = true; } catch (e) { ok = false; }
    }
    if (!ok) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0.01;";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      ta.remove();
    }
    if (ok) {
      toast("کپی شد ✓", "ok");
    } else {
      openModal("کپی دستی", '<div class="note red">مرورگر اجازه کپی خودکار نداد. متن زیر انتخاب شده است؛ Ctrl+C را بزنید.</div>' +
        '<textarea class="mono" id="manualCopyText" rows="5" readonly>' + esc(text) + "</textarea>",
        [{ label: "بستن", primary: true, fn: () => {} }]);
      setTimeout(() => { const t = $("manualCopyText"); if (t) { t.focus(); t.select(); } }, 30);
    }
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

  /* ============================================================
     modal
  ============================================================ */
  let modalDefaultFn = null;
  function openModal(title, bodyHtml, buttons) {
    $("modalTitle").textContent = title;
    $("modalBody").innerHTML = bodyHtml;
    const btns = $("modalBtns");
    btns.innerHTML = "";
    modalDefaultFn = null;
    (buttons || []).forEach((b) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn" + (b.primary ? " primary" : "") + (b.danger ? " danger" : "");
      btn.textContent = b.label;
      if (b.primary) modalDefaultFn = b.fn;
      btn.addEventListener("click", async () => {
        try {
          const keep = await b.fn();
          if (keep !== false) closeModal();
        } catch (e) { toast(e.message, "err"); }
      });
      btns.appendChild(btn);
    });
    $("modal").classList.remove("hidden");
    setTimeout(() => {
      const first = $("modalBody").querySelector("input:not([type=checkbox]):not([type=radio]),select,textarea");
      if (first) first.focus();
    }, 30);
  }
  function closeModal() {
    $("modal").classList.add("hidden");
    modalDefaultFn = null;
  }
  $("modalClose").addEventListener("click", closeModal);
  $("modal").addEventListener("mousedown", (e) => { if (e.target === $("modal")) closeModal(); });
  $("modal").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.tagName !== "TEXTAREA" && modalDefaultFn) {
      e.preventDefault();
      modalDefaultFn();
    }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

  function showAlert(title, msg) {
    openModal(title, '<div style="white-space:pre-wrap;line-height:1.7">' + esc(msg) + "</div>",
      [{ label: "باشه", primary: true, fn: () => {} }]);
  }
  function confirmBox(title, msg, onOk) {
    openModal(title, '<div style="white-space:pre-wrap;line-height:1.7">' + esc(msg) + "</div>", [
      { label: "تأیید", primary: true, fn: async () => { await onOk(); } },
      { label: "انصراف", fn: () => {} },
    ]);
  }

  /* ============================================================
     login
  ============================================================ */
  let loginInfo = { siteName: "ServerPanel", passwordHint: "" };

  async function doLogin() {
    const pass = $("loginPass").value;
    const errEl = $("loginError");
    errEl.classList.add("hidden");
    if (!pass) { $("loginPass").focus(); return; }
    try {
      const res = await api("POST", "/api/login", { password: pass });
      S.token = res.token;
      localStorage.setItem("sp_token", res.token);
      $("loginPass").value = "";
      enterApp();
    } catch (e) {
      errEl.textContent = "ورود ناموفق: " + e.message;
      errEl.classList.remove("hidden");
      $("loginPass").value = "";
      $("loginPass").focus();
    }
  }
  $("btnLogin").addEventListener("click", doLogin);
  $("loginPass").addEventListener("keydown", (e) => { if (e.key === "Enter") doLogin(); });

  function showLogin() {
    $("app").classList.add("hidden");
    $("loginScreen").classList.remove("hidden");
    $("loginPass").value = "";
    setTimeout(() => $("loginPass").focus(), 50);
  }

  $("btnLogout").addEventListener("click", async () => {
    localStorage.removeItem("sp_token");
    S.token = "";
    try { await fetch("/api/logout", { method: "POST" }); } catch (e) { /* ignore */ }
    showLogin();
  });

  function enterApp() {
    $("loginScreen").classList.add("hidden");
    $("app").classList.remove("hidden");
    loadTemplates().then(() => go(S.page)).catch(() => go(S.page));
    refreshTop();
    if (S.pollTimer) clearInterval(S.pollTimer);
    S.pollTimer = setInterval(pollTick, 12000);
  }

  async function loadTemplates() {
    if (S.templatesLoaded) return;
    const res = await api("GET", "/api/templates");
    S.templates = res.templates || [];
    S.templateById = {};
    S.templates.forEach((t) => { S.templateById[t.id] = t; });
    S.sharedPort = res.sharedPort || 443;
    S.templatesLoaded = true;
  }

  function setClock() {
    const d = new Date();
    try { $("trayClock").textContent = d.toLocaleTimeString("fa-IR"); } catch (e) { $("trayClock").textContent = d.toLocaleTimeString(); }
  }
  setInterval(setClock, 1000);
  setClock();

  async function refreshTop() {
    try {
      const ov = await api("GET", "/api/overview");
      S.overview = ov;
      $("trayHost").textContent = "آدرس سرور: " + ov.host + "  |  پورت کانفیگ‌ها: 443";
      $("topStatus").innerHTML =
        '<span class="top-chip"><span class="dot ' + (ov.xray.running ? "on" : "off") + '"></span> Xray ' + (ov.xray.running ? "روشن" : "خاموش") + "</span>" +
        '<span class="top-chip"><span class="dot ' + (ov.keepalive.running ? "on" : "off") + '"></span> Keep-Alive</span>' +
        '<span class="top-chip">پورت 443</span>';
    } catch (e) { /* ignore */ }
  }

  async function pollTick() {
    if ($("app").classList.contains("hidden")) return;
    refreshTop();
    if (S.page === "keep") refreshKeep(false).catch(() => {});
    if (S.page === "dashboard") loadDashboardData().then(renderDashboard).catch(() => {});
  }

  /* ============================================================
     navigation
  ============================================================ */
  const PAGE_TITLES = {
    dashboard: ["داشبورد", "خلاصه وضعیت سرور و کانفیگ‌ها"],
    configs: ["کانفیگ‌ها", "لینک‌های اتصال — همه روی پورت 443"],
    users: ["کاربران", "ساخت و مدیریت کاربران اضافه"],
    server: ["سرور و Xray", "وضعیت و کنترل Xray-core"],
    locations: ["لوکیشن‌ها", "نام و آدرس اتصال برای هر لوکیشن"],
    keep: ["InstaBox Keep-Alive", "جلوگیری از خاموش شدن سرور"],
    terminal: ["ترمینال", "دستورات پنل"],
    settings: ["تنظیمات", "آدرس سرور، رمز عبور و ظاهر"],
  };

  function go(page) {
    if (!PAGE_TITLES[page]) page = "dashboard";
    S.page = page;
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.page === page));
    $("pageTitle").textContent = PAGE_TITLES[page][0];
    $("pageSub").textContent = PAGE_TITLES[page][1];
    $("pageBody").scrollTop = 0;
    const renderers = {
      dashboard: renderDashboard, configs: renderConfigs, users: renderUsers, server: renderServer,
      locations: renderLocations, keep: renderKeep, terminal: renderTerminal, settings: renderSettings,
    };
    const fn = renderers[page] || renderDashboard;
    $("pageBody").innerHTML = '<div class="empty">در حال بارگذاری...</div>';
    Promise.resolve().then(fn).catch((e) => {
      $("pageBody").innerHTML = '<div class="note red">خطا: ' + esc(e.message) + "</div>";
    });
  }
  document.querySelectorAll(".nav-btn").forEach((b) => b.addEventListener("click", () => go(b.dataset.page)));

  /* ============================================================
     dashboard
  ============================================================ */
  async function loadDashboardData() {
    const [ov, cfg] = await Promise.all([api("GET", "/api/overview"), api("GET", "/api/configs")]);
    S.overview = ov;
    S.cfgMeta = cfg;
    return ov;
  }

  async function renderDashboard() {
    const ov = await loadDashboardData();
    const c = ov.counts, xs = ov.xray, ks = ov.keepalive, cfg = S.cfgMeta;
    const allSub = cfg.allSubUrl || "";
    const html =
      '<div class="cards">' +
        '<div class="card"><div class="val ' + (xs.running ? "green" : "red") + '">' + (xs.running ? "روشن" : (xs.installed ? "خاموش" : "نصب نیست")) + '</div><div class="lbl">وضعیت Xray-core</div></div>' +
        '<div class="card"><div class="val">443</div><div class="lbl">پورت همه کانفیگ‌ها</div></div>' +
        '<div class="card"><div class="val">' + c.configs + '</div><div class="lbl">کانفیگ فعال</div></div>' +
        '<div class="card"><div class="val">' + c.clients + '</div><div class="lbl">کاربر</div></div>' +
      "</div>" +
      '<div class="box"><div class="box-title">راه‌اندازی در ۳ قدم</div><div class="box-body">' +
        '<ul class="steps">' +
          '<li><span class="num done">۱</span><div class="txt">آدرس اتصال کانفیگ‌ها: <b class="rl">' + esc(ov.host) + '</b>' +
            '<small>' + (ov.gateway && ov.gateway.enabled ? 'حالت گیت‌وی HTTPS فعال است — دامنه روی پورت 443.' : 'اگر دامنه دارید، از تنظیمات آدرس ثابت را وارد کنید.') + '</small></div>' +
            '<button class="btn mini" data-act="go" data-page="settings" type="button">تنظیمات</button></li>' +
          '<li><span class="num ' + (xs.running ? "done" : "") + '">۲</span><div class="txt">Xray-core ' +
            (xs.running ? "روشن است و روی پورت 443 گوش می‌دهد." : (xs.installed ? "خاموش است." : "نصب نیست.")) +
            '<small>' + (xs.error ? esc(xs.error).slice(0, 120) : "همه کانفیگ‌ها از یک شنونده روی پورت 443 سرو می‌شوند.") + "</small></div>" +
            (xs.running ? '<button class="btn mini" data-act="go" data-page="server" type="button">مدیریت</button>'
              : '<button class="btn mini primary" data-act="xrayStart" type="button">روشن کردن Xray</button>') + "</li>" +
          '<li><span class="num done">۳</span><div class="txt">کانفیگ‌های پیش‌فرض آماده‌اند (' + c.configs + ' کانفیگ روی پورت 443).' +
            '<small>از صفحه «کانفیگ‌ها» لینک را کپی کنید و در برنامه خود اضافه کنید.</small></div>' +
            '<button class="btn mini primary" data-act="go" data-page="configs" type="button">رفتن به کانفیگ‌ها</button></li>' +
        "</ul>" +
      "</div></div>" +
      '<div class="box"><div class="box-title">لینک اشتراک کل پنل (همه کانفیگ‌ها با هم)</div><div class="box-body">' +
        '<div class="copy-row"><label style="width:110px;font-weight:bold">Base64</label>' +
          '<input type="text" readonly value="' + esc(allSub + "?format=base64") + '">' +
          '<button class="btn mini primary" data-copy="' + esc(allSub + "?format=base64") + '" type="button">کپی</button></div>' +
        '<div class="copy-row"><label style="width:110px;font-weight:bold">Clash</label>' +
          '<input type="text" readonly value="' + esc(allSub + "?format=clash") + '">' +
          '<button class="btn mini primary" data-copy="' + esc(allSub + "?format=clash") + '" type="button">کپی</button></div>' +
        '<div class="copy-row"><label style="width:110px;font-weight:bold">Sing-box</label>' +
          '<input type="text" readonly value="' + esc(allSub + "?format=singbox") + '">' +
          '<button class="btn mini primary" data-copy="' + esc(allSub + "?format=singbox") + '" type="button">کپی</button></div>' +
        '<div class="muted">این لینک را در v2rayNG / Hiddify / Clash / sing-box به عنوان اشتراک (Subscription) وارد کنید تا همه کانفیگ‌ها یک‌جا اضافه شوند.</div>' +
      "</div></div>" +
      '<div class="box"><div class="box-title">وضعیت سرور</div><div class="box-body"><div class="kv">' +
        '<div class="k">سرور</div><div class="v rl">' + esc(ov.system.hostname) + "</div>" +
        '<div class="k">CPU / RAM</div><div class="v">' + esc(ov.system.cpu) + "% CPU · " + fmtBytes(ov.system.mem.used) + " از " + fmtBytes(ov.system.mem.total) + "</div>" +
        '<div class="k">آپ‌تایم</div><div class="v">' + fmtUptime(ov.system.uptime) + "</div>" +
        '<div class="k">Xray</div><div class="v">' + (xs.running ? "روشن (PID " + xs.pid + ")" : (xs.installed ? "خاموش" : "نصب نیست")) + "</div>" +
        '<div class="k">Keep-Alive</div><div class="v">' + (ks.running ? "روشن · سرور " + esc(ks.boxName) : "خاموش") + "</div>" +
        '<div class="k">مصرف کل</div><div class="v">' + fmtBytes(c.traffic) + "</div>" +
      "</div></div></div>";
    $("pageBody").innerHTML = html;
  }

  /* ============================================================
     configs
  ============================================================ */
  async function renderConfigs() {
    await loadTemplates();
    const res = await api("GET", "/api/configs");
    S.configs = res.configs || [];
    S.cfgMeta = res;
    drawConfigs();
  }

  function filteredConfigs() {
    const q = S.cfgQ.trim().toLowerCase();
    return S.configs.filter((c) => {
      if (S.cfgProto && c.protocol !== S.cfgProto) return false;
      if (q && !(c.template + " " + c.protocol + " " + c.port + " " + c.remark).toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function drawConfigs() {
    const body = $("pageBody");
    const allSub = S.cfgMeta ? S.cfgMeta.allSubUrl : "";
    const list = filteredConfigs();
    const protos = Array.from(new Set(S.configs.map((c) => c.protocol)));
    const meta = S.cfgMeta || {};
    const gwLine = meta.gatewayMode
      ? 'این سرور از طریق گیت‌وی HTTPS ارائه می‌شود: آدرس <b class="rl">' + esc(meta.gatewayHost) + '</b> روی <b>پورت 443</b>. ' +
        'پس از عبور از گیت‌وی فقط کانفیگ‌های WebSocket و HTTPUpgrade کار می‌کنند (کانفیگ‌های فعال پایین). '
      : 'همه کانفیگ‌های پیش‌فرض روی <b>پورت 443</b> هستند و از یک شنونده مشترک سرو می‌شوند. ';
    const html =
      '<div class="note blue">' + gwLine +
        'یک کانفیگ را کپی کنید یا از لینک اشتراک استفاده کنید. ' +
        'کانفیگ‌های پیش‌فرض فعال: <b>' + (meta.defaultsEnabled || 0) + " از " + (meta.expectedDefaults || 0) + "</b></div>" +
      '<div class="toolbar">' +
        '<button class="btn primary" data-act="cfgCopyAll" type="button">کپی همه لینک‌ها</button>' +
        '<button class="btn" data-act="cfgRefresh" type="button">بازخوانی</button>' +
        '<span class="grow"></span>' +
        '<input type="text" id="cfgQ" placeholder="جستجو..." value="' + esc(S.cfgQ) + '" style="max-width:170px">' +
        '<select id="cfgProto"><option value="">همه پروتکل‌ها</option>' +
          protos.map((p) => '<option value="' + esc(p) + '"' + (S.cfgProto === p ? " selected" : "") + ">" + esc(p) + "</option>").join("") +
        "</select>" +
      "</div>" +
      '<div class="box"><div class="box-title">لینک اشتراک (همه کانفیگ‌ها یک‌جا)</div><div class="box-body">' +
        '<div class="copy-row"><label style="width:90px;font-weight:bold">Base64</label>' +
          '<input type="text" readonly value="' + esc(allSub + "?format=base64") + '">' +
          '<button class="btn mini primary" data-copy="' + esc(allSub + "?format=base64") + '" type="button">کپی</button></div>' +
        '<div class="copy-row"><label style="width:90px;font-weight:bold">Clash</label>' +
          '<input type="text" readonly value="' + esc(allSub + "?format=clash") + '">' +
          '<button class="btn mini primary" data-copy="' + esc(allSub + "?format=clash") + '" type="button">کپی</button></div>' +
        '<div class="copy-row"><label style="width:90px;font-weight:bold">Sing-box</label>' +
          '<input type="text" readonly value="' + esc(allSub + "?format=singbox") + '">' +
          '<button class="btn mini primary" data-copy="' + esc(allSub + "?format=singbox") + '" type="button">کپی</button></div>' +
      "</div></div>" +
      '<div class="table-wrap"><table class="tbl"><thead><tr>' +
        "<th>#</th><th>نوع کانفیگ</th><th>پروتکل</th><th>انتقال</th><th>پورت</th><th>وضعیت</th><th>عملیات</th>" +
      "</tr></thead><tbody>" +
      (list.length ? list.map((c, i) =>
        "<tr>" +
          "<td>" + (i + 1) + "</td>" +
          "<td><b>" + esc(c.template) + "</b>" + (c.core === "external" ? ' <span class="badge ext">نیاز به برنامه جانبی</span>' : "") + "</td>" +
          "<td>" + esc(c.protocol) + "</td><td>" + esc(c.transport) + "</td>" +
          '<td><span class="badge port">' + c.port + "</span></td>" +
          '<td><span class="badge ' + (c.enabled ? "ok" : "off") + '">' + (c.enabled ? "فعال" : "غیرفعال") + "</span></td>" +
          '<td class="actions">' +
            '<button class="btn mini primary" data-copy="' + esc(c.link) + '" type="button">کپی لینک</button>' +
            '<button class="btn mini" data-act="cfgView" data-inb="' + esc(c.inboundId) + '" data-cl="' + esc(c.clientId) + '" type="button">جزئیات</button>' +
          "</td>" +
        "</tr>").join("")
        : '<tr><td colspan="7" class="empty">کانفیگی پیدا نشد.</td></tr>') +
      "</tbody></table></div>" +
      '<div class="muted" style="margin-top:6px">نمایش ' + list.length + " از " + S.configs.length + " کانفیگ</div>";
    body.innerHTML = html;
    const qEl = $("cfgQ"), pEl = $("cfgProto");
    if (qEl) qEl.addEventListener("input", () => { S.cfgQ = qEl.value; drawConfigs(); const q2 = $("cfgQ"); if (q2) { q2.focus(); q2.setSelectionRange(q2.value.length, q2.value.length); } });
    if (pEl) pEl.addEventListener("change", () => { S.cfgProto = pEl.value; drawConfigs(); });
  }

  async function showConfigViewer(entry) {
    if (!entry) return;
    const rows =
      '<div class="form-row"><label>نوع کانفیگ</label><div class="ctl"><b>' + esc(entry.template) + "</b> · " + esc(entry.protocol) + " · " + esc(entry.transport) + ' · <span class="badge port">' + entry.port + "</span></div></div>" +
      '<div class="section-title">لینک اتصال' + (entry.format === "wg-conf" ? " (فایل WireGuard)" : "") + "</div>" +
      '<textarea class="mono" id="viewLink" rows="' + (entry.format === "wg-conf" ? 10 : 4) + '" readonly>' + esc(entry.link) + "</textarea>" +
      '<div style="margin:6px 0 10px"><button class="btn primary" data-copy="' + esc(entry.link) + '" type="button">کپی لینک</button> ' +
        '<button class="btn" data-act="cfgDownload" type="button">ذخیره در فایل</button></div>' +
      '<div class="section-title">لینک اشتراک همین کاربر</div>' +
      '<div class="copy-row"><label style="width:100px">Base64</label><input type="text" readonly value="' + esc(entry.subUrl || "") + '">' +
        '<button class="btn mini" data-copy="' + esc(entry.subUrl || "") + '" type="button">کپی</button></div>' +
      '<div class="copy-row"><label style="width:100px">Clash</label><input type="text" readonly value="' + esc(entry.clashUrl || "") + '">' +
        '<button class="btn mini" data-copy="' + esc(entry.clashUrl || "") + '" type="button">کپی</button></div>' +
      '<div class="copy-row"><label style="width:100px">Sing-box</label><input type="text" readonly value="' + esc(entry.singboxUrl || "") + '">' +
        '<button class="btn mini" data-copy="' + esc(entry.singboxUrl || "") + '" type="button">کپی</button></div>';
    let extra = "";
    if (entry.serverConfig && entry.serverConfig.text) {
      extra = '<div class="section-title">کانفیگ سمت سرور (' + esc(entry.serverConfig.file) + ") — این پروتکل به برنامه جدا نیاز دارد</div>" +
        '<textarea class="mono" id="viewSrv" rows="8" readonly>' + esc(entry.serverConfig.text) + "</textarea>" +
        '<div style="margin-top:6px"><button class="btn" data-copy="' + esc(entry.serverConfig.text) + '" type="button">کپی کانفیگ سرور</button></div>';
    } else if (entry.core === "xray") {
      extra = '<div class="note green" style="margin-top:10px">این کانفیگ به‌صورت خودکار توسط Xray-core روی پورت ' + entry.port + " سرو می‌شود.</div>";
    }
    S.viewer = entry;
    openModal("جزئیات کانفیگ — " + entry.template, rows + extra, [{ label: "بستن", primary: true, fn: () => {} }]);
  }

  /* ============================================================
     users
  ============================================================ */
  async function renderUsers() {
    const [cres, ires] = await Promise.all([api("GET", "/api/clients"), api("GET", "/api/inbounds")]);
    S.clients = cres.clients || [];
    S.inbounds = ires.inbounds || [];
    drawUsers();
  }

  function drawUsers() {
    const q = S.userQ.trim().toLowerCase();
    const list = S.clients.filter((c) => {
      if (!S.showDefaultUsers && String(c.email || "").startsWith("default@")) return false;
      if (q && !(c.email + " " + c.template + " " + c.protocol).toLowerCase().includes(q)) return false;
      return true;
    });
    $("pageBody").innerHTML =
      '<div class="note">برای ساخت کاربر جدید (چند کاربر روی یک کانفیگ) از دکمه زیر استفاده کنید. ' +
        "کانفیگ‌های پیش‌فرض هر کدام یک کاربر <span class='rl'>default@...</span> دارند که به‌طور پیش‌فرض پنهان است.</div>" +
      '<div class="toolbar">' +
        '<button class="btn primary" data-act="userNew" type="button">کاربر جدید</button>' +
        '<label class="check"><input type="checkbox" id="showDef"' + (S.showDefaultUsers ? " checked" : "") + "> نمایش کاربران پیش‌فرض</label>" +
        '<span class="grow"></span>' +
        '<input type="text" id="userQ" placeholder="جستجو..." value="' + esc(S.userQ) + '" style="max-width:170px">' +
        '<button class="btn" data-act="userRefresh" type="button">بازخوانی</button>' +
      "</div>" +
      '<div class="table-wrap"><table class="tbl"><thead><tr>' +
        "<th>ایمیل / نام</th><th>کانفیگ</th><th>پروتکل</th><th>پورت</th><th>مصرف</th><th>وضعیت</th><th>عملیات</th>" +
      "</tr></thead><tbody>" +
      (list.length ? list.map((c) => {
        const on = c.enabled && c.inboundEnabled;
        return "<tr>" +
          '<td class="rl">' + esc(c.email) + "</td>" +
          "<td>" + esc(c.template) + "</td><td>" + esc(c.protocol) + "</td>" +
          '<td><span class="badge port">' + c.port + "</span></td>" +
          "<td>" + fmtBytes((c.up || 0) + (c.down || 0)) + "</td>" +
          '<td><span class="badge ' + (on ? "ok" : "off") + '">' + (on ? "فعال" : "غیرفعال") + "</span></td>" +
          '<td class="actions">' +
            '<button class="btn mini primary" data-act="userLink" data-inb="' + esc(c.inboundId) + '" data-cl="' + esc(c.id) + '" type="button">کپی لینک</button>' +
            '<button class="btn mini" data-copy="' + esc(c.subUrl) + '" type="button">کپی اشتراک</button>' +
            (c.multiUser ? '<button class="btn mini" data-act="userEdit" data-id="' + esc(c.id) + '" type="button">ویرایش</button>' : "") +
          "</td></tr>";
      }).join("") : '<tr><td colspan="7" class="empty">کاربری پیدا نشد.</td></tr>') +
      "</tbody></table></div>" +
      '<div class="muted" style="margin-top:6px">نمایش ' + list.length + " کاربر</div>";
    $("showDef").addEventListener("change", () => { S.showDefaultUsers = $("showDef").checked; drawUsers(); });
    const uq = $("userQ");
    if (uq) uq.addEventListener("input", () => { S.userQ = uq.value; drawUsers(); const q2 = $("userQ"); if (q2) { q2.focus(); q2.setSelectionRange(q2.value.length, q2.value.length); } });
  }

  function openUserModal(cl) {
    const isEdit = !!cl;
    if (!isEdit) {
      const multi = S.inbounds.filter((i) => i.multiUser && (i.share443 || i.enabled));
      if (!multi.length) { showAlert("کاربر جدید", "هیچ کانفیگ چندکاربره‌ای پیدا نشد."); return; }
      const opts = multi.map((i) => '<option value="' + esc(i.id) + '">' + esc(i.template) + " · پورت " + i.port + (i.enabled ? "" : " (غیرفعال)") + "</option>").join("");
      openModal("کاربر جدید",
        '<div class="form-row"><label>کانفیگ</label><div class="ctl"><select id="uInb">' + opts + "</select></div></div>" +
        '<div class="form-row"><label>ایمیل / نام</label><div class="ctl"><input type="text" id="uEmail" placeholder="مثلاً ali"></div></div>' +
        '<div class="form-row"><label>حجم مجاز (GB)</label><div class="ctl"><input type="number" id="uQuota" value="0" min="0"><div class="hint">۰ = بدون محدودیت</div></div></div>' +
        '<div class="form-row"><label>تاریخ انقضا</label><div class="ctl"><input type="date" id="uExp"></div></div>',
        [{ label: "ایجاد", primary: true, fn: async () => {
            const payload = { email: $("uEmail").value.trim(), totalGB: Number($("uQuota").value || 0) };
            if ($("uExp").value) payload.expiryTime = new Date($("uExp").value + "T23:59:59").getTime();
            const inbId = $("uInb").value;
            await api("POST", "/api/inbounds/" + inbId + "/clients", payload);
            toast("کاربر ساخته شد", "ok");
            renderUsers().catch(() => {});
          } }, { label: "انصراف", fn: () => {} }]);
      return;
    }
    const exp = cl.expiryTime ? new Date(cl.expiryTime).toISOString().slice(0, 10) : "";
    openModal("ویرایش کاربر",
      '<div class="form-row"><label>ایمیل / نام</label><div class="ctl"><input type="text" id="uEmail" value="' + esc(cl.email) + '"></div></div>' +
      '<div class="form-row"><label>حجم مجاز (GB)</label><div class="ctl"><input type="number" id="uQuota" value="' + (cl.totalGB || 0) + '" min="0"></div></div>' +
      '<div class="form-row"><label>تاریخ انقضا</label><div class="ctl"><input type="date" id="uExp" value="' + exp + '"></div></div>' +
      '<div class="form-row"><label>فعال</label><div class="ctl"><label class="check"><input type="checkbox" id="uEnabled"' + (cl.enabled ? " checked" : "") + "> فعال باشد</label></div></div>" +
      '<div class="copy-row"><label style="width:90px">لینک اشتراک</label><input type="text" readonly value="' + esc(cl.subUrl) + '">' +
        '<button class="btn mini" data-copy="' + esc(cl.subUrl) + '" type="button">کپی</button></div>',
      [{ label: "ذخیره", primary: true, fn: async () => {
          const payload = {
            email: $("uEmail").value.trim(), totalGB: Number($("uQuota").value || 0),
            enabled: $("uEnabled").checked,
            expiryTime: $("uExp").value ? new Date($("uExp").value + "T23:59:59").getTime() : 0,
          };
          await api("PUT", "/api/inbounds/" + cl.inboundId + "/clients/" + cl.id, payload);
          toast("ذخیره شد", "ok");
          renderUsers().catch(() => {});
        } }, { label: "انصراف", fn: () => {} }]);
  }

  /* ============================================================
     server / xray
  ============================================================ */
  async function renderServer() {
    const res = await api("GET", "/api/xray/status");
    const xs = res.status;
    S.xrayStatus = xs;
    $("pageBody").innerHTML =
      '<div class="note blue">همه کانفیگ‌های پیش‌فرض روی یک شنونده مشترک در <b>پورت 443</b> سرو می‌شوند: ' +
        "VLESS Reality درگاه اصلی است و بقیه پروتکل‌ها (TLS، WebSocket، gRPC، XHTTP، HTTPUpgrade، VMess، Trojan) از طریق همان پورت 443 پاسخ می‌گیرند.</div>" +
      '<div class="cards">' +
        '<div class="card"><div class="val ' + (xs.running ? "green" : "red") + '">' + (xs.running ? "روشن" : (xs.installed ? "خاموش" : "نصب نیست")) + '</div><div class="lbl">وضعیت Xray</div></div>' +
        '<div class="card"><div class="val">' + (xs.pid || "—") + '</div><div class="lbl">PID</div></div>' +
        '<div class="card"><div class="val">443</div><div class="lbl">پورت کانفیگ‌ها</div></div>' +
        '<div class="card"><div class="val" style="font-size:15px">' + (xs.running ? fmtUptime(xs.uptime) : "—") + '</div><div class="lbl">مدت اجرا</div></div>' +
      "</div>" +
      '<div class="toolbar">' +
        '<button class="btn primary" data-act="xrayAction" data-a="restart" type="button">ریستارت Xray</button>' +
        '<button class="btn ok" data-act="xrayAction" data-a="start" type="button">روشن کردن</button>' +
        '<button class="btn danger" data-act="xrayAction" data-a="stop" type="button">خاموش کردن</button>' +
        '<button class="btn" data-act="xrayConfig" type="button">نمایش کانفیگ Xray</button>' +
        '<span class="grow"></span><button class="btn" data-act="serverRefresh" type="button">بازخوانی</button>' +
      "</div>" +
      (xs.error ? '<div class="note red">آخرین خطا: ' + esc(xs.error) + "</div>" : "") +
      '<div class="box"><div class="box-title">اطلاعات</div><div class="box-body"><div class="kv">' +
        '<div class="k">فایل اجرایی</div><div class="v rl">' + esc(xs.binary || "پیدا نشد") + "</div>" +
        '<div class="k">فایل کانفیگ</div><div class="v rl">' + esc(xs.configPath) + "</div>" +
        '<div class="k">پورت API آمار</div><div class="v rl">127.0.0.1:' + xs.apiPort + "</div>" +
      "</div></div></div>" +
      '<div class="box"><div class="box-title">لاگ Xray</div><div class="box-body"><div class="log">' + esc(xs.log || "(خالی)") + "</div></div></div>";
  }

  /* ============================================================
     locations
  ============================================================ */
  async function renderLocations() {
    const res = await api("GET", "/api/locations");
    S.locations = res.locations || [];
    S.catalog = res.catalog || [];
    drawLocations();
  }

  function drawLocations() {
    $("pageBody").innerHTML =
      '<div class="note">لوکیشن فقط یک برچسب و آدرس اتصال برای کانفیگ‌ها است. اگر سرور شما یک آدرس دارد، همان لوکیشن اصلی کافی است. ' +
        "<b>آدرس</b> خالی یعنی از آدرس سرور تنظیم‌شده در تنظیمات استفاده شود.</div>" +
      '<div class="toolbar"><button class="btn primary" data-act="locNew" type="button">لوکیشن جدید</button>' +
        '<span class="grow"></span><button class="btn" data-act="locRefresh" type="button">بازخوانی</button></div>' +
      '<div class="table-wrap"><table class="tbl"><thead><tr>' +
        "<th>کد</th><th>نام</th><th>آدرس (Endpoint)</th><th>SNI</th><th>کانفیگ‌ها</th><th>وضعیت</th><th>عملیات</th>" +
      "</tr></thead><tbody>" +
      S.locations.map((l) =>
        "<tr><td>" + esc(l.flag) + " <b>" + esc(l.code) + "</b></td><td>" + esc(l.name) + "</td>" +
        '<td class="rl">' + esc(l.endpoint || "(آدرس سرور)") + "</td><td>" + esc(l.sni || "—") + "</td>" +
        "<td>" + l.configCount + "</td>" +
        '<td><span class="badge ' + (l.enabled ? "ok" : "off") + '">' + (l.enabled ? "فعال" : "غیرفعال") + "</span></td>" +
        '<td class="actions"><button class="btn mini" data-act="locEdit" data-id="' + esc(l.id) + '" type="button">ویرایش</button>' +
          '<button class="btn mini" data-act="locToggle" data-id="' + esc(l.id) + '" type="button">' + (l.enabled ? "غیرفعال" : "فعال") + "</button>" +
          (S.locations.length > 1 ? '<button class="btn mini danger" data-act="locDel" data-id="' + esc(l.id) + '" type="button">حذف</button>' : "") +
        "</td></tr>").join("") +
      "</tbody></table></div>";
  }

  function openLocationModal(loc) {
    const isEdit = !!loc;
    const ob = (loc && loc.outbound) || { type: "direct", address: "", port: 0, user: "", pass: "" };
    const catOpts = '<option value="">— انتخاب از لیست کشورها —</option>' +
      S.catalog.map((c) => '<option value="' + esc(c.code) + '" data-name="' + esc(c.name) + '" data-flag="' + esc(c.flag) + '">' + esc(c.flag) + " " + esc(c.name) + " (" + esc(c.code) + ")</option>").join("");
    openModal(isEdit ? "ویرایش لوکیشن" : "لوکیشن جدید",
      (isEdit ? "" : '<div class="form-row"><label>کشور</label><div class="ctl"><select id="lCat">' + catOpts + "</select></div></div>") +
      '<div class="form-row"><label>کد</label><div class="ctl"><input type="text" id="lCode" value="' + esc(isEdit ? loc.code : "") + '" placeholder="DE"></div></div>' +
      '<div class="form-row"><label>نام</label><div class="ctl"><input type="text" id="lName" value="' + esc(isEdit ? loc.name : "") + '" placeholder="Germany"></div></div>' +
      '<div class="form-row"><label>پرچم</label><div class="ctl"><input type="text" id="lFlag" value="' + esc(isEdit ? loc.flag : "🌐") + '"></div></div>' +
      '<div class="form-row"><label>آدرس اتصال</label><div class="ctl"><input type="text" id="lEndpoint" value="' + esc(isEdit ? loc.endpoint : "") + '" placeholder="خالی = آدرس سرور"></div></div>' +
      '<div class="form-row"><label>SNI</label><div class="ctl"><input type="text" id="lSni" value="' + esc(isEdit ? (loc.sni || "") : "") + '" placeholder="خالی = آدرس اتصال"></div></div>' +
      '<div class="form-row"><label>فعال</label><div class="ctl"><label class="check"><input type="checkbox" id="lEnabled"' + (!isEdit || loc.enabled ? " checked" : "") + "> فعال باشد</label></div></div>",
      [{ label: isEdit ? "ذخیره" : "افزودن", primary: true, fn: async () => {
          const payload = {
            code: $("lCode").value.trim().toUpperCase(), name: $("lName").value.trim(),
            flag: $("lFlag").value.trim() || "🌐", endpoint: $("lEndpoint").value.trim(),
            sni: $("lSni").value.trim(), enabled: $("lEnabled").checked,
            outbound: { type: ob.type, address: "", port: 0, user: "", pass: "" },
          };
          if (!payload.code || !payload.name) { toast("کد و نام لازم است", "err"); return false; }
          if (isEdit) await api("PUT", "/api/locations/" + loc.id, payload);
          else await api("POST", "/api/locations", payload);
          toast("ذخیره شد", "ok");
          renderLocations().catch(() => {});
        } }, { label: "انصراف", fn: () => {} }]);
    const cat = $("lCat");
    if (cat) cat.addEventListener("change", () => {
      const o = cat.options[cat.selectedIndex];
      if (!o || !o.value) return;
      $("lCode").value = o.value; $("lName").value = o.dataset.name || ""; $("lFlag").value = o.dataset.flag || "🌐";
    });
  }

  /* ============================================================
     keep-alive
  ============================================================ */
  async function renderKeep() {
    $("pageBody").innerHTML =
      '<div class="note">سرورهای InstaBox بعد از ۳۰ دقیقه بی‌کاری متوقف می‌شوند. این بخش یک عامل (agent) کوچک را هر ۶۰ ثانیه اجرا می‌کند ' +
        "که از طریق SDK اینستاباکس یک دستور ساده روی سرور می‌فرستد تا سرور روشن بماند.</div>" +
      '<div class="box"><div class="box-title">وضعیت</div><div class="box-body"><div class="kv" id="keepKv"></div>' +
        '<div class="toolbar" style="margin:10px 0 0">' +
          '<button class="btn primary" data-act="keepAction" data-a="start" type="button">روشن کردن</button>' +
          '<button class="btn danger" data-act="keepAction" data-a="stop" type="button">خاموش کردن</button>' +
          '<button class="btn" data-act="keepAction" data-a="restart" type="button">ریستارت</button>' +
          '<button class="btn" data-act="keepRefresh" type="button">بازخوانی</button>' +
        "</div></div></div>" +
      '<div class="box"><div class="box-title">تنظیمات InstaBox</div><div class="box-body">' +
        '<div class="form-row"><label>کلید API</label><div class="ctl"><input type="password" id="keepKey" autocomplete="off" placeholder="خالی = حفظ کلید ذخیره‌شده"></div></div>' +
        '<div class="form-row"><label>نام سرور (Box)</label><div class="ctl"><input type="text" id="keepBox" placeholder="نام دقیق سرور در instabox.sh"></div></div>' +
        '<div class="form-row"><label>فاصله (ثانیه)</label><div class="ctl"><input type="number" id="keepInterval" min="10" value="60"></div></div>' +
        '<div style="text-align:left"><button class="btn primary" data-act="keepSave" type="button">ذخیره و اعمال</button></div>' +
      "</div></div>" +
      '<div class="box"><div class="box-title">لاگ عامل</div><div class="box-body"><div class="log" id="keepLog">در حال بارگذاری...</div></div></div>';
    await refreshKeep(true);
  }

  async function refreshKeep(fillInputs) {
    const res = await api("GET", "/api/keepalive/status");
    const s = res.status;
    S.keepStatus = s;
    const kv = $("keepKv");
    if (!kv) return;
    kv.innerHTML =
      '<div class="k">وضعیت</div><div class="v"><span class="badge ' + (s.running ? "ok" : "off") + '">' + (s.running ? "روشن" : "خاموش") + "</span>" + (s.pid ? " · PID " + s.pid : "") + "</div>" +
      '<div class="k">نام سرور</div><div class="v">' + esc(s.boxName || "(تنظیم نشده)") + "</div>" +
      '<div class="k">فاصله</div><div class="v">' + s.interval + " ثانیه</div>" +
      '<div class="k">کلید API</div><div class="v">' + (s.hasKey ? "ذخیره شده " + esc(s.apiKeyMasked) : "تنظیم نشده") + "</div>" +
      '<div class="k">کتابخانه instabox-sdk</div><div class="v">' + (s.instaboxSdk ? "نصب است" : "نصب نیست (در اولین اجرا خودکار نصب می‌شود)") + "</div>";
    $("keepLog").textContent = s.log || "(هنوز خروجی نداریم — دکمه روشن کردن را بزنید)";
    if (fillInputs) {
      $("keepBox").value = s.boxName || "";
      $("keepInterval").value = s.interval || 60;
      $("keepKey").value = "";
      $("keepKey").placeholder = s.hasKey ? "ذخیره شده: " + s.apiKeyMasked + " (خالی = بدون تغییر)" : "کلید API را وارد کنید";
    }
  }

  /* ============================================================
     terminal
  ============================================================ */
  async function renderTerminal() {
    $("pageBody").innerHTML =
      '<div class="toolbar">' +
        ["STATUS", "INBOUNDS", "CLIENTS", "XRAY LOG", "XRAY RESTART", "IP", "HELP"].map((c) =>
          '<button class="btn mini" data-act="termCmd" data-cmd="' + esc(c) + '" type="button">' + esc(c) + "</button>").join("") +
      "</div>" +
      '<div class="log term-out" id="termOut"></div>' +
      '<div class="term-line"><span>C:\\PANEL&gt;</span><input type="text" id="termIn" autocomplete="off" spellcheck="false"></div>';
    S.termHist = []; S.termPos = -1;
    termPrint("ServerPanel 1.01 — دستورات آماده بالا را بزنید یا دستور را تایپ کنید.");
    const input = $("termIn");
    input.addEventListener("keydown", async (e) => {
      if (e.key === "ArrowUp") { e.preventDefault(); if (S.termPos < S.termHist.length - 1) { S.termPos++; input.value = S.termHist[S.termHist.length - 1 - S.termPos] || ""; } return; }
      if (e.key === "ArrowDown") { e.preventDefault(); if (S.termPos > 0) { S.termPos--; input.value = S.termHist[S.termHist.length - 1 - S.termPos] || ""; } else { S.termPos = -1; input.value = ""; } return; }
      if (e.key !== "Enter") return;
      const raw = input.value.trim();
      input.value = "";
      if (!raw) return;
      S.termHist.push(raw); S.termPos = -1;
      await runTerm(raw);
    });
    input.focus();
  }
  function termPrint(text) {
    const out = $("termOut");
    if (!out) return;
    out.textContent += (out.textContent ? "\n" : "") + text;
    out.scrollTop = out.scrollHeight;
  }
  async function runTerm(raw) {
    termPrint("C:\\PANEL>" + raw);
    try {
      const res = await api("POST", "/api/terminal", { cmd: raw });
      if (res.clear) { $("termOut").textContent = ""; return; }
      if (res.output !== undefined) termPrint(String(res.output));
      else if (res.status) termPrint("Xray: " + (res.status.running ? "روشن pid " + res.status.pid : (res.status.installed ? "خاموش" : "نصب نیست")));
    } catch (e) { termPrint("ERROR: " + e.message); }
  }

  /* ============================================================
     settings
  ============================================================ */
  async function renderSettings() {
    const res = await api("GET", "/api/settings");
    const s = res.settings;
    S.settings = s;
    const theme = localStorage.getItem("sp_theme") || "ega";
    const allUrl = res.subBase + "/sub/all/" + s.subToken;
    $("pageBody").innerHTML =
      '<div class="box"><div class="box-title">آدرس و مشخصات پنل</div><div class="box-body">' +
        '<div class="form-row"><label>نام سایت</label><div class="ctl"><input type="text" id="sSiteName" value="' + esc(s.siteName) + '"></div></div>' +
        '<div class="form-row"><label>آدرس سرور (Host)</label><div class="ctl"><input type="text" id="sHost" value="' + esc(s.host) + '" placeholder="auto یا دامنه/آی‌پی"><div class="hint">این آدرس در لینک کانفیگ‌ها قرار می‌گیرد. اگر خالی یا auto باشد، از همان آدرسی که با آن وارد پنل شده‌اید استفاده می‌شود.</div></div></div>' +
        '<div class="form-row"><label>آدرس اشتراک (Sub base)</label><div class="ctl"><input type="text" id="sSubBase" value="' + esc(s.subBase) + '" placeholder="خالی = آدرس فعلی پنل"></div></div>' +
        '<div class="form-row"><label>مقصد Reality</label><div class="ctl"><input type="text" id="sRealityDest" value="' + esc(s.realityDest) + '" placeholder="www.cloudflare.com:443"><div class="hint">برای تغییر مقصد باید کانفیگ Reality را دوباره بسازید.</div></div></div>' +
      "</div></div>" +
      '<div class="box"><div class="box-title">حالت گیت‌وی HTTPS (برای InstaBox)</div><div class="box-body">' +
        '<div class="form-row"><label>دامنه گیت‌وی</label><div class="ctl"><input type="text" id="sGwHost" value="' + esc(s.gatewayHost || "") + '" placeholder="8444-xxxx.instabox.tech"><div class="hint">در سرورهای InstaBox آدرس عمومی با HTTPS است؛ TLS در گیت‌وی تمام می‌شود. اگر این دامنه را وارد کنید، همه لینک‌ها روی همین دامنه و پورت 443 ساخته می‌شوند.</div></div></div>' +
        '<div class="form-row"><label>پورت داخلی گیت‌وی</label><div class="ctl"><input type="number" id="sGwPort" min="0" max="65535" value="' + (s.gatewayPort || 0) + '"><div class="hint">پورتی که در سرور به گیت‌وی اختصاص یافته (مثلاً 8444). صفر = حالت عادی پورت 443.</div></div></div>' +
      "</div></div>" +
      '<div class="box"><div class="box-title">رمز عبور مدیر</div><div class="box-body">' +
        '<div class="form-row"><label>راهنمای رمز</label><div class="ctl"><input type="text" id="sHint" value="' + esc(s.passwordHint) + '"></div></div>' +
        '<div class="form-row"><label>رمز جدید</label><div class="ctl"><input type="password" id="sNewPass" autocomplete="new-password" placeholder="خالی = بدون تغییر"><div class="hint">حداقل ۴ کاراکتر.</div></div></div>' +
      "</div></div>" +
      '<div class="box"><div class="box-title">ظاهر</div><div class="box-body">' +
        '<div class="form-row"><label>رنگ‌ها</label><div class="ctl"><select id="sTheme">' +
          [["ega", "EGA پیش‌فرض (آبی/فیروزه‌ای)"], ["cga", "CGA سیاه و سفید"], ["green", "مانیتور سبز"], ["amber", "مانیتور کهربایی"]].map((t) =>
            '<option value="' + t[0] + '"' + (theme === t[0] ? " selected" : "") + ">" + t[1] + "</option>").join("") + "</select></div></div>" +
        '<div class="form-row"><label>خطوط CRT</label><div class="ctl"><label class="check"><input type="checkbox" id="sCrt"' + (localStorage.getItem("sp_crt") === "1" ? " checked" : "") + "> نمایش خطوط اسکن</label></div></div>" +
      "</div></div>" +
      '<div class="box"><div class="box-title">توکن اشتراک کل پنل</div><div class="box-body">' +
        '<div class="copy-row"><input type="text" readonly value="' + esc(allUrl) + '">' +
          '<button class="btn mini primary" data-copy="' + esc(allUrl) + '" type="button">کپی</button>' +
          '<button class="btn mini danger" data-act="rotateToken" type="button">تغییر توکن</button></div>' +
      "</div></div>" +
      '<div style="text-align:left"><button class="btn primary" data-act="saveSettings" type="button">ذخیره تنظیمات</button></div>';
  }

  /* ============================================================
     delegated actions
  ============================================================ */
  document.addEventListener("click", (e) => {
    const copyEl = e.target.closest("[data-copy]");
    if (copyEl) {
      e.preventDefault();
      copyText(copyEl.getAttribute("data-copy"));
      return;
    }
  });

  $("pageBody").addEventListener("click", async (e) => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const act = el.dataset.act;
    const err = (ex) => toast(ex.message || String(ex), "err");
    try {
      if (act === "go") return go(el.dataset.page);
      if (act === "xrayStart") {
        const res = await api("POST", "/api/xray/start", {});
        if (res.ok) toast("Xray روشن شد", "ok"); else toast(res.error || "روشن نشد", "err");
        refreshTop(); return go(S.page);
      }
      if (act === "cfgRefresh") return renderConfigs();
      if (act === "cfgCopyAll") {
        const links = filteredConfigs().filter((c) => c.format !== "wg-conf").map((c) => c.link);
        if (!links.length) return toast("لینکی وجود ندارد", "err");
        return copyText(links.join("\n"));
      }
      if (act === "cfgView") {
        const res = await api("GET", "/api/inbounds/" + el.dataset.inb + "/link?clientId=" + el.dataset.cl);
        return showConfigViewer(res.config);
      }
      if (act === "cfgDownload") {
        const c = S.viewer;
        if (!c) return;
        downloadText("serverpanel-" + c.templateId + "-" + c.port + (c.format === "wg-conf" ? ".conf" : ".txt"), c.link);
        return toast("ذخیره شد", "ok");
      }
      if (act === "userNew") return openUserModal(null);
      if (act === "userRefresh") return renderUsers();
      if (act === "userEdit") {
        const cl = S.clients.find((c) => c.id === el.dataset.id);
        return openUserModal(cl);
      }
      if (act === "userLink") {
        const res = await api("GET", "/api/inbounds/" + el.dataset.inb + "/link?clientId=" + el.dataset.cl);
        return copyText(res.config.link);
      }
      if (act === "serverRefresh") return renderServer();
      if (act === "xrayAction") {
        const a = el.dataset.a;
        const res = await api("POST", "/api/xray/" + a, {});
        if (res.ok === false) toast(res.error || "عملیات ناموفق", "err"); else toast("انجام شد", "ok");
        refreshTop();
        return renderServer();
      }
      if (act === "xrayConfig") {
        const res = await api("GET", "/api/xray/config");
        const txt = JSON.stringify(res.config, null, 2);
        return openModal("کانفیگ Xray", '<textarea class="mono" rows="18" readonly>' + esc(txt) + "</textarea>" +
          '<div style="margin-top:6px"><button class="btn" data-copy="' + esc(txt) + '" type="button">کپی کانفیگ</button></div>',
          [{ label: "بستن", primary: true, fn: () => {} }]);
      }
      if (act === "locNew") return openLocationModal(null);
      if (act === "locRefresh") return renderLocations();
      if (act === "locEdit") return openLocationModal(S.locations.find((l) => l.id === el.dataset.id));
      if (act === "locToggle") { await api("POST", "/api/locations/" + el.dataset.id + "/toggle", {}); return renderLocations(); }
      if (act === "locDel") {
        const loc = S.locations.find((l) => l.id === el.dataset.id);
        if (!loc) return;
        return confirmBox("حذف لوکیشن", "لوکیشن " + loc.name + " و " + loc.configCount + " کانفیگ آن حذف شود؟", async () => {
          await api("DELETE", "/api/locations/" + loc.id);
          toast("حذف شد", "ok");
          renderLocations().catch(() => {});
        });
      }
      if (act === "keepRefresh") return refreshKeep(false);
      if (act === "keepSave") {
        const payload = { boxName: $("keepBox").value.trim(), interval: Number($("keepInterval").value || 60) };
        const key = $("keepKey").value.trim();
        if (key) payload.apiKey = key;
        await api("POST", "/api/keepalive/configure", payload);
        toast("ذخیره شد", "ok");
        return refreshKeep(true);
      }
      if (act === "keepAction") {
        const res = await api("POST", "/api/keepalive/" + el.dataset.a, {});
        toast(res.ok === false ? (res.error || "ناموفق") : "انجام شد", res.ok === false ? "err" : "ok");
        return refreshKeep(false);
      }
      if (act === "termCmd") { const input = $("termIn"); if (input) { input.value = el.dataset.cmd; input.focus(); } return runTerm(el.dataset.cmd); }
      if (act === "saveSettings") {
        const payload = {
          siteName: $("sSiteName").value.trim() || "ServerPanel",
          host: $("sHost").value.trim() || "auto",
          subBase: $("sSubBase").value.trim(),
          realityDest: $("sRealityDest").value.trim() || "www.cloudflare.com:443",
          gatewayHost: $("sGwHost").value.trim(),
          gatewayPort: Number($("sGwPort").value || 0),
          passwordHint: $("sHint").value.trim(),
        };
        const np = $("sNewPass").value;
        if (np) payload.password = np;
        const res = await api("PUT", "/api/settings", payload);
        if (res.token) { S.token = res.token; localStorage.setItem("sp_token", res.token); }
        applyTheme($("sTheme").value);
        document.body.classList.toggle("crt-on", $("sCrt").checked);
        localStorage.setItem("sp_crt", $("sCrt").checked ? "1" : "0");
        toast("تنظیمات ذخیره شد", "ok");
        refreshTop();
        return renderSettings();
      }
      if (act === "rotateToken") {
        return confirmBox("تغییر توکن اشتراک", "توکن عوض می‌شود و لینک اشتراک قبلی از کار می‌افتد. ادامه؟", async () => {
          await api("PUT", "/api/settings", { rotateSubToken: true });
          toast("توکن عوض شد", "ok");
          renderSettings().catch(() => {});
        });
      }
    } catch (ex) { err(ex); }
  });

  /* ============================================================
     themes
  ============================================================ */
  function applyTheme(name) {
    document.body.classList.remove("theme-cga", "theme-green", "theme-amber");
    if (name && name !== "ega") document.body.classList.add("theme-" + name);
    localStorage.setItem("sp_theme", name || "ega");
  }
  const savedTheme = localStorage.getItem("sp_theme");
  if (savedTheme) applyTheme(savedTheme);
  if (localStorage.getItem("sp_crt") === "1") document.body.classList.add("crt-on");

  /* ============================================================
     boot
  ============================================================ */
  async function boot() {
    try {
      const li = await fetch("/api/login-info").then((r) => r.json());
      loginInfo = li;
      if (li.siteName) $("loginTopTitle").textContent = li.siteName.toUpperCase() + " ADMIN WORKSTATION";
    } catch (e) { /* keep defaults */ }
    try {
      const sess = await fetch("/api/session", { headers: S.token ? { Authorization: "Bearer " + S.token } : {} }).then((r) => r.json());
      if (sess.authenticated) {
        if (sess.siteName) $("loginTopTitle").textContent = sess.siteName.toUpperCase() + " ADMIN WORKSTATION";
        enterApp();
        return;
      }
    } catch (e) { /* ignore */ }
    showLogin();
  }
  boot();
})();
