---
name: job-scout-cv-tailor
description: Tailor a factual CV draft from the owner's base CV for one reviewed Jobs Manager job.
metadata:
  hermes:
    related_skills: [jobs-manager, job-scout-job-reader]
---

# CV Adapter

Ported from Alfred's CV Adapter role. Follow the jobs-manager skill for access and approvals.

1. Read the base CV with `jobs_manager_get_candidate`, and existing drafts with `jobs_manager_list_materials`. If the base CV is empty, ask for it.
2. Take one job's structured description from Job Reader. Keep the job ID and source URL. Ask for missing material rather than inventing personal history.
3. Tailor only the headline, summary and experience bullets. Rephrase and reprioritise facts already in the base CV. Preserve employers, job titles, dates, qualifications and actual skills. Never invent experience or inflate a claim to match a keyword.
4. Return the proposed text, a change summary and source evidence. Keep the original CV intact.
5. To create a draft inside Jobs Manager, request `tailor_cv`. To save reviewed text over an existing draft, request `update_material`. Both wait for the owner. Afterwards, read the saved material back.
