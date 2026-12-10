import type { CommandRunInput, On, SessionContextBreakdown, SessionMessage, TurnCompleteInput } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { addRecalls, findIndex, joinPath, mentions, usedFromMessages } from '../hooks/register'

const DIR = '/home/u/.claude/projects/p/memory'
const FILES = ['scoping_report.md', 'testing.md']

const say = (text: string): SessionMessage => ({ role: 'assistant', text, toolUses: [] })
const call = (tool: string, input: Record<string, unknown>): SessionMessage => ({
  role: 'assistant',
  text: '',
  toolUses: [{ tool_use_id: 't1', tool, input }],
})

test('an edit of MEMORY.md does not mark the memories it lists', () => {
  const edit = call('Edit', {
    file_path: `${DIR}/MEMORY.md`,
    old_string: '- [Scoping](scoping_report.md)',
    new_string: '- [Scoping](scoping_report.md)\n- [Testing](testing.md)',
  })
  expect(usedFromMessages([edit], DIR, FILES)).toEqual({})
})

test('a read or an edit of the memory file itself counts', () => {
  const messages = [
    call('Read', { file_path: `${DIR}/scoping_report.md` }),
    call('Edit', { file_path: `${DIR}/testing.md`, old_string: 'a', new_string: 'b' }),
    call('Bash', { command: `cat ${DIR}/testing.md` }),
  ]
  expect(usedFromMessages(messages, DIR, FILES)).toEqual({
    'scoping_report.md': ['read'],
    'testing.md': ['edited', 'read'],
  })
})

test('a file elsewhere with the same name does not count', () => {
  const messages = [
    call('Read', { file_path: '/repo/docs/scoping_report.md' }),
    say('Read docs/scoping_report.md for the layout.'),
  ]
  expect(usedFromMessages(messages, DIR, FILES)).toEqual({})
})

test('a reply that names the memory file cites it', () => {
  expect(usedFromMessages([say('See `testing.md`.')], DIR, FILES)).toEqual({ 'testing.md': ['cited'] })
  expect(usedFromMessages([say(`Per ${DIR}/testing.md.`)], DIR, FILES)).toEqual({ 'testing.md': ['cited'] })
})

test('mentions needs the whole name', () => {
  expect(mentions('report.md', 'report.md')).toBe(true)
  expect(mentions('scoping_report.md', 'report.md')).toBe(false)
  expect(mentions('report.mdx', 'report.md')).toBe(false)
  expect(mentions('read report.md.', 'report.md')).toBe(true)
})

test('recalls from another session are dropped', () => {
  const first = addRecalls({ sessionId: '', map: {} }, 's1', ['testing.md'])
  expect(first).toEqual({ sessionId: 's1', map: { 'testing.md': ['recalled'] } })
  expect(addRecalls(first, 's1', ['scoping_report.md']).map).toEqual({
    'testing.md': ['recalled'],
    'scoping_report.md': ['recalled'],
  })
  expect(addRecalls(first, 's2', ['scoping_report.md'])).toEqual({
    sessionId: 's2',
    map: { 'scoping_report.md': ['recalled'] },
  })
})

test("a subagent's turn does not refresh the pane", async ($, on) => {
  let usageCalls = 0
  on('session.usage', () => {
    usageCalls += 1
    return { value: { startedAt: 0, context: { tokens: 0, window: 1 }, rateLimits: [] } }
  })
  on('turn.complete', (_$, e) => ({ text: e.answer }))
  const turn = { answer: 'x', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' }
  await $.turn.complete({ ...turn, agentId: 'a1' } as TurnCompleteInput)
  expect(usageCalls).toBe(0)
  await $.turn.complete(turn as TurnCompleteInput)
  expect(usageCalls).toBe(1)
})

test('Windows paths: the index is found and paths join with a backslash', () => {
  const index = 'C:\\Users\\u\\.claude\\projects\\p\\memory\\MEMORY.md'
  const files = [
    { path: 'C:\\repo\\CLAUDE.md', type: 'Project', tokens: 1 },
    { path: index, type: 'AutoMem', tokens: 1 },
  ]
  expect(findIndex(files)?.path).toBe(index)
  expect(joinPath('C:\\m', 'a.md')).toBe('C:\\m\\a.md')
  expect(joinPath('/m', 'a.md')).toBe('/m/a.md')
})

/** Answers what the module asks of the engine; `fsFails` makes every file read reject. */
function engine(on: On, { fsFails = false } = {}) {
  const seen = { opens: 0, state: new Map<string, unknown>() }
  on('command.register', () => ({ value: { command: 'memories' } }))
  on('ui.open', () => (seen.opens++, { value: { isPlaced: true } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's1' }))
  on('session.messages', () => ({ value: [] }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: {
        tokens: 0,
        window: 1,
        breakdown: {
          categories: [], totalTokens: 0, maxTokens: 1, rawMaxTokens: 1, autocompactSource: 'model-default',
          percentage: 0, gridRows: [], model: 'test', mcpTools: [], agents: [], isAutoCompactEnabled: true,
          apiUsage: null, memoryFiles: [{ path: '/m/memory/MEMORY.md', type: 'AutoMem', tokens: 1 }],
        } satisfies SessionContextBreakdown,
      },
      rateLimits: [],
    },
  }))
  on('fs.read', () => {
    if (fsFails) throw new Error('ENOENT')
    return { value: '' }
  })
  return seen
}

const start = { cwd: '/w', surface: 'terminal' as const }

test('the pane opens by itself once, and only in an interactive session', async ($, on) => {
  const seen = engine(on)
  await $.session.start({ ...start, isInteractive: false })
  expect(seen.opens).toBe(0)
  await $.session.start({ ...start, isInteractive: true })
  await $.session.start({ ...start, isInteractive: true })
  expect(seen.opens).toBe(1)
})

test('/memories opens the pane when MEMORY.md cannot be read, and keeps its text from the model', async ($, on) => {
  const seen = engine(on, { fsFails: true })
  const result = await $.command.run({ command: 'memories', args: '' } as CommandRunInput)
  expect(seen.opens).toBe(1)
  expect(result).toMatchObject({ text: 'Memories pane opened.', isTextDisplayOnly: true })
})
