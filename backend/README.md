# VENDORA API

## Local setup
Requires Node.js 20+ and PostgreSQL.

```bash
cd backend
npm install
cp .env.example .env
# Set DATABASE_URL and JWT_SECRET in .env
npm run db:migrate
npm start
```

Health check: `GET /healthz`.

## First administrator
Set `ADMIN_EMAIL`, `ADMIN_PASSWORD` (minimum 14 characters), and optionally `ADMIN_NAME` in the environment, then run:

```bash
node src/create-admin.js
```

The command is intended for one-time use and refuses to overwrite an existing account.

## Frontend
Set `window.VENDORA_API_URL` in the root `app-config.js` to the deployed API URL. Open `espace.html` for customer/vendor/admin sign-in and dashboards.

Never commit .env files or provider secrets.
