# Classica — Scala di difficoltà a tappe (design)

Data: 2026-12-09 · Stato: bozza da approvare

## 1. Intento

Il giocatore usa il telefono come spada: è meno preciso e più lento del mouse.
La modalità Classica deve:

- **partire morbida ma breve**: chi riprova non deve annoiarsi per minuti;
- **crescere a gradini leggibili**: ogni gradino porta una sola novità percepibile;
- **restare sfidante sempre**: niente plateau lunghi;
- **far venire voglia di riprovare subito**: chi perde deve capire *dove* è arrivato e *cosa* lo ha battuto.

Obiettivo misurabile (deciso dall'utente):

| Giocatore | Durata mediana di una partita |
|---|---|
| Principiante col telefono | ~2:00 (cade sul **Muro 1**, 1:50–2:20) |
| Giocatore bravo | ~5:00 (cade sul **Muro 2**, 4:35–5:10) |
| Oltre | escalation infinita, nessuno sopravvive per sempre |

## 2. Situazione attuale (misurata)

Simulazione di 200 partite Classiche (`WaveDirector`, 1280×720):

| Intervallo | Frutti/s | Bombe/s | Frutti/ondata |
|---|---|---|---|
| 0:00–0:30 | 2,1 | 0,28 | 3,5 |
| 1:00–1:30 | 2,7 | 0,44 | 4,3 |
| 2:00–6:00 | 2,7–3,0 | 0,55–0,6 | ~4,3 |

Problemi:
1. Dopo ~90 s la difficoltà è **piatta**: l'intensità sale ma le soglie di conteggio fisse e il soft cap di 11 entità la annullano.
2. Inizio già denso per un telefono (3,5 frutti/ondata, bombe da 7,5 s).
3. Gravità, velocità, altezza degli apici e angoli **non cambiano mai**. Gli angoli laterali compaiono solo in due formazioni, casuali fin dall'inizio.
4. Le bombe (= game over istantaneo) raddoppiano mentre la frutta resta ferma: la difficoltà tardiva diventa "evita le bombe" invece di "taglia di più".
5. I geodi seguono solo l'orologio (18 s, poi ogni 24–31 s, tipo casuale) e ignorano lo stato della partita.

## 3. Obiettivi, non-obiettivi, anti-obiettivi

**Obiettivi**
- Tabella di tappe deterministica (dipende solo dal tempo di gioco, uguale per tutti).
- Più assi di difficoltà indipendenti: densità, angoli, velocità, dispersione degli apici, bombe, sovrapposizione delle ondate.
- Ritmo tensione → picco → respiro dentro ogni tappa.
- Regista dei geodi che guarda lo stato della partita.
- Simulatore con due giocatori virtuali per tarare la tabella verso le durate obiettivo.
- Game over che mostra la tappa raggiunta e il record di tappa.

**Non-obiettivi**
- La modalità Zen resta com'è (si può adattare dopo con lo stesso sistema).
- Nessuna difficoltà adattiva sulle ondate.
- Niente nuovi modelli 3D, frutti o poteri.

**Anti-obiettivi** (il lavoro fallisce se succede anche solo uno di questi)
- Morti percepite come ingiuste: frutta irraggiungibile, bombe sovrapposte al percorso naturale della frutta, frutta che esce dai bordi senza essere tagliabile.
- Un tratto di oltre 40 s senza novità o aumento percepibile.
- Primi 20 s noiosi per chi riprova.
- Una tappa che introduce due novità insieme.

## 4. Approcci considerati

| Approccio | Pro | Contro | Esito |
|---|---|---|---|
| A. Ritoccare la curva "montagne russe" | Modifica piccola | Un solo numero (intensità) muove tutto insieme; muri e respiri difficili da posizionare | Scartato |
| **B. Scala a tappe + regista geodi a stato** | Deterministico e giusto per la classifica, ogni novità leggibile, "arrivare alla tappa 7" diventa un obiettivo | Più lavoro, serve un simulatore per tarare | **Scelto dall'utente** |
| C. Difficoltà adattiva | Tiene ognuno in flow | Classifica ingiusta, i progressi sembrano regalati | Scartato; se ne prende solo l'idea per i geodi |

## 5. Design

### 5.1 Assi di difficoltà (per tappa)

Ogni tappa definisce questi parametri, interpolati linearmente dentro la tappa dal valore di ingresso al valore di uscita:

| Asse | Significato | Effetto sul telefono |
|---|---|---|
| `fruitRate` | frutti al secondo medi (esclusi i bonus) | carico di lavoro |
| `waveSize` | min–max frutti per ondata | quante decisioni insieme |
| `overlap` | quota (0–1) di ondate lanciate prima che la precedente sia scesa sotto il 75% dello schermo | attenzione divisa |
| `speed` (k) | moltiplicatore di velocità del volo: gravità × k², velocità di lancio × k, quindi il tempo di volo diventa 1/k | tempo di reazione |
| `apexSpread` | intervallo di altezze degli apici (es. 0,20–0,30 H → 0,14–0,46 H) | ampiezza del gesto verticale |
| `origins` | insieme delle origini abilitate (vedi 5.2) | direzione del gesto |
| `bombShare` | quota bombe sul totale degli oggetti | rischio |
| `bombClearance` | moltiplicatore della distanza minima bomba-frutta (1,0 = sicura come oggi) | precisione |
| `maxOnScreen` | sostituisce il soft cap fisso di 11 | densità massima |

### 5.2 Origini e angoli

Le origini vengono sbloccate in ordine, una per tappa:

1. **Basso centro**: x0 nel 30–70% della larghezza, lancio quasi verticale (le formazioni attuali `fan_arc` e `apex_cluster`).
2. **Basso largo**: x0 nel 12–88%, colonne e cascate (`twin_pillars`, `cascade_stream`).
3. **Lati**: entrata da sinistra/destra al 60–80% dell'altezza (`side_volley`).
4. **Diagonali dagli angoli in basso**: x0 oltre il bordo, y0 sotto il fondo, traiettorie che attraversano tutto lo schermo (nuova formazione `corner_diagonal`).
5. **Incrocio**: traiettorie da lati opposti che si incrociano (`cross_scissor`).
6. **Caduta dall'alto**: entrata dal bordo superiore con piccola spinta verso l'interno; per un telefono è il gesto più difficile, quindi arriva solo nelle tappe avanzate (nuova formazione `top_drop`).

Regola di introduzione: la prima ondata di una tappa che sblocca un'origine è un'**ondata vetrina**: 2–3 frutti, solo la nuova origine, nessuna bomba, velocità della tappa precedente. Le ondate successive mescolano la nuova origine con quelle già note, con un peso più alto per la nuova nel resto della tappa.

### 5.3 Tabella delle tappe (valori di partenza, da tarare col simulatore)

| # | Nome | Inizio | Novità | fruitRate | waveSize | speed | bombShare | overlap | maxOnScreen |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Risveglio | 0:00 | basso centro | 1,0→1,3 | 1–2 | 0,92 | 0 | 0 | 5 |
| 2 | Ampiezza | 0:22 | basso largo; prima bomba isolata (~0:35) | 1,4→1,7 | 2–3 | 0,95 | 0→8% | 0 | 6 |
| 3 | Fianchi | 0:48 | lati | 1,8→2,1 | 2–4 | 0,98 | 10% | 0,1 | 7 |
| 4 | Diagonali | 1:18 | diagonali dagli angoli | 2,2→2,5 | 3–4 | 1,00 | 12% | 0,2 | 8 |
| 5 | **Muro 1** | 1:50 | ondate sovrapposte + `bomb_split` | 2,7→3,2 (picchi 3,6) | 3–5 | 1,04 | 16% | 0,45 | 10 |
| 6 | Accelerazione | 2:22 | velocità + apici bassi radenti | 3,0→3,2 | 3–5 | 1,10 | 16% | 0,35 | 10 |
| 7 | Incrocio | 2:55 | incroci; tutte le origini nella stessa ondata | 3,2→3,5 | 4–6 | 1,13 | 18% | 0,4 | 11 |
| 8 | Pressione | 3:28 | più oggetti contemporanei | 3,5→3,8 | 4–6 | 1,15 | 18% | 0,55 | 12 |
| 9 | Precisione | 4:02 | caduta dall'alto; bombe infilate tra i frutti (`bombClearance` 0,8) | 3,6→3,9 | 4–6 | 1,17 | 20% | 0,5 | 12 |
| 10 | **Muro 2** | 4:35 | tutto insieme, picchi massimi | 4,0→4,5 (picchi 5) | 5–7 | 1,22 | 20% | 0,65 | 14 |
| ∞ | Abisso | 5:10 | ogni 30 s: fruitRate +4%, speed +1,5% | tetto: 5,5 / 1,35 | 5–8 | ≤1,35 | 22% | 0,7 | 16 |

Note:
- Le tappe 1–2 durano poco di proposito: chi riprova è già in azione dopo ~20 s.
- Dopo ogni Muro c'è un respiro garantito di 4–6 s (ricompensa per averlo superato) prima della tappa successiva.
- La tappa 6 è più facile del picco del Muro 1 in densità ma più veloce: cambia il *tipo* di sfida invece di aggiungere solo carico.

### 5.4 Ritmo dentro la tappa

Ogni tappa è un arco: **costruzione (~55%) → picco (~25%) → respiro (~20%)**, con la vetrina all'inizio della costruzione. `fruitRate` è la media della tappa: il picco arriva a circa +25%, il respiro a circa −45%.
Nel respiro: niente bombe, solo origini già note, `waveSize` minimo.
Il `PacingPhase` esistente (`breather`/`build`/`peak`) viene ricavato da questa posizione nell'arco, così HUD e suono continuano a funzionare.

Le ondate esistenti (formazioni, iniezione sicura delle bombe, risolutore balistico) restano i mattoni. La tabella decide quali formazioni sono permesse, quanti frutti, con quali parametri di velocità e apice, e l'intervallo tra un'ondata e l'altra, derivato da `fruitRate` e `overlap` invece delle costanti attuali.

### 5.5 Regista dei geodi (sostituisce il timer fisso)

Regole rigide:
- Nessun geode prima di 0:30. Il primo è sempre un **Sciame** (ricompensa, nessun rischio).
- Un geode parte solo nella fase di respiro o nei primi 3 s della costruzione; mai nel picco, mai con bombe in volo (come oggi), mai durante un potere attivo (come oggi).
- Distanza minima tra due geodi: 20 s. Obiettivo: circa uno per tappa.
- Mai lo stesso tipo due volte di fila (come oggi).

Scelta del tipo, pesata sullo stato della partita (l'unica parte "adattiva"):

| Stato | Effetto |
|---|---|
| vite = 1 | peso Reliquia ×2,5; dentro la Reliquia `reset_lives` resta il più probabile (come oggi) |
| picco appena superato senza perdere vite | peso Furia ×2 (ricompensa di punteggio) |
| combo ≥ 4 negli ultimi 10 s | peso Sciame ×1,5 |
| tappa ≥ 6 | nella Reliquia, peso ×1,5 per `slow_mo` e `wide_blade` (aiuto "guadagnato" contro la velocità) |

Tetto: **`reset_lives` al massimo una volta per partita** in Classica. Senza questo tetto un giocatore bravo potrebbe superare il Muro 2 all'infinito e l'obiettivo dei ~5 minuti salterebbe.

### 5.6 Gancio per riprovare

- Una piccola scritta di tappa ("Tappa 4 · Diagonali") appare per ~1,2 s all'inizio di ogni tappa, senza coprire il centro dello schermo.
- Al game over: tappa raggiunta, record personale di tappa (salvato in `localStorage` accanto a `bestClassic`) e la causa della morte ("Bomba" oppure "3 frutti persi").
- Il resto della schermata di game over non cambia.

### 5.7 Simulatore e taratura

Script (es. `scripts/sim/difficulty.ts`) che gioca molte partite usando il `WaveDirector` reale e la stessa fisica di volo.
Modello di giocatore virtuale:
- vede ogni frutto con un ritardo di reazione R;
- serve i frutti in ordine di scadenza (quello che esce prima dalla zona tagliabile va servito prima);
- ogni taglio costa un tempo base B più distanza / velocità della lama V; frutti vicini nello spazio e nel tempo si tagliano nello stesso gesto;
- ogni frutto ha una probabilità di errore p che cresce con la velocità k;
- la probabilità di toccare una bomba cresce quando una bomba passa vicina (in spazio e tempo) a un frutto che sta tagliando.

Due profili:

| Profilo | R | B | V | p |
|---|---|---|---|---|
| Principiante | 0,40 s | 0,35 s | 1,2 larghezze/s | 4% |
| Bravo | 0,22 s | 0,18 s | 2,4 larghezze/s | 1% |

Prima i profili si calibrano sulla curva attuale. Per avere dati reali, l'engine salva in `localStorage` un piccolo registro di partita (durata, tappa, causa di morte, frutti persi per tappa) che si può esportare dalla console. Con qualche partita vera col telefono si confrontano i profili virtuali con la realtà. Poi si regola la tabella finché:
- **principiante**: mediana 1:50–2:20, con meno del 15% delle partite oltre 3:00;
- **bravo**: mediana 4:30–5:15, con meno del 10% delle partite oltre 7:00;
- nessuna tappa (tranne i Muri) produce più del 25% delle morti di un profilo.

Il simulatore stampa per ogni tappa: frutti/s effettivi, morti per causa e distribuzione della durata.

## 6. Vincoli

- Tutto proporzionale a larghezza e altezza (già così nel codice); valido su 1280×720 e 640×480 (i test lo verificano).
- Le traiettorie restano dentro i limiti sicuri già testati (apexX 8–92% W, apexY 12–48% H). Per `top_drop` e `corner_diagonal` vale lo stesso vincolo sulla parte tagliabile del volo.
- Le bombe restano evitabili: con `bombClearance` < 1 la distanza minima scende, ma deve sempre esistere un gesto che taglia tutti i frutti senza toccare bombe.
- La Focus Mode dei geodi mette in pausa l'orologio delle tappe (oggi `elapsedPlaySec` non avanza in Focus: resta così).
- Le ondate Frenesia (potere `frenzy`) restano senza bombe.

## 7. Calls fatte da Claude (da verificare)

- Valori numerici della tabella: punto di partenza, li decide il simulatore.
- Ordine degli sblocchi (lati prima delle diagonali, caduta dall'alto per ultima).
- `reset_lives` limitato a una volta per partita.
- Primo geode sempre Sciame a 0:30.
- Scritta di tappa e tappa/causa nel game over: aggiunte come gancio per riprovare.
- Il soft cap fisso di 11 diventa `maxOnScreen` per tappa.
- Zen fuori ambito.

## 8. Lasciato a chi costruisce

- Struttura del codice: tabella dati + funzione `stageAt(t)` dentro o accanto a `waveDirector.ts`.
- Come mappare `speed` k sulla fisica: gravità per entità oppure gravità globale per ondata. Oggi l'engine usa `height * 1.12` per tutte le entità, quindi serve un campo per entità (es. `gravityScale`).
- Aggiornare il test della curva "montagne russe" in `tests/core.test.ts` alle nuove garanzie: frutti/s crescenti tra le tappe, respiro presente in ogni tappa, nessuna bomba prima della tappa 2, vincoli di sicurezza bomba-frutta, nessun plateau oltre 40 s.
- Stile e posizione della scritta di tappa, coerenti con l'HUD in pietra esistente.

## 9. Risultati della taratura (2026-12-09, dopo la revisione finale)

**Profili virtuali**, tarati sulla curva precedente (commit 8499f43): il principiante lì dura ~1:08, il bravo ~7:55 ("5 minuti facili").

| Profilo | reazione | costo gesto | lama | errore | bombe | colpisce un geode |
|---|---|---|---|---|---|---|
| Principiante | 0,35 s | 0,28 s | 1,5 larghezze/s | 3% | 0,06 | 60% |
| Bravo | 0,22 s | 0,18 s | 2,4 larghezze/s | 1% | 0,01 | 90% |

Come funziona il giocatore virtuale:
- il gesto taglia tutto lungo il percorso della lama;
- reagisce a un frutto solo quando è davvero visibile sullo schermo;
- i geodi li decide il regista reale. Una Reliquia "vite" colpita ripristina le vite; una Furia o uno Sciame colpiti puliscono lo schermo, come la Focus Mode. Gli altri poteri non sono simulati.

**Valori cambiati rispetto alla tabella 5.3**
- Tappa 3: bombe 8%.
- Tappa 4: bombe 10%.
- Muro 1: fruitRate 2,9→3,4, waveSize 3–6, bombe 14%, ondate doppie 0,55, maxOnScreen 12.
- Tappa 6: speed 1,04→1,12 (progressiva), apici 0,17–0,40, bombe 14%.
- Tappa 9: bombClearance 0,85.
- La caduta dall'alto lancia al massimo 3 frutti, distanziati di 0,35 s, ed è meno frequente.

**Esito** (`npx tsx scripts/sim/difficulty.ts --runs 300`)

| | p15 | mediana | p85 | morti per bomba |
|---|---|---|---|---|
| Principiante | 1:24 | 2:06 | 2:39 | 31% |
| Bravo | 2:38 | 5:00 | 6:02 | 35% |

**Morti per tappa**
- Principiante: Muro 1 48%, Accelerazione 22%, le altre ≤ 12%.
- Bravo: Abisso 44%, Muro 2 24%, le altre ≤ 6%.

Prossimo passo: confrontare con partite vere col telefono, esportando il registro con `JSON.parse(localStorage.getItem('prism_cleave_classic_run_log'))`.
