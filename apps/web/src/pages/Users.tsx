import type { UserDto, UserRole } from "@shipmate/core";
import { type FormEvent, useState } from "react";
import { api, errorMessage } from "../api.js";
import { useThemeText } from "../appearance.js";
import { useUser } from "../auth.js";
import { CrewAccessDialog, crewLimitLabel } from "../components/CrewAccessDialog.js";
import {
  Badge,
  Button,
  Card,
  cx,
  ErrorText,
  focusRing,
  Muted,
  Page,
  PageHeader,
  SelectField,
  TextField,
} from "../components/ui.js";
import { dollarsToCents, formatCents } from "../lib/format.js";
import { useResource } from "../lib/useResource.js";

export function UsersPage() {
  const me = useUser();
  const owner = me.role === "owner";
  const users = useResource(() => api.listUsers().then((r) => r.users));
  const crew = useResource(() => api.listCrew().then((r) => r.crew));
  const [error, setError] = useState<string | null>(null);
  const [limiting, setLimiting] = useState<UserDto | null>(null);
  const t = useThemeText();

  function replace(u: UserDto) {
    users.setData((users.data ?? []).map((x) => (x.id === u.id ? u : x)));
  }

  async function update(id: string, body: Parameters<typeof api.updateUser>[1]) {
    setError(null);
    try {
      const { user } = await api.updateUser(id, body);
      replace(user);
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    }
  }

  async function remove(u: UserDto) {
    if (!window.confirm(`Delete ${u.displayName} (${u.email})? Their conversations go too.`)) {
      return;
    }
    setError(null);
    try {
      await api.deleteUser(u.id);
      users.setData((users.data ?? []).filter((x) => x.id !== u.id));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Page wide>
      <PageHeader
        icon="users"
        title="Users"
        description={t(
          "Each person has their own chats. Pick which crew members a member can use, and cap their monthly spend.",
        )}
      />
      <ErrorText>{users.error ?? error}</ErrorText>
      {users.data && (
        <ul className="grid gap-3 lg:grid-cols-2">
          {users.data.map((u) => (
            <li key={u.id}>
              <Card className="h-full space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold break-words">
                      {u.displayName}
                      {u.id === me.id && (
                        <span className="ml-2">
                          <Badge>you</Badge>
                        </span>
                      )}
                    </p>
                    <p className="text-sm break-all text-slate-600 dark:text-slate-300">
                      {u.email}
                    </p>
                  </div>
                  {owner && u.id !== me.id ? (
                    <>
                      <label htmlFor={`role-${u.id}`} className="sr-only">
                        Role for {u.displayName}
                      </label>
                      <select
                        id={`role-${u.id}`}
                        value={u.role}
                        onChange={(e) => void update(u.id, { role: e.target.value as UserRole })}
                        className={cx(
                          "shrink-0 rounded-md border border-control bg-white px-2 py-1 text-sm dark:bg-slate-900",
                          focusRing,
                        )}
                      >
                        <option value="member">member</option>
                        <option value="admin">admin</option>
                        <option value="owner">owner</option>
                      </select>
                    </>
                  ) : (
                    <Badge tone={u.role === "member" ? "neutral" : "accent"}>{u.role}</Badge>
                  )}
                </div>

                <dl className="space-y-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <dt className="text-slate-500 dark:text-slate-400">Can use</dt>
                    <dd className="flex min-w-0 items-center gap-2">
                      {u.role !== "member" ? (
                        <span>Everything</span>
                      ) : (
                        <>
                          <span className="break-words">
                            {crewLimitLabel(u, crew.data, t("All crew members"))}
                          </span>
                          {owner && crew.data && (
                            <Button size="sm" onClick={() => setLimiting(u)}>
                              Change
                            </Button>
                          )}
                        </>
                      )}
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <dt className="pt-1 text-slate-500 dark:text-slate-400">Monthly cap</dt>
                    <dd>
                      {owner ? (
                        <CapEditor
                          user={u}
                          onSave={(cents) => update(u.id, { monthlyCapCents: cents })}
                          onCountPlans={(on) => update(u.id, { capCountsPlans: on })}
                        />
                      ) : (
                        <span className="text-right">
                          {formatCents(u.monthlyCapCents)}
                          {u.monthlyCapCents !== null && u.capCountsPlans && (
                            <span className="block text-xs text-slate-500 dark:text-slate-400">
                              counts plan use
                            </span>
                          )}
                        </span>
                      )}
                    </dd>
                  </div>
                </dl>

                {owner && u.id !== me.id && (
                  <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-700">
                    {u.twoStep && (
                      <Button
                        size="sm"
                        onClick={() => {
                          if (
                            window.confirm(
                              `Turn sign-in codes off for ${u.displayName}? Do this when they lost their phone. They can turn codes on again after signing in.`,
                            )
                          ) {
                            void update(u.id, { twoStep: false });
                          }
                        }}
                      >
                        Turn off codes
                      </Button>
                    )}
                    <Button size="sm" variant="danger" onClick={() => void remove(u)}>
                      Delete
                    </Button>
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
      {users.data && owner && (
        <details className="mt-3 text-sm text-slate-500 dark:text-slate-400">
          <summary className="cursor-pointer">What does "Count plan use" do?</summary>
          <p className="mt-1">
            Use on a Claude, ChatGPT or other plan costs nothing extra. With this on (the default),
            the cap counts it at what it would cost on an API key, the same estimate shown under
            Cost and usage. Turn it off to cap only real API spend.
          </p>
        </details>
      )}
      {limiting && crew.data && (
        <CrewAccessDialog
          user={limiting}
          crew={crew.data}
          onClose={() => setLimiting(null)}
          onSave={(allowedCrew) => update(limiting.id, { allowedCrew })}
        />
      )}
      <div className="mt-6">
        <CreateUser
          canCreateAdmin={owner}
          onCreated={(u) => users.setData([...(users.data ?? []), u])}
        />
      </div>
    </Page>
  );
}

function CapEditor({
  user,
  onSave,
  onCountPlans,
}: {
  user: UserDto;
  onSave: (cents: number | null) => Promise<boolean>;
  onCountPlans: (on: boolean) => Promise<boolean>;
}) {
  const initial = user.monthlyCapCents === null ? "" : (user.monthlyCapCents / 100).toFixed(2);
  const [value, setValue] = useState(initial);
  const [invalid, setInvalid] = useState(false);
  const dirty = value !== initial;

  async function save(e: FormEvent) {
    e.preventDefault();
    const cents = dollarsToCents(value);
    if (cents === undefined) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    await onSave(cents);
  }

  return (
    <div className="space-y-1.5">
      <form onSubmit={save} className="flex items-center gap-2">
        <label htmlFor={`cap-${user.id}`} className="sr-only">
          Monthly cap in dollars for {user.displayName}
        </label>
        <span className="text-slate-500" aria-hidden="true">
          $
        </span>
        <input
          id={`cap-${user.id}`}
          inputMode="decimal"
          placeholder="No cap"
          value={value}
          aria-invalid={invalid}
          onChange={(e) => setValue(e.target.value)}
          className={cx(
            "w-24 rounded-md border bg-white px-2 py-1 text-sm tabular-nums dark:bg-slate-900",
            invalid ? "border-red-500" : "border-control",
            focusRing,
          )}
        />
        {dirty && (
          <Button size="sm" type="submit">
            Save
          </Button>
        )}
      </form>
      <label className="flex cursor-pointer items-center justify-end gap-2 text-xs whitespace-nowrap text-slate-600 dark:text-slate-300">
        <input
          type="checkbox"
          className={cx("size-4 accent-accent-700", focusRing)}
          checked={user.capCountsPlans}
          onChange={(e) => void onCountPlans(e.target.checked)}
        />
        Count plan use
        <span className="sr-only"> at API prices for {user.displayName}</span>
      </label>
    </div>
  );
}

function CreateUser({
  canCreateAdmin,
  onCreated,
}: {
  canCreateAdmin: boolean;
  onCreated: (u: UserDto) => void;
}) {
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("member");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { user } = await api.createUser({
        email: email.trim(),
        displayName: displayName.trim(),
        password,
        role,
      });
      onCreated(user);
      setEmail("");
      setDisplayName("");
      setPassword("");
      setRole("member");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="mb-3 font-semibold">Add a user</h2>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Email"
            type="email"
            required
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <TextField
            label="Display name"
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
          <TextField
            label="Initial password"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <SelectField
            label="Role"
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
          >
            <option value="member">member</option>
            {canCreateAdmin && <option value="admin">admin</option>}
          </SelectField>
        </div>
        {!canCreateAdmin && <Muted>Only the owner can create admins.</Muted>}
        <ErrorText>{error}</ErrorText>
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? "Adding…" : "Add user"}
        </Button>
      </form>
    </Card>
  );
}
