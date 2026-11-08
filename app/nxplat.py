#!/usr/bin/env python3
"""The few things the dashboard asks of the operating system that Windows answers differently.

Linux and macOS never import the Windows half of this file. Everything here reads; nothing writes.
Windows readings come from the Win32 API through ctypes (memory, CPU, disks, uptime, "is that
process alive") and, for the process list only, one PowerShell query that is cached, because
starting PowerShell costs about a second.
"""
import json
import os
import subprocess
import time

IS_WIN = os.name == "nt"
NO_WINDOW = 0x08000000          # CREATE_NO_WINDOW: a console program started from pythonw flashes a window otherwise


def pid_alive(pid):
    """Is this process running? NEVER os.kill(pid, 0) on Windows: signal 0 is CTRL_C_EVENT there,
    and the 'check' stops the very process it asks about (Hermes' gateway died this way)."""
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return False
    if pid <= 0:
        return False
    if not IS_WIN:
        try:
            os.kill(pid, 0)
            return True
        except PermissionError:
            return True
        except OSError:
            return False
    import ctypes
    k32 = ctypes.windll.kernel32
    h = k32.OpenProcess(0x1000, False, pid)            # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return False
    try:
        code = ctypes.c_ulong()
        return bool(k32.GetExitCodeProcess(h, ctypes.byref(code))) and code.value == 259   # STILL_ACTIVE
    finally:
        k32.CloseHandle(h)


def process_started(pid):
    """Epoch seconds a process started, or None."""
    if not IS_WIN:
        return None
    import ctypes
    k32 = ctypes.windll.kernel32
    h = k32.OpenProcess(0x1000, False, int(pid))
    if not h:
        return None
    try:
        ft = [ctypes.c_ulonglong() for _ in range(4)]
        if not k32.GetProcessTimes(h, *[ctypes.byref(x) for x in ft]):
            return None
        return ft[0].value / 1e7 - 11644473600.0     # FILETIME (100 ns since 1601) -> epoch
    finally:
        k32.CloseHandle(h)


def run(args, timeout=10):
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=timeout,
                              creationflags=NO_WINDOW if IS_WIN else 0,
                              encoding="utf-8", errors="replace").stdout
    except Exception:
        return ""


# ---- Windows only below ----------------------------------------------------------------------
def win_mem():
    import ctypes

    class MS(ctypes.Structure):
        _fields_ = [("len", ctypes.c_ulong), ("load", ctypes.c_ulong), ("total", ctypes.c_ulonglong),
                    ("avail", ctypes.c_ulonglong), ("pagetotal", ctypes.c_ulonglong), ("pageavail", ctypes.c_ulonglong),
                    ("vtotal", ctypes.c_ulonglong), ("vavail", ctypes.c_ulonglong), ("xavail", ctypes.c_ulonglong)]
    m = MS()
    m.len = ctypes.sizeof(MS)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)):
        return None
    return {"total": float(m.total), "available": float(m.avail),
            "swap_total": float(max(0, m.pagetotal - m.total)), "swap_free": float(max(0, m.pageavail - m.avail))}


_cpu_prev = None


def win_cpu():
    """Whole-machine CPU percent from GetSystemTimes, or None on the first call (no delta yet)."""
    global _cpu_prev
    import ctypes
    idle, kern, user = ctypes.c_ulonglong(), ctypes.c_ulonglong(), ctypes.c_ulonglong()
    if not ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(idle), ctypes.byref(kern), ctypes.byref(user)):
        return None
    cur = (idle.value, kern.value + user.value)          # kernel time INCLUDES idle time
    prev, _cpu_prev = _cpu_prev, cur
    if not prev:
        return None
    di, dt = cur[0] - prev[0], cur[1] - prev[1]
    return round(100.0 * (dt - di) / dt, 1) if dt > 0 else 0.0


def win_uptime():
    import ctypes
    f = ctypes.windll.kernel32.GetTickCount64
    f.restype = ctypes.c_ulonglong
    return f() / 1000.0


def win_disks():
    """Every fixed drive: C:, D:, ... with its size and free space."""
    import ctypes
    k32 = ctypes.windll.kernel32
    out = []
    mask = k32.GetLogicalDrives()
    for i in range(26):
        if not mask & (1 << i):
            continue
        root = "%s:\\" % chr(65 + i)
        if k32.GetDriveTypeW(root) != 3:                   # DRIVE_FIXED; skip CD, network, USB sticks
            continue
        free, total, _free_all = ctypes.c_ulonglong(), ctypes.c_ulonglong(), ctypes.c_ulonglong()
        if not k32.GetDiskFreeSpaceExW(root, ctypes.byref(free), ctypes.byref(total), ctypes.byref(_free_all)):
            continue
        if total.value:
            out.append({"mount": root[:2], "total": float(total.value), "free": float(free.value)})
    return out


_ps_cache = {"at": 0.0, "rows": {}}
_PS_QUERY = (
    "$ErrorActionPreference='SilentlyContinue';"
    "$perf=@{};Get-CimInstance Win32_PerfFormattedData_PerfProc_Process|ForEach-Object{$perf[[int]$_.IDProcess]=[int]$_.PercentProcessorTime};"
    "Get-CimInstance Win32_Process|ForEach-Object{[pscustomobject]@{p=[int]$_.ProcessId;n=$_.Name;c=$_.CommandLine;"
    "r=[int64]$_.WorkingSetSize;t=[int]$_.ThreadCount;u=$perf[[int]$_.ProcessId]}}|ConvertTo-Json -Compress")


def win_ps():
    """pid -> {cmd, cpu (percent of ONE core, like ps), rss bytes, state, threads}, the shape the
    Mac layer already uses, so the same code serves both. Cached for five seconds."""
    now = time.time()
    if now - _ps_cache["at"] < 5:
        return _ps_cache["rows"]
    raw = run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", _PS_QUERY], timeout=20)
    rows = {}
    try:
        data = json.loads(raw) if raw.strip() else []
        for r in data if isinstance(data, list) else [data]:
            pid = int(r.get("p") or 0)
            if pid <= 4:                                   # System Idle Process and System
                continue
            rows[pid] = {"cmd": (r.get("c") or r.get("n") or "?"), "name": r.get("n") or "?",
                         "cpu": float(r.get("u") or 0), "rss": int(r.get("r") or 0),
                         "state": "R", "threads": int(r.get("t") or 0), "uid": None}
    except (ValueError, TypeError, AttributeError):
        rows = _ps_cache["rows"]
    _ps_cache.update(at=now, rows=rows)
    return rows


def win_net_bytes():
    """(received, sent) bytes since boot, all interfaces, from `netstat -e`."""
    for line in run(["netstat", "-e"]).splitlines():
        f = line.split()
        if len(f) >= 3 and f[0].lower() == "bytes" and f[1].isdigit():
            return int(f[1]), int(f[2])
    return None


def win_connections():
    return sum(1 for l in run(["netstat", "-an", "-p", "TCP"]).splitlines() if "ESTABLISHED" in l)


def win_os():
    import platform
    rel, ver, _csd, _ptype = platform.win32_ver()
    try:
        build = int(ver.split(".")[-1])
    except (ValueError, IndexError):
        build = 0
    name = "Windows 11" if rel == "10" and build >= 22000 else "Windows %s" % rel
    ed = ""
    try:
        ed = platform.win32_edition() or ""
    except Exception:
        pass
    return ("%s %s (build %s)" % (name, ed, build)).replace("  ", " ").strip()


# Windows names its zones itself ("W. Europe Standard Time"); the page needs the IANA name the
# browser understands. The common ones, from the Unicode CLDR windowsZones table.
_WIN_ZONES = {
    "UTC": "UTC", "GMT Standard Time": "Europe/London", "Greenwich Standard Time": "Atlantic/Reykjavik",
    "W. Europe Standard Time": "Europe/Berlin", "Central Europe Standard Time": "Europe/Budapest",
    "Romance Standard Time": "Europe/Paris", "Central European Standard Time": "Europe/Warsaw",
    "E. Europe Standard Time": "Europe/Chisinau", "FLE Standard Time": "Europe/Kiev", "GTB Standard Time": "Europe/Bucharest",
    "Russian Standard Time": "Europe/Moscow", "Turkey Standard Time": "Europe/Istanbul", "Israel Standard Time": "Asia/Jerusalem",
    "South Africa Standard Time": "Africa/Johannesburg", "W. Central Africa Standard Time": "Africa/Lagos",
    "E. Africa Standard Time": "Africa/Nairobi", "Egypt Standard Time": "Africa/Cairo", "Morocco Standard Time": "Africa/Casablanca",
    "Arabian Standard Time": "Asia/Dubai", "Arab Standard Time": "Asia/Riyadh", "Iran Standard Time": "Asia/Tehran",
    "Pakistan Standard Time": "Asia/Karachi", "India Standard Time": "Asia/Kolkata", "Bangladesh Standard Time": "Asia/Dhaka",
    "SE Asia Standard Time": "Asia/Bangkok", "China Standard Time": "Asia/Shanghai", "Singapore Standard Time": "Asia/Singapore",
    "Taipei Standard Time": "Asia/Taipei", "Tokyo Standard Time": "Asia/Tokyo", "Korea Standard Time": "Asia/Seoul",
    "AUS Eastern Standard Time": "Australia/Sydney", "E. Australia Standard Time": "Australia/Brisbane",
    "W. Australia Standard Time": "Australia/Perth", "New Zealand Standard Time": "Pacific/Auckland",
    "Eastern Standard Time": "America/New_York", "Central Standard Time": "America/Chicago",
    "Mountain Standard Time": "America/Denver", "US Mountain Standard Time": "America/Phoenix",
    "Pacific Standard Time": "America/Los_Angeles", "Alaskan Standard Time": "America/Anchorage",
    "Hawaiian Standard Time": "Pacific/Honolulu", "Atlantic Standard Time": "America/Halifax",
    "Canada Central Standard Time": "America/Regina", "Central America Standard Time": "America/Guatemala",
    "Mexico Standard Time": "America/Mexico_City", "Central Standard Time (Mexico)": "America/Mexico_City",
    "SA Pacific Standard Time": "America/Bogota", "SA Western Standard Time": "America/La_Paz",
    "E. South America Standard Time": "America/Sao_Paulo", "Argentina Standard Time": "America/Buenos_Aires",
    "Pacific SA Standard Time": "America/Santiago", "Venezuela Standard Time": "America/Caracas",
}


def win_zone():
    name = run(["tzutil", "/g"]).strip()
    return _WIN_ZONES.get(name) or (name or None)
