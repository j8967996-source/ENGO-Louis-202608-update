-- ============================================================
-- HHG-ENGO Travel Agency Back Office Schema
-- Run in Supabase SQL Editor (same project as LINE Bot)
--
-- USAGE:
--   1) Run this file as-is to create tables in PUBLIC schema
--   2) To create DEV schema, run: supabase-backoffice-schema-dev.sql
-- ============================================================

-- ============================================================
-- MASTER DATA
-- ============================================================

-- Backoffice Users: controls who can log in & their role
CREATE TABLE backoffice_users (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,       -- must match Acumatica username
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Transaction Codes: GL accounts for revenue/payment posting
CREATE TABLE transaction_codes (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('revenue', 'payment')),
  debit_account TEXT,
  debit_subaccount TEXT,
  credit_account TEXT,
  credit_subaccount TEXT,
  active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Tour Types: Classic, Sea Turtle, SOUL1, etc.
CREATE TABLE tour_types (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Guides: tour guides and helpers
CREATE TABLE guides (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('guide', 'helper')),
  calendar_color TEXT NOT NULL DEFAULT '#3B82F6',
  phone TEXT,
  active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Service Items: hotel, private boat, shuttle, etc.
CREATE TABLE service_items (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  unit_type TEXT NOT NULL CHECK (unit_type IN ('day', 'pax', 'round', 'room_night')),
  transaction_code_id UUID REFERENCES transaction_codes(id),
  color TEXT NOT NULL DEFAULT '#6B7280',  -- for UI display by service type
  active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Tour Type Templates: standard package per tour type
CREATE TABLE tour_type_templates (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  tour_type_id UUID NOT NULL REFERENCES tour_types(id) ON DELETE CASCADE,
  service_item_id UUID NOT NULL REFERENCES service_items(id) ON DELETE CASCADE,
  day_number INT,                    -- which day this service occurs
  quantity_ratio NUMERIC(10,2) NOT NULL DEFAULT 1,  -- ratio per unit
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(tour_type_id, service_item_id, day_number)
);

-- Service Item Pricing: price tiers with date ranges, keyed by tour type
CREATE TABLE service_item_prices (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  service_item_id UUID NOT NULL REFERENCES service_items(id) ON DELETE CASCADE,
  tour_type_id UUID NOT NULL REFERENCES tour_types(id) ON DELETE CASCADE,
  effective_from DATE NOT NULL,
  effective_to DATE NOT NULL,
  tier_unit TEXT NOT NULL CHECK (tier_unit IN ('day', 'pax', 'round')),
  tier_min INT NOT NULL DEFAULT 1,   -- threshold min (inclusive)
  tier_max INT,                       -- threshold max (inclusive), NULL = unlimited
  unit_price NUMERIC(12,2) NOT NULL,
  currency TEXT NOT NULL DEFAULT 'PHP',
  label TEXT,                         -- e.g. '基本', '連假加價', '春節加價'; multiple matching rows are SUMmed
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  CHECK (effective_from <= effective_to),
  CHECK (tier_min >= 1)
);

CREATE INDEX idx_service_item_prices_lookup
  ON service_item_prices(service_item_id, tour_type_id, effective_from, effective_to);

-- ============================================================
-- TRANSACTIONS: GROUP (merged bookings) — created first for FK
-- ============================================================

CREATE TABLE groups (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  group_number TEXT NOT NULL UNIQUE,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  tour_type_id UUID NOT NULL REFERENCES tour_types(id),
  notes TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  CHECK (start_date <= end_date)
);

CREATE INDEX idx_groups_dates ON groups(start_date, end_date);

-- Group Guide Assignments
CREATE TABLE group_guides (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  guide_id UUID NOT NULL REFERENCES guides(id),
  role TEXT NOT NULL CHECK (role IN ('guide', 'helper')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(group_id, guide_id)
);

-- ============================================================
-- TRANSACTIONS: BOOKING (individual order)
-- ============================================================

CREATE TABLE bookings (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  booking_number TEXT NOT NULL UNIQUE,  -- auto-generated
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  representative_name TEXT NOT NULL,
  representative_contact TEXT,
  special_notes TEXT,
  group_id UUID REFERENCES groups(id),  -- NULL if standalone
  tour_type_id UUID NOT NULL REFERENCES tour_types(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_by TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  CHECK (start_date <= end_date)
);

CREATE INDEX idx_bookings_dates ON bookings(start_date, end_date);
CREATE INDEX idx_bookings_group ON bookings(group_id);

-- Booking Guide Assignments (many-to-many)
CREATE TABLE booking_guides (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  guide_id UUID NOT NULL REFERENCES guides(id),
  role TEXT NOT NULL CHECK (role IN ('guide', 'helper')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(booking_id, guide_id)
);

-- Guests
CREATE TABLE guests (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  name_zh TEXT,
  name_en TEXT NOT NULL,
  age INT,
  passport_file_url TEXT,
  is_cancelled BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Flights
CREATE TABLE flights (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  flight_date DATE NOT NULL,
  flight_time TIME,
  departure_airport TEXT NOT NULL,
  arrival_airport TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('pickup', 'dropoff')),
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Hotel Reservations (Cloudbed integration)
CREATE TABLE hotel_reservations (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  cloudbed_reservation_id TEXT NOT NULL,
  reservation_data JSONB,       -- cached data from Cloudbed API
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Order Items (services for the booking)
CREATE TABLE order_items (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  service_item_id UUID NOT NULL REFERENCES service_items(id),
  service_date DATE NOT NULL,
  quantity NUMERIC(10,2) NOT NULL DEFAULT 1,
  unit_price NUMERIC(12,2) NOT NULL,
  total_price NUMERIC(12,2) NOT NULL,
  is_template_item BOOLEAN DEFAULT false,  -- true = from tour type template (cannot delete)
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_order_items_booking_date ON order_items(booking_id, service_date);

-- ============================================================
-- FOLIO (Revenue & Payment Tracking)
-- ============================================================

-- Sales Remittance (adapted from HTT Shift Remittance)
CREATE TABLE sales_remittances (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  remittance_number TEXT NOT NULL UNIQUE,  -- SR-yyMMdd-###
  opened_by TEXT NOT NULL,
  opened_at TIMESTAMPTZ DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_at TIMESTAMPTZ,
  closed_by TEXT,
  closing_details JSONB,          -- actual amounts per payment method
  attachments JSONB,              -- file paths for proof documents
  erp_status TEXT DEFAULT 'pending' CHECK (erp_status IN ('pending', 'posted', 'failed')),
  erp_batch_nbr TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Folio Lines: revenue and payment entries per booking
CREATE TABLE folio_lines (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('revenue', 'payment', 'refund')),
  amount NUMERIC(12,2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'posted', 'void')),
  transaction_code_id UUID REFERENCES transaction_codes(id),
  remittance_id UUID REFERENCES sales_remittances(id),
  reference_number TEXT,
  description TEXT,
  erp_ref_nbr TEXT,               -- AP ref for refunds posted to ERP
  created_by TEXT,
  posted_by TEXT,
  posted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_folio_lines_booking ON folio_lines(booking_id);
CREATE INDEX idx_folio_lines_remittance ON folio_lines(remittance_id);

-- ============================================================
-- CHANGE LOGS (covers all transaction tables)
-- ============================================================

CREATE TABLE change_logs (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  table_name TEXT NOT NULL,          -- e.g. 'bookings', 'order_items', 'folio_lines'
  record_id UUID NOT NULL,           -- PK of the changed row
  action TEXT NOT NULL,              -- INSERT, UPDATE, DELETE, POST, VOID, etc.
  changed_by TEXT NOT NULL,          -- username
  old_data JSONB,                    -- previous values (NULL on INSERT)
  new_data JSONB,                    -- new values (NULL on DELETE)
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_change_logs_table_record ON change_logs(table_name, record_id);
CREATE INDEX idx_change_logs_created ON change_logs(created_at DESC);

-- ============================================================
-- HELPER FUNCTIONS
-- ============================================================

-- Auto-update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply triggers to all tables with updated_at
DO $$
DECLARE
  t TEXT;
BEGIN
  FOR t IN
    SELECT unnest(ARRAY[
      'backoffice_users',
      'transaction_codes', 'tour_types', 'guides', 'service_items',
      'tour_type_templates', 'service_item_prices',
      'bookings', 'guests', 'flights', 'hotel_reservations', 'order_items',
      'groups', 'sales_remittances', 'folio_lines'
    ])
  LOOP
    EXECUTE format(
      'CREATE TRIGGER set_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION update_updated_at()',
      t
    );
  END LOOP;
END;
$$;

-- ============================================================
-- ROW LEVEL SECURITY (basic - authenticated users only)
-- Will be tightened after role system is in place
-- ============================================================

DO $$
DECLARE
  t TEXT;
BEGIN
  FOR t IN
    SELECT unnest(ARRAY[
      'backoffice_users',
      'transaction_codes', 'tour_types', 'guides', 'service_items',
      'tour_type_templates', 'service_item_prices',
      'bookings', 'booking_guides', 'guests', 'flights',
      'hotel_reservations', 'order_items',
      'groups', 'group_guides',
      'sales_remittances', 'folio_lines', 'change_logs'
    ])
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY "Authenticated access" ON %I FOR ALL TO authenticated USING (true) WITH CHECK (true)',
      t
    );
  END LOOP;
END;
$$;
