import type { ServerDetail } from "@shipmate/core";

/** Only the operator runs this. Shipmate never receives a login password or edits sshd. */
export function keyCommand(
  host: Pick<ServerDetail, "id" | "name" | "platform" | "native" | "ssh">,
) {
  if (
    !host.ssh ||
    host.native ||
    !["unraid", "docker"].includes(host.platform) ||
    !/^[a-z][a-z0-9-]{0,39}$/.test(host.name) ||
    !/^[a-f0-9-]{36}$/.test(host.id) ||
    !/^ssh-ed25519 [A-Za-z0-9+/]{68}$/.test(host.ssh.publicKey)
  )
    return;
  const base = host.platform === "unraid" ? "/mnt/user/shipmate-admin" : "$HOME";
  // Avoid a closing parenthesis on its own line in a web terminal. Use a
  // visible end marker without a trailing newline that could submit the paste.
  return String.raw`(
  set -euo pipefail;
  umask 077;
  dir="${base}/.shipmate-${host.name}-${host.id.slice(0, 8)}";
  if [[ ! -d $dir ]]; then
    printf "Full path to the private connector folder  ";
    IFS= read -r dir;
  fi;
  [[ $dir =~ ^/[A-Za-z0-9_./-]+$ && $(realpath -e -- "$dir") == "$dir" && $(stat -c '%u:%a' "$dir") == "$EUID:700" ]] || { echo "Check the private connector folder and user."; exit 1; };
  cd -P -- "$dir";
  for file in connector.json shipmate-host.sh; do
    [[ -f $file && ! -L $file && $(stat -c '%u:%h' "$file") == "$EUID:1" && $(stat -c %a "$file") =~ ^[4567]00$ ]] || { echo "Check ownership and permissions on $file"; exit 1; };
  done;
  grep -q '^ssh_request()' shipmate-host.sh || { echo "Update the connector first in Overview > Add workloads."; exit 1; };
  test -s /etc/ssh/ssh_host_ed25519_key.pub || { echo "Missing Ed25519 SSH host key."; exit 1; };
  key='${host.ssh.publicKey}';
  entry="restrict,command=\"/bin/bash $dir/shipmate-host.sh $dir/connector.json --ssh\" $key shipmate-${host.id}";
  echo "Only this restricted key line belongs in authorized_keys";
  echo "$entry";
  auth="$HOME/.ssh/authorized_keys";
  mkdir -p "$HOME/.ssh";
  [[ -O $HOME/.ssh && ! -L $auth && ( ! -e $auth || ( -f $auth && -O $auth ) ) ]] || { echo "Review authorized_keys manually."; exit 1; };
  if [[ -e $auth ]] && grep -Fq "$key" "$auth"; then
    grep -Fxq "$entry" "$auth" || { echo "A different entry uses this key. Review it first."; exit 1; };
    echo "This restricted key is already installed.";
  else
    printf 'Type allow to append this restricted key for %s  ' "$(id -un)";
    IFS= read -r answer;
    [[ $answer == allow ]] || { echo "Cancelled. No key added."; exit 1; };
    printf '\n%s\n' "$entry" >>"$auth";
  fi;
  echo "Paste only the next line into Shipmate";
  cat /etc/ssh/ssh_host_ed25519_key.pub;
) # END SHIPMATE SSH`.replace(/\n */g, " ");
}
