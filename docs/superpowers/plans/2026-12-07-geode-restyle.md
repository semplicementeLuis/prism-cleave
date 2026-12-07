# Geode Restyle (PC) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle every PC screen of Prism Cleave into the "Geode alla deriva" world: floating basalt fragments, Prisma life gems in carved sockets, two fixed lights, a great geode below the screen.

**Architecture:** Pure, unit-tested world logic (seeded random, rock outlines, float/spring bodies, gem flight, score ledger, light motes) lives in small modules. Canvas drawing happens in focused modules: the rock sprite generator, the sky, the HUD pieces and the menu pieces. `renderer.ts` becomes a thin orchestrator over them. The engine adds a per-frame `events` list and `frozenEntities` to `RenderScene`, so the renderers can react without touching gameplay. DOM panels share the same stone through a CSS variable produced by the same generator.

**Tech Stack:** TypeScript, React 19, Canvas 2D, Three.js 0.187, Vite 6, `node:test` via `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-12-07-geode-restyle-design.md` (visual reference: top section of `design-lab.html`)

## Global Constraints

- Scope: the PC host only. Do not edit `src/client/pages/ControllerPage.tsx` or the `CONTROLLER (iPHONE REDESIGN)` CSS section.
- No gameplay, scoring, network or protocol changes. Hitboxes and the reticle never read decorative transforms.
- Key light `#dfe8ff` from off-frame top-left. Fill light `#7b5cff` from below. No other light sources, except the bomb's own `#ff8a3d`.
- Stone base `#1a171f`, dark, matte and low-saturation. Saturated colour belongs only to fruit, gems and light.
- Lit-text gradient: `#ffffff → #e4d8ff → #9b7cff`. Sky gradient: `#120e1d → #040308`.
- Life gems, left to right: ruby `#ff3d6e`, emerald `#2fe0a0`, sapphire `#5b8cff`. Lives are lost from the right.
- Float: 1.5–3 px translation, ±0.3–0.9° rotation, periods 5–10 s that are never multiples of each other. Parallax: HUD 5–7 px, background 1–4 px.
- `prefers-reduced-motion`: float and parallax are 0, recoil kicks are ignored, and transitions become fades of ≤ 200 ms.
- Text that carries information must be ≥ 14 px at 1080p, and score digits ≥ 40 px. Fonts are Cinzel (titles and numbers) and Manrope (text).
- Performance: 60 fps with WebGL. 2D drawing (background + overlay) must stay ≤ 3 ms per frame at 1440p. No per-frame SVG filters or CSS `filter` recalculation.
- During `playing`, at most three HUD fragments are on screen.
- After every task, `pnpm typecheck` and `pnpm test` pass.

## Review Focus

1. **Bomb in Classic takes several lives in one frame** (3 → 0). Every remaining gem must eject, staggered, never fewer. Pinned by `gemsToEject` tests in Task 3.
2. **"Rigioca" pressed while gems are still falling.** Gems in `eject` must switch straight to `rise` with no pop or duplicate. Pinned in Task 3.
3. **Tab hidden then shown (huge dt), or two lives lost within 100 ms.** Springs must stay bounded and settle back to rest. Pinned in Task 2.
4. **Game over or pause while light motes are still flying.** The score stone must show exactly `hud.score` at game over (pending points flushed), and points must never be lost or doubled. Pinned in Task 4.
5. **Mouse-mode swipe that crosses the pause pebble.** It must not pause; only a tap (< 6 px movement) pauses. Pinned in Task 6.

---

## File Structure

Create:
- `src/client/world/palette.ts`: colour and light tokens (values above).
- `src/client/world/random.ts`: seeded RNG and value noise.
- `src/client/world/rockShape.ts`: irregular slab outlines and socket ring positions.
- `src/client/world/floatBody.ts`: float/spring/parallax model and the reduced-motion flag.
- `src/client/world/rockSprite.ts`: canvas rock sprite generator, basalt texture, engraved text.
- `src/client/world/stoneCss.ts`: exports the stone texture and parallax to CSS variables.
- `src/client/games/fruitNinja/hud/gemFlight.ts`: pure gem state machine.
- `src/client/games/fruitNinja/hud/scoreLedger.ts`: pure displayed-score ledger.
- `src/client/games/fruitNinja/hud/lightMotes.ts`: light motes that fly from a slice to the score stone.
- `src/client/games/fruitNinja/hud/livesRock.ts`: lives rock / Zen timer rock (draw + state).
- `src/client/games/fruitNinja/hud/scoreStone.ts`: score stone (draw).
- `src/client/games/fruitNinja/hud/pausePebble.ts`: pause pebble (draw, hit test, tap rule).
- `src/client/games/fruitNinja/world/sky.ts`: background (stars, key glow, far rocks, dust, geode glow and rim).
- `src/client/games/fruitNinja/world/geodeCard.ts`: half-geode menu cards and their split animation.
- `src/client/games/fruitNinja/world/titleSlab.ts`: menu title slab with tilt-timed glint.
- `src/client/styles/host.css`: all host (PC) CSS, restyled.
- `tests/world.test.ts`: unit tests for the pure modules and the engine events.

Modify:
- `index.html`: load Cinzel and Manrope.
- `src/client/main.tsx`: import `styles/host.css`.
- `src/client/styles.css`: remove the host rules (keep the base and controller sections).
- `src/client/games/fruitNinja/types.ts`: `WorldEvent` type.
- `src/client/games/fruitNinja/renderer.ts`: `RenderScene` fields, and delegation to the new modules (remove the old background, plaque, lives, score, timer, card and title code).
- `src/client/games/fruitNinja/engine.ts`: emit `events`, expose `frozenEntities`.
- `src/client/games/fruitNinja/renderer3d.ts`: lights, bomb material, frozen entities.
- `src/client/pages/HostPage.tsx`: top bar visibility, pebbles, DOM panel markup and classes, CSS variable wiring, pause tap.

Shared types (defined in Task 1 and Task 2, used everywhere):

```ts
// src/client/world/random.ts
export type Rng = () => number;                     // [0,1)
export function mulberry32(seed: number): Rng;
export function valueNoise2D(seed: number): (x: number, y: number) => number; // [0,1]

// src/client/world/rockShape.ts
export type Vec2 = [number, number];
export interface OutlineSpec { cx: number; cy: number; w: number; h: number; seed: number; jag: number; points: number }
export function roughOutline(spec: OutlineSpec): Vec2[];

// src/client/world/floatBody.ts
export interface FloatParams { ampX: number; ampY: number; ampRotDeg: number; periodX: number; periodY: number; periodRot: number; phase: number; parallaxPx: number }
export interface Pose { x: number; y: number; rotDeg: number }
export class FloatBody { constructor(p: FloatParams); kick(vx: number, vy: number, vrDeg: number, motion: number): void; step(dtSec: number): void; pose(tSec: number, parX: number, parY: number, motion: number): Pose }
export function motionScale(): 0 | 1;   // 0 when prefers-reduced-motion
```

`parX` and `parY` are always in [-1, 1] (pointer position relative to the screen centre). `motion` is `motionScale()`.

---

### Task 1: Foundations (git, fonts, tokens, seeded random, outlines)

**Files:**
- Create: `src/client/world/palette.ts`, `src/client/world/random.ts`, `src/client/world/rockShape.ts`, `tests/world.test.ts`
- Modify: `index.html`

**Interfaces:**
- Produces: `Rng`, `mulberry32`, `valueNoise2D`, `Vec2`, `OutlineSpec`, `roughOutline` (signatures above).
- Produces: `palette.ts` exports `KEY_LIGHT = '#dfe8ff'`, `FILL_LIGHT = '#7b5cff'`, `STONE_BASE = '#1a171f'`, `SKY = ['#120e1d', '#040308']`, `LIT_TEXT = ['#ffffff', '#e4d8ff', '#9b7cff']`, `LIFE_GEMS = ['#ff3d6e', '#2fe0a0', '#5b8cff']`, `BOMB_GLOW = '#ff8a3d'`, `PODIUM = ['#ffc95c', '#e6eefb', '#e08a56']`.

- [ ] **Step 1: Initialise git** (the folder is not a repository yet; `.gitignore` already exists): `git init && git add -A && git commit -m "chore: snapshot before geode restyle"`. Expected: a commit containing the current project, with no `node_modules`.
- [ ] **Step 2: Write the failing tests** in `tests/world.test.ts`:

```ts
test('mulberry32 is deterministic per seed and stays in [0,1)', () => {
  const a = mulberry32(7), b = mulberry32(7), c = mulberry32(8);
  const xs = Array.from({ length: 50 }, a);
  assert.deepEqual(xs, Array.from({ length: 50 }, b));
  assert.notDeepEqual(xs, Array.from({ length: 50 }, c));
  assert.ok(xs.every((x) => x >= 0 && x < 1));
});
test('valueNoise2D is smooth and bounded', () => {
  const n = valueNoise2D(3);
  for (let i = 0; i < 200; i++) { const v = n(i * 0.37, i * 0.11); assert.ok(v >= 0 && v <= 1); }
  assert.ok(Math.abs(n(1.0, 1.0) - n(1.001, 1.0)) < 0.01);
});
test('roughOutline is deterministic and stays within jag of the box', () => {
  const spec = { cx: 200, cy: 60, w: 360, h: 96, seed: 5, jag: 0.05, points: 34 };
  const p = roughOutline(spec);
  assert.equal(p.length, 34);
  assert.deepEqual(p, roughOutline(spec));
  for (const [x, y] of p) {
    assert.ok(Math.abs(x - 200) <= 180 * 1.05 + 1e-9);
    assert.ok(Math.abs(y - 60) <= 48 * 1.05 + 1e-9);
  }
});
```

- [ ] **Step 3: Run** `pnpm test`. Expected: FAIL (cannot find module `../src/client/world/random.js`).
- [ ] **Step 4: Implement** `random.ts` (mulberry32; value noise with smoothstep interpolation over a hashed integer lattice) and `rockShape.ts`. `roughOutline` is the superellipse from the prototype: for each angle `a`, `x = cx + sign(cos a)·|cos a|^0.45 · w/2 · j` and `y = cy + sign(sin a)·|sin a|^0.7 · h/2 · j`, with `j = 1 + (rng() − 0.5)·2·jag`. Add `palette.ts`.
- [ ] **Step 5: Add fonts** to the Google Fonts link in `index.html`: `family=Cinzel:wght@500;600;700&family=Manrope:wght@400;500;600;700;800`. Keep Outfit and Space Grotesk (the iPhone uses them).
- [ ] **Step 6: Run** `pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 7: Commit** `feat(world): palette, seeded random, rock outlines, fonts`.

### Task 2: Float body (galleggiamento, molla, parallasse)

**Files:**
- Create: `src/client/world/floatBody.ts`
- Test: `tests/world.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `FloatParams`, `Pose`, `FloatBody`, `motionScale` (signatures above). Spring constants: translation `k = 55`, `c = 6.5`; rotation `k = 48`, `c = 5.5`. `step` clamps `dtSec` to ≤ 0.05 and sub-steps when larger, so a 1 s gap is 20 steps of 0.05.
- Also exports `HUD_FLOATS: Record<'lives' | 'score' | 'pause' | 'board' | 'title' | 'card', FloatParams>`, with values inside the Global Constraints ranges (lives `ampY 2.2, ampX 1.3, ampRotDeg 0.35, periods 7.3/9.7/8.3, parallaxPx 7`, since `1.35·ampY` must stay ≤ 3; score `2.4/1.1/0.5, 6.1/8.3/6.9, 6`; pause `1.8/0.9/0.9, 5.3/7.1/5.9, 5`).

- [ ] **Step 1: Write the failing tests:**

```ts
test('FloatBody pose stays inside its amplitude with no kicks', () => {
  const b = new FloatBody({ ampX: 1.3, ampY: 3, ampRotDeg: 0.35, periodX: 9.7, periodY: 7.3, periodRot: 8.3, phase: 0, parallaxPx: 7 });
  for (let t = 0; t < 30; t += 0.1) {
    const p = b.pose(t, 0, 0, 1);
    assert.ok(Math.abs(p.x) <= 1.3 + 1e-9 && Math.abs(p.y) <= 3 * 1.35 + 1e-9 && Math.abs(p.rotDeg) <= 0.35 + 1e-9);
  }
});
test('FloatBody parallax moves opposite to the pointer by parallaxPx', () => {
  const b = new FloatBody({ ampX: 0, ampY: 0, ampRotDeg: 0, periodX: 9, periodY: 7, periodRot: 8, phase: 0, parallaxPx: 7 });
  assert.equal(b.pose(0, 1, 0, 1).x, -7);
});
test('FloatBody: two kicks in 100 ms and a 1 s frame gap stay bounded and settle', () => {
  const b = new FloatBody({ ampX: 0, ampY: 0, ampRotDeg: 0, periodX: 9, periodY: 7, periodRot: 8, phase: 0, parallaxPx: 0 });
  b.kick(0, 95, 22, 1); b.step(0.1); b.kick(0, 95, -22, 1);
  b.step(1.0);
  for (let i = 0; i < 200; i++) { b.step(1 / 60); const p = b.pose(0, 0, 0, 1); assert.ok(Math.abs(p.y) < 20 && Math.abs(p.rotDeg) < 10); }
  const p = b.pose(0, 0, 0, 1);
  assert.ok(Math.abs(p.y) < 0.05 && Math.abs(p.rotDeg) < 0.05);
});
test('FloatBody with motion 0 is perfectly still and ignores kicks', () => {
  const b = new FloatBody({ ampX: 1.3, ampY: 3, ampRotDeg: 0.35, periodX: 9.7, periodY: 7.3, periodRot: 8.3, phase: 1, parallaxPx: 7 });
  b.kick(10, 95, 22, 0); b.step(0.05);
  assert.deepEqual(b.pose(3.2, 0.8, -0.4, 0), { x: 0, y: 0, rotDeg: 0 });
});
```

- [ ] **Step 2: Run** `pnpm test`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `floatBody.ts`.** Pose (with `T = 2π`):
  - `x = motion·(ampX·sin(T·t/periodX + phase) − parX·parallaxPx) + dx`
  - `y = motion·(ampY·(sin(T·t/periodY + phase) + 0.35·sin(T·t/(0.43·periodY) + 2·phase)) − parY·parallaxPx·0.6) + dy`
  - `rotDeg = motion·ampRotDeg·sin(T·t/periodRot + phase) + dr`

  Note: ampY is the base amplitude and the second harmonic adds up to 35%. Keep it, and size `HUD_FLOATS.ampY` so `1.35·ampY ≤ 3` (lives: `ampY = 2.2`). With `motion === 0`, return exact zeros (avoid `-0`). `motionScale()` reads `matchMedia('(prefers-reduced-motion: reduce)')` and returns 1 when `window` is undefined.
- [ ] **Step 4: Run** `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(world): float body with spring recoil and parallax`.

### Task 3: Gem flight state machine

**Files:**
- Create: `src/client/games/fruitNinja/hud/gemFlight.ts`
- Test: `tests/world.test.ts`

**Interfaces:**
- Produces:

```ts
export type GemMode = 'set' | 'eject' | 'gone' | 'rise';
export interface GemState { mode: GemMode; t: number; x: number; y: number; vx: number; vy: number; rotDeg: number; vrDeg: number; scale: number; opacity: number; fromY: number; fromX: number }
export const GEM_EJECT_SEC = 1.5, GEM_RISE_SEC = 0.8, GEM_RISE_STAGGER_SEC = 0.14, GEM_PULL = 760;
export function newGem(): GemState;                                  // mode 'set', scale 1, opacity 1
export function gemsToEject(prevLives: number, nextLives: number): number[]; // descending indices
export function ejectGem(g: GemState, index: number, count: number, rng: Rng): void;
export function riseGem(g: GemState, delaySec: number, fromY: number, fromX: number): void;
export function stepGem(g: GemState, dtSec: number): 'vanished' | 'settled' | null;
```

All positions are in **rock-local units** (offsets from the socket centre, in the 400-unit-wide rock space), so a resize never moves a gem in flight.

- [ ] **Step 1: Write the failing tests:**

```ts
test('gemsToEject handles single and multi-life losses from the right', () => {
  assert.deepEqual(gemsToEject(3, 2), [2]);
  assert.deepEqual(gemsToEject(3, 0), [2, 1, 0]);
  assert.deepEqual(gemsToEject(2, 2), []);
  assert.deepEqual(gemsToEject(1, 3), []);
});
test('ejected gem pops toward camera, falls toward the geode and vanishes', () => {
  const g = newGem(); ejectGem(g, 2, 3, mulberry32(1));
  let peak = 1, ev = null, t = 0;
  while (!ev && t < 3) { ev = stepGem(g, 1 / 60); t += 1 / 60; peak = Math.max(peak, g.scale); }
  assert.equal(ev, 'vanished'); assert.equal(g.mode, 'gone');
  assert.ok(peak >= 1.2 && peak <= 1.3);
  assert.ok(t > 1.3 && t < 1.7);
  assert.ok(g.y > 0);
});
test('rise from eject or gone settles exactly in the socket', () => {
  for (const pre of ['eject', 'gone'] as const) {
    const g = newGem(); ejectGem(g, 0, 3, mulberry32(2)); stepGem(g, 0.3);
    if (pre === 'gone') while (stepGem(g, 1 / 60) !== 'vanished');
    riseGem(g, 0.14, 500, -30);
    let ev = null; for (let i = 0; i < 120 && !ev; i++) ev = stepGem(g, 1 / 60);
    assert.equal(ev, 'settled');
    assert.deepEqual([g.mode, g.x, g.y, g.rotDeg, g.scale, g.opacity], ['set', 0, 0, 0, 1, 1]);
  }
});
```

- [ ] **Step 2: Run** `pnpm test`. Expected: FAIL.
- [ ] **Step 3: Implement** with the prototype's physics:
  - **eject:** start with `vx = (index − (count−1)/2)·55 + (rng()−0.5)·60`, `vy = −240`, `vrDeg = (rng()−0.5)·720`. Each step: `vy += GEM_PULL·dt`. Scale is `1 + t·1.4` for `t < 0.18`, then `max(0.22, 1.25 − (t−0.18)·0.62)`. Opacity is 1 until 0.8 s, then fades linearly to 0 by `GEM_EJECT_SEC`.
  - **rise:** `t` starts at `−delaySec`, and `p = clamp(t/GEM_RISE_SEC)`. Use `y = fromY·(1 − easeOutBack(p))` with `c1 = 1.5`, `x = fromX·(1−p)`, `scale = 0.45 + 0.55p`, `opacity = min(1, 3p)`, `rotDeg = (1−p)·180`. On `p ≥ 1`, snap to exact rest values and return `'settled'`.
- [ ] **Step 4: Run** `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(hud): gem flight state machine`.

### Task 4: Score ledger and light motes

**Files:**
- Create: `src/client/games/fruitNinja/hud/scoreLedger.ts`, `src/client/games/fruitNinja/hud/lightMotes.ts`
- Test: `tests/world.test.ts`

**Interfaces:**
- Produces:

```ts
// scoreLedger.ts — the stone shows hud.score minus points still in flight
export class ScoreLedger { send(points: number): void; arrive(points: number): void; flush(): void; display(hudScore: number): number; reset(): void }
// lightMotes.ts
export interface Mote { x0: number; y0: number; cx: number; cy: number; tx: number; ty: number; t: number; dur: number; color: string; points: number }
export function motePosition(m: Mote): { x: number; y: number };   // quadratic bezier with smoothstep on t/dur; t < 0 → start
export class LightMotes {
  spawn(from: { x: number; y: number }, to: { x: number; y: number }, color: string, points: number, rng: Rng): void; // 5 motes, staggered 0.06 s, dur 0.65–0.9 s, points split so the sum is exact
  step(dtSec: number): Array<{ points: number; fromX: number; fromY: number }>; // arrivals this step
  clear(): number;                         // drops all motes, returns the undelivered points
  draw(ctx: CanvasRenderingContext2D, scale: number): void;
}
```

- [ ] **Step 1: Write the failing tests:**

```ts
test('ScoreLedger never loses or doubles points and flushes at game over', () => {
  const l = new ScoreLedger();
  l.send(1); l.send(3);
  assert.equal(l.display(4), 0);
  l.arrive(1); assert.equal(l.display(4), 1);
  l.flush(); assert.equal(l.display(4), 4);
  l.arrive(3); assert.equal(l.display(4), 4);
});
test('LightMotes deliver exactly the points spawned, along a path that ends on target', () => {
  const lm = new LightMotes(); const rng = mulberry32(9);
  lm.spawn({ x: 600, y: 500 }, { x: 90, y: 60 }, '#ff3d6e', 3, rng);
  let total = 0; for (let i = 0; i < 120; i++) for (const a of lm.step(1 / 60)) total += a.points;
  assert.equal(total, 3);
  const m = { x0: 0, y0: 0, cx: 50, cy: -50, tx: 100, ty: 0, t: 1, dur: 1, color: '#fff', points: 1 };
  assert.deepEqual(motePosition(m), { x: 100, y: 0 });
});
test('LightMotes.clear returns undelivered points', () => {
  const lm = new LightMotes(); lm.spawn({ x: 0, y: 0 }, { x: 10, y: 10 }, '#fff', 5, mulberry32(1));
  lm.step(0.1);
  assert.equal(lm.clear(), 5);
});
```

- [ ] **Step 2: Run** `pnpm test`. Expected: FAIL.
- [ ] **Step 3: Implement.** `ScoreLedger.display(s) = s − pending`, clamped to ≥ 0. `arrive` never takes `pending` below 0. Mote control point: `cx = (x0+tx)/2 + (rng()−0.5)·0.3·|tx−x0|`, `cy = min(y0,ty) − (0.1 + rng()·0.2)·|ty−y0|`. Draw each mote as a radial gradient: white core, then the fruit colour at 0.7, then transparent, with radius `9·scale`.
- [ ] **Step 4: Run** `pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(hud): score ledger and light motes`.

### Task 5: Engine events and frozen entities

**Files:**
- Modify: `src/client/games/fruitNinja/types.ts`, `src/client/games/fruitNinja/renderer.ts` (only the `RenderScene` interface), `src/client/games/fruitNinja/engine.ts` (`update`, `sliceEntity` ~L614, `flushCombo` ~L834, the life-loss branch ~L1138, the scene builder ~L912)
- Test: `tests/world.test.ts`

**Interfaces:**
- Produces in `types.ts`:

```ts
export type WorldEvent =
  | { type: 'slice'; x: number; y: number; color: string; points: number }
  | { type: 'lifeLost'; lives: number }
  | { type: 'bomb'; x: number; y: number }
  | { type: 'cardSliced'; id: number; x: number; y: number; dirX: number; dirY: number };
```

- Produces on `RenderScene`: `events: WorldEvent[]` (only this frame's events; the engine clears the list at the start of `update`) and `frozenEntities: FruitEntity[]` (`savedPlayingEntities` while `phase === 'paused'`, otherwise `[]`; read-only, never stepped).
- Emission points:
  - a gameplay fruit slice → `slice` with `spec.crystalPrimary` and `spec.points`;
  - a combo bonus → `slice` at the combo centre with colour `#e4d8ff` and points = bonus;
  - a missed fruit in Classic → `lifeLost` with the new lives count;
  - a bomb → `bomb`;
  - a menu-card slice → `cardSliced` (entity id, position, blade direction `ux/uy`), and no `slice`.

- [ ] **Step 1: Write the failing test** (reuse the `localStorage` and `noopSound` setup from `tests/core.test.ts`, extracted into a local helper `withEngine(fn)`):

```ts
test('engine emits lifeLost events whose sum matches lives lost, and freezes entities on pause', () => {
  withEngine((engine, ctrl) => {
    engine.startGame('classic');
    let now = 1000, lost = 0, scene = engine.update(0.016, now, ctrl, false, false);
    for (let i = 0; i < 600 && scene.hud.phase === 'playing'; i++) {
      now += 30; scene = engine.update(0.03, now, ctrl, false, false);
      lost += scene.events.filter((e) => e.type === 'lifeLost').length;
    }
    assert.equal(lost, 3);
    engine.startGame('classic');
    for (let i = 0; i < 60; i++) { now += 30; scene = engine.update(0.03, now, ctrl, false, false); }
    const before = scene.entities.filter((e) => !e.menuAction).length;
    engine.pauseGame(); scene = engine.update(0.03, now + 30, ctrl, false, false);
    assert.equal(scene.frozenEntities.length, before);
    assert.ok(scene.entities.every((e) => e.menuAction));
  });
});
```
- [ ] **Step 2: Run** `pnpm test`. Expected: FAIL (`scene.events` is undefined).
- [ ] **Step 3: Implement** the fields and emission points listed above. Do not change any scoring, lives or timing logic.
- [ ] **Step 4: Run** `pnpm typecheck && pnpm test`. Expected: PASS, including the existing `core.test.ts`.
- [ ] **Step 5: Commit** `feat(engine): per-frame world events and frozen entities for pause`.

### Task 6: Rock sprites, engraving, and the three HUD fragments

**Files:**
- Create: `src/client/world/rockSprite.ts`, `src/client/games/fruitNinja/hud/livesRock.ts`, `src/client/games/fruitNinja/hud/scoreStone.ts`, `src/client/games/fruitNinja/hud/pausePebble.ts`
- Modify: `src/client/games/fruitNinja/renderer.ts` (replace `drawCanvasHud` playing branch, remove `drawPlaque`, `drawLivesPlaque`, `drawTimerPlaque`, `drawScore`, `trackHudState` and the now-unused helpers `drawGemSocket` and `plaquePath`; move `makeStoneTexture` into `rockSprite.ts` as `basaltTexture`)
- Test: `tests/world.test.ts` (pause tap rule)

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces:

```ts
// rockSprite.ts
export interface RockSpec { vw: number; vh: number; outline: OutlineSpec; thickness: number; vein?: boolean }
export interface RockSprite { canvas: HTMLCanvasElement; vw: number; vh: number; scale: number }
export function basaltTexture(size: number, seed: number): HTMLCanvasElement;
export function renderRockSprite(spec: RockSpec, scale: number): RockSprite;   // scale = device px per rock unit
export function drawEngraved(ctx: CanvasRenderingContext2D, text: string, x: number, y: number,
  o: { font: string; size: number; tracking: number; lit: boolean; glow?: number }): void;
// pausePebble.ts
export function isTap(down: { x: number; y: number }, up: { x: number; y: number }): boolean; // < 6 px
export class PausePebble { layout(w: number, h: number, ui: number): void; hitTest(x: number, y: number): boolean; draw(ctx: CanvasRenderingContext2D, t: number, parX: number, parY: number, motion: number, shake: Pose): void }
// livesRock.ts
export class LivesRock { layout(w: number, h: number, ui: number): void; sync(scene: RenderScene): void; update(dtSec: number): void;
  draw(ctx: CanvasRenderingContext2D, t: number, parX: number, parY: number, motion: number, shake: Pose): void; screenCenter(): { x: number; y: number } }
// scoreStone.ts
export class ScoreStone { layout(w: number, h: number, ui: number): void; sync(scene: RenderScene, motes: LightMotes, ledger: ScoreLedger): void; update(dtSec: number): void;
  draw(ctx: CanvasRenderingContext2D, t: number, parX: number, parY: number, motion: number, shake: Pose): void; target(): { x: number; y: number } }
```

  Behaviour (spec §4.3), with the details the implementer cannot infer:
- **Sprite.** The rock sprite is rendered once per `layout` (resize or DPR change). Draw order:
  1. extruded side quads, filled with a vertical gradient `#0c0a11 → #191322 → #3a2a80`;
  2. a `rgba(150,115,255,0.3)` stroke on the underside outline;
  3. the top face: `STONE_BASE` plus the basalt texture at 0.42 in `screen` mode, a top-left vignette to 0.62 black, and a fill-light gradient to `FILL_LIGHT` at 0.16 on the bottom 45%;
  4. a key-light rim stroke, from `KEY_LIGHT` at 0.6 (top-left) to 0.

  Sockets and their druse lining are baked into the lives sprite: 24 inward crystal points per socket in the gem colour at 0.5, a dark recess with a radial gradient centred at (0.62, 0.7), and the lit lower-right lip of the recess. Gems, glows and digits are drawn live on top.
- **Lives rock** (rock space 400 × 150; sockets at x 96/200/304, y 62, r 22):
  - Gems are 6-sided cuts via `drawCutGem` (existing).
  - `sync` reads `lifeLost` events: it calls `gemsToEject(prev, next)`, ejects with 0.08 s stagger per extra gem, flashes the socket glow (opacity 0.85 decaying at 1.3/s) and kicks the body by `(−(i−1)·8, 95, −(i−1)·22)` per gem.
  - When `hud.lives` rises (new game), it calls `riseGem` on each non-set gem with stagger `GEM_RISE_STAGGER_SEC` from just below the screen, and kicks by `(0, −45, (i−1)·9)` on `'settled'`.
  - The last gem's glow beats at period 1.1 s.
  - Zen mode: the same rock with the countdown engraved and lit (`drawEngraved`, Cinzel 40 rock units); its lit opacity is `0.35 + 0.65·timeLeft/60`; the last 10 s pulse.
  - Game over (lives 0, or Zen timer 0): after the last gem vanishes, the body slides down and fades over 1.5 s (`y += easeInCubic·(h·0.6)`, rotation to +4°). It returns with the reverse motion when the phase becomes `playing`.
- **Score stone** (rock space 240 × 130):
  - "PUNTI" (Manrope 12, tracking 4.5) and "RECORD n" (Manrope 9.5) are engraved but unlit. The number (Cinzel 46) is engraved and lit.
  - `sync` turns each `slice` event into `ledger.send(points)` plus `motes.spawn(...)` towards `target()`. Arrivals call `ledger.arrive`, set the glow to 1 (decaying over 0.6 s) and kick toward the arrival direction by 14.
  - When the phase leaves `playing`/`paused`, call `ledger.flush()` and `motes.clear()`.
- **Pause pebble:** rock space 90 × 84, two engraved bars and a small engraved "P". It is visible only in `playing`.
- **Placement:** sizes scale with the existing `uiScale`. Lives width is 30% of the viewport at 1280 (min 300 px). Score width is 15%. The pebble is 5.4%. Margins are about 2% of the width.
- **Shake:** the HUD is drawn after the world `restore()`, with `shake = {x: shakeX·0.5, y: shakeY·0.5}`.
- **Floating texts:** the existing floating texts stay drawn as light, with their colour switched to the fruit colour and the font to Cinzel/Manrope.

- [ ] **Step 1: Write the failing test** for the tap rule:

```ts
test('pause pebble only pauses on a tap, not on a swipe that crosses it', () => {
  assert.equal(isTap({ x: 10, y: 10 }, { x: 14, y: 13 }), true);
  assert.equal(isTap({ x: 10, y: 10 }, { x: 16, y: 10 }), false);
});
```

- [ ] **Step 2: Run** `pnpm test`. Expected: FAIL.
- [ ] **Step 3: Implement** the four modules and wire them into `FruitNinjaRenderer.renderOverlay` (one instance each; `layout` on size change; `sync`/`update` every frame).
- [ ] **Step 4: Run** `pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Visual check.** Run `pnpm dev:client`, open `http://localhost:5174`, press `M`, start Classic and check:
  - the rocks float, and parallax follows the mouse;
  - letting a fruit fall ejects the rightmost gem, which falls and vanishes while the rock recoils;
  - the remaining gem beats when it is the last;
  - slicing sends light to the score, which rises on arrival;
  - a bomb shakes the HUD at half strength;
  - "Rigioca" makes the gems rise and settle.

  Repeat at 1920×1080 and with macOS "Riduci movimento" on (everything still, no recoil).
- [ ] **Step 6: Commit** `feat(hud): floating lives rock, score stone and pause pebble`.

### Task 7: Sky, 3D lights and bomb

**Files:**
- Create: `src/client/games/fruitNinja/world/sky.ts`
- Modify: `src/client/games/fruitNinja/renderer.ts` (in `renderBackground`, replace `ensureBackground`, `drawNebula`, `drawLightShafts`, the mote layers, `MOTES_*` and `buildMotes` with `GeodeSky`), `src/client/games/fruitNinja/renderer3d.ts` (lights ~L66–80, bomb material ~L212, render `frozenEntities`)

**Interfaces:**
- Produces: `class GeodeSky { resize(w: number, h: number, dpr: number): void; draw(ctx: CanvasRenderingContext2D, t: number, parX: number, parY: number, motion: number, calm: boolean): void }`.

Behaviour (spec §4.1–4.2, 4.4, 4.7). Prototype `drawBg` in `design-lab.html` is the reference implementation.

**Sky layers:**
- The star field and nebulae are cached in one offscreen canvas with a 40-unit pad, with parallax of 2 px.
- Key glow: radial, centred at (−0.05W, −0.1H), radius 0.42W, peak `rgba(210,222,255,0.2)`.
- 7 far rocks: depth 0.3–0.8, parallax up to 6 px, a key rim on the top-left and a fill rim on the bottom.
- 90 dust motes, denser toward the bottom.
- Geode glow: radial centred at (0.5W, 1.18H), radius 0.62W, breathing on a 9 s period. Its strength is 1 when `calm`, 0.6 while playing.
- Rim teeth along an arc from 1.035H to 0.98H, with parallax of 5 px.

**Pause:** draw `frozenEntities` too, both 2D (none today) and 3D (`renderer3d` renders them static). Overlay the sky with `rgba(2,4,10,0.45)` and desaturate the 3D canvas through `renderer.toneMappingExposure = 0.8`, restoring it on resume.

**3D lights:**
- `keyLight` colour `0xdfe8ff`, position unchanged.
- `rimLight` colour `0xcfe0ff`, intensity 1.2.
- `accentLight` colour `0x7b5cff`, position `(0, −420, 420)`.
- `hemiLight` ground colour `0x1a1030`.

**Bomb:** outer `0x14110f`, core `0x2a1206`, emissive `0xff8a3d` at intensity 1.4. Its explosion particles in `engine.ts` take `#ff8a3d` / `#ffd2a8` (a colour-only change).

- [ ] **Step 1: Implement** `GeodeSky` and the 3D changes.
- [ ] **Step 2: Run** `pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 3: Visual check** in mouse mode, then record the result as a short note in the commit message:
  - no vertical light shafts;
  - the light comes only from the top-left corner;
  - rocks have violet undersides;
  - the geode rim is visible behind the fruit;
  - the bomb reads as a warm meteorite;
  - in pause the fruit stays frozen in place.

  Check the frame time in the DevTools Performance panel: the 2D canvases must take ≤ 3 ms at 1440p.
- [ ] **Step 4: Commit** `feat(world): geode sky, two-light 3D rig, meteorite bomb, frozen pause`.

### Task 8: Menu title slab and half-geode cards

**Files:**
- Create: `src/client/games/fruitNinja/world/titleSlab.ts`, `src/client/games/fruitNinja/world/geodeCard.ts`
- Modify: `src/client/games/fruitNinja/renderer.ts` (replace `drawMenuTitle`, `drawMenuCard` and `drawCompactOrb`; the existing `titleCache` moves into `TitleSlab`)
- Test: `tests/world.test.ts`

**Interfaces:**
- Produces:

```ts
export function glintDue(prevRotDeg: number, rotDeg: number, prevVel: number, vel: number): boolean; // true when the slab tilt reaches its leftmost extreme (velocity sign − → +)
export class TitleSlab { layout(w: number, h: number): void; draw(ctx: CanvasRenderingContext2D, t: number, dt: number, parX: number, parY: number, motion: number): void }
export function drawGeodeCard(ctx: CanvasRenderingContext2D, entity: FruitEntity, nowMs: number, sprites: GeodeCardSprites): void;
export class GeodeCardSprites { get(widthPx: number, color: string, dpr: number): HTMLCanvasElement }   // cached per width+color
export class CardSplits { add(entity: FruitEntity, dirX: number, dirY: number): void; step(dtSec: number): void; draw(ctx: CanvasRenderingContext2D, sprites: GeodeCardSprites): void }
```

**Title slab:**
- "PRISM CLEAVE" is engraved and lit on a wide thin slab (width 0.5W, max 720 px).
- The eyebrow "CRYSTAL MOTION ARCADE" is engraved but unlit.
- The glint sweep (existing 0.32-period sweep) starts only when `glintDue` fires, with at most one glint every 5 s.

**Cards (half geodes):**
- Druse-lined cavity with a glow in the mode colour (`menuRingColor`).
- Title (Cinzel), subtitle (Manrope ≥ 14 px at 1080p) and badge are engraved on the lower lip.
- Hover: scale `1 + 0.03·hoverAmount`, and the cavity glow rises from 0.35 to 0.7.
- The entity x/y and hitbox are untouched. Float is applied only to the drawing, via `HUD_FLOATS.card` with a per-entity phase of `id·1.7`.

**Card split:**
- Driven by the `cardSliced` event (Task 5). The other cards that disappear in the same transition simply fade out over 0.3 s.
- The two halves are clipped along the cut direction, drift apart at 60 px/s, rotate ±25°/s and fade over 0.6 s.

**Footer hint:** "Taglia un cristallo per iniziare" is light text drawn on the overlay just above the rim (Manrope 15 px, `#e4d8ff` at 0.75, with a 3 s fade in and out). The DOM footer bar is removed in Task 9.

- [ ] **Step 1: Write the failing test:**

```ts
test('glintDue fires once at the leftmost tilt only', () => {
  assert.equal(glintDue(-0.3, -0.31, -0.1, 0.05), true);
  assert.equal(glintDue(-0.3, -0.29, 0.05, 0.1), false);
  assert.equal(glintDue(0.3, 0.31, 0.1, -0.05), false);
});
```

- [ ] **Step 2: Run** `pnpm test`. Expected: FAIL.
- [ ] **Step 3: Implement** the modules and wire them into `renderBackground` (cards, title) and `renderOverlay` (hint, splits).
- [ ] **Step 4: Run** `pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Visual check:**
  - menu: the cards float, the fruit sits in the cavity, and a cut card splits in two;
  - pause: the RIPRENDI/MENU geodes rise from below;
  - game over: the lives rock sinks and the RIGIOCA/MENU geodes rise.
- [ ] **Step 6: Commit** `feat(menu): title slab and half-geode cards`.

### Task 9: DOM panels (QR, top bar, leaderboard, settings) and host CSS split

**Files:**
- Create: `src/client/world/stoneCss.ts`, `src/client/styles/host.css`
- Modify: `src/client/styles.css` (delete the host rules at L39–656 and L1182–end; keep the base L1–38 and the controller L657–1181), `src/client/main.tsx` (import `./styles/host.css`), `src/client/pages/HostPage.tsx`

**Interfaces:**
- Consumes: `basaltTexture`, `FloatBody`, `HUD_FLOATS`, `motionScale`, `PODIUM`, `isTap`, `PausePebble.hitTest`.
- Produces:

```ts
export function installStoneCss(root: HTMLElement): void;   // sets --stone-tex: url(dataURL of basaltTexture(256, 11))
export function writeParallaxVars(root: HTMLElement, parX: number, parY: number, motion: number): void; // --par-x, --par-y in px (×6)
```

**Host CSS primitives** (in `host.css`):
- `.stone-slab`: background `var(--stone-tex)` blended over `#1a171f`, an irregular `clip-path` polygon, a key-light top-left inner highlight, and a violet `box-shadow` underside of 6–14 px.
- `.stone-float`: a CSS keyframe drift within the float limits plus `translate(var(--par-x), var(--par-y))`; disabled under `prefers-reduced-motion`.
- `.engraved` and `.engraved-lit`: text-shadow carving; the lit variant uses `background-clip:text` with the lit gradient.
- `.gem-socket`: the podium and toggle gems.

**HostPage changes:**
- **Wiring:** call `installStoneCss(hostRoot)` once, and `writeParallaxVars` in the existing rAF loop.
- **Top bar:** hidden when `hud.phase` is `playing` or `paused`. In the menu it is replaced by two pebbles: top-left shows the connection state (Mouse / iPhone, engraved), top-right shows settings (gear engraved, `S`). RTT and Hz move into the settings "Connessione & Telemetria" section, which already shows them.
- **Pause tap:** pointer down/up on the overlay canvas in mouse mode; when `isTap(...) && pausePebble.hitTest(up)`, call `engine.togglePause()`. Expose the renderer's pebble through `renderer.pausePebble`.
- **Landing (QR):** a `.stone-slab.stone-float` with the title engraved and lit, and the QR inside a light polished-quartz plate (`#e9e4f2` to `#cfc6e2`, dark modules, 18 px padding) so it stays scannable. "Gioca con il Mouse" becomes a pebble button.
- **Leaderboard dock (game over) and modal:** `.stone-slab` that rises from below (0.7 s `cubic-bezier(.2,1.3,.4,1)`) and then floats. Rows are engraved. Ranks 1–3 get a `.gem-socket` in `PODIUM` colours. The name input is a carved groove with lit text.
- **Settings drawer:** smooth dark stone (`#121016` plus a 1 px `rgba(223,232,255,0.14)` hairline), **no float**, sliding in from the right in 0.3 s. Range inputs are styled as grooves with a gem thumb, and toggles as sockets that light up. Stats stay monospaced.
- **Menu leaderboard button** (bottom-right): a small floating fragment with a topaz gem and "CLASSIFICA" engraved; `L` is kept. The DOM footer bar is removed (replaced in Task 8).
- **Sensor Lab** (spec §4.10, canvas): the grid becomes `rgba(223,232,255,0.06)` lines; targets are drawn with `drawCutGem` (white = filtered, `#ff3d6e` = raw); no float.
- **Blade and reticle** (spec §4.5, canvas `drawBladeTrail`): the trail is cold white `#e9efff` with a glow of `rgba(160,200,255,0.9)`. After the stroke hits a fruit (a `slice` event this stroke), the remaining points take that fruit colour. The reticle switches to `KEY_LIGHT`.

- [ ] **Step 1: Implement** `stoneCss.ts`, `host.css` and the HostPage changes.
- [ ] **Step 2: Check that the controller is untouched:** `git diff --stat -- src/client/pages/ControllerPage.tsx` must be empty. Open `http://localhost:5174/controller` at 375×812 and confirm it renders as before (take a screenshot before Task 9 starts to compare).
- [ ] **Step 3: Run** `pnpm typecheck && pnpm test && pnpm build`. Expected: PASS and a successful build.
- [ ] **Step 4: Visual check:**
  - the QR is scannable from the iPhone camera;
  - the leaderboard rises and floats, and the podium gems show;
  - settings are still and readable;
  - with reduced motion, nothing floats.
- [ ] **Step 5: Commit** `feat(ui): stone DOM panels, menu pebbles, blade and lab restyle`.

---

## Self-review notes

- **Spec coverage:** §4.1 → T7; §4.2 → T7; §4.3 → T2/T3/T4/T6; §4.4 → T7; §4.5 → T9; §4.6 → T8/T9; §4.7 → T5/T7/T8; §4.8 → T6/T8/T9; §4.9 → T9; §4.10 → T9; §4.11 → T1; §7 notes → T5 (frozen), T6 (shake, tap), T9 (dock reserve unchanged, narrow screens keep the modal).
- **Types:** `Pose`, `FloatParams`, `RenderScene.events/frozenEntities`, `Rng` and `OutlineSpec` are used with the same names throughout.
- **Untested by design:** canvas and DOM drawing. Each such task has a named visual check instead.
