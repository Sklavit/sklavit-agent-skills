import type { EngineInterface, PluginOptions, Register, SessionContextUsage, Timer } from 'claude-code'

const DEFAULT_IDLE_MINUTES = 50
// Below this many conversation tokens a cold re-read is cheap: no handoff needed.
const DEFAULT_MIN_TOKENS = 40_000
const DEFAULT_POKES = 3
const HANDOFF_COMMAND = 'mattpocock-skills:handoff'

// No effort named: another level would rewrite the whole conversation into a new cache entry.
export const KEEP_WARM_PROMPT =
  'Keep-alive ping from a plugin, to keep the prompt cache warm. Reply with "ok" only. ' +
  'You have no tools; answer at once without thinking it over.'

const LAST_TURN = { plugin: 'sklavit-idle-handoff', key: 'lastTurn' } as const

// What the handoff document must keep. The model fills it in during the handoff turn.
export const BRIEF = [
  'Preserve the following, concretely, and prefer them over narrative:',
  '',
  '- goal: the one-sentence objective of the session as it now stands.',
  '- next: the immediate next action, verb-anchored (edit <path>, run <command>,',
  '  inspect <file> for <issue>, ask user <question>, wait for agent <id>),',
  '  concrete enough to execute without asking the user to restate it.',
  '- files: the minimum set of paths needed to execute next, spec or plan first',
  '  and code after in relevance order. Drop scratch and throwaway files.',
  '- decisions: what was decided and why, and constraints the user stated as',
  '  hard requirements or anti-patterns.',
  '- blockers: review findings not yet addressed, failing tests, questions',
  '  awaiting the user.',
  '- state: uncommitted changes, test status with the shortest command that',
  '  reruns them, work left mid-implementation, and any subagent still running.',
  '',
  'Quote paths, identifiers, commands, decisions and constraints verbatim.',
  'Drop exploratory dead ends that were not acted on, unless one underpins a',
  'blocker or a decision that still stands.',
].join('\n')

type State = {
  timer?: Timer
  // Bumped on every disarm, so an arm still awaiting its reads can tell it was overtaken.
  generation: number
  // Set while the handoff turn runs: its turn.complete must not re-arm, or it repeats every idle stretch.
  isHandingOff: boolean
  // Pokes sent since the last user turn.
  pokes: number
  // cmux's CLI and this session's surface, read at the first poke; null outside cmux.
  cmux?: [cli: string, surface: string] | null
}

function nonNegative(raw: unknown): number | undefined {
  if (raw === undefined || raw === '') return undefined
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? n : undefined
}

const idleDelayMs = (options: PluginOptions) => (nonNegative(options.idleMinutes) || DEFAULT_IDLE_MINUTES) * 60_000
const minTokens = (options: PluginOptions) => nonNegative(options.minTokens) ?? DEFAULT_MIN_TOKENS
const maxPokes = (options: PluginOptions) => Math.floor(nonNegative(options.pokes) ?? DEFAULT_POKES)
const approx = (n: number) => (n < 1000 ? `${n}` : `${Math.round(n / 1000)}k`)

/** The conversation as /context's Messages row counts it; the whole context when there is no breakdown. */
function conversationTokens(context: SessionContextUsage) {
  const row = context.breakdown?.categories.find((c) => c.kind === 'used' && c.name === 'Messages')
  return row?.tokens ?? context.tokens
}

function disarm(state: State) {
  state.generation++
  state.timer?.cancel()
  state.timer = undefined
}

function forget($: EngineInterface) {
  return $.state.set(LAST_TURN, null).catch(() => {})
}

async function remember($: EngineInterface, state: State, at: number) {
  const sessionId = await $.session.id()
  await $.state.set(LAST_TURN, { sessionId, at, pokes: state.pokes })
}

/** Starts the next idle wait from `at` and stores it, unless a turn overtook the arm made at `armed`. */
async function restart($: EngineInterface, state: State, options: PluginOptions, armed: number, at: number) {
  if (armed !== state.generation) return
  schedule($, state, idleDelayMs(options), options)
  // Unstored, the live timer still runs; only a reload loses the rest of this idle stretch.
  await remember($, state, at).catch(() => {})
  // A turn.start that disarmed meanwhile may have cleared it before this write landed.
  if (armed !== state.generation) await forget($)
}

// A native macOS banner. The text goes in as arguments, never into the script.
const OSASCRIPT = [
  'osascript', '-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title (item 2 of argv)', '-e', 'end run',
]

/** True when the command exits 0 within 5 seconds. */
async function run($: EngineInterface, argv: string[]) {
  const done = await $.process.run(argv, { timeoutMs: 5_000 }).catch(() => undefined)
  return done?.exitCode === 0
}

/**
 * The person's own notification channel. With `notifyChannel: 'cmux'`, first `cmux notify` on this
 * session's surface: a macOS banner plus the pane ring and sidebar badge. A macOS banner through
 * osascript when nothing else sent it, or first and only with `notifyChannel: 'osascript'`.
 */
async function notify($: EngineInterface, state: State, options: PluginOptions, title: string, body: string) {
  if (options.notifyChannel === 'cmux' && state.cmux === undefined) {
    const [cli, surface] = await Promise.all([$.env.get('CMUX_BUNDLED_CLI_PATH'), $.env.get('CMUX_SURFACE_ID')])
    state.cmux = cli && surface ? [cli, surface] : null
  }
  if (options.notifyChannel === 'cmux' && state.cmux) {
    const [cli, surface] = state.cmux
    if (await run($, [cli, 'notify', '--title', title, '--body', body, '--surface', surface])) return
  }
  if (options.notifyChannel !== 'osascript') {
    const sent = await $.ui.notify(body, { title, key: 'idle-poke' }).catch(() => undefined)
    if (sent?.isSent) return
  }
  await run($, [...OSASCRIPT, body, title])
}

/** Notifies the person and re-reads the conversation through the cache, which renews its lifetime. */
async function poke($: EngineInterface, state: State, options: PluginOptions, armed: number) {
  state.pokes++
  // The next wait starts now, not when the replies come.
  await restart($, state, options, armed, await $.clock.now())
  // A turn started meanwhile: the person is back.
  if (armed !== state.generation) return
  const total = maxPokes(options)
  const left = total - state.pokes
  const minutes = (idleDelayMs(options) / 60_000) * state.pokes
  const next = left === 0 ? 'handoff next' : `${left} more poke(s) before handoff`
  const [, reply] = await Promise.all([
    notify($, state, options, 'Session going cold', `Idle ${minutes}m: ${next}.`),
    $.model.fork({ prompt: KEEP_WARM_PROMPT }).catch(() => undefined),
  ])
  $.ui.log(
    reply?.isAnswered
      ? `poke ${state.pokes}/${total}: cache read ${approx(reply.usage.cache_read_input_tokens)} tokens`
      : `poke ${state.pokes}/${total}: no keep-warm reply (${reply ? reply.reason : 'fork failed'})`,
  )
}

async function onIdle($: EngineInterface, state: State, options: PluginOptions) {
  const armed = state.generation
  try {
    // The size is read once per idle stretch: a conversation does not grow while idle.
    if (state.pokes === 0) {
      const floor = minTokens(options)
      const { context } = await $.session.usage({ breakdown: 'full' })
      // A turn started meanwhile: the person is back.
      if (armed !== state.generation) return
      const conversation = conversationTokens(context) ?? 0
      if (conversation < floor) {
        $.ui.log(`no pokes or handoff: the conversation is ${approx(conversation)} tokens, under the ${approx(floor)} floor`)
        return
      }
    }
    if (state.pokes < maxPokes(options)) return await poke($, state, options, armed)
    state.isHandingOff = true
    await $.command.run({ command: HANDOFF_COMMAND, args: BRIEF })
  } catch {
    // An unknown command or a busy session: no handoff turn will follow, so let the next turn re-arm.
    state.isHandingOff = false
  }
}

function schedule($: EngineInterface, state: State, ms: number, options: PluginOptions) {
  state.timer = $.clock.after(ms, () => {
    state.timer = undefined
    void onIdle($, state, options)
  })
}

async function arm($: EngineInterface, state: State, options: PluginOptions) {
  disarm(state)
  state.pokes = 0
  const armed = state.generation
  await restart($, state, options, armed, await $.clock.now())
}

/** After a reload, which cancels the timer: re-arms for what is left of the delay since the last turn or poke. */
async function rearm($: EngineInterface, state: State, options: PluginOptions) {
  disarm(state)
  const armed = state.generation
  const { value: last } = await $.state.get(LAST_TURN)
  const sessionId = await $.session.id()
  const now = await $.clock.now()
  if (armed !== state.generation || !last || last.sessionId !== sessionId) return
  const left = last.at + idleDelayMs(options) - now
  if (left <= 0) return
  // An older version stored no count.
  state.pokes = last.pokes ?? 0
  schedule($, state, left, options)
}

/**
 * Arms a timer when a main-loop turn completes and cancels it when the next turn starts or the session
 * ends. When it fires and the conversation is big enough, pokes: a notification plus a keep-warm fork,
 * then waits again. After `pokes` pokes, runs the handoff skill with BRIEF as its argument, once per
 * idle stretch.
 */
export const register: Register = (on, options) => {
  const state: State = { generation: 0, isHandingOff: false, pokes: 0 }

  on('turn.start', async ($, e, next) => {
    disarm(state)
    await forget($)
    // A poke banner left up goes stale; the handoff turn takes back the last one too.
    if (state.pokes > 0) await $.ui.cancelNotify('idle-poke').catch(() => {})
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined) return result
    if (state.isHandingOff) {
      state.isHandingOff = false
      return result
    }
    // never let arming the timer break the turn
    await arm($, state, options).catch(() => {})
    return result
  })

  on('session.end', async ($, e, next) => {
    disarm(state)
    state.isHandingOff = false
    await forget($)
    return next(e)
  })

  // Also fires on a reload of the module (/reload-plugins, an options change), which cancels the timer.
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await rearm($, state, options).catch(() => {})
    return result
  })
}
