-- =============================================================
-- Migration: Cloudbeds rate plan support
-- 跟 supabase-migration-cloudbeds-integration.sql 配套, 必須先跑那支再跑這支.
--
-- 目的:
--   El Nido Go 等通路 (source) 在 Cloudbeds 是綁特定 rate plan,
--   光知道 propertyID + roomTypeID 還拿不到正確價 (會拿到預設 plan).
--   要把 ratePlanID 也存在主檔, 並讓 cache 也按 ratePlanID 區分,
--   不然 default rate 跟 El Nido Go rate 會互相覆蓋.
-- =============================================================

-- 1. hotel_room_types 加 ratePlanID 欄位 (NULL = 用 property 預設 plan)
ALTER TABLE hotel_room_types
  ADD COLUMN IF NOT EXISTS cloudbeds_rate_plan_id TEXT;

COMMENT ON COLUMN hotel_room_types.cloudbeds_rate_plan_id IS
  'Cloudbeds ratePlanID, e.g. 208309 = El Nido Go (Fixed Contracted Rate). NULL = 用 property 預設 plan';

-- 2. cloudbeds_rate_cache 也加 ratePlanID, 並把 unique constraint 換掉
ALTER TABLE cloudbeds_rate_cache
  ADD COLUMN IF NOT EXISTS cloudbeds_rate_plan_id TEXT;

-- 移除舊的 unique constraint (沒含 ratePlanID, 會讓 default 跟 El Nido Go 互相覆蓋)
ALTER TABLE cloudbeds_rate_cache
  DROP CONSTRAINT IF EXISTS cloudbeds_rate_cache_cloudbeds_property_id_cloudbeds_room_t_key;

-- 加新的 unique constraint, 用 NULLS NOT DISTINCT 讓 NULL ratePlanID 也能 upsert
-- (PG 15+ 支援, Supabase 沒問題)
ALTER TABLE cloudbeds_rate_cache
  ADD CONSTRAINT cloudbeds_rate_cache_uq
  UNIQUE NULLS NOT DISTINCT (
    cloudbeds_property_id,
    cloudbeds_room_type_id,
    cloudbeds_rate_plan_id,
    check_in_date,
    check_out_date
  );

-- 順手加索引: 含 ratePlanID 的查詢比較快
DROP INDEX IF EXISTS idx_cloudbeds_rate_cache_lookup;
CREATE INDEX IF NOT EXISTS idx_cloudbeds_rate_cache_lookup
  ON cloudbeds_rate_cache (
    cloudbeds_property_id,
    cloudbeds_room_type_id,
    cloudbeds_rate_plan_id,
    check_in_date
  );
