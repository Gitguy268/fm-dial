<div align="center">

<img src="public/favicon.svg" alt="" width="84">

# fm-dial

A 1950s tube radio in your browser, tuned to real internet radio stations, with static between them.

[Use it](#use-it) · [Install](#install) · [How it works](#how-it-works) · [Tested](#tested) · [Credits](#credits)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![three.js](https://img.shields.io/badge/three.js-0.187-black)
![Stations](https://img.shields.io/badge/stations-Radio%20Browser-8a5a2b)
![Photo mode](https://img.shields.io/badge/photo%20mode-WebGPU%20path%20traced-4a6f8a)

<img src="docs/screenshots/hero.jpg" alt="A walnut-coloured tube radio on a teak sideboard in the evening, the dial lit, the magic eye green, playing a Dutch station" width="900">

</div>

Press FM and the dial lamps come on, the magic eye glows up and after ten seconds the tubes are
warm enough to play. Turn the knob and the pointer runs along a glass dial printed with real
station names. Between them you hear static. On a station the hiss falls away; a little off it the
sound distorts the way FM does, or whistles the way AM does.

The stations come live from [Radio Browser](https://www.radio-browser.info), a free community
directory of about 70,000 streams. The three bands are sorted by distance from you. FM holds
stations from your own country, MW the region around it (up to 2,000 km away), and SW one station
from each country in the world. Far stations come in weaker and noisier. MW gets
stronger after dark, and SW fades in and out.

The set is generic: no maker's name and no real model. I built the cabinet, chassis, tubes and
knobs from code with [Forma](https://github.com/wrong-nebula/forma) and dressed them in CC0
textures from Poly Haven.

<div align="center">
<img src="docs/demo.webp" alt="The radio is switched on, the dial lights, the eye opens, and the pointer moves through the static onto a station" width="640">
</div>

|                                                         Dial, close up                                                         |                                   Daylight                                   |                                                               Photo mode (path traced)                                                                |
| :----------------------------------------------------------------------------------------------------------------------------: | :--------------------------------------------------------------------------: | :---------------------------------------------------------------------------------------------------------------------------------------------------: |
| <img src="docs/screenshots/dial.jpg" alt="Close-up of the glass dial with FM, MW and SW scales and station names" width="280"> | <img src="docs/screenshots/day.jpg" alt="The radio in daylight" width="280"> | <img src="docs/screenshots/photo.jpg" alt="A path-traced still of the radio with soft shadows and the dial light reflected in the table" width="280"> |

|                                                                    From behind                                                                    |                                                        Phone                                                         |
| :-----------------------------------------------------------------------------------------------------------------------------------------------: | :------------------------------------------------------------------------------------------------------------------: |
| <img src="docs/screenshots/back.jpg" alt="The back of the radio, light from the tubes and dial lamps showing through the vent slots" width="420"> | <img src="docs/screenshots/phone.jpg" alt="The radio on a phone screen with the control strip below it" width="170"> |

Live: [gitguy268.github.io/fm-dial](https://gitguy268.github.io/fm-dial/) and
[gitguy268-fm-dial.vercel.app](https://gitguy268-fm-dial.vercel.app)

## Use it

The keys on the front work like the real thing: FM, MW or SW switches the set on and picks the
band, OFF switches it off, TONE swaps music for speech (less bass and treble). The strip at the
bottom of the page does the same for anyone who prefers buttons and sliders.

| To                     | With the mouse or a finger                                                                                | With the keyboard                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Switch on, pick a band | Press a key on the radio                                                                                  | `1` FM, `2` MW, `3` SW, `Space` on and off                |
| Tune                   | Turn the right knob (flick it and it spins on), drag the pointer along the glass, or scroll over the dial | `←` `→` about one channel, with `Shift` a quarter of that |
| Volume                 | Turn the left knob or scroll over it                                                                      | `↑` `↓`                                                   |
| Tone                   | Press TONE                                                                                                | `T`                                                       |
| Look around            | Drag anywhere else, scroll to move closer, double-click to go back                                        | `C` next view                                             |
| Day or evening         | The Day button                                                                                            | `L`                                                       |
| Photo mode             | The Photo button (only shown with WebGPU)                                                                 | `P`                                                       |
| Home country           | The country button at the top                                                                             |                                                           |

Your country is guessed from your browser's language. Pick another and the dial is printed anew.
The station lists are kept for a day, so the names stay where you found them.

## Install

The easiest way is the one-file version: download `fm-dial.html` from the
[latest release](https://github.com/Gitguy268/fm-dial/releases/tag/latest) and double-click it.
Everything (the model, the textures, the room) is inside that file. Only the stations come from the
internet.

To run it from source you need [Node.js](https://nodejs.org) 22 or newer:

```sh
git clone https://github.com/Gitguy268/fm-dial.git
cd fm-dial
npm ci
npm run dev
```

Then open http://localhost:5196. `npm start` builds and serves the production version on
http://localhost:4196 instead.

<details>
<summary>Commands</summary>

| Command                 | What it does                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------ |
| `npm run dev`           | Development server on port 5196                                                      |
| `npm run build`         | Production build in `dist/`                                                          |
| `npm run build:single`  | The one-file build in `dist-single/index.html`                                       |
| `npm run verify`        | Lint, format check, typecheck, unit tests and both builds                            |
| `npm test`              | The 21 unit tests (bands, placement, signal model, tuner, power)                     |
| `npm run check:browser` | Builds, serves on port 4197 and runs the browser checks against a fake Radio Browser |
| `npm run check:live`    | Plays three real stations per band (needs the internet)                              |
| `npm run model`         | Rebuilds `src/assets/radio.glb` from `scripts/model.js` with Forma                   |

`BROWSER=firefox` or `BROWSER=webkit` runs the browser checks in another engine.

</details>

## How it works

<details>
<summary>Stations and bands</summary>

The page asks Radio Browser for its list of mirrors and picks one at random, falling back to the
next when one is down. It only takes stations with an https stream (the page itself is https), no
HLS, in MP3, AAC or OGG, and drops streams it has already seen under another name.

Home is the median position of your country's stations, so there is no location prompt. FM gets
your country's 250 most-played stations, MW a geographic search within 2,000 km (other countries
only, four per country at most), and SW one station per country from the most played worldwide.

A frequency in a station's name ("Radio 538 102.1") puts it there on the FM scale. Every other
station gets a place from a hash of its id, so it lands on the same spot every day. Stations keep a
minimum gap, so there is always static between them.

After a station has played for five seconds the page counts the listen at Radio Browser, as the
API asks every client to do.

</details>

<details>
<summary>Reception</summary>

The signal model is a small pure module with unit tests. Each band has a capture window around a
station: about ±100 kHz on FM, a few kHz on AM.

On FM the noise quiets along an S-curve as the pointer nears the carrier. A strong station off
centre stays quiet but distorts, which is the capture effect. At the edge you get both noise and
distortion. On MW and SW you hear a whistle at the offset frequency, and the audio band narrows as
you tune off.

Strength falls with distance. MW stations far away come up after sunset where you are (worked out
from your home's longitude). SW fades slowly in and out. A stream that fails becomes a dead carrier: the
static quiets, but nothing plays.

</details>

<details>
<summary>Sound</summary>

Static is made in an AudioWorklet: FM hiss with 50 µs de-emphasis (75 µs in the Americas, Korea
and Taiwan), AM crackle and lightning crashes, the heterodyne whistle, and scratch from the volume pot
while it turns.

The stream and the static share one chain. It has the AM bandpass, an FM discriminator that
distorts off centre, and the tone key. Then a log-taper volume, an asymmetric output tube, a small
speaker with its cabinet resonances, and a short room reverb. Mains hum is at 50 Hz, or 60 Hz in
countries that use it.

The stream starts loading as the pointer approaches a station, so its start-up hides in the
static. At most two streams are open at a time.

Streams without CORS headers cannot pass through Web Audio. They play straight from the audio
element at the right level, without the tube, speaker and room. In the live check one stream in
nine was like that.

</details>

<details>
<summary>The model and the scene</summary>

`scripts/model.js` writes a Forma script in millimetres (`models/radio.forma`), and Forma turns it
into a 42-part glTF in milliseconds, each part watertight. The model has a cabinet with rounded
edges and a recessed front, a grille cloth, a dial frame and glass, and a pointer on its cord. The
front also has the magic eye, two knobs with fluted skirts, five piano keys and the badge. Inside
are a chassis and five tubes with plates and heaters, plus a back panel with 21 vents, felt feet
and a mains cord.

The page gives each part a material by name. The cabinet is rosewood veneer under clear lacquer,
the cloth has sheen, and the knobs and keys are aged cream bakelite. The dial glass is a printed
canvas (scales and station names) lit from behind by two 2600 K lamps. The magic eye is a phosphor
fan whose shadow closes as the signal grows. The lit glass is also an area light, so the lacquered
table below reflects a soft rectangle of warm light.

The room is a CC0 HDRI that lights the scene and shows in reflections. Shadows come from the
window, and AgX tone mapping, depth of field on the close-up, bloom and grain finish the picture.

Photo mode hands the same scene to a WebGPU path tracer (three-gpu-pathtracer) on its own canvas.
There the glass is real glass and the light bounces. Any touch of the radio ends it.

</details>

<details>
<summary>What I left out</summary>

Long wave, the song now playing (stream metadata), HLS streams, presets, offline use, and a proxy
for streams without CORS headers. I also left out stereo: a 1950s table set is mono.

</details>

## Tested

| What                                                                                                             | How                                                                | Result                                                           |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Unit tests                                                                                                       | `npm test`                                                         | 21 pass                                                          |
| Sound: warm-up, levels on and off a station, FM edge, all three bands, no-CORS stream, dead stream, listen count | `check-tune.js` with a fake Radio Browser and generated test tones | Pass in Chromium, Firefox and WebKit                             |
| Knob drag, keys, pointer drag, keyboard, strip, country picker, reload                                           | `check-controls.js`                                                | Pass in Chromium, Firefox and WebKit                             |
| No WebGL (flat dial), Radio Browser offline (static only)                                                        | `check-fallback.js`                                                | Pass in Chromium, Firefox and WebKit                             |
| The one-file build from file://                                                                                  | `check-single.js`                                                  | Pass in Chromium                                                 |
| Frame rate, set on                                                                                               | `check-perf.js`, headless Chromium on an M4 MacBook Air            | 46 to 60 fps (capped at 60)                                      |
| Photo mode                                                                                                       | Headless Chromium with WebGPU                                      | About 5 samples a second at 1440 × 900                           |
| Real stations from the Netherlands                                                                               | `check-live.js`, 2026-12-20                                        | 9 of 9 played: 8 through the chain, 1 without CORS played direct |

| Not tested                                                          | Why                                             |
| ------------------------------------------------------------------- | ----------------------------------------------- |
| Real phones and tablets                                             | I only checked a phone-sized window in Chromium |
| Safari and Firefox with a real GPU, and Photo mode outside Chromium | The checks run headless                         |
| What the static and the tubes sound like on real speakers           | The checks measure levels and cannot listen     |

## Privacy

There is no account and no tracking. The page talks to Radio Browser (to read the directory and to
count a listen) and to the station you tune in. Both see your IP address, as with any radio app.
Your settings stay in your browser's local storage.

## Credits

The full list with licences is in [NOTICE](NOTICE). It runs on [three.js](https://threejs.org)
and, for Photo mode, three-gpu-pathtracer and three-mesh-bvh by Garrett Johnson. The station data
comes from [Radio Browser](https://www.radio-browser.info). The model was made with
[Forma](https://github.com/wrong-nebula/forma). Textures and the room are CC0 from
[Poly Haven](https://polyhaven.com), by Jenelle van Heerden, colormass, Rico Cilliers and Greg Zaal.

The sibling projects are [Ultra-Realistic Vinyl Player](https://github.com/Gitguy268/ultra-realistic-vinyl-player)
and [Ultra-Realistic Cassette Deck](https://github.com/Gitguy268/ultra-realistic-cassette-deck),
where the post-processing and the camera come from.

## License

[MIT](LICENSE), by Lucas Van De Weerd. Contributions are welcome: see
[CONTRIBUTING](CONTRIBUTING.md).
