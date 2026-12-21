// ทดสอบทั้งระบบผ่าน API เหมือนผู้ใช้กดหน้าเว็บ
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

process.env.ANTHROPIC_API_KEY = ""; // ใช้ตัวตรวจจำลองเสมอตอนทดสอบ
const { createApp } = require("../src/server");
const bc = require("../src/blockchain");

let server, base, dataDir;
const call = async (p, body) => {
  const r = await fetch(base + p, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
};
const b64 = (t) => Buffer.from(t).toString("base64");
const ov = () => call("/api/overview");

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gbc-"));
  server = createApp(dataDir).listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

let A, S1, S2;

test("Genesis: ทุก Node เริ่มจาก Block เดียวกัน", async () => {
  const o = await ov();
  assert.equal(o.nodes.length, 5);
  assert.ok(o.nodes.every((n) => n.length === 1 && n.chainValid && n.inSync));
  const g = o.chain[0];
  assert.equal(g.index, 0);
  assert.equal(g.previousHash, "0".repeat(64));
  for (const k of ["index", "timestamp", "previousHash", "transactions", "hash"]) assert.ok(k in g, k);
  const teacherTxs = g.transactions.filter((t) => t.type === "TEACHER_REGISTER");
  assert.ok(teacherTxs.length >= 2);
  assert.ok(teacherTxs.every((t) => t.data.id && t.data.publicKey && !("name" in t.data)), "Genesis เก็บเฉพาะ ID และ Public Key ของอาจารย์ ไม่เก็บชื่อจริงบน Chain");
});

test("Flow ครบ + Block เชื่อมกันอย่างน้อย 5 Block", async () => {
  const a = await call("/api/assignments", { teacherId: "t1", title: "การบ้าน 1", deadlineHours: 1, gradeHoursAfter: 2,
    criteria: [{ name: "ความถูกต้อง", description: "โค้ดทำงาน", maxScore: 60 }, { name: "อธิบาย", description: "อธิบายแนวคิด", maxScore: 40 }] });
  assert.equal(a.blockStatus, "committed");
  A = a.id;
  const s1 = await call("/api/submissions", { assignmentId: A, studentId: "6510001", fileName: "hw.py", fileBase64: b64("print('ความถูกต้อง')") });
  assert.equal(s1.submit.blockStatus, "committed");
  assert.equal(s1.ai.blockStatus, "committed");
  S1 = s1.id;
  await assert.rejects(call("/api/submissions", { assignmentId: A, studentId: "6510001", fileName: "hw.py", fileBase64: b64("x") }), /ส่งงานนี้ไปแล้ว/);
  await call("/api/clock/advance", { hours: 2 });
  const s2 = await call("/api/submissions", { assignmentId: A, studentId: "6510002", fileName: "late.txt", fileBase64: b64("ส่งช้า") });
  S2 = s2.id;
  await assert.rejects(call(`/api/submissions/${S1}/confirm`, { teacherId: "t2", scores: [50, 30] }), /ไม่ใช่เจ้าของงาน/);
  await call(`/api/submissions/${S1}/confirm`, { teacherId: "t1", scores: [50, 30], comment: "ดี" });
  await call("/api/appeals", { submissionId: S1, studentId: "6510001", reason: "ขอทบทวนข้อ 2" });
  const ap = (await ov()).appeals[0];
  await call(`/api/appeals/${ap.id}/resolve`, { teacherId: "t1", scores: [50, 38] });

  const o = await ov();
  assert.ok(o.chain.length >= 8, `มี ${o.chain.length} Block`);
  for (let i = 1; i < o.chain.length; i++) {
    assert.equal(o.chain[i].previousHash, o.chain[i - 1].hash, "Block ต่อกันด้วย Previous Hash");
    assert.equal(bc.computeBlockHash(o.chain[i]), o.chain[i].hash);
  }
  const sub1 = o.submissions.find((s) => s.id === S1);
  assert.equal(sub1.chainGrades.length, 2, "อุทธรณ์ต่อท้าย ไม่ทับของเดิม");
  const rawDisk = fs.readFileSync(path.join(dataDir, "files", sub1.storedFile));
  assert.ok(!rawDisk.toString("utf8").includes("ความถูกต้อง"), "ไฟล์ที่เก็บบนดิสก์ต้องถูกเข้ารหัส อ่านตรงๆ ไม่ได้");
  const dl = await fetch(`${base}/api/submissions/${S1}/file`);
  assert.equal(dl.status, 200);
  assert.equal(await dl.text(), "print('ความถูกต้อง')", "ดาวน์โหลดต้องถอดรหัสคืนไฟล์ต้นฉบับ");
  assert.equal(o.submissions.find((s) => s.id === S2).chain.onTime, false);
  assert.deepEqual(o.students.map((s) => s.hours), [1, 0, 0]);
  assert.equal(o.teachers.find((t) => t.id === "t1").points, 15);
  assert.ok(o.nodes.every((n) => n.inSync && n.credits > 0));
  const st = o.stats.byAssignment[0];
  assert.equal(st.submitted, 2); assert.equal(st.onTime, 1);
});

test("Add block แบบกดเอง: ธุรกรรมรอในคิวจนกว่าจะกด", async () => {
  await call("/api/settings", { autoMine: false });
  const r = await call(`/api/submissions/${S2}/confirm`, { teacherId: "t1", scores: [10, 10] });
  assert.equal(r.blockStatus, "pending");
  let o = await ov();
  assert.equal(o.pending.length, 1);
  const len = o.chain.length;
  const b = await call("/api/blocks", {});
  assert.equal(b.blockStatus, "committed");
  o = await ov();
  assert.equal(o.chain.length, len + 1);
  assert.equal(o.pending.length, 0);
  await call("/api/settings", { autoMine: true });
});

test("Data Verification: จับการแก้ข้อมูลนอก Chain ได้ทุกแบบ", async () => {
  let v = await call("/api/verify");
  assert.ok(v.records.every((r) => r.ok), JSON.stringify(v.records));
  for (const target of ["grade", "report", "time", "file", "rubric"]) {
    await call("/api/demo/tamper", { submissionId: S1, target });
    v = await call("/api/verify");
    assert.equal(v.records.find((r) => r.id === S1).ok, false, target);
    await call("/api/demo/untamper", { submissionId: S1 });
    v = await call("/api/verify");
    assert.equal(v.records.find((r) => r.id === S1).ok, true, `คืนค่า ${target}`);
  }
});

test("Data Verification: แก้ Block ใน Node เดียว → ตรวจเจอ และซ่อมจากเสียงส่วนใหญ่ได้", async () => {
  for (const rehash of ["none", "block", "all"]) {
    await call("/api/nodes/n3/tamper", { index: 3, rehash });
    const v = await call("/api/verify");
    const n3 = v.nodes.find((n) => n.id === "n3");
    assert.equal(n3.ok, false, rehash);
    assert.equal(n3.firstBadIndex, 3, rehash);
    const o = await ov();
    assert.equal(o.nodes.find((n) => n.id === "n3").inSync, false);
    assert.equal(o.chain.length, o.nodes.find((n) => n.id === "n1").length, "Node อื่นไม่ได้รับผลกระทบ");
    await call("/api/nodes/n3/repair", {});
    assert.ok((await ov()).nodes.every((n) => n.inSync));
  }
});

test("Consensus: Node ประสงค์ร้าย 1 ตัวปลอมธุรกรรมไม่ผ่าน และถูกลงโทษ", async () => {
  await call("/api/nodes/n2/mode", { mode: "malicious" });
  // ทำหลายธุรกรรมให้ถึงคิว n2 เป็นผู้เสนอ
  for (let i = 0; i < 5; i++) await call("/api/assignments", { teacherId: "t2", title: `งาน ${i}`, deadlineHours: 5, gradeHoursAfter: 5, criteria: [{ name: "ก", maxScore: 10 }] });
  const o = await ov();
  const rejected = o.rounds.filter((r) => r.result === "rejected" && r.proposer === "n2");
  assert.ok(rejected.length >= 1, "ต้องมีรอบที่ n2 เสนอแล้วไม่ผ่าน");
  assert.ok(rejected[0].votes.filter((v) => v.approve).length < rejected[0].needed);
  assert.ok(!o.chain.some((b) => b.transactions.some((t) => t.data.forged)), "ธุรกรรมปลอมไม่เข้า Chain");
  const n2 = o.nodes.find((n) => n.id === "n2");
  assert.ok(n2.reputation < 100, "n2 ถูกลดชื่อเสียง");
  assert.ok(o.chain.some((b) => b.transactions.some((t) => t.type === "NODE_PENALTY")));
  await call("/api/nodes/n2/mode", { mode: "honest" });
});

test("51% Attack: ยึดได้ 3 จาก 5 Node ก็ปลอม Block ไม่ได้ (ต้องได้ 4 เสียง)", async () => {
  for (const id of ["n3", "n4", "n5"]) await call("/api/nodes/" + id + "/mode", { mode: "malicious" });
  const before = (await ov()).chain.length;
  const r = await call("/api/assignments", { teacherId: "t1", title: "ระหว่างถูกโจมตี", deadlineHours: 5, gradeHoursAfter: 5, criteria: [{ name: "ก", maxScore: 10 }] });
  assert.equal(r.blockStatus, "pending");
  let o = await ov();
  assert.equal(o.chain.length, before, "ไม่มี Block ใดผ่าน");
  assert.ok(!o.chain.some((b) => b.transactions.some((t) => t.data.forged)));
  // กู้ระบบ: Node กลับมาสุจริต แล้ว Block ที่ค้างพร้อมหลักฐานลงโทษผ่าน
  for (const id of ["n3", "n4", "n5"]) await call("/api/nodes/" + id + "/mode", { mode: "honest" });
  const b = await call("/api/blocks", {});
  assert.equal(b.blockStatus, "committed");
  o = await ov();
  assert.ok(o.nodes.filter((n) => ["n3", "n4", "n5"].includes(n.id)).every((n) => n.reputation < 100));
  const v = await call("/api/verify");
  assert.ok(v.nodes.every((n) => n.ok));
});

test("Smart rules: ปลอมลายเซ็นอาจารย์ หรือแก้ธุรกรรมใน Block → ทุก Node ปฏิเสธ", () => {
  const { Network } = require("../src/network");
  const net = new Network(dataDir);
  const state = net.state();
  const fake = bc.createTx("RUBRIC_LOCK", { title: "x", rubricHash: "1".repeat(64), deadline: net.now() + 10, gradeDeadline: net.now() + 20 }, "teacher:t1", net.keys.attacker.privateKey, net.now());
  assert.throws(() => bc.applyTx(structuredClone(state), fake, net.now()), /ลายเซ็น/);
  const ok = net.sign("teacher:t1", "RUBRIC_LOCK", { title: "x", rubricHash: "1".repeat(64), deadline: net.now() + 10, gradeDeadline: net.now() + 20 });
  ok.data.title = "แก้หลังเซ็น";
  assert.throws(() => bc.applyTx(structuredClone(state), ok, net.now()), /ถูกแก้ไข/);
});
