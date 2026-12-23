// The one-file build opens from file:// (a double-click), draws the radio, plays a station and has
// Escher Lite inside: digital voice works even when the full weights cannot be fetched.
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { assert, openApp, run, stationsLoaded } from './lib.js';

const file = pathToFileURL(resolve('dist-single/index.html')).href;

await run('single file from file://', async (browser) => {
  const { page, context, errors } = await openApp(browser, { url: `${file}?debug` });
  await stationsLoaded(page);
  assert(await page.evaluate(() => !!window.__radio.world), 'no 3D radio from file://');
  await page.evaluate(() => {
    window.__radio.tuneTo(94300);
    return window.__radio.press('fm');
  });
  await page.waitForFunction(
    () => window.__radio.receiver.isPlaying('fm-tone') && window.__radio.power.audio > 0.95,
    null,
    { timeout: 25000 },
  );
  const db = await page.evaluate(() =>
    window.__radio.receiver.levelDb(window.__radio.receiver.programmeTap),
  );
  assert(db > -30, `programme ${db.toFixed(1)} dB from file://`);

  await context.route(/github\.io/, (route) => route.abort('internetdisconnected'));
  await page.evaluate(() => {
    const a = window.__radio;
    a.tuner.band = 'vhf';
    a.tuneTo(a.tuner.stations.vhf.find((s) => s.uuid === 'vhf-far').khz);
    return a.press('vhf').then(() => a.press('digital'));
  });
  await page.waitForFunction(() => window.__radio.receiver.link?.lock > 0, null, {
    timeout: 15000,
  });
  // Long enough for the page to have asked for the full weights and been refused.
  await page.waitForTimeout(5000);
  const link = await page.evaluate(() => {
    const { lock, weights } = window.__radio.receiver.link;
    return { lock, weights };
  });
  assert(link.lock > 0 && link.weights === 'lite', `digital: ${JSON.stringify(link)}`);
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
});
