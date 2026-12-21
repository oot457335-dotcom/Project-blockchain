// หน้าเว็บ: สลับบทบาท อาจารย์ / นักศึกษา / Blockchain / Nodes / สถิติ / ตรวจสอบ
const ui = { view: decodeURIComponent(location.hash.slice(1)) || "teacher:t1", data: null, open: new Map(), shown: null, stash: new Map(), sel: {}, last: {}, filter: "all", lab: false, enter: "view", verify: null, openBlocks: new Set(), openRounds: new Set() };

// ---------- ตัวช่วย ----------
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const short = (h, n = 8) => (h ? `${String(h).slice(0, n)}…${String(h).slice(-4)}` : "-");
const fmt = (t) => (t ? new Date(t * 1000).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" }) : "-");
const badge = (cls, text) => `<span class="badge ${cls}">${esc(text)}</span>`;
const TX_LABEL = { SYSTEM_REGISTER: "ลงทะเบียนระบบ", NODE_REGISTER: "ลงทะเบียน Node", TEACHER_REGISTER: "ลงทะเบียนอาจารย์", RUBRIC_LOCK: "ล็อก Rubric", SUBMIT: "ส่งงาน", AI_RESULT: "ผลตรวจ AI", GRADE_CONFIRM: "อาจารย์ยืนยันคะแนน", APPEAL: "ยื่นอุทธรณ์", APPEAL_RESOLVE: "ตอบอุทธรณ์", NODE_PENALTY: "ลงโทษ Node" };
function left(t) {
  const d = t - ui.data.now;
  if (d <= 0) return "เลยกำหนดแล้ว";
  const h = Math.floor(d / 3600), m = Math.floor((d % 3600) / 60);
  return h >= 24 ? `อีก ${Math.floor(h / 24)} วัน ${h % 24} ชม.` : `อีก ${h} ชม. ${m} นาที`;
}
// แถบสีประจำ Hash: Hash เดียวกันได้สีชุดเดียวกันเสมอ จึงเทียบด้วยตาได้
function fp(h) {
  if (!/^[0-9a-f]{20,}$/i.test(String(h ?? ""))) return "";
  const cells = [0, 1, 2, 3, 4].map((i) => {
    const v = parseInt(String(h).slice(i * 4, i * 4 + 4), 16);
    return `<i style="background:${/^0+$/.test(h) ? "#b9b0be" : `hsl(${v % 360} 48% ${36 + ((v >> 8) % 34)}%)`}"></i>`;
  }).join("");
  return `<span class="fp" aria-hidden="true">${cells}</span>`;
}
const hash = (h, n) => `<span class="hash">${fp(h)}<span class="mono">${n ? short(h, n) : esc(h)}</span></span>`;
const isOpen = (key, def) => `data-key="${esc(key)}" ${(ui.open.has(key) ? ui.open.get(key) : def) ? "open" : ""}`;
// แบนเนอร์ทิวเขา: สีเปลี่ยนตามหมวดของหน้า
const HILLS = `<svg class="hills" viewBox="0 0 1200 160" preserveAspectRatio="none" aria-hidden="true">
  <path opacity=".22" d="M0 92C90 70 150 84 240 74s150-36 250-22 150 34 250 12 160-40 260-24 140 20 200 4v116H0z"/>
  <path opacity=".3" d="M0 116c110-18 170 8 280-4s170-34 280-18 170 26 270 8 150-58 230-52 100 30 140 34v76H0z"/>
  <path opacity=".42" d="M0 138c140-14 210 10 330 2s190-26 300-14 170 12 260-14 130-62 190-58 80 26 120 34v72H0z"/>
  <path opacity=".5" d="M560 160c110-6 190-10 280-34s140-44 200-40 110 30 160 40v34z"/></svg>`;
const head = (title, html, figures = "", action = "") => `<header class="banner b-${esc(ui.view.split(":")[0])}">${HILLS}<div class="banner-text"><h1>${esc(title)}</h1><p>${html}</p></div>${figures ? `<div class="figures">${figures}</div>` : ""}${action}</header>`;
const avatar = (name, cls = "") => `<span class="avatar ${cls}" aria-hidden="true">${esc(String(name).replace(/^(อ\.|ดร\.|ผศ\.|รศ\.|ศ\.)+/g, "").replace(/^[เแโใไ]/, "").slice(0, cls ? 2 : 1))}</span>`;
const facts = (list) => `<dl class="facts">${list.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
const people = (kind, list, count) => `<nav class="people" aria-label="เลือกผู้ใช้">${list.map(([id, name]) => { const key = `${kind}:${id}`, n = count?.(id); return `<button data-view="${esc(key)}" class="${ui.view === key ? "active" : ""}" ${ui.view === key ? 'aria-current="page"' : ""}>${avatar(name)}${esc(name)}${n ? `<span class="count" title="รอดำเนินการ">${n}</span>` : ""}</button>`; }).join("")}</nav>`;
// การ์ดในรายการด้านซ้าย กดแล้วแสดงรายละเอียดด้านขวา
const item = (key, sel, title, sub, badges, name) => `<button class="item ${key === sel ? "active" : ""}" data-select="${esc(key)}" ${key === sel ? 'aria-current="true"' : ""}>${name ? avatar(name) : ""}<span class="item-main"><b>${esc(title)}</b><span class="muted">${sub}</span><span class="badges">${badges}</span></span></button>`;
// ลืมค่าที่กรอกค้างไว้ เมื่อส่งสำเร็จแล้ว
function forget(id) { ui.stash.delete(`${ui.view}|${id}`); document.getElementById(id)?.removeAttribute("data-keep"); }
const figure = (value, label, hot) => `<div class="${hot ? "hot" : ""}"><b>${value}</b>${esc(label)}</div>`;
const openAppeal = (s) => ui.data.appeals.find((p) => p.submissionId === s.id && !p.chain?.resolved && !s.grades.some((g) => g.appealId === p.id));
const needsTeacher = (s) => !!(s.aiError || (s.aiReport && !s.grades.length) || openAppeal(s));
const statusBadge = (st) => (st === "committed" ? badge("ok", "อยู่ใน Block แล้ว") : st === "pending" ? badge("warn", "รอเข้า Block") : badge("bad", "ไม่อยู่บน Chain"));

function toast(msg, error) {
  const el = $("#toast");
  el.textContent = msg;
  el.className = "toast show" + (error ? " error" : "");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.className = "toast"), error ? 6000 : 3200);
}

async function api(path, body) {
  const res = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function act(btn, fn, okMsg) {
  if (btn) { btn.disabled = true; btn.classList.add("busy"); }
  try {
    const r = await fn();
    if (r?.rounds?.length && prefs.show) await theater(r.rounds);
    toast(r?.message || okMsg || "สำเร็จ", r?.blockStatus === "pending" && r?.rounds?.length);
    ui.verify = null;
    await refresh();
    return r || {};
  } catch (e) {
    toast(e.message, true);
    if (btn) { btn.disabled = false; btn.classList.remove("busy"); }
  }
}

async function refresh() {
  try { ui.data = await api("/api/overview"); }
  catch (e) { ui.data = null; $("#view").innerHTML = `<div class="card"><h2>ติดต่อเซิร์ฟเวอร์ไม่ได้</h2><p>${esc(e.message)}</p><p>รัน <code>npm start</code> แล้วกดโหลดใหม่</p><button data-refresh>โหลดใหม่</button></div>`; return; }
  render();
}

// ---------- ส่วนหัว ----------
const ICON = {
  teacher: '<circle cx="9" cy="5.5" r="3"/><path d="M3 16c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/>',
  student: '<path d="M1.5 7 9 3.5 16.5 7 9 10.5zM4.5 8.7v3.8c2.5 2 6.5 2 9 0V8.7"/>',
  chain: '<rect x="2" y="2" width="6" height="6" rx="1.5"/><rect x="10" y="10" width="6" height="6" rx="1.5"/><path d="M8 5h3.5A1.5 1.5 0 0 1 13 6.5V10"/>',
  nodes: '<circle cx="9" cy="3.5" r="2"/><circle cx="3.5" cy="13.5" r="2"/><circle cx="14.5" cy="13.5" r="2"/><path d="m8 5.3-3.5 6.4M10 5.3l3.5 6.4M5.5 13.5h7"/>',
  stats: '<path d="M3 15.5V9M9 15.5v-13M15 15.5V6"/>',
  verify: '<path d="M9 1.8 15 4v4.5c0 3.7-2.5 6.3-6 7.7-3.5-1.4-6-4-6-7.700V4zM6.300 8.800l2 2 3.500-3.800"/>',
};
const todoOf = (tid) => ui.data.submissions.filter((s) => needsTeacher(s) && ui.data.assignments.some((a) => a.id === s.assignmentId && a.teacherId === tid)).length;
function renderHeader() {
  const d = ui.data;
  const kind = ui.view.split(":")[0];
  const synced = d.nodes.filter((n) => n.inSync).length;
  $("#status").innerHTML = `<span><i class="${synced === d.nodes.length ? "" : "warn"}"></i>Node ซิงก์ ${synced}/${d.nodes.length}</span><span class="ai">AI ${esc(d.aiModel)}</span>`;
  const todo = d.teachers.reduce((x, t) => x + todoOf(t.id), 0);
  const link = (key, label, count) => { const k = key.split(":")[0]; return `<button data-view="${esc(key)}" class="${kind === k ? "active" : ""}" ${kind === k ? 'aria-current="page"' : ""}><span class="ico"><svg viewBox="0 0 18 18" aria-hidden="true">${ICON[k]}</svg></span>${label}${count ? `<span class="count" title="รอดำเนินการ">${count}</span>` : ""}</button>`; };
  $("#roles").innerHTML = link(ui.last.teacher || `teacher:${d.teachers[0].id}`, "อาจารย์", todo) + link(ui.last.student || `student:${d.students[0].studentId}`, "นักศึกษา") +
    link("chain", "Blockchain") + link("nodes", "Nodes") + link("stats", "สถิติ") + link("verify", "ตรวจสอบ");
  $("#timebar").innerHTML = `
    <span class="clock"><span class="muted">เวลาระบบ</span> <b>${fmt(d.now)}</b></span>
    <span class="joined" role="group" aria-label="เลื่อนเวลาเพื่อสาธิต"><button data-advance="1">+1 ชม.</button><button data-advance="24">+1 วัน</button><button data-advance="168">+7 วัน</button></span>
    <span class="spacer"></span>
    <label class="switch"><input type="checkbox" role="switch" data-automine ${d.autoMine ? "checked" : ""}> สร้าง Block อัตโนมัติ</label>
    <button class="${d.pending.length ? "primary" : ""}" data-addblock ${d.pending.length ? "" : "disabled"}>Add block${d.pending.length ? ` (รอ ${d.pending.length})` : ""}</button>`;
}

// ---------- อาจารย์ ----------
function criteriaRow(c = {}) {
  return `<div class="criteria-row"><input placeholder="ชื่อเกณฑ์" aria-label="ชื่อเกณฑ์" class="c-name" value="${esc(c.name)}"><input placeholder="คำอธิบาย" aria-label="คำอธิบายเกณฑ์" class="c-desc" value="${esc(c.description)}">
    <input type="number" min="1" placeholder="เต็ม" aria-label="คะแนนเต็ม" class="c-max" value="${esc(c.maxScore)}"><button type="button" data-remove-criterion aria-label="ลบเกณฑ์">✕</button></div>`;
}
const rubricList = (a) => `<details ${isOpen(`rubric:${a.id}`)}><summary>ดูเกณฑ์ตรวจ ${a.rubric.criteria.length} ข้อ</summary><ul class="rubric">${a.rubric.criteria.map((c) => `<li><b>${esc(c.name)}</b> (${c.maxScore} คะแนน) <span class="muted">${esc(c.description)}</span></li>`).join("")}</ul></details>`;

// ตารางให้คะแนน: เห็นคะแนนและความเห็นของ AI ข้างช่องกรอก พร้อมผลรวมสด
function scoreForm(a, s, values, cls) {
  const ai = s.aiReport?.scores || [];
  const max = a.rubric.criteria.reduce((x, c) => x + Number(c.maxScore), 0);
  return `<div class="tw"><table data-sum><tr><th>เกณฑ์และความเห็น AI</th><th>AI ให้</th><th>คะแนนของอาจารย์</th></tr>${a.rubric.criteria.map((c, i) => `<tr><td><b>${esc(c.name)}</b><div class="muted">${esc(ai[i]?.feedback)}</div></td><td class="nw">${ai[i]?.score ?? "-"}</td>
    <td><div class="grade"><div class="slide-box" style="--ai:${(ai[i]?.score ?? 0) / c.maxScore}">${ai[i] ? `<span class="ai-mark" title="AI ให้ ${ai[i].score}"></span>` : ""}<input type="range" class="slide" data-for="${cls}-${i}" min="0" max="${c.maxScore}" step="1" aria-label="เลื่อนคะแนน ${esc(c.name)}"></div><span class="nw"><input type="number" id="${cls}-${i}" data-ai="${ai[i]?.score ?? ""}" data-keep aria-label="คะแนน ${esc(c.name)}" class="score ${cls}" min="0" max="${c.maxScore}" value="${values?.[i] ?? ""}"> / ${c.maxScore}</span><span class="diff"></span></div></td></tr>`).join("")}
    <tr class="total"><td>รวม</td><td>${s.aiReport?.total ?? "-"}</td><td class="nw"><output></output> / ${max}</td></tr></table></div>`;
}
const aiNote = (s) => `<div><p class="muted">${esc(s.aiReport.summary)}</p><p class="muted">ตรวจโดย ${esc(s.aiReport.model)} ${s.aiOnChain ? badge("ok", "Hash รายงานอยู่ใน Block") : badge("warn", "รายงานรอเข้า Block")}</p></div>`;

function aiBlock(s) {
  if (s.aiError) return `<p>${badge("bad", "AI ตรวจไม่สำเร็จ")} ${esc(s.aiError)}</p><div><button data-retry-ai="${s.id}">ให้ AI ตรวจอีกครั้ง</button></div>`;
  if (!s.aiReport) return `<p class="muted">ยังไม่มีผลตรวจจาก AI</p>`;
  const r = s.aiReport;
  return `<div class="tw"><table><tr><th>เกณฑ์</th><th>AI ให้</th><th>ความเห็น AI</th></tr>${r.scores.map((x) => `<tr><td>${esc(x.criterion)}</td><td class="nw">${x.score} / ${x.max}</td><td class="muted">${esc(x.feedback)}</td></tr>`).join("")}
    <tr class="total"><td>รวม</td><td>${r.total}</td><td></td></tr></table></div>${aiNote(s)}`;
}

function gradeHistory(s) {
  if (!s.grades.length) return "";
  return `<div class="tw"><table><tr><th>ครั้งที่</th><th>คะแนน</th><th>เวลาที่เซ็น</th><th>ทันกำหนด</th><th>สถานะ</th></tr>${s.grades.map((g, i) => {
    const c = s.chainGrades[i];
    return `<tr><td>${g.version}${g.appealId ? " " + badge("warn", "อุทธรณ์") : ""}</td><td><b>${g.total}</b>${g.comment ? `<div class="muted">${esc(g.comment)}</div>` : ""}</td>
      <td>${c ? fmt(c.at) : "-"}</td><td>${c ? (c.onTime ? badge("ok", "ทัน") : badge("bad", "ช้า")) : "-"}</td><td>${c ? badge("ok", "อยู่ใน Block") : badge("warn", "รอเข้า Block")}</td></tr>`;
  }).join("")}</table></div>`;
}

const createForm = () => `<h2>สร้างงานใหม่</h2><p class="muted">กำหนดเกณฑ์ตรวจ แล้วล็อกลง Blockchain ก่อนเปิดรับงาน</p>
  <form class="stack" id="create-form" data-keep>
    <div class="formgrid"><label class="field wide">ชื่องาน<input name="title" placeholder="เช่น การบ้านที่ 1: Sorting" required></label>
      <label class="field">ส่งภายใน (ชม.)<input name="deadlineHours" type="number" min="0.1" step="0.1" value="24"></label>
      <label class="field">ตรวจให้เสร็จหลังปิดรับ (ชม.)<input name="gradeHoursAfter" type="number" min="0.1" step="0.1" value="72"></label></div>
    <div><div class="criteria-row head"><span>เกณฑ์</span><span>คำอธิบายให้ AI ใช้ตรวจ</span><span>คะแนนเต็ม</span></div>
    <div id="criteria">${criteriaRow({ name: "ความถูกต้องของโค้ด", description: "โปรแกรมทำงานถูกต้องตามโจทย์", maxScore: 40 })}${criteriaRow({ name: "การอธิบายแนวคิด", description: "อธิบายอัลกอริทึมและเหตุผลชัดเจน", maxScore: 30 })}${criteriaRow({ name: "ความเป็นระเบียบ", description: "ตั้งชื่อตัวแปร คอมเมนต์ จัดรูปแบบ", maxScore: 30 })}</div></div>
    <div class="row between"><button type="button" data-add-criterion>+ เพิ่มเกณฑ์</button><button class="primary" type="submit">ล็อก Rubric ลง Blockchain</button></div></form>`;

function assignmentDetail(a, subs) {
  return `<div class="row between"><h2>${esc(a.title)}</h2>${statusBadge(a.status)}</div>
    ${facts([["ปิดรับ", `${fmt(a.deadline)}<br><span class="muted">${left(a.deadline)}</span>`], ["ยืนยันคะแนนภายใน", fmt(a.gradeDeadline)], ["Hash Rubric", hash(a.rubricHash, 8)]])}
    <h3>เกณฑ์ตรวจ</h3><div class="tw"><table><tr><th>เกณฑ์</th><th>คำอธิบาย</th><th>คะแนนเต็ม</th></tr>${a.rubric.criteria.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.description)}</td><td>${c.maxScore}</td></tr>`).join("")}</table></div>
    <p class="muted">${subs.length ? `มีนักศึกษาส่งแล้ว ${subs.length} คน เลือกชื่อจากรายการเพื่อตรวจ` : "ยังไม่มีนักศึกษาส่งงาน"}</p>`;
}

function submissionDetail(s, a) {
  const st = ui.data.students.find((x) => x.studentId === s.studentId);
  const appeal = openAppeal(s);
  const latest = s.grades[s.grades.length - 1];
  return `<div class="row between"><div class="row">${avatar(st?.name)}<div><h2>${esc(st?.name)}</h2><p class="muted">${esc(s.studentId)} · ${esc(a.title)}</p></div></div>
      <div class="row">${s.chain ? (s.chain.onTime ? badge("ok", "ส่งตรงเวลา") : badge("bad", "ส่งช้า")) : statusBadge(s.status)}${latest ? badge("info", `${latest.total} คะแนน`) : badge("warn", s.aiReport ? "รอยืนยันคะแนน" : "รอ AI ตรวจ")}</div></div>
    ${facts([["ส่งเมื่อ", fmt(s.receivedAt)], ["ไฟล์งาน", `<a href="/api/submissions/${s.id}/file">${esc(s.fileName)}</a>`], ["Hash ไฟล์", hash(s.fileHash, 8)]])}
    ${s.aiReport && !s.grades.length ? `${scoreForm(a, s, s.aiReport.scores.map((x) => x.score), `c-${s.id.slice(0, 12)}`)}${aiNote(s)}
      <label class="field">ความเห็นถึงนักศึกษา<textarea id="cm-${s.id}" data-keep placeholder="ไม่บังคับ"></textarea></label>
      <div><button class="primary" data-confirm="${s.id}">ยืนยันและเซ็นคะแนน</button></div>` : ""}
    ${appeal && latest ? `<h3>คำขออุทธรณ์ ${statusBadge(appeal.status)}</h3><p class="quote">${esc(appeal.reason)}</p>
      ${scoreForm(a, s, latest.breakdown.map((x) => x.score), `a-${appeal.id.slice(0, 12)}`)}<label class="field">คำตอบถึงนักศึกษา<textarea id="ac-${appeal.id}" data-keep></textarea></label>
      <div><button class="primary" data-resolve="${appeal.id}">ตอบอุทธรณ์และเซ็นคะแนน</button></div>` : ""}
    ${!s.aiReport ? aiBlock(s) : ""}
    ${s.grades.length ? `<h3>ประวัติคะแนน</h3>${gradeHistory(s)}${appeal ? "" : `<h3>ผลตรวจจาก AI</h3>${aiBlock(s)}`}` : ""}`;
}

function renderTeacher(tid) {
  const d = ui.data;
  const t = d.teachers.find((x) => x.id === tid);
  const mine = d.assignments.filter((a) => a.teacherId === tid).reverse();
  const subsOf = (a) => d.submissions.filter((s) => s.assignmentId === a.id);
  const all = mine.flatMap(subsOf);
  const todo = all.filter(needsTeacher);
  // ยังไม่ได้เลือก: เปิดงานที่รอดำเนินการก่อน
  const valid = (k) => k === "new" || mine.some((a) => k === `a:${a.id}`) || all.some((s) => k === `s:${s.id}`);
  if (!valid(ui.sel[ui.view])) ui.sel[ui.view] = todo.length ? `s:${todo[0].id}` : mine.length ? `a:${mine[0].id}` : "new";
  const sel = ui.sel[ui.view];
  const sub = all.find((s) => sel === `s:${s.id}`);
  const asg = mine.find((a) => sel === `a:${a.id}` || a.id === sub?.assignmentId);
  const only = ui.filter === "todo";
  const list = mine.map((a) => {
    const subs = subsOf(a).filter((s) => !only || needsTeacher(s));
    if (only && !subs.length) return "";
    return `<div class="itemgroup"><button class="itemhead ${sel === `a:${a.id}` ? "active" : ""}" data-select="a:${a.id}" ${sel === `a:${a.id}` ? 'aria-current="true"' : ""}><b>${esc(a.title)}</b><span class="muted">${left(a.deadline)}</span></button>${subs.map((s) => {
      const st = d.students.find((x) => x.studentId === s.studentId), g = s.grades[s.grades.length - 1];
      return item(`s:${s.id}`, sel, st?.name, `ส่ง ${fmt(s.receivedAt)}`, `${s.chain && !s.chain.onTime ? badge("bad", "ส่งช้า") : ""}${openAppeal(s) ? badge("warn", "มีอุทธรณ์") : ""}${g ? badge("info", `${g.total} คะแนน`) : badge("warn", s.aiError ? "AI ตรวจไม่สำเร็จ" : s.aiReport ? "รอยืนยัน" : "รอ AI ตรวจ")}`, st?.name);
    }).join("") || `<p class="muted none">ยังไม่มีนักศึกษาส่งงาน</p>`}</div>`;
  }).join("");
  return head(t.name, `ได้แต้มโบนัสเมื่อยืนยันคะแนนทันกำหนด (+${d.config.TEACHER_ONTIME_POINTS}) และตอบอุทธรณ์ภายใน 7 วัน (+${d.config.TEACHER_APPEAL_POINTS})`,
    figure(all.filter((s) => s.aiReport && !s.grades.length).length, "รอยืนยันคะแนน") + figure(all.filter(openAppeal).length, "อุทธรณ์รอตอบ") + figure(t.points, "แต้มโบนัส")) +
    people("teacher", d.teachers.map((x) => [x.id, x.name]), todoOf) +
    `<div class="split"><section class="card list" aria-label="รายการงาน"><button class="${sel === "new" ? "" : "primary"}" data-select="new" ${sel === "new" ? "disabled" : ""}>+ สร้างงานใหม่</button>
      <div class="segment" role="group" aria-label="กรองรายการ"><button data-filter="all" aria-pressed="${!only}">ทั้งหมด</button><button data-filter="todo" aria-pressed="${only}">รอดำเนินการ ${todo.length}</button></div>
      ${list || `<p class="empty">${only ? "ไม่มีงานค้าง" : "ยังไม่มีงาน สร้างงานแรกจากแบบฟอร์ม แล้วนักศึกษาจะส่งงานได้ทันที"}</p>`}</section>
    <section class="card detail stack">${sub ? submissionDetail(sub, asg) : asg ? assignmentDetail(asg, subsOf(asg)) : createForm()}</section></div>`;
}

// ---------- นักศึกษา ----------
function steps(s, latest, appeal) {
  const list = [["ส่งงาน", !!s], ["AI ตรวจ", !!s?.aiReport], ["อาจารย์ยืนยัน", !!latest]];
  if (appeal) list.push(["ตอบอุทธรณ์", false]);
  const now = list.findIndex((x) => !x[1]);
  return `<ol class="steps">${list.map(([label, done], i) => `<li class="${done ? "done" : i === now ? "now" : ""}" ${i === now ? 'aria-current="step"' : ""}>${label}</li>`).join("")}</ol>`;
}
function studentDetail(a, s, latest, appeal) {
  const d = ui.data;
  let html = `<div class="row between"><h2>${esc(a.title)}</h2>${!s ? badge(a.deadline > d.now ? "info" : "bad", left(a.deadline)) : s.chain ? (s.chain.onTime ? badge("ok", "ส่งตรงเวลา") : badge("bad", "ส่งช้า")) : statusBadge(s.status)}</div>
    ${facts([["อาจารย์", esc(d.teachers.find((t) => t.id === a.teacherId)?.name)], ["ปิดรับ", fmt(a.deadline)], ...(s ? [["ส่งเมื่อ", fmt(s.receivedAt)]] : [])])}${steps(s, latest, appeal)}`;
  if (!s) return html + `<label class="drop" id="d-${a.id}" data-keep><input type="file" id="f-${a.id}" accept=".pdf,.txt,.md,.py,.js,.ts,.java,.c,.cpp,.h,.cs,.html,.css,.sql,.json,.csv,.php,.go"><b>เลือกไฟล์ หรือลากมาวางที่นี่</b><span class="muted">PDF ข้อความ หรือโค้ด ไม่เกิน 10 MB</span></label>
    <div class="row"><button class="primary" data-submit="${a.id}">ส่งงาน</button><span class="muted">ส่งได้ครั้งเดียว ระบบบันทึก Hash ไฟล์และเวลาส่งลง Blockchain</span></div>${rubricList(a)}`;
  if (latest) {
    const max = latest.breakdown.reduce((x, b) => x + Number(b.max), 0);
    html += `<div class="result"><div class="big"><span data-score="${s.id}">${latest.total}</span> <small>/ ${max}</small></div><div>${badge("ok", "อาจารย์ยืนยันแล้ว")}${latest.comment ? `<p>${esc(latest.comment)}</p>` : ""}</div></div>
      <div class="tw"><table><tr><th>เกณฑ์</th><th>คะแนน</th></tr>${latest.breakdown.map((b) => `<tr><td>${esc(b.criterion)}</td><td class="nw">${b.score} / ${b.max}</td></tr>`).join("")}</table></div>
      <details ${isOpen(`hist:${s.id}`)}><summary>ความเห็นจาก AI และประวัติคะแนน</summary><div class="stack">${aiBlock(s)}${gradeHistory(s)}</div></details>
      ${appeal ? `<p class="quote">ยื่นอุทธรณ์แล้ว รออาจารย์ตอบ</p>` : `<details ${isOpen(`appeal:${s.id}`)}><summary>ไม่เห็นด้วยกับคะแนน? ยื่นอุทธรณ์</summary><div class="stack"><label class="field">เหตุผล<textarea id="r-${s.id}" data-keep placeholder="ระบุเกณฑ์และเหตุผลที่อยากให้ทบทวน"></textarea></label><div><button data-appeal="${s.id}">ยื่นอุทธรณ์</button></div></div></details>`}`;
  } else html += `<p>${s.aiReport ? "AI ตรวจแล้ว รออาจารย์ยืนยันคะแนน" : "รอ AI ตรวจ"}</p>`;
  return html + `<p class="muted">${esc(s.fileName)} ${statusBadge(s.status)} Hash ไฟล์ ${hash(s.fileHash, 10)}</p>${rubricList(a)}`;
}
function renderStudent(sid) {
  const d = ui.data;
  const me = d.students.find((s) => s.studentId === sid);
  const list = d.assignments.filter((a) => a.status === "committed").reverse().map((a) => {
    const s = d.submissions.find((x) => x.assignmentId === a.id && x.studentId === sid);
    return { a, s, latest: s?.grades.filter((g, i) => s.chainGrades[i]).pop(), appeal: s && d.appeals.find((p) => p.submissionId === s.id && !p.chain?.resolved) };
  });
  const todo = list.filter((x) => !x.s);
  if (!list.some((x) => ui.sel[ui.view] === `a:${x.a.id}`)) ui.sel[ui.view] = list.length ? `a:${(todo[0] || list[0]).a.id}` : "";
  const sel = ui.sel[ui.view];
  const cur = list.find((x) => sel === `a:${x.a.id}`);
  return head(me.name, `รหัสแฝงบน Blockchain ${hash(me.pid, 8)}`, figure(todo.length, "งานที่ยังไม่ส่ง") + figure(me.hours, `ชั่วโมงกิจกรรม`)) +
    people("student", d.students.map((s) => [s.studentId, s.name])) +
    (cur ? `<div class="split"><section class="card list" aria-label="รายการงาน"><p class="muted">ส่งงานตรงเวลาได้ชั่วโมงกิจกรรม +${d.config.STUDENT_ONTIME_HOURS}</p>${list.map(({ a, s, latest, appeal }) => item(`a:${a.id}`, sel, a.title, `ปิดรับ ${fmt(a.deadline)}`,
      !s ? badge(a.deadline > d.now ? "info" : "bad", a.deadline > d.now ? "ยังไม่ส่ง" : "เลยกำหนดแล้ว") : appeal ? badge("warn", "รอตอบอุทธรณ์") : latest ? badge("ok", `${latest.total} คะแนน`) : badge("warn", "รอผลตรวจ"))).join("")}</section>
      <section class="card detail stack">${studentDetail(cur.a, cur.s, cur.latest, cur.appeal)}</section></div>`
      : `<div class="card empty"><b>ยังไม่มีงาน</b>เมื่ออาจารย์ล็อกเกณฑ์ตรวจแล้ว งานจะแสดงที่นี่</div>`);
}

// ---------- Blockchain Explorer ----------
function txSummary(tx) {
  const d = tx.data;
  const parts = {
    RUBRIC_LOCK: () => `"${esc(d.title)}" · Hash Rubric ${short(d.rubricHash)}`,
    SUBMIT: () => `ผู้ส่ง ${short(d.studentPid)} · Hash ไฟล์ ${short(d.fileHash)}`,
    AI_RESULT: () => `Hash รายงาน ${short(d.reportHash)} · ${esc(d.model)}`,
    GRADE_CONFIRM: () => `Hash(คะแนน+Salt) ${short(d.gradeCommit)}`,
    APPEAL: () => `Hash เหตุผล ${short(d.reasonHash)}`,
    APPEAL_RESOLVE: () => `คะแนนใหม่ ${short(d.gradeCommit)}`,
    NODE_PENALTY: () => `${d.verdict === "invalid-block" ? "Block ผิดกฎ" : "Block ถูกต้อง"} · ${d.penalties.map((p) => `${p.nodeId} −${p.amount}`).join(", ")}`,
    NODE_REGISTER: () => esc(d.name), TEACHER_REGISTER: () => `Reviewer ID: ${esc(d.id)}`, SYSTEM_REGISTER: () => esc(d.name),
  }[tx.type];
  return parts ? parts() : "";
}

const txLine = (t, cls) => `<div class="tx">${badge(cls, TX_LABEL[t.type] || t.type)} <span class="muted">${txSummary(t)}</span></div>`;
function renderChain() {
  const d = ui.data;
  let html = head("Blockchain", "แถบสีข้าง Hash สร้างจากค่า Hash นั้น Previous Hash จึงต้องมีสีชุดเดียวกับ Block Hash ของ Block ก่อนหน้า",
    figure(d.chain.length, "Block") + figure(d.chain.reduce((x, b) => x + b.transactions.length, 0), "ธุรกรรม"));
  if (d.pending.length) html += `<div class="card attn"><div class="row between"><h2>รอเข้า Block ${d.pending.length} รายการ</h2><button class="primary" data-addblock>Add block</button></div>${d.pending.map((t) => txLine(t, "warn")).join("")}</div>`;
  html += `<div class="segment inline" role="group" aria-label="มุมมอง"><button data-lab="0" aria-pressed="${!ui.lab}">Blockchain จริง</button><button data-lab="1" aria-pressed="${ui.lab}">ห้องทดลอง Hash</button></div>`;
  if (ui.lab) return html + labHTML();
  html += `<div class="chain">`;
  for (const b of [...d.chain].reverse()) {
    const open = ui.openBlocks.has(b.index);
    const c = b.consensus || {};
    html += `<article class="block" data-i="${b.index}"><div class="rail"><b>#${b.index}</b></div><div class="card"><div class="row between"><h3>${b.index === 0 ? "Genesis Block" : `Block #${b.index}`}</h3>${b.index === 0 ? badge("info", "จุดเริ่มต้น") : `<div class="row"><span class="muted">เสนอโดย ${esc(b.proposer)}</span>${badge("ok", `เห็นชอบ ${c.approvals}/${c.eligible}`)}</div>`}</div>
      <div class="kv"><span>Index</span><span class="mono">${b.index}</span><span>Time</span><span>${fmt(b.timestamp)} <span class="muted mono">(${b.timestamp})</span></span>
      <span>Data</span><span>${b.transactions.map((t) => txLine(t, "info")).join("")}</span>
      <span>Block Hash</span><span><span class="h-own">${hash(b.hash)}</span></span><span>Previous Hash</span><span><span class="h-prev">${hash(b.previousHash)}</span></span></div>
      <button class="link" data-toggle-block="${b.index}" aria-expanded="${open}">${open ? "ซ่อน" : "ดู"}ข้อมูลดิบ (JSON)</button>${open ? `<pre class="mono">${esc(JSON.stringify(b, null, 2))}</pre>` : ""}</div></article>`;
  }
  return html + `</div>`;
}

// ---------- Nodes & Consensus ----------
function renderNodes() {
  const d = ui.data;
  const c = d.config;
  const needed = Math.ceil(d.nodes.length * c.QUORUM_RATIO);
  const honest = d.nodes.filter((n) => n.mode !== "malicious").length;
  let html = head("Nodes & Consensus", `Proof of Authority: Block ผ่านเมื่อ Node เห็นชอบอย่างน้อย ${needed} จาก ${d.nodes.length}`,
    figure(`${honest}/${d.nodes.length}`, "Node สุจริต", honest < needed) + figure(needed, "เสียงที่ต้องได้")) +
  `<div class="card stack"><ol class="rules"><li>Node ที่ถึงคิวเสนอ Block ใหม่ และเซ็นด้วยกุญแจของตัวเอง</li>
    <li>ทุก Node ตรวจเองว่า Hash ถูก ต่อกับ Block ก่อนหน้า ลายเซ็นอาจารย์ถูก ล็อก Rubric ก่อนรับงาน ผู้เซ็นคะแนนเป็นเจ้าของงาน และเวลาไม่ย้อน</li>
    <li>ถ้าเสียงไม่ถึง รอบถัดไปเปลี่ยนผู้เสนอ และ Node ที่ทำผิดถูกลงโทษจากหลักฐาน</li></ol>
    <div class="row"><button class="danger" data-attack>จำลองโจมตี 51% (ยึด n3, n4, n5)</button><button data-allhonest ${honest === d.nodes.length ? "disabled" : ""}>ให้ทุก Node กลับเป็นสุจริต</button><label class="switch"><input type="checkbox" role="switch" data-show ${prefs.show ? "checked" : ""}> แสดงฉากโหวตทุกครั้งที่สร้าง Block</label></div></div>
  <div class="nodes">`;
  for (const n of d.nodes) {
    const rep = Math.max(0, n.reputation);
    html += `<div class="card node ${n.mode === "malicious" ? "evil" : ""}" data-node="${n.id}"><div class="row between"><div class="row who">${avatar(n.id, "node-id")}<div><h3>${esc(n.name.replace("Node ", ""))}</h3><div class="muted">${esc(n.org)}</div></div></div>${n.mode === "malicious" ? badge("bad", "ประสงค์ร้าย") : badge("ok", "สุจริต")}</div>
      <div class="kv small"><span>Block</span><span>${n.length} ${n.inSync ? badge("ok", "ตรงกับเสียงส่วนใหญ่") : badge("bad", n.chainValid ? "ไม่ซิงก์" : `เสียหายที่ #${n.firstBadIndex}`)}</span>
      <span>Hash ล่าสุด</span><span>${hash(n.lastHash, 8)}</span><span>Audit Credit</span><span><b>${n.credits}</b> <span class="muted">(เสนอผ่าน ${n.proposed} Block)</span></span>
      <span>ชื่อเสียง</span><span><div class="bar"><i style="width:${rep}%;background:${rep >= 50 ? "var(--ok)" : "var(--bad)"}"></i></div>${n.reputation}${n.flagged ? " " + badge("bad", "ไม่ได้รับรางวัล") : ""}</span></div>
      <div class="foot"><div><button data-mode="${n.id}" data-to="${n.mode === "malicious" ? "honest" : "malicious"}">${n.mode === "malicious" ? "ให้กลับมาสุจริต" : "ทำให้ประสงค์ร้าย"}</button></div>
      <details ${isOpen(`node:${n.id}`)}><summary>แอบแก้ข้อมูลใน Node นี้</summary><div class="row">
        <label>Block # <input type="number" id="ti-${n.id}" min="1" max="${n.length - 1}" value="${Math.min(2, n.length - 1)}" style="width:76px"></label>
        <select id="tr-${n.id}" aria-label="วิธีแก้"><option value="none">แก้ข้อมูลอย่างเดียว</option><option value="block">แก้ + คำนวณ Hash Block นั้นใหม่</option><option value="all">แก้ + คำนวณ Hash ใหม่ทั้งสาย</option></select>
        <button class="danger" data-tamper-node="${n.id}" ${n.length < 2 ? "disabled" : ""}>แก้</button><button data-repair="${n.id}">ซ่อมจากเสียงส่วนใหญ่</button></div></details></div></div>`;
  }
  html += `</div><div class="card"><h2>บันทึกรอบ Consensus</h2>${d.rounds.length ? `<div class="tw"><table><tr><th>#</th><th>Block ที่</th><th>ผู้เสนอ</th><th>เห็นชอบ</th><th>ผล</th><th></th></tr>${d.rounds.map((r) => {
    const open = ui.openRounds.has(r.seq);
    const res = r.result === "committed" ? badge("ok", "ผ่าน") : r.result === "rejected" ? badge("bad", "ไม่ผ่าน") : badge("warn", "ข้าม");
    return `<tr><td>${r.seq}</td><td>#${r.height} <span class="muted">รอบ ${r.round + 1}</span></td><td>${esc(r.proposer)} ${r.proposerMode === "malicious" ? badge("bad", "ประสงค์ร้าย") : ""}</td>
      <td class="nw">${r.votes?.length ? `<span class="votes" aria-hidden="true">${r.votes.map((v) => `<i class="${v.approve ? "y" : ""}"></i>`).join("")}</span>` : ""}${r.approvals ?? "-"}/${r.eligible} <span class="muted">(ต้อง ${r.needed})</span></td><td>${res}${r.penalties?.length ? `<div class="muted">ลงโทษ: ${r.penalties.map((p) => `${p.nodeId} −${p.amount}`).join(", ")}</div>` : ""}</td>
      <td><button class="link" data-toggle-round="${r.seq}">${open ? "ซ่อน" : "ดูเหตุผล"}</button> <button class="link" data-replay="${r.seq}">ดูการโหวต</button></td></tr>
      ${open ? `<tr><td colspan="6">${r.reason ? `<p class="muted">${esc(r.reason)}</p>` : ""}${(r.votes || []).map((v) => `<div>${v.approve ? badge("ok", "เห็นชอบ") : badge("bad", "คัดค้าน")} <b>${esc(v.nodeId)}</b> <span class="muted">${esc(v.reason)}</span></div>`).join("")}</td></tr>` : ""}`;
  }).join("")}</table></div>` : `<p class="empty">ยังไม่มีรอบ Consensus</p>`}</div>
  <div class="row between"><span class="muted">ล้างข้อมูลทุก Node และฐานข้อมูล แล้วเริ่มสาธิตใหม่</span><button data-reset class="danger">เริ่มระบบใหม่ทั้งหมด</button></div>`;
  return html;
}

// ---------- สถิติ ----------
function bar(value, max, color = "var(--accent)") {
  const w = max ? Math.round((value / max) * 100) : 0;
  return `<div class="bar wide"><i style="width:${w}%;background:${color}"></i></div>`;
}
function renderStats() {
  const s = ui.data.stats;
  const d = ui.data;
  return head("สถิติ", "คำนวณจากข้อมูลที่อยู่บน Blockchain", figure(s.byAssignment.reduce((x, a) => x + a.submitted, 0), "งานที่ส่ง") + figure(d.chain.length, "Block") + figure(d.chain.reduce((x, b) => x + b.transactions.length, 0), "ธุรกรรม")) + `<div class="card"><h2>รายงานต่องาน</h2>${s.byAssignment.length ? `<div class="tw"><table><tr><th>งาน</th><th>ส่งแล้ว</th><th>ส่งตรงเวลา</th><th>AI เฉลี่ย</th><th>คะแนนสุดท้ายเฉลี่ย</th><th>อาจารย์ปรับจาก AI</th><th>อุทธรณ์</th></tr>
    ${s.byAssignment.map((a) => `<tr><td>${esc(a.title)}<div class="muted">${esc(d.teachers.find((t) => t.id === a.teacherId)?.name)}</div></td><td>${a.submitted}</td>
      <td>${a.onTime}/${a.submitted}${bar(a.onTime, a.submitted, "var(--ok)")}</td><td>${a.avgAi ?? "-"} / ${a.max}${a.avgAi != null ? bar(a.avgAi, a.max, "#d69a2d") : ""}</td>
      <td>${a.avgFinal ?? "-"} / ${a.max}${a.avgFinal != null ? bar(a.avgFinal, a.max) : ""}</td><td>${a.overridden}/${a.graded}</td><td>${a.appeals}</td></tr>`).join("")}</table></div>` : `<p class="empty">ยังไม่มีงาน</p>`}</div>
  <div class="grid2"><div class="card"><h2>อาจารย์</h2><div class="tw"><table><tr><th>ชื่อ</th><th>งาน</th><th>ยืนยันทันเวลา</th><th>ตอบอุทธรณ์</th><th>แต้มโบนัส</th></tr>
    ${s.byTeacher.map((t) => `<tr><td>${esc(t.name)}</td><td>${t.assignments}</td><td>${t.gradedOnTime}/${t.graded}</td><td>${t.appealsResolved}</td><td><b>${t.points}</b></td></tr>`).join("")}</table></div></div>
  <div class="card"><h2>นักศึกษา</h2><div class="tw"><table><tr><th>ชื่อ</th><th>Pseudonymous ID</th><th>ชั่วโมงกิจกรรม</th></tr>
    ${s.students.map((x) => `<tr><td>${esc(x.name)}</td><td class="mono">${short(x.pid)}</td><td><b>${x.hours}</b></td></tr>`).join("")}</table></div></div></div>
  <div class="card"><h2>Node (Incentive)</h2><div class="tw"><table><tr><th>Node</th><th>หน่วยงาน</th><th>Block ที่เสนอผ่าน</th><th>Audit Credit</th><th>ชื่อเสียง</th></tr>
    ${d.nodes.map((n) => `<tr><td>${esc(n.id)}</td><td>${esc(n.org)}</td><td>${n.proposed}</td><td><b>${n.credits}</b></td><td>${n.reputation}</td></tr>`).join("")}</table></div></div>`;
}

// ---------- ตรวจสอบข้อมูล ----------
function renderVerify() {
  const d = ui.data, v = ui.verify;
  let html = head("ตรวจสอบข้อมูล", "คำนวณ Hash ใหม่ทั้งหมด แล้วเทียบกับที่บันทึกไว้ ทั้ง Blockchain ของทุก Node และฐานข้อมูลนอก Chain", "", `<button class="primary" data-verify>${v ? "ตรวจสอบอีกครั้ง" : "ตรวจสอบทั้งหมด"}</button>`);
  if (!v) return html + `<div class="card empty">กด "ตรวจสอบทั้งหมด" เพื่อดูผลล่าสุด</div>`;
  const badNodes = v.nodes.filter((n) => !n.ok).length, badRecords = v.records.filter((r) => r.ok === false).length;
  html += `<div class="verdict ${badNodes + badRecords ? "bad" : "ok"}">${badNodes + badRecords ? `พบข้อมูลถูกแก้ไข: ${[badNodes && `${badNodes} Node`, badRecords && `${badRecords} งานที่ส่ง`].filter(Boolean).join(" และ ")}` : "ไม่พบการแก้ไขข้อมูล"}</div>
  <div class="card"><h2>Blockchain ของแต่ละ Node</h2>${v.nodes.map((n) => `<div class="nodeverify"><div class="row between"><b>${esc(n.id)} · ${esc(n.name)}</b>${n.ok ? badge("ok", "ทุก Block ถูกต้อง") : badge("bad", `เสียหายตั้งแต่ Block #${n.firstBadIndex}`)}</div>
      <div class="cells">${n.blocks.map((b) => `<span class="cell ${b.ok ? "ok" : "bad"}" title="Block #${b.index}${b.ok ? "" : ": " + esc(b.problems.join(" / "))}">${b.index}</span>`).join("")}</div>
      ${n.blocks.filter((b) => !b.ok).slice(0, 3).map((b) => `<div class="check bad"><div class="icon">✗</div><div><b>Block #${b.index}</b> ${esc(b.problems.join(" · "))}</div><div class="hashes"><span class="muted">เก็บไว้</span>${hash(b.storedHash, 16)}<span class="muted">คำนวณใหม่</span>${hash(b.recomputedHash, 16)}</div></div>`).join("")}</div>`).join("")}</div>
    <div class="card"><h2>ข้อมูลนอก Chain เทียบกับ Blockchain</h2>`;
  for (const r of v.records) {
    const s = d.submissions.find((x) => x.id === r.id);
    const a = d.assignments.find((x) => x.id === s?.assignmentId);
    html += `<details class="sub" ${isOpen(`rec:${r.id}`, r.ok === false)}><summary><span class="who">${esc(a?.title)} <span class="muted">${esc(d.students.find((x) => x.studentId === s?.studentId)?.name)}</span></span>
      ${r.ok === null ? badge("warn", r.note) : r.ok ? badge("ok", "ไม่ถูกแก้ไข") : badge("bad", "ถูกแก้ไข")}</summary><div class="body">
      ${r.checks.map((c) => `<div class="check ${c.ok ? "ok" : "bad"}"><div class="icon">${c.ok ? "✓" : "✗"}</div><div><b>${esc(c.label)}</b></div>
        <div class="hashes"><span class="muted">คำนวณใหม่</span>${hash(c.local)}<span class="muted">บน Chain</span>${hash(c.onchain)}</div></div>`).join("")}
      <div class="row" style="margin-top:14px"><span class="muted">จำลองผู้ดูแลแอบแก้ฐานข้อมูล</span><select id="tg-${r.id}" data-keep aria-label="ข้อมูลที่จะแก้"><option value="grade">แก้คะแนน</option><option value="report">แก้รายงาน AI</option><option value="time">แก้เวลาส่ง</option><option value="file">แก้ไฟล์งาน</option><option value="rubric">แก้ Rubric</option></select>
      <button class="danger" data-tamper-db="${r.id}">แก้ข้อมูล</button><button data-untamper="${r.id}">คืนค่าเดิม</button></div></div></details>`;
  }
  return html + (v.records.length ? "" : `<p class="empty">ยังไม่มีงานที่ส่ง</p>`) + `</div>`;
}

// ---------- วาดหน้า ----------
function render() {
  const [k, i] = ui.view.split(":");
  const known = k === "teacher" ? ui.data.teachers.some((t) => t.id === i) : k === "student" ? ui.data.students.some((s) => s.studentId === i) : ["chain", "nodes", "stats", "verify"].includes(k);
  if (!known) ui.view = `teacher:${ui.data.teachers[0].id}`;
  const [kind, id] = ui.view.split(":");
  if (id) ui.last[kind] = ui.view;
  // เก็บช่องที่กรอกค้างไว้ ไม่ให้หายเมื่อวาดหน้าซ้ำหรือเปิดรายการอื่นแล้วกลับมา
  for (const el of document.querySelectorAll("#view [data-keep]")) ui.stash.set(`${ui.shown}|${el.id}`, el);
  renderHeader();
  const views = { teacher: () => renderTeacher(id), student: () => renderStudent(id), chain: renderChain, nodes: renderNodes, stats: renderStats, verify: renderVerify };
  $("#view").innerHTML = views[kind]();
  for (const el of document.querySelectorAll("#view [data-keep]")) { const old = ui.stash.get(`${ui.view}|${el.id}`); if (old) el.replaceWith(old); }
  ui.shown = ui.view;
  document.querySelectorAll("[data-sum]").forEach(sum);
  afterRender();
}
function sum(table) {
  for (const i of table.querySelectorAll("input.score")) {
    const cell = i.closest(".grade"), range = cell.querySelector(".slide"), diff = cell.querySelector(".diff");
    range.value = i.value || 0;
    range.style.setProperty("--p", `${(range.value / range.max) * 100}%`);
    const d = +(Number(i.value) - Number(i.dataset.ai)).toFixed(2);
    diff.textContent = i.dataset.ai === "" ? "" : d ? `${d > 0 ? "มากกว่า" : "น้อยกว่า"} AI ${Math.abs(d)}` : "เท่ากับ AI";
    diff.className = `diff ${d > 0 ? "up" : d < 0 ? "down" : ""}`;
  }
  const total = [...table.querySelectorAll("input.score")].reduce((x, i) => x + (Number(i.value) || 0), 0);
  table.querySelector("output").textContent = +total.toFixed(2);
}
function go(view) {
  ui.view = view;
  delete ui.sel[view];
  ui.enter = "view";
  history.replaceState(null, "", `#${view}`);
  render();
  $("#view").scrollTop = 0;
  window.scrollTo(0, 0);
  if (view === "verify") loadVerify();
}
function select(key) {
  ui.sel[ui.view] = key;
  ui.enter = "detail";
  render();
  if (matchMedia("(max-width: 900px)").matches) $(".detail").scrollIntoView({ block: "start" });
  else $("#view").scrollTop = 0;
}

const readScores = (cls) => [...document.querySelectorAll(`input.${cls}`)].map((i) => i.value);
const readFile = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(",")[1]); r.onerror = () => no(new Error("อ่านไฟล์ไม่ได้")); r.readAsDataURL(file); });
async function loadVerify(btn) {
  if (btn) btn.disabled = true;
  try { ui.verify = await api("/api/verify"); ui.enter = btn ? "scan" : "view scan"; render(); } catch (e) { toast(e.message, true); if (btn) btn.disabled = false; }
}

document.addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  const who = ui.view.split(":")[1];
  if (d.view) return go(d.view);
  if (d.select) return select(d.select);
  if (d.filter) { ui.filter = d.filter; return render(); }
  if (d.refresh !== undefined) return refresh();
  if (d.advance) return act(b, () => api("/api/clock/advance", { hours: Number(d.advance) }));
  if (d.addblock !== undefined) return act(b, () => api("/api/blocks", {}));
  if (d.addCriterion !== undefined) return $("#criteria").insertAdjacentHTML("beforeend", criteriaRow());
  if (d.removeCriterion !== undefined) { if ($("#criteria").children.length > 1) b.closest(".criteria-row").remove(); return; }
  if (d.retryAi) return act(b, () => api(`/api/submissions/${d.retryAi}/ai`, {}));
  if (d.confirm) return act(b, () => api(`/api/submissions/${d.confirm}/confirm`, { teacherId: who, scores: readScores(`c-${d.confirm.slice(0, 12)}`), comment: $(`#cm-${d.confirm}`).value })).then((r) => r && stamp());
  if (d.resolve) return act(b, () => api(`/api/appeals/${d.resolve}/resolve`, { teacherId: who, scores: readScores(`a-${d.resolve.slice(0, 12)}`), comment: $(`#ac-${d.resolve}`).value })).then((r) => r && stamp());
  if (d.appeal) return act(b, async () => { const r = await api("/api/appeals", { submissionId: d.appeal, studentId: who, reason: $(`#r-${d.appeal}`).value }); forget(`r-${d.appeal}`); ui.open.delete(`appeal:${d.appeal}`); return r; });
  if (d.submit) {
    const file = $(`#f-${d.submit}`).files[0];
    if (!file) return toast("เลือกไฟล์ก่อน", true);
    if (file.size > 10 * 1024 * 1024) return toast("ไฟล์ใหญ่เกิน 10 MB", true);
    return act(b, async () => {
      const stage = submitStage(file);
      try {
        await stage.start();
        const r = await api("/api/submissions", { assignmentId: d.submit, studentId: who, fileName: file.name, fileBase64: await readFile(file) });
        await stage.finish(r);
        return r;
      } catch (e) { stage.fail(); throw e; }
    });
  }
  if (d.toggleBlock) { const i = Number(d.toggleBlock); ui.openBlocks.has(i) ? ui.openBlocks.delete(i) : ui.openBlocks.add(i); return render(); }
  if (d.toggleRound) { const i = Number(d.toggleRound); ui.openRounds.has(i) ? ui.openRounds.delete(i) : ui.openRounds.add(i); return render(); }
  if (d.mode) return act(b, () => api(`/api/nodes/${d.mode}/mode`, { mode: d.to }));
  if (d.attack !== undefined) return act(b, async () => { for (const id of ["n3", "n4", "n5"]) await api(`/api/nodes/${id}/mode`, { mode: "malicious" }); return { message: "n3, n4, n5 ถูกยึดแล้ว (3 จาก 5 = 60%) ลองสร้างธุรกรรมแล้วกด Add block" }; });
  if (d.allhonest !== undefined) return act(b, async () => { for (const n of ui.data.nodes) await api(`/api/nodes/${n.id}/mode`, { mode: "honest" }); return { message: "ทุก Node กลับเป็นสุจริตแล้ว" }; });
  if (d.reset !== undefined) { if (confirm("ลบข้อมูลทั้งหมดและเริ่มใหม่?")) return act(b, () => api("/api/reset", {})); return; }
  if (d.tamperNode) return act(b, () => api(`/api/nodes/${d.tamperNode}/tamper`, { index: $(`#ti-${d.tamperNode}`).value, rehash: $(`#tr-${d.tamperNode}`).value }));
  if (d.repair) return act(b, () => api(`/api/nodes/${d.repair}/repair`, {}));
  if (d.verify !== undefined) return loadVerify(b);
  if (d.tamperDb) { await act(b, () => api("/api/demo/tamper", { submissionId: d.tamperDb, target: $(`#tg-${d.tamperDb}`).value })); return loadVerify(); }
  if (d.untamper) { await act(b, () => api("/api/demo/untamper", { submissionId: d.untamper })); return loadVerify(); }
});

// จำสถานะเปิด/พับของแต่ละส่วน
document.addEventListener("click", (e) => {
  const box = e.target.closest("summary")?.parentElement;
  if (box?.dataset.key) ui.open.set(box.dataset.key, !box.open);
});
document.addEventListener("input", (e) => {
  if (e.target.matches(".slide")) document.getElementById(e.target.dataset.for).value = e.target.value;
  const t = e.target.closest("[data-sum]");
  if (t) sum(t);
});
for (const type of ["dragover", "dragleave", "drop"]) document.addEventListener(type, (e) => e.target.closest?.(".drop")?.classList.toggle("over", type === "dragover"));

document.addEventListener("change", (e) => {
  const drop = e.target.closest(".drop");
  if (drop) { const f = e.target.files[0]; drop.classList.toggle("has", !!f); drop.querySelector("b").textContent = f ? f.name : "เลือกไฟล์ หรือลากมาวางที่นี่";
    const info = drop.querySelector(".muted");
    info.textContent = "PDF ข้อความ หรือโค้ด ไม่เกิน 10 MB";
    if (f && f.size <= 10 * 1024 * 1024) hashFile(f).then((h) => { if (e.target.files[0] === f) { info.innerHTML = `Hash ไฟล์ ${hash(h, 12)}`; pop(info); } });
  }
  if (e.target.matches("[data-automine]")) act(null, () => api("/api/settings", { autoMine: e.target.checked }));
});

document.addEventListener("submit", (e) => {
  if (e.target.id !== "create-form") return;
  e.preventDefault();
  const f = e.target;
  const criteria = [...f.querySelectorAll("#criteria .criteria-row")].map((r) => ({ name: r.querySelector(".c-name").value, description: r.querySelector(".c-desc").value, maxScore: r.querySelector(".c-max").value }));
  act(f.querySelector("button[type=submit]"), async () => {
    const tid = ui.view.split(":")[1];
    const r = await api("/api/assignments", { teacherId: tid, title: f.elements.title.value, criteria, deadlineHours: f.elements.deadlineHours.value, gradeHoursAfter: f.elements.gradeHoursAfter.value });
    forget("create-form");
    ui.sel[ui.view] = `a:${r.id}`;
    return r;
  });
});

refresh().then(() => { if (ui.data && ui.view === "verify") loadVerify(); });
