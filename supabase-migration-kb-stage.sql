-- Migration: 報名前 / 報名後 階段分流
-- 在 Supabase SQL Editor 執行
-- 安全性：只新增欄位 + 給預設值，不更動任何現有資料
--   - kb_articles.stage 預設 'both' → 現有 FAQ 行為完全不變
--   - 要等你把題目標成 pre/post 才會開始分流

-- ============================================
-- 1. kb_articles.stage：每題 FAQ 適用的階段
--    pre  = 只給報名前（售前諮詢）的客人看
--    post = 只給報名後（已成行）的客人看
--    both = 兩個階段都看得到（預設）
-- ============================================
ALTER TABLE kb_articles
  ADD COLUMN IF NOT EXISTS stage TEXT NOT NULL DEFAULT 'both'
  CHECK (stage IN ('pre', 'post', 'both'));

CREATE INDEX IF NOT EXISTS idx_kb_articles_stage ON kb_articles (stage);

-- ============================================
-- 2. kb_settings：兩段階段專屬指引
--    會接在共用 system_prompt 之後，依客人階段帶其中一段
-- ============================================
ALTER TABLE kb_settings
  ADD COLUMN IF NOT EXISTS instructions_pre TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS instructions_post TEXT NOT NULL DEFAULT '';

-- 預設指引（之後可在後台調整）。只填「目前還是空的」那列，避免覆蓋已自訂內容
-- 設計：報名前 = 維持原本規範（留空，不額外加指引）
--       報名後 = 同一套角色，只多開放「更完整的資訊」
UPDATE kb_settings SET
  instructions_pre = '',
  instructions_post = '## 目前階段：報名後（已成立訂單的客人）
這位客人已經完成報名。除了平常的一般問答，你可以提供更完整、更進一步的資訊
（例如：詳細行程安排、集合與接送、付款/匯款確認、行前準備、注意事項等）。
標記為「只報名後」的 FAQ 也只有這個階段看得到，可以放心引用。回答時可以更主動、更完整一些。'
WHERE COALESCE(instructions_pre, '') = '' AND COALESCE(instructions_post, '') = '';
