#!/bin/sh
set -eu
# Build the private instance's settings in memory on every start.
key=$(head -c 32 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9')
cat > /etc/searxng/settings.yml <<EOF
use_default_settings: true
server:
  secret_key: "$key"
  bind_address: "127.0.0.1"
  limiter: false
search:
  formats: [html, json]
EOF
exec /usr/local/searxng/entrypoint.sh
