# FAST TICKET — สถานะปัจจุบัน / งานค้าง

> อัปเดตล่าสุด: 2026-12-07
> ไฟล์นี้ sync ข้ามเครื่องผ่าน git — รัน `git pull` ก่อนเริ่มทุกครั้ง

## วิธีทำงานข้ามเครื่อง (PC ↔ laptop) — สำคัญ
ทำงานใน git clone **ที่เดียว**: `IT-Support-Web-Application-System/`
รอบทำงาน: `git pull` → แก้ไฟล์ → `git commit` → `git push`
อีกเครื่องแค่ `git pull` — **ห้ามก๊อปไฟล์ข้ามโฟลเดอร์/เครื่องเด็ดขาด** (ต้นเหตุไฟล์เพี้ยน)

> โครงสร้างโฟลเดอร์ + ขั้นตอน deploy ดู [README.md](README.md) · ข้อห้ามในการแก้โค้ด ดู [CLAUDE.md](CLAUDE.md)

---

## ✅ deploy แล้ว (2026-12-07)
- [x] **1. รัน SQL `sql/2026-12-07-rename-repair-history.sql` บน Supabase** — เปลี่ยนชื่อตาราง `KNOWLEDGE_BASE` (`KB_ID`) → `REPAIR_HISTORY` (`History_ID`) แล้ว
- [x] **2. อัปเดตและ Deploy `gas/*.gs`** — รองรับ `REPAIR_HISTORY`, Supabase Storage, ถังขยะ 30 วัน + ล้างแยกขอบเขต และยอดรายสาขา `branches` (`READ_CACHE_PREFIX = 'rd7_'` · เติม `?prepareThreshold=0` ใน JDBC URL พอร์ต 6543 ของ `Code.gs` แล้ว)
- [x] **3. Deploy Cloudflare Worker `fast-ticket-backend`** — รองรับ `REPAIR_HISTORY`, `getRepairHistory` และยอดรายสาขา `branches`
- [x] **4. อัปโหลด `DEMO/` (9 ไฟล์) ขึ้น `fast-ticket-app`** — หน้าตาใหม่ทั้ง 3 หน้า, ประตูเข้า Admin, LIFF App ตัวเดียว, PDF.js, เมนู `history`, ปุ่มล้างตั๋ว (Admin) และแผนที่ Dashboard 7 จังหวัด 77 อำเภอ + ซูมดูรายสาขา
- [x] **5. ตั้งค่า LIFF (`MY_LIFF_ID` = `2010392375-KFCzC8ai`)** — Endpoint URL เป็น `https://fast-ticket-app.darkness7256.workers.dev/` และเปิด scope `openid` + `profile` แล้ว
- [x] **6. ตั้งค่า `SESSION_SECRET` ใน Cloudflare Worker (`fast-ticket-backend`)** — เปิดใช้งานบัตรผ่านระบบ 8 ชม. (`createSession`) แล้ว
- [x] **7. ระบบถังขยะ Soft Delete 30 วัน + แยกล้างข้อมูล 3 ขอบเขต** — รัน SQL `sql/2026-12-07-trash-soft-delete.sql` และ Deploy GAS/Worker/DEMO ครบแล้ว

## ⚠️ ค้างตั้งค่า / ความปลอดภัย
- [ ] **ตั้งเวลาลบถังขยะอัตโนมัติรายวันใน GAS** — เปิด Apps Script Editor แล้วกด Run ฟังก์ชัน `installTrashAutoPurgeTrigger()` 1 ครั้ง (เพื่อให้ลบรายการเกิน 30 วันพร้อมไฟล์อัตโนมัติทุกวันเวลา 03:00 น.)
- [ ] **เปลี่ยนรหัสผ่าน DB Supabase** + ย้ายออกจาก `Code.gs` ไป Script Properties + อัปเดต Hyperdrive (`npx wrangler hyperdrive update <id> --origin-password="..."`)

## ✅ deploy แล้ว (งาน 2026-11-02 ถึง 11-03)
- [x] Deploy ครบถึง 2026-11-10: SQL `2026-11-02-ticket-phone.sql` · GAS (รวม `Template.html` ใบแจ้งซ่อม A4) · Worker `fast-ticket-backend` · `DEMO` ตรงกับ repo · ลบ Worker เก่า `fast-ticket-api` แล้ว
- [ ] ทดสอบจริงในแอป LINE: แจ้งซ่อมพร้อมรูป 1 ใบ → PDF ต้องมีรูปขวากล่องอาการ และเป็นหน้าเดียว

## สถานะ: ใช้งานได้ครบ (2026-12-07)

**งานล่าสุด (2026-12-06 ถึง 12-07)**
- **ถังขยะ Soft Delete 30 วัน + แยกล้างข้อมูล 3 ขอบเขต (`tickets` / `history` / `all`)** — เพิ่ม `Deleted_At`/`Deleted_By` และปรับ `REPAIR_HISTORY.Ticket_ID` เป็น nullable `ON DELETE SET NULL` (`sql/2026-12-07-trash-soft-delete.sql`), เพิ่มคำสั่ง `getTrash` / `restoreTrashItem` / `permanentDeleteTrashItem` / `purgeExpiredTrash` / `purgeExpiredTrashAuto`, เมนู `#navTrash` + หน้า `#viewTrash` (นับถอยหลัง 30 วัน, กู้คืน, ลบถาวรพร้อมไฟล์เฉพาะใบ) และแยก 3 ปุ่มใน `#settingsDangerCard`
- **แผนที่ Dashboard 7 จังหวัด + 77 อำเภอ + ซูมดูรายสาขา (`OpenGISData-Thailand`)** — แปลงขอบเขตจริง 7 จังหวัด 77 อำเภอด้วย `Topological Arc Splitting` (`DEMO/map-data.js`) แยกชั้นเส้นขอบจังหวัด-อำเภอ ปุ่มเปิด/ปิดเส้นอำเภอ คลิกซูมเข้าจังหวัดเพื่อดูชื่ออำเภอ พร้อมยอดแยกตามสาขาจาก `branches` ใน `getDashboard` (`gas` + `worker`)
- **เปลี่ยนชื่อตาราง `KNOWLEDGE_BASE` → `REPAIR_HISTORY` (`History_ID`) ทั้งระบบ** (`sql/2026-12-07-rename-repair-history.sql`) + เปลี่ยนคำสั่ง API เป็น `getRepairHistory` / `addRepairHistory` / `updateRepairHistory` / `deleteRepairHistory`
- **ฟังก์ชันล้างตั๋วทั้งหมด (DB + Supabase Storage + Google Drive)** — เพิ่มปุ่มใน Admin → ตั้งค่า (เฉพาะ Admin + พิมพ์คำยืนยัน) และ `resetAllTicketsManual()` ใน Apps Script · ลบ `REPAIR_HISTORY` + `TICKET` รีเซ็ตเลขเริ่ม `TK-1` ใหม่ (คง `USER` และข้อมูลหลักไว้) + ล้าง `pdfs/`/`images/` ใน Supabase Storage + ย้ายไฟล์ในโฟลเดอร์ Drive เก่าลงถังขยะ
- **ออกแบบ UX/UI ใหม่ทั้ง 3 หน้า** — ระบบออกแบบกลางใน `theme.js` (กฎ 60-30-10 · `.ft-card` · `.ft-input` · focus-visible · reduced-motion) ·
  ฟอนต์ IBM Plex Sans Thai ทุกหน้า · ฟอร์มแจ้งซ่อมแบ่ง 2 การ์ด + **ปุ่มเลือกหมวดหมู่แตะครั้งเดียว** · หน้าประวัติมีจุดสี+ไอคอนบอกสถานะ ·
  แถบเมนูล่างของ admin เป็น flex (IT ไม่มีช่องว่าง) · แก้ตัวอักษรจางที่ไม่ผ่านเกณฑ์อ่านชัด
- **ประตูเข้า Admin** (`#adminAuthGate`) — ไม่เห็นคอนโซลจนยืนยันสิทธิ์ IT/Admin · บัญชีทั่วไปเห็นหน้า "ไม่มีสิทธิ์" พร้อม LINE User ID ให้คัดลอก
- **LIFF App ตัวเดียว** (`MY_LIFF_ID`) ใช้ทั้ง 3 หน้า + บัตรผ่านระบบ 8 ชม. (Worker เซ็น HMAC-SHA256 · อ่านบทบาทสดจาก DB ทุกคำขอ) + ปุ่มออกจากระบบ
- **ย้ายไฟล์ PDF/รูปแนบ จาก Google Drive → Supabase Storage** (ตั๋วเก่ายังเปิดจาก Drive ได้) · ดูตัวอย่าง PDF ด้วย PDF.js ทุกอุปกรณ์
- ทดสอบ: GAS `173/173` · Worker `135/135` (PGlite ใน `tests/`)

**ผู้ใช้ทั่วไป (LINE)**
- แจ้งซ่อม → สร้างใบแจ้งซ่อม PDF (A4 หน้าเดียว: โลโก้กรมสรรพสามิต, เลข TK + QR ติดตาม, รูปอาการเสีย,
  ช่องผู้บังคับบัญชา/IT/รับมอบคืน) → ตรวจก่อนยืนยัน → หน้าแจ้งสำเร็จพร้อมเลขตั๋ว (เลขเดียวกับในใบ)
- แนบรูปอาการเสีย (ย่อในเครื่อง) · อาการไม่เกิน 400 ตัวอักษร + ตัวนับ · บอกข้อผิดพลาดใต้ช่อง
- จำข้อมูลผู้แจ้งและข้อความที่พิมพ์ค้างไว้ (ผูก LINE userId)
- ดูประวัติ: งานค้างขึ้นก่อน · แถบขั้นตอน · กรองตามสถานะ · ปุ่มแจ้งซ่อมใหม่

**เจ้าหน้าที่ IT / Admin**
- แดชบอร์ด (KPI, SLA, กราฟแนวโน้ม, แผนที่ 7 จังหวัด 77 อำเภอ + ซูมดูรายสาขา, ตั๋วค้าง)
- ตารางงาน Kanban: รับงาน / ปิดงานพร้อมบันทึกวิธีแก้ / เปิดใหม่ · การ์ดแสดงสาขาและส่วนที่แจ้ง
  · Admin ยกเลิกงานได้ (soft delete — ข้อมูลและ PDF ยังอยู่)
  · กดการ์ด = แผงรายละเอียด (รูป, เบอร์โทรผู้แจ้ง, ลำดับเวลา, เอกสาร) · มือถือแสดงทีละคอลัมน์ผ่านแท็บสถานะ
- โหลดไม่สำเร็จ = หน้าสถานะ (ไอคอน + สาเหตุ + คำแนะนำ) ไม่มีข้อมูลตัวอย่าง · IT ไม่เห็นเมนู/ปุ่มที่เป็นของ Admin
- ประวัติการแจ้งซ่อม (CRUD วิธีแก้ไขปัญหา)
- ผู้ใช้งาน (เปลี่ยนบทบาท — Admin เท่านั้น)
- ข้อมูลหลัก: พื้นที่ / สาขา / ส่วน / หมวดหมู่ (CRUD — Admin เท่านั้น · ลบได้เฉพาะที่ไม่มีใครใช้)

**ระบบ**
- Auth: LINE ID Token ตรวจฝั่ง server + ACL ทุก action · login ใหม่อัตโนมัติเมื่อ token หมดอายุ
- DB: EXCISE_OFFICE (พื้นที่) → BRANCH (สาขา) · DEPARTMENT (ส่วน) · RLS เปิดทุกตาราง · คอลัมน์สำคัญ NOT NULL ·
  ตั๋วจำสาขาและส่วนที่แจ้ง (`TICKET.Branch_ID`, `TICKET.Dept_ID`)
- Backend: แยกเป็น 5 ไฟล์ตาม Clean Architecture (Router / UseCases / Repositories / Infrastructure / Entities)
- **Backend ทางใหม่ (2026-11-02):** Cloudflare Worker `fast-ticket-backend` (`worker/`) ต่อ DB ผ่าน Hyperdrive —
  คำสั่งอ่าน/เขียน DB ทั้งหมด · GAS เหลือ สร้าง PDF / แจ้งซ่อม (รูปลง Supabase Storage) / ลบ PDF ร่าง ·
  ถอยกลับ = `WORKER_API_URL = ""` ใน `DEMO/config.js` · ทดสอบ `tests/` (GAS 173) + `tests/?target=worker` (135)

- ผังหน่วยงาน: ภาค 9 → พื้นที่ → สาขา (dropdown เรียงตามผัง ชื่อสาขาย่อ · เลือกตัวสำนักงานพื้นที่ได้ทุกจังหวัด)
- ความเร็ว: connection เดียว/request · แคชผลอ่านใน CacheService · หน้าประวัติโชว์ข้อมูลที่จำไว้ก่อน · timeout + ลองซ้ำ
- แบ่งหน้าที่ DB (2026-10-12): ตารางงาน (ทีละ 20 ต่อคอลัมน์) · ประวัติการแจ้งซ่อม · ผู้ใช้งาน — โหลดหน้าถัดไปรอไว้ ·
  แดชบอร์ดสรุปใน SQL · แต่ละเมนูโหลดเฉพาะตอนเปิดดู
- UI: ระบบออกแบบกลาง (`theme.js`) · ไอคอน Lucide outline · toast/dialog · skeleton ระหว่างโหลด
- เอกสาร: `docs/` (CRUD, Data Dictionary + ERD) · ไฟล์ส่งงานรายวิชาอยู่ `deliverables/` (ไม่ขึ้น git)

---

## ค้างอยู่ / ยังไม่มี

### ความปลอดภัย (ควรทำก่อนเปิดใช้จริง)
- [ ] **เปลี่ยนรหัสผ่าน DB Supabase** + ย้ายจาก `Code.gs` ไป Script Properties
      (รหัสเดิมเคยถูกวางในแชทและเห็นในภาพหน้าจอ terminal · ขั้นตอนอยู่ในคอมเมนต์ท้าย `Code.gs`) — เจ้าของโปรเจกต์เลือกทำเอง
      · เปลี่ยนแล้วต้องอัปเดต Hyperdrive ด้วย: `npx wrangler hyperdrive update <id> --origin-password="..."`

### ฟีเจอร์ที่ยังไม่มี
- [ ] **แจ้งเตือนผ่าน LINE** — ผู้แจ้งไม่รู้ว่ารับงาน/ปิดงานแล้วจนกว่าจะเปิดหน้าประวัติ · IT ไม่รู้ว่ามีตั๋วใหม่
- [ ] **Rich Menu** — `DEMO/richmenu.png` (4 ปุ่ม: แจ้งซ่อม / ประวัติ / อื่นๆ / Admin) ยังไม่ตรงกับ
      `gas/richmenu-setup.gs` (2 เมนู · ยังไม่ใส่ ID รูป) · ปุ่ม "อื่นๆ" ยังไม่กำหนดหน้าที่
- [x] แนบรูปตอนแจ้งซ่อม + เก็บเบอร์ภายใน (2026-11-02) — **ต้องรัน `sql/2026-11-02-ticket-phone.sql` ก่อน deploy GAS**
- [ ] ส่งออกรายงาน (Excel/CSV รายเดือน)
- [ ] ประวัติการเปลี่ยนสถานะ (ใครปิด/เปิดใหม่ เมื่อไหร่) — ตอนนี้รู้แค่ผู้รับงานล่าสุด

### เอกสาร (ส่งรายวิชา)
- [ ] คู่มือผู้ใช้ (พนักงานแจ้งซ่อม / เจ้าหน้าที่ IT)
- [ ] เอกสารผลการทดสอบ (test cases)

### เลื่อนไว้ (มีแผนแล้ว)
- [x] **ความเร็ว (2026-10-09)** — หน้าประวัติโชว์ข้อมูลที่จำไว้ทันที + อัปเดตเบื้องหลัง · timeout 25/60 วิ
      + ลองซ้ำคำสั่งอ่าน 1 ครั้ง · ข้อความ error ภาษาไทยแทน "Failed to fetch" · แคชข้อมูลหลักใน CacheService ·
      preconnect · โหลดประวัติพร้อม getProfile
- [x] **จูน backend (2026-10-09)** — connection เดียวต่อ request · แคชผลอ่านทุกตัวใน CacheService (ล้างอัตโนมัติ
      เมื่อมีการเขียน) · แคชผลตรวจ LINE token จนหมดอายุ — คาดว่าเหลือ ~1.6-2.2 วิ/request (เพดานของ GAS)
- [x] **ย้าย API ไป Cloudflare Worker (2026-11-02)** — `worker/` + Hyperdrive (ดู `worker/README.md`) ·
      ยังไม่ได้วัดความเร็วจริงเทียบกับ GAS
- [ ] (optional) wrangler config สำหรับหน้าเว็บ (`fast-ticket-app`) เพื่อ deploy `DEMO` ด้วยคำสั่งแทนการลากมือ
- [ ] (optional) โดเมน `.com` แทน `.workers.dev` — ต้องซื้อโดเมน + แก้ Endpoint URL ของ LIFF ทั้ง 3 ตัว

---

## ข้อควรรู้ก่อน demo
- **Supabase แพ็กเกจฟรีหยุดโปรเจกต์อัตโนมัติถ้าไม่มีใช้งาน 7 วัน** → เข้า dashboard กด Restore ก่อน demo
  (แพ็กเกจฟรีไม่มี backup ย้อนหลัง)
- ทดสอบบนมือถือ: เปิดฟอร์มด้วย `?debug=1` จะมีปุ่ม Debug Mode ดู log ได้
- เพิ่มพื้นที่ใหม่แล้วไม่ขึ้นในฟอร์ม = ปกติ ต้องมีสาขาในพื้นที่นั้นอย่างน้อย 1 สาขาก่อน
