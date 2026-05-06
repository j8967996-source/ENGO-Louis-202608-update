-- ============================================================
-- Roles migration: 'user' → admin / tour_guide / customer_service / accountant
--
-- 把舊的 backoffice_users.role CHECK constraint 換掉, 並把現有 'user'
-- 一律降級成 'customer_service' (最常見的角色, 跑完之後請進 Backoffice
-- Users 後台逐一確認 / 改成正確角色)。
-- 這支 migration 只動 public schema, 如果有 dev schema 要套, 同步跑一份。
-- ============================================================

BEGIN;

-- 1) 先把舊的 CHECK constraint 拿掉, 不然下面 UPDATE 改成 'customer_service' 會被擋
ALTER TABLE backoffice_users DROP CONSTRAINT IF EXISTS backoffice_users_role_check;

-- 2) 把現有 'user' 全部改成 customer_service (請事後人工調整)
UPDATE backoffice_users SET role = 'customer_service' WHERE role = 'user';

-- 3) 加上新的 CHECK constraint (四個合法角色)
ALTER TABLE backoffice_users
  ADD CONSTRAINT backoffice_users_role_check
  CHECK (role IN ('admin', 'tour_guide', 'customer_service', 'accountant'));

-- 4) 改 default (新建使用者預設 customer_service, 不要再用 'user')
ALTER TABLE backoffice_users ALTER COLUMN role SET DEFAULT 'customer_service';

COMMIT;
