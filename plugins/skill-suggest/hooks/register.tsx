import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Suggestion } from '../types'
import * as calibrate from './calibrate'
import * as logic from './logic'
import * as router from './router'

const suggestion = atom({ plugin: 'skill-suggest', key: 'suggestion' } as const, null)

/** Enter waits at most this long for the check; past it the prompt goes on unchanged. */
const TIMEOUT_MS = 4000
/** The skill list and guides are read again after this long. */
const LIST_TTL_MS = 60_000
/** Hold the prompt when the calibrated chance of picking any skill is at least this. */
const HOLD_AT = 0.5
const MAX_RECORDS = 2000
/** The person's own prompts: typed at the terminal, or sent by Remote Control. */
const HUMAN = new Set(['composer', 'bridge'])
const OWN_COMMANDS = new Set(['skill-suggest-pause', 'skill-suggest-never', 'skill-suggest-stats'])

// The module's own: a reload drops them.
let model = 'haiku'
/** The last prompt held, normalised: sent again as it was, it goes through unchecked. */
let bypass: string | undefined
let cached: { at: number; skills: logic.Skill[]; system: string } | undefined
/** Record writes run one after another. */
let writing: Promise<unknown> = Promise.resolve()

async function readText($: EngineInterface, path: string) {
  if (!(await $.fs.exists(path))) return undefined
  const got = await $.fs.read(path)
  return typeof got === 'string' ? got : undefined
}

/** ask-matt from the newest installed mattpocock-skills, else from a synced copy. */
async function askMatt($: EngineInterface): Promise<string | undefined> {
  const home = (await $.env.get('HOME')) ?? ''
  const base = `${home}/.claude/plugins/cache/claude-plugins-official/mattpocock-skills`
  if (await $.fs.exists(base)) {
    const versions = (await $.fs.list(base)).filter(f => f.kind === 'dir').map(f => f.name)
    const newest = logic.newestVersion(versions)
    const text = newest && (await readText($, `${base}/${newest}/skills/engineering/ask-matt/SKILL.md`))
    if (text) return logic.withoutFrontmatter(text)
  }
  const synced = `${home}/.claude/skills/synced`
  if (!(await $.fs.exists(synced))) return undefined
  for (const dir of await $.fs.list(synced)) {
    if (dir.kind !== 'dir') continue
    const text = await readText($, `${synced}/${dir.name}/ask-matt/SKILL.md`)
    if (text) return logic.withoutFrontmatter(text)
  }
  return undefined
}

/** The skills the session lists for the model, with the typeahead's one-line description of each. */
async function listSkills($: EngineInterface): Promise<logic.Skill[]> {
  const commands = (await $.command.list()).filter(c => c.source !== 'builtin' && !OWN_COMMANDS.has(c.name))
  const usage = await $.session.usage({ breakdown: 'summary' }).catch(() => undefined)
  const names = usage?.context.breakdown?.skills?.skillFrontmatter.map(s => s.name)
  const isSkill = names === undefined ? () => true : (n: string) => names.includes(n)
  return commands.filter(c => isSkill(c.name)).map(c => ({ name: c.name, description: c.description }))
}

async function context($: EngineInterface) {
  const now = await $.clock.now()
  if (cached !== undefined && now - cached.at < LIST_TTL_MS) return cached
  const skills = await listSkills($)
  const guides: { title: string; text: string }[] = []
  if (skills.some(s => s.name.startsWith('mattpocock-skills:'))) {
    const matt = await askMatt($)
    if (matt) guides.push({ title: 'Matt Pocock skills (ask-matt)', text: matt })
  }
  guides.push({ title: 'Other skills', text: router.OTHER_GUIDE })
  cached = { at: now, skills, system: logic.systemText(guides, skills) }
  return cached
}

async function transcript($: EngineInterface) {
  const rows = await $.session.messages()
  let reply = ''
  for (let i = rows.length - 1; i >= 0 && reply === ''; i -= 1) {
    const row = rows[i]
    if (row?.role === 'assistant' && row.text.trim() !== '') reply = row.text
  }
  return { loaded: logic.loadedSkills(rows), reply }
}

async function never($: EngineInterface): Promise<string[]> {
  const got = await $.store.get('never')
  return Array.isArray(got) ? (got as string[]) : []
}

async function records($: EngineInterface): Promise<calibrate.Shown[]> {
  const got = await $.store.get('records')
  return Array.isArray(got) ? (got as calibrate.Shown[]) : []
}

/** Runs `change` on the stored records, one write at a time; keeps the newest MAX_RECORDS. */
async function editRecords($: EngineInterface, change: (list: calibrate.Shown[]) => void) {
  const job = writing.then(async () => {
    const list = await records($)
    change(list)
    await $.store.set('records', list.slice(-MAX_RECORDS))
  })
  writing = job.catch(() => undefined)
  await job
}

async function choose($: EngineInterface, id: string, choice: calibrate.Choice) {
  await editRecords($, list => {
    const r = list.find(x => x.id === id)
    if (r !== undefined && r.choice === null) r.choice = choice
  })
}

/** Settles the newest open record from the prompt now sent: the skill it runs, else "without". */
async function settle($: EngineInterface, command: string | undefined) {
  await editRecords($, list => {
    const r = list.at(-1)
    if (r === undefined || r.choice !== null) return
    const rank = command === undefined ? -1 : r.cands.findIndex(c => c.skill === command || logic.shortName(c.skill) === command)
    r.choice = rank === -1 ? 'without' : ((rank + 1) as 1 | 2 | 3)
  })
}

/** The ranked candidates for this prompt, at most three; empty when none fits or the check fails. */
async function check($: EngineInterface, text: string): Promise<logic.Candidate[]> {
  const { skills, system } = await context($)
  if (skills.length === 0) return []
  const { loaded, reply } = await transcript($)
  const r = await $.model.complete({
    model,
    system: [{ text: system, cache: true }],
    prompt: logic.checkPrompt(text, reply, loaded),
    maxTokens: 400,
    timeoutMs: TIMEOUT_MS,
  })
  if (!r.isAnswered) return []
  return logic.parseCandidates(r.text, skills, loaded, await never($))
}

/** Puts `text` in the prompt box; when the box cannot take it, sends the original so nothing is lost. */
async function refill($: EngineInterface, text: string, original: string) {
  const filled = await $.prompt.fill({ text })
  if (filled.isFilled) return
  await update($, suggestion, () => null)
  bypass = undefined
  void $.prompt.submit({ text: original })
}

const pct = (p: number) => `${Math.round(p * 100)}%`

export const register: Register = (on, options) => {
  if (typeof options.model === 'string' && options.model.trim() !== '') model = options.model.trim()

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'skill-suggest-pause', description: 'Pause or resume the skill check at Enter' })
    await $.command.register({
      name: 'skill-suggest-never',
      description: 'List the skills skill-suggest never suggests; with a name, take it off the list',
      argumentHint: '[skill]',
    })
    await $.command.register({
      name: 'skill-suggest-stats',
      description: 'How well the shown percentages match what you picked',
    })
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (!HUMAN.has(e.origin.kind)) return next(e)
    const text = e.text.trim()
    const held = bypass
    bypass = undefined
    await settle($, e.command?.name).catch(() => undefined)
    if ((await read($, suggestion)) !== null) await update($, suggestion, () => null)
    const isCandidate =
      e.command === undefined &&
      e.isMeta === undefined &&
      (e.attachments?.length ?? 0) === 0 &&
      held !== logic.normalise(text) &&
      !logic.isTrivial(text) &&
      !logic.looksSecret(text)
    if (!isCandidate || (await $.store.get('paused')) === true) return next(e)

    $.ui.status('skill-suggest: checking…')
    const cands = logic.withoutWebReaders(await check($, text).catch(() => []), text)
    $.ui.status(undefined)
    const hint = logic.hasArtifactLink(text) ? logic.ARTIFACT_HINT : undefined
    if (cands.length === 0) {
      if (hint !== undefined) {
        await update($, suggestion, () => ({ id: '', mode: 'after', original: text, reason: '', options: [], pWithout: 1, hint }))
      }
      return next(e)
    }

    const shown = cands.map(c => ({ skill: c.skill, c: c.confidence }))
    const probs = calibrate.probabilities(shown, await records($))
    const pWithout = probs.at(-1) ?? 1
    const mode = 1 - pWithout >= HOLD_AT ? 'hold' : 'after'
    const now = await $.clock.now()
    const id = `s${now.toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`
    await editRecords($, list => {
      list.push({ id, at: now, mode, cands: shown, probs, choice: null })
    })
    const s: Suggestion = {
      id,
      mode,
      original: text,
      reason: cands[0]?.reason ?? '',
      options: cands.map((c, i) => ({ skill: c.skill, p: probs[i] ?? 0 })),
      pWithout,
      hint,
    }
    await update($, suggestion, () => s)
    if (mode === 'after') return next(e)

    const top = cands[0]?.skill ?? ''
    bypass = logic.normalise(text)
    $.clock.after(0, () => void refill($, `/${top} ${text}`, text).catch(() => undefined))
    return { drop: `skill-suggest: /${top} (${pct(probs[0] ?? 0)}). Enter sends it with the skill.` }
  })

  on('command.run', { command: 'skill-suggest-pause' }, async $ => {
    const isPaused = (await $.store.get('paused')) !== true
    await $.store.set('paused', isPaused)
    return { text: isPaused ? 'Paused. Enter sends prompts unchecked.' : 'On. Prompts are checked at Enter.' }
  })

  on('command.run', { command: 'skill-suggest-never' }, async ($, e) => {
    const list = await never($)
    const name = e.args.trim().replace(/^\//, '')
    if (name === '') return { text: list.length === 0 ? 'No skill is turned down.' : list.join('\n') }
    if (!list.includes(name)) return { text: `${name} is not on the list.` }
    await $.store.set('never', list.filter(n => n !== name))
    return { text: `${name} can be suggested again.` }
  })

  on('command.run', { command: 'skill-suggest-stats' }, async $ => {
    const s = calibrate.stats(await records($))
    if (s.resolved === 0) return { text: 'No choices recorded yet.' }
    const source = s.resolved >= calibrate.MIN_FIT ? 'fitted choice model' : `Haiku prior + your picks (fit from ${calibrate.MIN_FIT})`
    const lines = s.rows.map(
      r => `${r.label.padEnd(8)} offered ${String(r.offered).padStart(4)}  predicted ${pct(r.predicted).padStart(4)}  actual ${pct(r.actual).padStart(4)}`,
    )
    return {
      text: [`${s.resolved} choices of ${s.total} shown · percentages from: ${source}`, ...lines, `log-loss ${s.logLoss.toFixed(3)} (lower is better)`].join('\n'),
    }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const s = await read($, suggestion)
    if (s === null) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const below = await next(e)
    const close = () => update($, suggestion, () => null)
    const pick = async (skill: string, rank: number) => {
      await close()
      if (s.mode === 'hold') {
        await $.prompt.fill({ text: `/${skill} ${s.original}` })
        return
      }
      await choose($, s.id, (rank + 1) as 1 | 2 | 3)
      await $.prompt.fill({ text: `/${skill} ` })
    }
    const without = async () => {
      await close()
      if (s.mode === 'hold') {
        bypass = logic.normalise(s.original)
        await $.prompt.fill({ text: s.original })
        return
      }
      await choose($, s.id, 'without')
    }
    const top = s.options[0]?.skill ?? ''
    const neverTop = async () => {
      const list = await never($)
      if (!list.includes(top)) await $.store.set('never', [...list, top])
      await without()
    }
    if (s.options.length === 0) {
      return (
        <Box flexDirection="column">
          <Box flexDirection="row" gap={1} flexWrap="wrap">
            <Text color="cyan" wrap="wrap">{`skill-suggest · ${s.hint ?? ''}`}</Text>
            <Button key="dismiss" label="Dismiss" onPress={close} />
          </Box>
          {below}
        </Box>
      )
    }
    return (
      <Box flexDirection="column">
        {s.hint !== undefined && <Text color="cyan" wrap="wrap">{`skill-suggest · ${s.hint}`}</Text>}
        <Text color="cyan" wrap="wrap">
          {`skill-suggest${s.mode === 'after' ? ' (sent)' : ''} · ${s.reason}`}
        </Text>
        <Box flexDirection="row" gap={1} flexWrap="wrap">
          {s.options.map((o, i) => (
            <Button
              key={`pick:${i}`}
              variant={i === 0 && s.mode === 'hold' ? 'primary' : 'secondary'}
              label={`${i + 1} /${logic.shortName(o.skill)} ${pct(o.p)}`}
              onPress={() => pick(o.skill, i)}
            />
          ))}
          <Button key="without" label={`Without ${pct(s.pWithout)}`} onPress={without} />
          <Button key="never" label={`Never /${logic.shortName(top)}`} onPress={neverTop} />
          <Button key="dismiss" label="Dismiss" onPress={close} />
        </Box>
        {below}
      </Box>
    )
  })
}
