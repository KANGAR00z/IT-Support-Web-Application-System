// ไฟล์ config.js สำหรับตั้งค่าระบบ FAST TICKET

// ยุบรวมเหลือ LIFF App ตัวเดียวใช้ร่วมกันทั้ง 3 หน้า (index.html / history.html / admin.html)
// ตั้ง Endpoint URL ใน LINE Developers Console เป็นหน้าหลักสุด (https://fast-ticket-app.darkness7256.workers.dev/)
const MY_LIFF_ID = "2010392375-KFCzC8ai";
const GAS_API_URL = "https://script.google.com/macros/s/AKfycbylMdD3PyCDA8R5ukx-yx3wjkETfSInEImCAW6Co3kAX8u670vD9mxOXh24AP2_/exec";

// API บน Cloudflare Workers (worker/) — ตั้งแล้วคำสั่งอ่าน/เขียนฐานข้อมูลไปที่นี่ (เร็วกว่า GAS หลายเท่า)
// ส่วนที่สร้าง PDF และอัปโหลด/ลบไฟล์ขึ้น Supabase Storage (สร้าง PDF / บันทึกตั๋วพร้อมรูป / ลบ PDF ร่าง) ยังไป GAS เสมอ
// ว่าง = ใช้ GAS ทั้งหมดเหมือนเดิม (ถอยกลับได้ทันทีถ้า Worker มีปัญหา)
const WORKER_API_URL = "https://fast-ticket-backend.darkness7256.workers.dev";

// คงชื่อตัวแปรเดิมไว้ชี้ไปที่ MY_LIFF_ID ตัวเดียวกัน เพื่อไม่ให้โค้ดส่วนอื่นที่อ้างชื่อเดิมเกิดข้อผิดพลาด
const ADMIN_LIFF_ID = MY_LIFF_ID;
const HISTORY_LIFF_ID = MY_LIFF_ID;