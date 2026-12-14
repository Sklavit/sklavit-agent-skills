# sklavit-idle-handoff

A Claude Code mod. After the session is idle for a set time, it pokes you: a notification, and a
keep-warm request that renews the prompt cache. After a set number of pokes with no reply, it runs
`/mattpocock-skills:handoff` while the prompt cache is still warm. The handoff document goes to
the OS temporary directory. When you come back after the cache has expired, run `/clear` and continue
from that document instead of a big, cold context.

## Install

```
/plugin install sklavit-idle-handoff --marketplace sklavit/sklavit-agent-skills
```

## Requirements

- Claude Code with mods (2.1.287 or later).
- The `mattpocock-skills` plugin, for the `handoff` skill.
- A 1-hour prompt cache (a Claude subscription). On a 5-minute cache the handoff runs on a cold cache.

## What it does

- After each main-loop turn, it starts a timer. The next turn or the end of the session cancels it.
- When the timer fires, it reads the conversation size (the Messages row of `/context`). Below
  `minTokens` it does nothing and writes a line to the transcript.
- Until it has sent `pokes` pokes, each timer sends a poke and starts the timer again:
  - A notification with the number of pokes left, on the `notifyChannel` channel:
    - `client` (default): your Claude Code notification channel. Your next turn takes it back.
    - `cmux`: `cmux notify` on the session's surface in [cmux](https://cmux.dev). Outside cmux, or when it
      fails, the `client` channel.
    - `osascript`: a macOS banner. It also runs when the other channels send nothing.
  - A keep-warm fork of the conversation (`$.model.fork`, no tools, no effort change). It reads the whole
    conversation from the cache, which renews the cache lifetime. The transcript shows the tokens read.
- After the last poke, the next timer runs `/mattpocock-skills:handoff` with a brief as the argument.
  The brief tells the model to keep the goal, the next action, the files, the decisions, the blockers
  and the state.
- It runs one handoff for each idle stretch. The handoff turn does not start a new timer.
- Your next turn sets the poke count back to 0.
- A reload of the mod keeps the time of the last turn or poke, and the poke count, and starts the timer
  again for the time that is left.

## Configure

| Option | Default | Meaning |
| --- | --- | --- |
| `idleMinutes` | `50` | Minutes idle before each poke and before the handoff. |
| `minTokens` | `40000` | Skip smaller conversations: no pokes, no handoff. System prompt and tools do not count. |
| `pokes` | `3` | Pokes before the handoff. `0` runs the handoff at the first timer. |
| `notifyChannel` | `client` | Where a poke notifies: `client`, `cmux` or `osascript`. |

## Limits

- The handoff does not make the context smaller. The saving comes from `/clear` after you come back.
- The mod does not know the path of the handoff document. The handoff turn shows it in the transcript.
- If the handoff turn asks for permission to write the file, it waits for you.
- Each poke costs one cached read of the whole conversation (about 0.1 of the input price). With the
  defaults, a 200k-token session reads about 600k cached tokens before the handoff.
- The pokes assume a 1-hour cache TTL. If the cache already expired, the keep-warm read writes it again
  as a cache write: 1.25x the input price on a 5-minute TTL, 2x on a 1-hour TTL. On a 5-minute TTL every
  poke is such a write. A cache read near 0 in the transcript line shows this.

## Credits

- The timer, size gate and reload logic follow
  [idle-compact](https://github.com/davidar/claude-idle-compact) by David Roberts (MIT).
- The brief is the one from [better-compact](https://github.com/koenvdheide/better-compact) by
  Koen van der Heide (MIT).
