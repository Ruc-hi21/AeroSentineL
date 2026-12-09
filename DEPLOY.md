# Deploying AeroSentinel on Vultr with Docker

Three containers run on one server:

| Service | What it is | Port |
|---|---|---|
| `landing` | Next.js landing site (static export served by nginx) | 80 |
| `dashboard` | User console (Streamlit) | 8501 |
| `admin` | Admin console, model evaluation (Streamlit) | 8502 |

The trained models (`models/v4`), reports and sample files are built into the console image. Nothing is trained on the
server and no dataset is downloaded.

## 1. Create the server

In the Vultr dashboard: **Deploy → Cloud Compute**, Ubuntu 24.04 LTS (x64), at least **2 vCPU / 4 GB RAM**
(the consoles load XGBoost, SHAP and pandas; 2 GB works for light use, but large uploads are held in memory).
Add your SSH key, deploy, and note the server's IP address.

## 2. Install Docker

```bash
ssh root@<server-ip>
curl -fsSL https://get.docker.com | sh
docker compose version     # needs Compose v2.24 or newer for the HTTPS file
```

## 3. Get the code and configure it

```bash
git clone https://github.com/Ruc-hi21/AeroSentineL.git
cd AeroSentineL
cp .env.example .env
nano .env
```

Set at least `DASHBOARD_URL=http://<server-ip>:8501` and `SITE_URL=http://<server-ip>`. Put a Neon connection string in
`DATABASE_URL` to keep past records in Neon; leave it empty to keep them in SQLite on the server (Docker volume
`records`, kept across restarts and rebuilds).

## 4. Start

```bash
docker compose up -d --build
docker compose ps          # all three should become "healthy" (the consoles take up to 2 minutes)
```

Allow TCP 22, 80, 8501 and 8502 in a Vultr **Firewall** group attached to the server, then visit:

- `http://<server-ip>`: landing site
- `http://<server-ip>:8501`: user console
- `http://<server-ip>:8502`: admin console

## 5. Optional: HTTPS on your own domain

1. Create three DNS **A records** pointing at the server IP, for example `aerosentinel.example.com`,
   `app.aerosentinel.example.com` and `admin.aerosentinel.example.com`.
2. In `.env` set `SITE_DOMAIN`, `APP_DOMAIN`, `ADMIN_DOMAIN`, and change
   `DASHBOARD_URL=https://app.aerosentinel.example.com` and `SITE_URL=https://aerosentinel.example.com`.
3. Start with the Caddy proxy, which gets Let's Encrypt certificates automatically:

```bash
docker compose -f docker-compose.yml -f docker-compose.https.yml up -d --build
```

Only ports 80 and 443 need to be open in this mode (close 8501 and 8502).

## Everyday commands

```bash
docker compose logs -f dashboard                  # console logs
git pull && docker compose up -d --build          # deploy a new version
docker compose down                               # stop (records volume is kept)
```

With the HTTPS file, add `-f docker-compose.yml -f docker-compose.https.yml` to each command.

## Notes

- `DASHBOARD_URL` is baked into the landing site when it is built: after changing it, run `docker compose up -d --build landing`.
- Use the Vultr firewall group to open and close ports: ports published by Docker bypass `ufw`, so a `ufw deny`
  rule does not block them.
- The admin console has no login. To keep it private, remove 8502 from the Vultr firewall group and open it through
  an SSH tunnel: `ssh -L 8502:localhost:8502 root@<server-ip>`, then visit `http://localhost:8502`.
- Secrets never go into an image: `.env` and `.streamlit/secrets.toml` are excluded by `.dockerignore`.
