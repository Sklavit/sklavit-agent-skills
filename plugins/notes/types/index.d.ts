export type Note = { id: string; text: string; at: string; session: string }

declare module 'claude-code' {
  interface PluginState {
    notes: { notes: Shaped<Note[]>; expanded: Shaped<string[]> }
  }
}
