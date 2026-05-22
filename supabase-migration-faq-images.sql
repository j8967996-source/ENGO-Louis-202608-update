-- ============================================
-- FAQ 圖片支援
--   1. kb_articles 加 images 欄位（陣列存圖片 URL）
--   2. Supabase Storage 建 faq-images public bucket
--   3. Bucket policies：authenticated 上傳/刪除，public 讀取
-- ============================================

-- 1. images 欄位
ALTER TABLE kb_articles ADD COLUMN IF NOT EXISTS images TEXT[] NOT NULL DEFAULT '{}';

-- 2. 建 bucket（public 讀取）
INSERT INTO storage.buckets (id, name, public)
VALUES ('faq-images', 'faq-images', true)
ON CONFLICT (id) DO NOTHING;

-- 3. Policies
-- 公開讀（任何人都能透過 URL 拿到圖）
DROP POLICY IF EXISTS "Public read faq-images" ON storage.objects;
CREATE POLICY "Public read faq-images"
  ON storage.objects FOR SELECT
  TO public
  USING (bucket_id = 'faq-images');

-- 後台登入用戶可上傳
DROP POLICY IF EXISTS "Authenticated upload to faq-images" ON storage.objects;
CREATE POLICY "Authenticated upload to faq-images"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'faq-images');

-- 後台登入用戶可刪（換圖、清理）
DROP POLICY IF EXISTS "Authenticated delete from faq-images" ON storage.objects;
CREATE POLICY "Authenticated delete from faq-images"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'faq-images');
