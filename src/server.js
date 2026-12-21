// เซิร์ฟเวอร์: รับงาน ทำ Hash เรียก AI สร้างธุรกรรม และให้หน้าเว็บเรียกใช้
const fs = require("fs");
const path = require("path");

// อ่านค่าจาก .env (ถ้ามี) เช่น ANTHROPIC_API_KEY
const envFile = path.join(__dirname, "..", ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const express = require("express");
const { Network, TEACHER_LIST } = require("./network");
const { sha256, hashObject, newSalt, encryptBuffer, decryptBuffer, studentPid, gradeCommit } = require("./crypto");
const ai = require("./ai");

function createApp(dataDir) {
  let net = new Network(dataDir);
  const DB_FILE = path.join(dataDir, "offchain.json");
  const FILES = path.join(dataDir, "files");

  // ---------- ฐานข้อมูลนอก Chain ----------
  function seedDb() {
    const students = [["6510001", "สมชาย ใจดี"], ["6510002", "สมหญิง รักเรียน"], ["6510003", "กิตติ ขยันยิ่ง"]].map(([studentId, name]) => {
      const salt = newSalt();
      return { studentId, name, salt, pid: studentPid(studentId, salt) };
    });
    const teachers = TEACHER_LIST.map((t) => ({ id: t.id, name: t.name }));
    fs.writeFileSync(DB_FILE, JSON.stringify({ teachers, students, assignments: {}, submissions: {}, appeals: {}, tamperBackup: {} }, null, 2));
  }
  if (!fs.existsSync(DB_FILE)) seedDb();
  const load = () => JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  const save = (db) => fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));

  const app = express();
  app.use(express.json({ limit: "15mb" }));
  app.use(express.static(path.join(__dirname, "..", "public")));

  let queue = Promise.resolve();
  const route = (fn, serial) => async (req, res) => {
    const run = () => Promise.resolve().then(() => fn(req, res));
    try {
      const p = serial ? (queue = queue.catch(() => {}).then(run)) : run();
      res.json(await p);
    } catch (e) {
      console.error("[error]", e.message);
      res.status(400).json({ error: e.message });
    }
  };
  const write = (fn) => route(fn, true);

  const readSubmissionFile = (s) => {
    const raw = fs.readFileSync(path.join(FILES, s.storedFile));
    return s.encrypted ? decryptBuffer(raw, net.keys.storageKey) : raw;
  };

  const teacherOf = (id) => TEACHER_LIST.find((t) => t.id === id) || (() => { throw new Error("ไม่พบอาจารย์"); })();
  const studentOf = (db, id) => db.students.find((s) => s.studentId === id) || (() => { throw new Error("ไม่พบนักศึกษา"); })();

  function blockResult(r) {
    if (!r || r.queued) return { blockStatus: "pending", message: "เพิ่มธุรกรรมเข้าคิวแล้ว กด Add block เพื่อสร้าง Block" };
    if (r.committed) return { blockStatus: "committed", blockIndex: r.block.index, rounds: r.rounds, message: `บันทึกลง Block #${r.block.index} แล้ว (ผ่าน Consensus ${r.rounds[r.rounds.length - 1].approvals}/${r.rounds[r.rounds.length - 1].eligible} เสียง)` };
    return { blockStatus: "pending", rounds: r.rounds, message: "Consensus ไม่ผ่านทุกรอบ ธุรกรรมยังรออยู่ในคิว" };
  }

  // ---------- ภาพรวมทั้งหมดสำหรับหน้าเว็บ ----------
  app.get("/api/overview", route(() => {
    const db = load();
    const state = net.state();
    const info = net.info();
    const pendingIds = new Set(info.pending.map((t) => t.id));
    const status = (id) => (state.submissions[id] || state.assignments[id] || state.appeals[id] ? "committed" : pendingIds.has(id) ? "pending" : "missing");

    const assignments = Object.entries(db.assignments).map(([id, a]) => ({ id, ...a, chain: state.assignments[id] || null, status: status(id) }));
    const submissions = Object.entries(db.submissions).map(([id, s]) => {
      const c = state.submissions[id];
      return { id, ...s, grades: s.grades.map(({ salt, ...g }) => g), chain: c || null, status: status(id), aiOnChain: !!c?.aiReportHash, chainGrades: c?.grades || [] };
    });
    const appeals = Object.entries(db.appeals).map(([id, a]) => ({ id, ...a, chain: state.appeals[id] || null, status: status(id) }));
    const teachers = (db.teachers || TEACHER_LIST).map((t) => ({ ...t, points: state.teachers[t.id]?.points || 0 }));
    const students = db.students.map((s) => ({ studentId: s.studentId, name: s.name, pid: s.pid, hours: state.studentHours[s.pid] || 0 }));

    return { now: info.now, autoMine: info.autoMine, pending: info.pending, rounds: info.rounds, config: info.config, genesisHash: info.genesisHash, aiModel: ai.activeModel(),
      nodes: net.nodeInfo(), chain: net.chain(), teachers, students, assignments, submissions, appeals, stats: stats(assignments, submissions, appeals, teachers, students) };
  }));

  function stats(assignments, submissions, appeals, teachers, students) {
    const byAssignment = assignments.map((a) => {
      const subs = submissions.filter((s) => s.assignmentId === a.id && s.chain);
      const graded = subs.filter((s) => s.grades.length);
      const finals = graded.map((s) => s.grades[s.grades.length - 1].total);
      const ais = subs.filter((s) => s.aiReport).map((s) => s.aiReport.total);
      const overridden = graded.filter((s) => s.aiReport && s.grades[0].total !== s.aiReport.total).length;
      const max = a.rubric.criteria.reduce((x, c) => x + Number(c.maxScore), 0);
      return {
        id: a.id, title: a.title, teacherId: a.teacherId, max, submitted: subs.length,
        onTime: subs.filter((s) => s.chain.onTime).length, graded: graded.length,
        avgAi: ais.length ? +(ais.reduce((x, y) => x + y, 0) / ais.length).toFixed(1) : null,
        avgFinal: finals.length ? +(finals.reduce((x, y) => x + y, 0) / finals.length).toFixed(1) : null,
        overridden, appeals: appeals.filter((p) => subs.some((s) => s.id === p.submissionId)).length,
      };
    });
    const byTeacher = teachers.map((t) => {
      const mine = submissions.filter((s) => s.chainGrades.some((g) => g.teacherId === t.id));
      const firsts = mine.map((s) => s.chainGrades[0]);
      return { id: t.id, name: t.name, points: t.points, assignments: assignments.filter((a) => a.teacherId === t.id).length, graded: firsts.length, gradedOnTime: firsts.filter((g) => g.onTime).length, appealsResolved: appeals.filter((p) => p.chain?.resolved && mine.some((s) => s.id === p.submissionId)).length };
    });
    return { byAssignment, byTeacher, students };
  }

  // ---------- 1) อาจารย์ล็อก Rubric ----------
  app.post("/api/assignments", write((req) => {
    const { teacherId, title, criteria, deadlineHours, gradeHoursAfter } = req.body;
    teacherOf(teacherId);
    if (!String(title || "").trim()) throw new Error("ใส่ชื่องาน");
    if (!Array.isArray(criteria) || !criteria.length) throw new Error("ต้องมีเกณฑ์อย่างน้อย 1 ข้อ");
    const rubric = { title: String(title).trim(), criteria: criteria.map((c) => {
      const maxScore = Number(c.maxScore);
      if (!String(c.name || "").trim() || !(maxScore > 0)) throw new Error("ทุกเกณฑ์ต้องมีชื่อและคะแนนเต็มมากกว่า 0");
      return { name: String(c.name).trim(), description: String(c.description || "").trim(), maxScore };
    }) };
    const dh = Number(deadlineHours), gh = Number(gradeHoursAfter);
    if (!(dh > 0) || !(gh > 0)) throw new Error("ระยะเวลาต้องมากกว่า 0");
    const deadline = Math.floor(net.now() + dh * 3600);
    const tx = net.sign(`teacher:${teacherId}`, "RUBRIC_LOCK", { title: rubric.title, rubricHash: hashObject(rubric), deadline, gradeDeadline: Math.floor(deadline + gh * 3600) });
    const db = load();
    db.assignments[tx.id] = { title: rubric.title, teacherId, rubric, deadline, gradeDeadline: tx.data.gradeDeadline, rubricHash: tx.data.rubricHash };
    save(db);
    try { return { id: tx.id, ...blockResult(net.submit(tx)) }; }
    catch (e) { const d = load(); delete d.assignments[tx.id]; save(d); throw e; }
  }));

  // ---------- 2) นักศึกษาส่งงาน + 3) AI ตรวจ ----------
  async function runAI(subId) {
    const db = load();
    const s = db.submissions[subId];
    const a = db.assignments[s.assignmentId];
    const buffer = readSubmissionFile(s);
    try {
      const result = await ai.grade({ rubric: a.rubric, fileName: s.fileName, fileBuffer: buffer, title: a.title });
      // รายงานผล AI ระบุ Hash ไฟล์ + เวลารับงาน + Hash Rubric แล้วนำทั้งก้อนไป Hash ลง Chain
      const report = { submissionId: subId, assignmentId: s.assignmentId, fileHash: s.fileHash, receivedAt: s.receivedAt, rubricHash: a.rubricHash, model: result.model, scores: result.scores, total: result.total, summary: result.summary };
      const tx = net.sign("system", "AI_RESULT", { submissionId: subId, reportHash: hashObject(report), model: report.model });
      const d = load(); d.submissions[subId].aiReport = report; d.submissions[subId].aiError = null; save(d);
      return blockResult(net.submit(tx));
    } catch (e) {
      const d = load(); d.submissions[subId].aiError = e.message; d.submissions[subId].aiReport = null; save(d);
      return { message: `AI ตรวจไม่สำเร็จ: ${e.message}` };
    }
  }

  app.post("/api/submissions", write(async (req) => {
    const { assignmentId, studentId, fileName, fileBase64 } = req.body;
    const db = load();
    const student = studentOf(db, studentId);
    if (!db.assignments[assignmentId]) throw new Error("ไม่พบงาน");
    if (!fileName || !fileBase64) throw new Error("เลือกไฟล์งานก่อน");
    if (ai.fileKind(fileName) === "unsupported") throw new Error("รองรับไฟล์ .pdf และไฟล์ข้อความ/โค้ด (.txt .md .py .js .java .c .cpp .html ฯลฯ)");
    if (Object.values(db.submissions).some((s) => s.assignmentId === assignmentId && s.studentId === studentId)) throw new Error("ส่งงานนี้ไปแล้ว");
    const buffer = Buffer.from(fileBase64, "base64");
    if (!buffer.length) throw new Error("ไฟล์ว่าง");

    const fileHash = sha256(buffer);
    const tx = net.sign("system", "SUBMIT", { assignmentId, studentPid: student.pid, fileHash });
    const storedFile = `${fileHash.slice(0, 16)}${path.extname(fileName).toLowerCase()}.enc`;
    fs.mkdirSync(FILES, { recursive: true });
    fs.writeFileSync(path.join(FILES, storedFile), encryptBuffer(buffer, net.keys.storageKey));
    const r = net.submit(tx); // ถ้าผิดกฎจะ throw และไม่บันทึก
    db.submissions[tx.id] = { assignmentId, studentId, fileName: path.basename(fileName), storedFile, encrypted: true, fileHash, receivedAt: tx.timestamp, aiReport: null, aiError: null, grades: [] };
    save(db);
    const aiRes = await runAI(tx.id);
    return { id: tx.id, submit: blockResult(r), ai: aiRes, message: aiRes.blockStatus ? `ส่งงานแล้ว · ${aiRes.message}` : `ส่งงานแล้ว แต่${aiRes.message}` };
  }));

  app.post("/api/submissions/:id/ai", write(async (req) => {
    const s = load().submissions[req.params.id];
    if (!s) throw new Error("ไม่พบงาน");
    if (s.aiReport) throw new Error("AI ตรวจงานนี้แล้ว");
    return runAI(req.params.id);
  }));

  app.get("/api/submissions/:id/file", (req, res) => {
    const s = load().submissions[req.params.id];
    if (!s) return res.status(404).json({ error: "ไม่พบงาน" });
    try {
      const buf = readSubmissionFile(s);
      res.attachment(s.fileName);
      res.send(buf);
    } catch {
      res.status(500).json({ error: "ถอดรหัสไฟล์ไม่สำเร็จ (ไฟล์อาจถูกแก้ไขหรือเสียหาย)" });
    }
  });

  // ---------- 4) อาจารย์ยืนยันและเซ็น / 6) ตอบอุทธรณ์ ----------
  function makeGrade(db, subId, scores, comment, appealId) {
    const s = db.submissions[subId];
    const a = db.assignments[s.assignmentId];
    if (!Array.isArray(scores) || scores.length !== a.rubric.criteria.length) throw new Error("ต้องใส่คะแนนให้ครบทุกเกณฑ์");
    const breakdown = a.rubric.criteria.map((c, i) => {
      const score = Number(scores[i]);
      if (scores[i] === "" || !Number.isFinite(score) || score < 0 || score > c.maxScore) throw new Error(`คะแนนเกณฑ์ "${c.name}" ต้องอยู่ระหว่าง 0-${c.maxScore}`);
      return { criterion: c.name, score, max: c.maxScore };
    });
    const g = { submissionId: subId, version: s.grades.length + 1, appealId: appealId || null, total: breakdown.reduce((x, b) => x + b.score, 0), breakdown, comment: String(comment || "").trim(), salt: newSalt() };
    g.commit = gradeCommit(g);
    return g;
  }

  app.post("/api/submissions/:id/confirm", write((req) => {
    const { teacherId, scores, comment } = req.body;
    teacherOf(teacherId);
    const db = load();
    const s = db.submissions[req.params.id] || (() => { throw new Error("ไม่พบงาน"); })();
    if (db.assignments[s.assignmentId].teacherId !== teacherId) throw new Error("อาจารย์ท่านนี้ไม่ใช่เจ้าของงาน");
    if (s.grades.length) throw new Error("ยืนยันไปแล้ว ถ้าจะแก้ต้องผ่านการอุทธรณ์");
    const g = makeGrade(db, req.params.id, scores, comment);
    const tx = net.sign(`teacher:${teacherId}`, "GRADE_CONFIRM", { submissionId: req.params.id, gradeCommit: g.commit });
    const r = net.submit(tx);
    s.grades.push({ ...g, txId: tx.id });
    save(db);
    return blockResult(r);
  }));

  app.post("/api/appeals", write((req) => {
    const { submissionId, studentId, reason } = req.body;
    const db = load();
    const s = db.submissions[submissionId] || (() => { throw new Error("ไม่พบงาน"); })();
    if (s.studentId !== studentId) throw new Error("อุทธรณ์ได้เฉพาะงานของตัวเอง");
    const text = String(reason || "").trim();
    if (!text) throw new Error("ใส่เหตุผลการอุทธรณ์");
    const tx = net.sign("system", "APPEAL", { submissionId, reasonHash: sha256(`${submissionId}:${text}`) });
    const r = net.submit(tx);
    db.appeals[tx.id] = { submissionId, studentId, reason: text };
    save(db);
    return blockResult(r);
  }));

  app.post("/api/appeals/:id/resolve", write((req) => {
    const { teacherId, scores, comment } = req.body;
    teacherOf(teacherId);
    const db = load();
    const ap = db.appeals[req.params.id] || (() => { throw new Error("ไม่พบอุทธรณ์"); })();
    const s = db.submissions[ap.submissionId];
    if (db.assignments[s.assignmentId].teacherId !== teacherId) throw new Error("อาจารย์ท่านนี้ไม่ใช่เจ้าของงาน");
    const g = makeGrade(db, ap.submissionId, scores, comment, req.params.id);
    const tx = net.sign(`teacher:${teacherId}`, "APPEAL_RESOLVE", { appealId: req.params.id, gradeCommit: g.commit });
    const r = net.submit(tx);
    s.grades.push({ ...g, txId: tx.id });
    save(db);
    return blockResult(r);
  }));

  // ---------- Add block / Consensus ----------
  app.post("/api/blocks", write(() => blockResult(net.addBlock())));
  app.post("/api/settings", write((req) => { net.setAutoMine(req.body.autoMine); return { message: req.body.autoMine ? "เปิดสร้าง Block อัตโนมัติ" : "ปิดสร้าง Block อัตโนมัติ (กด Add block เอง)" }; }));
  app.post("/api/nodes/:id/mode", write((req) => { net.setMode(req.params.id, req.body.mode); return { message: `${req.params.id} เป็นโหมด ${req.body.mode === "malicious" ? "ประสงค์ร้าย" : "สุจริต"}` }; }));
  app.post("/api/nodes/:id/tamper", write((req) => net.tamper(req.params.id, Number(req.body.index), req.body.rehash)));
  app.post("/api/nodes/:id/repair", write((req) => net.repair(req.params.id)));
  app.post("/api/clock/advance", write((req) => {
    const h = Number(req.body.hours);
    if (!(h > 0 && h <= 24 * 60)) throw new Error("จำนวนชั่วโมงไม่ถูกต้อง");
    return { now: net.advance(h), message: `เลื่อนเวลาไป ${h} ชั่วโมงแล้ว` };
  }));
  app.post("/api/reset", write(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
    net = new Network(dataDir);
    seedDb();
    return { message: "เริ่มระบบใหม่ทั้งหมดแล้ว" };
  }));

  // ---------- Data Verification ----------
  app.get("/api/verify", route(() => {
    const db = load();
    const state = net.state();
    const { verifyChain } = require("./blockchain");
    const genesisHash = net.info().genesisHash;
    const nodes = net.nodeInfo().map((n) => ({ id: n.id, name: n.name, inSync: n.inSync, ...verifyChain(net.readChain(n.id), genesisHash) }));

    const records = Object.entries(db.submissions).map(([id, s]) => {
      const c = state.submissions[id];
      const a = db.assignments[s.assignmentId];
      const ca = state.assignments[s.assignmentId];
      const checks = [];
      const add = (label, local, onchain) => checks.push({ label, ok: local === onchain, local: String(local), onchain: String(onchain) });
      if (!c) return { id, ok: null, note: "ยังไม่อยู่ใน Block", checks };
      add("Rubric (เกณฑ์ตรวจ)", hashObject(a.rubric), ca?.rubricHash);
      let fh = "(ไม่พบไฟล์หรือถอดรหัสไม่ผ่าน)";
      try { fh = sha256(readSubmissionFile(s)); } catch {}
      add("ไฟล์งาน", fh, c.fileHash);
      add("เวลาที่ส่งงาน", s.receivedAt, c.submittedAt);
      if (c.aiReportHash) add("รายงานผล AI", s.aiReport ? hashObject(s.aiReport) : "(ไม่พบ)", c.aiReportHash);
      const n = Math.max(c.grades.length, s.grades.length);
      for (let i = 0; i < n; i++) {
        const g = s.grades[i];
        add(`คะแนนครั้งที่ ${i + 1}${g ? ` = ${g.total}` : ""}${g?.appealId ? " (อุทธรณ์)" : ""}`, g ? gradeCommit(g) : "(ไม่พบใน DB)", c.grades[i]?.gradeCommit || "(ไม่พบบน Chain)");
      }
      return { id, ok: checks.every((x) => x.ok), checks };
    });
    return { nodes, records };
  }));

  // จำลองผู้ดูแลแอบแก้ฐานข้อมูลนอก Chain
  app.post("/api/demo/tamper", write((req) => {
    const { submissionId, target } = req.body;
    const db = load();
    const s = db.submissions[submissionId] || (() => { throw new Error("ไม่พบงาน"); })();
    const a = db.assignments[s.assignmentId];
    const fp = path.join(FILES, s.storedFile);
    if (!db.tamperBackup[submissionId]) db.tamperBackup[submissionId] = { s: structuredClone(s), rubric: structuredClone(a.rubric), file: fs.readFileSync(fp).toString("base64") };
    let message;
    if (target === "grade") {
      const g = s.grades[s.grades.length - 1] || (() => { throw new Error("ยังไม่มีคะแนน"); })();
      g.breakdown[0].score = g.breakdown[0].max; g.total = g.breakdown.reduce((x, b) => x + b.score, 0);
      message = `แก้คะแนนล่าสุดในฐานข้อมูลเป็น ${g.total}`;
    } else if (target === "report") {
      if (!s.aiReport) throw new Error("ยังไม่มีรายงาน AI");
      s.aiReport.total += 10; message = "แก้คะแนนรวมในรายงาน AI";
    } else if (target === "time") {
      s.receivedAt -= 2 * 86400; message = "แก้เวลาส่งงานย้อนหลัง 2 วัน";
    } else if (target === "file") {
      fs.appendFileSync(fp, "\n(แอบแก้ไฟล์หลังส่ง)\n"); message = "แอบแก้ไฟล์งาน";
    } else if (target === "rubric") {
      a.rubric.criteria[0].maxScore += 10; message = "แก้คะแนนเต็มใน Rubric";
    } else throw new Error("ไม่รู้จักประเภทการแก้");
    save(db);
    return { message };
  }));

  app.post("/api/demo/untamper", write((req) => {
    const db = load();
    const b = db.tamperBackup[req.body.submissionId] || (() => { throw new Error("ไม่มีข้อมูลเดิมให้คืนค่า"); })();
    const s = b.s;
    db.submissions[req.body.submissionId] = s;
    db.assignments[s.assignmentId].rubric = b.rubric;
    fs.writeFileSync(path.join(FILES, s.storedFile), Buffer.from(b.file, "base64"));
    delete db.tamperBackup[req.body.submissionId];
    save(db);
    return { message: "คืนค่าข้อมูลเดิมแล้ว" };
  }));

  return app;
}

if (require.main === module) {
  const PORT = Number(process.env.PORT || 3000);
  const app = createApp(process.env.DATA_DIR || path.join(__dirname, "..", "data"));
  app.listen(PORT, () => {
    console.log(`AI ตรวจงาน: ${ai.activeModel()}`);
    console.log(`เปิดเว็บที่ http://localhost:${PORT}`);
  });
}

module.exports = { createApp };
