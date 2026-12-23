// Shared by the browser checks: launching a browser, a fake Radio Browser with generated test
// streams, and small helpers to read the set's state through ?debug (window.__radio).
import { readFileSync } from 'node:fs';
import { chromium, firefox, webkit } from 'playwright';

export const BASE_URL = process.env.BASE_URL ?? 'http://localhost:4197/';
export const BROWSER = process.env.BROWSER ?? 'chromium';

const LAUNCHERS = {
  // ANGLE over Metal gives headless Chromium the Mac's GPU; WebGPU is for Photo mode.
  chromium: () =>
    chromium.launch({
      args: [
        '--autoplay-policy=no-user-gesture-required',
        '--disable-audio-output',
        ...(process.platform === 'darwin'
          ? ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu']
          : []),
      ],
    }),
  firefox: () =>
    firefox.launch({
      firefoxUserPrefs: { 'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0 },
    }),
  webkit: () => webkit.launch(),
};

export const launch = () => LAUNCHERS[BROWSER]();

/** A 16-bit mono WAV of a sine tone: a test "station" that needs no audio files. */
export function makeWav(seconds, hz = 440, sampleRate = 22050, amplitude = 0.5) {
  const frames = Math.floor(seconds * sampleRate);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + frames * 2, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(frames * 2, 40);
  const samples = Buffer.alloc(frames * 2);
  for (let i = 0; i < frames; i++)
    samples.writeInt16LE(
      Math.round(Math.sin((2 * Math.PI * hz * i) / sampleRate) * amplitude * 32767),
      i * 2,
    );
  return Buffer.concat([header, samples]);
}

const raw = (uuid, name, cc, country, lat, lon, url) => ({
  stationuuid: uuid,
  name,
  url_resolved: url ?? `https://streams.test/${uuid}.wav`,
  homepage: `https://example.org/${uuid}`,
  favicon: '',
  country,
  countrycode: cc,
  state: '',
  codec: 'MP3',
  bitrate: 128,
  hls: 0,
  geo_lat: lat,
  geo_long: lon,
  clickcount: 1000,
});

/** Home stations; the frequencies in their names put them on the dial where the checks expect. */
export const FM = [
  raw('fm-tone', 'Tone FM 94.3', 'NL', 'The Netherlands', 52.37, 4.9),
  raw(
    'fm-nocors',
    'Plain Radio 101.2',
    'NL',
    'The Netherlands',
    52.09,
    5.12,
    'https://nocors.test/plain.wav',
  ),
  raw(
    'fm-dead',
    'Gone FM 104.5',
    'NL',
    'The Netherlands',
    51.92,
    4.48,
    'https://streams.test/missing',
  ),
  raw('fm-a', 'Radio Noord 88.6', 'NL', 'The Netherlands', 53.22, 6.57),
  raw('fm-b', 'Stad 91.0', 'NL', 'The Netherlands', 52.16, 4.49),
  raw('fm-c', 'Klassiek 98.9', 'NL', 'The Netherlands', 51.44, 5.47),
  raw('fm-d', 'Jazz 106.8', 'NL', 'The Netherlands', 50.85, 5.69),
];

export const MW = [
  raw('mw-de', 'Welle 828', 'DE', 'Germany', 50.94, 6.96),
  raw('mw-be', 'Golf 1125', 'BE', 'Belgium', 50.85, 4.35),
  raw('mw-gb', 'Talk 1215', 'GB', 'The United Kingdom', 51.51, -0.13),
  raw('mw-fr', 'Ondes 1404', 'FR', 'France', 48.86, 2.35),
];

export const SW = [
  ...[
    ['BR', 'Brazil', -15.8, -47.9],
    ['JP', 'Japan', 35.7, 139.7],
    ['AU', 'Australia', -33.9, 151.2],
    ['KE', 'Kenya', -1.29, 36.82],
    ['CA', 'Canada', 45.42, -75.7],
    ['IN', 'India', 28.61, 77.21],
  ].map(([cc, country, lat, lon]) => raw(`sw-${cc}`, `World ${country}`, cc, country, lat, lon)),
  ...FM.slice(0, 1),
];

/** Talk stations for VHF: one far enough away to be weak. */
export const VHF = [
  { ...raw('vhf-near', 'Praatradio', 'NL', 'The Netherlands', 51.9, 5.4), tags: 'news,talk' },
  { ...raw('vhf-far', 'Fernfunk', 'DE', 'Germany', 50.94, 9.5), tags: 'news' },
];

/**
 * Serves Radio Browser and the streams from inside the browser. `offline` makes the directory
 * unreachable. Returns the station clicks the app reported.
 */
export async function mockRadio(context, { offline = false } = {}) {
  const clicks = [];
  const tone = makeWav(90, 440);
  // The talk stations say the same 12 seconds over and over.
  const voice = readFileSync(new URL('../tests/fixtures/voice.wav', import.meta.url));
  const speech = Buffer.concat([voice, ...Array(7).fill(voice.subarray(44))]);
  speech.writeUInt32LE(speech.length - 8, 4);
  speech.writeUInt32LE(speech.length - 44, 40);
  const json = (route, body) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(body),
    });
  await context.route(/radio-browser\.info/, (route) => {
    if (offline) return route.abort('internetdisconnected');
    const url = new URL(route.request().url());
    if (url.pathname === '/json/servers')
      return json(route, [{ name: 'de1.api.radio-browser.info' }]);
    if (url.pathname === '/json/countries')
      return json(route, [
        { name: 'The Netherlands', iso_3166_1: 'NL', stationcount: 900 },
        { name: 'Germany', iso_3166_1: 'DE', stationcount: 4000 },
      ]);
    if (url.pathname.startsWith('/json/url/')) {
      clicks.push(decodeURIComponent(url.pathname.slice(10)));
      return json(route, { ok: true });
    }
    const q = url.searchParams;
    if (q.has('tag')) return json(route, VHF);
    if (q.has('geo_lat')) return json(route, [...MW, ...FM]);
    if (q.has('countrycode')) {
      const cc = q.get('countrycode');
      return json(route, cc === 'NL' ? FM : MW.filter((s) => s.countrycode === cc));
    }
    return json(route, SW);
  });
  await context.route(/streams\.test|nocors\.test/, (route) => {
    const url = route.request().url();
    if (url.endsWith('/missing')) return route.fulfill({ status: 404, body: 'gone' });
    // Faked responses skip the browser's CORS check, so a CORS request to the no-CORS station
    // fails here the way the browser would fail it.
    if (url.includes('nocors') && route.request().headers().origin)
      return route.abort('accessdenied');
    const headers = url.includes('nocors') ? {} : { 'access-control-allow-origin': '*' };
    return route.fulfill({
      status: 200,
      contentType: 'audio/wav',
      headers,
      body: url.includes('vhf-') ? speech : tone,
    });
  });
  return clicks;
}

/** A page on the app with the fake directory, a Dutch browser and a clean slate. */
export async function openApp(browser, { query = '', offline = false, url, init } = {}) {
  const context = await browser.newContext({
    locale: 'nl-NL',
    viewport: { width: 1280, height: 800 },
  });
  const clicks = await mockRadio(context, { offline });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (init) await page.addInitScript(init);
  await page.goto(url ?? `${BASE_URL}?debug${query ? `&${query}` : ''}`);
  await page.waitForFunction(
    () => window.__radio && (window.__radio.world || document.body.classList.contains('flat')),
    null,
    { timeout: 60000 },
  );
  return { context, page, clicks, errors };
}

/** Waits until the stations are printed on the glass. */
export const stationsLoaded = (page) =>
  page.waitForFunction(() => window.__radio.tuner.stations.fm.length > 0, null, { timeout: 30000 });

/** Levels at the receiver's taps, in dBFS. */
export const levels = (page) =>
  page.evaluate(() => {
    const r = window.__radio.receiver;
    return {
      programme: r.levelDb(r.programmeTap),
      static: r.levelDb(r.staticTap),
      out: r.levelDb(r.outTap),
    };
  });

export function assert(ok, message) {
  if (!ok) throw new Error(message);
}

/** Runs one check file's body with a browser, prints a verdict and sets the exit code. */
export async function run(name, body) {
  const browser = await launch();
  try {
    await body(browser);
    console.log(`ok   ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
