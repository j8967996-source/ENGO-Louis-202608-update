-- ============================================================
-- service_items.default_price: 對客售價 (加入訂單/加購時帶入的單價)
-- 跟 cost_price (成本) / quote_default_price (報價試算) 解耦
-- 在 Supabase SQL Editor 跑一次即可 (可重複跑)
-- ============================================================

ALTER TABLE service_items ADD COLUMN IF NOT EXISTS default_price NUMERIC DEFAULT 0;
COMMENT ON COLUMN service_items.default_price IS '對客售價: 加入訂單(加購)時自動帶入的單價. 跟 cost_price / quote_default_price 不同';
