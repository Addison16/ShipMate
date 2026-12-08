import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { writeFakeSbx } from "./fake-sbx.js";
import { probeSbx, SbxCli, SbxSandbox, sbxName, sbxPath } from "./sbx.js";

function setup() {
  const root = mkdtempSync(join(tmpdir(), "shipmate-sbx-"));
  process.env.SBX_FAKE_STATE = join(root, "state.json");
  const kvm = join(root, "kvm");
  writeFileSync(kvm, "");
  const cli = new SbxCli({ bin: writeFakeSbx(root), home: join(root, "home"), kvm });
  const state = () => JSON.parse(readFileSync(join(root, "state.json"), "utf8"));
  return { root, cli, state };
}

describe("Docker Sandboxes (sbx)", () => {
  it("names sandboxes and maps paths", () => {
    expect(sbxName("garden-notes")).toBe("shipmate-garden-notes");
    expect(sbxPath("/data/workspaces/app", "/data/workspaces/app/src")).toBe(
      "/data/workspaces/app/src",
    );
    expect(sbxPath("/data/workspaces/app", "/etc")).toBe("/data/workspaces/app");
  });

  it("signs in with the token on stdin and keeps sbx state in its own folder", async () => {
    const { cli, state, root } = setup();
    await expect(cli.login("addison", "bad")).rejects.toThrow("incorrect username or token");
    await cli.login("addison", "dckr_pat_secret");
    await cli.policy("balanced");
    const s = state();
    expect(s).toMatchObject({ loggedIn: "addison", policy: "balanced" });
    expect(JSON.stringify(s.calls.map((c: { args: string[] }) => c.args))).not.toContain(
      "dckr_pat",
    );
    expect(s.calls[1]).toMatchObject({
      stdin: true,
      home: join(root, "home", "state"),
      telemetry: "1",
    });
  });

  it("runs commands in the sandbox, streams output and passes exit codes", async () => {
    const { cli, root } = setup();
    await cli.login("addison", "t");
    const ws = join(root, "ws");
    mkdirSync(join(ws, "src"), { recursive: true });
    let ensured = 0;
    const box = new SbxSandbox(cli, ws, async () => {
      ensured++;
      if (!(await cli.list()).some((b) => b.name === "shipmate-app")) {
        await cli.create("shipmate-app", ws);
      }
      return "shipmate-app";
    });
    const out: string[] = [];
    const r = await box.exec("echo hi; pwd; echo oops >&2", join(ws, "src"), {
      onData: (d) => out.push(d.toString()),
    });
    expect(r.exitCode).toBe(0);
    expect(out.join("")).toContain("hi");
    expect(out.join("")).toContain(join(ws, "src"));
    expect(out.join("")).toContain("oops");
    expect((await box.exec("exit 3", ws, { onData: () => {} })).exitCode).toBe(3);
    expect(ensured).toBe(2);
    // sbx's own failure (125) is an error, not a command result.
    await cli.remove("shipmate-app");
    const gone = new SbxSandbox(cli, ws, async () => "shipmate-app");
    await expect(gone.exec("true", ws, { onData: () => {} })).rejects.toThrow(
      "sbx could not run the command",
    );
  });

  it("stops a command on abort", async () => {
    const { cli, root } = setup();
    await cli.login("addison", "t");
    await cli.create("shipmate-app", root);
    const box = new SbxSandbox(cli, root, async () => "shipmate-app");
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 300);
    const started = Date.now();
    await expect(
      box.exec("sleep 20", root, { onData: () => {}, signal: ac.signal }),
    ).rejects.toThrow("aborted");
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("tests a throwaway sandbox and removes it", async () => {
    const { cli, root, state } = setup();
    await cli.login("addison", "t");
    const r = await probeSbx(cli, join(root, "scratch"));
    expect(r).toMatchObject({ ok: true, sandboxKernel: "6.12.0-sbx", error: null });
    expect(state().boxes).toEqual([]);
    const noKvm = new SbxCli({ ...cli.o, kvm: join(root, "missing") });
    expect((await probeSbx(noKvm, root)).error).toContain("/dev/kvm");
    const missing = new SbxCli({ ...cli.o, bin: join(root, "nope") });
    expect((await probeSbx(missing, root)).error).toContain("install-sbx");
  });
});
