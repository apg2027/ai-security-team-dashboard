"""Runs the JobsMgr backend on this Mac, as its one local user, with no login.

Started by jobsmgr_bridge with the backend's own virtualenv. The backend checkout is not modified: this
imports it, swaps its login dependency, and serves it on loopback.

The checkout's config holds live keys, and its loader lets .env overwrite the process environment. So that
loader is blocked, and only the keys in ALLOWED_KEYS are passed on. The database is fixed here on purpose:
nothing can point this no-login server at a hosted database, and Stripe, email and Telegram have no
credentials to act with.
"""
import json
import os
import sys
from pathlib import Path

BACKEND = Path(os.environ.get("JOBSMGR_BACKEND_DIR") or Path.home() / "LinkedIn-Job-Scout" / "backend")
DATABASE_NAME = "jobsmgr_local"
DATABASE_URL = f"postgresql:///{DATABASE_NAME}"     # the local Postgres socket; no host can be supplied
PORT = 8979
OWNER_SUB = "local|owner"
# Job search, LinkedIn scraping and AI scoring/tailoring. Each only runs when you press something in the app.
ALLOWED_KEYS = (
    "ADZUNA_APP_ID", "ADZUNA_APP_KEY", "JOOBLE_API_KEY", "AZURE_OPENAI_ENDPOINT", "AZURE_OPENAI_API_KEY",
    "AZURE_OPENAI_AUTH_MODE", "AZURE_OPENAI_DEPLOYMENT", "AZURE_OPENAI_API_VERSION", "AZURE_OPENAI_BASE_URL",
    "BRIGHTDATA_API_TOKEN", "BRIGHTDATA_UNLOCKER_ZONE", "BRIGHTDATA_BROWSER_ZONE", "BRIGHTDATA_BROWSER_API_WS_URL",
    "BRIGHTDATA_BROWSER_API_HOST", "BRIGHTDATA_BROWSER_API_PORT", "BRIGHTDATA_BROWSER_API_USERNAME",
    "BRIGHTDATA_BROWSER_API_PASSWORD", "BRIGHTDATA_LINKEDIN_PROFILES_DATASET_ID", "LINKEDIN_JOBS_PROVIDER",
    "THEIRSTACK_API_TOKEN",
)
KEPT_ENVIRONMENT = ("PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "PYTHONDONTWRITEBYTECODE")
MUST_BE_EMPTY = (
    "stripe_secret_key", "stripe_webhook_secret", "resend_api_key",
    "brightdata_billing_api_token", "telegram_bot_token", "hermes_agent_token", "sentry_dsn", "redis_url", "key_vault_url",
    "auth0_mgmt_client_secret", "azure_storage_account_key", "azure_storage_connection_string",
)


def isolate_configuration():
    """Leaves the backend able to see only the allowed keys and the local database."""
    import dotenv
    allowed = {}
    for source in (BACKEND / ".env", Path.home() / ".jobsmgr" / ".env"):    # the personal file wins
        allowed.update({key: value for key, value in dotenv.dotenv_values(source).items()
                        if key in ALLOWED_KEYS and value})
    kept = {key: os.environ[key] for key in KEPT_ENVIRONMENT if key in os.environ}
    os.environ.clear()
    os.environ.update(kept)
    os.environ.update(allowed)
    os.environ.update({"DATABASE_URL": DATABASE_URL, "ENVIRONMENT": "development"})
    if "THEIRSTACK_API_TOKEN" not in allowed:       # without a key its boards would error instead of being skipped
        os.environ["DISABLE_THEIRSTACK"] = "1"

    silent = lambda *args, **kwargs: False  # noqa: E731
    dotenv.load_dotenv = silent
    dotenv.main.load_dotenv = silent

    # lib.config builds its settings on import, and would ask Azure Key Vault if this file names one.
    try:
        local_values = json.loads((BACKEND / "local.settings.json").read_text()).get("Values", {})
    except (OSError, ValueError):
        local_values = {}
    if local_values.get("KEY_VAULT_URL"):
        sys.exit("local.settings.json names a Key Vault; refusing to start with hosted configuration.")

    sys.path.insert(0, str(BACKEND))
    os.chdir(BACKEND)
    import lib.config
    lib.config._load_local_settings = lambda: {}
    lib.config.settings = lib.config.load_settings()

    settings = lib.config.settings
    if settings.database_url != DATABASE_URL or any(getattr(settings, name) for name in MUST_BE_EMPTY):
        sys.exit("Backend configuration was not isolated; refusing to start.")


def correct_migrations():
    """Migration 022 declares a TEXT key referencing a UUID column, so it can't build a new database.
    The hosted database predates that, which is why it never surfaced. Corrected in memory, for this one only."""
    import lib.migrations
    split = lib.migrations._split_statements
    wrong = "profile_id       TEXT PRIMARY KEY REFERENCES ljs_user_profile(id)"
    right = "profile_id       UUID PRIMARY KEY REFERENCES ljs_user_profile(id)"
    lib.migrations._split_statements = lambda sql: [statement.replace(wrong, right) for statement in split(sql)]

    # The profile API reads this column, but no migration creates it; hosted, it was added by hand.
    run = lib.migrations.run_all_migrations

    def run_and_complete():
        run()
        import psycopg
        with psycopg.connect(DATABASE_URL) as connection:
            connection.execute("ALTER TABLE ljs_user_profile ADD COLUMN IF NOT EXISTS base_cover_letter_markdown TEXT")

    lib.migrations.run_all_migrations = run_and_complete


def ensure_database():
    import psycopg
    with psycopg.connect("postgresql:///postgres", autocommit=True, connect_timeout=5) as connection:
        exists = connection.execute("SELECT 1 FROM pg_database WHERE datname = %s", (DATABASE_NAME,)).fetchone()
        if not exists:
            connection.execute(f'CREATE DATABASE "{DATABASE_NAME}"')


def build_app():
    from fastapi import Request

    from api.deps import get_current_user
    from lib.db import fetch_one
    from main import app

    owner_id = {}

    def local_user(request: Request) -> dict:
        """Stands in for get_current_user. A system account has no quota, plan or welcome email."""
        if "id" not in owner_id:
            row = fetch_one(
                """INSERT INTO ljs_user_profile
                       (auth0_sub, email, full_name, username, password_hash, role, trial_started_at, is_system_account)
                   VALUES (%s, 'owner@localhost', 'You', 'owner@localhost', 'no-login', 'user', NOW(), TRUE)
                   ON CONFLICT (username) DO UPDATE SET is_system_account = TRUE
                   RETURNING id""",
                (OWNER_SUB,),
            )
            owner_id["id"] = str(row["id"])
        request.state.profile_id = owner_id["id"]
        return {
            "profile_id": owner_id["id"], "email": "owner@localhost", "name": "You", "given_name": "", "family_name": "",
            "picture": "", "role": "user", "is_system_account": True, "acquisition_source": None, "beta_tag": None,
            "auth_type": "local", "auth0_sub": OWNER_SUB,
        }

    app.dependency_overrides[get_current_user] = local_user
    return app


def main():
    isolate_configuration()
    correct_migrations()
    ensure_database()
    import uvicorn
    uvicorn.run(build_app(), host="127.0.0.1", port=PORT, log_level="warning")


if __name__ == "__main__":
    main()
