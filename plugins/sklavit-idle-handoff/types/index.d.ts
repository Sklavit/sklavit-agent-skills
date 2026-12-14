// sklavit-idle-handoff's contract: the one value it keeps in `$.state`.

/**
 * When the session's last main-loop turn ended or the last poke went out, and the pokes sent since the
 * last turn; lets a reloaded module re-arm its timer. `pokes` is absent in what an older version stored.
 */
export type IdleHandoffLastTurn = { sessionId: string; at: number; pokes?: number }

declare module 'claude-code' {
  interface PluginState {
    // null while a turn runs and after the session ends
    'sklavit-idle-handoff': { lastTurn: IdleHandoffLastTurn | null }
  }
}
