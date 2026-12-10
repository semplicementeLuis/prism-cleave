import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COACH_DONE_MS,
  COACH_GRACE_MS,
  COACH_HIDDEN,
  coachAfterDone,
  coachOnLink,
  coachOnRecenter,
  coachSkip,
  coachVisible,
} from '../src/client/ui/coachModel.js';

test('a phone link opens the coach in the menu, not mid-run or in mouse mode', () => {
  assert.deepEqual(coachOnLink(COACH_HIDDEN, 100, 'menu', false), { kind: 'teaching', sinceMs: 100 });
  assert.deepEqual(coachOnLink(COACH_HIDDEN, 100, 'gameover', false).kind, 'teaching');
  assert.equal(coachOnLink(COACH_HIDDEN, 100, 'playing', false), COACH_HIDDEN);
  assert.equal(coachOnLink(COACH_HIDDEN, 100, 'menu', true), COACH_HIDDEN);
});

test("the phone's automatic first recenter does not close it", () => {
  const s = coachOnLink(COACH_HIDDEN, 1000, 'menu', false);
  assert.equal(coachOnRecenter(s, 1000 + COACH_GRACE_MS - 1), s);
  assert.deepEqual(coachOnRecenter(s, 1000 + COACH_GRACE_MS), { kind: 'done', atMs: 1000 + COACH_GRACE_MS });
});

test('the confirmation lingers, then the coach hides', () => {
  const done = { kind: 'done', atMs: 5000 } as const;
  assert.equal(coachVisible(coachAfterDone(done, 5000 + COACH_DONE_MS - 1)), true);
  assert.equal(coachVisible(coachAfterDone(done, 5000 + COACH_DONE_MS)), false);
});

test('recenters while hidden change nothing, skip always hides', () => {
  assert.equal(coachOnRecenter(COACH_HIDDEN, 9999), COACH_HIDDEN);
  assert.equal(coachVisible(coachSkip()), false);
});

test('a relink restarts the grace window', () => {
  let s = coachOnLink(COACH_HIDDEN, 0, 'menu', false);
  s = coachOnLink(s, 10_000, 'menu', false);
  assert.equal(coachOnRecenter(s, 10_500).kind, 'teaching');
});
