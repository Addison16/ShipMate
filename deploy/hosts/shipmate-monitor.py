"""Optional, locally configured probes for a paired Shipmate host. Python 3.9+."""
import argparse
import concurrent.futures
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def fetch(url, payload=None, token=None, read=False):
    parsed = urlsplit(url)
    if (parsed.scheme not in ("http", "https") or not parsed.hostname or
            parsed.username is not None or parsed.query or parsed.fragment or
            any(c.isspace() or c == "\\" for c in url)):
        raise ValueError("Use a plain HTTP(S) URL without credentials, queries or fragments")
    if token and parsed.scheme != "https" and parsed.hostname != "127.0.0.1":
        raise ValueError("Use HTTPS for connector credentials")
    headers = {"Content-Type": "application/json"} if payload is not None else {}
    if token:
        headers["Authorization"] = "Bearer " + token
    request = Request(url, data=None if payload is None else json.dumps(
        payload, allow_nan=False).encode(), headers=headers)
    with build_opener(NoRedirect(), ProxyHandler({})).open(request, timeout=5) as response:
        return response.status, json.loads(response.read(4096)) if read else None


def deliver(batch, path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077:
        raise ValueError("Use a private connector.json")
    cfg = json.loads(path.read_text())
    if not re.fullmatch(r"[a-f0-9]{64}", cfg["token"]):
        raise ValueError("Invalid pairing")
    url = cfg["url"].rstrip("/")
    if urlsplit(url).path:
        raise ValueError("Expected the Shipmate origin")
    _, result = fetch(url + "/api/host-connector/metrics", batch, cfg["token"], True)
    if result.get("ok") is not True:
        raise ValueError("Upload unconfirmed")


def smart(data):
    values = {}
    if isinstance(data.get("smart_status", {}).get("passed"), bool):
        values["passed"] = data["smart_status"]["passed"]
    if "current" in data.get("temperature", {}):
        values["celsius"] = float(data["temperature"]["current"])
    for attr in data.get("ata_smart_attributes", {}).get("table", []):
        field = {197: "pending", 198: "uncorrectable"}.get(attr["id"])
        if field:
            values[field] = int(attr["raw"]["value"])
    if not values:
        raise ValueError("No usable SMART data")
    return values


def backup(spec, cache):
    path = Path(spec["path"])
    failure = spec.get("failure")
    if not path.is_file() or (failure and Path(failure).exists()):
        return dict(ok=False, verified=False, ageHours=0)
    info = path.stat()
    age = (time.time() - info.st_mtime) / 3600
    verified = False
    if "sha256" in spec:
        expected = Path(spec["sha256"]).read_text().split()[0].lower()
        if not re.fullmatch("[0-9a-f]{64}", expected):
            raise ValueError("Invalid digest")
        key = (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
        if cache.get("key") != key:
            digest = hashlib.sha256()
            with path.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1048576), b""):
                    digest.update(chunk)
            if path.stat().st_ctime_ns != info.st_ctime_ns:
                raise ValueError("File changed during check")
            cache.update(key=key, digest=digest.hexdigest())
        verified = cache["digest"] == expected
    ok = info.st_size > 0 and age >= 0 and ("sha256" not in spec or verified)
    return dict(ok=ok, verified=ok and verified, ageHours=round(max(0, age), 2))


def command(*args):
    return subprocess.run(args, timeout=10, env={"LC_ALL": "C", "PATH": os.defpath + ":/usr/sbin:/sbin"},
                          stdin=subprocess.DEVNULL, capture_output=True, text=True, check=False)


def counters(folder):
    return [int((folder / key).read_text()) for key in ("rx_bytes", "tx_bytes")]


def measure(spec, cache):
    kind = spec["kind"]
    if kind == "endpoint":
        expected = int(spec.get("status", 200))
        if not 200 <= expected < 600:
            raise ValueError("Bad status")
        start = time.monotonic()
        try:
            status, _ = fetch(spec["url"])
        except HTTPError as error:
            status = error.code
            error.close()
        except (URLError, OSError):
            status = 0
        return dict(ok=status == expected, status=status, ms=round(1000 * (time.monotonic() - start)))
    if kind == "volume":
        if not os.path.ismount(spec["path"]):
            raise ValueError("Mount unavailable")
        usage = shutil.disk_usage(spec["path"])
        return dict(totalGiB=usage.total / 2**30, freeGiB=usage.free / 2**30)
    if kind == "backup":
        return backup(spec, cache)
    if kind == "smart" and re.fullmatch(r"/dev/[\w./-]+", spec["device"]):
        args = ["smartctl", "-n", "standby", "-a", "-j"]
        if "type" in spec:
            args.extend(["-d", spec["type"]])
        return smart(json.loads(command(*args, spec["device"]).stdout))
    if kind == "temperature":
        return dict(celsius=float(Path(spec["path"]).read_text()) / 1000)
    if kind == "power":
        if "path" in spec:
            return dict(watts=float(Path(spec["path"]).read_text()))
        if re.fullmatch(r"[\w][\w.@:-]*", spec["ups"]):
            return dict(watts=float(command("upsc", spec["ups"], "ups.realpower").stdout))
    if kind == "ping" and re.fullmatch(r"[\w:][\w.:-]*", spec["host"]):
        result = command("ping", "-n", "-c", "4", "-w", "7", spec["host"])
        loss = float(re.search(r"([\d.]+)% packet loss", result.stdout).group(1))
        avg = 0 if loss == 100 else float(re.search(r"= [\d.]+/([\d.]+)/", result.stdout).group(1))
        return dict(ms=avg, loss=loss)
    if kind == "network" and re.fullmatch(r"[\w][\w.:-]*", spec["interface"]):
        folder = Path("/sys/class/net") / spec["interface"] / "statistics"
        if not cache:
            cache.update(at=time.monotonic(), counts=counters(folder))
            time.sleep(1)
        current, now = counters(folder), time.monotonic()
        delta = [round((a-b)*8/1e6/(now-cache["at"]), 3) for a, b in zip(current, cache["counts"])]
        cache.update(at=now, counts=current)
        if min(delta) >= 0:
            return dict(rxMbps=delta[0], txMbps=delta[1])
    raise ValueError("Check unavailable")


def collect(specs, cache):
    if not isinstance(specs, dict) or not 1 <= len(specs) <= 96 or not all(
            re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}", name) for name in specs):
        raise ValueError("Use 1–96 simple, unique labels")

    def probe(name):
        try:
            spec = specs[name]
            values = measure(spec, cache.setdefault(name, {}))
            for key, value in values.items():
                low, high = (-100, 300) if key == "celsius" else (0, 1e12)
                if not math.isfinite(value) or not low <= value <= high:
                    return None
            return dict(name=name, kind=spec["kind"], **values)
        except Exception:
            # Never report URLs, paths, token material, raw output or exception text.
            return None

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        results = dict(zip(specs, pool.map(probe, specs)))
    return dict(checks=[r for r in results.values() if r],
                unavailable=[k for k, r in results.items() if not r])


def heartbeat(origin, hook, missed, down):
    try:
        status, health = fetch(origin.rstrip("/") + "/healthz", read=True)
        good = status == 200 and health.get("ok") is True and bool(health.get("version"))
    except Exception:
        good = False
    missed = 0 if good else missed + 1
    if (down and good) or (not down and missed >= 3):
        message = "Shipmate heartbeat recovered." if good else "Shipmate unreachable for three checks. Check host, network and service."
        try:
            fetch(hook, {"content": message, "allowed_mentions": {"parse": []}})
            down = not good
        except Exception:
            print("Notification unconfirmed. Check watcher credentials and network.", file=sys.stderr)
    return missed, down


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=Path("monitor.json"))
    parser.add_argument("--connector", type=Path, default=Path("connector.json"))
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="show local measurements only")
    mode.add_argument("--once", action="store_true", help="upload one batch")
    mode.add_argument("--retire", action="store_true", help="stop expecting batches and discard capacity samples")
    mode.add_argument("--watch", metavar="ORIGIN", help="watch Shipmate from another device")
    args = parser.parse_args()
    if args.watch:
        hook = os.environ.pop("SHIPMATE_WATCH_WEBHOOK", "")
        if not re.fullmatch(r"https://discord\.com/api/webhooks/[0-9]+/[a-zA-Z0-9_-]+", hook):
            parser.error("Set SHIPMATE_WATCH_WEBHOOK to a Discord webhook")
        missed, down = 0, False
        while True:
            missed, down = heartbeat(args.watch, hook, missed, down)
            time.sleep(60)
    if args.retire:
        deliver({"retire": True}, args.connector)
        return
    specs = json.loads(args.config.read_text())
    cache = {}
    while True:
        batch = collect(specs, cache)
        if args.check:
            print(json.dumps(batch, indent=2))
            return
        try:
            deliver(batch, args.connector)
        except Exception:
            if args.once:
                raise
            print("Upload failed. Check permissions, pairing and URL.", file=sys.stderr)
        if args.once:
            return
        time.sleep(60)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Check monitor.json, pairing, permissions and connectivity. See docs/server-monitoring.md.")
