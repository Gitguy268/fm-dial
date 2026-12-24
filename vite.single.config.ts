import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * The single-file build: the same source as the app, as one index.html that opens from file://
 * with a double-click. The model, textures, room and the worklets and Escher Lite are all inside it. Only
 * the stations come from outside, as they must (the Radio Browser directory and the streams), and
 * on a fast machine the full Escher weights.
 */

/** three.js logs through console.log and keeps URL comments in GLSL strings; neither belongs in a shipped file. */
function scrubThree(): Plugin {
  return {
    name: 'scrub-three',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('/node_modules/three/')) return null;
      return code
        .replace(/^[ \t]*\/\/[ \t]*https?:\/\/\S+[ \t]*$/gm, '')
        .replace(/console\.log\(/g, 'console.warn(');
    },
  };
}

/** Each worklet is its own chunk, reached by URL. Its code becomes a data: URL in place of that URL. */
function inlineWorklet(): Plugin {
  return {
    name: 'inline-worklet',
    enforce: 'post',
    generateBundle(_, bundle) {
      for (const [fileName, output] of Object.entries(bundle)) {
        if (!/(static|link)\.worklet-[\w-]+\.js$/.test(fileName)) continue;
        const code = output.type === 'chunk' ? output.code : String(output.source);
        const url = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
        delete bundle[fileName];
        for (const other of Object.values(bundle)) {
          if (other.type !== 'chunk') continue;
          const before = other.code;
          for (const quoted of [`\`${fileName}\``, `"./${fileName}"`, `"/${fileName}"`]) {
            other.code = other.code.split(quoted).join(JSON.stringify(url));
          }
          if (other.code === before && before.includes(fileName))
            this.error(`unrecognised reference to ${fileName}`);
        }
      }
    },
  };
}

/** The single file needs no canonical address and no file:// warning; its icon travels inside it. */
function singleFileHead(): Plugin {
  const svg = readFileSync(fileURLToPath(new URL('./public/favicon.svg', import.meta.url)), 'utf8');
  const icon = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  return {
    name: 'single-file-head',
    transformIndexHtml(html) {
      return html
        .replace(/\s*<link rel="(manifest|canonical|apple-touch-icon)"[^>]*>/g, '')
        .replace(/\s*<link rel="icon"[^>]*>/g, '')
        .replace(
          '</title>',
          `</title>\n    <link rel="icon" type="image/svg+xml" href="${icon}" />`,
        )
        .replace(/\s*<p id="file-notice"[\s\S]*?<\/p>\s*<script>[\s\S]*?<\/script>/, '');
    },
  };
}

/** Fails the build if anything is left outside the file, or debug output remains. */
function auditSingleFile(outDir: string): Plugin {
  return {
    name: 'audit-single-file',
    closeBundle(error) {
      if (error || !existsSync(outDir)) return;
      const files = readdirSync(outDir).filter((f) => !f.startsWith('._'));
      if (files.length !== 1 || files[0] !== 'index.html')
        this.error(`the single-file build must emit only index.html, not ${files.join(', ')}`);
      const html = readFileSync(`${outDir}/index.html`, 'utf8');
      const problems: string[] = [];
      if (/<script\b[^>]*\bsrc=/.test(html)) problems.push('an external <script src>');
      if (/<link\b[^>]*rel="(stylesheet|modulepreload)"/.test(html))
        problems.push('an external stylesheet or preload');
      if (/(src|href)="\.?\/?assets\//.test(html)) problems.push('a reference to assets/');
      for (const call of html.match(/console\.(log|debug|info)\(/g) ?? [])
        problems.push(`debug output: ${call}`);
      if (problems.length) this.error(`single file:\n  ${[...new Set(problems)].join('\n  ')}`);
    },
  };
}

const OUT_DIR = fileURLToPath(new URL('./dist-single', import.meta.url));

export default defineConfig({
  base: './',
  plugins: [
    scrubThree(),
    singleFileHead(),
    inlineWorklet(),
    viteSingleFile({ removeViteModuleLoader: true }),
    auditSingleFile(OUT_DIR),
  ],
  // Classic workers: Chromium starts no module worker from file://.
  worker: { format: 'iife' },
  build: {
    outDir: OUT_DIR,
    emptyOutDir: true,
    copyPublicDir: false,
    assetsInlineLimit: () => true,
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 12000,
  },
});
