// Copies the current renders (and the composition source) to the private .local/ folder, so every attempt is kept.
// Usage: node scripts/archive.mjs [label]      → ../.local/demo-renders/<YYYY-MM-DD_HHMM>[_label]/
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const local = '../.local';
if (!existsSync(local)) {
  console.log('No .local/ folder next to demo/; renders not archived.');
  process.exit(0);
}
const now = new Date(), pad = n => String(n).padStart(2, '0');
const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
const label = process.argv[2] ? '_' + process.argv[2].replace(/[^\w-]+/g, '-') : '';
const target = join(local, 'demo-renders', stamp + label);
mkdirSync(target, { recursive: true });
const files = readdirSync('out').filter(f => /\.(gif|mp4)$/.test(f));
for (const f of files) copyFileSync(join('out', f), join(target, f));
copyFileSync('src/Demo.tsx', join(target, 'Demo.tsx.txt'));
console.log('Archived', files.join(', '), '→', target);
