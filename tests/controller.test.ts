import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHAIN_WINDOW_MS,
  EMPTY_CHAIN,
  TIER_COLORS,
  chainAfterSlice,
  chainBroken,
  chainColor,
  chainTier,
  liveChain,
  phaseButton,
  phaseHint,
} from '../src/client/ui/controllerModel.js';

test('slices inside the window grow the chain, a gap restarts it', () => {
  let c = chainAfterSlice(EMPTY_CHAIN, 1000);
  assert.equal(c.count, 1);
  c = chainAfterSlice(c, 1000 + CHAIN_WINDOW_MS);
  assert.equal(c.count, 2);
  c = chainAfterSlice(c, 1000 + CHAIN_WINDOW_MS * 3);
  assert.equal(c.count, 1);
  assert.equal(c.peak, 2);
});

test('a break zeroes the chain but keeps the peak', () => {
  let c = EMPTY_CHAIN;
  for (let i = 0; i < 5; i++) c = chainAfterSlice(c, i * 100);
  c = chainBroken(c);
  assert.equal(c.count, 0);
  assert.equal(c.peak, 5);
  assert.equal(chainAfterSlice(c, 500).count, 1);
});

test('the live chain fades once the window runs out', () => {
  const c = chainAfterSlice(chainAfterSlice(EMPTY_CHAIN, 0), 100);
  assert.equal(liveChain(c, 100 + CHAIN_WINDOW_MS), 2);
  assert.equal(liveChain(c, 101 + CHAIN_WINDOW_MS), 0);
});

test('tiers and colours climb with the chain', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 7, 8, 11, 12, 40].map(chainTier), [0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  assert.equal(chainColor(0), TIER_COLORS[0]);
  assert.equal(chainColor(12), TIER_COLORS[4]);
  assert.equal(new Set(TIER_COLORS).size, TIER_COLORS.length);
});

test('the phase button pauses, resumes, retries, and is idle elsewhere', () => {
  assert.deepEqual(phaseButton('playing'), { action: 'toggle_pause', label: 'Pause', icon: 'pause' });
  assert.deepEqual(phaseButton('paused'), { action: 'toggle_pause', label: 'Resume', icon: 'play' });
  assert.equal(phaseButton('gameover').action, 'retry');
  assert.equal(phaseButton('menu').action, null);
  assert.equal(phaseButton('lab').action, null);
});

test('the hint follows the phase and the blade', () => {
  assert.match(phaseHint('playing', true, false), /Hold/);
  assert.match(phaseHint('playing', true, true), /live/);
  assert.match(phaseHint('playing', false, false), /wrist/);
  assert.match(phaseHint('paused', true, false), /Resume/);
});
