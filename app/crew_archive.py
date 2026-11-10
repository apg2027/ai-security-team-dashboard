"""Private, recoverable archives for Hermes specialist profiles."""
import json
import os
import re
import shutil
import tarfile
import tempfile
import time
import uuid
from pathlib import Path

RETENTION_SECONDS = 30 * 24 * 60 * 60
PROFILE_KEY = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
ARCHIVE_ID = re.compile(r"^[a-z0-9_-]{1,100}$")
EXCLUDED_NAMES = {"auth.json", ".env", "secrets.env", ".jmc-token"}


def _archive_dir(home):
    path = Path(home) / "crew-archive"
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        path.chmod(0o700)
    except OSError:
        pass
    return path


def _write_json(path, value):
    fd, temporary = tempfile.mkstemp(prefix=".archive-record.", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(value, stream, ensure_ascii=False)
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temporary, 0o600)
        os.replace(temporary, path)
    finally:
        try:
            os.unlink(temporary)
        except FileNotFoundError:
            pass


def _read_record(path):
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        if (not isinstance(value, dict) or not ARCHIVE_ID.fullmatch(str(value.get("id", "")))
                or not PROFILE_KEY.fullmatch(str(value.get("profile", "")))):
            return None
        return value
    except (OSError, ValueError, TypeError):
        return None


def _retired_path(home):
    # Not *.json, so it is never mistaken for an archive record.
    return Path(home) / "crew-archive" / "retired-core.state"


def retired_profiles(home):
    """Core agents the owner archived. They stay out of the crew, even after the archive is purged."""
    try:
        value = json.loads(_retired_path(home).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return set()
    return {str(key) for key in value} if isinstance(value, list) else set()


def _set_retired(home, profile, retired):
    current = retired_profiles(home)
    updated = current | {profile} if retired else current - {profile}
    if updated != current:
        _archive_dir(home)
        _write_json(_retired_path(home), sorted(updated))


def former_names(home):
    """Display names of every agent ever archived, kept after an archive is purged. Their old activity stays in
    the log, and is history rather than a sign of something wrong."""
    path = Path(home) / "crew-archive" / "former-names.state"
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        saved = {str(name) for name in value} if isinstance(value, list) else set()
    except (OSError, ValueError):
        saved = set()
    current = {str(record["name"]) for record in map(_read_record, path.parent.glob("*.json"))
               if record and record.get("name")}
    if current - saved:
        _write_json(path, sorted(saved | current))
    return saved | current


def _purge(home, now):
    folder = _archive_dir(home)
    removed = []
    for record_path in folder.glob("*.json"):
        record = _read_record(record_path)
        if not record:
            continue
        if float(record.get("purge_at", 0)) <= now:
            archive_id = record["id"]
            (folder / (archive_id + ".tar.gz")).unlink(missing_ok=True)
            record_path.unlink(missing_ok=True)
            removed.append(archive_id)
    return removed


def purge_expired(home, now=None):
    """Permanently remove expired profile backups and their restore metadata."""
    return _purge(home, time.time() if now is None else float(now))


def list_archives(home, now=None):
    now = time.time() if now is None else float(now)
    _purge(home, now)
    records = []
    for path in _archive_dir(home).glob("*.json"):
        record = _read_record(path)
        if record and record.get("status") == "archived":
            records.append({key: record.get(key) for key in
                            ("id", "profile", "name", "code", "archived_at", "purge_at")})
    return sorted(records, key=lambda row: row["archived_at"], reverse=True)


def archive_profile(home, profile, name, code, routes=None, now=None, delete_profile=None,
                    core=False, extra=None):
    """Back up a profile privately, then remove it. A core agent keeps its credentials, because restoring it
    has to bring back a working agent, and is recorded so it stays out of the crew."""
    home = Path(home)
    profile = str(profile)
    if not PROFILE_KEY.fullmatch(profile):
        raise ValueError("invalid profile")
    source = home / "profiles" / profile
    if not source.is_dir() or source.is_symlink():
        raise ValueError("specialist profile is missing")
    archive_dir = _archive_dir(home)
    archived_at = time.time() if now is None else float(now)
    archive_id = profile + "-" + uuid.uuid4().hex[:12]
    archive_path = archive_dir / (archive_id + ".tar.gz")
    record_path = archive_dir / (archive_id + ".json")

    def safe_member(info):
        if (Path(info.name).name in EXCLUDED_NAMES and not core) or info.issym() or info.islnk():
            return None
        return info if info.isfile() or info.isdir() else None

    try:
        with tarfile.open(archive_path, "w:gz") as bundle:
            bundle.add(str(source), arcname=profile, filter=safe_member)
        os.chmod(archive_path, 0o600)
        record = {"id": archive_id, "profile": profile, "name": str(name), "code": str(code),
                  "routes": routes if isinstance(routes, dict) else {},
                  "archived_at": archived_at, "purge_at": archived_at + RETENTION_SECONDS,
                  "status": "archived", **(extra if isinstance(extra, dict) else {})}
        _write_json(record_path, record)
        if delete_profile is not None:
            delete_profile(profile)
        shutil.rmtree(source, ignore_errors=True)
        if core:
            _set_retired(home, profile, True)
        return record
    except Exception:
        # A profile delete may report a cleanup error after the profile itself is gone. Keep the
        # backup in that case so a failed API response can never turn into permanent data loss.
        if source.exists():
            archive_path.unlink(missing_ok=True)
            record_path.unlink(missing_ok=True)
        raise


def restore_profile(home, archive_id, now=None):
    home = Path(home)
    archive_id = str(archive_id)
    if not ARCHIVE_ID.fullmatch(archive_id):
        raise ValueError("invalid archive identifier")
    folder = _archive_dir(home)
    record_path = folder / (archive_id + ".json")
    record = _read_record(record_path)
    if not record or record.get("status") != "archived":
        raise ValueError("archive was not found")
    now = time.time() if now is None else float(now)
    if float(record.get("purge_at", 0)) <= now:
        _purge(home, now)
        raise ValueError("archive has expired")
    archive_path = folder / (archive_id + ".tar.gz")
    destination = home / "profiles" / record["profile"]
    if destination.exists():
        # Hermes can leave an empty folder behind for an archived agent. Only real content blocks a restore.
        if any(item.is_symlink() or not item.is_dir() for item in destination.rglob("*")):
            raise ValueError("a profile with that name already exists")
        shutil.rmtree(destination)
    staging = Path(tempfile.mkdtemp(prefix=".restore-", dir=str(destination.parent)))
    try:
        with tarfile.open(archive_path, "r:gz") as bundle:
            members = bundle.getmembers()
            for item in members:
                candidate = (staging / item.name).resolve()
                if staging.resolve() not in candidate.parents and candidate != staging.resolve():
                    raise ValueError("archive contains an unsafe path")
                if not (item.isfile() or item.isdir()):
                    raise ValueError("archive contains an unsupported file type")
            for item in members:
                bundle.extract(item, staging, set_attrs=False)
        extracted = staging / record["profile"]
        if not extracted.is_dir():
            raise ValueError("archive profile is incomplete")
        for item in members:
            if item.isfile():  # private, but a script an agent runs has to stay runnable
                (staging / item.name).chmod(0o700 if item.mode & 0o100 else 0o600)
        extracted.rename(destination)
        archive_path.unlink(missing_ok=True)
        record_path.unlink(missing_ok=True)
        _set_retired(home, record["profile"], False)
        return record
    finally:
        shutil.rmtree(staging, ignore_errors=True)
