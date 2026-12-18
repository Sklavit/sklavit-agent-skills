import type { CommandRunInput, On, SessionCompactInput, SessionContextBreakdown, SessionMessage, TurnCompleteInput } from 'claude-code'
import { type Engine, expect, test } from 'claude-code/testing'
import {
  addRecalls,
  addSkillLoad,
  cut,
  EDITOR_ARGV,
  findIndex,
  joinPath,
  markCompacted,
  mentions,
  parseIndex,
  usedFromMessages,
} from '../hooks/register'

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
function engine(
  on: On,
  { fsFails = false, index = '', messages = [] as SessionMessage[], terminal = true, version = 3 } = {},
) {
  const seen = { opens: 0, runs: [] as string[][], writes: [] as { path: string; text: string; ifVersion?: number }[] }
  on('process.run', (_$, e) => {
    if (!terminal) throw new Error('no terminal')
    seen.runs.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false, version } }))
  on('fs.write', (_$, e) => {
    seen.writes.push({ path: e.path, text: e.text, ifVersion: e.ifVersion })
    return { value: { isSet: e.ifVersion === version, version: version + 1 } }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'memories' } }))
  on('command.list', () => ({
    value: [
      { name: 'commit', description: '', source: 'plugin', plugin: 'git' },
      { name: 'review', description: '', source: 'user' },
      { name: 'help', description: '', source: 'builtin' },
      { name: 'memories', description: '', source: 'plugin', plugin: 'memory-pane' },
    ],
  }))
  on('ui.open', () => (seen.opens++, { value: { isPlaced: true } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's1' }))
  on('session.messages', () => ({ value: messages }))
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
          skills: { totalSkills: 62, includedSkills: 60, tokens: 4100, skillFrontmatter: [] },
        } satisfies SessionContextBreakdown,
      },
      rateLimits: [],
    },
  }))
  on('fs.read', () => {
    if (fsFails) throw new Error('ENOENT')
    return { value: index }
  })
  return seen
}

const start = { cwd: '/w', surface: 'terminal' as const }

const mountPane = ($: Engine) =>
  $.ui.mount({
    plugin: 'memory-pane',
    component: 'Pane',
    requestId: 'memory-pane',
    surface: 'terminal',
    props: {
      title: 'Memories', isFocused: false, bodyColumns: 80, placement: 'dock',
      scroll: { offset: 0, bodyRows: 40 }, view: {},
    },
  })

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

test('a linked index line with no dash keeps only its words as the hook', () => {
  const [entry] = parseIndex('## Tools\n- [Notes](notes.md) per-folder notes\n')
  expect(entry).toEqual({ file: 'notes.md', title: 'Notes', hook: 'per-folder notes', section: 'Tools' })
})

test('cut never goes past its width', () => {
  expect(cut('abcdef', 0)).toBe('')
  expect(cut('abcdef', 1)).toBe('…')
  expect(cut('abcdef', 4)).toBe('abc…')
  expect(cut('abc', 4)).toBe('abc')
})

test('a file listed twice gets two rows that open apart, and counts once', async ($, on) => {
  engine(on, {
    index: '## A\n- [T](t.md) — one\n## B\n- [T again](t.md) — two\n',
    messages: [call('Read', { file_path: '/m/memory/t.md' })],
  })
  await $.command.run({ command: 'memories', args: '' } as CommandRunInput)
  const ui = await mountPane($)
  expect((await ui.find({ type: 'Text', text: /memories/ }))?.text).toContain('2 memories')
  expect((await ui.find({ type: 'Text', text: /used$/ }))?.text).toBe('1 used')
  await ui.press({ key: 'row:A#0' })
  expect(await ui.find({ type: 'Button', key: 'row:A#0', text: /▾/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'row:B#0', text: /▸/ })).toBeTruthy()
  await ui.unmount()
})

const ONE = { index: '## A\n- [T](t.md) — one\n', messages: [call('Read', { file_path: '/m/memory/t.md' })] }

test('edit opens the memory file in $EDITOR in the terminal', async ($, on) => {
  const seen = engine(on, ONE)
  await $.command.run({ command: 'memories', args: '' } as CommandRunInput)
  const ui = await mountPane($)
  await ui.press({ key: 'row:A#0' })
  await ui.press({ key: 'edit:row:A#0' })
  expect(seen.runs).toEqual([[...EDITOR_ARGV, '/m/memory/t.md']])
  expect(await ui.find({ type: 'Input' })).toBeUndefined()
  await ui.unmount()
})

test('with no terminal, edit opens the pane editor and saves at the version it read', async ($, on) => {
  const seen = engine(on, { ...ONE, terminal: false })
  await $.command.run({ command: 'memories', args: '' } as CommandRunInput)
  const ui = await mountPane($)
  await ui.press({ key: 'row:A#0' })
  await ui.press({ key: 'edit:row:A#0' })
  await ui.input({ key: 'input:row:A#0', text: 'new text' })
  expect(seen.writes).toEqual([{ path: '/m/memory/t.md', text: 'new text', ifVersion: 3 }])
  expect(await ui.find({ type: 'Input' })).toBeUndefined()
  await ui.unmount()
})

const COMMIT = { name: 'commit', source: 'git' }
const REVIEW = { name: 'review', source: 'user' }

test('a skill loaded twice is one row that counts both loads', () => {
  expect(addSkillLoad(addSkillLoad([], COMMIT), COMMIT)).toEqual([
    { name: 'commit', source: 'git', count: 2, beforeCompaction: false },
  ])
})

test('a skill loaded again after compaction starts over at the end', () => {
  const rows = markCompacted(addSkillLoad(addSkillLoad([], COMMIT), REVIEW))
  expect(addSkillLoad(rows, COMMIT)).toEqual([
    { ...REVIEW, count: 1, beforeCompaction: true },
    { ...COMMIT, count: 1, beforeCompaction: false },
  ])
})

/** Answers the Skill tool as a session does; `deny` refuses every call. */
function skillTool(on: On, { deny = false } = {}) {
  on('tool.call', { tool: 'Skill' }, (_$, e) =>
    (deny ? { deny: 'no' } : { result: { success: true, commandName: e.skill } }) as never,
  )
  on('command.run', () => ({ text: '' }))
}

const skillTexts = async ($: Engine) => {
  const ui = await mountPane($)
  const texts = (await ui.findAll({ type: 'Text' })).map(node => node.text)
  await ui.unmount()
  return texts
}

test("the pane lists the skills the main thread loads, not a subagent's", async ($, on) => {
  engine(on)
  skillTool(on)
  await $.command.run({ command: 'memories', args: '' } as CommandRunInput)
  await $.tool.call({ tool: 'Skill', skill: 'review', agentId: 'a1' })
  await $.tool.call({ tool: 'Skill', skill: 'commit' })
  await $.tool.call({ tool: 'Skill', skill: 'commit' })
  const texts = await skillTexts($)
  expect(texts).toContain('▾ Skills (1)')
  expect(texts).toContain('  commit · git · ×2')
  expect(texts.some(text => text?.includes('review'))).toBe(false)
})

test('a Skill call records a built-in or unlisted skill too', async ($, on) => {
  engine(on)
  skillTool(on)
  await $.command.run({ command: 'memories', args: '' } as CommandRunInput)
  await $.tool.call({ tool: 'Skill', skill: 'help' })
  await $.tool.call({ tool: 'Skill', skill: 'hidden' })
  const texts = await skillTexts($)
  expect(texts).toContain('  help · builtin · ×1')
  expect(texts).toContain('  hidden · skill · ×1')
})

test('a refused Skill call loads nothing', async ($, on) => {
  engine(on)
  skillTool(on, { deny: true })
  await $.command.run({ command: 'memories', args: '' } as CommandRunInput)
  await $.tool.call({ tool: 'Skill', skill: 'commit' })
  expect(await skillTexts($)).toContain('▾ Skills (0)')
})

test('a command typed into the context counts; a built-in or display-only one does not', async ($, on) => {
  engine(on)
  skillTool(on)
  await $.command.run({ command: 'memories', args: '' } as CommandRunInput)
  await $.command.run({ command: 'review', args: '' } as CommandRunInput)
  await $.command.run({ command: 'help', args: '' } as CommandRunInput)
  const texts = await skillTexts($)
  expect(texts).toContain('▾ Skills (1)')
  expect(texts).toContain('  review · user · ×1')
})

test('after compaction the skills loaded before it are greyed under a divider', async ($, on) => {
  engine(on)
  skillTool(on)
  on('session.compact', () => ({ messages: [say('summary')] }))
  const compact = (more: Pick<SessionCompactInput, 'trigger' | 'agentId'>) => $.session.compact({ messages: [say('x')], ...more } as SessionCompactInput)
  await $.command.run({ command: 'memories', args: '' } as CommandRunInput)
  await $.tool.call({ tool: 'Skill', skill: 'commit' })
  await compact({ trigger: 'precompute' })
  await compact({ trigger: 'auto', agentId: 'a1' })
  expect(await skillTexts($)).toContain('▾ Skills (1)')
  await compact({ trigger: 'manual' })
  await $.tool.call({ tool: 'Skill', skill: 'review' })
  const ui = await mountPane($)
  expect((await ui.find({ type: 'Text', text: /^▾ Skills/ }))?.text).toBe('▾ Skills (1, 1 before compaction)')
  expect(await ui.find({ type: 'Text', text: /before compaction ──/ })).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /commit ·/ }))?.props.dimColor).toBe(true)
  expect((await ui.find({ type: 'Text', text: /review ·/ }))?.props.dimColor).toBeFalsy()
  await ui.unmount()
})

test('with no skill loaded the pane says so and shows the catalogue', async ($, on) => {
  engine(on)
  await $.command.run({ command: 'memories', args: '' } as CommandRunInput)
  const texts = await skillTexts($)
  expect(texts).toContain('▾ Skills (0)')
  expect(texts).toContain('  No skills loaded in this session.')
  expect(texts).toContain('  catalogue: 62 skills, 60 in budget, ~4.1k')
})
