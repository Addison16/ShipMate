import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A stand-in for Docker's `sbx` CLI (tests only): keeps sandboxes in a JSON file, logs every
 * call (args and whether stdin had text), and runs `exec` commands on this machine in the
 * mounted folder. `uname -r` answers a made-up VM kernel. A token of "bad" fails sign-in.
 */
const SCRIPT = String.raw`#!/usr/bin/env node
const fs = require("node:fs");
const { spawnSync, spawn } = require("node:child_process");
const statePath = process.env.SBX_FAKE_STATE;
const load = () => (fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : { boxes: [], calls: [], loggedIn: null, policy: null });
const st = load();
let args = process.argv.slice(2);
if (args[0] === "--no-input") args = args.slice(1);
const stdin = args[0] === "login" ? fs.readFileSync(0, "utf8") : "";
st.calls.push({ args, stdin: stdin.length > 0, home: process.env.XDG_STATE_HOME, telemetry: process.env.SBX_NO_TELEMETRY });
const save = () => fs.writeFileSync(statePath, JSON.stringify(st));
const fail = (msg, code = 1) => { save(); process.stderr.write(msg + "\n"); process.exit(code); };
const cmd = args[0];
if (cmd === "version") { save(); console.log("sbx version v0.55.0"); process.exit(0); }
if (cmd === "login") {
  if (stdin.trim() === "bad") fail("Error: incorrect username or token");
  st.loggedIn = args[args.indexOf("--username") + 1]; save(); process.exit(0);
}
if (cmd === "logout") { st.loggedIn = null; save(); process.exit(0); }
if (cmd === "policy") { st.policy = args[2]; save(); process.exit(0); }
if (cmd === "ls") { save(); console.log(JSON.stringify(st.boxes.map((b) => ({ name: b.name, status: b.running ? "running" : "stopped" })))); process.exit(0); }
if (cmd === "create") {
  if (!st.loggedIn) fail("Error: not signed in");
  const name = args[args.indexOf("--name") + 1];
  const path = args[args.length - 1];
  if (st.boxes.some((b) => b.name === name)) fail("Error: sandbox exists");
  st.boxes.push({ name, path, running: true }); save(); process.exit(0);
}
if (cmd === "stop") { const b = st.boxes.find((x) => x.name === args[1]); if (b) b.running = false; save(); process.exit(0); }
if (cmd === "rm") { st.boxes = st.boxes.filter((x) => x.name !== args[args.length - 1]); save(); process.exit(0); }
if (cmd === "exec") {
  let i = 1; let cwd; const env = { ...process.env };
  while (args[i] && args[i].startsWith("-")) {
    if (args[i] === "-w") { cwd = args[i + 1]; i += 2; }
    else if (args[i] === "-e") { const [k, ...v] = args[i + 1].split("="); env[k] = v.join("="); i += 2; }
    else if (args[i] === "-u") { i += 2; }
    else i += 1;
  }
  const name = args[i]; const rest = args.slice(i + 1);
  const box = st.boxes.find((b) => b.name === name);
  if (!box) fail("Error: no such sandbox", 125);
  box.running = true; save();
  if (rest[0] === "uname") { console.log("6.12.0-sbx"); process.exit(0); }
  if (rest[0] === "ln") process.exit(0);
  const child = spawn(rest[0], rest.slice(1), { cwd: cwd && fs.existsSync(cwd) ? cwd : box.path, env, stdio: "inherit" });
  child.on("close", (c) => process.exit(c ?? 1));
  return;
}
fail("fake sbx: unknown command " + cmd);
`;

/** Write the fake CLI; returns its path. State lives in SBX_FAKE_STATE. */
export function writeFakeSbx(dir: string): string {
  const bin = join(dir, "sbx");
  writeFileSync(bin, SCRIPT);
  chmodSync(bin, 0o755);
  return bin;
}
