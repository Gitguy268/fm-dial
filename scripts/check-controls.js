// Controls: the 3D keys and knobs, the pointer on the glass, the keyboard, the control strip,
// the country picker, and what survives a reload.
import { assert, openApp, run, stationsLoaded } from './lib.js';

const state = (page) =>
  page.evaluate(() => {
    const a = window.__radio;
    return {
      on: a.power.on,
      band: a.tuner.band,
      knob: a.tuner.knob,
      pointer: a.tuner.pointer,
      volume: a.volume,
      speech: a.speech,
      digital: a.digital,
      country: a.country,
    };
  });

/** Screen position of a part of the radio. */
const at = (page, which) =>
  page.evaluate((which) => {
    const w = window.__radio.world;
    const r = w.radio;
    const object =
      which === 'tuning'
        ? r.handles[1]
        : which === 'volume'
          ? r.handles[0]
          : which === 'glass'
            ? r.handles.at(-1)
            : r.keys.get(which);
    return w.project(object, innerWidth, innerHeight);
  }, which);

await run('controls', async (browser) => {
  const { page, context, errors } = await openApp(browser);
  await stationsLoaded(page);
  await page.waitForTimeout(500);

  // A 3D band key switches the set on; another changes band; OFF switches off.
  const [fx, fy] = await at(page, 'fm');
  await page.mouse.click(fx, fy);
  await page.waitForTimeout(300);
  let s = await state(page);
  assert(s.on && s.band === 'fm', `after clicking the FM key: ${JSON.stringify(s)}`);
  const [vx, vy] = await at(page, 'vhf');
  await page.mouse.click(vx, vy);
  const [dx, dy] = await at(page, 'digital');
  await page.mouse.click(dx, dy);
  await page.waitForTimeout(300);
  s = await state(page);
  assert(s.band === 'vhf' && s.digital, `after the VHF and DIGITAL keys: ${JSON.stringify(s)}`);
  await page.keyboard.press('d');
  await page.keyboard.press('2');
  await page.waitForTimeout(100);
  await page.keyboard.press('4');
  await page.waitForTimeout(100);
  s = await state(page);
  assert(s.band === 'vhf' && !s.digital, `after D and 4: ${JSON.stringify(s)}`);
  await page.click('.strip [data-key="digital"]');
  const [mx, my] = await at(page, 'mw');
  await page.mouse.click(mx, my);
  await page.waitForTimeout(300);
  assert((await state(page)).band === 'mw', 'the MW key did not change band');

  // Tuning knob: a circular drag turns it.
  const before = await state(page);
  const [kx, ky] = await at(page, 'tuning');
  await page.mouse.move(kx + 18, ky);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    const a = (i / 12) * Math.PI;
    await page.mouse.move(kx + 18 * Math.cos(a), ky + 18 * Math.sin(a));
  }
  await page.mouse.up();
  await page.waitForTimeout(1200);
  const afterKnob = await state(page);
  assert(
    Math.abs(afterKnob.knob - before.knob) > 0.01,
    `the knob drag moved the knob ${(afterKnob.knob - before.knob).toFixed(4)}`,
  );

  // Pointer: drag along the glass to its left end.
  const [gx, gy] = await at(page, 'glass');
  await page.mouse.move(gx, gy);
  await page.mouse.down();
  await page.mouse.move(gx - 250, gy, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const afterGlass = await state(page);
  assert(
    afterGlass.pointer < 0.35,
    `dragging the glass left put the pointer at ${afterGlass.pointer.toFixed(3)}`,
  );

  // Keyboard.
  await page.keyboard.press('1');
  await page.waitForTimeout(200);
  s = await state(page);
  assert(s.band === 'fm', 'key 1 did not choose FM');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(1500);
  const afterKeys = await state(page);
  assert(
    afterKeys.knob > s.knob + 0.006,
    `arrows moved the knob by ${(afterKeys.knob - s.knob).toFixed(3)}`,
  );
  await page.keyboard.press('ArrowUp');
  assert((await state(page)).volume > s.volume, 'arrow up did not raise the volume');
  await page.keyboard.press('t');
  assert((await state(page)).speech !== s.speech, 'T did not switch the tone key');
  await page.keyboard.press(' ');
  await page.waitForTimeout(200);
  assert(!(await state(page)).on, 'Space did not switch off');
  await page.keyboard.press(' ');
  await page.waitForTimeout(200);
  assert((await state(page)).on, 'Space did not switch on again');

  // Control strip: buttons and sliders reach the same set.
  await page.click('.strip [data-key="sw"]');
  assert((await state(page)).band === 'sw', 'the SW button did not choose SW');
  await page.locator('#tuning').fill('200');
  await page.waitForTimeout(1500);
  const strip = await state(page);
  assert(
    Math.abs(strip.knob - 0.2) < 0.02,
    `the tuning slider set the knob to ${strip.knob.toFixed(3)}`,
  );
  const pressed = await page.getAttribute('.strip [data-key="sw"]', 'aria-pressed');
  assert(pressed === 'true', `SW button aria-pressed=${pressed}`);

  // View and light buttons.
  await page.click('#light');
  assert(
    (await page.getAttribute('#light', 'aria-pressed')) === 'true',
    'the light button did not switch to day',
  );
  await page.click('#view');

  // Country picker.
  await page.click('#country');
  await page.waitForSelector('#country-list button[data-code="DE"]');
  await page.fill('#country-filter', 'germ');
  const visible = await page.locator('#country-list button:visible').count();
  assert(visible === 1, `the filter left ${visible} countries`);
  await page.click('#country-list button[data-code="DE"]');
  await page.waitForFunction(() => window.__radio.tuner.home?.countrycode === 'DE', null, {
    timeout: 10000,
  });
  assert(
    (await page.textContent('#country')).trim() === 'DE',
    'the country button does not say DE',
  );

  // Reload: band, volume, tone and country come back.
  const saved = await state(page);
  await page.reload();
  await page.waitForFunction(() => window.__radio?.world, null, { timeout: 60000 });
  const restored = await state(page);
  for (const k of ['band', 'volume', 'speech', 'digital', 'country'])
    assert(restored[k] === saved[k], `${k} came back as ${restored[k]}, not ${saved[k]}`);
  assert(!restored.on, 'the set should come back switched off (audio needs a click)');
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
});
