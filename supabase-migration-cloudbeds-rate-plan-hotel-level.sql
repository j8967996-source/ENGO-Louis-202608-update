-- =============================================================
-- Migration: Rate plan 從房型 (room_types) 移到飯店 (properties), 改用 name 不用 id
--
-- 為什麼:
--   實務上一個飯店「同一時期只用一個 rate plan」(e.g. 整家 H Hotel El Nido 走 "El Nido Go"),
--   不需要每房型各設. 而且 Cloudbeds 同一個 source name (e.g. "El Nido Go") 在後台
--   可能拆成多個 ratePlanID (e.g. Deluxe 走 208309, Executive 走 471587), 用 name filter 反而精準.
--
-- 取代之前的 cloudbeds-rate-plan.sql 的 hotel_room_types.cloudbeds_rate_plan_id 設計.
-- 用 IF EXISTS / IF NOT EXISTS, 不管之前 rate-plan migration 跑沒跑都安全.
-- =============================================================

-- 1. hotel_properties 加 rate plan name
ALTER TABLE hotel_properties
  ADD COLUMN IF NOT EXISTS cloudbeds_rate_plan_name TEXT;

COMMENT ON COLUMN hotel_properties.cloudbeds_rate_plan_name IS
  'Cloudbeds ratePlanNamePublic, e.g. "El Nido Go". 在 /getRatePlans 回傳裡用這個 filter, NULL = 用預設 plan';

-- 2. hotel_room_types 移除 rate plan id (改放 hotel level)
ALTER TABLE hotel_room_types
  DROP COLUMN IF EXISTS cloudbeds_rate_plan_id;

-- 3. cloudbeds_rate_cache 改 key
-- 先 drop 兩種可能的 unique constraint
ALTER TABLE cloudbeds_rate_cache
  DROP CONSTRAINT IF EXISTS cloudbeds_rate_cache_cloudbeds_property_id_cloudbeds_room_t_key;
ALTER TABLE cloudbeds_rate_cache
  DROP CONSTRAINT IF EXISTS cloudbeds_rate_cache_uq;

-- 移除舊的 plan id, 加 plan name
ALTER TABLE cloudbeds_rate_cache
  DROP COLUMN IF EXISTS cloudbeds_rate_plan_id;
ALTER TABLE cloudbeds_rate_cache
  ADD COLUMN IF NOT EXISTS cloudbeds_rate_plan_name TEXT;

-- 重建 unique constraint (NULLS NOT DISTINCT, PG 15+ 必要)
ALTER TABLE cloudbeds_rate_cache
  ADD CONSTRAINT cloudbeds_rate_cache_uq
  UNIQUE NULLS NOT DISTINCT (
    cloudbeds_property_id,
    cloudbeds_room_type_id,
    cloudbeds_rate_plan_name,
    check_in_date,
    check_out_date
  );

-- 重建 lookup 索引
DROP INDEX IF EXISTS idx_cloudbeds_rate_cache_lookup;
CREATE INDEX IF NOT EXISTS idx_cloudbeds_rate_cache_lookup
  ON cloudbeds_rate_cache (
    cloudbeds_property_id,
    cloudbeds_room_type_id,
    cloudbeds_rate_plan_name,
    check_in_date
  );
