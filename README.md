# Prism Cleave

Turn your phone into a wireless motion-tracked crystal blade and slice 3D crystal fruits, geodes, and relics right on your desktop screen.

![Prism Cleave](public/og-card.jpg)

## Overview

**Prism Cleave** is a personal motion-arcade experiment built to bring responsive, low-latency phone aiming to the browser without installing a native app.

- **Phone Controller (`/controller`)**: Reads the phone's `DeviceOrientation` and `DeviceMotion` sensors, packs them into a compact 46-byte binary packet, and streams them to the desktop over an unordered P2P **WebRTC DataChannel** (with automatic binary **WebSocket** fallback).
- **Desktop Host (`/`)**: Projects quaternion orientation onto screen coordinates through a `1€ Filter` + velocity extrapolation pipeline (`ControllerPipeline`) and renders a hybrid **Three.js** + 2D Canvas crystal arcade arena.

## Key Features

- **Low-Latency Motion Pipeline**: Quaternion laser-ray calibration, aspect-compensated screen projection, `1€ Filter` jitter damping, velocity extrapolation between sensor packets, and swept segment-circle cut detection.
- **3D Crystal Fruits & Geodes**: 12 playable crystal fruits plus bombs (custom `.glb` models generated via Blender scripts), and 3 closed geode types:
  - **Fury Geode** (`geode_frenzy`): Multi-hit Focus Mode that chips basalt shell plates and erupts for bonus points.
  - **Swarm Geode** (`geode_swarm`): Rapid-hit geode that launches staggered bonus fruit volleys from the edges.
  - **Relic Geode** (`geode_relic`): Single-slice power-up crystal granting 1 of 7 abilities (`Chrono-Stasis` slow-mo, `Frenzy`, `2× Points`, `Wide Blade`, `Crystal Chain`, `Prism Rebirth` life restore, or `+8s Time`).
- **Game Modes**:
  - **Classic**: 3 lives, bomb avoidance, stage-based difficulty ladder, and persistent local/server leaderboard.
  - **Zen 60s**: 60-second bomb-free crystal flow.
  - **Sensor Lab**: Target accuracy & calibration sandbox.
  - **Mouse Mode (`M`)**: Built-in desktop pointer mode so you can play or test everything without pairing a phone.
- **Procedural Web Audio & Dynamic Haptics**:
  - Zero external audio files — all slashes, crystal chimes, geode fractures, bombs, and power-ups are synthesized in real time via the Web Audio API (`SoundEngine`).
  - Dynamic vibration waveforms (`HapticsEngine`) scaled by fruit weight, cut centrality, swing speed, combos, and active powers on Android (`navigator.vibrate`), with an iOS Safari touch-switch fallback and a `window.webkit.messageHandlers.haptics` bridge hook for native wrappers.

## Getting Started

### Prerequisites

- **Node.js** 22+
- **pnpm**

### Install

```bash
pnpm install
```

### Development

Run the WebSocket/HTTP server and the Vite client dev server in two terminals:

```bash
pnpm dev:server
pnpm dev:client
```

### Production Build & Run

```bash
pnpm build
pnpm start
```

> **Note on mobile motion sensors:** Modern mobile browsers (especially iOS Safari) only expose `DeviceOrientationEvent` / `DeviceMotionEvent` on **HTTPS** origins. When running locally over plain `http://localhost:8443`, you can immediately test the full game on desktop using **Mouse Mode (`M`)**, or expose the local server over HTTPS (for example via Cloudflare Tunnel or local TLS) to pair a phone via the QR code.

## Desktop Shortcuts

| Key | Action |
| --- | --- |
| `M` | Toggle Mouse Mode (play without a phone) |
| `P` | Pause / Resume |
| `C` / `Space` | Recenter pointer |
| `A` | Mute / Unmute audio |
| `S` / `D` | Open / Close Settings |
| `L` | Toggle Leaderboard (in Menu) |
| `Esc` | Close panels or Pause / Resume |

## Project Structure

```text
src/
  client/
    audio/            # Procedural Web Audio synthesizer (SoundEngine)
    games/fruitNinja/ # Engine, WaveDirector, GeodeDirector, DifficultyLadder, 2D/3D renderers, HUD
    input/            # ControllerPipeline (1€ filter + quaternion math) & HapticsEngine
    net/              # WebRTC DataChannel + WebSocket transports & leaderboard API
    pages/            # Desktop HostPage and mobile ControllerPage
    ui/               # Carved-stone UI components, models, and recenter coach
    world/            # Procedural sky, rock shapes, float physics, sprite cache
  server/             # HTTP static server, WebSocket signaling/relay, JSON leaderboard store
  shared/             # Binary protocol, quaternion math, 1€ filter, leaderboard types
scripts/
  blender/            # Python scripts used to generate the crystal fruit & geode GLBs
  sim/                # Headless difficulty simulation & virtual player
tests/                # Node test runner suite (protocol, physics, engine, haptics, layout, ladder)
```

## Verification

```bash
pnpm typecheck   # TypeScript check for client, shared, and server
pnpm test        # Run full test suite (node:test via tsx)
pnpm build       # Build client (Vite) and server (tsc)
```

## Tech Stack

- **Frontend**: React 19, TypeScript, Three.js, HTML5 Canvas, Web Audio API
- **Realtime Transport**: WebRTC DataChannel (UDP-like P2P) + `ws` binary WebSocket relay
- **Backend**: Node.js HTTP & WebSocket server
- **Build & Test**: Vite, `tsx`, `node --test`
