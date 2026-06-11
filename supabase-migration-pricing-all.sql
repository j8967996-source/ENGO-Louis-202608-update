-- ============================================================
-- 【定價系統交接】一次性 migration — 整段貼到 Supabase SQL Editor 按 Run 即可
-- 可重複跑、安全。內含 3 段:quote_config / bookings.pax / service_items.default_price
-- 對應交接文件:交接-定價與訂單.md 第 0 點
-- ============================================================


-- ========== 1) quote_config: 成本參數 (固定成本明細 / 匯率 / 導遊費) ==========
CREATE TABLE IF NOT EXISTS quote_config (
  id INT PRIMARY KEY DEFAULT 1,
  monthly_opex_twd    NUMERIC(12,2) NOT NULL DEFAULT 162000,  -- 月固定成本合計 (= opex_items 加總)
  monthly_pax         INT           NOT NULL DEFAULT 50,      -- 月平均成團人次
  rate_twd_per_php    NUMERIC(8,4)  NOT NULL DEFAULT 0.546,   -- 匯率 TWD per PHP
  guide_day_rate_twd  NUMERIC(12,2) NOT NULL DEFAULT 3000,    -- 導遊費 (整團, TWD/天)
  opex_items          JSONB         NOT NULL DEFAULT '[]'::jsonb, -- 固定成本明細 [{label, amount}]
  updated_at          TIMESTAMPTZ   DEFAULT NOW(),
  CONSTRAINT quote_config_single_row CHECK (id = 1)
);
ALTER TABLE quote_config ADD COLUMN IF NOT EXISTS opex_items JSONB NOT NULL DEFAULT '[]'::jsonb;
INSERT INTO quote_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
UPDATE quote_config
SET opex_items = '[
  {"label": "管理(你本人)", "amount": 60000},
  {"label": "行銷", "amount": 10000},
  {"label": "客服", "amount": 28000},
  {"label": "宿舍/廣告/雜支", "amount": 64000}
]'::jsonb,
    monthly_opex_twd = 162000
WHERE id = 1 AND (opex_items IS NULL OR jsonb_array_length(opex_items) = 0);
ALTER TABLE quote_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Authenticated access" ON quote_config;
CREATE POLICY "Authenticated access" ON quote_config
  FOR ALL TO authenticated USING (true) WITH CHECK (true);


-- ========== 2) bookings.pax: 報價人數 (團費 = 售價 × pax) ==========
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS pax INT;
COMMENT ON COLUMN bookings.pax IS '報價人數 (建 booking 時填; 團費=售價×pax). 沒填則 folio 用實際旅客數';


-- ========== 3) service_items.default_price: 對客售價 (加購到訂單時帶入) ==========
ALTER TABLE service_items ADD COLUMN IF NOT EXISTS default_price NUMERIC DEFAULT 0;
COMMENT ON COLUMN service_items.default_price IS '對客售價: 加入訂單(加購)時自動帶入的單價. 跟 cost_price / quote_default_price 不同';
