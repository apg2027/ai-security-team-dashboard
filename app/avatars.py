"""Pictures the owner chose for themselves and for each agent, kept in the data folder so updates leave them alone.

The browser crops and resizes a picture and sends a PNG (avatars.js). Only a well-formed square PNG is stored, so
nothing that could run in a page, such as an SVG, can be saved and served back from this origin.
"""
import json
import os
import re
import struct
import tempfile
from pathlib import Path

OWNER = "owner"
MAX_BYTES = 4 * 1024 * 1024
MAX_EDGE = 1024
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
PNG_END = b"\x00\x00\x00\x00IEND\xaeB`\x82"
AGENT_KEY = r"[a-z][a-z0-9_-]{0,63}"
_API_PATH = re.compile(rf"/api/avatars/(?:owner|agents/({AGENT_KEY}))")
_IMAGE_PATH = re.compile(rf"/avatars/(?:owner|agents/({AGENT_KEY}))\.png")


def _subject(match):
    if not match:
        return None
    return "agents/" + match.group(1) if match.group(1) else OWNER


def subject_from_api(path):
    return _subject(_API_PATH.fullmatch(path))


def subject_from_image(path):
    return _subject(_IMAGE_PATH.fullmatch(path))


def agent_key(subject):
    """The agent a subject belongs to, or None for the owner."""
    return None if subject == OWNER else subject.split("/", 1)[1]


def file_for(data_dir, subject):
    return Path(data_dir) / "avatars" / f"{subject}.png"


def _validate(image):
    if not isinstance(image, (bytes, bytearray)) or not 0 < len(image) <= MAX_BYTES:
        raise ValueError("That picture is too large.")
    if not image.startswith(PNG_SIGNATURE + b"\x00\x00\x00\x0dIHDR") or not image.endswith(PNG_END):
        raise ValueError("That file isn't a picture this app can use.")
    width, height = struct.unpack(">II", bytes(image[16:24]))
    if width != height or not 0 < width <= MAX_EDGE:
        raise ValueError("The picture must be square and at most 1024 pixels wide.")


def url_for(data_dir, subject):
    """The picture's address, changing whenever the picture does, or None if there isn't one."""
    try:
        version = file_for(data_dir, subject).stat().st_mtime_ns
    except OSError:
        return None
    return f"/avatars/{subject}.png?v={version}"


def save(data_dir, subject, image):
    _validate(image)
    target = file_for(data_dir, subject)
    target.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(dir=target.parent, suffix=".tmp")
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(image)
        os.chmod(temporary, 0o600)
        os.replace(temporary, target)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise
    return url_for(data_dir, subject)


def remove(data_dir, subject):
    file_for(data_dir, subject).unlink(missing_ok=True)


def startup_script(data_dir, agent_keys):
    """JavaScript that runs before the page draws anything, so custom pictures are right from the first frame."""
    agents = {key: url_for(data_dir, "agents/" + key) for key in agent_keys}
    custom = {key: url for key, url in agents.items() if url}
    return ("window.__BUILTIN_PORTRAITS__=Object.assign({},window.__PORTRAITS__);"
            f"window.__CUSTOM_PORTRAITS__={json.dumps(custom)};"
            "Object.assign(window.__PORTRAITS__,window.__CUSTOM_PORTRAITS__);"
            f"window.__OWNER_AVATAR__={json.dumps(url_for(data_dir, OWNER))};")
