#!/usr/bin/env bash
# Run on the managed Linux host. Outbound only. No remote command or shell input.
set -uo pipefail
umask 077
export LC_ALL=C
unset DOCKER_HOST
export DOCKER_CONTEXT=default
fail() { printf '%s\n' "$*" >&2; exit 1; }
hash_text() { sha256sum | cut -d ' ' -f 1; }
config=${1:-}
mode=${2:---run}
[[ "$mode" == --check || "$mode" == --once || "$mode" == --run ]] || fail "Use CONFIG [--check|--once]"
for bin in jq curl sha256sum timeout stat df awk; do command -v "$bin" >/dev/null || fail "Missing $bin"; done

load_config() {
  [[ -f "$config" && ! -L "$config" ]] || fail "Provide a private JSON file."
  [[ $(stat -c %u "$config") == "$EUID" && $(stat -c %a "$config") =~ ^[46]00$ ]] || fail "Use a file owned by this user with mode 600 or 400."
  policy=$(jq -ce '
    select((.targets | type=="array" and length<=80 and all(.[];test("^([a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}|(ct|vm):[1-9][0-9]{2,8})$"))) and
    (.images | type=="array" and length<=50 and all(.[]; length<=200 and test("^[a-z0-9][a-z0-9_-]*(/[a-z0-9][a-z0-9._-]*)?(:[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}|@sha256:[a-f0-9]{64})$") and (endswith(":latest")|not) and (startswith("localhost/")|not))) and
    (.diagnostics|type=="boolean") and (.changes|type=="boolean"))
    | {platform,targets,images,changes,diagnostics}' "$config") || fail "Check platform, targets, images, changes and diagnostics in the JSON."
  platform=$(jq -r .platform <<<"$policy")
  signature=$(hash_text <"$config") || fail "Could not read policy"
  token=$(jq -er .token "$config") || fail "Missing token"
  url=$(jq -er .url "$config") || fail "Missing Shipmate URL"
  [[ $token =~ ^[a-f0-9]{64}$ ]] || fail "Use your connector token."
  # Scope new containers to this pairing. Never put the bearer or its login hash in a label.
  owner_label="io.shipmate.managed=$(printf 'container:%s' "$token" | hash_text | cut -c1-24)"
  [[ $url =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?/?$ || $url =~ ^http://127\.0\.0\.1(:[0-9]+)?/?$ ]] || fail "Use HTTPS or loopback HTTP."
  disk=$(jq -r '.disk // "/"' "$config")
  [[ "$disk" == /* && -d "$disk" ]] || fail "disk must be a mounted directory."
}

detect_version() {
  local v
  case "$platform" in
    unraid) v=$(sed -nE 's/^version="?([0-9.]+)"?$/\1/p' /etc/unraid-version) || return 1 ;;
    docker)
      [[ ! -f /etc/unraid-version && ! -f /etc/truenas-release && ! -f /etc/pve/.version ]] || return 1
      v=$(docker version --format '{{.Server.Version}}') || return 1 ;;
    proxmox)
      v=$(pveversion | awk -F/ '$1=="pve-manager" {print $2}') || return 1 ;;
    truenas)
      v=$(midclt call system.version | tr -d '"') || return 1
      v=${v#TrueNAS-}; v=${v#SCALE-} ;;
    *) return 1 ;;
  esac
  [[ $v =~ ^[0-9]{1,3}\.[0-9]{1,3}(\.[0-9]{1,6}){0,3}$ ]] || return 1
  printf '%s' "$v"
}

docker_target() {
  local name=$1
  docker container inspect --format '{{.Name}} {{.Id}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} {{.RestartCount}} {{.State.ExitCode}} {{.State.OOMKilled}}' "$name" 2>/dev/null |
    jq -Rc --arg n "$name" 'split(" ") | select(.[0]=="/"+$n) |
      {name:$n,identity:.[1],state:.[2],health:.[3],restarts:(.[4]|tonumber),exitCode:(.[5]|tonumber),oomKilled:(.[6]=="true")}'
}

guest_target() {
  local name=$1 id=${1#*:} cli=pct state fingerprint verb commands='[]'
  [[ $name =~ ^(ct|vm):[1-9][0-9]{2,8}$ ]] || return 1
  [[ $name == vm:* ]] && cli=qm
  state=$("$cli" status "$id" | awk '/^status: / {print $2}') || return 1
  fingerprint=$("$cli" config "$id" | hash_text) || return 1
  for verb in start shutdown; do
    if "$cli" help "$verb" >/dev/null 2>&1; then commands=$(jq -c --arg v "$verb" '.+[$v]' <<<"$commands"); fi
  done
  jq -cn --arg n "$name" --arg s "$state" --arg i "$fingerprint" --argjson c "$commands" '{name:$n,state:$s,identity:$i,commands:$c}'
}

workloads() {
  local name names apps fingerprint state managed='{}'
  names=$(jq -c .targets <<<"$policy")
  case "$platform" in
    docker|unraid)
      managed=$(docker container ls -a --no-trunc --filter "label=$owner_label" --format '{{.Names}} {{.ID}}' |
        jq -Rsc 'split("\n") | map(select(test("^sm-[a-z0-9][a-z0-9-]{0,47} [a-f0-9]{64}$")) | split(" ") | {(.[0]):.[1]}) | add // {}') || managed='{}'
      names=$(jq -c --argjson m "$managed" '(.+($m|keys))|unique' <<<"$names") ;;
    truenas)
      apps=$(midclt call app.query | jq -c '[.[]|{id,state,version}]') || return 1 ;;
  esac
  while IFS= read -r name; do
    case "$platform" in
      docker|unraid)
        docker_target "$name" | jq -c --argjson m "$managed" --argjson allow "$policy" \
          'select(.name as $n | ($allow.targets | index($n)) != null or $m[$n] == .identity)' || continue ;;
      proxmox) guest_target "$name" || continue ;;
      truenas)
        state=$(jq -er --arg n "$name" '.[]|select(.id==$n)|.state' <<<"$apps") || continue
        fingerprint=$(jq -c --arg n "$name" '.[]|select(.id==$n)' <<<"$apps"|hash_text) || continue
        jq -cn --arg n "$name" --arg s "$state" --arg i "$fingerprint" '{name:$n,state:$s,identity:$i}' ;;
    esac
  done < <(jq -r '.[]' <<<"$names")
  return 0
}

array_status() {
  # Only parse these known fields. Never source the INI or send its other values.
  local file=/var/local/emhttp/var.ini
  if [[ $platform != unraid || ! -r "$file" ]]; then echo '{}'; return; fi
  awk -F'"' '/^mdState="[A-Z_]+"$/ && length($2)<=32 {s=$2}
    /^mdNum(Disabled|Missing|Invalid)="[0-9]+"$/ {n[$1]=$2}
    END { if (s!="" && length(n)==3) printf "{\"array\":{\"state\":\"%s\",\"disabled\":%d,\"missing\":%d,\"invalid\":%d}}\n", s,n["mdNumDisabled="],n["mdNumMissing="],n["mdNumInvalid="]
          else print "{}" }' "$file"
}

snapshot() {
  local version targets used array
  version=$(detect_version) || return 1
  targets=$(workloads | jq -sc .) || return 1
  array=$(array_status) || return 1
  used=$(df -P "$disk" | awk 'NR==2 {sub(/%/,"",$5);print $5}') || return 1
  jq -c --arg v "$version" --arg p "$signature" --argjson t "$targets" --argjson used "$used" --argjson a "$array" \
    --argjson load "$(awk '{print $1+0}' /proc/loadavg)" --argjson uptime "$(awk '{print int($1)}' /proc/uptime)" \
    --argjson available "$(awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo)" \
    --argjson total "$(awk '/^MemTotal:/ {print int($2/1024)}' /proc/meminfo)" \
    '{platform,version:$v,policy:$p,targets:$t,changes,images,diagnostics,load:$load,uptimeSeconds:$uptime,availableMiB:$available,totalMiB:$total,diskUsedPercent:$used} + $a' <<<"$policy"
}

launch() {
  local name=$1 change=$2 image host port
  local -a publish=()
  [[ "$name" =~ ^sm-[a-z0-9][a-z0-9-]{0,47}$ ]] || return 1
  image=$(jq -er .image <<<"$change") || return 1
  jq -e --arg image "$image" '.images|index($image)!=null' <<<"$policy" >/dev/null || return 1
  if jq -e 'has("hostPort") or has("containerPort")' <<<"$change" >/dev/null; then
    host=$(jq -er .hostPort <<<"$change") || return 1
    port=$(jq -er .containerPort <<<"$change") || return 1
    [[ $host =~ ^[1-9][0-9]{3,4}$ && $port =~ ^[1-9][0-9]{0,4}$ ]] || return 1
    ((host>=1024 && host<=65535 && port<=65535)) || return 1
    publish=(-p "127.0.0.1:$host:$port")
  fi
  timeout 110 docker run -d --name "$name" --label "$owner_label" --restart=no \
    --cap-drop=ALL --security-opt=no-new-privileges --memory=512m --cpus=1 --pids-limit=256 \
    "${publish[@]}" "$image"
}

execute_job() {
  local job=$1 now change name action identity cli
  [[ $(hash_text <"$config") == "$signature" ]] || return 1
  jq -e '.changes==true' <<<"$policy" >/dev/null || return 1
  now=$(snapshot) || return 1
  jq -e --argjson s "$now" '.policy==$s.policy and .version==$s.version and .platform==$s.platform
    and (.expires|type=="number" and .>now*1000)' <<<"$job" >/dev/null || return 1
  change=$(jq -ce .change <<<"$job") || return 1
  name=$(jq -er .target <<<"$change") || return 1
  action=$(jq -er .action <<<"$change") || return 1
  identity=$(jq -er .identity <<<"$job") || return 1
  case "$platform:$action" in
    unraid:diagnostics)
      [[ $name == server && $identity == server ]] && jq -e '.diagnostics==true' <<<"$policy" >/dev/null && timeout 110 diagnostics
      return $? ;;
    unraid:launch|docker:launch)
      [[ $identity == new ]] && jq -e '(.targets|length)<100' <<<"$now" >/dev/null && launch "$name" "$change"
      return $? ;;
  esac
  jq -e --argjson s "$now" '. as $j | any($s.targets[]; .name==$j.change.target and .identity==$j.identity and .state==$j.state)' <<<"$job" >/dev/null || return 1
  case "$platform:$action" in
    docker:start|docker:stop|docker:restart|unraid:start|unraid:stop|unraid:restart)
      [[ $identity =~ ^[a-f0-9]{64}$ ]] && timeout 90 docker "$action" "$identity" ;;
    proxmox:start|proxmox:shutdown)
      [[ $name =~ ^(ct|vm):[1-9][0-9]{2,8}$ ]] || return 1
      cli=pct; [[ "$name" == vm:* ]] && cli=qm
      "$cli" help "$action" >/dev/null 2>&1 && timeout 100 "$cli" "$action" "${name#*:}" ;;
    truenas:start|truenas:stop|truenas:redeploy)
      [[ "$name" =~ ^[a-z][a-z0-9-]*$ ]] && timeout 110 midclt call -j "app.$action" "$name" ;;
    *) return 1 ;;
  esac
}

poll() {
  # Keep the bearer out of process arguments. Never follow redirects or trust an unsigned TLS peer.
  curl -q --silent --show-error --fail --connect-timeout 5 --max-time 15 --max-filesize 65536 \
    --noproxy '*' --header 'Content-Type: application/json' --data-binary @- \
    --header @<(printf 'Authorization: Bearer %s\n' "$token") "${url%/}/api/host-connector/poll"
}

load_config
if [[ $mode == --check ]]; then snapshot | jq -e 'del(.policy)' || fail "Cannot detect a supported version and status."; exit 0; fi
result=null
while :; do
  [[ $(hash_text <"$config") == "$signature" ]] || fail "Configuration changed. Restart the connector."
  report=$(snapshot) || fail "Cannot read server status."
  if ! response=$(jq -cn --argjson r "$report" --argjson done "$result" '{report:$r} + if $done then {result:$done} else {} end' | poll); then
    [[ $mode == --once ]] && exit 1
    sleep 10
    continue
  fi
  result=null
  if job=$(jq -ce '.job | select(type=="object")' <<<"$response"); then
    ok=false
    if execute_job "$job" >/dev/null 2>&1; then ok=true; fi
    result=$(jq -ce --argjson ok "$ok" '{id,ok:$ok}' <<<"$job") || fail "Invalid job"
    printf 'Server change reported success=%s\n' "$ok" >&2
    continue
  fi
  [[ $mode == --once ]] && break
  sleep 10
done
