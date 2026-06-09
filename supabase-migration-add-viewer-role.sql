-- ============================================================
-- 新增 'viewer' 角色：純檢視（給闆娘等只需要看不需要動的人）
-- 把 backoffice_users.role CHECK constraint 從 4 個角色擴成 5 個。
-- 跟 lib/permissions.ts 的 ROLES 陣列保持同步。
-- ============================================================

BEGIN;

-- 1) 拿掉舊的 CHECK
ALTER TABLE backoffice_users DROP CONSTRAINT IF EXISTS backoffice_users_role_check;

-- 2) 加上新的 CHECK（多了 'viewer'）
ALTER TABLE backoffice_users
  ADD CONSTRAINT backoffice_users_role_check
  CHECK (role IN ('admin', 'tour_guide', 'customer_service', 'accountant', 'viewer'));

COMMIT;
