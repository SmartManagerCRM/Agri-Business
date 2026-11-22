-- SmartManager Agri-Business — business modules.
-- Conventions: quantities = integer grams, money = integer millimes (base currency), timestamps = epoch ms.
-- Every table carries business_id; cross-table references are composite (business_id, id) so a row can never point into another tenant.

ALTER TABLE users ADD COLUMN prefs jsonb NOT NULL DEFAULT '{}';
ALTER TABLE businesses ADD COLUMN alert_days_before int NOT NULL DEFAULT 7;
ALTER TABLE inventory_balances ADD COLUMN pack_format text NOT NULL DEFAULT 'bulk';

CREATE TABLE counters (business_id text NOT NULL, name text NOT NULL, year int NOT NULL, last_seq int NOT NULL DEFAULT 0, PRIMARY KEY (business_id, name, year));

CREATE TABLE grades (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), name text NOT NULL, rank int NOT NULL DEFAULT 0,
  sellable boolean NOT NULL DEFAULT true, deleted boolean NOT NULL DEFAULT false, UNIQUE (business_id, name), UNIQUE (business_id, id)
);
CREATE TABLE pack_formats (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), name text NOT NULL, net_g bigint NOT NULL CHECK (net_g > 0),
  deleted boolean NOT NULL DEFAULT false, UNIQUE (business_id, name), UNIQUE (business_id, id)
);
CREATE TABLE packaging_materials (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), name text NOT NULL, unit_cost_millimes bigint NOT NULL DEFAULT 0 CHECK (unit_cost_millimes >= 0),
  deleted boolean NOT NULL DEFAULT false, UNIQUE (business_id, name), UNIQUE (business_id, id)
);

CREATE TABLE suppliers (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), name text NOT NULL, company text, contact_person text, phone text, email text,
  address text, country text, tax_id text, payment_terms_days int NOT NULL DEFAULT 0 CHECK (payment_terms_days >= 0), products_supplied text, notes text,
  deleted boolean NOT NULL DEFAULT false, created_at bigint NOT NULL DEFAULT 0, UNIQUE (business_id, id)
);
CREATE TABLE customers (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), name text NOT NULL, company text, contact_person text, phone text, email text,
  address text, country text, tax_id text, payment_terms_days int NOT NULL DEFAULT 0 CHECK (payment_terms_days >= 0), notes text,
  deleted boolean NOT NULL DEFAULT false, created_at bigint NOT NULL DEFAULT 0, UNIQUE (business_id, id)
);

CREATE TABLE warehouses (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), name text NOT NULL, address text,
  deleted boolean NOT NULL DEFAULT false, UNIQUE (business_id, name), UNIQUE (business_id, id)
);
CREATE TABLE cold_rooms (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), warehouse_id text NOT NULL, name text NOT NULL,
  capacity_g bigint NOT NULL DEFAULT 0 CHECK (capacity_g >= 0), temp_min_c numeric, temp_max_c numeric, humidity_min numeric, humidity_max numeric,
  current_temp_c numeric, current_humidity numeric, reading_at bigint, status text NOT NULL DEFAULT 'operational' CHECK (status IN ('operational','maintenance','offline')),
  deleted boolean NOT NULL DEFAULT false, UNIQUE (business_id, id),
  FOREIGN KEY (business_id, warehouse_id) REFERENCES warehouses(business_id, id)
);
-- A storage location is the leaf where stock sits: warehouse [> cold room] [> zone > rack > shelf].
CREATE TABLE locations (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), warehouse_id text NOT NULL, cold_room_id text,
  zone text, rack text, shelf text, label text NOT NULL, capacity_g bigint NOT NULL DEFAULT 0 CHECK (capacity_g >= 0),
  deleted boolean NOT NULL DEFAULT false, UNIQUE (business_id, id), UNIQUE (business_id, label),
  FOREIGN KEY (business_id, warehouse_id) REFERENCES warehouses(business_id, id),
  FOREIGN KEY (business_id, cold_room_id) REFERENCES cold_rooms(business_id, id)
);
CREATE TABLE temperature_records (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), cold_room_id text NOT NULL, temp_c numeric, humidity numeric,
  recorded_at bigint NOT NULL, user_id text, source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','sensor')),
  deleted boolean NOT NULL DEFAULT false, UNIQUE (business_id, id), FOREIGN KEY (business_id, cold_room_id) REFERENCES cold_rooms(business_id, id)
);

CREATE TABLE crate_types (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), name text NOT NULL, max_g bigint NOT NULL CHECK (max_g > 0), tare_g bigint NOT NULL DEFAULT 0,
  deleted boolean NOT NULL DEFAULT false, UNIQUE (business_id, name), UNIQUE (business_id, id)
);
CREATE TABLE crates (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), code text NOT NULL, type_id text NOT NULL, max_g bigint NOT NULL CHECK (max_g > 0),
  status text NOT NULL DEFAULT 'empty' CHECK (status IN ('empty','occupied','reserved','cleaning','damaged','maintenance','lost')),
  product_id text, lot_id text, grade text, net_g bigint NOT NULL DEFAULT 0 CHECK (net_g >= 0), location_id text, position text, loaded_at bigint, notes text,
  deleted boolean NOT NULL DEFAULT false, UNIQUE (business_id, code), UNIQUE (business_id, id),
  CHECK (net_g <= max_g),
  FOREIGN KEY (business_id, type_id) REFERENCES crate_types(business_id, id),
  FOREIGN KEY (business_id, location_id) REFERENCES locations(business_id, id)
);
CREATE TABLE crate_movements (
  id bigserial PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), crate_id text NOT NULL, kind text NOT NULL,
  from_location text, to_location text, product_id text, lot_id text, qty_g bigint NOT NULL DEFAULT 0, note text, at bigint NOT NULL, user_id text,
  FOREIGN KEY (business_id, crate_id) REFERENCES crates(business_id, id)
);

ALTER TABLE purchase_lots
  ADD COLUMN supplier_id text, ADD COLUMN currency text NOT NULL DEFAULT 'TND', ADD COLUMN fx_rate numeric NOT NULL DEFAULT 1,
  ADD COLUMN orig_unit_price_millimes bigint, ADD COLUMN transport_millimes bigint NOT NULL DEFAULT 0, ADD COLUMN loading_millimes bigint NOT NULL DEFAULT 0,
  ADD COLUMN unloading_millimes bigint NOT NULL DEFAULT 0, ADD COLUMN commission_millimes bigint NOT NULL DEFAULT 0, ADD COLUMN other_millimes bigint NOT NULL DEFAULT 0,
  ADD COLUMN received_qty_g bigint NOT NULL DEFAULT 0, ADD COLUMN allocated_cost_millimes bigint NOT NULL DEFAULT 0, ADD COLUMN notes text,
  ADD COLUMN max_storage_days int;
ALTER TABLE purchase_lots ADD FOREIGN KEY (business_id, supplier_id) REFERENCES suppliers(business_id, id);

-- Quality inspections = reception records (one lot can have several partial receptions).
CREATE TABLE receptions (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), lot_id text NOT NULL, received_g bigint NOT NULL CHECK (received_g > 0), measured_g bigint,
  crates_count int, avg_crate_g bigint, accepted_g bigint NOT NULL CHECK (accepted_g >= 0), rejected_g bigint NOT NULL DEFAULT 0 CHECK (rejected_g >= 0),
  damaged_g bigint NOT NULL DEFAULT 0 CHECK (damaged_g >= 0), grade text NOT NULL DEFAULT 'A', location_id text, cost_allocated_millimes bigint NOT NULL DEFAULT 0,
  inspected_at bigint NOT NULL, notes text, user_id text, UNIQUE (business_id, id),
  CHECK (accepted_g + rejected_g + damaged_g = received_g),
  FOREIGN KEY (business_id, lot_id) REFERENCES purchase_lots(business_id, id)
);

CREATE TABLE payments (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), direction text NOT NULL CHECK (direction IN ('in','out')),
  party_type text NOT NULL CHECK (party_type IN ('supplier','customer')), party_id text, ref_type text NOT NULL CHECK (ref_type IN ('lot','order')), ref_id text NOT NULL,
  amount_millimes bigint NOT NULL CHECK (amount_millimes > 0), currency text NOT NULL DEFAULT 'TND', orig_amount_millimes bigint NOT NULL, fx_rate numeric NOT NULL DEFAULT 1,
  method text NOT NULL DEFAULT 'cash', paid_at bigint NOT NULL, note text, user_id text, UNIQUE (business_id, id)
);
CREATE INDEX payments_ref ON payments (business_id, ref_type, ref_id);

CREATE TABLE expenses (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id),
  category text NOT NULL CHECK (category IN ('transport','storage','electricity','labor','packaging','maintenance','other')),
  amount_millimes bigint NOT NULL CHECK (amount_millimes > 0), currency text NOT NULL DEFAULT 'TND', fx_rate numeric NOT NULL DEFAULT 1, orig_amount_millimes bigint,
  incurred_at bigint NOT NULL, description text, lot_id text, warehouse_id text, user_id text, deleted boolean NOT NULL DEFAULT false, UNIQUE (business_id, id)
);
CREATE TABLE exchange_rates (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), currency text NOT NULL CHECK (currency IN ('TND','EUR','USD','SAR','GBP')),
  rate numeric NOT NULL CHECK (rate > 0), effective_date bigint NOT NULL, deleted boolean NOT NULL DEFAULT false, UNIQUE (business_id, currency, effective_date), UNIQUE (business_id, id)
);

CREATE TABLE processing_ops (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), op_no text NOT NULL, product_id text NOT NULL, input_g bigint NOT NULL, input_cost_millimes bigint NOT NULL,
  loss_g bigint NOT NULL DEFAULT 0, damaged_g bigint NOT NULL DEFAULT 0, expense_millimes bigint NOT NULL DEFAULT 0, employees text, notes text, performed_at bigint NOT NULL, user_id text,
  UNIQUE (business_id, op_no), UNIQUE (business_id, id)
);
CREATE TABLE processing_lines (
  id bigserial PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), op_id text NOT NULL, side text NOT NULL CHECK (side IN ('in','out')),
  lot_id text NOT NULL, grade text NOT NULL, qty_g bigint NOT NULL, cost_millimes bigint NOT NULL, location_id text,
  FOREIGN KEY (business_id, op_id) REFERENCES processing_ops(business_id, id)
);
CREATE TABLE packaging_ops (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), op_no text NOT NULL, product_id text NOT NULL, grade text NOT NULL, format_id text NOT NULL,
  format_name text NOT NULL, pack_g bigint NOT NULL, packs bigint NOT NULL CHECK (packs > 0), net_g bigint NOT NULL, material_id text, material_cost_millimes bigint NOT NULL DEFAULT 0,
  labor_cost_millimes bigint NOT NULL DEFAULT 0, processing_cost_millimes bigint NOT NULL DEFAULT 0, input_cost_millimes bigint NOT NULL, total_cost_millimes bigint NOT NULL,
  performed_at bigint NOT NULL, user_id text, UNIQUE (business_id, op_no), UNIQUE (business_id, id)
);
CREATE TABLE packaging_lines (
  id bigserial PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), op_id text NOT NULL, side text NOT NULL CHECK (side IN ('in','out')),
  lot_id text NOT NULL, qty_g bigint NOT NULL, cost_millimes bigint NOT NULL, location_id text,
  FOREIGN KEY (business_id, op_id) REFERENCES packaging_ops(business_id, id)
);

CREATE TABLE market_prices (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), product_id text NOT NULL, variety text, grade text, market text NOT NULL, country text,
  wholesale_millimes bigint, retail_millimes bigint, currency text NOT NULL DEFAULT 'TND', fx_rate numeric NOT NULL DEFAULT 1, price_date bigint NOT NULL, source text, notes text,
  deleted boolean NOT NULL DEFAULT false, UNIQUE (business_id, id), CHECK (wholesale_millimes IS NOT NULL OR retail_millimes IS NOT NULL),
  FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id)
);
CREATE INDEX market_prices_lookup ON market_prices (business_id, product_id, price_date DESC);
CREATE TABLE price_targets (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), product_id text NOT NULL, grade text, target_millimes bigint NOT NULL CHECK (target_millimes > 0),
  deleted boolean NOT NULL DEFAULT false, UNIQUE (business_id, id), FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id)
);

CREATE TABLE sales_orders (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), order_no text NOT NULL, customer_id text NOT NULL,
  kind text NOT NULL DEFAULT 'wholesale' CHECK (kind IN ('wholesale','retail')), scope text NOT NULL DEFAULT 'local' CHECK (scope IN ('local','export')),
  status text NOT NULL DEFAULT 'quote' CHECK (status IN ('quote','confirmed','closed','cancelled')), currency text NOT NULL DEFAULT 'TND', fx_rate numeric NOT NULL DEFAULT 1,
  discount_millimes bigint NOT NULL DEFAULT 0 CHECK (discount_millimes >= 0), transport_millimes bigint NOT NULL DEFAULT 0, other_millimes bigint NOT NULL DEFAULT 0,
  notes text, created_at bigint NOT NULL, user_id text, UNIQUE (business_id, order_no), UNIQUE (business_id, id),
  FOREIGN KEY (business_id, customer_id) REFERENCES customers(business_id, id)
);
CREATE TABLE sales_lines (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), order_id text NOT NULL, product_id text NOT NULL, grade text NOT NULL DEFAULT 'A',
  pack_format text NOT NULL DEFAULT 'bulk', qty_g bigint NOT NULL CHECK (qty_g > 0), unit_price_millimes bigint NOT NULL CHECK (unit_price_millimes >= 0),
  orig_unit_price_millimes bigint NOT NULL, delivered_g bigint NOT NULL DEFAULT 0 CHECK (delivered_g >= 0), UNIQUE (business_id, id), CHECK (delivered_g <= qty_g),
  FOREIGN KEY (business_id, order_id) REFERENCES sales_orders(business_id, id),
  FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id)
);
CREATE TABLE deliveries (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), order_id text NOT NULL, delivery_no text NOT NULL, delivered_at bigint NOT NULL, user_id text,
  UNIQUE (business_id, delivery_no), UNIQUE (business_id, id), FOREIGN KEY (business_id, order_id) REFERENCES sales_orders(business_id, id)
);
-- Every dispatched kilo is tied to the purchase lot it came from (traceability) and carries its cost (COGS).
CREATE TABLE delivery_legs (
  id bigserial PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), delivery_id text NOT NULL, line_id text NOT NULL, lot_id text NOT NULL,
  bucket_key text NOT NULL, qty_g bigint NOT NULL CHECK (qty_g > 0), cost_millimes bigint NOT NULL,
  FOREIGN KEY (business_id, delivery_id) REFERENCES deliveries(business_id, id), FOREIGN KEY (business_id, line_id) REFERENCES sales_lines(business_id, id)
);
CREATE TABLE invoices (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), order_id text NOT NULL, invoice_no text NOT NULL, issued_at bigint NOT NULL, user_id text,
  UNIQUE (business_id, invoice_no), UNIQUE (business_id, order_id), UNIQUE (business_id, id), FOREIGN KEY (business_id, order_id) REFERENCES sales_orders(business_id, id)
);

CREATE TABLE notifications (
  id bigserial PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id), kind text NOT NULL, severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','critical')),
  params jsonb NOT NULL DEFAULT '{}', dedupe_key text NOT NULL, created_at bigint NOT NULL, read_at bigint, resolved_at bigint, UNIQUE (business_id, dedupe_key)
);
