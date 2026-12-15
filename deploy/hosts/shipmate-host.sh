#!/usr/bin/env bash
# Run on the managed Linux host. A shell job requires explicit local terminal mode.
set -uo pipefail
umask 077
export LC_ALL=C
unset DOCKER_HOST
export DOCKER_CONTEXT=default
fail() { printf '%s\n' "$*" >&2; exit 1; }
hash_text() { sha256sum | cut -d ' ' -f 1; }
config=${1:-}
mode=${2:---run}
[[ "$mode" == --ssh || "$mode" == --discover || "$mode" == --check || "$mode" == --once || "$mode" == --run ]] || fail "Use CONFIG [--check|--once|--discover]"
for bin in jq curl sha256sum timeout stat df awk; do command -v "$bin" >/dev/null || fail "Missing $bin"; done

native_enabled=false
backup_dir=
# BEGIN RECOVERY
# Configuration snapshots stay local. Only the previous inverse action and an opaque ID leave this host.
private_backup_dir() {
  [[ -d "$backup_dir" && "$backup_dir" == /* && $(realpath -e -- "$backup_dir") == "$backup_dir" &&
     $(stat -c '%u:%a' -- "$backup_dir") == "$EUID:700" ]]
}

recovery_init() {
  local bin
  backup_dir=$(jq -er 'if has("backupDir") then .backupDir | select(type=="string" and length>1 and (test("[[:cntrl:]]")|not)) else "" end' "$config") || fail "Check backupDir."
  [[ -n "$backup_dir" ]] || return 0
  [[ ($platform == docker || $platform == unraid) && $(jq -r 'has("unraidApi")' "$config") == false ]] || fail "backupDir requires the local Docker CLI."
  for bin in realpath mktemp mv flock; do command -v "$bin" >/dev/null || fail "Missing $bin"; done
  private_backup_dir || fail "Use a private absolute backupDir, mode 700, owned by this user, without symlinks."
}

recovery_index() {
  printf '%s/last-%s-%s.json' "$backup_dir" "${owner_label#*=}" "$1"
}

# A card authorizes exactly one revision. Never interpret a snapshot as executable instructions.
docker_recovery() {
  local name=$1 id=$2 state=$3 index ref
  index=$(recovery_index "$name")
  if [[ -n "$backup_dir" && "$name" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$ ]] && private_backup_dir &&
    [[ -f "$index" && ! -L "$index" && $(stat -c '%u:%a:%h' -- "$index") == "$EUID:600:1" ]] &&
    ref=$(hash_text <"$index") &&
    jq -ce --arg id "$id" --arg s "$state" --arg ref "$ref" '
      select(.current==$id and ((.rollback=="start" and $s=="exited") or (.rollback=="stop" and $s=="running")
        or (.rollback=="update" and ($s=="running" or $s=="exited"))))
      | {rollback,recoveryId:$ref}' "$index"; then return 0; fi
  echo '{}'
}

# Keep an atomic pointer alongside the immutable, private inspection files. Assume an existing private umask.
record_recovery() {
  local tmp
  tmp=$(mktemp "$backup_dir/.next-XXXXXXXX") || return 1
  jq -cn --arg curr "$1" --arg undo "$2" --arg old "$3" --arg snap "${4##*/}" \
    '{current:$curr,rollback:$undo,prior:$old,snapshot:$snap}' >"$tmp" && mv -fT -- "$tmp" "$(recovery_index "$5")"
}

# Keep secrets (including environment variables) out of shell arguments and the connector report.
capture_config() {
  timeout 5 docker container inspect "$1" | jq -ce --arg id "$1" --arg name "/$2" --arg state "$3" '
    select(length==1) | .[0] | select(.Id==$id and .Name==$name and .State.Status==$state)'
}

# Only stand-alone containers created by this pairing, with the original restrictive defaults.
# Emit the exact optional loopback publication. Reject volume-backed or otherwise unsupported apps.
revision_port() {
  jq -er --arg owner "${owner_label#*=}" --argjson policy "$policy" '
    .Config.Image as $img |
    select(.Config.Labels["io.shipmate.managed"]==$owner and ($policy.images | index($img))!=null and
      (.Mounts|length)==0 and .HostConfig.Privileged==false and .HostConfig.AutoRemove==false and
      (.HostConfig.Binds|length)==0 and (.HostConfig.CapAdd|length)==0 and (.HostConfig.Devices|length)==0 and
      .HostConfig.CapDrop==["ALL"] and (.HostConfig.SecurityOpt|index("no-new-privileges"))!=null and
      .HostConfig.Memory==536870912 and .HostConfig.NanoCpus==1000000000 and .HostConfig.PidsLimit==256 and
      (.HostConfig.NetworkMode=="bridge" or .HostConfig.NetworkMode=="default") and .HostConfig.RestartPolicy.Name=="no")
    | (.HostConfig.PortBindings // {}) | to_entries |
    if length==0 then "" else
      select(length==1) | .[0] | select((.value|length)==1 and .value[0].HostIp=="127.0.0.1" and
        (.key|test("^[1-9][0-9]{0,4}/tcp$")) and (.value[0].HostPort|test("^[1-9][0-9]{3,4}$"))) |
      .value[0].HostPort as $host | (.key|split("/")[0]) as $port |
      select(($port|tonumber)<=65535 and ($host|tonumber)>=1024 and ($host|tonumber)<=65535)
      | "127.0.0.1:"+$host+":"+$port end'
}

revision_ready() {
  # The Docker health-check interval defaults to 30s. Allow two checks plus startup overhead.
  local health attempt delay=1 deadline=$((SECONDS+75))
  for attempt in {1..38}; do
    sleep "$delay"
    health=$(capture_config "$1" "$2" running | jq -er '.State.Health.Status // "none"') || return 1
    case "$health" in
      healthy|none) return 0 ;;
      starting) (( SECONDS < deadline )) || return 1; delay=2 ;;
      *) return 1 ;;
    esac
  done
  return 1
}

# Swap by ID, not by name. Keep both objects. If startup fails, attempt to put the old instance back.
swap_revision() {
  local name=$1 old=$2 state=$3 next=$4 parked=$5 held="shipmate-held-${2:0:24}"
  if [[ "$state" == running ]]; then timeout 18 docker stop "$old" || return 1; fi
  if timeout 4 docker rename "$old" "$held"; then
    if timeout 4 docker rename "$next" "$name"; then
      if timeout 12 docker start "$next" && revision_ready "$next" "$name"; then return 0; fi
      # A failed create/start can leave a never-started container. Some daemons reject stop for it.
      timeout 18 docker stop "$next" || capture_config "$next" "$name" created >/dev/null ||
        capture_config "$next" "$name" exited >/dev/null || return 1
      timeout 4 docker rename "$next" "$parked" || return 1
    fi
    timeout 4 docker rename "$old" "$name" || return 1
  fi
  if [[ "$state" == running ]]; then timeout 12 docker start "$old"; fi
  return 1
}

# Caller rechecks the grant, policy, platform, target, state and job expiry before entry.
docker_change() (
  local job=$1 name id action state undo=none file port image="" existing slot next parked ref fromID="" state_next
  local -a publish=()
  private_backup_dir && exec 8<"$backup_dir" && flock -n 8 || return 1
  name=$(jq -er .change.target <<<"$job") || return 1
  id=$(jq -er .identity <<<"$job") || return 1
  state=$(jq -er .state <<<"$job") || return 1
  action=$(jq -er .change.action <<<"$job") || return 1
  [[ $id =~ ^[a-f0-9]{64}$ && $name =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$ ]] || return 1
  if [[ $action == rollback ]]; then
    ref=$(docker_recovery "$name" "$id" "$state") || return 1
    jq -e --argjson ref "$ref" '$ref.recoveryId!=null and .recoveryId==$ref.recoveryId and .rollback==$ref.rollback' <<<"$job" >/dev/null || return 1
    action=$(jq -er .rollback <<<"$ref") || return 1
    slot=$(recovery_index "$name")
    fromID=$(jq -er .prior "$slot") || return 1
  fi
  file=$(mktemp "$backup_dir/$name-XXXXXXXX.inspect.json") || return 1
  capture_config "$id" "$name" "$state" >"$file" || return 1
  [[ $(hash_text <"$config") == "$signature" ]] && jq -e --slurpfile before "$file" '
    .expires>now*1000 and (.automatic!=true or
    (.change.action=="start" and .finishedAt!=null and .finishedAt==$before[0].State.FinishedAt and
     .exitCode==$before[0].State.ExitCode and $before[0].State.OOMKilled==false))' <<<"$job" >/dev/null || return 1
  case "$action" in
    start|stop|restart)
      if [[ -z ${fromID:-} ]]; then
        [[ "$action:$state" == start:exited ]] && undo=stop
        [[ "$action:$state" == stop:running ]] && undo=start
      fi
      record_recovery "$id" none "$id" "$file" "$name" || return 1
      timeout 90 docker "$action" "$id" && record_recovery "$id" "$undo" "$id" "$file" "$name"
      return $? ;;
    update) ;;
    *) return 1 ;;
  esac
  [[ $name =~ ^sm-[a-z0-9][a-z0-9-]{0,47}$ ]] || return 1
  port=$(revision_port <"$file") || return 1
  existing=$(jq -er .Config.Image "$file") || return 1
  if [[ -n ${fromID:-} ]]; then
    next=$fromID
    [[ $next =~ ^[a-f0-9]{64}$ && $next != "$id" ]] || return 1
    jq -e --arg old "$next" '.Config.Labels["io.shipmate.previous"]==$old' "$file" >/dev/null || return 1
    parked="shipmate-held-${next:0:24}"
    state_next=exited
  else
    [[ $state == running ]] || return 1
    image=$(jq -er .change.image <<<"$job") || return 1
    [[ $image != "$existing" && ${image%%[:@]*} == "${existing%%[:@]*}" ]] || return 1
    jq -e --arg image "$image" '.images|index($image)!=null' <<<"$policy" >/dev/null || return 1
    if [[ -n "$port" ]]; then publish=(-p "$port"); fi
    parked="shipmate-ready-$(hash_text <<<"$file" | cut -c1-24)"
    next=$(timeout 45 docker create --pull=missing --name "$parked" --label "$owner_label" --label "io.shipmate.previous=$id" \
      --restart=no --cap-drop=ALL --security-opt=no-new-privileges --memory=512m --cpus=1 --pids-limit=256 \
      "${publish[@]}" "$image") || return 1
    [[ $next =~ ^[a-f0-9]{64}$ && $next != "$id" ]] || return 1
    state_next=created
    undo=update
  fi
  capture_config "$next" "$parked" "$state_next" |
    jq -ce --arg expected "$image" --arg old "$id" '
      select($expected=="" or (.Config.Image==$expected and .Config.Labels["io.shipmate.previous"]==$old))' |
    revision_port | grep -Fxq -- "$port" || return 1
  [[ $(hash_text <"$config") == "$signature" ]] && jq -e '.expires>now*1000' <<<"$job" >/dev/null || return 1
  capture_config "$id" "$name" "$state" | revision_port | grep -Fxq -- "$port" || return 1
  record_recovery "$id" none "$id" "$file" "$name" || return 1
  swap_revision "$name" "$id" "$state" "$next" "$parked" &&
    record_recovery "$next" "$undo" "$id" "$file" "$name"
)
# END RECOVERY

load_config() {
  [[ -f "$config" && ! -L "$config" ]] || fail "Provide a private JSON file."
  [[ $(stat -c %u "$config") == "$EUID" && $(stat -c %a "$config") =~ ^[46]00$ ]] || fail "Use a file owned by this user with mode 600 or 400."
  policy=$(jq -ce '
    select((.targets | type=="array" and length<=80 and all(.[];test("^([a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}|(ct|vm):[1-9][0-9]{2,8})$"))) and
    (.images | type=="array" and length<=50 and all(.[]; length<=200 and test("^[a-z0-9][a-z0-9_-]*(/[a-z0-9][a-z0-9._-]*)?(:[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}|@sha256:[a-f0-9]{64})$") and (endswith(":latest")|not) and (startswith("localhost/")|not))) and
    (.diagnostics|type=="boolean") and (.changes|type=="boolean"))
    | select(((.logAnalysis // false)|type=="boolean") and ((.checkPorts // false)|type=="boolean"))
    | .targets as $allow | (.autoRestart // []) as $auto
    | select($auto|type=="array" and length<=20 and all(.[];. as $n|($allow|index($n))!=null))
    | {platform,targets,images,changes,diagnostics,logViewer:(.logViewer==true),autoRestart:$auto,logAnalysis:(.logAnalysis // false),checkPorts:(.checkPorts // false)}
      + (if (.platform=="unraid" or .platform=="docker") and (has("unraidApi")|not) and (.sshHostMode=="checks" or .sshHostMode=="terminal") then {sshHostMode} else {} end)' "$config") || fail "Check platform, targets, images, changes and diagnostics in the JSON."
  platform=$(jq -r .platform <<<"$policy")
  signature=$(hash_text <"$config") || fail "Could not read policy"
  token=$(jq -er .token "$config") || fail "Missing token"
  url=$(jq -er .url "$config") || fail "Missing Shipmate URL"
  [[ $token =~ ^[a-f0-9]{64}$ ]] || fail "Use your connector token."
  # Scope new containers to this pairing. Never put the bearer or its login hash in a label.
  owner_label="io.shipmate.managed=$(printf 'container:%s' "$token" | hash_text | cut -c1-24)"
  [[ $url =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?/?$ || $url =~ ^http://127\.0\.0\.1(:[0-9]+)?/?$ ]] || fail "Use HTTPS or loopback HTTP."
  if jq -e 'has("unraidApi")' "$config" >/dev/null; then
    [[ $platform == unraid ]] || fail "The Unraid API requires the Unraid platform."
    local adapter
    adapter=$(dirname "$(realpath "$0")")/unraid-api.sh || fail "Missing adapter"
    [[ -f "$adapter" && ! -L "$adapter" && $(stat -c %u "$adapter") == "$EUID" && $(stat -c %a "$adapter") =~ ^[4567][04][04]$ ]] || fail "Install the matching private unraid-api.sh beside this connector."
    source "$adapter" || fail "Cannot load Unraid adapter."
    native_init || fail "Check Unraid API configuration."
    [[ $native_enabled == true ]] || fail "Cannot initialize Unraid adapter."
    return
  fi
  if [[ $platform == docker || $platform == unraid ]]; then
    recovery_init || fail "Check the local backup directory."
    if jq -e '.autoRestart | length>0' <<<"$policy" >/dev/null; then
      [[ -n $backup_dir ]] || fail "Auto restart requires a private backupDir."
    fi
  else
    policy=$(jq -c '.autoRestart=[]|.logAnalysis=false|.checkPorts=false' <<<"$policy")
  fi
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

# Classify locally. Never put raw logs in arguments, the report or a file. Call only
# for a container whose full ID is already authorized by the connector policy.
docker_symptoms() {
  local id=${1-} symptoms
  [[ "$id" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$ ]] || { echo '[]'; return; }
  # Discard incomplete or failed reads, including diagnostic text from the Docker CLI.
  symptoms=$(
    set -o pipefail
    timeout -k 1 3 docker logs --since 10m --tail 80 -- "$id" 2>&1 |
      head -c 65536 |
      LC_ALL=C awk '{
        s=tolower($0)
        if (s ~ /no space left on device|disk quota exceeded|enospc/) found["disk_full"]=1
        if (s ~ /read-only file system|(^|[^a-z])erofs([^a-z]|$)/) found["read_only"]=1
        if (s ~ /permission denied|(^|[^a-z])eacces([^a-z]|$)/) found["permission_denied"]=1
        if (s ~ /address already in use|port is already allocated|eaddrinuse/) found["port_in_use"]=1
        if (s ~ /connection refused|econnrefused/) found["connection_refused"]=1
        if (s ~ /no such host|temporary failure in name resolution|getaddrinfo enotfound|eai_again/) found["dns_failure"]=1
        if (s ~ /out of memory|outofmemoryerror|cannot allocate memory|enomem/) found["memory_error"]=1
        if (s ~ /authentication failed|login failed|invalid credentials/) found["auth_failed"]=1
        if (s ~ /certificate has expired|certificate expired|cert_has_expired/) found["certificate_expired"]=1
      } END { for (k in found) print k }' |
      jq -Rsc 'split("\n") | map(select(length>0)) | sort'
  ) || symptoms='[]'
  printf '%s\n' "$symptoms"
}

# One CLI invocation for the complete list. Docker accepts ID prefixes too.
# Match the returned name exactly and keep valid rows if a peer disappeared.
# Use Docker's typed .ID. The JSON spelling .Id forces a strict map lookup
# where even "if .State.Health" fails for containers without a health check.
docker_targets() {
  (($#)) || return 0
  { docker container inspect --format '{{.Name}} {{.ID}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} {{.RestartCount}} {{.State.ExitCode}} {{.State.OOMKilled}} {{.Config.Image}} {{json .NetworkSettings.Ports}} {{.State.FinishedAt}} {{if .Config.Labels}}{{json (index .Config.Labels "org.opencontainers.image.version")}}{{else}}null{{end}}' "$@" 2>/dev/null || :; } |
    jq -Rc --args 'split(" ") | (.[0] | ltrimstr("/")) as $n |
      select(.[0]=="/"+$n and ($ARGS.positional | index($n)) != null and (.[1] | test("^[a-f0-9]{64}$"))) |
      {name:$n,identity:.[1],state:.[2],health:.[3],restarts:(.[4]|tonumber),exitCode:(.[5]|tonumber),oomKilled:(.[6]=="true")} +
      (if ((.[7]//"") | test("^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,199}$")) then {image:.[7]} else {} end) +
      (if ((.[9]//"")|test("^[0-9TZ:.-]{10,40}$")) then {finishedAt:.[9]} else {} end) +
      (if ((.[10]//"")|test("^\"v?[0-9]{1,6}([.][0-9]{1,6}){1,2}\"$")) then {imageVersion:(.[10]|fromjson|ltrimstr("v"))} else {} end) +
      (if .[8] then {ports:([(.[8]|fromjson? // {})[]?[]?.HostPort|tonumber?]|unique|.[:32])} else {} end)' "$@"
}

docker_workloads() {
  local managed rows observed name ident state analyze symptoms recovery checked=0
  local -a names
  managed=$(docker container ls -a --no-trunc --filter "label=$owner_label" --format '{{.Names}} {{.ID}}' |
    jq -Rsc 'split("\n") | map(select(test("^sm-[a-z0-9][a-z0-9-]{0,47} [a-f0-9]{64}$")) | split(" ") | {(.[0]):.[1]}) | add // {}') || managed='{}'
  mapfile -t names < <(jq -r --argjson m "$managed" '(.targets + ($m|keys)) | unique[]' <<<"$policy")
  rows=$(docker_targets "${names[@]}" | jq -sc --argjson m "$managed" --argjson p "$policy" '
    unique_by(.name)[] | .name as $n | (($p.targets | index($n)) != null) as $explicit |
    .managed=($m[$n]==.identity) | select($explicit or .managed) |
    .symptoms=[] | if $p.logViewer and $explicit then .logs=true else . end') || return 1
  [[ -n $rows ]] || return 0
  if [[ -z $backup_dir ]] && ! jq -e .logAnalysis <<<"$policy" >/dev/null; then
    printf '%s\n' "$rows"
    return
  fi
  # Expensive optional checks are scoped to the filtered, full IDs above.
  while IFS=$'\t' read -r name ident state analyze observed; do
    symptoms='[]'; recovery='{}'
    if ((checked<8)) && [[ $analyze == true ]]; then
      checked=$((checked+1))
      symptoms=$(docker_symptoms "$ident") || symptoms='[]'
    fi
    if [[ -n $backup_dir && -f $(recovery_index "$name") ]]; then
      recovery=$(docker_recovery "$name" "$ident" "$state") || recovery='{}'
    fi
    if [[ $symptoms == '[]' && $recovery == '{}' ]]; then
      printf '%s\n' "$observed"
    else
      jq -c --argjson extra "$recovery" --argjson clues "$symptoms" '. + $extra + {symptoms:$clues}' <<<"$observed"
    fi
  done < <(jq -r --argjson p "$policy" '
    [.name,.identity,.state,($p.logAnalysis and (.state!="running" or .health=="unhealthy" or .oomKilled)),tojson] | join("\t")' <<<"$rows")
}

# Only the local node. The two table formats differ, and the CT lock column
# can be blank. Keep a strict guest ID even when there is no usable label.
guest_rows() {
  local kind=$1 cli=pct
  [[ $kind == vm ]] && cli=qm
  timeout 20 "$cli" list | awk -v kind="$kind" '
    $1 ~ /^[1-9][0-9]+$/ && length($1)>=3 && length($1)<=9 {
      state=(kind=="vm" ? $3 : $2)
      label=(kind=="vm" ? $2 : $NF)
      if (state ~ /^[a-zA-Z_-]+$/ && length(state)<=32)
        print kind ":" $1, state, (label ~ /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/ && length(label)<=63 ? label : "-")
    }'
}

# Local, one-time setup only. No images, configuration or raw API responses.
discover_workloads() {
  local names vms cts
  if [[ $native_enabled == true ]]; then
    names=$(native_graphql 'query ShipmateContainers { docker { containers { names } } }' '{}' 10 |
      jq -ce '.docker.containers | arrays | map(.names[0] | ltrimstr("/"))') || return 1
  elif [[ $platform == proxmox ]]; then
    vms=$(guest_rows vm) && cts=$(guest_rows ct) || return 1
    printf '%s\n%s\n' "$vms" "$cts" | jq -Rsc '
      split("\n") | map(select(length>0) | split(" ")) |
      {containers: (map(.[0])|unique), labels: (map(select(.[2]!="-") | {(.[0]):.[2]}) | add // {})}'
    return
  elif [[ $platform == truenas ]]; then
    timeout 20 midclt call app.query | jq -ce 'arrays |
      {containers:([.[].id | strings | select(test("^[a-z][a-z0-9-]{0,62}$"))] | unique)}'
    return
  else
    names=$(timeout 20 docker container ls -a --format '{{.Names}}' | jq -Rsc 'split("\n")') || return 1
  fi
  jq -ce '{containers:map(select(test("^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$")))|unique}' <<<"$names"
}

# Monitoring does not need guest configuration or action capabilities.
# Read-only fingerprints are never accepted for actions. For writable
# connections, continue checking each current config and status locally.
guest_workloads() {
  local kind cli names rows name id state fingerprint commands verb
  for kind in vm ct; do
    names=$(jq -c --arg k "$kind:" '[.targets[] | select(startswith($k))]' <<<"$policy") || return 1
    [[ $names != '[]' ]] || continue
    if ! jq -e .changes <<<"$policy" >/dev/null; then
      rows=$(guest_rows "$kind") || return 1
      jq -Rr --argjson names "$names" 'split(" ") | select(.[0] as $n | $names | index($n)) | join(" ")' <<<"$rows" |
        while read -r name state label; do
          fingerprint=$(printf 'monitor:%s:%s' "$name" "$label" | hash_text) || return 1
          printf '{"name":"%s","state":"%s","identity":"%s"}\n' "$name" "$state" "$fingerprint"
        done || return 1
      continue
    fi
    cli=pct; [[ $kind == vm ]] && cli=qm
    commands='[]'
    for verb in start shutdown; do
      if "$cli" help "$verb" >/dev/null 2>&1; then commands=$(jq -c --arg v "$verb" '.+[$v]' <<<"$commands"); fi
    done
    while IFS= read -r name; do
      id=${name#*:}
      state=$("$cli" status "$id" | awk '/^status: / {print $2}') || continue
      fingerprint=$("$cli" config "$id" | hash_text) || continue
      jq -cn --arg n "$name" --arg s "$state" --arg i "$fingerprint" --argjson c "$commands" '{name:$n,state:$s,identity:$i,commands:$c}'
    done < <(jq -r '.[]' <<<"$names")
  done
  return 0
}

app_workloads() {
  local name state data fingerprint
  # Filter before hashing. Keep the exact previous {id,state,version} digest.
  timeout 20 midclt call app.query | jq -cr --argjson p "$policy" '
    .[] | .id as $n | select(($p.targets|index($n)) != null) |
    select((.id|test("^[a-z][a-z0-9-]{0,62}$")) and (.state|test("^[A-Za-z_-]{1,32}$"))) |
    [.id,.state,({id,state,version}|tojson)] | join("\t")' |
    while IFS=$'\t' read -r name state data; do
      fingerprint=$(hash_text <<<"$data") || return 1
      printf '{"name":"%s","state":"%s","identity":"%s"}\n' "$name" "$state" "$fingerprint"
    done
}

workloads() {
  case "$platform" in
    docker|unraid) docker_workloads ;;
    proxmox|truenas)
      jq -e '.targets | length>0' <<<"$policy" >/dev/null || return 0
      if [[ $platform == proxmox ]]; then guest_workloads; else app_workloads; fi ;;
  esac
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

# Compare aggregate CPU counters. The guest counters are already included in
# user and nice. Skip an unusable interval instead of inventing a percentage.
cpu_usage() {
  [[ -n $1 ]] || return 1
  awk -v before="$1" '
    NR==1 {
      if ($1!="cpu" || NF<9 || split(before,p," ")<9 || p[1]!="cpu") exit 1
      for (i=2;i<=9;i++) {
        if ($i !~ /^[0-9]+$/ || p[i] !~ /^[0-9]+$/ || $i<p[i]+0) exit 1
        delta=$i-p[i]
        total+=delta
        if (i==5 || i==6) idle+=delta
      }
      if (total<=0) exit 1
      printf "%.1f", 100*(total-idle)/total
      exit
    }
    END { if (!NR) exit 1 }' /proc/stat 2>/dev/null
}

# Publish only the number of readable devices and the busiest utilization.
# Unsupported drivers, sleeping devices and missing tools can omit readings.
gpu_usage() {
  local samples path usage
  {
    if command -v nvidia-smi >/dev/null &&
      samples=$(timeout -k 1 2 nvidia-smi --query-gpu=utilization.gpu --format=csv,noheader,nounits 2>/dev/null); then
      printf '%s\n' "$samples"
    fi
    for path in /sys/class/drm/card[0-9]*/device/gpu_busy_percent; do
      [[ -r $path && $path =~ /card[0-9]+/device/gpu_busy_percent$ ]] || continue
      if IFS= read -r usage 2>/dev/null <"$path"; then printf '%s\n' "$usage"; fi
    done
  } | awk 'NF==1 && $1 ~ /^[0-9]+([.][0-9]+)?$/ && $1+0<=100 {
      count++
      if ($1+0>peak) peak=$1+0
    } END {
      if (count && count<=256) printf "{\"gpuCount\":%d,\"gpuPercent\":%.1f}", count,peak
      else print "{}"
    }'
}

snapshot() {
  if [[ $native_enabled == true ]]; then native_snapshot; return $?; fi
  local version targets used array ports=null backups=false
  local before=${previous_cpu:-} cpu gpu
  # First report and --check sample across the host queries, with no extra sleep.
  if [[ -z $before ]]; then IFS= read -r before 2>/dev/null </proc/stat || before=; fi
  [[ -n $backup_dir ]] && backups=true
  if jq -e '.checkPorts' <<<"$policy" >/dev/null; then
    ports=$(docker container ls --format '{{.Ports}}' | jq -Rsc '[scan(":([0-9]{1,5})->") | .[0]|tonumber|select(.>0 and .<=65535)]|unique|.[:2048]') || ports=null
  fi
  version=$(detect_version) || return 1
  targets=$(workloads | jq -sc .) || return 1
  array=$(array_status) || return 1
  used=$(df -P "$disk" | awk 'NR==2 {sub(/%/,"",$5);print $5}') || return 1
  gpu=$(gpu_usage) || gpu='{}'
  cpu=$(cpu_usage "$before") || cpu=null
  jq -c --argjson backups "$backups" --argjson ports "$ports" --arg v "$version" --arg p "$signature" --argjson t "$targets" --argjson used "$used" --argjson a "$array" \
    --argjson cpu "$cpu" --argjson gpu "$gpu" \
    --argjson cpus "$(awk '/^processor[[:space:]]*:/ {n++} END {print n+0}' /proc/cpuinfo)" \
    --argjson load "$(awk '{print $1+0}' /proc/loadavg)" --argjson uptime "$(awk '{print int($1)}' /proc/uptime)" \
    --argjson available "$(awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo)" \
    --argjson total "$(awk '/^MemTotal:/ {print int($2/1024)}' /proc/meminfo)" \
    '{platform,version:$v,policy:$p,targets:$t,changes,images,diagnostics,logAnalysis,autoRestart,backups:$backups,load:$load,uptimeSeconds:$uptime,availableMiB:$available,totalMiB:$total,diskUsedPercent:$used}
      + (if .sshHostMode then {sshHostMode} else {} end)
      + (if .sshHostMode=="terminal" and .changes then {sshScripts:true} else {} end)
      + $a + $gpu + (if $cpu!=null then {cpuPercent:$cpu} else {} end)
      + (if $cpus>0 then {cpuCount:$cpus} else {} end) + (if $ports then {usedPorts:$ports} else {} end)' <<<"$policy"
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

# Optional OpenSSH forced command. The original SSH command is only compared,
# never executed. File paths and field names come exclusively from local policy.
ssh_rules() {
  jq -ce '
    .targets as $targets | (.sshFiles // []) |
    select(type=="array" and length<=8 and (unique_by(.file)|length)==length) |
    select(all(.[];
      (.target as $t | ($targets|index($t))!=null) and
      (.file | test("^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$")) and
      (.path | length<=384 and test("^/([A-Za-z0-9_-][A-Za-z0-9_.-]*/)+[A-Za-z0-9_-][A-Za-z0-9_.-]*[.]json$")) and
      (.fields | type=="array" and length>0 and length<=10 and all(.[];
        test("^[A-Za-z][A-Za-z0-9_-]{0,47}$") and
        (test("pass|secret|token|key|auth|credential|cookie|session|private|cert|command|script|exec|shell|hook|url|path|plugin|proto|constructor";"i")|not)))))' "$config"
}

# Resolve a regular, single-link JSON file below a real bind mount. Reject
# symlinks and single-file mounts (atomic replacement would leave a stale bind).
ssh_file_ok() {
  local path=$1 target=$2 mounts
  [[ -f "$path" && ! -L "$path" && $(realpath -e -- "$path") == "$path" &&
     $(stat -c %h -- "$path") == 1 && $(stat -c %s -- "$path") -le 65536 &&
     $(stat -c %a -- "$path") =~ ^[0-7][0-7][0-7]$ ]] || return 1
  case "$path" in
    /mnt/*/appdata/*/*.json|/srv/*/*.json|/opt/*/*.json|"$HOME"/appdata/*/*.json) ;;
    *) return 1 ;;
  esac
  mounts=$(timeout 8 docker container inspect --format '{{json .Mounts}}' "$target") || return 1
  jq -e --arg path "$path" '
    any(.[]; .Type=="bind" and .Source!="/" and (.Source|length)>1 and
      (.Source as $s | $path|startswith($s+"/")))' <<<"$mounts" >/dev/null
}

ssh_settings() {
  local rules row target path digest
  rules=$(ssh_rules) || return 1
  jq -e '.changes' <<<"$policy" >/dev/null || { echo '[]'; return; }
  while IFS= read -r row; do
    target=$(jq -r .target <<<"$row") || return 1
    path=$(jq -r .path <<<"$row") || return 1
    ssh_file_ok "$path" "$target" || continue
    digest=$(hash_text <"$path") || continue
    jq -cs --argjson row "$row" --arg digest "$digest" '
      select(length==1) | .[0] | objects | . as $doc | $row.fields[] as $field |
      $doc[$field] | select(type=="boolean" or
        (type=="number" and floor==. and .>=-2147483648 and .<=2147483647) or
        (type=="string" and test("^[A-Za-z0-9._ -]{1,64}$"))) |
      {target:$row.target,file:$row.file,field:$field,value:.,digest:$digest}' "$path" || return 1
  done < <(jq -c '.[]' <<<"$rules") | jq -sc .
}

ssh_edit() (
  local job=$1 rules path field digest target backup next entry value identity state
  rules=$(ssh_rules) || return 1
  entry=$(jq -ce --argjson j "$job" '.[] | select(.file==$j.change.file and .target==$j.change.target and
    (.fields|index($j.change.field))!=null)' <<<"$rules") || return 1
  path=$(jq -r .path <<<"$entry") || return 1
  target=$(jq -r .target <<<"$entry") || return 1
  field=$(jq -er .change.field <<<"$job") || return 1
  digest=$(jq -er .digest <<<"$job") || return 1
  identity=$(jq -er .identity <<<"$job") || return 1
  state=$(jq -er .state <<<"$job") || return 1
  [[ $state == exited || $state == created || $state == stopped ]] || return 1
  ssh_file_ok "$path" "$target" || return 1
  exec 8<"$path" || return 1
  flock -n 8 || return 1
  [[ $(hash_text <"$path") == "$digest" ]] || return 1
  value=$(jq -c --argjson j "$job" '
    .[$j.change.field] as $old | $j.change.value | select(.!=$old and type==($old|type)) |
    select(type=="boolean" or
      (type=="number" and floor==. and .>=-2147483648 and .<=2147483647) or
      (type=="string" and test("^[A-Za-z0-9._ -]{1,64}$")))' "$path") || return 1
  [[ -n $value ]] || return 1
  # Preserve unrelated lines verbatim, including large integers. Require exactly
  # one unambiguous, single-line property and verify the whole JSON change.
  backup=$(mktemp "$(dirname "$config")/before-$target.XXXXXXXX") || return 1
  cat -- "$path" >"$backup" && [[ $(hash_text <"$backup") == "$digest" ]] || return 1
  next=$(mktemp "$(dirname "$path")/.shipmate.XXXXXXXX") || return 1
  trap 'rm -f -- "$next"' EXIT
  awk -v key="$field" -v val="$value" '
    $0 ~ "^[ \t]*\"" key "\"[ \t]*:" {
      n++; match($0,/^[ \t]*"[^"]+"[ \t]*:[ \t]*/); prefix=substr($0,1,RLENGTH)
      match($0,/,?[ \t]*\r?$/); $0=prefix val substr($0,RSTART)
    } {print} END{if(n!=1)exit 1}' "$backup" >"$next" || return 1
  jq -es --arg key "$field" --argjson val "$value" 'length==2 and ((.[0]|.[$key]=$val)==.[1])' "$backup" "$next" >/dev/null || return 1
  chown --reference="$path" -- "$next" && chmod --reference="$path" -- "$next" || return 1
  ssh_file_ok "$path" "$target" && [[ $(hash_text <"$path") == "$digest" && $(hash_text <"$config") == "$signature" ]] || return 1
  docker_targets "$target" | jq -e --arg id "$identity" --arg state "$state" '.identity==$id and .state==$state' >/dev/null || return 1
  jq -e '.expires>now*1000' <<<"$job" >/dev/null || return 1
  mv -T -- "$next" "$path" || return 1
  trap - EXIT
)

# Live checks use fixed commands. The client cannot pass a path, flag or device
# outside the current whole-disk inventory. Do not return serials or raw logs.
host_inventory() {
  # Docker 24–28 have State but no HealthStatus formatter. Keep only known
  # health labels from Status. Never send the unparsed status or command.
  timeout 12 docker container ls -a --format '{{.Names}} {{.State}} {{.Status}}' |
    jq -Rsc 'split("\n") | map(select(length>0)) as $rows | $rows | map(
      (split(" ")) as $f | select(($f[0]|test("^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$")) and
        (($f[1] // "")|test("^[a-z_-]{1,32}$"))) |
      [$f[0],$f[1],(if endswith("(healthy)") then "healthy" elif endswith("(unhealthy)") then "unhealthy"
      elif endswith("(health: starting)") then "starting" else null end)]) |
      {items:.[:1000],truncated:(length>1000 or length!=($rows|length))}'
}

host_disks() {
  local slots='{}' ini=/var/local/emhttp/disks.ini
  if [[ $platform == unraid && -r $ini ]]; then
    slots=$(awk -F'"' '
      function flush(){if(slot!="" && dev!="") print dev,slot,status}
      /^\[/ {flush(); dev=status=slot=""; if ($2~/^(disk[0-9]+|parity[0-9]*|cache[0-9]*)$/) slot=$2}
      /^device="/ && $2~/^[a-z0-9]+$/ {dev=$2}
      /^status="/ && $2~/^[A-Z0-9_]+$/ {status=$2}
      END{flush()}' "$ini" |
      jq -Rsc 'split("\n") | map(select(length>0) | split(" ") | {(.[0]):{slot:.[1],status:.[2]}}) | add // {}') || slots='{}'
  fi
  timeout 5 lsblk -dnb -o NAME,TYPE,SIZE |
    jq -Rsc --argjson slots "$slots" 'split("\n") | map([scan("[^[:space:]]+")] |
      select(.[1]=="disk" and (.[0]|test("^((sd|vd|xvd)[a-z]+|nvme[0-9]+n[0-9]+)$"))) |
      {device:.[0],bytes:(.[2]|tonumber)} + ($slots[.[0]] // {})) | .[:256]'
}

host_smart() {
  local dev raw code=0
  dev=$(jq -er '.device | strings | select(test("^[a-z0-9]{2,32}$"))' <<<"$1") || return 1
  # For an automatic reading also recheck the slot and alert before calling smartctl.
  host_disks | jq -e --arg d "$dev" --arg slot "${2:-}" --arg status "${3:-}" '
    any(.[]; .device==$d and ($slot=="" or (.slot==$slot and .status==$status)))' >/dev/null || return 1
  # smartctl reports health warnings through its exit bitmask as well as JSON.
  raw=$(timeout -k 1 12 smartctl -n standby -a -j "/dev/$dev" 2>/dev/null) || code=$?
  if [[ -z $raw ]]; then jq -cn --arg d "$dev" --argjson c "$code" '{device:$d,exitCode:$c,available:false}'; return; fi
  jq -ce --arg d "$dev" --argjson c "$code" '
    def attr($i): [.ata_smart_attributes.table[]? | select(.id==$i) | .raw.value | numbers][0];
    {passed:.smart_status.passed, celsius:.temperature.current, reallocated:attr(5),
      reportedUncorrectable:attr(187), commandTimeouts:attr(188), pending:attr(197),
      uncorrectable:attr(198), crcErrors:attr(199), mediaErrors:.nvme_smart_health_information_log.media_errors}
    | with_entries(select((.value|type)=="number" or (.value|type)=="boolean"))
    | . + {device:$d,exitCode:$c,available:(length>0)}' <<<"$raw"
}

# This opt-in grants the paired installation the login account's privileges.
# A normal SSH pairing never accepts shell jobs. Each invocation is independent.
host_terminal() (
  local cmd version result kind
  jq -e '.sshHostMode=="terminal" and .changes==true' <<<"$policy" >/dev/null || exit 1
  exec 9<"$config" && flock -n 9 || exit 1
  version=$(detect_version) || exit 1
  kind=$(jq -er --arg v "$version" --arg p "$platform" '
    def plain($max): type=="string" and length<=$max and (test("[^ -~\n\t]")|not);
    .kind as $kind | .job |
    select(.platform==$p and .version==$v and (.expires|type=="number" and .>now*1000 and .<=now*1000+330000)) |
    select(if $kind=="script" then
      (.command|plain(16384) and test("[!-~]")) and ((has("stdin")|not) or (.stdin|plain(2048)))
    else $kind=="terminal" and (has("stdin")|not) and
      (.command|type=="string" and length>0 and length<=512 and (test("[^ -~]")|not)) end) |
    $kind' <<<"$1") || exit 1
  if [[ $kind == script ]]; then
    # Parse the full text before running any of it. No temporary files or PTY.
    jq -jr '.job.command' <<<"$1" | env -i PATH="$PATH" /bin/bash --noprofile --norc -n 9<&- >/dev/null 2>&1 || exit 1
  else
    cmd=$(jq -er '.job.command' <<<"$1") || exit 1
  fi
  [[ $(hash_text <"$config") == "$signature" ]] || exit 1
  command -v base64 >/dev/null || exit 1
  cd -- "$HOME" || exit 1
  # Drain excess bytes so a closed pipe does not interrupt the approved command.
  result=$(if [[ $kind == script ]]; then
      # Keep reviewed answers on stdin separate from code, including trailing newlines.
      timeout -k 2 120 env -i HOME="$HOME" PATH="$PATH" LC_ALL=C /bin/bash --noprofile --norc /dev/fd/3 \
        9<&- 3< <(jq -jr '.job.command' <<<"$1") < <(jq -jr '.job.stdin // ""' <<<"$1") 2>&1
    else
      timeout -k 2 45 env -i HOME="$HOME" PATH="$PATH" LC_ALL=C /bin/bash --noprofile --norc -c "$cmd" </dev/null 9<&- 2>&1
    fi |
    { head -c 12001; cat >/dev/null; } | base64 -w0
    printf ' %s' "${PIPESTATUS[0]}")
  jq -cn --arg output "${result% *}" --argjson code "${result##* }" '{output:$output,exitCode:$code}'
)

# Only an already authorized host terminal can extend the connector list.
# This operation never accepts a command, a path or a change to any permission.
can_add_workloads() {
  local dir
  jq -e '.sshHostMode=="terminal" and .changes==true' <<<"$policy" >/dev/null &&
    dir=$(dirname -- "$config") &&
    [[ $(realpath -se -- "$config") == "$(realpath -e -- "$config")" &&
       $(stat -c '%u:%a' -- "$dir") == "$EUID:700" && ! -L "$config" &&
       $(stat -c '%u:%h' -- "$config") == "$EUID:1" ]]
}

add_workloads() (
  local request=$1 names next observed
  local -a wanted
  can_add_workloads && exec 8<"$config" && flock -n 8 || exit 1
  [[ $(hash_text <"$config") == "$signature" ]] || exit 1
  names=$(jq -ce --argjson p "$policy" '
    select(keys==["expires","kind","names","policy"] and
      (.expires|type=="number" and .>now*1000 and .<=now*1000+60000)) |
    .names | select(type=="array" and length>0 and length+($p.targets|length)<=80 and
      (unique|length)==length and (.-$p.targets)==. and
      all(.[];type=="string" and test("^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$") and (test("[[:cntrl:]]")|not)))' <<<"$request") || exit 1
  mapfile -t wanted < <(jq -r '.[]' <<<"$names")
  observed=$(docker_targets "${wanted[@]}" | jq -cs '[.[].name] | sort') || exit 1
  jq -e --argjson observed "$observed" 'sort==$observed' <<<"$names" >/dev/null || exit 1
  next=$(mktemp -- "$(dirname -- "$config")/.workloads.XXXXXXXX") || exit 1
  trap 'rm -f -- "$next"' EXIT
  jq -es --argjson names "$names" --arg sig "$signature" '
    select(length==1) | .[0] | .targets += $names | .sshWorkloadUpdate=$sig' "$config" >"$next" || exit 1
  chmod --reference="$config" "$next" &&
    jq -e '.expires>now*1000' <<<"$request" >/dev/null &&
    can_add_workloads && [[ $(hash_text <"$config") == "$signature" ]] &&
    mv -T -- "$next" "$config" || exit 1
  trap - EXIT
  printf true
)

# Hot-load only an append tied to our exact prior revision. A manual update,
# changed key, URL or permission still requires the normal connector restart.
fixed_config() { jq -cS 'del(.targets,.sshWorkloadUpdate)' "$config" | hash_text; }
reload_workloads() {
  local next=$1 targets
  [[ -n $fixed && -f $config && ! -L $config && $(stat -c %a "$config") =~ ^[46]00$ ]] &&
    can_add_workloads && [[ $(fixed_config) == "$fixed" ]] || return 1
  targets=$(jq -ces --arg old "$signature" --argjson p "$policy" '
    select(length==1) | .[0] | select(.sshWorkloadUpdate==$old) | .targets |
    select(type=="array" and length<=80 and length>($p.targets|length) and
      .[:($p.targets|length)]==$p.targets and
      all(.[]; type=="string" and test("^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$") and (test("[[:cntrl:]]")|not)))' "$config") || return 1
  [[ $(hash_text <"$config") == "$next" ]] || return 1
  policy=$(jq -ce --argjson targets "$targets" '.targets=$targets' <<<"$policy") || return 1
  signature=$next
}

ssh_request() {
  local request kind job data
  [[ ${SSH_ORIGINAL_COMMAND:-} == shipmate-repair && $native_enabled == false &&
     ( $platform == docker || $platform == unraid ) ]] || return 1
  IFS= read -r -t 12 -n 40000 request || return 1
  ((${#request}<40000)) || return 1
  kind=$(jq -ers --arg p "$signature" 'select(length==1)|.[0]|select(.policy==$p)|.kind' <<<"$request") || return 1
  case "$kind" in
    check) data=$(jq -c .platform <<<"$policy") || return 1 ;;
    discover)
      data=$(discover_workloads) || return 1
      local can=false
      if can_add_workloads; then can=true; fi
      data=$(jq -ce --argjson p "$policy" --argjson can "$can" '
        .workloads={configured:($p.targets|length),canManage:$can,logs:$p.logViewer}' <<<"$data") || return 1 ;;
    addWorkloads) data=$(add_workloads "$request") || return 1 ;;
    overview|inventory|disks|smart|terminal|script)
      jq -e '.sshHostMode=="checks" or .sshHostMode=="terminal"' <<<"$policy" >/dev/null || return 1
      case "$kind" in
        overview)
          # Keep the other observation when a platform lacks a command.
          local inventory disks suspect reading=null
          inventory=$(host_inventory) || inventory=null
          disks=$(host_disks) || disks=null
          # Only a single mapped, flagged Unraid disk. Never guess from totals,
          # scan every disk, start a self-test, or retry a standby device.
          if [[ $platform == unraid ]] && suspect=$(jq -ce '
            map(select(.slot and (.status=="DISK_DSBL" or .status=="DISK_INVALID"))) |
            select(length==1) | .[0]' <<<"$disks" 2>/dev/null); then
            reading=$(host_smart "$suspect" "$(jq -r .slot <<<"$suspect")" "$(jq -r .status <<<"$suspect")") || reading=null
          fi
          data=$(printf '%s\n%s\n%s\n' "$inventory" "$disks" "$reading" |
            jq -cse 'select(length==3) | {inventory:.[0],disks:.[1],smart:.[2]}') || return 1 ;;
        inventory) data=$(host_inventory) || return 1 ;;
        disks) data=$(host_disks) || return 1 ;;
        smart) data=$(host_smart "$request") || return 1 ;;
        terminal|script) data=$(host_terminal "$request") || return 1 ;;
      esac ;;
    settings) data=$(ssh_settings) || return 1 ;;
    change)
      job=$(jq -ce '.job | select(.automatic==null and (.change.action=="start" or .change.action=="stop" or
        .change.action=="restart" or .change.action=="configure"))' <<<"$request") || return 1
      exec 9<"$config" && flock -n 9 || return 1
      if execute_job "$job" >/dev/null 2>&1; then data=true; else data=false; fi ;;
    *) return 1 ;;
  esac
  jq -c --arg p "$signature" --arg k "$kind" '{policy:$p,kind:$k,data:.}' <<<"$data"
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
  if [[ $native_enabled == true ]]; then
    jq -e --argjson s "$now" '. as $j | (.automatic!=true) and (.change.action!="restart" or $s.nativeRestart==true) and any($s.targets[]; .name==$j.change.target and .identity==$j.identity and .state==$j.state)' <<<"$job" >/dev/null || return 1
    native_execute "$action" "$name" "$identity"
    return $?
  fi
  if jq -e '.automatic==true' <<<"$job" >/dev/null; then
    [[ $action == start && -n $backup_dir ]] || return 1
    jq -e --argjson s "$now" '. as $j | ($s.autoRestart|index($j.change.target)) != null and
      any($s.targets[]; .name==$j.change.target and .identity==$j.identity and .state=="exited" and .oomKilled==false and
        .exitCode==$j.exitCode and .exitCode>0 and .exitCode<128 and .finishedAt==$j.finishedAt and .finishedAt!=null)' <<<"$job" >/dev/null || return 1
  fi
  case "$platform:$action" in
    unraid:diagnostics)
      [[ $name == server && $identity == server ]] && jq -e '.diagnostics==true' <<<"$policy" >/dev/null && timeout 110 diagnostics
      return $? ;;
    unraid:launch|docker:launch)
      [[ $identity == new ]] && jq -e '(.targets|length)<100' <<<"$now" >/dev/null && launch "$name" "$change"
      return $? ;;
  esac
  jq -e --argjson s "$now" '. as $j | any($s.targets[]; .name==$j.change.target and .identity==$j.identity and .state==$j.state)' <<<"$job" >/dev/null || return 1
  if [[ $action == configure ]]; then
    [[ $mode == --ssh ]] && ssh_edit "$job"
    return $?
  fi
  if [[ -n $backup_dir && ( $platform == docker || $platform == unraid ) ]]; then
    docker_change "$job"
    return $?
  fi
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

# Separately opted-in, interactive owner request. Never send logs as a report
# field or pass their contents through a process argument. Recheck the exact ID.
read_logs() {
  local query=$1 name identity
  [[ $native_enabled == false && ( $platform == unraid || $platform == docker ) ]] || return 1
  [[ $(hash_text <"$config") == "$signature" ]] || return 1
  name=$(jq -er --argjson p "$policy" --arg sig "$signature" '
    .target as $n | select($p.logViewer and .policy==$sig and
      (.expires|type=="number" and .>now*1000) and ($p.targets|index($n))!=null) | $n' <<<"$query") || return 1
  identity=$(jq -er '.identity' <<<"$query") || return 1
  [[ $name =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$ && $identity =~ ^[a-f0-9]{64}$ ]] || return 1
  [[ $(docker_targets "$name" | jq -er '.identity') == "$identity" ]] || return 1
  timeout -k 1 6 docker logs --timestamps --tail 80 -- "$identity" 2>&1 |
    tail -c 12000 |
    jq -Rsc --arg id "$(jq -r .id <<<"$query")" '
      (if utf8bytelength>=12000 then sub("^[^\n]*\n?";"") else . end)
      | gsub("\u001b\\[[0-9;?]*[a-zA-Z]";"")
      | gsub("[\\x00-\\x09\\x0b-\\x1f\\x7f]";" ")
      | split("\n") | map(if test("password|passwd|secret|token|bearer |authorization|cookie|api[-_ ]?key|private key|://[^/ ]+@|[0-9a-f]{32,}|[a-z0-9_-]{36,}";"i")
          then "[sensitive line hidden]" else . end) | join("\n") | .[-12000:]
      | {id:$id,ok:true,text:.}'
}

poll() {
  # Keep the bearer out of process arguments. Never follow redirects or trust an unsigned TLS peer.
  curl -q --silent --show-error --fail --connect-timeout 5 --max-time 15 --max-filesize 65536 \
    --noproxy '*' --header 'Content-Type: application/json' --data-binary @- \
    --header @<(printf 'Authorization: Bearer %s\n' "$token") "${url%/}/api/host-connector/poll"
}

previous_cpu=
load_config
if [[ $mode == --ssh ]]; then ssh_request || fail "SSH request refused."; exit 0; fi
if [[ $mode == --discover ]]; then discover_workloads || fail "Cannot list workloads."; exit 0; fi
if [[ $mode == --check ]]; then
  if jq -e '(.sshFiles // [])|length>0' "$config" >/dev/null; then
    ssh_settings | jq -e --slurpfile c "$config" 'length==([$c[0].sshFiles[].fields[]]|length)' >/dev/null ||
      fail "Verify the bind mounts, approved JSON files and field names."
  fi
  snapshot | jq -e 'del(.policy)' || fail "Cannot detect a supported version and status."; exit 0; fi
result=null
log_result=null
fixed=
if can_add_workloads; then fixed=$(fixed_config) || fail "Cannot verify the connector settings."; fi
while :; do
  current=$(hash_text <"$config") || fail "Cannot read the connector settings."
  [[ $current == "$signature" ]] || reload_workloads "$current" || fail "Configuration changed. Restart the connector."
  report=$(snapshot) || fail "Cannot read server status."
  if [[ $native_enabled != true ]]; then IFS= read -r previous_cpu 2>/dev/null </proc/stat || previous_cpu=; fi
  if ! response=$(jq -c --argjson r "$report" --argjson done "$result" '
    {report:$r} + (if $done then {result:$done} else {} end) +
      (if . then {logResult:.} else {} end)' <<<"$log_result" | poll); then
    log_result=null
    [[ $mode == --once ]] && exit 1
    sleep 10
    continue
  fi
  result=null
  log_result=null
  if job=$(jq -ce '.job | select(type=="object")' <<<"$response"); then
    ok=false
    if execute_job "$job" >/dev/null 2>&1; then ok=true; fi
    result=$(jq -ce --argjson ok "$ok" '{id,ok:$ok}' <<<"$job") || fail "Invalid job"
    printf 'Server change reported success=%s\n' "$ok" >&2
    continue
  fi
  if query=$(jq -ce '.logRequest | select(type=="object" and (.id|test("^[0-9a-f-]{36}$")))' <<<"$response"); then
    log_result=$(read_logs "$query" 2>/dev/null) ||
      log_result=$(jq -ce '{id,ok:false,text:""}' <<<"$query") || fail "Invalid log request."
    continue
  fi
  [[ $mode == --once ]] && break
  sleep 10
done
