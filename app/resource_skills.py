"""Owner-managed Hermes skills catalog and narrowly scoped starter pack."""
from __future__ import annotations

from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import shutil

import yaml

import resource_context as roster
import resource_authoring as skill_authoring
from resource_files import write_with_backup

PACKS = Path(__file__).with_name("skill-packs")
STARTERS = {
    "alfred-kanban": ("workspace", ("*",)),
    "alfred-tasks-missions": ("workspace", ("*",)),
    "alfred-integrations": ("workspace", ("*",)),
    "client-brief-and-handoff": ("operations", ("assistant", "projectmanager", "writer", "branddesigner")),
    "agency-brand-and-approval": ("operations", ("assistant", "writer", "branddesigner")),
    "web-design-guidelines": ("design", ("branddesigner", "developer", "dev")),
    "jobs-manager": ("jobs", ("cv-adapter", "cvadapter", "headhunter", "job-reader", "jobreader")),
    "job-scout-cv-tailor": ("jobs", ("cv-adapter", "cvadapter")),
    "job-scout-headhunter": ("jobs", ("headhunter",)),
    "job-scout-job-reader": ("jobs", ("job-reader", "jobreader")),
    "trip-pilot-travel": ("travel", ("trip-advisor", "tripadvisor")),
}
RECOMMENDED = {
    "research": ("grounded-citations", "llm-wiki", "obsidian"),
    "assistant": ("email-inbox-triage", "meeting-action-items", "document-to-action-items", "llm-wiki", "obsidian"),
    "projectmanager": ("meeting-action-items", "document-to-action-items", "llm-wiki", "obsidian"),
    "writer": ("grounded-citations", "llm-wiki", "obsidian"),
    "developer": ("systematic-debugging", "test-driven-development", "llm-wiki"),
    "dev": ("systematic-debugging", "test-driven-development", "llm-wiki"),
    "branddesigner": ("grounded-citations", "llm-wiki", "obsidian"),
}
ESSENTIAL = {"hermes-agent"}


def _profiles():
    return {a["profile"]: a for a in roster.roster()["agents"]}


def _home(profile):
    if profile not in _profiles():
        raise ValueError("unknown agent profile")
    return roster._home(profile)


def _skill_directories(home):
    root = home / "skills"
    if not root.is_dir():
        return
    for first in sorted(root.iterdir()):
        if not first.is_dir() or first.is_symlink() or first.name.startswith("."):
            continue
        if (first / "SKILL.md").is_file():
            yield first
        else:
            for second in sorted(first.iterdir()):
                if (second.is_dir() and not second.is_symlink() and
                        not second.name.startswith(".") and (second / "SKILL.md").is_file()):
                    yield second


def _disabled(home):
    path = home / "config.yaml"
    if not path.is_file():
        return set()
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    if not isinstance(data, dict):
        raise ValueError("agent config is not a mapping")
    skills = data.get("skills") or {}
    if not isinstance(skills, dict):
        raise ValueError("agent skills config is not a mapping")
    values = skills.get("disabled") or []
    if isinstance(values, str):
        values = [values]
    if not isinstance(values, list):
        raise ValueError("agent disabled skills is not a list")
    return {str(value) for value in values if value}


def _save_disabled(home, disabled):
    path = home / "config.yaml"
    if not path.is_file() or path.is_symlink():
        raise ValueError("agent config is missing or linked")
    original = path.read_text(encoding="utf-8")
    try:
        from ruamel.yaml import YAML
    except ImportError:
        data = yaml.safe_load(original) or {}
        if not isinstance(data, dict):
            raise ValueError("agent config is not a mapping")
        if not isinstance(data.get("skills"), dict):
            data["skills"] = {}
        data["skills"]["disabled"] = sorted(disabled - ESSENTIAL)
        updated = yaml.safe_dump(data, sort_keys=False, allow_unicode=True)
    else:
        import io
        parser = YAML()
        data = parser.load(original) or {}
        if not isinstance(data, dict):
            raise ValueError("agent config is not a mapping")
        if not isinstance(data.get("skills") or {}, dict):
            raise ValueError("agent skills config is not a mapping")
        if not isinstance(data.get("skills"), dict):
            data["skills"] = {}
        data["skills"]["disabled"] = sorted(disabled - ESSENTIAL)
        output = io.StringIO()
        parser.dump(data, output)
        updated = output.getvalue()
    if updated != original:
        write_with_backup(path, updated)


def _stock_names(home):
    manifest = home / "skills" / ".bundled_manifest"
    if not manifest.is_file():
        return set()
    return {line.split(":", 1)[0].strip() for line in manifest.read_text(encoding="utf-8").splitlines() if ":" in line}


def _catalog_agent(profile, agent, library):
    # Membership was validated by the single roster snapshot in catalog().
    home = roster._home(profile)
    disabled = _disabled(home)
    stock = _stock_names(home)
    skills = []
    for directory in _skill_directories(home):
        name = directory.name
        skill_file = directory / "SKILL.md"
        if skill_file.is_symlink():
            continue
        description = ""
        try:
            head = skill_file.read_text(encoding="utf-8")[:8192]
            if head.startswith("---\n") and "\n---" in head[4:]:
                meta = yaml.safe_load(head[4:head.index("\n---", 4)]) or {}
                if isinstance(meta, dict):
                    description = str(meta.get("description") or "")[:240]
        except (OSError, yaml.YAMLError, ValueError):
            pass
        source = ("Hermes bundled" if name in stock else
                  "Vercel adaptation" if name == "web-design-guidelines" else
                  "Agency starter" if name in STARTERS else
                  "Agency library" if name in library else "Custom")
        skills.append({"name": name, "description": description,
                       "source": source,
                       "enabled": name not in disabled, "installed": True,
                       "essential": name in ESSENTIAL})
    installed = {item["name"] for item in skills}
    for name, item in library.items():
        if name not in installed:
            skills.append({"name": name, "description": item["description"],
                           "source": "Agency library", "enabled": False,
                           "installed": False, "essential": False})
    return {"profile": profile, "code": agent["code"], "name": agent["name"],
            "role": agent["role"], "skills": skills}


def catalog():
    profiles = list(_profiles().items())
    library = {item["name"]: item for item in skill_authoring.list_library()}
    # Azure Files metadata reads are latency bound. Bound parallelism rather
    # than serially scanning every profile or repeatedly rescanning the roster.
    with ThreadPoolExecutor(max_workers=min(8, len(profiles) or 1)) as pool:
        agents = list(pool.map(lambda item: _catalog_agent(item[0], item[1], library), profiles))
    return {"agents": agents, "starter_skills": [], "library": list(library.values()),
            "note": "Changes are available in new Hermes sessions. Connections still govern tool access."}


def assign(profile, skill, enabled):
    if not isinstance(profile, str) or not isinstance(skill, str) or type(enabled) is not bool:
        raise ValueError("profile, skill and enabled are required")
    home = _home(profile)
    names = {path.name for path in _skill_directories(home)}
    library = {item["name"] for item in skill_authoring.list_library()}
    if (skill not in names and (skill not in library or not enabled)) or skill in ESSENTIAL:
        raise ValueError("skill is not assignable for this agent")
    new_install = skill not in names
    disabled = _disabled(home)
    destination = home / "skills" / "agency" / skill
    if new_install:
        source = skill_authoring.LIBRARY / skill
        if (source.is_symlink() or not source.is_dir() or
                any(path.is_symlink() for path in source.rglob("*")) or
                any(path.is_symlink() for path in (home, home / "skills", destination.parent, destination))):
            raise ValueError("skill installation path is unsafe")
        destination.parent.mkdir(parents=True, exist_ok=True)
        try:
            shutil.copytree(source, destination)
        except Exception:
            if destination.exists():
                shutil.rmtree(destination)
            raise
    before = skill in disabled
    if enabled:
        disabled.discard(skill)
    else:
        disabled.add(skill)
    try:
        if before != (skill in disabled):
            _save_disabled(home, disabled)
    except Exception:
        if new_install:
            shutil.rmtree(destination)
        raise
    return {"profile": profile, "skill": skill, "enabled": enabled}


def _existing_names():
    return set(STARTERS) | {directory.name for profile in _profiles()
                            for directory in _skill_directories(_home(profile))}


def create_skill(title, description, instructions, files=None):
    return skill_authoring.create_skill(title, description, instructions,
                                        [] if files is None else files, _existing_names())


def upload_skills(files):
    return skill_authoring.upload_skills(files, _existing_names())


def apply_starter():
    installed, enabled = [], []
    for profile in _profiles():
        home = _home(profile)
        for name, (category, targets) in STARTERS.items():
            if profile not in targets and "*" not in targets:
                continue
            source = PACKS / name / "SKILL.md"
            if not source.is_file() or source.is_symlink():
                raise ValueError("approved starter asset is unavailable")
            destination = home / "skills" / category / name / "SKILL.md"
            if (destination.is_symlink() or destination.parent.is_symlink() or
                    destination.parent.parent.is_symlink() or destination.parent.parent.parent.is_symlink()):
                raise ValueError("starter destination is linked")
            if not destination.exists():
                write_with_backup(destination, source.read_text(encoding="utf-8"))
                installed.append({"profile": profile, "skill": name})
        disabled = _disabled(home)
        existing = {path.name for path in _skill_directories(home)}
        activate = ({name for name, (_, targets) in STARTERS.items() if profile in targets or "*" in targets}
                    | set(RECOMMENDED.get(profile, ()))) & existing & disabled
        if activate:
            _save_disabled(home, disabled - activate)
            enabled.extend({"profile": profile, "skill": name} for name in sorted(activate))
    return {"installed": installed, "enabled": enabled, "note": "Start a new Hermes session to use new skills."}


def register(route, ApiError):
    @route("GET", "/api/skills")
    def get_skills(req, query, body):
        try:
            return catalog()
        except ValueError as error:
            raise ApiError(409, str(error))

    @route("POST", "/api/skills")
    def post_create(req, query, body):
        try:
            return create_skill(body.get("title"), body.get("description"),
                                body.get("instructions"), body.get("files", []))
        except ValueError as error:
            raise ApiError(409 if "already exists" in str(error) else 400, str(error))
        except RuntimeError as error:
            raise ApiError(503, str(error))

    @route("POST", "/api/skills/import")
    def post_import(req, query, body):
        try:
            return {"skills": upload_skills(body.get("files"))}
        except ValueError as error:
            raise ApiError(409 if "already exists" in str(error) else 400, str(error))
        except RuntimeError as error:
            raise ApiError(503, str(error))

    @route("POST", "/api/skills/assign")
    def post_assign(req, query, body):
        try:
            return assign(body.get("profile"), body.get("skill"), body.get("enabled"))
        except ValueError as error:
            raise ApiError(400, str(error))

