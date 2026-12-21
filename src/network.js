// จำลองเครือข่าย 5 Node: แต่ละ Node เก็บ Blockchain ของตัวเองแยกไฟล์ และลงคะแนนเสียงเอง
const fs = require("fs");
const path = require("path");
const { generateKeys, sign, canonical, newFileKey } = require("./crypto");
const bc = require("./blockchain");

const NODE_LIST = [
  { id: "n1", name: "Node คณะวิศวกรรมศาสตร์", org: "คณะวิศวกรรมศาสตร์" },
  { id: "n2", name: "Node สำนักทะเบียน", org: "สำนักทะเบียนและประมวลผล" },
  { id: "n3", name: "Node ศูนย์คอมพิวเตอร์", org: "ศูนย์คอมพิวเตอร์" },
  { id: "n4", name: "Node ประกันคุณภาพ", org: "สำนักประกันคุณภาพการศึกษา" },
  { id: "n5", name: "Node หน่วยงานภายนอก", org: "หน่วยงานรับรองมาตรฐานภายนอก" },
];
const TEACHER_LIST = [
  { id: "t1", name: "อ.ดร.วิชัย สอนดี" },
  { id: "t2", name: "อ.มาลี ตรวจไว" },
];

class Network {
  constructor(dataDir) {
    this.dir = dataDir;
    this.nodesDir = path.join(dataDir, "nodes");
    this.metaFile = path.join(dataDir, "network.json");
    this.keysFile = path.join(dataDir, "keys.json");
    this._stateCache = { key: null, state: null };
    if (!fs.existsSync(this.metaFile)) this.init();
    this.keys = JSON.parse(fs.readFileSync(this.keysFile, "utf8"));
  }

  // ---------- ตั้งค่าเริ่มต้น + Genesis Block ----------
  init() {
    fs.mkdirSync(this.nodesDir, { recursive: true });
    const keys = { system: generateKeys(), attacker: generateKeys(), storageKey: newFileKey(), teachers: {}, nodes: {} };
    TEACHER_LIST.forEach((t) => (keys.teachers[t.id] = generateKeys()));
    NODE_LIST.forEach((n) => (keys.nodes[n.id] = generateKeys()));
    fs.writeFileSync(this.keysFile, JSON.stringify(keys, null, 2));

    const t0 = this.realNow();
    const sk = keys.system.privateKey;
    const txs = [
      bc.createTx("SYSTEM_REGISTER", { name: "ระบบรับงานของมหาวิทยาลัย", publicKey: keys.system.publicKey }, "system", sk, t0),
      ...NODE_LIST.map((n) => bc.createTx("NODE_REGISTER", { ...n, publicKey: keys.nodes[n.id].publicKey }, "system", sk, t0)),
      ...TEACHER_LIST.map((t) => bc.createTx("TEACHER_REGISTER", { id: t.id, publicKey: keys.teachers[t.id].publicKey }, "system", sk, t0)),
    ];
    const genesis = bc.createBlock({ index: 0, previousHash: bc.ZERO_HASH, transactions: txs, proposer: "genesis", round: 0, timestamp: t0 });
    genesis.consensus = { votes: [], note: "Genesis Block สร้างตอนตั้งเครือข่าย ทุก Node เริ่มจาก Block เดียวกัน" };
    NODE_LIST.forEach((n) => this.writeChain(n.id, [genesis]));
    this.writeMeta({ genesisHash: genesis.hash, clockOffset: 0, autoMine: true, modes: {}, pending: [], rounds: [], roundSeq: 0 });
  }

  // ---------- ไฟล์ ----------
  readMeta() { return JSON.parse(fs.readFileSync(this.metaFile, "utf8")); }
  writeMeta(m) { fs.writeFileSync(this.metaFile, JSON.stringify(m, null, 2)); }
  chainFile(id) { return path.join(this.nodesDir, `${id}.json`); }
  readChain(id) { try { return JSON.parse(fs.readFileSync(this.chainFile(id), "utf8")); } catch { return []; } }
  writeChain(id, chain) { fs.writeFileSync(this.chainFile(id), JSON.stringify(chain, null, 2)); }

  // ---------- เวลา (เลื่อนได้เพื่อสาธิต) ----------
  realNow() { return Math.floor(Date.now() / 1000); }
  now() { return this.realNow() + (this.readMeta().clockOffset || 0); }
  advance(hours) {
    const m = this.readMeta();
    if (m.pending.length) throw new Error("ยังมีธุรกรรมรอเข้า Block กด Add block ก่อนเลื่อนเวลา");
    m.clockOffset += Math.round(hours * 3600);
    this.writeMeta(m);
    return this.now();
  }

  // ---------- มุมมองของแต่ละ Node ----------
  nodeInfo() {
    const m = this.readMeta();
    const chains = NODE_LIST.map((n) => ({ ...n, chain: this.readChain(n.id) }));
    const majority = this.majority(chains, m.genesisHash);
    const state = this.state();
    return chains.map((n) => {
      const v = bc.verifyChain(n.chain, m.genesisHash);
      const last = n.chain[n.chain.length - 1];
      const s = state.nodes[n.id];
      return {
        id: n.id, name: n.name, org: n.org, mode: m.modes[n.id] || "honest",
        length: n.chain.length, lastHash: last?.hash, chainValid: v.ok, firstBadIndex: v.firstBadIndex,
        inSync: v.ok && last?.hash === majority.lastHash,
        reputation: s?.reputation, credits: s?.credits, proposed: s?.proposed, penalties: s?.penalties,
        flagged: s ? s.reputation < bc.CONFIG.MIN_REPUTATION : false,
      };
    });
  }

  /** Blockchain ที่ Node ส่วนใหญ่ถือ (และตรวจแล้วว่าถูกต้อง) */
  majority(chains, genesisHash) {
    chains = chains || NODE_LIST.map((n) => ({ id: n.id, chain: this.readChain(n.id) }));
    genesisHash = genesisHash || this.readMeta().genesisHash;
    const groups = {};
    for (const n of chains) {
      if (!bc.verifyChain(n.chain, genesisHash).ok) continue;
      const key = n.chain[n.chain.length - 1].hash;
      (groups[key] = groups[key] || { lastHash: key, chain: n.chain, nodes: [] }).nodes.push(n.id);
    }
    const best = Object.values(groups).sort((a, b) => b.nodes.length - a.nodes.length || b.chain.length - a.chain.length)[0];
    if (!best) throw new Error("ไม่มี Node ใดถือ Blockchain ที่ถูกต้อง");
    return best;
  }

  chain() { return this.majority().chain; }

  /** สถานะระบบที่คำนวณจาก Blockchain ของเสียงส่วนใหญ่ */
  state() {
    const maj = this.majority();
    const key = `${maj.lastHash}:${maj.chain.length}`;
    if (this._stateCache.key !== key) this._stateCache = { key, state: bc.buildState(maj.chain) };
    return this._stateCache.state;
  }

  // ---------- ธุรกรรม ----------
  sign(signer, type, data) {
    const [kind, id] = signer.split(":");
    const key = kind === "system" ? this.keys.system.privateKey : kind === "teacher" ? this.keys.teachers[id].privateKey : this.keys.nodes[id].privateKey;
    return bc.createTx(type, data, signer, key, this.now());
  }

  /** ส่งธุรกรรมเข้าคิว ถ้าเปิดโหมดอัตโนมัติจะสร้าง Block ทันที */
  submit(tx) {
    const m = this.readMeta();
    // ตรวจเบื้องต้นกับสถานะปัจจุบัน + ธุรกรรมที่รออยู่
    const check = structuredClone(this.state());
    for (const p of m.pending) { try { bc.applyTx(check, p, this.now(), { baseState: this.state() }); } catch {} }
    bc.applyTx(check, tx, this.now(), { baseState: this.state() });
    m.pending.push(tx);
    this.writeMeta(m);
    return m.autoMine ? this.addBlock() : { committed: false, queued: true, rounds: [] };
  }

  // ---------- Consensus: เสนอ Block → ทุก Node ตรวจและลงคะแนน → ผ่านเมื่อได้ ≥ 2/3 ----------
  addBlock() {
    const m = this.readMeta();
    if (!m.pending.length) throw new Error("ไม่มีธุรกรรมรอเข้า Block");
    const rounds = [];
    const state = this.state();
    const active = bc.activeNodes(state);
    const needed = bc.quorum(active.length);

    for (let round = 0; round < active.length; round++) {
      const meta = this.readMeta();
      const proposerId = bc.expectedProposer(state, round);
      const malicious = meta.modes[proposerId] === "malicious";
      const record = { seq: ++meta.roundSeq, height: state.height + 1, round, proposer: proposerId, proposerMode: malicious ? "malicious" : "honest", needed, eligible: active.length, at: this.now() };

      const proposerChain = this.readChain(proposerId);
      if (!malicious && proposerChain[proposerChain.length - 1]?.hash !== state.lastHash) {
        rounds.push({ ...record, result: "skipped", reason: "Blockchain ของ Node ผู้เสนอไม่ตรงกับเสียงส่วนใหญ่ ต้องซ่อมก่อน", votes: [] });
        meta.rounds.unshift(rounds[rounds.length - 1]); this.writeMeta(meta);
        continue;
      }

      // 1) ผู้เสนอเลือกธุรกรรมที่ถูกต้อง (Node สุจริต) หรือแอบใส่ธุรกรรมปลอม (Node ประสงค์ร้าย)
      const { txs, dropped } = this.selectTransactions(state, meta.pending, record.height);
      if (dropped.length) meta.pending = meta.pending.filter((t) => !dropped.includes(t.id));
      if (malicious) txs.push(this.forgeTx(state));
      if (!txs.length) { this.writeMeta(meta); throw new Error("ไม่มีธุรกรรมที่ถูกต้องให้สร้าง Block"); }

      const timestamp = Math.max(this.now(), state.lastTimestamp);
      const block = bc.createBlock({ index: record.height, previousHash: state.lastHash, transactions: txs, proposer: proposerId, round, timestamp, privateKey: this.keys.nodes[proposerId].privateKey });

      // 2) ทุก Node ที่มีสิทธิ์ตรวจ Block เองแล้วเซ็นคะแนนเสียง
      const votes = active.map((n) => {
        const { approve, reason } = this.vote(n.id, meta.modes, block, malicious);
        return { nodeId: n.id, approve, reason, signature: sign(this.keys.nodes[n.id].privateKey, bc.voteMessage(block.hash, approve)) };
      });
      const approvals = votes.filter((v) => v.approve).length;
      Object.assign(record, { blockHash: block.hash, txCount: txs.length, approvals, votes: votes.map(({ signature, ...v }) => v) });

      if (approvals >= needed) {
        // 3) ผ่าน: ทุก Node ที่ซิงก์อยู่ต่อ Block นี้เข้าสายของตัวเอง
        block.consensus = { votes: votes.map(({ reason, ...v }) => v), approvals, needed, eligible: active.length };
        for (const n of NODE_LIST) {
          const chain = this.readChain(n.id);
          if (chain[chain.length - 1]?.hash === block.previousHash) { chain.push(block); this.writeChain(n.id, chain); }
        }
        const included = new Set(txs.map((t) => t.id));
        meta.pending = meta.pending.filter((t) => !included.has(t.id));
        record.result = "committed";
        meta.rounds.unshift(record); meta.rounds = meta.rounds.slice(0, 60);
        this.writeMeta(meta);
        rounds.push(record);
        return { committed: true, block, rounds };
      }

      // 4) ไม่ผ่าน: Node สุจริตยื่นหลักฐานเพื่อลงโทษ Node ที่ทำผิด (ทุก Node คำนวณซ้ำได้)
      record.result = "rejected";
      const evidence = { block, votes };
      const judged = bc.judgeEvidence(state, evidence);
      const reporter = active.find((n) => (meta.modes[n.id] || "honest") === "honest");
      if (judged.penalties.length && reporter) {
        meta.pending.unshift(bc.createTx("NODE_PENALTY", { evidence, ...judged }, `node:${reporter.id}`, this.keys.nodes[reporter.id].privateKey, this.now()));
        record.penalties = judged.penalties;
      }
      meta.rounds.unshift(record); meta.rounds = meta.rounds.slice(0, 60);
      this.writeMeta(meta);
      rounds.push(record);
    }
    return { committed: false, rounds };
  }

  /** เลือกธุรกรรมที่ผ่านกฎตามลำดับ ทิ้งที่ผิดกฎหรือหมดอายุ */
  selectTransactions(state, pending, height) {
    const s = structuredClone(state);
    const ts = Math.max(this.now(), state.lastTimestamp);
    const txs = [], dropped = [];
    for (const tx of pending) {
      if (tx.type === "NODE_PENALTY" && tx.data.evidence.block.index !== height) { dropped.push(tx.id); continue; }
      try { bc.applyTx(s, tx, ts, { baseState: state }); txs.push(tx); } catch { dropped.push(tx.id); }
    }
    return { txs, dropped };
  }

  /** Node ประสงค์ร้ายปลอมธุรกรรม: ปลอมลายเซ็นอาจารย์เพื่อแก้คะแนน หรือสร้างงานปลอม */
  forgeTx(state) {
    const k = this.keys.attacker.privateKey;
    const target = Object.values(state.submissions).find((s) => s.aiReportHash && !s.grades.length) || Object.values(state.submissions).find((s) => s.aiReportHash);
    if (target) {
      const owner = state.assignments[target.assignmentId].teacherId;
      return bc.createTx("GRADE_CONFIRM", { submissionId: target.id, gradeCommit: "f".repeat(64), forged: true }, `teacher:${owner}`, k, this.now());
    }
    return bc.createTx("RUBRIC_LOCK", { title: "งานปลอม", rubricHash: "e".repeat(64), deadline: this.now() + 60, gradeDeadline: this.now() + 120, forged: true }, "teacher:t1", k, this.now());
  }

  /** การลงคะแนนของแต่ละ Node */
  vote(nodeId, modes, block, proposerMalicious) {
    if ((modes[nodeId] || "honest") === "malicious") {
      return proposerMalicious
        ? { approve: true, reason: "สมรู้ร่วมคิด: เห็นชอบ Block ของพวกเดียวกันโดยไม่ตรวจ" }
        : { approve: false, reason: "ขัดขวาง: คัดค้าน Block ของ Node สุจริต" };
    }
    const chain = this.readChain(nodeId);
    const v = bc.verifyChain(chain, this.readMeta().genesisHash);
    if (!v.ok) return { approve: false, reason: `Blockchain ในเครื่องเสียหายที่ Block #${v.firstBadIndex} ตรวจ Block ใหม่ไม่ได้` };
    let local;
    try { local = bc.buildState(chain); } catch (e) { return { approve: false, reason: `ข้อมูลในเครื่องผิดกฎ: ${e.message}` }; }
    const r = bc.validateBlock(local, block, this.now());
    return r.ok ? { approve: true, reason: "ตรวจแล้วถูกต้องตามกฎทุกข้อ" } : { approve: false, reason: r.reason };
  }

  // ---------- เครื่องมือสาธิต ----------
  setMode(nodeId, mode) {
    if (!NODE_LIST.some((n) => n.id === nodeId)) throw new Error("ไม่พบ Node");
    const m = this.readMeta();
    m.modes[nodeId] = mode === "malicious" ? "malicious" : "honest";
    this.writeMeta(m);
  }

  setAutoMine(on) { const m = this.readMeta(); m.autoMine = !!on; this.writeMeta(m); }

  /** แอบแก้ข้อมูลใน Block ของ Node เดียว: none = แก้เฉยๆ, block = คำนวณ Hash Block นั้นใหม่, all = คำนวณใหม่ทั้งสาย */
  tamper(nodeId, index, rehash = "none") {
    if (!NODE_LIST.some((n) => n.id === nodeId)) throw new Error("ไม่พบ Node");
    const chain = this.readChain(nodeId);
    const b = chain[index];
    if (!b || index === 0) throw new Error("เลือก Block ที่ไม่ใช่ Genesis");
    const tx = b.transactions[0];
    if (tx.data.gradeCommit) tx.data.gradeCommit = "a".repeat(64);
    else if (tx.data.fileHash) tx.data.fileHash = "b".repeat(64);
    else if (tx.data.reportHash) tx.data.reportHash = "c".repeat(64);
    else tx.data.tampered = true;
    if (rehash !== "none") {
      for (let i = index; i < (rehash === "all" ? chain.length : index + 1); i++) {
        if (i > index) chain[i].previousHash = chain[i - 1].hash;
        chain[i].hash = bc.computeBlockHash(chain[i]);
      }
    }
    this.writeChain(nodeId, chain);
    return { message: `แก้ข้อมูลใน Block #${index} ของ ${nodeId} แล้ว (${tx.type})` };
  }

  /** ซ่อม Node: คัดลอก Blockchain จาก Node เสียงส่วนใหญ่ */
  repair(nodeId) {
    if (!NODE_LIST.some((n) => n.id === nodeId)) throw new Error("ไม่พบ Node");
    const maj = this.majority();
    this.writeChain(nodeId, structuredClone(maj.chain));
    return { message: `คัดลอก Blockchain ${maj.chain.length} Block จาก ${maj.nodes.join(", ")} มาให้ ${nodeId} แล้ว` };
  }

  info() {
    const m = this.readMeta();
    return { genesisHash: m.genesisHash, autoMine: m.autoMine, pending: m.pending, rounds: m.rounds.slice(0, 20), now: this.now(), config: bc.CONFIG };
  }
}

module.exports = { Network, NODE_LIST, TEACHER_LIST, canonical };
