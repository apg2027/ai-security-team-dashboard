"""Keep every crew member's Hermes config.yaml pointing at this app, its hook and its documents.

Runs when the dashboard starts and after connection assignments change. Three repairs, each a no-op when
the config is already right, and every rewrite keeps the previous file in the Versions backups:

1. App paths. Connection helpers and the connection guard are written with the bundle's absolute path.
   Renaming or moving the app ("My Personal Assistant.app" became "SCYLAX - AI Security Dashboard.app")
   left every agent pointing at a bundle that no longer exists, so those tools failed to start. Any
   `<missing>.app/Contents/Resources/runtime/` is rewritten to the running bundle's runtime.
2. The Composio lock hook. Agents copied from the original install run ~/.hermes/agent-hooks/tools-lock.sh,
   which refused any tool call whose TEXT mentioned Composio, file writes included. That original is never
   changed; this app installs its own copy (hooks/tools-lock.sh) into its Hermes home and points the hook
   there, keeping the original grants file argument.
3. A managed block at the end of `agent.system_prompt` saying where the agent's Library shelf is (and the
   Obsidian vault, when assigned). Kanban workers, cron jobs and Telegram start Hermes themselves and never
   receive the dashboard's per-turn note, so without this they cannot find the documents. Any text the
   owner wrote in `agent.system_prompt` is kept above the block.
"""
import os
import re
import shlex
import shutil
from pathlib import Path

import yaml

from resource_files import write_with_backup

ROOT = Path(__file__).resolve().parent
LOCK_SOURCE = ROOT / "hooks" / "tools-lock.sh"
ORIGINAL_LOCK = Path.home() / ".hermes" / "agent-hooks" / "tools-lock.sh"
BLOCK_START = "[Scylax: documents and knowledge base - maintained by the dashboard]"
BLOCK_END = "[/Scylax]"
_BLOCK = re.compile(r"\n*" + re.escape(BLOCK_START) + r".*?" + re.escape(BLOCK_END) + r"\n*", re.S)
# A bundle path inside a command string: starts the string or follows a space or quote.
_BUNDLE = re.compile(r"(?<![^\s'\"])(/[^'\"\n]*?\.app)/Contents/Resources/runtime/")


def owner_prompt(text):
    """`agent.system_prompt` without the managed block: what the owner wrote themselves."""
    return _BLOCK.sub("\n\n", text or "").strip()


def with_block(text, managed):
    """The owner's prompt followed by the managed block (or just the owner's prompt when there is none)."""
    mine = owner_prompt(text)
    if not managed:
        return mine
    block = f"{BLOCK_START}\n{managed.strip()}\n{BLOCK_END}"
    return f"{mine}\n\n{block}" if mine else block


def _fix_bundle(value, bundle):
    def swap(match):
        old = match.group(1)
        if old == str(bundle) or Path(old).exists():
            return match.group(0)
        return f"{bundle}/Contents/Resources/runtime/"
    return _BUNDLE.sub(swap, value)


def _walk(node, fix):
    """Apply `fix` to every string in a parsed YAML tree; True if anything changed."""
    changed = False
    if isinstance(node, dict):
        for key, value in node.items():
            if isinstance(value, str):
                new = fix(value)
                if new != value:
                    node[key], changed = new, True
            elif _walk(value, fix):
                changed = True
    elif isinstance(node, list):
        for i, value in enumerate(node):
            if isinstance(value, str):
                new = fix(value)
                if new != value:
                    node[i], changed = new, True
            elif _walk(value, fix):
                changed = True
    return changed


def _repoint_lock(command, lock):
    """The hook command with the original tools-lock.sh swapped for this app's copy; unchanged otherwise."""
    try:
        argv = shlex.split(command)
    except ValueError:
        return command
    if not argv or Path(os.path.expanduser(argv[0])) != ORIGINAL_LOCK:
        return command
    return shlex.join([str(lock), *argv[1:]])


def repair(config, managed, bundle=None, lock=None):
    """Repair one parsed config in place. Returns True when it changed."""
    changed = False
    if bundle is not None:
        changed |= _walk(config, lambda value: _fix_bundle(value, bundle))
    if lock is not None:
        for entry in ((config.get("hooks") or {}).get("pre_tool_call") or []):
            if isinstance(entry, dict) and isinstance(entry.get("command"), str):
                new = _repoint_lock(entry["command"], lock)
                if new != entry["command"]:
                    entry["command"], changed = new, True
    agent = config.get("agent")
    if agent is None:
        agent = config["agent"] = {}
    if isinstance(agent, dict):
        current = agent.get("system_prompt") or ""
        if isinstance(current, str):
            wanted = with_block(current, managed)
            if wanted != current.strip():
                if wanted:
                    agent["system_prompt"] = wanted
                else:
                    agent.pop("system_prompt", None)
                if wanted or current:
                    changed = True
        if not agent:
            config.pop("agent", None)
    return changed


def install_lock(hermes_home):
    """Copy hooks/tools-lock.sh into this Hermes home; None for the original ~/.hermes or a missing source."""
    home = Path(hermes_home)
    if not LOCK_SOURCE.is_file() or home.resolve() == ORIGINAL_LOCK.parents[1].resolve():
        return None
    target = home / "agent-hooks" / "tools-lock.sh"
    source = LOCK_SOURCE.read_bytes()
    if not target.is_file() or target.read_bytes() != source:
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.is_file():
            shutil.copy2(target, target.with_name(target.name + ".before-scylax"))
        target.write_bytes(source)
    target.chmod(0o755)
    return target


def sync(members, managed_for, hermes_home, runtime_root=None):
    """Repair each member's config.yaml. Returns the profile keys that were rewritten."""
    bundle = Path(runtime_root).parents[2] if runtime_root else None
    lock = install_lock(hermes_home)
    rewritten = []
    for member in members:
        path = Path(member["home"]) / "config.yaml"
        if not path.is_file() or path.is_symlink():
            continue
        try:
            config = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        except (OSError, yaml.YAMLError):
            continue
        if not isinstance(config, dict):
            continue
        if repair(config, managed_for(member), bundle=bundle, lock=lock):
            write_with_backup(path, yaml.safe_dump(config, sort_keys=False, allow_unicode=True))
            rewritten.append(member["key"])
    return rewritten
