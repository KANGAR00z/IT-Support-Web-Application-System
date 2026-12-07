/* =============================================================================
   FAST TICKET Worker · api.js — ตรวจ token (LINE หรือ Session 8 ชม.) + ACL -> ส่งต่อ use case
   -----------------------------------------------------------------------------
   handle(body, deps) ไม่ผูกกับ Cloudflare — tests/index.html เรียกตรงด้วย DB จำลอง (PGlite)
   deps = { db, verifyToken(idToken) -> { ok, userId }, sessionSecret? }
   ============================================================================= */
import { ok, fail } from './entities.js';
import * as UC from './usecases.js';
import { findUserRole } from './repo.js';

// อายุบัตรผ่านของระบบ (Session Token) สำหรับเจ้าหน้าที่ IT/Admin = 8 ชั่วโมง (28,800 วินาที)
export const SESSION_TTL_SEC = 8 * 60 * 60;

// ใครทำอะไรได้ — '*' = แค่ login ด้วย LINE · ต้องตรงกับ ACL ใน gas/ApiRouter.gs (และการซ่อนปุ่มใน admin.js)
// generateDocument / createTicket / deleteTempPdf / permanentDeleteTrashItem / purgeExpiredTrash / purgeAllTickets
// ไม่อยู่ที่นี่ — สร้าง PDF หรือจัดการลบไฟล์ใน Storage/Drive ผ่าน GAS เท่านั้น
// createSession = ออกบัตรผ่านระบบ 8 ชม. (เฉพาะ IT/Admin และต้องยืนยันด้วย LINE ID Token เท่านั้น)
export const ACL = {
  createSession:          ['IT', 'Admin'],
  getMyTickets:           ['*'],
  getMasterData:          ['*'],
  getBoard:               ['IT', 'Admin'],
  getDashboard:           ['IT', 'Admin'],
  acceptTicket:           ['IT', 'Admin'],
  updateTicketStatus:     ['IT', 'Admin'],
  getRepairHistory:       ['IT', 'Admin'],
  addRepairHistory:       ['IT', 'Admin'],
  updateRepairHistory:    ['IT', 'Admin'],
  deleteRepairHistory:    ['IT', 'Admin'],
  getMyProfile:           ['IT', 'Admin'],
  deleteTicket:           ['Admin'],
  getUsers:               ['Admin'],
  updateUserRole:         ['Admin'],
  addMasterItem:          ['Admin'],
  updateMasterItem:       ['Admin'],
  deleteMasterItem:       ['Admin'],
  getTrash:               ['Admin'],
  restoreTrashItem:       ['Admin'],
};

// ---------- บัตรผ่านของระบบอายุ 8 ชม. (HMAC-SHA256 ไม่ต้องพึ่งแพ็กเกจเสริม) ----------
// รูปแบบ: ft1.<base64url(payloadJson)>.<base64url(ลายเซ็น)>
// เก็บเฉพาะ userId (sub) และเวลาหมดอายุ (exp) — บทบาท (Role) ยังอ่านสดจากฐานข้อมูลทุกคำขอ ลดสิทธิ์แล้วมีผลทันที
const textEnc = new TextEncoder();
const textDec = new TextDecoder();

function b64urlEncode(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str) {
  const pad = str.length % 4 ? '='.repeat(4 - (str.length % 4)) : '';
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    textEnc.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

// สร้างบัตรผ่านที่เซ็นลายเซ็นแล้ว (อายุเริ่มต้น 8 ชม.)
export async function signSessionToken(userId, secret, ttlSec = SESSION_TTL_SEC) {
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + ttlSec;
  const payloadB64 = b64urlEncode(textEnc.encode(JSON.stringify({ sub: String(userId), iat: nowSec, exp: expSec })));
  const unsigned = 'ft1.' + payloadB64;
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, textEnc.encode(unsigned)));
  return { token: unsigned + '.' + b64urlEncode(sig), expiresAt: expSec * 1000 };
}

// ตรวจลายเซ็นและวันหมดอายุของบัตรผ่านระบบ (คืน { ok: true, userId } หรือ { ok: false })
export async function verifySessionToken(token, secret) {
  try {
    if (!token || !secret || typeof token !== 'string' || !token.startsWith('ft1.')) return { ok: false };
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1] || !parts[2]) return { ok: false };
    const unsigned = parts[0] + '.' + parts[1];
    const key = await importHmacKey(secret);
    const sigBytes = b64urlDecode(parts[2]);
    const valid = await crypto.subtle.verify('HMAC', key, sigBytes, textEnc.encode(unsigned));
    if (!valid) return { ok: false };
    const payload = JSON.parse(textDec.decode(b64urlDecode(parts[1])));
    if (!payload || !payload.sub || !payload.exp || Number(payload.exp) * 1000 <= Date.now()) return { ok: false };
    return { ok: true, userId: String(payload.sub) };
  } catch (e) {
    return { ok: false };
  }
}

// ประตูหลัก: verify token (รองรับทั้งบัตรผ่าน ft1. และ LINE ID Token) + เช็ค ACL
// role อ่านจาก DB ทุกครั้ง (query เดียว ~ไม่กี่ ms ผ่าน Hyperdrive) — ลดสิทธิ์แล้วมีผลทันที
async function authorize(action, idToken, deps) {
  const allowed = ACL[action];
  const isSession = typeof idToken === 'string' && idToken.startsWith('ft1.');
  const v = isSession
    ? (deps.sessionSecret ? await verifySessionToken(idToken, deps.sessionSecret) : { ok: false })
    : (idToken ? await deps.verifyToken(idToken) : { ok: false });
  // code ให้ client ตัดสินใจ login ใหม่ได้โดยไม่ต้องจับคำในข้อความภาษาไทย
  if (!v.ok) return { ok: false, code: 'AUTH_INVALID', message: 'ยืนยันตัวตน LINE ไม่สำเร็จ กรุณาเข้าสู่ระบบใหม่' };
  const authType = isSession ? 'session' : 'line';
  if (allowed.includes('*')) return { ok: true, userId: v.userId, role: null, authType };

  const role = await findUserRole(deps.db, v.userId);
  if (!allowed.includes(role)) {
    // ข้อความนี้หน้าเว็บใช้แยกประเภท (ftErrorKind: "ไม่มีสิทธิ์" / "ไม่พบบัญชีในระบบ") — แก้ต้องแก้ทั้งสองฝั่ง
    return { ok: false, message: 'บัญชีนี้ไม่มีสิทธิ์ทำรายการนี้ (' + (role || 'ไม่พบบัญชีในระบบ') + ')' };
  }
  return { ok: true, userId: v.userId, role, authType };
}

export async function handle(body, deps) {
  let request;
  try { request = JSON.parse(body); } catch (e) { return fail('รูปแบบคำขอไม่ถูกต้อง'); }
  const action = request && request.action;
  const isCreateSession = action === 'createSession';
  const handler = Object.prototype.hasOwnProperty.call(ACL, action) && (isCreateSession || UC[action]);
  if (!handler) return fail('ไม่พบคำสั่ง Action: ' + action);

  try {
    const auth = await authorize(action, request.idToken, deps);
    if (!auth.ok) return fail(auth.message, auth.code);
    if (isCreateSession) {
      // ป้องกันการนำบัตรผ่านเดิมมาต่ออายุไปเรื่อยๆ — ต้องยืนยันตัวตนด้วย LINE ID Token จริงเท่านั้น
      if (auth.authType !== 'line') return fail('ต้องยืนยันตัวตนผ่าน LINE เพื่อออกบัตรผ่านใหม่', 'AUTH_INVALID');
      if (!deps.sessionSecret) return fail('ยังไม่ได้ตั้งค่า SESSION_SECRET บน Worker', 'SESSION_DISABLED');
      const s = await signSessionToken(auth.userId, deps.sessionSecret, SESSION_TTL_SEC);
      return ok({ sessionToken: s.token, expiresAt: s.expiresAt, ttlSec: SESSION_TTL_SEC });
    }
    return await handler(request.data || {}, auth, deps.db);
  } catch (error) {
    console.error(action, error);
    return fail(String(error && error.message ? 'Error: ' + error.message : error));
  }
}

// ---------- ตรวจ LINE ID Token ----------
// แคชผลในหน่วยความจำของ isolate (หายเมื่อ isolate ถูกรีไซเคิล) — ข้ามการยิงถาม LINE ~0.2-0.4 วิ
// ไม่ได้ยืดอายุ token: เช็ค exp ทุกครั้งที่ใช้
const tokenCache = new Map();

export function lineVerifier(channelId) {
  return async function verifyToken(idToken) {
    const hit = tokenCache.get(idToken);
    if (hit) {
      if (hit.exp * 1000 > Date.now()) return { ok: true, userId: hit.sub };
      tokenCache.delete(idToken);
      return { ok: false };
    }
    if (!channelId) throw new Error('ยังไม่ได้ตั้งค่า LIFF_CHANNEL_ID ใน wrangler.jsonc');
    const res = await fetch('https://api.line.me/oauth2/v2.1/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ id_token: idToken, client_id: channelId }),
    });
    if (res.status !== 200) return { ok: false };   // token ผิด/หมดอายุ/ผิด channel
    const p = await res.json();
    if (String(p.aud) !== String(channelId)) return { ok: false };
    if (p.exp && Number(p.exp) * 1000 < Date.now()) return { ok: false };
    if (tokenCache.size > 1000) tokenCache.clear();   // กันโตไม่หยุด (คนใช้พร้อมกันไม่ถึงหลักร้อย)
    tokenCache.set(idToken, { sub: p.sub, exp: Number(p.exp) || 0 });
    return { ok: true, userId: p.sub };
  };
}

