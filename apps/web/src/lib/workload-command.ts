import { HOST_PLATFORMS, type ServerDetail, setupProblem } from "@shipmate/core";

type Binding = Pick<
  ServerDetail,
  "id" | "platform" | "native" | "name" | "configurationCheck" | "online" | "connectorSha"
>;

export type FileRule = { target: string; file: string; path: string; fields: string[] };

export function workloadNames(input: string) {
  return input
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// A report can omit unreachable names and include separately managed launches.
// Only the host's private configuration can give an exact total.
export function workloadEstimate(targets: ServerDetail["targets"], picked: string[]) {
  const reported = new Set(targets.filter((t) => !t.managed && !t.sshOnly).map((t) => t.name));
  const combined = new Set([...reported, ...picked]);
  return { reported: reported.size, added: combined.size - reported.size, total: combined.size };
}

// Validate every interpolation. The server-specific check binds the command to
// this exact private configuration without sending the token to the browser.
export function workloadCommand(
  host: Binding,
  input: string,
  logs = false,
  changes = false,
  upgrade = false,
  rule?: FileRule | null,
  hostMode?: "checks" | "terminal" | "off",
) {
  const names = workloadNames(input);
  const terminalSetup = hostMode === "terminal";
  const enableTogether = terminalSetup && changes;
  const { platform, name, native, id, configurationCheck } = host;
  if (!host.online || !configurationCheck)
    return { error: "Wait for a live connector report before adding workloads." };
  if (
    !HOST_PLATFORMS.includes(platform) ||
    !/^[a-f0-9]{64}$/.test(configurationCheck) ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id) ||
    (native && (platform !== "unraid" || logs))
  )
    return { error: "Check the server connection and refresh the page." };
  if (upgrade && (native || !host.connectorSha || !/^[a-f0-9]{64}$/.test(host.connectorSha)))
    return { error: "Refresh the dashboard for a verified connector download." };
  if (rule !== undefined && (native || !["docker", "unraid"].includes(platform)))
    return { error: "Choose a local Docker connector." };
  if (
    hostMode !== undefined &&
    (!["checks", "terminal", "off"].includes(hostMode) ||
      native ||
      !["docker", "unraid"].includes(platform) ||
      !upgrade ||
      rule !== undefined ||
      (changes && !terminalSetup) ||
      logs ||
      names.length)
  )
    return { error: "Use a separate host access command without names, log access or file rules." };
  if (
    rule &&
    (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(rule.target) ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(rule.file) ||
      rule.path.length > 384 ||
      !/^\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)+[A-Za-z0-9_-][A-Za-z0-9_.-]*\.json$/.test(
        rule.path,
      ) ||
      !rule.fields.length ||
      rule.fields.length > 10 ||
      rule.fields.some(
        (k) =>
          !/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(k) ||
          /pass|secret|token|key|auth|credential|cookie|session|private|cert|command|script|exec|shell|hook|url|path|plugin|proto|constructor/i.test(
            k,
          ),
      ))
  )
    return {
      error:
        "Choose a container, a short alias, an absolute .json path without spaces and up to 10 non-sensitive field names.",
    };
  // No automatic activation of dormant file rules, launches or unattended
  // recovery when the owner enables workload actions alongside Host terminal.
  const actionGrant = changes
    ? ` | select((.images|length)==0 and .diagnostics==false and ((.autoRestart // [])|length)==0${enableTogether ? " and .changes==false and ((.sshFiles // [])|length)==0" : ""}) | .changes=true`
    : "";
  const grant =
    hostMode === "off"
      ? " | del(.sshHostMode)"
      : hostMode === "terminal"
        ? ' | select(.changes==true) | .sshHostMode="terminal"'
        : hostMode
          ? ` | .sshHostMode="${hostMode}"`
          : rule === undefined
            ? ""
            : rule === null
              ? " | .sshFiles=[]"
              : ` | select(.changes and (.targets|index("${rule.target}"))) | .sshFiles=(((.sshFiles // []) | map(select(.file!="${rule.file}"))) + [${JSON.stringify({ file: rule.file, path: rule.path, target: rule.target, fields: rule.fields })}]) | select((.sshFiles|length)<=8)`;
  if (!names.length && !logs && !changes && !upgrade && rule === undefined)
    return { error: "Enter at least one name or ID." };
  if (names.length > 80)
    return {
      error: `You entered ${names.length} names. The limit is 80 including existing workloads.`,
    };
  const error = setupProblem({
    platform,
    name,
    targets: names,
    changes: false,
    logViewer: logs && !!names.length,
    url: "http://127.0.0.1",
  });
  if (error) return { error };
  const base = platform === "unraid" && !native ? "/mnt/user/shipmate-admin" : "$HOME";
  const dir = `${base}/.shipmate-${name}-${id.slice(0, 8)}`;
  return {
    command: String.raw`(
  set +x
  set -euo pipefail
  umask 077
  stop() { echo "$1" >&2; exit 1; }
  dir="${dir}"
  guided=true
  if [[ ! -e $dir && ! -L $dir ]]; then
    guided=false
    printf 'Full path to the trusted connector folder for ${name}  '
    IFS= read -r dir
  fi
  [[ $dir == /* && $(realpath -e -- "$dir") == "$dir" ]] || stop "Use an absolute path without symlinks."
  cd -P -- "$dir"
  [[ $PWD == "$dir" && $(stat -c '%u:%a' .) == "$EUID:700" ]] || stop "Use the private connector folder as its original owner."
  private() {
    [[ -f $1 && ! -L $1 && $(stat -c '%u:%h' -- "$1") == "$EUID:1" && $(stat -c %a -- "$1") =~ ^[4567]00$ ]] || stop "Check ownership and permissions on $1."
  }
  private connector.json
  private shipmate-host.sh
  mode=$(stat -c %a connector.json)
  [[ $mode == 600 || $mode == 400 ]] || stop "Expected a private connector.json."
  current() { [[ $(printf '${id}:%s' "$(sha256sum <connector.json | cut -d ' ' -f1)" | sha256sum | cut -d ' ' -f1) == '${configurationCheck}' ]] || stop "Different connector or changed settings. Copy a new command."; }
  exec 8<connector.json
  flock -n 8 || stop "Another edit is in progress."
  current
  ${native ? "private unraid-api.sh" : ""}
  if [[ $guided == true ]]; then
    private start.sh
    private connector.lock
    if [[ -e connector.log || -L connector.log ]]; then private connector.log; fi
  fi
  next=$(mktemp ./.targets.XXXXXXXX)
  runner=./shipmate-host.sh
  trap 'rm -f -- "$next"' EXIT
  jq -es --argjson names '${JSON.stringify(names)}' '
    select(length==1) | .[0] |
    select(.platform=="${platform}" and has("unraidApi")==${native} and (.targets|type=="array")) |
    .targets += ($names - .targets) | select((.targets|length)>=${(changes && !terminalSetup) || logs ? 1 : 0})${logs ? " | .logViewer=true" : ""}${actionGrant}${grant}' connector.json >"$next" || stop "${enableTogether ? "Review existing image, diagnostics, automatic restart and file permissions before enabling actions." : "Check the platform, required workloads and existing permissions."} Nothing changed."
  total=$(jq -er '.targets|length' "$next")
  ((total<=80)) || stop "The combined list has $total workloads including existing entries. Remove $((total-80)) from the new selections to fit the limit of 80. Nothing changed."
  ${
    upgrade
      ? String.raw`runner=$(mktemp ./.runner.XXXXXXXX)
  trap 'rm -f -- "$next" "$runner"' EXIT
  url=$(jq -er '.url|select(test("^(https://[a-zA-Z0-9.-]+|http://127[.]0[.]0[.]1)(:[0-9]{1,5})?/?$"))' connector.json)
  curl -qfsS --noproxy '*' --max-time 30 --max-filesize 500000 "$url/api/host-connector/setup.sh?file=host" -o "$runner"
  printf '%s  %s\n' '${host.connectorSha}' "$runner" | sha256sum -c - || stop "Connector download mismatch. Nothing changed."
  echo 'Verified the new host connector. Saving will replace shipmate-host.sh.'`
      : ""
  }
  echo "Checking $total workloads on ${name} locally. Keep this terminal open."
  problem=$(bash "$runner" "$next" --check |
    jq -ers --slurpfile c "$next" --argjson logs ${logs} '
      select(length==1) | .[0] |${terminalSetup ? ' select(.sshHostMode=="terminal" and .changes==true) |' : ""}
      .targets | select(type=="array" and all(.[]; (.name|type)=="string")) |
      $c[0].targets as $wanted | ($wanted - map(.name)) as $missing |
      if ($missing|length)>0 then
        "The connector did not report: " + ($missing|join(", ")) + ". Check exact names and inspection access, including existing entries."
      elif $logs then
        ($wanted - map(select(.logs==true)|.name)) as $noLogs |
        if ($noLogs|length)>0 then
          "On-demand logs unavailable for: " + ($noLogs|join(", ")) + ". Choose Update the host connector and try again."
        else "" end
      else "" end') || stop "The local connector check failed or returned an invalid report. Review the error above. Nothing changed."
  [[ -z $problem ]] || stop "$problem Nothing changed."
  jq -r '"All configured workloads\n" + (.targets|join(", ")),
    (if .changes then "Approved actions cover these workloads." else "Workload actions are off." end),
    (if .logViewer then "Owner log access covers ALL configured containers. Logs may contain secrets." else empty end)' "$next"
  ${
    changes && !terminalSetup
      ? `printf 'Allow approved actions for ALL configured workloads? Type allow to continue  '
  IFS= read -r answer
  [[ $answer == allow ]] || stop "Cancelled. Nothing changed."`
      : ""
  }
  ${
    rule !== undefined
      ? `echo 'SSH file permissions after saving (same alias replaces the old entry)'
  jq '.sshFiles' "$next"`
      : ""
  }
  ${
    terminalSetup
      ? `echo 'DANGER: This gives the paired Shipmate installation command access as your SSH login. Root can read secrets or erase this server. Trust this installation and protect its key.'
  ${enableTogether ? "echo 'This also enables approved actions for ALL configured workloads. No workloads are added.'" : ""}
  printf 'Type TERMINAL to authorize ${enableTogether ? "host commands and approved workload actions" : "host commands"} and save  '
  IFS= read -r consent
  [[ $consent == TERMINAL ]] || stop "Cancelled. Nothing changed."`
      : hostMode === "checks"
        ? "echo 'Allow the paired Shipmate installation to read Docker inventory and disk health.'"
        : hostMode === "off"
          ? "echo 'Remove additional SSH checks and terminal access.'"
          : ""
  }
  ${
    terminalSetup
      ? ""
      : `printf 'Existing agent access applies to this list. Type add to save  '
  IFS= read -r confirm
  [[ $confirm == add ]] || stop "Cancelled. Nothing changed."`
  }
  chmod "$mode" "$next"
  current
  ${
    upgrade
      ? String.raw`# Ensure the previous process notices a script-only update and releases its lock.
  if cmp -s -- connector.json "$next"; then printf '\n' >>"$next"; fi
  chmod --reference=shipmate-host.sh "$runner"
  mv -T -- "$runner" shipmate-host.sh`
      : ""
  }
  mv -T -- "$next" connector.json
  trap - EXIT
  if [[ $guided == false ]]; then
    echo 'Saved. Restart your connector using its original service runner.'
    exit 0
  fi
  echo 'Saved. Waiting for the previous connector to release its lock.'
  flock -w 45 connector.lock true || stop "Saved. Check connector.log and restart after the previous connector exits."
  nohup bash ./start.sh 8<&- </dev/null >>connector.log 2>&1 &
  pid=$!
  sleep 1
  kill -0 "$pid" 2>/dev/null || stop "Saved. Check connector.log and the connector status."
  echo 'Connector started. Check the next report in Shipmate.'
)`,
  };
}
