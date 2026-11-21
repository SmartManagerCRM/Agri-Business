-- SmartManager Agri-Business — foundation schema (PostgreSQL / Neon)
-- Quantities: integer grams. Money: integer millimes. Timestamps: epoch milliseconds (bigint).
-- Every business-owned table carries business_id; the API never accepts it from the client.

CREATE TABLE businesses (
  id text PRIMARY KEY, name text NOT NULL, default_language text NOT NULL DEFAULT 'fr' CHECK (default_language IN ('ar','fr','en')),
  base_currency text NOT NULL DEFAULT 'TND', allocation_strategy text NOT NULL DEFAULT 'FIFO' CHECK (allocation_strategy IN ('FIFO','FEFO')),
  created_at bigint NOT NULL
);

CREATE TABLE licenses (
  license_id text PRIMARY KEY, license_key text NOT NULL UNIQUE,
  business_id text NOT NULL, business_name text NOT NULL,
  type text NOT NULL CHECK (type IN ('lifetime','annual','six_months','custom')),
  expires_at bigint, max_devices int NOT NULL CHECK (max_devices > 0), modules text[] NOT NULL DEFAULT '{}',
  token text NOT NULL, status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','active','revoked')),
  issued_at bigint NOT NULL, activated_at bigint, revoked_at bigint
);
CREATE INDEX licenses_business ON licenses(business_id);

CREATE TABLE users (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id),
  username text NOT NULL, password_hash text NOT NULL, full_name text NOT NULL DEFAULT '',
  role text NOT NULL CHECK (role IN ('owner','general_manager','warehouse_manager','warehouse_operator','procurement_officer','sales_manager','accountant')),
  permissions text[] NOT NULL DEFAULT '{}',            -- custom per-user grants on top of role
  suspended boolean NOT NULL DEFAULT false,
  failed_logins int NOT NULL DEFAULT 0, locked_until bigint,
  created_at bigint NOT NULL,
  UNIQUE (business_id, username)
);

CREATE TABLE devices (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id),
  install_id text NOT NULL, name text NOT NULL DEFAULT '', revoked boolean NOT NULL DEFAULT false,
  registered_at bigint NOT NULL, last_seen_at bigint,
  UNIQUE (business_id, install_id)
);

CREATE TABLE refresh_tokens (
  token_hash text PRIMARY KEY, business_id text NOT NULL, user_id text NOT NULL REFERENCES users(id),
  device_id text NOT NULL REFERENCES devices(id), expires_at bigint NOT NULL, used boolean NOT NULL DEFAULT false
);

CREATE TABLE audit_logs (
  id bigserial PRIMARY KEY, business_id text, user_id text, action text NOT NULL, detail jsonb NOT NULL DEFAULT '{}', at bigint NOT NULL
);

CREATE TABLE products (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id),
  name text NOT NULL, sku text NOT NULL, category text, variety text, origin text,
  unit text NOT NULL DEFAULT 'kg', storage_type text NOT NULL DEFAULT 'refrigerated'
    CHECK (storage_type IN ('refrigerated','frozen','controlled_atmosphere','ambient')),
  temp_min_c numeric, temp_max_c numeric, humidity_min numeric, humidity_max numeric, max_storage_days int,
  notes text, version int NOT NULL DEFAULT 1, deleted boolean NOT NULL DEFAULT false,
  UNIQUE (business_id, sku), UNIQUE (business_id, id)
);

CREATE TABLE lot_counters (business_id text NOT NULL, year int NOT NULL, last_seq int NOT NULL DEFAULT 0, PRIMARY KEY (business_id, year));

CREATE TABLE purchase_lots (
  id text PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id),
  lot_number text NOT NULL, product_id text NOT NULL, supplier_name text, purchased_at bigint NOT NULL,
  gross_qty_g bigint NOT NULL CHECK (gross_qty_g > 0), unit_price_millimes bigint NOT NULL CHECK (unit_price_millimes >= 0),
  expenses_millimes bigint NOT NULL DEFAULT 0 CHECK (expenses_millimes >= 0),
  accepted_qty_g bigint, rejected_qty_g bigint, damaged_qty_g bigint,
  UNIQUE (business_id, lot_number), UNIQUE (business_id, id),
  FOREIGN KEY (business_id, product_id) REFERENCES products(business_id, id)
);

-- Stock positions. qty can never be negative (hard CHECK) — overselling is impossible even under concurrency bugs.
CREATE TABLE inventory_balances (
  business_id text NOT NULL REFERENCES businesses(id), bucket_key text NOT NULL,
  lot_id text NOT NULL, product_id text NOT NULL, grade text NOT NULL DEFAULT 'A', location_id text NOT NULL, crate_id text,
  received_at bigint NOT NULL, deadline bigint,
  qty_g bigint NOT NULL CHECK (qty_g >= 0), cost_millimes bigint NOT NULL CHECK (cost_millimes >= 0),
  PRIMARY KEY (business_id, bucket_key),
  FOREIGN KEY (business_id, lot_id) REFERENCES purchase_lots(business_id, id)
);
CREATE INDEX inv_alloc ON inventory_balances (business_id, product_id, received_at) WHERE qty_g > 0;

-- Append-only ledger. Rows can never be updated or deleted.
CREATE TABLE inventory_transactions (
  id bigserial PRIMARY KEY, business_id text NOT NULL REFERENCES businesses(id),
  tx_id text NOT NULL, type text NOT NULL, bucket_key text NOT NULL, lot_id text NOT NULL,
  delta_qty_g bigint NOT NULL, delta_cost_millimes bigint NOT NULL, at bigint NOT NULL, user_id text, device_id text,
  UNIQUE (business_id, tx_id, bucket_key)
);
CREATE FUNCTION forbid_ledger_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'inventory_transactions is append-only'; END $$;
CREATE TRIGGER inventory_transactions_immutable BEFORE UPDATE OR DELETE ON inventory_transactions
  FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

-- Idempotency + sync audit: one row per operation ever received from any device.
CREATE TABLE sync_ops (
  business_id text NOT NULL, op_id text NOT NULL, device_id text NOT NULL, seq bigint NOT NULL, kind text NOT NULL,
  status text NOT NULL CHECK (status IN ('confirmed','conflict','rejected')), result jsonb NOT NULL,
  received_at bigint NOT NULL, PRIMARY KEY (business_id, op_id)
);
