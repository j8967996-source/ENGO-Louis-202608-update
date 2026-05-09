-- =============================================================
-- Migration: 移除 hotel_properties.code 跟 hotel_room_types.code
--
-- 為什麼:
--   原始設計拿 code 當人類友善 ID, 但 app 端實際 lookup 都用:
--     - id (UUID PK)
--     - cloudbeds_property_id / cloudbeds_room_type_id
--     - cloudbeds_rate_plan_name (hotel level)
--     - legacy_item_id (對應 quote-data.ts)
--   code 只用在 seed migration 的 ON CONFLICT 跟 UI 顯示, 屬於雜訊.
--
--   DROP COLUMN ... CASCADE 會連帶移除:
--     - hotel_properties.code 的 implicit UNIQUE constraint
--     - hotel_room_types 的 UNIQUE(property_id, code) constraint
-- =============================================================

ALTER TABLE hotel_properties
  DROP COLUMN IF EXISTS code CASCADE;

ALTER TABLE hotel_room_types
  DROP COLUMN IF EXISTS code CASCADE;
