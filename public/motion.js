// ส่วนโต้ตอบและภาพเคลื่อนไหว: ฉากโหวต Consensus, ขั้นตอนส่งงาน, ห้องทดลอง Hash
// ใช้ ui, $, esc, hash, fp, short, avatar จาก app.js (เรียกตอนทำงานจริงเท่านั้น)

// ---------- ตัวช่วย ----------
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(.22,.8,.26,1)";
function anim(el, frames, opts) {
  if (!el || calm()) return Promise.resolve();
  return el.animate(frames, { easing: EASE, fill: "backwards", ...opts }).finished.catch(() => {});
}
const rise = (el, i = 0, y = 14) => anim(el, [{ opacity: 0, transform: `translateY(${y}px)` }, { opacity: 1, transform: "none" }], { duration: 420, delay: Math.min(i, 9) * 45 });
const pop = (el, delay = 0) => anim(el, [{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "scale(1.06)", offset: 0.7 }, { opacity: 1, transform: "none" }], { duration: 320, delay });

const prefs = {
  get show() { try { return localStorage.getItem("show-consensus") !== "0"; } catch { return true; } },
  set show(v) { try { localStorage.setItem("show-consensus", v ? "1" : "0"); } catch { /* ไม่มีที่เก็บก็ใช้ค่าเริ่มต้น */ } },
};

// ---------- SHA-256 ในเบราว์เซอร์ (ให้ผลเท่ากับฝั่งเซิร์ฟเวอร์) ----------
const K256 = (() => {
  const k = [];
  for (let n = 2; k.length < 64; n++) { let prime = true; for (let f = 2; f * f <= n; f++) if (n % f === 0) { prime = false; break; } if (prime) k.push((Math.cbrt(n) % 1 * 2 ** 32) | 0); }
  return k;
})();
function sha256(input) {
  const src = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const len = ((src.length + 8) >> 6 << 6) + 64;
  const msg = new Uint8Array(len); msg.set(src); msg[src.length] = 0x80;
  const view = new DataView(msg.buffer);
  view.setUint32(len - 8, Math.floor(src.length / 2 ** 29)); view.setUint32(len - 4, (src.length << 3) >>> 0);
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], w = new Int32Array(64);
  const r = (x, n) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < len; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(o + i * 4);
    for (let i = 16; i < 64; i++) w[i] = (w[i - 16] + (r(w[i - 15], 7) ^ r(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (r(w[i - 2], 17) ^ r(w[i - 2], 19) ^ (w[i - 2] >>> 10))) | 0;
    let [a, b, c, d, e, f, g, z] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (z + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0;
      const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      z = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, z].forEach((x, i) => (h[i] = (h[i] + x) | 0));
  }
  return h.map((x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
}
async function hashFile(file) {
  const buf = await file.arrayBuffer();
  if (!globalThis.crypto?.subtle) return sha256(new Uint8Array(buf));
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// ---------- หน้าต่างกลางจอ ----------
function openStage(label, html) {
  const dlg = $("#stage");
  dlg.setAttribute("aria-label", label);
  dlg.innerHTML = html;
  dlg.showModal();
  anim(dlg, [{ opacity: 0, transform: "translateY(24px) scale(.97)" }, { opacity: 1, transform: "none" }], { duration: 360 });
  const st = { dlg, dead: false, q: (s) => dlg.querySelector(s) };
  st.closed = new Promise((ok) => dlg.addEventListener("close", () => { st.dead = true; ok(); }, { once: true }));
  st.wait = (ms) => (calm() ? Promise.resolve() : Promise.race([new Promise((ok) => setTimeout(ok, ms)), st.closed]));
  // เวลาอ่านผลลัพธ์ ต้องรอแม้ปิดภาพเคลื่อนไหว
  st.hold = (ms) => Promise.race([new Promise((ok) => setTimeout(ok, ms)), st.closed]);
  st.close = async () => { if (st.dead) return; await anim(dlg, [{ opacity: 1 }, { opacity: 0, transform: "scale(.98)" }], { duration: 180, fill: "forwards" }); dlg.getAnimations().forEach((a) => a.cancel()); if (!st.dead) dlg.close(); };
  return st;
}

// ---------- ฉากโหวต: ใช้ผลโหวตจริงที่เซิร์ฟเวอร์ส่งกลับมาทุกรอบ ----------
async function theater(rounds) {
  const nodes = ui.data.nodes;
  const place = nodes.map((_, i) => { const t = ((-90 + (360 / nodes.length) * i) * Math.PI) / 180; return [50 + 39 * Math.cos(t), 50 + 37 * Math.sin(t)]; });
  const first = rounds[0], needed = first.needed;
  const tail = ui.data.chain.filter((b) => b.index < first.height).slice(-3);
  const st = openStage("ผลโหวตของ Node", `
    <div class="st-head"><h2 class="st-title"></h2><button class="st-x" data-stage-close>ข้าม</button></div>
    <div class="ring"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${place.map(([x, y]) => `<line x1="50" y1="50" x2="${x}" y2="${y}"/>`).join("")}</svg>
      ${nodes.map((n, i) => `<div class="peer" data-peer="${n.id}" style="left:${place[i][0]}%;top:${place[i][1]}%">${avatar(n.id, "node-id")}<span>${esc(n.name.replace("Node ", ""))}</span></div>`).join("")}
      <div class="core"><b>#${first.height}</b><span class="core-fp"></span></div></div>
    <div class="meter" aria-hidden="true">${nodes.map((_, i) => `<i class="${i + 1 === needed ? "goal" : ""}"></i>`).join("")}<span>ต้องได้ ${needed} เสียง</span></div>
    <p class="st-note" aria-live="polite"></p>
    <div class="strip" aria-hidden="true">${tail.map((b) => `<div class="cube">#${b.index}${fp(b.hash)}</div>`).join("")}<div class="cube slot">#${first.height}</div></div>
    <label class="switch"><input type="checkbox" role="switch" data-show ${prefs.show ? "checked" : ""}> แสดงฉากนี้ทุกครั้งที่สร้าง Block</label>`);
  const core = st.q(".core"), lines = [...st.dlg.querySelectorAll("line")], slots = [...st.dlg.querySelectorAll(".meter i")];
  const note = (t) => (st.q(".st-note").textContent = t);
  const offset = (el) => { const a = el.getBoundingClientRect(), b = core.getBoundingClientRect(); return [a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2]; };

  const play = async () => {
    for (const [n, r] of rounds.entries()) {
      const k = n ? 0.6 : 1; // รอบหลังเล่นเร็วขึ้น
      st.q(".st-title").textContent = `รอบที่ ${r.round + 1}: ${r.proposer} เสนอ Block #${r.height}`;
      note(r.proposerMode === "malicious" ? "ผู้เสนอประสงค์ร้าย แอบใส่ธุรกรรมปลอมมาด้วย" : "ส่ง Block ให้ทุก Node ตรวจ");
      st.dlg.querySelectorAll(".peer").forEach((p) => { p.className = "peer"; // ดูจากเหตุผลของรอบนั้น ไม่ใช่โหมดปัจจุบัน เพื่อให้เล่นซ้ำแล้วตรงกับตอนเกิดจริง
        const v = r.votes.find((x) => x.nodeId === p.dataset.peer); if (/^(สมรู้ร่วมคิด|ขัดขวาง)/.test(v?.reason)) p.classList.add("evil"); });
      lines.forEach((l) => l.setAttribute("class", "")); slots.forEach((s) => s.classList.remove("on"));
      core.className = "core"; core.querySelector(".core-fp").innerHTML = fp(r.blockHash);
      const from = st.q(`[data-peer="${r.proposer}"]`); from.classList.add("prop");
      const [x, y] = offset(from.querySelector(".avatar"));
      await anim(core, [{ opacity: 0, transform: `translate(${x}px,${y}px) scale(.3)` }, { opacity: 1, transform: "none" }], { duration: 560 * k });
      if (st.dead) return;
      if (r.result === "skipped") { note(r.reason); core.classList.add("no"); await st.hold(900); if (st.dead) return; continue; }
      await st.wait(160 * k);
      let yes = 0;
      for (const v of r.votes) {
        const i = nodes.findIndex((x) => x.id === v.nodeId), el = st.q(`[data-peer="${v.nodeId}"]`);
        lines[i].setAttribute("class", v.approve ? "y" : "n");
        el.classList.add(v.approve ? "yes" : "no"); el.title = v.reason;
        anim(el.querySelector(".avatar"), [{ transform: "scale(1)" }, { transform: "scale(1.22)" }, { transform: "scale(1)" }], { duration: 300 * k });
        if (v.approve) slots[yes++].classList.add("on");
        await st.wait(240 * k);
        if (st.dead) return;
      }
      if (r.result === "committed") {
        core.classList.add("yes"); st.q(".meter").classList.add("pass");
        note(`เห็นชอบ ${r.approvals} จาก ${r.eligible} เสียง Block #${r.height} ต่อเข้า Chain แล้ว`);
        await st.wait(420);
        if (st.dead) return;
        const slot = st.q(".slot"), [sx, sy] = offset(slot);
        await anim(core, [{ transform: "none" }, { transform: `translate(${sx}px,${sy}px) scale(.62)` }], { duration: 620, easing: "cubic-bezier(.5,0,.2,1)" });
        if (st.dead) return;
        core.style.visibility = "hidden"; slot.classList.remove("slot"); slot.innerHTML = `#${r.height}${fp(r.blockHash)}`; pop(slot);
      } else {
        core.classList.add("no");
        note(`ได้ ${r.approvals} จาก ${r.eligible} เสียง ไม่ถึง ${r.needed} Block ถูกตีกลับ${r.penalties?.length ? ` และลงโทษ ${r.penalties.map((p) => `${p.nodeId} −${p.amount}`).join(", ")}` : ""}`);
        await anim(core, [0, -9, 8, -6, 4, 0].map((d) => ({ transform: `translateX(${d}px)` })), { duration: 380 });
        await st.wait(n === rounds.length - 1 ? 0 : 650);
      }
      if (st.dead) return;
    }
    const last = rounds[rounds.length - 1];
    st.q(".st-x").textContent = "ปิด";
    if (last.result === "committed") { await st.hold(1300); st.close(); }
    else st.q(".st-title").textContent = rounds.length > 1 ? `Block #${last.height} ไม่ผ่านทั้ง ${rounds.length} รอบ` : `Block #${last.height} ไม่ผ่านในรอบที่ ${last.round + 1}`;
  };
  play();
  await st.closed;
}

// ---------- ขั้นตอนส่งงาน ----------
function submitStage(file) {
  const st = openStage("ขั้นตอนการส่งงาน", `<div class="st-head"><h2 class="st-title">กำลังส่ง ${esc(file.name)}</h2><button class="st-x" data-stage-close>ซ่อน</button></div><ol class="flow" aria-live="polite"></ol>`);
  const add = (title) => {
    const li = document.createElement("li");
    li.className = "run"; li.innerHTML = `<span class="dot"></span><div><b>${esc(title)}</b><div class="muted"></div></div>`;
    st.q(".flow")?.append(li); rise(li, 0, 10);
    return (cls, html, name) => { li.className = cls; li.querySelector(".muted").innerHTML = html; if (name) li.querySelector("b").textContent = name; pop(li.querySelector(".dot")); };
  };
  const votes = (res) => {
    const r = res?.rounds?.[res.rounds.length - 1];
    return r ? `<span class="votes" aria-hidden="true">${(r.votes || []).map((v) => `<i class="${v.approve ? "y" : ""}"></i>`).join("")}</span>เห็นชอบ ${r.approvals ?? 0}/${r.eligible} เสียง` : "กด Add block เพื่อบันทึกลง Chain";
  };
  const blockStep = async (title, res) => {
    const done = add(title); await st.wait(380);
    if (res.blockStatus === "committed") done("ok", votes(res), `${title} ลง Block #${res.blockIndex}`); else done("wait", votes(res), `${title} รอเข้า Block`);
    await st.wait(260);
  };
  let local, busy;
  return {
    async start() {
      const done = add("คำนวณ Hash ของไฟล์ในเครื่องคุณ");
      local = await hashFile(file); await st.wait(420);
      done("ok", hash(local, 12)); await st.wait(260);
      busy = add("ระบบกำลังบันทึกและให้ AI ตรวจ");
    },
    fail() { st.close(); },
    async finish(r) {
      if (st.dead) return;
      const data = await api("/api/overview").catch(() => null);
      const s = data?.submissions.find((x) => x.id === r.id);
      const same = s?.fileHash === local;
      busy(same ? "ok" : "bad", same ? "Hash ตรงกับที่คำนวณในเครื่องคุณ" : "Hash ไม่ตรงกับที่คำนวณในเครื่องคุณ", "ระบบรับไฟล์แล้ว");
      await st.wait(320);
      await blockStep("บันทึกการส่งงาน", r.submit);
      const ai = add("AI ตรวจตามเกณฑ์"); await st.wait(380);
      if (!r.ai.blockStatus) ai("bad", esc(r.ai.message));
      else { ai("ok", `ตรวจครบ ${s?.aiReport?.scores.length ?? ""} เกณฑ์ รออาจารย์ยืนยันคะแนน`); await st.wait(260); await blockStep("บันทึกผลตรวจ", r.ai); }
      if (st.dead) return;
      st.q(".st-title").textContent = "ส่งงานเรียบร้อย"; st.q(".st-x").textContent = "ดูงานของฉัน";
      await st.hold(3500); await st.close();
    },
  };
}

// ---------- ตราประทับเมื่ออาจารย์เซ็น ----------
function stamp() {
  const box = $(".detail");
  if (!box) return;
  const el = document.createElement("div");
  el.className = "stamp"; el.setAttribute("aria-hidden", "true");
  el.innerHTML = "<b>เซ็นแล้ว</b><span>Ed25519</span>";
  box.append(el);
  anim(el, [{ opacity: 0, transform: "rotate(-4deg) scale(2.1)" }, { opacity: 1, transform: "rotate(-12deg) scale(.94)", offset: 0.75 }, { opacity: 1, transform: "rotate(-12deg) scale(1)" }], { duration: 420, easing: "cubic-bezier(.5,0,.9,.6)" });
  setTimeout(async () => { await anim(el, [{ opacity: 1, transform: "rotate(-12deg)" }, { opacity: 0, transform: "rotate(-12deg)" }], { duration: 500, fill: "forwards" }); el.remove(); }, 2200);
}

// ---------- หลังวาดหน้าแต่ละครั้ง ----------
const seen = { nums: new Map(), height: null, modes: {}, pill: null };
function countUp(el, key) {
  const to = Number(el.dataset.n ?? (el.dataset.n = el.textContent));
  if (!Number.isFinite(to)) return;
  const from = seen.nums.get(key) ?? 0;
  seen.nums.set(key, to);
  if (from === to || calm()) return;
  const t0 = performance.now(), fix = Number.isInteger(to) ? 0 : 1;
  el.textContent = from;
  (function tick(t) {
    if (!el.isConnected) return;
    const p = Math.min(1, Math.max(0, (t - t0) / 700)), e = 1 - (1 - p) ** 3;
    el.textContent = p < 1 ? (from + (to - from) * e).toFixed(fix) : to;
    if (p < 1) requestAnimationFrame(tick);
  })(t0);
}
function afterRender() {
  const view = $("#view"), enter = ui.enter || "", d = ui.data;
  ui.enter = "";
  if (enter.includes("view")) [...view.children].forEach((el, i) => rise(el, i));
  if (enter.includes("detail")) $(".detail") && [...$(".detail").children].forEach((el, i) => rise(el, i, 10));
  if (enter.includes("scan")) view.querySelectorAll(".cells").forEach((row, r) => [...row.children].forEach((c, i) => pop(c, r * 70 + Math.min(i, 30) * 28)));
  view.querySelectorAll(".figures div").forEach((f) => countUp(f.firstElementChild, `${ui.view}|${f.lastChild.textContent}`));
  const big = $(".big [data-score]"); if (big) countUp(big, `score|${big.dataset.score}`);
  view.querySelectorAll(".bar i").forEach((b) => enter.includes("view") && anim(b, [{ width: 0 }, { width: b.style.width }], { duration: 700, delay: 200 }));
  // Block ใหม่เลื่อนลงมาต่อ
  const height = d.chain.length - 1;
  if (seen.height === null || height < seen.height) seen.height = height;
  if (ui.view === "chain" && !ui.lab) {
    view.querySelectorAll(".block").forEach((b) => { if (Number(b.dataset.i) > seen.height) { b.classList.add("fresh"); anim(b, [{ opacity: 0, transform: "translateY(-36px)" }, { opacity: 1, transform: "none" }], { duration: 620 }); } });
    seen.height = height;
  }
  // Node ที่เพิ่งเปลี่ยนฝ่าย
  for (const n of d.nodes) {
    if (seen.modes[n.id] && seen.modes[n.id] !== n.mode) anim(view.querySelector(`[data-node="${n.id}"]`), n.mode === "malicious" ? [0, -7, 6, -4, 3, 0].map((x) => ({ transform: `translateX(${x}px)` })) : [{ transform: "scale(.97)" }, { transform: "scale(1.02)" }, { transform: "none" }], { duration: 420 });
    seen.modes[n.id] = n.mode;
  }
  // พื้นขาวของเมนูเลื่อนตามหน้าที่เลือก
  const ico = $("#roles .active .ico");
  if (ico) {
    const r = ico.getBoundingClientRect();
    if (seen.pill && !calm() && (seen.pill.x !== r.x || seen.pill.y !== r.y)) ico.animate([{ transform: `translate(${seen.pill.x - r.x}px,${seen.pill.y - r.y}px)` }, { transform: "none" }], { duration: 380, easing: EASE, pseudoElement: "::before" });
    seen.pill = { x: r.x, y: r.y };
  }
  if (ui.lab && ui.view === "chain") labUpdate();
}

// ---------- ทิวเขาขยับตามเมาส์ ----------
let mouseFrame;
addEventListener("pointermove", (e) => {
  if (e.pointerType !== "mouse" || mouseFrame || calm()) return;
  mouseFrame = requestAnimationFrame(() => {
    mouseFrame = null;
    const s = document.documentElement.style;
    s.setProperty("--mx", (e.clientX / innerWidth - 0.5).toFixed(3)); s.setProperty("--my", (e.clientY / innerHeight - 0.5).toFixed(3));
  });
});

// ---------- ชี้ Block แล้วเห็นว่าต่อกับ Block ไหน ----------
function lightChain(i) {
  document.querySelectorAll(".block").forEach((b) => { const n = Number(b.dataset.i); b.classList.toggle("lit", i !== null && n === i); b.classList.toggle("lit-prev", i !== null && n === i - 1); });
}
document.addEventListener("pointerover", (e) => { if (ui.view === "chain" && !ui.lab) { const b = e.target.closest?.(".block"); lightChain(b ? Number(b.dataset.i) : null); } });
document.addEventListener("focusin", (e) => { const b = e.target.closest?.(".block"); if (b) lightChain(Number(b.dataset.i)); });

// ---------- ห้องทดลอง Hash ----------
const lab = { blocks: [], original: [] };
const labHash = (b) => sha256(`${b.i}|${b.prev}|${b.data}`);
function labReset() {
  let prev = "0".repeat(64);
  lab.blocks = ["ล็อกเกณฑ์ การบ้านที่ 1", "สมชาย ส่ง bubble.py", "สมชาย ได้ 62 คะแนน", "สมหญิง ได้ 71 คะแนน"].map((data, i) => { const b = { i, data, prev }; prev = labHash(b); return b; });
  lab.original = lab.blocks.map(labHash);
}
function labHTML() {
  if (!lab.blocks.length) labReset();
  return `<div class="verdict" id="lab-verdict" aria-live="polite"></div>
    <div class="lab">${lab.blocks.map((b, k) => `${k ? `<div class="lk" data-lk="${k}" aria-hidden="true"></div>` : ""}<article class="card labcard" data-lab-card="${k}"><h3>Block #${k}</h3>
      <label class="field">ข้อมูล<textarea data-lab-input="${k}" spellcheck="false">${esc(b.data)}</textarea></label>
      <div class="lab-h"><span class="muted">Previous Hash</span><div data-lab-prev="${k}"></div></div>
      <div class="lab-h"><span class="muted">Block Hash</span><div data-lab-hash="${k}"></div><span class="muted" data-lab-diff="${k}"></span></div>
      ${k ? `<button data-lab-fix="${k}" hidden>แก้ Previous Hash ให้ตรง</button>` : ""}</article>`).join("")}</div>
    <div class="row between"><p class="muted">ข้อมูลตัวอย่างสำหรับทดลอง ไม่กระทบ Blockchain จริง ใช้ SHA-256 ตัวเดียวกัน แต่ย่อข้อมูลใน Block ให้สั้นลง</p><button data-lab-reset>เริ่มใหม่</button></div>`;
}
function labUpdate() {
  const now = lab.blocks.map(labHash);
  const broken = lab.blocks.findIndex((b, k) => k > 0 && b.prev !== now[k - 1]);
  lab.blocks.forEach((b, k) => {
    const cut = k > 0 && b.prev !== now[k - 1];
    const put = (sel, html) => { const el = $(sel); if (el.innerHTML !== html) { el.innerHTML = html; if (lab.ready) anim(el, [{ opacity: 0.2 }, { opacity: 1 }], { duration: 260 }); } };
    $(`[data-lab-prev="${k}"]`).dataset.h = b.prev;
    put(`[data-lab-prev="${k}"]`, hash(b.prev, 8)); put(`[data-lab-hash="${k}"]`, hash(now[k], 8));
    const diff = [...now[k]].filter((c, i) => c !== lab.original[k][i]).length;
    $(`[data-lab-diff="${k}"]`).textContent = diff ? `ต่างจากเดิม ${diff} จาก 64 ตัวอักษร` : "ตรงกับค่าเดิม";
    $(`[data-lab-card="${k}"]`).classList.toggle("cut", cut);
    $(`[data-lk="${k}"]`)?.classList.toggle("cut", cut);
    const fix = $(`[data-lab-fix="${k}"]`); if (fix) fix.hidden = !cut;
  });
  lab.ready = true;
  const forged = now[now.length - 1] !== lab.original[now.length - 1];
  const v = $("#lab-verdict");
  v.className = `verdict ${broken > 0 ? "bad" : forged ? "warn" : "ok"}`;
  v.textContent = broken > 0 ? `สายขาดที่ Block #${broken} เพราะ Previous Hash ไม่ตรงกับ Hash ของ Block #${broken - 1} แล้ว`
    : forged ? "ต่อกันครบแล้ว แต่ Hash ล่าสุดไม่ตรงกับที่ Node อื่นถืออยู่ เครือข่ายจึงไม่ยอมรับสายนี้"
    : "ทุก Block ต่อกันถูกต้อง ลองแก้ข้อมูลในช่องไหนก็ได้ แล้วดูว่าเกิดอะไรขึ้น";
}
document.addEventListener("input", (e) => { const k = e.target.dataset?.labInput; if (k !== undefined) { lab.blocks[k].data = e.target.value; labUpdate(); } });

document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (d.stageClose !== undefined) return $("#stage").close();
  if (d.lab !== undefined) { ui.lab = d.lab === "1"; ui.enter = "view"; lab.ready = false; return render(); }
  if (d.labFix !== undefined) { const k = Number(d.labFix); lab.blocks[k].prev = labHash(lab.blocks[k - 1]); labUpdate(); $(`[data-lab-input="${k}"]`).focus({ preventScroll: true }); return; }
  if (d.labReset !== undefined) { labReset(); lab.ready = false; return render(); }
  if (d.replay) { const r = ui.data.rounds.find((x) => String(x.seq) === d.replay); if (r) theater([r]); }
});
document.addEventListener("change", (e) => {
  if (e.target.matches("[data-show]")) { prefs.show = e.target.checked; document.querySelectorAll("[data-show]").forEach((x) => (x.checked = e.target.checked)); }
});
