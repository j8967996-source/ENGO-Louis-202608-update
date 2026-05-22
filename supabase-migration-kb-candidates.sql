-- ============================================
-- KB Candidates: AI 答不出來 / 客人轉真人時自動收集的 FAQ 候選
-- 後台審核後可轉成 kb_articles
-- ============================================
CREATE TABLE IF NOT EXISTS kb_candidates (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  raw_question TEXT NOT NULL,                                  -- 客人原話
  context TEXT,                                                -- 前幾則對話的文字 dump，給後台判斷上下文
  trigger_type TEXT NOT NULL CHECK (trigger_type IN ('low_confidence', 'human_handoff')),
                                                               -- low_confidence = AI 自稱不確定
                                                               -- human_handoff = 客人主動轉真人
  line_user_id TEXT,                                           -- 觸發的客人（可選，用於去重）
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'dismissed')),
  reviewed_at TIMESTAMPTZ,                                     -- 審核時間
  reviewed_by TEXT,                                            -- 審核者
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 用來快速撈出待審清單（按時間倒序）
CREATE INDEX IF NOT EXISTS idx_kb_candidates_status ON kb_candidates(status, created_at DESC);

-- 用來做去重檢查（同人同題 24h 內不重複）
CREATE INDEX IF NOT EXISTS idx_kb_candidates_dedup ON kb_candidates(line_user_id, raw_question, created_at DESC);

-- RLS
ALTER TABLE kb_candidates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Authenticated access" ON kb_candidates FOR ALL TO authenticated USING (true) WITH CHECK (true);
