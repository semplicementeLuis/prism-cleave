# Prism Cleave — Restyle "Geode alla deriva" (PC)

Data: 2026-12-07 · Stato: bozza da approvare · Riferimento visivo: `design-lab.html` (sezione in alto, prototipo vivo)

## 1. Intento

Il gioco è frutta fatta di cristallo. Il restyle trasforma l'intera esperienza su PC in **un unico mondo coerente**: un campo di frammenti di roccia che galleggiano nello spazio sopra una grande geode, da cui nascono i frutti-cristallo. Ogni elemento a schermo deve avere una ragione fisica per stare dove sta: niente pannelli appiccicati allo schermo, niente decorazioni senza motivo.

La schermata deve restare **leggera**: il protagonista è la frutta, il resto è pietra scura e silenziosa.

### Obiettivi
- Una linea stilistica unica e riconoscibile su tutte le schermate PC.
- Le 3 vite in alto al centro: gemme Prisma (rubino, smeraldo, zaffiro) incastonate in una roccia che galleggia. Quando perdi una vita, il castone resta vuoto.
- Coerenza fisica e luminosa: gli oggetti si muovono, si illuminano e reagiscono sempre secondo le stesse regole (§3).
- Nessun peggioramento della leggibilità, del gameplay o delle prestazioni.

### Non obiettivi
- Il controller sull'iPhone (`ControllerPage.tsx`, sezione CSS "CONTROLLER") non cambia.
- Nessun nuovo modello 3D: i `.glb` della frutta restano. Cambiano solo luci e materiali.
- Nessuna modifica a gameplay, punteggi, rete o protocollo.

### Anti-obiettivi (sarebbe un fallimento anche se "funziona")
- Schermata appesantita: troppa texture, troppo movimento, troppi elementi che competono con la frutta.
- Movimento che disturba la mira o sembra un'animazione in loop.
- Testo inciso elegante ma illeggibile a 1–2 m di distanza.
- Elementi con una logica diversa dal resto (una luce che arriva da un'altra parte, un pannello di vetro in mezzo alla pietra).

## 2. Vincoli

- **Architettura esistente, da mantenere:** tre livelli sovrapposti in `HostPage.tsx`:
  1. canvas di sfondo 2D (`renderer.ts → renderBackground`, dietro): cielo e carte del menu;
  2. canvas WebGL (`renderer3d.ts`, in mezzo): frutti 3D e schegge;
  3. canvas overlay 2D (`renderer.ts`, davanti): HUD, scia, mirino, testi.

  Sopra c'è il DOM React per la schermata QR, la classifica, le impostazioni e la barra in alto.
- **Prestazioni:** 60 fps con WebGL attivo; disegno 2D (sfondo + overlay) sotto ~3 ms per frame a 1440p. Nessun filtro SVG o `filter:` CSS ricalcolato a ogni frame.
- **Latenza del giroscopio intoccabile:** il movimento decorativo non deve mai spostare il mirino né le hitbox.
- **Distanza di gioco:** il giocatore sta a 1–2 m dallo schermo con l'iPhone in mano. Testo funzionale ≥ 14 px a 1080p; cifre del punteggio ≥ 40 px.
- **Accessibilità:** con `prefers-reduced-motion` il galleggiamento e la parallasse si annullano; le transizioni diventano dissolvenze brevi.
- `styles.css` contiene anche gli stili dell'iPhone: si tocca solo la parte HOST.

## 3. Le regole del mondo

1. **Un solo universo.** Ogni elemento è un oggetto fisico nello spazio del gioco. La UI è fatta di frammenti di roccia, gemme incastonate e luce.
2. **Tutto galleggia.** I frammenti derivano in assenza di gravità: 1.5–3 px di spostamento, ±0.3–0.9° di rotazione, cicli di 5–10 s con periodi diversi e non multipli tra loro. Non si sincronizzano mai.
3. **Profondità.** I frammenti dell'HUD sono vicini alla camera e con il mirino si spostano di 5–7 px. Lo sfondo è lontano e si sposta di 1–4 px. I frutti passano *dietro* le rocce dell'HUD (è già così grazie all'ordine dei livelli).
4. **Due luci, sempre le stesse.**
   - **Chiave:** una stella fredda `#dfe8ff` fuori campo, in alto a sinistra. Illumina i bordi superiori sinistri delle rocce, le faccette chiare delle gemme e i riflessi dei frutti 3D.
   - **Riempimento:** il bagliore viola `#7b5cff` della geode sotto lo schermo. Illumina il lato inferiore di ogni roccia.

   Nessun'altra sorgente, a parte la bomba (§4.4), che ha luce propria.
5. **Origine comune.** Frutti e gemme vengono dalla geode, che attira ciò che ne esce:
   - i frutti salgono e ricadono;
   - una gemma persa ci precipita dentro;
   - le gemme nuove risalgono da lì.

   I frammenti dell'HUD sono abbastanza lontani da restare sospesi.
6. **Causa ed effetto.** Ogni evento ha una conseguenza fisica visibile:
   - una gemma che salta fa rinculare la roccia (molla smorzata);
   - la luce di un frutto tagliato vola alla pietra dei punti e la spinge appena;
   - una gemma che si incastona dà un colpetto alla roccia verso l'alto.
7. **Incisioni e luce.** Il testo sulle rocce è inciso: cavità scura con il bordo inferiore destro illuminato. I testi importanti (punteggio, titoli) sono riempiti di luce cristallina `#fff → #e4d8ff → #9b7cff`. Il testo libero nello spazio (es. "+10", "COMBO") è fatto di luce: compare dove succede l'evento, poi va alla pietra dei punti o svanisce.
8. **Leggerezza.** Durante il gioco ci sono al massimo tre frammenti sull'HUD, piccoli e ai bordi. La pietra è scura e poco satura (`#1a171f` di base); il colore saturo appartiene solo a frutti, gemme e luce.
9. **Movimento rispettoso.** Vedi vincoli. Le impostazioni sono uno strumento: lì la regola 2 si sospende (§4.9).

## 4. Elementi, uno per uno

### 4.1 Sfondo (`renderBackground`)
- Base: un cielo profondo viola-ardesia (`#120e1d → #040308`), con nebulose viola tenui e un campo stellare pre-renderizzato, con parallasse lieve.
- Luce della stella chiave: un alone freddo che entra dall'angolo in alto a sinistra. La stella stessa non si vede.
- 6–8 frammenti di roccia lontani, scuri, che ruotano e derivano lentamente, illuminati dalle due luci (bordo freddo in alto a sinistra, bordo viola in basso).
- Pulviscolo che deriva in modo casuale, più denso vicino alla geode.
- **Il bordo della geode:** una fila di denti di cristallo in controluce lungo il bordo inferiore, con il bagliore viola dietro che "respira" piano (~9 s). Nelle fasi calme (menu, pausa, game over) il bagliore è più forte, durante il gioco è più tenue.
- Da eliminare: i fasci di luce verticali dall'alto (`drawLightShafts`), perché contraddicono la luce chiave. Il gradiente centrale "luminous void" lascia il posto alla base descritta sopra.

### 4.2 Luci 3D (`renderer3d.ts`)
- La luce chiave resta da alto-sinistra-fronte (la posizione attuale è già coerente), con colore portato a bianco freddo.
- La luce di contorno ciano diventa bianco-azzurra tenue, come riflesso della stella.
- La luce d'accento magenta diventa viola `#7b5cff` dal basso.
- La luce emisferica ha il colore del suolo viola scuro.
- I frutti restano gli stessi modelli.

### 4.3 HUD di gioco (overlay)
Tutti i frammenti vengono generati proceduralmente (§5) e disegnati come sprite trasformati.

- **Roccia delle vite** (in alto al centro, larghezza ~30% a 1280 px): una lastra di basalto dal bordo irregolare, con spessore visibile (fianco più scuro che sfuma nel viola in basso). Ha tre castoni scavati, ognuno foderato di microcristalli del colore della sua gemma. Le gemme hanno taglio esagonale e sono in ordine rubino, smeraldo, zaffiro; si perde da destra.
  - **Vita persa:** il castone emette un lampo del colore della gemma. La gemma salta verso la camera (cresce del ~25%), gira su se stessa, poi precipita verso la geode rimpicciolendo e svanendo (~1.5 s). La roccia rincula (spinta verso il basso più una torsione verso il lato del castone) e si riassesta con una molla smorzata. Resta il castone vuoto con la fodera di cristalli visibile.
  - **Ultima vita:** il bagliore della gemma rimasta pulsa come un battito (~1.1 s).
  - **Nuova partita:** le gemme risalgono dalla geode una alla volta (sfasate di ~0.14 s), entrano nel castone con un leggero rimbalzo e danno un colpetto alla roccia.
- **Pietra dei punti** (in alto a sinistra, più piccola): "PUNTI" inciso, il numero inciso e riempito di luce, "RECORD n" inciso piccolo. Quando arriva luce da un frutto tagliato, il numero si accende per ~0.6 s e la pietra riceve una spinta nella direzione di arrivo.
- **Sassolino della pausa** (in alto a destra): due barre incise e un piccolo "P" inciso. In modalità mouse è cliccabile; in ogni caso si usano il tasto P e il telefono.
- **Modalità Zen:** al posto delle gemme, la stessa roccia centrale porta il conto alla rovescia inciso e riempito di luce, che si affievolisce man mano che il tempo scorre. Negli ultimi 10 s le cifre pulsano.
- **Testi di luce** ("+10", combo): compaiono sul punto del taglio con la luce del colore del frutto, poi si dissolvono in particelle che volano alla pietra dei punti.
- **Barra in alto (DOM) durante il gioco:** nascosta. Telemetria e stato della connessione si trovano nelle impostazioni.

### 4.4 Bomba
È l'unico oggetto che **non** viene dalla geode: un meteorite di ferro scuro con crepe incandescenti arancio `#ff8a3d`, ottenuto cambiando il materiale (`renderer3d.ts`, oggi `outer/core/emissive`). La sua luce è calda e propria, quindi si riconosce subito. L'esplosione è arancio, non viola.

### 4.5 Scia della lama e mirino
- **Scia:** luce della stella riflessa, bianca fredda, sottile, con un bagliore azzurro. Dopo aver attraversato un frutto, il resto di quel gesto prende il colore del frutto.
- **Mirino:** una piccola croce di cristallo in bianco freddo; le sue proporzioni attuali vanno bene.

### 4.6 Menu principale
- **Titolo "PRISM CLEAVE":** inciso su una lastra larga e sottile che galleggia in alto, con le lettere riempite di luce cristallina. Il bagliore che oggi attraversa le lettere diventa un riflesso della stella: parte quando la lastra, oscillando, raggiunge il massimo dell'inclinazione verso sinistra, così il riflesso ha una causa.
- **Carte delle modalità** (Classica, Zen 60s, Sensor Lab): mezze geodi che galleggiano. Fuori basalto, dentro una cavità foderata di cristalli, con un bagliore del colore della modalità. Il frutto 3D riposa nella cavità (lo sfondo è già disegnato dietro il 3D). Nome e sottotitolo sono incisi sul bordo inferiore. Al passaggio del mirino la geode si avvicina di poco (scala +3%) e la cavità si illumina.
- **Taglio di una carta:** la geode si spacca in due metà lungo la direzione del taglio; le metà derivano via ruotando e svaniscono in ~0.6 s, mentre il frutto esplode come oggi.
- **Suggerimento "Taglia un cristallo per iniziare":** testo di luce sopra il bordo della geode, senza riquadro, con una dissolvenza lenta.
- **Pulsante della classifica** (in basso a destra, DOM): un piccolo frammento con un topazio incastonato e "CLASSIFICA" inciso. Galleggia come gli altri.
- **Pulsante impostazioni:** un sassolino con un'icona incisa, in alto a destra, visibile solo nel menu.
- **Stato della connessione** (Mouse / iPhone connesso): piccola incisione sul sassolino in alto a sinistra, solo nel menu.

### 4.7 Pausa
Il tempo si ferma:
- frutti, schegge e testi di luce restano immobili;
- il mondo si scurisce leggermente e perde un po' di saturazione;
- i frammenti dell'HUD continuano a galleggiare, perché non fanno parte del tempo di gioco.

Le due carte "RIPRENDI" e "MENU" sono mezze geodi che salgono dalla geode e si fermano al centro.

### 4.8 Game over (Classica)
1. Quando l'ultima gemma cade, la roccia delle vite, ormai vuota, si inclina e scivola lentamente verso la geode (~1.5 s).
2. Le carte "RIGIOCA" e "MENU" salgono dalla geode.
3. Dalla destra sale la **lastra della classifica** (oggi il dock DOM): basalto con spessore e bordo irregolare, che si assesta con un piccolo rimbalzo e poi galleggia.
   - Le righe sono incise. Le prime tre hanno una gemma incastonata: topazio, diamante e bronzo, come oggi.
   - Il campo del nome è una scanalatura incisa: il testo digitato appare riempito di luce.
4. Con "Rigioca", la roccia delle vite risale e le gemme si incastonano (§4.3).

In Zen la roccia del timer scivola via allo stesso modo.

### 4.9 Pannelli DOM
- **Classifica globale (modale):** una lastra grande di basalto levigato che sale da sotto e si ferma davanti alla camera, con lo sfondo scurito dietro. Le righe sono come nel dock.
- **Impostazioni (`lab-drawer`):** pietra liscia e scura, con un filetto chiaro sottile e **senza galleggiamento**, per leggere comodamente cursori e numeri. Entra scivolando da destra.
  - Cursori: scanalature con una piccola gemma come pomello.
  - Interruttori: castoni che si accendono.
  - Le statistiche restano monospaziate per leggibilità.
- **Schermata QR iniziale:**
  - Il QR è stampato su una lastra di quarzo chiaro levigato, incastonata in una roccia che galleggia, così è sempre scansionabile (moduli scuri su piano chiaro).
  - Sopra c'è il titolo inciso come nel menu.
  - "Gioca con il mouse" è un sassolino-pulsante.
  - Sullo sfondo c'è lo stesso cielo con la geode.
- **Barra in alto nel menu:** sostituita dai sassolini descritti in §4.6.

### 4.10 Sensor Lab
- La griglia diventa una trama tenue di luce stellare.
- I bersagli diventano gemme sospese: il rombo bianco è il filtro e il rombo rosa è il sensore grezzo, con la stessa semantica di oggi.
- È uno strumento, quindi niente galleggiamento dei bersagli.

### 4.11 Tipografia
- Titoli e numeri: **Cinzel**. Testo e etichette: **Manrope**. Entrambi vanno caricati in `index.html`: oggi il canvas li usa ma non li carica, e ricade su Georgia.
- Outfit e Space Grotesk restano caricati solo perché li usa l'iPhone.

## 5. Approcci considerati

**Stile** (scelto in `design-lab.html`):
- **A · Geode** ✅ scelto, con le gemme Prisma e la vita persa come castone vuoto.
- B · Meteorite (scartato: troppo sci-fi).
- C · Ossidiana (scartato: perde il lato minerale grezzo).

**Come costruire le rocce** (mia scelta; puoi cambiarla):
1. **Sprite procedurali in cache** ✅: ogni frammento (forma irregolare, spessore, texture, luci, castoni, incisioni) viene disegnato una volta su un canvas fuori schermo (alla risoluzione del dispositivo, rigenerato al resize). A ogni frame si fa solo `drawImage` con la trasformazione del galleggiamento. Le parti vive (gemme, numero dei punti, bagliori) si disegnano sopra. È economico, resta dentro l'architettura canvas attuale e segue lo stesso schema già usato per il titolo.
2. Disegno vettoriale completo a ogni frame: più semplice da modificare, ma costoso con texture e decine di cristalli.
3. Overlay SVG/DOM come nel prototipo: comodo, ma sposta l'HUD fuori dal canvas, duplica la logica di scala e rischia scatti sopra il WebGL.

**Un'unica fonte per la pietra:** un modulo `ui/stone.ts` genera la texture del basalto (rumore deterministico) e le forme irregolari. Lo usano sia il canvas sia il DOM: la texture viene esportata come `dataURL` in una variabile CSS (`--stone-tex`), così classifica, impostazioni e QR hanno esattamente la stessa pietra.

**Galleggiamento condiviso:** un modulo `ui/float.ts` contiene il modello di §3: somma di sinusoidi, molla per gli impulsi, parallasse dal mirino e azzeramento con reduced motion.
- Il canvas lo usa direttamente.
- Per il DOM, il motore scrive a ogni frame `--par-x` e `--par-y` sulla radice dell'host. I pannelli DOM usano un'animazione CSS di galleggiamento più la parallasse da quelle variabili.

## 6. Ordine di lavoro (ogni fase verificabile da sola)

1. **Fondamenta:** font, token colore, `stone.ts`, `float.ts` e luci 3D.
2. **Sfondo:** cielo, stella fuori campo, rocce lontane, pulviscolo, bordo della geode.
3. **HUD:** roccia delle vite (con espulsione, rinculo, incastonatura e battito), pietra dei punti con luce in arrivo, sassolino della pausa, timer Zen, testi di luce.
4. **Flussi di gioco:** titolo del menu, carte geode con la spaccatura, pausa con il tempo fermo, sequenza di game over.
5. **Pannelli DOM:** dock e modale della classifica, schermata QR, impostazioni, pulsante della classifica, suggerimento.
6. **Rifiniture:** bomba-meteorite, scia della lama, Sensor Lab.

Dopo ogni fase:
- `pnpm typecheck` e `pnpm test` devono passare;
- controllo visivo in modalità mouse (`M`) a 1280×720 e 1920×1080;
- controllo con reduced motion attivo.

## 7. Note per chi costruisce (dalla rilettura)
- **Pausa con il tempo fermo:** oggi `engine.ts` mette da parte i frutti in gioco (`savedPlayingEntities`) e li toglie dalla scena. Per mostrarli immobili bisogna esporli nella `RenderScene` come lista in sola lettura (`frozenEntities`) e farli disegnare a 2D e 3D senza aggiornarli. Non cambia la logica di gioco: hitbox e collisioni restano disattivate in pausa.
- **Tremolio della camera** (`shakeX/shakeY`, bomba): muove anche i frammenti dell'HUD, perché fanno parte del mondo. Oggi l'overlay HUD non trema: va aggiunto. Ampiezza dimezzata per l'HUD, perché è più vicino alla camera ed è un sistema più stabile.
- **Clic sul sassolino della pausa in modalità mouse:** vale solo se il puntatore si muove meno di 6 px tra pressione e rilascio, così un taglio che passa sopra il sassolino non mette in pausa.
- **Spazio a destra nel game over:** la lastra della classifica occupa la stessa area del dock attuale; il calcolo `dockReserve` in `engine.ts` resta valido.
- **Schermi stretti (< 900 px):** i frammenti scalano con l'`uiScale` esistente. Sotto i 900 px la lastra della classifica diventa una modale centrata, come oggi.
- **Hitbox e mirino** non leggono mai le trasformazioni del galleggiamento: le hitbox delle carte geode restano quelle dell'entità, perché il galleggiamento decorativo è al massimo di 3 px.

## 8. Lasciato a chi costruisce
- Le forme esatte e i seed delle rocce, entro le proporzioni del prototipo.
- La taratura fine di ampiezze, periodi, molle e durate, entro i limiti di §3.
- I dettagli della texture del basalto, purché resti scura, opaca e poco satura.

## 9. Decisioni prese da me (da confermare leggendo)
- Le rocce sono sprite procedurali in cache sul canvas, con una sola fonte per la pietra condivisa con il DOM (§5).
- La barra in alto sparisce durante il gioco; telemetria e connessione vanno nelle impostazioni.
- Le impostazioni non galleggiano.
- Game over: la roccia delle vite vuota scivola nella geode e risale con "Rigioca".
- Zen: il timer è inciso sulla stessa roccia centrale.
- Il podio della classifica tiene topazio, diamante e bronzo; Prisma è riservato alle vite.
- La bomba diventa un meteorite con luce arancio propria.
- Pausa: il tempo di gioco si ferma, l'HUD continua a galleggiare.
- I fasci di luce dall'alto vengono eliminati.
