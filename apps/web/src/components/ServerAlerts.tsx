import type { ServerDetail } from "@shipmate/core";
import { useState } from "react";
import { errorMessage, request } from "../api.js";
import { NavIcon } from "./icons.js";
import { Badge, Button, Card, ErrorText, Muted, SelectField, TextField } from "./ui.js";

type Mode = NonNullable<ServerDetail["discord"]>["mode"];
type Op = "save" | "delete" | "test";

export function ServerAlerts({
  host,
  reload,
}: {
  host: ServerDetail;
  reload: () => Promise<void>;
}) {
  const [url, setUrl] = useState("");
  const [mode, setMode] = useState<Mode | null>(null);
  const [op, setOp] = useState<Op | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const current = host.discord?.mode;
  const choice = mode ?? current ?? "critical";
  const changes = !!url.trim() || choice !== current;
  async function send(action: Op) {
    if (
      op ||
      (action === "delete" &&
        !window.confirm("Remove the saved webhook and stop Discord alerts for this server?"))
    )
      return;
    setOp(action);
    setMessage("");
    setError("");
    try {
      const path = `/api/servers/${encodeURIComponent(host.id)}/discord`;
      if (action === "test") {
        await request("POST", `${path}/test`, {}, 15000);
        setMessage("Test sent. Check the Discord channel.");
      } else {
        if (action === "save")
          await request(
            "PUT",
            path,
            { mode: choice, ...(url.trim() ? { url: url.trim() } : {}) },
            20000,
          );
        else await request("DELETE", path, undefined, 20000);
        setUrl("");
        setMode(null);
        await reload();
        setMessage(
          action === "save" ? "Alerts saved. Send a test to check delivery." : "Webhook removed.",
        );
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setOp(null);
    }
  }
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-xl bg-indigo-50 p-2.5 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200">
          <NavIcon name="bell" />
        </span>
        <h3 className="mr-auto font-semibold">Discord alerts</h3>
        <Badge tone={current ? "ok" : "neutral"}>{current ? "Enabled" : "Off"}</Badge>
      </div>
      <p className="text-sm leading-relaxed">
        Send <strong>{host.name}</strong> and a short event summary to a private Discord channel.
        Docker logs and workload names stay out of the alert.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send("save");
        }}
        onChange={() => {
          setError("");
          setMessage("");
        }}
      >
        <fieldset disabled={!!op} className="min-w-0 space-y-4">
          <div className="grid gap-3 @2xl:grid-cols-2">
            <TextField
              label={current ? "Replace webhook URL" : "Discord webhook URL"}
              value={url}
              autoComplete="off"
              type="password"
              autoCapitalize="none"
              spellCheck={false}
              required={!current}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={
                current ? "Saved · leave blank to keep" : "https://discord.com/api/webhooks/…"
              }
              hint="Keep this URL private. Shipmate stores it encrypted."
            />
            <SelectField
              label="Send alerts for"
              value={choice}
              onChange={(e) => setMode(e.target.value as Mode)}
            >
              <option value="critical">Critical issues, offline and recoveries</option>
              <option value="all">Warnings, critical issues and recoveries</option>
              <option value="only">Critical issues and offline only</option>
            </SelectField>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              variant="primary"
              disabled={!changes || (!current && !url.trim())}
            >
              {op === "save" ? "Saving…" : current ? "Save alerts" : "Enable alerts"}
            </Button>
            {current && (
              <>
                <Button disabled={changes} onClick={() => void send("test")}>
                  {op === "test" ? "Sending…" : "Send test"}
                </Button>
                <Button variant="danger" onClick={() => void send("delete")}>
                  Remove webhook
                </Button>
              </>
            )}
          </div>
        </fieldset>
      </form>
      {message && (
        <p role="status" className="text-sm font-medium text-teal-700 dark:text-teal-300">
          {message}
        </p>
      )}
      <ErrorText>{error}</ErrorText>
      <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800">
        <Muted>
          <strong>In Discord</strong> open Server Settings → Integrations → Webhooks. Create a
          webhook for your alert channel, then copy its URL. Save here before sending a test.
        </Muted>
      </div>
    </Card>
  );
}
