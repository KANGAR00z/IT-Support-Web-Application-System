# คู่มือการวางระบบขึ้นใช้งานจริงและการบำรุงรักษาตามวงจร SDLC — FAST TICKET

เอกสารฉบับนี้สรุปแนวทางปฏิบัติครบวงจรสำหรับนำระบบแจ้งซ่อมไอที **FAST TICKET** ของ **สำนักงานสรรพสามิตภาคที่ 9 (ครอบคลุม 7 จังหวัดภาคใต้ตอนล่าง)** ขึ้นใช้งานจริง (SDLC ระยะที่ 6: Deployment & Cutover) และการดูแลบำรุงรักษาต่อเนื่อง (SDLC ระยะที่ 7: Operations & Maintenance / MA)

---

## 1. สถาปัตยกรรมระบบบนคลาวด์ (Production Architecture)

```mermaid
flowchart LR
  U["เจ้าหน้าที่ / ผู้แจ้งผ่าน LINE OA (LIFF)"] --> FE["Cloudflare Workers Assets (DEMO/ 9 ไฟล์)"]
  FE -->|"อ่าน-เขียนปกติ / บัตรผ่าน 8 ชม."| WK["Cloudflare Worker (worker/) + Hyperdrive"]
  FE -->|"สร้าง PDF / อัปโหลดรูป / ลบถาวร / ล้างระบบ"| GAS["Google Apps Script Web App (gas/)"]
  WK -->|"PostgreSQL + Connection Pool"| DB[("Supabase PostgreSQL")]
  GAS -->|"JDBC (?prepareThreshold=0)"| DB
  GAS -->|"เก็บไฟล์ PDF / รูปอาการเสีย"| ST["Supabase Storage (fast-ticket-files)"]
  GAS -->|"สำรองรายวัน .json.gz (02:00 น.)"| DRV["Google Drive ส่วนตัว (เก็บ 30 วัน)"]
```

### รายการองค์ประกอบทั้ง 5 ส่วน
| ส่วนประกอบ | URL / ปลายทางหลัก | สถานะช่วงนำร่อง | ปลายทางเมื่อโอนย้ายให้หน่วยงาน |
| :--- | :--- | :--- | :--- |
| **Frontend (หน้าเว็บ)** | `https://fast-ticket-app.darkness7256.workers.dev` | Cloudflare บัญชีทดสอบ | Cloudflare Account กลางของ IT ภาค 9 |
| **Backend Worker (API หลัก)** | `https://fast-ticket-backend.darkness7256.workers.dev` | Cloudflare + Hyperdrive บัญชีทดสอบ | Cloudflare Worker + Hyperdrive ของภาค 9 |
| **GAS Web App (PDF/Storage/Trigger)** | `GAS_API_URL` ใน `DEMO/config.js` | Google Account บัญชีทดสอบ | Google Workspace / บัญชีกลาง IT ภาค 9 |
| **ฐานข้อมูลและไฟล์แนบ** | Supabase (`ztefjqjvpyguykcwpjdt`) | Supabase Free Tier บัญชีทดสอบ | Supabase Org ของภาค 9 (หรืออัปเกรด Pro) |
| **LINE Login / LIFF** | `MY_LIFF_ID` (`2010392375-KFCzC8ai`) | LINE Developers บัญชีทดสอบ | LINE Official Account ของสำนักงานสรรพสามิตภาคที่ 9 |

---

## 2. แผนวางระบบขึ้นใช้งานจริงแบบพร้อมกันทั้งองค์กร (SDLC Phase 6: Big Bang Deployment & Cutover)

### 2.1 เช็กลิสต์ก่อนเปิดใช้งานจริง (Pre-Launch Go / No-Go Checklist)
ต้องผ่านครบทุกข้อก่อนประกาศเปิดใช้งานในวันจริง:

1. **ความปลอดภัยและฐานข้อมูล (Supabase & Secrets)**
   - เปลี่ยนรหัสผ่านฐานข้อมูลบน Supabase Dashboard (กรณีเคยเปิดเผยรหัสเดิมระหว่างพัฒนา) และอัปเดตทั้งใน **Cloudflare Hyperdrive** กับไฟล์ลับ `gas/Code.gs` (แนะนำย้ายไปเก็บใน **GAS Script Properties** ด้วย)
   - ยืนยันว่าเปิด **RLS (Row Level Security — ระบบจำกัดสิทธิ์การเข้าถึงระดับแถว)** ครบทุกตารางหลัก (`EXCISE_OFFICE`, `BRANCH`, `DEPARTMENT`, `ISSUE_CATEGORY`, `USER`, `TICKET`, `REPAIR_HISTORY`) เพื่อกันการยิงฐานข้อมูลด้วย `anon` key โดยตรง
   - ยืนยันว่า JDBC URL ใน GAS มีพารามิเตอร์ `?prepareThreshold=0` เพื่อไม่ให้ชนกับโหมด Transaction Pooler (พอร์ต 6543) ของ Supabase
2. **การติดตั้งโค้ดล่าสุดครบทั้ง 3 จุด**
   - **SQL (`sql/`):** รันไฟล์ SQL ล่าสุดครบทุกไฟล์ (รวมถึง `2026-12-07-rename-repair-history.sql` และ `2026-12-07-trash-soft-delete.sql`)
   - **GAS (`gas/`):** วางโค้ดล่าสุดครบทุกไฟล์ (ยกเว้น `Code.gs` ที่เก็บค่าลับ) แล้วสั่ง **Deploy → Manage deployments → New version**
   - **Cloudflare Worker (`worker/`):** รัน `npx wrangler deploy` และตั้ง Secret `SESSION_SECRET` เรียบร้อย
   - **Frontend (`DEMO/`):** อัปโหลดโฟลเดอร์ `DEMO/` ครบทั้ง 9 ไฟล์ขึ้น `fast-ticket-app`
3. **ตั้งค่างานอัตโนมัติ (GAS Time-Driven Triggers)**
   - สร้างโฟลเดอร์ส่วนตัวบน Google Drive สำหรับเก็บไฟล์สำรอง (ตั้งสิทธิ์ Restricted เฉพาะผู้ดูแล) แล้วนำ ID มาใส่ใน Script Property ชื่อ `BACKUP_DRIVE_FOLDER_ID`
   - กดรันฟังก์ชัน `installDatabaseBackupTrigger()` 1 ครั้งใน GAS Editor → ตั้งสำรองฐานข้อมูลอัตโนมัติทุกวันเวลา **02:00 น.**
   - กดรันฟังก์ชัน `installTrashAutoPurgeTrigger()` 1 ครั้งใน GAS Editor → ล้างรายการในถังขยะที่หมดอายุเกิน 30 วันทุกวันเวลา **03:00 น.**
4. **การทดสอบก่อนเปิดใช้ (Pre-Cutover Verification)**
   - ทดสอบฐานข้อมูลจำลองในเบราว์เซอร์ `tests/` (ทั้งโหมด GAS และ `?target=worker`) ผ่านครบ 100%
   - รันสคริปต์ตรวจสุขภาพระบบจริง `node scripts/health-check.mjs` → ต้องได้ `[PASS]` ครบ 10/10 รายการ

### 2.2 ขั้นตอน Cutover ในวันเปิดใช้งานจริง (Big Bang Day Runbook)
ดำเนินการตามลำดับในเช้าวันเปิดใช้งาน (ใช้เวลาประมาณ 20–30 นาที):

1. **สำรองข้อมูลก่อนล้างระบบ:** เปิด GAS Editor เลือก `backupDatabaseAuto` แล้วกด Run เพื่อเก็บสำเนาล่าสุดก่อนรีเซ็ต
2. **ล้างข้อมูลทดสอบให้เริ่มนับที่ TK-1 / RH-1:** เข้าหน้าคอนโซลแอดมิน → เมนู **ตั้งค่า** → **พื้นที่อันตราย** → เลือก **ล้างทั้งหมด (ตั๋ว + ประวัติ + ไฟล์)** พิมพ์คำยืนยัน `ล้างตั๋วทั้งหมด` (ข้อมูลผู้ใช้งานและข้อมูลหลัก 7 จังหวัดจะยังคงอยู่ครบ)
3. **ตั้งสิทธิ์บัญชีผู้ดูแลระบบจริง:** ใช้เมนู **ผู้ใช้งาน** (หรือรัน `sql/set-admin.sql`) ตั้งค่าบทบาท `Admin` และ `IT` ให้เจ้าหน้าที่ IT ของสำนักงานสรรพสามิตภาคที่ 9 และลดสิทธิ์บัญชีทดสอบที่ไม่ใช้งาน
4. **ตรวจความพร้อมของข้อมูลหลัก (Master Data):** เข้าเมนู **ข้อมูลหลัก** ตรวจชื่อพื้นที่, สาขาทั้ง 7 จังหวัด, ส่วนงาน และหมวดหมู่ปัญหาให้ตรงตามโครงสร้างปัจจุบัน
5. **ตรวจสุขภาพปลายทางจริง:** รันคำสั่ง `node scripts/health-check.mjs` ยืนยันความพร้อมครั้งสุดท้าย
6. **เปิดใช้งานจริง (Go-Live):** เผยแพร่ Rich Menu (`DEMO/richmenu.png`) ใน LINE Official Account และส่งคู่มือสั้นให้เจ้าหน้าที่ทุกจังหวัดเริ่มใช้งานพร้อมกัน

### 2.3 แผนถอยกลับฉุกเฉิน (Rollback Plan)
- **กรณี Worker หรือ Hyperdrive ขัดข้อง:** ลบค่าในตัวแปร `WORKER_API_URL` ใน `DEMO/config.js` ให้เป็นค่าว่าง (`""`) แล้วอัปโหลด `DEMO/` ขึ้น `fast-ticket-app` — หน้าเว็บจะสลับกลับไปใช้ GAS ทั้งหมดโดยอัตโนมัติในไม่กี่วินาทีโดยข้อมูลไม่สูญหาย
- **กรณี Frontend เวอร์ชันใหม่มีปัญหา:** เข้า Cloudflare Dashboard → Workers (`fast-ticket-app`) → **Deployments → Rollback** กลับไปเวอร์ชันก่อนหน้า
- **กรณี GAS เวอร์ชันใหม่มีปัญหา:** เข้า Apps Script → **Deploy → Manage deployments** → เปลี่ยน Version กลับเป็นเลขก่อนหน้า
- **กรณีฐานข้อมูลเสียหายจากความผิดพลาด:** ใช้ไฟล์สำรองล่าสุด `.json.gz` จาก Google Drive (เก็บย้อนหลัง 30 วัน) กู้คืนผ่าน Supabase SQL Editor

### 2.4 ช่วงเฝ้าระวังพิเศษหลังเปิดใช้งาน (Hypercare 14 วันแรก)
- **สัปดาห์ที่ 1 (วันละ 2 รอบ เช้า-เย็น):** รัน `node scripts/health-check.mjs`, ตรวจ Executions log ใน GAS และ Cloudflare Workers Logs เฝ้าดู error แปลกปลอม, สอบถามปัญหาการแจ้งซ่อมครั้งแรกจากผู้ใช้
- **สัปดาห์ที่ 2 (วันละ 1 รอบ):** ตรวจดูว่าไฟล์สำรอง `.json.gz` ถูกสร้างทุกคืนเวลา 02:00 น., ทดลองตรวจข้อมูล Dashboard, และอัปเดตฐานความรู้วิธีแก้ไข (`REPAIR_HISTORY`) จากเคสจริงชุดแรก

---

## 3. คู่มือการโอนย้ายจากบัญชีทดสอบสู่บัญชีกลางของหน่วยงาน (Institutional Handover)

เมื่อพ้นช่วงนำร่องและพร้อมย้ายไปใช้บัญชีทางการของสำนักงานสรรพสามิตภาคที่ 9 ให้สร้างทรัพยากรใหม่และย้ายค่าดังนี้:

1. **Supabase (สร้าง Project ใหม่ใน Organization ของหน่วยงาน):**
   - รันสคริปต์สร้างตารางตั้งต้นและไฟล์ในโฟลเดอร์ `sql/` เรียงตามวันที่
   - สร้าง Bucket ชื่อ `fast-ticket-files` (เก็บไฟล์แนบ `pdfs/` และ `images/`)
   - นำเข้าข้อมูลหลัก (`EXCISE_OFFICE`, `BRANCH`, `DEPARTMENT`, `ISSUE_CATEGORY`) และบัญชี `USER` จากไฟล์สำรองล่าสุด
2. **LINE Developers & LINE Official Account (ของหน่วยงาน):**
   - สร้าง LINE Login Channel + LIFF App ใหม่ (ตั้ง Scope `openid` และ `profile`, Endpoint ชี้ไปที่ URL หน้าเว็บใหม่)
   - ได้ค่า `MY_LIFF_ID` และ `LIFF_CHANNEL_ID` (ตัวเลขหน้าเครื่องหมาย `-`)
3. **Google Account (บัญชีกลางของ IT ภาค 9):**
   - คัดลอกโปรเจกต์ GAS (ไฟล์ทั้งหมดใน `gas/`) พร้อม `gas/Code.gs` ที่ใส่ JDBC URL ของ Supabase ใหม่ + `?prepareThreshold=0`
   - ตั้ง **Script Properties** ให้ครบ: `LIFF_CHANNEL_ID`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `BACKUP_DRIVE_FOLDER_ID`
   - Deploy เป็น Web App (Execute as: Me, Who has access: Anyone) แล้วนำลิงก์ `/exec` มาอัปเดตใน `DEMO/config.js` (`GAS_API_URL`)
   - รัน `installDatabaseBackupTrigger()` และ `installTrashAutoPurgeTrigger()` บนโปรเจกต์ GAS ใหม่
4. **Cloudflare Account (ของหน่วยงาน):**
   - สร้าง Hyperdrive ชี้ไป Supabase Transaction Pooler ของหน่วยงาน
   - แก้ `worker/wrangler.jsonc` (`id` ของ Hyperdrive และ `LIFF_CHANNEL_ID`), ตั้งค่า `SESSION_SECRET` ด้วย `npx wrangler secret put SESSION_SECRET` แล้วรัน `npx wrangler deploy`
   - อัปโหลด `DEMO/` (หลังอัปเดต `MY_LIFF_ID`, `GAS_API_URL`, `WORKER_API_URL` ใน `DEMO/config.js`) ขึ้น Workers Assets และปรับรายการโดเมนใน `worker/src/index.js` (`DEFAULT_ALLOWED_ORIGINS` หรือ `ALLOWED_ORIGINS`) ให้ตรงกับ URL หน้าเว็บใหม่
5. **ทดสอบและตัดสลับ:** รัน `node scripts/health-check.mjs --frontend=<URLใหม่>` ให้ผ่านครบทุกข้อก่อนสลับ Rich Menu ของ LINE OA

---

## 4. ระบบสำรองข้อมูลอัตโนมัติและการกู้คืน (Backup, Keep-Alive & DR SOP)

- **กลไกสำรองข้อมูลอัตโนมัติ (ลดโอกาสฐานข้อมูลหยุดพักฟรี):**
  - ทุกวันเวลา **02:00 น.** GAS Trigger จะเรียก `backupDatabaseAuto()` ส่งออกทั้ง 7 ตารางเป็น JSON บีบอัด `.json.gz` เก็บในโฟลเดอร์ส่วนตัวบน Google Drive (`BACKUP_DRIVE_FOLDER_ID`) และลบไฟล์เก่าที่อายุเกิน **30 วัน** (`BACKUP_RETENTION_DAYS`)
  - ช่วยตอบโจทย์ 2 อย่างพร้อมกัน: (1) ข้อมูลส่วนบุคคลในตารางไม่หลุดขึ้น GitHub สาธารณะ และ (2) มีการเชื่อมต่อฐานข้อมูล Supabase ทุกวัน ทำให้ลดความเสี่ยงการถูกพักฐานข้อมูลอัตโนมัติ (Auto-Pause) บนแผนฟรี
- **ค่าเป้าหมายการกู้คืน (Recovery Objectives):**
  - **RPO (จุดข้อมูลสูญหายสูงสุด):** ไม่เกิน 24 ชั่วโมง (สำรองล่าสุดเวลา 02:00 น. ของวันนั้น)
  - **RTO (เวลาที่ระบบกลับมาทำงานได้):** ไม่เกิน 2 ชั่วโมง
- **ขั้นตอนการกู้คืนจากไฟล์ `.json.gz`:**
  1. ดาวน์โหลดไฟล์ `fast-ticket-backup-YYYY-MM-DD_HHmm.json.gz` ล่าสุดจาก Google Drive แล้วแตกไฟล์ด้วย `gzip -d`
  2. นำเข้าข้อมูลตามลำดับความสัมพันธ์ตาราง (ป้องกัน FK error): `EXCISE_OFFICE` → `BRANCH` → `DEPARTMENT` → `ISSUE_CATEGORY` → `USER` → `TICKET` → `REPAIR_HISTORY`
  3. ปรับค่า Sequence ของ `Ticket_ID`, `History_ID`, `Office_ID`, `Branch_ID`, `Dept_ID`, `Category_ID` ให้ตรงกับค่าสูงสุดล่าสุด (`setval`)
  4. ทดสอบเปิดหน้า Admin / Form และรัน `node scripts/health-check.mjs`

---

## 5. แผนการบำรุงรักษาตามหลัก SDLC 4 ประเภท (SDLC Phase 7: Maintenance)

### 5.1 การแก้ไขข้อบกพร่อง (Corrective Maintenance) & SLA
| ระดับความรุนแรง | ลักษณะเหตุขัดข้อง | เวลาตอบรับเบื้องต้น (Response) | เป้าหมายแก้ไขเสร็จ (Resolution) |
| :--- | :--- | :--- | :--- |
| **P1 — วิกฤติ (Critical)** | ระบบล่มทั้งระบบ แจ้งซ่อมไม่ได้ หรือเข้า Admin ไม่ได้เลย | ภายใน 15–30 นาที | ภายใน 2 ชั่วโมง (หรือสลับ Rollback ทันที) |
| **P2 — สูง (High)** | ฟีเจอร์หลักพังบางส่วน (เช่น สร้าง PDF/แนบรูปไม่ได้, Worker ช้า/ค้าง) | ภายใน 1 ชั่วโมง | ภายใน 4 ชั่วโมงทำการ |
| **P3 — ปานกลาง (Medium)** | แสดงผลคลาดเคลื่อนบนบางอุปกรณ์, ตัวกรอง/เรียงลำดับผิดพลาด | ภายใน 4 ชั่วโมงทำการ | ภายใน 2 วันทำการ |
| **P4 — ต่ำ (Low)** | ปรับคำอธิบาย ข้อความบนหน้าเว็บ สี หรือความสวยงาม | ภายใน 1 วันทำการ | รวมในรอบอัปเดตถัดไป |

### 5.2 การบำรุงรักษาเชิงป้องกัน (Preventive Maintenance Routine)
| รอบเวลา | รายการตรวจสอบและวิธีปฏิบัติ |
| :--- | :--- |
| **รายวัน (อัตโนมัติ)** | GAS Trigger รัน `backupDatabaseAuto` (02:00 น.) และ `purgeExpiredTrashAuto` (03:00 น.) |
| **รายสัปดาห์ (ทุกวันจันทร์)** | รัน `node scripts/health-check.mjs` · เช็ก GAS Executions ว่าสถานะ `Completed` ไม่มี error · ตรวจดูไฟล์ `.json.gz` ล่าสุดใน Drive |
| **รายเดือน** | ตรวจพื้นที่ใช้งาน Supabase (โควตาฟรี: DB 500 MB / Storage 1 GB) · ตรวจรายชื่อสิทธิ์ `Admin` / `IT` ในเมนู **ผู้ใช้งาน** เผื่อกรณีเจ้าหน้าที่ย้ายหรือพ้นตำแหน่ง |
| **รายไตรมาส (ทุก 3 เดือน)** | ทดสอบซ้อมกู้คืนไฟล์สำรอง `.json.gz` บน DB จำลอง/ทดสอบ · หมุนเปลี่ยน Secret (`SESSION_SECRET`, Service Role Key) เมื่อมีผู้ดูแลเปลี่ยนมือ |

### 5.3 การปรับปรุงตามสภาพแวดล้อม (Adaptive Maintenance)
- **การเปลี่ยนแปลงโครงสร้างหน่วยงาน/หมวดหมู่:** เจ้าหน้าที่ระดับ Admin แก้ไขได้เองทันทีผ่านเมนู **ข้อมูลหลัก** (ไม่ต้องแก้โค้ด)
- **การอัปเดตแพลตฟอร์มภายนอก:** ติดตามการเปลี่ยนแปลงของ LINE LIFF SDK (`sdk.js`), Cloudflare `compatibility_date`, และนโยบาย PostgreSQL/Supabase Storage

### 5.4 การพัฒนาต่อยอด (Perfective Maintenance) & Change Management
ทุกครั้งที่มีการแก้โค้ดหรือเพิ่มฟีเจอร์ใหม่ ต้องทำตามขั้นตอนควบคุมการเปลี่ยนแปลง (Change Control) นี้เสมอ:
1. แก้ไขโค้ดให้สอดคล้องกันทั้ง 3 จุดหากเปลี่ยน API/SQL (`gas/`, `worker/src/`, `tests/`)
2. รันชุดทดสอบในเบราว์เซอร์ `tests/` (ทั้ง GAS และ Worker) ให้ผ่าน **100%**
3. Deploy ตามลำดับ: SQL → GAS (New version) → Worker (`wrangler deploy`) → Frontend (`DEMO/` 9 ไฟล์)
4. รัน `node scripts/health-check.mjs` และบันทึก Git Commit พร้อมอัปเดต `RESUME.md`
5. **แผนพัฒนาต่อยอดที่แนะนำในระยะถัดไป:**
   - ย้ายถังเก็บไฟล์ Supabase (`fast-ticket-files`) จาก Public เป็น **Private Bucket + Signed URL** (ลิงก์หมดอายุอัตโนมัติ) เพื่อยกระดับการคุ้มครองข้อมูลส่วนบุคคล (PDPA)
   - เพิ่มระบบแจ้งเตือนผ่าน LINE Messaging API (Push/Notify) เมื่อมีตั๋วใหม่หรือเมื่อปิดงาน

---

## 6. โครงสร้างทีมดูแลและช่วงรับประกัน (Warranty 3 เดือน → ส่งมอบหน่วยงาน)

| ระยะเวลา | ผู้รับผิดชอบหลัก | ขอบเขตหน้าที่ |
| :--- | :--- | :--- |
| **ช่วงรับประกัน / Hypercare ร่วมกัน (เดือนที่ 1–3)** | **นักพัฒนา + เจ้าหน้าที่ IT ภาค 9** | • **IT ภาค 9 (Level 1):** รับแจ้งปัญหาจากผู้ใช้ใน 7 จังหวัด, จัดการสิทธิ์ `USER` / `Master Data`, กู้คืนรายการในถังขยะ<br>• **นักพัฒนา (Level 2/3):** แก้บั๊กโค้ด, ปรับจูน Query/Worker/GAS, ช่วยตรวจสอบ Log รายสัปดาห์ |
| **ช่วงปฏิบัติการเต็มตัว (เดือนที่ 4 เป็นต้นไป)** | **เจ้าหน้าที่ IT สรรพสามิตภาคที่ 9** | ดูแลระบบประจำวัน, ตรวจ `health-check.mjs` รายสัปดาห์, โอนย้ายบัญชีเข้าบัญชีกลางหน่วยงาน (ข้อ 3) |

### ตารางแบบฟอร์มบันทึกเหตุขัดข้อง (Incident Log Template)
| วันที่-เวลา | ผู้แจ้ง / จังหวัด | ระดับ (P1–P4) | อาการที่พบ | สาเหตุและวิธีแก้ไข | ผู้ดำเนินการ | สถานะ |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| *ตัวอย่าง: 12 ธ.ค. 69 09:10* | *ตรัง* | *P2* | *เปิดเอกสาร PDF ใน LINE ไม่ได้* | *ล้างแคช/ตรวจสอบลิงก์ Storage* | *IT ภาค 9* | *ปิดเคส* |

### ตารางบันทึกการเปลี่ยนแปลงระบบ (Change Log Template)
| วันที่ | เวอร์ชัน / Commit | สรุปการเปลี่ยนแปลง | ทดสอบ PGlite | ตรวจ `health-check.mjs` | ผู้ตรวจรับ |
| :--- | :--- | :--- | :--- | :--- | :--- |
| *ตัวอย่าง: 11 ธ.ค. 69* | *v1.0-prod* | *เปิดระบบจริง + ตั้ง Backup/Trash Trigger* | *PASS 100%* | *PASS 10/10* | *หัวหน้างาน IT* |

---

## 7. มาตรฐานการเข้ารหัสและความปลอดภัยในการส่งข้อมูล (HTTPS & Encryption)

### 7.1 การเข้ารหัสระหว่างรับ-ส่งข้อมูล (Encryption in Transit — HTTPS / TLS)
- **ทุกเส้นทางบนหน้าเว็บและ API ใช้ HTTPS/TLS:** การสื่อสารระหว่าง LINE LIFF ↔ Cloudflare Workers (`DEMO/`) ↔ Worker (`worker/`) ↔ GAS Web App (`gas/`) ↔ LINE Verify API และ Supabase Storage วิ่งผ่าน `https://` ทั้งหมด
- **บังคับ HTTPS ด้วย Header `HSTS` (`Strict-Transport-Security`):** `worker/src/index.js` ส่ง `Strict-Transport-Security: max-age=31536000; includeSubDomains` ทุกคำตอบ เพื่อให้เบราว์เซอร์จำและบังคับใช้ HTTPS เท่านั้น ป้องกันการลดระดับเป็น HTTP กลางทาง
- **การเชื่อมต่อฐานข้อมูล (DB Transport Security):**
  - **GAS → Supabase PostgreSQL:** JDBC URL ใน `gas/Code.gs` ต้องมี `sslmode=require&prepareThreshold=0` และเปิด **Enforce SSL** บน Supabase Dashboard
  - **Worker → Supabase PostgreSQL:** เชื่อมต่อผ่าน Cloudflare Hyperdrive ที่จัดการ TLS ให้ในระดับโครงสร้าง

### 7.2 การเซ็นลายเซ็นดิจิทัลและการแฮช (Signing & Hashing)
- **LINE ID Token (JWT) และแคชฝั่ง GAS:** ตรวจสอบลายเซ็นกับเซิร์ฟเวอร์ LINE โดยตรงทุกครั้ง และแฮช Token ด้วย **SHA-256** ก่อนเก็บเป็น Key ใน GAS CacheService เพื่อไม่ให้เก็บ Token ดิบ
- **บัตรผ่านระบบ 8 ชั่วโมง (`ft1.`):** ออกโดย Cloudflare Worker และเซ็นด้วย **HMAC-SHA256** (ผ่าน `crypto.subtle.sign/verify` ด้วย `SESSION_SECRET`) เก็บเฉพาะ `sub` (LINE ID) และวันหมดอายุ — แนะนำตั้ง `SESSION_SECRET` เป็นค่าสุ่มความยาวอย่างน้อย 32 ตัวอักษร

### 7.3 การเข้ารหัสขณะจัดเก็บ (Encryption at Rest) และการคุมสิทธิ์ไฟล์
- **พื้นที่จัดเก็บบนคลาวด์:** Supabase PostgreSQL และ Google Drive เข้ารหัสระดับดิสก์มาตรฐานคลาวด์โดยอัตโนมัติ (ตรวจสอบยืนยันใน Console ของผู้ให้บริการตอนส่งมอบ)
- **เหตุผลที่ไม่เข้ารหัสระดับคอลัมน์ในฐานข้อมูล (No Column Encryption):** ระบบไม่ได้เก็บเลขบัตรประชาชนหรือรหัสผ่านผู้ใช้ และการค้นหาหน้างาน Kanban ต้องใช้ `ILIKE` ค้นชื่อผู้แจ้งและอาการเสีย การเข้ารหัสระดับคอลัมน์จะทำให้ค้นหาไม่ได้และซับซ้อนเกินความจำเป็น
- **การคุมสิทธิ์ไฟล์สำรองบน Google Drive (`BACKUP_DRIVE_FOLDER_ID`):** ไฟล์ `.json.gz` ไม่ได้ใส่รหัสผ่านแยก จึงต้องตั้งสิทธิ์โฟลเดอร์เป็น **Restricted (เฉพาะผู้ดูแลระบบ)** และเปิด **2FA (การยืนยันตัวตน 2 ชั้น)** บนบัญชี Google, Cloudflare, Supabase และ GitHub ทุกบัญชี
- **แผนพัฒนาต่อยอดระดับ PDPA:** ย้ายถังเก็บไฟล์ Supabase Storage (`fast-ticket-files`) จาก Public เป็น **Private Bucket + Signed URL** (ลิงก์ชั่วคราวหมดอายุอัตโนมัติ) ในระยะถัดไป
