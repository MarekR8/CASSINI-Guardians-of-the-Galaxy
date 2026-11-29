// MP4 → looping GIF with a per-video palette, using the ffmpeg binary bundled with Remotion (no separate install).
// Usage: node scripts/to-gif.mjs out/demo.mp4 out/demo.gif [--width 960] [--fps 12] [--colors 128] [--dither bayer:bayer_scale=4]
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args.splice(i, 2)[1] : d; };
const width = opt('width', '960'), fps = opt('fps', '12'), colors = opt('colors', '128'), dither = opt('dither', 'bayer:bayer_scale=4');
const [input = 'out/demo.mp4', output = 'out/demo.gif'] = args;

const compositor = readdirSync('node_modules/@remotion').find(d => d.startsWith('compositor-'));
const ffmpeg = compositor && ['ffmpeg.exe', 'ffmpeg'].map(f => join('node_modules/@remotion', compositor, f)).find(existsSync);
if (!ffmpeg) throw new Error('Bundled ffmpeg not found; run npm install');

const filters = `scale=${width}:-1:flags=lanczos,split[a][b];` +
  `[a]palettegen=stats_mode=diff:max_colors=${colors}[p];[b][p]paletteuse=dither=${dither}:diff_mode=rectangle`;
execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', input, '-filter_complex', filters, '-r', fps, '-loop', '0', output],
  { stdio: 'inherit' });
console.log(`GIF: ${output} · ${width}px · ${fps} fps · ${(statSync(output).size / 1e6).toFixed(1)} MB`);
