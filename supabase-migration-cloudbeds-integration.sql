-- =============================================================
-- Migration: Cloudbeds 整合 — 飯店主檔 + OAuth token + 房價快取
-- =============================================================
--
-- 用途:
--   讓報價試算 (sales-tools/quote) 的住宿成本不再寫死在 quote-data.ts,
--   而是從 Cloudbeds API 抓即時牌價 → 套合約折扣 → 算出我們的成本.
--
-- 涉及的 tables:
--   1. hotel_properties      — 飯店主檔 (對應 Cloudbeds property)
--   2. hotel_room_types      — 房型主檔 (對應 Cloudbeds room type)
--   3. cloudbeds_rate_cache  — Cloudbeds 牌價快取 (避免每次都打 API)
--
-- 注意: 認證直接用既有的 CLOUDBEDS_API_KEY (booking 整合已在用),
--       不需要 OAuth, 也不存 access token 在 DB.
--
-- 設定流程 (DB migration 跑完後):
--   1. admin 進 /masters/hotels 看到 seed 進來的飯店清單
--   2. 點某家飯店 → 從下拉選 Cloudbeds property (打 /api/cloudbeds?action=getHotels 取列表)
--   3. 進入飯店設房型 → 對應到 Cloudbeds room_type_id
--   4. 客製報價時, 系統會自動抓 Cloudbeds 牌價 × contract_discount = 成本
--
-- 全部用 IF NOT EXISTS / IF EXISTS, 重跑安全.
-- =============================================================


-- =============================================================
-- 1. hotel_properties — 飯店主檔
-- =============================================================
-- 一筆 = 一家飯店 (對應 Cloudbeds 一個 property)
-- contract_discount: 我們拿到的合約折扣, 1.0 = 沒折扣, 0.65 = 65 折
--                    成本 = Cloudbeds 牌價 × contract_discount
--                    (若 cloudbeds_property_id 為空則用 fallback_price)
CREATE TABLE IF NOT EXISTS hotel_properties (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code                     TEXT NOT NULL UNIQUE,                  -- e.g. 's_resort'
  name                     TEXT NOT NULL,                         -- 'S Resort'
  cloudbeds_property_id    TEXT,                                  -- Cloudbeds 內部 property id (admin 手動填)
  contract_discount        NUMERIC NOT NULL DEFAULT 1.0,          -- 0~1, 越低折扣越多
  is_active                BOOLEAN NOT NULL DEFAULT TRUE,
  display_order            INT NOT NULL DEFAULT 0,                -- UI 排序用
  notes                    TEXT,                                  -- 備註 (e.g. 「淡季限定 65 折」)

  created_at               TIMESTAMPTZ DEFAULT NOW(),
  updated_at               TIMESTAMPTZ DEFAULT NOW(),

  CONSTRAINT hotel_properties_discount_range CHECK (contract_discount > 0 AND contract_discount <= 1)
);

CREATE INDEX IF NOT EXISTS idx_hotel_properties_active ON hotel_properties(is_active);

CREATE OR REPLACE FUNCTION trg_hotel_properties_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS hotel_properties_updated_at ON hotel_properties;
CREATE TRIGGER hotel_properties_updated_at
  BEFORE UPDATE ON hotel_properties
  FOR EACH ROW EXECUTE FUNCTION trg_hotel_properties_updated_at();


-- =============================================================
-- 2. hotel_room_types — 房型主檔
-- =============================================================
-- 一筆 = 飯店內的一個房型 (對應 Cloudbeds room type)
-- legacy_item_id: 給遷移用, 對應 quote-data.ts DEFAULT_ITEMS 的 id (e.g. 'h_s_twin')
-- pax_per_room:   每間房住幾人 (S Twin = 2, S Family = 4)
--                 用來把「Cloudbeds 整間房牌價」攤分成「每人單價」
CREATE TABLE IF NOT EXISTS hotel_room_types (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id              UUID NOT NULL REFERENCES hotel_properties(id) ON DELETE CASCADE,
  code                     TEXT NOT NULL,                         -- e.g. 'twin_double', 'ov'
  name                     TEXT NOT NULL,                         -- 'Twin/Double', 'OV'
  cloudbeds_room_type_id   TEXT,                                  -- Cloudbeds 內部 room type id
  ccy                      TEXT NOT NULL DEFAULT 'PHP' CHECK (ccy IN ('PHP', 'TWD')),

  fallback_price           NUMERIC NOT NULL,                      -- Cloudbeds 沒回應時的備援「整間房」價
  pax_per_room             INT NOT NULL DEFAULT 2,                -- 每房住幾人

  legacy_item_id           TEXT,                                  -- 對應 quote-data.ts 的 id, e.g. 'h_s_twin'
  is_active                BOOLEAN NOT NULL DEFAULT TRUE,
  display_order            INT NOT NULL DEFAULT 0,
  notes                    TEXT,

  created_at               TIMESTAMPTZ DEFAULT NOW(),
  updated_at               TIMESTAMPTZ DEFAULT NOW(),

  UNIQUE(property_id, code),
  CONSTRAINT hotel_room_types_pax_positive CHECK (pax_per_room > 0)
);

CREATE INDEX IF NOT EXISTS idx_hotel_room_types_property ON hotel_room_types(property_id);
CREATE INDEX IF NOT EXISTS idx_hotel_room_types_legacy   ON hotel_room_types(legacy_item_id) WHERE legacy_item_id IS NOT NULL;

DROP TRIGGER IF EXISTS hotel_room_types_updated_at ON hotel_room_types;
CREATE TRIGGER hotel_room_types_updated_at
  BEFORE UPDATE ON hotel_room_types
  FOR EACH ROW EXECUTE FUNCTION trg_hotel_properties_updated_at();


-- =============================================================
-- 3. cloudbeds_rate_cache — Cloudbeds 牌價快取
-- =============================================================
-- 客服在報價頁查價時, 先查這個 cache, miss 才打 Cloudbeds.
-- TTL: 1 小時 (在 server 邏輯判斷 cached_at, 過期就 refetch)
-- 牌價變動沒那麼快, cache 1 小時對價格判斷夠精準.
CREATE TABLE IF NOT EXISTS cloudbeds_rate_cache (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cloudbeds_property_id       TEXT NOT NULL,
  cloudbeds_room_type_id      TEXT NOT NULL,
  check_in_date               DATE NOT NULL,
  check_out_date              DATE NOT NULL,
  rate_per_night              NUMERIC NOT NULL,                   -- 整間房 / 每晚 牌價
  ccy                         TEXT NOT NULL DEFAULT 'PHP',
  raw_response                JSONB,                              -- 留 Cloudbeds 原始回傳, 之後 debug / 多房型查價用
  cached_at                   TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE(cloudbeds_property_id, cloudbeds_room_type_id, check_in_date, check_out_date)
);

CREATE INDEX IF NOT EXISTS idx_cloudbeds_rate_cache_lookup
  ON cloudbeds_rate_cache(cloudbeds_property_id, cloudbeds_room_type_id, check_in_date);

CREATE INDEX IF NOT EXISTS idx_cloudbeds_rate_cache_age
  ON cloudbeds_rate_cache(cached_at);


-- =============================================================
-- 4. seed 既有飯店 (從 quote-data.ts DEFAULT_ITEMS 倒入)
-- =============================================================
-- 先把已經知道的飯店 + 房型建出來, cloudbeds_property_id / room_type_id 留空,
-- 等 admin 拿到 API 後再去 /masters/hotels 一個一個填.
-- ON CONFLICT (code) DO NOTHING — 重跑不會覆蓋現有資料.

INSERT INTO hotel_properties (code, name, contract_discount, display_order, notes) VALUES
  ('s_resort',     'S Resort',     1.00, 1,  '一般房 5000/間, 一房 2 人'),
  ('h_hotel',      'H Hotel',      1.00, 2,  'MV/OV/FM 三房型'),
  ('pcl',          'PCL',          0.65, 3,  '淡季合約 65 折'),
  ('nbr',          'NBR',          1.00, 4,  'Nacpan Beach Resort'),
  ('nbg',          'NBG',          1.00, 5,  'Nacpan Glamping'),
  ('nbv',          'NBV',          0.65, 6,  'Nacpan Beach Villa, 含 Villa 樓中樓'),
  ('j_hostel',     'J Hostel',     0.65, 7,  '淡季合約 65 折'),
  ('casa_ceilie',  'Casa Ceilie',  0.65, 8,  '淡季合約 65 折'),
  ('z_garden',     'Z Garden',     1.00, 9,  '新增, 待補單價'),
  ('sibaltan',     'Sibaltan',     0.65, 10, 'Ursula/Isla — 不在 Cloudbeds, 永遠走 fallback_price')
ON CONFLICT (code) DO NOTHING;

-- 房型 seed (對應 quote-data.ts DEFAULT_ITEMS 內所有 ccy='PHP' 的住宿項目)
-- fallback_price = quote.html 裡的「每人」單價 × pax_per_room (還原成「每房」)
-- 假設 pax_per_room = 2 (Twin/Double 為主, 之後可在 admin UI 改)
WITH p AS (
  SELECT id, code FROM hotel_properties
)
INSERT INTO hotel_room_types (property_id, code, name, ccy, fallback_price, pax_per_room, legacy_item_id, display_order) VALUES
  -- S Resort
  ((SELECT id FROM p WHERE code='s_resort'),    'twin_double',     'Twin/Double',                'PHP', 5000,  2, 'h_s_twin',       1),
  ((SELECT id FROM p WHERE code='s_resort'),    'ov',              'OV (Ocean View)',            'PHP', 10000, 2, 'h_s_ov',         2),
  -- H Hotel
  ((SELECT id FROM p WHERE code='h_hotel'),     'mv',              'MV (Mountain View)',         'PHP', 6500,  2, 'h_h_mv',         1),
  ((SELECT id FROM p WHERE code='h_hotel'),     'ov',              'OV',                         'PHP', 7500,  2, 'h_h_ov',         2),
  ((SELECT id FROM p WHERE code='h_hotel'),     'fm',              'FM (Family)',                'PHP', 4400,  2, 'h_h_fm',         3),
  -- PCL
  ((SELECT id FROM p WHERE code='pcl'),         'ex_studio',       'Ex Studio',                  'PHP', 12000, 2, 'h_pcl_ex_studio',1),
  ((SELECT id FROM p WHERE code='pcl'),         'ex_loft',         'Ex Loft (4人)',              'PHP', 16000, 4, 'h_pcl_ex_loft',  2),
  ((SELECT id FROM p WHERE code='pcl'),         'pres_loft',       'Presidenti Loft',            'PHP', 11900, 2, 'h_pcl_pres',     3),
  -- NBR / NBG / NBV
  ((SELECT id FROM p WHERE code='nbr'),         'standard',        'Standard',                   'PHP', 6500,  2, 'n_nbr',          1),
  ((SELECT id FROM p WHERE code='nbg'),         'standard',        'Standard',                   'PHP', 6500,  2, 'n_nbg',          1),
  ((SELECT id FROM p WHERE code='nbv'),         'villa',           'Villa',                      'PHP', 6000,  2, 'n_villa',        1),
  ((SELECT id FROM p WHERE code='nbv'),         'villa_loft',      'Villa 樓中樓',               'PHP', 9000,  2, 'n_villa_l',      2),
  -- J Hostel
  ((SELECT id FROM p WHERE code='j_hostel'),    'bunk',            'Bunk',                       'PHP', 2200,  2, 'j_bunk',         1),
  ((SELECT id FROM p WHERE code='j_hostel'),    'double',          'Double',                     'PHP', 2450,  2, 'j_double',       2),
  ((SELECT id FROM p WHERE code='j_hostel'),    'queen',           'Queen',                      'PHP', 2730,  2, 'j_queen',        3),
  ((SELECT id FROM p WHERE code='j_hostel'),    'fam_3_4',         'Family 3-4',                 'PHP', 4400,  4, 'j_fam34',        4),
  ((SELECT id FROM p WHERE code='j_hostel'),    'fam_5_6',         'Family 5-6',                 'PHP', 5880,  6, 'j_fam56',        5),
  -- Casa Ceilie
  ((SELECT id FROM p WHERE code='casa_ceilie'), 'small',           'Small',                      'PHP', 2700,  2, 'c_small',        1),
  ((SELECT id FROM p WHERE code='casa_ceilie'), 'double_twin',     'Double/Twin',                'PHP', 2100,  2, 'c_double',       2),
  ((SELECT id FROM p WHERE code='casa_ceilie'), 'triple_quad',     'Triple/Quad',                'PHP', 3600,  4, 'c_triple',       3),
  ((SELECT id FROM p WHERE code='casa_ceilie'), 'fam_5_8',         '5-8人房',                    'PHP', 6160,  8, 'c_5_8',          4),
  -- Sibaltan
  ((SELECT id FROM p WHERE code='sibaltan'),    'ursula',          'Ursula',                     'PHP', 3000,  2, 's_ursula',       1),
  ((SELECT id FROM p WHERE code='sibaltan'),    'isla',            'Isla',                       'PHP', 12000, 2, 's_isla',         2)
ON CONFLICT (property_id, code) DO NOTHING;
