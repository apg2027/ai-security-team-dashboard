#!/usr/bin/env python3
"""A real login shell on a pty.

ONE reader thread per session owns the master fd and writes into a ring buffer.
Streams read the RING, never the fd: anything else loses output written while
no tab was connected, and makes two tabs race for the same bytes.
"""
import base64
import json
import getpass
import glob
import os
import platform
import re
import secrets
import signal
import struct
import subprocess
import sys
import threading
import time

from pathlib import Path
import shutil

IS_WIN = os.name == "nt"
if not IS_WIN:
    import fcntl
    import pty
    import termios

RING_BYTES = 64 * 1024
IDLE_CLOSE_S = 3600
_LOCAL_RUNTIMES = {
    "shell": [os.environ.get("SHELL", "/bin/bash"), "-l"],
    "bash": ["/bin/bash", "-l"],
    "python": ["/usr/bin/python3"],
    "node": [shutil.which("node") or "/usr/local/bin/node"],
}

# Packaged app: the terminal is an app-owned shell. It reads no user dotfiles (zsh -f, bash --noprofile
# --norc), uses only the bundled Python and Hermes, and sees no Homebrew path. Source runs keep the table above.
_PACKAGED_ROOT = os.environ.get("MPA_RUNTIME_ROOT", "")
if _PACKAGED_ROOT:
    _PACKAGED_BIN = os.path.join(_PACKAGED_ROOT, "backend", "bin")
    _PACKAGED_PY = os.path.join(_PACKAGED_ROOT, "python", "bin", "python3.14")
    _LOCAL_RUNTIMES = {
        "shell": ["/bin/zsh", "-f"],
        "bash": ["/bin/bash", "--noprofile", "--norc"],
        "python": [_PACKAGED_PY, "-I"],
        "node": [],   # Node is not bundled; the dashboard reports the runtime as unavailable instead.
    }


def _packaged_env(base=None):
    """Environment for a packaged terminal session: bundled tools first, no inherited Homebrew path."""
    src = dict(os.environ if base is None else base)
    env = {k: src[k] for k in ("HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE") if k in src}
    env["PATH"] = os.pathsep.join([_PACKAGED_BIN, "/usr/bin", "/bin", "/usr/sbin", "/sbin"])
    env["HERMES_HOME"] = src.get("HERMES_HOME", "")
    env["HERMES_SOURCE"] = os.path.join(_PACKAGED_ROOT, "backend", "hermes-agent")
    env["PYTHONNOUSERSITE"] = "1"
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    env["TERM"] = "xterm-256color"
    env["COLORTERM"] = "truecolor"
    env["SHELL"] = "/bin/zsh"
    return env


def _runtime_commands(terminal_backend=None):
    """Keep dashboard shells inside the same boundary as Hermes agent shells."""
    backend = (terminal_backend if terminal_backend is not None else
               os.environ.get("SCYLAX_TERMINAL_BACKEND", "local")).strip().lower()
    if backend == "local":
        return {name: list(argv) for name, argv in _LOCAL_RUNTIMES.items()}
    if backend != "ssh":
        return {}
    transport = ["ssh", "-tt", "-e", "none", "scylax-sandbox"]
    return {
        "shell": transport + ["bash", "-l", "-i"],
        "bash": transport + ["bash", "-l", "-i"],
        "python": transport + ["python3", "-i", "-u"],
        "node": transport + ["node"],
    }


RUNTIMES = _runtime_commands()

if IS_WIN:
    # Windows has no pty, so a shell there runs on plain pipes in LINE MODE: this module echoes what
    # is typed, handles backspace, and sends a whole line on Enter. Commands and their output work;
    # full-screen programs (vim, top) need a real console and do not. Git Bash first, because the
    # dashboard's own guides speak bash and native Hermes already ships one; PowerShell otherwise.
    def _git_bash():
        home = os.environ.get("HERMES_HOME") or os.path.join(os.environ.get("LOCALAPPDATA", ""), "hermes")
        for pat in (os.path.join(home, "tools", "git-*", "bin", "bash.exe"),
                    os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "Git", "bin", "bash.exe")):
            hits = sorted(glob.glob(pat))
            if hits:
                return hits[-1]
        return None

    _bash = _git_bash()
    _py = os.path.join(os.path.dirname(sys.executable), "python.exe")
    RUNTIMES = {"shell": [_bash, "--login", "-i"] if _bash else ["powershell.exe", "-NoLogo", "-NoExit", "-Command", "-"],
                "powershell": ["powershell.exe", "-NoLogo", "-NoExit", "-Command", "-"],
                "python": [_py if os.path.exists(_py) else sys.executable, "-i", "-u"]}
    if _bash:
        RUNTIMES["bash"] = RUNTIMES["shell"]

_sessions = {}
_lock = threading.Lock()


class Session:
    def __init__(self, sid, pid, fd, runtime):
        self.id = sid
        self.pid = pid
        self.fd = fd
        self.runtime = runtime
        self.chunks = []            # (seq, bytes)
        self.bytes = 0
        self.seq = 0
        self.alive = True
        self.exit_code = None
        self.last_stream = time.time()
        self.created = time.time()
        self.cv = threading.Condition()
        self.dropped_to = 0         # lowest seq still in the ring

    def push(self, data):
        with self.cv:
            self.seq += 1
            self.chunks.append((self.seq, data))
            self.bytes += len(data)
            while self.bytes > RING_BYTES and len(self.chunks) > 1:
                s, d = self.chunks.pop(0)
                self.bytes -= len(d)
                self.dropped_to = s
            self.cv.notify_all()

    def finish(self, code):
        with self.cv:
            self.alive = False
            self.exit_code = code
            self.cv.notify_all()


def _reader(sess):
    while True:
        try:
            data = os.read(sess.fd, 8192)
        except OSError:
            # EIO on the master is the normal end of a shell, not an error.
            data = b""
        except Exception:
            data = b""
        if not data:
            break
        sess.push(data)
    code = None
    try:
        _pid, status = os.waitpid(sess.pid, 0)
        code = os.WEXITSTATUS(status) if os.WIFEXITED(status) else -1
    except ChildProcessError:
        pass
    except Exception:
        pass
    try:
        os.close(sess.fd)
    except Exception:
        pass
    sess.finish(code)


def _win_reader(sess):
    fd = sess.proc.stdout.fileno()
    while True:
        try:
            data = os.read(fd, 8192)
        except OSError:
            data = b""
        if not data:
            break
        # bash on a pipe announces it has no job control (true, and harmless) and echoes the one line
        # sent to turn its own echo off: neither is the owner's business
        data = _WIN_NOISE.sub(b"", data)
        # a pipe carries bare \n; the browser terminal needs \r\n or every line starts where the last ended
        if data:
            sess.push(data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n"))
    code = sess.proc.wait()
    sess.finish(code)


_WIN_NOISE = re.compile(rb"bash: cannot set terminal process group[^\n]*\n|bash: no job control in this shell\n|set \+o emacs \+o vi\n?")
# Git Bash keeps readline on even on a pipe and echoes every line back, so each command showed twice
# (once from this module's echo, once from bash). Line editing off stops bash echoing; this module's
# own echo is then the only one, and it is the one that shows as you type.
_BASH_QUIET = "set +o emacs +o vi\n"


def _win_prompt(sess):
    if sess.argv[0].lower().endswith("powershell.exe"):
        return 'Write-Host -NoNewline ("PS " + (Get-Location).Path + "> ")\n'
    return ""


def _win_open(runtime, cwd=None):
    argv = [a for a in RUNTIMES[runtime]]
    env = dict(os.environ, TERM="dumb", CHERE_INVOKING="1", PYTHONUNBUFFERED="1")
    proc = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            bufsize=0, cwd=cwd or os.path.expanduser("~"), env=env,
                            creationflags=0x08000000 | 0x00000200)   # no window, own process group
    s = Session(secrets.token_hex(8), proc.pid, None, runtime)
    s.proc, s.argv, s.line, s.esc = proc, argv, "", ""
    with _lock:
        _sessions[s.id] = s
    threading.Thread(target=_win_reader, args=(s,), daemon=True).start()
    s.push(b"\x1b[2m(Windows line mode: type a command and press Enter. Full-screen programs need a real console.)\x1b[0m\r\n")
    if argv[0].lower().endswith("bash.exe"):
        _win_write(s, _BASH_QUIET)
    if _win_prompt(s):
        _win_write(s, _win_prompt(s))
    return s, False


def _win_write(s, text):
    s.proc.stdin.write(text.encode("utf-8", "replace"))
    s.proc.stdin.flush()


def win_input(s, data):
    """Keystrokes from the browser, turned into lines: echo, backspace, Enter, Ctrl-C."""
    for ch in data:
        if s.esc:                                   # the rest of an arrow key or function key: ignored
            s.esc += ch
            if ch.isalpha() or ch == "~" or len(s.esc) > 6:
                s.esc = ""
            continue
        if ch == "\x1b":
            s.esc = ch
        elif ch in "\r\n":
            line, s.line = s.line, ""
            s.push(b"\r\n")
            _win_write(s, line + "\n" + _win_prompt(s))
        elif ch in ("\x7f", "\b"):
            if s.line:
                s.line = s.line[:-1]
                s.push(b"\b \b")
        elif ch == "\x03":
            s.line = ""
            s.push(b"^C\r\n")
            try:
                s.proc.send_signal(signal.CTRL_BREAK_EVENT)
            except Exception:
                pass
        elif ch == "\t":
            s.line += "    "
            s.push(b"    ")
        elif ch >= " ":
            s.line += ch
            s.push(ch.encode("utf-8", "replace"))


def open_session(runtime, cols, rows, sid=None, cwd=None):
    if IS_WIN:
        with _lock:
            if sid and sid in _sessions and _sessions[sid].alive:
                return _sessions[sid], True
        return _win_open(runtime, cwd)
    with _lock:
        if sid and sid in _sessions and _sessions[sid].alive:
            s = _sessions[sid]
            _set_size(s.fd, cols, rows)
            return s, True
    argv = RUNTIMES[runtime]
    _child_base_env = dict(os.environ)
    # pty.fork, not os.fork + openpty: without a controlling terminal job
    # control is silently off until somebody presses Ctrl-C.
    pid, fd = pty.fork()
    if pid == 0:
        if cwd:
            try:
                os.chdir(cwd)
            except OSError:
                os._exit(126)
        os.environ["TERM"] = "xterm-256color"   # or xterm.js renders no colour
        os.environ["COLORTERM"] = "truecolor"
        if _PACKAGED_ROOT:
            # Packaged: replace the inherited environment, so the shell sees only bundled tools.
            os.environ.clear()
            os.environ.update(_packaged_env(_child_base_env))
        try:
            os.execvp(argv[0], argv)
        except Exception:
            os._exit(127)
    _set_size(fd, cols, rows)
    s = Session(secrets.token_hex(8), pid, fd, runtime)
    with _lock:
        _sessions[s.id] = s
    threading.Thread(target=_reader, args=(s,), daemon=True).start()
    return s, False


def _set_size(fd, cols, rows):
    if IS_WIN or fd is None:
        return
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ,
                    struct.pack("HHHH", int(rows), int(cols), 0, 0))
    except Exception:
        pass


def close_session(s):
    if IS_WIN:
        # the whole tree: a shell's own children would otherwise outlive it
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(s.pid)], capture_output=True, creationflags=0x08000000)
        s.finish(s.exit_code)
        return
    # Signal the process GROUP, or the shell's own children outlive it.
    for sig in (signal.SIGHUP, signal.SIGTERM, signal.SIGKILL):
        if not s.alive:
            break
        try:
            os.killpg(os.getpgid(s.pid), sig)
        except Exception:
            try:
                os.kill(s.pid, sig)
            except Exception:
                pass
        time.sleep(0.3)
    try:
        os.close(s.fd)
    except Exception:
        pass
    s.finish(s.exit_code)


def _reaper():
    while True:
        time.sleep(30)
        now = time.time()
        with _lock:
            dead = [k for k, s in _sessions.items()
                    if (not s.alive and now - s.last_stream > 300)]
            idle = [s for s in _sessions.values()
                    if s.alive and now - s.last_stream > IDLE_CLOSE_S]
        for s in idle:
            close_session(s)
        with _lock:
            for k in dead:
                _sessions.pop(k, None)


_reaper_thread = None


def register(route, ApiError):
    register_quick_commands(route, ApiError)
    global _reaper_thread
    from terminal_bridge import response_types as server
    if _reaper_thread is None:
        _reaper_thread = threading.Thread(target=_reaper, daemon=True)
        _reaper_thread.start()

    def _get(sid):
        with _lock:
            s = _sessions.get(sid)
        if s is None:
            raise ApiError(404, "no such terminal session")
        return s

    @route("POST", "/api/terminal/open")
    def open_t(req, query, body):
        b = body or {}
        runtime = str(b.get("runtime") or "shell")
        if runtime not in RUNTIMES:
            raise ApiError(400, "runtime must be one of %s" % ", ".join(RUNTIMES))
        try:
            cols = max(20, min(500, int(b.get("cols") or 80)))
            rows = max(5, min(200, int(b.get("rows") or 24)))
        except (TypeError, ValueError):
            raise ApiError(400, "cols and rows must be numbers")
        sid = b.get("id")
        if sid is not None and not re.fullmatch(r"[0-9a-f]{16}", str(sid)):
            raise ApiError(400, "that is not a session id")
        cwd = None
        if b.get('development_card'):
            import development
            try:
                cwd = development.workspace_path(b['development_card'])
            except development.DevelopmentError as exc:
                raise ApiError(400, str(exc)) from exc
        s, resumed = open_session(runtime, cols, rows, sid, cwd)
        return {"resumed": resumed,
                "session": {"id": s.id, "pid": s.pid, "user": os.environ.get("USER")
                            or getpass.getuser(), "host": platform.node(),
                            "home": os.path.expanduser("~"), "runtime": s.runtime}}

    @route("GET", "/api/terminal/stream")
    def stream(req, query, body):
        s = _get(query.get("id") or "")
        try:
            last = int(req.headers.get("Last-Event-ID")
                       or query.get("last_event_id") or 0)
        except ValueError:
            last = 0

        def gen():
            s.last_stream = time.time()
            if last and last < s.dropped_to:
                yield ("event: gap\ndata: %d\n\n"
                       % (s.dropped_to - last)).encode()
                cursor = s.dropped_to
            else:
                cursor = last
            idle_since = time.time()
            while True:
                with s.cv:
                    pending = [(n, d) for n, d in s.chunks if n > cursor]
                    if not pending and s.alive:
                        s.cv.wait(timeout=10)
                        pending = [(n, d) for n, d in s.chunks if n > cursor]
                for n, d in pending:
                    cursor = n
                    s.last_stream = time.time()
                    idle_since = time.time()
                    # unnamed, because the page reads output with es.onmessage, which never fires
                    # for a named event: a shell that printed everything and drew nothing
                    yield ("id: %d\ndata: %s\n\n"
                           % (n, base64.b64encode(d).decode())).encode()
                if not pending:
                    if not s.alive:
                        yield ("event: exit\ndata: %s\n\n"
                               % ("" if s.exit_code is None else s.exit_code)).encode()
                        return
                    # An idle shell is indistinguishable from a dead proxy
                    # without a heartbeat.
                    if time.time() - idle_since >= 10:
                        idle_since = time.time()
                        yield b": keepalive\n\n"
        return server.Stream(gen(), "text/event-stream")

    @route("POST", "/api/terminal/input")
    def input_t(req, query, body):
        s = _get(str((body or {}).get("id") or ""))
        if IS_WIN:
            if not s.alive:
                raise ApiError(409, "that shell has ended")
            win_input(s, str((body or {}).get("data") or ""))
            return {"written": len(str((body or {}).get("data") or ""))}
        data = str((body or {}).get("data") or "").encode()
        if not s.alive:
            raise ApiError(409, "that shell has ended")
        # os.write to a pty can be short, so a long paste arrives half typed
        # unless this loops.
        sent = 0
        while sent < len(data):
            try:
                sent += os.write(s.fd, data[sent:])
            except BlockingIOError:
                time.sleep(0.01)
            except OSError as e:
                raise ApiError(502, "could not write to the shell: %s" % e)
        return {"written": sent}

    @route("POST", "/api/terminal/resize")
    def resize(req, query, body):
        b = body or {}
        s = _get(str(b.get("id") or ""))
        try:
            _set_size(s.fd, int(b.get("cols") or 80), int(b.get("rows") or 24))
        except (TypeError, ValueError):
            raise ApiError(400, "cols and rows must be numbers")
        return {"id": s.id}

    @route("POST", "/api/terminal/close")
    def close_t(req, query, body):
        s = _get(str((body or {}).get("id") or ""))
        close_session(s)
        return {"id": s.id, "exit_code": s.exit_code}

    @route("GET", "/api/terminal/list")
    def list_t(req, query, body):
        with _lock:
            out = [{"id": s.id, "pid": s.pid, "runtime": s.runtime, "alive": s.alive,
                    "created": s.created, "bytes": s.bytes, "seq": s.seq}
                   for s in _sessions.values()]
        return {"sessions": out}


# ---- your own quick commands ------------------------------------------------------------------
# The Quick start list was fixed: the commands we thought of, and nothing for the ones a person runs
# every day. Anyone can add their own now. They are kept on the server, so the phone and the laptop
# show the same list. A command is only ever typed into your own shell by your own click, the same
# trust as typing it; the limits below are about a list staying readable, not about safety.
_QC_MAX, _QC_LABEL, _QC_CMD = 30, 40, 500


def _qc_path():
    # The packaged app's bundle is sealed, so its quick commands live in the data folder.
    packaged = os.environ.get("MPA_RUNTIME") == "packaged" and os.environ.get("JMC_DATA_DIR")
    return os.path.join(packaged or str(Path(__file__).parent), "terminal-data", "quick-commands.json")


def _qc_load():
    try:
        with open(_qc_path(), encoding="utf-8") as fh:
            got = json.load(fh)
        return [c for c in got if isinstance(c, dict) and c.get("id") and c.get("command")]
    except (OSError, ValueError):
        return []


def _qc_save(items):
    os.makedirs(os.path.dirname(_qc_path()), exist_ok=True)
    tmp = _qc_path() + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(items, fh, indent=1)
    os.replace(tmp, _qc_path())


def register_quick_commands(route, ApiError):
    @route("GET", "/api/terminal/commands")
    def qc_list(req, query, body):
        return {"commands": _qc_load()}

    @route("POST", "/api/terminal/commands")
    def qc_change(req, query, body):
        items = _qc_load()
        if body.get("remove"):
            items = [c for c in items if c["id"] != str(body["remove"])]
            _qc_save(items)
            return {"commands": items}
        label = str(body.get("label") or "").strip()
        command = str(body.get("command") or "").strip()
        if not command or "\n" in command or "\r" in command:
            raise ApiError(400, "a command is one line of text")
        if len(command) > _QC_CMD:
            raise ApiError(400, "a command can be at most %d characters" % _QC_CMD)
        label = label or command
        if len(label) > _QC_LABEL:
            raise ApiError(400, "a name can be at most %d characters" % _QC_LABEL)
        if len(items) >= _QC_MAX:
            raise ApiError(400, "you can keep %d commands; remove one first" % _QC_MAX)
        items.append({"id": secrets.token_hex(6), "label": label, "command": command})
        _qc_save(items)
        return {"commands": items}
