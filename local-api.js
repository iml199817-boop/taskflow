"use strict";
/* Standalone mode: the same API the Flask server offers, but stored in this browser (localStorage). */
(function () {
  const KEY = "taskflow.local.v1";
  const DIGITS = "۰۱۲۳۴۵۶۷۸۹";
  const PRIORITIES = ["low", "mid", "high"];
  let memory = null; // fallback when storage is blocked

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return memory || { tasks: [], plans: [], nextId: 1, seeded: false };
  }
  function save(db) {
    memory = db;
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {}
  }

  const pad = (n) => String(n).padStart(2, "0");
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const isoOffset = (back) => { const d = new Date(); d.setDate(d.getDate() - back); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

  function normalizeDate(v) {
    v = String(v || "").replace(/[۰-۹]/g, (c) => DIGITS.indexOf(c)).replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 1632).trim().replace(/-/g, "/");
    const m = v.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
    if (!m) return null;
    const [y, mo, d] = [+m[1], +m[2], +m[3]];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return `${String(y).padStart(4, "0")}/${pad(mo)}/${pad(d)}`;
  }
  const fail = (msg) => { throw new Error(msg); };

  function seed(db) {
    if (db.seeded) return;
    const jfmt = new Intl.DateTimeFormat("en-u-ca-persian-nu-latn", { timeZone: "UTC", year: "numeric", month: "numeric", day: "numeric" });
    const at = (n) => {
      const t = new Date(); const u = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()) + n * 86400000;
      const p = {}; jfmt.formatToParts(new Date(u)).forEach((x) => (p[x.type] = x.value));
      return `${String(p.relatedYear || p.year).padStart(4, "0")}/${pad(p.month)}/${pad(p.day)}`;
    };
    const t = (title, priority, category, due, done) => db.tasks.push({
      id: db.nextId++, title, completed: done ? 1 : 0, completed_at: done ? todayISO() : null,
      priority, category, due_date: due || null });
    t("ارسال گزارش پروژه", "high", "work", at(5));
    t("مرور درس‌های این هفته", "mid", "study", at(2));
    t("پیاده‌روی صبحگاهی", "low", "health", at(1));
    t("خرید هدیه‌ی تولد", "mid", "personal");
    t("تماس با دوست قدیمی", "low", "personal", null, true);
    const p = (title, n, done) => db.plans.push({ id: db.nextId++, title, plan_date: at(n), done: done ? 1 : 0 });
    p("جلسه‌ی هفتگی تیم", 1); p("شروع کتاب جدید", 3); p("مهمانی تولد", 8); p("تحویل تمرین", -2, true);
    db.seeded = true;
  }

  function collection(db, name, id, method, body) {
    const list = db[name], isTask = name === "tasks";
    if (method === "GET" && id == null) {
      return isTask
        ? [...list].sort((a, b) => a.completed - b.completed || b.id - a.id)
        : [...list].sort((a, b) => (a.plan_date < b.plan_date ? -1 : a.plan_date > b.plan_date ? 1 : a.id - b.id));
    }
    if (method === "POST") {
      const title = String(body.title || "").trim();
      if (!title) fail(isTask ? "عنوان کار خالی است" : "عنوان یا تاریخ نامعتبر است");
      let row;
      if (isTask) {
        const due = body.due_date ? normalizeDate(body.due_date) : null;
        row = { id: db.nextId++, title: title.slice(0, 200), completed: 0, completed_at: null,
          priority: PRIORITIES.includes(body.priority) ? body.priority : "mid",
          category: String(body.category || "personal").slice(0, 30), due_date: due };
      } else {
        const date = normalizeDate(body.plan_date);
        if (!date) fail("عنوان یا تاریخ نامعتبر است");
        row = { id: db.nextId++, title: title.slice(0, 200), plan_date: date, done: 0 };
      }
      list.push(row);
      return row;
    }
    const i = list.findIndex((r) => r.id === id);
    if (method === "DELETE") { if (i >= 0) list.splice(i, 1); return null; }
    if (method === "PATCH") {
      if (i < 0) fail("پیدا نشد");
      const r = list[i];
      if ("title" in body) { const t = String(body.title || "").trim(); if (!t) fail("عنوان خالی است"); r.title = t.slice(0, 200); }
      if (isTask) {
        if (PRIORITIES.includes(body.priority)) r.priority = body.priority;
        if ("category" in body) r.category = String(body.category || "personal").slice(0, 30);
        if ("due_date" in body) {
          const d = body.due_date ? normalizeDate(body.due_date) : null;
          if (body.due_date && !d) fail("تاریخ نامعتبر است");
          r.due_date = d;
        }
        if ("completed" in body) { r.completed = body.completed ? 1 : 0; r.completed_at = body.completed ? todayISO() : null; }
      } else {
        if ("plan_date" in body) { const d = normalizeDate(body.plan_date); if (!d) fail("تاریخ نامعتبر است"); r.plan_date = d; }
        if ("done" in body) r.done = body.done ? 1 : 0;
      }
      return r;
    }
    fail("درخواست نامعتبر است");
  }

  function stats(db) {
    const total = db.tasks.length, done = db.tasks.filter((t) => t.completed).length;
    const weekly = [];
    for (let i = 6; i >= 0; i--) {
      const day = isoOffset(i);
      weekly.push({ date: day, count: db.tasks.filter((t) => t.completed_at === day).length });
    }
    return { total, done, remaining: total - done, progress: total ? Math.round((done / total) * 100) : 0, plans: db.plans.length, weekly };
  }

  window.localApi = async function (url, method, body) {
    method = method || "GET"; body = body || {};
    const db = load();
    seed(db);
    let out;
    const m = url.match(/^\/api\/(tasks|plans)(?:\/(\d+))?$/);
    if (m) out = collection(db, m[1], m[2] ? Number(m[2]) : null, method, body);
    else if (url === "/api/stats") out = stats(db);
    else if (url === "/api/me") out = { user: { username: "local", guest: false } };
    else fail("درخواست نامعتبر است");
    save(db);
    return out === undefined ? null : JSON.parse(JSON.stringify(out));
  };

  window.localBackup = {
    export() {
      const db = load();
      const blob = new Blob([JSON.stringify(db, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `taskflow-backup-${todayISO()}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    async import(file) {
      const data = JSON.parse(await file.text());
      if (!data || !Array.isArray(data.tasks) || !Array.isArray(data.plans)) throw new Error("فایل پشتیبان معتبر نیست");
      data.nextId = Math.max(data.nextId || 1, ...data.tasks.map((t) => t.id + 1), ...data.plans.map((p) => p.id + 1), 1);
      data.seeded = true;
      save(data);
    },
  };
})();
