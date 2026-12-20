// แกนหลักของ Blockchain: โครงสร้าง Block, ธุรกรรม, กฎตรวจความถูกต้อง และการตรวจสอบทั้งสาย
const { canonical, sha256, sign, verify } = require("./crypto");

const CONFIG = {
  QUORUM_RATIO: 2 / 3,          // ต้องได้เสียงเห็นชอบ ≥ 2/3 ของ Node ที่มีสิทธิ์
  MAX_TX_AGE: 3600,             // ธุรกรรมต้องเข้า Block ภายใน 1 ชั่วโมง (กันการย้อนเวลา)
  APPEAL_WINDOW: 7 * 86400,     // อาจารย์ต้องตอบอุทธรณ์ภายใน 7 วัน
  STUDENT_ONTIME_HOURS: 1,      // นักศึกษาส่งตรงเวลา ได้ชั่วโมงกิจกรรม
  TEACHER_ONTIME_POINTS: 10,    // อาจารย์ยืนยันคะแนนทันกำหนด
  TEACHER_APPEAL_POINTS: 5,     // อาจารย์ตอบอุทธรณ์ทันกำหนด
  PROPOSER_CREDIT: 2,           // Node ที่เสนอ Block ซึ่งผ่าน ได้ Audit Credit
  VOTER_CREDIT: 1,              // Node ที่ลงคะแนนตรงกับผลสุดท้าย ได้ Audit Credit
  START_REPUTATION: 100,
  MIN_REPUTATION: 50,           // ต่ำกว่านี้ไม่ได้รับ Audit Credit และถูกเสนอให้ถอดถอนจากเครือข่าย
  DISSENT_PENALTY: 5,           // ไม่เห็นชอบ Block ที่ผ่านแล้ว
  BAD_PROPOSER_PENALTY: 30,     // เสนอ Block ที่ผิดกฎ (มีหลักฐาน)
  BAD_VOTER_PENALTY: 20,        // เห็นชอบ Block ที่ผิดกฎ หรือคัดค้าน Block ที่ถูกต้อง (มีหลักฐาน)
};

const ZERO_HASH = "0".repeat(64);
const now = () => Math.floor(Date.now() / 1000);

// ---------------- ธุรกรรม (Transaction) ----------------
const txPayload = (tx) => ({ type: tx.type, timestamp: tx.timestamp, data: tx.data, signer: tx.signer });
const txId = (tx) => sha256(canonical(txPayload(tx)));

function createTx(type, data, signer, privateKey, timestamp) {
  const tx = { type, timestamp, data, signer };
  tx.id = txId(tx);
  tx.signature = sign(privateKey, tx.id);
  return tx;
}

// ---------------- Block ----------------
/** ข้อมูลที่นำไปคำนวณ Block Hash: Index, Time, Previous Hash, Data (ธุรกรรม), ผู้เสนอ */
const blockContent = (b) => ({ index: b.index, timestamp: b.timestamp, previousHash: b.previousHash, transactions: b.transactions, proposer: b.proposer, round: b.round });
const computeBlockHash = (b) => sha256(canonical(blockContent(b)));
const voteMessage = (hash, approve) => `vote:${hash}:${approve ? 1 : 0}`;

function createBlock({ index, previousHash, transactions, proposer, round, timestamp, privateKey }) {
  const block = { index, timestamp, previousHash, transactions, proposer, round };
  block.hash = computeBlockHash(block);
  block.proposerSignature = privateKey ? sign(privateKey, block.hash) : null;
  return block;
}

// ---------------- สถานะของระบบ (คำนวณจาก Blockchain ล้วนๆ) ----------------
function emptyState() {
  return { height: -1, lastHash: null, lastTimestamp: 0, systemKey: null, nodes: {}, teachers: {}, assignments: {}, submissions: {}, appeals: {}, studentHours: {}, penalizedEvidence: {} };
}

/** Node ที่มีสิทธิ์ลงคะแนน = Node ที่หน่วยงานได้รับอนุมัติและลงทะเบียนใน Genesis (Proof of Authority)
 *  เกณฑ์ 2/3 นับจาก Node ทั้งหมดเสมอ ผู้โจมตีจึงลดเกณฑ์ด้วยการทำให้ Node อื่นหายไปไม่ได้ */
function activeNodes(state) {
  return Object.values(state.nodes).sort((a, b) => a.id.localeCompare(b.id));
}
const quorum = (n) => Math.ceil(n * CONFIG.QUORUM_RATIO);

/** ผู้เสนอ Block หมุนเวียนตามลำดับ (Round-robin) ถ้ารอบแรกไม่ผ่าน รอบถัดไปเปลี่ยนคนเสนอ */
function expectedProposer(state, round) {
  const active = activeNodes(state);
  return active.length ? active[(state.height + 1 + round) % active.length].id : null;
}

function signerKey(state, signer) {
  const [kind, id] = String(signer).split(":");
  if (kind === "system") return state.systemKey;
  if (kind === "teacher") return state.teachers[id]?.publicKey;
  if (kind === "node") return state.nodes[id]?.publicKey;
  return null;
}

const fail = (msg) => { throw new Error(msg); };

/** ตรวจและนำธุรกรรม 1 รายการไปใช้กับสถานะ (โยน Error ถ้าผิดกฎ) */
function applyTx(state, tx, blockTimestamp, ctx = {}) {
  if (txId(tx) !== tx.id) fail("รหัสธุรกรรมไม่ตรงกับเนื้อหา (ถูกแก้ไข)");
  const d = tx.data || {};
  const [kind, signerId] = String(tx.signer).split(":");

  if (ctx.genesis) {
    if (tx.type === "SYSTEM_REGISTER") {
      if (!verify(d.publicKey, tx.id, tx.signature)) fail("ลายเซ็นระบบไม่ถูกต้อง");
      state.systemKey = d.publicKey;
      return;
    }
  } else {
    if (tx.timestamp > blockTimestamp + 5) fail("เวลาธุรกรรมอยู่ในอนาคต");
    if (blockTimestamp - tx.timestamp > CONFIG.MAX_TX_AGE) fail("ธุรกรรมเก่าเกินไป (สงสัยย้อนเวลา)");
  }
  const key = signerKey(state, tx.signer);
  if (!key) fail(`ไม่รู้จักผู้เซ็น ${tx.signer}`);
  if (!verify(key, tx.id, tx.signature)) fail(`ลายเซ็นของ ${tx.signer} ไม่ถูกต้อง (ปลอมลายเซ็น)`);

  const requireSigner = (expected) => { if (tx.signer !== expected) fail(`ธุรกรรม ${tx.type} ต้องเซ็นโดย ${expected}`); };
  const ownerOf = (submission) => state.assignments[submission.assignmentId].teacherId;

  switch (tx.type) {
    case "NODE_REGISTER":
    case "TEACHER_REGISTER":
      if (!ctx.genesis) fail("ลงทะเบียนได้เฉพาะใน Genesis Block");
      requireSigner("system");
      if (tx.type === "NODE_REGISTER") {
        state.nodes[d.id] = { id: d.id, name: d.name, org: d.org, publicKey: d.publicKey, reputation: CONFIG.START_REPUTATION, credits: 0, proposed: 0, penalties: 0 };
      } else {
        state.teachers[d.id] = { id: d.id, name: d.name, publicKey: d.publicKey, points: 0 };
      }
      return;

    case "RUBRIC_LOCK": {
      if (kind !== "teacher") fail("ล็อก Rubric ได้เฉพาะอาจารย์");
      if (!/^[0-9a-f]{64}$/.test(d.rubricHash || "")) fail("Hash Rubric ไม่ถูกต้อง");
      if (!(d.deadline > tx.timestamp)) fail("กำหนดส่งต้องอยู่หลังเวลาล็อก Rubric");
      if (!(d.gradeDeadline > d.deadline)) fail("กำหนดยืนยันคะแนนต้องอยู่หลังกำหนดส่ง");
      state.assignments[tx.id] = { id: tx.id, title: String(d.title || ""), teacherId: signerId, rubricHash: d.rubricHash, deadline: d.deadline, gradeDeadline: d.gradeDeadline, lockedAt: tx.timestamp };
      return;
    }

    case "SUBMIT": {
      requireSigner("system");
      const a = state.assignments[d.assignmentId] || fail("ไม่พบงาน (ต้องล็อก Rubric ก่อนรับงาน)");
      if (!/^[0-9a-f]{64}$/.test(d.fileHash || "") || !/^[0-9a-f]{64}$/.test(d.studentPid || "")) fail("Hash ไม่ถูกต้อง");
      if (Object.values(state.submissions).some((s) => s.assignmentId === a.id && s.studentPid === d.studentPid)) fail("นักศึกษาส่งงานนี้ไปแล้ว");
      const onTime = tx.timestamp <= a.deadline;
      state.submissions[tx.id] = { id: tx.id, assignmentId: a.id, studentPid: d.studentPid, fileHash: d.fileHash, submittedAt: tx.timestamp, onTime, aiReportHash: null, aiModel: null, grades: [] };
      if (onTime) state.studentHours[d.studentPid] = (state.studentHours[d.studentPid] || 0) + CONFIG.STUDENT_ONTIME_HOURS;
      return;
    }

    case "AI_RESULT": {
      requireSigner("system");
      const s = state.submissions[d.submissionId] || fail("ไม่พบงานที่ส่ง");
      if (s.aiReportHash) fail("บันทึกผล AI ได้ครั้งเดียว");
      s.aiReportHash = d.reportHash;
      s.aiModel = String(d.model || "");
      s.aiAt = tx.timestamp;
      return;
    }

    case "GRADE_CONFIRM": {
      const s = state.submissions[d.submissionId] || fail("ไม่พบงานที่ส่ง");
      requireSigner(`teacher:${ownerOf(s)}`);
      if (!s.aiReportHash) fail("ยังไม่มีผลตรวจจาก AI");
      if (s.grades.length) fail("ยืนยันไปแล้ว ต้องแก้ผ่านการอุทธรณ์");
      const onTime = tx.timestamp <= state.assignments[s.assignmentId].gradeDeadline;
      s.grades.push({ version: 1, gradeCommit: d.gradeCommit, teacherId: signerId, at: tx.timestamp, appealId: null, onTime, txId: tx.id });
      if (onTime) state.teachers[signerId].points += CONFIG.TEACHER_ONTIME_POINTS;
      return;
    }

    case "APPEAL": {
      requireSigner("system");
      const s = state.submissions[d.submissionId] || fail("ไม่พบงานที่ส่ง");
      if (!s.grades.length) fail("ยังไม่มีคะแนนให้อุทธรณ์");
      if (Object.values(state.appeals).some((a) => a.submissionId === s.id && !a.resolved)) fail("มีอุทธรณ์ค้างอยู่");
      state.appeals[tx.id] = { id: tx.id, submissionId: s.id, reasonHash: d.reasonHash, filedAt: tx.timestamp, resolved: false };
      return;
    }

    case "APPEAL_RESOLVE": {
      const ap = state.appeals[d.appealId] || fail("ไม่พบอุทธรณ์");
      if (ap.resolved) fail("ตอบอุทธรณ์นี้แล้ว");
      const s = state.submissions[ap.submissionId];
      requireSigner(`teacher:${ownerOf(s)}`);
      const onTime = tx.timestamp <= ap.filedAt + CONFIG.APPEAL_WINDOW;
      ap.resolved = true; ap.resolvedAt = tx.timestamp; ap.onTime = onTime;
      // ต่อท้ายเป็นเวอร์ชันใหม่ ไม่ทับของเดิม
      s.grades.push({ version: s.grades.length + 1, gradeCommit: d.gradeCommit, teacherId: signerId, at: tx.timestamp, appealId: ap.id, onTime, txId: tx.id });
      if (onTime) state.teachers[signerId].points += CONFIG.TEACHER_APPEAL_POINTS;
      return;
    }

    case "NODE_PENALTY": {
      // ลงโทษ Node จากหลักฐาน: Block ที่ถูกปฏิเสธ + คะแนนเสียงที่เซ็นไว้ ทุก Node คำนวณซ้ำได้เอง
      if (kind !== "node") fail("รายงานการลงโทษต้องเซ็นโดย Node");
      const ev = d.evidence || fail("ไม่มีหลักฐาน");
      if (state.penalizedEvidence[ev.block?.hash]) fail("หลักฐานนี้ถูกใช้ลงโทษไปแล้ว");
      const expected = judgeEvidence(ctx.baseState || state, ev);
      if (canonical(expected) !== canonical({ verdict: d.verdict, penalties: d.penalties })) fail("ผลการลงโทษไม่ตรงกับหลักฐาน");
      for (const p of d.penalties) { state.nodes[p.nodeId].reputation = Math.max(0, state.nodes[p.nodeId].reputation - p.amount); state.nodes[p.nodeId].penalties += 1; }
      state.penalizedEvidence[ev.block.hash] = true;
      return;
    }

    default:
      fail(`ไม่รู้จักธุรกรรมประเภท ${tx.type}`);
  }
}

/** ตรวจ Block ใหม่เทียบกับสถานะล่าสุด คืน { ok, reason, state } */
function validateBlock(state, block, nowTs = now()) {
  try {
    if (block.index !== state.height + 1) fail(`Index ต้องเป็น ${state.height + 1}`);
    if (block.previousHash !== state.lastHash) fail("Previous Hash ไม่ตรงกับ Block ล่าสุด");
    if (computeBlockHash(block) !== block.hash) fail("Block Hash ไม่ตรงกับเนื้อหา");
    if (block.timestamp < state.lastTimestamp) fail("เวลาของ Block ย้อนหลัง Block ก่อนหน้า");
    if (block.timestamp > nowTs + 5) fail("เวลาของ Block อยู่ในอนาคต");
    const active = activeNodes(state);
    if (!Number.isInteger(block.round) || block.round < 0 || block.round >= active.length) fail("รอบการเสนอไม่ถูกต้อง");
    if (block.proposer !== expectedProposer(state, block.round)) fail(`ยังไม่ถึงคิวของ ${block.proposer} ในการเสนอ Block`);
    if (!verify(state.nodes[block.proposer].publicKey, block.hash, block.proposerSignature)) fail("ลายเซ็นผู้เสนอ Block ไม่ถูกต้อง");
    if (!Array.isArray(block.transactions) || !block.transactions.length) fail("Block ต้องมีธุรกรรมอย่างน้อย 1 รายการ");
    if (new Set(block.transactions.map((t) => t.id)).size !== block.transactions.length) fail("มีธุรกรรมซ้ำใน Block");

    const next = structuredClone(state);
    block.transactions.forEach((tx, i) => {
      try { applyTx(next, tx, block.timestamp, { baseState: state }); }
      catch (e) { fail(`ธุรกรรมที่ ${i + 1} (${tx.type}): ${e.message}`); }
    });
    next.height = block.index; next.lastHash = block.hash; next.lastTimestamp = block.timestamp;
    return { ok: true, state: next };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

/** ตัดสินหลักฐาน: Block นั้นผิดกฎจริงไหม แล้วใครต้องถูกลงโทษ */
function judgeEvidence(baseState, ev) {
  const block = ev.block;
  const votes = (ev.votes || []).filter((v) => baseState.nodes[v.nodeId] && verify(baseState.nodes[v.nodeId].publicKey, voteMessage(block.hash, v.approve), v.signature));
  if (block.index !== baseState.height + 1 || block.previousHash !== baseState.lastHash) return { verdict: "stale", penalties: [] };
  const proposerSigned = baseState.nodes[block.proposer] && verify(baseState.nodes[block.proposer].publicKey, block.hash, block.proposerSignature);
  const valid = validateBlock(baseState, block, Infinity).ok;
  const penalties = [];
  if (!valid) {
    if (proposerSigned) penalties.push({ nodeId: block.proposer, amount: CONFIG.BAD_PROPOSER_PENALTY, reason: "เสนอ Block ที่ผิดกฎ" });
    for (const v of votes) if (v.approve && v.nodeId !== block.proposer) penalties.push({ nodeId: v.nodeId, amount: CONFIG.BAD_VOTER_PENALTY, reason: "เห็นชอบ Block ที่ผิดกฎ" });
  } else {
    for (const v of votes) if (!v.approve) penalties.push({ nodeId: v.nodeId, amount: CONFIG.BAD_VOTER_PENALTY, reason: "คัดค้าน Block ที่ถูกต้อง" });
  }
  return { verdict: valid ? "valid-block" : "invalid-block", penalties };
}

/** ให้รางวัล Node หลัง Block ผ่าน Consensus */
function applyConsensusRewards(state, block) {
  const c = block.consensus;
  const good = (n) => n.reputation >= CONFIG.MIN_REPUTATION; // Node ที่ชื่อเสียงต่ำไม่ได้รับรางวัล
  const p = state.nodes[block.proposer];
  p.proposed += 1;
  if (good(p)) p.credits += CONFIG.PROPOSER_CREDIT;
  for (const v of c.votes) {
    const n = state.nodes[v.nodeId];
    if (!n) continue;
    if (v.approve) { if (good(n)) n.credits += CONFIG.VOTER_CREDIT; }
    else n.reputation = Math.max(0, n.reputation - CONFIG.DISSENT_PENALTY);
  }
}

function checkConsensusProof(state, block) {
  const c = block.consensus || fail("ไม่มีหลักฐาน Consensus");
  const eligible = activeNodes(state).map((n) => n.id);
  const seen = new Set();
  let approvals = 0;
  for (const v of c.votes) {
    if (!eligible.includes(v.nodeId) || seen.has(v.nodeId)) fail("ผู้ลงคะแนนไม่มีสิทธิ์หรือซ้ำ");
    if (!verify(state.nodes[v.nodeId].publicKey, voteMessage(block.hash, v.approve), v.signature)) fail(`ลายเซ็นคะแนนเสียงของ ${v.nodeId} ไม่ถูกต้อง`);
    seen.add(v.nodeId);
    if (v.approve) approvals++;
  }
  if (approvals < quorum(eligible.length)) fail("เสียงเห็นชอบไม่ถึง 2/3");
}

/** สร้างสถานะจาก Blockchain ทั้งสาย (ตรวจทุก Block ซ้ำ) */
function buildState(chain) {
  let state = emptyState();
  chain.forEach((block, i) => {
    if (i === 0) {
      if (block.index !== 0 || block.previousHash !== ZERO_HASH || computeBlockHash(block) !== block.hash) fail("Genesis Block ไม่ถูกต้อง");
      block.transactions.forEach((tx) => applyTx(state, tx, block.timestamp, { genesis: true }));
      Object.assign(state, { height: 0, lastHash: block.hash, lastTimestamp: block.timestamp });
      return;
    }
    const r = validateBlock(state, block, Infinity);
    if (!r.ok) fail(`Block #${i}: ${r.reason}`);
    checkConsensusProof(state, block);
    applyConsensusRewards(r.state, block);
    state = r.state;
  });
  return state;
}

/** Data Verification: ตรวจทีละ Block ว่า Hash ตรงเนื้อหา, ต่อกับ Block ก่อนหน้า, ลายเซ็นถูกต้อง */
function verifyChain(chain, trustedGenesisHash) {
  const nodesKeys = {};
  const blocks = chain.map((b, i) => {
    const problems = [];
    const recomputed = computeBlockHash(b);
    if (recomputed !== b.hash) problems.push("Hash ที่คำนวณใหม่ไม่ตรงกับ Block Hash ที่เก็บไว้ (เนื้อหาถูกแก้)");
    if (b.index !== i) problems.push("Index ไม่ต่อเนื่อง");
    if (i === 0) {
      if (b.hash !== trustedGenesisHash) problems.push("Genesis Block ไม่ตรงกับของเครือข่าย");
      for (const tx of b.transactions) if (tx.type === "NODE_REGISTER") nodesKeys[tx.data.id] = tx.data.publicKey;
    } else {
      if (b.previousHash !== chain[i - 1].hash) problems.push("Previous Hash ไม่ตรงกับ Hash ของ Block ก่อนหน้า (สายขาด)");
      if (!nodesKeys[b.proposer] || !verify(nodesKeys[b.proposer], b.hash, b.proposerSignature)) problems.push("ลายเซ็นผู้เสนอ Block ไม่ตรงกับ Block Hash");
      const badVotes = (b.consensus?.votes || []).filter((v) => !nodesKeys[v.nodeId] || !verify(nodesKeys[v.nodeId], voteMessage(b.hash, v.approve), v.signature));
      if (badVotes.length) problems.push(`ลายเซ็นคะแนนเสียงไม่ตรง ${badVotes.length} รายการ`);
    }
    return { index: b.index, storedHash: b.hash, recomputedHash: recomputed, previousHash: b.previousHash, ok: problems.length === 0, problems };
  });
  const firstBad = blocks.find((b) => !b.ok);
  return { ok: !firstBad, firstBadIndex: firstBad ? firstBad.index : null, blocks };
}

module.exports = { CONFIG, ZERO_HASH, now, createTx, createBlock, computeBlockHash, voteMessage, emptyState, activeNodes, quorum, expectedProposer, validateBlock, judgeEvidence, buildState, verifyChain, applyTx };
