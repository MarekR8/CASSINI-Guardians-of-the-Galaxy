import React, { useLayoutEffect, useRef } from 'react';
import { AbsoluteFill, Easing, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import config from './config.json';
import manifest from '../public/captures/manifest.json';
import flows from '../public/captures/flows.json';

// ---------- Storyboard (frames at config.fps) ----------
// Edit these to retime the loop. Every scene derives from the frame number, so scrubbing in Studio is exact.
export const T = {
  notify: 12,        // notification drops in on the lock screen
  tapNotify: 62,     // tap on the notification
  appIn: 74,         // resident app opens (real UI capture)
  scroll: [100, 135],
  tapAck: 152,       // tap "Accept instructions"
  acked: 162,        // capture with progress = Acknowledged
  sheet: [195, 220], // instruction sheet slides up (composed card)
  morph: [290, 355], // phone flies to its node on the coordinator map
  merge: [358, 400], // the resident's dot shrinks into an ordinary particle and joins the flow
  zoom: [400, 485],  // camera pulls out to the whole model area
  roads: [405, 525], // congestion colours spread out from the resident's node
  panel: [440, 472], // stats panel slides in
  fadeOut: 755,
  end: 780,
};
export const DURATION = T.end;

const { width: W, height: H, panelWidth: PANEL } = config;
const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const ease = (f: number, range: number[], e = Easing.inOut(Easing.cubic)) => interpolate(f, range, [0, 1], { ...clamp, easing: e });
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

// ---------- Data from the capture (dashboard + resident app) ----------
const route = manifest.routes[0].points as [number, number][];   // map-base pixels, for the phone's route card
const [start, finish] = [route[0], route[route.length - 1]];
const routeGeo = manifest.routeGeo as [number, number][];         // the same route in lon/lat
const stats = (manifest.stats ?? {}) as { zoneCounts?: { hazard: number; safe: number }; revision?: number; hazardObservedAt?: string };
// The dashboard result is in Polish; only the numbers are taken from it.
const result = (manifest.resultText ?? '') as string;
const num = (s?: string) => (s ? Number(s.replace(/[^\d]/g, '')) : NaN);
const drawn = /Wylosowano:\s*\S+\s+\S+\s+(\w+)\s*·\s*(\d+)\s*min/.exec(result);
const destination = 'Point ' + (drawn?.[1] ?? 'C');
const travel = drawn ? '≈ ' + Math.round(Number(drawn[2]) / 5) * 5 + ' min on foot' : '';
const people = num(/szacunek ([\d\s  ]+) os/.exec(result)?.[1]);
const observed = stats.hazardObservedAt
  ? new Date(stats.hazardObservedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';

// ---------- Data from the evacuation model (flows/export_flows.py) ----------
type Geo = [number, number];
const summary = flows.summary as {
  roadsCarrying: number; roadsOverCapacity: number; peakRatio: number; waves: number;
  people: { estimated: number; routed: number }; clearanceMinutes: { p50: number; p95: number };
  shelters: { id: string; capacity: number; expectedLoad: number }[];
};
const roads = flows.roads as { g: Geo[]; r: number; f: number }[];
const streams = (flows.streams as { g: Geo[]; t: number[]; w: number }[]).filter(s => s.t[s.t.length - 1] > 0);
const geoNodes = flows.nodes as { hazard: Geo[]; safe: Geo[] };

// ---------- Phone ----------
const PK = 1.04;                          // CSS px → frame px for the 390×844 capture
const STATUS = 44;                        // status bar above the captured page
const PW = manifest.phone.width * PK, PH = manifest.phone.height * PK + STATUS;
const BEZEL = 14;
const NODE = 40;                          // final size of the phone-turned-node marker

const StatusBar: React.FC<{ dark?: boolean }> = ({ dark }) => (
  <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: STATUS, display: 'flex', alignItems: 'center',
    justifyContent: 'space-between', padding: '4px 30px 0', fontSize: 15, fontWeight: 600, zIndex: 5,
    color: '#e8f3f0', background: dark ? 'transparent' : '#143c34', fontFamily: 'Segoe UI, system-ui, sans-serif' }}>
    <span>{dark ? '' : '20:12'}</span><span style={{ letterSpacing: 2 }}>▮▮▮ ◔</span>
  </div>
);

const Ripple: React.FC<{ x: number; y: number; at: number }> = ({ x, y, at }) => {
  const f = useCurrentFrame() - at;
  if (f < 0 || f > 22) return null;
  const r = interpolate(f, [0, 22], [10, 64], { easing: Easing.out(Easing.quad) });
  return <div style={{ position: 'absolute', left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: '50%',
    background: 'rgba(20,60,50,.25)', border: '3px solid rgba(20,60,50,.5)', opacity: interpolate(f, [0, 22], [1, 0]) }} />;
};

const LockScreen: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const drop = spring({ frame: frame - T.notify, fps, config: { damping: 14 } });
  return (
    <AbsoluteFill style={{ background: 'linear-gradient(160deg,#0d2b33,#14353a 45%,#0a1a1f)', color: '#e8f3f0',
      fontFamily: 'Segoe UI, system-ui, sans-serif' }}>
      <div style={{ textAlign: 'center', marginTop: 90, fontSize: 84, fontWeight: 300 }}>20:12</div>
      <div style={{ textAlign: 'center', fontSize: 19, opacity: .8 }}>Tuesday, 29 October</div>
      <div style={{ position: 'absolute', left: 14, right: 14, top: 250 + (1 - drop) * -140, opacity: drop,
        background: 'rgba(250,250,245,.94)', color: '#123', borderRadius: 22, padding: '14px 16px',
        boxShadow: '0 10px 30px rgba(0,0,0,.35)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: '#3b5550' }}>
          <span style={{ width: 22, height: 22, borderRadius: 6, background: '#143c34', color: '#fff', fontWeight: 700,
            display: 'grid', placeItems: 'center', fontSize: 13 }}>C</span>CASSINI · now
          <span style={{ marginLeft: 'auto', fontSize: 11, padding: '2px 6px', borderRadius: 6, background: '#f3e2b0' }}>EXERCISE</span>
        </div>
        <div style={{ fontWeight: 700, fontSize: 19, marginTop: 8 }}>⚠ Flood alert · Valencia</div>
        <div style={{ fontSize: 16, marginTop: 4, lineHeight: 1.35 }}>Leave the flood zone. Tap for your route.</div>
      </div>
      <Ripple x={PW / 2} y={310} at={T.tapNotify} />
      <StatusBar dark />
    </AbsoluteFill>
  );
};

const AppScreen: React.FC = () => {
  const frame = useCurrentFrame();
  const btn = manifest['phone-alert'].button;
  const maxScroll = (manifest['phone-alertHeight'] ?? manifest.phone.height) - manifest.phone.height;
  const target = Math.min(maxScroll, Math.max(0, btn.y - manifest.phone.height * 0.72));
  const scroll = target * ease(frame, T.scroll);
  const ack = ease(frame, [T.acked, T.acked + 8]);
  const shot = (name: string, opacity = 1) => <Img src={staticFile('captures/' + name + '.png')}
    style={{ position: 'absolute', width: PW, top: STATUS - scroll * PK, opacity }} />;
  return (
    <AbsoluteFill style={{ background: '#f5f2ec', overflow: 'hidden' }}>
      {shot('phone-alert')}
      {shot('phone-ack', ack)}
      <Ripple x={btn.x * PK} y={STATUS + (btn.y - scroll) * PK} at={T.tapAck} />
      <StatusBar />
      <InstructionSheet />
    </AbsoluteFill>
  );
};

// Composed card: the resident app has no Valencia route screen yet, so the route comes from the dashboard capture.
const xs = route.map(p => p[0]), ys = route.map(p => p[1]);
const bbox = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
const InstructionSheet: React.FC = () => {
  const frame = useCurrentFrame();
  const t = ease(frame, T.sheet, Easing.out(Easing.cubic));
  if (t <= 0) return null;
  const mw = PW - 40, mh = 250, pad = 60;
  const s = Math.min(mw / (bbox.x1 - bbox.x0 + pad * 2), mh / (bbox.y1 - bbox.y0 + pad * 2));
  const ox = (mw - (bbox.x1 - bbox.x0) * s) / 2 - bbox.x0 * s, oy = (mh - (bbox.y1 - bbox.y0) * s) / 2 - bbox.y0 * s;
  const pts = route.map(([x, y]) => `${ox + x * s},${oy + y * s}`).join(' ');
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, transform: `translateY(${(1 - t) * 105}%)`,
      background: '#fffdf8', borderRadius: '26px 26px 0 0', padding: '18px 20px 30px', boxShadow: '0 -12px 40px rgba(0,0,0,.25)',
      fontFamily: 'Segoe UI, system-ui, sans-serif', color: '#163a31' }}>
      <div style={{ width: 44, height: 5, borderRadius: 3, background: '#cfd8d3', margin: '0 auto 14px' }} />
      <div style={{ fontSize: 13, letterSpacing: 1, color: '#527067', fontWeight: 700 }}>YOUR ROUTE</div>
      <div style={{ fontSize: 28, fontWeight: 800, marginTop: 4 }}>{destination}</div>
      {travel && <div style={{ fontSize: 17, marginTop: 2, color: '#365a50' }}>{travel}</div>}
      <div style={{ position: 'relative', width: mw, height: mh, marginTop: 14, borderRadius: 16, overflow: 'hidden', background: '#123' }}>
        <Img src={staticFile('captures/map-base.png')} style={{ position: 'absolute', left: ox, top: oy,
          width: manifest.map.width * s, filter: 'saturate(.8)' }} />
        <svg width={mw} height={mh} style={{ position: 'absolute' }}>
          <polyline points={pts} fill="none" stroke="#2f8f6b" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
          <circle cx={ox + start[0] * s} cy={oy + start[1] * s} r={9} fill="#fbd47e" stroke="#12232a" strokeWidth={3} />
          <circle cx={ox + finish[0] * s} cy={oy + finish[1] * s} r={9} fill="#8df0ce" stroke="#12232a" strokeWidth={3} />
        </svg>
      </div>
      <div style={{ fontSize: 12, marginTop: 10, color: '#6a7d77' }}>Exercise data · simulated destination</div>
    </div>
  );
};

const PhoneContent: React.FC = () => {
  const frame = useCurrentFrame();
  const app = ease(frame, [T.appIn, T.appIn + 12]);
  return (
    <AbsoluteFill>
      <LockScreen />
      <AbsoluteFill style={{ opacity: app, transform: `scale(${lerp(0.92, 1, app)})` }}><AppScreen /></AbsoluteFill>
    </AbsoluteFill>
  );
};

// ---------- Geographic camera ----------
// z = 1: the close-up capture (map-base.png) fills the frame. The wide capture (map-wide.png) is the whole model area.
const B = manifest.map.geo as { west: number; east: number; north: number; south: number };
const WG = manifest.wide.geo as typeof B;
const PX_LON = W / (B.east - B.west), PX_LAT = H / (B.north - B.south);
type Cam = { lon: number; lat: number; z: number };
const centre = (g: typeof B): Cam => ({ lon: (g.west + g.east) / 2, lat: (g.north + g.south) / 2, z: 1 });
const K0: Cam = { lon: routeGeo[0][0], lat: routeGeo[0][1], z: 1.8 };   // phone scenes: blurred close-up
const K1: Cam = centre(B);                                              // phone lands on its node
const K2: Cam = { ...centre(WG), z: (B.east - B.west) / (WG.east - WG.west) }; // whole model area

function camAt(frame: number): Cam {
  const m = ease(frame, T.morph), zo = ease(frame, T.zoom);
  let c: Cam = { lon: lerp(K0.lon, K1.lon, m), lat: lerp(K0.lat, K1.lat, m), z: Math.exp(lerp(Math.log(K0.z), Math.log(K1.z), m)) };
  if (zo > 0) c = { lon: lerp(c.lon, K2.lon, zo), lat: lerp(c.lat, K2.lat, zo), z: Math.exp(lerp(Math.log(c.z), Math.log(K2.z), zo)) };
  // Keep the close-up capture covering the frame while it is the only image (before the pull-out).
  if (zo === 0) {
    const hw = W / 2 / (PX_LON * c.z), hh = H / 2 / (PX_LAT * c.z);
    c.lon = Math.min(B.east - hw, Math.max(B.west + hw, c.lon));
    c.lat = Math.min(B.north - hh, Math.max(B.south + hh, c.lat));
  }
  return c;
}
const projector = (c: Cam) => ([lon, lat]: Geo): [number, number] =>
  [W / 2 + (lon - c.lon) * PX_LON * c.z, H / 2 - (lat - c.lat) * PX_LAT * c.z];
const placed = (c: Cam, g: typeof B) => {
  const p = projector(c), [x0, y0] = p([g.west, g.north]), [x1, y1] = p([g.east, g.south]);
  return { left: x0, top: y0, width: x1 - x0, height: y1 - y0 };
};

// ---------- Flow layer (canvas) ----------
const C = { ink: '#e8f3f0', dim: '#9fb6b3', line: 'rgba(255,255,255,.08)', accent: '#8df0ce', hazard: '#ffc270', safe: '#72dfaa',
  resident: '#fbd47e', particle: '#f4fbf7' };
// Volume/capacity bands, as in the model's BPR congestion.
const BANDS: [number, string, string][] = [[1, '#5fd3a0', '< 1×'], [2, '#f2d16b', '1–2×'], [4, '#ff9a4d', '2–4×'], [Infinity, '#ff4f5e', '> 4×']];
const band = (r: number) => BANDS.find(([limit]) => r < limit)![1];
const SPEED = 42;          // model seconds per frame (time-lapse)
const PARTICLES = 2600;

const startGeo = routeGeo[0];
const roadInfo = roads.map(r => {
  const [lon, lat] = r.g[Math.floor(r.g.length / 2)];
  return { ...r, color: band(r.r), dist: Math.hypot((lon - startGeo[0]) * Math.cos(lat * Math.PI / 180), lat - startGeo[1]) };
});
const maxDist = Math.max(...roadInfo.map(r => r.dist));
const totalWeight = streams.reduce((s, x) => s + x.w, 0);
let seed = 11; const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const particles = streams.flatMap((s, i) => {
  const n = Math.max(1, Math.round(PARTICLES * s.w / totalWeight));
  return Array.from({ length: n }, () => ({ stream: i, offset: rand() * s.t[s.t.length - 1] }));
});
function along(s: { g: Geo[]; t: number[] }, tau: number): Geo {
  let lo = 0, hi = s.t.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (s.t[mid] <= tau) lo = mid; else hi = mid; }
  const span = s.t[hi] - s.t[lo] || 1, k = Math.min(1, Math.max(0, (tau - s.t[lo]) / span));
  return [lerp(s.g[lo][0], s.g[hi][0], k), lerp(s.g[lo][1], s.g[hi][1], k)];
}
// The resident's own particle walks its route at the same time-lapse pace (route time from the card).
const residentSeconds = (drawn ? Number(drawn[2]) : 60) * 60;
const residentStream = { g: routeGeo, t: routeGeo.map((_, i) => residentSeconds * i / (routeGeo.length - 1)) };

const FlowCanvas: React.FC = () => {
  const frame = useCurrentFrame();
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = ref.current!.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);
    const cam = camAt(frame), p = projector(cam);
    const z = cam.z, dotsIn = ease(frame, [T.morph[0] + 30, T.morph[1] + 5]), flowIn = ease(frame, [T.merge[0], T.merge[1]]);
    // Road nodes: orange in the flood zone, green outside; they step back once the flows take over.
    if (dotsIn > 0) {
      const fade = lerp(1, .45, ease(frame, T.roads));
      const r = Math.max(1.3, 3.2 * Math.sqrt(z));
      for (const [list, color, alpha] of [[geoNodes.safe, C.safe, .7], [geoNodes.hazard, C.hazard, 1]] as const) {
        ctx.fillStyle = color; ctx.globalAlpha = dotsIn * fade * alpha;
        for (const g of list) { const [x, y] = p(g); if (x > -5 && y > -5 && x < W + 5 && y < H + 5) ctx.fillRect(x - r / 2, y - r / 2, r, r); }
      }
    }
    // Congestion: roads light up outwards from the resident's node.
    const spread = ease(frame, T.roads, Easing.out(Easing.quad));
    if (spread > 0) {
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const road of roadInfo) {
        const a = Math.min(1, Math.max(0, (spread * maxDist * 1.15 - road.dist) / (maxDist * .12)));
        if (a <= 0) continue;
        ctx.globalAlpha = a * .9; ctx.strokeStyle = road.color;
        ctx.lineWidth = Math.max(1.6, Math.min(5, 1 + Math.log10(road.f + 1) * .9) * Math.sqrt(z) * 1.5);
        ctx.beginPath();
        road.g.forEach((g, i) => { const [x, y] = p(g); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
        ctx.stroke();
      }
    }
    // People: particles moving along the model's main flows, slower where roads are congested.
    if (flowIn > 0) {
      const t = (frame - T.merge[0]) * SPEED, size = Math.max(3, 3.8 * Math.sqrt(z));
      const [rx, ry] = p(startGeo);
      ctx.fillStyle = C.particle;
      for (const pt of particles) {
        const s = streams[pt.stream], len = s.t[s.t.length - 1];
        const tau = (pt.offset + t) % len, edge = Math.min(tau, len - tau) / (len * .04);
        const [x, y] = p(along(s, tau));
        if (x < -4 || y < -4 || x > W + 4 || y > H + 4) continue;
        // Close to the resident at first, then everywhere: the flow appears around them.
        const near = Math.hypot(x - rx, y - ry) < lerp(40, 2 * W, flowIn) ? 1 : 0;
        ctx.globalAlpha = Math.min(1, edge) * near * .95;
        ctx.fillRect(x - size / 2, y - size / 2, size, size);
      }
    }
    // The resident: a yellow node that shrinks into an ordinary particle and walks on, indistinguishable.
    if (frame >= T.morph[1]) {
      const k = ease(frame, T.merge);
      const tau = Math.max(0, frame - T.merge[0]) * SPEED;
      const [x, y] = p(along(residentStream, Math.min(tau, residentSeconds)));
      const size = Math.max(3, 3.8 * Math.sqrt(z));
      const r = lerp(NODE / 2, size / 2, k);
      ctx.globalAlpha = 1;
      if (k < 1) {
        const ring = ease(frame, [T.merge[0], T.merge[0] + 30], Easing.out(Easing.quad));
        ctx.strokeStyle = C.resident; ctx.lineWidth = 3; ctx.globalAlpha = 1 - ring;
        ctx.beginPath(); ctx.arc(x, y, NODE / 2 + ring * 60, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.fillStyle = k < .5 ? C.resident : C.particle;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        if (k < .6) { ctx.strokeStyle = '#12232a'; ctx.lineWidth = 4 * (1 - k); ctx.stroke(); }
      } else {
        ctx.fillStyle = C.particle; ctx.globalAlpha = .95; ctx.fillRect(x - size / 2, y - size / 2, size, size);
      }
    }
    ctx.globalAlpha = 1;
  }, [frame]);
  return <canvas ref={ref} width={W} height={H} style={{ position: 'absolute', left: 0, top: 0 }} />;
};

// ---------- Coordinator stats panel (city level: no individual is singled out) ----------
const Section: React.FC<{ title: string; note?: string; at: number; children: React.ReactNode }> = ({ title, note, at, children }) => {
  const o = ease(useCurrentFrame(), [at, at + 15]);
  return <div style={{ marginTop: 20, opacity: o, transform: `translateY(${(1 - o) * 12}px)` }}>
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 15, fontWeight: 700, letterSpacing: .8,
      color: C.dim, textTransform: 'uppercase' }}>{title}{note && <span style={{ fontSize: 12, fontWeight: 600, letterSpacing: .3,
      textTransform: 'none', color: '#7f9894' }}>{note}</span>}</div>
    {children}
  </div>;
};

const Kpi: React.FC<{ value: number; prefix?: string; suffix?: string; label: string; at: number; color?: string }> =
  ({ value, prefix = '', suffix = '', label, at, color = C.ink }) => {
    const t = ease(useCurrentFrame(), [at, at + 30], Easing.out(Easing.cubic));
    return <div style={{ background: 'rgba(255,255,255,.04)', border: `1px solid ${C.line}`, borderRadius: 12, padding: '12px 14px' }}>
      <div style={{ fontSize: 29, fontWeight: 800, color, lineHeight: 1.1 }}>{prefix}{fmt(value * t)}{suffix}</div>
      <div style={{ fontSize: 14.5, color: C.dim, marginTop: 4, lineHeight: 1.25 }}>{label}</div>
    </div>;
  };

const Bar: React.FC<{ label: string; value: number; max: number; text: string; at: number; color: string }> =
  ({ label, value, max, text, at, color }) => {
    const t = ease(useCurrentFrame(), [at, at + 28], Easing.out(Easing.cubic));
    return <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 7, fontSize: 16 }}>
      <span style={{ width: 62 }}>{label}</span>
      <div style={{ flex: 1, height: 11, borderRadius: 6, background: 'rgba(255,255,255,.08)' }}>
        <div style={{ width: `${Math.min(1, value / max) * 100 * t}%`, height: '100%', borderRadius: 6, background: color }} />
      </div>
      <span style={{ width: 82, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{text}</span>
    </div>;
  };

const StatsPanel: React.FC = () => {
  const frame = useCurrentFrame();
  const t = ease(frame, T.panel, Easing.out(Easing.cubic));
  if (t <= 0) return null;
  const s0 = T.panel[1];
  const feed: [number, string, string][] = [
    [s0 + 70, '20:12', 'Flood alert sent · EWSS (simulated)'],
    [s0 + 85, '20:13', `${fmt(summary.people.routed)} people routed in ${summary.waves} waves`],
    [s0 + 100, '20:14', 'Congestion priced in, loads rebalanced'],
  ];
  return (
    <div style={{ position: 'absolute', top: 0, right: 0, width: PANEL, height: H, transform: `translateX(${(1 - t) * (PANEL + 40)}px)`,
      background: 'rgba(11,22,26,.96)', borderLeft: `1px solid ${C.line}`, boxShadow: '-20px 0 60px rgba(0,0,0,.4)',
      padding: '28px 28px', color: C.ink, fontFamily: 'Segoe UI, system-ui, sans-serif' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ fontSize: 22, fontWeight: 800 }}>Valencia · flood</span>
        <span style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 700, padding: '4px 9px', borderRadius: 999,
          color: C.accent, border: `1px solid ${C.accent}55` }}>● OFFLINE · rev {stats.revision ?? 0}</span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 16 }}>
        <Kpi value={Number.isFinite(people) ? people : summary.people.estimated} prefix="≈ " label="people in flooded area (GHSL est.)" at={s0} color={C.hazard} />
        <Kpi value={summary.people.routed} label="people with a route" at={s0 + 5} color={C.accent} />
        <Kpi value={summary.clearanceMinutes.p50} suffix=" min" label="median time to leave the zone" at={s0 + 10} />
        <Kpi value={summary.roadsOverCapacity} label="road segments over walking capacity" at={s0 + 15} color="#ff9a4d" />
      </div>

      <Section title="Shelter load" note="simulated shelters" at={s0 + 22}>
        {summary.shelters.map((s, i) => {
          const full = s.expectedLoad / s.capacity;
          return <Bar key={s.id} label={'Point ' + s.id.replace('shelter-', '').toUpperCase()} value={s.expectedLoad} max={s.capacity}
            at={s0 + 26 + i * 4} text={Math.round(full * 100) + '% full'} color={full > .9 ? C.hazard : C.accent} />;
        })}
      </Section>

      <Section title="Road load" note="flow ÷ walking capacity" at={s0 + 50}>
        <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
          {BANDS.map(([, color, label]) => <div key={label} style={{ flex: 1 }}>
            <div style={{ height: 8, borderRadius: 4, background: color }} />
            <div style={{ fontSize: 14, marginTop: 5, color: C.dim }}>{label}</div>
          </div>)}
        </div>
        <div style={{ display: 'flex', gap: 16, marginTop: 8, fontSize: 14, color: C.dim }}>
          <span><span style={{ color: C.particle }}>■</span> people moving</span>
          <span><span style={{ color: C.hazard }}>■</span> node in flood zone</span>
          <span><span style={{ color: C.safe }}>■</span> outside</span>
        </div>
      </Section>

      <Section title="Live feed" at={s0 + 64}>
        {feed.map(([at, time, text], i) => {
          const o = ease(frame, [at, at + 12]);
          return <div key={i} style={{ display: 'flex', gap: 12, marginTop: 9, fontSize: 16, opacity: o, transform: `translateX(${(1 - o) * 16}px)` }}>
            <span style={{ color: C.dim, fontVariantNumeric: 'tabular-nums' }}>{time}</span><span>{text}</span>
          </div>;
        })}
      </Section>

      <div style={{ position: 'absolute', left: 28, right: 28, bottom: 22, fontSize: 12.5, color: '#7f9894', lineHeight: 1.45,
        opacity: ease(frame, [s0 + 70, s0 + 85]) }}>
        Copernicus EMS EMSR773{observed ? ' · obs. ' + observed : ''} · Sentinel‑1 · OpenStreetMap · Galileo.
        Flows: task 03 evacuation model (logit‑SUE), estimates.
      </div>
    </div>
  );
};

// ---------- Main composition ----------
export const EvacuationDemo: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const m = ease(frame, T.morph);
  const cam = camAt(frame);
  const node = projector(cam)(routeGeo[0]);

  // Phone geometry: centered device → node marker (the canvas takes over once it lands).
  const boxW = PW + BEZEL * 2;
  const scale = lerp(1, NODE / boxW, Math.min(1, m * 1.15));
  const cx = lerp(W / 2, node[0], m), cy = lerp(H / 2, node[1], m);
  const k = Math.max(0, (m - 0.4) / 0.6);
  const boxH = lerp(PH + BEZEL * 2, boxW, k);
  const radius = lerp(54, boxW / 2, k);
  const morphColor = interpolate(m, [0.45, 0.8], [0, 1], clamp);
  const intro = spring({ frame, fps, config: { damping: 18 } });
  const zo = ease(frame, T.zoom);
  const fade = interpolate(frame, [T.fadeOut, T.end], [0, 1], clamp);
  const fadeIn = interpolate(frame, [0, 10], [1, 0], clamp);
  const blur = lerp(9, 0, m);

  return (
    <AbsoluteFill style={{ background: '#0b1418', fontFamily: 'Segoe UI, system-ui, sans-serif' }}>
      {/* Coordinator map: wide capture underneath, close-up on top until the pull-out */}
      {zo > 0 && <Img src={staticFile('captures/map-wide.png')} style={{ position: 'absolute', ...placed(cam, WG),
        filter: `blur(${zo * 1.6}px) saturate(${lerp(1, .7, zo)})` }} />}
      <Img src={staticFile('captures/map-base.png')} style={{ position: 'absolute', ...placed(cam, B),
        opacity: 1 - ease(frame, [T.zoom[0], T.zoom[0] + 45]), filter: `blur(${blur}px)` }} />
      <AbsoluteFill style={{ background: '#081014', opacity: lerp(0.62, 0.3, m) + zo * .18 }} />

      <FlowCanvas />

      {/* Phone → node */}
      {frame < T.morph[1] && <div style={{ position: 'absolute', left: cx - boxW / 2, top: cy - boxH / 2,
        width: boxW, height: boxH, transform: `scale(${scale * lerp(0.94, 1, intro)})`, borderRadius: radius,
        background: '#0f1719', padding: BEZEL, boxShadow: `0 30px 80px rgba(0,0,0,${lerp(.55, .2, m)})`, overflow: 'hidden' }}>
        <div style={{ position: 'relative', width: PW, height: boxH - BEZEL * 2, borderRadius: Math.max(0, radius - BEZEL), overflow: 'hidden' }}>
          <PhoneContent />
          <AbsoluteFill style={{ background: C.resident, opacity: morphColor }} />
        </div>
        <div style={{ position: 'absolute', top: BEZEL + 10, left: '50%', width: 110, height: 30, marginLeft: -55, borderRadius: 16,
          background: '#000', opacity: 1 - morphColor }} />
      </div>}

      <StatsPanel />
      <Caption frame={frame} />
      <AbsoluteFill style={{ background: '#0b1418', opacity: Math.max(fade, fadeIn) }} />
    </AbsoluteFill>
  );
};

const CAPTIONS: [number, number, string][] = [
  [0, T.appIn, 'Flood alert'],
  [T.appIn, T.sheet[0], 'Instructions'],
  [T.sheet[0], T.morph[0] + 20, 'Personal route'],
  [T.morph[0] + 20, T.zoom[0] + 20, `One of ${fmt(summary.people.routed)} people`],
  [T.zoom[0] + 20, T.end, 'Evacuation flow'],
];
const Caption: React.FC<{ frame: number }> = ({ frame }) => {
  const current = CAPTIONS.find(([a, b]) => frame >= a && frame < b);
  if (!current) return null;
  const o = interpolate(frame, [current[0], current[0] + 8, current[1] - 8, current[1]], [0, 1, 1, 0], clamp);
  return <div style={{ position: 'absolute', left: 36, top: 36, padding: '10px 18px', borderRadius: 12, fontSize: 26, fontWeight: 700,
    color: '#e8f3f0', background: 'rgba(10,22,26,.8)', opacity: o }}>{current[2]}</div>;
};
