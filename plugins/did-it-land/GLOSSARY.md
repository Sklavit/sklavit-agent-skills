# did-it-land glossary

Terms for measuring how well Claude Code skills perform, starting with the `options` skill.
An online pane shows the current session; an offline tool reads transcripts for post-analysis.

## Language

**Skill run**:
One use of a skill in a session, typed by the user or started by Claude, with what followed it.
_Avoid_: invocation, call, usage

**Options run**:
A Skill run of `options` that produces one ranked table; a repeated table in the same thread is a new run.
_Avoid_: options call, menu

**Main branch**:
The branch a repository treats as the trunk (`main` or `master`, set per repository).
_Avoid_: default branch, trunk

**Pick**:
The set of row numbers the user chose from an Options run's table; may hold several rows or none.
_Avoid_: choice, selection, answer

**Option change**:
The lines added to tracked files after the Pick, until the next Options run, a handoff, or the session end, followed
across later sessions on the same branch, or through the handoff document when the run was on the Main branch.
_Avoid_: diff, implementation, patch

## Outcomes

**Landed**:
At least half (configurable) of an Option change's lines are present on the Main branch.
_Avoid_: merged, implemented, shipped

**Survived(N)**:
Still Landed N months after first Landed; checked at 1 and 3 months by default.
_Avoid_: retained, stuck

**Not landed**:
A Pick was made but its Option change never became Landed.
_Avoid_: failed, rejected

**No pick**:
The user ignored or rejected every row of the Options run.
_Avoid_: skipped, abandoned

**Handed off**:
The Option change cannot be traced because the work left the session by a route neither the branch nor a handoff
document follows.
_Avoid_: lost, delegated

## Replays

**Replay**:
A headless fork of the session at the Pick that implements one unpicked row, in a worktree at the commit of that
time; its result is that row's Option change.
_Avoid_: rerun, simulation, counterfactual

**Test verdict**:
Pass, fail or not applicable: whether the tests from the picked row's Landed change pass on a Replay.
_Avoid_: test score

**Judge verdict**:
A model's rubric score comparing a Replay with the picked row's Landed change; always reported apart from the Test
verdict, never merged with it.
_Avoid_: rating, quality score
