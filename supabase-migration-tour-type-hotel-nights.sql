-- =============================================================
-- Migration: tour_type_hotel_nights — 每個套餐每晚分別綁房型
-- =============================================================
--
-- 取代 tour_types.default_hotel_room_type_id (那個只能綁「整套同一間」).
-- 一個 5D4N 套餐 → 4 row, 每晚一個 hotel_room_type_id.
--
-- 算成本邏輯 (per-pax):
--   for each night: cost += fallback_price / pax_per_room
--
-- UNIQUE (tour_type_id, night_number) 確保不重複設.
-- ON DELETE CASCADE: 刪 tour_type 連帶刪這些 row.
-- =============================================================

CREATE TABLE IF NOT EXISTS tour_type_hotel_nights (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tour_type_id UUID NOT NULL REFERENCES tour_types(id) ON DELETE CASCADE,
  night_number INT NOT NULL CHECK (night_number >= 1),
  hotel_room_type_id UUID NOT NULL REFERENCES hotel_room_types(id),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (tour_type_id, night_number)
);

CREATE INDEX IF NOT EXISTS idx_tour_type_hotel_nights_tour
  ON tour_type_hotel_nights(tour_type_id);

COMMENT ON TABLE tour_type_hotel_nights IS
'套餐每晚住宿安排. /sales-tools/quote 快速報價算住宿成本: sum(fallback_price / pax_per_room) for each night.';

-- 把舊欄位標記為 deprecated (不 DROP, 怕意外丟資料)
COMMENT ON COLUMN tour_types.default_hotel_room_type_id IS
'DEPRECATED — 已被 tour_type_hotel_nights 取代. UI / hook 已切過去, 確認沒問題後可下 ALTER TABLE tour_types DROP COLUMN default_hotel_room_type_id.';
