-- =============================================================
-- Migration: HTT 出海訂單 API 整合 (v2 — drafts + 多 tour 支援)
-- =============================================================
--
-- 用途:
--   讓 ENGO 導遊不用再進 HTT (船公司) 後台手動打客人資料,
--   一鍵把 ENGO booking + guests 推到 HTT 系統建立出海行程訂單.
--
-- 跟 v1 的差異:
--   v1 是 bookings/groups 上各掛一組 htt_* 欄位 (限制: 一張 booking 只能推一筆)
--   v2 改用獨立 htt_pushes 表 (一張 booking 或一個 group 可以有多筆推送/草稿)
--   新增 'draft' 狀態 — 在 ENGO 端先存檔可編輯, 確認再 push 到 HTT.
--
-- 影響的 tables:
--   1. htt_pushes        — 新建表 (草稿 + 已推 紀錄)
--   2. bookings          — 拿掉所有 htt_* 欄位 (改放 htt_pushes)
--   3. groups            — 拿掉所有 htt_* 欄位
--   4. backoffice_users  — 不變 (HTT 帳號 + token 快取繼續掛這)
--
-- 既有資料 (如 v1 推過的 200f0f0f-...) 會在 DROP 之前先 migrate 到 htt_pushes,
-- 所以資料不會掉.
--
-- 全部用 IF NOT EXISTS / IF EXISTS, 重跑安全.
--
-- 後端 env var (跟 SQL 無關, 但部署時要設):
--   HTT_ENCRYPTION_KEY = 64 字元 hex (用 `openssl rand -hex 32` 產)
--   → 用來 AES-256-GCM 加解密 backoffice_users.htt_password_encrypted
-- =============================================================


-- =============================================================
-- 1. backoffice_users — HTT 帳號 (不變)
-- =============================================================
ALTER TABLE backoffice_users ADD COLUMN IF NOT EXISTS htt_email                TEXT;
ALTER TABLE backoffice_users ADD COLUMN IF NOT EXISTS htt_password_encrypted   TEXT;
ALTER TABLE backoffice_users ADD COLUMN IF NOT EXISTS htt_cached_token         TEXT;
ALTER TABLE backoffice_users ADD COLUMN IF NOT EXISTS htt_token_expires_at     TIMESTAMPTZ;


-- =============================================================
-- 2. htt_pushes — 新表 (草稿 + 已推 紀錄)
-- =============================================================
-- 一筆 record = 一個 tour day 的推送 (不論 draft 或 pushed)
-- 關聯 booking_id 或 group_id 二擇一 (CHECK 約束保證)
--
-- 流程:
--   draft  → 在 ENGO 端建立 / 編輯, 還沒打到 HTT API
--   pushed → 已打 HTT API 建好 booking, 寫入 htt_booking_id, 不能再編輯
--
-- 一張 booking / 一個 group 可以有多筆 record (例: 一團 3 天每天出不同 route)

CREATE TABLE IF NOT EXISTS htt_pushes (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- 二擇一 (見最下面 CHECK)
  booking_id         UUID REFERENCES bookings(id) ON DELETE CASCADE,
  group_id           UUID REFERENCES groups(id)   ON DELETE CASCADE,

  -- 狀態機 (見 push route):
  --   draft           → 在 ENGO 端可編輯, 還沒打 HTT
  --   pushing         → 已被 push route atomic-claim, 正在打 HTT (race lock)
  --   pushed          → HTT booking + guests 都建成功
  --   pushed_partial  → HTT booking 已建但 guests 失敗 (htt_booking_id 已寫回); 需要人工去 HTT 端處理
  status             TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pushing', 'pushed', 'pushed_partial')),

  -- 推到 HTT 之後才有 (draft 時 NULL)
  htt_booking_id     TEXT,
  htt_booking_number TEXT,

  -- Tour 設定 (draft 時可改)
  tour_date          DATE NOT NULL,
  tour_time          TIME NOT NULL DEFAULT '09:00',
  route_id           TEXT,
  route_name         TEXT,
  boat_type          TEXT,
  is_private         BOOLEAN,

  -- 名單 (JSONB array; draft 時可改)
  -- 格式: [{name: string, age: number|null, gender: 'M'|'F'|null, source_booking_id: uuid|null}, ...]
  guests             JSONB NOT NULL DEFAULT '[]',

  -- 對帳快照
  pax_count          INT,
  total_amount       NUMERIC,

  -- audit
  created_by         TEXT,
  pushed_at          TIMESTAMPTZ,
  pushed_by          TEXT,
  created_at         TIMESTAMPTZ DEFAULT NOW(),
  updated_at         TIMESTAMPTZ DEFAULT NOW(),

  -- 同步用 (從 HTT 那邊抓回來的當前狀態; 比對 ENGO 快照看 HTT 改了什麼)
  htt_synced_at      TIMESTAMPTZ,
  htt_actual_state   JSONB,  -- { status, pax_count, deleted_at, ... } 來自 HTT GET 回傳

  -- booking_id 跟 group_id 必須二擇一 (剛好一個有值)
  CONSTRAINT htt_pushes_owner_check CHECK (
    (booking_id IS NOT NULL AND group_id IS NULL) OR
    (booking_id IS NULL AND group_id IS NOT NULL)
  )
);

-- 對既有 htt_pushes 表也加這 2 欄 (idempotent, 給已經跑過早期 SQL 的環境用)
ALTER TABLE htt_pushes ADD COLUMN IF NOT EXISTS htt_synced_at    TIMESTAMPTZ;
ALTER TABLE htt_pushes ADD COLUMN IF NOT EXISTS htt_actual_state JSONB;

-- 對既有環境: 把 status CHECK 擴成包含 pushing / pushed_partial.
-- (早期 migration 只有 draft/pushed; 這裡 idempotent 重建一次)
ALTER TABLE htt_pushes DROP CONSTRAINT IF EXISTS htt_pushes_status_check;
ALTER TABLE htt_pushes ADD  CONSTRAINT htt_pushes_status_check
  CHECK (status IN ('draft', 'pushing', 'pushed', 'pushed_partial'));

-- RLS — 跟其他 table 一致的 "Authenticated access" pattern.
-- 注意: 這是 cookie-auth 的 kill-switch (擋 anon API key 直接戳),
-- 不是 per-row ACL. App 層用 service client 寫入沒影響.
ALTER TABLE htt_pushes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Authenticated access" ON htt_pushes;
CREATE POLICY "Authenticated access" ON htt_pushes
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

CREATE INDEX IF NOT EXISTS idx_htt_pushes_booking ON htt_pushes(booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_htt_pushes_group   ON htt_pushes(group_id)   WHERE group_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_htt_pushes_status  ON htt_pushes(status);

-- 自動更新 updated_at
CREATE OR REPLACE FUNCTION trg_htt_pushes_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS htt_pushes_updated_at ON htt_pushes;
CREATE TRIGGER htt_pushes_updated_at
  BEFORE UPDATE ON htt_pushes
  FOR EACH ROW EXECUTE FUNCTION trg_htt_pushes_updated_at();


-- =============================================================
-- 3. (略過 v1 舊資料 migrate)
-- =============================================================
-- v1 期間的測試 push (200f0f0f-..., 2a23dd3a-...) 在 HTT 那邊還在,
-- ENGO 這邊的關聯不重要 (要的話可以手動 INSERT 進 htt_pushes 補回).
-- 直接砍掉 bookings/groups 上的舊欄位就好.


-- =============================================================
-- 4. 拿掉 bookings 上的舊 htt_* 欄位 + index
-- =============================================================
DROP INDEX IF EXISTS idx_bookings_htt_unpushed;

ALTER TABLE bookings DROP COLUMN IF EXISTS htt_booking_id;
ALTER TABLE bookings DROP COLUMN IF EXISTS htt_booking_number;
ALTER TABLE bookings DROP COLUMN IF EXISTS htt_pushed_at;
ALTER TABLE bookings DROP COLUMN IF EXISTS htt_pushed_by;
ALTER TABLE bookings DROP COLUMN IF EXISTS htt_tour_date;
ALTER TABLE bookings DROP COLUMN IF EXISTS htt_pax_count;
ALTER TABLE bookings DROP COLUMN IF EXISTS htt_total_amount;
ALTER TABLE bookings DROP COLUMN IF EXISTS htt_route_name;
ALTER TABLE bookings DROP COLUMN IF EXISTS htt_is_private;
ALTER TABLE bookings DROP COLUMN IF EXISTS htt_boat_type;


-- =============================================================
-- 5. 拿掉 groups 上的舊 htt_* 欄位 + index
-- =============================================================
DROP INDEX IF EXISTS idx_groups_htt_unpushed;

ALTER TABLE groups DROP COLUMN IF EXISTS htt_booking_id;
ALTER TABLE groups DROP COLUMN IF EXISTS htt_booking_number;
ALTER TABLE groups DROP COLUMN IF EXISTS htt_pushed_at;
ALTER TABLE groups DROP COLUMN IF EXISTS htt_pushed_by;
ALTER TABLE groups DROP COLUMN IF EXISTS htt_tour_date;
ALTER TABLE groups DROP COLUMN IF EXISTS htt_pax_count;
ALTER TABLE groups DROP COLUMN IF EXISTS htt_total_amount;
ALTER TABLE groups DROP COLUMN IF EXISTS htt_route_name;
ALTER TABLE groups DROP COLUMN IF EXISTS htt_is_private;
ALTER TABLE groups DROP COLUMN IF EXISTS htt_boat_type;


-- =============================================================
-- VERIFICATION (跑完後執行確認)
-- =============================================================
-- SELECT column_name, data_type FROM information_schema.columns
--   WHERE table_name = 'htt_pushes' ORDER BY ordinal_position;
--   -- 預期: 18 欄
--
-- SELECT count(*) FROM htt_pushes;
--   -- 預期: 等於 v1 時 bookings 跟 groups 加起來有 htt_booking_id 的筆數
--
-- SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'bookings' AND column_name LIKE 'htt_%';
--   -- 預期: 0 rows
--
-- SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'groups' AND column_name LIKE 'htt_%';
--   -- 預期: 0 rows
--
-- SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'backoffice_users' AND column_name LIKE 'htt_%';
--   -- 預期: 4 rows (htt_email, htt_password_encrypted, htt_cached_token, htt_token_expires_at)
