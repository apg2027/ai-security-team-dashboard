"""Which dashboard sections the owner has switched off, kept in the data folder so updates leave the choice alone.

Only the file of switched-off ids is stored, so a section added later starts out on. Home, Settings and Admin are not
listed here because they cannot be switched off: the dashboard needs somewhere to land and a way back to this page.
"""
import json
import os
import tempfile
import threading
from pathlib import Path

SECTIONS = (
    {"id": "agents", "label": "Agents", "group": "Main menu"},
    {"id": "chat", "label": "Comms", "group": "Main menu"},
    {"id": "work", "label": "Work", "group": "Main menu"},
    {"id": "schedule", "label": "Automations", "group": "Main menu"},
    {"id": "library", "label": "Library", "group": "Main menu"},
    {"id": "knowledge", "label": "Knowledge", "group": "Main menu"},
    {"id": "agent-setup", "label": "Agent setup", "group": "Tools menu"},
    {"id": "jobsmgr", "label": "Jobs Manager", "group": "Tools menu"},
    {"id": "spatial", "label": "Spatial mode", "group": "Tools menu"},
    {"id": "terminal", "label": "Terminal", "group": "Tools menu"},
    {"id": "docs", "label": "Help", "group": "Settings menu"},
)
_IDS = tuple(section["id"] for section in SECTIONS)
_LOCK = threading.Lock()


def _file(data_dir):
    return Path(data_dir) / "dashboard-sections.json"


def switched_off(data_dir):
    """The ids that are off, in menu order. An unreadable file means nothing is off, so no section can go missing."""
    try:
        saved = json.loads(_file(data_dir).read_text(encoding="utf-8")).get("off")
    except (OSError, ValueError, AttributeError):
        return []
    return [section for section in _IDS if isinstance(saved, list) and section in saved]


def listing(data_dir):
    off = switched_off(data_dir)
    return [{**section, "enabled": section["id"] not in off} for section in SECTIONS]


def set_enabled(data_dir, section, enabled):
    if section not in _IDS:
        raise ValueError("That section can't be switched off.")
    if not isinstance(enabled, bool):
        raise ValueError("enabled must be true or false.")
    target = _file(data_dir)
    with _LOCK:
        off = set(switched_off(data_dir))
        (off.discard if enabled else off.add)(section)
        target.parent.mkdir(parents=True, exist_ok=True)
        descriptor, temporary = tempfile.mkstemp(dir=target.parent, suffix=".tmp")
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
                json.dump({"off": [item for item in _IDS if item in off]}, handle)
            os.replace(temporary, target)
        except BaseException:
            Path(temporary).unlink(missing_ok=True)
            raise
    return listing(data_dir)


def startup_script(data_dir):
    """JavaScript that runs before the page draws anything, so a switched-off section never flashes in the menu."""
    return f"window.__SECTIONS_OFF__={json.dumps(switched_off(data_dir))};"
