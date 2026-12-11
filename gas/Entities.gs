/* =============================================================================
   FAST TICKET · Entities.gs — ชั้นในสุด: ค่าคงที่ของระบบ + ฟังก์ชันตรวจค่าแบบ pure
   -----------------------------------------------------------------------------
   ไฟล์ backend ทั้งหมด (เรียงจากชั้นในไปชั้นนอก):
     Entities.gs        ค่าคงที่ + กฎตรวจค่า (ไม่แตะ DB/Storage/HTTP)
     UseCases.gs        ลอจิกของแต่ละ action — ตรวจ input, เรียก repository, จัดรูปคำตอบ
     Repositories.gs    SQL ทั้งหมด (PreparedStatement) + แปลงแถวเป็น object
     Infrastructure.gs  เปิด/ปิด connection, transaction, Supabase Storage/PDF
     ApiRouter.gs       doPost -> ตรวจ token + ACL -> ส่งต่อ use case
     Code.gs            🔒 DB_CONFIG + getDbConnection() เท่านั้น (gitignore — ห้าม commit)

   ⚠️ GAS ไม่มีระบบ module: ทุกไฟล์อยู่ใน global scope เดียวกัน "ชั้น" จึงเป็นข้อตกลง
      ห้ามประกาศชื่อฟังก์ชันซ้ำข้ามไฟล์ (ตัวหลังทับตัวแรกเงียบๆ)
   ⚠️ ค่าระดับบนสุด (const) ห้ามอ้างค่าของไฟล์อื่น — GAS โหลดไฟล์ตามลำดับในโปรเจกต์
      อ้างข้ามไฟล์ได้เฉพาะ "ภายในฟังก์ชัน" (ทำงานตอนถูกเรียก ทุกไฟล์โหลดครบแล้ว)
   ============================================================================= */

// หน้าเว็บที่ส่ง apiVersion นี้ = รู้จักชื่อชุดใหม่ (office / branch / department)
// ชื่อ "branch" เปลี่ยนความหมายจาก พื้นที่ -> สาขา จึงต้องแยกหน้าเว็บรุ่นเก่าที่ยังค้างในเครื่องออกให้ได้
const API_VERSION = 2;

// ชื่อถังเก็บไฟล์ (Bucket) ใน Supabase Storage สำหรับเก็บใบแจ้งซ่อม PDF และรูปอาการเสีย
const STORAGE_BUCKET = 'fast-ticket-files';

// โฟลเดอร์ Google Drive เดิมที่เคยใช้เก็บใบแจ้งซ่อม PDF และรูปอาการเสีย (ใช้ตอนสั่งล้างไฟล์ค้างเก่า)
const LEGACY_DRIVE_FOLDER_ID = '1wQSNqJ0QHgm9hKaVf4sm0_fIXprEpSsc';

// ข้อความยืนยันก่อนล้างข้อมูลตั๋วทั้งหมด — ต้องพิมพ์ตรงกันทั้งฝั่งหน้าเว็บและฝั่งเซิร์ฟเวอร์
const PURGE_CONFIRM_TEXT = 'ล้างตั๋วทั้งหมด';

// จำนวนวันที่เก็บรายการที่ลบลงถังขยะ (Soft Delete) ก่อนหมดอายุและลบถาวรได้
const TRASH_RETENTION_DAYS = 30;

// จำนวนวันที่เก็บไฟล์สำรองฐานข้อมูลรายวันใน Google Drive ส่วนตัว ก่อนลบไฟล์เก่าเกินกำหนด
const BACKUP_RETENTION_DAYS = 30;

// ขอบเขตการล้างข้อมูลในหน้าตั้งค่า Admin — แยกล้างเฉพาะรายการตั๋ว / เฉพาะประวัติการซ่อม / ทั้งหมด
const PURGE_SCOPES = {
  tickets: { label: 'รายการตั๋ว', confirmText: 'ล้างรายการตั๋ว' },
  history: { label: 'ประวัติการซ่อม', confirmText: 'ล้างประวัติการซ่อม' },
  all:     { label: 'ทั้งหมด', confirmText: 'ล้างตั๋วทั้งหมด' }
};

// รูปอาการเสียที่แนบมากับการแจ้งซ่อม — หน้าเว็บย่อเป็น JPEG ด้านยาว ≤1600px ก่อนส่ง (~0.2-0.6MB)
// เพดานนี้กันคนยิง API ตรงด้วยไฟล์ใหญ่ · ชนิดไฟล์ -> นามสกุลที่ใช้ตั้งชื่อไฟล์ใน Supabase Storage
const IMAGE_MAX_BYTES = 3 * 1024 * 1024;
const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

// อาการเสียยาวได้เท่ากล่องในใบแจ้งซ่อม A4 (Template.html) — หน้าเว็บจำกัดช่องกรอกไว้เท่ากัน
const DETAIL_MAX = 400;

// เลขตั๋วที่จองไว้ตอนสร้างเอกสาร (ใบแจ้งซ่อมต้องพิมพ์เลข TK ก่อนกดยืนยัน) — จำไว้ให้ใช้ตอน createTicket
// สร้างเอกสารซ้ำ (กลับไปแก้แล้วสร้างใหม่) ได้เลขเดิม ไม่เปลืองเลข · ไม่ยืนยันภายในเวลานี้ = เลขนั้นข้ามไป
const TICKET_RESERVE_TTL = 3600;   // วินาที

// Status: 1 = รอรับเรื่อง · 2 = กำลังดำเนินการ · 3 = เสร็จสิ้น (ผูกกับคอลัมน์บอร์ดใน admin.js)
const TICKET_STATUS = { OPEN: 1, IN_PROGRESS: 2, CLOSED: 3 };

// Role: DB มี CHECK "USER_Role_check" -> ต้องเป็น 'Staff'/'IT'/'Admin' ตามตัวพิมพ์นี้เป๊ะ
//       (ค่าอื่น Postgres reject error 23514) · หน้าเว็บส่ง lowercase มา
const ROLE_DB_VALUE = { admin: 'Admin', it: 'IT', staff: 'Staff' };

// ---------- กฎตรวจค่า (pure) ----------

// id จาก client -> จำนวนเต็มบวก หรือ 0 (= ไม่ได้ระบุ/ไม่ถูกต้อง)
function toId_(v) {
  const n = parseInt(v, 10);
  return n > 0 ? n : 0;
}

function cleanText_(v) {
  return String(v === undefined || v === null ? '' : v).trim();
}

// เบอร์ภายในเก็บเป็นข้อความ (มี 0 นำหน้า / ขีด / "ต่อ") — แค่ตัดความยาว · '-' = ไม่ได้กรอก
function cleanPhone_(v) {
  const s = cleanText_(v).slice(0, 30);
  return s === '-' ? '' : s;
}

function isTicketStatus_(s) {
  return s === TICKET_STATUS.OPEN || s === TICKET_STATUS.IN_PROGRESS || s === TICKET_STATUS.CLOSED;
}

function ticketCode_(id) {
  return 'TK-' + id;
}

// ---------- การแบ่งหน้า (ดึงจาก DB ทีละหน้า) ----------
// page/pageSize มาจาก client จึงบังคับช่วงค่า — กันขอทีเดียวหลายพันแถวจน GAS/แคชล้น
const PAGE_SIZE_DEFAULT = 20;
const PAGE_SIZE_MAX = 50;

function pageArgs_(data) {
  const size = parseInt(data && data.pageSize, 10);
  return {
    page: Math.max(1, parseInt(data && data.page, 10) || 1),
    size: size > 0 ? Math.min(size, PAGE_SIZE_MAX) : PAGE_SIZE_DEFAULT
  };
}

// ขอหน้าที่เลยหน้าสุดท้าย (เช่นเพิ่งลบแถวสุดท้ายของหน้านั้น) -> ได้หน้าสุดท้ายที่มีจริงแทนหน้าว่าง
function clampPage_(page, size, total) {
  return Math.min(page, Math.max(1, Math.ceil(total / size)));
}

// คำค้น -> pattern ของ ILIKE แบบ "มีคำนี้อยู่ตรงไหนก็ได้" ('' = ไม่ค้น)
// escape % _ \ ให้เป็นตัวอักษรธรรมดา ไม่งั้นค้น "50%" จะกลายเป็น wildcard
function likePattern_(q) {
  const s = cleanText_(q).slice(0, 100);
  return s ? '%' + s.replace(/[\\%_]/g, '\\$&') + '%' : '';
}

function ok_(extra) {
  return Object.assign({ status: 'success' }, extra || {});
}

function fail_(message, code) {
  return code ? { status: 'error', code: code, message: message } : { status: 'error', message: message };
}

// ดึงตำแหน่งไฟล์ในถังเก็บของระบบ (เช่น "pdfs/memo_TK-12_xxx.pdf") จากลิงก์ของ Supabase Storage
// คืน '' ถ้าไม่ใช่ลิงก์ในถัง fast-ticket-files หรือมีอักขระแปลกปลอม (ป้องกันการอ้างอิงข้ามโฟลเดอร์ด้วย ..)
function storageObjectPath_(url) {
  const marker = '/storage/v1/object/public/' + STORAGE_BUCKET + '/';
  const cleanUrl = String(url || '').split('?')[0];
  const idx = cleanUrl.indexOf(marker);
  if (idx < 0) return '';
  const path = cleanUrl.slice(idx + marker.length);
  return /^(pdfs|images)\/[A-Za-z0-9._-]+$/.test(path) ? path : '';
}

// ดึง File ID ของ Google Drive จากลิงก์เก่า — คืน '' หากไม่ใช่ลิงก์ drive.google.com
function driveFileId_(url) {
  const s = String(url || '').trim();
  if (!/^https?:\/\/drive\.google\.com\//i.test(s)) return '';
  const m = s.match(/[-\w]{25,}/);
  return m ? m[0] : '';
}
