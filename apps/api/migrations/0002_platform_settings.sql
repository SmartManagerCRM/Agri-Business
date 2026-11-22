-- Platform-level settings (not tenant data). Holds the license PUBLIC verification key when it is not provided via env.
CREATE TABLE platform_settings (key text PRIMARY KEY, value text NOT NULL, set_at bigint NOT NULL);
