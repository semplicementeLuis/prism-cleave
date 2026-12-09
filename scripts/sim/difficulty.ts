/**
 * Usage: npx tsx scripts/sim/difficulty.ts [--runs 300]
 * Prints, for each virtual player, the run-length distribution, deaths per stage and cause, and fruits/s per stage.
 */
import { STAGES } from '../../src/client/games/fruitNinja/difficultyLadder.js';
import { BEGINNER, SKILLED, simulateRun, type RunResult } from './virtualPlayer.js';

const arg = process.argv.indexOf('--runs');
const runs = arg > 0 ? Number(process.argv[arg + 1]) || 300 : 300;

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
const mmss = (sec: number) => {
  const whole = Math.round(sec);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

console.log(`Simulazione Classica — ${runs} partite per profilo (geodi semplificati: Reliquia vite e Focus; altri poteri esclusi)\n`);
for (const profile of [BEGINNER, SKILLED]) {
  const rs: RunResult[] = Array.from({ length: runs }, (_, i) => simulateRun(profile, 1000 + i));
  const d = rs.map((r) => r.durationSec);
  console.log(`== ${profile.name} ==`);
  console.log(`durata: p15 ${mmss(pct(d, 0.15))} · mediana ${mmss(pct(d, 0.5))} · p85 ${mmss(pct(d, 0.85))}`);
  const bombs = rs.filter((r) => r.cause === 'bomb').length;
  console.log(`causa: bomba ${((bombs / runs) * 100).toFixed(0)}% · frutti persi ${(((runs - bombs) / runs) * 100).toFixed(0)}%`);
  console.log('tappa            morti   frutti/s');
  for (const s of STAGES) {
    const deaths = rs.filter((r) => r.stageReached === s.index).length;
    const rates = rs.filter((r) => r.fruitsPerSecByStage.length >= s.index).map((r) => r.fruitsPerSecByStage[s.index - 1]);
    const rate = rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : 0;
    console.log(
      `${String(s.index).padStart(2)} ${s.name.padEnd(14)} ${`${((deaths / runs) * 100).toFixed(0)}%`.padStart(5)}   ${rate.toFixed(2)}`,
    );
  }
  console.log('');
}
