/* =============================================================================
   FAST TICKET · admin.js — Task Board (Kanban) + Dashboard
   -----------------------------------------------------------------------------
   ต้องโหลดหลัง: config.js, common.js, map-data.js

   API contract (ฝั่ง GAS — ดู gas/UseCases.gs) · รายการทุกหน้าแบ่งหน้าที่ DB (ดึงทีละหน้า)
     getBoard({ q, categoryId, province, mine, closedDays, sort, pageSize, pages:{1:n,2:n,3:n}, facets })
       -> { columns:[ { status, page, total, all, tickets:[ { id, code, detail, category, office,
            branch, department, province, reporter, assignee, status, createdAt, acceptedAt,
            closedAt, pdfUrl } ] } ], categories? }   (ไม่รวมงานที่ถูกยกเลิก)
          total = ยอดที่ตรงตัวกรอง · all = ยอดทั้งคอลัมน์ · page ถูกปรับถ้าขอเกินหน้าสุดท้าย
          office = พื้นที่ (EXCISE_OFFICE) · branch = สาขา (BRANCH) · department = ส่วน (DEPARTMENT)
          branch/department ว่างได้สำหรับตั๋วเก่า
     getDashboard({ agingDays }) -> { kpi, categories, provinces, staff, oldest, trend }  (สรุปจาก SQL)
     getUsers({ q, role, page, pageSize }) -> { users, total, page, counts }
     getRepairHistory({ q, categoryId, page, pageSize, facets }) -> { records, total, page, categories? }
     deleteTicket({ ticketId })                 // Admin เท่านั้น — ยกเลิกงาน (soft delete)
     acceptTicket({ ticketId, staffUserId })   // รับงาน -> IN_PROGRESS
       -> { status:'success', assignee:'<Full_Name จาก DB>' }
       ⚠️ staffUserId ต้องเป็น LINE userId เพราะ TICKET.IT_In_Charge เป็น FK
          ชี้ USER.LINE_User_ID (constraint fk_ticket_it) — ชื่อเปล่าๆ DB ปฏิเสธ
     updateTicketStatus({ ticketId, status })  // ลากการ์ด/ปิดงาน/เปิดใหม่
       -> { status:'success' }
   ============================================================================= */

// ---------- ค่าคงที่ ----------
// ⚙️ ตรงกับ TICKET.Status ในฐานข้อมูล: 1 รอรับเรื่อง / 2 กำลังดำเนินการ / 3 เสร็จสิ้น
const STATUS = { OPEN: 1, IN_PROGRESS: 2, CLOSED: 3 };

const COLUMNS = [
  // สีสถานะเหลือแค่ "จุด" หน้าชื่อคอลัมน์ (ชื่อเป็นสีหมึก) — พื้นคอลัมน์เป็นเทาเรียบเหมือนกันหมด (.col-surface)
  // tab = ชื่อบนแท็บมือถือ (3 แท็บในจอ 360px — "กำลังดำเนินการ" ยาวจนถูกตัด)
  { key:'OPEN',        status:STATUS.OPEN,        title:'รอรับเรื่อง',      tab:'รอรับเรื่อง', en:'Open',        dot:'bg-amber-500' },
  { key:'IN_PROGRESS', status:STATUS.IN_PROGRESS, title:'กำลังดำเนินการ',   tab:'กำลังทำ',    en:'In Progress', dot:'bg-blue-600' },
  { key:'CLOSED',      status:STATUS.CLOSED,      title:'เสร็จสิ้น',         tab:'เสร็จสิ้น',   en:'Closed',      dot:'bg-emerald-600' },
];

// จอสัมผัส: HTML5 drag & drop ไม่ทำงานบนมือถือเลย (dragstart ไม่ยิง)
// จึงต้องเปลี่ยนทั้งข้อความบอกวิธีใช้ และปิด draggable ทิ้ง ไม่งั้น Android จะกดค้าง
// แล้วเกิด ghost image ค้างจนเลื่อนบอร์ดไม่ได้ — ปุ่มบนการ์ดคือทางเปลี่ยนสถานะบนมือถือ
const IS_TOUCH = window.matchMedia('(hover: none)').matches;

// short = หัวข้อบนมือถือ (ชื่อเต็มสองภาษายาวจนถูกตัดเป็น "ตารางงาน IT Supp…")
const VIEWS = {
  dashboard: { title:'แดชบอร์ด (Dashboard)', short:'แดชบอร์ด', sub:'ภาพรวมงานแจ้งซ่อม · คำนวณจากตั๋วทั้งหมด' },
  board:     { title:'ตารางงาน IT Support (Task Board)', short:'ตารางงาน',
               sub: IS_TOUCH ? 'แตะการ์ดเพื่อดูรายละเอียด · เลือกแท็บสถานะด้านบนเพื่อสลับคอลัมน์'
                             : 'ลากการ์ดเพื่อเปลี่ยนสถานะ · คลิกการ์ดเพื่อดูรายละเอียด' },
  history:   { title:'ประวัติการแจ้งซ่อม', short:'ประวัติการแจ้งซ่อม', sub:'รวมประวัติและวิธีแก้ไขปัญหาจากตั๋วที่ปิดงานแล้ว' },
  users:     { title:'ผู้ใช้งาน (Users)', short:'ผู้ใช้งาน', sub:'จัดการบัญชีผู้ใช้งานและสิทธิ์การเข้าถึงระบบทั้งหมด' },
  master:    { title:'ข้อมูลหลัก (Master Data)', short:'ข้อมูลหลัก', sub:'พื้นที่ · สาขา · ส่วน · หมวดหมู่ปัญหา ที่ใช้ในฟอร์มแจ้งซ่อม' },
  trash:     { title:'ถังขยะ (Trash)', short:'ถังขยะ', sub:'รายการที่ลบจะถูกเก็บไว้ 30 วันก่อนลบถาวร · เฉพาะแอดมิน' },
  settings:  { title:'ตั้งค่า (Settings)', short:'ตั้งค่า', sub:'เกี่ยวกับฉันและค่าตั้งต้นของแดชบอร์ด' },
};

// บทบาทผู้ใช้ — DB มีค่าเก่าปนอยู่ ('Staff' ตัวใหญ่จาก createTicket) จึง normalize
// แบบ case-insensitive ผ่าน roleOf(): รู้จักแค่ admin/it ที่เหลือถือเป็นผู้ใช้ทั่วไปหมด
const ROLES = {
  admin: { label:'แอดมิน',         badge:'bg-violet-100 text-violet-700' },
  it:    { label:'เจ้าหน้าที่ IT', badge:'bg-blue-100 text-blue-700' },
  staff: { label:'ผู้ใช้งานทั่วไป', badge:'bg-slate-100 text-slate-600' },
};
const roleOf = (r) => {
  const x = String(r || '').trim().toLowerCase();
  return (x === 'admin' || x === 'it') ? x : 'staff';
};

const SEQ = ['--seq-1','--seq-2','--seq-3','--seq-4'];   // ramp 4 ขั้นของแผนที่ (0 ตั๋วใช้ --seq-0)
const NO_PROV = 'ไม่ระบุพื้นที่';
const DAY_MS = 86400000;
const PURGE_CONFIRM_TEXT = 'ล้างตั๋วทั้งหมด';   // คำยืนยันค่าเริ่มต้น (ต้องตรงกับ gas/Entities.gs)
// ขอบเขตการล้างข้อมูลระบบแยกส่วน/ทั้งหมด (คำยืนยัน confirmText ต้องตรงกับ PURGE_SCOPES ใน gas/Entities.gs)
const PURGE_SCOPES = {
  tickets: {
    label: 'รายการตั๋ว + ไฟล์',
    confirmText: 'ล้างรายการตั๋ว',
    title: 'ยืนยันการล้างเฉพาะรายการตั๋วและไฟล์',
    sub: 'รายการตั๋วและไฟล์ PDF/รูปแนบทั้งหมดจะถูกลบถาวร (ย้อนกลับไม่ได้)',
    warn: 'เมื่อยืนยัน ระบบจะลบตั๋ว (TICKET) ทั้งหมดในฐานข้อมูล รีเซ็ตเลขรันเป็น TK-1, ลบไฟล์ใน Supabase Storage และย้ายไฟล์ใน Google Drive เดิมลงถังขยะ · ประวัติการซ่อม (REPAIR_HISTORY) จะยังคงอยู่ (ตัดการผูกกับตั๋วเดิม)',
    btnLabel: 'ยืนยันล้างรายการตั๋ว',
    doneTitle: 'ล้างรายการตั๋วและไฟล์แล้ว',
  },
  history: {
    label: 'ประวัติการซ่อม',
    confirmText: 'ล้างประวัติการซ่อม',
    title: 'ยืนยันการล้างเฉพาะประวัติการซ่อม',
    sub: 'บันทึกประวัติการซ่อมและวิธีแก้ไขทั้งหมดจะถูกลบถาวร (ย้อนกลับไม่ได้)',
    warn: 'เมื่อยืนยัน ระบบจะลบประวัติการซ่อม (REPAIR_HISTORY) ทั้งหมดและรีเซ็ตเลขรันเป็น RH-1 · รายการตั๋ว (TICKET) และไฟล์ PDF/รูปแนบจะไม่ถูกกระทบ',
    btnLabel: 'ยืนยันล้างประวัติการซ่อม',
    doneTitle: 'ล้างประวัติการซ่อมแล้ว',
  },
  all: {
    label: 'ทั้งหมด (ตั๋ว + ประวัติ + ไฟล์)',
    confirmText: 'ล้างตั๋วทั้งหมด',
    title: 'ยืนยันการล้างข้อมูลทั้งหมด',
    sub: 'ข้อมูลตั๋ว ประวัติวิธีแก้ และไฟล์ใน Supabase Storage จะถูกลบถาวร (ย้อนกลับไม่ได้)',
    warn: 'เมื่อยืนยัน ระบบจะลบตั๋ว (TICKET) และประวัติการซ่อม (REPAIR_HISTORY) ทั้งหมดในฐานข้อมูล รีเซ็ตเลขรันเป็น TK-1 และ RH-1, ลบไฟล์ใน Supabase Storage และย้ายไฟล์ใน Google Drive เดิมลงถังขยะ',
    btnLabel: 'ยืนยันล้างข้อมูลทั้งหมด',
    doneTitle: 'ล้างข้อมูลทั้งหมดแล้ว',
  },
};

// พื้นหลังกับตัวอักษรต้องเป็นสีเดียวกัน (เฉด 100 คู่กับ 700) เหมือนอีกสามหมวด
// พื้นส้ม + ตัวอักษรแดง อ่านเหมือนใส่ผิดมากกว่าตั้งใจเน้น
const catColor = (c) => ({
  'ฮาร์ดแวร์':'bg-red-100 text-red-700',
  'ซอฟต์แวร์':'bg-blue-100 text-blue-700',
  'เครือข่าย':'bg-purple-100 text-purple-700'
}[c] || 'bg-slate-100 text-slate-600');

const cssVar = (n) => getComputedStyle(document.body).getPropertyValue(n).trim();

// ---------- สถานะของหน้า ----------
// ทุกหน้าโหลดเฉพาะตอนเปิดดู (lazy) และดึงจาก DB ทีละหน้า — ไม่โหลดตั๋ว/ผู้ใช้/ประวัติทั้งหมดมาไว้ในเครื่อง
let tickets = [];             // ตั๋วบนบอร์ด "หน้าที่แสดงอยู่" ของทุกคอลัมน์ (หาตั๋วจาก id ตอนกดปุ่ม/ลากการ์ด)
let currentView = 'board';
// ---------- บอร์ด ----------
let boardSearch = '';
let boardCat = 'all';         // Category_ID (string) หรือ 'all'
let boardProv = 'all';        // ชื่อจังหวัด (key ใน PROVINCES) หรือ 'all'
let boardMine = false;
let boardSort = 'new';        // new = ใหม่สุดก่อน · old = เก่าสุดก่อน (ไล่งานค้าง)
// คอลัมน์ "เสร็จสิ้น" โตขึ้นเรื่อยๆ ไม่มีวันหยุด และงานที่ปิดไปนานแล้วแทบไม่มีใครดู
// จึงตัดให้เหลือเฉพาะช่วงล่าสุด (0 = แสดงทั้งหมด)
let closedDays = parseInt(localStorage.getItem('ft_closed_days'), 10);
if (isNaN(closedDays)) closedDays = 7;
let boardCompact = localStorage.getItem('ft_board_compact') === '1';
// คอลัมน์ที่แสดงบนมือถือ (แท็บสถานะ) — จำไว้ข้ามการเปิดหน้า
let mobileCol = parseInt(localStorage.getItem('ft_mobile_col'), 10) || 1;
const BOARD_PAGE = 20;        // การ์ดต่อหน้า ต่อคอลัมน์
let colPage = { 1: 1, 2: 1, 3: 1 };   // status -> หน้าที่แสดง
let boardCols = null;         // status -> { tickets, total, all, page } จาก getBoard (null = ยังไม่มีข้อมูล)
let boardCats = [];           // ตัวเลือกหมวดหมู่ของตัวกรอง [{ id, name }]
let boardLoaded = false;      // โหลดสำเร็จแล้ว — สลับหน้ากลับมาไม่ต้องโหลดซ้ำ (ล้มเหลว = กลับมาแล้วลองใหม่เอง)
// โมดูล Users — โหลดแบบ lazy ตอนเข้าหน้า ไม่ดึงพร้อมตั๋ว
const USERS_PAGE = 20;
let users = [];               // ผู้ใช้ในหน้าที่แสดงอยู่
let usersPage = 1;
let usersTotal = 0;           // จำนวนที่ตรงตัวกรอง (ใช้แบ่งหน้า)
let usersCounts = { all: 0, admin: 0, it: 0, staff: 0 };   // ยอด KPI ของทั้งระบบ
let usersLoaded = false;
let userSearch = '';
let userRoleFilter = 'all';
// โมดูล REPAIR_HISTORY — โหลดแบบ lazy เหมือนกัน
const HISTORY_PAGE = 20;
let historyRecords = [];         // ประวัติในหน้าที่แสดงอยู่
let historyPage = 1;
let historyTotal = 0;
let historyCats = null;          // ชิพหมวดหมู่ [{ id, name, n }] — null = ขอใหม่พร้อมหน้าถัดไป (facets)
let historyLoaded = false;
let historySearch = '';
let historyCatFilter = 'all';    // 'all' | 'none' (ไม่มีหมวด) | Category_ID (string)
let pendingHistoryEditId = null; // History_ID ที่กำลังแก้ไขใน historyEditModal
// โมดูลถังขยะ (Trash 30 วัน · เฉพาะแอดมิน) — โหลดแบบ lazy เหมือนหน้าอื่น
const TRASH_PAGE = 20;
let trashType = 'ticket';        // 'ticket' | 'history'
let trashItems = [];
let trashPage = 1;
let trashTotal = 0;
let trashCounts = { tickets: 0, history: 0, expiredTickets: 0, expiredHistory: 0 };
let trashLoaded = false;
let trashSearch = '';
let trashSeq = 0;
let trashBusy = false;           // กันกดปุ่มลบถาวร/ล้างถังขยะซ้ำระหว่างรอ GAS
// ticketId ที่รอกรอกวิธีแก้ไขใน closeModal ก่อนปิดงานจริง (ดู requestClose/finishClose)
let pendingCloseId = null;
// ---------- Settings ----------
// เก็บไว้ใน localStorage ล้วนๆ (ต่อเบราว์เซอร์ ไม่ใช่ค่าส่วนกลาง) — ยังไม่มีเหตุผลพอจะ
// เพิ่มตาราง/คอลัมน์ backend สำหรับตั้งค่าที่มีแค่ตัวเดียวตอนนี้
let agingDays = parseInt(localStorage.getItem('ft_aging_days'), 10) || 3;
// ตัวตนเจ้าหน้าที่มาจาก LINE login เท่านั้น (เหตุผลดู contract ด้านบน)
let currentStaff   = localStorage.getItem('ft_staff') || '';      // ชื่อสำหรับแสดงผล (LINE displayName -> ถูกแทนที่ด้วย Full_Name จาก DB หลังโหลดโปรไฟล์)
let currentStaffId = localStorage.getItem('ft_staff_id') || '';   // LINE userId ที่ส่งให้ backend
let staffPicUrl    = localStorage.getItem('ft_staff_pic') || '';   // URL รูปโปรไฟล์จาก LINE
// ข้อมูลจาก DB (getMyProfile) — โหลดหลัง login สำเร็จ
// key มี _v2: โปรไฟล์/แคชตั๋วรุ่นก่อนเปลี่ยนชื่อตาราง ใช้ branch = พื้นที่ ซึ่งตอนนี้ branch = สาขา
const PROFILE_KEY = 'ft_staff_profile_v2';
try { localStorage.removeItem('ft_staff_profile'); localStorage.removeItem('ft_tickets_cache'); } catch (e) {}
let staffProfile   = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null');  // { name, position, role, office, branch, department, province }

// ปุ่มยกเลิกงานแสดงเฉพาะแอดมิน (ด่านจริงคือ ACL ของ deleteTicket ฝั่ง backend)
function isAdminUser() {
  return !!staffProfile && roleOf(staffProfile.role) === 'admin';
}

const callBackend = (action, data) => ftCallBackend(action, data);

// ประตูตรวจสอบสิทธิ์เจ้าหน้าที่ (Admin Auth Gate):
// ซ่อนคอนโซลไว้จนกว่าจะยืนยันตัวตนและบทบาท IT/Admin จาก backend (getMyProfile) สำเร็จ
// 5 สถานะ: 'checking' (กำลังตรวจ) | 'guest' (รอเข้าสู่ระบบ) | 'forbidden' (ไม่มีสิทธิ์)
//          'error' (เชื่อมต่อไม่ได้) | 'authorized' (ผ่านสิทธิ์และเปิดคอนโซลแล้ว)
let liffReady = Promise.resolve(false);
let liffError = '';            // สาเหตุที่เชื่อมต่อ LINE ไม่ผ่าน — โชว์บนจอ เพราะในแอป LINE เปิด console ไม่ได้
let authGateState = 'checking';
let authAuthorized = false;    // true เฉพาะหลัง backend ยืนยันสิทธิ์ IT หรือ Admin แล้วเท่านั้น
let adminLiffInited = false;   // true เมื่อ liff.init() ผ่านแล้ว (กันเรียกซ้ำเมื่อกด "ลองใหม่")
let authCheckSeq = 0;          // เลขลำดับรอบตรวจสิทธิ์ (กันคำตอบเก่าที่มาช้าทับสถานะล่าสุด)

// โลโก้ LINE แบบ SVG สำหรับปุ่ม LINE Login สีเขียว (#06C755)
const LINE_LOGO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="w-5 h-5 shrink-0"><path d="M19.365 9.863c.349 0 .63.285.63.631 0 .345-.281.63-.63.63H17.61v1.125h1.755c.349 0 .63.283.63.63 0 .344-.281.629-.63.629h-2.386c-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63h2.386c.346 0 .627.285.627.63 0 .349-.281.63-.63.63H17.61v1.125h1.755zm-3.855 3.016c0 .27-.174.51-.432.596-.064.021-.133.031-.199.031-.211 0-.391-.09-.51-.25l-2.443-3.317v2.94c0 .344-.279.629-.631.629-.346 0-.626-.285-.626-.629V8.108c0-.27.173-.51.43-.595.06-.023.136-.033.194-.033.195 0 .375.104.495.254l2.462 3.33V8.108c0-.345.282-.63.63-.63.345 0 .63.285.63.63v4.771zm-5.741 0c0 .344-.282.629-.631.629-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63.346 0 .628.285.628.63v4.771zm-2.466.629H4.917c-.345 0-.63-.285-.63-.629V8.108c0-.345.285-.63.63-.63.348 0 .63.285.63.63v4.141h1.756c.348 0 .629.283.629.63 0 .344-.282.629-.629.629M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.258 1.058.59.12.301.079.766.038 1.08l-.164 1.02c-.045.301-.24 1.186 1.049.645 1.291-.539 6.916-4.078 9.436-6.975C23.176 14.393 24 12.458 24 10.314"/></svg>';

// คืน LIFF ID ของระบบ (ใช้ MY_LIFF_ID เป็นหลัก รองรับ fallback เป็น ADMIN_LIFF_ID)
function getAdminLiffId() {
  return (typeof MY_LIFF_ID !== 'undefined' && MY_LIFF_ID)
    ? MY_LIFF_ID
    : (typeof ADMIN_LIFF_ID !== 'undefined' ? ADMIN_LIFF_ID : '');
}

/* ---------- หน้าสถานะ "โหลดไม่สำเร็จ" (แทนข้อมูลตัวอย่างเดิม) ----------
   โหลดหน้าไหนไม่สำเร็จ = ซ่อนเนื้อหาหน้านั้นทั้งหมด (รวมข้อมูลเก่า/แคช) แล้วโชว์ไอคอน + สาเหตุ + คำแนะนำ
   (ftErrorState ใน common.js) — ข้อมูลเก่าที่ค้างจออาจทำให้เข้าใจผิดว่าเป็นปัจจุบัน
   ข้อความดิบพับไว้ใต้ "รายละเอียดสำหรับผู้ดูแลระบบ" — ในแอป LINE เปิด DevTools ไม่ได้ นี่คือทางเดียวที่จะรู้สาเหตุ */
const VIEW_ERR_BOX = { board: 'viewBoard', dashboard: 'viewDashboard', users: 'viewUsers', history: 'viewHistory', master: 'viewMaster', trash: 'viewTrash' };
const ERR_EL = { board: 'boardError', dashboard: 'dashError', users: 'usersError', history: 'historyError', master: 'masterError', trash: 'trashError' };
const viewErr = {};   // view -> Error ล่าสุดที่ยังไม่หาย (ใช้ตอนกลับมาออนไลน์ / สลับกลับมาหน้านี้)

function showViewError(view, e, retry, opts) {
  // ไม่มี token เพราะ LINE login พังตั้งแต่เปิดหน้า -> บอกสาเหตุจริง (liffError) แทน "ยังไม่ได้เข้าสู่ระบบ"
  if (liffError && ftErrorKind(e) === 'nologin') {
    e = ftErr(liffError, 'liff');
    retry = () => location.reload();
  }
  viewErr[view] = e;
  $(VIEW_ERR_BOX[view]).classList.add('has-error');
  if (view === 'board') $('boardTools').classList.add('has-error');   // แถบกรองอยู่นอก #viewBoard
  ftErrorState($(ERR_EL[view]), e, Object.assign({
    onRetry: retry,
    onLogin: ensureLogin,
    lineId: currentStaffId,
    where: 'admin · ' + VIEWS[view].title,
  }, opts));
}

function clearViewError(view) {
  if (!viewErr[view]) return;
  viewErr[view] = null;
  $(VIEW_ERR_BOX[view]).classList.remove('has-error');
  if (view === 'board') $('boardTools').classList.remove('has-error');
}

// แยก "เซสชันหมดอายุ" ออกจากความผิดพลาดอื่น (เน็ตหลุด / backend ล่ม)
// เพราะสองอย่างนี้ผู้ใช้ต้องทำคนละเรื่อง: อันนี้ต้อง login ใหม่ ส่วนอันนั้นแค่กดโหลดใหม่
// liff.getIDToken() ไม่ต่ออายุ token ให้เอง มันคืนใบเดิมที่หมดอายุไปเรื่อยๆ
// ทางเดียวคือ login ใหม่ ซึ่งผู้ใช้เดาเองไม่ได้ถ้าระบบไม่บอก
const isAuthError = (e) => /ยืนยันตัวตน|ID Token|เข้าสู่ระบบใหม่/.test((e && e.message) || '');

// แถบเตือนเมื่อ "บันทึก" ไม่สำเร็จเพราะเซสชันหมดอายุ (โหลดไม่สำเร็จใช้หน้าสถานะแทน)
// ไม่เด้งไปหน้า login เองอัตโนมัติ — ถ้า login ไม่ผ่านจะวนซ้ำไม่รู้จบ ให้ผู้ใช้กดเองจากปุ่มบนแถบ
function setAuthExpired(on) {
  const el = $('authBanner');
  if (el) el.classList.toggle('hidden', !on);
  const reason = $('authReason');
  if (reason) reason.innerText = on && liffError ? 'สาเหตุ: ' + liffError : '';
}

/* ---------- แคชตั๋วในเครื่อง (stale-while-revalidate) ------------------------
   วัดจริงแล้วรอบหนึ่งของ GAS กินเวลา 1.3-2.1 วิ ก่อนแตะฐานข้อมูลด้วยซ้ำ
   (302 redirect ของ GAS อย่างเดียวก็ ~1-1.7 วิ) บวก liff.init อีกราว 0.7 วิ
   -> เปิดแอปแล้วจอว่างหลายวินาทีทุกครั้ง ทั้งที่ข้อมูลส่วนใหญ่เหมือนเดิม

   จึงเก็บผลลัพธ์ล่าสุดไว้ แล้ววาดทันทีตอนเปิด จากนั้นค่อยดึงของใหม่มาทับเบื้องหลัง
   ผู้ใช้เห็นบอร์ดทันที แต่ต้องบอกให้ชัดว่ากำลังอัปเดตอยู่ ไม่งั้นจะเข้าใจผิดว่าสดแล้ว
   เก็บเฉพาะ "หน้าแรกที่ไม่ได้กรอง" ของบอร์ด และแดชบอร์ด — คือสิ่งที่เห็นตอนเปิดแอป
   ---------------------------------------------------------------------------- */
const BOARD_CACHE_KEY = 'ft_board_v3';      // v3: บอร์ดแบ่งหน้า (v2 เก็บตั๋วทั้งหมด)
const DASH_CACHE_KEY = 'ft_dash_v2';       // v2: เพิ่มยอดรายสาขา (branches) สำหรับการคลิกซูมบนแผนที่
const VIEW_CACHE_MAX_AGE = 24 * 3600e3;     // เกิน 1 วันถือว่าเก่าเกินกว่าจะเอามาโชว์
try { localStorage.removeItem('ft_tickets_v2'); localStorage.removeItem('ft_dash_v1'); } catch (e) {}

// tag = สิ่งที่ต้องตรงกันถึงจะใช้ได้ (ตัวกรองของบอร์ด / เกณฑ์ค้างของแดชบอร์ด)
function readViewCache(key, tag) {
  try {
    const o = JSON.parse(localStorage.getItem(key) || 'null');
    if (!o || !o.res || !o.savedAt || o.tag !== tag) return null;
    if (Date.now() - o.savedAt > VIEW_CACHE_MAX_AGE) return null;
    // แคชผูกกับบัญชี — กันข้อมูลของคนก่อนหน้าโผล่ให้อีกคนเห็นบนเครื่องที่ใช้ร่วมกัน
    if (o.owner && currentStaffId && o.owner !== currentStaffId) return null;
    return o;
  } catch (e) { return null; }
}

function writeViewCache(key, tag, res) {
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), owner: currentStaffId || '', tag, res }));
  } catch (e) { /* โควตาเต็ม/โหมดส่วนตัว — แคชเป็นของแถม ไม่ใช่ของจำเป็น */ }
}

function clearViewCaches() {
  try { localStorage.removeItem(BOARD_CACHE_KEY); localStorage.removeItem(DASH_CACHE_KEY); } catch (e) {}
}

// แถบเล็กๆ บอกว่าที่เห็นอยู่เป็นของเก่าและกำลังดึงของใหม่ — แยกตามหน้า (บอร์ด/แดชบอร์ดโหลดคนละชุด)
// savedAt: เวลาของข้อมูลเก่าที่โชว์อยู่ · true = ยังไม่มีอะไรให้ดู (กำลังโหลดครั้งแรก) · false = ปิด
const staleState = { board: false, dashboard: false };
function setStale(view, savedAt) {
  staleState[view] = savedAt;
  syncStaleBar();
}
function syncStaleBar() {
  const el = $('staleBar');
  if (!el) return;
  const s = staleState[currentView];
  el.classList.toggle('hidden', !s);
  if (s) $('staleText').innerText = s === true ? 'กำลังโหลดข้อมูล…'
    : 'กำลังอัปเดตข้อมูล… ที่เห็นอยู่คือข้อมูลเมื่อ ' + timeAgo(new Date(s).toISOString());
}

/* ---------- แบ่งหน้า: แคชหน้าในเครื่อง + โหลดหน้าถัดไปรอไว้ -------------------------
   เปลี่ยนหน้าแต่ละครั้ง = เรียก GAS 1 รอบ (~1.5-2 วิ) จึงเก็บหน้าที่เคยโหลดไว้สั้นๆ และโหลดหน้าถัดไป
   รอไว้เบื้องหลัง กด "ถัดไป" แล้วขึ้นทันที · ล้างทิ้งทุกครั้งที่มีการแก้ข้อมูลหรือกดโหลดใหม่
   ---------------------------------------------------------------------------- */
const PAGE_CACHE_MS = 60e3;
const pageCache = new Map();   // action + พารามิเตอร์ (JSON) -> { at, res }

// facets (ขอรายการหมวดหมู่แนบมาด้วย) ไม่อยู่ใน key — คำตอบที่มี categories อยู่แล้วใช้แทนคำขอที่ไม่ขอได้
// ไม่งั้นหน้าแรก (ขอ facets ตอนเปิด) จะไม่ตรงกับตอนกดย้อนกลับมา (ไม่ขอแล้ว) ต้องโหลดใหม่ทุกครั้ง
async function fetchPage(action, params, opts) {
  const { facets, ...rest } = params;
  const k = action + JSON.stringify(rest);
  const hit = pageCache.get(k);
  if (hit && Date.now() - hit.at < PAGE_CACHE_MS && (!facets || hit.res.categories)) return hit.res;
  const res = await ftCallBackend(action, params, null, opts);
  if (!res || res.status !== 'success') throw new Error((res && res.message) || 'ไม่มีข้อมูลจาก backend');
  pageCache.set(k, { at: Date.now(), res });
  return res;
}

// พังก็ช่าง — ตอนกดจริงจะโหลดใหม่และแจ้ง error ตามปกติ · noRelogin: งานเบื้องหลังห้ามพาเด้งไปหน้า login
function prefetchPage(action, params) {
  fetchPage(action, params, { noRelogin: true }).catch(() => {});
}

function clearPageCache() { pageCache.clear(); }

// แถบเปลี่ยนหน้า "‹ ก่อนหน้า · หน้า 2/5 · ถัดไป ›" — ซ่อนเองถ้ามีหน้าเดียว
// compact = ในคอลัมน์บอร์ด (แคบ) เหลือแค่ลูกศร
function renderPager(el, { page, total, size, onGo, compact }) {
  if (!el) return;
  const pages = Math.max(1, Math.ceil(total / size));
  el.classList.toggle('hidden', pages <= 1);
  if (pages <= 1) { el.innerHTML = ''; return; }
  const from = (page - 1) * size + 1, to = Math.min(total, page * size);
  const btn = (step, html, disabled, label) =>
    `<button data-go="${step}" ${disabled ? 'disabled' : ''} aria-label="${label}" class="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-medium border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed">${html}</button>`;
  el.innerHTML =
    btn(-1, icon('chevron-left', 'w-4 h-4') + (compact ? '' : '<span class="hidden sm:inline">ก่อนหน้า</span>'), page <= 1, 'หน้าก่อนหน้า') +
    `<span class="text-xs tabular-nums text-center" style="color:var(--ink-2)">หน้า <b>${page}</b>/${pages}` +
      (compact ? '' : `<span class="hidden sm:inline" style="color:var(--ink-muted)"> · ${from}–${to} จาก ${total}</span>`) + `</span>` +
    btn(1, (compact ? '' : '<span class="hidden sm:inline">ถัดไป</span>') + icon('chevron-right', 'w-4 h-4'), page >= pages, 'หน้าถัดไป');
  el.querySelectorAll('[data-go]').forEach(b =>
    b.addEventListener('click', () => onGo(Math.min(pages, Math.max(1, page + Number(b.dataset.go))))));
}

// ระหว่างรอหน้าใหม่: จางเนื้อหาเดิมไว้ให้รู้ว่ากำลังโหลด
// (กดรัวได้ — ทุกตัวโหลดมีเลขลำดับคำขอ คำตอบของคำขอเก่าที่มาช้าจะถูกทิ้ง)
function setBusy(el, on) {
  if (!el) return;
  el.classList.toggle('is-busy', !!on);
  el.setAttribute('aria-busy', on ? 'true' : 'false');
}

// ---------- โหลดบอร์ด (ทีละหน้า) ----------
function boardParams() {
  return {
    q: boardSearch.trim(),
    categoryId: boardCat === 'all' ? 0 : Number(boardCat),
    province: boardProv === 'all' ? '' : boardProv,
    mine: boardMine,
    closedDays,
    sort: boardSort,
    pageSize: BOARD_PAGE,
    pages: { ...colPage },
    facets: !boardCats.length,   // รายการหมวดหมู่ของตัวกรอง ขอจาก DB แค่ครั้งแรก
  };
}

// แคชในเครื่อง (เปิดแอปแล้วเห็นบอร์ดทันที) เก็บเฉพาะหน้าแรกที่ไม่ได้กรอง — tag = ช่วงวันของงานเสร็จ
const boardIsLanding = (p) => !p.q && !p.categoryId && !p.province && !p.mine && p.sort === 'new' &&
  p.pages[1] === 1 && p.pages[2] === 1 && p.pages[3] === 1;

let boardSeq = 0;           // เลขลำดับคำขอ — คำตอบของคำขอเก่าที่มาช้ากว่าจะถูกทิ้ง
let boardBusy = false;      // กำลังรอหน้าใหม่ (มุมขวาของแถบเครื่องมือแสดง "กำลังโหลด…")
let boardWrites = 0;        // คำสั่งเขียนที่ยังรอผล — ระหว่างนี้อย่าเพิ่งโหลดบอร์ดใหม่ทับ
let boardRefreshTimer = null;

// opts.quiet = โหลดเบื้องหลังหลังแก้ข้อมูล (ไม่จางบอร์ด)
// opts.prefetch = status ของคอลัมน์ที่เพิ่งเปลี่ยนหน้า -> โหลดหน้าถัดไปของคอลัมน์นั้นรอไว้
async function loadBoard(opts = {}) {
  const seq = ++boardSeq;
  const params = boardParams();
  // รอบแรก: วาดของที่จำไว้ก่อน ไม่ต้องมองจอว่างระหว่างรอ liff.init + GAS (รวม ~2-4 วิ)
  if (!boardCols && boardIsLanding(params)) {
    const cached = readViewCache(BOARD_CACHE_KEY, closedDays);
    if (cached) { applyBoard(cached.res); setStale('board', cached.savedAt); }
  }
  if (!opts.quiet) {
    boardBusy = true;
    setBusy($('board'), boardLoaded);   // รอบแรกไม่จาง — ของจากแคชควรดูใช้งานได้ (แถบด้านบนบอกว่ากำลังอัปเดต)
    syncBoardCount();
  }

  if ((await liffReady) === false) return;   // กำลังเด้งไปหน้า login (ดูคอมเมนต์ที่ liffReady)
  try {
    const res = await fetchPage('getBoard', params);
    if (seq !== boardSeq) return;   // ผู้ใช้เปลี่ยนหน้า/ตัวกรองต่อไปแล้ว
    applyBoard(res);
    clearViewError('board');
    boardLoaded = true;
    if (boardIsLanding(params)) writeViewCache(BOARD_CACHE_KEY, closedDays, res);
    setStale('board', false);
    const st = opts.prefetch, c = st && boardCols[st];
    if (c && c.page * BOARD_PAGE < c.total) {
      prefetchPage('getBoard', { ...boardParams(), pages: { ...colPage, [st]: c.page + 1 } });
    }
  } catch (e) {
    if (seq !== boardSeq) return;
    // โหลดไม่สำเร็จ = หน้าสถานะแทนเสมอ แม้มีข้อมูลเก่า/แคชอยู่ (ข้อมูลเก่าอาจทำให้เข้าใจผิดว่าเป็นปัจจุบัน)
    setStale('board', false);
    showViewError('board', e, () => loadBoard());
  } finally {
    if (seq === boardSeq) {
      boardBusy = false;
      setBusy($('board'), false);
      syncBoardCount();
    }
  }
}

function applyBoard(res) {
  boardCols = {};
  (res.columns || []).forEach(c => {
    boardCols[c.status] = {
      tickets: (c.tickets || []).map(normalize),
      total: Number(c.total) || 0, all: Number(c.all) || 0, page: Number(c.page) || 1,
    };
    colPage[c.status] = boardCols[c.status].page;   // server ปรับให้ถ้าหน้าที่ขอเลยหน้าสุดท้าย
  });
  if (res.categories) boardCats = res.categories.map(c => ({ id: c.id, name: cleanCategory(c.name) || c.name }));
  tickets = Object.values(boardCols).flatMap(c => c.tickets);
  render();
}

// หลังแก้ข้อมูลสำเร็จ: โหลดหน้าที่ดูอยู่ใหม่เบื้องหลัง ให้ลำดับ/การแบ่งหน้าตรงกับ DB
// หน่วงไว้ให้กดหลายใบติดกันได้ก่อน แล้วค่อยโหลดครั้งเดียว
function refreshBoardSoon() {
  clearTimeout(boardRefreshTimer);
  boardRefreshTimer = setTimeout(() => {
    if (boardWrites > 0) return refreshBoardSoon();
    loadBoard({ quiet: true });
  }, 1500);
}

// เติมค่าที่อาจขาดจาก backend ให้ครบทุก field ที่หน้าเว็บใช้
function normalize(t) {
  return {
    id: t.id,
    code: t.code || ('TK-' + t.id),
    detail: t.detail || '(ไม่มีรายละเอียด)',
    category: cleanCategory(t.category || ''),
    office: t.office || '',           // พื้นที่
    branch: t.branch || '',       // สาขา — ว่าง = ตั๋วเก่าที่ไม่รู้สาขา
    department: t.department || '',     // ส่วน — ว่าง = ตั๋วก่อนเริ่มเก็บส่วนลง DB
    province: t.province || '',   // ใช้กับแผนที่ (ถ้าไม่มี จะ fallback เดาจากชื่อสาขาใน normProv)
    reporter: t.reporter || '-',
    assignee: t.assignee || null,
    status: Number(t.status),
    createdAt: t.createdAt || null,
    acceptedAt: t.acceptedAt || null,
    closedAt: t.closedAt || null,
    pdfUrl: t.pdfUrl || '',
    imageUrl: t.imageUrl || '',   // รูปอาการเสีย (Supabase Storage / Drive รุ่นเก่า) — backend ก่อน 2026-11-02 ไม่ส่งมา
    phone: t.phone || ''          // เบอร์ภายในตอนแจ้ง — ตั๋วเก่ามีแค่ในเอกสาร PDF
  };
}

/* =============================================================================
   Task Board (Kanban)
   ============================================================================= */

// กรอง/ค้นหา/เรียง/แบ่งหน้า ทำที่ DB ทั้งหมด (getBoard) — เปลี่ยนตัวกรองแล้วกลับไปหน้า 1 ทุกคอลัมน์
function applyBoardFilter() {
  colPage = { 1: 1, 2: 1, 3: 1 };
  loadBoard();
}

// เปลี่ยนหน้าของคอลัมน์เดียว (คอลัมน์อื่นอยู่หน้าเดิม) แล้วโหลดหน้าถัดไปของคอลัมน์นี้รอไว้
function goColPage(status, page) {
  colPage[status] = page;
  loadBoard({ prefetch: status });
}

function render() {
  const board = $('board');
  if (!boardCols) return;   // ยังไม่มีข้อมูล — ปล่อยโครงหน้า (skeleton) ไว้
  board.innerHTML = '';
  board.classList.toggle('board-compact', boardCompact);
  for (const col of COLUMNS) {
    const c = boardCols[col.status] || { tickets: [], total: 0, all: 0, page: 1 };
    const colEl = document.createElement('div');
    // มือถือ: กว้าง 86vw ให้เห็นคอลัมน์ถัดไปโผล่มานิดนึง = บอกใบ้ว่าปัดต่อได้
    // (ถ้า fix 320px บนจอ 360px จะเต็มพอดีจนดูเหมือนไม่มีอะไรต่อ)
    // max-w ต้องปลดที่ md ด้วย (md:max-w-none) ไม่งั้นมันคุมทับ w-[320px] บนเดสก์ท็อป
    // ทำให้คอลัมน์กว้าง 340px แล้วบอร์ดเลื่อนแนวนอนทั้งที่จอกว้างพอ
    // ขยายเป็น 360px เฉพาะ 2xl (1536px+) ซึ่งกว้างพอให้ 3 คอลัมน์อยู่ครบโดยไม่ต้องเลื่อน
    colEl.className = 'board-col col-surface w-[86vw] max-w-[340px] md:max-w-none md:w-[320px] 2xl:w-[360px] shrink-0 flex flex-col rounded-2xl' +
      (col.status === mobileCol ? ' is-mobile-active' : '');
    colEl.dataset.status = col.status;
    colEl.id = 'boardCol' + col.status;
    colEl.setAttribute('role', 'tabpanel');

    // ยอดเป็นป้ายกลม — กรองอยู่ ("5/23") ป้ายเป็นสีแบรนด์ให้รู้ว่าไม่ใช่ทั้งหมด
    colEl.innerHTML = `
      <div class="flex items-center justify-between gap-2 px-4 pt-3.5 pb-3 shrink-0">
        <div class="flex items-center gap-2 font-semibold text-[15px] min-w-0" style="color:var(--ink)">
          <span class="w-2 h-2 rounded-full shrink-0 ${col.dot}"></span><span class="truncate">${col.title}</span>
          <span class="font-normal text-[13px] hidden sm:inline" style="color:var(--ink-faint)">${col.en}</span>
        </div>
        <span class="col-count shrink-0 tabular-nums ${c.total !== c.all ? 'is-filtered' : ''}">${c.total !== c.all ? c.total + '/' + c.all : c.all}</span>
      </div>
      <div class="col-scroll flex-1 overflow-y-auto px-3 pb-3 flex flex-col gap-3" data-drop="${col.status}"></div>
      <div class="col-pager shrink-0 flex items-center justify-between gap-2 px-3 pb-3"></div>
    `;
    const list = colEl.querySelector('[data-drop]');
    if (!c.tickets.length) {
      // แยกสองกรณีให้ชัด ไม่งั้นผู้ใช้จะนึกว่าระบบพังทั้งที่แค่กรองจนไม่เหลือ (ใช้ slate-500 ผ่านเกณฑ์อ่านชัด WCAG AA)
      list.innerHTML = `<div class="text-center text-xs text-slate-500 py-6">${
        c.all ? 'ไม่มีงานที่ตรงกับตัวกรอง' : 'ยังไม่มีงานในคอลัมน์นี้'}</div>`;
    } else {
      c.tickets.forEach(t => list.appendChild(cardEl(t)));
    }
    renderPager(colEl.querySelector('.col-pager'), {
      page: c.page, total: c.total, size: BOARD_PAGE, compact: true,
      onGo: (p) => goColPage(col.status, p),
    });

    // drag targets
    list.addEventListener('dragover', (e) => { e.preventDefault(); colEl.classList.add('col-over'); });
    list.addEventListener('dragleave', () => colEl.classList.remove('col-over'));
    list.addEventListener('drop', (e) => {
      e.preventDefault(); colEl.classList.remove('col-over');
      const id = Number(e.dataTransfer.getData('text/plain'));
      // ปิดงานต้องผ่าน modal เสมอ (ทั้งลากและกดปุ่ม) เพื่อชวนบันทึกวิธีแก้ไขเข้า REPAIR_HISTORY
      if (col.status === STATUS.CLOSED) requestClose(id); else moveTicket(id, col.status);
    });
    board.appendChild(colEl);
  }
  renderBoardTabs();
  syncBoardTools();
  syncTicketDrawer();
}

// แท็บสถานะบนมือถือ — แสดงทีละคอลัมน์ (CSS ใน admin.html ซ่อนคอลัมน์ที่ไม่มี .is-mobile-active)
function renderBoardTabs() {
  const box = $('boardTabs');
  if (!box || !boardCols) return;
  box.innerHTML = COLUMNS.map(col => {
    const c = boardCols[col.status] || { total: 0 };
    return `<button type="button" role="tab" data-col="${col.status}" aria-controls="boardCol${col.status}"
      aria-selected="${col.status === mobileCol}" class="board-tab rounded-lg px-1 py-1.5 min-h-[40px] text-[13px] font-medium text-slate-500 inline-flex items-center justify-center gap-1.5 min-w-0">
      <span class="w-1.5 h-1.5 rounded-full shrink-0 ${col.dot}"></span><span class="truncate">${col.tab}</span><span class="tabular-nums shrink-0">${c.total}</span></button>`;
  }).join('');
  box.querySelectorAll('.board-tab').forEach(b => b.addEventListener('click', () => {
    mobileCol = +b.dataset.col;
    localStorage.setItem('ft_mobile_col', String(mobileCol));
    box.querySelectorAll('.board-tab').forEach(x => x.setAttribute('aria-selected', String(+x.dataset.col === mobileCol)));
    document.querySelectorAll('#board .board-col').forEach(c => c.classList.toggle('is-mobile-active', +c.dataset.status === mobileCol));
  }));
}

// options = [[value, label], ...] — หมวดหมู่มาจาก DB (เพิ่มได้) ไม่ hardcode
// เขียนทับเฉพาะตอนรายการเปลี่ยนจริง ไม่งั้น dropdown จะปิดตัวเองระหว่างผู้ใช้กำลังเลือก
function fillSelect(el, options, cur, allLabel) {
  if (!el) return;
  const opts = [['all', allLabel], ...options];
  const sig = opts.map(o => o.join('=')).join('|');
  if (el.dataset.sig !== sig) {
    el.dataset.sig = sig;
    el.innerHTML = opts.map(([v, label]) => `<option value="${escapeHtml(v)}">${escapeHtml(label)}</option>`).join('');
  }
  el.value = cur;
}

const toggleBtn = (el, on) => {
  if (!el) return;
  el.classList.toggle('bg-brand-600', on);
  el.classList.toggle('text-white', on);
  el.classList.toggle('bg-slate-100', !on);
  el.classList.toggle('text-slate-600', !on);
};

// ยอดรวมมุมขวาของแถบเครื่องมือ — ตอนกรองอยู่บอกว่าเจอเท่าไรจากทั้งหมด
function syncBoardCount() {
  const cnt = $('boardCount');
  if (!cnt) return;
  if (viewErr.board) { cnt.textContent = ''; return; }   // หน้าสถานะแสดงอยู่ — ยอดของข้อมูลเก่าไม่มีความหมาย
  if (boardBusy || !boardCols) {
    cnt.innerHTML = `<span class="inline-flex items-center gap-1.5">${icon('loader-circle', 'w-3.5 h-3.5 animate-spin')}กำลังโหลด…</span>`;
    return;
  }
  const cols = Object.values(boardCols);
  const shown = cols.reduce((s, c) => s + c.total, 0);
  const grand = cols.reduce((s, c) => s + c.all, 0);
  cnt.textContent = shown === grand ? `${grand} งาน` : `พบ ${shown} จาก ${grand} งาน`;
}

function syncBoardTools() {
  fillSelect($('boardCat'), boardCats.map(c => [String(c.id), c.name]), boardCat, 'ทุกหมวดหมู่');
  fillSelect($('boardProv'), PROVINCES.map(p => [p.key, p.key]), boardProv, 'ทุกพื้นที่');
  syncBoardCount();
  toggleBtn($('boardMine'), boardMine);
  toggleBtn($('boardCompact'), boardCompact);
  const mine = $('boardMine');
  if (mine) {                       // ยังไม่ login ก็ไม่รู้ว่า "ของฉัน" หมายถึงใคร
    mine.disabled = !currentStaff;
    mine.classList.toggle('opacity-40', !currentStaff);
    mine.title = currentStaff ? '' : 'ต้องเข้าสู่ระบบ LINE ก่อน';
  }
  const cd = $('boardClosedDays');
  if (cd) cd.value = String(closedDays);
  const sc = $('boardSort');
  if (sc) sc.value = boardSort;
  // มือถือ: ตัวกรองพับอยู่ในปุ่ม -> บอกจำนวนที่ใช้อยู่ ไม่งั้นลืมว่ากรองไว้แล้วนึกว่างานหาย
  const n = [boardCat !== 'all', boardProv !== 'all', boardMine, boardSort !== 'new', closedDays !== 7].filter(Boolean).length;
  const badge = $('boardFilterBadge');
  if (badge) { badge.textContent = n; badge.classList.toggle('hidden', !n); }
}

function initBoardTools() {
  const s = $('boardSearch');
  if (s) {
    let timer = null;
    s.addEventListener('input', () => {            // debounce: ค้นที่ DB — รอพิมพ์จบก่อนค่อยยิง ไม่ยิงทุกตัวอักษร
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (s.value.trim() === boardSearch.trim()) return;   // เติม/ลบแค่ช่องว่าง ผลเหมือนเดิม
        boardSearch = s.value;
        applyBoardFilter();
      }, 400);
    });
  }
  $('boardCat')?.addEventListener('change', (e) => { boardCat = e.target.value; applyBoardFilter(); });
  $('boardProv')?.addEventListener('change', (e) => { boardProv = e.target.value; applyBoardFilter(); });
  $('boardSort')?.addEventListener('change', (e) => { boardSort = e.target.value; applyBoardFilter(); });
  $('boardClosedDays')?.addEventListener('change', (e) => {
    closedDays = parseInt(e.target.value, 10) || 0;
    localStorage.setItem('ft_closed_days', String(closedDays));
    applyBoardFilter();
  });
  $('boardMine')?.addEventListener('click', () => { boardMine = !boardMine; applyBoardFilter(); });
  $('boardCompact')?.addEventListener('click', () => {
    boardCompact = !boardCompact;
    localStorage.setItem('ft_board_compact', boardCompact ? '1' : '0');
    render();   // แค่หน้าตาการ์ด ไม่ต้องโหลดข้อมูลใหม่
  });
  $('boardReset')?.addEventListener('click', () => {
    boardSearch = ''; boardCat = 'all'; boardProv = 'all'; boardMine = false; boardSort = 'new';
    closedDays = 7;
    localStorage.setItem('ft_closed_days', '7');
    if (s) s.value = '';
    applyBoardFilter();
  });
  $('boardFilterToggle')?.addEventListener('click', (e) => {
    const open = $('boardFilters').classList.toggle('hidden') === false;
    e.currentTarget.setAttribute('aria-expanded', String(open));
  });
}

let flashTicketId = null;
function triggerCardFlash(id) {
  flashTicketId = id;
  setTimeout(() => { if (flashTicketId === id) flashTicketId = null; }, 720);
}

function cardEl(t) {
  const el = document.createElement('div');
  // งานที่ยังไม่ปิดและค้างเกินเกณฑ์ (agingDays จากหน้าตั้งค่า) ต้องสะดุดตาบนบอร์ด
  // ไม่งั้นพอคิวยาว งานเก่าจะจมอยู่ล่างสุดโดยไม่มีใครสังเกต
  const ageDays = t.status === STATUS.CLOSED ? 0
    : (Date.now() - (parseT(t.createdAt) || Date.now())) / DAY_MS;
  const isOld = ageDays >= agingDays;

  el.className = (IS_TOUCH ? '' : 'card-drag ') + 'tk-card bg-white rounded-xl border p-3.5'   /* เส้นขอบ/เงา/hover อยู่ที่ .board-col .tk-card ใน admin.html */
    + (isOld ? ' tk-old' : '')
    + (t.id === flashTicketId ? ' ft-card-flash' : '');
  el.draggable = !IS_TOUCH;   // ดูเหตุผลที่ IS_TOUCH
  el.dataset.id = t.id;

  // ผู้รับงานอยู่ในบรรทัดเวลา ส่วนแถวล่างเป็นผู้แจ้งเสมอ (เดิมรับงานแล้วชื่อผู้แจ้งหายจากการ์ด)
  const by = t.assignee ? ' · ' + t.assignee : '';
  const timeLine = t.status === STATUS.CLOSED
    ? (t.closedAt ? `ปิดงาน ${ftWhen(t.closedAt)}${by}` : '')
    : (t.status === STATUS.IN_PROGRESS && t.acceptedAt ? `รับงาน ${ftWhen(t.acceptedAt)}${by}` : `แจ้ง ${ftWhen(t.createdAt)}`);

  // ปุ่มตามคอลัมน์ — บนมือถือปุ่มพวกนี้คือ "ทางเดียว" ที่เปลี่ยนสถานะได้ (ลากไม่ได้)
  // จึงทำเป็นปุ่มมีพื้นหลัง + เป้ากดใหญ่ (.card-act) ไม่ใช่ตัวหนังสือเปล่าๆ
  let action = '';
  if (t.status === STATUS.OPEN) {
    action = `<button data-act="accept" class="card-act ft-press bg-brand-50 text-brand-700 hover:bg-brand-100 font-semibold inline-flex items-center gap-1">รับงาน${icon('arrow-right', 'w-3.5 h-3.5')}</button>`;
  } else if (t.status === STATUS.IN_PROGRESS) {
    action = `<button data-act="close" class="card-act ft-press bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-semibold inline-flex items-center gap-1">${icon('check', 'w-3.5 h-3.5')}ปิดงาน</button>`;
  } else {
    action = t.pdfUrl
      ? `<button data-act="pdf" class="card-act ft-press bg-slate-100 text-slate-600 hover:text-brand-700 font-medium inline-flex items-center gap-1">${icon('file-text', 'w-3.5 h-3.5')}ดูเอกสาร</button>`
      : `<button data-act="reopen" class="card-act ft-press bg-slate-100 text-slate-500 hover:text-slate-700 font-medium inline-flex items-center gap-1">${icon('rotate-ccw', 'w-3.5 h-3.5')}เปิดใหม่</button>`;
  }

  // "สาขาหาดใหญ่ · ส่วนอำนวยการ" — ตั๋วเก่าที่ไม่รู้สาขาใช้ชื่อพื้นที่แทน
  // ชื่อสาขาเก็บเต็ม (มีชื่อพื้นที่อยู่แล้ว) — ตัดคำนำหน้าที่ซ้ำทุกการ์ดให้สั้นลง: "พื้นที่สงขลา สาขาหาดใหญ่ · ส่วน..."
  const place = [ftShortOrg(t.branch || t.office), t.department].filter(Boolean).join(' · ');

  el.innerHTML = `
    <div class="flex items-start justify-between gap-2 mb-1.5">
      <span class="font-bold text-slate-700 inline-flex items-center gap-1.5 min-w-0">
        <span class="truncate">${escapeHtml(t.code)}</span>
        ${isOld ? `<span class="tk-age shrink-0 text-[11px] font-semibold px-1.5 py-0.5 rounded bg-red-100 text-red-700">ค้าง ${Math.floor(ageDays)} วัน</span>` : ''}
      </span>
      <span class="inline-flex items-center gap-1 shrink-0">
        ${t.imageUrl ? `<span class="text-slate-500" title="มีรูปแนบ">${icon('camera', 'w-3.5 h-3.5')}</span>` : ''}
        ${t.category ? `<span class="tk-cat text-xs px-2 py-0.5 rounded-full ${catColor(t.category)}">${escapeHtml(t.category)}</span>` : ''}
        ${isAdminUser() ? `<button data-act="cancel" class="tk-del text-slate-400 hover:text-red-600 p-1 -m-1 rounded" title="ยกเลิกงาน" aria-label="ยกเลิกงาน ${escapeHtml(t.code)}">${icon('trash-2', 'w-3.5 h-3.5')}</button>` : ''}
      </span>
    </div>
    <p class="tk-detail text-sm text-slate-700 leading-snug mb-2">${escapeHtml(t.detail)}</p>
    ${place ? `<div class="tk-place text-xs text-slate-500 mb-2.5 flex items-center gap-1 min-w-0">${icon('map-pin', 'w-3.5 h-3.5')}<span class="truncate">${escapeHtml(place)}</span></div>` : ''}
    <div class="tk-meta flex items-center justify-between gap-2 text-xs text-slate-500 border-t border-slate-100 pt-2.5">
      <span class="inline-flex items-center gap-1 min-w-0">
        ${icon('user', 'w-3.5 h-3.5')}<span class="truncate">${escapeHtml(t.reporter)}</span>
      </span>
      ${action}
    </div>
    ${timeLine ? `<div class="tk-time text-xs text-slate-500 mt-1.5 inline-flex items-center gap-1">${icon('clock', 'w-3.5 h-3.5')}${timeLine}</div>` : ''}
  `;

  el.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('text/plain', String(t.id));
    el.classList.add('drag-ghost');
  });
  el.addEventListener('dragend', () => el.classList.remove('drag-ghost'));

  // กดที่การ์ด (นอกปุ่ม) = เปิดรายละเอียด · คีย์บอร์ด: Tab มาที่การ์ดแล้ว Enter
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-haspopup', 'dialog');
  el.addEventListener('click', () => openTicket(t.id));
  el.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); openTicket(t.id); }
  });

  el.querySelectorAll('[data-act]').forEach(btn => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const act = btn.dataset.act;
    if (act === 'accept')  moveTicket(t.id, STATUS.IN_PROGRESS);
    if (act === 'close')   requestClose(t.id);
    if (act === 'reopen')  moveTicket(t.id, STATUS.OPEN);
    if (act === 'pdf')     openPdf(t);
    if (act === 'cancel')  cancelTicket(t);
  }));

  return el;
}

/* ---------- รายละเอียดตั๋ว (กดที่การ์ด) ----------
   ทุกอย่างที่ต้องใช้ตอนลงมือ: อาการเต็ม, รูป, ผู้แจ้ง + เบอร์โทรกลับ, สังกัด, ลำดับเวลา, เอกสาร, ปุ่มเปลี่ยนสถานะ
   (เดิมเอกสารที่มีเบอร์โทรเปิดได้เฉพาะคอลัมน์เสร็จสิ้น — ระหว่างทำงานจึงหาเบอร์ผู้แจ้งไม่เจอ) */
let drawerId = null;
let drawerReturnFocus = null;
const STATUS_PILL = {
  1: ['รอรับเรื่อง', 'bg-amber-100 text-amber-800'],
  2: ['กำลังดำเนินการ', 'bg-blue-100 text-blue-800'],
  3: ['เสร็จสิ้น', 'bg-emerald-100 text-emerald-800'],
};

function openTicket(id) {
  const t = tickets.find(x => x.id === id);
  if (!t) return;
  if (drawerId == null) drawerReturnFocus = document.activeElement;
  drawerId = id;
  renderTicketDrawer(t);
  ftOpenOverlay($('ticketDrawer'));
  $('tdClose').focus();
}

function closeTicket() {
  if (drawerId == null) return;
  drawerId = null;
  ftCloseOverlay($('ticketDrawer'), () => {
    if (drawerReturnFocus && document.contains(drawerReturnFocus)) drawerReturnFocus.focus();
  });
}

// บอร์ดวาดใหม่ (เปลี่ยนสถานะ / โหลดเบื้องหลัง) -> แผงที่เปิดอยู่ตามข้อมูลล่าสุด · ตั๋วไม่อยู่ในหน้านี้แล้ว = ปิด
function syncTicketDrawer() {
  if (drawerId == null) return;
  const t = tickets.find(x => x.id === drawerId);
  if (t) renderTicketDrawer(t); else closeTicket();
}

function renderTicketDrawer(t) {
  const [stText, stCls] = STATUS_PILL[t.status] || STATUS_PILL[1];
  $('tdTitle').innerText = t.code;
  $('tdStatus').className = 'text-xs font-medium px-2 py-0.5 rounded-full ' + stCls;
  $('tdStatus').innerText = stText;
  $('tdCat').className = t.category ? 'text-xs px-2 py-0.5 rounded-full ' + catColor(t.category) : 'hidden';
  $('tdCat').innerText = t.category || '';
  $('tdSub').innerText = 'แจ้งเมื่อ ' + ftDate(t.createdAt);

  const row = (ic, label, html) => `
    <div class="flex gap-3 py-2.5">
      <span class="w-5 shrink-0 mt-0.5 text-slate-400">${icon(ic, 'w-4 h-4')}</span>
      <div class="min-w-0"><div class="text-xs" style="color:var(--ink-muted)">${label}</div>
        <div class="text-sm break-words" style="color:var(--ink)">${html}</div></div>
    </div>`;
  // เบอร์เก็บตั้งแต่ 2026-11-02 — ตั๋วก่อนหน้านั้นมีแค่ในเอกสาร
  const phone = t.phone
    ? `<a href="tel:${escapeHtml(t.phone.replace(/[^0-9+]/g, ''))}" class="font-medium text-brand-700 hover:underline">${escapeHtml(t.phone)}</a>`
    : `<span style="color:var(--ink-muted)">${t.pdfUrl ? 'ไม่ได้บันทึกไว้ — ดูในเอกสาร' : 'ไม่ได้ระบุ'}</span>`;
  const place = [t.branch || t.office, t.department].filter(Boolean).map(escapeHtml).join('<br>') || '<span style="color:var(--ink-muted)">ไม่ระบุ</span>';
  const safeImgUrl = ftSafeHttpUrl(t.imageUrl);
  const thumb = ftDriveThumb(safeImgUrl, 900);
  const ageDays = Math.floor((Date.now() - (parseT(t.createdAt) || Date.now())) / DAY_MS);
  const step = (done, label, when) => `
    <li class="flex gap-3">
      <span class="mt-1 w-2.5 h-2.5 rounded-full shrink-0 ${done ? 'bg-brand-600' : 'bg-slate-200'}"></span>
      <div class="min-w-0 pb-3"><div class="text-sm font-medium" style="color:${done ? 'var(--ink)' : 'var(--ink-muted)'}">${label}</div>
        ${when ? `<div class="text-xs" style="color:var(--ink-muted)">${when}</div>` : ''}</div>
    </li>`;

  $('tdBody').innerHTML = `
    <p class="text-[15px] leading-relaxed whitespace-pre-wrap" style="color:var(--ink)">${escapeHtml(t.detail)}</p>
    ${thumb && safeImgUrl ? `
      <a href="${escapeHtml(safeImgUrl)}" target="_blank" rel="noopener noreferrer" class="block space-y-1.5">
        <img src="${escapeHtml(thumb)}" alt="รูปที่ผู้แจ้งแนบมา" loading="lazy" onerror="this.remove()" class="w-full max-h-64 object-cover rounded-xl border bg-slate-100" style="border-color:var(--line)">
        <span class="inline-flex items-center gap-1.5 text-sm text-brand-700">${icon('camera', 'w-4 h-4')}รูปที่ผู้แจ้งแนบมา · เปิดขนาดเต็ม${icon('external-link', 'w-3.5 h-3.5')}</span>
      </a>` : ''}
    <div class="rounded-xl border px-3 divide-y" style="border-color:var(--line)">
      ${row('user', 'ผู้แจ้ง', escapeHtml(t.reporter || '-'))}
      ${row('phone', 'เบอร์โทรภายใน', phone)}
      ${row('map-pin', 'สังกัด', place)}
      ${row('wrench', 'ผู้รับผิดชอบ', t.assignee ? escapeHtml(t.assignee) : '<span style="color:var(--ink-muted)">ยังไม่มีผู้รับงาน</span>')}
    </div>
    <div>
      <div class="text-xs font-medium mb-2" style="color:var(--ink-muted)">ลำดับเวลา</div>
      <ol>
        ${step(true, 'แจ้งเรื่อง', escapeHtml(ftDate(t.createdAt)))}
        ${step(!!t.acceptedAt || t.status !== STATUS.OPEN, 'รับเรื่อง', t.acceptedAt
            ? escapeHtml(ftDate(t.acceptedAt) + (t.assignee ? ' · ' + t.assignee : ''))
            : (t.status === STATUS.OPEN ? 'รอมา ' + (ageDays ? ageDays + ' วัน' : 'ไม่ถึงวัน') : ''))}
        ${step(t.status === STATUS.CLOSED, 'เสร็จสิ้น', t.closedAt ? escapeHtml(ftDate(t.closedAt)) : '')}
      </ol>
    </div>`;

  // ปุ่ม: ยกเลิกงาน (แอดมิน) ชิดซ้าย · เอกสาร + การกระทำหลักชิดขวา
  const btn = 'inline-flex items-center justify-center gap-1.5 px-4 min-h-[44px] rounded-xl text-sm font-semibold transition-colors';
  const main = t.status === STATUS.OPEN
    ? `<button type="button" data-td="accept" class="${btn} bg-brand-600 text-white hover:bg-brand-700">รับงาน${icon('arrow-right', 'w-4 h-4')}</button>`
    : t.status === STATUS.IN_PROGRESS
      ? `<button type="button" data-td="close" class="${btn} bg-emerald-600 text-white hover:bg-emerald-700">${icon('check', 'w-4 h-4')}ปิดงาน</button>`
      : `<button type="button" data-td="reopen" class="${btn} border bg-white text-slate-600 hover:bg-slate-50" style="border-color:var(--line-strong)">${icon('rotate-ccw', 'w-4 h-4')}เปิดใหม่</button>`;
  $('tdActions').innerHTML = `
    ${isAdminUser() ? `<button type="button" data-td="cancel" class="${btn} text-red-600 hover:bg-red-50 px-3">${icon('trash-2', 'w-4 h-4')}ยกเลิกงาน</button>` : ''}
    <span class="flex-1"></span>
    ${t.pdfUrl ? `<button type="button" data-td="pdf" class="${btn} border bg-white text-slate-700 hover:bg-slate-50" style="border-color:var(--line-strong)">${icon('file-text', 'w-4 h-4')}เอกสาร</button>` : ''}
    ${main}`;
  $('tdActions').querySelectorAll('[data-td]').forEach(b => b.addEventListener('click', () => {
    const act = b.dataset.td;
    if (act === 'accept') moveTicket(t.id, STATUS.IN_PROGRESS);
    if (act === 'close')  requestClose(t.id);
    if (act === 'reopen') moveTicket(t.id, STATUS.OPEN);
    if (act === 'pdf')    openPdf(t);
    if (act === 'cancel') cancelTicket(t);
  }));
}

// ---------- ยกเลิกงาน (Admin) — soft delete: ย้ายลงถังขยะ 30 วันก่อนลบถาวร ----------
// ไม่ทำ optimistic update: ต้องรอ backend ยืนยันก่อนเอาออกจากการ์ดบนบอร์ด
async function cancelTicket(t) {
  const ok = await ftConfirm(
    'งานนี้จะถูกย้ายลงถังขยะ (เก็บไว้ 30 วันก่อนลบถาวร) หายจากตารางงานและแดชบอร์ด โดยผู้แจ้งจะเห็นสถานะ "ยกเลิกแล้ว"\nแอดมินสามารถกู้คืนงานและเอกสาร PDF ได้จากเมนูถังขยะภายใน 30 วัน',
    { title: `ย้ายงาน ${t.code} ลงถังขยะ?`, confirmText: 'ย้ายลงถังขยะ', danger: true, icon: 'trash-2' });
  if (!ok) return;
  boardWrites++;
  try {
    const res = await callBackend('deleteTicket', { ticketId: t.id });
    if (!res || res.status !== 'success') throw new Error((res && res.message) || 'ยกเลิกงานไม่สำเร็จ');
    const c = boardCols && boardCols[t.status];
    if (c) { c.tickets = c.tickets.filter(x => x.id !== t.id); c.total--; c.all--; }
    tickets = tickets.filter(x => x.id !== t.id);
    trashLoaded = false;
    render();
    ftToast(res.message || `ย้ายงาน ${t.code} ลงถังขยะแล้ว (เก็บไว้ 30 วัน)`, 'success');
    afterTicketWrite();
  } catch (e) {
    ftToast(e.message, 'error');
    if (isAuthError(e)) setAuthExpired(true);
  } finally {
    boardWrites--;
  }
}

// แก้ตั๋วสำเร็จ: หน้าที่จำไว้ทุกหน้าเก่าหมดแล้ว · แดชบอร์ดต้องคำนวณใหม่ · โหลดบอร์ดใหม่เบื้องหลัง
function afterTicketWrite() {
  clearPageCache();
  dashLoaded = false;
  refreshBoardSoon();
}

// ย้ายการ์ดข้ามคอลัมน์ในหน้าที่แสดงอยู่ทันที (optimistic) พร้อมยอดหัวคอลัมน์
// ตำแหน่งจริงตามการเรียง/การแบ่งหน้าจะตามมาตอนโหลดบอร์ดใหม่เบื้องหลัง (refreshBoardSoon)
function relocate(t, from, to) {
  const a = boardCols && boardCols[from], b = boardCols && boardCols[to];
  if (!a || !b) return;
  const i = a.tickets.indexOf(t);
  if (i < 0) return;   // บอร์ดถูกโหลดหน้าใหม่ไปแล้ว ไม่มีการ์ดใบนี้ให้ย้าย
  a.tickets.splice(i, 1);
  a.total--;
  a.all--;
  // ใหม่สุดก่อน: งานที่เพิ่งเปลี่ยนสถานะคือใหม่สุด -> บนสุด · เก่าสุดก่อน -> ท้ายสุด
  if (boardSort === 'old') b.tickets.push(t); else b.tickets.unshift(t);
  b.total++;
  b.all++;
}

// ---------- ย้ายสถานะตั๋ว (optimistic update + revert เมื่อ backend ปฏิเสธ) ----------
// resolutionText: ใช้เฉพาะตอนปิดงาน (toStatus===CLOSED) — มาจาก closeModal ผ่าน requestClose/finishClose
async function moveTicket(id, toStatus, resolutionText) {
  const t = tickets.find(x => x.id === id);
  if (!t) {   // บอร์ดเพิ่งโหลดใหม่เบื้องหลัง แล้วการ์ดใบนี้ย้ายไปอยู่หน้าอื่น
    ftToast('ไม่พบงานนี้ในหน้าที่แสดงอยู่ — ลองค้นหาด้วยรหัสงานอีกครั้ง', 'info');
    return;
  }
  if (t.status === toStatus) return;

  const isAccept = (t.status === STATUS.OPEN && toStatus === STATUS.IN_PROGRESS);
  if (isAccept && !currentStaffId) {
    ftToast('ต้องเข้าสู่ระบบ LINE ก่อนจึงจะรับงานได้', 'info');
    ensureLogin();
    return;
  }

  const from = t.status;
  const prev = { status:t.status, assignee:t.assignee, acceptedAt:t.acceptedAt, closedAt:t.closedAt };
  t.status = toStatus;
  if (isAccept) { t.assignee = currentStaff; t.acceptedAt = new Date().toISOString(); }
  if (toStatus === STATUS.CLOSED) t.closedAt = new Date().toISOString();
  if (toStatus === STATUS.OPEN)   { t.assignee = null; t.acceptedAt = null; t.closedAt = null; }
  relocate(t, from, toStatus);
  triggerCardFlash(id);
  render();

  boardWrites++;
  try {
    const res = isAccept
      ? await callBackend('acceptTicket', { ticketId:id })   // backend รู้ผู้รับจาก idToken เอง
      : await callBackend('updateTicketStatus', { ticketId:id, status:toStatus });
    if (!res || res.status !== 'success') throw new Error(res && res.message || 'อัปเดตไม่สำเร็จ');
    // ชื่อบนการ์ดใช้ USER.Full_Name จาก DB (backend ส่งกลับมา) ไม่ใช่ชื่อ LINE
    // ไม่งั้นชื่อจะ "เปลี่ยนเอง" ตอนโหลดใหม่ เพราะ getBoard ก็ JOIN เอา Full_Name
    if (isAccept && res.assignee && res.assignee !== t.assignee) {
      t.assignee = res.assignee;
      render();
    }
    afterTicketWrite();
    // บันทึกวิธีแก้ไขเข้า REPAIR_HISTORY — เกิดขึ้นหลังปิดงานสำเร็จเท่านั้น และไม่ทำให้
    // การปิดงาน "ล้มเหลว" ถ้าขั้นนี้พังต่อ (คนละ resource กัน แค่แจ้งเตือนเบาๆ พอ)
    if (toStatus === STATUS.CLOSED && resolutionText) {
      try {
        const histRes = await callBackend('addRepairHistory', { ticketId:id, resolutionText });   // ผู้บันทึกมาจาก idToken
        if (!histRes || histRes.status !== 'success') throw new Error((histRes && histRes.message) || 'ไม่ทราบสาเหตุ');
        historyLoaded = false;   // บังคับให้โหลดใหม่ครั้งถัดไปที่เข้าหน้าประวัติ (พร้อมยอดชิพหมวดหมู่)
        historyCats = null;
        clearPageCache();
      } catch (histErr) {
        ftToast('ปิดงานสำเร็จ แต่บันทึกประวัติวิธีแก้ไขไม่สำเร็จ: ' + histErr.message, 'error');
      }
    }
  } catch (e) {
    Object.assign(t, prev); // revert
    relocate(t, toStatus, from);
    render();
    if (isAuthError(e)) setAuthExpired(true);
    ftToast('บันทึกไม่สำเร็จ: ' + e.message, 'error');
  } finally {
    boardWrites--;
  }
}

// ---------- เจ้าหน้าที่ปัจจุบัน (ตัวตนมาจาก LINE เท่านั้น) ----------
function setStaffUI() {
  const avatar = $('staffAvatar');
  const nameEl = $('staffName');
  const infoEl = $('staffInfo');
  if (currentStaff) {
    // ชื่อที่แสดง: ใช้ชื่อจริงจาก DB ถ้ามี ไม่งั้น fallback เป็น LINE displayName
    const displayName = (staffProfile && staffProfile.name) || currentStaff;
    nameEl.innerText = displayName;
    nameEl.classList.replace('text-slate-600','text-slate-800');
    // ข้อมูลเพิ่มเติมใต้ชื่อ (ตำแหน่ง · สังกัด)
    if (infoEl) {
      const parts = [];
      if (staffProfile && staffProfile.position) parts.push(staffProfile.position);
      if (staffProfile && staffProfile.office) parts.push(staffProfile.office);
      if (parts.length) { infoEl.innerText = parts.join(' · '); infoEl.classList.remove('hidden'); }
      else infoEl.classList.add('hidden');
    }
    // รูปโปรไฟล์จาก LINE
    if (staffPicUrl) {
      avatar.innerHTML = `<img src="${escapeHtml(staffPicUrl)}" alt="" class="w-full h-full rounded-full object-cover">`;
    } else {
      avatar.innerHTML = '';
      avatar.innerText = displayName.trim().charAt(0) || '?';
    }
  } else {
    nameEl.innerText = 'เข้าสู่ระบบ LINE';
    if (infoEl) infoEl.classList.add('hidden');
    avatar.innerHTML = '';
    avatar.innerText = '?';
  }
  // แสดงปุ่มออกจากระบบบนแถบด้านบนเฉพาะตอนที่มีบัญชีหรือบัตรผ่านระบบเข้าใช้งานอยู่
  $('logoutBtn')?.classList.toggle('hidden', !(currentStaffId || ftGetSession()));
}

// ---------- ดึงข้อมูลบัญชีจาก DB (ชื่อจริง, ตำแหน่ง, สังกัด) ----------
// ใช้เมื่อกดรีเฟรชในหน้าตั้งค่า — ถ้าพบว่าถูกลดสิทธิ์ระหว่างใช้งานจะล็อกคอนโซลกลับไปหน้าไม่มีสิทธิ์ทันที
async function loadMyProfile() {
  try {
    const res = await ftCallBackend('getMyProfile', {}, null, { noRelogin: true });
    if (res && res.status === 'success' && res.profile) {
      const role = roleOf(res.profile.role);
      if (role !== 'it' && role !== 'admin') {
        lockShellForbidden('บัญชีนี้ไม่มีสิทธิ์ทำรายการนี้ (ผู้ใช้งานทั่วไป)', 'forbidden');
        return;
      }
      staffProfile = res.profile;
      try { localStorage.setItem(PROFILE_KEY, JSON.stringify(staffProfile)); } catch (e) {}
      // อัปเดตชื่อที่ใช้จับคู่ "งานของฉัน" บนบอร์ดด้วย (ถ้า DB มีชื่อจริง)
      if (staffProfile.name) {
        currentStaff = staffProfile.name;
        try { localStorage.setItem('ft_staff', currentStaff); } catch (e) {}
      }
      setStaffUI();
      refreshIdentityDependentViews();
    } else if (res && res.status === 'error') {
      const kind = ftErrorKind(res);
      if (kind === 'forbidden' || kind === 'noaccount') {
        lockShellForbidden(res.message, kind);
      }
    }
  } catch (e) {
    if (isAuthError(e)) setAuthExpired(true);
    console.warn('loadMyProfile:', e.message);
  }
}

// พาไปหน้าเข้าสู่ระบบ LINE — ftRelogin (common.js) logout ก่อนเสมอ เพราะถ้ายัง login ค้าง
// ด้วย token หมดอายุ liff.login() เฉยๆ จะคืนใบเดิมกลับมา · redirectUri = หน้าปัจจุบัน
// ไม่งั้นตอน fallback เป็น MY_LIFF_ID จะเด้งกลับไป index.html
function ensureLogin() {
  if (typeof liff === 'undefined' || !liff.login) return ftToast('โหลด LINE SDK ไม่สำเร็จ', 'error');
  if (!ftRelogin(true)) ftToast('เรียกหน้าเข้าสู่ระบบ LINE ไม่สำเร็จ', 'error');
}

// ---------- PDF ----------
function openPdf(t) {
  if (!t || !t.pdfUrl) { ftToast('ตั๋วนี้ยังไม่มีไฟล์เอกสาร', 'info'); return; }
  const safeUrl = ftSafeHttpUrl(t.pdfUrl);
  if (!safeUrl) { ftToast('ลิงก์เอกสารไม่ถูกต้องหรือไม่ปลอดภัย', 'error'); return; }
  $('pdfTitle').innerText = 'บันทึกข้อความ · ' + t.code;
  ftShowPdf($('pdfFrame'), safeUrl);
  $('pdfOpen').href = safeUrl;
  ftOpenOverlay($('pdfModal'));
}
function closePdf(){ ftCloseOverlay($('pdfModal'), () => ftClearPdf($('pdfFrame'))); }

// ---------- ปิดงาน + บันทึกวิธีแก้ไข (ผูกกับ REPAIR_HISTORY) ----------
function requestClose(id) {
  const t = tickets.find(x => x.id === id);
  if (!t || t.status === STATUS.CLOSED) return;   // ปิดไปแล้ว ไม่ต้องถามซ้ำ
  pendingCloseId = id;
  $('closeResolution').value = '';
  ftOpenOverlay($('closeModal'));
  $('closeResolution').focus();
}
function cancelClose() {
  ftCloseOverlay($('closeModal'));
  pendingCloseId = null;
}
function finishClose(resolutionText) {
  const id = pendingCloseId;
  ftCloseOverlay($('closeModal'));
  pendingCloseId = null;
  if (id == null) return;
  moveTicket(id, STATUS.CLOSED, resolutionText);
}

/* =============================================================================
   Dashboard — ยอดสรุปคำนวณใน SQL (getDashboard) ไม่โหลดตั๋วทุกใบมาไว้ในเครื่อง
   หน้าเว็บแค่รวมยอดที่ชื่อซ้ำกันหลังทำความสะอาด (cleanCategory / normProv) แล้ววาด
   ============================================================================= */

let dashData = null;       // คำตอบล่าสุดของ getDashboard
let dashLoaded = false;    // false = เข้าหน้าครั้งหน้าต้องโหลดใหม่ (ยังไม่สำเร็จ / มีการแก้ตั๋ว / เปลี่ยนเกณฑ์ค้าง)
let dashStaggerDone = false;  // วาดการ์ด KPI ไล่ลำดับเฉพาะครั้งแรกที่เปิด
let dashSeq = 0;
let mapSelectedProv = null;   // จังหวัดที่กำลังซูมดูรายอำเภอ/สาขา (null = ภาพรวม 7 จังหวัด)
let mapShowDistricts = true;  // แสดงเส้นแบ่งอำเภอในภาพรวม (เปิดเป็นค่าเริ่มต้น)
let mapAnimFrame = null;      // handle ของแอนิเมชันซูมแผนที่
let mapCurVb = null;          // viewBox ปัจจุบัน [x, y, w, h] ใช้ไล่ระดับตอนซูมเข้า-ออก

async function loadDashboard() {
  const seq = ++dashSeq;
  if (!dashData) {
    const cached = readViewCache(DASH_CACHE_KEY, agingDays);
    if (cached) { dashData = cached.res; setStale('dashboard', cached.savedAt); }
    else setStale('dashboard', true);
    renderDashboard();
  }
  if ((await liffReady) === false) return;
  try {
    const res = await fetchPage('getDashboard', { agingDays });
    if (seq !== dashSeq) return;
    dashData = res;
    dashLoaded = true;
    clearViewError('dashboard');
    writeViewCache(DASH_CACHE_KEY, agingDays, res);
    setStale('dashboard', false);
    if (currentView === 'dashboard') renderDashboard();
  } catch (e) {
    if (seq !== dashSeq) return;
    // หน้าสถานะแทนเสมอ แม้มีตัวเลขจากแคช (ตัวเลขเก่าบนแดชบอร์ดอ่านแล้วเข้าใจผิดง่ายที่สุด)
    setStale('dashboard', false);
    showViewError('dashboard', e, loadDashboard);
  }
}

// "YYYY-MM-DD" ตามเวลาเครื่อง — ใช้จับคู่กับยอดรายวันจาก server (จัดกลุ่มตามเวลาไทย)
// ผู้ใช้ทั้งหมดอยู่ในไทย เวลาเครื่องจึงตรงกัน
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// รวมยอดของแถวที่ได้ key เดียวกัน -> [[key, n], ...] เรียงมากไปน้อย (key ว่าง = ทิ้ง)
function mergeCounts(rows, keyFn) {
  const m = new Map();
  (rows || []).forEach(r => { const k = keyFn(r); if (!k) return; m.set(k, (m.get(k) || 0) + (Number(r.n) || 0)); });
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

// คืนชื่อจังหวัดที่รู้จักเท่านั้น ไม่งั้นคืน '' (= ไม่ระบุ)
// ปกติใช้ EXCISE_OFFICE.Province จาก backend ถ้าไม่มีจะเดาจากชื่อพื้นที่
// ห้ามคืนสตริงดิบ: "สำนักงานสรรพสามิตภาคที่ 9" ไม่ใช่จังหวัด
// ถ้าปล่อยผ่านจะโผล่เป็นจังหวัดปลอมในอันดับพื้นที่
function normProv(s) {
  const raw = String(s || '');
  const hit = PROVINCES.find(p => raw.indexOf(p.key) !== -1);
  return hit ? hit.key : '';
}

// แถบแนวนอน: ความยาว = ขนาด · ตัวเลขกำกับทุกแถบ (direct label ตามกติกา relief)
function barRow(label, value, max, color) {
  const pct = max > 0 ? Math.max(2, Math.round(value / max * 100)) : 0;
  const el = document.createElement('div');
  el.innerHTML = `
    <div class="flex items-center justify-between gap-2 mb-1.5">
      <span class="text-[13px] truncate" style="color:var(--ink-2)">${escapeHtml(label)}</span>
      <span class="text-[13px] font-semibold tabular-nums" style="color:var(--ink)">${value}</span>
    </div>
    <div class="viz-bar-track"><div class="viz-bar-fill" style="width:${pct}%;background:${color}"></div></div>`;
  return el;
}

function renderDashboard() {
  const d = dashData;
  if (!d) return;   // ยังไม่มีข้อมูล — การ์ดแสดง "—" ไว้
  if (!dashStaggerDone && !ftReducedMotion()) {
    dashStaggerDone = true;
    ['dashKpiGrid', 'dashSlaGrid'].forEach((gid) => {
      const g = $(gid);
      if (!g || !g.classList) return;
      g.classList.add('ft-stagger-in');
      setTimeout(() => g.classList.remove('ft-stagger-in'), 450);
    });
  }
  const k = d.kpi || {};
  const n = Number(k.total) || 0;
  const num = (v) => Number(v) || 0;
  const pct = (v) => n ? Math.round(v / n * 100) : 0;

  $('kpiTotal').innerText = n;
  $('kpiOpen').innerText = num(k.open);
  $('kpiProg').innerText = num(k.prog);
  $('kpiDone').innerText = num(k.done);
  $('kpiOpenPct').innerText = `Open · ${pct(num(k.open))}%`;
  $('kpiProgPct').innerText = `In Progress · ${pct(num(k.prog))}%`;
  $('kpiDonePct').innerText = `Closed · ${pct(num(k.done))}%`;
  // แถบสัดส่วนเทียบตั๋วทั้งหมด (ตัวเลข % อยู่ใต้แถบแล้ว แถบจึงเป็นภาพประกอบ ไม่ใช่ข้อมูลเพียงทางเดียว)
  $('kpiOpenBar').style.width = pct(num(k.open)) + '%';
  $('kpiProgBar').style.width = pct(num(k.prog)) + '%';
  $('kpiDoneBar').style.width = pct(num(k.done)) + '%';

  // ---- SLA ---- (เวลาเฉลี่ยเป็น ms · null = ยังไม่มีตั๋วให้เฉลี่ย)
  const ms = (v) => (v == null ? null : Number(v));
  $('slaAccept').innerText = fmtDur(ms(k.acceptAvgMs));
  $('slaClose').innerText  = fmtDur(ms(k.closeAvgMs));
  $('slaAcceptNote').innerText = num(k.acceptN) ? `จาก ${num(k.acceptN)} ตั๋ว` : 'ยังไม่มีตั๋วที่ถูกรับเรื่อง';
  $('slaCloseNote').innerText  = num(k.closeN)  ? `จาก ${num(k.closeN)} ตั๋ว`  : 'ยังไม่มีตั๋วที่ปิดงาน';

  const now = Date.now();
  // agingDays ตั้งค่าได้ที่หน้า Settings (ค่าเริ่มต้น 3 วัน) — server นับตามค่าที่ส่งไป
  $('slaAging').innerText = num(k.aging);
  $('slaAgingLabel').innerText = `ค้างเกิน ${agingDays} วัน (ยังไม่รับ)`;
  // มีงานค้างจริง = สถานะเตือน (ไอคอนส้ม + ข้อความ) · ไม่มี = เทากลางๆ ไม่ต้องดึงสายตา
  $('slaAgingIcon').classList.toggle('is-warn', num(k.aging) > 0);
  $('slaAgingNote').innerText = num(k.aging) > 0 ? 'ต้องเร่งจัดการ' : 'ไม่มีงานค้าง';

  // ---- หมวดหมู่ / พื้นที่ / เจ้าหน้าที่ ----
  // ชื่อใน DB อาจมี emoji/วงเล็บอังกฤษ -> ทำความสะอาดแล้วรวมยอดที่ซ้ำกัน
  const cats = mergeCounts(d.categories, r => cleanCategory(r.name || '') || 'ไม่ระบุ');
  const catMax = cats.length ? cats[0][1] : 0;
  const catBox = $('catBars'); catBox.innerHTML = '';
  if (!cats.length) catBox.innerHTML = `<div class="text-xs" style="color:var(--ink-muted)">ยังไม่มีข้อมูล</div>`;
  cats.forEach(([k, v]) => catBox.appendChild(barRow(k, v, catMax, cssVar('--st-prog'))));

  const provs = mergeCounts(d.provinces, r => normProv(r.province || r.office) || NO_PROV);
  // ถ้าจังหวัดที่ซูมอยู่ไม่มีในรายการแผนที่จริง ให้รีเซ็ตกลับภาพรวมกันค้าง
  if (mapSelectedProv && !PROVINCES.some(p => p.key === mapSelectedProv)) mapSelectedProv = null;
  renderProvPanel(provs, n, d.branches);

  const staff = mergeCounts(d.staff, r => r.name);
  const staffMax = staff.length ? staff[0][1] : 0;
  const staffBox = $('staffBars'); staffBox.innerHTML = '';
  if (!staff.length) {
    staffBox.innerHTML = `<div class="text-xs" style="color:var(--ink-muted)">ยังไม่มีตั๋วที่ถูกรับเรื่อง<br>กดปุ่ม “รับงาน” บนบอร์ดเพื่อเริ่ม</div>`;
  }
  staff.forEach(([k, v]) => staffBox.appendChild(barRow(k, v, staffMax, cssVar('--st-prog'))));

  // ---- ตั๋วค้างนาน ---- (server เรียงจากแจ้งนานสุดและตัดเหลือ 6 ใบมาให้แล้ว)
  const agingBody = $('agingBody');
  const oldest = (d.oldest || []).filter(t => parseT(t.createdAt));
  agingBody.innerHTML = oldest.length ? '' : `<tr><td colspan="4" class="py-3 text-xs" style="color:var(--ink-muted)"><span class="inline-flex items-center gap-1">${icon('circle-check', 'w-3.5 h-3.5')}ไม่มีตั๋วค้าง</span></td></tr>`;
  oldest.forEach(t => {
    const days = (now - parseT(t.createdAt)) / DAY_MS;
    const hot = days > agingDays;
    const tr = document.createElement('tr');
    tr.className = 'border-t';
    tr.style.borderColor = 'var(--grid)';
    tr.innerHTML = `
      <td class="py-2 pr-3 font-bold whitespace-nowrap" style="color:var(--ink)">${escapeHtml(t.code || ('TK-' + t.id))}</td>
      <td class="py-2 pr-3 sm:max-w-[22rem] truncate" style="color:var(--ink-2)">${escapeHtml(t.detail || '(ไม่มีรายละเอียด)')}</td>
      <td class="py-2 pr-3 text-xs whitespace-nowrap hidden sm:table-cell" style="color:var(--ink-muted)">${escapeHtml(normProv(t.province || t.office) || '-')}</td>
      <td class="py-2 pr-3 text-right whitespace-nowrap tabular-nums text-xs font-semibold"
          style="color:${hot ? 'var(--st-open)' : 'var(--ink-2)'}">${hot ? icon('flame', 'w-3.5 h-3.5 inline -mt-0.5 mr-0.5') : ''}${timeAgo(t.createdAt).replace('ที่แล้ว','').trim()}</td>`;
    agingBody.appendChild(tr);
  });

  renderTrend(d.trend);
  renderMap(new Map(provs), n);
}

// ---------- กราฟเส้น: ตั๋วเข้าใหม่ 30 วัน (ซีรีส์เดียว -> ไม่ต้องมี legend) ----------
// rows = ยอดแจ้งรายวันจาก server [{ d: 'YYYY-MM-DD', n }] (วันที่ไม่มีตั๋วไม่มีแถว = 0)
function renderTrend(rows) {
  const svg = $('trendChart');
  const days = 30;
  const perDay = new Map(mergeCounts(rows, r => r.d));
  const today = new Date(); today.setHours(23, 59, 59, 999);
  const buckets = [];
  for (let i = days - 1; i >= 0; i--) {
    const end = today.getTime() - i * DAY_MS;
    buckets.push({ end, n: perDay.get(dayKey(new Date(end))) || 0 });
  }
  // ขนาด viewBox ต้องใกล้เคียงความกว้างจริงของ SVG (อัตราส่วน ~1:1)
  // ไม่งั้น preserveAspectRatio จะย่อทั้งภาพ -> font-size 10 หน่วยเหลือ ~5px บนมือถือ
  const cw = Math.round(svg.getBoundingClientRect().width) || 640;
  const W = Math.max(320, Math.min(720, cw));
  const H = cw < 480 ? 190 : 170;                 // จอแคบเพิ่มความสูงชดเชยพื้นที่กราฟที่หายไป
  const L = cw < 480 ? 26 : 34, R = 8, T = 12, B = 26;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.style.height = H + 'px';
  const maxY = Math.max(1, ...buckets.map(b => b.n));
  const niceY = maxY <= 4 ? maxY : Math.ceil(maxY / 4) * 4;
  const px = (i) => L + i * (W - L - R) / (buckets.length - 1);
  const py = (v) => T + (1 - v / niceY) * (H - T - B);

  const grid = cssVar('--grid'), muted = cssVar('--ink-muted'), blue = cssVar('--st-prog');
  let g = '';
  // เส้นกริดแนวนอน + แกน Y (recessive)
  const steps = Math.min(4, niceY);
  for (let s = 0; s <= steps; s++) {
    const v = Math.round(niceY * s / steps), y = py(v);
    g += `<line x1="${L}" y1="${y}" x2="${W - R}" y2="${y}" stroke="${grid}" stroke-width="1"/>`;
    g += `<text x="${L - 6}" y="${y + 3.5}" text-anchor="end" font-size="10" fill="${muted}">${v}</text>`;
  }
  // แกน X: ป้ายทุก 7 วัน + วันสุดท้ายเฉพาะเมื่อห่างจาก tick ก่อนหน้าพอ (กันป้ายทับกัน)
  const ticks = [];
  for (let i = 0; i < buckets.length; i += 7) ticks.push(i);
  const lastI = buckets.length - 1;
  if (lastI - ticks[ticks.length - 1] >= 4) ticks.push(lastI);
  ticks.forEach(i => {
    const d = new Date(buckets[i].end);
    g += `<text x="${px(i)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="${muted}">${d.getDate()}/${d.getMonth() + 1}</text>`;
  });
  // พื้นที่ใต้เส้น + เส้น 2px
  const line = buckets.map((b, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)},${py(b.n).toFixed(1)}`).join(' ');
  const area = `${line} L${px(buckets.length - 1).toFixed(1)},${py(0)} L${px(0).toFixed(1)},${py(0)} Z`;
  g += `<path d="${area}" fill="${blue}" opacity="0.10"/>`;
  g += `<path d="${line}" fill="none" stroke="${blue}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  // จุดเฉพาะวันที่มีตั๋ว (ไม่ยัดตัวเลขทุกจุด)
  buckets.forEach((b, i) => { if (b.n > 0) g += `<circle cx="${px(i).toFixed(1)}" cy="${py(b.n).toFixed(1)}" r="3" fill="${blue}" stroke="#fff" stroke-width="1.5"/>`; });
  // แถบรับเมาส์ (hit target กว้างกว่าจุด)
  buckets.forEach((b, i) => {
    const w = (W - L - R) / buckets.length;
    g += `<rect x="${(px(i) - w / 2).toFixed(1)}" y="${T}" width="${w.toFixed(1)}" height="${H - T - B}" fill="transparent" data-i="${i}" class="trend-hit"/>`;
  });
  svg.innerHTML = g;

  const tip = $('trendTip');
  svg.querySelectorAll('.trend-hit').forEach(r => {
    const show = () => {
      const i = +r.dataset.i, b = buckets[i], d = new Date(b.end);
      tip.innerHTML = `${d.getDate()}/${d.getMonth() + 1} · <b>${b.n}</b> ตั๋ว`;
      tip.classList.remove('hidden');
      const box = svg.getBoundingClientRect();
      // clamp: tip ใช้ translate(-50%) ถ้าจุดอยู่ริมสุดป้ายจะล้นออกนอกการ์ด
      const x = box.width * (px(i) / W);
      tip.style.left = Math.max(46, Math.min(box.width - 46, x)) + 'px';
      tip.style.top  = (box.height * (py(b.n) / H)) + 'px';
    };
    r.addEventListener('mouseenter', show);
    r.addEventListener('mouseleave', () => tip.classList.add('hidden'));
    // จอสัมผัสไม่มี hover — ต้องแตะแล้วโชว์ แล้วซ่อนเองใน 2.5 วิ
    r.addEventListener('click', () => { show(); scheduleTipHide(tip); });
  });
}

// ซ่อน tooltip อัตโนมัติหลังแตะบนจอสัมผัส (ไม่มี mouseleave ให้พึ่ง)
let tipHideTimer = null;
function scheduleTipHide(tip) {
  clearTimeout(tipHideTimer);
  tipHideTimer = setTimeout(() => tip.classList.add('hidden'), 2500);
}

// ---------- แผนที่: choropleth 7 จังหวัด + เส้นแบ่ง 77 อำเภอ + ซูมดูรายสาขา ----------
// parse viewBox 'x y w h' เป็นอาร์เรย์ตัวเลขสำหรับคำนวณแอนิเมชันซูม
function parseMapVb(str) {
  return String(str || MAP_VIEWBOX).trim().split(/\s+/).map(Number);
}

// เลื่อน viewBox ของแผนที่อย่างนุ่มนวล (ปิดแอนิเมชันอัตโนมัติถ้าผู้ใช้เปิด Reduce Motion)
function animateMapViewBox(svg, targetStr) {
  const target = parseMapVb(targetStr);
  if (mapAnimFrame) { cancelAnimationFrame(mapAnimFrame); mapAnimFrame = null; }
  const reduceMotion = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const unchanged = mapCurVb && mapCurVb.every((v, i) => Math.abs(v - target[i]) < 0.05);
  if (!mapCurVb || reduceMotion || unchanged) {
    mapCurVb = target;
    svg.setAttribute('viewBox', target.map(v => v.toFixed(1)).join(' '));
    return;
  }
  const from = mapCurVb.slice();
  const t0 = performance.now();
  const dur = 260;
  const step = () => {
    const t = Math.min(1, Math.max(0, (performance.now() - t0) / dur));
    const ease = 1 - Math.pow(1 - t, 3);
    mapCurVb = from.map((a, i) => a + (target[i] - a) * ease);
    svg.setAttribute('viewBox', mapCurVb.map(v => v.toFixed(1)).join(' '));
    if (t < 1) mapAnimFrame = requestAnimationFrame(step);
    else { mapAnimFrame = null; mapCurVb = target; }
  };
  mapAnimFrame = requestAnimationFrame(step);
}

// ไฮไลต์เชื่อมระหว่างแผนที่กับการ์ดจัดอันดับพื้นที่ด้านขวา
function highlightMapProv(provKey) {
  const svg = $('provMap');
  if (svg) {
    svg.querySelectorAll('.map-region').forEach(el => el.classList.toggle('is-hl', !!provKey && el.dataset.prov === provKey));
    svg.querySelectorAll('.map-prov-border').forEach(el => el.classList.toggle('is-hl', !!provKey && el.dataset.prov === provKey));
  }
  const box = $('provBars');
  if (box) {
    box.querySelectorAll('.prov-bar-row').forEach(el => el.classList.toggle('is-hl', !!provKey && el.dataset.prov === provKey));
  }
}

// สลับซูมเข้าจังหวัดที่เลือก (หรือส่ง null เพื่อกลับภาพรวม 7 จังหวัด)
function selectMapProv(provKey) {
  const next = provKey && PROVINCES.some(p => p.key === provKey) ? provKey : null;
  mapSelectedProv = mapSelectedProv === next ? null : next;
  const tip = $('mapTip');
  if (tip) tip.classList.add('hidden');
  renderDashboard();
}

// ข้ามจากแผนที่แดชบอร์ดไปยังบอร์ด Kanban พร้อมกรองเฉพาะจังหวัดที่เลือก
function jumpToBoardProvince(provKey) {
  boardProv = provKey || 'all';
  switchView('board');
  applyBoardFilter();
}

// วาดการ์ดจัดอันดับพื้นที่ด้านขวา (ภาพรวม = จัดอันดับ 7 จังหวัด · ซูม = แยกตามสาขาในจังหวัดนั้น)
function renderProvPanel(provs, total, branchRows) {
  const titleEl = $('provCardTitle'), subEl = $('provCardSub'), box = $('provBars'), foot = $('provCardFoot');
  if (!box) return;
  box.innerHTML = '';

  if (!mapSelectedProv) {
    if (titleEl) titleEl.innerText = 'จัดอันดับพื้นที่';
    if (subEl) subEl.innerText = 'ตามจำนวนตั๋วสะสม · คลิกจังหวัดเพื่อซูม';
    if (!provs.length) {
      box.innerHTML = `<div class="text-xs" style="color:var(--ink-muted)">ยังไม่มีข้อมูล</div>`;
    } else {
      const provMax = provs[0][1];
      provs.forEach(([k, v]) => {
        const isMappable = PROVINCES.some(p => p.key === k);
        const row = barRow(k, v, provMax, cssVar('--st-prog'));
        if (isMappable) {
          row.classList.add('prov-bar-row');
          row.dataset.prov = k;
          row.tabIndex = 0;
          row.setAttribute('role', 'button');
          row.setAttribute('aria-label', `ซูมดูอำเภอและสาขาในจังหวัด${k} (${v} ตั๋ว)`);
          row.addEventListener('mouseenter', () => highlightMapProv(k));
          row.addEventListener('mouseleave', () => highlightMapProv(null));
          row.addEventListener('click', () => selectMapProv(k));
          row.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectMapProv(k); }
          });
        }
        box.appendChild(row);
      });
    }
    if (foot) { foot.classList.add('hidden'); foot.innerHTML = ''; }
    return;
  }

  const provCount = (provs.find(([k]) => k === mapSelectedProv) || [null, 0])[1];
  const pct = total ? Math.round(provCount / total * 100) : 0;
  if (titleEl) titleEl.innerText = 'สาขาใน จ.' + mapSelectedProv;
  if (subEl) subEl.innerText = `ยอดตั๋วแยกตามสำนักงาน/สาขา (รวม ${provCount} ตั๋ว · ${pct}%)`;

  if (Array.isArray(branchRows)) {
    const inProv = branchRows.filter(r => normProv(r.province || r.office) === mapSelectedProv);
    const branches = mergeCounts(inProv, r => ftShortOrg(r.branch || r.office) || 'ไม่ระบุสาขา');
    if (!branches.length) {
      box.innerHTML = `<div class="rounded-xl border border-dashed p-4 text-center text-xs" style="border-color:var(--line-strong);color:var(--ink-muted)">ยังไม่มีตั๋วในจังหวัด${escapeHtml(mapSelectedProv)}</div>`;
    } else {
      const bMax = branches[0][1];
      branches.forEach(([label, count]) => box.appendChild(barRow(label, count, bMax, cssVar('--st-prog'))));
    }
  } else {
    box.innerHTML = `<div class="rounded-xl bg-slate-50 border p-3.5 text-xs leading-relaxed" style="border-color:var(--line);color:var(--ink-muted)">ยอดรวมจังหวัด${escapeHtml(mapSelectedProv)} <b>${provCount}</b> ตั๋ว · กำลังรองรับข้อมูลแยกสาขาจากเซิร์ฟเวอร์</div>`;
  }

  if (foot) {
    foot.classList.remove('hidden');
    foot.innerHTML = `
      <button type="button" id="provBoardBtn"
              class="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-50 hover:bg-brand-100 text-brand-700 font-semibold text-xs py-2.5 px-3 min-h-[40px] transition-colors">
        <span>ดูตั๋วของ จ.${escapeHtml(mapSelectedProv)} ในตารางงาน</span>${icon('arrow-right', 'w-3.5 h-3.5')}
      </button>`;
    $('provBoardBtn')?.addEventListener('click', () => jumpToBoardProvince(mapSelectedProv));
  }
}

// provCounts = Map(จังหวัด -> ยอด) ชุดเดียวกับอันดับพื้นที่ · total = ตั๋วทั้งหมด (ใช้คิด %)
function renderMap(provCounts, total) {
  const svg = $('provMap');
  if (!svg) return;
  const counts = new Map(PROVINCES.map(p => [p.key, provCounts.get(p.key) || 0]));
  const max = Math.max(0, ...counts.values());

  // bucket -> ramp เฉดเดียว (เข้ม = เยอะ) · 0 ตั๋ว = สีพื้น ไม่ใช่เฉดอ่อนสุด
  // จะได้แยกออกว่า "ไม่มีตั๋ว" ต่างจาก "มีน้อย"
  const bucketOf = (v) => {
    if (v <= 0) return -1;
    if (max <= 1) return SEQ.length - 1;
    return Math.min(SEQ.length - 1, Math.floor((v - 1) / max * SEQ.length));
  };
  const fillOf = (v) => { const b = bucketOf(v); return b < 0 ? cssVar('--seq-0') : cssVar(SEQ[b]); };
  const isDark = (v) => bucketOf(v) >= 2;
  // สีตัวอักษรเลือกจาก contrast ที่คำนวณจริง: bucket 0-1 ใช้ ink เข้ม · bucket 2-3 ใช้ขาว
  const inkOf = (v) => (isDark(v) ? '#ffffff' : cssVar('--ink'));

  const selProv = mapSelectedProv ? PROVINCES.find(p => p.key === mapSelectedProv) : null;
  const targetVb = selProv ? selProv.vb : MAP_VIEWBOX;
  const districtsInSel = selProv ? DISTRICTS.filter(d => d.prov === selProv.key) : [];

  // อัปเดตปุ่มควบคุมชั้นข้อมูล, แถบ breadcrumb และคำอธิบายบนการ์ดแผนที่
  const distBtn = $('mapDistrictToggle');
  if (distBtn) {
    const pressed = !!selProv || mapShowDistricts;
    distBtn.setAttribute('aria-pressed', String(pressed));
    distBtn.disabled = !!selProv;
    distBtn.title = selProv ? 'แสดงเส้นแบ่งอำเภออัตโนมัติขณะซูมเข้าจังหวัด' : 'เปิดหรือปิดเส้นแบ่งอำเภอ';
    distBtn.className = 'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 min-h-[36px] text-xs font-medium transition-colors ' +
      (selProv
        ? 'bg-slate-100 border-slate-200 text-slate-500 cursor-default'
        : mapShowDistricts
          ? 'bg-brand-50 border-brand-200 text-brand-700 hover:bg-brand-100'
          : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50');
  }
  $('mapZoomReset')?.classList.toggle('hidden', !selProv);

  const subEl = $('mapSub');
  if (subEl) {
    subEl.innerText = selProv
      ? `จ.${selProv.key} · แสดงครบ ${districtsInSel.length} อำเภอจริง — แตะอำเภอเพื่อดูชื่อ`
      : 'สีเข้ม = ตั๋วเยอะ · คลิกจังหวัดเพื่อซูมดูอำเภอและรายสาขา';
  }

  const crumb = $('mapBreadcrumb');
  if (crumb) {
    if (selProv) {
      const sv = counts.get(selProv.key) || 0;
      const pct = total ? Math.round(sv / total * 100) : 0;
      crumb.classList.remove('hidden');
      crumb.innerHTML = `
        <div class="flex flex-wrap items-center gap-1 min-w-0">
          <button type="button" id="mapCrumbRoot" class="font-medium text-brand-700 hover:underline inline-flex items-center gap-1">
            ภาพรวม 7 จังหวัด
          </button>
          <span style="color:var(--ink-faint)">${icon('chevron-right', 'w-3.5 h-3.5')}</span>
          <span class="font-semibold" style="color:var(--ink)">จ.${escapeHtml(selProv.key)}</span>
          <span style="color:var(--ink-muted)">· <b>${sv}</b> ตั๋ว (${pct}%)</span>
        </div>
        <button type="button" id="mapCrumbBoard" class="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline shrink-0">
          ดูตั๋วในตารางงาน${icon('arrow-right', 'w-3.5 h-3.5')}
        </button>`;
      $('mapCrumbRoot')?.addEventListener('click', () => selectMapProv(null));
      $('mapCrumbBoard')?.addEventListener('click', () => jumpToBoardProvince(selProv.key));
    } else {
      crumb.classList.add('hidden');
      crumb.innerHTML = '';
    }
  }

  // ซ่อนเส้นอำเภอเฉพาะตอนอยู่ภาพรวม 7 จังหวัดและผู้ใช้กดปิดไว้
  svg.classList.toggle('map-hide-districts', !selProv && !mapShowDistricts);

  // เลเยอร์ 1: พื้นที่สีรายจังหวัด
  let provFillHtml = '';
  PROVINCES.forEach(p => {
    const v = counts.get(p.key), pct = total ? Math.round(v / total * 100) : 0;
    const isSel = selProv && selProv.key === p.key;
    const cls = 'map-region' + (selProv && !isSel ? ' is-dimmed' : '');
    const hint = isSel ? 'กดกลับภาพรวม 7 จังหวัด' : 'กดเพื่อซูมดูอำเภอและรายสาขา';
    provFillHtml += `<path class="${cls}" d="${p.d}" fill="${fillOf(v)}" data-prov="${p.key}" data-n="${v}" tabindex="0" role="button" aria-label="จังหวัด${p.key} ${v} ตั๋ว (${pct}%) · ${hint}"/>`;
  });

  // เลเยอร์ 2: เส้นแบ่ง 77 อำเภอจริงซ้อนด้านใน (ซูมเข้าจังหวัดแล้วชี้/แตะดูชื่ออำเภอได้)
  let distHtml = '';
  DISTRICTS.forEach(d => {
    const v = counts.get(d.prov) || 0;
    const inSel = selProv && selProv.key === d.prov;
    const dimmed = selProv && !inSel;
    const cls = 'map-district' + (isDark(v) ? ' is-dark' : '') + (dimmed ? ' is-dimmed' : '') + (inSel ? ' is-zoom-hit' : '');
    const attr = inSel
      ? ` tabindex="0" role="button" aria-label="อำเภอ${d.name} จังหวัด${d.prov}" data-dist="${d.name}"`
      : '';
    distHtml += `<path class="${cls}" d="${d.d}" data-prov="${d.prov}"${attr}/>`;
  });

  // เลเยอร์ 3: เส้นขอบจังหวัด (วางทับเส้นอำเภอให้เห็นขอบเขตจังหวัดชัดเจนไม่ปนกัน)
  // จังหวัดที่ถูกเลือกวาดเส้นขอบสีน้ำเงินทีหลังสุดไม่ให้ขอบขาวของจังหวัดข้างเคียงบัง
  const orderedProvs = selProv
    ? PROVINCES.filter(p => p.key !== selProv.key).concat([selProv])
    : PROVINCES;
  let casingHtml = '', borderHtml = '';
  orderedProvs.forEach(p => {
    const isSel = selProv && selProv.key === p.key;
    const dim = selProv && !isSel ? ' is-dimmed' : '';
    casingHtml += `<path class="map-prov-casing${dim}" d="${p.d}"/>`;
    borderHtml += `<path class="map-prov-border${dim}${isSel ? ' is-active' : ''}" d="${p.d}" data-prov="${p.key}"/>`;
  });

  // เลเยอร์ 4: ป้ายชื่อและตัวเลข (ใส่ขอบบางรอบตัวอักษรเพื่อให้อ่านชัดเมื่อพาดเส้นอำเภอ)
  let labelHtml = '';
  if (!selProv) {
    PROVINCES.forEach(p => {
      const v = counts.get(p.key), ink = inkOf(v);
      const halo = isDark(v) ? 'rgba(24,79,149,.88)' : 'rgba(255,255,255,.92)';
      labelHtml += `<g pointer-events="none">
        <text x="${p.cx}" y="${p.cy - 1.2}" text-anchor="middle" font-size="6.0" font-weight="600" fill="${ink}" stroke="${halo}" stroke-width="1.6" class="map-label-halo">${p.key}</text>
        <text x="${p.cx}" y="${p.cy + 6.4}" text-anchor="middle" font-size="8.0" font-weight="700" fill="${ink}" stroke="${halo}" stroke-width="1.6" class="map-label-halo">${v}</text>
      </g>`;
    });
  } else {
    // คำนวณขนาดตัวอักษรตามอัตราส่วนจริงของ viewBox ตอนซูม แล้วกันป้ายอำเภอเล็กที่ติดกันไม่ให้ซ้อนทับ
    const [, , vw, vh] = parseMapVb(targetVb);
    const rect = svg.getBoundingClientRect();
    const scalePx = rect.width > 0 && rect.height > 0 ? Math.min(rect.width / vw, rect.height / vh) : 4.2;
    const fontSize = Math.max(1.8, Math.min(4.8, 11.5 / scalePx));
    const haloW = (fontSize * 0.28).toFixed(2);
    const sv = counts.get(selProv.key) || 0;
    const ink = inkOf(sv);
    const halo = isDark(sv) ? 'rgba(24,79,149,.88)' : 'rgba(255,255,255,.92)';
    const placed = [];
    districtsInSel.forEach(d => {
      const boxW = d.name.length * fontSize * 0.56 + fontSize * 0.4;
      const boxH = fontSize * 1.25;
      const x0 = d.cx - boxW / 2, x1 = d.cx + boxW / 2;
      const y0 = d.cy - boxH / 2, y1 = d.cy + boxH / 2;
      const collides = placed.some(b => !(x1 < b.x0 || x0 > b.x1 || y1 < b.y0 || y0 > b.y1));
      if (collides) return;
      placed.push({ x0, x1, y0, y1 });
      labelHtml += `<text x="${d.cx}" y="${d.cy + fontSize * 0.35}" text-anchor="middle" font-size="${fontSize.toFixed(2)}" font-weight="600" fill="${ink}" stroke="${halo}" stroke-width="${haloW}" class="map-label-halo">${escapeHtml(d.name)}</text>`;
    });
  }

  svg.innerHTML = `<g id="mapProvFills">${provFillHtml}</g>` +
    `<g id="mapDistricts">${distHtml}</g>` +
    `<g id="mapProvCasings">${casingHtml}</g>` +
    `<g id="mapProvBorders">${borderHtml}</g>` +
    `<g id="mapLabels" pointer-events="none">${labelHtml}</g>`;
  animateMapViewBox(svg, targetVb);

  // legend: ช่วงสี 0..สูงสุด + ตัวอย่างเส้นขอบจังหวัด/เส้นแบ่งอำเภอ
  $('mapLegend').innerHTML = `<span>0</span>` +
    `<span style="width:16px;height:10px;border-radius:2px;background:${cssVar('--seq-0')};display:inline-block;border:1px solid var(--grid)"></span>` +
    SEQ.map(s => `<span style="width:16px;height:10px;border-radius:2px;background:${cssVar(s)};display:inline-block"></span>`).join('') +
    `<span>มาก (สูงสุด ${max})</span>` +
    `<span class="inline-flex items-center gap-1 ml-2 pl-2 border-l" style="border-color:var(--line)">` +
      `<span style="width:14px;height:0;border-top:2.5px solid #475569;display:inline-block"></span>จังหวัด` +
    `</span>` +
    `<span class="inline-flex items-center gap-1 ml-1">` +
      `<span style="width:14px;height:0;border-top:1px solid #94a3b8;display:inline-block"></span>อำเภอ` +
    `</span>`;

  const attrEl = $('mapAttribution');
  if (attrEl && typeof MAP_ATTRIBUTION !== 'undefined' && MAP_ATTRIBUTION) {
    attrEl.textContent = MAP_ATTRIBUTION.label;
    attrEl.href = MAP_ATTRIBUTION.url;
  }

  const tip = $('mapTip');
  const showTip = (html, el, clientX, clientY) => {
    tip.innerHTML = html;
    tip.classList.remove('hidden');
    const stage = svg.parentElement.getBoundingClientRect();
    let cx = clientX, cy = clientY;
    if (cx == null || cy == null) {
      const b = el.getBoundingClientRect();
      cx = b.left + b.width / 2;
      cy = b.top + b.height * 0.35;
    }
    tip.style.left = Math.max(70, Math.min(stage.width - 70, cx - stage.left)) + 'px';
    tip.style.top = Math.max(28, cy - stage.top) + 'px';
  };

  svg.querySelectorAll('.map-region').forEach(el => {
    const prov = el.dataset.prov, n = +el.dataset.n;
    const pct = total ? Math.round(n / total * 100) : 0;
    const msg = `จ.${escapeHtml(prov)} · <b>${n}</b> ตั๋ว (${pct}%) · ${selProv && selProv.key === prov ? 'คลิกกลับภาพรวม' : 'คลิกเพื่อซูม'}`;
    el.addEventListener('mouseenter', () => highlightMapProv(prov));
    el.addEventListener('mousemove', (e) => { highlightMapProv(prov); showTip(msg, el, e.clientX, e.clientY); });
    el.addEventListener('mouseleave', () => { highlightMapProv(null); tip.classList.add('hidden'); });
    el.addEventListener('focus', () => { highlightMapProv(prov); showTip(msg, el); });
    el.addEventListener('blur', () => { highlightMapProv(null); tip.classList.add('hidden'); });
    el.addEventListener('click', () => selectMapProv(prov));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectMapProv(prov); }
    });
  });

  svg.querySelectorAll('.map-district.is-zoom-hit').forEach(el => {
    const dName = el.dataset.dist, prov = el.dataset.prov;
    const msg = `อ.${escapeHtml(dName)} · จ.${escapeHtml(prov)}`;
    el.addEventListener('mousemove', (e) => showTip(msg, el, e.clientX, e.clientY));
    el.addEventListener('mouseleave', () => tip.classList.add('hidden'));
    el.addEventListener('focus', () => showTip(msg, el));
    el.addEventListener('blur', () => tip.classList.add('hidden'));
    el.addEventListener('click', (e) => { showTip(msg, el, e.clientX, e.clientY); scheduleTipHide(tip); });
  });
}

/* =============================================================================
   Users — จัดการบัญชีผู้ใช้และบทบาท (แอดมิน / เจ้าหน้าที่ IT / ผู้ใช้งานทั่วไป)
   ============================================================================= */

function normalizeUser(u) {
  return {
    userId: u.userId || '',
    name: u.name || '(ไม่มีชื่อ)',
    position: u.position || '-',
    role: roleOf(u.role),
    office: u.office || '',
    branch: u.branch || '',
    department: u.department || '',
    province: u.province || '',
    reported: Number(u.reported) || 0,
    assigned: Number(u.assigned) || 0,
  };
}

const usersParams = (page) => ({
  q: userSearch.trim(), role: userRoleFilter === 'all' ? '' : userRoleFilter, page, pageSize: USERS_PAGE,
});

let usersSeq = 0;

// page ไม่ระบุ = หน้าปัจจุบัน (โหลดใหม่)
async function loadUsers(page) {
  const seq = ++usersSeq;
  const params = usersParams(page || usersPage);
  const table = $('usersBody').closest('table');
  if (!usersLoaded) $('usersBody').innerHTML = `<tr><td colspan="9" class="px-2">${ftSkeleton('row', 5)}</td></tr>`;
  else setBusy(table, true);
  if ((await liffReady) === false) return;   // ดูคอมเมนต์ที่ liffReady
  let res;
  try {
    res = await fetchPage('getUsers', params);
    if (seq !== usersSeq) return;
    usersViewerIsAdmin = true;   // getUsers เปิดเฉพาะแอดมิน (ACL ฝั่ง server) — ตอบสำเร็จ = คนดูเป็นแอดมิน
  } catch (e) {
    if (seq !== usersSeq) return;
    setBusy(table, false);
    // IT เปิดเมนูนี้ = ไม่มีสิทธิ์ (getUsers เฉพาะแอดมิน) — บอกตรงๆ ว่าหน้านี้ของแอดมิน
    showViewError('users', e, () => loadUsers(), { title: { forbidden: 'หน้านี้สำหรับแอดมินเท่านั้น' } });
    return;
  }
  clearViewError('users');
  users = (res.users || []).map(normalizeUser);
  usersTotal = Number(res.total) || 0;
  usersPage = Number(res.page) || 1;
  usersCounts = res.counts || usersCounts;
  usersLoaded = true;
  setBusy(table, false);
  renderUsers();
  // หน้าถัดไปรอไว้ — กด "ถัดไป" แล้วขึ้นทันที
  if (usersPage * USERS_PAGE < usersTotal) prefetchPage('getUsers', usersParams(usersPage + 1));
}

// สิทธิ์แก้บทบาท: แค่ซ่อน/แสดงปุ่ม — ด่านจริงคือ ACL ของ updateUserRole ฝั่ง backend (Admin เท่านั้น)
let usersViewerIsAdmin = false;
function canEditRoles() {
  return usersViewerIsAdmin;
}

function roleBadge(role) {
  const r = ROLES[role] || ROLES.staff;
  return `<span class="text-xs px-2 py-0.5 rounded-full whitespace-nowrap ${r.badge}">${r.label}</span>`;
}

function renderUsers() {
  // KPI = ยอดทั้งระบบจาก server (ไม่ใช่แค่หน้านี้)
  $('usrTotal').innerText = usersCounts.all;
  $('usrAdmin').innerText = usersCounts.admin;
  $('usrIt').innerText = usersCounts.it;
  $('usrStaff').innerText = usersCounts.staff;

  // role filter chips — กรองที่ DB แล้วกลับไปหน้า 1
  const chips = [['all','ทั้งหมด'], ['admin',ROLES.admin.label], ['it',ROLES.it.label], ['staff',ROLES.staff.label]];
  $('roleChips').innerHTML = chips.map(([k, label]) =>
    `<button data-role="${k}" class="px-2.5 py-1 rounded-full border transition-colors ${
      userRoleFilter === k ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
    }">${label}</button>`).join('');
  $('roleChips').querySelectorAll('button').forEach(b =>
    b.addEventListener('click', () => {
      if (userRoleFilter === b.dataset.role) return;
      userRoleFilter = b.dataset.role;
      renderUsers();   // ชิพที่เลือกเปลี่ยนสีทันที ไม่ต้องรอข้อมูล
      loadUsers(1);
    }));

  // server กรอง/เรียงมาให้แล้ว (แอดมิน -> IT -> ทั่วไป แล้วตามชื่อ)
  const list = users;

  const editable = canEditRoles();
  $('usersEditNote').classList.toggle('hidden', editable || !currentStaffId);

  const body = $('usersBody');
  body.innerHTML = '';
  $('usersEmpty').classList.toggle('hidden', list.length > 0);
  renderPager($('usersPager'), { page: usersPage, total: usersTotal, size: USERS_PAGE, onGo: (p) => loadUsers(p) });

  list.forEach(u => {
    const isMe = !!currentStaffId && u.userId === currentStaffId;
    const tr = document.createElement('tr');
    tr.className = 'border-t';
    tr.style.borderColor = 'var(--grid)';
    // จอเล็กซ่อนคอลัมน์ ตำแหน่ง/สังกัด/สถิติ (ดู admin.html) — ข้อมูลไม่หายไปไหน
    // แต่ย้ายมาต่อท้ายชื่อเป็นบรรทัดเล็กแทน จะได้ไม่ต้องเลื่อนตารางแนวนอนบนมือถือ
    tr.innerHTML = `
      <td class="py-2.5 pr-3">
        <div class="flex items-center gap-2.5">
          <span class="w-8 h-8 rounded-full bg-brand-600 text-white text-xs font-bold flex items-center justify-center shrink-0">${escapeHtml(u.name.trim().charAt(0) || '?')}</span>
          <div class="min-w-0">
            <div class="font-semibold truncate" style="color:var(--ink)">${escapeHtml(u.name)}${isMe ? ' <span class="text-[11px] font-normal text-brand-600">(คุณ)</span>' : ''}</div>
            <div class="text-[11px] truncate hidden lg:block" style="color:var(--ink-muted)">${escapeHtml(u.userId)}</div>
            <div class="text-[11px] truncate lg:hidden" style="color:var(--ink-muted)">${escapeHtml(u.position)}${u.office ? ' · ' + escapeHtml(u.office) : ''}</div>
            <div class="text-[11px] truncate sm:hidden" style="color:var(--ink-muted)">แจ้งซ่อม ${u.reported} · รับผิดชอบ ${u.assigned}</div>
            <div class="lg:hidden mt-1">${roleBadge(u.role)}</div>
          </div>
        </div>
      </td>
      <td class="py-2.5 pr-3 text-xs hidden lg:table-cell" style="color:var(--ink-2)">${escapeHtml(u.position)}</td>
      <td class="py-2.5 pr-3 text-xs hidden lg:table-cell" style="color:var(--ink-2)">
        <div class="truncate max-w-[16rem]">${escapeHtml(u.office || '-')}</div>
        <div class="text-[11px] truncate max-w-[16rem]" style="color:var(--ink-muted)">${escapeHtml([ftShortOrg(u.branch), u.department].filter(Boolean).join(' · '))}</div>
      </td>
      <td class="py-2.5 pr-3 hidden lg:table-cell">${roleBadge(u.role)}</td>
      <td class="py-2.5 pr-3 text-right tabular-nums text-xs hidden sm:table-cell" style="color:var(--ink-2)">${u.reported}</td>
      <td class="py-2.5 pr-3 text-right tabular-nums text-xs hidden sm:table-cell" style="color:var(--ink-2)">${u.assigned}</td>
      <td class="py-2.5 pl-3 text-right">${
        editable
          ? `<select data-uid="${escapeHtml(u.userId)}" class="role-select w-full sm:w-auto border border-slate-300 rounded-lg px-2 py-1.5 sm:py-1 text-xs bg-white outline-none focus:ring-2 focus:ring-brand-500">
               ${Object.entries(ROLES).map(([k, r]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${r.label}</option>`).join('')}
             </select>`
          : `<span class="text-[11px]" style="color:var(--ink-muted)">—</span>`
      }</td>`;
    body.appendChild(tr);
  });

  body.querySelectorAll('.role-select').forEach(sel =>
    sel.addEventListener('change', () => changeRole(sel.dataset.uid, sel.value)));
}

async function changeRole(userId, newRole) {
  const u = users.find(x => x.userId === userId);
  if (!u || u.role === newRole) return;

  const isSelfDemote = userId === currentStaffId && newRole !== 'admin';
  const msg = isSelfDemote
    ? `กำลังลดสิทธิ์ "บัญชีของคุณเอง" เป็น ${ROLES[newRole].label} — จะแก้บทบาทใครไม่ได้อีกจนกว่าแอดมินคนอื่นจะคืนสิทธิ์ให้\n\nยืนยันหรือไม่?`
    : `เปลี่ยนบทบาทของ "${u.name}" เป็น ${ROLES[newRole].label}?`;
  if (!(await ftConfirm(msg, { title: 'เปลี่ยนบทบาท', confirmText: 'เปลี่ยนบทบาท', danger: isSelfDemote, icon: 'users' }))) { renderUsers(); return; }   // วาดใหม่ให้ select เด้งกลับค่าเดิม

  const prevRole = u.role;
  // optimistic — ยอด KPI ย้ายตามด้วย (แถวยังอยู่ที่เดิมจนกว่าจะโหลดหน้าใหม่ ผู้ใช้จะได้เห็นผลที่เพิ่งกด)
  const setRole = (from, to) => { u.role = to; usersCounts[from]--; usersCounts[to]++; };
  setRole(prevRole, newRole);
  renderUsers();

  try {
    const res = await callBackend('updateUserRole', { userId, role: newRole });
    if (!res || res.status !== 'success') throw new Error((res && res.message) || 'อัปเดตไม่สำเร็จ');
    clearPageCache();   // หน้าที่จำไว้มีบทบาท/ลำดับเก่า
    if (isSelfDemote) { usersViewerIsAdmin = false; renderUsers(); }   // ไม่ใช่แอดมินแล้ว ปิดการแก้ทันที
  } catch (e) {
    setRole(newRole, prevRole);   // revert
    renderUsers();
    ftToast('เปลี่ยนบทบาทไม่สำเร็จ: ' + e.message, 'error');
  }
}

/* =============================================================================
   Repair History (ประวัติการแจ้งซ่อมและวิธีแก้ไข) — บันทึกอัตโนมัติตอนปิดงาน (ดู moveTicket)
   ============================================================================= */

function normalizeHistory(r) {
  // ตั๋วต้นฉบับอาจถูกลบถาวรไปแล้ว (Ticket_ID = NULL) -> ห้ามประกอบเป็น "TK-0" หรือ "TK-null"
  const hasTicket = r.ticketId != null && r.ticketId !== '' && Number(r.ticketId) > 0;
  const code = r.ticketCode ? String(r.ticketCode).trim() : (hasTicket ? ('TK-' + r.ticketId) : '');
  return {
    id: r.id,
    ticketId: hasTicket ? Number(r.ticketId) : null,
    ticketCode: code,
    category: cleanCategory(r.category || '') || 'ไม่ระบุ',
    detail: r.detail || '',
    resolution: r.resolution || '',
    pdfUrl: r.pdfUrl || '',
    author: r.author || 'ไม่ทราบผู้บันทึก',
    createdAt: r.createdAt || null,
  };
}

const historyParams = (page) => ({
  q: historySearch.trim(),
  categoryId: historyCatFilter === 'all' ? 0 : historyCatFilter === 'none' ? 'none' : Number(historyCatFilter),
  page, pageSize: HISTORY_PAGE,
  facets: !historyCats,   // ยอดต่อหมวดของชิพ ขอเฉพาะตอนยังไม่มี/ข้อมูลเปลี่ยน
});

let historySeq = 0;

// page ไม่ระบุ = หน้าปัจจุบัน (โหลดใหม่)
async function loadHistory(page) {
  const seq = ++historySeq;
  const params = historyParams(page || historyPage);
  if (!historyLoaded) $('historyList').innerHTML = ftSkeleton('card', 3);
  else setBusy($('historyList'), true);
  if ((await liffReady) === false) return;   // ดูคอมเมนต์ที่ liffReady
  let res;
  try {
    res = await fetchPage('getRepairHistory', params);
    if (seq !== historySeq) return;
  } catch (e) {
    if (seq !== historySeq) return;
    setBusy($('historyList'), false);
    showViewError('history', e, () => loadHistory());
    return;
  }
  clearViewError('history');
  historyRecords = (res.records || res.articles || []).map(normalizeHistory);
  historyTotal = Number(res.total) || 0;
  historyPage = Number(res.page) || 1;
  if (res.categories) {
    historyCats = res.categories.map(c => ({ id: c.id, name: cleanCategory(c.name || '') || 'ไม่ระบุ', n: Number(c.n) || 0 }));
  }
  historyLoaded = true;
  setBusy($('historyList'), false);
  renderHistory();
  if (historyPage * HISTORY_PAGE < historyTotal) prefetchPage('getRepairHistory', historyParams(historyPage + 1));
}

function renderHistory() {

  // ชิพหมวดหมู่ + ยอดของประวัติทั้งหมด (จาก server) — หมวดที่ไม่มี id = ไม่มีหมวด ('none')
  const cats = historyCats || [];
  const grand = cats.reduce((s, c) => s + c.n, 0);
  const chips = [['all', 'ทั้งหมด', grand], ...cats.map(c => [c.id == null ? 'none' : String(c.id), c.name, c.n])];
  $('historyCatChips').innerHTML = chips.map(([key, label, n]) => {
    const active = historyCatFilter === key;
    return `<button data-cat="${escapeHtml(key)}" class="px-2.5 py-1 rounded-full border transition-colors ${
      active ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
    }">${escapeHtml(label)} <span class="tabular-nums ${active ? 'opacity-90' : 'text-slate-500'}">${n}</span></button>`;
  }).join('');
  $('historyCatChips').querySelectorAll('button').forEach(b =>
    b.addEventListener('click', () => {
      if (historyCatFilter === b.dataset.cat) return;
      historyCatFilter = b.dataset.cat;
      renderHistory();   // ชิพที่เลือกเปลี่ยนสีทันที ไม่ต้องรอข้อมูล
      loadHistory(1);
    }));

  // server กรอง/เรียง (ใหม่สุดก่อน) มาให้แล้ว
  const list = historyRecords;
  const box = $('historyList');
  box.innerHTML = '';
  // แยก "ยังไม่มีประวัติเลย" ออกจาก "กรองแล้วไม่เจอ" — ไม่งั้นผู้ใช้นึกว่าข้อมูลหาย
  $('historyEmpty').classList.toggle('hidden', !(historyCats && grand === 0));
  $('historyNoMatch').classList.toggle('hidden', list.length > 0 || !(grand > 0));
  renderPager($('historyPager'), { page: historyPage, total: historyTotal, size: HISTORY_PAGE, onGo: (p) => loadHistory(p) });

  list.forEach(a => {
    const el = document.createElement('div');
    el.className = 'border rounded-xl p-4 transition-colors hover:bg-slate-50/60';
    el.style.borderColor = 'var(--grid)';
    // กรณีตั๋วต้นฉบับถูกลบถาวรแล้ว (Ticket_ID = NULL) ให้แสดงป้ายกำกับชัดเจนแทนเลข TK-0
    const ticketHeadHtml = a.ticketCode
      ? `<span class="font-bold text-sm" style="color:var(--ink)">${escapeHtml(a.ticketCode)}</span>`
      : `<span class="font-medium text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">ตั๋วต้นฉบับถูกลบแล้ว</span>`;
    el.innerHTML = `
      <div class="flex items-start justify-between gap-2 mb-1.5">
        <div class="flex items-center gap-2 flex-wrap">
          ${ticketHeadHtml}
          <span class="text-xs px-2 py-0.5 rounded-full ${catColor(a.category)}">${escapeHtml(a.category)}</span>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          ${a.pdfUrl ? `<button data-pdf="${a.id}" class="text-xs text-brand-600 hover:underline whitespace-nowrap inline-flex items-center gap-1">${icon('file-text', 'w-3.5 h-3.5')}เอกสารต้นฉบับ</button>` : ''}
          <button data-edit="${a.id}" class="text-xs text-slate-500 hover:text-brand-600 min-h-[32px] px-1.5" title="แก้ไข" aria-label="แก้ไข">${icon('pencil')}</button>
          <button data-del="${a.id}" class="text-xs text-slate-500 hover:text-red-600 min-h-[32px] px-1.5" title="ย้ายลงถังขยะ" aria-label="ย้ายลงถังขยะ">${icon('trash-2')}</button>
        </div>
      </div>
      ${a.detail ? `<div class="text-xs mb-1.5" style="color:var(--ink-muted)">อาการ: ${escapeHtml(a.detail)}</div>` : ''}
      <p class="text-sm leading-relaxed whitespace-pre-wrap" style="color:var(--ink-2)">${escapeHtml(a.resolution)}</p>
      <div class="text-xs mt-2" style="color:var(--ink-muted)">บันทึกโดย ${escapeHtml(a.author)} · ${timeAgo(a.createdAt)}</div>
    `;
    const pdfBtn = el.querySelector('[data-pdf]');
    if (pdfBtn) pdfBtn.addEventListener('click', () => openPdf({ code: a.ticketCode || ('RH-' + a.id), pdfUrl: a.pdfUrl }));
    const editBtn = el.querySelector('[data-edit]');
    if (editBtn) editBtn.addEventListener('click', () => openHistoryEdit(a));
    const delBtn = el.querySelector('[data-del]');
    if (delBtn) delBtn.addEventListener('click', () => deleteHistoryRecord(a));
    box.appendChild(el);
  });
}

// ---------- แก้ไขบันทึกประวัติการซ่อม ----------
function openHistoryEdit(record) {
  pendingHistoryEditId = record.id;
  const ticketLabel = record.ticketCode || 'ตั๋วต้นฉบับถูกลบแล้ว';
  $('historyEditTicketInfo').innerText = record.detail
    ? `${ticketLabel} — ${record.detail}`
    : ticketLabel;
  $('historyEditResolution').value = record.resolution;
  ftOpenOverlay($('historyEditModal'));
  $('historyEditResolution').focus();
}
function cancelHistoryEdit() {
  ftCloseOverlay($('historyEditModal'));
  pendingHistoryEditId = null;
}
async function saveHistoryEdit() {
  const historyId = pendingHistoryEditId;
  const text = $('historyEditResolution').value.trim();
  if (!historyId) return;
  if (!text) { ftToast('วิธีแก้ไขปัญหาห้ามว่าง', 'error'); return; }

  // optimistic update
  const a = historyRecords.find(x => x.id === historyId);
  const prevText = a ? a.resolution : '';
  if (a) a.resolution = text;
  cancelHistoryEdit();
  renderHistory();

  try {
    const res = await callBackend('updateRepairHistory', { historyId, resolutionText: text });
    if (!res || res.status !== 'success') throw new Error((res && res.message) || 'อัปเดตไม่สำเร็จ');
    clearPageCache();   // หน้าที่จำไว้ (และที่โหลดรอไว้) มีข้อความเก่า
  } catch (e) {
    if (a) a.resolution = prevText;  // revert
    renderHistory();
    ftToast('แก้ไขไม่สำเร็จ: ' + e.message, 'error');
  }
}

// ---------- ย้ายบันทึกประวัติการซ่อมลงถังขยะ (soft delete 30 วัน) ----------
async function deleteHistoryRecord(record) {
  const label = record.ticketCode || ('RH-' + record.id);
  if (!(await ftConfirm(
    'รายการนี้จะถูกย้ายลงถังขยะ (เก็บไว้ 30 วันก่อนลบถาวร) โดยตั๋วต้นฉบับจะไม่ถูกกระทบ และแอดมินสามารถกู้คืนได้จากเมนูถังขยะ',
    { title: `ย้ายประวัติ ${label} ลงถังขยะ?`, confirmText: 'ย้ายลงถังขยะ', danger: true, icon: 'trash-2' }
  ))) return;

  // optimistic remove
  const idx = historyRecords.findIndex(x => x.id === record.id);
  const removed = idx >= 0 ? historyRecords.splice(idx, 1)[0] : null;
  renderHistory();

  try {
    const res = await callBackend('deleteRepairHistory', { historyId: record.id });
    if (!res || res.status !== 'success') throw new Error((res && res.message) || 'ลบไม่สำเร็จ');
    clearPageCache();
    trashLoaded = false;
    ftToast(res.message || `ย้ายประวัติ ${label} ลงถังขยะแล้ว (เก็บไว้ 30 วัน)`, 'success');
    // โหลดหน้านี้ใหม่: เติมช่องที่ว่างด้วยรายการจากหน้าถัดไป + ยอดชิพ/จำนวนหน้าใหม่
    // (ลบใบสุดท้ายของหน้าสุดท้าย server จะส่งหน้าก่อนหน้ามาแทนเอง)
    historyCats = null;
    loadHistory();
  } catch (e) {
    if (removed && idx >= 0) historyRecords.splice(idx, 0, removed);  // revert
    renderHistory();
    ftToast('ลบไม่สำเร็จ: ' + e.message, 'error');
  }
}

/* =============================================================================
   ข้อมูลหลัก (Master Data) — พื้นที่ (EXCISE_OFFICE) · สาขา (BRANCH) · ส่วน (DEPARTMENT) · หมวดหมู่ (ISSUE_CATEGORY)
   โหลดไม่ได้ = หน้าสถานะ (showViewError) — ไม่มีรายการให้แก้จนกว่าจะโหลดสำเร็จ
   ไม่ทำ optimistic update — แก้นานๆ ครั้ง และ backend อาจปฏิเสธ (ชื่อซ้ำ/ยังถูกใช้อยู่)
   คำสั่งเขียนต้องแนบ apiVersion — backend ปฏิเสธหน้าเว็บรุ่นเก่าที่ใช้ "branch" ในความหมายพื้นที่
   ============================================================================= */
const MASTER_TYPES = {
  office:     { label: 'พื้นที่',       key: 'offices' },
  branch:   { label: 'สาขา',         key: 'branches' },
  department:  { label: 'ส่วน',         key: 'departments' },
  category: { label: 'หมวดหมู่ปัญหา', key: 'categories' },
};
const emptyMaster = () => ({ offices: [], branches: [], departments: [], categories: [] });
let masterData = emptyMaster();
let masterLoaded = false;
let masterTab = 'office';
let masterEditing = null;   // { type, id } — id = null คือเพิ่มใหม่

async function loadMaster() {
  if ((await liffReady) === false) return;
  if (!masterLoaded) $('masterList').innerHTML = ftSkeleton('row', 5);
  try {
    const res = await callBackend('getMasterData', { withUsage: true });
    if (!res || res.status !== 'success') throw new Error((res && res.message) || 'ไม่มีข้อมูลจาก backend');
    masterData = { offices: res.offices || [], branches: res.branches || [], departments: res.departments || [], categories: res.categories || [] };
    masterLoaded = true;
    clearViewError('master');
    renderMaster();
  } catch (e) {
    showViewError('master', e, loadMaster);
  }
}

// "ตั๋วแจ้งซ่อม 1 · สาขา 3" — ยอดรวมเดียวอ่านแล้วนึกว่าเป็นจำนวนตั๋ว
const usageText = (r) => (r.usedBy && r.usedBy.length)
  ? r.usedBy.map(u => u.label + ' ' + u.n).join(' · ')
  : (r.used ? 'ใช้อยู่ ' + r.used : 'ยังไม่ถูกใช้');

const officeName = (id) => (masterData.offices.find(a => a.id === id) || {}).name || '(ไม่พบพื้นที่ #' + id + ')';

function renderMaster() {
  document.querySelectorAll('.master-tab').forEach(b => {
    const on = b.dataset.tab === masterTab;
    b.className = 'master-tab px-3 py-1.5 rounded-full border transition-colors ' +
      (on ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50');
    b.innerText = MASTER_TYPES[b.dataset.tab].label + ' (' + masterData[MASTER_TYPES[b.dataset.tab].key].length + ')';
  });
  $('masterAddLabel').innerText = MASTER_TYPES[masterTab].label;
  // ไม่ใช่แอดมิน: ซ่อนปุ่มเพิ่ม/แก้/ลบ (เดิมกรอกฟอร์มจนเสร็จ กดบันทึกแล้วค่อยรู้ว่าไม่มีสิทธิ์)
  const canEdit = isAdminUser();
  $('masterAddBtn').classList.toggle('hidden', !canEdit);
  $('masterSub').innerText = canEdit
    ? 'ตัวเลือกในฟอร์มแจ้งซ่อม · ลบได้เฉพาะรายการที่ยังไม่มีตั๋วหรือผู้ใช้อ้างถึง'
    : 'ตัวเลือกในฟอร์มแจ้งซ่อม · ดูได้อย่างเดียว — เพิ่ม/แก้ไข/ลบ ได้เฉพาะแอดมิน';

  let rows = masterData[MASTER_TYPES[masterTab].key];
  // เรียงตามผังหน่วยงานเหมือน dropdown ในฟอร์มแจ้งซ่อม (ftSortOffices / ftSortBranches ใน common.js)
  // สาขา: จัดตามลำดับพื้นที่ก่อน แล้วชื่อในพื้นที่
  if (masterTab === 'office') rows = ftSortOffices(rows);
  if (masterTab === 'branch') {
    const order = new Map(ftSortOffices(masterData.offices).map((o, i) => [o.id, i]));
    rows = ftSortBranches(rows).sort((a, b) => (order.get(a.officeId) ?? 999) - (order.get(b.officeId) ?? 999));
  }

  $('masterEmpty').classList.toggle('hidden', rows.length > 0);
  const box = $('masterList');
  box.innerHTML = '';
  rows.forEach(r => {
    const sub = masterTab === 'office'
      ? [r.parentId ? 'สังกัด ' + officeName(r.parentId) : 'ระดับบนสุด', r.province ? 'จังหวัด' + r.province : ''].filter(Boolean).join(' · ')
      : masterTab === 'branch' ? (r.name === officeName(r.officeId) ? 'ตัวสำนักงาน (ไม่ใช่สาขา)' : '') : '';
    const el = document.createElement('div');
    el.className = 'flex items-center gap-3 py-2.5';
    el.innerHTML = `
      <span class="text-xs w-8 shrink-0 text-right tabular-nums" style="color:var(--ink-muted)">#${r.id}</span>
      <div class="min-w-0 flex-1">
        <div class="text-sm truncate" style="color:var(--ink)">${escapeHtml(r.name || '(ไม่มีชื่อ)')}</div>
        ${sub ? `<div class="text-xs truncate" style="color:var(--ink-muted)">${escapeHtml(sub)}</div>` : ''}
      </div>
      <span class="text-xs shrink-0 text-right max-w-[40%]" style="color:var(--ink-muted)">${escapeHtml(usageText(r))}</span>
      ${canEdit ? `
      <button data-act="edit" class="text-xs text-slate-500 hover:text-brand-600 min-h-[36px] px-1.5 shrink-0" title="แก้ไข" aria-label="แก้ไข ${escapeHtml(r.name || '')}">${icon('pencil')}</button>
      <button data-act="del" class="text-xs min-h-[36px] px-1.5 shrink-0 ${r.used ? 'opacity-30 cursor-not-allowed' : 'text-slate-500 hover:text-red-600'}"
              title="${r.used ? 'ลบไม่ได้ — ยังถูกใช้อยู่' : 'ลบ'}" aria-label="ลบ ${escapeHtml(r.name || '')}">${icon('trash-2')}</button>` : ''}`;
    if (canEdit) {
      el.querySelector('[data-act="edit"]').addEventListener('click', () => openMasterModal(masterTab, r));
      el.querySelector('[data-act="del"]').addEventListener('click', () => deleteMaster(masterTab, r));
    }
    box.appendChild(el);
  });
}

function openMasterModal(type, row) {
  masterEditing = { type, id: row ? row.id : null };
  const label = MASTER_TYPES[type].label;
  $('masterModalTitle').innerHTML = icon(row ? 'pencil' : 'plus', 'w-5 h-5 text-brand-600') + escapeHtml((row ? 'แก้ไข' : 'เพิ่ม') + label);
  $('masterModalSub').innerText = row && row.used
    ? `ถูกใช้อยู่ใน ${usageText(row)} — ชื่อที่แก้จะมีผลกับข้อมูลเดิมทั้งหมดด้วย`
    : 'จะแสดงเป็นตัวเลือกในฟอร์มแจ้งซ่อม';
  $('masterName').value = row ? row.name : '';
  $('masterProvinceRow').classList.toggle('hidden', type !== 'office');
  $('masterProvince').value = row && type === 'office' ? row.province : '';
  $('masterOfficeRow').classList.toggle('hidden', type !== 'branch');
  $('masterParentRow').classList.toggle('hidden', type !== 'office');
  masterNamePrefix = '';
  if (type === 'branch') {
    $('masterOffice').innerHTML = '<option value="">-- เลือกพื้นที่ --</option>' +
      ftSortOffices(masterData.offices).map(a => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join('');
    $('masterOffice').value = row ? String(row.officeId) : '';
  }
  if (type === 'office') {
    // รองรับ 2 ชั้น (ภาค -> พื้นที่): เลือกได้เฉพาะหน่วยงานระดับบนสุดที่ไม่ใช่ตัวเอง
    const roots = ftSortOffices(masterData.offices).filter(o => !o.parentId && (!row || o.id !== row.id));
    $('masterParent').innerHTML = '<option value="">— ไม่มี (ระดับบนสุด) —</option>' +
      roots.map(o => `<option value="${o.id}">${escapeHtml(o.name)}</option>`).join('');
    // พื้นที่ใหม่สังกัดภาค 9 เป็นค่าเริ่มต้น (มีระดับบนสุดตัวเดียว)
    $('masterParent').value = row ? (row.parentId ? String(row.parentId) : '') : (roots.length === 1 ? String(roots[0].id) : '');
  }
  updateMasterNameHint();
  $('masterFormError').classList.add('hidden');
  ftOpenOverlay($('masterModal'));
  (type === 'branch' && !row ? $('masterOffice') : $('masterName')).focus();
}

// สาขาเก็บชื่อเต็ม — เลือกพื้นที่แล้วเติม "ชื่อพื้นที่ " ให้ (เฉพาะตอนช่องชื่อว่าง หรือยังเป็นคำนำหน้าที่เราเติมไว้)
let masterNamePrefix = '';
function updateMasterNameHint() {
  const hint = $('masterNameHint');
  const type = masterEditing && masterEditing.type;
  if (type === 'branch') {
    const office = masterData.offices.find(o => String(o.id) === $('masterOffice').value);
    hint.innerText = office
      ? `ต้องขึ้นต้นด้วย "${office.name}" — ใช้ชื่อนี้เฉยๆ = ตัวสำนักงานพื้นที่ · เติม " สาขา..." = สาขา`
      : 'เลือกพื้นที่ก่อน ระบบจะเติมคำนำหน้าชื่อให้';
    hint.classList.remove('hidden');
  } else if (type === 'office') {
    hint.innerText = 'เปลี่ยนชื่อพื้นที่ — ชื่อสาขาในพื้นที่นี้จะเปลี่ยนคำนำหน้าตามให้อัตโนมัติ';
    hint.classList.toggle('hidden', !masterEditing.id);
  } else {
    hint.classList.add('hidden');
  }
}
$('masterOffice').addEventListener('change', () => {
  const office = masterData.offices.find(o => String(o.id) === $('masterOffice').value);
  const cur = $('masterName').value.trim();
  if (office && (!cur || cur === masterNamePrefix.trim())) {
    masterNamePrefix = office.name + ' ';
    $('masterName').value = masterNamePrefix;
    $('masterName').focus();
  }
  updateMasterNameHint();
});

function closeMasterModal() {
  ftCloseOverlay($('masterModal'));
  masterEditing = null;
}

async function saveMaster() {
  if (!masterEditing || $('masterSaveBtn').disabled) return;   // กด Enter ซ้ำระหว่างรอ = เพิ่มซ้ำ
  const { type, id } = masterEditing;
  const item = { name: $('masterName').value.trim() };
  if (type === 'office') {
    item.province = $('masterProvince').value.trim();
    item.parentId = parseInt($('masterParent').value, 10) || null;
  }
  if (type === 'branch') item.officeId = parseInt($('masterOffice').value, 10) || null;

  const showErr = (msg) => { $('masterFormError').innerText = msg; $('masterFormError').classList.remove('hidden'); };
  if (!item.name) return showErr('กรุณากรอกชื่อ');
  if (type === 'branch' && !item.officeId) return showErr('กรุณาเลือกพื้นที่');
  if (type === 'branch') {
    // ตรวจซ้ำกับ backend เพื่อบอกเร็ว ไม่ต้องรอรอบ GAS (ด่านจริงอยู่ที่ backend)
    const office = masterData.offices.find(o => o.id === item.officeId);
    if (office && item.name !== office.name && !item.name.startsWith(office.name + ' ')) {
      return showErr(`ชื่อต้องขึ้นต้นด้วย "${office.name}"`);
    }
  }

  const btn = $('masterSaveBtn');
  btn.disabled = true;
  btn.innerText = 'กำลังบันทึก...';
  try {
    const res = await callBackend(id ? 'updateMasterItem' : 'addMasterItem', { apiVersion: FT_API_VERSION, type, id, item });
    if (!res || res.status !== 'success') throw new Error((res && res.message) || 'บันทึกไม่สำเร็จ');
    closeMasterModal();
    ftToast(res.message || 'บันทึกแล้ว', 'success');
    await loadMaster();
  } catch (e) {
    showErr(e.message);
    if (isAuthError(e)) setAuthExpired(true);
  } finally {
    btn.disabled = false;
    btn.innerText = 'บันทึก';
  }
}

async function deleteMaster(type, row) {
  const label = MASTER_TYPES[type].label;
  if (row.used) {
    ftAlert(`ยังถูกใช้อยู่ใน ${usageText(row)}\n\nข้อมูลเดิม (ตั๋ว/ผู้ใช้) ต้องยังแสดงชื่อได้ถูกต้อง แก้ชื่อแทนได้`, { title: `ลบ${label} "${row.name}" ไม่ได้`, icon: 'lock' });
    return;
  }
  if (!(await ftConfirm('จะหายจากตัวเลือกในฟอร์มแจ้งซ่อมทันที', { title: `ลบ${label} "${row.name}"?`, confirmText: 'ลบ', danger: true, icon: 'trash-2' }))) return;
  try {
    const res = await callBackend('deleteMasterItem', { apiVersion: FT_API_VERSION, type, id: row.id });
    if (!res || res.status !== 'success') throw new Error((res && res.message) || 'ลบไม่สำเร็จ');
    ftToast(res.message || 'ลบแล้ว', 'success');
    await loadMaster();
  } catch (e) {
    ftToast(e.message, 'error');
    if (isAuthError(e)) setAuthExpired(true);
  }
}

/* =============================================================================
   Trash (ถังขยะเก็บไว้ 30 วัน · Admin เท่านั้น)
   - getTrash / restoreTrashItem ทำงานผ่าน Worker หรือ GAS ตามปกติ
   - permanentDeleteTrashItem / purgeExpiredTrash / purgeAllTickets อยู่ใน FT_GAS_ONLY
     เพราะต้องลบไฟล์แนบบน Supabase Storage และ Google Drive -> ต้องส่ง LINE ID Token สด
   ============================================================================= */

// ตัวช่วยเรียกคำสั่งผู้ดูแลระบบที่บังคับรันบน GAS พร้อม LINE ID Token สด (ไม่ใช้บัตรผ่าน ft1.)
async function callGasAdminAction(action, data) {
  const res = await ftCallBackend(action, data, null, { forceLineToken: true, noRelogin: true });
  if (!res || res.status !== 'success') throw new Error((res && res.message) || 'ดำเนินการไม่สำเร็จ');
  return res;
}

// แปลงข้อผิดพลาดจากคำสั่ง GAS-only ให้เข้าใจง่าย โดยเฉพาะกรณี LINE Token หมดอายุระหว่างถือบัตรผ่าน 8 ชม.
function gasActionErrorMsg(e, fallback) {
  if (isAuthError(e) || ftErrorKind(e) === 'nologin') {
    setAuthExpired(true);
    return 'คำสั่งนี้ต้องใช้เซสชัน LINE ที่ยังไม่หมดอายุ — กรุณากด "เข้าสู่ระบบใหม่" ที่แถบแจ้งเตือนด้านบน แล้วลองอีกครั้ง';
  }
  return (e && e.message) || fallback || 'ดำเนินการไม่สำเร็จ';
}

const trashParams = (page) => ({
  type: trashType,
  q: trashSearch.trim(),
  page,
  pageSize: TRASH_PAGE,
});

// โหลดรายการในถังขยะทีละหน้า (page ไม่ระบุ = หน้าปัจจุบัน)
async function loadTrash(page) {
  if (roleKnownNotAdmin()) return;
  const seq = ++trashSeq;
  const params = trashParams(page || trashPage);
  if (!trashLoaded) $('trashList').innerHTML = ftSkeleton('card', 3);
  else setBusy($('trashList'), true);
  if ((await liffReady) === false) return;
  let res;
  try {
    res = await fetchPage('getTrash', params);
    if (seq !== trashSeq) return;
  } catch (e) {
    if (seq !== trashSeq) return;
    setBusy($('trashList'), false);
    showViewError('trash', e, () => loadTrash(), { title: { forbidden: 'หน้านี้สำหรับแอดมินเท่านั้น' } });
    return;
  }
  clearViewError('trash');
  trashItems = res.items || [];
  trashTotal = Number(res.total) || 0;
  trashPage = Number(res.page) || 1;
  trashCounts = Object.assign({ tickets: 0, history: 0, expiredTickets: 0, expiredHistory: 0 }, res.counts || {});
  trashLoaded = true;
  setBusy($('trashList'), false);
  renderTrash();
  if (trashPage * TRASH_PAGE < trashTotal) prefetchPage('getTrash', trashParams(trashPage + 1));
}

function renderTrash() {
  const cT = Number(trashCounts.tickets) || 0;
  const cH = Number(trashCounts.history) || 0;
  const expT = Number(trashCounts.expiredTickets) || 0;
  const expH = Number(trashCounts.expiredHistory) || 0;
  const expTotal = expT + expH;
  const allTrashTotal = cT + cH + expTotal;

  // อัปเดตแท็บประเภท (รายการตั๋ว / ประวัติการซ่อม) และตัวเลขยอดคงเหลือ
  $('trashTicketCount').innerText = String(cT);
  $('trashHistoryCount').innerText = String(cH);
  [
    [$('trashTabTicket'), 'ticket'],
    [$('trashTabHistory'), 'history'],
  ].forEach(([btn, key]) => {
    if (!btn) return;
    const on = trashType === key;
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
    btn.className = 'px-3 py-1.5 min-h-[36px] rounded-lg text-xs inline-flex items-center gap-1.5 transition-colors ' +
      (on ? 'font-semibold bg-white text-slate-900 shadow-sm' : 'font-medium text-slate-600 hover:text-slate-900');
    const badge = btn.querySelector('span:last-child');
    if (badge) {
      badge.className = 'px-1.5 py-0.5 rounded-full text-[11px] tabular-nums ' +
        (on ? 'bg-brand-50 text-brand-700' : 'bg-slate-200/70 text-slate-600');
    }
  });

  // ปุ่มล้างรายการหมดอายุ (> 30 วัน) และปุ่มล้างถังขยะทั้งหมด
  const expBtn = $('trashPurgeExpiredBtn');
  const expBadge = $('trashExpiredBadge');
  const expNote = $('trashExpiredNote');
  const emptyBtn = $('trashEmptyBtn');
  if (expBadge) {
    expBadge.innerText = String(expTotal);
    expBadge.classList.toggle('hidden', expTotal === 0);
  }
  if (expBtn) expBtn.disabled = trashBusy || expTotal === 0;
  if (emptyBtn) emptyBtn.disabled = trashBusy || allTrashTotal === 0;
  if (expNote) {
    expNote.classList.toggle('hidden', expTotal === 0);
    if (expTotal > 0) {
      $('trashExpiredText').innerText =
        `มีรายการที่เลยกำหนด 30 วันรอการล้างถาวร ${expTotal} รายการ (ตั๋ว ${expT} · ประวัติ ${expH}) — รายการเหล่านี้ไม่สามารถกู้คืนได้แล้ว กด "ล้างรายการหมดอายุ" เพื่อลบข้อมูลและไฟล์แนบออกจากระบบ`;
    }
  }

  // แยกสถานะ "ถังขยะว่าง" ออกจาก "ค้นหาแล้วไม่พบ"
  const activeCount = trashType === 'ticket' ? cT : cH;
  const hasQuery = !!trashSearch.trim();
  $('trashEmpty').classList.toggle('hidden', !(trashItems.length === 0 && !hasQuery && activeCount === 0));
  $('trashNoMatch').classList.toggle('hidden', !(trashItems.length === 0 && (hasQuery || activeCount > 0)));
  renderPager($('trashPager'), { page: trashPage, total: trashTotal, size: TRASH_PAGE, onGo: (p) => loadTrash(p) });

  const box = $('trashList');
  box.innerHTML = '';
  trashItems.forEach(item => {
    const code = item.code || (trashType === 'ticket' ? 'TK-' + item.id : 'RH-' + item.id);
    const catName = cleanCategory(item.category || '');
    const daysLeft = Math.max(1, Number(item.daysLeft) || 1);
    const warnDays = daysLeft <= 5;
    const dayCls = warnDays ? 'bg-amber-100 text-amber-800 border-amber-200' : 'bg-slate-100 text-slate-600 border-slate-200/80';

    // เนื้อหาพรีวิวแยกตามประเภท (รายการตั๋ว vs ประวัติการซ่อม)
    let previewHtml = '';
    if (trashType === 'ticket') {
      const org = ftShortOrg(item.branch || item.office || '');
      const meta = [item.reporter ? 'ผู้แจ้ง: ' + item.reporter : '', org].filter(Boolean).join(' · ');
      previewHtml = `
        <p class="text-sm leading-relaxed break-words" style="color:var(--ink-2)">${escapeHtml(item.detail || '(ไม่มีรายละเอียด)')}</p>
        ${meta ? `<div class="text-xs mt-1.5" style="color:var(--ink-muted)">${escapeHtml(meta)}</div>` : ''}`;
    } else {
      previewHtml = `
        ${item.detail ? `<div class="text-xs mb-1" style="color:var(--ink-muted)">อาการ: ${escapeHtml(item.detail)}</div>` : ''}
        <p class="text-sm leading-relaxed whitespace-pre-wrap break-words" style="color:var(--ink-2)">${escapeHtml(item.resolution || '(ไม่มีวิธีแก้ไข)')}</p>
        ${item.author ? `<div class="text-xs mt-1.5" style="color:var(--ink-muted)">บันทึกโดย ${escapeHtml(item.author)}</div>` : ''}`;
    }

    const linkedTicketHtml = trashType === 'history'
      ? (item.ticketCode
          ? `<span class="text-xs font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">${escapeHtml(item.ticketCode)}</span>`
          : `<span class="text-xs font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-500">ตั๋วต้นฉบับถูกลบแล้ว</span>`)
      : '';

    const deletedInfo = [
      `ลบโดย ${item.deletedBy || 'ไม่ทราบ'}`,
      item.deletedAt ? ftDate(item.deletedAt) : '',
      item.expiresAt ? `ลบถาวร ${ftDate(item.expiresAt, false)}` : '',
    ].filter(Boolean).join(' · ');

    const el = document.createElement('div');
    el.className = 'border rounded-xl p-4 transition-colors hover:bg-slate-50/60';
    el.style.borderColor = 'var(--grid)';
    el.dataset.trashCard = trashType + '-' + item.id;
    el.innerHTML = `
      <div class="flex flex-wrap items-start justify-between gap-2.5 mb-2">
        <div class="flex items-center gap-2 flex-wrap min-w-0">
          <span class="font-bold text-sm" style="color:var(--ink)">${escapeHtml(code)}</span>
          ${linkedTicketHtml}
          ${catName ? `<span class="text-xs px-2 py-0.5 rounded-full ${catColor(catName)}">${escapeHtml(catName)}</span>` : ''}
          <span class="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full border ${dayCls}">
            ${icon('clock', 'w-3 h-3')}เหลือ ${daysLeft} วัน
          </span>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button data-trash-restore type="button"
                  class="ft-press px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold border border-brand-200 bg-brand-50/70 hover:bg-brand-100 text-brand-700 inline-flex items-center gap-1.5 transition-colors">
            ${icon('rotate-ccw', 'w-3.5 h-3.5')}กู้คืน
          </button>
          <button data-trash-perm type="button"
                  class="ft-press px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold border border-red-200 bg-white hover:bg-red-50 text-red-600 inline-flex items-center gap-1.5 transition-colors">
            ${icon('trash-2', 'w-3.5 h-3.5')}ลบถาวร
          </button>
        </div>
      </div>
      ${previewHtml}
      <div class="text-xs mt-2.5 pt-2 border-t" style="border-color:var(--grid);color:var(--ink-muted)">${escapeHtml(deletedInfo)}</div>
    `;
    el.querySelector('[data-trash-restore]').addEventListener('click', () => doRestoreTrash(item));
    el.querySelector('[data-trash-perm]').addEventListener('click', () => doPermanentDeleteTrash(item));
    box.appendChild(el);
  });
}

// กู้คืนรายการจากถังขยะกลับเข้าสู่ระบบปกติ
async function doRestoreTrash(item) {
  if (trashBusy) return;
  const code = item.code || (trashType === 'ticket' ? 'TK-' + item.id : 'RH-' + item.id);
  const msg = trashType === 'ticket'
    ? `กู้คืนงาน ${code} กลับเข้าสู่ตารางงานและแดชบอร์ด?`
    : `กู้คืนประวัติการซ่อม ${code} กลับเข้าสู่หน้าประวัติการแจ้งซ่อม?`;
  if (!(await ftConfirm(msg, { title: `กู้คืน ${code}?`, confirmText: 'กู้คืน', icon: 'rotate-ccw' }))) return;

  trashBusy = true;
  setBusy($('trashList'), true);
  try {
    const res = await callBackend('restoreTrashItem', { type: trashType, id: item.id });
    if (!res || res.status !== 'success') throw new Error((res && res.message) || 'กู้คืนไม่สำเร็จ');
    clearPageCache();
    clearViewCaches();
    trashLoaded = false;
    if (trashType === 'ticket') {
      boardLoaded = false; dashLoaded = false; usersLoaded = false;
    } else {
      historyLoaded = false; historyCats = null;
    }
    ftToast(res.message || `กู้คืน ${code} เรียบร้อยแล้ว`, 'success');
    const leaving = document.querySelector(`[data-trash-card="${trashType}-${item.id}"]`);
    if (leaving && !ftReducedMotion()) {
      leaving.classList.add('ft-card-leaving');
      await new Promise(r => setTimeout(r, 160));
    }
    await loadTrash();
  } catch (e) {
    if (isAuthError(e)) setAuthExpired(true);
    ftToast('กู้คืนไม่สำเร็จ: ' + ((e && e.message) || 'ไม่ทราบสาเหตุ'), 'error');
  } finally {
    trashBusy = false;
    setBusy($('trashList'), false);
    renderTrash();
  }
}

// ลบถาวรรายรายการ (FT_GAS_ONLY: ลบไฟล์แนบบน Storage และ Drive เฉพาะของรายการนี้ด้วย)
async function doPermanentDeleteTrash(item) {
  if (trashBusy) return;
  const code = item.code || (trashType === 'ticket' ? 'TK-' + item.id : 'RH-' + item.id);
  const msg = trashType === 'ticket'
    ? `ลบตั๋ว ${code} พร้อมไฟล์ PDF และรูปแนบใน Storage/Drive ออกจากระบบอย่างถาวร (ไม่สามารถกู้คืนได้อีก)\n\nหมายเหตุ: ประวัติการซ่อมที่เคยบันทึกไว้จะยังคงอยู่`
    : `ลบประวัติการซ่อม ${code} ออกจากระบบอย่างถาวร (ไม่สามารถกู้คืนได้อีก)`;
  if (!(await ftConfirm(msg, { title: `ลบถาวร ${code}?`, confirmText: 'ลบถาวร', danger: true, icon: 'trash-2' }))) return;

  trashBusy = true;
  setBusy($('trashList'), true);
  try {
    const res = await callGasAdminAction('permanentDeleteTrashItem', { type: trashType, id: item.id });
    clearPageCache();
    clearViewCaches();
    trashLoaded = false;
    if (trashType === 'ticket') {
      historyLoaded = false; historyCats = null; usersLoaded = false;
    }
    const warnNote = res.warnings && res.warnings.length ? ' (คำเตือน: ' + res.warnings.join('; ') + ')' : '';
    ftToast((res.message || `ลบถาวร ${code} แล้ว`) + warnNote, 'success');
    const leaving = document.querySelector(`[data-trash-card="${trashType}-${item.id}"]`);
    if (leaving && !ftReducedMotion()) {
      leaving.classList.add('ft-card-leaving');
      await new Promise(r => setTimeout(r, 160));
    }
    await loadTrash();
  } catch (e) {
    ftToast(gasActionErrorMsg(e, 'ลบถาวรไม่สำเร็จ'), 'error');
  } finally {
    trashBusy = false;
    setBusy($('trashList'), false);
    renderTrash();
  }
}

// ล้างรายการหมดอายุ (> 30 วัน) หรือ ล้างถังขยะทั้งหมด (FT_GAS_ONLY)
async function doPurgeExpiredTrash(purgeAll) {
  if (trashBusy) return;
  const title = purgeAll ? 'ล้างถังขยะทั้งหมด?' : 'ล้างรายการที่หมดอายุ (> 30 วัน)?';
  const msg = purgeAll
    ? 'ลบตั๋วและประวัติการซ่อมทั้งหมดที่อยู่ในถังขยะ (รวมไฟล์ PDF และรูปแนบใน Storage/Drive) อย่างถาวร ไม่สามารถกู้คืนได้อีก'
    : 'ลบรายการที่อยู่ในถังขยะเกิน 30 วันทั้งหมด (รวมไฟล์ PDF และรูปแนบของตั๋วเหล่านั้น) อย่างถาวร · รายการที่ยังไม่ครบ 30 วันจะยังคงอยู่';
  if (!(await ftConfirm(msg, { title, confirmText: purgeAll ? 'ล้างถังขยะทั้งหมด' : 'ล้างรายการหมดอายุ', danger: true, icon: 'trash-2' }))) return;

  trashBusy = true;
  renderTrash();
  setBusy($('trashList'), true);
  try {
    const res = await callGasAdminAction('purgeExpiredTrash', { all: !!purgeAll });
    clearPageCache();
    clearViewCaches();
    trashLoaded = false;
    historyLoaded = false; historyCats = null; usersLoaded = false;
    await loadTrash();

    const lines = [
      `• ลบตั๋วถาวร: ${Number(res.ticketsDeleted) || 0} รายการ`,
      `• ลบประวัติการซ่อมถาวร: ${Number(res.historyDeleted) || 0} รายการ`,
      `• ลบไฟล์ใน Supabase Storage: ${Number(res.storageDeleted) || 0} ไฟล์`,
      `• ย้ายไฟล์ใน Google Drive ลงถังขยะ: ${Number(res.driveTrashed) || 0} ไฟล์`,
    ];
    if (res.warnings && res.warnings.length) {
      lines.push('', 'คำเตือนเพิ่มเติม:', ...res.warnings.map(w => '- ' + w));
    }
    await ftAlert(lines.join('\n'), {
      title: purgeAll ? 'ล้างถังขยะทั้งหมดแล้ว' : 'ล้างรายการที่หมดอายุแล้ว',
      confirmText: 'รับทราบ',
      icon: 'circle-check',
    });
  } catch (e) {
    ftToast(gasActionErrorMsg(e, 'ล้างถังขยะไม่สำเร็จ'), 'error');
  } finally {
    trashBusy = false;
    setBusy($('trashList'), false);
    renderTrash();
  }
}

/* =============================================================================
   Settings — เกี่ยวกับฉัน (ข้อมูลเจ้าหน้าที่) + ค่าตั้งต้นของแดชบอร์ด (เก็บใน localStorage ล้วนๆ)
   ============================================================================= */

// สิ่งที่แต่ละบทบาททำได้ — ตรงกับตาราง ACL ใน gas/ApiRouter.gs (ด่านจริงอยู่ที่ backend)
const ROLE_CAN = {
  admin: 'ทุกอย่างของเจ้าหน้าที่ IT + จัดการผู้ใช้ ข้อมูลหลัก และยกเลิกงาน',
  it:    'รับงาน ปิดงาน บันทึกวิธีแก้ไข และดูแดชบอร์ด',
  staff: 'แจ้งซ่อมและดูประวัติการแจ้งซ่อมของตัวเอง',
};

function renderSettings() {
  // เกี่ยวกับฉัน: ข้อมูลจาก getMyProfile (staffProfile) · role ใช้จาก users ถ้าโหลดแล้ว (สดกว่าหลังเปลี่ยนบทบาท)
  const me = users.find(u => u.userId === currentStaffId);
  const box = $('settingsAccountBox');
  if (!currentStaffId) {
    box.innerHTML = `
      <div class="text-sm" style="color:var(--ink-2)">ยังไม่ได้เข้าสู่ระบบ LINE</div>
      ${liffError ? `<div class="text-xs mt-1 text-red-600 break-words">สาเหตุ: ${escapeHtml(liffError)}</div>` : ''}
      <button id="settingsLoginBtn" class="mt-2 px-3 py-1.5 rounded-lg text-sm font-medium bg-brand-600 text-white hover:bg-brand-700">เข้าสู่ระบบ LINE</button>
    `;
    $('settingsLoginBtn').addEventListener('click', ensureLogin);
    return;
  }
  const displayName = (staffProfile && staffProfile.name) || currentStaff || '-';
  const avatarHtml = staffPicUrl
    ? `<img src="${escapeHtml(staffPicUrl)}" alt="" class="w-16 h-16 rounded-full object-cover shrink-0">`
    : `<span class="w-16 h-16 rounded-full bg-brand-600 text-white text-xl font-bold flex items-center justify-center shrink-0">${escapeHtml(displayName.trim().charAt(0) || '?')}</span>`;
  const sp = staffProfile || {};
  const role = me ? me.role : (sp.role ? roleOf(sp.role) : null);
  // แถวที่เป็นตัวสำนักงานเอง (ชื่อสาขา = ชื่อหน่วยงาน เช่น ภาค 9 / สำนักงานพื้นที่) ไม่ใช่สาขา — บอกให้ชัด ไม่โชว์ชื่อซ้ำ
  // คำเดียวกับเมนูข้อมูลหลัก ("ตัวสำนักงาน (ไม่ใช่สาขา)")
  const branchText = !sp.branch ? '' : sp.branch === sp.office ? 'ตัวสำนักงาน (ไม่ใช่สาขา)' : ftShortOrg(sp.branch);
  const activeSess = ftGetSession();
  const rows = [
    ['ตำแหน่ง', sp.position],
    ['บทบาทในระบบ', role ? `${ROLES[role].label} — ${ROLE_CAN[role]}` : ''],
    ['หน่วยงาน', sp.office],
    ['สาขา', branchText],
    ['ส่วน', sp.department],
    ['จังหวัด', sp.province],
    ['บัตรผ่านระบบ', activeSess ? `ใช้งานได้ถึง ${ftDate(new Date(activeSess.expiresAt).toISOString())} (8 ชม.)` : 'ใช้เซสชัน LINE ปกติ'],
  ];
  const loading = !staffProfile;   // getMyProfile ยังไม่ตอบ (หรือดึงไม่ได้) — มีแค่ชื่อจาก LINE
  box.innerHTML = `
    <div class="flex items-center gap-4">
      ${avatarHtml}
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="text-lg font-bold truncate" style="color:var(--ink)">${escapeHtml(displayName)}</span>
          ${role ? roleBadge(role) : ''}
        </div>
        <div class="text-sm truncate mt-0.5" style="color:var(--ink-2)">${escapeHtml(sp.position || (loading ? 'กำลังโหลดข้อมูลจากระบบ…' : '-'))}</div>
      </div>
    </div>
    <dl class="mt-4 border-t" style="border-color:var(--grid)">
      ${rows.map(([k, v]) => `
        <div class="flex flex-col sm:flex-row sm:gap-4 py-2.5 border-b" style="border-color:var(--grid)">
          <dt class="text-xs sm:text-sm sm:w-32 shrink-0" style="color:var(--ink-muted)">${k}</dt>
          <dd class="text-sm min-w-0 break-words" style="color:var(--ink)">${v ? escapeHtml(v) : `<span style="color:var(--ink-muted)">${loading ? '…' : '-'}</span>`}</dd>
        </div>`).join('')}
      <div class="flex flex-col sm:flex-row sm:gap-4 py-2.5 border-b" style="border-color:var(--grid)">
        <dt class="text-xs sm:text-sm sm:w-32 shrink-0" style="color:var(--ink-muted)">LINE User ID</dt>
        <dd class="text-xs min-w-0 flex items-center gap-2" style="color:var(--ink-2)">
          <span class="font-mono break-all">${escapeHtml(currentStaffId)}</span>
          <button id="settingsCopyIdBtn" class="shrink-0 text-slate-400 hover:text-brand-600 p-1 -m-1 rounded" title="คัดลอก" aria-label="คัดลอก LINE User ID">${icon('copy', 'w-4 h-4')}</button>
        </dd>
      </div>
    </dl>
    <!-- USER ถูกเขียนทับด้วยค่าล่าสุดที่กรอกตอนแจ้งซ่อม (upsertReporter_) · บทบาทเปลี่ยนได้ที่เมนูผู้ใช้งานโดยแอดมินเท่านั้น -->
    <div class="text-xs mt-2" style="color:var(--ink-muted)">ชื่อ ตำแหน่ง สาขา และส่วน มาจากข้อมูลที่กรอกในฟอร์มแจ้งซ่อมครั้งล่าสุด · บทบาทเปลี่ยนได้โดยแอดมินเท่านั้น</div>
    <button id="settingsLogoutBtn" class="mt-3 px-3.5 py-2 rounded-xl text-sm font-medium border border-red-200 text-red-600 bg-white hover:bg-red-50 inline-flex items-center gap-1.5 transition-colors">${icon('log-out', 'w-4 h-4')}ออกจากระบบ</button>
  `;
  $('settingsCopyIdBtn').addEventListener('click', () => ftCopy(currentStaffId, ' LINE User ID '));
  $('settingsLogoutBtn').addEventListener('click', doLogout);
  // การ์ดถังขยะและพื้นที่อันตรายแสดงเฉพาะบัญชีแอดมิน (Admin) เท่านั้น
  $('settingsTrashCard')?.classList.toggle('hidden', !isAdminUser());
  $('settingsDangerCard')?.classList.toggle('hidden', !isAdminUser());
}

// ---------- ล้างข้อมูลระบบแยกส่วน/ทั้งหมด (Settings -> Admin เท่านั้น) ----------
let purgeRunning = false;
let activePurgeScope = 'all';

function getActivePurgeCfg() {
  return PURGE_SCOPES[activePurgeScope] || PURGE_SCOPES.all;
}

function syncPurgeBtn() {
  const input = $('purgeConfirmInput');
  const btn = $('purgeConfirmBtn');
  if (!input || !btn) return;
  btn.disabled = purgeRunning || input.value.trim() !== getActivePurgeCfg().confirmText;
}

function openPurgeModal(scope) {
  if (!isAdminUser()) { ftToast('เฉพาะแอดมินเท่านั้นที่ล้างข้อมูลระบบได้', 'error'); return; }
  activePurgeScope = (typeof scope === 'string' && PURGE_SCOPES[scope]) ? scope : 'all';
  const cfg = getActivePurgeCfg();
  const input = $('purgeConfirmInput');
  const err = $('purgeFormError');
  const btn = $('purgeConfirmBtn');
  if ($('purgeModalTitleText')) $('purgeModalTitleText').innerText = cfg.title;
  if ($('purgeModalSub')) $('purgeModalSub').innerText = cfg.sub;
  if ($('purgeModalWarn')) $('purgeModalWarn').innerText = cfg.warn;
  if ($('purgePhraseLabel')) $('purgePhraseLabel').innerText = cfg.confirmText;
  if (input) {
    input.value = '';
    input.placeholder = cfg.confirmText;
    input.disabled = false;
  }
  if (err) { err.textContent = ''; err.classList.add('hidden'); }
  if (btn) btn.innerHTML = icon('trash-2', 'w-4 h-4') + escapeHtml(cfg.btnLabel);
  syncPurgeBtn();
  ftOpenOverlay($('purgeModal'));
  input?.focus();
}

function closePurgeModal() {
  if (purgeRunning) return;   // กันปิดหน้าต่างระหว่างรอ GAS ลบไฟล์และฐานข้อมูล
  ftCloseOverlay($('purgeModal'));
}

async function executePurgeTickets() {
  if (purgeRunning || !isAdminUser()) return;
  const cfg = getActivePurgeCfg();
  const scope = activePurgeScope;
  const input = $('purgeConfirmInput');
  const btn = $('purgeConfirmBtn');
  const cancelBtn = $('purgeCancelBtn');
  const errEl = $('purgeFormError');
  const phrase = input ? input.value.trim() : '';
  if (phrase !== cfg.confirmText) {
    if (errEl) { errEl.textContent = `กรุณาพิมพ์คำว่า "${cfg.confirmText}" ให้ถูกต้อง`; errEl.classList.remove('hidden'); }
    return;
  }

  purgeRunning = true;
  if (errEl) { errEl.textContent = ''; errEl.classList.add('hidden'); }
  if (input) input.disabled = true;
  if (cancelBtn) cancelBtn.disabled = true;
  const origHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = icon('loader-circle', 'w-4 h-4 animate-spin') + 'กำลังล้างข้อมูล...';
  }

  try {
    // บังคับใช้ LINE ID Token จริง (purgeAllTickets อยู่ที่ GAS เสมอ และต้องการการยืนยันตัวตนสดจาก LINE)
    const res = await callGasAdminAction('purgeAllTickets', { scope, confirmText: phrase });

    // ล้างแคชในเครื่องเฉพาะส่วนที่เกี่ยวข้องตาม scope
    clearPageCache();
    trashLoaded = false;
    if (scope === 'tickets' || scope === 'all') {
      clearViewCaches();
      boardLoaded = false; dashLoaded = false; usersLoaded = false;
      boardCols = null; tickets = []; dashData = null;
      closeTicket();
      // ล้างเฉพาะตั๋วจะมีผลให้ REPAIR_HISTORY.Ticket_ID กลายเป็น NULL -> โหลดหน้าประวัติใหม่ด้วย
      historyLoaded = false; historyCats = null;
    }
    if (scope === 'history' || scope === 'all') {
      historyLoaded = false; historyRecords = []; historyCats = null;
    }

    purgeRunning = false;
    if (input) input.disabled = false;
    if (cancelBtn) cancelBtn.disabled = false;
    if (btn) btn.innerHTML = origHtml;
    closePurgeModal();

    const lines = [];
    if (scope === 'tickets' || scope === 'all') {
      lines.push(`• ลบตั๋วในฐานข้อมูล: ${Number(res.ticketsDeleted) || 0} รายการ (รีเซ็ตเลขเริ่มที่ TK-1)`);
    }
    if (scope === 'history' || scope === 'all') {
      lines.push(`• ลบประวัติการซ่อม (REPAIR_HISTORY): ${Number(res.historyDeleted) || 0} รายการ (รีเซ็ตเลขเริ่มที่ RH-1)`);
    }
    if (scope === 'tickets' || scope === 'all') {
      lines.push(`• ลบไฟล์ใน Supabase Storage: ${Number(res.storageDeleted) || 0} ไฟล์`);
      lines.push(`• ย้ายไฟล์ใน Google Drive ลงถังขยะ: ${Number(res.driveTrashed) || 0} ไฟล์`);
    }
    if (res.warnings && res.warnings.length) {
      lines.push('', 'คำเตือนเพิ่มเติม:', ...res.warnings.map(w => '- ' + w));
    }
    await ftAlert(lines.join('\n'), { title: cfg.doneTitle, confirmText: 'รับทราบ', icon: 'circle-check' });
  } catch (e) {
    const msg = gasActionErrorMsg(e, 'ล้างข้อมูลไม่สำเร็จ');
    if (errEl) { errEl.textContent = msg; errEl.classList.remove('hidden'); }
    ftToast(msg, 'error');
  } finally {
    purgeRunning = false;
    if (input) input.disabled = false;
    if (cancelBtn) cancelBtn.disabled = false;
    if (btn) btn.innerHTML = origHtml;
    syncPurgeBtn();
  }
}

// ล้างข้อมูลตัวตน บัตรผ่าน 8 ชม. และแคชทุกหน้าบนเครื่อง (ใช้ร่วมกันทั้งตอน Logout และสลับบัญชี)
function clearLocalAuthState() {
  ftClearSession();
  try {
    localStorage.removeItem('ft_staff');
    localStorage.removeItem('ft_staff_id');
    localStorage.removeItem('ft_staff_pic');
    localStorage.removeItem(PROFILE_KEY);
    localStorage.removeItem('ft_view');
    sessionStorage.removeItem(FT_RELOGIN_KEY);
  } catch (e) {}
  clearViewCaches();   // ล้างแคชบอร์ด/แดชบอร์ด (ft_board_v3, ft_dash_v1) ห้ามค้างให้คนถัดไปเห็น
  clearPageCache();
  // รีเซ็ตสถานะในหน่วยความจำทั้งหมดและยกเลิกคำขอที่อาจค้างอยู่
  authCheckSeq++;
  boardSeq++; dashSeq++; usersSeq++; historySeq++; trashSeq++;
  authAuthorized = false;
  currentStaff = '';
  currentStaffId = '';
  staffPicUrl = '';
  staffProfile = null;
  liffError = '';
  boardLoaded = false; dashLoaded = false; usersLoaded = false; historyLoaded = false; masterLoaded = false; trashLoaded = false;
  boardCols = null; tickets = []; boardCats = [];
  dashData = null; users = []; historyRecords = []; historyCats = null;
  trashItems = []; trashTotal = 0; trashPage = 1; trashSearch = '';
  trashCounts = { tickets: 0, history: 0, expiredTickets: 0, expiredHistory: 0 };
  masterData = emptyMaster();
  Object.keys(viewErr).forEach(k => clearViewError(k));
  setStale('board', false);
  setStale('dashboard', false);
  setAuthExpired(false);
  closeTicket(); closePdf(); cancelClose(); cancelHistoryEdit(); closeMasterModal(); closePurgeModal();
  setStaffUI();
  applyRoleUI();
}

// ล็อกคอนโซลกลับไปหน้าไม่มีสิทธิ์ (ใช้เมื่อตรวจพบว่าถูกลดสิทธิ์ระหว่างใช้งาน)
function lockShellForbidden(reason, kind) {
  ftClearSession();
  clearViewCaches();
  clearPageCache();
  authAuthorized = false;
  staffProfile = null;
  try { localStorage.removeItem(PROFILE_KEY); } catch (e) {}
  closeTicket(); closePdf(); cancelClose(); cancelHistoryEdit(); closeMasterModal(); closePurgeModal();
  setAuthGateState('forbidden', { reason, kind: kind || 'forbidden' });
}

// ออกจากระบบเต็มรูปแบบ: ถามยืนยัน -> ล้างบัตรผ่าน/แคชทั้งหมด -> logout LINE -> กลับสู่การ์ด Login (ไม่เด้งไป LINE อัตโนมัติ)
async function doLogout() {
  if (!(await ftConfirm('ออกจากระบบและล้างข้อมูลแคชบนเบราว์เซอร์นี้?', { title: 'ออกจากระบบ', confirmText: 'ออกจากระบบ', icon: 'log-out', danger: true }))) return;
  clearLocalAuthState();
  try { if (typeof liff !== 'undefined' && liff.isLoggedIn && liff.isLoggedIn()) liff.logout(); } catch (e) { /* ไม่ต้องบล็อกถ้า logout ฝั่ง LIFF พัง */ }
  setAuthGateState('guest');
  ftToast('ออกจากระบบแล้ว', 'info');
}

// สลับบัญชีจากหน้าไม่มีสิทธิ์ (forbidden): ล้างเซสชันและแคชแล้วกลับการ์ด Login ทันทีโดยไม่ถามยืนยันซ้ำ
function switchAccountFromGate() {
  clearLocalAuthState();
  try { if (typeof liff !== 'undefined' && liff.isLoggedIn && liff.isLoggedIn()) liff.logout(); } catch (e) {}
  setAuthGateState('guest');
}

// กดปุ่ม "เข้าสู่ระบบด้วย LINE" บนการ์ด Login (หรือ "เข้าสู่ระบบใหม่" จากหน้า error)
async function startLineLogin() {
  if (typeof liff === 'undefined' || !liff.login) {
    ftToast('โหลด LINE SDK ไม่สำเร็จ กรุณารีเฟรชหน้าเว็บ', 'error');
    return;
  }
  const btn = $('adminLoginBtn') || $('adminReloginBtn');
  if (btn) btn.disabled = true;
  try {
    // เผื่อกรณียังไม่เคย init LIFF (เช่น เคยเข้าผ่านบัตรผ่าน 8 ชม. ตอน LIFF สะดุดแล้วกดออกจากระบบ)
    const adminLiffId = getAdminLiffId();
    if (!adminLiffInited && adminLiffId) {
      await liff.init({ liffId: adminLiffId });
      adminLiffInited = true;
    }
    ftClearSession();
    try { sessionStorage.removeItem(FT_RELOGIN_KEY); } catch (_) {}
    if (liff.isLoggedIn && liff.isLoggedIn()) liff.logout();
    if (liff.isInClient && liff.isInClient()) {
      location.reload();
    } else {
      liff.login({ redirectUri: location.href });
    }
  } catch (e) {
    if (btn) btn.disabled = false;
    setAuthGateState('error', { error: ftErr((e && e.message) || 'เปิดหน้าเข้าสู่ระบบ LINE ไม่สำเร็จ', 'liff') });
  }
}

// ควบคุมการแสดงผลประตูเข้าสู่ระบบทั้ง 5 สถานะ:
// 'checking' | 'guest' | 'forbidden' | 'error' | 'authorized'
function setAuthGateState(state, opts) {
  opts = opts || {};
  authGateState = state;
  const gate = $('adminAuthGate');
  const shell = $('adminShell');
  const body = $('adminAuthBody');

  if (state === 'authorized') {
    if (gate) gate.classList.add('hidden');
    if (shell) shell.classList.remove('hidden');
    return;
  }

  // ทุกสถานะที่ไม่ใช่ authorized ต้องซ่อนคอนโซลเจ้าหน้าที่ไว้เสมอ ห้ามหลุดเห็นข้อมูลภายใน
  if (shell) shell.classList.add('hidden');
  if (gate) gate.classList.remove('hidden');
  if (!body) return;

  if (state === 'checking') {
    body.innerHTML = `
      <div class="py-6 flex flex-col items-center text-center" role="status">
        <span class="w-12 h-12 rounded-full bg-brand-50 text-brand-600 flex items-center justify-center">
          ${icon('loader-circle', 'w-6 h-6 animate-spin')}
        </span>
        <p class="mt-4 text-sm font-medium" style="color:var(--ink)">กำลังตรวจสอบสิทธิ์การเข้าใช้งาน...</p>
        <p class="mt-1 text-xs" style="color:var(--ink-muted)">กรุณารอสักครู่</p>
      </div>`;
    return;
  }

  if (state === 'guest') {
    body.innerHTML = `
      <div class="flex flex-col">
        ${opts.notice ? `
          <div class="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 flex items-start gap-2">
            ${icon('clock', 'w-4 h-4 mt-0.5 text-amber-600')}
            <span class="leading-relaxed">${escapeHtml(opts.notice)}</span>
          </div>` : ''}
        <button id="adminLoginBtn" type="button"
                class="btn-line-login w-full min-h-[48px] px-4 py-3 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2.5 shadow-sm">
          ${LINE_LOGO_SVG}
          <span>เข้าสู่ระบบด้วย LINE</span>
        </button>
        <p class="mt-3.5 text-center text-xs leading-relaxed" style="color:var(--ink-muted)">
          สำหรับเจ้าหน้าที่ IT และผู้ดูแลระบบเท่านั้น · จดจำการเข้าสู่ระบบ 8 ชั่วโมง
        </p>
        <div class="mt-6 pt-4 border-t text-center text-xs" style="border-color:var(--line);color:var(--ink-muted)">
          ต้องการแจ้งซ่อมอุปกรณ์?
          <a href="index.html" class="ml-1 font-semibold text-brand-600 hover:text-brand-700 hover:underline inline-flex items-center gap-1">
            ไปหน้าแจ้งซ่อม${icon('arrow-right', 'w-3.5 h-3.5')}
          </a>
        </div>
      </div>`;
    $('adminLoginBtn')?.addEventListener('click', startLineLogin);
    return;
  }

  if (state === 'forbidden') {
    const displayName = currentStaff || 'ผู้ใช้ LINE';
    const isNoAccount = opts.kind === 'noaccount';
    const avatarHtml = staffPicUrl
      ? `<img src="${escapeHtml(staffPicUrl)}" alt="" class="w-7 h-7 rounded-full object-cover shrink-0">`
      : `<span class="w-7 h-7 rounded-full bg-slate-200 text-slate-700 text-xs font-semibold flex items-center justify-center shrink-0">${escapeHtml(displayName.trim().charAt(0) || '?')}</span>`;
    const reasonText = opts.reason || 'บัญชีนี้ไม่มีสิทธิ์เข้าใช้งานคอนโซลเจ้าหน้าที่';
    const guidanceText = isNoAccount
      ? 'ยังไม่มีบัญชีนี้ในระบบ — แจ้งซ่อมผ่านหน้าแจ้งซ่อมอย่างน้อย 1 ครั้ง หรือส่ง LINE User ID ด้านล่างให้แอดมินเพิ่มสิทธิ์'
      : 'หากคุณเป็นเจ้าหน้าที่ IT กรุณาส่ง LINE User ID ด้านล่างให้ผู้ดูแลระบบตั้งค่าบทบาท';

    body.innerHTML = `
      <div class="flex flex-col items-center text-center" role="alert">
        <span class="w-14 h-14 rounded-full bg-red-50 text-red-600 ring-8 ring-red-50/70 flex items-center justify-center">
          ${icon('shield-alert', 'w-7 h-7')}
        </span>
        <h2 class="mt-4 text-base font-semibold" style="color:var(--ink)">บัญชีนี้ไม่มีสิทธิ์เข้าถึงหน้าเจ้าหน้าที่ IT</h2>
        <div class="mt-2.5 inline-flex items-center gap-2 max-w-full px-3 py-1.5 rounded-full border bg-slate-50" style="border-color:var(--line)">
          ${avatarHtml}
          <span class="text-xs font-medium truncate" style="color:var(--ink)">${escapeHtml(displayName)}</span>
        </div>
        <p class="mt-3 text-xs font-medium text-red-600 break-words">${escapeHtml(reasonText)}</p>
        <p class="mt-1.5 text-xs leading-relaxed" style="color:var(--ink-muted)">${escapeHtml(guidanceText)}</p>
        ${currentStaffId ? `
          <div class="mt-4 w-full rounded-xl border bg-slate-50 px-3.5 py-2.5 text-left" style="border-color:var(--line)">
            <div class="text-[11px] font-medium" style="color:var(--ink-muted)">LINE User ID</div>
            <div class="mt-1 flex items-center justify-between gap-2">
              <code class="text-xs font-mono break-all" style="color:var(--ink)">${escapeHtml(currentStaffId)}</code>
              <button id="adminCopyIdBtn" type="button"
                      class="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border bg-white hover:bg-slate-100 text-xs font-medium text-slate-600 transition-colors"
                      style="border-color:var(--line-strong)">
                ${icon('copy', 'w-3.5 h-3.5')}คัดลอก
              </button>
            </div>
          </div>` : ''}
        <div class="mt-5 w-full flex flex-col gap-2.5">
          <a href="index.html"
             class="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors">
            ${icon('wrench', 'w-4 h-4')}ไปหน้าแจ้งซ่อม
          </a>
          <button id="adminSwitchAccountBtn" type="button"
                  class="w-full min-h-[44px] px-4 py-2.5 rounded-xl border bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
                  style="border-color:var(--line-strong)">
            ${icon('log-out', 'w-4 h-4')}สลับบัญชี / ออกจากระบบ
          </button>
        </div>
      </div>`;
    $('adminCopyIdBtn')?.addEventListener('click', () => ftCopy(currentStaffId, ' LINE User ID '));
    $('adminSwitchAccountBtn')?.addEventListener('click', switchAccountFromGate);
    return;
  }

  // สถานะ error: เชื่อมต่อเน็ต/เซิร์ฟเวอร์/LIFF ไม่สำเร็จระหว่างตรวจสิทธิ์
  const err = opts.error || new Error('เชื่อมต่อระบบไม่สำเร็จ');
  const kind = ftErrorKind(err);
  const info = FT_ERR[kind] || FT_ERR.server;
  const toneCls = {
    warn:   'bg-amber-50 text-amber-600 ring-amber-50/70',
    danger: 'bg-red-50 text-red-600 ring-red-50/70',
    brand:  'bg-brand-50 text-brand-600 ring-brand-50/70',
  }[info.tone] || 'bg-red-50 text-red-600 ring-red-50/70';
  const causeMsg = String((err && err.message) || err || 'ไม่ทราบสาเหตุ');

  body.innerHTML = `
    <div class="flex flex-col items-center text-center" role="alert">
      <span class="w-14 h-14 rounded-full ring-8 flex items-center justify-center ${toneCls}">
        ${icon(info.icon, 'w-7 h-7')}
      </span>
      <h2 class="mt-4 text-base font-semibold" style="color:var(--ink)">${escapeHtml(info.title)}</h2>
      <p class="mt-1.5 text-xs leading-relaxed" style="color:var(--ink-muted)">${escapeHtml(info.hint)}</p>
      <div class="mt-3.5 w-full rounded-xl border bg-slate-50 px-3.5 py-2.5 text-left text-xs break-words" style="border-color:var(--line);color:var(--ink-2)">
        <span class="font-medium" style="color:var(--ink)">สาเหตุ:</span> ${escapeHtml(causeMsg)}
      </div>
      <div class="mt-5 w-full grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button id="adminRetryBtn" type="button"
                class="min-h-[44px] px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors">
          ${icon('refresh-cw', 'w-4 h-4')}ลองใหม่
        </button>
        <button id="adminReloginBtn" type="button"
                class="min-h-[44px] px-4 py-2.5 rounded-xl border bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
                style="border-color:var(--line-strong)">
          ${icon('lock', 'w-4 h-4')}เข้าสู่ระบบใหม่
        </button>
      </div>
      <div class="mt-5 pt-4 w-full border-t text-center text-xs" style="border-color:var(--line);color:var(--ink-muted)">
        ต้องการแจ้งซ่อมอุปกรณ์?
        <a href="index.html" class="ml-1 font-semibold text-brand-600 hover:text-brand-700 hover:underline inline-flex items-center gap-1">
          ไปหน้าแจ้งซ่อม${icon('arrow-right', 'w-3.5 h-3.5')}
        </a>
      </div>
    </div>`;
  $('adminRetryBtn')?.addEventListener('click', () => runAdminAuthGate());
  $('adminReloginBtn')?.addEventListener('click', startLineLogin);
}

function initSettingsForm() {
  $('agingDaysInput').value = agingDays;
  $('agingDaysInput').addEventListener('change', () => {
    const v = Math.max(1, Math.min(30, parseInt($('agingDaysInput').value, 10) || 3));
    agingDays = v;
    $('agingDaysInput').value = v;
    localStorage.setItem('ft_aging_days', String(v));
    $('agingSavedNote').classList.remove('hidden');
    setTimeout(() => $('agingSavedNote').classList.add('hidden'), 1500);
    // แดชบอร์ดนับ "ค้าง" ที่ server ตามค่านี้ -> เข้าหน้าแดชบอร์ดครั้งหน้าต้องโหลดใหม่
    dashLoaded = false;
    // บอร์ดใช้ค่านี้ตัดสินว่าการ์ดไหน "ค้าง" ด้วย (ขีดแดง + ป้ายค้าง N วัน)
    // ต้องวาดใหม่ทันทีแม้ตอนนี้จะอยู่หน้าตั้งค่า ไม่งั้นพอสลับกลับไปบอร์ดจะเห็นเกณฑ์เก่า
    // (switchView ไม่ได้เรียก render() ตอนกลับเข้าบอร์ด)
    render();
  });
}

/* =============================================================================
   View switching + Init
   ============================================================================= */

// รู้บทบาทแล้ว (โปรไฟล์จาก DB) และไม่ใช่แอดมิน -> ซ่อนสิ่งที่ ACL ใน ApiRouter.gs ไม่ยอมให้ทำ
// ยังไม่รู้บทบาท = แสดงตามปกติ (server ตรวจซ้ำอยู่แล้ว) กันแอดมินเห็นเมนูหายระหว่างโหลดโปรไฟล์
const roleKnownNotAdmin = () => !!staffProfile && !isAdminUser();
function applyRoleUI() {
  const hide = roleKnownNotAdmin();
  const admin = isAdminUser();
  document.querySelectorAll('.nav-item[data-view="users"]').forEach(a => a.classList.toggle('hidden', hide));
  $('navTrash')?.classList.toggle('hidden', !admin);
  $('settingsTrashCard')?.classList.toggle('hidden', !admin);
  $('settingsDangerCard')?.classList.toggle('hidden', !admin);
  // #tabBar ใช้ flex + flex-1 ทำให้ปุ่มที่เหลือกระจายความกว้างเท่ากันอัตโนมัติเมื่อซ่อนเมนูผู้ใช้งาน (ไม่ต้องสลับ grid-cols)
  // สลับกลับบอร์ดเฉพาะตอนผ่านสิทธิ์และเปิดคอนโซลแล้วเท่านั้น เพื่อไม่ให้ยิงโหลดบอร์ดก่อนผ่าน Auth Gate
  if (authAuthorized && ((hide && currentView === 'users') || (!admin && currentView === 'trash'))) switchView('board');
}

function switchView(v) {
  if (v === 'kb') v = 'history';   // รองรับค่าที่เบราว์เซอร์เคยจำไว้ก่อนเปลี่ยนชื่อ view -> history
  if (!VIEWS[v]) v = 'board';   // กันค่าเพี้ยนใน localStorage (เช่นจากเวอร์ชันอนาคต) ทำหน้า crash
  if (v === 'users' && roleKnownNotAdmin()) v = 'board';   // จำหน้าผู้ใช้งานไว้ตอนยังเป็นแอดมิน
  if (v === 'trash' && !isAdminUser()) v = 'board';        // ถังขยะเปิดเฉพาะแอดมินเท่านั้น
  currentView = v;
  $('viewBoard').classList.toggle('hidden', v !== 'board');
  $('boardTools').classList.toggle('hidden', v !== 'board');   // แถบกรองอยู่นอก #viewBoard ต้องซ่อนเอง
  $('viewDashboard').classList.toggle('hidden', v !== 'dashboard');
  $('viewHistory').classList.toggle('hidden', v !== 'history');
  $('viewUsers').classList.toggle('hidden', v !== 'users');
  $('viewMaster').classList.toggle('hidden', v !== 'master');
  $('viewTrash')?.classList.toggle('hidden', v !== 'trash');
  $('viewSettings').classList.toggle('hidden', v !== 'settings');
  const activeViewEl = $(VIEW_ERR_BOX[v] || 'viewSettings');
  if (activeViewEl && !ftReducedMotion()) {
    activeViewEl.classList.remove('ft-view-enter');
    void activeViewEl.offsetWidth;
    activeViewEl.classList.add('ft-view-enter');
  }
  $('viewTitle').innerHTML = `<span class="md:hidden">${VIEWS[v].short}</span><span class="hidden md:inline">${VIEWS[v].title}</span>`;
  if (v !== 'board') closeTicket();
  $('viewSubtitle').innerText = VIEWS[v].sub;
  document.querySelectorAll('.nav-item').forEach(a => a.classList.toggle('active', a.dataset.view === v));
  localStorage.setItem('ft_view', v);
  syncStaleBar();
  // ทุกหน้าโหลดครั้งแรกตอนเข้าหน้า (เปิดแอปแล้วไม่ต้องรอโหลดของหน้าที่ยังไม่ได้ดู)
  if (v === 'board')     { if (!boardLoaded) loadBoard(); }
  if (v === 'dashboard') { renderDashboard(); if (!dashLoaded) loadDashboard(); }   // วาดใหม่ตอนแสดงเสมอ ให้ขนาด svg ถูก
  if (v === 'history')   { historyLoaded ? renderHistory() : loadHistory(); }
  if (v === 'users')     { usersLoaded ? renderUsers() : loadUsers(); }
  if (v === 'master')    { masterLoaded ? renderMaster() : loadMaster(); }
  if (v === 'trash')     { trashLoaded ? renderTrash() : loadTrash(); }
  if (v === 'settings')  renderSettings();
}

// ---------- Events ----------
document.querySelectorAll('.nav-item').forEach(a =>
  a.addEventListener('click', () => switchView(a.dataset.view)));
$('staffBtn').addEventListener('click', () => { if (!currentStaffId) ensureLogin(); });
$('logoutBtn')?.addEventListener('click', doLogout);
// โหลดใหม่ตาม view ที่เปิดอยู่ (แต่ละหน้าโหลดข้อมูลคนละชุด) — ทิ้งหน้าที่จำไว้ทั้งหมด เอาของสดจาก DB
function reloadView(v) {
  clearPageCache();
  if (v === 'users')     return loadUsers();
  if (v === 'history')   { historyCats = null; return loadHistory(); }
  if (v === 'master')    return loadMaster();
  if (v === 'trash')     return loadTrash();
  if (v === 'dashboard') return loadDashboard();
  if (v === 'settings')  return loadMyProfile();
  loadBoard();
}
$('refreshBtn').addEventListener('click', () => reloadView(currentView));
// เน็ตกลับมา: ถ้ายังติดหน้า error ตอนตรวจสิทธิ์ให้ลองตรวจใหม่ · ถ้าเข้าคอนโซลแล้วให้โหลดหน้าที่มี error ใหม่
window.addEventListener('online', () => {
  if (!authAuthorized) {
    if (authGateState === 'error') runAdminAuthGate();
    return;
  }
  if (viewErr[currentView]) reloadView(currentView);
});
$('pdfOpen').addEventListener('click', (e) => ftOpenExternalLink(e, $('pdfOpen').getAttribute('href')));
$('pdfClose').addEventListener('click', closePdf);
$('tdClose').addEventListener('click', closeTicket);
$('ticketDrawer').addEventListener('click', (e) => { if (e.target === $('ticketDrawer')) closeTicket(); });
// Esc ปิดแผง — ยกเว้นมี modal ซ้อนอยู่ข้างบน (ปิดงาน/PDF/ล้างระบบ) ให้ตัวบนปิดก่อน · ในแดชบอร์ดออกจากการซูมจังหวัด
function isOverlayActive(id) {
  const el = $(id);
  return !!(el && !el.classList.contains('hidden') && !el.classList.contains('ft-closing'));
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (drawerId != null && !isOverlayActive('closeModal') && !isOverlayActive('pdfModal')) {
    return closeTicket();
  }
  if (currentView === 'dashboard' && mapSelectedProv && drawerId == null &&
      !isOverlayActive('closeModal') && !isOverlayActive('pdfModal') &&
      !isOverlayActive('purgeModal') && !isOverlayActive('masterModal') && !isOverlayActive('historyEditModal')) {
    selectMapProv(null);
  }
});
$('mapDistrictToggle')?.addEventListener('click', () => {
  if (mapSelectedProv) return;
  mapShowDistricts = !mapShowDistricts;
  renderDashboard();
});
$('mapZoomReset')?.addEventListener('click', () => selectMapProv(null));
$('pdfModal').addEventListener('click', (e) => { if (e.target === $('pdfModal')) closePdf(); });
// ค้นที่ DB — รอพิมพ์จบก่อนค่อยยิง (ไม่ยิงทุกตัวอักษร) แล้วกลับไปหน้า 1
function debounced(fn, ms) {
  let timer = null;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}
$('userSearch').addEventListener('input', debounced((e) => {
  if (e.target.value.trim() === userSearch.trim()) return;
  userSearch = e.target.value;
  loadUsers(1);
}, 400));
$('historySearchInput').addEventListener('input', debounced((e) => {
  if (e.target.value.trim() === historySearch.trim()) return;
  historySearch = e.target.value;
  loadHistory(1);
}, 400));
$('closeCancelBtn').addEventListener('click', cancelClose);
$('closeSkipBtn').addEventListener('click', () => finishClose(''));
$('closeConfirmBtn').addEventListener('click', () => finishClose($('closeResolution').value.trim()));
$('closeModal').addEventListener('click', (e) => { if (e.target === $('closeModal')) cancelClose(); });
$('historyEditCancelBtn').addEventListener('click', cancelHistoryEdit);
$('historyEditSaveBtn').addEventListener('click', saveHistoryEdit);
$('historyEditModal').addEventListener('click', (e) => { if (e.target === $('historyEditModal')) cancelHistoryEdit(); });
document.querySelectorAll('.master-tab').forEach(b =>
  b.addEventListener('click', () => { masterTab = b.dataset.tab; renderMaster(); }));
$('masterAddBtn').addEventListener('click', () => {
  if (masterTab === 'branch' && !masterData.offices.length) return ftToast('ต้องมีพื้นที่อย่างน้อย 1 รายการก่อนเพิ่มสาขา', 'info');
  openMasterModal(masterTab, null);
});
$('masterCancelBtn').addEventListener('click', closeMasterModal);
$('masterSaveBtn').addEventListener('click', saveMaster);
$('masterName').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveMaster(); });
$('masterModal').addEventListener('click', (e) => { if (e.target === $('masterModal')) closeMasterModal(); });
// ปุ่มเปิดหน้าต่างล้างข้อมูลระบบทั้ง 3 ขอบเขต (tickets / history / all)
document.querySelectorAll('[data-purge-scope]').forEach(b =>
  b.addEventListener('click', () => openPurgeModal(b.dataset.purgeScope)));
$('purgeCancelBtn')?.addEventListener('click', closePurgeModal);
$('purgeConfirmBtn')?.addEventListener('click', executePurgeTickets);
$('purgeConfirmInput')?.addEventListener('input', syncPurgeBtn);
$('purgeConfirmInput')?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('purgeConfirmBtn').disabled) executePurgeTickets(); });
$('purgeModal')?.addEventListener('click', (e) => { if (e.target === $('purgeModal')) closePurgeModal(); });
// เหตุการณ์ของหน้าถังขยะ (Trash 30 วัน · แท็บประเภท / ค้นหา / ล้างหมดอายุ / ล้างทั้งหมด / เปิดจากหน้าตั้งค่า)
$('settingsOpenTrashBtn')?.addEventListener('click', () => switchView('trash'));
[$('trashTabTicket'), $('trashTabHistory')].forEach(b => b?.addEventListener('click', () => {
  const next = b.dataset.trashType;
  if (!next || next === trashType) return;
  trashType = next;
  trashPage = 1;
  renderTrash();
  loadTrash(1);
}));
$('trashSearchInput')?.addEventListener('input', debounced((e) => {
  if (e.target.value.trim() === trashSearch.trim()) return;
  trashSearch = e.target.value;
  loadTrash(1);
}, 400));
$('trashPurgeExpiredBtn')?.addEventListener('click', () => doPurgeExpiredTrash(false));
$('trashEmptyBtn')?.addEventListener('click', () => doPurgeExpiredTrash(true));

// หมุนจอ/ย่อขยายหน้าต่าง: กราฟเส้นคำนวณ viewBox จากความกว้างจริง ต้องวาดใหม่
// (การ์ด/ตารางเป็น CSS ล้วน ปรับเองอยู่แล้ว) — debounce กันวาดรัวตอนลากขอบหน้าต่าง
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (authAuthorized && currentView === 'dashboard' && dashData) renderDashboard();
  }, 200);
});

// ---------- Init ----------
// ถ้า currentView เป็น view ที่ผลลัพธ์ขึ้นกับตัวตน (settings แสดงบัญชี, users มีปุ่มแก้บทบาท)
// ต้องวาดใหม่หลัง LIFF login resolve เสร็จ ไม่งั้นค้างสถานะ "ยังไม่ login" ทั้งที่ล็อกอินแล้ว
function refreshIdentityDependentViews() {
  applyRoleUI();
  if (currentView === 'board') render();   // ปุ่มยกเลิกงานบนการ์ดขึ้นกับบทบาท
  if (currentView === 'master' && masterLoaded) renderMaster();   // ปุ่มเพิ่ม/แก้/ลบ เฉพาะแอดมิน
  if (currentView === 'settings') renderSettings();
  if (currentView === 'users' && usersLoaded) renderUsers();
}

// ตรวจสอบตัวตนผ่าน LINE / บัตรผ่านระบบ 8 ชม. + ยืนยันสิทธิ์ IT/Admin จริงจาก backend (getMyProfile)
// คืน true เฉพาะเมื่อยืนยันบทบาท IT หรือ Admin สำเร็จแล้วเท่านั้น (ห้ามเปิดคอนโซลหรือยิง API บอร์ดก่อนผ่านขั้นนี้)
async function setupLiff(seq) {
  const isStale = () => seq != null && seq !== authCheckSeq;
  authAuthorized = false;
  liffError = '';
  setAuthGateState('checking');

  const adminLiffId = getAdminLiffId();
  let liffInitErr = null;

  // ขั้นที่ 1: เริ่มต้น LINE LIFF SDK (ทำครั้งเดียว — ถ้าเคย init สำเร็จแล้วข้ามได้เมื่อกด "ลองใหม่")
  if (adminLiffId && !adminLiffInited) {
    if (typeof liff === 'undefined' || !liff.init) {
      liffInitErr = ftErr('โหลด LINE LIFF SDK ไม่สำเร็จ — ตรวจสอบการเชื่อมต่ออินเทอร์เน็ตแล้วลองใหม่', 'liff');
    } else {
      try {
        await liff.init({ liffId: adminLiffId });
        adminLiffInited = true;
      } catch (e) {
        liffInitErr = ftErr((e && e.message) || 'เชื่อมต่อ LINE LIFF ไม่สำเร็จ', 'liff');
      }
    }
  } else if (!adminLiffId) {
    liffInitErr = ftErr('ไม่พบค่า MY_LIFF_ID ใน config.js', 'liff');
  }
  if (isStale()) return false;

  const activeSess = ftGetSession();
  const inClient = !!(adminLiffInited && typeof liff !== 'undefined' && liff.isInClient && liff.isInClient());
  const liffLoggedIn = !!(adminLiffInited && typeof liff !== 'undefined' && liff.isLoggedIn && liff.isLoggedIn());
  let lineIdToken = null;
  if (liffLoggedIn) {
    try { lineIdToken = liff.getIDToken(); } catch (e) { lineIdToken = null; }
  }

  // ขั้นที่ 2: ตรวจหลักฐานตัวตนที่มี (LINE ID Token หรือบัตรผ่านระบบ 8 ชม.)
  if (liffInitErr) {
    // ถ้า LIFF สะดุดชั่วคราวแต่ยังมีบัตรผ่าน 8 ชม. ที่ยังไม่หมดอายุ -> ยืนยันสิทธิ์ผ่านบัตรผ่านต่อได้
    if (activeSess && activeSess.userId) {
      currentStaffId = activeSess.userId;
      if (!currentStaff) currentStaff = (staffProfile && staffProfile.name) || 'เจ้าหน้าที่';
    } else {
      liffError = liffInitErr.message;
      setAuthGateState('error', { error: liffInitErr });
      return false;
    }
  } else if (liffLoggedIn && lineIdToken) {
    // เข้าสู่ระบบ LINE อยู่แล้ว -> อ่านชื่อ/รูป/userId (getProfile อาจไม่ได้ถ้าไม่เปิด scope "profile" จึง fallback ไป tok)
    let p = null;
    try { p = await liff.getProfile(); } catch (e) { console.warn('getProfile:', e.message); }
    if (isStale()) return false;
    let tok = {};
    try { tok = liff.getDecodedIDToken() || {}; } catch (e) { tok = {}; }
    const prevId = currentStaffId;
    currentStaffId = (p && p.userId) || tok.sub || (activeSess && activeSess.userId) || '';
    // เปลี่ยนบัญชี LINE บนเครื่องเดิม -> ทิ้งบัตรผ่าน แคชบอร์ด และโปรไฟล์ DB ของคนก่อนทันที
    if (prevId && currentStaffId && prevId !== currentStaffId) {
      ftClearSession();
      clearViewCaches();
      clearPageCache();
      staffProfile = null;
      try { localStorage.removeItem(PROFILE_KEY); } catch (e) {}
    }
    currentStaff = (p && p.displayName) || tok.name || currentStaff || 'ผู้ใช้ LINE';
    staffPicUrl = (p && p.pictureUrl) || tok.picture || '';
    try {
      localStorage.setItem('ft_staff', currentStaff);
      localStorage.setItem('ft_staff_id', currentStaffId);
      localStorage.setItem('ft_staff_pic', staffPicUrl);
    } catch (e) {}
  } else if (activeSess && activeSess.userId) {
    // เซสชัน LINE 1 ชม. บนเบราว์เซอร์หมดแล้วหรือไม่ได้ล็อกอิน แต่มีบัตรผ่านระบบ 8 ชม. -> ใช้ตรวจสิทธิ์ต่อได้ทันที
    currentStaffId = activeSess.userId;
    if (!currentStaff) currentStaff = (staffProfile && staffProfile.name) || 'เจ้าหน้าที่';
  } else if (!liffLoggedIn) {
    // ไม่มีทั้งบัตรผ่าน 8 ชม. และไม่ได้ล็อกอิน LINE
    if (inClient) {
      // เปิดในแอป LINE ต้องล็อกอินอัตโนมัติตั้งแต่ init — ถ้าไม่ แปลว่า LIFF ID ไม่ตรงกับแอปที่เปิด
      const err = ftErr('LIFF ID ไม่ตรงกับ LIFF app ที่เปิดหน้านี้ (' + adminLiffId + ') — ตรวจ MY_LIFF_ID ใน config.js', 'liff');
      liffError = err.message;
      setAuthGateState('error', { error: err });
      return false;
    }
    // เบราว์เซอร์ภายนอก: แสดงการ์ด Login รอผู้ใช้กดเอง ห้ามเด้งไป liff.login() อัตโนมัติ
    setAuthGateState('guest');
    return false;
  } else {
    // liffLoggedIn = true แต่ไม่ได้ ID Token -> ไม่ได้เปิด scope "openid" ใน LINE Console
    const err = ftErr('ไม่ได้ ID Token — ตรวจว่าเปิด scope "openid" และ MY_LIFF_ID ใน config.js ถูกต้อง (' + adminLiffId + ')', 'liff');
    liffError = err.message;
    setAuthGateState('error', { error: err });
    return false;
  }

  // ขั้นที่ 3: ยืนยันตัวตน + ตรวจสอบบทบาท IT/Admin จริงจาก backend (getMyProfile)
  // ใช้ noRelogin: true เพื่อไม่ให้ ftCallBackend เด้งออกหน้าเว็บอัตโนมัติเมื่อ token หมดอายุ
  try {
    const res = await ftCallBackend('getMyProfile', {}, null, { noRelogin: true });
    if (isStale()) return false;

    if (res && res.status === 'success' && res.profile) {
      const role = roleOf(res.profile.role);
      if (role !== 'it' && role !== 'admin') {
        ftClearSession();
        clearViewCaches();
        staffProfile = null;
        try { localStorage.removeItem(PROFILE_KEY); } catch (e) {}
        setAuthGateState('forbidden', {
          reason: 'บัญชีนี้ไม่มีสิทธิ์ทำรายการนี้ (ผู้ใช้งานทั่วไป)',
          kind: 'forbidden',
        });
        return false;
      }

      // ยืนยันสิทธิ์ IT/Admin สำเร็จ — บันทึกโปรไฟล์จาก DB
      staffProfile = res.profile;
      try { localStorage.setItem(PROFILE_KEY, JSON.stringify(staffProfile)); } catch (e) {}
      if (staffProfile.name) {
        currentStaff = staffProfile.name;
        try { localStorage.setItem('ft_staff', currentStaff); } catch (e) {}
      }

      // แลก LINE ID Token เป็นบัตรผ่านระบบอายุ 8 ชม. (ถ้ายังไม่มี หรือเหลือเวลาน้อยกว่า 30 นาที)
      if (liffLoggedIn && lineIdToken && currentStaffId) {
        const curSess = ftGetSession();
        if (!curSess || curSess.userId !== currentStaffId || curSess.expiresAt - Date.now() < 30 * 60e3) {
          await ftCreateSession(currentStaffId);
          if (isStale()) return false;
        }
      }

      authAuthorized = true;
      setAuthExpired(false);
      return true;
    }

    // backend ปฏิเสธ (เช่น บัญชี Staff หรือยังไม่มีบัญชีในตาราง USER)
    const errMsg = (res && res.message) || 'ตรวจสอบสิทธิ์การเข้าใช้งานไม่สำเร็จ';
    const errObj = new Error(errMsg);
    const kind = ftErrorKind(errObj);
    if (kind === 'forbidden' || kind === 'noaccount') {
      ftClearSession();
      clearViewCaches();
      staffProfile = null;
      try { localStorage.removeItem(PROFILE_KEY); } catch (e) {}
      setAuthGateState('forbidden', { reason: errMsg, kind });
      return false;
    }
    setAuthGateState('error', { error: errObj });
    return false;
  } catch (e) {
    if (isStale()) return false;
    const kind = ftErrorKind(e);
    if (kind === 'auth' || kind === 'nologin') {
      // บัตรผ่าน 8 ชม. หรือ LINE Token หมดอายุ/ถูกปฏิเสธด้วย AUTH_INVALID -> ล้างเซสชันและกลับสู่การ์ด Login
      ftClearSession();
      if (inClient) {
        // ในแอป LINE ลองรีโหลดเพื่อรับ token ใหม่ 1 ครั้ง (มี cooldown กันวนลูปใน ftRelogin)
        if (ftRelogin(false)) return false;
        setAuthGateState('error', { error: e });
        return false;
      }
      // เบราว์เซอร์ภายนอก: เคลียร์ LIFF token เก่าที่หมดอายุแล้วแสดงการ์ด Login อย่างสงบ
      try { if (typeof liff !== 'undefined' && liff.isLoggedIn && liff.isLoggedIn()) liff.logout(); } catch (_) {}
      setAuthGateState('guest', { notice: 'เซสชันการเข้าสู่ระบบหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง' });
      return false;
    }
    if (kind === 'forbidden' || kind === 'noaccount') {
      ftClearSession();
      clearViewCaches();
      staffProfile = null;
      try { localStorage.removeItem(PROFILE_KEY); } catch (e2) {}
      setAuthGateState('forbidden', { reason: (e && e.message) || 'บัญชีนี้ไม่มีสิทธิ์เข้าถึงระบบ', kind });
      return false;
    }
    setAuthGateState('error', { error: e });
    return false;
  }
}

// รันด่านตรวจสิทธิ์เจ้าหน้าที่ — เปิด #adminShell และเรียก switchView() หลังผ่านสิทธิ์แล้วเท่านั้น
async function runAdminAuthGate() {
  const seq = ++authCheckSeq;
  const p = setupLiff(seq);
  liffReady = p;
  const ok = await p;
  if (seq !== authCheckSeq) return false;
  if (ok && authAuthorized) {
    setAuthGateState('authorized');
    setStaffUI();
    applyRoleUI();
    // จำ view ล่าสุดที่เปิดไว้ · เรียกหลังผ่านการยืนยันสิทธิ์เท่านั้น เพื่อไม่ให้ยิง API บอร์ด/แดชบอร์ดก่อนรู้สิทธิ์
    switchView(localStorage.getItem('ft_view') || 'board');
  }
  return ok;
}

function init() {
  setStaffUI();
  initSettingsForm();
  initBoardTools();
  $('authReloginBtn')?.addEventListener('click', ensureLogin);
  // เริ่มตรวจสอบตัวตนและสิทธิ์ผ่าน Auth Gate (ห้ามเรียก switchView() ที่นี่ก่อนผ่านด่านตรวจสิทธิ์)
  runAdminAuthGate();
}
init();
