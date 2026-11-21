# Integrations (prepared, not enabled)
* **IoT sensors**: `cold_rooms.sensor_id` + `temperature_records(source='sensor')`. A sensor gateway can insert rows and update `cold_rooms.current_temp/humidity`, then call `generateAlerts`. A token-protected ingest endpoint is the next step.
* **Market price APIs**: write rows into `market_prices` (tenant-scoped) from a scheduled job; alerts on `price_targets` fire automatically.
* **E-mail / WhatsApp**: all alerts are rows in `notifications` with a dedupe key; a worker can poll unsent rows and deliver via Resend/SMTP/WhatsApp Cloud API (`SMTP_URL`, `WHATSAPP_API_TOKEN` reserved).
* **AI assistant**: set `ANTHROPIC_API_KEY` (+ optional `AI_MODEL`). Tools are read-only (`services/assistant.ts`).
