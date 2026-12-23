# Contributing

Thanks for helping. By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Setup

```sh
npm ci
npm run dev
```

The dev server runs on http://localhost:5196.

## Before you open a pull request

```sh
npm run verify
npm run check:browser
```

`verify` lints, checks formatting, typechecks, runs the unit tests and makes both builds.
`check:browser` runs the browser checks against a fake Radio Browser, so it needs no internet.
`npm run check:live` tries real stations; run it when you change how streams are opened.

## Code style

- TypeScript strict mode, explicit types, no `any`.
- Pure logic (bands, placement, the signal model, the tuner, power) lives in `src/radio/` with no
  DOM or Web Audio, and has unit tests in `tests/`.
- No `console.log`, commented-out code or task markers in committed code.
- Dependencies are exact-pinned and credited in [NOTICE](NOTICE). Add one only with a clear
  reason, and prefer MIT, BSD, Apache-2.0 or ISC licences.
- The only requests to other origins are Radio Browser and the station streams, and from the one-file
  version the full Escher weights on this project's own Pages site.
- Every control works from the keyboard, has a visible focus ring and an accessible name.

## The model

The radio is made by `scripts/model.js`, which writes `models/radio.forma` and runs
[Forma](https://github.com/wrong-nebula/forma) to export `src/assets/radio.glb`. Edit the script,
not the GLB, and run `npm run model` (set `FORMA` to the binary if it is not on your `PATH`).
Every part should report `WT=ok`. The GLB is committed, so building the site needs no Forma.

## The VHF link

`src/audio/link/link.c` joins Escher's transmitter, radio path and receiver (`vendor/escher`, unmodified)
into one block-by-block call. After changing it, run `npm run wasm` with
[Emscripten](https://emscripten.org) installed and commit the new `escher.js`; building the site
needs no Emscripten. To update Escher, copy the new files over `vendor/escher` and both weights files,
and note the commit in NOTICE.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/), checked by commitlint in
CI. Keep the subject lowercase and each commit small, with the tree building and tests passing.
Never commit secrets, `.env` files or personal data.

## Manual tests

The checks run headless and cannot listen. After a change to the sound, switch on, tune slowly
across a station on each band with headphones, and check that:

1. The static fades as the station comes in, and comes back between stations.
2. FM distorts a little off centre; MW and SW whistle off centre.
3. Switching off lets the sound die away over a second or two, with no click.
4. On VHF a far station is mostly hiss, and DIGITAL turns it into clear speech.
5. Turning the volume knob quickly gives a faint scratch, not a loud crackle.
