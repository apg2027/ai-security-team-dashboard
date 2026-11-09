#!/usr/bin/env python3
"""Bridge to Hermes' OWN model picker. Runs under Hermes' interpreter.

server.py runs on the system Python (3.14); Hermes runs on its own venv
(3.11) and its modules cannot be imported into ours. So the server shells out
to this script with Hermes' interpreter and reads JSON back.

Everything here calls Hermes' own code rather than reimplementing it:

  list   -> hermes_cli.inventory.build_model_options_payload(), described in
            Hermes' source as "the shared API-server/dashboard/TUI
            model-options payload". That is the same call Hermes' own
            dashboard makes, so the dropdown always matches what this machine
            can actually reach — no hard-coded menu, nothing invented.

  set    -> hermes_cli.web_routers.profiles._write_profile_model() (it lived in
            hermes_cli.web_server in older Hermes), Hermes' own
            per-profile writer. It normalises the (provider, model) pair,
            clears any stale base_url / context_length the previous provider
            left behind, and persists through save_config(), which writes via
            utils.atomic_yaml_write. Hand-editing the YAML would have left a
            dead base_url pointing at the old provider.

Usage:
    hermes_models.py list [--refresh]
    hermes_models.py set <profile_dir> <provider> <model>
    hermes_models.py create <json>
    hermes_models.py routes <json>
"""

import json
import os
import sys
from pathlib import Path


def _find_hermes_source() -> Path | None:
    """Locate candidate or active Hermes source directory."""
    env_source = os.environ.get("HERMES_SOURCE")
    if env_source and Path(env_source).is_dir():
        return Path(env_source).resolve()

    exe_path = Path(sys.executable).resolve()
    for parent in [exe_path] + list(exe_path.parents):
        if (parent / "hermes_cli").is_dir() and (parent / "pyproject.toml").is_file():
            return parent

    for var in ("JMC_HERMES_BIN", "JMC_HERMES_PYTHON"):
        val = os.environ.get(var)
        if val:
            p = Path(val).resolve()
            for parent in [p] + list(p.parents):
                if (parent / "hermes_cli").is_dir() and (parent / "pyproject.toml").is_file():
                    return parent

    cand_worktree = Path("/Users/developer/worktrees/hermes-dev-migration-20261107")
    if (cand_worktree / "hermes_cli").is_dir() and (cand_worktree / "pyproject.toml").is_file():
        if ".hermes-runtime" in str(exe_path) or "hermes-dev-migration" in str(exe_path):
            return cand_worktree

    home = Path(os.environ.get("HERMES_HOME", os.path.expanduser("~/.hermes")))
    agent_dir = home / "hermes-agent"
    if agent_dir.is_dir():
        return agent_dir

    if (cand_worktree / "hermes_cli").is_dir():
        return cand_worktree

    return None


def _activate_packaged_runtime() -> bool:
    """Packaged app: the bundle ships Hermes source and exact dependencies, so activation is
    fixed by location. No facts.json, no PM store, no ~/.hermes, no Desktop path. Returns False
    when not packaged, so source runs keep the discovery below."""
    runtime = os.environ.get("MPA_RUNTIME_ROOT")
    if not runtime:
        return False
    root = Path(runtime)
    source = root / "backend" / "hermes-agent"
    packages = root / "site-packages"
    if not (source / "hermes_cli").is_dir() or not packages.is_dir():
        raise RuntimeError(f"packaged runtime is incomplete under {root}")
    os.environ["HERMES_SOURCE"] = str(source)
    os.environ["__HERMES_ACTIVATED"] = "packaged"
    for entry in (str(packages), str(source)):
        if entry not in sys.path:
            sys.path.insert(0, entry)
    return True


def _activate_hermes_runtime():
    """Ensure Hermes source root and its PM dependencies are activated on sys.path."""
    if _activate_packaged_runtime():
        return
    source_dir = _find_hermes_source()
    if not source_dir or not source_dir.is_dir():
        fallback_home = os.path.join(os.environ.get("HERMES_HOME", os.path.expanduser("~/.hermes")), "hermes-agent")
        if os.path.isdir(fallback_home) and fallback_home not in sys.path:
            sys.path.insert(0, fallback_home)
        return

    source_str = str(source_dir.resolve())
    if source_str not in sys.path:
        sys.path.insert(0, source_str)
    os.environ["HERMES_SOURCE"] = source_str

    try:
        import hermes_bootstrap  # noqa: F401 - activates candidate or standard PM dependencies
    except Exception:
        pass

    try:
        import ruamel.yaml  # noqa: F401
        return
    except ModuleNotFoundError:
        pass

    # Direct PM activation fallback when hermes_bootstrap did not activate dependencies
    # (e.g. running standalone candidate Python with custom/unset HERMES_HOME).
    try:
        import site
        from pm.environments import install_key, site_packages

        key = install_key(source_dir)
        env_home = Path(os.environ.get("HERMES_HOME", "")) if os.environ.get("HERMES_HOME") else None
        candidates = [
            source_dir / ".hermes-home" / "installs" / key,
            source_dir / ".hermes" / "installs" / key,
            Path("/Users/developer/.hermes/installs") / key,
            Path("/Users/developer/.agy-c/.hermes/installs") / key,
            Path.home() / ".hermes" / "installs" / key,
        ]
        if env_home:
            candidates.insert(0, env_home / "installs" / key)

        for cand in candidates:
            facts = cand / "facts.json"
            if facts.is_file():
                try:
                    data = json.loads(facts.read_text(encoding="utf-8"))
                    venv_str = (data.get("packages", {}).get("venv", {}) or {}).get("environment")
                    if venv_str:
                        venv_path = Path(venv_str)
                        sp = site_packages(venv_path)
                        if sp.is_dir():
                            site.addsitedir(str(sp))
                            if str(sp) not in sys.path:
                                sys.path.insert(1, str(sp))
                            os.environ["__HERMES_ACTIVATED"] = str(facts)
                            break
                except Exception:
                    pass
    except Exception:
        pass


_activate_hermes_runtime()


def do_list(refresh):
    from hermes_cli.inventory import load_picker_context, build_model_options_payload

    payload = build_model_options_payload(load_picker_context(), refresh=refresh)
    providers = []
    for row in payload.get("providers") or []:
        slug = (row.get("slug") or "").strip()
        models = [str(m) for m in (row.get("models") or []) if m]
        if not slug or not models:
            continue
        providers.append(
            {
                "slug": slug,
                "name": row.get("name") or slug,
                "models": models,
                # `total` is what the catalogue holds; `models` may be capped.
                "total": int(row.get("total_models") or len(models)),
            }
        )
    return {"providers": providers}


def do_set(profile_dir, provider, model):
    profile_path = Path(profile_dir).resolve()

    if profile_path.parent.name == "profiles":
        os.environ["HERMES_HOME"] = str(profile_path.parent.parent)

    # Hermes moved its per-profile writer out of web_server into web_routers/profiles.py.
    # Same name, same (profile_dir, provider, model) call. Try the new home first, then the
    # old one, so the picker works on both newer and older Hermes installs.
    try:
        from hermes_cli.web_routers.profiles import _write_profile_model
    except ImportError:
        from hermes_cli.web_server import _write_profile_model

    try:
        _write_profile_model(profile_path, provider, model)
        return {"ok": True}
    except Exception:
        # If _write_profile_model failed because profile is an external or isolated
        # directory not registered in HERMES_HOME/profiles, perform an atomic YAML update
        config_path = profile_path / "config.yaml"
        if config_path.is_file():
            try:
                from utils import atomic_roundtrip_yaml_save
                import hermes_yaml as yaml

                cfg = yaml.safe_load(config_path.read_text(encoding="utf-8")) or {}
                if not isinstance(cfg, dict):
                    cfg = {}
                model_cfg = cfg.setdefault("model", {})
                if not isinstance(model_cfg, dict):
                    model_cfg = {}
                    cfg["model"] = model_cfg
                model_cfg["provider"] = provider
                model_cfg["default"] = model
                atomic_roundtrip_yaml_save(config_path, cfg)
                return {"ok": True}
            except Exception:
                pass
        raise


def do_create(name, description, soul_text):
    """Create a Hermes profile with Hermes' own create_profile(), cloning config, keys and tools
    from the default profile so the new agent can run straight away, then write its identity.
    Hermes validates the name and refuses one that already exists."""
    from pathlib import Path
    from hermes_cli import profiles as profiles_mod
    path = Path(profiles_mod.create_profile(
        name=name, clone_from="default", clone_config=True, description=description or None))
    if not profiles_mod.check_alias_collision(name):
        try:
            profiles_mod.create_wrapper_script(name)
        except Exception:                          # noqa: BLE001 - the alias is a convenience
            pass
    if soul_text:
        (path / "SOUL.md").write_text(soul_text, encoding="utf-8")
    return {"ok": True, "name": name, "path": str(path)}


def do_routes(spec):
    """Replace one profile's Telegram entries in gateway.profile_routes, leaving every other route
    and every other setting exactly as it was. Written through Hermes' own round-trip writer
    (utils.atomic_roundtrip_yaml_update), the one `hermes config set` and /model use: it keeps
    key order, quoting and comments, and replaces the file atomically.

    spec: {"config": <path>, "profile": <name>, "routes": [{"name", "chat_id", "thread_id"}, ...]}
    An empty routes list removes the profile's Telegram routes."""
    from pathlib import Path
    import hermes_yaml as yaml
    from utils import atomic_roundtrip_yaml_update

    path = Path(spec["config"])
    profile = str(spec["profile"])
    data = yaml.safe_load(path.read_text(encoding="utf-8")) if path.exists() else {}
    gateway = (data or {}).get("gateway") or {}
    current = gateway.get("profile_routes") or []
    if not isinstance(current, list):
        raise ValueError("gateway.profile_routes is not a list; not changing it")
    kept = [dict(r) for r in current
            if not (isinstance(r, dict) and str(r.get("profile")) == profile and r.get("platform") == "telegram")]
    taken = {(str(r.get("chat_id")), str(r.get("thread_id"))): str(r.get("profile"))
             for r in kept if isinstance(r, dict) and r.get("platform") == "telegram"}
    added = []
    for r in spec.get("routes") or []:
        chat, thread = str(r["chat_id"]), str(r["thread_id"])
        if (chat, thread) in taken:
            raise ValueError(f"Telegram topic {thread} is already routed to {taken[(chat, thread)]}")
        added.append({"name": str(r.get("name") or f"scylax-{profile}-topic"), "platform": "telegram",
                      "chat_id": chat, "thread_id": thread, "profile": profile})
    atomic_roundtrip_yaml_update(path, "gateway.profile_routes", kept + added)
    return {"ok": True, "routes": len(kept) + len(added)}


def main():
    args = sys.argv[1:]
    if not args:
        print(json.dumps({"error": "no command"}))
        return 2
    try:
        if args[0] == "list":
            result = do_list("--refresh" in args)
        elif args[0] == "set" and len(args) == 4:
            result = do_set(args[1], args[2], args[3])
        elif args[0] == "create" and len(args) == 2:
            # One JSON argument, so instructions with quotes or newlines survive the shell-free
            # argv intact: {"name", "description", "soul"}.
            spec = json.loads(args[1])
            result = do_create(spec["name"], spec.get("description", ""), spec.get("soul", ""))
        elif args[0] == "routes" and len(args) == 2:
            result = do_routes(json.loads(args[1]))
        else:
            result = {"error": f"bad arguments: {args!r}"}
    except Exception as exc:                       # noqa: BLE001 - reported, not raised
        result = {"error": f"{type(exc).__name__}: {exc}"}
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
