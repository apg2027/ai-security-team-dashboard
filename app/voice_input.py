"""Google speech input shared with the Alfred voice implementation."""
import os
import base64
from pathlib import Path

def google_stt_ready():
    """Speech-to-Text uses ADC (WIF in staging), separately from the TTS API key."""
    credential_file = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
    if (not credential_file or not Path(credential_file).is_file() or
            not os.environ.get("GOOGLE_CLOUD_PROJECT", "").strip()):
        return False
    try:
        import google.auth  # noqa: F401
        import google.auth.transport.requests  # noqa: F401
        return True
    except ImportError:
        return False

def _google_stt_request(clip):
    """Call synchronous Google STT with ADC; never reuse the independent Google TTS key."""
    from google.auth import default as google_auth_default
    from google.auth.transport.requests import AuthorizedSession

    credentials, _ = google_auth_default(
        scopes=["https://www.googleapis.com/auth/cloud-platform"],
    )
    session = AuthorizedSession(credentials)
    payload = {
        "config": {
            "autoDecodingConfig": {},
            "languageCodes": ["en-GB"],
            "features": {"enableAutomaticPunctuation": True},
            "model": "chirp_3",
        },
        "content": base64.b64encode(clip).decode("ascii"),
    }
    try:
        project = os.environ["GOOGLE_CLOUD_PROJECT"].strip()
        response = session.post(
            "https://us-speech.googleapis.com/v2/projects/%s/locations/us/recognizers/_:recognize" % project,
            json=payload, timeout=60,
        )
    finally:
        session.close()
    if response.status_code >= 400:
        try:
            error = response.json().get("error", {})
            message = " ".join(str(error.get("message", "")).split())[:240]
        except (ValueError, AttributeError):
            message = ""
        response.close()
        if response.status_code in (401, 403):
            raise PermissionError("Google Speech-to-Text credentials or API permission are not configured")
        if response.status_code == 429:
            raise RuntimeError("Google Speech-to-Text quota is exhausted or rate limited")
        if response.status_code == 400:
            raise ValueError("Google Speech-to-Text could not read this audio recording" + (": " + message if message else ""))
        raise RuntimeError("Google Speech-to-Text returned HTTP %d" % response.status_code)
    result = response.json()
    response.close()
    return " ".join(
        alternative.get("transcript", "")
        for item in result.get("results", [])
        for alternative in (item.get("alternatives") or [])[:1]
    ).strip()
