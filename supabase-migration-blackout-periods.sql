-- ============================================
-- 公司不開放期間（休息日 / 颱風檔 / 大型整修等）
--   AI 客服查詢開團時會先檢查這個表
--   命中的話直接回「休息中」，不查 groups / 導遊
-- ============================================
CREATE TABLE IF NOT EXISTS system_blackout_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  reason TEXT NOT NULL,                  -- 給 AI 拿來組回覆，例如「公司休息」「颱風暫停」
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  CHECK (start_date <= end_date)
);

CREATE INDEX IF NOT EXISTS idx_blackout_active ON system_blackout_periods (active, start_date, end_date);

ALTER TABLE system_blackout_periods ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Authenticated access" ON system_blackout_periods FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- 初始資料：你提到的 2026/8/24-9/20 休息
INSERT INTO system_blackout_periods (start_date, end_date, reason)
VALUES ('2026-08-24', '2026-09-20', '公司休息')
ON CONFLICT DO NOTHING;
