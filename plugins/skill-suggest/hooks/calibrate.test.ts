import { expect, test } from 'claude-code/testing'

import * as calibrate from './calibrate'

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
const near = (a: number, b: number, eps = 0.02) => Math.abs(a - b) <= eps

function record(choice: calibrate.Choice | null, cands = [{ skill: 'a', c: 0.8 }, { skill: 'b', c: 0.5 }]): calibrate.Shown {
  return { id: 'r', at: 0, mode: 'hold', cands, probs: calibrate.prior(cands.map(x => x.c)), choice }
}

test('the prior ranks skills by confidence, puts "without" last, and sums to 1', () => {
  const p = calibrate.prior([0.8, 0.5])
  expect(p.length).toBe(3)
  expect(near(sum(p), 1, 1e-9)).toBe(true)
  expect((p[0] ?? 0) > (p[1] ?? 0)).toBe(true)
})

test('with no records the shown probabilities are the prior', () => {
  expect(calibrate.probabilities([{ skill: 'a', c: 0.8 }], [])).toEqual(calibrate.prior([0.8]))
})

test('open records do not count', () => {
  const cands = [{ skill: 'a', c: 0.8 }]
  expect(calibrate.probabilities(cands, [record(null), record(null)])).toEqual(calibrate.prior([0.8]))
})

test('picks move the shrunk probabilities toward what the person chose', () => {
  const cands = [{ skill: 'a', c: 0.6 }, { skill: 'b', c: 0.5 }]
  const always1 = Array.from({ length: 20 }, () => record(1))
  const neverAny = Array.from({ length: 20 }, () => record('without'))
  const up = calibrate.probabilities(cands, always1)
  const down = calibrate.probabilities(cands, neverAny)
  expect((up[0] ?? 0) > (calibrate.prior([0.6, 0.5])[0] ?? 0)).toBe(true)
  expect((down.at(-1) ?? 0) > (calibrate.prior([0.6, 0.5]).at(-1) ?? 0)).toBe(true)
  expect(near(sum(up), 1, 1e-9)).toBe(true)
})

test('from MIN_FIT on, the fitted model learns that one skill is always taken and another never', () => {
  const data: calibrate.Shown[] = []
  for (let i = 0; i < 40; i += 1) {
    data.push(record(1, [{ skill: 'liked', c: 0.6 }]))
    data.push(record('without', [{ skill: 'ignored', c: 0.6 }]))
  }
  const liked = calibrate.probabilities([{ skill: 'liked', c: 0.6 }], data)
  const ignored = calibrate.probabilities([{ skill: 'ignored', c: 0.6 }], data)
  expect((liked[0] ?? 0) > 0.6).toBe(true)
  expect((ignored[0] ?? 1) < 0.4).toBe(true)
})

test('a choice maps to its option position, "without" last', () => {
  expect(calibrate.position(1, 3)).toBe(0)
  expect(calibrate.position('without', 2)).toBe(2)
  expect(calibrate.position(3, 2)).toBe(undefined)
})

test('stats compare predicted and actual rates per option', () => {
  const s = calibrate.stats([record(1), record(1), record('without'), record(null)])
  expect(s.resolved).toBe(3)
  expect(s.total).toBe(4)
  const first = s.rows.find(r => r.label === '1')
  expect(first?.offered).toBe(3)
  expect(near(first?.actual ?? 0, 2 / 3)).toBe(true)
  expect(s.rows.find(r => r.label === '3')?.offered).toBe(0)
  expect(s.logLoss > 0).toBe(true)
})
