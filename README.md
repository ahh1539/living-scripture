# Living Scripture

An interactive, first-person WebGL2 Bible walkthrough rendered as a living Vincent van Gogh oil painting, built with Three.js, TypeScript, GLSL3, and procedural Web Audio.

**Live Demo:** [https://living-scripture.alex-tools.workers.dev](https://living-scripture.alex-tools.workers.dev)

## Features

- **Observatory Hub & Chapter 1 (*Moses & the Crossing of the Red Sea*, Exodus 14–15):** Walk from the midnight shore of *Yam Suph* through the real-time parting of the sea, across the dry seabed (*yabbashah*) flanked by towering translucent water walls, through the Morning Watch deliverance, to Miriam's sunrise timbrel song.
- **Living Oil-Painting Pipeline (`LivingOilPass` + `oilMaterials`):** 5-stage Structure-Tensor Anisotropic Kuwahara filter, directional impasto ridge relief, canvas weave, and broken-color Van Gogh surface shading across every cliff, robe, wave, tree, reef, and character.
- **100% Procedural Assets (~287 KB gzipped JS/CSS):** Zero external 3D models, texture downloads, or audio files—every sculpted character, volumetric Pillar of Cloud & Fire, Gerstner ocean wave, teeming ocean biosphere (720 schooling fish, rays, turtles, jellyfish, whales, kelp), and spatial Web Audio soundscape is generated in code.
- **Biblical Scholarship:** Grounded in Dr. Tim Mackie's Exodus 14–15 teachings (*Yam Suph* reeds, *ruach* east wind, *yabbashah* dry ground, dual-faced Pillar of Cloud & Fire, Morning Watch gaze, Miriam's *toph* timbrels).

## Controls

- **Walk:** `W A S D` or Arrow keys (`Shift` brisk walk)
- **Look:** Mouse (auto pointer-lock during walkthrough; cursor hidden until `Esc`)
- **Walk with Procession (hands-free):** `P` or `F`
- **Raise / Extinguish Oil Lamp:** `L` or `T`
- **Pause / Fullscreen / Jump to Any Act / Return to Hub:** `Esc`

## Local Development

```bash
npm install
npm run dev
```

## Build & Deploy (Cloudflare Workers Static Assets)

```bash
npm run build
npx wrangler deploy
```
