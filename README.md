# Jay Patil — Interactive 3D Portfolio

An *Interstellar*-inspired, scroll-driven 3D portfolio built with React Three Fiber and custom GLSL shaders.

**Live Site:** [https://your-vercel-url.vercel.app](https://your-vercel-url.vercel.app)

![Portfolio Preview](./public/preview.png)

## Overview

The portfolio is structured as a continuous deep-space camera journey through six interactive stops, bookended by an interactive supernova ignition intro (`HOLD TO IGNITE`) and a black-hole gravitational slingshot finale (`Act 05 / Departure`).

### Journey Stops
- **01 / About** — Engineer profile and orbital transit scene.
- **02 / Skills** — Interactive 3D constellation orrery with hover-traced stack telemetry.
- **03 / Projects** — Orbital dossier featuring custom procedural planetary shaders and widescreen HUD inspection.
- **04 / Activity** — 365-day GitHub contribution spiral with interactive tilt and hover inspection.
- **05 / Education** — Tilted 3D astrolabe and academic flight log.
- **06 / Contact** — Centered black hole framed by 45-degree chamfered cockpit telemetry modules (`COMMS // CH-06` and `NAV // SLINGSHOT`) leading into the Departure sequence.

## Engineering Highlights

- **Custom GLSL Shaders:** Procedural planetary atmospheres, accretion disc rendering, particle typography, and glow falloffs tuned for controlled bloom.
- **Performance & Lifecycle Hygiene:** Allocation-free `useFrame` render loops, per-stop visibility culling outside active scroll windows, and explicit geometry/material disposal.
- **Unified Design System:** Strict 2-font editorial/monospace typography hierarchy, standardized `<SectionHeader />` alignment across all stops, and hardware-industrial HUD styling.

## Tech Stack

- **Core:** React, Vite
- **3D & Shaders:** Three.js, React Three Fiber (R3F), Drei, Postprocessing, GLSL
- **Animation & Styling:** GSAP, CSS Modules
- **Deployment:** Vercel (SPA rewrites and immutable asset caching via `vercel.json`)

## Local Development

```bash
git clone https://github.com/yay1503/<your-repo-name>.git
cd <your-repo-name>
npm install
npm run dev
```

### Production Build

```bash
npm run build
npm run preview
```

## License

MIT