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

      /* ค่ากลางความเร็วและจังหวะแอนิเมชัน (ขยับเฉพาะ transform/opacity เพื่อความลื่น 60fps) */
      --ft-dur-fast: 120ms;
      --ft-dur-enter: 220ms;
      --ft-dur-exit: 150ms;
      --ft-dur-smooth: 280ms;
      --ft-ease-out: cubic-bezier(0.22, 1, 0.36, 1);
      --ft-ease-in: cubic-bezier(0.4, 0, 1, 1);
      --ft-ease-spring: cubic-bezier(0.34, 1.4, 0.64, 1);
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

    /* จังหวะตอบสนองเมื่อแตะปุ่ม (Tactile Press Feedback): ยุบเบาๆ โดยไม่ขยับขอบรอบข้าง */
    .ft-press {
      transition: background-color var(--ft-dur-fast) var(--ft-ease-out),
                  border-color var(--ft-dur-fast) var(--ft-ease-out),
                  color var(--ft-dur-fast) var(--ft-ease-out),
                  box-shadow var(--ft-dur-fast) var(--ft-ease-out),
                  transform var(--ft-dur-fast) var(--ft-ease-out);
    }
    .ft-press:active:not(:disabled) {
      transform: scale(0.98);
    }

    /* กล่อง Modal / Dialog / Fullscreen Overlay: เปิดแบบนุ่มและปิดไวกว่าเปิด */
    .ft-overlay {
      opacity: 0;
      transition: opacity var(--ft-dur-enter) var(--ft-ease-out);
    }
    .ft-overlay.ft-open {
      opacity: 1;
    }
    .ft-overlay.ft-closing {
      opacity: 0;
      pointer-events: none;
      transition-duration: var(--ft-dur-exit);
      transition-timing-function: var(--ft-ease-in);
    }

    /* แผงเนื้อหาภายใน Modal (มือถือเลื่อนขึ้นจากด้านล่าง · จอใหญ่ขยายเบาๆ จาก 96%) */
    .ft-overlay .ft-panel {
      opacity: 0;
      transform: translateY(20px);
      transition: transform var(--ft-dur-enter) var(--ft-ease-out),
                  opacity var(--ft-dur-enter) var(--ft-ease-out);
    }
    @media (min-width: 640px) {
      .ft-overlay .ft-panel {
        transform: scale(0.96) translateY(8px);
      }
    }
    .ft-overlay.ft-open .ft-panel {
      opacity: 1;
      transform: none;
    }
    .ft-overlay.ft-closing .ft-panel {
      opacity: 0;
      transition-duration: var(--ft-dur-exit);
      transition-timing-function: var(--ft-ease-in);
    }

    /* แผงรายละเอียดตั๋วด้านข้าง (#ticketDrawer): มือถือเลื่อนขึ้น · จอใหญ่เลื่อนเข้าจากขอบขวา */
    .ft-overlay .ft-drawer-panel {
      opacity: 0;
      transform: translateY(28px);
      transition: transform var(--ft-dur-smooth) var(--ft-ease-out),
                  opacity var(--ft-dur-enter) var(--ft-ease-out);
    }
    @media (min-width: 768px) {
      .ft-overlay .ft-drawer-panel {
        transform: translateX(36px);
      }
    }
    .ft-overlay.ft-open .ft-drawer-panel {
      opacity: 1;
      transform: none;
    }
    .ft-overlay.ft-closing .ft-drawer-panel {
      opacity: 0;
      transition-duration: var(--ft-dur-exit);
      transition-timing-function: var(--ft-ease-in);
    }

    /* เปลี่ยนหน้าย่อยในคอนโซลแอดมิน (View Transition) */
    @keyframes ftViewEnter {
      from { opacity: 0; transform: translateY(6px); }
      to   { opacity: 1; transform: none; }
    }
    .ft-view-enter {
      animation: ftViewEnter 190ms var(--ft-ease-out) both;
    }

    /* กางรายละเอียดตั๋วแบบลื่น (CSS Grid Accordion) สำหรับหน้าประวัติ */
    .ft-acc {
      display: grid;
      grid-template-rows: 0fr;
      opacity: 0;
      transition: grid-template-rows var(--ft-dur-enter) var(--ft-ease-out),
                  opacity var(--ft-dur-enter) var(--ft-ease-out);
    }
    .ft-acc.is-open {
      grid-template-rows: 1fr;
      opacity: 1;
    }
    .ft-acc > .ft-acc-inner {
      overflow: hidden;
    }

    /* ชุดที่ 2: แอนิเมชันหน้าแจ้งซ่อมสำเร็จ (การ์ดเด้งรับ + วาดเส้นเครื่องหมายถูก + วงแหวนขยาย) */
    @keyframes ftPopSpring {
      from { opacity: 0; transform: scale(0.92) translateY(10px); }
      to   { opacity: 1; transform: none; }
    }
    .ft-overlay.ft-open .ft-success-card {
      animation: ftPopSpring 300ms var(--ft-ease-spring) both;
    }
    .ft-success-badge {
      position: relative;
    }
    @keyframes ftRingPulse {
      0%   { opacity: .55; transform: scale(0.85); }
      100% { opacity: 0;   transform: scale(1.42); }
    }
    .ft-overlay.ft-open .ft-success-badge::after {
      content: '';
      position: absolute;
      inset: 0;
      border-radius: 9999px;
      border: 2px solid #10b981;
      pointer-events: none;
      animation: ftRingPulse 650ms var(--ft-ease-out) 120ms both;
    }
    @keyframes ftCheckDraw {
      from { stroke-dashoffset: 28; }
      to   { stroke-dashoffset: 0; }
    }
    .ft-overlay.ft-open .ft-check-draw path,
    .ft-overlay.ft-open .ft-check-draw polyline {
      stroke-dasharray: 28;
      stroke-dashoffset: 28;
      animation: ftCheckDraw 340ms var(--ft-ease-out) 140ms forwards;
    }

    /* ชุดที่ 2: ไฮไลต์การ์ดตั๋วที่เพิ่งรับงาน/ย้ายสถานะ และเอฟเฟกต์จางออกตอนลบจากถังขยะ */
    @keyframes ftCardFlash {
      0%   { box-shadow: 0 0 0 2px var(--brand-500), 0 8px 24px -6px rgba(37, 99, 235, .25); background-color: var(--brand-50); }
      100% { box-shadow: 0 1px 2px rgba(15, 23, 42, .04); background-color: #ffffff; }
    }
    .ft-card-flash {
      animation: ftCardFlash 680ms var(--ft-ease-out) both;
    }
    .ft-card-leaving {
      opacity: 0 !important;
      transform: scale(0.97) translateY(-4px) !important;
      pointer-events: none;
      transition: opacity var(--ft-dur-exit) var(--ft-ease-in),
                  transform var(--ft-dur-exit) var(--ft-ease-in);
    }

    /* ชุดที่ 2: การ์ด KPI บนแดชบอร์ดค่อยๆ ปรากฏเรียงลำดับในการโหลดครั้งแรก */
    @keyframes ftStaggerUp {
      from { opacity: 0; transform: translateY(8px); }
      to   { opacity: 1; transform: none; }
    }
    .ft-stagger-in > * {
      animation: ftStaggerUp 240ms var(--ft-ease-out) both;
      animation-delay: calc(var(--stagger-i, 0) * 40ms);
    }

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
