"""Fetches a saved job's LinkedIn advert through Bright Data and keeps its text on that job.

Scans save LinkedIn jobs from search results, which carry no description. The address always comes from the job's
own record, so an agent can name a job but never point this at anywhere else. Each download spends Bright Data
credit: a saved description is never fetched again, and DAILY_LIMIT caps the rest. Runs inside jobsmgr_local_api.
"""
import re
from html.parser import HTMLParser
from types import SimpleNamespace
from urllib.parse import urlsplit

DAILY_LIMIT = 50
RATE_ACTION = "fetch_job_posting"
DOWNLOAD_SECONDS = 45
BRIGHTDATA_REQUEST_URL = "https://api.brightdata.com/request"
MAX_CHARS = 20000
MIN_CHARS = 40
DESCRIPTION_CLASS = "show-more-less-html__markup"
BREAKS = {"p", "br", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "tr"}


class _Description(HTMLParser):
    """Collects the text of the first description block. Only divs are counted, because adverts leave <p> open."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.depth = 0
        self.finished = False
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if self.finished:
            return
        if self.depth == 0:
            if tag == "div" and DESCRIPTION_CLASS in (dict(attrs).get("class") or "").split():
                self.depth = 1
        elif tag == "div":
            self.depth += 1
        elif tag == "li":
            self.parts.append("\n- ")
        elif tag in BREAKS:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if self.depth and not self.finished and tag == "div":
            self.depth -= 1
            self.finished = self.depth == 0

    def handle_data(self, data):
        if self.depth and not self.finished:
            self.parts.append(data)


def extract_description(page):
    """The advert's plain text, or '' if the page has no description block."""
    parser = _Description()
    parser.feed(page)
    lines = (re.sub(r"[ \t\xa0]+", " ", line).strip() for line in "".join(parser.parts).splitlines())
    text = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
    return text[:MAX_CHARS]


def is_linkedin_posting(url):
    parts = urlsplit(url or "")
    host = parts.hostname or ""
    return parts.scheme == "https" and (host == "linkedin.com" or host.endswith(".linkedin.com")) \
        and parts.path.startswith("/jobs/view/")


def _backend():
    """The backend's helpers, which can only be imported inside the process jobsmgr_local_api runs."""
    from api.deps import check_rate_limit
    from lib.config import settings
    from lib.db import execute_query, fetch_one
    return SimpleNamespace(check_rate_limit=check_rate_limit, settings=settings, execute_query=execute_query,
                           fetch_one=fetch_one)


def _download(url, settings):
    import httpx
    response = httpx.post(
        BRIGHTDATA_REQUEST_URL, headers={"Authorization": f"Bearer {settings.brightdata_api_token}"},
        json={"zone": settings.brightdata_unlocker_zone or "web_unlocker2", "url": url, "format": "raw"},
        timeout=DOWNLOAD_SECONDS, follow_redirects=True)
    response.raise_for_status()
    return response.text


def _unavailable(job_id, source_url, reason):
    return {"job_id": job_id, "status": "unavailable", "source_url": source_url, "description": "", "reason": reason}


def retrieve(job_id, profile_id):
    """Returns the job's description, downloading and saving it first if the job has none."""
    backend = _backend()
    job = backend.fetch_one("SELECT source_url, description FROM ljs_job_listings WHERE id = %s", (job_id,))
    if not job:
        return _unavailable(job_id, None, "No saved job has that ID.")
    url = job.get("source_url")
    if (job.get("description") or "").strip():
        return {"job_id": job_id, "status": "already_saved", "source_url": url, "description": job["description"]}
    if not is_linkedin_posting(url):
        return _unavailable(job_id, url, "Only LinkedIn postings can be fetched. Ask the owner for the text.")
    if not backend.settings.brightdata_api_token:
        return _unavailable(job_id, url, "Bright Data is not set up in Jobs Manager.")
    backend.check_rate_limit(profile_id, RATE_ACTION, DAILY_LIMIT)
    try:
        page = _download(url, backend.settings)
    except Exception as error:  # noqa: BLE001 - the reason is the error's type, so no request detail can leak
        return _unavailable(job_id, url, f"The posting could not be downloaded ({type(error).__name__}).")
    description = extract_description(page)
    if len(description) < MIN_CHARS:
        return _unavailable(job_id, url, "The page had no job description. The posting may have expired.")
    backend.execute_query(
        "UPDATE ljs_job_listings SET description = %s WHERE id = %s AND COALESCE(description, '') = ''",
        (description, job_id))
    return {"job_id": job_id, "status": "fetched", "source_url": url, "description": description}
