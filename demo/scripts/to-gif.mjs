// Frames (or a video) → looping GIF with a per-video palette, using the ffmpeg binary bundled with Remotion.
// Prefer a PNG frame folder (`npm run frames`): an MP4 adds compression noise to every frame, and GIF then has to
// re-encode every pixel (roughly 1.5× larger files).
// Usage: node scripts/to-gif.mjs out/frames out/demo.gif [--width 960] [--fps 15] [--colors 128] [--dither bayer:bayer_scale=4]
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args.splice(i, 2)[1] : d; };
const width = opt('width', '960'), fps = opt('fps', '15'), colors = opt('colors', '128'), dither = opt('dither', 'bayer:bayer_scale=4');
const [input = 'out/frames', output = 'out/demo.gif'] = args;

const compositor = readdirSync('node_modules/@remotion').find(d => d.startsWith('compositor-'));
const ffmpeg = compositor && ['ffmpeg.exe', 'ffmpeg'].map(f => join('node_modules/@remotion', compositor, f)).find(existsSync);
if (!ffmpeg) throw new Error('Bundled ffmpeg not found; run npm install');

let source = ['-i', input];
if (statSync(input).isDirectory()) {
  const first = readdirSync(input).filter(f => f.endsWith('.png')).sort()[0];
  const [, prefix, digits] = /^(.*?)(\d+)\.png$/.exec(first);
  const { fps: rate } = JSON.parse(readFileSync('src/config.json', 'utf8'));
  source = ['-framerate', String(rate), '-start_number', String(Number(digits)), '-i', join(input, `${prefix}%0${digits.length}d.png`)];
}
const filters = `scale=${width}:-1:flags=lanczos,split[a][b];` +
  `[a]palettegen=stats_mode=diff:max_colors=${colors}[p];[b][p]paletteuse=dither=${dither}:diff_mode=rectangle`;
execFileSync(ffmpeg, ['-y', '-loglevel', 'error', ...source, '-filter_complex', filters, '-r', fps, '-loop', '0', output],
  { stdio: 'inherit' });
console.log(`GIF: ${output} · ${width}px · ${fps} fps · ${(statSync(output).size / 1e6).toFixed(1)} MB`);
