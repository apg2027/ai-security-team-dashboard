"""Sets up a helper that Hermes launched from inside the packaged app.

Hermes starts MCP servers and hooks with a filtered environment, so they do not receive the settings the
app gives its backend: where the bundled libraries are, where the data folder is, and not to write bytecode
into the signed bundle. A helper imports this first and gets the same setup. Outside the bundle it does nothing.

Import it only after setting sys.dont_write_bytecode, or this module's own bytecode lands in the bundle.
"""
import os
import sys
from pathlib import Path

RUNTIME = Path(__file__).resolve().parents[2]
SUPPORT = Path.home() / "Library" / "Application Support" / "My Personal Assistant"

if (RUNTIME / "site-packages").is_dir() and (RUNTIME / "backend" / "hermes-agent").is_dir():
    sys.path.insert(0, str(RUNTIME / "site-packages"))
    os.environ.setdefault("MPA_RUNTIME", "packaged")
    os.environ.setdefault("MPA_RUNTIME_ROOT", str(RUNTIME))
    os.environ.setdefault("JMC_DATA_DIR", str(SUPPORT / "data"))
    os.environ.setdefault("HERMES_HOME", str(SUPPORT / "hermes"))
    # A helper can be the one to start Jobs Manager's backend, which needs these to reach Hermes.
    os.environ.setdefault("HERMES_SOURCE", str(RUNTIME / "backend" / "hermes-agent"))
    os.environ.setdefault("JMC_HERMES_BIN", str(RUNTIME / "backend" / "bin" / "hermes"))
    os.environ.setdefault("JMC_HERMES_PYTHON", str(RUNTIME / "python" / "bin" / "python3.14"))
    os.environ["PYTHONDONTWRITEBYTECODE"] = "1"
