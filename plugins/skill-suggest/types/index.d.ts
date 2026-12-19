/** One shown suggestion: up to three skills and "without", each with its calibrated probability. */
export type Suggestion = {
  /** The record it is stored under, for the choice the person makes. */
  id: string
  /** hold: the prompt was held and refilled with the top skill; after: the prompt was sent, the band shows anyway. */
  mode: 'hold' | 'after'
  /** The prompt as typed, without a skill. */
  original: string
  /** Why the top skill fits, as the check said. */
  reason: string
  options: { skill: string; p: number }[]
  pWithout: number
  /** A tip shown above the options, such as reading a claude.ai artifact link with the artifact tools. */
  hint?: string
}

declare module 'claude-code' {
  interface PluginState {
    'skill-suggest': {
      /** The suggestion the band shows; null when there is none. */
      suggestion: Suggestion | null
    }
  }
}
