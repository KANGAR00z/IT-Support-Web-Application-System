/* =============================================================================
   FAST TICKET Worker · index.js — จุดเข้า: รับ POST จากหน้าเว็บ -> handle() -> JSON
   -----------------------------------------------------------------------------
   รับเหมือน GAS ทุกอย่าง: POST body = JSON string { action, idToken, data } แบบ text/plain
   (หน้าเว็บส่ง text/plain = CORS "simple request" ไม่มี preflight — ดู CLAUDE.md 2.1)
   ทุกคำตอบเป็น HTTP 200 + { status: 'success' | 'error', ... } เหมือน GAS — หน้าเว็บไม่ต้องแยกกรณี
   ============================================================================= */
import { handle, lineVerifier } from './api.js';
import { connect } from './db.js';

// โดเมนหน้าเว็บที่อนุญาตให้เรียก API ข้ามโดเมน (CORS) — เพิ่มเติมได้ผ่านตัวแปร ALLOWED_ORIGINS (คั่นด้วยจุลภาค)
const DEFAULT_ALLOWED_ORIGINS = [
  'https://fast-ticket-app.darkness7256.workers.dev',
  'https://liff.line.me',
];

const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Vary': 'Origin',
};

function getAllowedOrigins(env) {
  const list = DEFAULT_ALLOWED_ORIGINS.slice();
  const extra = env && env.ALLOWED_ORIGINS ? String(env.ALLOWED_ORIGINS) : '';
  if (extra) {
    extra.split(',').forEach((s) => {
      const origin = s.trim();
      if (origin && list.indexOf(origin) === -1) list.push(origin);
    });
  }
  return list;
}

function buildCorsHeaders(origin, env) {
  if (!origin) return { allowed: true, headers: SECURITY_HEADERS };
  const allowed = getAllowedOrigins(env).indexOf(origin) !== -1;
  if (!allowed) return { allowed: false, headers: SECURITY_HEADERS };
  return {
    allowed: true,
    headers: {
      ...SECURITY_HEADERS,
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    },
  };
}

const json = (obj, extraHeaders = SECURITY_HEADERS, status = 200) => new Response(JSON.stringify(obj), {
  status,
  headers: { ...extraHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const cors = buildCorsHeaders(origin, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: cors.allowed ? 204 : 403, headers: cors.headers });
    }
    if (request.method === 'GET') {
      return json({ status: 'success', message: '✅ FAST TICKET API (Cloudflare Worker) พร้อมทำงาน' }, cors.headers);
    }
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405, headers: cors.headers });
    }
    if (!cors.allowed) {
      return json({ status: 'error', message: 'ไม่อนุญาตให้เรียกใช้งานจากโดเมนนี้' }, cors.headers, 403);
    }

    const db = connect(env.HYPERDRIVE.connectionString);
    try {
      const body = await request.text();
      return json(await handle(body, {
        db,
        verifyToken: lineVerifier(env.LIFF_CHANNEL_ID),
        sessionSecret: env.SESSION_SECRET || '',
      }), cors.headers);
    } finally {
      ctx.waitUntil(db.end());   // ปิดหลังส่งคำตอบไปแล้ว ไม่ให้ผู้ใช้รอ
    }
  },
};
