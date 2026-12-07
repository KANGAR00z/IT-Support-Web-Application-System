# FAST TICKET

ระบบแจ้งซ่อมอุปกรณ์เทคโนโลยีสารสนเทศผ่าน LINE
สำนักงานสรรพสามิตภาคที่ 9 (7 จังหวัดภาคใต้)

เจ้าหน้าที่แจ้งซ่อมผ่าน LINE → ระบบออกบันทึกข้อความ (PDF) อัตโนมัติ →
เจ้าหน้าที่ IT รับงานและติดตามสถานะบนกระดาน Kanban → ปิดงานแล้วบันทึกวิธีแก้ลงประวัติการแจ้งซ่อม →
ผู้แจ้งติดตามสถานะของตัวเองได้ที่หน้าประวัติ

- **Live:** <https://fast-ticket-app.darkness7256.workers.dev/>
- **สถาปัตยกรรม / ข้อห้ามในการแก้โค้ด:** [CLAUDE.md](CLAUDE.md) ← อ่านก่อนแก้
- **สถานะ / งานที่ค้าง:** [RESUME.md](RESUME.md)
- **เอกสารระบบ:** [docs/](docs/) — CRUD Modules · Data Dictionary + ER Diagram

---

## หน้าเว็บ (ใช้ LIFF App ตัวเดียวร่วมกันทั้ง 3 หน้า)

| หน้า | ผู้ใช้ | ลิงก์ผ่าน LIFF (`MY_LIFF_ID`) | ทำอะไร |
|---|---|---|---|
| `index.html` | ทุกคน | `https://liff.line.me/<MY_LIFF_ID>/` | แจ้งซ่อม · ตรวจ PDF ก่อนส่ง · จำข้อมูลผู้แจ้ง · หน้าแจ้งสำเร็จพร้อมเลขตั๋ว |
| `history.html` | ทุกคน | `https://liff.line.me/<MY_LIFF_ID>/history.html` | ดูตั๋วของตัวเอง สถานะ ผู้รับผิดชอบ วิธีแก้ไข |
| `admin.html` | IT / Admin | `https://liff.line.me/<MY_LIFF_ID>/admin.html` | แดชบอร์ด · ตารางงาน (Kanban) · ประวัติการแจ้งซ่อม · ผู้ใช้งาน · ข้อมูลหลัก · ตั้งค่า (พร้อมบัตรผ่าน 8 ชม.) |

> ตั้ง Endpoint URL ของ LIFF App ตัวหลัก (`MY_LIFF_ID`) เป็น `https://fast-ticket-app.darkness7256.workers.dev/` (ลงท้ายด้วย `/`)
> และเปิด Scopes ทั้ง `openid` และ `profile` · อย่าเพิ่งลบ LIFF App หน้าประวัติเดิมใน LINE Console เพื่อไม่ให้ QR Code บนใบแจ้งซ่อมรุ่นเก่าสแกนไม่ได้

---

## โครงสร้างโฟลเดอร์ — แบ่งตามปลายทางที่ deploy

โฟลเดอร์ในรีโปนี้ **แบ่งตามว่าไฟล์ไปอยู่ที่ไหน** ไม่ได้แบ่งตามชนิดไฟล์
ไฟล์ `.html` มีทั้งใน `DEMO/` และ `gas/` แต่ไปคนละปลายทางกัน

```
IT-Support-Web-Application-System/
├── DEMO/            → Cloudflare Worker  (ลากทั้งโฟลเดอร์อัปบน dashboard · 9 ไฟล์)
│   ├── index.html        ฟอร์มแจ้งซ่อม (LIFF · ผู้ใช้ทั่วไป)
│   ├── history.html      ประวัติการแจ้งซ่อมของตัวเอง (LIFF · ผู้ใช้ทั่วไป)
│   ├── admin.html        คอนโซลเจ้าหน้าที่ IT
│   ├── admin.js          ลอจิกของ admin.html
│   ├── common.js         helper กลาง: เรียก backend, login ใหม่อัตโนมัติ, ไอคอน, toast/dialog, skeleton
│   ├── theme.js          สีหลักของระบบ (brand) — เปลี่ยนสีองค์กรที่นี่ที่เดียว
│   ├── config.js         LIFF ID ทั้ง 3 หน้า · GAS_API_URL
│   ├── map-data.js       พิกัด SVG แผนที่ 7 จังหวัด + 77 อำเภอ (OpenGISData-Thailand)
│   └── richmenu.png      รูป Rich Menu (2500x1686)
│
├── gas/             → Google Apps Script (ก๊อปวางในตัว editor ทีละไฟล์)
│   ├── ApiRouter.gs      doPost + ตรวจ LINE ID Token + ACL → ส่งต่อ use case
│   ├── UseCases.gs       ลอจิกของแต่ละ action (ตรวจ input / transaction / คำตอบ)
│   ├── Repositories.gs   SQL ทั้งหมด (PreparedStatement)
│   ├── Infrastructure.gs connection / transaction / Supabase Storage-PDF
│   ├── Entities.gs       ค่าคงที่ (สถานะ, บทบาท, API_VERSION) + กฎตรวจค่า
│   ├── Template.html     แม่แบบบันทึกข้อความ (GAS render เป็น PDF)
│   ├── richmenu-setup.gs สคริปต์ตั้ง rich menu (รันมือครั้งเดียว)
│   └── Code.gs           🔒 รหัสผ่าน DB — gitignore ไว้ ไม่มีในรีโป
│
├── worker/          → API บน Cloudflare Workers (ทางใหม่ เร็วกว่า GAS) — วิธีทำดู worker/README.md
│
├── sql/             → รันมือใน Supabase SQL Editor (ชื่อไฟล์ขึ้นต้นด้วยวันที่ = ลำดับที่รัน)
│   ├── set-admin.sql                 ตั้ง Role ให้บัญชีแรกเป็น Admin
│   ├── 2026-10-01-hotfix.sql         sequence ของ id · ชื่อสาขา · NOT NULL · index
│   ├── 2026-10-01-ticket-dept.sql    เพิ่ม TICKET.Dept_ID (ตั๋วจำสาขาที่แจ้ง)
│   ├── 2026-10-06-section.sql        ตาราง SECTION (ส่วน) + TICKET/USER.Section_ID
│   ├── 2026-10-09-rename-org-tables.sql  BRANCH→EXCISE_OFFICE, DEPARTMENT→BRANCH,
│   │                                 SECTION→DEPARTMENT + ยกเลิกงาน (Deleted_At)
│   ├── 2026-10-10-org-hierarchy.sql  ภาค 9 เป็นแม่ของพื้นที่ · ชื่อสาขาเต็ม · ตัวเลือกสำนักงานพื้นที่
│   │                                 (ไฟล์ข้างบนรันไปแล้ว · ไฟล์ก่อน 10-09 ใช้ชื่อตารางเดิม ห้ามรันซ้ำ)
│   ├── 2026-11-02-ticket-phone.sql   TICKET.Contact_Phone (เบอร์ภายในตอนแจ้ง) — รันก่อน deploy GAS รุ่นนี้
│   ├── 2026-12-07-rename-repair-history.sql  เปลี่ยนชื่อ KNOWLEDGE_BASE (KB_ID) → REPAIR_HISTORY (History_ID)
│   └── 2026-12-07-trash-soft-delete.sql    ถังขยะ Soft Delete 30 วัน + ปรับ REPAIR_HISTORY.Ticket_ID เป็น ON DELETE SET NULL
│
├── docs/            → เอกสารระบบ (ไม่ได้ deploy)
│   ├── FAST_TICKET_CRUD_Modules.docx        CRUD / ACL / ฐานข้อมูล
│   ├── FAST_TICKET_Data_Dictionary_ERD.docx Data Dictionary + ER Diagram (มี .pdf คู่กัน)
│   └── FAST_TICKET_ERD.png                  ER Diagram ความละเอียดสูง (ใช้ในเล่มรายงาน)
│
├── deliverables/    🔒 ไฟล์ส่งงานรายวิชา (โปสเตอร์ สไลด์ กลางภาค) — gitignore ไว้
│                       มีชื่อ/รหัสนักศึกษา และรีโปเป็น public · ไม่ sync ข้ามเครื่องผ่าน git
│
├── CLAUDE.md         สถาปัตยกรรม + ข้อห้าม (อ่านก่อนแก้โค้ด)
└── RESUME.md         สถานะปัจจุบัน + งานค้าง + วิธีทำงานข้ามเครื่อง
```

> ⚠️ **`gas/Template.html` ไม่ใช่หน้าเว็บ** — GAS อ่านผ่าน
> `HtmlService.createTemplateFromFile('Template')` จากโปรเจกต์ Apps Script
> แก้ไฟล์ในรีโปอย่างเดียว **ไม่มีผล** ต้องก๊อปไปวางใน GAS แล้ว deploy ใหม่

---

## วิธี deploy

**deploy แยกกันคนละที่** — แก้ฝั่งไหนก็ deploy เฉพาะฝั่งนั้น
ถ้าแก้หลายฝั่งพร้อมกัน ลำดับคือ **SQL → GAS → Worker → Cloudflare (DEMO/)**
(GAS/Worker ที่อ้างตารางหรือคอลัมน์ใหม่จะ error ทันทีถ้ายังไม่ได้รัน SQL)

### 1. ฐานข้อมูล → Supabase

รันไฟล์ใหม่ใน `sql/` ทาง Supabase → SQL Editor · ทุกไฟล์รันซ้ำได้ไม่เสียหาย

### 2. Backend → Google Apps Script

แก้อะไรใน `gas/` → เปิดโปรเจกต์ Apps Script → ก๊อปเนื้อไฟล์ไปวางทับ →
**Deploy → Manage deployments → เปลี่ยน version เป็น New version**

ไฟล์ในโปรเจกต์ GAS ต้องมี: `ApiRouter` `UseCases` `Repositories` `Infrastructure` `Entities`
`Template` (html) `Code` (มีอยู่แล้ว ไม่ต้องแตะ) · **ห้ามมี `AdminApi.gs` ค้างอยู่** (ฟังก์ชันซ้ำกัน ตัวเก่าทับตัวใหม่)

การกด Save เฉยๆ ไม่พอ ต้อง deploy version ใหม่ URL เดิมถึงจะได้โค้ดใหม่

**ตั้งค่า Supabase Storage (ทำครั้งเดียว):**
- ไปที่ Supabase Dashboard → **Storage** → **New bucket** → ตั้งชื่อ `fast-ticket-files` และเปิด **Public bucket** (เปิดให้ดูไฟล์ผ่านลิงก์ได้เหมือนเดิม ส่วนการอัปโหลดและลบทำได้เฉพาะฝั่ง GAS ผ่านกุญแจลับเท่านั้น)

**Script Properties ที่ต้องตั้งใน Google Apps Script:**

| ชื่อ | ค่า |
|---|---|
| `LIFF_CHANNEL_ID` | Channel ID ของ **LINE Login channel** (ไม่ใช่ LIFF ID เต็ม) |
| `SUPABASE_URL` | Project URL ของ Supabase (เช่น `https://xxxx.supabase.co` ดูได้จาก Settings → API) |
| `SUPABASE_SERVICE_ROLE_KEY` | กุญแจ `service_role` (secret) จาก Settings → API (ใช้เฉพาะฝั่ง GAS ห้ามเปิดเผยในหน้าเว็บ) |
| `CHANNEL_ACCESS_TOKEN` | ใช้เฉพาะตอนตั้ง rich menu |

### 3. หน้าเว็บ → Cloudflare Worker

แก้อะไรใน `DEMO/` → ลากทั้งโฟลเดอร์ `DEMO` อัปบน Cloudflare dashboard
(Worker ชื่อ `fast-ticket-app`) · **ต้องอัปครบทั้ง 9 ไฟล์** ขาด `theme.js` = ทุกหน้าไม่มีสีหลัก

> config ของ Worker อยู่ **นอกรีโป** ทั้งหมด (ไม่มี `wrangler.toml`)

---

## ตรวจว่า backend ยังดีอยู่ไหม

```bash
curl -sL "$GAS_API_URL" -H "Content-Type: text/plain;charset=utf-8" --data-binary '{"action":"getBoard","data":{}}'
```

ต้องได้ `{"status":"error","code":"AUTH_INVALID","message":"ยืนยันตัวตน LINE ไม่สำเร็จ..."}`
— แปลว่า deploy แล้วและด่านตรวจสิทธิ์ทำงาน (ปฏิเสธคนไม่มี token = ถูกต้อง)

> อย่าใส่ `-X POST` — GAS ตอบ 302 แล้วเบราว์เซอร์จะเปลี่ยนเป็น GET
> ถ้าบังคับ POST ต่อจะได้ 411/405 ซึ่งไม่ใช่ปัญหาของ backend

**ดู log ของฟอร์มแจ้งซ่อมบนมือถือ:** เปิดด้วย `?debug=1` จะมีปุ่ม Debug Mode (ปิดด้วย `?debug=0`)

---

## เทคโนโลยี

| ส่วน | ใช้ |
|---|---|
| Frontend | LINE LIFF · HTML/JS · Tailwind CSS (CDN, ไม่มี build step) · ไอคอน Lucide (ฝัง SVG) |
| Backend | Google Apps Script (Web App) |
| Database | Supabase PostgreSQL (ต่อผ่าน JDBC · RLS เปิดทุกตาราง) |
| เก็บไฟล์ PDF / รูปแนบ | Supabase Storage (Bucket: `fast-ticket-files` · ตั๋วเก่ายังเปิดจาก Google Drive ได้) |
| Auth | LINE ID Token → verify ฝั่ง server + ACL ตามบทบาท |
| Hosting | Cloudflare Worker (static assets) |

บทบาทผู้ใช้: `Staff` (แจ้งซ่อม/ดูประวัติตัวเอง) · `IT` (รับงาน/ปิดงาน/ประวัติการแจ้งซ่อม) ·
`Admin` (ทุกอย่างของ IT + จัดการผู้ใช้ + ข้อมูลหลัก)
