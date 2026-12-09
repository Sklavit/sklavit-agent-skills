import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'notes',
  component: 'Pane',
  requestId: 'notes',
  props: {
    title: 'Notes',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

function engine(on: any, opened: string[], closed: string[]) {
  on('command.register', (_: any, e: any) => ({ value: { command: e.name } }))
  on('tool.register', (_: any, e: any) => ({ value: { name: `mcp__notes__${e.name}` } }))
  on('ui.open', (_: any, e: any) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_: any, e: any) => {
    closed.push(e.id)
    return { value: {} }
  })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.id', () => ({ value: 's1' }))
  const store = new Map<string, { value: unknown; version: number }>()
  on('store.get', (_: any, e: any) => {
    const held = store.get(e.key) ?? { value: undefined, version: 0 }
    return e.isVersioned ? held : { value: held.value }
  })
  on('store.set', (_: any, e: any) => {
    const version = store.get(e.key)?.version ?? 0
    if (e.ifVersion !== undefined && e.ifVersion !== version) return { value: { isSet: false, version } }
    store.set(e.key, { value: e.value, version: version + 1 })
    return { value: e.ifVersion === undefined ? undefined : { isSet: true, version: version + 1 } }
  })
}

test('no notes: the pane stays closed', async ($, on) => {
  const opened: string[] = []
  engine(on, opened, [])

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  expect(opened).toEqual([])
})

test('/note opens the pane and the note shows; deleting the last closes it', async ($, on) => {
  const opened: string[] = []
  const closed: string[] = []
  engine(on, opened, closed)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  await $.command.run({ command: 'note', args: 'Check the CCOD worker' })

  expect(opened).toContain('notes')
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /CCOD/ }))?.text).toBe('Check the CCOD worker')
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const del = (await ui.findAll({ type: 'Button' })).find(b => b.key?.startsWith('delete:'))
  await ui.press({ key: del!.key! })
  expect(closed).toContain('notes')
  await ui.unmount()
})
