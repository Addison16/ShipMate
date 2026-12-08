# VM sandboxes

By default each Shipyard project's sandbox is a normal container: quick to start, but it
shares the server's Linux kernel. If you want a stronger wall around the code your agents run,
Shipmate can start each sandbox in its own small virtual machine instead, with its own kernel.

Pick it under **Settings → Shipyard sandbox → Isolation**. The choices are the runtimes your
Docker host has installed. **Test** starts a throwaway sandbox and tells you whether it really
got its own kernel.

## How it works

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

## What about Docker Sandboxes (`sbx`)?

Docker's newer [Docker Sandboxes](https://docs.docker.com/ai/sandboxes/) also give each
sandbox its own microVM, but they don't fit Shipmate on Unraid today:

- On Linux, Docker [supports only Ubuntu 24.04 or later](https://docs.docker.com/ai/sandboxes/install/)
  with KVM. Unraid is not Ubuntu.
- `sbx` is built to run coding agents from its own CLI and needs a Docker account sign-in
  (a personal access token for servers, per the [CI guide](https://docs.docker.com/ai/sandboxes/workflows/automation/)).
  It has no documented API for another app to drive local sandboxes.
- Its helper programs need a newer system library (glibc 2.39) than Shipmate's image has.

[Docker VMM](https://www.docker.com/blog/announcing-docker-vmm-ga/) is the VM under Docker
Desktop, not a per-container VM, and Docker Desktop isn't used on Unraid. If Docker brings
Sandboxes to more Linux systems, Shipmate can add it as another choice here.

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
