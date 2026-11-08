#!/usr/bin/env bash
# The database lives beside THIS SCRIPT, always — not in whatever directory the
# caller happened to be in. Python is fed from a heredoc, so inside it __file__
# is "<stdin>" and Path("<stdin>").resolve().parent silently becomes the CWD:
# an agent logging from its own workspace wrote to a brand new agent-logs.db
# there, and the dashboard never saw the row. Bash knows where it lives; pass it.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export AGENT_LOG_DB="${AGENT_LOG_DB:-$HERE/agent-logs.db}"
python3 - "$@" <<'PY'
import os
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

USAGE = (
    'Usage: log-task.sh <agent> "<what you did>" <status> [model]\n'
    '  agent: Scylax | DEV | RESEARCH | ASSISTANT '
    '(or default | dev | research | assistant)\n'
    '  status: completed | failed | running'
)

AGENTS = {
    'scylax': 'Scylax',
    'jarvis': 'Scylax',
    'default': 'Scylax',
    'dev': 'DEV',
    'research': 'RESEARCH',
    'assistant': 'ASSISTANT',
}
STATUSES = {'completed', 'failed', 'running'}


def fail(message):
    print(f'{message}\n{USAGE}', file=sys.stderr)
    sys.exit(2)


def main():
    if len(sys.argv) not in (4, 5):
        fail('Wrong number of arguments.')

    raw_agent = sys.argv[1]
    task_description = sys.argv[2][:500]
    status = sys.argv[3].lower()
    model_used = sys.argv[4] if len(sys.argv) == 5 else None

    agent_name = AGENTS.get(raw_agent.lower())
    if agent_name is None:
        fail('Invalid agent.')
    if status not in STATUSES:
        fail('Invalid status.')

    # Set by the wrapper above to the script's own directory, so this is
    # correct no matter where the agent ran it from.
    db_path = Path(os.environ['AGENT_LOG_DB']).expanduser()
    created_at = datetime.now(timezone.utc).isoformat()

    try:
        with sqlite3.connect(db_path, timeout=5) as con:
            con.execute('''
                CREATE TABLE IF NOT EXISTS agent_logs(
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    agent_name TEXT NOT NULL,
                    task_description TEXT NOT NULL,
                    model_used TEXT,
                    status TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
            ''')
            con.execute('''
                CREATE INDEX IF NOT EXISTS idx_agent_logs_created_at_desc
                ON agent_logs(created_at DESC)
            ''')
            con.execute(
                '''
                INSERT INTO agent_logs(agent_name, task_description, model_used, status, created_at)
                VALUES (?, ?, ?, ?, ?)
                ''',
                (agent_name, task_description, model_used, status, created_at),
            )
            total = con.execute('SELECT COUNT(*) FROM agent_logs').fetchone()[0]
    except sqlite3.Error as exc:
        print(f'log-task.sh: database error: {exc}', file=sys.stderr)
        sys.exit(1)

    print(f'logged: {agent_name} · {status} · {total} entries total')


if __name__ == '__main__':
    main()
PY
