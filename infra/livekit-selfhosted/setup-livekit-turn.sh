#!/usr/bin/env bash
# ZUNIVO Self-Hosted LiveKit SFU + Coturn TURN + Caddy Automatic TLS Bootstrap
# Run on a fresh Ubuntu 22.04/24.04 VPS (e.g., Oracle Cloud Always-Free 4 OCPU / 24 GB RAM)
# Usage: DOMAIN=rtc.yourdomain.com bash setup-livekit-turn.sh
set -euo pipefail

DOMAIN="${DOMAIN:-rtc.zunivo.example.com}"
API_KEY="ZNV_$(openssl rand -hex 8)"
API_SECRET="$(openssl rand -hex 32)"
TURN_PASS="$(openssl rand -hex 20)"

cat > livekit.yaml <<EOF
port: 7880
rtc:
  tcp_port: 7881
  port_range_start: 50000
  port_range_end: 60000
  use_external_ip: true
keys:
  ${API_KEY}: ${API_SECRET}
logging:
  level: info
room:
  auto_create: true
  max_participants: 100
EOF

cat > Caddyfile <<EOF
${DOMAIN} {
    reverse_proxy 127.0.0.1:7880
}
EOF

cat > docker-compose.yml <<EOF
services:
  livekit:
    image: livekit/livekit-server:latest
    restart: unless-stopped
    network_mode: host
    command: --config /etc/livekit.yaml
    volumes:
      - ./livekit.yaml:/etc/livekit.yaml:ro

  coturn:
    image: coturn/coturn:latest
    restart: unless-stopped
    network_mode: host
    command:
      - -n
      - --log-file=stdout
      - --realm=${DOMAIN}
      - --lt-cred-mech
      - --user=zunivo:${TURN_PASS}
      - --min-port=49152
      - --max-port=65535

  caddy:
    image: caddy:2-alpine
    restart: unless-stopped
    network_mode: host
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data

volumes:
  caddy_data:
EOF

echo "Generated livekit.yaml, Caddyfile, and docker-compose.yml for ${DOMAIN}"
echo "Next steps:"
echo "  1. Open UDP 3478, 49152-65535 and TCP 80, 443, 7881 in your VPS firewall."
echo "  2. Run: docker compose up -d"
echo "  3. Set Supabase Edge Function secrets:"
echo "     LIVEKIT_URL=wss://${DOMAIN}"
echo "     LIVEKIT_API_KEY=${API_KEY}"
echo "     LIVEKIT_API_SECRET=${API_SECRET}"
echo "     TURN_URL=turn:${DOMAIN}:3478"
echo "     TURN_USERNAME=zunivo"
echo "     TURN_CREDENTIAL=${TURN_PASS}"
