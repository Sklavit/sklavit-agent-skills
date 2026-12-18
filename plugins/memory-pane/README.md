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
- **Skills**: the skills the main thread loaded, by the Skill tool or typed as a slash command, in load order.
  One line per skill: `name · source · ×count`. A skill loaded again counts again.
  - After a compaction, the skills loaded before it show dim under a `before compaction` line.
    A skill loaded again after it moves back to the list. A security plugin, such as `sec-default`, can keep
    the compaction event from this mod; then the list does not change after a compaction.
  - The last line shows the skill catalogue: how many skills the session lists, how many fit the
    listing budget, and the listing's tokens.
  - A resume brings the list back. `/clear` empties it.

## Use

The pane opens when a session starts. `/memories` opens it again. `↻` reads everything again.

## Limits

- "Used" means the memory file came into the chat. The mod cannot see if Claude followed the memory.
- Another plugin that handles `prompt.attachment` before this one can stop the `recalled` tag.
- The Skills section shows no tokens. A plugin above this one can keep the skill's text from mods, so the mod
  reads a load from the Skill call or the slash command, not from the text.
- A skill that a subagent loads, or that an agent definition preloads with `skills:`, is not listed.
- A typed slash command counts when it is not built in and its answer goes into the context. So a plugin's
  prompt command counts too, and a typed built-in skill does not.

## Install

```
claude plugin install memory-pane --marketplace sklavit/sklavit-agent-skills
```
