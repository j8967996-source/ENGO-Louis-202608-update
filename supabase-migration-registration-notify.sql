-- ============================================================
-- 新線上報名 → 自動通知所有 admin + 客服 (customer_service)
-- 公開表單(anon)送出時, 由 DB trigger 寫 notifications (不需登入/API)
-- 在 Supabase SQL Editor 跑一次 (需先有 registrations 表)
-- ============================================================

CREATE OR REPLACE FUNCTION notify_new_registration()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO notifications (type, title, message, user_id)
  SELECT
    'registration_created',
    '新線上報名',
    NEW.rep_name || ' 送出報名 · ' || COALESCE(jsonb_array_length(NEW.travelers), 0) || ' 人',
    u.id
  FROM auth.users u
  WHERE u.raw_user_meta_data->>'role' IN ('admin', 'customer_service');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_new_registration ON registrations;
CREATE TRIGGER trg_notify_new_registration
  AFTER INSERT ON registrations
  FOR EACH ROW EXECUTE FUNCTION notify_new_registration();
