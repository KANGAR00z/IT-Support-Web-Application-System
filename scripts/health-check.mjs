/* =============================================================================
   FAST TICKET · scripts/health-check.mjs — สคริปต์ตรวจสุขภาพระบบจริง (Zero-Dependency)
   -----------------------------------------------------------------------------
   วิธีใช้งาน (ต้องใช้ Node.js v18 ขึ้นไป):
     - ตรวจแบบไม่ยิงเน็ต (เช็กไฟล์ตั้งค่าอย่างเดียว): node scripts/health-check.mjs --dry-run
     - ตรวจระบบจริงทั้งหมด (Frontend + Worker + GAS):  node scripts/health-check.mjs
   ความปลอดภัย: ยิงเฉพาะคำขออ่าน (GET) และโทเคนจำลองที่ไม่ผ่านสิทธิ์ (ไม่แตะข้อมูลจริงในฐานข้อมูล)
   ============================================================================= */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const isDryRun = args.includes('--dry-run');
const frontendArg = args.find((a) => a.startsWith('--frontend='));
const FRONTEND_URL = (frontendArg ? frontendArg.split('=')[1] : 'https://fast-ticket-app.darkness7256.workers.dev').replace(/\/+$/, '');
const TIMEOUT_MS = 20000;

// อ่านค่า MY_LIFF_ID, GAS_API_URL, WORKER_API_URL จาก DEMO/config.js โดยตรง เพื่อไม่ให้ต้องแก้ URL สองที่
function loadFrontendConfig() {
  const cfgPath = path.join(rootDir, 'DEMO', 'config.js');
  const code = fs.readFileSync(cfgPath, 'utf8');
  const ctx = vm.createContext({});
  vm.runInContext(code + '\nthis.__cfg = { MY_LIFF_ID, GAS_API_URL, WORKER_API_URL };', ctx);
  const cfg = ctx.__cfg || {};
  if (!cfg.MY_LIFF_ID || !/^https:\/\//.test(cfg.GAS_API_URL || '') || !/^https:\/\//.test(cfg.WORKER_API_URL || '')) {
    throw new Error('ค่าใน DEMO/config.js ไม่ครบถ้วนหรือไม่ใช่ลิงก์ https://');
  }
  return cfg;
}

// ยิง HTTP พร้อมตัวจับเวลา timeout เพื่อป้องกันสคริปต์ค้างเมื่อปลายทางไม่ตอบสนอง
async function fetchTimed(url, init) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const t0 = performance.now();
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const body = await res.text();
    return { res, body, ms: Math.round(performance.now() - t0) };
  } finally {
    clearTimeout(timer);
  }
}

async function runCheck(name, fn) {
  try {
    const detail = await fn();
    console.log(`[PASS] ${name}${detail ? ' — ' + detail : ''}`);
    return true;
  } catch (err) {
    console.error(`[FAIL] ${name} — ${err && err.message ? err.message : err}`);
    return false;
  }
}

async function main() {
  const cfg = loadFrontendConfig();
  console.log('=== FAST TICKET Operational Health Check ===');
  console.log(`Frontend : ${FRONTEND_URL}`);
  console.log(`Worker   : ${cfg.WORKER_API_URL}`);
  console.log(`GAS      : ${cfg.GAS_API_URL}`);
  console.log(`LIFF ID  : ${cfg.MY_LIFF_ID}`);

  const targets = [
    'Frontend GET /',
    'Frontend GET /history.html',
    'Frontend GET /admin.html',
    'Frontend GET /common.js',
    'Frontend GET /map-data.js',
    'Worker GET / (health + security headers)',
    'Worker POST auth-gate + Routing (getRepairHistory)',
    'Worker OPTIONS CORS reject foreign origin (403)',
    'GAS GET / (API running)',
    'GAS POST auth-gate + Routing (getTrash)',
  ];

  if (isDryRun) {
    console.log(`\n[DRY-RUN] อ่านค่า config.js สำเร็จ เตรียมตรวจทั้งหมด ${targets.length} รายการ:`);
    targets.forEach((t, i) => console.log(`  ${i + 1}. ${t}`));
    process.exit(0);
  }

  console.log('');
  const results = [];

  // 1. ตรวจหน้าเว็บหลักทั้ง 3 หน้าและสคริปต์สำคัญบน Cloudflare
  for (const [subPath, marker] of [
    ['/', 'FAST TICKET'],
    ['/history.html', 'pdfModal'],
    ['/admin.html', 'viewTrash'],
    ['/common.js', 'ftOpenOverlay'],
    ['/map-data.js', 'PROVINCES'],
  ]) {
    results.push(await runCheck(`Frontend GET ${subPath}`, async () => {
      const { res, body, ms } = await fetchTimed(FRONTEND_URL + subPath, { method: 'GET' });
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      if (!body || !body.includes(marker)) throw new Error(`ไม่พบข้อมูลสำคัญ (${marker}) ในหน้าเว็บ`);
      return `HTTP 200 (${ms} ms)`;
    }));
  }

  // 2. ตรวจ Cloudflare Worker Backend: สุขภาพ + Security Headers + Auth Gate + CORS
  results.push(await runCheck('Worker GET / (health + security headers)', async () => {
    const { res, body, ms } = await fetchTimed(cfg.WORKER_API_URL, {
      method: 'GET',
      headers: { Origin: FRONTEND_URL },
    });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const j = JSON.parse(body);
    if (j.status !== 'success') throw new Error(`status=${j.status}`);
    if (res.headers.get('x-content-type-options') !== 'nosniff') throw new Error('ขาด header X-Content-Type-Options: nosniff');
    if (res.headers.get('x-frame-options') !== 'DENY') throw new Error('ขาด header X-Frame-Options: DENY');
    if (!String(res.headers.get('strict-transport-security') || '').includes('max-age=')) {
      throw new Error('ขาด header Strict-Transport-Security (HSTS)');
    }
    return `HTTP 200 (${ms} ms)`;
  }));

  results.push(await runCheck('Worker POST auth-gate + Routing (getRepairHistory)', async () => {
    const { res, body, ms } = await fetchTimed(cfg.WORKER_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8', Origin: FRONTEND_URL },
      body: JSON.stringify({ action: 'getRepairHistory', idToken: 'health-check-invalid', data: {} }),
    });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const j = JSON.parse(body);
    if (j.status !== 'error' || j.code !== 'AUTH_INVALID') throw new Error(`คำตอบผิดคาด: ${body.slice(0, 120)}`);
    return `AUTH_INVALID ถูกต้อง (${ms} ms)`;
  }));

  results.push(await runCheck('Worker OPTIONS CORS reject foreign origin (403)', async () => {
    const { res, ms } = await fetchTimed(cfg.WORKER_API_URL, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    });
    if (res.status !== 403) throw new Error(`คาด HTTP 403 แต่ได้ ${res.status}`);
    if (res.headers.get('access-control-allow-origin')) throw new Error('ยังส่ง Access-Control-Allow-Origin ให้โดเมนอื่น');
    return `HTTP 403 ถูกบล็อกถูกต้อง (${ms} ms)`;
  }));

  // 3. ตรวจ Google Apps Script (GAS): สุขภาพ + Auth Gate (redirect อัตโนมัติของ GAS)
  results.push(await runCheck('GAS GET / (API running)', async () => {
    const { res, body, ms } = await fetchTimed(cfg.GAS_API_URL, { method: 'GET', redirect: 'follow' });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    if (!body.includes('API is running')) throw new Error(`คำตอบผิดคาด: ${body.slice(0, 120)}`);
    return `HTTP 200 (${ms} ms)`;
  }));

  results.push(await runCheck('GAS POST auth-gate + Routing (getTrash)', async () => {
    const { res, body, ms } = await fetchTimed(cfg.GAS_API_URL, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'getTrash', idToken: 'health-check-invalid', data: {} }),
    });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const j = JSON.parse(body);
    if (j.status !== 'error' || j.code !== 'AUTH_INVALID') throw new Error(`คำตอบผิดคาด: ${body.slice(0, 120)}`);
    return `AUTH_INVALID ถูกต้อง (${ms} ms)`;
  }));

  const passed = results.filter(Boolean).length;
  const total = results.length;
  console.log(`\nสรุปผลตรวจสุขภาพระบบ: ผ่าน ${passed}/${total} รายการ`);
  process.exit(passed === total ? 0 : 1);
}

main().catch((e) => {
  console.error('[FATAL]', e && e.message ? e.message : e);
  process.exit(1);
});
