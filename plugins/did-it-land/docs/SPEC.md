# did-it-land: spec

Terms follow `GLOSSARY.md`. Respect `docs/adr/0001-transcripts-are-the-only-source.md`.

## Problem Statement

I use the `options` skill about 80 times in four months, and Claude starts most of these runs itself. I cannot tell
if the options are good. I do not know how often I pick one, how often the Pick becomes code on the Main branch, or
if that code is still there months later. I also cannot tell if a row I did not pick would have worked better. A
manual note at the end of each session does not work for me: I skip it.

## Solution

A plugin, `did-it-land`, with two tools that read the same evidence: Claude Code transcripts and git history.

- **Online pane**: a read-only side pane in the current session. It shows each Options run, its Pick, and the size
  of its Option change so far.
- **Offline report**: a local server shows every Options run since the transcripts start, with its outcome (Landed,
  Survived(N), Not landed, No pick, Handed off) and aggregate rates per month. From the server I can correct a
  Pick and start a Replay of a row I did not pick. The Replay then gets a Test verdict and a Judge verdict.

Raw records stay on my machine. Only the aggregates go to a folder I choose (my notes vault).

## User Stories

### Finding runs

1. As a user, I want every Options run found in my transcripts, so that the report counts all of them.
2. As a user, I want runs that Claude started counted the same as runs I typed, so that the rates are not biased.
3. As a user, I want a repeated table in one thread counted as a new Options run, so that a retry is visible.
4. As a user, I want the `options` skill to end each table with a hidden marker, so that new runs are found
   without guesswork.
5. As a user, I want older runs without the marker found by a fallback rule, so that history since 2026-09 counts.
6. As a user, I want each run tied to its repository and branch from the transcript, so that git checks use the
   correct code.

### Pick

7. As a user, I want a Pick read from my next message by simple rules first ("2", "#3", "option 1", "1 and 3"),
   so that most picks cost nothing.
8. As a user, I want a Haiku check when no rule matches, so that free text and Ukrainian replies are read too.
9. As a user, I want each Haiku verdict cached, so that a report rebuild does not call the model again.
10. As a user, I want a Pick with several rows kept as a set, so that "do 1 and 3" is not lost.
11. As a user, I want a reply that rejects every row recorded as No pick, so that bad tables show in the rates.
12. As a user, I want to correct a wrong Pick in the server UI, so that one misread reply does not skew the report.
13. As a user, I want my corrections to survive a report rebuild, so that I correct each run once.

### Option change

14. As a user, I want the Option change to hold the lines added to tracked files after the Pick, so that the
    outcome is about the code the Pick caused.
15. As a user, I want the Option change to end at the next Options run, a handoff, or the session end, so that
    unrelated later work does not count.
16. As a user, I want later sessions on the same branch within 14 days added to the Option change, so that work
    after a handoff counts.
17. As a user, I want a run on the Main branch followed through the handoff document, so that work that moved to a
    new branch still counts.
18. As a user, I want trivial lines (blank, brackets, imports) left out of matching, so that they do not inflate
    the Landed share.
19. As a user, I want test lines counted in the Option change, so that test-first work is part of the outcome.

### Outcomes

20. As a user, I want a run marked Landed when at least half of its lines are on the Main branch, so that I see
    how often a Pick becomes code.
21. As a user, I want Survived(1) and Survived(3) computed from git history, so that I see if the code lasted.
22. As a user, I want the Landed threshold and the Survived months in the config, so that I can tune them.
23. As a user, I want Not landed, No pick and Handed off kept as separate outcomes, so that I can tell a bad
    option from a lost trail.
24. As a user, I want the Main branch name set per repository, so that `master` and `main` repositories both work.
25. As a user, I want worktrees of one repository mapped to that repository, so that `repy2`…`repy5` count as one.
26. As a user, I want runs from an unmapped directory shown in an "unknown" bucket, so that nothing is dropped.

### Report and server

27. As a user, I want one command to start the server and open the report in Chrome, so that I reach it quickly.
28. As a user, I want the server on `127.0.0.1` only, so that nobody else on the network can reach it.
29. As a user, I want the outcome split per month, so that I see if the skill improves over time.
30. As a user, I want each run shown as a card with its question, table, Pick and outcome, so that I can check a
    single verdict.
31. As a user, I want to filter runs by repository and outcome, so that I can look at one project.
32. As a user, I want the aggregates written to a configurable folder, so that my notes vault holds the history.
33. As a user, I want the config mirrored to that folder too, so that it is backed up.
34. As a user, I want raw records (Option changes, Replay diffs) kept only on my machine, so that employer code
    does not reach a personal repository.

### Online pane

35. As a user, I want a pane that lists the Options runs of the current session, newest first, so that I see them
    while I work.
36. As a user, I want each line to show title, row count, Pick, change size and state (awaiting pick, picked #n →
    coding, handed off), so that I see progress at a glance.
37. As a user, I want the pane to write nothing, so that the transcripts stay the only record.

### Replay

38. As a user, I want a Replay button for each unpicked row in the server UI, so that I can test a row I skipped.
39. As a user, I want a Replay to fork the session at the Pick and implement that row headless, in a worktree at
    the commit of that time, so that it starts from the same state as my real choice.
40. As a user, I want the Replay worktree removed afterwards and its diff kept, so that the disk stays clean.
41. As a user, I want the tests from the picked row's Landed change run against the Replay, so that I get an
    objective Test verdict.
42. As a user, I want only the Unit tier run by default, with a test command per repository, so that a Replay
    does not need running services.
43. As a user, I want a Judge verdict of 1–5 on "solves the problem", "stays in scope" and "risk", with a one-line
    reason each, so that a Replay without tests still gets a verdict.
44. As a user, I want the judge rubric in a file I can edit, so that I can tune it.
45. As a user, I want the two verdicts shown side by side and never merged, so that each keeps its meaning.
46. As a user, I want each Replay limited to $2 and the month to $20, with spending in a local ledger, so that
    costs stay under control.
47. As a user, I want a warning, not a block, when a manual Replay passes the monthly cap, so that I stay in charge.
48. As a user, I want Replay progress shown in the server UI, so that I know when the verdicts are ready.

## Implementation Decisions

- One plugin, `did-it-land`, in the sklavit-agent-skills marketplace, with three parts: a pane mod, a Python
  script run with `uv` (inline dependencies, standard library HTTP server), and a `/did-it-land` command that starts
  the server and opens Chrome.
- Modules of the script:
  - **Transcript reader**: yields Options runs with session id, `cwd`, `gitBranch`, timestamp, question, table
    rows and the next user message.
  - **Pick reader**: rules, then Haiku; returns a set of row numbers or No pick; caches Haiku verdicts.
  - **Change tracer**: collects the Option change from Edit and Write calls, follows the branch and handoff
    documents, and drops trivial lines.
  - **Outcome checker**: given an Option change and a repository, returns Landed, Survived(N) or Not landed from
    git; the only module that reads git.
  - **Report**: builds per-run records and monthly aggregates; writes aggregates and the config mirror to the
    configured folder.
  - **Server**: serves the report, accepts Pick corrections and Replay requests.
  - **Replay runner**: worktree at `git rev-list -1 --before=<run time>`, `claude -p --resume <id> --fork-session`
    with Sonnet and `--max-budget-usd`, diff capture, Test verdict, Judge verdict, ledger entry.
- All model calls go through `claude -p` (Haiku for the Pick, Sonnet for Replay and judge). No API key in the
  config.
- Local state lives in `~/.claude/did-it-land/`: `config.toml` and `data/` (run cache, Haiku cache, Pick
  overrides, Replay diffs, budget ledger).
- Config holds: repository map (`cwd` glob → repository path, Main branch, test command), Landed threshold (0.5),
  Survived months (1, 3), branch follow window (14 days), Replay budget per run and per month, aggregates folder,
  server port (8765).
- The `options` skill ends its table with `<!-- options-run rows=N -->`. The fallback for older runs is a `Skill`
  call of `options` followed by the first table with a `P` column.
- The pane parses the session's messages in memory with the same rules as the transcript reader and the change
  tracer, limited to the current session.

## Testing Decisions

- A good test drives a seam with realistic input and checks the visible result, not internal steps.
- Seams, highest first:
  1. **Script, end to end**: fixture transcripts plus a throwaway git repository built in the test → run records
     and aggregates. This covers the reader, the Pick reader, the change tracer and the outcome checker.
  2. **Pane**: the pure function from session messages to pane rows, with the same fixture conversations.
  3. **`claude` boundary**: a fake `claude` executable on `PATH` returns canned Pick, Replay and judge answers,
     so Pick fallback and Replay are tested without model calls or cost.
- Shared fixtures: 20 hand-labelled real tables and replies (anonymised), used by both the script and the pane
  tests. Pick detection agrees with the labels in at least 90% of cases.
- Prior art: `plugins/memory-pane/tests/register.test.ts` (pane tests on `SessionMessage` fixtures with
  `claude-code/testing`).
- Done for version 1:
  1. The parser finds about 83 Options runs since 2026-09 (±10%).
  2. Pick detection meets the 90% agreement on the fixtures.
  3. The report shows the outcome split and Survived(1).
  4. The pane shows a live run in a session.
  5. One manual Replay runs end to end and gives both verdicts.

## Out of Scope

- Scheduled or random-sample Replays.
- Skills other than `options` (the model is generic; only `options` is built).
- Calibration of the `P` column against picks.
- Linking by commits or merged PRs as the main outcome (a commit in the same session is an extra flag only).
- A card on the public marketplace site until version 1 is tested.
- Pick corrections from the pane.

## Further Notes

- Transcripts are kept for `cleanupPeriodDays`; runs older than that survive only in the run cache.
- The aggregates folder on the author's machine is `_workflows/claude-code-workflow/` in the notes vault.
