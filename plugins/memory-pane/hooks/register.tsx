import { atom, read, update } from 'claude-code'
import type { Register, RenderChildren } from 'claude-code'

import type { LoadedFile, MemoryEntry, UsedMap } from '../types'

const PANE = 'memory-pane'
const TITLE = 'Memories'
const loaded = atom({ plugin: 'memory-pane', key: 'loaded' } as const, [] as LoadedFile[], { shape: 'l1' })
const memDir = atom({ plugin: 'memory-pane', key: 'memDir' } as const, '', { shape: 'd1' })
const entries = atom({ plugin: 'memory-pane', key: 'entries' } as const, [] as MemoryEntry[], { shape: 'e1' })
const used = atom({ plugin: 'memory-pane', key: 'used' } as const, {} as UsedMap, { shape: 'u1' })
const recalled = atom({ plugin: 'memory-pane', key: 'recalled' } as const, {} as UsedMap, { shape: 'r1' })
// Open rows ("row:<key>") and folded sections ("fold:<section>").
const expanded = atom({ plugin: 'memory-pane', key: 'expanded' } as const, [] as string[], { shape: 'x1' })
// Filter: false shows only used memories (the default), true shows all.
const showAll = atom({ plugin: 'memory-pane', key: 'showAll' } as const, false, { shape: 'a1' })

const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit'])
// An attachment naming more files than this is an index listing, not a recall.
const MAX_RECALL_HITS = 5

const dirname = (path: string) => path.slice(0, path.lastIndexOf('/'))
const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const cut = (text: string, width: number) =>
  text.length > width ? `${text.slice(0, Math.max(1, width - 1))}…` : text

const addReason = (map: UsedMap, file: string, reason: string): UsedMap =>
  map[file]?.includes(reason) ? map : { ...map, [file]: [...(map[file] ?? []), reason] }

/** Parse MEMORY.md: one entry per "- " line, grouped under its "## " heading. */
const parseIndex = (text: string): MemoryEntry[] => {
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
    const hook = dash >= 0 ? body.slice(dash + 3).trim() : title === body ? '' : body
    out.push({ file, title: title.trim(), hook, section })
  }
  return out
}

/** Memory files named in tool calls and assistant text of the transcript. */
const scanTranscript = async ($: any, list: MemoryEntry[]): Promise<UsedMap> => {
  const files = list.map(one => one.file).filter(Boolean)
  let map: UsedMap = {}
  const messages = await $.session.messages()
  for (const message of messages) {
    if (message.role !== 'assistant') continue
    for (const use of message.toolUses ?? []) {
      const args = JSON.stringify(use.input ?? {})
      for (const file of files) {
        if (args.includes(file)) map = addReason(map, file, EDIT_TOOLS.has(use.tool) ? 'edited' : 'read')
      }
    }
    for (const file of files) {
      if (message.text.includes(file)) map = addReason(map, file, 'cited')
    }
  }
  return map
}

const refresh = async ($: any) => {
  const usage = await $.session.usage({ breakdown: 'summary' })
  const files: LoadedFile[] = (usage.context.breakdown?.memoryFiles ?? []).map((f: LoadedFile) => ({
    path: f.path,
    type: f.type,
    tokens: f.tokens,
  }))
  await update($, loaded, () => files)
  const index = files.find(f => basename(f.path) === 'MEMORY.md' && f.path.includes('/memory/'))
  if (!index) return
  await update($, memDir, () => dirname(index.path))
  const list = parseIndex(await $.fs.read(index.path))
  await update($, entries, () => list)
  const map = await scanTranscript($, list)
  await update($, used, () => map)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'memories', description: 'Show loaded memories in a pane' })
    const result = await next(e)
    void refresh($).catch(() => undefined)
    void $.ui.open({ id: PANE, title: TITLE })
    return result
  })

  on('command.run', { command: 'memories' }, async $ => {
    await refresh($)
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Memories pane opened.' }
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    void refresh($).catch(() => undefined)
    return result
  })

  // Recalled memories arrive as injected attachments.
  on('prompt.attachment', async ($, e, next) => {
    const result = await next(e)
    const text = result.text ?? ''
    const list = await read($, entries)
    const hits = list.map(one => one.file).filter(file => file && text.includes(file))
    if (hits.length > 0 && hits.length <= MAX_RECALL_HITS) {
      await update($, recalled, map => hits.reduce((acc, file) => addReason(acc, file, 'recalled'), map))
    }
    return result
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const width = Math.max(20, (e.props.bodyColumns ?? 60) - 2)
    const files = await read($, loaded)
    const dir = await read($, memDir)
    const list = await read($, entries)
    const usedMap = await read($, used)
    const recalledMap = await read($, recalled)
    const open = new Set(await read($, expanded))
    const isAll = await read($, showAll)
    const toggle = (key: string) => () =>
      update($, expanded, keys => (keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key]))
    const reasonsOf = (file: string) => [...(recalledMap[file] ?? []), ...(usedMap[file] ?? [])]
    const usedCount = list.filter(one => one.file && reasonsOf(one.file).length > 0).length

    const bodyOf = async (path: string) => {
      try {
        const text: string = await $.fs.read(path)
        return text.replace(/^---\n[\s\S]*?\n---\n/, '').trim()
      } catch {
        return '(could not read file)'
      }
    }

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
              <Text dimColor maxLines={40}>{await bodyOf(f.path)}</Text>
            </Box>,
          )
        }
      }
    }

    const sections = [...new Set(list.map(one => one.section))]
    for (const section of sections) {
      const inSection = list.filter(one => one.section === section)
      const nUsed = inSection.filter(one => one.file && reasonsOf(one.file).length > 0).length
      if (!isAll && nUsed === 0) continue
      const foldKey = `fold:${section}`
      const isFolded = open.has(foldKey)
      rows.push(fold(foldKey, `${section} (${inSection.length}${nUsed ? `, ${nUsed} used` : ''})`, isFolded))
      if (isFolded) continue
      for (const [i, one] of inSection.entries()) {
        const key = `row:${one.file || `${section}#${i}`}`
        const isOpen = open.has(key)
        const reasons = one.file ? reasonsOf(one.file) : []
        const isUsed = reasons.length > 0
        if (!isAll && !isUsed) continue
        const tag = isUsed ? ` [${reasons.join(',')}]` : ''
        const head = `  ${isOpen ? '▾' : '▸'} ${isUsed ? '●' : '○'} `
        const room = Math.max(1, width - head.length - tag.length)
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
                <Text maxLines={60}>{await bodyOf(`${dir}/${one.file}`)}</Text>
              ) : (
                <Text dimColor>(index line only, no file)</Text>
              )}
            </Box>,
          )
        }
      }
    }

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1}>
          <Text>
            {list.length} memories · <Text color="success">{usedCount} used</Text> · {files.length} files
          </Text>
          <Button key="refresh" plain onPress={() => refresh($)}>
            ↻
          </Button>
          <Button key="filter" plain onPress={() => update($, showAll, value => !value)}>
            {isAll ? '[all] used' : 'all [used]'}
          </Button>
        </Box>
        {list.length === 0 && files.length === 0 && <Text dimColor>Loading… (fills after the next turn)</Text>}
        {!isAll && list.length > 0 && usedCount === 0 && <Text dimColor>No memory used yet. Switch to all to see them.</Text>}
        {rows}
      </Box>
    )
  })
}
