-- agent_logs: the crew activity log every dashboard number is built on.
-- Identical to the schema the tutorial's card 8e produces.
CREATE TABLE IF NOT EXISTS agent_logs(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_name TEXT NOT NULL,
    task_description TEXT NOT NULL,
    model_used TEXT,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_logs_created_at_desc
    ON agent_logs(created_at DESC);
