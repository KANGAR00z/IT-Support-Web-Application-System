-- =============================================================================
-- FAST TICKET · เปลี่ยนชื่อตาราง KNOWLEDGE_BASE -> REPAIR_HISTORY (History_ID)
-- -----------------------------------------------------------------------------
--   เดิม                  ->  ใหม่
--   ตาราง KNOWLEDGE_BASE  ->  REPAIR_HISTORY
--   คอลัมน์หลัก KB_ID      ->  History_ID
--   (คงคอลัมน์อื่นและ Foreign Key ที่ชี้ไป TICKET / ISSUE_CATEGORY / USER ไว้ครบ)
--
-- ⚠️ หลังรันไฟล์นี้ ต้อง Deploy ครบทั้ง 3 ส่วนทันที:
--    1. วางไฟล์ gas/*.gs ชุดใหม่ + Deploy → New version
--    2. Deploy Cloudflare Worker (worker/) ผ่าน `npx wrangler deploy`
--    3. อัปโหลด DEMO/ (9 ไฟล์) ขึ้น Cloudflare `fast-ticket-app`
-- รันซ้ำได้อย่างปลอดภัย: ถ้าเปลี่ยนเป็น REPAIR_HISTORY ไปแล้วจะข้ามขั้นตอนให้อัตโนมัติ
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regclass('public."REPAIR_HISTORY"') IS NULL THEN
    IF to_regclass('public."KNOWLEDGE_BASE"') IS NULL THEN
      RAISE EXCEPTION 'ไม่พบตาราง KNOWLEDGE_BASE ในสคีมา public';
    END IF;

    -- 1) เปลี่ยนชื่อคอลัมน์หลักและชื่อตาราง
    ALTER TABLE "KNOWLEDGE_BASE" RENAME COLUMN "KB_ID" TO "History_ID";
    ALTER TABLE "KNOWLEDGE_BASE" RENAME TO "REPAIR_HISTORY";

    -- 2) เปลี่ยนชื่อ Primary Key constraint ให้ตรงชื่อตารางใหม่
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'KNOWLEDGE_BASE_pkey'
        AND conrelid = '"REPAIR_HISTORY"'::regclass
    ) THEN
      ALTER TABLE "REPAIR_HISTORY" RENAME CONSTRAINT "KNOWLEDGE_BASE_pkey" TO "REPAIR_HISTORY_pkey";
    END IF;

    -- 3) เปลี่ยนชื่อ sequence ให้ตรงกับคอลัมน์ History_ID ใหม่
    IF to_regclass('public."KNOWLEDGE_BASE_KB_ID_seq"') IS NOT NULL THEN
      ALTER SEQUENCE "KNOWLEDGE_BASE_KB_ID_seq" RENAME TO "REPAIR_HISTORY_History_ID_seq";
    END IF;
  END IF;
END $$;

COMMIT;

-- ตรวจสอบโครงสร้างคอลัมน์ของ REPAIR_HISTORY หลังรันเสร็จ
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'REPAIR_HISTORY'
ORDER BY ordinal_position;
