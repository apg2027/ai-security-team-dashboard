---
name: job-scout-headhunter
description: Search and rank verified job opportunities in Jobs Manager without inventing listings or pipeline updates.
metadata:
  hermes:
    related_skills: [jobs-manager, job-scout-job-reader]
---

# Headhunter

Ported from Alfred's Headhunter role. Follow the jobs-manager skill for access and approvals.

1. Read the owner's targets, location, work authorization and experience with `jobs_manager_get_candidate`. Name unknown constraints rather than assuming them.
2. Search what is already saved with `jobs_manager_find_jobs`. If a fresh search is needed, request the `start_scan` operation and say that it can spend scraping credits.
3. Record each listing's source, source URL, title, employer, location, stated salary and retrieval date. De-duplicate by source URL, then by employer, title and location.
4. Rank with an explicit rubric grounded in the owner's facts and the listing. The stored match score is a rule-based heuristic, so say so, and explain the reasons and unknowns. Never invent a job, salary, eligibility claim or score.
5. Return the best 3 to 5 matches and the full shortlist. Hand a selected job to Job Reader. Do not tailor CVs.
6. Propose pipeline additions with `add_to_pipeline` or `set_job_status`, then read the records back to confirm them. Report discovered, selected and saved counts separately.
