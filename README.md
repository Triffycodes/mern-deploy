# Containerised MERN App with HTTPS on a Custom Domain

A production-style deployment of a MERN (MongoDB, Express, React, Node.js) todo application, containerised with Docker and served over HTTPS on a custom subdomain. Nginx acts as a reverse proxy in front of the containers, and DNS routes traffic from the domain to an AWS EC2 instance.

**Live demo:** https://mern.adarshshankar.in

---

## Architecture

```
                          ┌──────────────┐
                          │   Browser    │
                          └──────┬───────┘
                                 │ HTTPS (443)
                                 ▼
                      ┌────────────────────┐
                      │   DNS (A record)   │
                      │ mern.adarshshankar │
                      │   .in → EIP        │
                      └──────────┬─────────┘
                                 │
                                 ▼
      ┌─────────────────────────────────────────────────┐
      │            AWS EC2 (Ubuntu 24.04)               │
      │                                                 │
      │   ┌──────────────────────────────────────┐      │
      │   │  Nginx (host) — reverse proxy + TLS  │      │
      │   │  /api/* → :5000   |   /* → :3000     │      │
      │   └───────┬──────────────────┬───────────┘      │
      │           │                  │                  │
      │   ┌───────▼──────┐   ┌───────▼──────┐           │
      │   │   Backend    │   │   Frontend   │           │
      │   │  Node/Express│   │ React + Nginx│           │
      │   │   :5000      │   │   :3000→:80  │           │
      │   └───────┬──────┘   └──────────────┘           │
      │           │                                     │
      │   ┌───────▼──────┐                              │
      │   │   MongoDB    │  (internal network only)     │
      │   │   :27017     │                              │
      │   └──────────────┘                              │
      │                                                 │
      │        Docker Compose network                   │
      └─────────────────────────────────────────────────┘
```

---

## Tech stack

| Layer            | Choice                                     |
| ---------------- | ------------------------------------------ |
| Frontend         | React (Vite), served as static files       |
| Backend          | Node.js + Express                          |
| Database         | MongoDB 7                                  |
| Containerisation | Docker + Docker Compose                    |
| Reverse proxy    | Nginx (on host)                            |
| TLS certificates | Let's Encrypt via certbot (auto-renew)     |
| Cloud host       | AWS EC2 (t2.micro) with an Elastic IP      |
| DNS              | A record at registrar → Elastic IP         |

---

## Project structure

```
mern-deploy/
├── backend/
│   ├── server.js
│   ├── package.json
│   ├── Dockerfile
│   └── .dockerignore
├── frontend/
│   ├── src/
│   ├── package.json
│   ├── nginx.conf         # nginx inside the frontend container
│   ├── Dockerfile         # multi-stage build
│   └── .dockerignore
├── docker-compose.yml
└── README.md
```

---

## How it works

### Containers

Three services orchestrated by Docker Compose:

- **backend** — Node/Express API. Reads its Mongo connection string from the `MONGO_URI` environment variable and listens on `0.0.0.0:5000` so the port is reachable from outside the container.
- **frontend** — Built with a multi-stage Dockerfile: stage one runs `npm run build` to produce static assets, stage two copies them into a tiny nginx image. Final image is ~50 MB instead of ~1 GB.
- **mongo** — Official MongoDB 7 image with a named volume (`mongo-data`) so data persists across container restarts.

The backend and frontend ports are bound to `127.0.0.1` so they're only reachable from the server itself (i.e. by the host nginx). MongoDB has no published port at all — it's only reachable on the internal Docker network by service name (`mongodb://mongo:27017`).

### Reverse proxy

Nginx on the host listens on 80/443 and routes:

- `/api/*` → backend container on `127.0.0.1:5000`
- `/*`     → frontend container on `127.0.0.1:3000`

Because frontend and API share the same origin, no CORS configuration is required.

### DNS

The subdomain `mern.adarshshankar.in` has an **A record** pointing to the EC2 instance's Elastic IP. The Elastic IP is required so the address survives EC2 stop/start cycles.

### HTTPS

certbot's nginx plugin obtains a certificate from Let's Encrypt via the HTTP-01 challenge, edits the nginx config to add `listen 443 ssl`, and adds an automatic HTTP→HTTPS redirect. A systemd timer (`certbot.timer`) renews the certificate before its 90-day expiry.

---

## Running locally

Requirements: Docker Desktop.

```bash
git clone https://github.com/<your-username>/mern-deploy.git
cd mern-deploy
docker compose up --build
```

- Frontend: http://localhost:3000
- Backend health: http://localhost:5000/api/health

Stop with `Ctrl+C`, and clean up with:

```bash
docker compose down          # stop and remove containers
docker compose down -v       # also delete the mongo volume
```

---

## Production deployment

### 1. Provision the server

1. Launch an **EC2 t2.micro** with Ubuntu 24.04 LTS.
2. Security group: allow SSH (22, your IP), HTTP (80, anywhere), HTTPS (443, anywhere).
3. Allocate an **Elastic IP** and associate it with the instance.

### 2. Install dependencies on the server

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y docker.io docker-compose-v2 nginx
sudo systemctl enable --now docker
sudo usermod -aG docker ubuntu
```

Log out and back in for the group change to take effect.

### 3. Deploy the app

```bash
git clone https://github.com/<your-username>/mern-deploy.git
cd mern-deploy
docker compose up -d --build
docker compose ps
```

### 4. Configure DNS

Add an **A record** at your DNS provider:

| Type | Name | Value                      | TTL  |
| ---- | ---- | -------------------------- | ---- |
| A    | mern | \<Elastic IP\>             | 3600 |

Verify:

```bash
dig mern.adarshshankar.in +short
```

### 5. Configure the reverse proxy

Create `/etc/nginx/sites-available/mern`:

```nginx
server {
    listen 80;
    server_name mern.adarshshankar.in;

    location /api/ {
        proxy_pass http://127.0.0.1:5000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable, test, reload:

```bash
sudo ln -s /etc/nginx/sites-available/mern /etc/nginx/sites-enabled/
sudo rm /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

### 6. Enable HTTPS

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d mern.adarshshankar.in
sudo certbot renew --dry-run   # verify auto-renew works
```

Choose the "Redirect HTTP to HTTPS" option when prompted.

---

## Verification checklist

```bash
# On the server
docker compose ps                              # 3 services running
curl http://127.0.0.1:5000/api/health          # {"status":"ok"}
sudo nginx -t                                  # syntax ok
sudo systemctl status nginx                    # active (running)

# From anywhere
dig mern.adarshshankar.in +short               # returns the Elastic IP
curl -I http://mern.adarshshankar.in           # 301 → https
curl https://mern.adarshshankar.in/api/health  # {"status":"ok"}
```

---

## Redeploying after code changes

```bash
git pull
docker compose up -d --build
```

`restart: unless-stopped` in `docker-compose.yml` also ensures the stack comes back automatically after a server reboot.

---

## Troubleshooting

**502 Bad Gateway** — nginx is up but the container behind it isn't responding. `docker compose ps` and `docker compose logs <service>`.

**DNS not resolving** — confirm the A record is set at the *authoritative* DNS provider (whichever service the domain's NS records point to). Use `dig <domain> NS +short` to check.

**certbot fails** — DNS must resolve to this server, port 80 must be open, and the `server_name` in nginx must match the domain exactly.

**API returns 404 through nginx** — reload nginx (`sudo systemctl reload nginx`) after config changes.

---

## Roadmap / production hardening

- Managed database (MongoDB Atlas or DocumentDB) instead of a container
- CI/CD via GitHub Actions: build images, push to ECR/Docker Hub, deploy
- Health checks in `docker-compose.yml`
- Centralised logging and monitoring (CloudWatch, Prometheus + Grafana)
- Secrets in AWS Secrets Manager, not plain environment variables
- Horizontal scaling behind an Application Load Balancer, or migrate to ECS / Kubernetes

