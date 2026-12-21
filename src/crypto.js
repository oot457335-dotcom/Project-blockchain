// ฟังก์ชันด้านการเข้ารหัส: SHA-256 และลายเซ็นดิจิทัล (Ed25519) จากโมดูล crypto ของ Node.js
const crypto = require("crypto");

/** แปลง object เป็น JSON แบบเรียง key เสมอ เพื่อให้ Hash ออกมาเท่าเดิมทุกครั้ง */
function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
}

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
const hashObject = (obj) => sha256(canonical(obj));
const newSalt = () => crypto.randomBytes(16).toString("hex");
const newFileKey = () => crypto.randomBytes(32).toString("hex");

/** เข้ารหัส/ถอดรหัสไฟล์งาน Off-chain ด้วย AES-256-GCM ([IV 12B][AuthTag 16B][Ciphertext]) */
function encryptBuffer(buffer, keyHex) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", Buffer.from(keyHex, "hex"), iv);
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

function decryptBuffer(encBuffer, keyHex) {
  if (!Buffer.isBuffer(encBuffer) || encBuffer.length < 28) throw new Error("รูปแบบไฟล์เข้ารหัสไม่ถูกต้อง");
  const iv = encBuffer.subarray(0, 12);
  const tag = encBuffer.subarray(12, 28);
  const data = encBuffer.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", Buffer.from(keyHex, "hex"), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

/** สร้างคู่กุญแจ (กุญแจส่วนตัวใช้เซ็น กุญแจสาธารณะใช้ตรวจลายเซ็น) */
function generateKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    publicKey: publicKey.export({ type: "spki", format: "pem" }),
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }),
  };
}

const sign = (privateKey, message) => crypto.sign(null, Buffer.from(message), privateKey).toString("base64");

function verify(publicKey, message, signature) {
  try { return crypto.verify(null, Buffer.from(message), publicKey, Buffer.from(String(signature), "base64")); }
  catch { return false; }
}

/** Pseudonymous ID = SHA-256(รหัสนักศึกษา + Salt ลับ) */
const studentPid = (studentId, salt) => sha256(`${studentId}:${salt}`);

/** Hash(คะแนน + Salt) ที่อาจารย์เซ็นลง Blockchain */
function gradeCommit(g) {
  return sha256(canonical({ submissionId: g.submissionId, version: g.version, total: g.total, breakdown: g.breakdown, comment: g.comment || "" }) + ":" + g.salt);
}

module.exports = { canonical, sha256, hashObject, newSalt, newFileKey, encryptBuffer, decryptBuffer, generateKeys, sign, verify, studentPid, gradeCommit };
