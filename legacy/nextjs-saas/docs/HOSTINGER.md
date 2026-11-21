# Deploy on a Hostinger VPS — agribusiness.smartmanager.me
Requires a Hostinger **VPS** (Ubuntu + Docker template). Shared/"Web" hosting cannot run this app (needs Node 22 + PostgreSQL).

1. **DNS**: in Hostinger hPanel → Domains → smartmanager.me → DNS, add an `A` record: `agribusiness` → the VPS IPv4 address.
2. **Server** (SSH): `git clone https://github.com/SmartManagerCRM/Agri-Business && cd Agri-Business && git checkout ccr-711e8662-fr052w`
3. `cp .env.example .env` and set `AUTH_SECRET`, `CRON_SECRET` (`openssl rand -base64 48`), `SUPERADMIN_EMAIL/PASSWORD`, `DB_OWNER_PASSWORD`, `DB_APP_PASSWORD` (export them or put in `.env`). Leave `NEXT_PUBLIC_APP_URL=https://agribusiness.smartmanager.me`.
4. `docker compose up -d --build` (Caddy obtains the HTTPS certificate automatically once DNS resolves).
5. Create the app DB role once: `docker compose exec db psql -U smart -d smartmanager -c "CREATE ROLE smart_app LOGIN PASSWORD '<DB_APP_PASSWORD>'"` then `docker compose exec app npm run db:migrate && docker compose exec app npm run db:seed`.
6. Cron (daily backup + hourly alerts): `0 2 * * * cd ~/Agri-Business && docker compose exec -T db pg_dump -U smart -Fc smartmanager > backups/$(date +\%F).dump` and `7 * * * * curl -s -X POST -H "Authorization: Bearer $CRON_SECRET" https://agribusiness.smartmanager.me/api/cron/alerts`.
