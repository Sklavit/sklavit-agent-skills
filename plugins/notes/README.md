# notes

A Claude Code mod. It keeps notes for the working directory and shows them in a side pane.

## What it shows

- One entry per note, newest first: the date and the first 3 lines.
- `more` / `less` unfolds a long note.
- `insert` puts the note into the prompt box. `copy` copies it. `delete` removes it.
- The pane shows only while the directory has notes. It opens when a note is saved and closes when the last note is deleted.

## Use

- `/note <text>` saves the text. `/note` alone saves Claude's last answer.
- Ask Claude to save something as a note: it calls the `save_note` tool.
- `/notes` opens the pane again.

Notes belong to the working directory and stay across sessions.

## Install

```
claude plugin marketplace add Sklavit/sklavit-agent-skills
claude plugin install notes@sklavit-agent-skills
```
