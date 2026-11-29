#!/usr/bin/env bash
set -euo pipefail

CERT_DIR="./infrastructure/nginx/certs"
mkdir -p "${CERT_DIR}"

openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout "${CERT_DIR}/privkey.pem" \
  -out "${CERT_DIR}/fullchain.pem" \
  -subj "/C=US/ST=California/L=San Francisco/O=ClientSphere/CN=localhost"

echo "Generated self-signed development TLS certificates in ${CERT_DIR}"
