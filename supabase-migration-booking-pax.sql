-- ============================================================
-- bookings.pax: 報價人數 (建 booking 時填)
-- 團費 = 售價 × pax; 沒填則 folio 退回用實際旅客數
-- 在 Supabase SQL Editor 跑一次即可 (可重複跑)
-- ============================================================

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS pax INT;
COMMENT ON COLUMN bookings.pax IS '報價人數 (建 booking 時填; 團費=售價×pax). 沒填則 folio 用實際旅客數';
