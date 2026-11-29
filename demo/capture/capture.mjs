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

  // Reframe so the route sits left of the stats panel the animation draws on the right.
  const OS = config.mapOversample;
  await page.evaluate(async ({ tl, br }) => {
    const { getMap } = await import('/js/map.js'); // same module instance as the app
    const map = getMap(), box = document.querySelector('.leaflet-container').getBoundingClientRect();
    const r = [...document.querySelectorAll('.leaflet-container path')]
      .filter(p => p.getAttribute('stroke') === '#8df0ce').map(p => p.getBoundingClientRect())
      .sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const corner = (x, y) => map.containerPointToLatLng([x - box.left, y - box.top]);
    map.fitBounds(window.L.latLngBounds(corner(r.left, r.top), corner(r.right, r.bottom)),
      { paddingTopLeft: tl, paddingBottomRight: br, animate: false });
  }, { tl: [70 * OS, 130 * OS], br: [(config.panelWidth + 70) * OS, 70 * OS] });
  await page.waitForTimeout(3000);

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

  // Real numbers for the stats panel.
  manifest.stats = await page.evaluate(async () => {
    const get = async q => (await fetch('/api/' + q)).json();
    const [network, snapshot] = await Promise.all([get('routing/queries/network'), get('situation/queries/snapshot')]);
    const hazard = snapshot.hazards?.[0];
    return { zoneCounts: network.city?.zoneCounts, roadCount: network.city?.roadCount, revision: snapshot.revision,
      hazardProduct: hazard?.productId, hazardObservedAt: hazard?.observedAt };
  });

  await map.screenshot({ path: out('map-route.png') });

  // Hide what the animation draws itself: the route with its casing (same geometry) and the node-zone overlay
  // (city-nodes.svg, hair-thin ticks once stretched; flows/export_flows.py exports the nodes as points instead).
  // Returns the geographic bounds of the map element, so the animation can place model data on the capture.
  const prepare = () => page.evaluate(async () => {
    const paths = [...document.querySelectorAll('.leaflet-container path')];
    const ds = new Set(paths.filter(p => p.getAttribute('stroke') === '#8df0ce').map(p => p.getAttribute('d')));
    paths.filter(p => ds.has(p.getAttribute('d'))).forEach(p => { p.style.display = 'none'; });
    document.querySelectorAll('.leaflet-container img[src*="city-nodes"]').forEach(img => { img.style.display = 'none'; });
    const { getMap } = await import('/js/map.js');
    const map = getMap(), size = map.getSize();
    const nw = map.containerPointToLatLng([0, 0]), se = map.containerPointToLatLng([size.x, size.y]);
    return { west: nw.lng, north: nw.lat, east: se.lng, south: se.lat };
  });
  manifest.map.geo = await prepare();
  // Route points in geographic coordinates as well (the camera works in lon/lat).
  const g = manifest.map.geo;
  manifest.routeGeo = manifest.routes[0].points.map(([x, y]) =>
    [g.west + x / MAP_W * (g.east - g.west), g.north - y / MAP_H * (g.north - g.south)]);
  await map.screenshot({ path: out('map-base.png') });

  // Wide frame: the whole model window (bounds of the task 03 graph), again left of the panel.
  await page.evaluate(async ({ bounds, tl, br }) => {
    const { getMap } = await import('/js/map.js');
    getMap().fitBounds(window.L.latLngBounds([bounds[1], bounds[0]], [bounds[3], bounds[2]]),
      { paddingTopLeft: tl, paddingBottomRight: br, animate: false });
  }, { bounds: config.wideBounds, tl: [20 * OS, 20 * OS], br: [(config.panelWidth + 20) * OS, 20 * OS] });
  await page.waitForTimeout(3500);
  manifest.wide = { width: MAP_W, height: MAP_H, geo: await prepare() };
  await map.screenshot({ path: out('map-wide.png') });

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
const EN = {
  'Centrum informacji dla mieszkańców': 'Resident information centre',
  'Ćwiczenie': 'Exercise',
  'Ewakuacja': 'Evacuation',
  'Obszar ćwiczenia · Walencja': 'Exercise area · Valencia',
  'Aktywny alert powodziowy': 'Active flood alert',
  'Brak aktywnego alertu': 'No active alert',
  'Tutaj pojawi się komunikat dla mieszkańców.': 'Messages for residents will appear here.',
  'Jeśli potrzebujesz transportu, sprawdź informacje w sekcji pomocy.': 'Need transport? See the assistance section.',
  'Sprawdź pomoc w ewakuacji': 'Evacuation assistance',
  'Pomoc w ewakuacji': 'Assistance',
  'Punkt odbioru zostanie wyznaczony przez system na podstawie Twojego położenia.':
    'The system assigns a pickup point based on your location.',
  'Brak wyznaczonego punktu odbioru.': 'No pickup point assigned.',
  'Potwierdzenie wyjścia': 'Leaving the zone',
  'Zgłoś opuszczenie strefy, gdy już z niej wyjdziesz.': 'Report when you are out of the zone.',
  'Zgłoszenie jest zapisane w systemie koordynatora.': 'Your report is with the coordinator.',
  'Oczekuje na przyjęcie instrukcji': 'Waiting for you to accept instructions',
  'Przyjmij instrukcje': 'Accept instructions',
  'Instrukcje przyjęte': 'Instructions accepted',
  'Zgłoś rozpoczęcie ewakuacji': 'I am leaving now',
  'Ewakuacja rozpoczęta': 'Evacuation started',
  'Zgłoś opuszczenie strefy': 'I am out of the zone',
  'System przyjął zgłoszenie opuszczenia strefy.': 'Exit confirmed.',
};
for (const [name, s] of Object.entries(states)) {
  const page = await browser.newPage({ bypassCSP: true, viewport: PHONE, deviceScaleFactor: 3 });
  // Stop the 5 s refresh so it cannot re-render Polish text between translation and screenshot.
  await page.addInitScript(() => { window.setInterval = () => 0; });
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
  // English slide: translate the visible Polish strings in place (the app itself stays Polish).
  const untranslated = await page.evaluate(dict => {
    const left = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const text = node.textContent.trim();
      if (!text || node.parentElement.closest('[hidden], .demo-panel, #route-panel, select')) continue;
      const meta = /^Komunikat ćwiczeniowy CASSINI · (\d+) paź (\d{4}), (\d+:\d+) UTC$/.exec(text);
      if (dict[text]) node.textContent = dict[text];
      else if (meta) node.textContent = `CASSINI exercise message · ${meta[1]} Oct ${meta[2]}, ${meta[3]} UTC`;
      else if (/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]|\b(i|w|z|na|do|się)\b/.test(text)) left.push(text);
    }
    return left;
  }, EN);
  if (untranslated.length) console.warn(name, 'untranslated:', untranslated);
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
