-- ============================================================
-- 新訂單建立 → 自動通知所有 admin + 客服 (customer_service)
-- 任何來源建立 bookings 都會觸發 (含 Registrations 轉訂單、客服直接建、客製團等)
-- 在 Supabase SQL Editor 跑一次 (需先有 bookings + notifications 表)
-- 跟現有「新報名通知」(notify_new_registration) 同一套寫法
-- ============================================================

CREATE OR REPLACE FUNCTION notify_new_booking()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO notifications (type, title, message, user_id, booking_id)
  SELECT
    'booking_created',
    '新訂單建立',
    COALESCE(NEW.representative_name, '(未填)') || ' · ' ||
      COALESCE(NEW.booking_number, NEW.id::text) ||
      COALESCE(' · ' || NEW.start_date::text, ''),
    u.id,
    NEW.id
  FROM auth.users u
  WHERE u.raw_user_meta_data->>'role' IN ('admin', 'customer_service');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_new_booking ON bookings;
CREATE TRIGGER trg_notify_new_booking
  AFTER INSERT ON bookings
  FOR EACH ROW EXECUTE FUNCTION notify_new_booking();
