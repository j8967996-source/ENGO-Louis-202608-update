-- ============================================
-- Customer Profiles: AI 自動維護的客人長期偏好/事實清單
-- 與 customer_notes（客服寫的暫時備註）不同，這個是 AI 跨對話累積的事實
-- 例：喜歡潛水、不吃辣、有 2 個小孩、過敏花生
-- ============================================
CREATE TABLE IF NOT EXISTS customer_profiles (
  line_user_id TEXT PRIMARY KEY,
  preferences TEXT NOT NULL DEFAULT '',     -- 條列式純文字，AI 整份覆蓋更新
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE customer_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Authenticated access" ON customer_profiles FOR ALL TO authenticated USING (true) WITH CHECK (true);
