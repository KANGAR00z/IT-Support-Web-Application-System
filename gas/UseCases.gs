/* =============================================================================
   FAST TICKET · UseCases.gs — ลอจิกของแต่ละ action (ชื่อฟังก์ชัน = ชื่อ action ใน doPost)
   -----------------------------------------------------------------------------
   ทุก use case รับ (data, auth): data = ค่าจาก client (ห้ามเชื่อ) · auth = ตัวตนที่ verify แล้ว
   🔒 ผู้กระทำมาจาก auth.userId เสมอ — client ไม่เคยส่ง userId ของตัวเองมา
      ถ้าเห็นโค้ดที่รับ data.userId มาเชื่อเป็นผู้กระทำ นั่นคือช่องโหว่
      (updateUserRole รับ data.userId ได้เพราะเป็น "เป้าหมาย" และ ACL บังคับ Admin แล้ว)
   ============================================================================= */

const STALE_PAGE_MSG = 'หน้าเว็บเป็นเวอร์ชันเก่า กรุณาปิดแล้วเปิดใหม่ (หรือกดรีเฟรช)';

/* ---------------------------------------------------------------------------
   เอกสาร PDF (บันทึกข้อความราชการ)
   --------------------------------------------------------------------------- */

// ใบแจ้งซ่อมพิมพ์เลข TK ตั้งแต่ตอนให้ผู้แจ้งตรวจ (ก่อนกดยืนยัน) -> จองเลขไว้ก่อน แล้ว createTicket ใช้เลขเดียวกัน
function generateDocument(data, auth) {
  if (auth && auth.userId && isRateLimited_('gendoc', auth.userId, 20, 600)) {
    return fail_('สร้างเอกสารบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่');
  }
  const resv = reserveTicketId_(auth.userId);
  if (resv.status === 'error') return resv;
  try {
    const url = renderMemoPdf_(data || {}, resv.id);
    bumpRateLimit_('gendoc', auth.userId, 600);
    return ok_({ url: url, ticketId: resv.id });
  } catch (error) {
    logInternalError_('generateDocument', error);
    return fail_('สร้างเอกสาร PDF ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
  }
}

// key สำหรับจำเลขตั๋วที่จองไว้ — ผูกกับ reserveEpoch_() เพื่อล้างสิทธิ์เลขจองเก่าของทุกคนทันทีหลังรีเซ็ตระบบ
function resvKey_(userId) {
  return 'resv_' + reserveEpoch_() + '_' + userId;
}

// เลขที่จองไว้ของผู้ใช้คนนี้ (ยังไม่ถูกใช้) หรือออกเลขใหม่ — คืน { status, id }
function reserveTicketId_(userId) {
  const key = resvKey_(userId);
  const held = parseInt(cache_().get(key), 10) || 0;
  const r = withConn_(function (conn) {
    return ok_({ id: held && !ticketExists_(conn, held) ? held : nextTicketId_(conn) });
  });
  if (r.status === 'success') cache_().put(key, String(r.id), TICKET_RESERVE_TTL);
  return r;
}

// ลบ PDF ฉบับร่างที่ผู้แจ้งกดยกเลิก — ACL '*' (ทุกคนที่ login) จึงต้องป้องกันไม่ให้ใช้ลบเอกสารจริงหรือรูปแนบ:
// ลบได้เฉพาะไฟล์ในโฟลเดอร์ pdfs/ ของถังเก็บระบบ และต้องยังไม่มีตั๋วใบไหนอ้างถึงในฐานข้อมูล
function deleteTempPdf(data) {
  const rawUrl = String((data && data.url) || '').trim();
  const objectPath = storageObjectPath_(rawUrl);
  if (!objectPath) return fail_('ไม่พบตำแหน่งไฟล์ใน URL');
  // ตรวจซ้ำว่าลิงก์มาจาก SUPABASE_URL ของโปรเจกต์เราจริง กันคนแอบส่งโดเมนอื่นที่มีเส้นทางคล้ายกัน
  try {
    const cfg = supabaseStorageConfig_();
    if (rawUrl.indexOf(cfg.url + '/storage/v1/object/public/' + STORAGE_BUCKET + '/') !== 0) {
      return fail_('ลิงก์ไฟล์ไม่ได้มาจากถังเก็บเอกสารของระบบ');
    }
  } catch (error) {
    logInternalError_('deleteTempPdf.config', error);
    return fail_('ตรวจสอบลิงก์ไฟล์เอกสารไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
  }
  // อนุญาตให้ลบผ่านคำสั่งนี้ได้เฉพาะไฟล์เอกสาร PDF ร่างในโฟลเดอร์ pdfs/ เท่านั้น (ห้ามลบรูปใน images/)
  if (objectPath.indexOf('pdfs/') !== 0) {
    return fail_('ลบได้เฉพาะไฟล์เอกสาร PDF ชั่วคราวเท่านั้น');
  }
  const used = withConn_(function (conn) { return { used: isPdfUsedByTicket_(conn, objectPath) }; });
  if (used.status === 'error') return used;
  if (used.used) return fail_('ไฟล์นี้เป็นเอกสารของตั๋วที่บันทึกแล้ว ลบไม่ได้');
  try {
    const reason = deleteStorageFile_(objectPath);
    return reason ? fail_(reason) : ok_({ message: 'ลบไฟล์ชั่วคราวสำเร็จ' });
  } catch (error) {
    logInternalError_('deleteTempPdf.delete', error);
    return fail_('ลบไฟล์เอกสารชั่วคราวไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
  }
}

// ตรวจสอบลิงก์ docPdfUrl ที่ส่งมาจากหน้าเว็บ (ต้องเป็นลิงก์ PDF จากถัง Supabase ของระบบเท่านั้น ป้องกันการฝากลิงก์อันตราย)
function validateDocPdfUrl_(rawUrl) {
  const s = cleanText_(rawUrl);
  if (!s) return { ok: true, url: null };
  if (s.indexOf('?') !== -1 || s.indexOf('#') !== -1 || s.indexOf('..') !== -1) {
    return { ok: false, message: 'ลิงก์เอกสาร PDF ไม่ถูกต้อง (ต้องเป็นเอกสารที่สร้างจากระบบเท่านั้น)' };
  }
  const objectPath = storageObjectPath_(s);
  if (!objectPath || objectPath.indexOf('pdfs/') !== 0) {
    return { ok: false, message: 'ลิงก์เอกสาร PDF ไม่ถูกต้อง (ต้องเป็นเอกสารที่สร้างจากระบบเท่านั้น)' };
  }
  try {
    const cfg = supabaseStorageConfig_();
    const expectedPrefix = cfg.url + '/storage/v1/object/public/' + STORAGE_BUCKET + '/pdfs/';
    if (s !== expectedPrefix + objectPath.slice('pdfs/'.length)) {
      return { ok: false, message: 'ลิงก์เอกสาร PDF ไม่ถูกต้อง (ต้องเป็นเอกสารที่สร้างจากระบบเท่านั้น)' };
    }
  } catch (error) {
    return { ok: false, message: 'ตรวจสอบลิงก์เอกสาร PDF ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' };
  }
  return { ok: true, url: s };
}

/* ---------------------------------------------------------------------------
   TICKET
   --------------------------------------------------------------------------- */

// ชื่อ/ตำแหน่ง/สาขา/ส่วน เป็นข้อมูลที่ผู้แจ้งกรอกเองในฟอร์ม จึงมาจาก client ได้ตามปกติ
// ผู้แจ้ง = auth.userId (จาก idToken) ไม่ใช่ data.lineUserId — กันปลอมเป็นคนอื่น
function createTicket(data, auth) {
  const reporterId = auth && auth.userId;
  if (!reporterId) return fail_('ยืนยันตัวตนไม่สำเร็จ');
  if (isRateLimited_('ticket', reporterId, 15, 600)) {
    return fail_('แจ้งซ่อมบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่');
  }
  data = data || {};

  // หน้าเว็บรุ่นก่อน apiVersion 2: deptId = สาขา, branchId = พื้นที่ (ชื่อเดียวกันแต่ความหมายต่าง)
  // departmentId = ส่วน ทั้งสองรุ่น (id ชุดเดียวกัน)
  const v2 = data.apiVersion === API_VERSION;
  const branchId = toId_(v2 ? data.branchId : data.deptId);
  const officeId = toId_(v2 ? data.officeId : data.branchId);
  const departmentId = toId_(data.departmentId);
  const categoryId = toId_(data.categoryId);
  const issueDetail = cleanText_(data.issueDetail);
  if (!categoryId) return fail_('กรุณาเลือกหมวดหมู่ปัญหา');
  if (!issueDetail) return fail_('กรุณากรอกรายละเอียดอาการ');
  // issueDetail = "[เลขครุภัณฑ์] อาการ" — เผื่อความยาวเลขครุภัณฑ์ไว้ 60 ตัว
  if (issueDetail.length > DETAIL_MAX + 60) return fail_('รายละเอียดอาการยาวเกิน ' + DETAIL_MAX + ' ตัวอักษร');

  const pdfCheck = validateDocPdfUrl_(data.docPdfUrl);
  if (!pdfCheck.ok) return fail_(pdfCheck.message);

  // รูปอาการเสีย (ไม่บังคับ) — URL สร้างที่ server เท่านั้น ไม่รับ imageUrl จาก client
  let imageUrl = null;
  if (data.imageData) {
    const ext = IMAGE_TYPES[data.imageType];
    if (!ext) return fail_('แนบได้เฉพาะรูป JPG / PNG / WEBP');
    if (String(data.imageData).length * 3 / 4 > IMAGE_MAX_BYTES) return fail_('รูปใหญ่เกินไป — ลองถ่ายใหม่หรือเลือกรูปอื่น');
    try {
      imageUrl = saveTicketImage_(String(data.imageData), data.imageType, ext);
    } catch (error) {
      logInternalError_('createTicket.image', error);
      return fail_('บันทึกรูปภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
    }
  }

  // เลขที่จองไว้ตอนสร้างเอกสาร (เลขเดียวกับที่พิมพ์ในใบแจ้งซ่อม) — ไม่มี/ถูกใช้ไปแล้ว = ออกเลขใหม่
  const resvKey = resvKey_(reporterId);
  const reserved = parseInt(cache_().get(resvKey), 10) || 0;

  // ผู้ใช้ + ตั๋ว บันทึกพร้อมกัน — ตั๋วพังแล้วชื่อผู้ใช้ไม่ถูกเขียนทับไปครึ่งทาง
  const res = withTx_(function (conn) {
    upsertReporter_(conn, {
      userId: reporterId,
      name: cleanText_(data.displayName) || 'Unknown User',
      position: cleanText_(data.position) || 'เจ้าหน้าที่',
      branchId: branchId || 1,   // ไม่ระบุ = สำนักงานใหญ่ (คงพฤติกรรมเดิม)
      departmentId: departmentId
    });
    const ticketId = insertTicket_(conn, {
      id: reserved && !ticketExists_(conn, reserved) ? reserved : 0,
      reporterId: reporterId, officeId: officeId, branchId: branchId, departmentId: departmentId,
      categoryId: categoryId, issueDetail: issueDetail,
      imageUrl: imageUrl, docPdfUrl: pdfCheck.url, phone: cleanPhone_(data.phone)
    });
    return ok_({ message: 'สร้างรายการแจ้งซ่อมสำเร็จ', ticketId: ticketId });
  });
  // บันทึกตั๋วลงฐานข้อมูลไม่สำเร็จ -> ลบรูปที่เพิ่งอัปโหลดขึ้น Supabase Storage ทิ้งเพื่อไม่ให้ไฟล์ขยะค้าง
  if (res.status === 'error' && imageUrl) {
    try { deleteStorageFile_(storageObjectPath_(imageUrl)); } catch (e) { /* ลบไม่ได้ก็แค่เหลือไฟล์ค้าง */ }
  }
  if (res.status === 'success') {
    cache_().remove(resvKey);   // ใช้เลขที่จองแล้ว — ใบถัดไปจองใหม่
    bumpRateLimit_('ticket', reporterId, 600);
  }
  return res;
}

// คำสั่งอ่านผ่าน cachedRead_ (Infrastructure.gs): ครั้งแรกอ่าน DB แล้วเก็บไว้ ครั้งถัดไปไม่แตะ DB เลย
// ทุกคำสั่งเขียนที่สำเร็จล้างแคชทั้งหมดให้เอง (doPost -> bumpDataVersion_) ข้อมูลจึงไม่ค้าง
// ผลที่ต่างกันตามผู้ใช้ ต้องใส่ userId ในชื่อแคชเสมอ (ไม่งั้นคนหนึ่งเห็นข้อมูลของอีกคน)
// รายการที่แบ่งหน้า: ไม่แคชผลค้นหา (พิมพ์ทีไรก็คนละคำ เปลืองที่แคชเปล่าๆ)

// ตัวกรองของบอร์ดจาก client -> ค่าที่ตรวจแล้ว (Repositories.boardWhere_ ใช้ต่อ)
function boardFilter_(data, auth) {
  return {
    q: likePattern_(data.q),
    categoryId: toId_(data.categoryId),
    province: cleanText_(data.province).slice(0, 50),
    assignee: data.mine ? auth.userId : '',          // งานของฉัน = ผู้รับงานคือคนที่ login (ไม่เทียบด้วยชื่อ)
    closedDays: Math.min(toId_(data.closedDays), 3650),   // 0 = งานเสร็จทั้งหมด
    desc: data.sort !== 'old'
  };
}

// บอร์ด Kanban — แบ่งหน้าแยกแต่ละคอลัมน์ แต่ตอบครบ 3 คอลัมน์ในรอบเดียว
// data = { q, categoryId, province, mine, closedDays, sort: 'new'|'old', pageSize, pages: { 1: n, 2: n, 3: n }, facets }
// facets = แนบรายการหมวดหมู่สำหรับตัวกรอง (หน้าเว็บขอแค่ครั้งแรก)
// คำตอบ: columns[{ status, page, total, all, tickets }] — page ถูกปรับถ้าขอเกินหน้าสุดท้าย
function getBoard(data, auth) {
  data = data || {};
  const f = boardFilter_(data, auth);
  const size = pageArgs_(data).size;
  const statuses = [TICKET_STATUS.OPEN, TICKET_STATUS.IN_PROGRESS, TICKET_STATUS.CLOSED];
  const want = statuses.map(function (s) { return Math.max(1, parseInt(data.pages && data.pages[s], 10) || 1); });
  const facets = !!data.facets;

  const run = function () {
    return withConn_(function (conn) {
      const counts = countBoardTickets_(conn, f);
      const cols = statuses.map(function (s, i) {
        const c = counts[s] || { n: 0, all: 0 };
        return { status: s, page: clampPage_(want[i], size, c.n), total: c.n, all: c.all, tickets: [] };
      });
      findBoardPage_(conn, f, size, cols).forEach(function (t) {
        cols.forEach(function (c) { if (c.status === t.status) c.tickets.push(t); });
      });
      const res = { columns: cols, pageSize: size };
      if (facets) res.categories = readMasterRows_(conn, MASTER_TABLES.category, false);
      return ok_(res);
    });
  };
  // "งานของฉัน" มี userId อยู่ใน f แล้ว -> แคชแยกคนเอง
  return f.q ? run() : cachedRead_('board_' + argsKey_([f, size, want, facets]), run);
}

// แดชบอร์ด — สรุปใน SQL ทั้งหมด (Repositories.readDashboard_) ไม่ต้องโหลดตั๋วทุกใบ
// agingDays = เกณฑ์ "ค้าง" จากหน้าตั้งค่า (เก็บแยกแต่ละเบราว์เซอร์) จึงอยู่ในชื่อแคช
function getDashboard(data) {
  const agingDays = Math.min(toId_(data && data.agingDays) || 3, 30);
  return cachedRead_('dash_' + agingDays, function () {
    return withConn_(function (conn) {
      const d = readDashboard_(conn, agingDays);
      d.oldest.forEach(function (t) { t.code = ticketCode_(t.id); });
      return ok_(d);
    });
  });
}

// ACL '*' — ใครก็ดูของตัวเองได้ (หน้า "ประวัติการแจ้งซ่อม" ของผู้แจ้ง)
function getMyTickets(data, auth) {
  return cachedRead_('my_' + auth.userId, function () {
    return withConn_(function (conn) {
      return ok_({ tickets: findTicketsByReporter_(conn, auth.userId) });
    });
  });
}

// รับงาน (รอรับเรื่อง -> กำลังดำเนินการ) — ผู้รับ = auth.userId
function acceptTicket(data, auth) {
  const ticketId = toId_(data && data.ticketId);
  const staffUserId = auth && auth.userId;
  if (!ticketId)    return fail_('ไม่ได้ระบุ ticketId');
  if (!staffUserId) return fail_('ยืนยันตัวตนไม่สำเร็จ');

  return withConn_(function (conn) {
    // เช็คตัวตนก่อน เพื่อคืน error ที่อ่านรู้เรื่องแทน FK violation ดิบ + เอาชื่อไปโชว์
    const staffName = findUserName_(conn, staffUserId);
    if (staffName === null) return fail_('ยังไม่มีบัญชีเจ้าหน้าที่คนนี้ในระบบ (USER)');
    if (markTicketAccepted_(conn, ticketId, staffUserId) === 0) return fail_('ไม่พบตั๋ว ' + ticketCode_(ticketId));
    return ok_({ message: 'รับงาน ' + ticketCode_(ticketId) + ' โดย ' + staffName, assignee: staffName });
  });
}

// เปลี่ยนสถานะ (ลากการ์ด / ปิดงาน / เปิดใหม่)
function updateTicketStatus(data) {
  const ticketId = toId_(data && data.ticketId);
  const status = parseInt(data && data.status, 10);
  if (!ticketId) return fail_('ไม่ได้ระบุ ticketId');
  if (!isTicketStatus_(status)) return fail_('สถานะไม่ถูกต้อง: ' + (data && data.status));

  return withConn_(function (conn) {
    if (updateTicketStatusRow_(conn, ticketId, status) === 0) return fail_('ไม่พบตั๋ว ' + ticketCode_(ticketId));
    return ok_({ message: 'อัปเดตสถานะ ' + ticketCode_(ticketId) + ' เป็น ' + status });
  });
}

// ยกเลิกงาน (Admin เท่านั้น) — soft delete: ย้ายลงถังขยะ 30 วัน (หายจากบอร์ด/แดชบอร์ด กู้คืนได้ก่อนครบ 30 วัน)
function deleteTicket(data, auth) {
  const ticketId = toId_(data && data.ticketId);
  if (!ticketId) return fail_('ไม่ได้ระบุ ticketId');

  return withConn_(function (conn) {
    if (softDeleteTicket_(conn, ticketId, auth.userId) === 0) {
      return fail_('ไม่พบตั๋ว ' + ticketCode_(ticketId) + ' หรือถูกยกเลิกไปแล้ว');
    }
    return ok_({ message: 'ย้ายงาน ' + ticketCode_(ticketId) + ' ลงถังขยะแล้ว (เก็บไว้ ' + TRASH_RETENTION_DAYS + ' วัน)' });
  });
}

/* ---------------------------------------------------------------------------
   USER
   --------------------------------------------------------------------------- */

// data = { q, role: 'admin'|'it'|'staff' (ว่าง = ทั้งหมด), page, pageSize }
// counts = ยอดบนการ์ด KPI ของทั้งระบบ (ไม่สนตัวกรอง) · total = จำนวนที่ตรงตัวกรอง
function getUsers(data) {
  data = data || {};
  const role = cleanText_(data.role).toLowerCase();
  const f = { q: likePattern_(data.q), role: ROLE_DB_VALUE[role] ? role : '' };
  const pg = pageArgs_(data);

  const run = function () {
    return withConn_(function (conn) {
      const c = countUsers_(conn, f);
      const page = clampPage_(pg.page, pg.size, c.n);
      return ok_({
        users: findUsersPage_(conn, f, pg.size, (page - 1) * pg.size),
        total: c.n, page: page, pageSize: pg.size,
        counts: { all: c.all, admin: c.admin, it: c.it, staff: c.all - c.admin - c.it }
      });
    });
  };
  return f.q ? run() : cachedRead_('users_' + argsKey_([f, pg]), run);
}

// ข้อมูลบัญชีของตัวเอง (Topbar + หน้าตั้งค่า) — ไม่ต้องรอ getUsers (Admin-only)
function getMyProfile(data, auth) {
  return cachedRead_('prof_' + auth.userId, function () {
    return withConn_(function (conn) {
      return ok_({ profile: findProfile_(conn, auth.userId) });
    });
  });
}

// data.userId = ผู้ใช้เป้าหมาย · ผู้กระทำคือ auth (ACL ยืนยัน Admin แล้ว)
function updateUserRole(data) {
  const targetId = cleanText_(data && data.userId);
  const key = cleanText_(data && data.role).toLowerCase();
  const dbRole = ROLE_DB_VALUE[key];
  if (!targetId) return fail_('ไม่ได้ระบุ userId');
  if (!dbRole)   return fail_('บทบาทไม่ถูกต้อง: ' + key + ' (ต้องเป็น admin / it / staff)');

  return withConn_(function (conn) {
    const currentRole = findUserRole_(conn, targetId);
    if (currentRole === null) return fail_('ไม่พบผู้ใช้คนนี้ในระบบ');

    // กันแอดมินคนสุดท้ายหลุด: ลด Admin -> ไม่ใช่ Admin ต้องเหลือ Admin คนอื่น >= 1
    if (currentRole === ROLE_DB_VALUE.admin && dbRole !== ROLE_DB_VALUE.admin && countAdmins_(conn) <= 1) {
      return fail_('ต้องมีแอดมินอย่างน้อย 1 คนในระบบ — ตั้งคนอื่นเป็นแอดมินก่อนจึงจะลดสิทธิ์คนนี้ได้');
    }
    if (updateUserRoleRow_(conn, targetId, dbRole) === 0) return fail_('ไม่พบผู้ใช้คนนี้ในระบบ');
    invalidateRoleCache_(targetId);   // ไม่ล้าง = สิทธิ์ใหม่ยังไม่มีผลนานถึง 5 นาที
    return ok_({ role: dbRole });
  });
}

/* ---------------------------------------------------------------------------
   REPAIR_HISTORY (ประวัติการแจ้งซ่อม / วิธีแก้ไขปัญหา)
   --------------------------------------------------------------------------- */

// data = { q, categoryId: id | 'none' (ไม่มีหมวด) | ว่าง (ทุกหมวด), page, pageSize, facets }
// facets = แนบยอดต่อหมวดสำหรับชิพกรอง (หน้าเว็บขอตอนเข้าหน้าครั้งแรก / หลังแก้ข้อมูล)
function getRepairHistory(data) {
  data = data || {};
  const f = { q: likePattern_(data.q), categoryId: data.categoryId === 'none' ? 'none' : toId_(data.categoryId) };
  const pg = pageArgs_(data);
  const facets = !!data.facets;

  const run = function () {
    return withConn_(function (conn) {
      const total = countRepairHistory_(conn, f);
      const page = clampPage_(pg.page, pg.size, total);
      const res = {
        records: findRepairHistoryPage_(conn, f, pg.size, (page - 1) * pg.size),
        total: total, page: page, pageSize: pg.size
      };
      if (facets) res.categories = countRepairHistoryByCategory_(conn);
      return ok_(res);
    });
  };
  return f.q ? run() : cachedRead_('history_' + argsKey_([f, pg, facets]), run);
}

// ตอนปิดงานพร้อมกรอกวิธีแก้ไข — ผู้บันทึก = auth.userId
function addRepairHistory(data, auth) {
  const ticketId = toId_(data && data.ticketId);
  const resolutionText = cleanText_(data && data.resolutionText);
  if (!ticketId)       return fail_('ไม่ได้ระบุ ticketId');
  if (!resolutionText) return fail_('ไม่ได้ระบุวิธีแก้ไขปัญหา');

  return withConn_(function (conn) {
    if (insertRepairHistoryFromTicket_(conn, ticketId, resolutionText, (auth && auth.userId) || '') === 0) {
      return fail_('ไม่พบตั๋ว ' + ticketCode_(ticketId));
    }
    return ok_();
  });
}

function updateRepairHistory(data) {
  const historyId = toId_(data && data.historyId);
  const resolutionText = cleanText_(data && data.resolutionText);
  if (!historyId)      return fail_('ไม่ได้ระบุ historyId');
  if (!resolutionText) return fail_('วิธีแก้ไขปัญหาห้ามว่าง');

  return withConn_(function (conn) {
    if (updateRepairHistoryText_(conn, historyId, resolutionText) === 0) return fail_('ไม่พบประวัติการซ่อม RH-' + historyId);
    return ok_({ message: 'แก้ไขประวัติการซ่อม RH-' + historyId + ' สำเร็จ' });
  });
}

// ย้ายประวัติการซ่อมลงถังขยะ (soft delete — เก็บไว้ 30 วัน ไม่กระทบตั๋วต้นฉบับ)
function deleteRepairHistory(data, auth) {
  const historyId = toId_(data && data.historyId);
  if (!historyId) return fail_('ไม่ได้ระบุ historyId');

  return withConn_(function (conn) {
    if (deleteRepairHistory_(conn, historyId, (auth && auth.userId) || '') === 0) {
      return fail_('ไม่พบประวัติการซ่อม RH-' + historyId);
    }
    return ok_({ message: 'ย้ายประวัติการซ่อม RH-' + historyId + ' ลงถังขยะแล้ว (เก็บไว้ ' + TRASH_RETENTION_DAYS + ' วัน)' });
  });
}

/* ---------------------------------------------------------------------------
   ข้อมูลหลัก (Master Data)
   --------------------------------------------------------------------------- */

// ACL '*' — ฟอร์มแจ้งซ่อมใช้เติม dropdown
// withUsage (นับการใช้งาน) เฉพาะ Admin — ผู้แจ้งไม่ต้องใช้ และไม่ควรเห็นยอดตั๋ว/ผู้ใช้ต่อสาขา
// ฟอร์มแจ้งซ่อมเรียกทุกครั้งที่เปิด แต่ข้อมูลหลักแทบไม่เปลี่ยน -> แคชของตัวเองที่อยู่ได้นาน
// (ไม่ผูกเลขเวอร์ชันข้อมูล ไม่งั้นทุกการแจ้งซ่อม/รับงานจะล้างทิ้งไปด้วย) ล้างเฉพาะตอน Admin แก้ข้อมูลหลัก
// ชุดที่มียอดการใช้งาน (Admin) ยอดเปลี่ยนตามตั๋ว จึงใช้แคชแบบผูกเวอร์ชันแทน
// เปลี่ยนเลขเมื่อรูปข้อมูลเปลี่ยน (เช่นรัน SQL ที่แก้ชื่อ) — แคชเก่าใน CacheService อยู่ได้ถึง 6 ชม.
const MASTER_CACHE_KEY = 'master_v3';
const MASTER_CACHE_TTL = 6 * 3600;   // วินาที (สูงสุดของ CacheService) — กันค้างถ้าแก้ตรงใน Supabase

function clearMasterCache_() {
  cache_().remove(MASTER_CACHE_KEY);
}

function readMasterData_(withUsage) {
  return withConn_(function (conn) {
    return ok_({
      offices:     readMasterRows_(conn, MASTER_TABLES.office, withUsage),
      branches:    readMasterRows_(conn, MASTER_TABLES.branch, withUsage),
      departments: readMasterRows_(conn, MASTER_TABLES.department, withUsage),
      categories:  readMasterRows_(conn, MASTER_TABLES.category, withUsage)
    });
  });
}

function getMasterData(data, auth) {
  const withUsage = !!(data && data.withUsage) && getUserRole_(auth.userId) === ROLE_DB_VALUE.admin;
  if (withUsage) return cachedRead_('master_usage', function () { return readMasterData_(true); });

  const hit = cache_().get(MASTER_CACHE_KEY);
  if (hit) return JSON.parse(hit);
  const res = readMasterData_(false);
  if (res.status === 'success') {
    try { cache_().put(MASTER_CACHE_KEY, JSON.stringify(res), MASTER_CACHE_TTL); } catch (e) { /* เกิน 100KB — ข้ามแคช */ }
  }
  return res;
}

// ตรวจ + หาตาราง สำหรับคำสั่งเขียน — คืน { m } หรือ { error }
// ต้องมี apiVersion: key "branch" เคยหมายถึง "พื้นที่" หน้าเว็บรุ่นเก่าที่ยังค้างจะแก้/ลบผิดตาราง
function masterTarget_(data) {
  if (!data || data.apiVersion !== API_VERSION) return { error: STALE_PAGE_MSG };
  const m = MASTER_TABLES[data.type];
  return m ? { m: m } : { error: 'ไม่รู้จักประเภทข้อมูล' };
}

// ตรวจ + แปลงค่าที่ client ส่งมา คืน { values } หรือ { error }
function cleanMasterInput_(m, input) {
  const values = {};
  const keys = Object.keys(m.cols);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const raw = input ? input[k] : undefined;
    if (m.ints.indexOf(k) !== -1) {
      values[k] = toId_(raw) || null;
    } else {
      const s = cleanText_(raw);
      if (s.length > 100) return { error: 'ข้อความยาวเกิน 100 ตัวอักษร' };   // varchar(100) ใน DB
      values[k] = s;
    }
    if (m.required.indexOf(k) !== -1 && !values[k]) return { error: 'กรุณากรอกข้อมูลให้ครบ' };
  }
  return { values: values };
}

// กติกาโครงสร้างหน่วยงาน (ภาค -> พื้นที่ -> สาขา) — คืนข้อความ error หรือ '' ถ้าผ่าน
// id = 0 ตอนเพิ่มใหม่
function checkOrgRules_(conn, type, id, values) {
  if (type === 'office' && values.parentId) {
    // รองรับ 2 ชั้นเท่านั้น: แม่ต้องเป็นระดับบนสุด และพื้นที่ที่มีลูกอยู่แล้วจะไปสังกัดใครไม่ได้
    if (values.parentId === id) return 'สังกัดตัวเองไม่ได้';
    const parent = findOffice_(conn, values.parentId);
    if (!parent) return 'ไม่พบหน่วยงานที่สังกัด';
    if (parent.parentId) return '"' + parent.name + '" เป็นพื้นที่ในสังกัดอยู่แล้ว เลือกเป็นหน่วยงานแม่ไม่ได้ (รองรับ 2 ชั้น: ภาค → พื้นที่)';
    if (id && countChildOffices_(conn, id) > 0) return 'หน่วยงานนี้มีพื้นที่ในสังกัดอยู่ จึงย้ายไปสังกัดหน่วยงานอื่นไม่ได้';
  }
  if (type === 'branch') {
    // ชื่อสาขาเก็บเต็ม: เท่ากับชื่อพื้นที่ (ตัวสำนักงานพื้นที่เอง) หรือ "ชื่อพื้นที่ สาขา..."
    const office = findOffice_(conn, values.officeId);
    if (!office) return 'ไม่พบพื้นที่ที่เลือก';
    if (values.name !== office.name && values.name.indexOf(office.name + ' ') !== 0) {
      return 'ชื่อต้องขึ้นต้นด้วยชื่อพื้นที่ "' + office.name + '" เช่น "' + office.name + ' สาขา..."';
    }
  }
  return '';
}

function addMasterItem(data) {
  const t = masterTarget_(data);
  if (t.error) return fail_(t.error);
  const c = cleanMasterInput_(t.m, data.item);
  if (c.error) return fail_(c.error);

  return withConn_(function (conn) {
    if (masterNameExists_(conn, t.m, c.values.name, 0)) {
      return fail_('มี' + t.m.label + 'ชื่อ "' + c.values.name + '" อยู่แล้ว');
    }
    const rule = checkOrgRules_(conn, data.type, 0, c.values);
    if (rule) return fail_(rule);
    const id = insertMasterRow_(conn, t.m, c.values);
    clearMasterCache_();
    return ok_({ message: 'เพิ่ม' + t.m.label + 'สำเร็จ', id: id });
  });
}

// เปลี่ยนชื่อพื้นที่ = เปลี่ยนคำนำหน้าชื่อสาขาทั้งหมดในพื้นที่นั้นด้วย (transaction เดียว ไม่ค้างครึ่งทาง)
function updateMasterItem(data) {
  const t = masterTarget_(data);
  if (t.error) return fail_(t.error);
  const id = toId_(data.id);
  if (!id) return fail_('ไม่ได้ระบุรายการที่จะแก้ไข');
  const c = cleanMasterInput_(t.m, data.item);
  if (c.error) return fail_(c.error);

  return withTx_(function (conn) {
    if (masterNameExists_(conn, t.m, c.values.name, id)) {
      return fail_('มี' + t.m.label + 'ชื่อ "' + c.values.name + '" อยู่แล้ว');
    }
    const rule = checkOrgRules_(conn, data.type, id, c.values);
    if (rule) return fail_(rule);
    const before = data.type === 'office' ? findOffice_(conn, id) : null;
    if (updateMasterRow_(conn, t.m, id, c.values) === 0) return fail_('ไม่พบ' + t.m.label + 'ที่จะแก้ไข');
    let renamed = 0;
    if (before && before.name && before.name !== c.values.name) {
      renamed = renameBranchPrefix_(conn, id, before.name, c.values.name);
    }
    clearMasterCache_();
    return ok_({ message: 'แก้ไข' + t.m.label + 'สำเร็จ' + (renamed ? ' (เปลี่ยนชื่อสาขาตามด้วย ' + renamed + ' รายการ)' : '') });
  });
}

// ลบได้เฉพาะรายการที่ไม่มีใครอ้างถึง — ตั๋วเก่า/ผู้ใช้ต้องยังแสดงชื่อได้ถูกต้อง
function deleteMasterItem(data) {
  const t = masterTarget_(data);
  if (t.error) return fail_(t.error);
  const id = toId_(data.id);
  if (!id) return fail_('ไม่ได้ระบุรายการที่จะลบ');

  return withConn_(function (conn) {
    const inUse = countMasterRefs_(conn, t.m, id);
    if (inUse.length) {
      return fail_('ลบไม่ได้ — ' + t.m.label + 'นี้ยังถูกใช้อยู่ใน ' +
        inUse.map(function (u) { return u.label + ' ' + u.n + ' รายการ'; }).join(', '));
    }
    if (deleteMasterRow_(conn, t.m, id) === 0) return fail_('ไม่พบ' + t.m.label + 'ที่จะลบ');
    clearMasterCache_();
    return ok_({ message: 'ลบ' + t.m.label + 'สำเร็จ' });
  });
}

/* ---------------------------------------------------------------------------
   TRASH (ถังขยะ 30 วัน — Admin เท่านั้น)
   --------------------------------------------------------------------------- */

// ดึงรายการในถังขยะที่ยังไม่หมดอายุ (ภายใน 30 วัน) + ยอดคงเหลือทั้ง 2 แท็บและยอดหมดอายุ
// ไม่แคชผ่าน cachedRead_ เพื่อให้นับถอยหลัง daysLeft และสถานะหมดอายุตรงตามเวลาจริงเสมอ
function getTrash(data) {
  data = data || {};
  const rawType = cleanText_(data.type);
  const type = rawType ? rawType : 'ticket';
  if (type !== 'ticket' && type !== 'history') {
    return fail_('ประเภทข้อมูลในถังขยะไม่ถูกต้อง (ต้องเป็น ticket หรือ history)');
  }
  const q = likePattern_(data.q);
  const pg = pageArgs_(data);

  return withConn_(function (conn) {
    const counts = countTrash_(conn);
    const total = q ? countTrashItems_(conn, type, q) : (type === 'history' ? counts.history : counts.tickets);
    const page = clampPage_(pg.page, pg.size, total);
    return ok_({
      type: type,
      items: findTrashPage_(conn, type, q, pg.size, (page - 1) * pg.size),
      total: total,
      page: page,
      pageSize: pg.size,
      retentionDays: TRASH_RETENTION_DAYS,
      counts: counts
    });
  });
}

// กู้คืนตั๋วหรือประวัติการซ่อมที่อยู่ในถังขยะ (ทำได้เฉพาะรายการที่ยังไม่เกิน 30 วัน)
function restoreTrashItem(data) {
  const type = cleanText_(data && data.type);
  const id = toId_(data && data.id);
  if (type !== 'ticket' && type !== 'history') {
    return fail_('ประเภทข้อมูลในถังขยะไม่ถูกต้อง (ต้องเป็น ticket หรือ history)');
  }
  if (!id) return fail_('ไม่ได้ระบุรหัสรายการที่จะกู้คืน');

  return withTx_(function (conn) {
    const status = restoreTrashRow_(conn, type, id);
    if (status === 'not_in_trash') return fail_('ไม่พบรายการนี้ในถังขยะ');
    if (status === 'expired') {
      return fail_('รายการนี้เกินกำหนดเก็บในถังขยะ ' + TRASH_RETENTION_DAYS + ' วันแล้ว ไม่สามารถกู้คืนได้');
    }
    return ok_({
      message: 'กู้คืน' + (type === 'ticket' ? 'งาน ' + ticketCode_(id) : 'ประวัติการซ่อม RH-' + id) + ' เรียบร้อยแล้ว',
      type: type,
      id: id
    });
  });
}

// ลบรายการในถังขยะแบบถาวรรายชิ้น (หากเป็นตั๋ว จะตามลบไฟล์ PDF/รูปของตั๋วใบนั้นเท่านั้น)
function permanentDeleteTrashItem(data) {
  const type = cleanText_(data && data.type);
  const id = toId_(data && data.id);
  if (type !== 'ticket' && type !== 'history') {
    return fail_('ประเภทข้อมูลในถังขยะไม่ถูกต้อง (ต้องเป็น ticket หรือ history)');
  }
  if (!id) return fail_('ไม่ได้ระบุรหัสรายการที่จะลบถาวร');

  const dbTx = withTx_(function (conn) {
    const res = permanentDeleteTrashRow_(conn, type, id);
    if (!res || res.deleted === 0) return fail_('ไม่พบรายการนี้ในถังขยะ');
    return ok_({ deleted: res.deleted, urls: res.urls || [] });
  });
  if (!dbTx || dbTx.status === 'error') return dbTx || fail_('ลบรายการถาวรไม่สำเร็จ');

  const fileRes = type === 'ticket' && dbTx.urls.length
    ? deleteFilesByUrls_(dbTx.urls)
    : { storageDeleted: 0, driveTrashed: 0, warnings: [] };

  return ok_({
    message: 'ลบ' + (type === 'ticket' ? 'งาน ' + ticketCode_(id) : 'ประวัติการซ่อม RH-' + id) + ' ถาวรเรียบร้อยแล้ว',
    type: type,
    id: id,
    deleted: dbTx.deleted,
    storageDeleted: fileRes.storageDeleted,
    driveTrashed: fileRes.driveTrashed,
    warnings: fileRes.warnings
  });
}

// ล้างรายการในถังขยะ: purgeAll = false (เฉพาะที่หมดอายุ > 30 วัน) | true (ล้างทั้งหมดในถังขยะ)
function executePurgeTrash_(purgeAll) {
  const dbTx = withTx_(function (conn) {
    const res = purgeExpiredTrashRows_(conn, purgeAll);
    return ok_({
      urls: res.urls || [],
      ticketsDeleted: res.ticketsDeleted || 0,
      historyDeleted: res.historyDeleted || 0
    });
  });
  if (!dbTx || dbTx.status === 'error') return dbTx || fail_('ล้างข้อมูลในถังขยะไม่สำเร็จ');

  const fileRes = dbTx.urls.length
    ? deleteFilesByUrls_(dbTx.urls)
    : { storageDeleted: 0, driveTrashed: 0, warnings: [] };

  return ok_({
    message: purgeAll
      ? 'ล้างรายการในถังขยะทั้งหมดเรียบร้อยแล้ว'
      : 'ล้างรายการในถังขยะที่หมดอายุเกิน ' + TRASH_RETENTION_DAYS + ' วันเรียบร้อยแล้ว',
    all: !!purgeAll,
    ticketsDeleted: dbTx.ticketsDeleted,
    historyDeleted: dbTx.historyDeleted,
    storageDeleted: fileRes.storageDeleted,
    driveTrashed: fileRes.driveTrashed,
    warnings: fileRes.warnings
  });
}

function purgeExpiredTrash(data) {
  const purgeAll = !!(data && data.all);
  return executePurgeTrash_(purgeAll);
}

/* ---------------------------------------------------------------------------
   PURGE ALL TICKETS (ล้างตั๋ว/ประวัติตามขอบเขตใน DB + Supabase Storage + Google Drive)
   --------------------------------------------------------------------------- */

// ขั้นตอนล้างข้อมูลตามขอบเขต ('tickets' | 'history' | 'all'):
// ล้างใน DB ผ่าน Transaction ก่อน -> ถ้ารวมตั๋วด้วยค่อยรีเซ็ตเลขจองและล้าง Storage/Drive
function executePurgeAllTickets_(scope) {
  const target = PURGE_SCOPES[scope] ? scope : 'all';
  const purgeTicketFiles = target === 'tickets' || target === 'all';

  const dbTx = withTx_(function (conn) {
    const urls = purgeTicketFiles ? findAllTicketFileUrls_(conn) : [];
    const counts = purgeAllTicketsAndHistory_(conn, target);
    return ok_({ urls: urls, ticketsDeleted: counts.ticketsDeleted, historyDeleted: counts.historyDeleted });
  });
  if (!dbTx || dbTx.status === 'error') return dbTx || fail_('ล้างข้อมูลในฐานข้อมูลไม่สำเร็จ');

  let storageRes = { deleted: 0, errors: [] };
  let driveRes = { trashed: 0, errors: [] };

  if (purgeTicketFiles) {
    // เปลี่ยนเลขรอบจองตั๋วทันที เพื่อไม่ให้ใครส่งตั๋วด้วยเลขเก่าที่จองค้างไว้ก่อนล้างระบบ
    bumpReserveEpoch_();

    try {
      storageRes = purgeStorageFiles_(dbTx.urls);
    } catch (e) {
      storageRes = { deleted: 0, errors: ['ล้างไฟล์ใน Supabase Storage ไม่สำเร็จ: ' + (e.message || e.toString())] };
    }

    try {
      driveRes = purgeDriveFiles_(dbTx.urls);
    } catch (e) {
      driveRes = { trashed: 0, errors: ['ล้างไฟล์ใน Google Drive ไม่สำเร็จ: ' + (e.message || e.toString())] };
    }
  }

  const warnings = [].concat(storageRes.errors || [], driveRes.errors || []);
  const msgByScope = {
    tickets: 'ล้างข้อมูลรายการตั๋วและไฟล์แนบทั้งหมดเรียบร้อยแล้ว',
    history: 'ล้างข้อมูลประวัติการซ่อมทั้งหมดเรียบร้อยแล้ว',
    all:     'ล้างข้อมูลตั๋วทั้งหมดเรียบร้อยแล้ว'
  };
  return ok_({
    message: msgByScope[target],
    scope: target,
    ticketsDeleted: dbTx.ticketsDeleted,
    historyDeleted: dbTx.historyDeleted,
    storageDeleted: storageRes.deleted,
    driveTrashed: driveRes.trashed,
    warnings: warnings
  });
}

// API สำหรับหน้า Admin -> ตั้งค่า (ACL บังคับเฉพาะ Admin และต้องส่งคำยืนยันตรงกับขอบเขตที่เลือก)
function purgeAllTickets(data) {
  const scope = data && data.scope ? String(data.scope).trim() : 'all';
  const cfg = PURGE_SCOPES[scope];
  if (!cfg) return fail_('ขอบเขตการล้างข้อมูลไม่ถูกต้อง');
  const phrase = cleanText_(data && data.confirmText);
  if (phrase !== cfg.confirmText) {
    return fail_('กรุณาพิมพ์คำยืนยัน "' + cfg.confirmText + '" ให้ถูกต้อง');
  }
  return executePurgeAllTickets_(scope);
}

// ฟังก์ชันสำหรับสั่งล้างตั๋วทั้งหมดจากหน้า Google Apps Script Editor โดยตรง
// วิธีใช้: เลือก resetAllTicketsManual จากเมนูฟังก์ชันด้านบนแล้วกด Run (ดูผลลัพธ์ใน Execution log)
function resetAllTicketsManual() {
  try {
    const res = executePurgeAllTickets_('all');
    if (res && res.status === 'success') bumpDataVersion_();
    if (typeof Logger !== 'undefined' && Logger.log) Logger.log(JSON.stringify(res, null, 2));
    return res;
  } finally {
    closeRequestConn_();
  }
}

// ฟังก์ชันอัตโนมัติสำหรับล้างรายการในถังขยะที่หมดอายุเกิน 30 วัน (เรียกผ่าน Trigger รายวัน หรือกด Run เองใน Editor)
function purgeExpiredTrashAuto() {
  try {
    const res = executePurgeTrash_(false);
    if (res && res.status === 'success' && (res.ticketsDeleted > 0 || res.historyDeleted > 0)) {
      bumpDataVersion_();
    }
    if (typeof Logger !== 'undefined' && Logger.log) Logger.log(JSON.stringify(res, null, 2));
    return res;
  } finally {
    closeRequestConn_();
  }
}

// ติดตั้ง Trigger ให้ purgeExpiredTrashAuto ทำงานอัตโนมัติทุกวันเวลา ~03:00 น. (กด Run ครั้งเดียวจาก GAS Editor)
function installTrashAutoPurgeTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'purgeExpiredTrashAuto') {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('purgeExpiredTrashAuto')
    .timeBased()
    .everyDays(1)
    .atHour(3)
    .create();
  if (typeof Logger !== 'undefined' && Logger.log) {
    Logger.log('ติดตั้ง Trigger ล้างถังขยะหมดอายุอัตโนมัติ (purgeExpiredTrashAuto) ทุกวันเวลา 03:00 น. เรียบร้อยแล้ว');
  }
}

// ฟังก์ชันสำรองข้อมูลฐานข้อมูลทั้งหมดเป็น JSON บีบอัด (.json.gz) ลงโฟลเดอร์ Google Drive ส่วนตัวทุกวัน
// ช่วยเก็บสำเนาปลอดภัยแยกจาก GitHub สาธารณะ และช่วยให้ฐานข้อมูล Supabase มีการเรียกใช้งานสม่ำเสมอ (Keep-Alive)
function backupDatabaseAuto() {
  try {
    const dbRes = withConn_(function (conn) {
      return ok_({ snapshot: exportAllTables_(conn) });
    });
    if (!dbRes || dbRes.status === 'error') {
      const errOut = dbRes || fail_('อ่านข้อมูลสำหรับสำรองไม่สำเร็จ');
      if (typeof Logger !== 'undefined' && Logger.log) Logger.log(JSON.stringify(errOut, null, 2));
      return errOut;
    }
    let driveRes;
    try {
      driveRes = saveDatabaseBackupToDrive_(dbRes.snapshot);
    } catch (e) {
      logInternalError_('backupDatabaseAuto.drive', e);
      const errOut = fail_(e && e.message ? e.message : 'บันทึกไฟล์สำรองลง Google Drive ไม่สำเร็จ');
      if (typeof Logger !== 'undefined' && Logger.log) Logger.log(JSON.stringify(errOut, null, 2));
      return errOut;
    }
    const out = ok_({
      message: 'สำรองฐานข้อมูลลง Google Drive เรียบร้อยแล้ว: ' + driveRes.fileName,
      fileName: driveRes.fileName,
      fileId: driveRes.fileId,
      pruned: driveRes.pruned,
      counts: dbRes.snapshot.counts
    });
    if (typeof Logger !== 'undefined' && Logger.log) Logger.log(JSON.stringify(out, null, 2));
    return out;
  } finally {
    closeRequestConn_();
  }
}

// ติดตั้ง Trigger ให้ backupDatabaseAuto ทำงานอัตโนมัติทุกวันเวลา ~02:00 น. (ก่อนเวลาล้างถังขยะ 03:00 น.)
function installDatabaseBackupTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'backupDatabaseAuto') {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('backupDatabaseAuto')
    .timeBased()
    .everyDays(1)
    .atHour(2)
    .create();
  if (typeof Logger !== 'undefined' && Logger.log) {
    Logger.log('ติดตั้ง Trigger สำรองฐานข้อมูลอัตโนมัติ (backupDatabaseAuto) ทุกวันเวลา 02:00 น. เรียบร้อยแล้ว');
  }
}
