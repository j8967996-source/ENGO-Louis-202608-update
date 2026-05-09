-- =============================================================
-- Migration: Add 'room_night' to service_items.unit_type
-- 目的: 支援住宿類項目的「房晚」單位 (= 房間數 × 晚數)
-- =============================================================

-- 1. 移除舊的 CHECK constraint (Postgres 不能直接改 CHECK, 必須 drop + re-add)
ALTER TABLE service_items
  DROP CONSTRAINT IF EXISTS service_items_unit_type_check;

-- 2. 加上新的 CHECK constraint, 多了 'room_night'
ALTER TABLE service_items
  ADD CONSTRAINT service_items_unit_type_check
  CHECK (unit_type IN ('day', 'pax', 'round', 'room_night'));

-- =============================================================
-- 也順手把 schema 檔的常數同步 (若日後重建 DB 用 schema 檔)
-- → 記得手動把 supabase-backoffice-schema.sql line 68 改成:
--   unit_type TEXT NOT NULL CHECK (unit_type IN ('day', 'pax', 'round', 'room_night')),
-- =============================================================
