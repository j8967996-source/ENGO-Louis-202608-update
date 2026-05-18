-- =============================================================
-- Migration: tour_type_hotel_nights RLS policy
-- =============================================================
--
-- Supabase 新表預設啟用 RLS 但沒 policy → 全部擋下.
-- 跟 tour_types / tour_type_templates 一致, 允許 authenticated 完全存取.
-- =============================================================

ALTER TABLE tour_type_hotel_nights ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "auth_all" ON tour_type_hotel_nights;
CREATE POLICY "auth_all"
  ON tour_type_hotel_nights
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);
