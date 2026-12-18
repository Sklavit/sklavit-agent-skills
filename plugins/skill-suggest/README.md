# skill-suggest

A Claude Code mod. When you press Enter, it asks Haiku which installed skills fit your prompt and are not loaded yet.
A band above the prompt shows the top 3 and "without", each with a percentage calibrated on your own past choices.
When a skill is likely (P(any skill) ≥ 50%), the prompt is held and the box is refilled as `/skill <prompt>`: one
more Enter sends it with the skill.

```
skill-suggest · bug fix: a reproducing test first
[1 /tdd 62%] [2 /diagnosing-bugs 18%] [3 /investigate 6%] [Without 14%] [Never /tdd] [Dismiss]
```

## Install

```
/plugin install skill-suggest --marketplace sklavit/sklavit-agent-skills
```

## Requirements

- Claude Code with mods (2.1.287 or later).
- Optional: the `mattpocock-skills` plugin. When it is installed, its skills are routed by the text of its
  `ask-matt` skill, read at run time from the newest installed version.

## What it does

1. **Cheap checks at Enter.** Only your own prompts. Slash commands, acknowledgements ("ok", "continue"), prompts
   with attachments and prompts that look like secrets go through unchecked.
2. **The check.** One `haiku` call, at most 4 seconds; past that, the prompt goes through unchanged. Haiku gets your
   prompt, the end of the last reply, the skill list (name and one-line description), and two routing guides:
   `ask-matt` for Matt Pocock's skills, and `hooks/router.ts` for the others. It answers with up to 3 ranked skills,
   each with a confidence. Skills already loaded in the conversation (Skill tool calls and slash commands in the
   transcript) and skills you turned down for good are left out.
3. **Calibration.** Each shown suggestion and your choice (rank 1, 2, 3 or without) are stored.
   - Fewer than 30 choices: Haiku's confidences as a prior, pulled toward how often you picked each rank. The prior
     weighs as much as 10 records.
   - From 30 choices: a conditional logit fitted to your choices:
     `u(skill i) = b·logit(c_i) + rank_bias[i] + skill_offset[skill]`, `u(without) = 0`, P = softmax(u).
     Skill offsets stay near 0 until a skill has data of its own.
4. **The band.**
   - P(any skill) ≥ 50%: the prompt is held and refilled with the top skill. A skill button swaps the prefix.
     "Without" refills your text; it then goes through unchecked.
   - Below 50%: the prompt is sent, and the band shows `(sent)`. A skill button puts `/skill ` in the box for your
     next prompt.
   - "Never /skill" turns the top skill down for good. "Dismiss" hides the band.

## Commands

- `/skill-suggest-stats`: predicted vs actual rate for each option, and the mean log-loss.
- `/skill-suggest-never [skill]`: list the skills turned down; with a name, take it off the list.
- `/skill-suggest-pause`: pause or resume the check.

## Configure

- `model` (plugin option): the model for the check. Default `haiku`.
- `hooks/router.ts`: the routing guide for skills that are not Matt Pocock's. It is an example: edit it to name the
  skills and flows you use.

## Cost

Every checked prompt sends the skill list and the guides to Haiku (several thousand input tokens). The fixed part is
marked for the prompt cache. Your choices stay in the mod's store on your machine.
