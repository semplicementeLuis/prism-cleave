import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADVANCED_STORAGE_KEY,
  CONTROL_SLIDERS,
  connectionSummary,
  gestureWidthLabel,
  rangeFillPct,
  readAdvancedOpen,
  slashStrengthLabel,
  stabilityLabel,
  writeAdvancedOpen,
} from '../src/client/ui/settingsModel.js';
import { DEFAULT_TUNING } from '../src/client/input/controllerPipeline.js';

test('slider ranges are exactly the pre-restyle ones (relabel only)', () => {
  assert.deepEqual(CONTROL_SLIDERS.halfFovXDeg, { min: 14, max: 48, step: 1 });
  assert.deepEqual(CONTROL_SLIDERS.minCutoff, { min: 0.3, max: 5.0, step: 0.1 });
  assert.deepEqual(CONTROL_SLIDERS.slashSpeedThreshold, { min: 0.5, max: 3.2, step: 0.05 });
  assert.deepEqual(CONTROL_SLIDERS.beta, { min: 0, max: 24, step: 0.5 });
});

test('Gesture width: words + the whole arc in degrees (never a raw half-FOV)', () => {
  assert.equal(gestureWidthLabel(14), 'Short · 28°');
  assert.equal(gestureWidthLabel(22), 'Short · 44°');
  assert.equal(gestureWidthLabel(DEFAULT_TUNING.halfFovXDeg), 'Medium · 56°');
  assert.equal(gestureWidthLabel(34), 'Medium · 68°');
  assert.equal(gestureWidthLabel(35), 'Wide · 70°');
  assert.equal(gestureWidthLabel(48), 'Wide · 96°');
  assert.equal(gestureWidthLabel(27.6), 'Medium · 55°');
});

test('Stability: words, no Hz; lower cutoff = steadier', () => {
  assert.equal(stabilityLabel(0.3), 'Very steady');
  assert.equal(stabilityLabel(0.7), 'Very steady');
  assert.equal(stabilityLabel(0.8), 'Steady');
  assert.equal(stabilityLabel(DEFAULT_TUNING.minCutoff), 'Balanced');
  assert.equal(stabilityLabel(2.2), 'Responsive');
  assert.equal(stabilityLabel(3.4), 'Very responsive');
  assert.equal(stabilityLabel(5), 'Very responsive');
  for (let v = 0.3; v <= 5; v += 0.1) assert.doesNotMatch(stabilityLabel(v), /Hz|\d/);
});

test('Slash strength: words; a higher threshold needs a firmer swing', () => {
  assert.equal(slashStrengthLabel(0.5), 'Light');
  assert.equal(slashStrengthLabel(0.85), 'Light');
  assert.equal(slashStrengthLabel(0.9), 'Medium');
  assert.equal(slashStrengthLabel(DEFAULT_TUNING.slashSpeedThreshold), 'Medium');
  assert.equal(slashStrengthLabel(1.6), 'Firm');
  assert.equal(slashStrengthLabel(2.4), 'Very firm');
  assert.equal(slashStrengthLabel(3.2), 'Very firm');
});

test('rangeFillPct maps a slider value to the lit part of the groove', () => {
  assert.equal(rangeFillPct(14, CONTROL_SLIDERS.halfFovXDeg), 0);
  assert.equal(rangeFillPct(48, CONTROL_SLIDERS.halfFovXDeg), 100);
  assert.equal(rangeFillPct(31, CONTROL_SLIDERS.halfFovXDeg), 50);
  assert.equal(rangeFillPct(-3, CONTROL_SLIDERS.beta), 0);
  assert.equal(rangeFillPct(99, CONTROL_SLIDERS.beta), 100);
});

test('connection line: iPhone with RTT, mouse, or waiting', () => {
  assert.deepEqual(connectionSummary({ controllerConnected: true, rttMs: 23, mouseMode: false }), { lit: true, text: 'iPhone connected · 23 ms' });
  assert.deepEqual(connectionSummary({ controllerConnected: true, rttMs: 22.6, mouseMode: true }), { lit: true, text: 'iPhone connected · 23 ms' });
  assert.deepEqual(connectionSummary({ controllerConnected: false, rttMs: 0, mouseMode: true }), { lit: false, text: 'Mouse' });
  assert.deepEqual(connectionSummary({ controllerConnected: false, rttMs: 0, mouseMode: false }), { lit: false, text: 'No controller' });
});

function memoryStorage(init: Record<string, string> = {}): Pick<Storage, 'getItem' | 'setItem'> & { data: Record<string, string> } {
  const data = { ...init };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); } };
}

test('Advanced is closed by default and remembers its state', () => {
  assert.equal(readAdvancedOpen(memoryStorage()), false);
  assert.equal(readAdvancedOpen(null), false);
  const s = memoryStorage();
  writeAdvancedOpen(s, true);
  assert.equal(s.data[ADVANCED_STORAGE_KEY], '1');
  assert.equal(readAdvancedOpen(s), true);
  writeAdvancedOpen(s, false);
  assert.equal(readAdvancedOpen(s), false);
  assert.equal(readAdvancedOpen(memoryStorage({ [ADVANCED_STORAGE_KEY]: 'garbage' })), false);
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(readAdvancedOpen(broken), false);
  assert.doesNotThrow(() => writeAdvancedOpen(broken, true));
});
