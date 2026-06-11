-- ============================================================
-- Quote Config: 報價/成本試算的可調參數 (單列表)
-- 取代 quote-data.ts 內 hardcode 的 DEFAULTS + GUIDE_DAY_RATE_TWD
-- 自洽 + 可重複跑: 不論是否已建過表都安全
-- 在 Supabase SQL Editor 跑一次即可
-- ============================================================

CREATE TABLE IF NOT EXISTS quote_config (
  id INT PRIMARY KEY DEFAULT 1,
  monthly_opex_twd    NUMERIC(12,2) NOT NULL DEFAULT 162000,  -- 月固定成本合計 (= opex_items 加總, 供舊讀者用)
  monthly_pax         INT           NOT NULL DEFAULT 50,      -- 月平均成團人次
  rate_twd_per_php    NUMERIC(8,4)  NOT NULL DEFAULT 0.546,   -- 匯率 TWD per PHP
  guide_day_rate_twd  NUMERIC(12,2) NOT NULL DEFAULT 3000,    -- 導遊費 (整團, TWD/天, 含小幫手攤平)
  opex_items          JSONB         NOT NULL DEFAULT '[]'::jsonb, -- 固定成本明細 [{label, amount}]
  updated_at          TIMESTAMPTZ   DEFAULT NOW(),
  CONSTRAINT quote_config_single_row CHECK (id = 1)
);

-- 已建過表的情況: 補欄位
ALTER TABLE quote_config ADD COLUMN IF NOT EXISTS opex_items JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 種一筆預設列
INSERT INTO quote_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 種預設明細 (只在還沒有明細時), 合計 = 162000
UPDATE quote_config
SET opex_items = '[
  {"label": "管理(你本人)", "amount": 60000},
  {"label": "行銷", "amount": 10000},
  {"label": "客服", "amount": 28000},
  {"label": "宿舍/廣告/雜支", "amount": 64000}
]'::jsonb,
    monthly_opex_twd = 162000
WHERE id = 1 AND (opex_items IS NULL OR jsonb_array_length(opex_items) = 0);

-- RLS: 跟其他主檔一致, 登入者可讀寫
ALTER TABLE quote_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Authenticated access" ON quote_config;
CREATE POLICY "Authenticated access" ON quote_config
  FOR ALL TO authenticated USING (true) WITH CHECK (true);
