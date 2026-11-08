# Scylax documents and files parity with Alfred

Reference: local `/Users/developer/Alfred/server/docs.py`, `files.py`,
`agency_skills.py`, and `skill_authoring.py` reviewed 6 November 2026.

| Capability | Scylax implementation |
| --- | --- |
| Agent document library | Existing Library shelves retained |
| Create, import, edit, read, download, delete | Library Documents controls; Markdown files on disk |
| Saved / From chat / In review / Delivered | Editor status and document status filter |
| Save from conversation | Comms → Save conversation to Library → editable preview |
| Search documents | Title, filename, first 4,000 characters of content; status filter |
| Personality/configuration/memory files | Library → Files, backed by each real Hermes profile |
| Browse custom skill reference files | Files → custom skill folder → nested folders and files |
| File edits and history | Atomic writes, backup listing, conflict detection, YAML validation |
| Skills catalog and per-agent enabled state | Library → Skills; Alfred catalog/assignment implementation adapted |
| Skill authoring with references | Create skill, optional text references, Hermes Skills Guard validation |
| Skill Markdown and ZIP import | Alfred package validator, scanner, transactional publishing |
| Knowledge | Library → Knowledge edits the agent's actual USER.md and MEMORY.md |

Alfred's application-specific starter packs are not copied: they reference Alfred
application tools and are outside this documents/files scope. Backup restoration
uses the saved local file and editor; there is no automatic restore button.
Documents remain in Scylax's existing `content/<agent>` layout; Alfred data is
not migrated. No existing Hermes knowledge or skills were overwritten during
implementation checks.

Validation: Python compilation and JavaScript syntax checks; isolated checks for
path traversal, symlink escape, document conflicts, file conflicts/backups,
invalid YAML, scanned skill creation/import, assignment/enable/disable, and
essential skill protection. Headless Chrome checked the Files/Knowledge/Skills
views, both editors, document create/save/reopen/status, and a mobile rendering.
Browser test documents were removed afterward. Original files were snapshotted
under `/tmp/Scylax-resources-before-1793970126868125000` before implementation.

Runtime dependency: `requirements-resources.txt`. Skill scanning also requires
the Hermes checkout at HERMES_SOURCE or `~/.hermes/hermes-agent`.
