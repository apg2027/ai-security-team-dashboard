# Scylax Knowledge Wiki Instructions

This vault is a persistent, linked Markdown wiki maintained by the Scylax agents. It is not a dump of chat history or a substitute for checking current facts.

## Structure

- `sources/` contains original material. Treat it as immutable: read it, cite it, and never edit or delete it.
- `sources/inbox/` is where the operator places material for later ingestion. Agents cannot write to this mounted folder.
- `wiki/` contains maintained summaries, entities, concepts, project notes, comparisons, and syntheses. Agents may update these notes when full vault access is enabled.
- `index.md` is the content catalog. Read it first, then follow links to relevant notes.
- `log.md` is append-only and records completed ingests, substantial queries saved to the wiki, and lint passes.

## Ingest one source

When asked to ingest a source, read the original in `sources/` and preserve its provenance. Create or update a concise note under `wiki/sources/`; then update relevant entity, concept, or project notes, add links and citations back to the original path, update `index.md`, and append one dated entry to `log.md`. Keep uncertainty explicit and record contradictions instead of silently choosing a side. Do not claim an ingest completed if any of these updates failed.

## Answer questions

Start from `index.md`, search and read relevant wiki notes, then verify important claims against their cited source files. Cite wiki links and source paths in the answer. If the vault is unavailable or contains no relevant evidence, say so; do not imply that it was checked.

## Maintain the wiki

When a durable answer adds useful knowledge, offer or save a concise linked note. Keep summaries focused, use the page template when it fits, link related notes with Obsidian `[[wikilinks]]`, and update the index whenever a page is created, renamed, or removed. Do not add a vector database or re-summarize the entire source collection unless the operator asks; use the index and file search for navigation.

For a lint pass, check stale or conflicting claims, broken links, orphan notes, missing index entries, and notes that lack source provenance. Report findings before making broad or destructive edits.
