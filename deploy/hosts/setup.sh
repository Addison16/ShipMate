#!/usr/bin/env bash
# Shipmate assembles the two quoted heredocs below from this release at download time.
# The one-time code and optional Unraid key are read here, never from shell arguments.
set +x
set -euo pipefail
umask 077
export LC_ALL=C
fail() { printf 'Setup stopped. %s\n' "$*" >&2; exit 1; }
url=$1
id=$2
[[ $url =~ ^(https://[a-zA-Z0-9.-]+|http://127\.0\.0\.1)(:[0-9]+)?$ && $id =~ ^[a-f0-9-]{36}$ ]] ||
  fail "Copy the complete command from Shipmate."
for bin in jq curl sha256sum timeout stat df awk realpath flock nohup; do
  command -v "$bin" >/dev/null || fail "Missing $bin. Check your platform's supported tools."
done
printf 'Shipmate at %s\n' "$url"
printf 'One-time code (hidden): '
IFS= read -rs code
printf '\n'
[[ $code =~ ^[a-f0-9]{32}$ ]] || fail "Copy the one-time code and try again."
setup_request() {
  local method=$1
  shift
  curl -qfsS --noproxy '*' --connect-timeout 5 --max-time 20 --max-filesize 16384 \
    --request "$method" "$@" --header @<(printf 'Authorization: Bearer %s.%s\n' "$id" "$code") \
    --write-out '\n%{http_code}' "$url/api/host-connector/setup" |
    jq -ecs 'select(length==2 and .[1]==200) | .[0]'
}
plan=$(setup_request GET) || fail "Check the Shipmate address and the code. Codes expire after 10 minutes."
name=$(jq -er --arg url "$url" 'select(.url==$url) | .name' <<<"$plan")
platform=$(jq -er .platform <<<"$plan")
api=$(jq -r '.apiUrl // ""' <<<"$plan")
[[ $name =~ ^[a-z][a-z0-9-]{0,39}$ ]] || fail "Invalid server name."
if [[ -n $api ]]; then
  [[ $platform == unraid && $api =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?/graphql$ ]] || fail "Invalid Unraid API address."
else
  case "$platform" in
    unraid) [[ -r /etc/unraid-version ]] || fail "Open Terminal in the Unraid toolbar, outside the Shipmate container." ;;
    docker) command -v docker >/dev/null || fail "Open the Linux Docker host terminal." ;;
    proxmox) command -v pveversion >/dev/null || fail "Use the Proxmox node shell." ;;
    truenas) command -v midclt >/dev/null || fail "Use the TrueNAS host shell." ;;
    *) fail "Unsupported platform." ;;
  esac
fi

disk=/
if [[ $platform == unraid && -z $api ]]; then
  disk=/mnt/user
  base=$disk/shipmate-admin
  [[ -d "$base" && ! -L "$base" ]] ||
    fail "Create a private shipmate-admin share in Unraid with SMB and NFS export off, then run the command again."
  printf 'Confirm %s is private, not exported, and inaccessible to containers. Type yes to continue: ' "$base"
  IFS= read -r ok
  [[ $ok == yes ]] || fail "Check share access before trying again."
else
  base=$HOME
fi
[[ $base == /* && $(realpath -e -- "$base") == "$base" ]] || fail "Use a local private directory without symlinks."
dir="$base/.shipmate-$name-${id:0:8}"
mkdir -m 700 -- "$dir" || fail "Could not create a new directory. Existing files were left alone."
cd -P -- "$dir"
[[ $PWD == "$dir" && $(stat -c '%u:%a' .) == "$EUID:700" ]] || fail "Choose storage that enforces private Unix permissions."
cleanup() {
  rm -f -- connector.json unraid.key shipmate-host.sh unraid-api.sh start.sh .next
  rmdir -- "$dir" 2>/dev/null || true
}
trap cleanup EXIT
cat >shipmate-host.sh <<'SHIPMATE_HOST_END'
# INSERT HOST SCRIPT
SHIPMATE_HOST_END
if [[ -n $api ]]; then
  cat >unraid-api.sh <<'SHIPMATE_API_END'
# INSERT API SCRIPT
SHIPMATE_API_END
  printf 'Check this Unraid destination before pasting the key: %s\nUnraid API key (hidden): ' "$api"
  IFS= read -rs key
  printf '\n'
  [[ $key =~ ^[a-fA-F0-9]{64}$ ]] || fail "Use the dedicated 64-character Unraid key."
  printf '%s\n' "$key" >unraid.key
  unset key
fi
# Build a fresh allowlist. Ignore any unrelated settings. Probe with a dummy
# credential so a failed host check never creates a permanent server entry.
jq -e --arg keyfile "$dir/unraid.key" --arg disk "$disk" '
  {url,platform,targets,changes,images:[],diagnostics:false,token:("0"*64)} +
  (if .logViewer then {logViewer:true} else {} end) +
  (if .apiUrl then {unraidApi:{url:.apiUrl,keyFile:$keyfile,array:false}} else {disk:$disk} end)
' <<<"$plan" >connector.json
# Only the explicit discovery option shares names. No images, environment
# variables, mounts, IDs, or credentials are included in the selection list.
discover_names() (
  if [[ -n $api ]]; then
    config=./connector.json
    source ./unraid-api.sh
    hash_text() { sha256sum | cut -d ' ' -f 1; }
    native_init
    native_graphql 'query ShipmateContainers { docker { containers { names } } }' '{}' 10 |
      jq -er '.docker.containers | arrays | map(.names[0] | ltrimstr("/"))'
  else
    [[ $platform == unraid || $platform == docker ]] || return 1
    unset DOCKER_HOST
    export DOCKER_CONTEXT=default
    timeout 20 docker container ls -a --format '{{.Names}}' | jq -Rsc 'split("\n") | map(select(length>0))'
  fi
)
if jq -e '.discover == true' <<<"$plan" >/dev/null; then
  names=$(discover_names) || fail "Cannot list containers. Check Docker access or the Unraid key's Docker read permission."
  inventory=$(jq -ce '{containers:map(select(test("^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$")))|unique} |
    select((.containers|length)<=1000)' <<<"$names") || fail "Use manual names for more than 1000 containers."
  setup_request POST --header 'Content-Type: application/json' --data-binary @- <<<"$inventory" |
    jq -e '.ok==true' >/dev/null || fail "Cannot send names. Reopen setup in Shipmate."
  printf 'Return to Shipmate to confirm which containers to include. Leave this terminal open.\n'
  while :; do
    sleep 2
    chosen=$(setup_request GET) || fail "Selection unavailable. Check the connection and code expiry."
    if jq -e '.discover == false' <<<"$chosen" >/dev/null; then break; fi
  done
  # Only names from this exact snapshot may enter the local configuration.
  jq -e --argjson selected "$chosen" --argjson available "$inventory" '
    select(($selected.targets | type=="array" and length<=80) and
      (($selected.targets - $available.containers)|length)==0 and
      (.changes==false or ($selected.targets|length)>0)) |
    .targets=$selected.targets | if (.targets|length)==0 then del(.logViewer) else . end' connector.json >.next || fail "Invalid selection."
  mv -- .next connector.json
  plan=$chosen
  unset inventory names chosen
fi
printf 'Checking %s on %s…\n' "$name" "$platform"
report=$(bash ./shipmate-host.sh ./connector.json --check) || fail "Check the platform, version and local permissions."
missing=$(jq -r --argjson plan "$plan" '($plan.targets - [.targets[].name]) | join(", ")' <<<"$report")
[[ -z $missing ]] || fail "Could not find $missing. Check spelling and access, or go back and change the selection."
jq -r '"Detected \(.platform) \(.version) · \(.targets|length) workloads", (.targets[] | "  \(.name) · \(.state)")' <<<"$report"
if jq -e '.logViewer==true' connector.json >/dev/null; then
  printf 'Allow the Shipmate owner to request recent Docker logs for these containers? Logs may contain secrets. Type logs to allow: '
  IFS= read -r answer
  [[ $answer == logs ]] || fail "Go back and turn off on-demand logs to continue without sharing logs."
fi
if jq -e '.changes' <<<"$report" >/dev/null; then
  printf 'Allow approved actions on the listed workloads? Type allow to continue: '
  IFS= read -r answer
  [[ $answer == allow ]] || fail "Go back and choose read-only access to continue without changes."
fi
cat >start.sh <<'SHIPMATE_START_END'
#!/usr/bin/env bash
set -eu
umask 077
cd -P -- "$(dirname -- "$0")"
[[ $(stat -c '%u:%a' .) == "$EUID:700" ]] || exit 1
exec 9>connector.lock
flock -n 9 || { echo 'Connector already running.' >&2; exit 1; }
exec bash ./shipmate-host.sh ./connector.json
SHIPMATE_START_END
# Never pass the long-lived credential to jq in argv. Restrict the output
# to the token for this setup, and keep the installed files after activation.
setup_request POST | jq -e --arg id "$id" --slurpfile config connector.json '
  select(.id==$id and (.token | test("^[a-f0-9]{64}$"))) | .token as $token | $config[0] + {token:$token}
' >.next || fail "Could not pair. Check the setup code and name in Shipmate."
unset code
mv -f -- .next connector.json
trap - EXIT
printf 'Private connector saved. After a reboot, start it again with:\n  nohup bash %q </dev/null >/dev/null 2>&1 &\n' "$dir/start.sh"
nohup bash ./start.sh </dev/null >connector.log 2>&1 &
pid=$!
sleep 1
kill -0 "$pid" 2>/dev/null || fail "Check $dir/connector.log and restart with the command above."
printf 'Connector started (PID %s). Return to Shipmate to confirm the first live report.\n' "$pid"
