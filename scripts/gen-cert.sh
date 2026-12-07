#!/usr/bin/env bash
set -euo pipefail

IP="${1:-192.168.1.50}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
CERT_DIR="$ROOT_DIR/certs"
mkdir -p "$CERT_DIR"

# 1. Local Root CA (365 days, iOS profile-compatible)
CA_CONF="$CERT_DIR/ca.cnf"
cat > "$CA_CONF" <<CONF
[req]
default_bits = 2048
prompt = no
default_md = sha256
x509_extensions = v3_ca
distinguished_name = dn

[dn]
C = IT
O = GyroDojo
CN = GyroDojo Local CA

[v3_ca]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always,issuer
CONF

openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout "$CERT_DIR/ca.key" \
  -out "$CERT_DIR/ca.crt" \
  -config "$CA_CONF"

# 2. Server Leaf Certificate (180 days — strictly under Apple's 398d/200d TLS limit!)
SERVER_CONF="$CERT_DIR/server.cnf"
cat > "$SERVER_CONF" <<CONF
[req]
default_bits = 2048
prompt = no
default_md = sha256
distinguished_name = dn

[dn]
C = IT
O = GyroDojo
CN = ${IP}

[v3_leaf]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid,issuer
subjectAltName = @alt_names

[alt_names]
IP.1 = ${IP}
IP.2 = 127.0.0.1
DNS.1 = localhost
CONF

openssl req -new -nodes -newkey rsa:2048 \
  -keyout "$CERT_DIR/key.pem" \
  -out "$CERT_DIR/server.csr" \
  -config "$SERVER_CONF"

openssl x509 -req -in "$CERT_DIR/server.csr" \
  -CA "$CERT_DIR/ca.crt" -CAkey "$CERT_DIR/ca.key" -CAcreateserial \
  -out "$CERT_DIR/leaf.pem" -days 180 -sha256 \
  -extfile "$SERVER_CONF" -extensions v3_leaf

cat "$CERT_DIR/leaf.pem" "$CERT_DIR/ca.crt" > "$CERT_DIR/cert.pem"
chmod 600 "$CERT_DIR/key.pem" "$CERT_DIR/ca.key"
rm -f "$CERT_DIR/server.csr"

echo "[gyro] Certificati Apple-compliant (180 giorni + Local CA) generati in $CERT_DIR per IP=${IP}"
