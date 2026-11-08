#!/usr/bin/env python3
"""Add a plugin to plugins.enabled in config.yaml, idempotently.

Used when `hermes plugins enable` is unavailable or fails. Installing the plugin FILES is not
enough: Hermes only loads what config.yaml lists.

    enable_plugin.py <config.yaml> <plugin-name>

Works with whatever this python has. The Hermes Docker image ships ruamel.yaml in its venv and no
PyYAML anywhere, so a PyYAML-only version of this script could never run there; with neither
library it edits the file as text, and refuses any shape it does not recognise.
"""
import pathlib
import re
import sys


def _with_pyyaml(path, name):
    import yaml
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    plugins = data.get("plugins") or {}
    enabled = plugins.get("enabled") or []
    if name in enabled:
        return False
    plugins["enabled"] = enabled + [name]
    plugins.setdefault("disabled", [])
    data["plugins"] = plugins
    path.write_text(yaml.safe_dump(data, sort_keys=False), encoding="utf-8")
    return True


def _with_ruamel(path, name):
    from ruamel.yaml import YAML
    y = YAML()                                  # round trip: comments and order survive
    with path.open(encoding="utf-8") as fh:
        data = y.load(fh) or {}
    if data.get("plugins") is None:
        data["plugins"] = {}
    plugins = data["plugins"]
    if plugins.get("enabled") is None:
        plugins["enabled"] = []
    if name in plugins["enabled"]:
        return False
    plugins["enabled"].append(name)
    if "disabled" not in plugins:
        plugins["disabled"] = []
    with path.open("w", encoding="utf-8") as fh:
        y.dump(data, fh)
    return True


def _as_text(path, name):
    lines = path.read_text(encoding="utf-8").splitlines()
    top = [i for i, l in enumerate(lines) if re.match(r"plugins:\s*(#.*)?$", l)]
    if not top:
        if any(l.startswith("plugins:") for l in lines):
            raise ValueError("plugins: is written inline; not editing that by hand")
        lines += ["plugins:", "  enabled:", "    - " + name]
        path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return True
    start = top[0] + 1
    end = start
    while end < len(lines) and (not lines[end].strip() or lines[end][:1] in (" ", "\t")):
        end += 1
    block = lines[start:end]
    for j, l in enumerate(block):
        m = re.match(r"(\s+)enabled:\s*(.*)$", l)
        if not m:
            continue
        indent, rest = m.group(1), m.group(2).split("#")[0].strip()
        if rest in ("", "[]"):
            items = []
            k = j + 1
            while k < len(block) and re.match(r"\s+-\s", block[k]):
                items.append(block[k].split("-", 1)[1].strip().strip("'\""))
                k += 1
            if name in items:
                return False
            item_indent = (re.match(r"(\s+)-", block[j + 1]).group(1) if items else indent + "  ")
            block[j] = indent + "enabled:"
            block.insert(j + 1 + len(items), item_indent + "- " + name)
            lines[start:end] = block
            path.write_text("\n".join(lines) + "\n", encoding="utf-8")
            return True
        raise ValueError("plugins.enabled is written inline; not editing that by hand")
    indent = re.match(r"(\s+)", next((l for l in block if l.strip()), "  ")).group(1)
    lines.insert(start, indent + "enabled:")
    lines.insert(start + 1, indent + "  - " + name)
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return True


def main():
    if len(sys.argv) != 3:
        print("usage: enable_plugin.py <config.yaml> <plugin-name>", file=sys.stderr)
        return 2
    path, name = pathlib.Path(sys.argv[1]), sys.argv[2]
    if not path.is_file():
        print(f"no such config: {path}", file=sys.stderr)
        return 1
    for how in (_with_pyyaml, _with_ruamel, _as_text):
        try:
            changed = how(path, name)
        except ImportError:
            continue
        except Exception as e:
            print(f"could not edit {path}: {e}", file=sys.stderr)
            return 1
        print(f"plugins.enabled += {name}" if changed else f"{name} already enabled")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
