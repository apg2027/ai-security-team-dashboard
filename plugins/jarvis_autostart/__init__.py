"""Start the SCYLAX Mission Control dashboard alongside the gateway.

Containers have no systemd, so the unit the installer writes on a normal machine cannot start
anything there. register() runs while the gateway boots and loads plugins, which makes it a
reliable start hook with no extra supervisor - and it lives in HERMES_HOME's plugins dir, the
one place an image update keeps.

Best-effort by design: every failure is logged and swallowed. A dashboard that will not start
must never take the gateway - and with it the owner's agents - down.
"""
import os, socket, subprocess, logging
from pathlib import Path

logger = logging.getLogger(__name__)

# Written by the installer, so this works wherever the project actually landed.
PROJECT = os.environ.get("JMC_PROJECT_DIR") or "__PROJECT__"
PORT = os.environ.get("JMC_PORT", "__PORT__")
VOICE_PORT = os.environ.get("JMC_VOICE_PORT", "__VPORT__")
VOICE_DIR = os.environ.get("JMC_VOICE_DIR") or "__VOICE_DIR__"


def _listening(host, port):
    s = socket.socket()
    s.settimeout(0.4)
    try:
        s.connect((host, int(port)))
        return True
    except OSError:
        return False
    finally:
        s.close()


def _start_voice() -> None:
    """The local voice, when this install has one: the same runner the installer started."""
    runner = Path(VOICE_DIR) / "run-voice.sh"
    if not runner.exists():
        return
    if _listening("127.0.0.1", VOICE_PORT):
        logger.info("jarvis_autostart: voice already listening on %s - skipping", VOICE_PORT)
        return
    try:
        subprocess.Popen(["bash", str(runner)], cwd=str(runner.parent), env=dict(os.environ),
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         stdin=subprocess.DEVNULL, start_new_session=True)
        logger.info("jarvis_autostart: voice launched on port %s", VOICE_PORT)
    except Exception as e:                                  # noqa: BLE001 - must never propagate
        logger.warning("jarvis_autostart: could not start the voice: %s", e)


def register(ctx) -> None:
    _start_voice()
    proj = Path(PROJECT)
    server = proj / "server.py"
    if not server.exists():
        logger.warning("jarvis_autostart: %s missing - not starting", server)
        return
    if _listening("127.0.0.1", PORT):
        logger.info("jarvis_autostart: already listening on %s - skipping", PORT)
        return

    env = dict(os.environ)
    # Bind on every interface INSIDE the container so the VPS host can reach it over the
    # docker bridge. The token gate in server.py guards everything that is not loopback.
    env.setdefault("JMC_BIND", "0.0.0.0")
    env.setdefault("JMC_PORT", str(PORT))
    env.setdefault("JMC_VOICE_PORT", str(VOICE_PORT))
    hh = Path(os.environ.get("HERMES_HOME") or "__HERMES_HOME__")
    env.setdefault("HERMES_HOME", str(hh))
    logdir = proj / "logs"
    try:
        logdir.mkdir(parents=True, exist_ok=True)
        log = open(logdir / "dashboard.log", "ab")
        subprocess.Popen(
            ["python3", str(server)], cwd=str(proj), env=env,
            stdout=log, stderr=log, stdin=subprocess.DEVNULL, start_new_session=True,
        )
        logger.info("jarvis_autostart: dashboard launched on port %s", PORT)
    except Exception as e:                                  # noqa: BLE001 - must never propagate
        logger.warning("jarvis_autostart: could not start the dashboard: %s", e)
