---
name: fast-ticket-release
description: >-
  Run pre-release validation, browser PGlite tests (GAS + Worker targets),
  post-deploy live smoke checks, and clean Git release commits for FAST TICKET.
  Activate when testing, verifying deployments, updating RESUME.md status, or
  pushing FAST TICKET changes.
---

# FAST TICKET Release & Verification Workflow

ใช้ขั้นตอนด้านล่างนี้เมื่อต้องตรวจสอบโค้ด, ทดสอบหลังบ้านทั้ง 2 ระบบ, เช็กระบบออนไลน์จริง และจัด Commit ขึ้น Git

## 1. ตรวจโครงสร้างและไวยากรณ์ (Static & Sandbox Checks)
รันในโหมด Sandbox (`BypassSandbox: false`) ก่อนเปิดเซิร์ฟเวอร์ทดสอบ:
1. ตรวจว่า `DEMO/` มีไฟล์ครบ **9 ไฟล์** พอดี และไม่มี `KNOWLEDGE_BASE`/`KB_ID` ตกค้าง
2. รัน `node --check` กับไฟล์ JS ที่แก้ไข (`DEMO/*.js`, `worker/src/*.js`)
3. ตรวจว่าไฟล์ `gas/*.gs` ทั้ง 5 ไฟล์โหลดต่อกันใน VM เดียวได้โดยไม่ชนชื่อตัวแปรระดับบนสุด

## 2. ทดสอบฐานข้อมูล PGlite ในเบราว์เซอร์ (GAS + Worker)
> บน Windows เซิร์ฟเวอร์ทดสอบใน Sandbox จะเข้าจากเบราว์เซอร์ไม่ได้ ต้องเปิดแบบ `BypassSandbox: true` แล้วปิดทันทีหลังจบ
1. เปิด Static server ที่ชี้ไป root โปรเจกต์ (เช่น `127.0.0.1:8770`) ด้วย `BypassSandbox: true`, `IsDaemon: true`
2. เปิดผ่าน Browser subagent ทั้ง 2 โหมดและรอ `<pre id="log">` สรุปผลครบ:
   - `http://127.0.0.1:8770/tests/` → ต้องได้ `PASS` ทั้งหมด (**ไม่ยอมให้ข้ามหรือมี Failed**)
   - `http://127.0.0.1:8770/tests/?target=worker` → ต้องได้ `PASS` ทั้งหมด
3. ปิด Static server ด้วย `manage_task` (`kill`) ทันที

## 3. ลำดับการ Deploy จริง (4 ปลายทาง)
หากแก้ไขข้ามส่วน ให้ Deploy ตามลำดับนี้เสมอ:
1. **Supabase SQL:** รันไฟล์ใหม่ใน `sql/` บน SQL Editor (เช่น `2026-12-07-rename-repair-history.sql`)
2. **GAS (`gas/*.gs`):** ก๊อปวางให้ตรงไฟล์ทีละไฟล์ (ยกเว้น `Code.gs`) → **Deploy → New version** (Save อย่างเดียวไม่มีผล)
3. **Cloudflare Worker (`worker/`):** รัน `npx wrangler deploy` (หากยังไม่ได้ตั้ง `SESSION_SECRET` ให้รัน `npx wrangler secret put SESSION_SECRET`)
4. **Frontend (`DEMO/`):** อัปโหลดโฟลเดอร์ `DEMO/` (9 ไฟล์) ขึ้น `fast-ticket-app`

## 4. ตรวจระบบออนไลน์จริงหลัง Deploy (Live Smoke Check)
รันด้วย `BypassSandbox: true` (เฉพาะคำขออ่าน/เช็ก auth):
1. **Frontend:** ดึง `https://fast-ticket-app.darkness7256.workers.dev/admin.html` และ `map-data.js` → ต้องได้ HTTP 200 และมี element/ข้อมูลล่าสุดครบ (เช่น 77 อำเภอใน `DISTRICTS`)
2. **Worker & GAS:** ส่ง HTTP `POST` (`Content-Type: text/plain;charset=utf-8` เท่านั้น) พร้อม `{"action":"getRepairHistory","idToken":"invalid-smoke-check","data":{}}` ไปยังทั้ง `WORKER_API_URL` และ `GAS_API_URL` → ต้องตอบกลับเป็น JSON แจ้งปฏิเสธสิทธิ์ (`ยืนยันตัวตน LINE ไม่สำเร็จ...`) ไม่ใช่ `ไม่พบคำสั่ง` หรือหน้า HTML error

## 5. อัปเดตเอกสารและ Commit ขึ้น Git
1. อัปเดต [RESUME.md](RESUME.md) (ย้ายเฉพาะข้อที่ Deploy และตรวจผ่านจริงแล้วเท่านั้น), [README.md](README.md) และ [CLAUDE.md](CLAUDE.md)
2. ตรวจ `git status --short` ให้แน่ใจว่าไม่มี `gas/Code.gs`, `.claude/` หรือ `deliverables/`
3. แยก Commit ระหว่างชุดโค้ด/SQL/Tests และชุดเอกสาร (`RESUME.md` / `CLAUDE.md` / `README.md`) แล้ว `git push origin main`
