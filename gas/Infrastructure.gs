/* =============================================================================
   FAST TICKET · Infrastructure.gs — ชั้นนอกสุด: ฐานข้อมูล (JDBC) + Supabase Storage / PDF
   getDbConnection() อยู่ใน Code.gs (มีรหัส DB — ไม่อยู่ใน git)
   ============================================================================= */

// -----------------------------------------------------------------------------
// Connection เดียวต่อ request
// DB อยู่โตเกียว (Supabase ap-northeast-1) แต่ GAS รันใน data center ของ Google ฝั่งอเมริกา
// การเปิด connection ใหม่ (TCP + TLS + login) จึงกิน ~0.7-1.5 วิ — เดิมเปิด 2 รอบต่อ request
// (อ่าน role รอบหนึ่ง + handler อีกรอบ) ตอนนี้เปิดครั้งแรกที่มีคนขอ แล้วใช้ร่วมจนจบ request
// doPost เรียก closeRequestConn_() ใน finally เสมอ · ทุก execution ของ GAS มี global แยกกัน
// ตามสเปก JDBC ปิด Connection = ปิด Statement/ResultSet ที่เปิดจากมันทั้งหมด จึงไม่ต้องปิดรายตัว
// -----------------------------------------------------------------------------
let REQ_CONN_ = null;

function closeRequestConn_() {
  if (!REQ_CONN_) return;
  try { REQ_CONN_.close(); } catch (e) { /* ปิดไม่ได้ก็ทิ้งไป */ }
  REQ_CONN_ = null;
}

// บันทึกข้อผิดพลาดเชิงเทคนิคไว้ใน Log ฝั่งเซิร์ฟเวอร์เท่านั้น ไม่ส่งรายละเอียดดิบออกหน้าเว็บ
function logInternalError_(tag, error) {
  try {
    if (typeof Logger !== 'undefined' && Logger.log) {
      Logger.log('[ERROR] ' + tag + ': ' + String(error && error.message ? error.message : error));
    }
  } catch (e) { /* ข้ามถ้าไม่รองรับ Logger */ }
}

// เรียก fn ด้วย connection ของ request นี้ + แปลง exception เป็น error response ที่ปลอดภัย
// error = ทิ้ง connection (อาจเสียกลางทาง) ครั้งถัดไปเปิดใหม่
function withConn_(fn) {
  try {
    if (!REQ_CONN_) REQ_CONN_ = getDbConnection();
    return fn(REQ_CONN_);
  } catch (error) {
    logInternalError_('withConn_', error);
    closeRequestConn_();
    return fail_('ไม่สามารถประมวลผลฐานข้อมูลได้ กรุณาลองใหม่อีกครั้ง');
  }
}

// เหมือน withConn_ แต่ทุกคำสั่งใน fn สำเร็จพร้อมกันหรือไม่สำเร็จเลย
// fn คืน status 'error' (เช่นตรวจแล้วไม่ผ่าน) = rollback ด้วย
// คืน autocommit ทุกครั้ง — connection ถูกใช้ต่อในคำสั่งถัดไปของ request เดียวกัน
function withTx_(fn) {
  return withConn_(function (conn) {
    conn.setAutoCommit(false);
    try {
      const result = fn(conn);
      if (result && result.status === 'error') conn.rollback(); else conn.commit();
      return result;
    } catch (error) {
      conn.rollback();
      throw error;
    } finally {
      conn.setAutoCommit(true);
    }
  });
}

// -----------------------------------------------------------------------------
// แคชระดับสคริปต์ (CacheService) — ใช้ร่วมกันทุก execution ไม่ผูกกับผู้ใช้
// -----------------------------------------------------------------------------
function cache_() { return CacheService.getScriptCache(); }

const READ_CACHE_TTL = 600;          // วินาที — เพดานความค้างถ้ามีคนแก้ตรงใน Supabase (ไม่ผ่านระบบ)
const CACHE_CHUNK = 90000;           // CacheService รับค่าละไม่เกิน 100KB -> แบ่งก้อน
const DATA_VER_KEY = 'data_ver';
const RESV_EPOCH_KEY = 'resv_epoch'; // เลขรอบของการจองเลขตั๋ว — เปลี่ยนเมื่อล้างตั๋วทั้งหมดเพื่อยกเลิกเลขจองเก่าทันที

function reserveEpoch_() {
  let v = cache_().get(RESV_EPOCH_KEY);
  if (!v) { v = '0'; cache_().put(RESV_EPOCH_KEY, v, 21600); }
  return v;
}

function bumpReserveEpoch_() {
  cache_().put(RESV_EPOCH_KEY, String(Date.now()) + '_' + Math.floor(Math.random() * 1e6), 21600);
}

// เลขเวอร์ชันข้อมูล — ทุกคำสั่งเขียนที่สำเร็จเปลี่ยนเลขนี้ (bumpDataVersion_ ใน doPost)
// แคชของผลอ่านผูกกับเลขนี้ในชื่อ key: เขียนเมื่อไหร่ แคชเก่าทั้งหมดใช้ไม่ได้ทันทีโดยไม่ต้องไล่ลบ
function dataVersion_() {
  let v = cache_().get(DATA_VER_KEY);
  if (!v) { v = String(Date.now()); cache_().put(DATA_VER_KEY, v, 21600); }
  return v;
}

function bumpDataVersion_() {
  cache_().put(DATA_VER_KEY, String(Date.now()) + '_' + Math.floor(Math.random() * 1e6), 21600);
}

// เก็บ object แบบ gzip + base64 (ข้อความไทยซ้ำๆ บีบได้ ~5-8 เท่า) แบ่งก้อนถ้าใหญ่
function cachePutObj_(key, obj, ttl) {
  try {
    const gz = Utilities.gzip(Utilities.newBlob(JSON.stringify(obj), 'application/json'));
    const s = Utilities.base64Encode(gz.getBytes());
    const parts = {};
    let n = 0;
    for (let i = 0; i < s.length; i += CACHE_CHUNK) parts[key + '#' + (n++)] = s.substring(i, i + CACHE_CHUNK);
    parts[key] = String(n);
    cache_().putAll(parts, ttl);
  } catch (e) { /* แคชเป็นของแถม — ใหญ่เกิน/โควตาเต็มก็แค่ไม่แคช */ }
}

function cacheGetObj_(key) {
  try {
    const n = parseInt(cache_().get(key), 10);
    if (!n) return null;
    const keys = [];
    for (let i = 0; i < n; i++) keys.push(key + '#' + i);
    const got = cache_().getAll(keys);
    let s = '';
    for (let i = 0; i < n; i++) {
      if (!got[keys[i]]) return null;   // บางก้อนหลุดจากแคชไปแล้ว -> ถือว่าไม่มี
      s += got[keys[i]];
    }
    const blob = Utilities.newBlob(Utilities.base64Decode(s), 'application/x-gzip');
    return JSON.parse(Utilities.ungzip(blob).getDataAsString('UTF-8'));
  } catch (e) { return null; }
}

// ผลอ่านที่แคชได้: key ผูกเลขเวอร์ชันข้อมูล · แคชเฉพาะผลที่สำเร็จ
// name ต้องแยกตามผู้ใช้เองถ้าผลต่างกันตามคน (เช่น 'my_' + userId) · เรียกหลังผ่าน ACL แล้วเท่านั้น
// READ_CACHE_PREFIX: เปลี่ยนเมื่อรูปข้อมูลเปลี่ยนจาก SQL (ไม่ผ่านระบบ = ไม่เปลี่ยนเลขเวอร์ชันข้อมูลให้)
const READ_CACHE_PREFIX = 'rd7_';   // rd7: ถังขยะ 30 วัน + ประวัติการซ่อมรองรับ Ticket_ID เป็น NULL

function cachedRead_(name, fn) {
  const key = READ_CACHE_PREFIX + name + '_' + dataVersion_();
  const hit = cacheGetObj_(key);
  if (hit) return hit;
  const res = fn();
  if (res && res.status === 'success') cachePutObj_(key, res, READ_CACHE_TTL);
  return res;
}

// ชื่อแคชของผลอ่านที่มีพารามิเตอร์ (ตัวกรอง/หน้า) — ย่อเป็น MD5 เพราะ key ของ CacheService ยาวได้ ≤250 ตัวอักษร
function argsKey_(args) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(
    Utilities.DigestAlgorithm.MD5, JSON.stringify(args), Utilities.Charset.UTF_8));
}

// ผูกค่ากับ ? ตามลำดับ — params = [['s' | 'i', ค่า], ...] (SQL ที่ประกอบเงื่อนไขตามตัวกรอง)
// คืนเลขลำดับของ ? ตัวถัดไป
function bindParams_(stmt, params, start) {
  let i = start || 1;
  params.forEach(function (p) {
    if (p[0] === 'i') stmt.setInt(i++, p[1]);
    else stmt.setString(i++, p[1]);
  });
  return i;
}

// -----------------------------------------------------------------------------
// แปลงเวลา Postgres timestamptz ("2026-07-13 15:50:09.111633+00") เป็น ISO 8601
// ที่ JS parse ได้ทุกเบราว์เซอร์ (Safari/iOS เข้มกว่า Chrome — ต้องถูกสเปก)
// -----------------------------------------------------------------------------
function toIsoLocal_(rs, col) {
  const raw = rs.getString(col);
  if (!raw || rs.wasNull()) return null;
  let s = String(raw).trim().replace(' ', 'T');
  // เศษวินาที -> 3 หลักพอดี: Postgres ตัด 0 ท้ายทิ้ง (".120000" แสดงเป็น ".12") และ Safari รับแค่ 3 หลัก
  s = s.replace(/\.(\d+)/, function (m, d) { return '.' + (d + '00').slice(0, 3); });
  s = s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'); // "+0700" -> "+07:00"
  s = s.replace(/([+-]\d{2})$/, '$1:00');        // "+00"   -> "+00:00"
  return s;
}

function strOrNull_(rs, col) {
  const v = rs.getString(col);
  return (!v || rs.wasNull()) ? null : v;
}

function setStringOrNull(stmt, index, value) {
  if (value) stmt.setString(index, value);
  else stmt.setNull(index, Jdbc.Types.VARCHAR);
}

function setIntOrNull_(stmt, index, value) {
  if (value) stmt.setInt(index, value);
  else stmt.setNull(index, Jdbc.Types.INTEGER);
}

// -----------------------------------------------------------------------------
// Supabase Storage: อัปโหลดใบแจ้งซ่อม PDF (A4 หน้าเดียว) และรูปอาการเสียเข้าถัง fast-ticket-files
// template พิมพ์แค่ d.xxx — ค่าทุกช่องเตรียมใน memoData_ ที่นี่ (เลขไทย, แยกสาขา/ส่วน, ช่องติ๊ก)
// -----------------------------------------------------------------------------
const TH_MONTHS_ = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
                    'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const MEMO_CATEGORIES_ = ['ฮาร์ดแวร์', 'ซอฟต์แวร์', 'เครือข่าย'];   // ช่องติ๊กในแบบฟอร์ม (+ "อื่น ๆ")

function toThaiDigits_(x) {
  return String(x === undefined || x === null ? '' : x).replace(/[0-9]/g, function (d) { return '๐๑๒๓๔๕๖๗๘๙'[d]; });
}

// รูปจากหน้าเว็บ (data URL ที่ย่อแล้ว) — ยอมเฉพาะ data:image/...;base64 ล้วน เพราะ template พิมพ์แบบไม่ escape
function memoPhoto_(v) {
  const s = String(v || '');
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(s)) return '';
  return s.length * 3 / 4 > IMAGE_MAX_BYTES ? '' : s;
}

// form = ค่าจากฟอร์ม (collectDocumentData ใน index.html) · ticketId = เลขที่จองไว้ (reserveTicketId_)
function memoData_(form, ticketId, now) {
  // เวลาไทย (UTC+7) โดยไม่ขึ้นกับ time zone ของโปรเจกต์ GAS
  const t = new Date(now.getTime() + 7 * 3600 * 1000);
  const hm = ('0' + t.getUTCHours()).slice(-2) + '.' + ('0' + t.getUTCMinutes()).slice(-2);
  const year = t.getUTCFullYear() + 543;

  // "ส่วนราชการ" = ชื่อเต็มสาขา + ส่วน — ฟอร์มส่งชื่อส่วนมาแยก (section) จึงตัดตรงนั้นได้แม่น
  const dept = cleanText_(form.department);
  const sec = cleanText_(form.section);
  const cut = sec && dept.slice(-(sec.length + 1)) === ' ' + sec ? dept.length - sec.length - 1 : dept.lastIndexOf(' ส่วน');

  const cat = cleanText_(form.problem_type);
  const other = MEMO_CATEGORIES_.indexOf(cat) === -1;
  const cats = MEMO_CATEGORIES_.map(function (k) { return { label: k, on: k === cat }; });
  cats.push({ label: other && cat && !/^อื่น/.test(cat) ? 'อื่น ๆ (' + cat + ')' : 'อื่น ๆ', on: other && !!cat });

  const phone = cleanPhone_(form.phone);
  return {
    code: ticketId ? ticketCode_(ticketId) : '-',
    name: toThaiDigits_(cleanText_(form.name) || '-'),
    position: toThaiDigits_(cleanText_(form.position) || '-'),
    branch: toThaiDigits_((cut > 0 ? dept.substring(0, cut) : dept) || '-'),
    section: toThaiDigits_(sec || (cut > 0 ? dept.substring(cut + 1) : '') || '-'),
    phone: phone ? toThaiDigits_(phone) : '-',
    date: toThaiDigits_(t.getUTCDate() + ' ' + TH_MONTHS_[t.getUTCMonth()] + ' ' + year + ' เวลา ' + hm + ' น.'),
    printed: toThaiDigits_(t.getUTCDate() + '/' + (t.getUTCMonth() + 1) + '/' + year + ' ' + hm + ' น.'),
    cats: cats,
    asset: cleanText_(form.asset_id) || '-',   // เลขครุภัณฑ์คงเลขอารบิก ให้ตรงกับป้ายบนเครื่อง
    description: toThaiDigits_(cleanText_(form.description).slice(0, DETAIL_MAX) || '-'),
    photo: memoPhoto_(form.photo)
  };
}

// อ่านค่าเชื่อมต่อ Supabase Storage จาก Script Properties ของโปรเจกต์ Google Apps Script
// ต้องตั้งค่าไว้ 2 ตัวคือ SUPABASE_URL และ SUPABASE_SERVICE_ROLE_KEY (เก็บแยกนอกโค้ดเพื่อความปลอดภัย)
function supabaseStorageConfig_() {
  const props = PropertiesService.getScriptProperties();
  const url = String(props.getProperty('SUPABASE_URL') || '').trim().replace(/\/+$/, '');
  const key = String(props.getProperty('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
  if (!url || !key) {
    throw new Error('ยังไม่ได้ตั้ง Script Property: SUPABASE_URL หรือ SUPABASE_SERVICE_ROLE_KEY');
  }
  return { url: url, key: key };
}

// สร้าง header สำหรับเรียก Supabase Storage
// - กุญแจแบบใหม่ (sb_secret_...) ไม่ใช่ JWT -> ต้องส่งใน header apikey เท่านั้น ห้ามใส่ Authorization: Bearer (จะโดน 401)
// - กุญแจแบบเก่า (service_role ขึ้นต้น eyJ...) เป็น JWT -> ส่งทั้ง apikey และ Authorization: Bearer ตามเดิม
function storageHeaders_(cfg, extra) {
  const h = { apikey: cfg.key };
  if (cfg.key.indexOf('sb_secret_') !== 0) h.Authorization = 'Bearer ' + cfg.key;
  Object.keys(extra || {}).forEach(function (k) { h[k] = extra[k]; });
  return h;
}

// ส่งไฟล์ดิบ (byte array) ขึ้นไปยังถังเก็บไฟล์ใน Supabase Storage แล้วคืนลิงก์ Public URL ที่เปิดดูได้
function uploadToStorage_(objectPath, bytes, contentType) {
  const cfg = supabaseStorageConfig_();
  const endpoint = cfg.url + '/storage/v1/object/' + STORAGE_BUCKET + '/' + objectPath;
  const res = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: contentType,
    headers: storageHeaders_(cfg, { 'x-upsert': 'true' }),
    payload: bytes,
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    logInternalError_('uploadToStorage_', 'HTTP ' + code + ' ' + res.getContentText());
    throw new Error('อัปโหลดไฟล์ไปยัง Storage ไม่สำเร็จ (HTTP ' + code + ')');
  }
  return cfg.url + '/storage/v1/object/public/' + STORAGE_BUCKET + '/' + objectPath;
}

// แปลงแม่แบบ Template.html เป็นไฟล์ PDF หน้าเดียว แล้วเก็บไว้ในโฟลเดอร์ pdfs/ ของ Supabase Storage
function renderMemoPdf_(form, ticketId) {
  const tpl = HtmlService.createTemplateFromFile('Template');
  tpl.d = memoData_(form, ticketId, new Date());

  const pdfBlob = Utilities.newBlob(tpl.evaluate().getContent(), 'text/html', 'temp.html').getAs('application/pdf');
  // ใช้ชื่อไฟล์ภาษาอังกฤษ + รหัสสุ่ม UUID เท่านั้น เพราะ Supabase Storage ไม่รองรับชื่อไฟล์ภาษาไทย (InvalidKey) และกันคนเดาลิงก์
  const prefix = ticketId ? ticketCode_(ticketId) : 'draft';
  const objectPath = 'pdfs/memo_' + prefix + '_' + Utilities.getUuid() + '.pdf';
  return uploadToStorage_(objectPath, pdfBlob.getBytes(), 'application/pdf');
}

// บันทึกรูปอาการเสีย (base64 จากหน้าเว็บ) ขึ้นโฟลเดอร์ images/ ของ Supabase Storage -> คืนลิงก์ Public URL
// ชนิดและขนาดไฟล์ผ่านการตรวจสอบแล้วใน createTicket
function saveTicketImage_(base64, mime, ext) {
  const bytes = Utilities.base64Decode(base64);
  const objectPath = 'images/img_' + Utilities.getUuid() + '.' + (ext || 'jpg');
  return uploadToStorage_(objectPath, bytes, mime);
}

// ลบไฟล์ออกจาก Supabase Storage ตามตำแหน่งไฟล์ (เช่น "pdfs/memo_draft_xxx.pdf")
// คืน '' ถ้าลบสำเร็จ หรือคืนข้อความบอกสาเหตุหากลบไม่สำเร็จ
function deleteStorageFile_(objectPath) {
  if (!objectPath || !/^(pdfs|images)\/[A-Za-z0-9._-]+$/.test(objectPath)) {
    return 'ตำแหน่งไฟล์ไม่ถูกต้อง หรือไม่ได้อยู่ในถังเก็บไฟล์ของระบบ';
  }
  const cfg = supabaseStorageConfig_();
  const endpoint = cfg.url + '/storage/v1/object/' + STORAGE_BUCKET + '/' + objectPath;
  const res = UrlFetchApp.fetch(endpoint, {
    method: 'delete',
    headers: storageHeaders_(cfg),
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  // ถ้าลบสำเร็จ (2xx) หรือไฟล์ไม่มีอยู่แล้ว (404) ถือว่าเรียบร้อย
  if ((code >= 200 && code < 300) || code === 404) return '';
  logInternalError_('deleteStorageFile_', 'HTTP ' + code + ' ' + res.getContentText());
  return 'ลบไฟล์จาก Supabase Storage ไม่สำเร็จ (HTTP ' + code + ')';
}

// ดึงรายชื่อไฟล์ภายในโฟลเดอร์ของ Supabase Storage (สูงสุดรอบละ 100 ไฟล์)
function listStorageFolder_(folder) {
  const cfg = supabaseStorageConfig_();
  const endpoint = cfg.url + '/storage/v1/object/list/' + STORAGE_BUCKET;
  const res = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    headers: storageHeaders_(cfg),
    payload: JSON.stringify({
      prefix: folder,
      limit: 100,
      offset: 0,
      sortBy: { column: 'name', order: 'asc' }
    }),
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    logInternalError_('listStorageFolder_', folder + ' HTTP ' + code + ' ' + res.getContentText());
    throw new Error('อ่านรายชื่อไฟล์ใน Supabase Storage ไม่สำเร็จ (HTTP ' + code + ')');
  }
  const rows = JSON.parse(res.getContentText() || '[]');
  const paths = [];
  (rows || []).forEach(function (item) {
    // ไฟล์จริงใน Storage จะมีทั้ง id และ name (โฟลเดอร์ย่อยที่ว่างหรือไฟล์ placeholder ไม่ต้องนับ)
    if (!item || !item.id || !item.name || item.name === '.emptyFolderPlaceholder') return;
    const p = folder + '/' + item.name;
    if (/^(pdfs|images)\/[A-Za-z0-9._-]+$/.test(p)) paths.push(p);
  });
  return paths;
}

// ลบไฟล์เป็นชุดจาก Supabase Storage (ส่ง DELETE รายไฟล์แบบไม่มี body เพราะ UrlFetchApp ของ GAS ไม่รองรับ body ในคำสั่ง DELETE)
// ใช้ UrlFetchApp.fetchAll เพื่อยิงลบพร้อมกันเป็นชุด (เร็วกว่ายิงทีละไฟล์) และแยกกรณี 2xx กับ 404 เพื่อไม่ให้นับซ้ำ
function deleteStorageBatch_(paths) {
  if (!paths || !paths.length) return { deleted: 0, errors: [] };
  const valid = paths.filter(function (p) { return /^(pdfs|images)\/[A-Za-z0-9._-]+$/.test(p); });
  if (!valid.length) return { deleted: 0, errors: [] };

  const cfg = supabaseStorageConfig_();
  let deleted = 0;
  const errors = [];

  if (typeof UrlFetchApp.fetchAll === 'function') {
    const reqs = valid.map(function (p) {
      return {
        url: cfg.url + '/storage/v1/object/' + STORAGE_BUCKET + '/' + p,
        method: 'delete',
        headers: storageHeaders_(cfg),
        muteHttpExceptions: true
      };
    });
    const responses = UrlFetchApp.fetchAll(reqs);
    responses.forEach(function (res, idx) {
      const code = res.getResponseCode();
      if (code >= 200 && code < 300) deleted++;
      else if (code !== 404) {
        errors.push('ลบไฟล์ ' + valid[idx] + ' ไม่สำเร็จ (HTTP ' + code + '): ' + res.getContentText());
      }
    });
    return { deleted: deleted, errors: errors };
  }

  valid.forEach(function (p) {
    const endpoint = cfg.url + '/storage/v1/object/' + STORAGE_BUCKET + '/' + p;
    const res = UrlFetchApp.fetch(endpoint, {
      method: 'delete',
      headers: storageHeaders_(cfg),
      muteHttpExceptions: true
    });
    const code = res.getResponseCode();
    if (code >= 200 && code < 300) deleted++;
    else if (code !== 404) {
      errors.push('ลบไฟล์ ' + p + ' ไม่สำเร็จ (HTTP ' + code + '): ' + res.getContentText());
    }
  });
  return { deleted: deleted, errors: errors };
}

// ล้างไฟล์ทั้งหมดในโฟลเดอร์ pdfs/ และ images/ ของ Supabase Storage รวมถึงไฟล์จาก URL ที่ระบุไว้ใน DB
function purgeStorageFiles_(extraUrls) {
  let deleted = 0;
  const errors = [];
  const handled = {};

  ['pdfs', 'images'].forEach(function (folder) {
    for (let round = 0; round < 50; round++) {
      let paths = [];
      try {
        paths = listStorageFolder_(folder);
      } catch (e) {
        errors.push(e.message || e.toString());
        break;
      }
      if (!paths.length) break;
      paths.forEach(function (p) { handled[p] = true; });
      const res = deleteStorageBatch_(paths);
      deleted += res.deleted;
      if (res.errors.length) {
        res.errors.forEach(function (msg) { errors.push(msg); });
      }
      // หยุดทันทีหากลบไม่ได้เลยแม้แต่ไฟล์เดียวเพื่อป้องกันการวนลูปไม่รู้จบ
      if (res.deleted === 0) break;
    }
  });

  // เก็บตกไฟล์ใน Supabase Storage ที่อ้างอิงอยู่ใน TICKET แต่ไม่ได้ถูกลบในรอบข้างต้น
  const stray = [];
  (extraUrls || []).forEach(function (u) {
    const p = storageObjectPath_(u);
    if (p && !handled[p]) {
      handled[p] = true;
      stray.push(p);
    }
  });
  if (stray.length) {
    const strayRes = deleteStorageBatch_(stray);
    deleted += strayRes.deleted;
    strayRes.errors.forEach(function (msg) { errors.push(msg); });
  }

  return { deleted: deleted, errors: errors };
}

// ย้ายไฟล์ทั้งหมดในโฟลเดอร์ Google Drive เดิม + ลิงก์ Drive ที่ค้างใน TICKET ลงถังขยะ
function purgeDriveFiles_(extraUrls) {
  if (typeof DriveApp === 'undefined') {
    return { trashed: 0, errors: ['ไม่ได้เปิดสิทธิ์เข้าถึง Google Drive (DriveApp)'] };
  }
  let trashed = 0;
  const errors = [];
  const seen = {};

  const folderId = String(
    PropertiesService.getScriptProperties().getProperty('LEGACY_DRIVE_FOLDER_ID') || LEGACY_DRIVE_FOLDER_ID || ''
  ).trim();

  if (folderId) {
    try {
      const files = DriveApp.getFolderById(folderId).getFiles();
      while (files.hasNext()) {
        const file = files.next();
        const fid = file.getId();
        seen[fid] = true;
        if (!file.isTrashed()) {
          file.setTrashed(true);
          trashed++;
        }
      }
    } catch (e) {
      errors.push('ล้างไฟล์ในโฟลเดอร์ Google Drive ไม่สำเร็จ: ' + (e.message || e.toString()));
    }
  }

  (extraUrls || []).forEach(function (u) {
    const fid = driveFileId_(u);
    if (!fid || seen[fid]) return;
    seen[fid] = true;
    try {
      const f = DriveApp.getFileById(fid);
      if (f && !f.isTrashed()) {
        f.setTrashed(true);
        trashed++;
      }
    } catch (e) {
      errors.push('ย้ายไฟล์ Google Drive (' + fid + ') ลงถังขยะไม่สำเร็จ: ' + (e.message || e.toString()));
    }
  });

  return { trashed: trashed, errors: errors };
}

// ลบไฟล์เฉพาะของตั๋วที่ระบุ (จากรายการ URL ของ PDF และรูปแนบ) แบบ best-effort
// ใช้ตอนลบถาวรรายใบหรือล้างขยะที่หมดอายุ เพื่อไม่ให้กระทบไฟล์ของตั๋วใบอื่นที่ยังใช้งานอยู่
function deleteFilesByUrls_(urls) {
  const storagePaths = [];
  const seenPaths = {};
  const driveIds = [];
  const seenDrive = {};

  (urls || []).forEach(function (u) {
    const p = storageObjectPath_(u);
    if (p && !seenPaths[p]) {
      seenPaths[p] = true;
      storagePaths.push(p);
    }
    const fid = driveFileId_(u);
    if (fid && !seenDrive[fid]) {
      seenDrive[fid] = true;
      driveIds.push(fid);
    }
  });

  let storageDeleted = 0;
  let driveTrashed = 0;
  const warnings = [];

  if (storagePaths.length) {
    try {
      const storageRes = deleteStorageBatch_(storagePaths);
      storageDeleted = storageRes.deleted || 0;
      (storageRes.errors || []).forEach(function (msg) { warnings.push(msg); });
    } catch (e) {
      warnings.push('ลบไฟล์ใน Supabase Storage ไม่สำเร็จ: ' + (e.message || e.toString()));
    }
  }

  if (driveIds.length) {
    if (typeof DriveApp === 'undefined') {
      warnings.push('ไม่ได้เปิดสิทธิ์เข้าถึง Google Drive (DriveApp)');
    } else {
      driveIds.forEach(function (fid) {
        try {
          const f = DriveApp.getFileById(fid);
          if (f && (typeof f.isTrashed !== 'function' || !f.isTrashed())) {
            f.setTrashed(true);
            driveTrashed++;
          }
        } catch (e) {
          warnings.push('ย้ายไฟล์ Google Drive (' + fid + ') ลงถังขยะไม่สำเร็จ: ' + (e.message || e.toString()));
        }
      });
    }
  }

  return { storageDeleted: storageDeleted, driveTrashed: driveTrashed, warnings: warnings };
}

// -----------------------------------------------------------------------------
// จำกัดความถี่การเรียกใช้งานต่อผู้ใช้ (Rate Limiting ผ่าน CacheService)
// แยกอ่าน (isRateLimited_) กับนับ (bumpRateLimit_) เพื่อไม่ให้รอบ replay ของชุดทดสอบนับเบิ้ล
// -----------------------------------------------------------------------------
function rateLimitKey_(bucket, userId, windowSec) {
  const slot = Math.floor(Date.now() / (windowSec * 1000));
  return 'rl_' + bucket + '_' + String(userId || '') + '_' + slot;
}

function isRateLimited_(bucket, userId, maxCalls, windowSec) {
  if (!userId) return false;
  try {
    const n = parseInt(cache_().get(rateLimitKey_(bucket, userId, windowSec)), 10) || 0;
    return n >= maxCalls;
  } catch (e) {
    return false;
  }
}

function bumpRateLimit_(bucket, userId, windowSec) {
  if (!userId) return;
  try {
    const key = rateLimitKey_(bucket, userId, windowSec);
    const n = parseInt(cache_().get(key), 10) || 0;
    cache_().put(key, String(n + 1), windowSec + 5);
  } catch (e) { /* ไม่ให้แคชขัดขวางการใช้งานหลัก */ }
}

// -----------------------------------------------------------------------------
// สำรองฐานข้อมูลเป็น JSON บีบอัด (.json.gz) ลงโฟลเดอร์ Google Drive ส่วนตัว และลบไฟล์เกิน 30 วัน
// ต้องตั้ง Script Property "BACKUP_DRIVE_FOLDER_ID" เป็น ID ของโฟลเดอร์ที่จำกัดสิทธิ์เฉพาะผู้ดูแล
// -----------------------------------------------------------------------------
function saveDatabaseBackupToDrive_(snapshot) {
  const folderId = PropertiesService.getScriptProperties().getProperty('BACKUP_DRIVE_FOLDER_ID');
  if (!folderId) {
    throw new Error('ยังไม่ได้ตั้งค่า Script Property: BACKUP_DRIVE_FOLDER_ID (โฟลเดอร์ Google Drive ส่วนตัวสำหรับเก็บไฟล์สำรอง)');
  }
  if (typeof DriveApp === 'undefined') {
    throw new Error('ไม่ได้เปิดสิทธิ์เข้าถึง Google Drive (DriveApp)');
  }
  const folder = DriveApp.getFolderById(folderId);
  const now = new Date();
  const stamp = typeof Utilities.formatDate === 'function'
    ? Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM-dd_HHmm')
    : now.toISOString().slice(0, 16).replace('T', '_').replace(':', '');
  const jsonName = 'fast-ticket-backup-' + stamp + '.json';
  const gzName = jsonName + '.gz';
  const jsonBlob = Utilities.newBlob(JSON.stringify(snapshot), 'application/json', jsonName);
  const gzBlob = Utilities.gzip(jsonBlob);
  if (gzBlob && typeof gzBlob.setName === 'function') gzBlob.setName(gzName);
  const created = folder.createFile(gzBlob);

  // เก็บไฟล์สำรองย้อนหลังตาม BACKUP_RETENTION_DAYS (30 วัน) เพื่อคุมพื้นที่ใช้งานบน Drive
  const cutoff = Date.now() - BACKUP_RETENTION_DAYS * 864e5;
  let pruned = 0;
  const files = folder.getFiles();
  while (files.hasNext()) {
    const f = files.next();
    if (!f) continue;
    const name = typeof f.getName === 'function' ? String(f.getName() || '') : '';
    const isBackup = name.indexOf('fast-ticket-backup-') === 0;
    const trashed = typeof f.isTrashed === 'function' && f.isTrashed();
    const createdAt = typeof f.getDateCreated === 'function' ? f.getDateCreated() : null;
    if (isBackup && !trashed && createdAt && createdAt.getTime() < cutoff) {
      f.setTrashed(true);
      pruned++;
    }
  }
  return {
    fileName: gzName,
    fileId: created && typeof created.getId === 'function' ? created.getId() : '',
    pruned: pruned
  };
}
