/** A file the context carries (CLAUDE.md, AGENTS.md, MEMORY.md, ...). */
export type LoadedFile = { path: string; type: string; tokens: number }
/** One entry of the auto-memory index. */
export type MemoryEntry = { file: string; title: string; hook: string; section: string }
/** Why a memory counts as used: file name -> reasons. */
export type UsedMap = Record<string, string[]>
/** The recalls of one session, by the session's id. */
export type RecallState = { sessionId: string; map: UsedMap }
/** A file open in the pane's own editor: its text and the version it was read at. */
export type EditState = { path: string; text: string; version?: number }
/** A skill the main thread loaded: where it comes from, and how many times. */
export type SkillRow = { name: string; source: string; count: number }
/** The skills one session loaded; rows from another session are not shown. */
export type SkillState = { sessionId: string; rows: SkillRow[] }
/** The skill listing the context carries for the model. */
export type SkillCatalogue = { total: number; included: number; tokens: number }

declare module 'claude-code' {
  interface PluginState {
    'memory-pane': {
      loaded: Shaped<LoadedFile[] | null>
      memDir: Shaped<string>
      entries: Shaped<MemoryEntry[]>
      used: Shaped<UsedMap>
      recalled: Shaped<RecallState>
      expanded: Shaped<string[]>
      showAll: Shaped<boolean>
      autoOpened: Shaped<boolean>
      editing: Shaped<EditState | null>
      skills: Shaped<SkillState>
      catalogue: Shaped<SkillCatalogue | null>
    }
  }
}
