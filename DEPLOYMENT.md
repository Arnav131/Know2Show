# Production Deployment Guide

Architecture:
- **Frontend & API (`Know2Show`)** -> **Vercel** (`https://your-app.vercel.app`)
- **Primary Database (Prisma)** -> **Neon PostgreSQL**
- **Vector Database (RAG)** -> **Qdrant (self-hosted Docker container on Oracle Cloud VM)** (`http://qdrant:6333` internal only, persisted in `./qdrant_storage`)
- **AI Interview Engine (`ai_engine` + Kokoro/Whisper + Caddy HTTPS/WSS)** -> **Oracle Cloud VM** (`https://<domain-or-ip.sslip.io>`)

---

## 1. Neon PostgreSQL Setup
1. Create a Neon project and copy the **pooled** connection string (`?sslmode=require`).
2. Push the Prisma schema to Neon from your local machine:
   ```bash
   DATABASE_URL="postgresql://USER:PASS@ep-xxx.aws.neon.tech/neondb?sslmode=require" npx prisma db push
   ```

---

## 2. Qdrant Vector DB (Included in Oracle Cloud Stack — \$0, No Card Needed)
`ai_engine/docker-compose.oracle.yml` automatically starts an internal `qdrant/qdrant:latest` container on the private Docker network (`http://qdrant:6333`) with persistent disk storage at `./qdrant_storage`. No external Qdrant Cloud account or API key is needed.

---

## 3. Oracle Cloud VM (`ai_engine` + Qdrant + Caddy TLS/WSS)

Browsers on HTTPS Vercel pages require **`wss://`** (encrypted WebSockets). The included `docker-compose.oracle.yml` + `Caddyfile` provisions automatic Let's Encrypt HTTPS/WSS on port `443` and connects internally to Qdrant.

### A. Firewall / Networking on Oracle Cloud
1. **OCI VCN Security List / NSG:** Allow TCP ingress on ports **`22`**, **`80`**, and **`443`** from `0.0.0.0/0` (Qdrant `6333` stays private inside Docker).
2. **VM OS firewall (Ubuntu/Oracle Linux):**
   ```bash
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save || true
   ```

### B. Deploy Container Stack
Use an **Oracle Free Tier Ampere A1 (ARM64)** instance (recommended: **2+ OCPUs / 8–24 GB RAM** so Qdrant + Faster-Whisper + Kokoro + bge-small run comfortably).

```bash
git clone https://github.com/Arnav131/Know2Show.git
cd Know2Show/ai_engine
cp .env.example .env
```

Generate three 32+ char secrets on the VM:
```bash
openssl rand -hex 32   # use for ENGINE_API_KEY
openssl rand -hex 32   # use for SESSION_TOKEN_SECRET
openssl rand -hex 32   # use for WEBHOOK_SECRET
```

Edit `ai_engine/.env`:
- `GROQ_API_KEY=...`
- `QDRANT_API_KEY=` *(leave blank for built-in Docker Qdrant)*
- `ENGINE_API_KEY=<generated_api_key>`
- `SESSION_TOKEN_SECRET=<generated_jwt_secret>`
- `WEBHOOK_SECRET=<generated_webhook_secret>`
- `AI_ENGINE_DOMAIN=<ai.yourdomain.com OR <ORACLE_PUBLIC_IP>.sslip.io>`
- `CORS_ORIGINS=https://your-app.vercel.app`

Start the stack:
```bash
docker compose -f docker-compose.oracle.yml up -d --build
curl -fsS https://<AI_ENGINE_DOMAIN>/health
```

---

## 4. Vercel Setup (Frontend + Next.js Backend)
1. Import the GitHub repository into **Vercel** (root directory: `.`).
2. Add the environment variables from root `.env.example`:
   - `DATABASE_URL` -> Neon pooled connection string (`?sslmode=require`)
   - `NEXTAUTH_URL` -> `https://your-app.vercel.app`
   - `NEXTAUTH_SECRET` -> `openssl rand -base64 32`
   - `APP_BASE_URL` -> `https://your-app.vercel.app`
   - `GEMINI_API_KEY` -> your Gemini API key
   - `AI_ENGINE_URL` -> `https://<AI_ENGINE_DOMAIN>` (matches Caddy domain; automatically yields `wss://<AI_ENGINE_DOMAIN>/v1/sessions/.../stream`)
   - `AI_ENGINE_API_KEY` -> **must match `ENGINE_API_KEY`** in `ai_engine/.env`
   - `AI_ENGINE_WEBHOOK_SECRET` -> **must match `WEBHOOK_SECRET`** in `ai_engine/.env`
3. Deploy! (`package.json` runs `prisma generate` automatically during `postinstall` and `build`, and `vercel.json` sets `maxDuration: 60` for `/api/*` routes.)

### Smoke Check After Deploy
1. `GET https://your-app.vercel.app/api/health` -> `{"status":"ok","database":"connected"}`
2. `GET https://<AI_ENGINE_DOMAIN>/health` -> `{"status":"ok"}`
3. Sign up, upload a resume, start an interview, speak or type an answer, and confirm completion webhook updates the session score in Neon DB.

---

## 5. GitHub Actions CI/CD Pipeline (`.github/workflows/ci-cd.yml`)

Every push / PR runs:
- **`frontend-ci`:** `npm ci` (runs `prisma generate`), `npm test` (`tests/multimodal/*.test.mjs`), `npm run lint` (non-blocking while upstream lint debt exists), and `npm run build`.
- **`ai-engine-ci`:** `uv sync --frozen --all-extras`, `ruff check`, `bandit -r app`, `pytest -q`, and `docker compose -f docker-compose.oracle.yml config -q`.

Pushes to `master` (or manual `workflow_dispatch`) run the **CD** jobs after CI passes:
- **`deploy-neon`:** Runs `npx prisma db push` against Neon DB.
- **`deploy-oracle`:** SSHes into your Oracle Cloud VM, pulls `master`, rebuilds `docker-compose.oracle.yml`, and waits for `/health`.
- **`deploy-vercel`:** Builds & deploys to Vercel via CLI (or safely skips if you use Vercel's built-in GitHub integration).

### Required GitHub Repository Secrets
Add these under **GitHub Repo -> Settings -> Secrets and variables -> Actions**:

| Secret | Used By | Value |
|---|---|---|
| `DATABASE_URL` | `deploy-neon` | Neon PostgreSQL connection string (`?sslmode=require`) |
| `ORACLE_HOST` | `deploy-oracle` | Oracle VM public IP or hostname |
| `ORACLE_USER` | `deploy-oracle` | SSH username (e.g. `ubuntu` or `opc`) |
| `ORACLE_SSH_KEY` | `deploy-oracle` | Private SSH key matching `~/.ssh/authorized_keys` on Oracle VM |
| `ORACLE_APP_DIR` | `deploy-oracle` | Optional clone path on VM (defaults to `~/Know2Show`) |
| `AI_ENGINE_DOMAIN` | `deploy-oracle` | Public HTTPS domain / `<IP>.sslip.io` for post-deploy health check |
| `VERCEL_TOKEN` | `deploy-vercel` | Optional Vercel Personal Token (omit if using Vercel Git auto-deploy) |
| `VERCEL_ORG_ID` | `deploy-vercel` | Optional Vercel Team/User ID |
| `VERCEL_PROJECT_ID` | `deploy-vercel` | Optional Vercel Project ID |
