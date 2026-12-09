# Classica — Scala di difficoltà a tappe · Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sostituire la curva "montagne russe" della modalità Classica con una scala di 10 tappe più una fase infinita. Ogni tappa sblocca un asse di difficoltà alla volta (densità, origini/angoli, velocità, apici, bombe, ondate doppie). Si aggiungono un regista dei geodi che guarda lo stato della partita e un simulatore che tara le durate: principiante ~2:00, bravo ~5:00.

**Architecture:** Un modulo dati puro (`difficultyLadder.ts`) dice, per ogni istante di gioco, i parametri della tappa e la posizione nell'arco costruzione/picco/respiro. Il `WaveDirector` esistente, in Classica, legge questi parametri invece di `evaluateRollercoaster` (che resta solo per Zen). Un `GeodeDirector` puro sostituisce il timer fisso dei geodi. L'engine applica la velocità per entità (`gravityScale`), il tetto di oggetti per tappa, il banner di tappa e le statistiche di partita. Un simulatore headless in `scripts/sim/` gioca partite con due giocatori virtuali usando lo stesso `WaveDirector`.

**Tech Stack:** TypeScript, React (HostPage), canvas 2D + three.js (renderer), test con `node:test` via `tsx --test`.

**Spec:** `docs/superpowers/specs/2026-12-09-classic-difficulty-ladder-design.md`

## Global Constraints

- Solo modalità `classic`; il percorso `zen` di `WaveDirector` ed `engine` resta invariato (stessi test Zen verdi).
- Tutto proporzionale a `width`/`height`; deve valere su 1280×720 e 640×480.
- Apici: apexX nel 8–92% W, apexY nel 12–48% H, per tutte le formazioni (per `top_drop`, "apice" = punto in cui il frutto attraversa 0,35 H, vedi Task 3).
- Nessuna bomba: in tappa 1, nel respiro, nelle ondate vetrina, nelle ondate con `frenzyActive`.
- Le bombe sono sempre evitabili: a `bombClearance = 1` restano valide le distanze attuali (`minSafeRadius = minDim · watermelon.baseRadius · 2,35`, `minSafeTimeGap = 0,35 s`); `bombClearance` scala entrambe.
- La Focus Mode ferma `elapsedPlaySec`, quindi ferma anche le tappe (comportamento attuale, da non cambiare).
- Testi visibili in italiano maiuscolo come il resto dell'HUD ("TAPPA 4", "DIAGONALI").
- Chiavi `localStorage` con prefisso `prism_cleave_`.
- Comandi: test singolo `npx tsx --test tests/<file>.test.ts`; tutto `pnpm test`; tipi `pnpm typecheck`.

## Review Focus

1. **Viewport stretta (640×480) con le nuove origini:** `corner_diagonal` e `top_drop` devono restare dentro i limiti sicuri e tagliabili. Coperto in Task 3 (test sui limiti di tutte le formazioni a entrambe le risoluzioni).
2. **Pausa, Focus o potere `slow_mo` a cavallo del cambio tappa:** il banner di tappa deve comparire una volta sola e non sopra un banner di geode. Coperto in Task 5 (test "stage banner fires once and yields to geode banner").
3. **Morte per bomba durante l'ondata vetrina o il respiro:** non deve poter succedere perché lì non ci sono bombe. Coperto in Task 2 (test sulle bombe a zero) e Task 3.
4. **Frutti `top_drop` che nascono sopra lo schermo:** non devono togliere una vita se cadono senza essere stati visibili. Oggi `enteredScreen` diventa vero quando y < H; il frutto entra davvero, quindi la vita persa è corretta. Coperto in Task 5 (test "top_drop fruit costs a life only after crossing the screen").
5. **Partita oltre 10 minuti (fase infinita):** i parametri devono restare entro i tetti (fruitRate ≤ 5,5, speed ≤ 1,35) e non produrre NaN. Coperto in Task 1 (test a t = 3600 s).

## Prerequisito (prima del Task 1)

Il working tree contiene molte modifiche non committate (frutti 3D, geodi) negli stessi file che questo piano tocca: `engine.ts`, `waveDirector.ts`, `types.ts`, `tests/core.test.ts`. Prima di iniziare, chiedere all'utente di committarle o di autorizzare un commit separato. Altrimenti i commit di questo piano le includerebbero.

## File Structure

| File | Ruolo |
|---|---|
| Create `src/client/games/fruitNinja/difficultyLadder.ts` | Tabella tappe, tipi, `stageAt(t)` |
| Modify `src/client/games/fruitNinja/waveDirector.ts` | Percorso classico guidato dalla scala; nuove formazioni; `gravityScale`; bombe; ondate doppie e vetrina |
| Create `src/client/games/fruitNinja/geodeDirector.ts` | Quando e quale geode; estende `pickRelicPower` |
| Modify `src/client/games/fruitNinja/types.ts` | `FruitEntity.gravityScale`, campi HUD, `FormationKind` nuovi via waveDirector |
| Modify `src/client/games/fruitNinja/engine.ts` | Gravità per entità, tetto per tappa, geode director, banner tappa, statistiche e registro partite |
| Modify `src/client/pages/HostPage.tsx` | Riga tappa/record/causa nel dock di game over |
| Create `scripts/sim/virtualPlayer.ts` | Modello di giocatore virtuale + `simulateRun` |
| Create `scripts/sim/difficulty.ts` | CLI: tabella per tappa e distribuzione delle durate |
| Create `tests/ladder.test.ts` | Test della scala e del WaveDirector classico |
| Create `tests/geodeDirector.test.ts` | Test del regista dei geodi |
| Create `tests/difficultySim.test.ts` | Test del simulatore e delle durate obiettivo |
| Modify `tests/core.test.ts:205-273` | Il test "rollercoaster" classico passa alle garanzie della scala; la parte Zen resta |

---

### Task 1: Tabella delle tappe e `stageAt`

**Files:**
- Create: `src/client/games/fruitNinja/difficultyLadder.ts`
- Test: `tests/ladder.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type LaunchOrigin = 'bottom_center' | 'bottom_wide' | 'sides' | 'corner_diagonal' | 'cross' | 'top_drop';
  export type StageNovelty =
    | { kind: 'origin'; origin: LaunchOrigin }
    | { kind: 'mechanic'; mechanic: 'first_bomb' | 'double_waves' | 'speed' | 'pressure' | 'everything' };
  export interface StageDef {
    index: number;            // 1-based; 11 = Abisso
    name: string;             // 'Risveglio', ...
    startSec: number;
    novelty: StageNovelty;
    origins: LaunchOrigin[];  // abilitate in questa tappa (cumulative)
    fruitRate: [number, number];   // ingresso, uscita (frutti/s medi)
    waveSize: [number, number];    // min, max frutti per ondata
    speed: [number, number];       // ingresso, uscita
    apexBand: [number, number];    // frazioni di H: apice più alto, più basso
    bombShare: [number, number];   // ingresso, uscita
    bombClearance: number;
    doubleWaveChance: [number, number]; // = colonna "overlap" della spec
    maxOnScreen: number;
    allowBombSplit: boolean;
  }
  export type ArcPhase = 'build' | 'peak' | 'breather';
  export interface StageSample {
    stage: StageDef;
    u: number;               // 0..1 posizione nella tappa
    secIntoStage: number;
    arc: ArcPhase;
    fruitRate: number;       // già moltiplicato per l'arco
    speed: number;
    bombShare: number;       // 0 se arc === 'breather'
    doubleWaveChance: number; // 0 se arc === 'breather'
    waveSize: [number, number]; // nel respiro: [min, min]
  }
  export const STAGES: readonly StageDef[];
  export const ABYSS_STEP_SEC = 30;
  export function stageAt(elapsedSec: number): StageSample;
  export function arcPhaseAt(u: number): ArcPhase;
  ```

- [ ] **Step 1: Write the failing tests** in `tests/ladder.test.ts`

```ts
test('ladder: stage boundaries match the spec table', () => {
  const starts = [0, 22, 48, 78, 110, 142, 175, 208, 242, 275, 310];
  assert.deepEqual(STAGES.map((s) => s.startSec), starts);
  assert.equal(stageAt(0).stage.index, 1);
  assert.equal(stageAt(115).stage.name, 'Muro 1');
  assert.equal(stageAt(280).stage.name, 'Muro 2');
  assert.equal(stageAt(400).stage.index, 11);
});

test('ladder: origins unlock one per stage in spec order and are cumulative', () => {
  const order: LaunchOrigin[] = [];
  for (const s of STAGES) if (s.novelty.kind === 'origin') order.push(s.novelty.origin);
  assert.deepEqual(order, ['bottom_center', 'bottom_wide', 'sides', 'corner_diagonal', 'cross', 'top_drop']);
  for (let i = 1; i < STAGES.length; i++) {
    for (const o of STAGES[i - 1].origins) assert.ok(STAGES[i].origins.includes(o));
  }
});

test('ladder: arc is build (<0.55) -> peak (<0.80) -> breather', () => {
  assert.equal(arcPhaseAt(0.1), 'build');
  assert.equal(arcPhaseAt(0.6), 'peak');
  assert.equal(arcPhaseAt(0.9), 'breather');
});

test('ladder: average fruit rate rises stage over stage and no plateau exceeds 40s', () => {
  // media di fruitRate campionata ogni 0,5 s per tappa: strettamente crescente da tappa 1 a 10,
  // tranne tappa 6 che può essere <= picco del Muro 1 ma > media tappa 4.
  // Nessuna finestra di 40 s tra 0 e 600 s con media fruitRate e speed entrambe invariate (±2%).
});

test('ladder: no bombs in stage 1 or in any breather; breather waveSize collapses to min', () => {
  for (let t = 0; t < 22; t += 0.5) assert.equal(stageAt(t).bombShare, 0);
  for (let t = 0; t < 600; t += 0.5) {
    const s = stageAt(t);
    if (s.arc === 'breather') { assert.equal(s.bombShare, 0); assert.equal(s.waveSize[0], s.waveSize[1]); }
  }
});

test('ladder: abyss escalates every 30s and respects caps, even at 1h', () => {
  assert.ok(stageAt(345).fruitRate / stageAt(315).fruitRate > 1.02); // stesso punto d'arco: u uguale
  const far = stageAt(3600);
  assert.ok(far.speed <= 1.35 && Number.isFinite(far.fruitRate));
  // fruitRate escluso il moltiplicatore d'arco <= 5,5; bombShare <= 0,22; maxOnScreen <= 16
});
```

- [ ] **Step 2: Run** `npx tsx --test tests/ladder.test.ts` — Expected: FAIL, il modulo non esiste.

- [ ] **Step 3: Implement `difficultyLadder.ts`** con i valori della spec, tabella 5.3:

| # | name | startSec | novelty | origins aggiunta | fruitRate | waveSize | speed | apexBand | bombShare | clearance | doubleWave | maxOnScreen | bombSplit |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Risveglio | 0 | origin bottom_center | bottom_center | 1,0→1,3 | 1–2 | 0,92→0,92 | 0,20–0,32 | 0→0 | 1 | 0→0 | 5 | no |
| 2 | Ampiezza | 22 | origin bottom_wide | bottom_wide | 1,4→1,7 | 2–3 | 0,95 | 0,20–0,32 | 0→0,08 | 1,2 | 0 | 6 | no |
| 3 | Fianchi | 48 | origin sides | sides | 1,8→2,1 | 2–4 | 0,98 | 0,20–0,32 | 0,10 | 1,1 | 0→0,1 | 7 | no |
| 4 | Diagonali | 78 | origin corner_diagonal | corner_diagonal | 2,2→2,5 | 3–4 | 1,00 | 0,19–0,34 | 0,12 | 1 | 0,15→0,2 | 8 | no |
| 5 | Muro 1 | 110 | mechanic double_waves | — | 2,7→3,2 | 3–5 | 1,04 | 0,18–0,36 | 0,16 | 1 | 0,45 | 10 | sì |
| 6 | Accelerazione | 142 | mechanic speed | — | 3,0→3,2 | 3–5 | 1,10 | 0,16–0,42 | 0,16 | 1 | 0,35 | 10 | sì |
| 7 | Incrocio | 175 | origin cross | cross | 3,2→3,5 | 4–6 | 1,13 | 0,16–0,42 | 0,18 | 1 | 0,4 | 11 | sì |
| 8 | Pressione | 208 | mechanic pressure | — | 3,5→3,8 | 4–6 | 1,15 | 0,15–0,44 | 0,18 | 1 | 0,55 | 12 | sì |
| 9 | Precisione | 242 | origin top_drop | top_drop | 3,6→3,9 | 4–6 | 1,17 | 0,14–0,46 | 0,20 | 0,8 | 0,5 | 12 | sì |
| 10 | Muro 2 | 275 | mechanic everything | — | 4,0→4,5 | 5–7 | 1,22 | 0,14–0,46 | 0,20 | 0,85 | 0,65 | 14 | sì |
| 11 | Abisso | 310 | mechanic everything | — | 4,5 × 1,04^n, tetto 5,5 | 5–8 | 1,22 × 1,015^n, tetto 1,35 | 0,14–0,46 | 0,22 | 0,85 | 0,7 | 16 | sì |

  - Le tappe 1–2 non ricalcano gli assi ancora nascosti: `speed` costante dentro la tappa quando ingresso = uscita.
  - La "prima bomba isolata" della tappa 2 è gestita dal WaveDirector (Task 2); qui basta `bombShare` 0→0,08.
  - Moltiplicatore d'arco sul `fruitRate` interpolato: build da 0,85 a 1,10 linearmente su u ∈ [0, 0,55); peak 1,25; breather 0,55.
  - Muro 1 e Muro 2 terminano con un respiro garantito di 5 s: per queste due tappe il respiro occupa max(20%, 5 s).
  - Abisso: `n = floor((t − 310) / 30)`; ogni blocco di 30 s è un "sotto-tappa" con lo stesso arco (`u` relativo al blocco); `stage.index` resta 11.

- [ ] **Step 4: Run** `npx tsx --test tests/ladder.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/client/games/fruitNinja/difficultyLadder.ts tests/ladder.test.ts
git commit -m "feat(classic): stage ladder table and stageAt sampler"
```

---

### Task 2: WaveDirector classico guidato dalla scala (densità, bombe, ritmo, vetrina, ondate doppie)

**Files:**
- Modify: `src/client/games/fruitNinja/waveDirector.ts` (`planNextWave`, `pickFruitCount`, `pickFormation`, `pickBombCount`, `injectSafeBombs`, `computeNextDelay`, `reset`)
- Test: `tests/ladder.test.ts` (append), `tests/core.test.ts:205-273`

**Interfaces:**
- Consumes: `stageAt`, `StageSample`, `LaunchOrigin` (Task 1).
- Produces:
  ```ts
  // WavePlan gains (all modes; zen fills with neutral values):
  stageIndex: number;        // zen: 0
  stageName: string;         // zen: ''
  maxOnScreen: number;       // zen: 14
  isShowcase: boolean;
  // LaunchPlanItem gains:
  gravityScale: number;      // = speed², 1 in zen e per i frutti bonus
  // FormationKind gains: 'corner_diagonal' | 'top_drop' (le formazioni sono costruite nel Task 3)
  export const ORIGIN_FORMATIONS: Record<LaunchOrigin, FormationKind[]>;
  ```
  `ORIGIN_FORMATIONS`: `bottom_center → [fan_arc, apex_cluster]`, `bottom_wide → [twin_pillars, cascade_stream, frenzy_barrage]` (+ `bomb_split` se `stage.allowBombSplit`), `sides → [side_volley]`, `corner_diagonal → [corner_diagonal]`, `cross → [cross_scissor]`, `top_drop → [top_drop]`.

  In questo task `corner_diagonal` e `top_drop` possono ricadere temporaneamente sul case `default` di `buildFormationItems`. Il Task 3 li costruisce davvero.

- [ ] **Step 1: Write the failing tests** (append a `tests/ladder.test.ts`; helper `runClassic(seed, untilSec, w, h)` che fa avanzare `elapsed += plan.nextWaveDelaySec` e restituisce i piani)

```ts
test('classic director: measured fruit/s per stage tracks the ladder within ±20%', () => {
  // 100 seed a 1280×720: per ogni tappa 1..10, frutti/s misurati = somma frutti / durata tappa;
  // |misurato / media(stageAt.fruitRate sulla tappa) - 1| <= 0.2
});

test('classic director: formations only use origins unlocked in the current stage', () => {
  // per ogni piano: ogni item.formation appartiene a ORIGIN_FORMATIONS[o] per qualche o in stageAt(t).stage.origins
});

test('classic director: first wave of an origin stage is a bomb-free showcase of only that origin', () => {
  // primo piano con stageIndex === k (k ∈ 2,3,4,7,9): isShowcase === true, 2..3 frutti, 0 bombe,
  // tutte le formazioni appartengono a ORIGIN_FORMATIONS[novelty.origin], gravityScale === speed(tappa precedente)²
});

test('classic director: the first bomb of the run arrives in stage 2 alone with at most 2 fruits', () => {
  // primo piano con bombe: stageIndex === 2, bombe === 1, frutti <= 2
});

test('classic director: no bombs in stage 1, in breathers, in showcases, or with frenzyActive', () => {});

test('classic director: double waves appear only from stage 5 and use two different origins from stage 7', () => {
  // un piano "doppio" ha items con due valori distinti di formation e un secondo gruppo con delaySec >= 0.35
});

test('classic director: bomb/fruit clearance scales with stage bombClearance', () => {
  // come il test esistente in core.test.ts, ma con soglie dist >= minR*2.2*clearance || dt >= 0.3*clearance, fino a 400 s
});
```

- [ ] **Step 2: Run** `npx tsx --test tests/ladder.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement** in `waveDirector.ts`, solo per `mode === 'classic'` e `!frenzyActive`:
  - `planNextWave` campiona `stageAt(elapsedSec)`; `pacingPhase` = `arc` (`build`/`peak`/`breather`) così engine e HUD restano compatibili.
  - Stato interno nuovo (azzerato in `reset()`): `lastStageIndex`, `firstBombShown`, `showcasePendingFor: number | null`.
  - **Conteggio**: intero uniforme in `sample.waveSize`.
  - **Vetrina**: alla prima pianificazione con `stage.index !== lastStageIndex` e `novelty.kind === 'origin'` → 2–3 frutti, sola formazione dell'origine nuova, nessuna bomba, `speed` della tappa precedente (tappa 1: la propria). Nel resto della tappa l'origine nuova ha peso 2× nella scelta.
  - **Formazione**: pesi attuali per fase, filtrati per origini sbloccate; formazione ripetuta esclusa come oggi.
  - **Ondata doppia**: con probabilità `sample.doubleWaveChance` si costruisce una seconda formazione con `waveSize` proprio. La seconda è spostata di `0.35 + rng() * 0.25` s. Dalla tappa 7 la sua origine deve essere diversa dalla prima.
  - **Bombe**: atteso `n · share / (1 − share)`, arrotondamento probabilistico, tetto `floor(2n/3)` come oggi; zero in respiro e vetrina. Prima bomba della partita: forzata nel primo piano della tappa 2 con `u ≥ 0.5`, con 2 frutti e 1 bomba, `clearance 1.5`; nessuna bomba prima di quel momento.
  - **`injectSafeBombs`**: nuovo parametro `clearance: number` che moltiplica `minSafeRadius` e `minSafeTimeGap`.
  - **Intervallo**: `nextWaveDelaySec = max(0.45, fruitiDelPiano / sample.fruitRate)`; per un piano doppio conta tutti i frutti. Il ramo Zen continua a usare `computeNextDelay`.
  - **`gravityScale`** = `sample.speed²` su ogni item, bombe incluse.
- [ ] **Step 4: Update `tests/core.test.ts:205-273`**: la parte 1 (picchi accelerati di `evaluateRollercoaster` classic) viene rimossa, perché ora la copre `tests/ladder.test.ts`. La parte 2 resta con la soglia `bombs before 7.5 s` sostituita da "nessuna bomba prima di 22 s". La parte 3 (Zen) resta invariata.
- [ ] **Step 5: Run** `npx tsx --test tests/ladder.test.ts tests/core.test.ts tests/geodes.test.ts` — Expected: PASS (il test Frenesia in `geodes.test.ts` resta verde: 6–10 frutti, 0 bombe).
- [ ] **Step 6: Commit** — `git commit -m "feat(classic): ladder-driven wave planning, showcases, double waves"`

---

### Task 3: Velocità, apici e le due nuove origini (`corner_diagonal`, `top_drop`)

**Files:**
- Modify: `src/client/games/fruitNinja/waveDirector.ts` (`solveBallisticLaunch`, `makeItem`, `buildFormationItems`)
- Test: `tests/ladder.test.ts` (append)

**Interfaces:**
- Consumes: `StageSample.speed`, `StageDef.apexBand` (Task 1); `gravityScale` (Task 2).
- Produces: `solveBallisticLaunch(width, height, x0, y0, targetApexX, targetApexY, gravityScale = 1): BallisticSolution`; `remapApexY(nominalFrac: number, band: [number, number]): number`.

- [ ] **Step 1: Write the failing tests**

```ts
test('speed k shortens flight time by 1/k and keeps the apex', () => {
  const a = solveBallisticLaunch(1280, 720, 640, 760, 640, 720 * 0.25, 1);
  const b = solveBallisticLaunch(1280, 720, 640, 760, 640, 720 * 0.25, 1.2 * 1.2);
  assert.ok(Math.abs(b.tApex - a.tApex / 1.2) < 1e-6);
  assert.ok(Math.abs(b.apexY - a.apexY) < 1e-6);
});

test('remapApexY maps the nominal 0.18..0.36 band onto the stage band', () => {
  assert.ok(Math.abs(remapApexY(0.18, [0.14, 0.46]) - 0.14) < 1e-9);
  assert.ok(Math.abs(remapApexY(0.36, [0.14, 0.46]) - 0.46) < 1e-9);
});

test('every classic formation stays inside safe bounds at 1280x720 and 640x480 through 600 s', () => {
  // apexX in [0.08W, 0.92W], apexY in [0.12H, 0.48H] per tutti gli item (top_drop incluso)
});

test('corner_diagonal launches from beyond a bottom corner and crosses to the far half', () => {
  // x0 < 0 o x0 > W, y0 > H; apexX sul lato opposto: (x0 < 0) ? apexX >= 0.55W : apexX <= 0.45W
});

test('top_drop enters from above and reaches 0.35H inside the screen moving down', () => {
  // y0 < 0, vy >= 0, apexY === 0.35H, apexX in [0.15W, 0.85W], tApex > 0
});
```

- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement**
  - `solveBallisticLaunch`: `gravity = height * 1.12 * gravityScale`. Il clamp di apexY si allarga a `[0.14H, 0.46H]`. Il clamp di `vx` diventa `±width * 0.62 * sqrt(gravityScale)`.
  - `makeItem` riceve `gravityScale` e `apexBand`; applica `remapApexY` all'apexY nominale delle formazioni esistenti (input fuori 0,18–0,36 → clamp prima del remap).
  - `corner_diagonal`: lato a caso; `x0 = −r` o `W + r`; `y0 = H + r·0.5`; apexX nel 58–74% del lato opposto; apexY dalla banda; ritardo 0,14 s tra i frutti.
  - `top_drop`: niente risolutore. `x0` nel 20–80% W, `y0 = −r·1.2`, `vy = 0.05·H·speed`, `vx` verso il centro ±(0,05–0,15)·W·speed. "Apice" = punto in cui y = 0,35 H: `tApex` dalla legge oraria con la gravità scalata, `apexX = x0 + vx·tApex` (clamp 15–85% W). Ritardo 0,18 s tra i frutti. I frutti `top_drop` non ricevono bombe nella stessa formazione: le bombe si iniettano dal basso come oggi.
- [ ] **Step 4: Run** `npx tsx --test tests/ladder.test.ts tests/core.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(classic): per-stage speed, apex bands, corner and top-drop launches"`

---

### Task 4: Regista dei geodi

**Files:**
- Create: `src/client/games/fruitNinja/geodeDirector.ts`
- Modify: `src/client/games/fruitNinja/waveDirector.ts` (`pickRelicPower`: nuovi parametri opzionali)
- Test: `tests/geodeDirector.test.ts`

**Interfaces:**
- Consumes: `StageSample` (Task 1); `GeodeKind`, `RelicPowerKind` (types.ts).
- Produces:
  ```ts
  export interface GeodeDirectorContext {
    elapsedSec: number;
    sample: StageSample;
    lives: number;
    maxLives: number;
    powerActive: boolean;
    geodeInFlight: boolean;
    bombInFlight: boolean;
    peakClearedClean: boolean;   // l'engine lo imposta a true passando peak→breather senza vite perse
    recentCombo4: boolean;       // combo >= 4 negli ultimi 10 s
  }
  export class GeodeDirector {
    reset(): void;
    shouldSpawn(ctx: GeodeDirectorContext): boolean;
    pickKind(ctx: GeodeDirectorContext, rng?: () => number): GeodeKind;   // registra il tipo e il momento
    pickPower(ctx: GeodeDirectorContext, rng?: () => number): RelicPowerKind; // registra l'uso di reset_lives
  }
  // waveDirector.ts
  export function pickRelicPower(mode, lives, maxLives, rng?, opts?: { stageIndex?: number; resetLivesUsed?: boolean }): RelicPowerKind;
  ```

- [ ] **Step 1: Write the failing tests**

```ts
test('no geode before 30 s; the first one is always a swarm', () => {});
test('geodes spawn only in breather or within the first 3 s of build, never in peak', () => {});
test('never with a bomb in flight, a geode in flight, or a power active', () => {});
test('at least 20 s between geodes and at most one per stage (per 30 s block in the abyss)', () => {});
test('never the same kind twice in a row', () => {});
test('with 1 life the relic share rises (>= 1.8x the share at 3 lives over 4000 picks)', () => {});
test('peakClearedClean raises frenzy share; recentCombo4 raises swarm share', () => {});
test('reset_lives is offered at most once per run in classic', () => {});
test('from stage 6 slow_mo and wide_blade are 1.5x more likely inside a relic', () => {});
```

- [ ] **Step 2: Run** `npx tsx --test tests/geodeDirector.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** con i moltiplicatori della spec 5.5: Reliquia ×2,5 con 1 vita; Furia ×2 con `peakClearedClean`; Sciame ×1,5 con `recentCombo4`; peso base 1 per tipo. Il tipo uguale all'ultimo è escluso prima della pesatura. "Primi 3 s della costruzione": `sample.arc === 'build' && sample.secIntoStage <= 3`.
- [ ] **Step 4: Run** — Expected: PASS; `tests/geodes.test.ts` resta verde (`pickRelicPower` senza `opts` si comporta come oggi).
- [ ] **Step 5: Commit** — `git commit -m "feat(classic): state-aware geode director"`

---

### Task 5: Integrazione nell'engine (gravità per entità, tetto, geodi, banner, statistiche)

**Files:**
- Modify: `src/client/games/fruitNinja/types.ts` (`FruitEntity.gravityScale?: number`; `GameHudSnapshot` + `stageIndex?: number; stageName?: string; bestStageClassic?: number; deathCause?: 'bomb' | 'misses'`)
- Modify: `src/client/games/fruitNinja/engine.ts` (`startGame`, `scheduleNextWave`, `materializeLaunchItem`, ciclo di update vicino alle righe 1718–1727 e 1770, `triggerGameOver`, `sliceEntity` bomba vicino alla riga 1170, `getHudSnapshot`)
- Test: `tests/geodes.test.ts` (riuso degli helper esistenti `stepIdle`) oppure nuovo `tests/classicEngine.test.ts`

**Interfaces:**
- Consumes: `WavePlan.stageIndex/stageName/maxOnScreen`, `LaunchPlanItem.gravityScale` (Task 2), `GeodeDirector` (Task 4), `stageAt` (Task 1).
- Produces: chiavi `localStorage` `prism_cleave_best_stage_classic` (numero) e `prism_cleave_classic_run_log` (array JSON, ultime 50 voci `{ at: string; score: number; durationSec: number; stageReached: number; cause: 'bomb' | 'misses'; missesByStage: number[] }`); i campi HUD sopra.

- [ ] **Step 1: Write the failing tests**

```ts
test('classic: entity gravity uses gravityScale; bonus fruits default to 1', () => {});
test('classic: entity soft cap follows plan.maxOnScreen (5 in stage 1)', () => {});
test('classic: geodes come from GeodeDirector — none before 30 s, first is a swarm', () => {});
test('stage banner fires once per stage and yields to a geode banner already showing', () => {
  // headline 'TAPPA 2', detail 'AMPIEZZA', durata 1.2 s; nessun banner tappa durante Focus
});
test('game over records stage reached, cause and best stage; run log keeps last 50 entries', () => {
  // bomba → deathCause 'bomb'; terza vita persa → 'misses'; bestStageClassic aggiornato solo se maggiore
});
test('top_drop fruit costs a life only after crossing the screen', () => {});
test('zen mode is unchanged: timer geodes and soft cap 14', () => {});
```

- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement**
  - `e.vy += gravity * (e.gravityScale ?? 1) * simDt`; `materializeLaunchItem` copia `gravityScale`.
  - `scheduleNextWave`: in Classica il soft cap è `lastPlan?.maxOnScreen ?? 5`; in Zen resta 14. Il controllo del respiro esistente (`breather` con entità in salita) resta.
  - Classica: il blocco geode a 1718–1727 chiama `geodeDirector.shouldSpawn(ctx)` / `pickKind` / `pickPower`. `spawnGeode(forcedKind?, forcedRelicPower?)` mantiene la firma; Zen continua col timer.
  - Tracciamento: `peakClearedClean` (vite all'ingresso nel picco === vite al passaggio al respiro; si azzera dopo uno spawn), `recentCombo4` (timestamp dell'ultima combo ≥ 4).
  - Cambio tappa (`plan.stageIndex` diverso dal precedente): `showBonusBanner('TAPPA ' + n, name.toUpperCase(), '#e4d8ff', 1.2)`, solo se `this.banner === null` e non in Focus; altrimenti si salta (una sola volta per tappa).
  - Statistiche: `missesByStage[stageIndex - 1]++` alla perdita di vita; `deathCause` impostato nel ramo bomba e nel ramo vite a zero, prima di `triggerGameOver()`; in `triggerGameOver` (solo Classica) salvataggio del record di tappa e della voce nel registro.
- [ ] **Step 4: Run** `pnpm test && pnpm typecheck` — Expected: tutto verde.
- [ ] **Step 5: Commit** — `git commit -m "feat(classic): engine runs the stage ladder, geode director and run stats"`

---

### Task 6: Tappa, record e causa nel game over

**Files:**
- Modify: `src/client/pages/HostPage.tsx` (dock di game over, vicino alla riga 1130)
- Modify: `src/client/styles.css` (una classe `.dock-stage-line`)

**Interfaces:**
- Consumes: `hud.stageIndex`, `hud.stageName`, `hud.bestStageClassic`, `hud.deathCause` (Task 5).

- [ ] **Step 1: Implement** sotto `.dock-header`, solo in Classica: una riga `TAPPA {n} · {NOME}`; accanto `RECORD TAPPA {best}` oppure, se n > record precedente, `NUOVO RECORD`; sotto, piccola, la causa: `BOMBA` o `3 FRUTTI PERSI`. Stile coerente con `.dock-save-label`, senza nuove dipendenze.
- [ ] **Step 2: Verify** con `pnpm dev:client`, modalità mouse (`M`): giocare fino al game over per bomba e per frutti persi. Controllare che riga e causa siano corrette e che il dock non trabocchi a 1280×720 e 640×480. Fare uno screenshot.
- [ ] **Step 3: Commit** — `git commit -m "feat(ui): stage reached, stage record and death cause on game over"`

---

### Task 7: Simulatore e giocatori virtuali

**Files:**
- Create: `scripts/sim/virtualPlayer.ts`, `scripts/sim/difficulty.ts`
- Test: `tests/difficultySim.test.ts`

**Interfaces:**
- Consumes: `WaveDirector`, `stageAt`, `FRUIT_SPECS`.
- Produces:
  ```ts
  export interface PlayerProfile { name: string; reactionSec: number; baseCostSec: number; bladeWidthsPerSec: number; missChance: number; }
  export const BEGINNER: PlayerProfile; // 0.40, 0.35, 1.2, 0.04
  export const SKILLED: PlayerProfile;  // 0.22, 0.18, 2.4, 0.01
  export interface RunResult { durationSec: number; stageReached: number; cause: 'bomb' | 'misses'; missesByStage: number[]; fruitsPerSecByStage: number[]; }
  export function simulateRun(profile: PlayerProfile, seed: number, opts?: { width?: number; height?: number; maxSec?: number }): RunResult;
  ```
  CLI: `npx tsx scripts/sim/difficulty.ts --runs 300` stampa per profilo la mediana, il 15°/85° percentile della durata, le morti per tappa e per causa e i frutti/s per tappa.

- [ ] **Step 1: Write the failing tests**

```ts
test('simulateRun is deterministic for a seed', () => { /* due run, stesso seed → stesso RunResult */ });
test('skilled players outlive beginners (median over 60 seeds)', () => {});
test('beginner median in 1:40–2:30 and <15% of runs beyond 3:00 (120 seeds)', () => {});
test('skilled median in 4:15–5:30 and <10% of runs beyond 7:00 (120 seeds)', () => {});
test('outside the two walls no stage causes >25% of a profile\'s deaths', () => {});
```

- [ ] **Step 2: Run** `npx tsx --test tests/difficultySim.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement `simulateRun`** con passo 1/60 s, replicando lo scheduling dell'engine: `waveTimer`, coda dei lanci, `maxOnScreen`, il ritardo del respiro, gravità per entità, 3 vite, nessun geode (approssimazione dichiarata nell'output della CLI). Modello di giocatore (il corpo non è determinato dalla firma):
  ```
  ogni tick, se il giocatore è libero (now >= busyUntil):
    candidati = frutti entrati, con y < 0.85H, visti da almeno reactionSec
    bersaglio = il candidato con la scadenza più vicina (momento in cui y supera 0.85H scendendo)
    costo = baseCostSec + distanza(lama, posizione del bersaglio a now+costo) / (bladeWidthsPerSec · W)
    se now + costo <= scadenza: taglio programmato a now + costo, busyUntil = now + costo
  al taglio:
    con probabilità missChance · speed² il colpo va a vuoto (il frutto resta, si può ritentare)
    altrimenti tagliati il bersaglio e ogni frutto entro 0.12·minDim dal punto del taglio
    per ogni bomba a distanza d < 0.18·minDim: game over con probabilità 0.5 · (1 − d / (0.18·minDim))
    la lama si sposta nel punto del taglio
  frutto che esce dal fondo non tagliato (enteredScreen, non bonus) → una vita in meno
  ```
- [ ] **Step 4: Run** la CLI e i primi due test — Expected: PASS. I test sulle durate obiettivo probabilmente FALLISCONO: si risolvono nel Task 8.
- [ ] **Step 5: Commit** — `git commit -m "feat(sim): headless classic simulator with beginner and skilled profiles"`

---

### Task 8: Taratura della tabella

**Files:**
- Modify: `src/client/games/fruitNinja/difficultyLadder.ts` (solo valori numerici)
- Modify: `docs/superpowers/specs/2026-12-09-classic-difficulty-ladder-design.md` (aggiungere la sezione "Risultati della taratura")

- [ ] **Step 1:** Esegui `npx tsx scripts/sim/difficulty.ts --runs 300` e annota le durate attuali per profilo.
- [ ] **Step 2:** Regola i valori in quest'ordine e rilancia dopo ogni modifica:
  1. `fruitRate` e `doubleWaveChance` del Muro 1, per il principiante;
  2. `speed` e `fruitRate` delle tappe 6–10, per il bravo;
  3. `bombShare`, solo se le morti per bomba superano il 40% di un profilo.

  Restano fissi: `startSec`, l'ordine delle novità e i tetti dell'Abisso.
- [ ] **Step 3:** Esegui `npx tsx --test tests/difficultySim.test.ts tests/ladder.test.ts` — Expected: PASS, inclusi i limiti delle durate.
- [ ] **Step 4:** Scrivi nella spec la tabella finale e l'output della CLI (mediane e percentili).
- [ ] **Step 5:** Esegui `pnpm test && pnpm typecheck && pnpm build` — Expected: tutto verde.
- [ ] **Step 6: Commit** — `git commit -m "tune(classic): calibrate stage table to 2 min / 5 min targets"`

---

### Task 9: Verifica in gioco

- [ ] **Step 1:** Avvia `pnpm dev:client` in modalità mouse (`M`). Controlla a vista:
  - il banner "TAPPA 2 · AMPIEZZA" compare intorno a 0:22;
  - la prima bomba arriva da sola nella tappa 2;
  - la vetrina dei lati compare intorno a 0:48;
  - nessun geode prima di 0:30, e il primo è uno Sciame.
- [ ] **Step 2:** Con la console: imposta `elapsedPlaySec` della partita in corso a 240 e a 300 (solo per debug, senza modificare il codice). Controlla che `top_drop` e le diagonali restino tagliabili e dentro lo schermo a 640×480.
- [ ] **Step 3:** Consegna all'utente le istruzioni per la taratura con il telefono: giocare 5–10 partite, poi esportare il registro con `JSON.parse(localStorage.getItem('prism_cleave_classic_run_log'))` e confrontarlo con i profili del simulatore.
