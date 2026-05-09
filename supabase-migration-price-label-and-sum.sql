-- =============================================================
-- Migration: service_item_prices supports SUMming + label tagging
-- 目的:
--   1. 加 label 欄位, 讓維護者標註該筆 price row 是「基本」/「連假加價」/「春節加價」等
--   2. (App 端配合) 同一個 service × tour_type × pax tier 區間下, 多筆 effective_date 重疊的 row
--      會在訂單載入時 SUM 起來 (而非舊的 limit 1)
--      → 範例: 2026-10-04~10-12 加開一筆「連假加價」5,000, 平日仍只匹配 base 20,000
-- =============================================================

ALTER TABLE service_item_prices
  ADD COLUMN IF NOT EXISTS label TEXT;

-- 索引: 加速「按 service + tour + 日期」的多筆 SUM 查詢
CREATE INDEX IF NOT EXISTS idx_service_item_prices_lookup
  ON service_item_prices (service_item_id, tour_type_id, effective_from, effective_to);

-- =============================================================
-- 注意:
-- App 端的查詢從 .order("tier_min").limit(1) 改成 SUM(unit_price)
-- 並加上 tier_min <= pax AND (tier_max IS NULL OR tier_max >= pax) 條件
--
-- 既有資料行為變化:
--   - 若某 service 同一日期區間 + 同 tier 只有 1 筆 row → 結果不變 (SUM 1 筆 = 那筆)
--   - 若有重疊 row (例如不小心建了重複)             → 會被加總, 請先檢查再上線
-- =============================================================
