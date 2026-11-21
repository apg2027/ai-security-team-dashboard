"""Recorded model evidence, separate from the profile's desired configuration."""
import json
import sqlite3


def latest_runtime_model(conn, configured_model, configured_provider):
    try:
        row = conn.execute(
            "SELECT id, model, model_config, COALESCE(last_activity_at, started_at) "
            "FROM sessions WHERE model IS NOT NULL AND model <> '' "
            "ORDER BY COALESCE(last_activity_at, started_at) DESC, started_at DESC LIMIT 1"
        ).fetchone()
    except sqlite3.Error:
        return None
    if not row:
        return None
    try:
        metadata = json.loads(row[2] or '{}')
    except (ValueError, TypeError):
        metadata = {}
    runtime = metadata.get('gateway_runtime') if isinstance(metadata, dict) else None
    runtime = runtime if isinstance(runtime, dict) else {}
    provider = runtime.get('provider')
    provider = provider if isinstance(provider, str) and provider else None
    fallback = runtime.get('fallback_active') is True
    differs = bool((configured_model and row[1] != configured_model)
                   or (configured_provider and provider and provider != configured_provider))
    return {
        'model': row[1], 'provider': provider, 'sessionId': row[0],
        'observedAt': row[3], 'isFallback': fallback,
        'status': ('fallback' if fallback else 'different' if differs else
                   'matching' if provider and configured_model and configured_provider else 'unverified'),
    }
