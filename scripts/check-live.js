// Live: the real Radio Browser and real streams, three stations per band from a Dutch home.
// Not part of check:browser (stations come and go); run by hand: npm run check:live
import { BASE_URL, assert, launch } from './lib.js';

const browser = await launch();
const context = await browser.newContext({ locale: 'nl-NL' });
const page = await context.newPage();
await page.goto(`${BASE_URL}?debug`);
await page.waitForFunction(
  () => window.__radio?.world && window.__radio.tuner.stations.fm.length,
  null,
  { timeout: 60000 },
);
await page.evaluate(() => window.__radio.press('fm'));
await page.waitForFunction(() => window.__radio.power.audio > 0.95, null, { timeout: 20000 });

let failures = 0;
for (const band of ['fm', 'mw', 'sw', 'vhf']) {
  await page.evaluate((b) => window.__radio.press(b), band);
  const picks = await page.evaluate(
    (b) =>
      [...window.__radio.tuner.stations[b]]
        .sort((x, y) => y.clicks - x.clicks)
        .slice(0, 3)
        .map((s) => ({ uuid: s.uuid, name: s.name, country: s.countrycode, khz: s.khz })),
    band,
  );
  let played = 0;
  for (const s of picks) {
    await page.evaluate((k) => window.__radio.tuneTo(k), s.khz);
    const ok = await page
      .waitForFunction((u) => window.__radio.receiver.isPlaying(u), s.uuid, { timeout: 12000 })
      .then(
        () => true,
        () => false,
      );
    await page.waitForTimeout(1500);
    const info = await page.evaluate((u) => {
      const r = window.__radio.receiver;
      return {
        mode: r.streams.find((x) => x.uuid === u)?.mode ?? '-',
        db: r.levelDb(r.outTap).toFixed(1),
      };
    }, s.uuid);
    if (ok) played++;
    console.log(
      `${band.toUpperCase().padEnd(3)} ${String(s.khz).padStart(6)} ${s.country} ${ok ? 'plays ' : 'silent'} ${info.mode.padEnd(6)} out ${info.db} dB  ${s.name}`,
    );
  }
  if (played < 2) failures++;
}
await browser.close();
assert(failures === 0, 'fewer than two of three stations played on a band');
