-- =============================================================
-- Migration: 加 updated_by 欄位讓 booking / group 知道是誰最後改的
-- updated_by      : auth.users 的 id (連結用)
-- updated_by_name : 顯示名稱快照 (避免每次撈 auth.users)
--                   注意這是 snapshot, 使用者改名後舊紀錄不會跟著變
-- updated_at 已經有現成的 trigger 自動更新, 不用動
-- =============================================================

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_by_name TEXT;

ALTER TABLE groups
  ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_by_name TEXT;
