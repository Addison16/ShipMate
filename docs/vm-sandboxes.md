# VM sandboxes

By default each Shipyard project's sandbox is a normal container: quick to start, but it
shares the server's Linux kernel. If you want a stronger wall around the code your agents run,
Shipmate can start each sandbox in its own small virtual machine instead, with its own kernel.

Pick it under **Settings → Shipyard sandbox → Isolation**. There are two ways:

- **A VM runtime on your Docker host**, such as [Kata Containers](#installing-kata-containers).
  Any runtime your Docker host has installed shows up as a choice.
- **[Docker Sandboxes](#docker-sandboxes-sbx-experimental)** (`sbx`), Docker's own microVMs.
  Experimental: Docker supports it on Ubuntu only.

**Test** starts a throwaway sandbox and tells you whether it really got its own kernel.

## How VM runtimes work

Shipmate keeps talking to Docker through the same socket. It only asks Docker to start the
sandbox with another [container runtime](https://docs.docker.com/engine/daemon/alternative-runtimes/),
such as [Kata Containers](https://katacontainers.io/), which wraps each container in a
lightweight VM. Nothing else about projects changes: the workspace is still mounted at
`/workspace`, and commands still need the same approvals.

- **Fallback.** With **If the VM can't start, use a normal container** ticked (the default), a
  sandbox whose VM fails to start runs as a normal container instead. Settings and the Health
  page then say which project fell back and why. Untick it to make that an error instead.
- **Changing the setting** rebuilds each project's sandbox the next time it runs a command.
  Files in the workspace stay; anything installed inside the old sandbox is gone.
- **`SHIPMATE_SANDBOX_RUNTIME`** sets the runtime from the environment (for example `kata`).
  A choice saved in Settings wins over it.

## Docker Sandboxes (`sbx`): experimental

[Docker Sandboxes](https://docs.docker.com/ai/sandboxes/) are Docker's own microVMs: each
sandbox gets its own kernel and its own private Docker daemon
([why microVMs](https://www.docker.com/blog/why-microvms-the-architecture-behind-docker-sandboxes/)).
Shipmate can run each project's sandbox on one: pick **Docker Sandboxes (microVM)** under
**Isolation**.

> **Not supported by Docker on Unraid (yet).** Docker supports `sbx` on Linux only on
> [Ubuntu 24.04 or later](https://docs.docker.com/ai/sandboxes/install/). Shipmate runs it inside
> its own container (Debian 13), which Docker doesn't test. Treat it as an experiment until
> Docker supports more systems. Keep **If the VM can't start, use a normal container** ticked,
> so the Docker-socket sandbox takes over whenever it fails.

What it needs:

1. **Virtualization on the server.** On Unraid, VMs must work (Settings → VM Manager), so that
   `/dev/kvm` exists. A server that is itself a VM needs nested virtualization.
2. **`/dev/kvm` passed into Shipmate.** Add `--device /dev/kvm` to the container. On Unraid:
   edit the Shipmate container, turn on **Advanced View**, and add it to **Extra Parameters**
   (keep `--restart=unless-stopped`). Keep the Docker socket mounted too: it is the fallback.
3. **The `sbx` tool.** It isn't in the image (it's about 350 MB). Install it once; it lives in
   `/data/sbx`, so updates keep it:

   ```sh
   docker exec -it shipmate install-sbx
   ```

   It downloads the `docker-sbx` package from Docker's own apt repository and checks it against
   Docker's checksum. Run it again to update.
4. **A Docker account.** `sbx` won't run without one (a free account works). Make a personal
   access token in any web browser, on any computer or phone:
   1. Sign in at [app.docker.com](https://app.docker.com/) (verify your email first if asked).
   2. Select your picture (top right) → **Account settings** → **Personal access tokens**.
   3. **Generate new token**. Name it "Shipmate", keep the read-only default, and tick
      Sandboxes access if it's offered.
   4. Copy the token (it starts with `dckr_pat_`). Docker shows it only once.

   Then enter your Docker ID and the token under **Isolation** and press **Save**. Shipmate
   signs in straight away and stores the token encrypted. Sources: Docker's
   [Personal access tokens](https://docs.docker.com/security/access-tokens/personal-access-tokens/)
   and [`sbx login`](https://docs.docker.com/reference/cli/sbx/login/) docs.
5. Press **Test**. It starts a throwaway microVM and checks that it reports its own kernel.

How it behaves:

- Each project gets a sandbox named `shipmate-<project>`. Its folder is mounted at the same
  path as in Shipmate, and `/workspace` points to it.
- **Internet from sandboxes** is Docker's network policy: "Common sites only" is Docker's
  Balanced preset (package managers, code hosts, AI services), or "Allow everything".
- Docker's usage data (telemetry) is turned off.
- The first command in a project starts its microVM, which can take a few minutes while the
  image downloads.
- If anything fails (no KVM, not signed in, `sbx` errors), the command runs in a normal
  container and Settings and Health say why, unless you untick the fallback.
- Run `sbx` yourself with `docker exec -it shipmate sbx ls`, for example. It uses the same
  folders as Shipmate.

Not tried yet: a real Unraid server. If it doesn't work there, the reason will be in
**Settings → Shipyard sandbox → Isolation** and on the Health page. `docker exec -it shipmate sbx
diagnose` prints Docker's own checks.

[Docker VMM](https://www.docker.com/blog/announcing-docker-vmm-ga/) is a different thing: the
single VM under Docker Desktop, which Unraid doesn't use.

## Installing Kata Containers

You need a machine that can run VMs: hardware virtualization (Intel VT-x or AMD-V) turned on
and `/dev/kvm` present. On Unraid, if **VMs** work, you have it.

These steps follow Kata's own
[Docker guide](https://github.com/kata-containers/kata-containers/blob/main/docs/how-to/how-to-use-kata-with-docker.md)
(Docker 26 or later needs Kata 3.29.0 or later). **They have not been tried on Unraid yet.**

1. From the [Kata releases page](https://github.com/kata-containers/kata-containers/releases),
   download `kata-go-static-<version>-amd64.tar.zst` and unpack it so its files land in
   `/opt/kata`:

   ```sh
   tar --zstd -xvf kata-go-static-<version>-amd64.tar.zst
   mv opt/kata /opt/
   ```

2. Add a `kata` runtime to `/etc/docker/daemon.json` (merge it with anything already there):

   ```json
   {
     "runtimes": {
       "kata": { "runtimeType": "/opt/kata/bin/containerd-shim-kata-v2" }
     }
   }
   ```

3. Restart Docker. Check it works: `docker run --rm --runtime kata alpine uname -r` should print
   a different kernel version than `uname -r` on the host.

4. In Shipmate, open **Settings → Shipyard sandbox → Isolation**, pick
   **Small VM per sandbox (Kata Containers)**, press **Test**, then **Save**.

**On Unraid** the system folders (`/opt`, `/etc/docker`) are rebuilt from the USB stick at every
boot. Keep the tarball and a copy of `daemon.json` on the flash drive (for example under
`/boot/config/kata/`) and redo steps 1 and 2 at boot from `/boot/config/go` or a User Scripts
"At Startup of Array" script, before Docker starts. With fallback ticked, Shipmate keeps
working with normal containers on any boot where this didn't happen, and Health tells you.

## gVisor

[gVisor](https://gvisor.dev/docs/user_guide/install/) (`runsc`) is another choice. It is not a
VM: it gives each sandbox its own kernel written in Go, running as an ordinary program. It needs
no KVM, but some programs run slower or not at all under it. Once Docker lists `runsc`, it shows
up in the same Isolation list.
