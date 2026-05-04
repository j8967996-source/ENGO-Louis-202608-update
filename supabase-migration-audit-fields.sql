-- =============================================================
-- Migration: Audit fields (created_by / updated_by) — Stages A+B+D
--
-- Stage A: 把 backoffice_users 跟 auth.users 串起來
-- Stage B: 統一 audit 欄位 (created_by/updated_by UUID → auth.users) + 自動填 trigger
-- Stage D: 啟用 change_logs 自動記錄 INSERT/UPDATE/DELETE
--
-- 假設: bills/bill_lines/bill_allocations/vendors/cost_types/
--       gl_entries/gl_entry_lines/accounts_payable/accounts_payable_lines
--       這些表已經存在 (使用者已手動建在 Supabase)
-- 歷史 created_by/updated_by 資料: 都是空的, 直接 drop+recreate
-- =============================================================

-- =============================================================
-- Stage A: backoffice_users.auth_user_id bridge
-- =============================================================

ALTER TABLE backoffice_users
  ADD COLUMN IF NOT EXISTS auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_backoffice_users_auth_user_id ON backoffice_users(auth_user_id);

-- 回填: 既有的 backoffice_users 用 email convention 去配對 auth.users
-- (login route 把 username 轉成 ${username}@erp.local 當 email)
UPDATE backoffice_users bu
SET auth_user_id = au.id
FROM auth.users au
WHERE LOWER(bu.username) || '@erp.local' = au.email
  AND bu.auth_user_id IS NULL;

-- 顯示用 view: 給前端 JOIN auth uid → display_name 用
-- (避免直接 SELECT auth.users 需要 service role)
CREATE OR REPLACE VIEW v_audit_user AS
SELECT
  auth_user_id AS id,
  username,
  display_name,
  role
FROM backoffice_users
WHERE auth_user_id IS NOT NULL AND active = true;

-- view 的 SELECT 權限給已登入使用者 (RLS 由底層 backoffice_users policies 控)
GRANT SELECT ON v_audit_user TO authenticated;

-- =============================================================
-- Stage B: 統一 audit 欄位 + trigger
-- =============================================================

-- B.1 清掉 legacy 欄位 (歷史資料空的, 直接 drop)
ALTER TABLE bookings    DROP COLUMN IF EXISTS created_by;        -- TEXT, empty
ALTER TABLE bookings    DROP COLUMN IF EXISTS updated_by_name;   -- snapshot, replaced by JOIN
ALTER TABLE groups      DROP COLUMN IF EXISTS created_by;        -- TEXT, empty
ALTER TABLE groups      DROP COLUMN IF EXISTS updated_by_name;
ALTER TABLE folio_lines DROP COLUMN IF EXISTS created_by;        -- TEXT, empty

-- B.2 加 audit 欄位 (UUID + FK auth.users) 到所有需要追蹤的表
DO $$
DECLARE
  t TEXT;
  audit_tables TEXT[] := ARRAY[
    -- transactional
    'bookings', 'groups', 'folio_lines', 'sales_remittances',
    'order_items', 'guests', 'flights', 'hotel_reservations',
    'booking_guides', 'group_guides',
    -- accounting (Louis)
    'gl_entries', 'gl_entry_lines',
    'accounts_payable', 'accounts_payable_lines',
    'bills', 'bill_lines', 'bill_allocations',
    -- masters
    'transaction_codes', 'tour_types', 'guides',
    'service_items', 'tour_type_templates', 'service_item_prices',
    'vendors', 'cost_types'
  ];
BEGIN
  FOREACH t IN ARRAY audit_tables LOOP
    -- 跳過不存在的表 (例如 dev 環境有些表還沒建)
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = t) THEN
      EXECUTE format('
        ALTER TABLE %I
          ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
          ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
      ', t);
    END IF;
  END LOOP;
END $$;

-- B.3 自動填 audit 欄位的 trigger function
CREATE OR REPLACE FUNCTION set_audit_fields()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- INSERT: 如果 client 沒手動指定就用 auth.uid()
    -- (service role 下 auth.uid() = NULL, 那就讓欄位是 NULL)
    NEW.created_by := COALESCE(NEW.created_by, auth.uid());
    NEW.updated_by := COALESCE(NEW.updated_by, auth.uid());
  ELSIF TG_OP = 'UPDATE' THEN
    -- UPDATE: created_by 永遠不可改 (不管 client 傳什麼)
    NEW.created_by := OLD.created_by;
    -- updated_by: 用當下 auth.uid(); 若是 service role 保留舊值
    NEW.updated_by := COALESCE(auth.uid(), OLD.updated_by);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- B.4 套 trigger 到每張表
DO $$
DECLARE
  t TEXT;
  audit_tables TEXT[] := ARRAY[
    'bookings', 'groups', 'folio_lines', 'sales_remittances',
    'order_items', 'guests', 'flights', 'hotel_reservations',
    'booking_guides', 'group_guides',
    'gl_entries', 'gl_entry_lines',
    'accounts_payable', 'accounts_payable_lines',
    'bills', 'bill_lines', 'bill_allocations',
    'transaction_codes', 'tour_types', 'guides',
    'service_items', 'tour_type_templates', 'service_item_prices',
    'vendors', 'cost_types'
  ];
BEGIN
  FOREACH t IN ARRAY audit_tables LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = t) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_fields ON %I', t);
      EXECUTE format('
        CREATE TRIGGER trg_audit_fields
          BEFORE INSERT OR UPDATE ON %I
          FOR EACH ROW EXECUTE FUNCTION set_audit_fields()
      ', t);
    END IF;
  END LOOP;
END $$;

-- =============================================================
-- Stage D: change_logs 自動記錄
-- =============================================================
-- change_logs schema (已存在):
--   table_name TEXT, record_id UUID, action TEXT,
--   changed_by TEXT NOT NULL, old_data JSONB, new_data JSONB
--
-- changed_by 維持 TEXT, 存 auth.uid()::text 或 '<system>' 給 service-role 操作

-- D.1 trigger function
CREATE OR REPLACE FUNCTION log_table_changes()
RETURNS TRIGGER AS $$
DECLARE
  v_record_id UUID;
  v_old JSONB;
  v_new JSONB;
  v_changed_by TEXT;
BEGIN
  v_changed_by := COALESCE(auth.uid()::text, '<system>');

  IF TG_OP = 'INSERT' THEN
    v_record_id := NEW.id;
    v_old := NULL;
    v_new := to_jsonb(NEW);
  ELSIF TG_OP = 'UPDATE' THEN
    v_record_id := NEW.id;
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);
    -- 沒有實際變更的 update 不記 (避免每次過 trigger 都炸 log)
    IF v_old = v_new THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    v_record_id := OLD.id;
    v_old := to_jsonb(OLD);
    v_new := NULL;
  END IF;

  INSERT INTO change_logs (table_name, record_id, action, changed_by, old_data, new_data)
  VALUES (TG_TABLE_NAME, v_record_id, TG_OP, v_changed_by, v_old, v_new);

  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- D.2 套 trigger (跟 audit 一樣的表)
DO $$
DECLARE
  t TEXT;
  log_tables TEXT[] := ARRAY[
    'bookings', 'groups', 'folio_lines', 'sales_remittances',
    'order_items', 'guests', 'flights', 'hotel_reservations',
    'booking_guides', 'group_guides',
    'gl_entries', 'gl_entry_lines',
    'accounts_payable', 'accounts_payable_lines',
    'bills', 'bill_lines', 'bill_allocations',
    'transaction_codes', 'tour_types', 'guides',
    'service_items', 'tour_type_templates', 'service_item_prices',
    'vendors', 'cost_types'
  ];
BEGIN
  FOREACH t IN ARRAY log_tables LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = t) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_change_log ON %I', t);
      EXECUTE format('
        CREATE TRIGGER trg_change_log
          AFTER INSERT OR UPDATE OR DELETE ON %I
          FOR EACH ROW EXECUTE FUNCTION log_table_changes()
      ', t);
    END IF;
  END LOOP;
END $$;

-- D.3 索引 (大量寫入時很需要)
CREATE INDEX IF NOT EXISTS idx_change_logs_changed_by ON change_logs(changed_by);

-- =============================================================
-- 驗證
-- =============================================================
-- 跑完之後可以用這幾條 query 確認:
--
-- 1. backoffice_users 都有對到 auth_user_id:
--    SELECT username, auth_user_id FROM backoffice_users;
--
-- 2. 隨便 INSERT 一筆 booking, 確認 created_by/updated_by 自動填:
--    INSERT INTO bookings (...) VALUES (...) RETURNING created_by, updated_by;
--
-- 3. 確認 change_logs 有抓到:
--    SELECT table_name, action, changed_by, created_at
--    FROM change_logs ORDER BY created_at DESC LIMIT 10;
