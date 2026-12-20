// Frame rate with the set on and the dial lit, in the hero view. Headless browsers cap rAF at the
// display rate, so this catches a scene that cannot keep up, not small regressions.
import { assert, openApp, run, stationsLoaded } from './lib.js';

const MIN_FPS = Number(process.env.MIN_FPS ?? 40);

await run('perf', async (browser) => {
  const { page, context } = await openApp(browser);
  await stationsLoaded(page);
  await page.evaluate(() => window.__radio.press('fm'));
  await page.waitForTimeout(3000);
  const fps = await page.evaluate(
    () =>
      new Promise((done) => {
        let frames = 0;
        const start = performance.now();
        const tick = () => {
          frames++;
          if (performance.now() - start < 4000) requestAnimationFrame(tick);
          else done((frames * 1000) / (performance.now() - start));
        };
        requestAnimationFrame(tick);
      }),
  );
  console.log(`     ${fps.toFixed(1)} frames per second`);
  assert(fps >= MIN_FPS, `${fps.toFixed(1)} fps, below ${MIN_FPS}`);
  await context.close();
});
