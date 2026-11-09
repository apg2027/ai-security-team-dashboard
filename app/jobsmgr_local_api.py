"""Runs the JobsMgr backend on this Mac, as its one local user, with no login.

Started by jobsmgr_bridge with the backend's own virtualenv. The backend checkout is not modified: this
imports it, swaps its login dependency, and serves it on loopback.

The checkout's config holds live keys, and its loader lets .env overwrite the process environment. So that
loader is blocked, and only the keys in ALLOWED_KEYS are passed on. The database is fixed here on purpose:
nothing can point this no-login server at a hosted database, and Stripe, email and Telegram have no
credentials to act with.

AI features use the same Hermes models as the dashboard, through the `hermes chat` command. CVs and job
adverts are untrusted text, so every call runs with no tools: the model can only answer, never act.
"""
import json
import os
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

# Taken before isolate_configuration() clears the environment: Hermes needs what the dashboard gave it.
HERMES_ENVIRONMENT = dict(os.environ)

BACKEND = Path(os.environ.get("JOBSMGR_BACKEND_DIR") or Path.home() / "LinkedIn-Job-Scout" / "backend")
DATABASE_NAME = "jobsmgr_local"
DATABASE_URL = f"postgresql:///{DATABASE_NAME}"     # the local Postgres socket; no host can be supplied
PORT = 8979
OWNER_SUB = "local|owner"
HERMES_ATTEMPT_SECONDS = 85             # two attempts stay inside the bridge's 180s limit for AI routes
# Google's model sometimes stalls for minutes with no output, and a retry usually answers quickly. Hermes
# otherwise waits 180s. This is the value voice_runtime.py uses for the same stall.
HERMES_STALL_RETRY_SECONDS = "20"
# "none" names no toolset, so no tool is offered. Tagged "tool" so these stay out of your chat history.
HERMES_ARGUMENTS = (
    "chat", "--query-file", "-", "--format", "stream-json", "--toolsets", "none", "--max-turns", "1",
    "--ignore-rules", "--reasoning", "none", "--source", "tool",
)
# Job search and LinkedIn scraping. Each only runs when you press something in the app.
ALLOWED_KEYS = (
    "ADZUNA_APP_ID", "ADZUNA_APP_KEY", "JOOBLE_API_KEY", "BRIGHTDATA_API_TOKEN", "BRIGHTDATA_UNLOCKER_ZONE", "BRIGHTDATA_BROWSER_ZONE", "BRIGHTDATA_BROWSER_API_WS_URL",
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
    os.environ.update({"DATABASE_URL": DATABASE_URL, "ENVIRONMENT": "development", "ENABLE_MAGIC_UPLOAD_API": "1"})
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


def _hermes_answer(prompt):
    """One question to the default Hermes model, with no tools. Raises RuntimeError if there is no answer."""
    binary = HERMES_ENVIRONMENT.get("JMC_HERMES_BIN") or str(Path(__file__).resolve().parent.parent / "scripts" / "local-bin" / "hermes")
    environment = {**HERMES_ENVIRONMENT, "HERMES_STREAM_STALE_TIMEOUT": HERMES_STALL_RETRY_SECONDS}
    for attempt in range(2):
        try:
            completed = subprocess.run(
                [binary, *HERMES_ARGUMENTS], input=prompt, capture_output=True, text=True, encoding="utf-8",
                errors="replace", timeout=HERMES_ATTEMPT_SECONDS, cwd=tempfile.gettempdir(), env=environment,
            )
            break
        except subprocess.TimeoutExpired:
            if attempt:
                raise RuntimeError("Hermes took too long to answer. Please try again.") from None
        except OSError as exc:
            raise RuntimeError(f"Hermes could not be started ({type(exc).__name__})") from exc
    result = None
    for line in completed.stdout.splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue                            # Hermes prints a plain warning about the "none" toolset
        if isinstance(event, dict) and event.get("type") == "result":
            result = event
    answer = str((result or {}).get("text") or "").strip()
    if completed.returncode != 0 or not result or result.get("exit_code") != 0 or not answer:
        raise RuntimeError("Hermes did not return an answer")
    return answer


def _parse_json(answer):
    text = answer.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[-1].rsplit("```", 1)[0]
    try:
        return json.loads(text)
    except ValueError:
        return json.loads(text[text.index("{"):text.rindex("}") + 1])


def hermes_generate_response(system_prompt, user_prompt, temperature=0.7, max_tokens=1000):
    return {"text": _hermes_answer(f"{system_prompt}\n\n{user_prompt}"), "tokens_used": 0, "model": "hermes"}


def hermes_generate_structured_response(system_prompt, user_prompt, response_schema, temperature=0.3, max_tokens=2000):
    schema = json.dumps(response_schema.get("schema", response_schema))
    prompt = (f"{system_prompt}\n\n{user_prompt}\n\nReply with only one JSON object matching this JSON Schema, "
              f"with no commentary and no markdown:\n{schema}")
    for attempt in range(2):
        answer = _hermes_answer(prompt)
        try:
            return {"parsed": _parse_json(answer), "tokens_used": 0, "model": "hermes"}
        except ValueError:
            if attempt:
                raise RuntimeError("Hermes did not return valid JSON") from None


def use_hermes_models():
    """Must run before the backend's routes are imported, since they copy these two names at import."""
    import lib.openai_client
    lib.openai_client.generate_response = hermes_generate_response
    lib.openai_client.generate_structured_response = hermes_generate_structured_response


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
    from fastapi import Depends, Request

    import job_postings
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

    @app.post("/api/v1/jobs/{job_id}/posting")
    def fetch_job_posting(job_id: uuid.UUID, user: dict = Depends(get_current_user)) -> dict:
        return job_postings.retrieve(str(job_id), user["profile_id"])

    return app


def main():
    isolate_configuration()
    use_hermes_models()
    correct_migrations()
    ensure_database()
    import uvicorn
    uvicorn.run(build_app(), host="127.0.0.1", port=PORT, log_level="warning")


if __name__ == "__main__":
    main()
