-- ============================================================
-- registration_form_config: 報名表的可編輯設定 (標題/說明/聲明/健康狀況選項)
-- 公開表單 /register 用 anon 讀; 後台編輯用 authenticated 寫
-- 在 Supabase SQL Editor 跑一次 (可重複跑)
-- ============================================================

CREATE TABLE IF NOT EXISTS registration_form_config (
  id INT PRIMARY KEY DEFAULT 1,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,   -- {title,subtitle,conditions[],declaration,consentTitle,consentDesc} 各含 {zh,en}
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT registration_form_config_single CHECK (id = 1)
);
INSERT INTO registration_form_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE registration_form_config ENABLE ROW LEVEL SECURITY;
-- 公開表單需讀設定 → anon 可讀
DROP POLICY IF EXISTS "anon can read" ON registration_form_config;
CREATE POLICY "anon can read" ON registration_form_config FOR SELECT TO anon USING (true);
-- 後台可讀寫
DROP POLICY IF EXISTS "Authenticated access" ON registration_form_config;
CREATE POLICY "Authenticated access" ON registration_form_config FOR ALL TO authenticated USING (true) WITH CHECK (true);
