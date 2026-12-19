import { expect, test } from 'claude-code/testing'

import * as logic from './logic'

const SKILLS: logic.Skill[] = [
  { name: 'my-tdd', description: 'Test-driven development' },
  { name: 'mattpocock-skills:tdd', description: 'TDD' },
  { name: 'mattpocock-skills:diagnosing-bugs', description: 'Diagnose' },
  { name: 'other:diagnosing-bugs', description: 'Another' },
]

test('a bare name resolves to the one plugin skill that ends with it', () => {
  expect(logic.resolveName('/tdd', SKILLS)).toBe('mattpocock-skills:tdd')
  expect(logic.resolveName('my-tdd', SKILLS)).toBe('my-tdd')
})

test('a name with a prefix the list does not have resolves by its last part', () => {
  expect(logic.resolveName('team:my-tdd', SKILLS)).toBe('my-tdd')
  expect(logic.resolveName('foo:tdd', SKILLS)).toBe('mattpocock-skills:tdd')
})

test('an ambiguous or unknown name resolves to nothing', () => {
  expect(logic.resolveName('diagnosing-bugs', SKILLS)).toBe(undefined)
  expect(logic.resolveName('grill-with-docs', SKILLS)).toBe(undefined)
})

test('ranked candidates are parsed from the reply, names resolved, extra text ignored', () => {
  const got = logic.parseCandidates(
    'Sure: {"candidates": [{"skill": "tdd", "reason": "bug fix\\nneeds a test", "confidence": 0.9},' +
      ' {"skill": "team:my-tdd", "reason": "x", "confidence": 0.6}]}',
    SKILLS,
    new Set(),
    [],
  )
  expect(got).toEqual([
    { skill: 'mattpocock-skills:tdd', reason: 'bug fix needs a test', confidence: 0.9 },
    { skill: 'my-tdd', reason: 'x', confidence: 0.6 },
  ])
})

test('unknown, duplicate, loaded or turned-down skills and bad confidences are left out', () => {
  const reply = JSON.stringify({
    candidates: [
      { skill: 'grill-with-docs', confidence: 0.9 },
      { skill: 'my-tdd', confidence: 2 },
      { skill: 'mattpocock-skills:tdd', confidence: 0.8 },
      { skill: 'tdd', confidence: 0.7 },
      { skill: 'mattpocock-skills:diagnosing-bugs', confidence: 0.5 },
    ],
  })
  expect(logic.parseCandidates(reply, SKILLS, new Set(['mattpocock-skills:diagnosing-bugs']), []).map(c => c.skill)).toEqual([
    'mattpocock-skills:tdd',
  ])
  expect(logic.parseCandidates(reply, SKILLS, new Set(), ['mattpocock-skills:tdd']).map(c => c.skill)).toEqual([
    'mattpocock-skills:diagnosing-bugs',
  ])
})

test('no candidates, or a reply that does not parse, gives an empty list', () => {
  expect(logic.parseCandidates('{"candidates": []}', SKILLS, new Set(), [])).toEqual([])
  expect(logic.parseCandidates('{"candidates": [', SKILLS, new Set(), [])).toEqual([])
  expect(logic.parseCandidates('{"skill": "my-tdd"}', SKILLS, new Set(), [])).toEqual([])
})

test('at most three candidates are kept', () => {
  const many = [...SKILLS, { name: 'x', description: '' }, { name: 'y', description: '' }]
  const reply = JSON.stringify({ candidates: ['my-tdd', 'x', 'y', 'mattpocock-skills:tdd'].map(s => ({ skill: s, confidence: 0.5 })) })
  expect(logic.parseCandidates(reply, many, new Set(), []).length).toBe(3)
})

test('a button shows the name without its plugin prefix', () => {
  expect(logic.shortName('mattpocock-skills:diagnosing-bugs')).toBe('diagnosing-bugs')
  expect(logic.shortName('my-tdd')).toBe('my-tdd')
})

test('loaded skills come from Skill tool calls and slash commands the person ran', () => {
  const rows = [
    { role: 'user', text: '<command-name>/my-tdd</command-name> fix it', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool: 'Skill', input: { skill: 'mattpocock-skills:tdd' } }] },
    { role: 'assistant', text: '', toolUses: [{ tool: 'Bash', input: { command: 'ls' } }] },
  ]
  expect([...logic.loadedSkills(rows)].sort()).toEqual(['mattpocock-skills:tdd', 'my-tdd'])
})

test('acknowledgements are trivial and tasks are not', () => {
  expect(logic.isTrivial('ok!')).toBe(true)
  expect(logic.isTrivial('продолжай')).toBe(true)
  expect(logic.isTrivial('fix the 500 on the status endpoint')).toBe(false)
})

test('a prompt sent back with other spacing counts as the same', () => {
  expect(logic.normalise('  fix  the\nbug ')).toBe(logic.normalise('fix the bug'))
})

test('the newest version folder wins by number, not by text', () => {
  expect(logic.newestVersion(['1.3.1', '1.10.0', '1.9.9'])).toBe('1.10.0')
})

test('frontmatter is cut from a skill file', () => {
  expect(logic.withoutFrontmatter('---\nname: x\n---\n# Body')).toBe('# Body')
})

test('a claude.ai artifact link is told from other links', () => {
  expect(logic.hasArtifactLink('read https://claude.ai/artifact/0b1c-22')).toBe(true)
  expect(logic.hasArtifactLink('see claude.ai/public/artifacts/abc')).toBe(true)
  expect(logic.hasArtifactLink('read https://example.com/artifact/1')).toBe(false)
  expect(logic.hasArtifactLink('summarise https://claude.ai/new')).toBe(false)
})

test('defuddle is dropped for a prompt with a claude.ai artifact link, kept otherwise', () => {
  const cands: logic.Candidate[] = [
    { skill: 'defuddle', reason: 'read a URL', confidence: 0.9 },
    { skill: 'my-tdd', reason: 'x', confidence: 0.4 },
  ]
  expect(logic.withoutWebReaders(cands, 'read https://claude.ai/artifact/abc').map(c => c.skill)).toEqual(['my-tdd'])
  expect(logic.withoutWebReaders(cands, 'read https://example.com/post').map(c => c.skill)).toEqual(['defuddle', 'my-tdd'])
})
