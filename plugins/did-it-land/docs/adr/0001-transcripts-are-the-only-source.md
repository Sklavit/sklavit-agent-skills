# Transcripts are the only source

did-it-land reads Claude Code transcripts (`~/.claude/projects/*/*.jsonl`) and git history, and nothing else: no
session-end hooks, no manual end-of-session step, no event log, and the pane is read-only. Transcripts already hold
the options table, the Pick, every edit with its `cwd` and `gitBranch`, and are kept for `cleanupPeriodDays` (365 on
the author's machine); git history lets Landed and Survived(N) be computed after the fact. A manual step is skipped in
practice (a reflect queue reached 102 items, none cleared), and a second record would drift from the transcripts.

## Consequences

- Runs older than `cleanupPeriodDays` are lost unless the raw data folder has already parsed them.
- User corrections to a Pick are the one thing transcripts cannot hold; they live in an overrides file next to the
  raw data, written only by the server UI.
