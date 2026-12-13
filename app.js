"use strict";
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fa = (n) => String(n).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]);

const AUTH_FREE = ["/api/login", "/api/register", "/api/guest"];
async function api(url, method = "GET", body) {
  if (window.TASKFLOW_LOCAL) return window.localApi(url, method, body);
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", "X-TaskFlow": "1" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && !AUTH_FREE.includes(url)) showAuth();
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "خطا در ارتباط با سرور");
  }
  return res.status === 204 ? null : res.json();
}

let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };

const openDlg = (el) => (typeof el.showModal === "function" ? el.showModal() : el.setAttribute("open", ""));
const closeDlg = (el) => (typeof el.close === "function" ? el.close() : el.removeAttribute("open"));

/* ---------- Jalali calendar helpers (built on Intl, no library) ---------- */
const MONTHS = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
const jfmt = new Intl.DateTimeFormat("en-u-ca-persian-nu-latn", { timeZone: "UTC", year: "numeric", month: "numeric", day: "numeric" });
const DAY = 86400000;

function toJ(date) {
  const p = {};
  jfmt.formatToParts(date).forEach((x) => (p[x.type] = x.value));
  return { y: +(p.relatedYear || p.year), m: +p.month, d: +p.day };
}
const ord = (j) => j.y * 372 + (j.m - 1) * 31 + j.d;
const pad = (n) => String(n).padStart(2, "0");
const key = (y, m, d) => `${y}/${pad(m)}/${pad(d)}`;

function localToday() {
  const n = new Date();
  return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()));
}
function jToDate(y, m, d) {
  const target = ord({ y, m, d });
  const offset = m <= 6 ? (m - 1) * 31 : 186 + (m - 7) * 30;
  let date = new Date(Date.UTC(y + 621, 2, 20) + (offset + d - 1) * DAY);
  for (let i = 0; i < 10; i++) {
    const diff = target - ord(toJ(date));
    if (diff === 0) break;
    date = new Date(date.getTime() + Math.sign(diff) * DAY);
  }
  return date;
}
function monthDays(y, m) {
  const first = jToDate(y, m, 1);
  let n = 0, d = first;
  while (toJ(d).m === m) { n++; d = new Date(d.getTime() + DAY); }
  return { count: n, startCol: (first.getUTCDay() + 1) % 7 }; // Saturday = column 0
}

/* ---------- state ---------- */
const nowJ = toJ(localToday());
const state = {
  tasks: [], plans: [], draftDue: null, inviteRequired: false, filter: "all", search: "",
  jy: nowJ.y, jm: nowJ.m, selected: key(nowJ.y, nowJ.m, nowJ.d),
};
const CAT = { personal: "شخصی", work: "کاری", study: "یادگیری", health: "سلامت" };
const PRI = { high: "مهم", mid: "متوسط", low: "کم" };

/* ---------- routing ---------- */
const VIEWS = ["tasks", "planning", "reports"];
function route() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "tasks";
  VIEWS.forEach((n) => ($("#view-" + n).hidden = n !== v));
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("active", a.dataset.view === v));
  if (v === "reports") loadReports();
}
window.addEventListener("hashchange", route);

/* ---------- tasks ---------- */
const dueText = (k) => { const [, m, d] = k.split("/").map(Number); return `${fa(d)} ${MONTHS[m - 1]}`; };
const daysUntil = (k) => { const [y, m, d] = k.split("/").map(Number); return Math.round((jToDate(y, m, d).getTime() - localToday().getTime()) / DAY); };
const CAL_ICON = '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/></svg>';

function dueHtml(t) {
  if (!t.due_date) return `<button class="icon" data-act="date" aria-label="تعیین تاریخ" title="تعیین تاریخ">${CAL_ICON}</button>`;
  const n = daysUntil(t.due_date), late = n < 0 && !t.completed;
  const cls = t.completed ? "" : late ? " late" : n === 0 ? " today" : n <= 2 ? " soon" : "";
  const txt = late ? `عقب‌افتاده · ${dueText(t.due_date)}` : n === 0 ? "امروز" : n === 1 ? "فردا" : dueText(t.due_date);
  return `<button class="tag due${cls}" data-act="date" title="تغییر تاریخ">${txt}</button>`;
}

function renderTasks() {
  const total = state.tasks.length;
  const done = state.tasks.filter((t) => t.completed).length;
  $("#taskStats").innerHTML =
    `<span class="pill">کل<b>${fa(total)}</b></span><span class="pill">انجام‌شده<b>${fa(done)}</b></span><span class="pill">مانده<b>${fa(total - done)}</b></span>`;

  const q = state.search.trim().toLowerCase();
  const rows = state.tasks.filter((t) =>
    (state.filter === "all" || (state.filter === "done") === !!t.completed) &&
    (!q || t.title.toLowerCase().includes(q)));

  $("#taskList").innerHTML = rows.length
    ? rows.map((t) => `
      <li class="item ${t.completed ? "done" : ""}" data-id="${t.id}">
        <button class="check" data-act="toggle" aria-label="تغییر وضعیت"><svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg></button>
        <span class="title" data-act="edit" title="دوبار کلیک برای ویرایش">${esc(t.title)}</span>
        ${dueHtml(t)}
        <span class="tag p-${esc(t.priority || "mid")}">${PRI[t.priority] || "متوسط"}</span>
        <span class="tag">${esc(CAT[t.category] || t.category || "شخصی")}</span>
        <button class="icon del" data-act="del" aria-label="حذف">✕</button>
      </li>`).join("")
    : `<li class="empty">${total ? "کاری با این فیلتر پیدا نشد." : "هنوز کاری ثبت نکرده‌ای. اولین کار را بالا بنویس."}</li>`;
}

async function loadTasks() { state.tasks = await api("/api/tasks"); renderTasks(); renderPlanning(); }

$("#taskForm").addEventListener("submit", guard(async (e) => {
  e.preventDefault();
  const title = $("#taskTitle").value.trim();
  if (!title) return;
  await api("/api/tasks", "POST", { title, priority: $("#taskPriority").value, category: $("#taskCategory").value, due_date: state.draftDue });
  $("#taskTitle").value = "";
  state.draftDue = null;
  updateDueBtn();
  await loadTasks();
}));

const updateDueBtn = () => { $("#dueBtn").textContent = state.draftDue ? dueText(state.draftDue) : "+ تاریخ"; };
$("#dueBtn").onclick = () => openPicker(state.draftDue, (v) => { state.draftDue = v; updateDueBtn(); });

$("#filters").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  state.filter = b.dataset.f;
  document.querySelectorAll("#filters button").forEach((x) => x.classList.toggle("on", x === b));
  renderTasks();
});
$("#search").addEventListener("input", (e) => { state.search = e.target.value; renderTasks(); });

function inlineEdit(span, save) {
  const old = span.textContent;
  span.contentEditable = "true";
  span.focus();
  document.getSelection().selectAllChildren(span);
  const finish = (commit) => {
    span.contentEditable = "false";
    span.onblur = span.onkeydown = null;
    const val = span.textContent.trim();
    if (commit && val && val !== old) save(val); else span.textContent = old;
  };
  span.onblur = () => finish(true);
  span.onkeydown = (ev) => {
    if (ev.key === "Enter") { ev.preventDefault(); span.blur(); }
    if (ev.key === "Escape") { span.onblur = null; finish(false); }
  };
}

$("#taskList").addEventListener("click", guard(async (e) => {
  const li = e.target.closest(".item"); if (!li) return;
  const id = li.dataset.id, act = e.target.closest("[data-act]")?.dataset.act;
  if (act === "toggle") {
    const t = state.tasks.find((x) => x.id == id);
    await api(`/api/tasks/${id}`, "PATCH", { completed: !t.completed });
    await loadTasks();
  } else if (act === "del") {
    await api(`/api/tasks/${id}`, "DELETE");
    await loadTasks();
    toast("کار حذف شد");
  } else if (act === "date") {
    const t = state.tasks.find((x) => x.id == id);
    openPicker(t.due_date, guard(async (v) => {
      await api(`/api/tasks/${id}`, "PATCH", { due_date: v });
      await loadTasks();
    }));
  }
}));
$("#taskList").addEventListener("dblclick", (e) => {
  const span = e.target.closest('[data-act="edit"]'); if (!span) return;
  const id = span.closest(".item").dataset.id;
  inlineEdit(span, guard(async (val) => { await api(`/api/tasks/${id}`, "PATCH", { title: val }); await loadTasks(); }));
});

/* ---------- planning ---------- */
const RING_L = 2 * Math.PI * 15;
// far (10 days) -> near (today): mint -> mango -> hot pink
const RING_STOPS = ["#2EE6A6", "#FFC53D", "#FF3D81"].map((h) => [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16)));
function ringColor(daysLeft) {
  const t = 1 - Math.min(Math.max(daysLeft, 0), 10) / 10;
  const k = t * (RING_STOPS.length - 1);
  const i = Math.min(Math.floor(k), RING_STOPS.length - 2), f = k - i;
  const [a, b] = [RING_STOPS[i], RING_STOPS[i + 1]];
  return `rgb(${a.map((v, n) => Math.round(v + (b[n] - v) * f)).join(",")})`;
}

function renderCalendar() {
  $("#calTitle").textContent = `${MONTHS[state.jm - 1]} ${fa(state.jy)}`;
  const { count, startCol } = monthDays(state.jy, state.jm);
  const first = jToDate(state.jy, state.jm, 1).getTime();
  const todayMs = localToday().getTime();
  const byDay = {};
  const addTo = (k, done) => (byDay[k] = byDay[k] || []).push({ done });
  state.plans.forEach((p) => addTo(p.plan_date, p.done));
  state.tasks.forEach((t) => t.due_date && addTo(t.due_date, t.completed));

  let html = "<span></span>".repeat(startCol);
  for (let d = 1; d <= count; d++) {
    const k = key(state.jy, state.jm, d);
    const diff = Math.round((first + (d - 1) * DAY - todayMs) / DAY);
    const list = byDay[k] || [];
    let cls = "day", extra = "";
    if (k === state.selected) cls += " sel";
    if (diff === 0) cls += " today";
    if (diff < 0) cls += " past";
    if (list.length && diff < 0) {
      const ok = list.every((p) => p.done);
      cls += " hasmk";
      extra = `<i class="mk ${ok ? "ok" : "no"}">${ok ? "\u2713" : "\u2715"}</i>`;
    } else if (list.length && diff <= 10) {
      const c = ringColor(diff), p = Math.min(list.length / 5, 1);
      extra = `<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="15" fill="none" stroke="${c}" stroke-opacity=".22" stroke-width="4.5"/><circle cx="20" cy="20" r="15" fill="none" stroke="${c}" stroke-width="4.5" stroke-linecap="round" stroke-dasharray="${RING_L}" stroke-dashoffset="${RING_L * (1 - p)}" transform="rotate(-90 20 20)"/></svg>`;
    }
    html += `<button class="${cls}" data-key="${k}" type="button">${extra}<span>${fa(d)}</span></button>`;
  }
  $("#calGrid").innerHTML = html;
}

function renderDay() {
  const [y, m, d] = state.selected.split("/").map(Number);
  $("#dayTitle").textContent = `برنامه‌های ${fa(d)} ${MONTHS[m - 1]} ${fa(y)}`;
  const rows = [
    ...state.plans.filter((p) => p.plan_date === state.selected).map((p) => ({ kind: "plan", id: p.id, title: p.title, done: !!p.done })),
    ...state.tasks.filter((t) => t.due_date === state.selected).map((t) => ({ kind: "task", id: t.id, title: t.title, done: !!t.completed })),
  ];
  $("#planList").innerHTML = rows.length
    ? rows.map((r) => `
      <li class="item ${r.done ? "done" : ""}" data-id="${r.id}" data-kind="${r.kind}">
        <button class="check" data-act="toggle" aria-label="تغییر وضعیت"><svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg></button>
        <span class="title" data-act="edit" title="دوبار کلیک برای ویرایش">${esc(r.title)}</span>
        ${r.kind === "task" ? '<span class="tag">کار</span>' : ""}
        <button class="icon del" data-act="del" aria-label="حذف">✕</button>
      </li>`).join("")
    : `<li class="empty">برنامه‌ای برای این روز نداری.</li>`;
}

const renderPlanning = () => { renderCalendar(); renderDay(); };
async function loadPlans() { state.plans = await api("/api/plans"); renderPlanning(); }

function shiftMonth(delta) {
  state.jm += delta;
  if (state.jm > 12) { state.jm = 1; state.jy++; }
  if (state.jm < 1) { state.jm = 12; state.jy--; }
  renderCalendar();
}
$("#prevMonth").onclick = () => shiftMonth(-1);
$("#nextMonth").onclick = () => shiftMonth(1);
$("#todayBtn").onclick = () => {
  state.jy = nowJ.y; state.jm = nowJ.m; state.selected = key(nowJ.y, nowJ.m, nowJ.d);
  renderPlanning();
};
$("#calGrid").addEventListener("click", (e) => {
  const b = e.target.closest(".day"); if (!b) return;
  state.selected = b.dataset.key;
  renderPlanning();
});

$("#planForm").addEventListener("submit", guard(async (e) => {
  e.preventDefault();
  const title = $("#planTitle").value.trim();
  if (!title) return;
  await api("/api/plans", "POST", { title, plan_date: state.selected });
  $("#planTitle").value = "";
  await loadPlans();
}));
$("#planList").addEventListener("click", guard(async (e) => {
  const li = e.target.closest(".item"); if (!li) return;
  const act = e.target.closest("[data-act]")?.dataset.act, id = li.dataset.id, task = li.dataset.kind === "task";
  const base = task ? "/api/tasks" : "/api/plans";
  if (act === "toggle") {
    const cur = task ? state.tasks.find((x) => x.id == id).completed : state.plans.find((x) => x.id == id).done;
    await api(`${base}/${id}`, "PATCH", task ? { completed: !cur } : { done: !cur });
  } else if (act === "del") {
    await api(`${base}/${id}`, "DELETE");
    toast(task ? "کار حذف شد" : "برنامه حذف شد");
  } else return;
  await Promise.all([loadPlans(), loadTasks()]);
}));
$("#planList").addEventListener("dblclick", (e) => {
  const span = e.target.closest('[data-act="edit"]'); if (!span) return;
  const li = span.closest(".item"), id = li.dataset.id, base = li.dataset.kind === "task" ? "/api/tasks" : "/api/plans";
  inlineEdit(span, guard(async (val) => {
    await api(`${base}/${id}`, "PATCH", { title: val });
    await Promise.all([loadPlans(), loadTasks()]);
  }));
});

/* ---------- date picker dialog ---------- */
const dlg = $("#dateDialog");
const pk = { y: 0, m: 0, value: null, done: null };
function openPicker(current, done) {
  const [y, m] = current ? current.split("/").map(Number) : [nowJ.y, nowJ.m];
  Object.assign(pk, { y, m, value: current, done });
  renderPicker();
  openDlg(dlg);
}
function renderPicker() {
  $("#pkTitle").textContent = `${MONTHS[pk.m - 1]} ${fa(pk.y)}`;
  const { count, startCol } = monthDays(pk.y, pk.m);
  const todayKey = key(nowJ.y, nowJ.m, nowJ.d);
  let html = "<span></span>".repeat(startCol);
  for (let d = 1; d <= count; d++) {
    const k = key(pk.y, pk.m, d);
    html += `<button type="button" class="day${k === pk.value ? " sel" : ""}${k === todayKey ? " today" : ""}" data-key="${k}"><span>${fa(d)}</span></button>`;
  }
  $("#pkGrid").innerHTML = html;
}
function pickDone(v) { closeDlg(dlg); if (pk.done) pk.done(v); }
function pkShift(delta) {
  pk.m += delta;
  if (pk.m > 12) { pk.m = 1; pk.y++; }
  if (pk.m < 1) { pk.m = 12; pk.y--; }
  renderPicker();
}
$("#pkPrev").onclick = () => pkShift(-1);
$("#pkNext").onclick = () => pkShift(1);
$("#pkGrid").addEventListener("click", (e) => { const b = e.target.closest(".day"); if (b) pickDone(b.dataset.key); });
dlg.addEventListener("click", (e) => {
  if (e.target === dlg) return closeDlg(dlg);
  const q = e.target.closest("[data-q]")?.dataset.q; if (!q) return;
  if (q === "close") return closeDlg(dlg);
  if (q === "none") return pickDone(null);
  const t = toJ(new Date(localToday().getTime() + (q === "tomorrow" ? DAY : 0)));
  pickDone(key(t.y, t.m, t.d));
});

/* ---------- reports ---------- */
function weekdayName(iso) {
  return new Date(iso + "T00:00:00Z").toLocaleDateString("fa-IR", { weekday: "long", timeZone: "UTC" });
}

function renderChart(weekly) {
  const W = 640, H = 260, L = 34, R = 14, T = 18, B = 34;
  const max = Math.max(3, ...weekly.map((w) => w.count));
  const x = (i) => L + (i * (W - L - R)) / (weekly.length - 1);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const pts = weekly.map((w, i) => [x(i), y(w.count)]);
  const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  const area = `${line} L${x(weekly.length - 1)} ${H - B} L${L} ${H - B} Z`;
  let grid = "";
  for (let v = 0; v <= max; v += Math.ceil(max / 4)) {
    grid += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${fa(v)}</text>`;
  }
  const labels = weekly.map((w, i) => `<text x="${x(i)}" y="${H - 10}" text-anchor="middle">${weekdayName(w.date)}</text>`).join("");
  const dots = weekly.map((w, i) =>
    `<circle cx="${pts[i][0]}" cy="${pts[i][1]}" r="5" fill="var(--surface)" stroke="var(--chart)" stroke-width="2.5"><title>${weekdayName(w.date)}: ${fa(w.count)} کار انجام‌شده</title></circle>`).join("");
  $("#chart").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="نمودار فعالیت هفتگی">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--chart)" stop-opacity=".28"/><stop offset="1" stop-color="var(--chart)" stop-opacity="0"/></linearGradient></defs>
    ${grid}<path d="${area}" fill="url(#g)"/><path d="${line}" fill="none" stroke="var(--chart)" stroke-width="3" stroke-linejoin="round"/>${dots}${labels}</svg>`;
}

function renderRing(p) {
  const r = 62, c = 2 * Math.PI * r;
  $("#ring").innerHTML = `<svg viewBox="0 0 160 160">
    <circle cx="80" cy="80" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="14"/>
    <circle cx="80" cy="80" r="${r}" fill="none" stroke="var(--primary)" stroke-width="14" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p / 100)}" transform="rotate(-90 80 80)"/>
    <text x="80" y="90" text-anchor="middle">${fa(p)}٪</text></svg>`;
}

const loadReports = guard(async () => {
  const s = await api("/api/stats");
  $("#statGrid").innerHTML = [
    ["کل کارها", s.total], ["انجام‌شده", s.done], ["باقی‌مانده", s.remaining], ["برنامه‌های ثبت‌شده", s.plans],
  ].map(([label, n]) => `<div class="card stat"><b>${fa(n)}</b><span>${label}</span></div>`).join("");
  renderChart(s.weekly);
  renderRing(s.progress);
});

/* ---------- auth ---------- */
let authMode = "login";
function setAuthMode(mode) {
  authMode = mode;
  document.querySelectorAll("#authTabs button").forEach((b) => b.classList.toggle("on", b.dataset.t === mode));
  $("#authSubmit").textContent = mode === "login" ? "ورود" : "ساخت حساب";
  $("#auPass").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("#auInviteRow").hidden = !(mode === "register" && state.inviteRequired);
  $("#authErr").textContent = "";
}

function showAuth() {
  document.body.classList.remove("authed");
  $("#auth").hidden = false;
  state.tasks = [];
  state.plans = [];
  renderTasks();
  renderPlanning();
  fetch("/api/config").then((r) => r.json()).then((c) => {
    state.inviteRequired = !!c.invite_required;
    setAuthMode(authMode);
  }).catch(() => {});
}

function applyUser(user) {
  $("#userName").textContent = user.guest ? "مهمان" : user.username;
  $("#saveAcctBtn").hidden = !user.guest;
  $("#guestNote").hidden = !user.guest;
  state.guest = !!user.guest;
}

function enterApp(user) {
  $("#auth").hidden = true;
  document.body.classList.add("authed");
  applyUser(user);
  $("#authForm").reset();
  $("#authErr").textContent = "";
  route();
  guard(loadTasks)();
  guard(loadPlans)();
}

$("#authTabs").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) setAuthMode(b.dataset.t);
});
$("#authForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#authErr").textContent = "";
  try {
    const body = { username: $("#auUser").value, password: $("#auPass").value };
    if (authMode === "register") body.invite = $("#auInvite").value;
    const res = await api(authMode === "login" ? "/api/login" : "/api/register", "POST", body);
    enterApp(res.user);
  } catch (err) {
    $("#authErr").textContent = err.message;
  }
});
$("#logoutBtn").onclick = guard(async () => {
  if (state.guest && !confirm("اگه خارج بشی، دیگه به کارهای حالت مهمان دسترسی نداری. اول حساب بسازی؟ (برای ساخت حساب، لغو رو بزن)")) return;
  await api("/api/logout", "POST");
  showAuth();
});

/* guest mode: hidden account + demo data, upgradable to a real account */
async function seedDemo() {
  const at = (n) => { const t = toJ(new Date(localToday().getTime() + n * DAY)); return key(t.y, t.m, t.d); };
  const tasks = [
    { title: "ارسال گزارش پروژه", priority: "high", category: "work", due_date: at(5) },
    { title: "مرور درس‌های این هفته", priority: "mid", category: "study", due_date: at(2) },
    { title: "پیاده‌روی صبحگاهی", priority: "low", category: "health", due_date: at(1) },
    { title: "خرید هدیه‌ی تولد", priority: "mid", category: "personal" },
  ];
  for (const t of tasks) await api("/api/tasks", "POST", t);
  const done = await api("/api/tasks", "POST", { title: "تماس با دوست قدیمی", priority: "low", category: "personal" });
  await api(`/api/tasks/${done.id}`, "PATCH", { completed: true });
  for (const [title, n] of [["جلسه‌ی هفتگی تیم", 1], ["شروع کتاب جدید", 3], ["مهمانی تولد", 8]]) {
    await api("/api/plans", "POST", { title, plan_date: at(n) });
  }
  const past = await api("/api/plans", "POST", { title: "تحویل تمرین", plan_date: at(-2) });
  await api(`/api/plans/${past.id}`, "PATCH", { done: true });
}

$("#guestBtn").onclick = guard(async () => {
  $("#authErr").textContent = "";
  const res = await api("/api/guest", "POST");
  await seedDemo();
  enterApp(res.user);
});

const upDlg = $("#upgradeDialog");
const openUpgrade = () => { $("#upErr").textContent = ""; openDlg(upDlg); };
$("#saveAcctBtn").onclick = openUpgrade;
$("#guestNoteBtn").onclick = openUpgrade;
$("#upCancel").onclick = () => closeDlg(upDlg);
$("#upForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const res = await api("/api/upgrade", "POST", { username: $("#upUser").value, password: $("#upPass").value });
    closeDlg(upDlg);
    $("#upForm").reset();
    applyUser(res.user);
    toast("حساب ذخیره شد");
  } catch (err) {
    $("#upErr").textContent = err.message;
  }
});

/* ---------- theme + boot ---------- */
$("#themeBtn").onclick = () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("tf-theme", next); } catch (e) {}
};

$("#todayLabel").textContent = new Date().toLocaleDateString("fa-IR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
(async function boot() {
  if (window.TASKFLOW_LOCAL) {
    document.body.classList.add("local");
    $("#backupBtn").onclick = () => window.localBackup.export();
    $("#restoreBtn").onclick = () => $("#restoreFile").click();
    $("#restoreFile").addEventListener("change", guard(async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      await window.localBackup.import(file);
      e.target.value = "";
      await Promise.all([loadTasks(), loadPlans()]);
      toast("بازگردانی انجام شد");
    }));
    enterApp({ username: "local", guest: false });
    return;
  }
  try {
    const me = await api("/api/me");
    enterApp(me.user);
  } catch (e) {
    if (!document.body.classList.contains("authed")) showAuth();
  }
})();
