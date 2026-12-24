// The README pictures, the link-preview image and the demo, from the real Radio Browser.
// Usage: npm run dev, then BASE_URL=http://localhost:5196/ node scripts/screenshots.js [--demo]
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { BASE_URL, launch } from './lib.js';

const browser = await launch();
const OUT = 'docs/screenshots';

async function open({ width = 1440, height = 900, scale = 1, light = 'evening' } = {}) {
  const context = await browser.newContext({
    locale: 'nl-NL',
    viewport: { width, height },
    deviceScaleFactor: scale,
  });
  const page = await context.newPage();
  await page.goto(`${BASE_URL}?debug`);
  await page.waitForFunction(
    () => window.__radio?.world && window.__radio.tuner.stations.fm.length,
    null,
    { timeout: 60000 },
  );
  await page.evaluate((light) => window.__radio.world.setAmbience(light), light);
  return { context, page };
}

/** Switches on and tunes to the most-listened home station, then waits out the warm-up. */
async function playing(page, stop = 'hero') {
  await page.evaluate((stop) => {
    const a = window.__radio;
    const best = [...a.tuner.stations.fm].sort((x, y) => y.clicks - x.clicks)[0];
    a.tuneTo(best.khz);
    a.world.goTo(stop);
    return a.press('fm');
  }, stop);
  await page.waitForFunction(() => window.__radio.power.audio > 0.97, null, { timeout: 20000 });
  await page.waitForTimeout(2500);
}

const jpg = (png, out, quality = 86) => {
  execFileSync('magick', [png, '-quality', String(quality), out]);
  rmSync(png);
};

if (process.argv.includes('--demo')) {
  // Switch on, let the tubes warm, then tune across the band through the static.
  const { context, page } = await open({ width: 960, height: 600 });
  await page.addStyleTag({ content: '#status { display: none !important; }' });
  const dir = '.scratch/demo';
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // Two neighbouring stations, the pointer starting a little below the first.
  const targets = await page.evaluate(() => {
    const a = window.__radio;
    const fm = [...a.tuner.stations.fm].sort((x, y) => x.khz - y.khz);
    const i = Math.floor(fm.length * 0.35);
    const knobAt = (khz) => {
      a.tuneTo(khz);
      return a.tuner.knob;
    };
    const out = [knobAt(fm[i].khz), knobAt(fm[i + 1].khz)];
    a.tuneTo(fm[i].khz - 700);
    return out;
  });
  await page.waitForTimeout(2000);
  let n = 0;
  const frame = () => page.screenshot({ path: `${dir}/${String(n++).padStart(4, '0')}.png` });
  for (let i = 0; i < 5; i++) await frame();
  await page.evaluate(() => window.__radio.press('fm'));
  for (let i = 0; i < 34; i++) await frame();
  // Ease the knob onto each station, then listen for a moment.
  for (const target of targets) {
    for (let i = 0; i < 26; i++) {
      await page.evaluate((t) => {
        const a = window.__radio;
        a.turn(((t - a.tuner.knob) * 9) / 5);
      }, target);
      await frame();
    }
    for (let i = 0; i < 12; i++) await frame();
  }
  await context.close();
  execFileSync('sh', [
    '-c',
    `img2webp -loop 0 -lossy -q 62 -m 6 -d 110 ${dir}/*.png -o docs/demo.webp`,
  ]);
  await browser.close();
  process.exit(0);
}

for (const [name, light, stop] of [
  ['hero', 'evening', 'hero'],
  ['day', 'day', 'hero'],
  ['dial', 'evening', 'dial'],
  ['back', 'evening', 'back'],
]) {
  const { context, page } = await open({ light });
  await playing(page, stop);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  jpg(`${OUT}/${name}.png`, `${OUT}/${name}.jpg`);
  await context.close();
}

// VHF with DIGITAL down, on the furthest talk station, close up.
{
  const { context, page } = await open();
  await playing(page, 'dial');
  await page.evaluate(() => {
    const a = window.__radio;
    const far = [...a.tuner.stations.vhf].sort((x, y) => (y.km ?? 0) - (x.km ?? 0))[0];
    a.tuner.band = 'vhf';
    a.tuneTo(far.khz);
    return a.press('vhf').then(() => a.press('digital'));
  });
  await page.waitForFunction(() => window.__radio.receiver.link?.weights === 'full', null, {
    timeout: 20000,
  });
  // The change of weights breaks the lock for a moment.
  await page.waitForTimeout(3000);
  await page.waitForFunction(() => window.__radio.receiver.link.lock > 0, null, { timeout: 20000 });
  await page.screenshot({ path: `${OUT}/vhf.png` });
  jpg(`${OUT}/vhf.png`, `${OUT}/vhf.jpg`);
  await context.close();
}

// Phone.
{
  const { context, page } = await open({ width: 390, height: 844, scale: 2 });
  await playing(page, 'phone');
  await page.screenshot({ path: `${OUT}/phone.png` });
  jpg(`${OUT}/phone.png`, `${OUT}/phone.jpg`);
  await context.close();
}

// Link preview: the radio alone, no controls.
{
  const { context, page } = await open({ width: 1200, height: 630 });
  await playing(page);
  await page.addStyleTag({
    content: 'header, #caption, .strip, #status { display: none !important; }',
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: '.scratch/og.png' });
  jpg('.scratch/og.png', 'public/og.jpg', 84);
  await context.close();
}

// Photo mode: a path-traced still, given a minute to clear.
if ((process.env.BROWSER ?? 'chromium') === 'chromium') {
  const { context, page } = await open();
  await playing(page);
  await page.evaluate(() => window.__radio.togglePhoto());
  await page.addStyleTag({ content: '#status { display: none !important; }' });
  await page.waitForTimeout(60000);
  await page.screenshot({ path: `${OUT}/photo.png` });
  jpg(`${OUT}/photo.png`, `${OUT}/photo.jpg`, 90);
  await context.close();
}

await browser.close();
