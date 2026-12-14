import type { ContextCategory, ContextCategoryKind, On, SessionContextBreakdown, TurnCompleteInput } from 'claude-code'
import { type Engine, expect, mock, test, tier } from 'claude-code/testing'
import { BRIEF, KEEP_WARM_PROMPT } from '../hooks/register'

tier('user')

const MIN = 60_000
const T0 = Date.parse('2026-11-10T18:00:00')

type Stored = { sessionId: string; at: number; pokes?: number } | null
const NO_POKES = { options: { pokes: 0 } }
const CMUX = { options: { notifyChannel: 'cmux' } }
const OSASCRIPT = ['osascript', '-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title (item 2 of argv)', '-e', 'end run']
const FIRST_POKE = 'Idle 50m: 2 more poke(s) before handoff.'

const row = (name: string, tokens: number, kind: ContextCategoryKind = 'used'): ContextCategory =>
  ({ name, tokens, kind, color: 'inactive', isDeferred: false })

function breakdown(messages: number): SessionContextBreakdown {
  const total = messages + 20_000
  return {
    categories: [row('System prompt', 20_000), row('Messages', messages), row('Free space', 1_000_000 - total, 'free')],
    totalTokens: total, maxTokens: 1_000_000, rawMaxTokens: 1_000_000, autocompactSource: 'model-default', percentage: 1,
    gridRows: [], model: 'test', memoryFiles: [], mcpTools: [], agents: [], isAutoCompactEnabled: true, apiUsage: null,
  }
}

/** Answers everything the module reads beneath it, and records each command it runs. */
function setup(
  on: On,
  {
    messages = 200_000,
    stored = null as Stored,
    runThrows = false,
    forkAnswers = true,
    cmuxExit = undefined as number | undefined,
    hangs = '' as '' | 'cmux' | 'fork',
    notifySent = true,
    pokeWrite = undefined as Promise<void> | 'fails' | undefined,
  } = {},
) {
  const clock = mock.clock(on, { now: T0 })
  const seen = {
    runs: [] as { command: string; args: string }[],
    logs: [] as string[],
    notes: [] as string[],
    forks: [] as string[],
    procs: [] as string[][],
    cancels: [] as string[],
    usageReads: 0,
    stored,
  }
  on('session.usage', () => (seen.usageReads++, { value: { startedAt: 0, context: { tokens: messages + 20_000, window: 1_000_000, breakdown: breakdown(messages) }, rateLimits: [] } }))
  on('command.run', (_$, e) => {
    if (runThrows) throw new Error('unknown command')
    seen.runs.push({ command: e.command, args: e.args })
    return {}
  })
  on('ui.log', (_$, e) => (seen.logs.push(e.text), { value: undefined }))
  on('ui.notify', (_$, e) => {
    seen.notes.push(e.text)
    return { value: notifySent ? { isSent: true as const, channel: 'client' as const } : ({ isSent: false, reason: 'no-channel' } as never) }
  })
  on('ui.cancelNotify', (_$, e) => (seen.cancels.push(e.key), { value: { isSent: true } }))
  mock.env(on, cmuxExit === undefined ? {} : { CMUX_BUNDLED_CLI_PATH: '/bin/cmux', CMUX_SURFACE_ID: 'S1' })
  const never = new Promise<never>(() => {})
  on('process.run', (_$, e) => {
    seen.procs.push([...e.argv])
    if (hangs === 'cmux') return never
    return { value: { exitCode: cmuxExit ?? 1, stdout: '', stderr: '' } as never }
  })
  on('model.fork', (_$, e) => {
    seen.forks.push(e.prompt)
    if (hangs === 'fork') return never
    const usage = { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 180_000, cache_creation_input_tokens: 0 }
    return {
      value: forkAnswers
        ? ({ isAnswered: true, text: 'ok', usage } as never)
        : ({ isAnswered: false, reason: 'nothing-to-fork' } as const),
    }
  })
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_$, e) => ({ text: e.answer }))
  on('session.end', (_$, e) => ({ sessionId: e.sessionId }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's1' }))
  on('state.get', () => ({ value: { value: seen.stored, version: 0 } }))
  on('state.set', async (_$, e) => {
    // A poke's write: held until the test lets it land, or refused.
    if ((e.value as Stored)?.pokes && pokeWrite === 'fails') return { deny: 'storage error' }
    if ((e.value as Stored)?.pokes) await pokeWrite
    seen.stored = e.value as Stored
    return { value: { isSet: true as const, version: 1 } }
  })
  return { clock, seen }
}

const turnDone = ($: Engine, extra: Partial<TurnCompleteInput> = {}) =>
  $.turn.complete({ answer: 'hi', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', ...extra } as TurnCompleteInput)
const turnStart = ($: Engine) => $.turn.start({ text: 'back', turnId: 't2' })
const reload = ($: Engine) => $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })

async function idle(clock: { advance(ms: number): Promise<void>; settle(): Promise<void> }, ms: number) {
  await clock.advance(ms)
  await clock.settle()
}

test('runs the handoff with the brief 50 minutes after the last turn', NO_POKES, async ($, on) => {
  const { clock, seen } = setup(on)
  await turnDone($)
  await idle(clock, 50 * MIN - 1)
  expect(seen.runs).toEqual([])
  await idle(clock, 2)
  expect(seen.runs).toEqual([{ command: 'mattpocock-skills:handoff', args: BRIEF }])
})

test('the idleMinutes option overrides the delay', { options: { ...NO_POKES.options, idleMinutes: 5 } }, async ($, on) => {
  const { clock, seen } = setup(on)
  await turnDone($)
  await idle(clock, 5 * MIN + 1)
  expect(seen.runs.length).toBe(1)
})

test('a new turn cancels the timer', async ($, on) => {
  const { clock, seen } = setup(on)
  await turnDone($)
  await idle(clock, 30 * MIN)
  await turnStart($)
  await idle(clock, 2 * 60 * MIN)
  expect(seen.runs).toEqual([])
})

test('the session end cancels the timer', async ($, on) => {
  const { clock, seen } = setup(on)
  await turnDone($)
  await $.session.end({ sessionId: 's1', reason: 'clear' } as never)
  await idle(clock, 2 * 60 * MIN)
  expect(seen.runs).toEqual([])
})

test('a subagent turn does not arm the timer', async ($, on) => {
  const { clock, seen } = setup(on)
  await turnDone($, { agentId: 'a1' })
  await idle(clock, 2 * 60 * MIN)
  expect(seen.runs).toEqual([])
})

test('a conversation under the floor gets no handoff', NO_POKES, async ($, on) => {
  const { clock, seen } = setup(on, { messages: 12_000 })
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  expect(seen.runs).toEqual([])
  expect(seen.logs).toEqual(['no pokes or handoff: the conversation is 12k tokens, under the 40k floor'])
})

test('the minTokens option moves the floor', { options: { ...NO_POKES.options, minTokens: 10_000 } }, async ($, on) => {
  const { clock, seen } = setup(on, { messages: 12_000 })
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  expect(seen.runs.length).toBe(1)
})

test('the handoff turn does not re-arm: one handoff per idle stretch', NO_POKES, async ($, on) => {
  const { clock, seen } = setup(on)
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  await turnStart($)
  await turnDone($)
  await idle(clock, 3 * 60 * MIN)
  expect(seen.runs.length).toBe(1)
})

test('the user turn after a handoff arms again', NO_POKES, async ($, on) => {
  const { clock, seen } = setup(on)
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  await turnStart($)
  await turnDone($)
  await turnStart($)
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  expect(seen.runs.length).toBe(2)
})

test('a failed command run lets the next turn re-arm', NO_POKES, async ($, on) => {
  const { clock, seen } = setup(on, { runThrows: true })
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  await turnStart($)
  await turnDone($)
  expect(seen.stored).toEqual({ sessionId: 's1', at: T0 + 50 * MIN + 1, pokes: 0 })
})

test('a reload re-arms for the time left since the last turn', NO_POKES, async ($, on) => {
  const { clock, seen } = setup(on, { stored: { sessionId: 's1', at: T0 - 20 * MIN } })
  await reload($)
  await idle(clock, 30 * MIN - 1)
  expect(seen.runs).toEqual([])
  await idle(clock, 2)
  expect(seen.runs.length).toBe(1)
})

test('a reload past the deadline does nothing', async ($, on) => {
  const { clock, seen } = setup(on, { stored: { sessionId: 's1', at: T0 - 2 * 60 * MIN } })
  await reload($)
  await idle(clock, 3 * 60 * MIN)
  expect(seen.runs).toEqual([])
})

test('pokes 3 times, 50 minutes apart, then hands off', async ($, on) => {
  const { clock, seen } = setup(on)
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  expect(seen.notes).toEqual([FIRST_POKE])
  expect(seen.forks).toEqual([KEEP_WARM_PROMPT])
  expect(seen.logs).toEqual(['poke 1/3: cache read 180k tokens'])
  await idle(clock, 100 * MIN)
  expect(seen.notes.length).toBe(3)
  expect(seen.notes[2]).toBe('Idle 150m: handoff next.')
  expect(seen.runs).toEqual([])
  await idle(clock, 50 * MIN)
  expect(seen.runs).toEqual([{ command: 'mattpocock-skills:handoff', args: BRIEF }])
  expect(seen.forks.length).toBe(3)
})

test('a user turn between pokes starts the count again', async ($, on) => {
  const { clock, seen } = setup(on)
  await turnDone($)
  await idle(clock, 100 * MIN + 1)
  expect(seen.forks.length).toBe(2)
  await turnStart($)
  await turnDone($)
  await idle(clock, 150 * MIN + 1)
  expect(seen.forks.length).toBe(5)
  expect(seen.runs).toEqual([])
})

test('the next turn takes back the poke notification', async ($, on) => {
  const { clock, seen } = setup(on)
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  await turnStart($)
  expect(seen.cancels).toEqual(['idle-poke'])
})

test('a poke stores its time and count', async ($, on) => {
  const { clock, seen } = setup(on)
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  expect(seen.stored).toEqual({ sessionId: 's1', at: T0 + 50 * MIN, pokes: 1 })
})

test('a reload between pokes resumes the count', async ($, on) => {
  const { clock, seen } = setup(on, { stored: { sessionId: 's1', at: T0 - 20 * MIN, pokes: 3 } })
  await reload($)
  await idle(clock, 30 * MIN + 1)
  expect(seen.forks).toEqual([])
  expect(seen.runs.length).toBe(1)
})

test('a stored value with no count resumes at the first poke', async ($, on) => {
  const { clock, seen } = setup(on, { stored: { sessionId: 's1', at: T0 - 20 * MIN } })
  await reload($)
  await idle(clock, 30 * MIN + 1)
  expect(seen.forks.length).toBe(1)
  expect(seen.runs).toEqual([])
})

test('a user back while a poke stores its count gets no notification and no fork', async ($, on) => {
  let land = () => {}
  const { clock, seen } = setup(on, { pokeWrite: new Promise<void>((resolve) => (land = resolve)) })
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  await turnStart($)
  land()
  await clock.settle()
  expect(seen.notes).toEqual([])
  expect(seen.forks).toEqual([])
  expect(seen.stored).toBeNull()
})

test('a poke that cannot store its count still notifies and keeps the cache warm', async ($, on) => {
  const { clock, seen } = setup(on, { pokeWrite: 'fails' })
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  expect(seen.notes).toEqual([FIRST_POKE])
  expect(seen.forks).toEqual([KEEP_WARM_PROMPT])
})

test('a fork with no reply is logged and the pokes go on', async ($, on) => {
  const { clock, seen } = setup(on, { forkAnswers: false })
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  expect(seen.logs).toEqual(['poke 1/3: no keep-warm reply (nothing-to-fork)'])
  await idle(clock, 150 * MIN)
  expect(seen.runs.length).toBe(1)
})

test('a conversation under the floor gets no poke', async ($, on) => {
  const { clock, seen } = setup(on, { messages: 12_000 })
  await turnDone($)
  await idle(clock, 3 * 60 * MIN)
  expect(seen.forks).toEqual([])
  expect(seen.notes).toEqual([])
})

test('by default a poke notifies through the notification channel, even inside cmux', async ($, on) => {
  const { clock, seen } = setup(on, { cmuxExit: 0 })
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  expect(seen.notes).toEqual([FIRST_POKE])
  expect(seen.procs).toEqual([])
})

test('inside cmux a poke notifies through cmux notify on this surface', CMUX, async ($, on) => {
  const { clock, seen } = setup(on, { cmuxExit: 0 })
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  expect(seen.procs).toEqual([
    ['/bin/cmux', 'notify', '--title', 'Session going cold', '--body', FIRST_POKE, '--surface', 'S1'],
  ])
  expect(seen.notes).toEqual([])
})

test('a failed cmux notify falls back to the notification channel', CMUX, async ($, on) => {
  const { clock, seen } = setup(on, { cmuxExit: 1 })
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  expect(seen.procs.length).toBe(1)
  expect(seen.notes).toEqual([FIRST_POKE])
})

test('reads the conversation size once per idle stretch', async ($, on) => {
  const { clock, seen } = setup(on)
  await turnDone($)
  await idle(clock, 200 * MIN + 1)
  expect(seen.runs.length).toBe(1)
  expect(seen.usageReads).toBe(1)
})

test('when the notification channel sends nothing, osascript is the last resort', async ($, on) => {
  const { clock, seen } = setup(on, { notifySent: false })
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  expect(seen.procs).toEqual([[...OSASCRIPT, FIRST_POKE, 'Session going cold']])
})

test('the osascript channel shows a macOS banner', { options: { notifyChannel: 'osascript' } }, async ($, on) => {
  const { clock, seen } = setup(on, { cmuxExit: 0 })
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  expect(seen.procs).toEqual([[...OSASCRIPT, FIRST_POKE, 'Session going cold']])
  expect(seen.notes).toEqual([])
})

test('a slow cmux notify does not hold back the keep-warm fork', CMUX, async ($, on) => {
  const { clock, seen } = setup(on, { cmuxExit: 0, hangs: 'cmux' })
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  expect(seen.procs.length).toBe(1)
  expect(seen.forks).toEqual([KEEP_WARM_PROMPT])
})

test('a slow keep-warm fork does not delay the next poke', async ($, on) => {
  const { clock, seen } = setup(on, { hangs: 'fork' })
  await turnDone($)
  await idle(clock, 50 * MIN + 1)
  await idle(clock, 50 * MIN)
  expect(seen.forks.length).toBe(2)
})
