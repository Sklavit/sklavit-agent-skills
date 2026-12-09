import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Note } from '../types'

const PANE = 'notes'
const TITLE = 'Notes'
const TOOL = 'mcp__notes__save_note'
const PREVIEW_LINES = 3

const notesAtom = atom({ plugin: 'notes', key: 'notes' } as const, [] as Note[], { shape: 'notes-1' })
const expandedAtom = atom({ plugin: 'notes', key: 'expanded' } as const, [] as string[], { shape: 'expanded-1' })

/**
 * The store key of the notes of the session's directory: notes are kept per directory, across sessions.
 */
async function storeKey($: EngineInterface): Promise<string> {
  return `notes:${await $.session.cwd()}`
}

async function loadNotes($: EngineInterface): Promise<Note[]> {
  const stored = await $.store.get(await storeKey($))
  return Array.isArray(stored) ? (stored as Note[]) : []
}

/**
 * Changes the stored notes, retrying when another session wrote between the read and the write,
 * then mirrors them into the pane's state and opens or closes the pane.
 */
async function changeNotes($: EngineInterface, change: (notes: Note[]) => Note[]): Promise<Note[]> {
  const key = await storeKey($)
  for (let attempt = 0; attempt < 5; attempt++) {
    const held = await $.store.get(key, { isVersioned: true })
    const current = Array.isArray(held.value) ? (held.value as Note[]) : []
    const changed = change(current)
    const { isSet } = await $.store.set(key, changed, { ifVersion: held.version })
    if (isSet) {
      await update($, notesAtom, () => changed)
      await showPaneIfNotes($, changed)
      return changed
    }
  }
  throw new Error('notes: the store kept changing')
}

async function showPaneIfNotes($: EngineInterface, notes: Note[]) {
  if (notes.length > 0) await $.ui.open({ id: PANE, title: TITLE })
  else await $.ui.close({ id: PANE })
}

async function addNote($: EngineInterface, text: string): Promise<Note> {
  const note: Note = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    text: text.trim(),
    at: new Date().toISOString(),
    session: await $.session.id(),
  }
  await changeNotes($, notes => [...notes, note])
  return note
}

function deleteNote($: EngineInterface, id: string) {
  void changeNotes($, notes => notes.filter(note => note.id !== id))
    .then(() => $.ui.toast('Note deleted'))
    .catch(() => $.ui.toast('Note: delete failed'))
}

function toggleNote($: EngineInterface, id: string) {
  void update($, expandedAtom, ids => (ids.includes(id) ? ids.filter(one => one !== id) : [...ids, id]))
}

function insertNote($: EngineInterface, text: string) {
  void $.prompt.fill({ text, mode: 'insert' })
}

function copyNote($: EngineInterface, text: string, surface: Parameters<EngineInterface['ui']['copy']>[0]['surface']) {
  void $.ui.copy({ text, surface }).then(r => $.ui.toast(r.isCopied ? 'Note copied' : 'Note: copy failed'))
}

/**
 * The text of the last answer: the assistant text after the person's last prompt.
 */
async function lastAnswer($: EngineInterface): Promise<string> {
  const messages = await $.session.messages({ last: 200 })
  if ('deny' in messages) return ''
  const promptAt = messages.findLastIndex(m => m.role === 'user' && !m.toolResults?.length && m.text.trim() !== '')
  return messages
    .slice(promptAt + 1)
    .filter(m => m.role === 'assistant' && m.text.trim() !== '')
    .map(m => m.text.trim())
    .join('\n\n')
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  const month = d.toLocaleString('en-GB', { month: 'short' })
  return `${pad(d.getDate())} ${month} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'note', description: 'Save a note: the text given, or the last answer' })
    await $.command.register({ name: 'notes', description: 'Open the Notes pane' })
    await $.tool.register({
      name: 'save_note',
      description:
        'Save Markdown into the Notes pane of this working directory. Use only when the person asks to save, ' +
        'note or keep something as a note. Save the text verbatim; after saving, reply with one line and do not ' +
        'repeat the note.',
      inputSchema: {
        type: 'object',
        properties: { text: { type: 'string', description: 'The note, Markdown' } },
        required: ['text'],
      },
      isDeferred: false,
    })
    const notes = await loadNotes($)
    await update($, notesAtom, () => notes)
    if (notes.length > 0) void $.ui.open({ id: PANE, title: TITLE })

    return next(e)
  })

  on('command.run', { command: 'note' }, async ($, e) => {
    const text = e.args.trim() || (await lastAnswer($))
    if (!text) return { text: 'Nothing to save: no text given and no last answer.', isTextDisplayOnly: true }
    await addNote($, text)

    return { text: 'Saved to Notes.', isTextDisplayOnly: true }
  })

  on('command.run', { command: 'notes' }, async $ => {
    const notes = await loadNotes($)
    await update($, notesAtom, () => notes)
    if (notes.length === 0) return { text: 'No notes in this directory.', isTextDisplayOnly: true }
    await $.ui.open({ id: PANE, title: TITLE })

    return { text: `Notes pane opened (${notes.length}).`, isTextDisplayOnly: true }
  })

  on('tool.run', { tool: TOOL }, async ($, e) => {
    const text = String((e.input as { text?: unknown }).text ?? '').trim()
    if (!text) return { deny: 'The note is empty.' }
    await addNote($, text)

    return { result: { saved: true }, content: [{ type: 'text', text: 'Saved to Notes.' }] }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const notes = await read($, notesAtom)
    const expanded = await read($, expandedAtom)

    return (
      <Box flexDirection="column">
        {notes.length === 0 && <Text dimColor>No notes.</Text>}
        {[...notes].reverse().map(note => {
          const lines = note.text.split('\n')
          const isOpen = expanded.includes(note.id)
          const isLong = lines.length > PREVIEW_LINES
          const shown = isOpen || !isLong ? note.text : `${lines.slice(0, PREVIEW_LINES).join('\n')}\n…`
          return (
            <Box key={note.id} flexDirection="column" marginBottom={1}>
              <Box flexDirection="row" gap={1}>
                <Text dimColor>{formatDate(note.at)}</Text>
                {isLong && (
                  <Button key={`fold:${note.id}`} label={isOpen ? 'less' : 'more'} onPress={() => toggleNote($, note.id)} />
                )}
                <Button key={`insert:${note.id}`} label="insert" onPress={() => insertNote($, note.text)} />
                <Button key={`copy:${note.id}`} label="copy" onPress={() => copyNote($, note.text, e.surface)} />
                <Button key={`delete:${note.id}`} label="delete" onPress={() => deleteNote($, note.id)} />
              </Box>
              <Text wrap="wrap">{shown}</Text>
            </Box>
          )
        })}
      </Box>
    )
  })
}
