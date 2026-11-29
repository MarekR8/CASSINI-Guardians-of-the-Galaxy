// Captures real app assets for the animation into public/captures/.
// Dashboard: drives the running Valencia demo through presentation steps 1, 3 and 4 (live services).
// Resident phone: renders the real /resident/ page with mocked API answers, because Management has no
// Valencia cases (alerts and case progress exist only in the sample scenario). All mocked data is synthetic.
//
// Usage: python scripts/offline_demo.py --data <fresh dir>   (repo root, separate terminal)
//        npm run capture [-- --base http://127.0.0.1:5080]
import { chromium } from 'playwright';
import { mkdir, writeFile, readFile } from 'node:fs/promises';

const arg = name => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null; };
const BASE = arg('base') ?? 'http://127.0.0.1:5080';
const OUT = new URL('../public/captures/', import.meta.url);
const config = JSON.parse(await readFile(new URL('../src/config.json', import.meta.url)));
await mkdir(OUT, { recursive: true });
const out = name => new URL(name, OUT).pathname.replace(/^\/([A-Za-z]:)/, '$1');

// Map is captured at the composition aspect ratio, oversampled so the camera can zoom in.
const MAP_W = Math.round(config.width * config.mapOversample);
const MAP_H = Math.round(config.height * config.mapOversample);

const browser = await chromium.launch();
const manifest = { capturedAt: new Date().toISOString(), base: BASE, map: { width: MAP_W, height: MAP_H } };

// ---------- Dashboard (live) ----------
{
  const page = await browser.newPage({ bypassCSP: true, viewport: { width: MAP_W + 600, height: Math.max(1080, MAP_H + 400) } });
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.screenshot({ path: out('dashboard-top.png') });
  // Resize the map to the composition aspect; Leaflet picks the new size up on window resize.
  await page.addStyleTag({ content: `.leaflet-container{width:${MAP_W}px!important;height:${MAP_H}px!important}` });
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await page.click('#presentation-toggle');
  const ids = await page.$$eval('[data-step-id]', els => els.map(e => e.dataset.stepId));
  for (const id of ['situation', 'city-route', 'distribution']) {
    if (!ids.includes(id)) throw new Error('Missing presentation step ' + id + ' (have: ' + ids.join(',') + ')');
    await page.click(`[data-step-id="${id}"]`);
    await page.click('#presentation-next');
    await page.waitForFunction(s => ['done', 'blocked', 'error'].includes(
      document.querySelector(`[data-step-id="${s}"]`)?.dataset.stepStatus), id, { timeout: 90000 });
    const status = await page.$eval(`[data-step-id="${id}"]`, e => e.dataset.stepStatus);
    console.log('step', id, status);
    if (status !== 'done') throw new Error('Step ' + id + ' ended as ' + status);
  }
  await page.waitForTimeout(3000); // tiles, imagery and route rendering
  const map = await page.$('.leaflet-container');
  await page.addStyleTag({ content: '.leaflet-control-container,.map-navigation,.map-north,[class*=badge]{display:none!important}' });

  // Route polylines (current route colour #8df0ce), sampled in map-element pixels.
  manifest.routes = await page.evaluate(() => {
    const box = document.querySelector('.leaflet-container').getBoundingClientRect();
    return [...document.querySelectorAll('.leaflet-container path')]
      .filter(p => p.getAttribute('stroke') === '#8df0ce' && p.getTotalLength() > 20)
      .map(p => {
        const ctm = p.getScreenCTM(), len = p.getTotalLength(), pts = [];
        for (let i = 0; i <= 160; i++) {
          const q = p.getPointAtLength(len * i / 160);
          pts.push([+(q.x * ctm.a + q.y * ctm.c + ctm.e - box.left).toFixed(1),
            +(q.x * ctm.b + q.y * ctm.d + ctm.f - box.top).toFixed(1)]);
        }
        return { className: p.getAttribute('class'), length: len, points: pts };
      })
      .sort((a, b) => b.length - a.length);
  });
  if (!manifest.routes.length) throw new Error('No route polyline found on the map after step 4');

  await map.screenshot({ path: out('map-route.png') });
  // Hide the route and its casing (same geometry) so the animation can draw it itself.
  await page.evaluate(() => {
    const paths = [...document.querySelectorAll('.leaflet-container path')];
    const ds = new Set(paths.filter(p => p.getAttribute('stroke') === '#8df0ce').map(p => p.getAttribute('d')));
    paths.filter(p => ds.has(p.getAttribute('d'))).forEach(p => { p.style.display = 'none'; });
  });
  await map.screenshot({ path: out('map-base.png') });

  const result = await page.$('.presentation-result');
  if (result) await result.screenshot({ path: out('result-card.png') });
  manifest.resultText = result ? await result.innerText() : null;
  await page.close();
}

// ---------- Resident phone (real UI, mocked API state) ----------
const PHONE = { width: 390, height: 844 };
const alert = { alertId: 'alert-demo', observedAt: '2024-10-29T19:12:00Z', area: 'Walencja' }; // synthetic
const states = {
  'phone-calm': { alerts: [], progress: 'Open' },
  'phone-alert': { alerts: [alert], progress: 'Open' },
  'phone-ack': { alerts: [alert], progress: 'Acknowledged' },
  'phone-moving': { alerts: [alert], progress: 'Moving' },
  'phone-exit': { alerts: [alert], progress: 'ExitConfirmed' },
};
for (const [name, s] of Object.entries(states)) {
  const page = await browser.newPage({ bypassCSP: true, viewport: PHONE, deviceScaleFactor: 3 });
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\//, '');
    const body = {
      'routing/queries/network': { scenario: 'valencia', nodes: [], segments: [], exits: [] },
      'management/queries/incident': { incidentId: 'incident-demo', alerts: s.alerts, cases: [
        { caseId: 'case-14', name: 'Mieszkaniec (syntetyczny)', node: 'n', mobility: 'Walking',
          progress: s.progress, version: 1, positionObservedAt: null }] },
      'dispatch/queries/assignments': { requests: [], assignments: [] },
      'situation/queries/snapshot': { closedSegments: [] },
    }[path];
    return body ? route.fulfill({ json: body }) : route.fulfill({ status: 404, json: {} });
  });
  await page.goto(BASE + '/resident/', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.getElementById('alert-title').textContent !== 'Sprawdzamy komunikaty');
  // The page disables the button outside sample scenarios; enable it so the capture shows the live affordance.
  await page.addStyleTag({ content: '.demo-panel{display:none!important}' });
  await page.evaluate(() => { document.getElementById('progress').disabled = false; });
  await page.screenshot({ path: out(name + '.png'), fullPage: true });
  manifest[name + 'Height'] = await page.evaluate(() => document.documentElement.scrollHeight);
  // Button position (CSS px) for the tap animation.
  manifest[name] = await page.evaluate(() => {
    const r = document.getElementById('progress').getBoundingClientRect();
    return { button: { x: r.x + r.width / 2, y: r.y + r.height / 2, visible: r.height > 0 } };
  });
  await page.close();
}
manifest.phone = PHONE;

await writeFile(OUT.pathname.replace(/^\/([A-Za-z]:)/, '$1') + 'manifest.json', JSON.stringify(manifest, null, 2));
await browser.close();
console.log('Captured to public/captures/ · routes:', manifest.routes.length,
  '· start px:', manifest.routes[0].points[0], '· end px:', manifest.routes[0].points.at(-1));
