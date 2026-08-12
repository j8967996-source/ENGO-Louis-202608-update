-- ============================================
-- Day Tour 待審報價：AI 依人數算出 day tour 售價後，先進此佇列
-- 必須經 admin（LINE 群組按鈕／後台待審頁）核准才會把價格送給客人
-- 五類：DAY-S 併船 / DAY-PVT 包船 / DAY-SPEED 快艇 / DAY-INLAND 陸遊 / DAY-SCUDA 水肺
-- ============================================
CREATE TABLE IF NOT EXISTS pending_quotes (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  line_user_id TEXT NOT NULL,                                  -- 詢價的客人
  activity_code TEXT NOT NULL,                                 -- day tour 類別 code（DAY-*）
  activity_label TEXT,                                         -- 顯示用中文（併船一日遊 等）
  guest_count INT NOT NULL,                                    -- 人數
  unit_price INT,                                              -- AI 算出的每人售價
  total_price INT,                                             -- AI 算出的總價（unit_price × guest_count）
  currency TEXT NOT NULL DEFAULT 'TWD',
  final_price INT,                                             -- admin 核准／改價後實際送出的總價（駁回為 NULL）
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'rejected')),
                                                               -- pending  = 待審
                                                               -- sent     = 已核准並送給客人
                                                               -- rejected = 駁回（改請真人接手）
  customer_message TEXT,                                       -- 實際送給客人的完整話術（後台可編輯）
  source_snapshot JSONB,                                       -- 算價當下的快照（稽核用）
  reviewed_by TEXT,                                            -- 核准／駁回者
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 待審清單（按時間倒序）
CREATE INDEX IF NOT EXISTS idx_pending_quotes_status ON pending_quotes(status, created_at DESC);
-- 依客人查最近報價
CREATE INDEX IF NOT EXISTS idx_pending_quotes_user ON pending_quotes(line_user_id, created_at DESC);

-- RLS
ALTER TABLE pending_quotes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Authenticated access" ON pending_quotes FOR ALL TO authenticated USING (true) WITH CHECK (true);
