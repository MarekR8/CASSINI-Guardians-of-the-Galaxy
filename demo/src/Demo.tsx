import React from 'react';
import { AbsoluteFill, Easing, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import config from './config.json';
import manifest from '../public/captures/manifest.json';

// ---------- Storyboard (frames at config.fps) ----------
// Edit these to retime the loop. Every scene derives from the frame number, so scrubbing in Studio is exact.
export const T = {
  notify: 12,      // notification drops in on the lock screen
  tapNotify: 58,   // tap on the notification
  appIn: 72,       // resident app opens (real UI capture)
  scroll: [96, 128],
  tapAck: 140,     // tap "Przyjmij instrukcje"
  acked: 152,      // capture with progress = Acknowledged
  sheet: [190, 212], // instruction sheet slides up (composed card)
  morph: [268, 330], // phone flies to its node on the coordinator map
  route: [334, 392], // drawn route from the node to the drawn exit
  card: 372,       // presentation result card from the dashboard
  fadeOut: 490,
  end: 510,
};
export const DURATION = T.end;

const { width: W, height: H } = config;
const OS = config.mapOversample;
const route = manifest.routes[0].points as [number, number][];
const [start, finish] = [route[0], route[route.length - 1]];
const result = (manifest.resultText ?? '') as string;
const drawn = /Wylosowano:\s*(.+?)\s*·\s*(.+?)\s*\(/.exec(result);
const destination = drawn?.[1] ?? 'Punkt ćwiczeniowy';
const travel = drawn?.[2] ?? '';
const nodeId = /Węzeł OSM (\d+)/.exec(result)?.[1];

// ---------- Camera over the captured map ----------
type Cam = { c: [number, number]; f: [number, number]; z: number };
const xs = route.map(p => p[0]), ys = route.map(p => p[1]);
const bbox = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
const camStart: Cam = { c: start, f: [W / 2, H / 2], z: 1.8 };
const camEnd: Cam = {
  c: [(bbox.x0 + bbox.x1) / 2, (bbox.y0 + bbox.y1) / 2], f: [W * 0.5, H * 0.5],
  z: Math.min(1.6, Math.max(1, Math.min((W * 0.8) / ((bbox.x1 - bbox.x0) / OS), (H * 0.8) / ((bbox.y1 - bbox.y0) / OS)))),
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function camera(t: number) {
  const z = lerp(camStart.z, camEnd.z, t), ds = z / OS;
  const cx = lerp(camStart.c[0], camEnd.c[0], t), cy = lerp(camStart.c[1], camEnd.c[1], t);
  const fx = lerp(camStart.f[0], camEnd.f[0], t), fy = lerp(camStart.f[1], camEnd.f[1], t);
  const mw = manifest.map.width * ds, mh = manifest.map.height * ds;
  const left = Math.min(0, Math.max(W - mw, fx - cx * ds)); // keep the map covering the frame
  const top = Math.min(0, Math.max(H - mh, fy - cy * ds));
  return { ds, left, top, mw, mh, at: ([x, y]: [number, number]) => [left + x * ds, top + y * ds] as [number, number] };
}

// ---------- Phone ----------
const PK = 1.04;                          // CSS px → frame px for the 390×844 capture
const STATUS = 44;                        // status bar above the captured page
const PW = manifest.phone.width * PK, PH = manifest.phone.height * PK + STATUS;
const BEZEL = 14;

const StatusBar: React.FC<{ dark?: boolean }> = ({ dark }) => (
  <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: STATUS, display: 'flex', alignItems: 'center',
    justifyContent: 'space-between', padding: '4px 30px 0', fontSize: 15, fontWeight: 600, zIndex: 5,
    color: dark ? '#e8f3f0' : '#e8f3f0', background: dark ? 'transparent' : '#143c34',
    fontFamily: 'Segoe UI, system-ui, sans-serif' }}>
    <span>{dark ? '' : '20:12'}</span><span style={{ letterSpacing: 2 }}>▮▮▮ ◔</span>
  </div>
);

const Ripple: React.FC<{ x: number; y: number; at: number }> = ({ x, y, at }) => {
  const f = useCurrentFrame() - at;
  if (f < 0 || f > 18) return null;
  const r = interpolate(f, [0, 18], [10, 60]);
  return <div style={{ position: 'absolute', left: x - r, top: y - r, width: r * 2, height: r * 2, borderRadius: '50%',
    background: 'rgba(20,60,50,.25)', border: '3px solid rgba(20,60,50,.5)', opacity: interpolate(f, [0, 18], [1, 0]) }} />;
};

const LockScreen: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const drop = spring({ frame: frame - T.notify, fps, config: { damping: 14 } });
  return (
    <AbsoluteFill style={{ background: 'linear-gradient(160deg,#0d2b33,#14353a 45%,#0a1a1f)', color: '#e8f3f0',
      fontFamily: 'Segoe UI, system-ui, sans-serif' }}>
      <div style={{ textAlign: 'center', marginTop: 90, fontSize: 84, fontWeight: 300 }}>20:12</div>
      <div style={{ textAlign: 'center', fontSize: 19, opacity: .8 }}>wtorek, 29 października</div>
      <div style={{ position: 'absolute', left: 14, right: 14, top: 250 + (1 - drop) * -140, opacity: drop,
        background: 'rgba(250,250,245,.94)', color: '#123', borderRadius: 22, padding: '14px 16px',
        boxShadow: '0 10px 30px rgba(0,0,0,.35)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: '#3b5550' }}>
          <span style={{ width: 22, height: 22, borderRadius: 6, background: '#143c34', color: '#fff', fontWeight: 700,
            display: 'grid', placeItems: 'center', fontSize: 13 }}>C</span>CASSINI · teraz
          <span style={{ marginLeft: 'auto', fontSize: 11, padding: '2px 6px', borderRadius: 6, background: '#f3e2b0' }}>ĆWICZENIE</span>
        </div>
        <div style={{ fontWeight: 700, fontSize: 18, marginTop: 8 }}>⚠ Alert powodziowy · Walencja</div>
        <div style={{ fontSize: 15.5, marginTop: 4, lineHeight: 1.35 }}>Opuść strefę zalewową. Otwórz, aby zobaczyć instrukcje i trasę.</div>
        <div style={{ fontSize: 11.5, marginTop: 8, color: '#5b6f6b' }}>Komunikat EWSS · symulacja nadania</div>
      </div>
      <Ripple x={PW / 2} y={330} at={T.tapNotify} />
      <StatusBar dark />
    </AbsoluteFill>
  );
};

const AppScreen: React.FC = () => {
  const frame = useCurrentFrame();
  const btn = manifest['phone-alert'].button;
  const maxScroll = (manifest['phone-alertHeight'] ?? manifest.phone.height) - manifest.phone.height;
  const target = Math.min(maxScroll, Math.max(0, btn.y - manifest.phone.height * 0.72));
  const scroll = interpolate(frame, T.scroll, [0, target], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.cubic) });
  const ack = interpolate(frame, [T.acked, T.acked + 8], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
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
const InstructionSheet: React.FC = () => {
  const frame = useCurrentFrame();
  const t = interpolate(frame, T.sheet, [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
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
      <div style={{ fontSize: 13, letterSpacing: 1, color: '#527067', fontWeight: 700 }}>TWOJA TRASA · PIESZO</div>
      <div style={{ fontSize: 26, fontWeight: 800, marginTop: 4 }}>{destination}</div>
      <div style={{ fontSize: 16, marginTop: 2, color: '#365a50' }}>{travel ? 'ok. ' + travel + ' · ' : ''}trasa wylosowana w Twoim węźle</div>
      <div style={{ position: 'relative', width: mw, height: mh, marginTop: 14, borderRadius: 16, overflow: 'hidden', background: '#123' }}>
        <Img src={staticFile('captures/map-base.png')} style={{ position: 'absolute', left: ox, top: oy,
          width: manifest.map.width * s, filter: 'saturate(.8)' }} />
        <svg width={mw} height={mh} style={{ position: 'absolute' }}>
          <polyline points={pts} fill="none" stroke="#2f8f6b" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
          <circle cx={ox + start[0] * s} cy={oy + start[1] * s} r={8} fill="#fbd47e" stroke="#12232a" strokeWidth={3} />
          <circle cx={ox + finish[0] * s} cy={oy + finish[1] * s} r={8} fill="#8df0ce" stroke="#12232a" strokeWidth={3} />
        </svg>
      </div>
      <div style={{ fontSize: 12, marginTop: 10, color: '#6a7d77' }}>Punkt docelowy syntetyczny (SYMULACJA) · dane ćwiczenia</div>
    </div>
  );
};

const PhoneContent: React.FC = () => {
  const frame = useCurrentFrame();
  const app = interpolate(frame, [T.appIn, T.appIn + 10], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return (
    <AbsoluteFill>
      <LockScreen />
      <AbsoluteFill style={{ opacity: app, transform: `scale(${lerp(0.92, 1, app)})` }}><AppScreen /></AbsoluteFill>
    </AbsoluteFill>
  );
};

// ---------- Main composition ----------
export const EvacuationDemo: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const m = interpolate(frame, T.morph, [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic) });
  const cam = camera(m);
  const node = cam.at(start);

  // Phone geometry: centered device → small node marker.
  const scale = lerp(1, 30 / (PW + BEZEL * 2), Math.min(1, m * 1.15));
  const cx = lerp(W / 2, node[0], m), cy = lerp(H / 2, node[1], m);
  const k = Math.max(0, (m - 0.4) / 0.6);
  const boxW = PW + BEZEL * 2, boxH = lerp(PH + BEZEL * 2, boxW, k);
  const radius = lerp(54, boxW / 2, k);
  const morphColor = interpolate(m, [0.45, 0.8], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const intro = spring({ frame, fps, config: { damping: 18 } });

  // Route from node to the drawn exit.
  const r = interpolate(frame, T.route, [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.inOut(Easing.quad) });
  const framePts = route.map(p => cam.at(p));
  let total = 0; for (let i = 1; i < framePts.length; i++) total += Math.hypot(framePts[i][0] - framePts[i - 1][0], framePts[i][1] - framePts[i - 1][1]);
  const end = cam.at(finish);
  const pulse = (frame - T.morph[1]) % 40;
  const card = spring({ frame: frame - T.card, fps, config: { damping: 16 } });
  const fade = interpolate(frame, [T.fadeOut, T.end], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const fadeIn = interpolate(frame, [0, 10], [1, 0], { extrapolateRight: 'clamp' });

  return (
    <AbsoluteFill style={{ background: '#0b1418', fontFamily: 'Segoe UI, system-ui, sans-serif' }}>
      {/* Coordinator map (live dashboard capture) */}
      <Img src={staticFile('captures/map-base.png')} style={{ position: 'absolute', left: cam.left, top: cam.top, width: cam.mw,
        height: cam.mh, filter: `blur(${lerp(9, 0, m)}px)` }} />
      <AbsoluteFill style={{ background: '#081014', opacity: lerp(0.62, 0.12, m) }} />

      {/* Route + markers */}
      <svg width={W} height={H} style={{ position: 'absolute' }}>
        {r > 0 && <>
          <polyline points={framePts.map(p => p.join(',')).join(' ')} fill="none" stroke="#8df0ce" strokeWidth={14} strokeOpacity={.25}
            strokeLinecap="round" strokeLinejoin="round" strokeDasharray={total} strokeDashoffset={total * (1 - r)} />
          <polyline points={framePts.map(p => p.join(',')).join(' ')} fill="none" stroke="#8df0ce" strokeWidth={5}
            strokeLinecap="round" strokeLinejoin="round" strokeDasharray={total} strokeDashoffset={total * (1 - r)} />
        </>}
        {r >= 1 && <circle cx={end[0]} cy={end[1]} r={11} fill="#8df0ce" stroke="#12232a" strokeWidth={3} />}
        {frame > T.morph[1] && <circle cx={node[0]} cy={node[1]} r={15 + pulse * 1.2} fill="none" stroke="#fbd47e"
          strokeWidth={3} opacity={1 - pulse / 40} />}
      </svg>
      {r >= 1 && <Label x={end[0]} y={end[1]} text={destination + ' · SYMULACJA'} accent="#8df0ce" />}
      {frame > T.morph[1] + 6 && <Label x={node[0]} y={node[1]} text={'Mieszkaniec · węzeł' + (nodeId ? ' OSM ' + nodeId : '')} accent="#fbd47e" />}

      {/* Phone → node */}
      <div style={{ position: 'absolute', left: cx - boxW / 2, top: cy - boxH / 2,
        width: boxW, height: boxH, transform: `scale(${scale * lerp(0.94, 1, intro)})`, borderRadius: radius,
        background: '#0f1719', padding: BEZEL, boxShadow: `0 30px 80px rgba(0,0,0,${lerp(.55, .2, m)})`, overflow: 'hidden' }}>
        <div style={{ position: 'relative', width: PW, height: boxH - BEZEL * 2, borderRadius: Math.max(0, radius - BEZEL), overflow: 'hidden' }}>
          <PhoneContent />
          <AbsoluteFill style={{ background: '#fbd47e', opacity: morphColor }} />
        </div>
        <div style={{ position: 'absolute', top: BEZEL + 10, left: '50%', width: 110, height: 30, marginLeft: -55, borderRadius: 16,
          background: '#000', opacity: 1 - morphColor }} />
      </div>

      {/* Dashboard result card (real capture) */}
      {frame >= T.card && <div style={{ position: 'absolute', left: 36, bottom: 36, width: 430, opacity: card,
        transform: `translateY(${(1 - card) * 60}px)`, borderRadius: 14, overflow: 'hidden', boxShadow: '0 20px 50px rgba(0,0,0,.45)' }}>
        <Img src={staticFile('captures/result-card.png')} style={{ width: '100%', display: 'block' }} />
      </div>}

      {/* Captions */}
      <Caption frame={frame} />
      <AbsoluteFill style={{ background: '#0b1418', opacity: Math.max(fade, fadeIn) }} />
    </AbsoluteFill>
  );
};

const Label: React.FC<{ x: number; y: number; text: string; accent: string }> = ({ x, y, text, accent }) => (
  <div style={{ position: 'absolute', left: x + 20, top: y - 16, padding: '5px 10px', borderRadius: 8, fontSize: 17, fontWeight: 600,
    color: '#e8f3f0', background: 'rgba(10,22,26,.88)', borderLeft: `4px solid ${accent}`, whiteSpace: 'nowrap' }}>{text}</div>
);

const CAPTIONS: [number, number, string][] = [
  [0, T.appIn, '1 · Alert trafia do mieszkańca'],
  [T.appIn, T.sheet[0], '2 · Instrukcje w aplikacji mieszkańca'],
  [T.sheet[0], T.morph[0] + 20, '3 · Trasa wylosowana w węźle'],
  [T.morph[0] + 20, T.end, '4 · Koordynator widzi węzeł, trasę i rozkład'],
];
const Caption: React.FC<{ frame: number }> = ({ frame }) => {
  const current = CAPTIONS.find(([a, b]) => frame >= a && frame < b);
  if (!current) return null;
  const o = interpolate(frame, [current[0], current[0] + 8, current[1] - 8, current[1]], [0, 1, 1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return <div style={{ position: 'absolute', left: 36, top: 36, padding: '10px 18px', borderRadius: 12, fontSize: 26, fontWeight: 700,
    color: '#e8f3f0', background: 'rgba(10,22,26,.8)', opacity: o }}>{current[2]}</div>;
};
