# PRISM CLEAVE — Crystal Motion Arcade (iPhone → PC)

Applicazione web che trasforma l’iPhone in un controller di movimento (giroscopio + accelerometro) via browser per giocare a **PRISM CLEAVE** sul PC in grafica cristallina 3D a bassa latenza.

## Accesso rapido (zero avvisi certificati!)
- Apri sul PC **`http://192.168.1.50:8443`** → verrai reindirizzato automaticamente all’URL **HTTPS ufficiale** Cloudflare Tunnel (lucchetto verde, nessun avviso SSL né su PC né su iPhone).
- Inquadra il **QR Code** con l’iPhone sulla stessa Wi-Fi e tocca **Inizia** → **Consenti**.
- Il traffico dei sensori si aggiorna automaticamente a **WebRTC DataChannel P2P in LAN** (bassa latenza diretta tra iPhone e PC sulla tua Wi-Fi), con fallback trasparente a WebSocket binario.

## Scorciatoie sul PC
- **`P`** — mette in pausa / riprende la partita
- **`S` / `D`** — apre/chiude il pannello **Impostazioni** (audio, ricentratura, connessione, taratura `1€ Filter`)
- **`C` / `Spazio`** — ricentra il mirino
- **`M`** — attiva/disattiva modalità test con Mouse
- **`Esc`** — chiude pannelli aperti o mette/toglie Pausa durante la partita

## Comandi
```bash
pnpm typecheck      # Controllo TypeScript client + server
pnpm test           # Unit test protocollo, quaternioni, 1€ Filter, collisioni, WaveDirector, ControllerPipeline
pnpm build          # Build produzione (dist/client + dist/server)
./scripts/deploy.sh # Sincronizza, compila e riavvia su luis@192.168.1.50
```
