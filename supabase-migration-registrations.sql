-- ============================================================
-- registrations: 客人自填的線上報名表 (通用表單, 填完客服再配對訂單)
-- 公開頁 /register 用 anon 身分送出; 後台 (authenticated) 可讀寫
-- 在 Supabase SQL Editor 跑一次 (可重複跑)
-- ============================================================

CREATE TABLE IF NOT EXISTS registrations (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  rep_name           TEXT NOT NULL,                 -- 代表人姓名
  rep_contact        TEXT NOT NULL,                 -- LINE ID / 電話
  preferred_date     DATE,                          -- 預計出發日
  tour_note          TEXT,                          -- 想去的團型 / 天數 / 備註
  travelers          JSONB NOT NULL DEFAULT '[]'::jsonb,  -- 每位旅客 [{name_zh,name_en,birthday,gender, can_swim, conditions[], pregnant, pregnancy_weeks, allergy, other}]
  declaration_agreed BOOLEAN NOT NULL DEFAULT false,  -- 已勾「屬實無隱瞞」聲明
  status             TEXT NOT NULL DEFAULT 'new',   -- new / handled
  matched_booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  staff_note         TEXT,                          -- 後台備註
  created_at         TIMESTAMPTZ DEFAULT NOW(),
  updated_at         TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE registrations ENABLE ROW LEVEL SECURITY;
-- 公開表單: 未登入(anon)只能新增, 不能讀別人的
DROP POLICY IF EXISTS "anon can submit" ON registrations;
CREATE POLICY "anon can submit" ON registrations FOR INSERT TO anon WITH CHECK (true);
-- 後台: 登入者可讀寫
DROP POLICY IF EXISTS "Authenticated access" ON registrations;
CREATE POLICY "Authenticated access" ON registrations FOR ALL TO authenticated USING (true) WITH CHECK (true);
