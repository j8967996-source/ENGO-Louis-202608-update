-- =============================================================
-- Migration: 通知系統改為 per-user
-- 目的:
--   1. 修正多人共用「已讀」狀態的 bug — 每筆通知綁一個 user
--   2. 為「明天起團通知導遊」功能加上 guides → auth.users 連結
--
-- 注意: 舊通知資料無法回填 user_id, 會被清空
-- =============================================================

-- 1. 清掉舊通知 (因為沒辦法還原給誰看)
DELETE FROM notifications;

-- 2. notifications 加 user_id (NOT NULL, 一筆通知 = 一個收件人)
ALTER TABLE notifications
  ADD COLUMN user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE;

-- 重建索引 (改成 user_id 為主)
DROP INDEX IF EXISTS idx_notifications_unread;
CREATE INDEX idx_notifications_user_unread
  ON notifications(user_id, is_read, created_at DESC);

-- 3. guides 加 user_id (Nullable, 因為不是每個導遊都有後台帳號)
ALTER TABLE guides
  ADD COLUMN user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX idx_guides_user ON guides(user_id);

-- 4. 把 notifications 加進 realtime publication
--    (sidebar 用 realtime subscription 取代 30s polling, 沒這行通知不會即時跳)
ALTER PUBLICATION supabase_realtime ADD TABLE notifications;

-- =============================================================
-- 跑完後手動把 guides 對應到登入帳號:
--   UPDATE guides SET user_id = (SELECT id FROM auth.users WHERE email = 'olan@erp.local')
--   WHERE name = 'Olan';
-- 沒對應的導遊就不會收到通知 (但行事曆顯示不受影響)
-- =============================================================
