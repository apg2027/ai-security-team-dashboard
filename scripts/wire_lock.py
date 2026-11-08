#!/usr/bin/env python3
"""Register the mail/calendar lock as a REAL Hermes shell hook.

Run with the Hermes venv python (it has pyyaml).  Args:

    wire_lock.py <hermes_home> <hook_script_path> <profile> [<profile> ...]

Why this exists
---------------
The installer wrote `agent-hooks/no-personal-services.sh` to disk, printed
"DEV and RESEARCH are locked out", and the Docs view told the buyer the block
happens "at the tool-call layer, not merely instructed to stay away".  None of
that was true: Hermes only runs shell hooks that are declared in a `hooks:`
block in a config.yaml, and nothing ever wrote one.  `hermes hooks list`
reported "No shell hooks configured" on every install, so DEV and RESEARCH
could read the owner's mail whenever the model felt helpful.

Two keys are needed, and both matter:

  hooks.pre_tool_call[]   the declaration itself.  `pre_tool_call` is the only
                          blocking event Hermes offers.  `fail_closed: true` asks
                          for a hook that ERRORS to refuse the call rather than
                          wave it through - but only Hermes >= 0.20 reads that key
                          (0.19's shell_hooks.py has no mention of it and treats
                          an error or timeout as ALLOW).  On those versions the
                          lock is best-effort, so this script says so out loud
                          instead of letting the installer claim otherwise.
  hooks_auto_accept       shell hooks are gated by a first-use consent
                          allowlist.  Without this the hook silently does not
                          register on a non-interactive run, which is exactly
                          the "it must be APPROVED once before it bites - until
                          then it is an open door" caveat the installer used to
                          print.  Scoped to the two locked profiles only.

No matcher is set on purpose: the script decides for itself, by inspecting the
whole payload, and a tool-name regex here would just be a second place to keep
in step.
"""
import os
import shutil
import sys
import time

try:
    import yaml
except ImportError:                                  # pragma: no cover
    print("ERROR: pyyaml not available — run me with the Hermes venv python")
    sys.exit(1)


def wire(config_path, hook_cmd):
    """Add the hook to one config.yaml. Returns 'added' | 'already' | 'created'."""
    existing = {}
    state = "created"
    if os.path.exists(config_path):
        state = "added"
        with open(config_path, "r", encoding="utf-8") as handle:
            existing = yaml.safe_load(handle) or {}
        if not isinstance(existing, dict):
            existing = {}

    hooks = existing.get("hooks")
    if not isinstance(hooks, dict):
        hooks = {}
    entries = hooks.get("pre_tool_call")
    if not isinstance(entries, list):
        entries = []

    # Idempotent for the ENTRY, but the consent flag is re-asserted either way: returning early
    # here meant a config that had the hook but had lost `hooks_auto_accept` could never be
    # repaired by a re-run, and the hook then silently does not register at all.
    already = any(isinstance(e, dict) and str(e.get("command", "")).strip() == hook_cmd
                  for e in entries)
    if already:
        if existing.get("hooks_auto_accept") is True:
            return "already"                       # nothing to write, so no backup either
        existing["hooks_auto_accept"] = True
        with open(config_path, "w", encoding="utf-8") as handle:
            yaml.safe_dump(existing, handle, sort_keys=False, default_flow_style=False)
        return "repaired"

    entries.append({
        "command": hook_cmd,
        "timeout": 10,
        "fail_closed": True,
    })
    # a copy aside, now that we know we are writing (a no-op run used to leave one every time)
    if os.path.exists(config_path):
        shutil.copy(config_path, "%s.bak.jmc.%s" % (config_path, time.strftime("%Y%m%d_%H%M%S")))
    hooks["pre_tool_call"] = entries
    existing["hooks"] = hooks
    existing["hooks_auto_accept"] = True

    with open(config_path, "w", encoding="utf-8") as handle:
        yaml.safe_dump(existing, handle, sort_keys=False, default_flow_style=False)
    return state


def main():
    if len(sys.argv) < 4:
        print("usage: wire_lock.py <hermes_home> <hook_script> <profile> [...]")
        return 2
    hermes_home, hook_cmd, profiles = sys.argv[1], sys.argv[2], sys.argv[3:]
    if not os.path.exists(hook_cmd):
        print("  the lock script is missing (%s) — nothing wired" % hook_cmd)
        return 1
    if not os.access(hook_cmd, os.X_OK):
        os.chmod(hook_cmd, 0o755)

    # Does this Hermes honour fail_closed? 0.19 does not: an error or a timeout in the hook is
    # treated as ALLOW, so the lock is best-effort there and the buyer deserves to know.
    strict = False
    for candidate in (os.path.join(hermes_home, "hermes-agent", "agent", "shell_hooks.py"),
                      "/usr/local/lib/hermes-agent/agent/shell_hooks.py"):
        try:
            with open(candidate, "r", encoding="utf-8") as handle:
                strict = "fail_closed" in handle.read()
            break
        except OSError:
            continue

    failures = 0
    for profile in profiles:
        # SCYLAX is the DEFAULT profile, and Hermes keeps its config in the root config.yaml -
        # there is no profiles/default directory. Asking for it by name used to report "has no
        # profile directory" and count a failure, which is how the allowlist for SCYLAX would
        # have silently not been wired at all.
        if profile in ("default", ""):
            cfg_path = os.path.join(hermes_home, "config.yaml")
        else:
            pdir = os.path.join(hermes_home, "profiles", profile)
            if not os.path.isdir(pdir):
                print("  %s has no profile directory — skipped" % profile.upper())
                failures += 1
                continue
            cfg_path = os.path.join(pdir, "config.yaml")
        try:
            result = wire(cfg_path, hook_cmd)
        except Exception as exc:                     # noqa: BLE001
            print("  could not lock %s: %s" % (profile.upper(), exc))
            failures += 1
            continue
        print("  %s: mail/calendar lock %s"
              % (profile.upper(), {"already": "already in place",
                                   "repaired": "re-armed (consent flag restored)"}.get(result, "registered")))
    if not strict:
        print("  NOTE: this Hermes does not support fail_closed, so if the lock script is ever")
        print("        removed or times out the call is ALLOWED. Upgrade Hermes for a hard lock.")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
