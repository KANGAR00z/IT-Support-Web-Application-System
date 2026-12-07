-- =============================================================================
-- FAST TICKET · ระบบถังขยะ (Soft Delete 30 วัน) สำหรับประวัติการซ่อม + แยกการล้างตั๋ว/ประวัติ
-- -----------------------------------------------------------------------------
-- สิ่งที่ไฟล์นี้ปรับในฐานข้อมูล:
--   1. ยอมให้ REPAIR_HISTORY.Ticket_ID เป็น NULL ได้ (เผื่อล้างเฉพาะตั๋ว หรือลบตั๋วถาวรแล้วประวัติไม่หาย)
--   2. เปลี่ยน Foreign Key จาก REPAIR_HISTORY(Ticket_ID) -> TICKET(Ticket_ID)
--      เป็น ON DELETE SET NULL (ค้นหาชื่อ constraint เดิมอัตโนมัติ ไม่ว่าจะชื่อ KNOWLEDGE_BASE_* หรือ REPAIR_HISTORY_*)
--   3. เพิ่มคอลัมน์ Deleted_At / Deleted_By ในตาราง REPAIR_HISTORY เพื่อรองรับการย้ายลงถังขยะและกู้คืนภายใน 30 วัน
--   4. สร้าง Partial Index สำหรับคอลัมน์ Deleted_At บนทั้ง TICKET และ REPAIR_HISTORY เพื่อเร่งความเร็วหน้าถังขยะ
--
-- ⚠️ ต้องรันไฟล์นี้บน Supabase SQL Editor ก่อน (หรือพร้อม) deploy โค้ด gas/ และ worker/ ชุดใหม่
-- รันซ้ำได้อย่างปลอดภัย (Idempotent): หากปรับโครงสร้างเหล่านี้ไปแล้ว จะข้ามส่วนที่ทำแล้วให้อัตโนมัติ
-- =============================================================================

BEGIN;

-- 1) ปลด NOT NULL บน REPAIR_HISTORY.Ticket_ID เพื่อให้ประวัติการซ่อมอยู่ต่อได้แม้ตั๋วต้นฉบับถูกลบถาวร
ALTER TABLE "REPAIR_HISTORY"
  ALTER COLUMN "Ticket_ID" DROP NOT NULL;

-- 2) ปรับ Foreign Key ของ REPAIR_HISTORY("Ticket_ID") -> TICKET("Ticket_ID") เป็น ON DELETE SET NULL
--    ค้นหาผ่าน pg_constraint + pg_attribute เพื่อรองรับทุกชื่อ constraint เดิม (เช่น KNOWLEDGE_BASE_Ticket_ID_fkey)
DO $$
DECLARE
  fk_rec RECORD;
  has_set_null boolean := false;
BEGIN
  FOR fk_rec IN
    SELECT c.conname, c.confdeltype
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attnum = c.conkey[1]
    WHERE c.contype = 'f'
      AND c.conrelid = '"REPAIR_HISTORY"'::regclass
      AND c.confrelid = '"TICKET"'::regclass
      AND array_length(c.conkey, 1) = 1
      AND NOT a.attisdropped
      AND a.attname = 'Ticket_ID'
  LOOP
    IF fk_rec.confdeltype = 'n' THEN
      has_set_null := true;
    ELSE
      EXECUTE format('ALTER TABLE "REPAIR_HISTORY" DROP CONSTRAINT %I', fk_rec.conname);
    END IF;
  END LOOP;

  IF NOT has_set_null THEN
    ALTER TABLE "REPAIR_HISTORY"
      ADD CONSTRAINT "REPAIR_HISTORY_Ticket_ID_fkey"
      FOREIGN KEY ("Ticket_ID") REFERENCES "TICKET"("Ticket_ID") ON DELETE SET NULL;
  END IF;
END $$;

-- 3) เพิ่มคอลัมน์ Soft Delete ให้ตาราง REPAIR_HISTORY (เหมือนตาราง TICKET)
ALTER TABLE "REPAIR_HISTORY"
  ADD COLUMN IF NOT EXISTS "Deleted_At" timestamptz;

ALTER TABLE "REPAIR_HISTORY"
  ADD COLUMN IF NOT EXISTS "Deleted_By" varchar(50) REFERENCES "USER"("LINE_User_ID");

-- 4) Partial Index สำหรับดึงรายการในถังขยะและตรวจรายการหมดอายุเกิน 30 วันอย่างรวดเร็ว
CREATE INDEX IF NOT EXISTS idx_ticket_deleted_at
  ON "TICKET" ("Deleted_At")
  WHERE "Deleted_At" IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_repair_history_deleted_at
  ON "REPAIR_HISTORY" ("Deleted_At")
  WHERE "Deleted_At" IS NOT NULL;

COMMIT;

-- ตรวจสอบโครงสร้างคอลัมน์และ Foreign Key ของ REPAIR_HISTORY หลังรันเสร็จ
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'REPAIR_HISTORY'
ORDER BY ordinal_position;

SELECT conname, confdeltype
FROM pg_constraint
WHERE contype = 'f'
  AND conrelid = '"REPAIR_HISTORY"'::regclass;
