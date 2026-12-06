# FAST TICKET — Workspace Guardrails

กฎเฉพาะสำหรับโปรเจกต์ FAST TICKET (อ่านควบคู่กับ [CLAUDE.md](CLAUDE.md) และ [RESUME.md](RESUME.md))

## 1. ขอบเขตไฟล์และความลับ (ห้ามละเมิด)
- โฟลเดอร์ `DEMO/` ต้องมี **9 ไฟล์เป๊ะ** (`admin.html`, `admin.js`, `common.js`, `config.js`, `history.html`, `index.html`, `map-data.js`, `richmenu.png`, `theme.js`) และไม่มีขั้นตอน build — ห้ามสร้างสคริปต์ชั่วคราวหรือไฟล์ทดสอบไว้ใน `DEMO/`
- ห้ามแก้ไข, อ่านเพื่อคัดลอกออก, หรือ commit ไฟล์ `gas/Code.gs`, `.env*`, `deliverables/` และ `.claude/`
- งาน UI ยึดกฎ **60-30-10**, ใช้ **Lucide Icons** (จาก `FT_ICONS` ใน `DEMO/common.js`) แทน Emoji ทุกหน้า และอธิบายโค้ดด้วยคอมเมนต์ภาษาไทยที่มือใหม่อ่านเข้าใจ

## 2. กฎ Dual Backend (GAS + Cloudflare Worker)
- เมื่อแก้ SQL, รูปแบบข้อมูลตอบกลับ (Payload), สิทธิ์การใช้งาน (ACL) หรือชื่อคำสั่ง API ต้องแก้ให้ตรงกันทั้ง **3 จุด**:
  1. `gas/*.gs` (`ApiRouter.gs`, `UseCases.gs`, `Repositories.gs`, `Infrastructure.gs`, `Entities.gs`)
  2. `worker/src/*.js` (`api.js`, `usecases.js`, `repo.js`)
  3. ชุดทดสอบ `tests/tests.js` (และ `tests/index.html` หากเพิ่มคำสั่ง mock)
- เมื่อเปลี่ยนรูปข้อมูลที่ตอบกลับจาก SQL ต้องเพิ่มเวอร์ชันแคชเสมอ: `READ_CACHE_PREFIX` (`gas/Infrastructure.gs`) และ key ใน `localStorage` ฝั่ง `DEMO/` (เช่น `DASH_CACHE_KEY`, `BOARD_CACHE_KEY`)

## 3. ข้อจำกัดเฉพาะของ Google Apps Script (GAS) และ Storage
- ไฟล์ใน `gas/*.gs` ใช้ global scope ร่วมกัน **ห้ามประกาศตัวแปร `const`/`let` หรือชื่อฟังก์ชันซ้ำข้ามไฟล์** และ `const` ระดับบนสุดห้ามอ้างข้ามไฟล์
- การส่งคำขอจากหน้าเว็บไป GAS (`DEMO/common.js`) ต้องใช้ `Content-Type: text/plain;charset=utf-8` เพื่อเลี่ยง CORS preflight
- `UrlFetchApp.fetch` ใน GAS **ไม่รองรับ `payload` ในเมธอด `DELETE`** — การลบหลายไฟล์บน Supabase Storage ให้ใช้ `UrlFetchApp.fetchAll` ยิง `DELETE` รายไฟล์แบบไม่มี body
- กุญแจ Supabase แบบใหม่ที่ขึ้นต้นด้วย `sb_secret_` ต้องส่งใน header `apikey` เท่านั้น ห้ามใส่ `Authorization: Bearer`

## 4. ชุดทดสอบ Mock และข้อมูลแผนที่ SVG
- ใน `tests/index.html` ตัวจำลอง `PropertiesService.getScriptProperties().getProperty(k)` ต้องคืนค่าเฉพาะคีย์ที่ระบุเท่านั้น (`return null` เป็นค่าเริ่มต้น ห้ามคืน `'CH'` แบบครอบจักรวาลเพราะจะทับค่า fallback เช่น `LEGACY_DRIVE_FOLDER_ID`)
- ห้ามเขียนพิกัดแผนที่ SVG ขึ้นมาเอง — ใช้ข้อมูลเปิดจาก `OpenGISData-Thailand` แปลงแบบ `Topological Arc Splitting` และไม่ใส่ `overflow-hidden` บนกล่องแม่ของ `.viz-tip` เพื่อไม่ให้ Tooltip ถูกตัดขอบ
