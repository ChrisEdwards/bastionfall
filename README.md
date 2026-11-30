# Bastionfall

A 3D tower defense game on a floating sky-island. Built with three.js: every tower, enemy and UI icon is a 3D model, with real-time shadows, bloom, particles, procedural textures and procedural audio. No art or audio files.

**[Play it online](https://chrisedwards.github.io/bastionfall/)**

![Bastionfall gameplay](docs/screenshot.jpg)

## Run

```
npm start        # python3 -m http.server 8080
```

Open http://localhost:8080. three.js 0.187 lives in `node_modules/` (`npm install`). Needs a static server because it uses ES modules and an import map.

## Play

- **Build**: `1`–`5` (or click a card), then click a green hex. `Esc` / right-click cancels.
- **Towers**: Archer (fast, air+ground), Mortar (splash, ground only), Frost Spire (slows), Tesla Coil (lightning that leaps hop by hop between enemies, flash-frying them into see-through skeletons), Ballista (long range, armor-piercing, pierces lines).
- **High ground**: grass hexes come in three heights. Towers on raised hexes get +15% range per step (shown on the range ring and in the inspector).
- **Upgrade** `U`, **sell** `X`, **targeting** `T` (first / last / strongest / closest).
- **Waves**: `Space` sends the next wave (early calls pay a bonus), `N` auto-sends. 30 waves, then optional endless.
- **Meteor Strike** `M`: 40s cooldown, big area damage.
- **Camera**: left-drag rotate, right-drag pan, wheel zoom, `Q`/`E` turn, `WASD` pan. `P` pause, `F` speed 1×/2×/3×.

## Juice

Hit-stop and slow-mo, camera shake/FOV punch, a screen pass (chromatic aberration, radial blur, vignette, tilt-shift, refracting shockwave rings, beat pulse, low-lives pulse), glow/smoke particles, physical gibs, scorch marks and ichor splats, flash lights, combo streaks with edge-fire, flying coins, a boss entrance cinematic (letterbox + camera swing to the portal), boss death sequence, fireworks, confetti.

## Look

A hex-tiled island: 153 playable pointy-top hexes plus a ragged mossy rim, each a beveled prism with baked edge occlusion. The road is a winding river of four sweeping bends from the portal ledge in the west to the keep on the east edge (enemies follow a Bezier through each road hex). Picking a tower outlines every free hex.

Everything is procedural, no image files: tileable albedo+height textures (grass, cobble, brick, wood, brushed metal, strata rock, scales, fur, shingles, ice, cracked magma) wrapped on any mesh by a triplanar bump-mapped shader (`textures.js`). A shader sky dome with sun, stars, aurora and clouds, a cloud sea, swaying grass, birds, petals, a waterfall, and a day-to-night mood that advances with the wave number (crimson on boss waves, dawn on victory, embers on defeat).

## Sound

No audio files either. `music.js` is a look-ahead sequencer playing one heroic theme in different arrangements: majestic title, gentle build phase, three escalating battle tiers (key and tempo climb), a chromatic boss march, victory fanfare and a defeat lament. Layers (drums, gallop bass, brass stabs, arps, lead, choir) fade in with battle intensity, kicks sidechain-pump the harmony, and beats drive the visuals. `audio.js` layers every effect from oscillators, noise, FM and formant filters, pans it by world position, and tunes pickups to the music's key.

## Layout

`src/config.js` data (map, towers, enemies, waves) · `hex.js` hex-grid math · `path.js` road, flight path, elevation · `terrain.js` beveled hex tiles + rock underbelly · `models.js` 3D models + thumbnails · `textures.js` procedural textures · `world.js` island, sky, mood · `game.js` logic/input · `fx.js` effects · `post.js` screen pass · `ui.js` DOM HUD · `audio.js` SFX engine · `music.js` soundtrack.

## How it was made

This game was vibe-coded 100% with Claude Sonnet 5.5 and Claude Code. I never looked at the code. That approach is great for games you don't plan to maintain over the long haul. I'm impressed by the quality Sonnet achieved in only a few hours of work. Models are impressive these days!

I do write production software for my day job, and I don't vibe code it. That's a whole different type of development.

## License

[MIT](LICENSE)
