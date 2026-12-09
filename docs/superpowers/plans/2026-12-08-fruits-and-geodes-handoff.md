# Prism Cleave — Piano di Espansione Frutta 3D & Geodi Bonus (Handoff Checklist)

> **Documento di ripresa rapida** per consentire a qualsiasi agente o sviluppatore di continuare il lavoro esattamente dal punto in cui è stato interrotto.

## Stato Attuale & Ripresa

- **Stato corrente:** `ALL PHASES (1–4) COMPLETED (automated build & 110/110 unit tests passing; live Chrome DevTools QA skipped — Chrome remote debugging not enabled)`
- **Fasi completate:**
  - Fase 1 (Espansione Frutta 3D da 4 a 12 + pipeline Blender + integrazione & test)
  - Fase 2 (I 3 geodi chiusi 3D su Blender + cataloghi TS + caricamento/rendering in `renderer3d.ts`)
  - Fase 3 (State machine dei geodi, Focus Mode, Sciame `isBonusFruit`, i 7 poteri del Geoide 3, HUD/vignetta/anello-timer, `LivesRock` e suoni procedurali)
  - Fase 4 (Suite di test completa `tests/geodes.test.ts`, `pnpm typecheck`, `pnpm test` 110/110, `pnpm build` client + server)
- **Nota QA visiva dal vivo:** il controllo automatico via Chrome DevTools MCP non è partito perché Chrome non aveva il debug remoto attivo (`DevToolsActivePort` assente); consigliato un rapido test manuale giocando con il mouse (`M`) su `pnpm dev:client` / `pnpm start`.
- **Server Blender headless:** `luis@192.168.1.50`
  - Binario Blender: `/home/luis/blender/blender` (Blender 4.2.23 LTS)
  - Cartella lookdev: `/home/luis/gyro-3d-lookdev/`
  - Output GLB remoti: `/home/luis/gyro-3d-lookdev/game_assets/glb/`
  - Preview Cycles remote: `/home/luis/gyro-3d-lookdev/game_assets/previews/`
- **File chiave da leggere per riprendere:**
  - `docs/superpowers/specs/2026-12-07-geode-restyle-design.md` (regole visive "Geode alla deriva")
  - `src/client/games/fruitNinja/types.ts`
  - `src/client/games/fruitNinja/renderer3d.ts`
  - `src/client/games/fruitNinja/engine.ts`
  - `src/client/games/fruitNinja/renderer.ts`
  - `src/client/games/fruitNinja/waveDirector.ts`
  - `src/client/games/fruitNinja/hud/livesRock.ts`
  - `src/client/audio/soundEngine.ts`

---

## Decisioni di Design Approvate dall'Utente

1. **Fase 1 — 12 Frutti Cristallini 3D:**
   - Esistenti (4): `watermelon`, `banana`, `orange`, `pomegranate`.
   - Nuovi (8): `strawberry` (Fragola), `pineapple` (Ananas), `grapes` (Uva), `kiwi` (Kiwi), `pear` (Pera), `dragonfruit` (Pitaya), `plum` (Prugna), `lemon` (Limone).
   - Naming semantico materiali Blender: `Mat_Outer`, `Mat_Core`, `Mat_Accent` (e per i geodi in Fase 2: `Mat_Rock`, `Mat_Vein`, `Mat_Crystal`).
2. **Fase 2 — 3 Geodi Chiusi 3D in Blender (`geode_frenzy.glb`, `geode_swarm.glb`, `geode_relic.glb`):**
   - Ogni geoide esporta guscio pre-fratturato in 6 placche (`Shell_0..Shell_5`), giunture luminose (`Vein`), nucleo interno (`InnerCrystals`), schegge di pietra (`RockShardA/B`) e cristallo (`CrystalShardA/B`).
   - **Geoide 1 (`geode_frenzy.glb`):** Poliedro ovoidale a coste con **3 forme intercambiabili** di cristalli interni (`Core_Spires`, `Core_Starburst`, `Core_Cathedral`) e **4 temi colore** a runtime (Rubino `#ff2a6d`, Ametista `#b967ff`, Zaffiro `#38bdf8`, Topazio `#fbbf24`).
   - **Geoide 2 (`geode_swarm.glb`):** Baccello/nido trilobato orizzontale con crepe verde-oro (`#2fe0a0` / `#facc15`).
   - **Geoide 3 (`geode_relic.glb`):** Monolite ottaedrico biconico affilato, con crepe colorate in base al potere contenuto.
3. **Fase 3 — Dinamiche di Gioco, Effetti Schermata, HUD & Audio:**
   - **Geoide 1 (Furia / stile Melograno):** primo taglio → Focus Mode (2.8s), gli altri frutti/bombe scompaiono senza penalità/esplosioni, timer Zen in pausa, geoide centrato e ingrandito (`1.35×`), multi-taglio → spaccatura finale con esplosione delle 6 placche di roccia: **restano visibili SOLO i cristalli interni** che ruotano per ~0.75s con punteggio bonus prima di dissolversi in `LightMotes`.
   - **Geoide 2 (Sciame):** stesso Focus Mode (2.5s), carica base 5 frutti + 1 ogni 2 tagli (max 15); alla spaccatura esplode in una fontana di frutti cristallini con `isBonusFruit: true` (zero bombe, nessuna vita persa se cadono).
   - **Geoide 3 (Arcano / Reliquia):** **1 singolo taglio netto al volo** (confermato dall'utente) attiva subito uno tra **7 poteri** (con varietà extra per la modalità Zen):
     1. `slow_mo` — **Crono-Stasi** (Ciano `#38bdf8`, 7s): fisica frutti + timer Zen al `48%`, lama a velocità piena.
     2. `frenzy` — **Frenesia** (Oro `#fbbf24`, 8s): doppia frutta continua dai lati, zero bombe.
     3. `double_points` — **Risonanza ×2** (Magenta `#e879f9`, 9s): tutti i punti (frutti + combo) raddoppiati.
     4. `reset_lives` — **Rinascita Prisma** (Smeraldo `#2fe0a0`, istantaneo, solo Classica con `lives < maxLives`): ripristina tutte le 3 vite facendo risalire le gemme mancanti nella `LivesRock` (`riseGem()`).
     5. `time_bonus` — **Dilatazione +8s** (Acquamarina `#2dd4bf`, istantaneo, solo Zen): aggiunge +8 secondi al timer Zen.
     6. `wide_blade` — **Lama Prismatica** (Azzurro Astrale `#7dd3fc`, 8s, Classica e Zen): hitbox frutti +55% (bombe invariate `0.78`), scia lama allargata iridescente.
     7. `combo_extend` — **Catena Cristallina** (Corallo `#fb7185`, 9s, Classica e Zen): finestra combo estesa (`170ms → 520ms`), combo attiva già da 2 frutti con `+2` punti extra.

---

## Checklist Dettagliata

### Fase 1 — Espansione Frutta 3D (4 → 12 frutti) ✅ COMPLETATA
- [x] Creare `scripts/blender/build_prism_fruits.py` (8 nuovi frutti + render Cycles `preview_8_new_fruits.png`)
- [x] Eseguire Blender headless su `luis@192.168.1.50` e ispezionare visivamente `preview_8_new_fruits.png`
- [x] Copiare gli 8 `.glb` generati in `public/models/` (`crystal_strawberry.glb` 35 KB, `crystal_pineapple.glb` 41 KB, `crystal_grapes.glb` 28 KB, `crystal_kiwi.glb` 27 KB, `crystal_pear.glb` 31 KB, `crystal_dragonfruit.glb` 26 KB, `crystal_plum.glb` 28 KB, `crystal_lemon.glb` 24 KB)
- [x] Aggiornare `src/client/games/fruitNinja/types.ts` (`FruitKind`, `FRUIT_SPECS`, `PLAYABLE_FRUITS`, `scaleBoost`, `hitRadiusScale`, `spawnWeight`, `material3d`)
- [x] Aggiornare `src/client/games/fruitNinja/renderer3d.ts` (`ALL_KINDS`, `enhanceMaterials` data-driven con supporto `Mat_Outer`/`Mat_Core`/`Mat_Accent`, `scaleBoost`)
- [x] Aggiornare `src/client/games/fruitNinja/engine.ts` (`hitRadiusScale` e testo dinamico `spec.label.toUpperCase()`)
- [x] Aggiornare `src/client/games/fruitNinja/waveDirector.ts` (`buildFruitBag` pesato con `spawnWeight`)
- [x] Aggiungere test Fase 1 in `tests/core.test.ts` ed eseguire `pnpm typecheck`, `pnpm test` (105/105), `pnpm build:client`

### Fase 2 — I 3 Geodi Chiusi 3D su Blender (`luis@192.168.1.50`) ✅ COMPLETATA
- [x] Creare `scripts/blender/build_prism_geodes.py` per generare:
  - `geode_frenzy.glb` (`Shell_0..5`, `Vein`, `Core_Spires`, `Core_Starburst`, `Core_Cathedral`, `RockShardA/B`, `CrystalShardA/B` — 94 KB)
  - `geode_swarm.glb` (`Shell_0..5`, `Vein`, `InnerCrystals`, `RockShardA/B`, `CrystalShardA/B` — 63 KB)
  - `geode_relic.glb` (`Shell_0..5`, `Vein`, `InnerCrystals`, `RockShardA/B`, `CrystalShardA/B` — 69 KB)
- [x] Renderizzare preview Cycles `preview_3_geodes.png` (chiusi + spaccati con cristalli interni visibili) e validare visivamente
- [x] Copiare i 3 `.glb` in `public/models/`
- [x] Estendere `src/client/games/fruitNinja/types.ts` (`GeodeKind`, `FrenzyCoreVariant`, `RelicPowerKind`, `GEODE_FRENZY_THEMES`, `RELIC_POWER_SPECS`, `GeodeEntity`, `ShellPlateShard`)
- [x] Estendere `src/client/games/fruitNinja/renderer.ts` (`RenderScene` opzionali `geodes`, `shellPlates`, `accentLightColor`) e `src/client/games/fruitNinja/renderer3d.ts` (`LoadedGeodePack`, `GeodeNodeEntry`, caricamento, tinting dinamico e separazione placche/solo-cristalli)
- [x] Verificare `pnpm typecheck`, `pnpm test` (106/106), `pnpm build:client`

### Fase 3 — Logica Gameplay, Schermata Focus, HUD Buff & Audio ✅ COMPLETATA
- [x] Estendere `src/client/games/fruitNinja/types.ts` (`ActivePowerState`, `GeodeFocusSnapshot`) e `RenderScene` in `renderer.ts` (`focus`, `activePower`, `wideBladeActive`)
- [x] Implementare in `src/client/games/fruitNinja/engine.ts`:
  - Focus Mode (2.8s `geode_frenzy`, 2.5s `geode_swarm`, rimozione sicura frutti/bombe senza penalità, pausa timer Zen, cooldown multi-taglio 55ms, spaccatura 6 placche + fase reveal "solo cristalli interni" 0.78s)
  - Sciame di frutti bonus da `geode_swarm` (5..15 frutti con `isBonusFruit: true`)
  - Taglio singolo su `geode_relic` con tutti e 7 i poteri (`slow_mo`, `frenzy`, `double_points`, `reset_lives`, `time_bonus`, `wide_blade`, `combo_extend`)
- [x] Implementare in `src/client/games/fruitNinja/waveDirector.ts` `frenzyActive`, `pickRelicPower`, `createGeodeSpawnParams` (gravità `0.78×`, niente bombe insieme ai geodi)
- [x] Implementare in `src/client/games/fruitNinja/renderer.ts` vignetta Focus Mode, anello-timer, contatore tagli, chip HUD del potere attivo, aura ai bordi schermo e scia lama ampia
- [x] Aggiornare `src/client/games/fruitNinja/hud/livesRock.ts` per gestire `{ type: 'livesRestored', lives }` tramite `riseGem()`
- [x] Aggiungere suoni procedurali in `src/client/audio/soundEngine.ts` (`playGeodeSpawn`, `playGeodeFocusHit`, `playGeodeShatter`, `playPowerUp`)
- [x] Verificare `pnpm typecheck`, `pnpm test` (106/106), `pnpm build:client`

### Fase 4 — Verifica Completa & Test ✅ COMPLETATA (con nota QA browser)
- [x] Creare suite unitaria dedicata [tests/geodes.test.ts](file:///Users/luis/.gemini/antigravity/scratch/gyro/tests/geodes.test.ts) per Focus Mode (`geode_frenzy` con reveal "solo cristalli interni" e pausa timer Zen), Sciame `isBonusFruit` (`geode_swarm` senza perdita vite), taglio singolo e tutti i 7 poteri di `geode_relic`, `LivesRock` (`riseGem()` su `livesRestored`) e distribuzione `pickRelicPower`
- [x] Eseguire `pnpm typecheck`, `pnpm test` (**110/110** test passati), `pnpm build` (client + server)
- [ ] Verifica visiva automatica in browser: non eseguibile in autonomia perché Chrome non aveva il remote debugging attivo (`DevToolsActivePort` assente); da verificare manualmente in partita reale con modalità mouse (`M`) o iPhone.
