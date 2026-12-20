// Sound: the tubes warm up, a station comes out of the static when tuned and sinks back into it
// between stations, every band works, a stream without CORS still plays, a dead one turns into
// a dead carrier, and a listen is counted after five seconds.
import { assert, levels, openApp, run, stationsLoaded } from './lib.js';

const tuneAndSettle = async (page, khz, ms = 2500) => {
  await page.evaluate((k) => window.__radio.tuneTo(k), khz);
  await page.waitForTimeout(ms);
};

await run('tune', async (browser) => {
  const { page, clicks, errors } = await openApp(browser);
  await stationsLoaded(page);
  await page.evaluate(() => window.__radio.tuneTo(94300));
  await page.evaluate(() => window.__radio.press('fm'));

  // Warm-up: dark and quiet at first, playing after about ten seconds.
  await page.waitForTimeout(1000);
  const early = await page.evaluate(() => window.__radio.power.audio);
  assert(early < 0.25, `audio already at ${early.toFixed(2)} one second after switching on`);
  await page.waitForFunction(() => window.__radio.power.audio > 0.97, null, { timeout: 20000 });
  await page.waitForFunction(() => window.__radio.receiver.isPlaying('fm-tone'), null, {
    timeout: 10000,
  });
  await page.waitForTimeout(1200);

  const on = await levels(page);
  assert(on.programme > -30, `on station the programme is ${on.programme.toFixed(1)} dB`);
  assert(on.static < -40, `on station the static is ${on.static.toFixed(1)} dB`);
  const name = await page.textContent('#station-name');
  assert(name.includes('Tone FM'), `caption shows "${name}"`);

  // Clicks are counted once a station has played for five seconds.
  await page.waitForTimeout(4500);
  assert(clicks.includes('fm-tone'), `no click counted (${clicks.join(', ') || 'none'})`);

  // Between stations: static only.
  await tuneAndSettle(page, 96600);
  const off = await levels(page);
  assert(off.static > -40, `between stations the static is ${off.static.toFixed(1)} dB`);
  assert(off.programme < -50, `between stations the programme is ${off.programme.toFixed(1)} dB`);

  // Off centre a strong FM station stays quiet but distorts (capture); at the edge, both.
  await tuneAndSettle(page, 94300 + 60, 800);
  const off60 = await page.evaluate(() => window.__radio.tuned.reception);
  assert(off60.distortion > 0.2 && off60.noise < 0.1, `60 kHz off: ${JSON.stringify(off60)}`);
  await tuneAndSettle(page, 94300 + 85, 800);
  const edge = await page.evaluate(() => window.__radio.tuned.reception);
  assert(edge.audio > 0.2 && edge.noise > 0.2, `at the edge: ${JSON.stringify(edge)}`);

  // No CORS: plays straight from the element, outside the chain.
  await tuneAndSettle(page, 101200, 4000);
  const plain = await page.evaluate(() =>
    window.__radio.receiver.streams.find((s) => s.uuid === 'fm-nocors'),
  );
  assert(plain?.mode === 'direct' && plain.playing, `no-CORS stream: ${JSON.stringify(plain)}`);

  // Dead stream: becomes a dead carrier, which quiets the static without any programme.
  await tuneAndSettle(page, 104500, 4000);
  const dead = await page.evaluate(() => window.__radio.tuner.dead.has('fm-dead'));
  assert(dead, 'the missing stream was not marked dead');

  // MW and SW: the static changes character, stations still come through.
  await page.evaluate(() => window.__radio.press('mw'));
  await page.waitForTimeout(300);
  await tuneAndSettle(page, 828, 5000);
  const mw = await page.evaluate(() => ({
    s: window.__radio.tuned.station?.uuid,
    playing: window.__radio.receiver.isPlaying('mw-de'),
  }));
  assert(mw.s === 'mw-de' && mw.playing, `MW 828: ${JSON.stringify(mw)}`);

  await page.evaluate(() => window.__radio.press('sw'));
  const sw = await page.evaluate(() =>
    window.__radio.tuner.stations.sw.find((s) => s.uuid === 'sw-JP'),
  );
  assert(sw, 'Japan is not on the SW dial');
  await tuneAndSettle(page, sw.khz, 5000);
  const swPlaying = await page.evaluate(() => window.__radio.receiver.isPlaying('sw-JP'));
  assert(swPlaying, 'the SW station did not play');

  // Off: the sound dies away with the tubes.
  await page.evaluate(() => window.__radio.press('off'));
  await page.waitForTimeout(4000);
  const after = await levels(page);
  assert(after.out < -60, `still ${after.out.toFixed(1)} dB four seconds after switching off`);
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
});
