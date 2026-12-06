/* =============================================================================
   FAST TICKET · theme.js — สีหลักของระบบ (โหลดต่อจาก Tailwind CDN ทุกหน้า)
   -----------------------------------------------------------------------------
   brand = สีของ "การกระทำ/แบรนด์" (ปุ่มหลัก, เมนูที่เลือก, ลิงก์, โฟกัส)
   เปลี่ยนสีองค์กรทั้งระบบ = แก้ BRAND ที่นี่ที่เดียว

   ห้ามใช้ brand กับสิ่งที่สีมี "ความหมาย" — พวกนั้นใช้สีตรงๆ เพื่อไม่ให้เปลี่ยนตาม:
     สถานะตั๋ว (amber/blue/emerald) · สีหมวดหมู่ · ป้ายบทบาท
   สีเขียว LINE (#06C755) ใช้เฉพาะปุ่มที่เป็นของ LINE เอง เช่น LINE Login
   ============================================================================= */
const BRAND = {
  50: '#eff6ff', 100: '#dbeafe', 200: '#bfdbfe', 300: '#93c5fd', 400: '#60a5fa',
  500: '#3b82f6', 600: '#2563eb', 700: '#1d4ed8', 800: '#1e40af', 900: '#1e3a8a'
};

tailwind.config = { theme: { extend: { colors: { brand: BRAND } } } };

// ให้ CSS ที่เขียนเองในหน้า (<style>) ใช้สีเดียวกันได้ผ่าน var(--brand-600)
document.documentElement.style.cssText += Object.keys(BRAND)
  .map(k => `--brand-${k}:${BRAND[k]};`).join('');

// =============================================================================
// ระบบออกแบบกลางตามกฎ 60-30-10 (ห่อด้วย IIFE เพื่อไม่ให้ประกาศตัวแปรทับไฟล์อื่น)
// - 60% พื้นหลังหลัก (--ft-page: สีเทาอมฟ้าจางมาก เพื่อให้การ์ดขาวลอยเด่น)
// - 30% โครงสร้างรองและการ์ด (--ft-surface: สีขาว + ขอบบาง --ft-line + เงานุ่ม)
// - 10% สีเน้นปุ่มหลักและจุดโฟกัส (--brand-600: สีน้ำเงินหลักของระบบ)
// =============================================================================
(() => {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById('ft-design-system')) return;
  const style = document.createElement('style');
  style.id = 'ft-design-system';
  style.textContent = `
    :root {
      --ft-page: #f6f7f9;
      --ft-surface: #ffffff;
      --ft-subtle: #eff1f4;
      --ft-line: #e9ecf1;
      --ft-line-strong: #dde1e7;
      --ft-ink: #0f172a;
      --ft-ink-2: #475569;
      --ft-ink-muted: #64748b;   /* ผ่านเกณฑ์อ่านชัด WCAG AA (4.76:1 บนพื้นขาว) */
      --ft-ink-faint: #94a3b8;   /* ใช้เฉพาะข้อความตัวอย่างในช่องกรอกและของตกแต่ง */
      --ft-shadow-card: 0 1px 2px rgba(15, 23, 42, .04), 0 6px 20px -8px rgba(15, 23, 42, .08);
    }

    /* การ์ดกลางของระบบ (โครงสร้างรอง 30%) ใช้ร่วมกันทุกหน้า */
    .ft-card {
      background: var(--ft-surface);
      border: 1px solid var(--ft-line);
      border-radius: 1rem;
      box-shadow: var(--ft-shadow-card);
    }

    /* ช่องกรอกข้อมูลมาตรฐาน: ขอบนุ่ม โฟกัสด้วยวงแสงสีแบรนด์ */
    .ft-input {
      background-color: #ffffff;
      border: 1px solid var(--ft-line-strong);
      border-radius: 0.75rem;
      color: var(--ft-ink);
      transition: border-color .15s, box-shadow .15s;
    }
    .ft-input:focus {
      border-color: var(--brand-400);
      box-shadow: 0 0 0 3px var(--brand-100);
      outline: none;
    }
    .ft-input::placeholder { color: var(--ft-ink-faint); }

    /* กรอบโฟกัสชัดเจนสำหรับผู้ใช้คีย์บอร์ด (Accessibility) */
    a:focus-visible,
    button:focus-visible,
    summary:focus-visible,
    [role="button"]:focus-visible,
    [role="radio"]:focus-visible,
    [role="tab"]:focus-visible {
      outline: 2px solid var(--brand-500);
      outline-offset: 2px;
    }

    /* เคารพการตั้งค่าลดภาพเคลื่อนไหวของอุปกรณ์ (ป้องกันอาการเวียนหัว) */
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation-duration: 0.01ms !important;
        animation-iteration-count: 1 !important;
        transition-duration: 0.01ms !important;
        scroll-behavior: auto !important;
      }
    }
  `;
  document.head.appendChild(style);
})();
