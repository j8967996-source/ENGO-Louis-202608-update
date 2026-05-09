-- =============================================================
-- Migration: Cloudbeds 表加 RLS policy (修 403)
-- 跟 supabase-migration-cloudbeds-integration.sql 配套.
-- 同事建表時忘了加 RLS, 導致 backoffice 用 authenticated client 讀寫 hotel_properties
-- 等 3 張表都被 Supabase 擋成 403.
-- 這支跟 backoffice 既有 schema 的 pattern 一致 (Authenticated access 全開).
-- =============================================================

DO $$
DECLARE
  t TEXT;
BEGIN
  FOR t IN
    SELECT unnest(ARRAY[
      'hotel_properties',
      'hotel_room_types',
      'cloudbeds_rate_cache'
    ])
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    -- DROP POLICY IF EXISTS 重跑安全
    EXECUTE format('DROP POLICY IF EXISTS "Authenticated access" ON %I', t);
    EXECUTE format(
      'CREATE POLICY "Authenticated access" ON %I FOR ALL TO authenticated USING (true) WITH CHECK (true)',
      t
    );
  END LOOP;
END;
$$;
