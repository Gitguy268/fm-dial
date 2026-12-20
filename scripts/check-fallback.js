// Without WebGL the same set plays from a flat dial; without Radio Browser it still switches on
// and gives static, and says why there are no stations.
import { assert, levels, openApp, run, stationsLoaded } from './lib.js';

await run('fallback: no WebGL', async (browser) => {
  const { page, context, errors } = await openApp(browser, {
    init: () => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        return /webgl/.test(type) ? null : real.call(this, type, ...rest);
      };
    },
  });
  await stationsLoaded(page);
  assert(
    await page.evaluate(() => document.body.classList.contains('flat')),
    'the page did not switch to the flat dial',
  );
  await page.waitForSelector('#flat-dial canvas', { state: 'visible' });
  await page.locator('#tuning').fill('300');
  await page.waitForTimeout(1500);
  const left = await page.evaluate(() =>
    parseFloat(document.querySelector('#flat-pointer').style.left),
  );
  assert(left > 20 && left < 40, `the flat pointer sits at ${left}%`);
  await page.click('.strip [data-key="fm"]');
  await page.evaluate(() => window.__radio.tuneTo(94300));
  await page.waitForFunction(
    () => window.__radio.receiver?.isPlaying('fm-tone') && window.__radio.power.audio > 0.95,
    null,
    { timeout: 25000 },
  );
  const l = await levels(page);
  assert(l.programme > -30, `flat dial, on station: programme ${l.programme.toFixed(1)} dB`);
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
});

await run('fallback: Radio Browser offline', async (browser) => {
  const { page, context, errors } = await openApp(browser, { offline: true });
  await page.waitForFunction(
    () => /cannot be reached/.test(document.querySelector('#status').textContent),
    null,
    { timeout: 30000 },
  );
  await page.click('.strip [data-key="fm"]');
  await page.waitForFunction(() => window.__radio.power.audio > 0.95, null, { timeout: 25000 });
  await page.waitForTimeout(500);
  const l = await levels(page);
  assert(l.static > -40, `offline, switched on: static ${l.static.toFixed(1)} dB`);
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
});
