#!/usr/bin/env python3
"""Ported from Alfred (server/health.py) for the Spatial mode Vitals card.
Telemetry straight out of /proc on Linux, from the Mac's own tools on macOS, and from the
Win32 API on Windows (nxplat.py).
Nothing in this module writes anywhere."""
import os
import platform
import re
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path


HERMES = Path(os.environ.get("HERMES_HOME")
              or (Path(os.environ["LOCALAPPDATA"]) / "hermes" if os.name == "nt" and os.environ.get("LOCALAPPDATA")
                  else Path.home() / ".hermes"))   # HERMES_HOME first: a container keeps it at /opt/data
INTERVAL_S = 3

# Set by server.py: a callable returning [{"name", "home"}] for each crew member. Health must not
# import server (it runs as __main__), so the crew is handed in rather than looked up.
_agents = lambda: []


def configure(agents):
    global _agents
    _agents = agents
KEEP = 24
GB = 1024.0 ** 3

_samples = []
_lock = threading.Lock()
_started = time.time()
_prev_cpu = {}
_prev_net = None
_thread = None

SKIP_IF = ("veth", "docker", "br-", "virbr", "lo", "tun", "tap", "tailscale")


# ---- macOS ---------------------------------------------------------------------------------------
# A Mac has no /proc. Listing processes threw on the first sample, every sample failed, and the
# Health page fell back to its built-in demo figures: a dashboard reporting a machine that is not
# there. The same readings come from the Mac's own tools. Linux never reaches any of this.
IS_MAC = sys.platform == "darwin"
_ps_cache = {"at": 0.0, "rows": {}}
# Windows has neither /proc nor ps. nxplat answers in the Mac layer's shape where it can, so the
# process list, the agent attribution and the busiest-now table are one code path for both.
IS_WIN = os.name == "nt"
import nxplat  # noqa: E402


# Where these live on every Mac. Called by full path, because a launch agent's PATH is whatever its
# plist says, and without /usr/sbin sysctl, netstat and diskutil vanished: the Health page read
# 0 GB of memory, no disk and no network.
_MAC_TOOLS = {"sysctl": "/usr/sbin/sysctl", "diskutil": "/usr/sbin/diskutil", "netstat": "/usr/sbin/netstat",
              "mount": "/sbin/mount", "vm_stat": "/usr/bin/vm_stat", "sw_vers": "/usr/bin/sw_vers", "ps": "/bin/ps"}


def _runtime_home():
    return Path(os.environ.get("HERMES_RUNTIME_HOME") or HERMES)


def _run(args, timeout=5):
    tool = _MAC_TOOLS.get(args[0])
    if tool and os.path.exists(tool):
        args = [tool] + list(args[1:])
    try:
        return subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout).stdout
    except Exception:
        return ""


def _mac_ps():
    """One ps call serves every reading in a sample: pid -> uid, rss bytes, %cpu, state, command."""
    now = time.time()
    if now - _ps_cache["at"] < 1.5:
        return _ps_cache["rows"]
    rows = {}
    for line in _run(["ps", "-axww", "-o", "pid=,uid=,rss=,%cpu=,state=,command="]).splitlines():
        f = line.split(None, 5)
        if len(f) < 6 or not f[0].isdigit():
            continue
        try:
            rows[int(f[0])] = {"uid": int(f[1]), "rss": int(f[2]) * 1024,
                               "cpu": float(f[3].replace(",", ".")), "state": f[4][:1], "cmd": f[5]}
        except ValueError:
            continue
    _ps_cache.update(at=now, rows=rows)
    return rows


def _ps():
    return nxplat.win_ps() if IS_WIN else _mac_ps()


def _mac_sysctl(name):
    return _run(["sysctl", "-n", name]).strip()


def _mac_mem():
    total = float(_mac_sysctl("hw.memsize") or 0)
    pages, size = {}, 4096
    for line in _run(["vm_stat"]).splitlines():
        m = re.search(r"page size of (\d+) bytes", line)
        if m:
            size = int(m.group(1))
            continue
        k, _, v = line.partition(":")
        v = v.strip().rstrip(".")
        if v.isdigit():
            pages[k.strip()] = int(v)
    # what Activity Monitor calls used: app memory (active + inactive anonymous), wired, compressed
    used = (pages.get("Anonymous pages", pages.get("Pages active", 0))
            + pages.get("Pages wired down", 0)
            + pages.get("Pages occupied by compressor", 0)) * size
    cache = pages.get("File-backed pages", 0) * size
    used = min(used, total) if total else used
    avail = max(0.0, total - used)
    return {"total_gb": round(total / GB, 2), "used_gb": round(used / GB, 2),
            "available_gb": round(avail / GB, 2), "cache_gb": round(cache / GB, 2),
            "agent_gb": round(_agent_bytes() / GB, 2),
            "pct": round(100.0 * used / total, 1) if total else None}


def _mac_net():
    global _prev_net
    rx = tx = 0
    seen = set()
    for line in _run(["netstat", "-ibn"]).splitlines()[1:]:
        f = line.split()
        # one row per interface carries the byte counters: the <Link#n> one
        if len(f) < 10 or not f[2].startswith("<Link"):
            continue
        name = f[0].rstrip("*")
        if name in seen or name.startswith(("lo", "utun", "awdl", "llw", "bridge", "ap", "gif", "stf", "anpi")):
            continue
        seen.add(name)
        try:
            rx += int(f[6]); tx += int(f[9])
        except (ValueError, IndexError):
            continue
    now = time.time()
    mb_s = 0.0
    if _prev_net:
        dt = now - _prev_net[0]
        if dt > 0:
            mb_s = round(((rx - _prev_net[1]) + (tx - _prev_net[2])) / dt / 1048576.0, 3)
    _prev_net = (now, rx, tx)
    return {"mb_s": max(0.0, mb_s), "rx_bytes": rx, "tx_bytes": tx}


def _mac_mounts():
    """The volumes a person thinks of as their disks. The sealed system volume at / is read only
    and always nearly full by design, so the Data volume stands in for it as "/"."""
    out = []
    for line in _run(["mount"]).splitlines():
        m = re.match(r"(\S+) on (.+?) \(([^)]*)\)", line)
        if not m:
            continue
        dev, mount, opts = m.group(1), m.group(2), [o.strip() for o in m.group(3).split(",")]
        if not dev.startswith("/dev/") or "read-only" in opts or "local" not in opts:
            continue
        # APFS helper volumes (VM, Preboot, Update, xarts...) are not anything a person manages
        if mount.startswith("/System/Volumes/") and mount != "/System/Volumes/Data":
            continue
        try:
            st = os.statvfs(mount)
        except OSError:
            continue
        total = st.f_blocks * st.f_frsize
        free = st.f_bavail * st.f_frsize
        if not total:
            continue
        out.append({"mount": "/" if mount == "/System/Volumes/Data" else mount, "name": dev,
                    "what": opts[0] if opts else "apfs", "kind": _mac_disk_kind(),
                    "total_gb": round(total / GB, 2), "used_gb": round((total - free) / GB, 2),
                    "free_gb": round(free / GB, 2), "pct": round(100.0 * (total - free) / total, 1)})
    return out


_mac_kind = {}


def _mac_disk_kind():
    if "k" not in _mac_kind:
        info = _run(["diskutil", "info", "/"], timeout=8)
        _mac_kind["k"] = ("ssd" if "Solid State:               Yes" in info or "Solid State: Yes" in info
                          else "hdd" if "Solid State:" in info else "unknown")
    return _mac_kind["k"]


def _mac_uptime():
    m = re.search(r"sec = (\d+)", _mac_sysctl("kern.boottime"))
    return max(0.0, time.time() - int(m.group(1))) if m else 0.0


def _mac_etime(pid):
    """Seconds since a process started, from ps's [[dd-]hh:]mm:ss."""
    t = _run(["ps", "-o", "etime=", "-p", str(pid)]).strip()
    if not t:
        return None
    days, _, rest = t.rpartition("-")
    parts = [int(x) for x in rest.split(":")]
    while len(parts) < 3:
        parts.insert(0, 0)
    return (int(days) if days else 0) * 86400 + parts[0] * 3600 + parts[1] * 60 + parts[2]


def _mac_pretty_os():
    name = _run(["sw_vers", "-productName"]).strip() or "macOS"
    ver = _run(["sw_vers", "-productVersion"]).strip()
    return ("%s %s" % (name, ver)).strip()


def _read(path, default=""):
    try:
        return open(path).read()
    except Exception:
        return default


def _cpu():
    global _prev_cpu
    if IS_WIN:
        return {"pct": nxplat.win_cpu(), "cores": []}
    if IS_MAC:
        # ps reports each process's recent share of one core; their sum over the cores is the load
        rows = _mac_ps().values()
        return {"pct": round(min(100.0, sum(r["cpu"] for r in rows) / max(1, os.cpu_count() or 1)), 1),
                "cores": []}
    out = {"pct": None, "cores": []}
    cur = {}
    for line in _read("/proc/stat").splitlines():
        if not line.startswith("cpu"):
            break
        parts = line.split()
        key = parts[0]
        vals = [int(x) for x in parts[1:]]
        cur[key] = (sum(vals), vals[3] + (vals[4] if len(vals) > 4 else 0))
    pcts = {}
    for key, (total, idle) in cur.items():
        prev = _prev_cpu.get(key)
        if prev:
            dt, di = total - prev[0], idle - prev[1]
            pcts[key] = round(100.0 * (dt - di) / dt, 1) if dt > 0 else 0.0
    _prev_cpu = cur
    # CPU percent needs two samples: the first reading after start has no
    # delta, so answer null rather than a zero that looks like an idle box.
    out["pct"] = pcts.get("cpu")
    cores = sorted(k for k in pcts if k != "cpu")
    out["cores"] = [pcts[k] for k in cores]
    return out


def _mem():
    if IS_WIN:
        m = nxplat.win_mem()
        if not m:
            return {"total_gb": None, "used_gb": None, "available_gb": None, "cache_gb": None, "agent_gb": None, "pct": None}
        used = m["total"] - m["available"]
        return {"total_gb": round(m["total"] / GB, 2), "used_gb": round(used / GB, 2),
                "available_gb": round(m["available"] / GB, 2), "cache_gb": None,
                "swap_total_gb": round(m["swap_total"] / GB, 2),
                "swap_used_gb": round((m["swap_total"] - m["swap_free"]) / GB, 2),
                "agent_gb": round(_agent_bytes() / GB, 2),
                "pct": round(100.0 * used / m["total"], 1) if m["total"] else None}
    if IS_MAC:
        return _mac_mem()
    m = {}
    for line in _read("/proc/meminfo").splitlines():
        k, _, v = line.partition(":")
        m[k.strip()] = float(v.split()[0]) * 1024 if v.split() else 0.0
    total = m.get("MemTotal", 0.0)
    avail = m.get("MemAvailable", 0.0)
    cache = m.get("Cached", 0.0) + m.get("Buffers", 0.0)
    used = total - avail
    return {"total_gb": round(total / GB, 2), "used_gb": round(used / GB, 2),
            "available_gb": round(avail / GB, 2), "cache_gb": round(cache / GB, 2),
            "agent_gb": round(_agent_bytes() / GB, 2),
            "pct": round(100.0 * used / total, 1) if total else None}


def _agent_bytes():
    total = 0
    for pid, cmd in _procs():
        if _agent_for(cmd, _environ(pid), pid):
            total += _rss(pid)
    return total


def _rss(pid):
    if IS_MAC or IS_WIN:
        return _ps().get(int(pid), {}).get("rss", 0)
    try:
        with open("/proc/%d/statm" % pid) as fh:
            return int(fh.read().split()[1]) * os.sysconf("SC_PAGE_SIZE")
    except Exception:
        return 0


def _procs():
    if IS_MAC or IS_WIN:
        return [(pid, r["cmd"]) for pid, r in _ps().items()]
    out = []
    for name in os.listdir("/proc"):
        if not name.isdigit():
            continue
        cmd = _read("/proc/%s/cmdline" % name).replace("\x00", " ").strip()
        if cmd:
            out.append((int(name), cmd))
    return out


def _environ(pid):
    """A process's environment, or "" when it is not ours to read. Only HERMES_HOME is looked
    for, and only to tell a gateway's profile and to leave other people's Hermes alone."""
    if IS_WIN:
        return ""                     # another process's environment is not readable on Windows
    if IS_MAC:
        # ps -E appends the environment to the command line, for our own processes only
        if "hermes" not in _mac_ps().get(int(pid), {}).get("cmd", ""):
            return ""
        return _run(["ps", "-E", "-ww", "-o", "command=", "-p", str(pid)])
    try:
        with open("/proc/%s/environ" % pid, "rb") as fh:
            raw = fh.read(65536).decode("utf-8", "replace")
        return raw.replace("\x00", " ")
    except OSError:
        return ""


def _zone_name():
    """The IANA zone the machine runs on (Europe/Berlin), not the abbreviation in force (CET),
    which the page would otherwise feed to Intl as a zone id and get the wrong season."""
    if IS_WIN:
        return nxplat.win_zone() or os.environ.get("TZ") or time.tzname[0]
    for src in ("/etc/timezone",):
        try:
            v = open(src).read().strip()
            if v:
                return v
        except OSError:
            pass
    try:
        target = os.readlink("/etc/localtime")
        if "zoneinfo/" in target:
            return target.split("zoneinfo/", 1)[1]
    except OSError:
        pass
    return os.environ.get("TZ") or time.tzname[time.daylight and time.localtime().tm_isdst > 0]


def _uid(pid):
    if IS_WIN:
        return None
    if IS_MAC:
        return _mac_ps().get(int(pid), {}).get("uid")
    try:
        for line in open("/proc/%s/status" % pid):
            if line.startswith("Uid:"):
                return int(line.split()[1])
    except (OSError, ValueError, IndexError):
        pass
    return None


def _agent_for(cmd, environ="", pid=None):
    """Which agent a process belongs to. A chat worker carries -p <name> on its own command
    line and no -p means the default profile; a gateway carries no -p at all, so its profile
    comes from HERMES_HOME in its environment. The profile PATH is never on a worker's command
    line, so matching on it attributed nothing, for ever, and the agent column stayed blank.
    "Mentions hermes" is not enough either: it labelled a bash shell and another user's
    container as ours."""
    if "hermes" not in cmd:
        return None
    # another user's Hermes on the same box: its environment is not ours to read, and its
    # command line looks exactly like ours; the owner of the process settles it
    if pid is not None:
        uid = _uid(pid)
        if uid is not None and hasattr(os, "getuid") and uid != os.getuid():
            return None
    home = str(HERMES)
    runtime_home = str(_runtime_home())
    if environ and ("HERMES_HOME=" + runtime_home) in environ and " gateway" in cmd:
        return "default"
    if environ and "HERMES_HOME=" in environ and home not in environ and runtime_home not in environ:
        return None                      # somebody else's Hermes on the same box
    m = re.search(r"(?:^|\s)(?:-p|--profile)\s+([A-Za-z0-9_-]+)", cmd)
    if m:
        return m.group(1)
    if " chat" in cmd or " gateway" in cmd or "hermes_cli" in cmd:
        return "default"
    return None


def _net():
    global _prev_net
    if IS_MAC:
        return _mac_net()
    rx = tx = 0
    if IS_WIN:
        got = nxplat.win_net_bytes()
        if got is None:
            return {"mb_s": None, "rx_bytes": None, "tx_bytes": None}
        rx, tx = got
    for line in ([] if IS_WIN else _read("/proc/net/dev").splitlines()[2:]):
        iface, _, rest = line.partition(":")
        iface = iface.strip()
        # Docker bridges and veth pairs double count traffic that already
        # crossed a real interface.
        if any(iface.startswith(p) for p in SKIP_IF):
            continue
        f = rest.split()
        if len(f) >= 9:
            rx += int(f[0])
            tx += int(f[8])
    now = time.time()
    mb_s = 0.0
    if _prev_net:
        dt = now - _prev_net[0]
        if dt > 0:
            mb_s = round(((rx - _prev_net[1]) + (tx - _prev_net[2])) / dt / 1048576.0, 3)
    _prev_net = (now, rx, tx)
    return {"mb_s": max(0.0, mb_s), "rx_bytes": rx, "tx_bytes": tx}


RO_TYPES = ("squashfs", "iso9660", "ramfs", "devtmpfs", "overlay", "tmpfs")


def _mounts():
    if IS_WIN:
        return [{"mount": d["mount"], "name": d["mount"], "what": "NTFS", "kind": "unknown",
                 "total_gb": round(d["total"] / GB, 2), "used_gb": round((d["total"] - d["free"]) / GB, 2),
                 "free_gb": round(d["free"] / GB, 2), "pct": round(100.0 * (d["total"] - d["free"]) / d["total"], 1)}
                for d in nxplat.win_disks()]
    if IS_MAC:
        return _mac_mounts()
    out = []
    seen = set()
    _seen_devs = set()
    for line in _read("/proc/self/mounts").splitlines():
        parts = line.split()
        if len(parts) < 4:
            continue
        dev, mount, fstype, opts = parts[0], parts[1], parts[2], parts[3]
        # A normal Ubuntu box mounts several squashfs snap images that are all
        # legitimately 100% full. Shouting about them is worse than no panel.
        # "ro" as a whole option only: "errors=remount-ro" on the root disk is not read only,
        # and matching it hid the 193 GB system disk behind a 0.9 GB /boot
        if fstype in RO_TYPES or "ro" in opts.split(","):
            continue
        # PrivateTmp bind-mounts the root disk again at /tmp and /var/tmp: one device, one line
        if dev in _seen_devs:
            continue
        _seen_devs.add(dev)
        if not dev.startswith("/dev/") or mount in seen:
            continue
        try:
            st = os.statvfs(mount)
        except OSError:
            continue
        total = st.f_blocks * st.f_frsize
        free = st.f_bavail * st.f_frsize
        if total == 0:
            continue
        seen.add(mount)
        out.append({"mount": mount, "name": dev, "what": fstype,
                    "kind": _disk_kind(dev),
                    "total_gb": round(total / GB, 2),
                    "used_gb": round((total - free) / GB, 2),
                    "free_gb": round(free / GB, 2),
                    "pct": round(100.0 * (total - free) / total, 1)})
    return out


def _disk_kind(dev):
    """A plain partition has no rotational flag of its own and no slaves, so
    strip the digits to find its parent. Answer unknown rather than guess."""
    try:
        base = os.path.basename(os.path.realpath(dev))
        slaves = "/sys/class/block/%s/slaves" % base
        if os.path.isdir(slaves):
            kids = os.listdir(slaves)
            if kids:
                base = kids[0]
        parent = re.sub(r"p?\d+$", "", base)
        for cand in (base, parent):
            p = "/sys/block/%s/queue/rotational" % cand
            if os.path.exists(p):
                return "hdd" if _read(p).strip() == "1" else "ssd"
    except Exception:
        pass
    return "unknown"


def _connections():
    if IS_WIN:
        return nxplat.win_connections()
    if IS_MAC:
        return sum(1 for l in _run(["netstat", "-an", "-p", "tcp"]).splitlines() if "ESTABLISHED" in l)
    n = 0
    for f in ("/proc/net/tcp", "/proc/net/tcp6"):
        for line in _read(f).splitlines()[1:]:
            parts = line.split()
            if len(parts) > 3 and parts[3] == "01":       # ESTABLISHED
                n += 1
    return n


def _top(limit=6):
    if IS_MAC or IS_WIN:
        rows = [{"pid": pid, "name": r.get("name") or (r["cmd"].split() or ["?"])[0].replace("\\", "/").split("/")[-1],
                 "what": r["cmd"][:120],
                 "cpu": round(min(100.0, r["cpu"] / max(1, os.cpu_count() or 1)), 1), "state": r["state"],
                 "threads": r.get("threads", 0), "mem_gb": round(r["rss"] / GB, 3), "agent": _agent_for(r["cmd"], _environ(pid), pid)}
                for pid, r in _ps().items()]
        rows.sort(key=lambda r: r["cpu"], reverse=True)
        top = rows[:limit]
        seen = {r["pid"] for r in top}
        return top + [r for r in rows if r.get("agent") and r["pid"] not in seen][:12]
    rows = []
    for pid, cmd in _procs():
        try:
            stat = _read("/proc/%d/stat" % pid).rsplit(") ", 1)
            fields = stat[1].split() if len(stat) > 1 else []
            ticks = int(fields[11]) + int(fields[12]) if len(fields) > 12 else 0
            state = fields[0] if fields else "?"
            threads = int(fields[17]) if len(fields) > 17 else 0
        except Exception:
            continue
        rows.append({"pid": pid, "name": (cmd.split() or ["?"])[0].split("/")[-1],
                     "what": cmd[:120], "_ticks": ticks, "state": state,
                     "threads": threads, "mem_gb": round(_rss(pid) / GB, 3),
                     "agent": _agent_for(cmd, _environ(pid), pid)})
    hz = os.sysconf("SC_CLK_TCK")
    # busiest NOW, not busiest since boot: lifetime ticks over 49 days of uptime ranked dbus
    # above the dashboard's own server. Sample twice, a third of a second apart.
    time.sleep(0.35)
    ncpu = max(1, os.cpu_count() or 1)
    for r in rows:
        try:
            stat2 = _read("/proc/%d/stat" % r["pid"]).rsplit(") ", 1)
            f2 = stat2[1].split() if len(stat2) > 1 else []
            now_ticks = int(f2[11]) + int(f2[12]) if len(f2) > 12 else r["_ticks"]
        except Exception:
            now_ticks = r["_ticks"]
        r["cpu"] = round(min(100.0, 100.0 * ((now_ticks - r.pop("_ticks")) / hz) / 0.35 / ncpu), 1)
    rows.sort(key=lambda r: r["cpu"], reverse=True)
    # the busiest few, plus every process that IS an agent: the page's "Agents only" filter drew
    # a blank panel whenever the crew was not among the six busiest
    top = rows[:limit]
    seen = {r["pid"] for r in top}
    top += [r for r in rows if r.get("agent") and r["pid"] not in seen][:12]
    return top


def _gateway():
    import json
    info = {"running": False, "uptime_s": None, "pid": None}
    try:
        d = json.loads((_runtime_home() / "gateway.pid").read_text(encoding="utf-8", errors="replace"))
        info["pid"] = d.get("pid")
    except Exception:
        pass
    if not info["pid"]:
        # newer Hermes leaves gateway.pid empty and keeps the pid in gateway_state.json (roster.py reads both)
        try:
            info["pid"] = json.loads((_runtime_home() / "gateway_state.json").read_text(encoding="utf-8", errors="replace")).get("pid")
        except Exception:
            pass
    if info["pid"]:
        try:
            if not nxplat.pid_alive(info["pid"]):
                raise OSError("not running")
            info["running"] = True
            if IS_WIN:
                started = nxplat.process_started(int(info["pid"]))
                info["uptime_s"] = round(time.time() - started, 1) if started else None
            elif IS_MAC:
                info["uptime_s"] = _mac_etime(int(info["pid"]))
            else:
                started = os.stat("/proc/%d" % int(info["pid"])).st_ctime
                info["uptime_s"] = round(time.time() - started, 1)
        except Exception:
            info["running"] = False
    return info


def _host():
    up = nxplat.win_uptime() if IS_WIN else _mac_uptime() if IS_MAC else float(_read("/proc/uptime", "0 0").split()[0])
    try:
        load = os.getloadavg()
    except Exception:
        load = (0.0, 0.0, 0.0)          # Windows has no load average
    disks = _mounts()
    root = next((d for d in disks if d["mount"] in ("/", "C:")), None)
    return {"hostname": socket.gethostname(),
            "os": " ".join(platform.linux_distribution()) if hasattr(platform, "linux_distribution")
                  else _pretty_os(),
            "arch": platform.machine(), "kernel": platform.release(),
            "timezone": _zone_name(), "cores": os.cpu_count(),
            "disk_kind": root["kind"] if root else "unknown",
            "uptime_s": round(up, 1), "uptime": _human(up),
            "load": [round(x, 2) for x in load]}


def _pretty_os():
    if IS_WIN:
        return nxplat.win_os()
    if IS_MAC:
        return _mac_pretty_os()
    for line in _read("/etc/os-release").splitlines():
        if line.startswith("PRETTY_NAME="):
            return line.split("=", 1)[1].strip().strip('"')
    return platform.system()


def _human(sec):
    d, r = divmod(int(sec), 86400)
    h, r = divmod(r, 3600)
    m = r // 60
    if d:
        return "%dd %dh" % (d, h)
    if h:
        return "%dh %dm" % (h, m)
    return "%dm" % m


def _diagnostics(host, mem, disks, gw):
    items = []

    def check(name, ok, detail):
        items.append({"name": name, "ok": bool(ok), "detail": detail})

    for d in disks:
        check("Disk %s" % d["mount"], d["pct"] < 90,
              "%s is %.1f%% full, %.1f GB free." % (d["mount"], d["pct"], d["free_gb"]))
    check("Memory", (mem["pct"] or 0) < 90,
          "%.1f%% of %.1f GB in use, %.1f GB available."
          % (mem["pct"] or 0, mem["total_gb"], mem["available_gb"]))
    cores = host["cores"] or 1
    if not IS_WIN:                    # Windows keeps no load average; a constant 0.00 would be a made-up figure
        check("Load", host["load"][0] < cores,
              "One minute load is %.2f on %d cores." % (host["load"][0], cores))
    check("Hermes gateway", gw["running"],
          "The gateway is running." if gw["running"]
          else "The gateway is not running, so scheduled jobs will not fire.")
    for a in _agents():
        readable = (Path(a["home"]) / "SOUL.md").exists()
        check("Agent %s" % a["name"], readable,
              "%s's files read cleanly." % a["name"] if readable
              else "%s's files could not be read." % a["name"])
    try:
        age = time.time() - float((_runtime_home() / "cron" / "ticker_heartbeat").read_text(encoding="utf-8", errors="replace").split()[0])
        check("Cron ticker", age < 300, "The ticker last beat %d seconds ago." % age)
    except Exception:
        check("Cron ticker", False, "The cron ticker has never written a heartbeat.")
    bad = [i for i in items if not i["ok"]]
    status = "ok" if not bad else ("strain" if len(bad) == 1 else "needs a look")
    return {"items": items, "checks": len(items), "passed": len(items) - len(bad),
            "warnings": [i["detail"] for i in bad], "status": status}


def sample():
    cpu = _cpu()
    mem = _mem()
    net = _net()
    disks = _mounts()
    host = _host()
    gw = _gateway()
    root = next((d for d in disks if d["mount"] in ("/", "C:")), disks[0] if disks else
                {"mount": "/", "kind": "unknown", "total_gb": 0, "used_gb": 0,
                 "free_gb": 0, "pct": 0})
    return {"sampled_at": time.time(), "interval_s": INTERVAL_S,
            "host": host, "cpu": cpu, "memory": mem,
            "disk": {k: root[k] for k in ("mount", "kind", "total_gb", "used_gb",
                                          "free_gb", "pct")},
            "network": {"mb_s": net["mb_s"]},
            "processes": {"count": len(_procs()), "top": _top()},
            "volumes": [{"mount": d["mount"], "name": d["name"], "what": d["what"],
                         "total_gb": d["total_gb"], "used_gb": d["used_gb"],
                         "pct": d["pct"]} for d in disks],
            "connections": _connections(),
            "gateway": gw,
            "diagnostics": _diagnostics(host, mem, disks, gw)}


def _loop():
    while True:
        try:
            s = sample()
            with _lock:
                _samples.append(s)
                del _samples[:-KEEP]
        except Exception:
            pass
        time.sleep(INTERVAL_S)


def current():
    with _lock:
        if not _samples:
            latest = sample()
            _samples.append(latest)
        latest = dict(_samples[-1])
        hist = list(_samples)
    latest["age_s"] = round(time.time() - latest["sampled_at"], 1)
    latest["history"] = {
        "cpu": [s["cpu"]["pct"] for s in hist],
        "ram": [s["memory"]["pct"] for s in hist],
        "disk": [s["disk"]["pct"] for s in hist],
        "network": [s["network"]["mb_s"] for s in hist],
    }
    latest["server"] = {"uptime_s": round(time.time() - _started, 1)}
    return latest


def start():
    """Begin sampling once; /api/health reads the latest sample."""
    global _thread
    if _thread is None:
        _thread = threading.Thread(target=_loop, daemon=True)
        _thread.start()
