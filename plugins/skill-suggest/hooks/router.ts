/**
 * The routing guide for skills that are not Matt Pocock's: the same shape as ask-matt (a main flow, on-ramps,
 * answer shapes, standalone). It is an example: edit it to name the skills and flows you use. A skill named here
 * that is not installed is never picked.
 */
export const OTHER_GUIDE = `
# Router for the other skills

Pick by what the message ASKS FOR, not by the topic it mentions.

## Main flow: change code

1. Unclear what the code does now? -> /investigate (read-only answer).
2. Before adding a branch or flag keyed on a new mode -> /special-case-audit.
3. Review -> /code-review (correctness), /simplify (quality, applies fixes), /security-review (security).
   Findings wanted as a table or HTML -> /review-report.
4. Ship -> /commit-commands:commit, /commit-commands:commit-push-pr.

## On-ramps

- Something is broken and resists a first look -> /mattpocock-skills:diagnosing-bugs.
- A bug report or error message to file or de-duplicate in Jira -> /atlassian:triage-issue.

## Answer shapes

- A chart or dashboard -> /dataviz.
- A LinkedIn post or Medium article -> /linkedin-tech-posts.

## Standalone

- A claude.ai artifact link (claude.ai/artifact/..., claude.ai/public/artifacts/...) -> no skill. Never /defuddle:
  the page is private and behind sign-in. The assistant reads it with its artifact tools (read_artifact); when that
  fails, it exports it as Markdown (Claude Docs export).

- Office files: Word -> /anthropic-skills:docx, Excel -> /anthropic-skills:xlsx, PowerPoint -> /anthropic-skills:pptx,
  PDF -> /anthropic-skills:pdf.
- A Claude Code mod, theme, pane, band or hook -> /plugin-authoring. settings.json, permissions, "whenever X do Y" ->
  /update-config.
- Anything about the Claude API, Anthropic SDK or model choice -> /claude-api.
- A repeated task on an interval -> /loop; a cloud agent on a schedule -> /schedule.
`
