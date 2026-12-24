// VHF: a talk station over the simulated link. Weak, FM is mostly noise and Escher (DIGITAL) locks
// and gives speech; between stations digital is silent; the machine gets the weights it can carry.
import { assert, levels, openApp, run, stationsLoaded } from './lib.js';

const link = (page) =>
  page.evaluate(() => {
    const l = window.__radio.receiver.link;
    return l && { lock: l.lock, weights: l.weights, load: l.load, failed: l.failed };
  });

/** The loudest of ten readings over three seconds: a single one may fall between two words. */
async function speechDb(page) {
  let loudest = -Infinity;
  for (let i = 0; i < 10; i++) {
    loudest = Math.max(loudest, (await levels(page)).programme);
    await page.waitForTimeout(300);
  }
  return loudest;
}

await run('vhf', async (browser) => {
  const { page, context, errors } = await openApp(browser);
  await stationsLoaded(page);
  const khz = await page.evaluate(
    () => window.__radio.tuner.stations.vhf.find((s) => s.uuid === 'vhf-far').khz,
  );
  await page.evaluate((k) => {
    window.__radio.tuner.band = 'vhf';
    window.__radio.tuneTo(k);
    return window.__radio.press('vhf');
  }, khz);
  await page.waitForFunction(
    () => window.__radio.power.audio > 0.97 && window.__radio.receiver.isPlaying('vhf-far'),
    null,
    { timeout: 25000 },
  );
  await page.waitForTimeout(1000);
  const fm = await levels(page);
  assert(fm.programme > -35, `weak FM is ${fm.programme.toFixed(1)} dB`);
  assert(fm.static < -80, `the static worklet still gives ${fm.static.toFixed(1)} dB on VHF`);
  assert((await link(page)).weights === null, 'the weights were loaded before DIGITAL was pressed');

  await page.keyboard.press('d');
  await page.waitForFunction(() => window.__radio.receiver.link.lock > 0, null, { timeout: 15000 });
  await page.waitForFunction(
    () => /dB-Hz · digital, locked/.test(document.querySelector('#station-details').textContent),
    null,
    { timeout: 2000 },
  );
  const digital = await speechDb(page);
  assert(digital > -40, `digital speech is ${digital.toFixed(1)} dB`);

  // A machine with room to spare gets full Escher, and locks again with it.
  const lite = await page.waitForFunction(() => window.__radio.receiver.link.load, null, {
    timeout: 15000,
  });
  const load = await lite.jsonValue();
  console.log(`     Escher Lite takes ${(load * 100).toFixed(1)}% of a core`);
  if (load < 0.2) {
    await page.waitForFunction(() => window.__radio.receiver.link.weights === 'full', null, {
      timeout: 10000,
    });
    await page.waitForTimeout(4500);
    const full = await link(page);
    const db = await speechDb(page);
    assert(db > -40, `speech with full Escher is ${db.toFixed(1)} dB`);
    assert(full.lock > 0, `full Escher did not lock: ${JSON.stringify(full)}`);
    console.log(`     full Escher takes ${(full.load * 100).toFixed(1)}% of a core`);
  }

  // Between stations: digital says nothing, FM hisses.
  await page.evaluate((k) => window.__radio.tuneTo(k, 14), khz);
  await page.waitForTimeout(3500);
  const quiet = await levels(page);
  assert(quiet.programme < -60, `digital without a signal: ${quiet.programme.toFixed(1)} dB`);
  await page.keyboard.press('d');
  await page.waitForTimeout(1500);
  const hiss = await levels(page);
  assert(hiss.programme > -30, `FM without a signal: ${hiss.programme.toFixed(1)} dB`);

  // Leaving the band leaves the link behind.
  await page.evaluate(() => {
    window.__radio.tuneTo(94300);
    return window.__radio.press('fm');
  });
  await page.evaluate(() => window.__radio.tuneTo(94300));
  await page.waitForFunction(() => window.__radio.receiver.isPlaying('fm-tone'), null, {
    timeout: 10000,
  });
  await page.waitForTimeout(1200);
  const back = await levels(page);
  assert(back.programme > -30 && back.static < -40, `back on FM: ${JSON.stringify(back)}`);
  console.log(
    `     FM ${fm.programme.toFixed(1)} dB, digital ${digital.toFixed(1)} dB, hiss ${hiss.programme.toFixed(1)} dB, FM band ${back.programme.toFixed(1)} dB`,
  );
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
});
