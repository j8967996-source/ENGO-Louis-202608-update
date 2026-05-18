-- =============================================================
-- Migration: service_items 加 cost_price 欄位
-- =============================================================
--
-- 用途:
--   報價系統需要「成本」資訊算毛利, 但原本 quote_default_price 是
--   「客製模式預設售價」, 跟成本概念分開. 所以加獨立 cost_price 欄位.
--
-- 影響:
--   - /sales-tools/quote 快速報價: 抓 tour_type_templates 內 service_items
--     的 cost_price 加總算套餐成本, 跟 service_item_prices 的售價對比算毛利
--   - /sales-tools/quote 客製模式: 仍用 quote_default_price (因為客製是
--     直接列售價, 不是反推毛利)
--   - 住宿類: hotel_room_types.fallback_price 已是成本概念, 不在這個欄位
--
-- 跑兩次也沒事 (IF NOT EXISTS)
-- =============================================================

ALTER TABLE service_items
  ADD COLUMN IF NOT EXISTS cost_price NUMERIC,
  ADD COLUMN IF NOT EXISTS cost_currency TEXT CHECK (cost_currency IN ('PHP','TWD'));

COMMENT ON COLUMN service_items.cost_price IS '單一服務的成本價 (1 人份). 給 quote 快速報價算毛利用. 跟 quote_default_price (客製模式售價) 解耦.';
COMMENT ON COLUMN service_items.cost_currency IS '成本幣別. 跟 quote_currency 可能不同 (例如售價列 TWD, 成本算 PHP).';
