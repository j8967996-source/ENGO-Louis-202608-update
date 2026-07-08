-- ============================================
-- 訂單行程表 PNG 上傳
--   1. bookings 加 itinerary_image_url 欄位（單一 PNG 的公開 URL）
--   2. Supabase Storage 建 itinerary-files public bucket
--   3. Bucket policies：authenticated 上傳/刪除，public 讀取（導遊可直接下載）
-- ============================================

-- 1. 欄位（單一行程表 PNG；重傳即覆蓋）
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS itinerary_image_url TEXT;

-- 2. 建 bucket（public 讀取，導遊靠 URL 直接下載）
INSERT INTO storage.buckets (id, name, public)
VALUES ('itinerary-files', 'itinerary-files', true)
ON CONFLICT (id) DO NOTHING;

-- 3. Policies
-- 公開讀（任何人都能透過 URL 下載，含導遊）
DROP POLICY IF EXISTS "Public read itinerary-files" ON storage.objects;
CREATE POLICY "Public read itinerary-files"
  ON storage.objects FOR SELECT
  TO public
  USING (bucket_id = 'itinerary-files');

-- 後台登入用戶可上傳（前端另以角色再擋一層：只有 admin / customer_service）
DROP POLICY IF EXISTS "Authenticated upload to itinerary-files" ON storage.objects;
CREATE POLICY "Authenticated upload to itinerary-files"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'itinerary-files');

-- 後台登入用戶可刪（換圖、清理）
DROP POLICY IF EXISTS "Authenticated delete from itinerary-files" ON storage.objects;
CREATE POLICY "Authenticated delete from itinerary-files"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'itinerary-files');
