"""Persistent agency skill library; validate and scan before publishing packages."""
from __future__ import annotations

import base64
import binascii
import io
import os
import re
import shutil
import stat
import sys
import tempfile
import threading
import zipfile
from pathlib import Path, PurePosixPath

import yaml

from resource_context import get_nx_dir, get_data_dir

LIBRARY = get_data_dir() / "agency-skills"
MAX_PACKAGE = 8 * 1024 * 1024
MAX_FILE = 2 * 1024 * 1024
MAX_FILES = 100
ALLOWED_SUFFIXES = {".md", ".txt", ".csv", ".json", ".yaml", ".yml",
                    ".py", ".js", ".ts", ".sh", ".html", ".css",
                    ".png", ".jpg", ".jpeg", ".webp", ".pdf"}
_lock = threading.Lock()
_slug = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?\Z")


def _name(value):
    if not isinstance(value, str) or not _slug.fullmatch(value):
        raise ValueError("Skill name must be a lowercase slug using letters, numbers and hyphens")
    return value


def _metadata(content):
    if not content.startswith("---\n"):
        raise ValueError("SKILL.md needs YAML frontmatter with name and description")
    end = content.find("\n---", 4)
    if end < 0:
        raise ValueError("SKILL.md frontmatter is not closed")
    try:
        meta = yaml.safe_load(content[4:end])
    except yaml.YAMLError as error:
        raise ValueError("SKILL.md frontmatter is invalid YAML") from error
    if not isinstance(meta, dict):
        raise ValueError("SKILL.md frontmatter must be a mapping")
    name = _name(meta.get("name"))
    description = meta.get("description")
    if not isinstance(description, str) or not description.strip() or len(description) > 500:
        raise ValueError("Skill description is required and must be under 500 characters")
    if not content[end + 4:].strip():
        raise ValueError("SKILL.md needs instructions after the frontmatter")
    return {"name": name, "description": description.strip()}


def _decode(item):
    if not isinstance(item, dict) or not isinstance(item.get("name"), str):
        raise ValueError("Each file needs a name and content")
    encoded = item.get("content_base64")
    if not isinstance(encoded, str) or len(encoded) > MAX_PACKAGE * 2:
        raise ValueError("Skill file is too large or missing")
    try:
        data = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error) as error:
        raise ValueError("Skill file is not valid base64") from error
    if len(data) > MAX_PACKAGE:
        raise ValueError("Skill file exceeds the 8 MB limit")
    return item["name"], data


def _safe_path(value):
    if not value or "\\" in value or value.startswith("/") or "\x00" in value:
        raise ValueError("Skill package contains an unsafe path")
    if any(part in ("", ".", "..") or part.startswith(".") for part in value.split("/")):
        raise ValueError("Skill package contains an unsafe path")
    path = PurePosixPath(value)
    if any(":" in part for part in path.parts):
        raise ValueError("Skill package contains an unsafe path")
    return path


def _scan(directory):
    from resource_context import hermes_source
    sys.path.insert(0, str(hermes_source()))
    try:
        from tools.skills_guard import scan_skill
    except ImportError:
        # Hermes' container stores its source here, while the dashboard runs from /opt/data.
        if Path("/opt/hermes/tools/skills_guard.py").is_file():
            sys.path.append("/opt/hermes")
        try:
            from tools.skills_guard import scan_skill
        except ImportError as error:
            raise RuntimeError("Hermes Skills Guard is unavailable; skill was not saved") from error
    result = scan_skill(directory, source="community")
    report = {"verdict": result.verdict,
              "findings": [{"severity": finding.severity, "description": finding.description,
                            "file": finding.file, "line": finding.line} for finding in result.findings[:12]]}
    return report


def _stage_markdown(destination, data):
    try:
        content = data.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise ValueError("SKILL.md must be UTF-8 text") from error
    meta = _metadata(content)
    destination.mkdir()
    (destination / "SKILL.md").write_text(content, encoding="utf-8")
    return meta


def _stage_archive(destination, data):
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as error:
        raise ValueError("Skill archive is not a valid ZIP file") from error
    with archive:
        if len(archive.infolist()) > MAX_FILES + 50:
            raise ValueError("Skill archive contains too many entries")
        entries = [item for item in archive.infolist() if not item.is_dir() and
                   not item.filename.startswith("__MACOSX/")]
        if not entries or len(entries) > MAX_FILES:
            raise ValueError("Skill archive is empty or contains too many files")
        paths = [_safe_path(item.filename) for item in entries]
        if len(set(paths)) != len(paths):
            raise ValueError("Skill archive contains duplicate paths")
        roots = [path.parent for path in paths if path.name == "SKILL.md"]
        if len(roots) != 1 or len(roots[0].parts) > 1:
            raise ValueError("Archive must contain one SKILL.md at the root or inside one folder")
        prefix = roots[0].parts
        total = 0
        destination.mkdir()
        try:
            for item, path in zip(entries, paths):
                if not path.parts[:len(prefix)] == prefix or len(path.parts) <= len(prefix):
                    raise ValueError("All archive files must belong to the skill folder")
                rel = PurePosixPath(*path.parts[len(prefix):])
                if rel.suffix.lower() not in ALLOWED_SUFFIXES:
                    raise ValueError(f"Unsupported skill file type: {rel.name}")
                mode = item.external_attr >> 16
                if stat.S_IFMT(mode) not in (0, stat.S_IFREG):
                    raise ValueError("Archive links and special files are not allowed")
                total += item.file_size
                if item.file_size > MAX_FILE or total > MAX_PACKAGE:
                    raise ValueError("Unpacked skill exceeds the size limit")
                target = destination.joinpath(*rel.parts)
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(item) as source, target.open("wb") as output:
                    shutil.copyfileobj(source, output, length=64 * 1024)
                if target.stat().st_size != item.file_size:
                    raise ValueError("Skill archive file size changed while extracting")
        except (OSError, zipfile.BadZipFile) as error:
            raise ValueError("Skill archive could not be safely extracted") from error
        try:
            content = (destination / "SKILL.md").read_text(encoding="utf-8-sig")
        except UnicodeDecodeError as error:
            raise ValueError("SKILL.md must be UTF-8 text") from error
        return _metadata(content)


def _publish(packages, existing_names):
    LIBRARY.parent.mkdir(parents=True, exist_ok=True)
    if LIBRARY.is_symlink():
        raise ValueError("Skill library path is linked")
    LIBRARY.mkdir(exist_ok=True)
    with _lock, tempfile.TemporaryDirectory(prefix=".skill-stage-", dir=LIBRARY.parent) as temp:
        staged = []
        for index, package in enumerate(packages):
            destination = Path(temp) / str(index)
            meta = package(destination)
            name = meta["name"]
            if name in existing_names or (LIBRARY / name).exists() or any(x["name"] == name for x, _ in staged):
                raise ValueError(f"A skill named {name} already exists")
            scan = _scan(destination)
            if scan["verdict"] != "safe":
                reasons = "; ".join(str(item.get("description", "flagged content"))
                                    for item in scan["findings"][:2] if isinstance(item, dict))
                raise ValueError(f"Security scan blocked {name}: {scan['verdict']}. {reasons or 'Review the skill content.'}")
            staged.append(({**meta, "scan": scan}, destination))
        committed = []
        try:
            for meta, source in staged:
                target = LIBRARY / meta["name"]
                if target.exists() or target.is_symlink():
                    raise ValueError(f"A skill named {meta['name']} already exists")
                os.rename(source, target)
                committed.append(target)
        except Exception:
            for target in committed:
                shutil.rmtree(target)
            raise
        return [meta for meta, _ in staged]


def create_skill(title, description, instructions, files, existing_names=()):
    if not all(isinstance(value, str) for value in (title, description, instructions)):
        raise ValueError("Skill name, description and instructions are required")
    name = re.sub(r"[^a-z0-9]+", "-", title.strip().lower()).strip("-")
    _name(name)
    if not description.strip() or len(description) > 500 or not instructions.strip() or len(instructions) > 100000:
        raise ValueError("Add a description (up to 500 characters) and instructions (up to 100,000 characters)")
    if not isinstance(files, list) or len(files) > 20:
        raise ValueError("A skill can have up to 20 reference files")
    document = "---\n" + yaml.safe_dump({"name": name, "description": description.strip()}, sort_keys=False, allow_unicode=True) + "---\n\n" + instructions.strip() + "\n"
    def stage(destination):
        meta = _stage_markdown(destination, document.encode("utf-8"))
        seen = set()
        for item in files:
            filename, data = _decode(item)
            path = _safe_path(filename)
            if len(path.parts) != 1 or path.suffix.lower() not in {".md", ".txt", ".csv", ".json", ".yaml", ".yml"} or filename in seen:
                raise ValueError("Reference files must be unique text files (.md, .txt, .csv, .json, .yaml or .yml)")
            seen.add(filename)
            if len(data) > MAX_FILE:
                raise ValueError("Reference file exceeds the 2 MB limit")
            try:
                data.decode("utf-8")
            except UnicodeDecodeError as error:
                raise ValueError("Reference files must be UTF-8 text") from error
            folder = destination / "references"
            folder.mkdir(exist_ok=True)
            (folder / filename).write_bytes(data)
        return meta
    return _publish([stage], set(existing_names))[0]


def upload_skills(files, existing_names=()):
    if not isinstance(files, list) or not 1 <= len(files) <= 10:
        raise ValueError("Choose 1 to 10 skill files")
    packages = []
    for item in files:
        filename, data = _decode(item)
        path = _safe_path(filename)
        if len(path.parts) != 1:
            raise ValueError("Upload a skill file, not a path")
        suffix = path.suffix.lower()
        if suffix == ".md":
            packages.append(lambda destination, data=data: _stage_markdown(destination, data))
        elif suffix in (".zip", ".skill"):
            packages.append(lambda destination, data=data: _stage_archive(destination, data))
        else:
            raise ValueError("Upload .md, .zip or .skill files")
    return _publish(packages, set(existing_names))


def list_library():
    if not LIBRARY.is_dir() or LIBRARY.is_symlink():
        return []
    skills = []
    for directory in sorted(LIBRARY.iterdir()):
        if not directory.is_dir() or directory.is_symlink() or directory.name.startswith("."):
            continue
        document = directory / "SKILL.md"
        if not document.is_file() or document.is_symlink():
            continue
        try:
            meta = _metadata(document.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if meta["name"] == directory.name:
            skills.append(meta)
    return skills
