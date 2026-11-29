# Bastionfall

A 3D tower defense game on a floating sky-island. Built with three.js: every tower, enemy and UI icon is a 3D model, with real-time shadows, bloom, particles and procedural audio. No art or audio files.

## Run

```
npm start        # python3 -m http.server 8080
```

Open http://localhost:8080. three.js 0.187 lives in `node_modules/` (`npm install`). Needs a static server because it uses ES modules and an import map.

## Play

- **Build**: `1`–`5` (or click a card), then click a green tile. `Esc` / right-click cancels.
- **Towers**: Archer (fast, air+ground), Mortar (splash, ground only), Frost Spire (slows), Tesla Coil (chain lightning), Ballista (long range, armor-piercing, pierces lines).
- **Upgrade** `U`, **sell** `X`, **targeting** `T` (first / last / strongest / closest).
- **Waves**: `Space` sends the next wave (early calls pay a bonus), `N` auto-sends. 30 waves, then optional endless.
- **Meteor Strike** `M`: 40s cooldown, big area damage.
- **Camera**: left-drag rotate, right-drag pan, wheel zoom, `Q`/`E` turn, `WASD` pan. `P` pause, `F` speed 1×/2×/3×.

## Juice

Hit-stop and slow-mo on big moments, camera shake/FOV punch, a screen-space pass (chromatic aberration, radial blur, vignette, flash, low-lives pulse), glow/smoke particles, physical gibs, scorch marks, flash lights, drop-in towers with squash-and-stretch, projectile trails, enemy hit-flash, combo streaks, flying gold coins, boss death sequence, fireworks + confetti, and a reverb'd, ducking, intensity-reactive soundtrack with a drum layer.

## Layout

`src/config.js` data (towers, enemies, waves) · `models.js` 3D models + thumbnails · `world.js` island · `game.js` logic/input · `fx.js` effects · `post.js` screen pass · `ui.js` DOM HUD · `audio.js` synth.
