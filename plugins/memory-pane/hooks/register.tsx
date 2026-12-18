import { atom, read, update } from 'claude-code'
import type { CommandInfo, Register, RenderChildren, SessionMessage } from 'claude-code'

import type { EditState, LoadedFile, MemoryEntry, RecallState, SkillCatalogue, SkillRow, UsedMap } from '../types'

const PANE = 'memory-pane'
const TITLE = 'Memories'
// null until the first refresh has read the context.
const loaded = atom({ plugin: 'memory-pane', key: 'loaded' } as const, null as LoadedFile[] | null, { shape: 'l2' })
const memDir = atom({ plugin: 'memory-pane', key: 'memDir' } as const, '', { shape: 'd1' })
const entries = atom({ plugin: 'memory-pane', key: 'entries' } as const, [] as MemoryEntry[], { shape: 'e1' })
const used = atom({ plugin: 'memory-pane', key: 'used' } as const, {} as UsedMap, { shape: 'u1' })
// Recalls of one session: a map kept from another session (before /clear) is not shown.
const recalled = atom({ plugin: 'memory-pane', key: 'recalled' } as const, { sessionId: '', map: {} } as RecallState, {
  shape: 'r2',
})
// Open rows ("row:<key>") and folded sections ("fold:<section>").
const expanded = atom({ plugin: 'memory-pane', key: 'expanded' } as const, [] as string[], { shape: 'x1' })
// Filter: false shows only used memories (the default), true shows all.
const showAll = atom({ plugin: 'memory-pane', key: 'showAll' } as const, false, { shape: 'a1' })
// Set once the pane opened by itself, so a plugin reload does not open it again.
const autoOpened = atom({ plugin: 'memory-pane', key: 'autoOpened' } as const, false, { shape: 'o1' })
// The file open in the pane's own editor, where the terminal cannot be handed to $EDITOR.
const editing = atom({ plugin: 'memory-pane', key: 'editing' } as const, null as EditState | null, { shape: 'ed1' })
// Skills the main thread loaded, in load order. Kept with the transcript, so a resume brings it back.
const skills = atom({ plugin: 'memory-pane', key: 'skills' } as const, [] as SkillRow[], { shape: 's3' })
const catalogue = atom({ plugin: 'memory-pane', key: 'catalogue' } as const, null as SkillCatalogue | null, {
  shape: 'c3',
})

const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit'])
// An attachment naming more files than this is an index listing, not a recall.
const MAX_RECALL_HITS = 5

const lastSeparator = (path: string) => Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
export const dirname = (path: string) => path.slice(0, lastSeparator(path))
export const basename = (path: string) => path.slice(lastSeparator(path) + 1)
/** `dir` and `file` joined with the separator `dir` itself uses (a backslash on Windows). */
export const joinPath = (dir: string, file: string) =>
  `${dir}${dir.includes('/') || !dir.includes('\\') ? '/' : '\\'}${file}`

/** The auto-memory index among the context's memory files. */
export const findIndex = (files: readonly LoadedFile[]) =>
  files.find(f => f.type === 'AutoMem' && basename(f.path) === 'MEMORY.md') ??
  files.find(f => basename(f.path) === 'MEMORY.md' && basename(dirname(f.path)) === 'memory')
/** `text` cut to at most `width` characters, an ellipsis marking the cut. */
export const cut = (text: string, width: number) => {
  if (text.length <= width) return text
  return width <= 0 ? '' : `${text.slice(0, width - 1)}…`
}

const addReason = (map: UsedMap, file: string, reason: string): UsedMap =>
  map[file]?.includes(reason) ? map : { ...map, [file]: [...(map[file] ?? []), reason] }

/**
 * Whether `text` names `name` as a whole token. A path or name character right before it (`docs/x.md` for
 * `x.md`) or a name character right after it does not count; a sentence's full stop does.
 */
export const mentions = (text: string, name: string): boolean => {
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    const before = text[at - 1] ?? ''
    const after = text.slice(at + name.length, at + name.length + 2)
    if (!/[\w.\-\/\\]/.test(before) && !/^[\w-]/.test(after) && !/^\.\w/.test(after)) return true
  }
  return false
}

/** Whether `text` names the memory file, by its full path or by its bare name. */
const namesMemory = (text: string, dir: string, file: string) =>
  mentions(text, joinPath(dir, file)) || mentions(text, file)

/**
 * The memory files the transcript's assistant messages used, and how.
 *
 * A tool call counts when one of its string arguments holds the file's full path: `edited` for an edit tool
 * whose `file_path` is that file, `read` otherwise. A bare name in a tool argument does not count, so an edit
 * of MEMORY.md does not mark the memories it lists. A reply counts as `cited` when it names the file.
 */
export const usedFromMessages = (messages: readonly SessionMessage[], dir: string, files: readonly string[]) => {
  let map: UsedMap = {}
  for (const message of messages) {
    if (message.role !== 'assistant') continue
    for (const use of message.toolUses ?? []) {
      const args = Object.values(use.input ?? {}).filter((v): v is string => typeof v === 'string')
      for (const file of files) {
        const path = joinPath(dir, file)
        if (!args.some(arg => mentions(arg, path))) continue
        map = addReason(map, file, EDIT_TOOLS.has(use.tool) && use.input.file_path === path ? 'edited' : 'read')
      }
    }
    for (const file of files) {
      if (namesMemory(message.text, dir, file)) map = addReason(map, file, 'cited')
    }
  }
  return map
}

/** The recalls after `hits` arrive in `sessionId`: a map from another session starts over. */
export const addRecalls = (state: RecallState, sessionId: string, hits: readonly string[]): RecallState => {
  const base = state.sessionId === sessionId ? state.map : {}
  return { sessionId, map: hits.reduce((acc, file) => addReason(acc, file, 'recalled'), base) }
}

/** Parse MEMORY.md: one entry per "- " line, grouped under its "## " heading. */
export const parseIndex = (text: string): MemoryEntry[] => {
  let section = 'Memory'
  const out: MemoryEntry[] = []
  for (const line of text.split('\n')) {
    const heading = /^##\s+(.*)/.exec(line)
    if (heading) {
      section = (heading[1] ?? section).trim()
      continue
    }
    if (!/^\s*[-*]\s+/.test(line)) continue
    const body = line.replace(/^\s*[-*]\s+/, '')
    const file =
      /\]\(([^)\s]+\.md)\)/.exec(body)?.[1] ?? /`([\w.-]+\.md)`/.exec(body)?.[1] ?? ''
    const title =
      /\[([^\]]+)\]/.exec(body)?.[1] ?? /\*\*([^*]+)\*\*/.exec(body)?.[1] ?? body
    const dash = body.search(/\s[—–]\s/)
    // With no dash the hook is the line less its title markup.
    const rest = body
      .replace(/\[[^\]]+\]\([^)]*\)|\*\*[^*]+\*\*/, '')
      .replace(/^[\s:;,.\-]+/, '')
      .trim()
    const hook = dash >= 0 ? body.slice(dash + 3).trim() : title === body ? '' : rest
    out.push({ file, title: title.trim(), hook, section })
  }
  return out
}

export const formatTokens = (tokens: number) => (tokens < 1000 ? `${tokens}` : `${(tokens / 1000).toFixed(1)}k`)

/**
 * The rows after one more load of a skill. A known skill counts again; a skill from before the last compaction
 * starts over at the end, as its old text may be gone from the context.
 */
export const addSkillLoad = (rows: readonly SkillRow[], load: Pick<SkillRow, 'name' | 'source'>): SkillRow[] => {
  const old = rows.find(row => row.name === load.name)
  if (old && !old.beforeCompaction) return rows.map(row => (row === old ? { ...old, count: old.count + 1 } : row))
  return [...rows.filter(row => row !== old), { ...load, count: 1, beforeCompaction: false }]
}

export const markCompacted = (rows: readonly SkillRow[]) => rows.map(row => ({ ...row, beforeCompaction: true }))

/**
 * Records a load of `name`, its source read from the command list. A typed built-in command loads no skill; a
 * Skill call always loads one, listed or not.
 */
const recordSkill = async ($: any, name: string, isTyped: boolean) => {
  const command = (await $.command.list()).find((one: CommandInfo) => one.name === name)
  if (isTyped && (!command || command.source === 'builtin')) return
  const load = { name, source: command?.plugin ?? command?.source ?? 'skill' }
  await update($, skills, rows => addSkillLoad(rows, load), { lasts: 'transcript' })
}

// Only the newest refresh writes: an older one that ends later would put back a stale state.
let generation = 0

const refresh = async ($: any) => {
  const mine = ++generation
  const isStale = () => mine !== generation
  const usage = await $.session.usage({ breakdown: 'summary' })
  const files: LoadedFile[] = (usage.context.breakdown?.memoryFiles ?? []).map((f: LoadedFile) => ({
    path: f.path,
    type: f.type,
    tokens: f.tokens,
  }))
  if (isStale()) return
  await update($, loaded, () => files)
  const listing = usage.context.breakdown?.skills
  await update($, catalogue, () =>
    listing ? { total: listing.totalSkills, included: listing.includedSkills, tokens: listing.tokens } : null,
  )
  const index = findIndex(files)
  if (!index) return
  const dir = dirname(index.path)
  const list = parseIndex(await $.fs.read(index.path))
  const messages: SessionMessage[] = await $.session.messages()
  if (isStale()) return
  const map = usedFromMessages(
    messages,
    dir,
    list.map(one => one.file).filter(Boolean),
  )
  await update($, memDir, () => dir)
  await update($, entries, () => list)
  await update($, used, () => map)
}

// $VISUAL, else $EDITOR, else vi, as git picks an editor.
export const EDITOR_ARGV = ['sh', '-c', '${VISUAL:-${EDITOR:-vi}} "$1"', 'sh']
// What sh exits with when it cannot find the editor command.
const COMMAND_NOT_FOUND = 127

/**
 * Opens `path` in the person's editor, handed the terminal as Ctrl+G does. Where that cannot be done (the
 * desktop app, VS Code, Windows, remote input) the pane opens its own editor on the file instead.
 */
const edit = async ($: any, path: string) => {
  let exitCode: number
  try {
    ;({ exitCode } = await $.process.run([...EDITOR_ARGV, path], { terminal: true }))
  } catch {
    const [text, stat] = await Promise.all([$.fs.read(path), $.fs.stat(path)])
    await update($, editing, () => ({ path, text, version: stat.version }))
    return
  }
  if (exitCode === COMMAND_NOT_FOUND) $.ui.toast('Editor not found: set $EDITOR or $VISUAL.')
  await refresh($).catch(() => undefined)
  $.ui.invalidate('ui.render')
}

/** Saves the pane editor's text, unless the file changed since the editor opened. */
const save = async ($: any, state: EditState, text: string) => {
  if (state.version === undefined) {
    await $.fs.write(state.path, text)
  } else if (!(await $.fs.write(state.path, text, { ifVersion: state.version })).isSet) {
    $.ui.toast('Not saved: the file changed since you opened it. Press edit again.')
    return
  }
  await update($, editing, () => null)
  await refresh($).catch(() => undefined)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'memories', description: 'Show loaded memories in a pane' })
    const result = await next(e)
    void refresh($).catch(() => undefined)
    if (e.isInteractive && !(await read($, autoOpened))) {
      await update($, autoOpened, () => true)
      void $.ui.open({ id: PANE, title: TITLE }).catch(() => undefined)
    }
    return result
  })

  on('command.run', { command: 'memories' }, async $ => {
    await refresh($).catch(() => undefined)
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Memories pane opened.', isTextDisplayOnly: true as const }
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    // A subagent's turn ends often and changes nothing the main transcript shows.
    if (e.agentId !== undefined) return result
    void refresh($).catch(() => undefined)
    return result
  })

  // Recalled memories arrive as injected attachments.
  on('prompt.attachment', async ($, e, next) => {
    const result = await next(e)
    const text = result.text ?? ''
    const dir = await read($, memDir)
    const list = await read($, entries)
    const hits = list.map(one => one.file).filter(file => file && namesMemory(text, dir, file))
    if (hits.length > 0 && hits.length <= MAX_RECALL_HITS) {
      const sessionId = await $.session.id()
      await update($, recalled, state => addRecalls(state, sessionId, hits))
    }
    return result
  })

  // A plugin above may keep `skill.prompt` from this mod, so a load is read from what asked for it. A subagent's
  // Skill call (it carries an agentId) loads into the subagent's context, not the main one.
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && result.deny === undefined && !result.isError) await recordSkill($, e.skill, false)
    return result
  })

  // A skill the person types as a slash command. The skill listing leaves out a skill only a person may run, so
  // any command that puts its answer into the context counts; a display-only answer reaches no context.
  on('command.run', async ($, e, next) => {
    const result = await next(e)
    if (!result.isTextDisplayOnly) await recordSkill($, e.command, true)
    return result
  })

  // Greys the skills loaded before a compaction of the main thread. A security plugin above can keep this event
  // from this mod; then nothing greys.
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && e.trigger !== 'precompute' && result.skip === undefined) {
      await update($, skills, markCompacted, { lasts: 'transcript' })
    }
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const width = Math.max(20, (e.props.bodyColumns ?? 60) - 2)
    const loadedFiles = await read($, loaded)
    const files = loadedFiles ?? []
    const dir = await read($, memDir)
    const list = await read($, entries)
    const usedMap = await read($, used)
    const recalls = await read($, recalled)
    const recalledMap = recalls.sessionId === (await $.session.id()) ? recalls.map : {}
    const open = new Set(await read($, expanded))
    const isAll = await read($, showAll)
    const edited = await read($, editing)
    const toggle = (key: string) => () =>
      update($, expanded, keys => (keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key]))
    const reasonsOf = (file: string) => [...(recalledMap[file] ?? []), ...(usedMap[file] ?? [])]
    // A file listed twice in the index counts once.
    const countUsed = (some: readonly MemoryEntry[]) =>
      new Set(some.filter(one => one.file && reasonsOf(one.file).length > 0).map(one => one.file)).size
    const usedCount = countUsed(list)

    const bodyOf = async (path: string) => {
      try {
        const text: string = await $.fs.read(path)
        return text.replace(/^---\n[\s\S]*?\n---\n/, '').trim()
      } catch {
        return '(could not read file)'
      }
    }

    /** An unfolded file: its text and an edit button, or the pane's editor while that file is open in it. */
    const fileView = async (key: string, path: string) =>
      edited?.path === path ? (
        <Box flexDirection="column">
          <Input
            key={`input:${key}`}
            rows={12}
            value={edited.text}
            submitLabel="save"
            autoFocus
            onSubmit={text => void save($, edited, text)}
          />
          <Button key={`cancel:${key}`} plain onPress={() => update($, editing, () => null)}>
            cancel
          </Button>
        </Box>
      ) : (
        <Box flexDirection="column">
          <Text maxLines={60}>{await bodyOf(path)}</Text>
          <Button key={`edit:${key}`} onPress={() => void edit($, path)}>
            edit
          </Button>
        </Box>
      )

    const fold = (key: string, label: string, isFolded: boolean) => (
      <Button key={key} plain onPress={toggle(key)}>
        <Text bold>{cut(`${isFolded ? '▸' : '▾'} ${label}`, width)}</Text>
      </Button>
    )

    const rows: RenderChildren[] = []
    const ctxFolded = open.has('fold:__ctx')
    rows.push(fold('fold:__ctx', `Context files (${files.length})`, ctxFolded))
    if (!ctxFolded) {
      for (const f of files) {
        const key = `row:${f.path}`
        const isOpen = open.has(key)
        rows.push(
          <Button key={key} plain onPress={toggle(key)}>
            <Text>{cut(`  ${isOpen ? '▾' : '▸'} ${f.type} ${basename(f.path)} · ${f.tokens} tok`, width)}</Text>
          </Button>,
        )
        if (isOpen) {
          rows.push(
            <Box paddingLeft={4} flexDirection="column">
              <Text dimColor>{f.path}</Text>
              {await fileView(key, f.path)}
            </Box>,
          )
        }
      }
    }

    const sections = [...new Set(list.map(one => one.section))]
    for (const section of sections) {
      const inSection = list.filter(one => one.section === section)
      const nUsed = countUsed(inSection)
      if (!isAll && nUsed === 0) continue
      const foldKey = `fold:${section}`
      const isFolded = open.has(foldKey)
      rows.push(fold(foldKey, `${section} (${inSection.length}${nUsed ? `, ${nUsed} used` : ''})`, isFolded))
      if (isFolded) continue
      for (const [i, one] of inSection.entries()) {
        // By place, not by file: a file listed twice gets two rows that open apart.
        const key = `row:${section}#${i}`
        const isOpen = open.has(key)
        const reasons = one.file ? reasonsOf(one.file) : []
        const isUsed = reasons.length > 0
        if (!isAll && !isUsed) continue
        const head = `  ${isOpen ? '▾' : '▸'} ${isUsed ? '●' : '○'} `
        const tag = cut(isUsed ? ` [${reasons.join(',')}]` : '', width - head.length)
        const room = Math.max(0, width - head.length - tag.length)
        const titleText = cut(one.title, room)
        const hookText = cut(one.hook ? ` — ${one.hook}` : '', Math.max(0, room - titleText.length))
        rows.push(
          <Button key={key} plain onPress={toggle(key)}>
            <Text color={isUsed ? 'success' : undefined} bold={isUsed} dimColor={!isUsed}>
              {head}
              {titleText}
            </Text>
            <Text dimColor>{hookText}</Text>
            <Text color="success">{tag}</Text>
          </Button>,
        )
        if (isOpen) {
          rows.push(
            <Box paddingLeft={6} flexDirection="column">
              {one.hook ? <Text dimColor>{one.hook}</Text> : null}
              {one.file && dir ? (
                await fileView(key, joinPath(dir, one.file))
              ) : (
                <Text dimColor>(index line only, no file)</Text>
              )}
            </Box>,
          )
        }
      }
    }

    const skillList = await read($, skills)
    const listing = await read($, catalogue)
    const inContext = skillList.filter(row => !row.beforeCompaction)
    const compacted = skillList.filter(row => row.beforeCompaction)
    const skillLine = (row: SkillRow) => cut(`  ${row.name} · ${row.source} · ×${row.count}`, width)
    const skillsFolded = open.has('fold:__skills')
    rows.push(
      fold(
        'fold:__skills',
        `Skills (${inContext.length}${compacted.length ? `, ${compacted.length} before compaction` : ''})`,
        skillsFolded,
      ),
    )
    if (!skillsFolded) {
      if (skillList.length === 0) rows.push(<Text dimColor>  No skills loaded in this session.</Text>)
      for (const row of inContext) rows.push(<Text>{skillLine(row)}</Text>)
      if (compacted.length > 0) {
        rows.push(<Text dimColor>{cut('  ── before compaction ──', width)}</Text>)
        for (const row of compacted) rows.push(<Text dimColor>{skillLine(row)}</Text>)
      }
      if (listing) {
        rows.push(
          <Text dimColor>
            {cut(
              `  catalogue: ${listing.total} skills, ${listing.included} in budget, ~${formatTokens(listing.tokens)}`,
              width,
            )}
          </Text>,
        )
      }
    }

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1}>
          <Text>
            {list.length} memories · <Text color="success">{usedCount} used</Text> · {files.length} files
          </Text>
          <Button key="refresh" plain onPress={() => refresh($).catch(() => undefined)}>
            ↻
          </Button>
          <Button key="filter" plain onPress={() => update($, showAll, value => !value)}>
            {isAll ? '[all] used' : 'all [used]'}
          </Button>
        </Box>
        {loadedFiles === null && <Text dimColor>Loading…</Text>}
        {loadedFiles !== null && files.length === 0 && <Text dimColor>No memory files in this session.</Text>}
        {!isAll && list.length > 0 && usedCount === 0 && <Text dimColor>No memory used yet. Switch to all to see them.</Text>}
        {rows}
      </Box>
    )
  })
}
