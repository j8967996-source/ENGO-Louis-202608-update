-- =============================================================
-- Migration: tour_types 綁預設住宿房型
-- =============================================================
--
-- 用途:
--   /sales-tools/quote 快速報價的售價含住宿, 但 tour_type_templates 不放住宿項目.
--   → 每個 tour_type 綁一個預設 hotel_room_types, 算成本時自動加入住宿:
--      perPaxNightCost = fallback_price / pax_per_room
--      perPaxTourCost  = perPaxNightCost × duration_nights
--
--   未來 Cloudbeds 接通可以動態抓即時房價取代 fallback_price.
-- =============================================================

ALTER TABLE tour_types
  ADD COLUMN IF NOT EXISTS default_hotel_room_type_id UUID REFERENCES hotel_room_types(id);

COMMENT ON COLUMN tour_types.default_hotel_room_type_id IS
'預設住宿房型 (FK → hotel_room_types). 快速報價算成本時, 從 hotel_room_types.fallback_price × duration_nights / pax_per_room 取人均住宿成本.';
