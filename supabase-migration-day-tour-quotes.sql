-- ============================================
-- Day Tour 待審報價：AI 依人數算出 day tour 售價後，先進此佇列
-- 必須經 admin（LINE 群組按鈕／後台待審頁）核准才會把價格送給客人
-- 五類：DAY-S 併船 / DAY-PVT 包船 / DAY-SPEED 快艇 / DAY-INLAND 陸遊 / DAY-SCUDA 水肺
--
-- 注意：LINE bot（lib/supabase.js）固定走 public schema，後台則吃 NEXT_PUBLIC_DB_SCHEMA。
--       若後台跑在 dev schema，請把本檔的 public. 換成 dev. 再跑一次。
-- ============================================
CREATE TABLE IF NOT EXISTS public.pending_quotes (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  line_user_id TEXT NOT NULL,                                  -- 詢價的客人
  activity_code TEXT NOT NULL,                                 -- day tour 類別 code（DAY-*）
  activity_label TEXT,                                         -- 顯示用中文（併船一日遊 等）
  tour_date DATE,                                              -- 出發日期（挑 effective_from~effective_to 用，連假加價要靠它）
  guest_count INT NOT NULL,                                    -- 人數
  unit_price NUMERIC(12,2),                                    -- 每人售價；tier_unit 為 day/round 的整團固定價時為 NULL
  total_price NUMERIC(12,2),                                   -- AI 算出的總價
  currency TEXT NOT NULL DEFAULT 'TWD',
  final_price NUMERIC(12,2),                                   -- admin 核准／改價後實際送出的總價（駁回為 NULL）
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'rejected')),
                                                               -- pending  = 待審
                                                               -- sent     = 已核准並送給客人
                                                               -- rejected = 駁回（改請真人接手）
  notify_failed BOOLEAN NOT NULL DEFAULT FALSE,                -- 群組推播失敗（客人已被告知「確認中」，但客服群沒收到卡片）
  customer_message TEXT,                                       -- 實際送給客人的完整話術（後台可編輯）
  source_snapshot JSONB,                                       -- 算價當下的快照（稽核用：實際命中哪幾列價格）
  reviewed_by TEXT,                                            -- 核准／駁回者
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 已建過表的環境補欄位／改型別（金額來源 service_item_prices.unit_price 是 NUMERIC(12,2)，用 INT 會被靜默四捨五入）
ALTER TABLE public.pending_quotes ADD COLUMN IF NOT EXISTS tour_date DATE;
ALTER TABLE public.pending_quotes ADD COLUMN IF NOT EXISTS notify_failed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.pending_quotes ALTER COLUMN unit_price  TYPE NUMERIC(12,2);
ALTER TABLE public.pending_quotes ALTER COLUMN total_price TYPE NUMERIC(12,2);
ALTER TABLE public.pending_quotes ALTER COLUMN final_price TYPE NUMERIC(12,2);

-- 待審清單（按時間倒序）
CREATE INDEX IF NOT EXISTS idx_pending_quotes_status ON public.pending_quotes(status, created_at DESC);
-- 依客人查最近報價
CREATE INDEX IF NOT EXISTS idx_pending_quotes_user ON public.pending_quotes(line_user_id, created_at DESC);
-- 防重複詢價：查同一客人同活動同日期同人數是否已有 pending
CREATE INDEX IF NOT EXISTS idx_pending_quotes_dedupe
  ON public.pending_quotes(line_user_id, activity_code, tour_date, guest_count, status);

-- ============================================
-- RLS：後台 login 會建立 Supabase Auth session（見 api/auth/login），
--      瀏覽器端 client 是 authenticated role；LINE bot 走 service_role 不受 RLS 限制。
-- ============================================
ALTER TABLE public.pending_quotes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated access" ON public.pending_quotes;
CREATE POLICY "Authenticated access" ON public.pending_quotes
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- RLS 只是「允許」，還要有 table 權限才讀得到（同 supabase-migration-rls-chat.sql）
GRANT ALL ON public.pending_quotes TO authenticated;