import type { ServerDetail } from "@shipmate/core";
import { type FormEvent, useId, useState } from "react";
import { errorMessage, request } from "../api.js";
import { Badge, Button, ErrorText, Muted, TextField } from "./ui.js";

export function ProxyManager({
  host,
  saved,
}: {
  host: ServerDetail;
  saved: (r: { hosts: ServerDetail[] }) => void;
}) {
  const connected = host.ssh?.proxyManager;
  const suggestions = useId();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [origin, setOrigin] = useState("");
  const [allowLan, setAllowLan] = useState(false);
  const insecure = /^http:\/\//i.test(origin.trim());
  const guess = host.targets.filter((t) =>
    /nginx[_.-]?proxy[_.-]?manager/i.test(`${t.name} ${t.image ?? ""}`),
  );
  async function update(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (busy) return;
    const form = event?.currentTarget;
    const data = form ? new FormData(form) : null;
    const input = data
      ? {
          origin,
          container: data.get("container"),
          email: data.get("email"),
          password: data.get("password"),
          ...(data.get("code") ? { code: data.get("code") } : {}),
          allowLanHttp: insecure && allowLan,
        }
      : null;
    setBusy(true);
    setFailure("");
    try {
      saved(
        await request<{ hosts: ServerDetail[] }>(
          "PUT",
          `/api/servers/${encodeURIComponent(host.id)}/ssh/proxy-manager`,
          input,
        ),
      );
      setOrigin("");
      setAllowLan(false);
    } catch (e) {
      setFailure(errorMessage(e));
    } finally {
      if (form)
        for (const name of ["password", "code"]) {
          const field = form.elements.namedItem(name);
          if (field instanceof HTMLInputElement) field.value = "";
        }
      setBusy(false);
    }
  }
  return (
    <details className="mt-4 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
      <summary className="cursor-pointer text-sm font-semibold">
        Nginx Proxy Manager{" "}
        <Badge tone={connected ? "accent" : "neutral"}>{connected ? "Connected" : "Connect"}</Badge>
      </summary>
      <div className="mt-3 space-y-3">
        <Muted>
          Agents with Host terminal can look up an exact proxy domain and propose a new private IPv4
          address. You review the change before it runs. The port, scheme and SSL settings stay in
          place.
        </Muted>
        {connected ? (
          <div className="space-y-2">
            <p className="break-all text-sm font-medium">
              {connected.container} · {connected.origin}
            </p>
            <Muted>
              Sign in again after Shipmate restarts or the session expires on{" "}
              {new Date(connected.expires).toLocaleString()}.
            </Muted>
            {host.protectedTargets.includes(connected.container) && (
              <p>This workload is protected. Proxy changes are blocked.</p>
            )}
            <p className="text-sm">
              In a direct chat, try “Check where my domain points. Show me the port and SSL settings
              before changing anything.”
            </p>
            <Button className="min-h-11" disabled={busy} onClick={() => void update()}>
              Disconnect Proxy Manager
            </Button>
          </div>
        ) : (
          <form onSubmit={update}>
            <fieldset className="min-w-0 space-y-3" disabled={busy}>
              <TextField
                label="Proxy Manager container"
                name="container"
                list={suggestions}
                defaultValue={guess.length === 1 ? guess[0]?.name : ""}
                autoCapitalize="none"
                spellCheck={false}
                required
                hint="Exact Docker name on this server."
              />
              <datalist id={suggestions}>
                {host.targets.map((t) => (
                  <option key={t.name} value={t.name} />
                ))}
              </datalist>
              <TextField
                label="Proxy Manager admin URL"
                type="url"
                autoComplete="off"
                placeholder="https://proxy.example.com"
                value={origin}
                required
                autoCapitalize="none"
                onChange={(e) => {
                  setOrigin(e.target.value);
                  setAllowLan(false);
                }}
                hint="Use the trusted admin address reachable from Shipmate. Leave out /api and any path."
              />
              {insecure && (
                <label className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
                  <input
                    required
                    type="checkbox"
                    className="mt-0.5 size-5 shrink-0"
                    checked={allowLan}
                    onChange={(e) => setAllowLan(e.target.checked)}
                  />
                  I trust this private IPv4 network. HTTP sends the password and session token
                  without encryption between Shipmate and Proxy Manager. Use HTTPS when available.
                </label>
              )}
              <TextField
                label="Proxy Manager email"
                name="email"
                autoComplete="username"
                type="email"
                required
              />
              <TextField
                label="Proxy Manager password"
                name="password"
                autoComplete="current-password"
                type="password"
                required
              />
              <TextField
                label="Verification code if enabled"
                name="code"
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{6,8}"
              />
              <Muted>
                Use an account with Proxy Hosts management permission. Shipmate sends the login
                directly to the admin API and retains only an encrypted session in memory. Keep
                passwords and codes out of chat.
              </Muted>
              <Button
                type="submit"
                variant="primary"
                className="min-h-11"
                disabled={
                  !host.online || !host.changes || !origin.trim() || (insecure && !allowLan)
                }
              >
                {busy ? "Connecting…" : "Connect Proxy Manager"}
              </Button>
            </fieldset>
          </form>
        )}
        <ErrorText>{failure}</ErrorText>
      </div>
    </details>
  );
}
