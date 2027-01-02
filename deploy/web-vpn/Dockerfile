# Build separately from Shipmate. No credentials or user data in this build.
ARG SHIPMATE_IMAGE=ghcr.io/addison16/shipmate:latest
FROM ${SHIPMATE_IMAGE}
RUN npm install --prefix /opt/web --ignore-scripts --omit=dev --no-fund --no-audit \
      @playwright/mcp@0.0.88 mcp-searxng@2.16.0 \
    && uv venv --python /usr/bin/python3 /opt/fetch \
    && uv pip install --python /opt/fetch/bin/python --no-cache mcp-server-fetch==2027.1.1
USER 1500:1500
HEALTHCHECK NONE
ENTRYPOINT ["/bin/sleep", "infinity"]
