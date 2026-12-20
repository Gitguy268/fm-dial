// The one-file build opens from file:// (a double-click), draws the radio and plays a station.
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
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
});
