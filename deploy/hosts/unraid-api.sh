#!/usr/bin/env bash
# Sourced by shipmate-host.sh. The Unraid API key lives only on this connector.
# Never fall back to local Docker or /proc when this mode is selected.

native_key_ok() {
  [[ -f "$native_keyfile" && ! -L "$native_keyfile" &&
     $(stat -c %u "$native_keyfile") == "$EUID" &&
     $(stat -c %a "$native_keyfile") =~ ^[46]00$ &&
     $(stat -c %s "$native_keyfile") -le 66 ]]
}

native_init() {
  [[ $platform == unraid ]] || fail "unraidApi requires the Unraid platform."
  jq -e '.unraidApi | type == "object" and (keys - ["url","keyFile","array"] | length == 0)
    and (.url | type == "string") and (.keyFile | type == "string")
    and (has("array") == false or (.array | type == "boolean"))' "$config" >/dev/null ||
    fail "Set unraidApi.url and unraidApi.keyFile. The optional array setting is a boolean."
  native_url=$(jq -r .unraidApi.url "$config")
  [[ $native_url =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?/graphql$ ||
     $native_url =~ ^http://127\.0\.0\.1(:[0-9]+)?/graphql$ ]] ||
    fail "Use an HTTPS Unraid /graphql URL or loopback HTTP."
  native_keyfile=$(jq -r .unraidApi.keyFile "$config")
  [[ $native_keyfile == /* ]] && native_key_ok ||
    fail "Use an absolute Unraid key file owned by this user with mode 600 or 400."
  native_keyhash=$(hash_text <"$native_keyfile") || fail "Cannot read Unraid key."
  native_array=$(jq -r '.unraidApi.array // false' "$config")
  native_enabled=true
}

native_graphql() {
  local query=$1 variables=$2 timeout=$3 key
  native_key_ok && [[ $(hash_text <"$native_keyfile") == "$native_keyhash" ]] || return 1
  key=$(<"$native_keyfile") || return 1
  [[ $key =~ ^[a-fA-F0-9]{64}$ ]] || return 1
  # Keep credentials out of argv. Reject redirects, HTTP failures and partial GraphQL results.
  jq -cn --arg q "$query" --argjson vars "$variables" '{query:$q,variables:$vars}' |
    curl -q --silent --fail --connect-timeout 4 --max-time "$timeout" --max-filesize 1048576 \
      --noproxy '*' --header 'Content-Type: application/json' --data-binary @- \
      --header @<(printf 'x-api-key: %s\n' "$key") --write-out '\n%{http_code}' "$native_url" |
    jq -ces 'select(length == 2 and .[1] == 200) | .[0] |
      select((.errors | length) == 0 and (.data | type) == "object") | .data' 2>/dev/null
}

native_snapshot() {
  local workloads='' array='' data metrics
  if jq -e '.targets | length > 0' <<<"$policy" >/dev/null; then
    workloads='docker { containers { id names state status image ports { publicPort } } }'
  fi
  if [[ $native_array == true ]]; then
    array='array { capacity { kilobytes { used total } } } vars { mdState mdNumDisabled mdNumMissing mdNumInvalid }'
  fi
  data=$(native_graphql "query ShipmateHost {
    info { time versions { core { unraid api } } os { uptime } } $workloads $array
  }" '{}' 10) || { echo "Check the Unraid URL, key, API permissions and schema." >&2; return 1; }

  # Optional on older API versions. Never use the relay computer's own metrics.
  metrics=$(native_graphql 'query ShipmateMetrics {
    metrics { memory { total available } cpu { percentTotal } }
  }' '{}' 6) || metrics='{}'
  printf '%s\n%s\n' "$data" "$metrics" | jq -ces --argjson allow "$policy" --arg policy "$signature" \
    --argjson array "$native_array" '
    def iso: sub("\\.[0-9]+Z$"; "Z") | fromdateiso8601;
    def number: try tonumber catch null;
    # The Docker restart mutation first shipped in API 4.36.0. OS and API versions differ.
    def has_restart:
      if type == "string" and test("^v?[0-9]+\\.[0-9]+\\.[0-9]+$") then
        (ltrimstr("v") | split(".") | map(tonumber)) >= [4,36,0]
      else false end;
    def workload:
      (.names[0] | ltrimstr("/")) as $name | select(($allow.targets | index($name)) != null) |
      (.id | split(":") | last) as $id |
      if ($id | test("^[0-9a-f]{64}$") | not) then error("Expected full Docker ID") else . end |
      {name:$name, identity:$id, state:(.state | ascii_downcase)}
      + (if (.status | endswith("(healthy)")) then {health:"healthy"}
         elif (.status | endswith("(unhealthy)")) then {health:"unhealthy"}
         elif (.status | endswith("(health: starting)")) then {health:"starting"}
         elif (.status | startswith("Restarting ")) then {state:"restarting"}
         elif (.status | test("^Exited \\([0-9]+\\) ")) then
           {exitCode:(.status | capture("^Exited \\((?<code>[0-9]+)\\)") | .code | tonumber)}
         else {} end)
      + (if (.image | type=="string" and length <= 200 and test("^[a-z0-9][a-zA-Z0-9._:/-]*(@sha256:[a-f0-9]{64})?$"))
         then {image:.image} else {} end)
      + {ports:([.ports[]?.publicPort | numbers | select(.>0 and .<=65535)] | unique | .[:32])};
    .[0] as $host | .[1].metrics as $metrics | $host.info.versions.core.unraid as $v |
    select($v | test("^[0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,6}$")) |
    select(($allow.targets | length) == 0 or ($host.docker.containers | type) == "array") |
    (try (($host.info.time | iso) - ($host.info.os.uptime | iso)) catch null) as $uptime |
    ($metrics.memory.total | number) as $total | ($metrics.memory.available | number) as $free |
    ($metrics.cpu.percentTotal | number) as $cpu |
    ($host.array.capacity.kilobytes.total | number) as $size |
    ($host.array.capacity.kilobytes.used | number) as $used |
    {platform:"unraid", native:true, nativeRestart:($host.info.versions.core.api | has_restart),
     version:$v, policy:$policy,
     changes:$allow.changes, images:[], diagnostics:false,
     targets:[$host.docker.containers[]? | workload]}
    + (if $uptime >= 0 then {uptimeSeconds:$uptime} else {} end)
    + (if $total >= 1048576 and $free >= 0 and $free <= $total then
         {totalMiB:($total/1048576 | floor),availableMiB:($free/1048576 | floor)}
       else {} end)
    + (if $cpu >= 0 and $cpu <= 100 then {cpuPercent:$cpu} else {} end)
    + (if $array and $size > 0 and $used >= 0 and $used <= $size then
         {diskUsedPercent:($used*100/$size | floor)} else {} end)
    + (if $array and ($host.vars | .mdState and .mdNumDisabled >= 0 and .mdNumMissing >= 0 and .mdNumInvalid >= 0)
       then {array:($host.vars | {state:.mdState, disabled:.mdNumDisabled, missing:.mdNumMissing, invalid:.mdNumInvalid})}
       else {} end)'
}

# Called only after the parent re-reads the version, policy, name, identity and state.
native_execute() {
  local action=$1 name=$2 identity=$3
  [[ $action =~ ^(start|stop|restart)$ && $identity =~ ^[a-f0-9]{64}$ ]] || return 1
  jq -e --arg name "$name" '.changes == true and (.targets | index($name) != null)' <<<"$policy" >/dev/null || return 1
  native_graphql "mutation ShipmateDocker(\$id: PrefixedID!) {
    docker { result: $action(id: \$id) { id names state } }
  }" "{\"id\":\"$identity\"}" 70 |
    jq -e --arg id "$identity" --arg name "$name" --arg action "$action" '
      .docker.result | (.id | split(":") | last) == $id and (.names[0] | ltrimstr("/")) == $name
      and .state == (if $action=="stop" then "EXITED" else "RUNNING" end)' >/dev/null
}
