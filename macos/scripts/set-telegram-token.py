#!/usr/bin/env python3
"""Connects a new Telegram bot to the packaged app.

Run it in Terminal: python3 macos/scripts/set-telegram-token.py
The token is typed at a hidden prompt, so it stays out of your shell history and off the command line. It is
checked with Telegram, then stored in the app's own Hermes home. Existing files are backed up first.
Quit and reopen the app afterwards; it starts its gateway at launch.
"""
import getpass
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

SUPPORT = Path.home() / "Library" / "Application Support" / "My Personal Assistant"
HERMES_HOME = SUPPORT / "hermes"
ORIGINAL_ENV = Path.home() / ".hermes" / ".env"
MARKER = SUPPORT / "gateway-enabled"
TOKEN_RE = re.compile(r"^\d{5,}:[A-Za-z0-9_-]{30,}$")
USERS_RE = re.compile(r"^\d+(,\d+)*$")


class SetupError(Exception):
    pass


def env_value(text, name):
    for line in text.splitlines():
        if line.lstrip().startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        if key.strip() == name:
            return value.strip().strip("\"'")
    return ""


def update_env(text, token, allowed_users):
    """Sets the new bot and turns off the copied API server, whose port belongs to another Hermes install."""
    wanted = {"TELEGRAM_BOT_TOKEN": token, "TELEGRAM_ALLOWED_USERS": allowed_users, "API_SERVER_ENABLED": "false"}
    written = set()
    lines = []
    for line in text.splitlines():
        name = line.split("=", 1)[0].strip() if "=" in line and not line.lstrip().startswith("#") else ""
        if name in wanted:
            if name not in written:
                lines.append(f"{name}={wanted[name]}")
                written.add(name)
        elif name == "TELEGRAM_HOME_CHANNEL":
            lines.append("# " + line)  # belongs to the old bot; send /sethome to the new one
        else:
            lines.append(line)
    lines += [f"{name}={value}" for name, value in wanted.items() if name not in written]
    return "\n".join(lines) + "\n"


def set_platform(text, platform, enabled):
    pattern = re.compile(rf"(?m)^(platforms:\n(?:[ \t]+.*\n)*?[ \t]+{re.escape(platform)}:\n[ \t]+enabled:[ \t]*)(?:true|false)[ \t]*$")
    updated, count = pattern.subn(lambda match: match.group(1) + ("true" if enabled else "false"), text, count=1)
    if count != 1:
        raise SetupError(f"could not find the {platform} setting in config.yaml")
    return updated


def update_config(text):
    return set_platform(set_platform(text, "telegram", True), "api_server", False)


def bot_name(token):
    """Asks Telegram who this token belongs to. Errors never include the URL, which contains the token."""
    try:
        with urllib.request.urlopen(f"https://api.telegram.org/bot{token}/getMe", timeout=20) as response:
            body = json.load(response)
    except urllib.error.HTTPError as error:
        raise SetupError(f"Telegram refused that token (HTTP {error.code})") from None
    except (urllib.error.URLError, OSError, ValueError):
        raise SetupError("could not reach Telegram to check the token") from None
    username = (body.get("result") or {}).get("username") if body.get("ok") else ""
    if not username:
        raise SetupError("Telegram did not recognise that token")
    return username


def write_private(path, text):
    descriptor, temporary = tempfile.mkstemp(dir=path.parent, prefix=path.name + ".")
    try:
        os.fchmod(descriptor, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            handle.write(text)
        os.replace(temporary, path)
    except BaseException:
        os.unlink(temporary)
        raise


def main():
    env_path, config_path = HERMES_HOME / ".env", HERMES_HOME / "config.yaml"
    if not env_path.is_file() or not config_path.is_file():
        raise SetupError("the app's Hermes settings were not found; open the app once first")
    env_text, config_text = env_path.read_text(encoding="utf-8"), config_path.read_text(encoding="utf-8")

    token = getpass.getpass("Paste the new bot's token from BotFather (hidden): ").strip()
    if not TOKEN_RE.match(token):
        raise SetupError("that does not look like a bot token")
    if ORIGINAL_ENV.is_file() and env_value(ORIGINAL_ENV.read_text(encoding="utf-8"), "TELEGRAM_BOT_TOKEN") == token:
        raise SetupError("that is your original Hermes bot; create a new one so the two do not compete")
    username = bot_name(token)
    print(f"Telegram confirms this bot is @{username}.")

    current = env_value(env_text, "TELEGRAM_ALLOWED_USERS")
    prompt = f"Telegram user IDs allowed to command it [{current}]: " if current else "Your numeric Telegram user ID: "
    allowed = input(prompt).strip().replace(" ", "") or current
    if not USERS_RE.match(allowed):
        raise SetupError("enter numeric Telegram user IDs, separated by commas")

    new_env, new_config = update_env(env_text, token, allowed), update_config(config_text)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    write_private(env_path.with_name(f".env.pre-telegram-{stamp}"), env_text)
    write_private(config_path.with_name(f"config.yaml.pre-telegram-{stamp}"), config_text)
    write_private(env_path, new_env)
    write_private(config_path, new_config)
    MARKER.write_text("1\n", encoding="utf-8")

    print(f"\nDone. Quit and reopen AI Security Team Dashboard, then send /start to @{username}.")
    print("The bot answers only while the app is open.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except SetupError as error:
        print(f"Nothing was changed: {error}.", file=sys.stderr)
        sys.exit(1)
    except (KeyboardInterrupt, EOFError):
        print("\nCancelled. Nothing was changed.", file=sys.stderr)
        sys.exit(1)
