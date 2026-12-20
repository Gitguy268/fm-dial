import './style.css';
import notice from '../NOTICE?raw';
import { App } from './app';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
document.querySelector('#notice')!.textContent = notice;

const app = new App(canvas);
app.controls.setCountryLabel(app.country);
app
  .start()
  .then(() => document.querySelector('#veil')!.classList.add('gone'))
  .catch((error: unknown) => {
    // No WebGL, or the model failed to load: the strip below still plays the radio.
    document.body.classList.add('flat');
    document.querySelector('#veil')!.classList.add('gone');
    app.controls.status(
      `The 3D radio could not start (${error instanceof Error ? error.message : String(error)}). The controls below still work.`,
    );
    app.startFlat();
  });

if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { __radio: app });
