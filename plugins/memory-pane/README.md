# memory-pane

A Claude Code mod. It opens a side pane that lists the memories loaded into the chat and highlights the ones used.

## What it shows

- **Context files**: the memory files the context carries (CLAUDE.md, AGENTS.md, MEMORY.md), with their tokens.
- **Memories**: each line of the auto-memory index `MEMORY.md`, grouped under its `##` section. A section folds.
- One line per memory: `▸ ● title — hook`. Click a line to unfold the memory file; click again to fold it.
- A used memory shows a green `●` and a tag that says why:
  - `read` or `edited`: a tool call names the memory file.
  - `cited`: a Claude reply names the memory file.
  - `recalled`: an injected memory reminder names the file.
- The filter button in the header toggles between used memories (the default) and all memories.

## Use

The pane opens when a session starts. `/memories` opens it again. `↻` reads everything again.

## Limits

- "Used" means the memory file came into the chat. The mod cannot see if Claude followed the memory.
- Another plugin that handles `prompt.attachment` before this one can stop the `recalled` tag.

## Install

```
claude plugin install memory-pane --marketplace sklavit/sklavit-agent-skills
```
