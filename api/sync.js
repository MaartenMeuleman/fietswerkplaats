// Garmin (via intervals.icu) + weather (Open-Meteo) ride sync.
// Runs daily from the Vercel cron (vercel.json) and on demand from the app's "Nu synchroniseren" button.
// Needs INTERVALS_API_KEY, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY and CRON_SECRET.
import { bearer, userFromToken, ownerId, getGarage, upsertDocs } from './_lib/supa.js';

const START_DATE = '2026-12-01'; // rides before this are not counted (Grail is new, GC history unknown)
const RIDE_TYPES = new Set(['Ride', 'GravelRide', 'MountainBikeRide', 'EBikeRide', 'EMountainBikeRide', 'VirtualRide']);

// Must mirror BIKES in public/index.html: comp id -> [unit, factor key, interval]
const COMPS = {
  grail: { lube: ['km', 'd', 250], chain: ['km', 'd', 3000], cass: ['km', 'd', 9000], ring: ['km', 'd', 15000],
    bb: ['km', 'l', 8000], pads: ['km', 'b', 2000], rotor: ['km', 'b', 15000], fluid: ['m', 'b', 12],
    tyres: ['km', 'l', 4000], wheel: ['km', 'l', 6000], head: ['km', 'l', 8000], bolts: ['m', '', 1],
    tape: ['m', '', 12], axs: ['km', '', 800], big: ['m', '', 12] },
  gc: { lube: ['km', 'd', 200], chain: ['km', 'd', 2500], cass: ['km', 'd', 7500], ring: ['km', 'd', 12000],
    bb: ['km', 'l', 6000], pads: ['km', 'b', 1500], rotor: ['km', 'b', 12000], fluid: ['m', 'b', 18],
    tyres: ['km', 'l', 3000], wheel: ['km', 'l', 5000], head: ['km', 'l', 6000], forkL: ['h', 'l', 50],
    forkD: ['h', 'l', 200], dropper: ['m', '', 12], cable: ['m', '', 12], bolts: ['m', '', 1], big: ['m', '', 12] }
};
const KNOWN = { grail: '2026-12-02', gc: null }; // bikes whose untouched parts count as new from this date
const FACT = { 'verhard|droog': [1, 1, 1], 'onverhard|droog': [1.3, 1.2, 1.3], 'verhard|nat': [1.8, 1.8, 1.3],
  'onverhard|nat': [2.5, 2.5, 2], 'verhard|modder': [3, 3, 2.5], 'onverhard|modder': [3, 3, 2.5] };

const API = 'https://intervals.icu/api/v1';
const r1 = x => Math.round(x * 10) / 10;
const r2 = x => Math.round(x * 100) / 100;
const isoDay = d => d.toISOString().slice(0, 10);
const addDays = (day, n) => isoDay(new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5));
// Treat "YYYY-MM-DDTHH:MM[:SS]" local times as plain clock times (parse as UTC on both sides).
const clock = s => Date.parse(s.replace('Z', '').slice(0, 16) + ':00Z');

async function getJSON(url, headers = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': 'fietswerkplaats-sync/1.0', ...headers } });
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}`);
  return r.json();
}

async function firstLatLng(act, hdr) {
  for (const k of ['start_latlng', 'start_lat_lng']) {
    const v = act[k];
    if (Array.isArray(v) && v.length === 2 && v[0] != null) return v;
  }
  try {
    const streams = await getJSON(`${API}/activity/${act.id}/streams.json?types=latlng`, hdr);
    for (const st of streams || []) {
      if (st.type !== 'latlng') continue;
      const lat = (st.data || []).find(x => x != null), lng = (st.data2 || []).find(x => x != null);
      if (lat != null && lng != null) return [lat, lng];
    }
  } catch (e) { console.warn('latlng failed', act.id, e.message); }
  return null;
}

async function weather(lat, lng, startLocal, minutes) {
  const day = startLocal.slice(0, 10);
  const q = `latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}&hourly=precipitation,temperature_2m&start_date=${addDays(day, -2)}&end_date=${day}&timezone=auto`;
  const age = (Date.now() - Date.parse(day + 'T00:00:00Z')) / 864e5;
  const base = age < 80 ? 'https://api.open-meteo.com/v1/forecast' : 'https://archive-api.open-meteo.com/v1/archive';
  const w = await getJSON(`${base}?${q}`);
  const times = w.hourly.time.map(clock), pr = w.hourly.precipitation, tp = w.hourly.temperature_2m;
  const s = clock(startLocal.slice(0, 13) + ':00'), e = s + Math.max(minutes, 60) * 6e4;
  let rain = 0, rain48 = 0; const temps = [];
  times.forEach((t, i) => {
    if (t >= s && t < e) { rain += pr[i] || 0; if (tp[i] != null) temps.push(tp[i]); }
    if (t >= s - 48 * 36e5 && t < s) rain48 += pr[i] || 0;
  });
  return [r1(rain), r1(rain48), temps.length ? r1(temps.reduce((a, b) => a + b, 0) / temps.length) : null];
}

function classify(act, rain, rain48, temp, day) {
  const surface = ['GravelRide', 'MountainBikeRide', 'EMountainBikeRide'].includes(act.type) ? 'onverhard' : 'verhard';
  let w = 'droog';
  if (rain >= 0.5) w = 'nat';
  if (surface === 'onverhard' && rain48 >= 8) w = 'modder';
  const month = +day.slice(5, 7);
  const salt = surface === 'verhard' && temp != null && temp < 3 && [11, 12, 1, 2, 3].includes(month);
  return [surface, w, salt];
}

function factors(r) {
  let [d, b, l] = FACT[r.surface + '|' + r.weather] || [1, 1, 1];
  if (r.salt) { d = Math.max(d, 2); b = Math.max(b, 1.5); l = Math.max(l, 1.5); }
  if (r.km > 0 && r.elev / r.km > 15) { d *= 1.2; b *= 1.5; }
  return { d: r2(d), b: r2(b), l: r2(l) };
}

function cstate(bike, doc, cid) {
  const st = (doc.comp || {})[cid];
  if (st) return { ...st };
  return KNOWN[bike] ? { wear: 0, hours: 0, date: KNOWN[bike] } : null;
}

function apply(bike, doc, r, f) {
  doc.comp = doc.comp || {};
  doc.km = r1((doc.km || 0) + r.km);
  for (const [cid, [u, fk, iv]] of Object.entries(COMPS[bike])) {
    const st = cstate(bike, doc, cid);
    if (!st) continue;
    const fx = fk ? f[fk] : 1;
    if (u === 'km') st.wear = r1((st.wear || 0) + r.km * fx);
    if (u === 'h') st.hours = r2((st.hours || 0) + (r.min / 60) * fx);
    if (cid === 'lube' && f.d >= 2) st.wear = iv;
    doc.comp[cid] = st;
  }
}

function bikeFor(act, gearMap) {
  const g = act.gear && typeof act.gear === 'object' ? act.gear : null;
  const gid = g ? g.id : act.gear_id;
  const name = ((g && g.name) || '').toLowerCase();
  if (gid && !(gid in gearMap) && name) gearMap[gid] = name.includes('grail') ? 'grail' : (name.includes('grand') || name.includes('canyon')) ? 'gc' : null;
  if (gid && gearMap[gid]) return gearMap[gid];
  return ['MountainBikeRide', 'EMountainBikeRide'].includes(act.type) ? 'gc' : 'grail';
}

export async function runSync(uid) {
  const key = process.env.INTERVALS_API_KEY;
  if (!key) throw new Error('INTERVALS_API_KEY missing');
  const hdr = { Authorization: 'Basic ' + Buffer.from(`API_KEY:${key}`).toString('base64') };
  const garage = await getGarage(uid);
  const docs = { grail: garage.grail || {}, gc: garage.gc || {} };
  const sync = garage.sync || null;
  const seen = new Set((sync && sync.seen) || []);
  const gearMap = { ...((sync && sync.gear) || {}) };
  const today = isoDay(new Date());
  const oldest = sync ? [START_DATE, addDays(today, -14)].sort().pop() : START_DATE;
  const acts = await getJSON(`${API}/athlete/0/activities?oldest=${oldest}&newest=${addDays(today, 1)}`, hdr);
  acts.sort((a, b) => String(a.start_date_local || '').localeCompare(String(b.start_date_local || '')));

  const out = [], added = [], touched = new Set();
  for (const a of acts) {
    const aid = String(a.id);
    if (seen.has(aid) || !RIDE_TYPES.has(a.type) || a.trainer) continue;
    seen.add(aid);
    const bike = bikeFor(a, gearMap);
    const startLocal = String(a.start_date_local).replace('Z', '');
    const km = r1((a.distance || 0) / 1000), minutes = Math.round((a.moving_time || 0) / 60);
    let rain = null, rain48 = null, temp = null;
    const ll = await firstLatLng(a, hdr);
    if (ll) { try { [rain, rain48, temp] = await weather(ll[0], ll[1], startLocal, minutes); } catch (e) { console.warn('weather failed', aid, e.message); } }
    const day = startLocal.slice(0, 10);
    const [surface, w, salt] = classify(a, rain || 0, rain48 || 0, temp, day);
    const r = { bike, date: day, km, min: minutes, elev: Math.round(a.total_elevation_gain || 0), surface, weather: w, salt };
    const f = factors(r);
    apply(bike, docs[bike], r, f);
    touched.add(bike);
    let note = String(a.name || '').slice(0, 120);
    if (rain != null) note += ` · ${rain} mm regen, ${rain48} mm in 48 u ervoor` + (temp != null ? `, ${temp} °C` : '');
    out.push({ coll: 'log', id: `iv-${aid}`, data: { t: 'rit', ...r, f, note, src: 'garmin' } });
    added.push(`${day} ${bike} ${km} km ${surface}/${w} x${f.d}`);
  }
  for (const b of touched) out.push({ coll: 'garage', id: b, data: docs[b] });
  out.push({ coll: 'garage', id: 'sync', data: { seen: [...seen].sort().slice(-400), gear: gearMap, last_run: new Date().toISOString(), last_added: added.length } });
  await upsertDocs(uid, out);
  return { added: added.length, rides: added };
}

export default async function handler(req, res) {
  try {
    const token = bearer(req);
    let uid = null;
    if (process.env.CRON_SECRET && token === process.env.CRON_SECRET) uid = await ownerId();
    else { const u = await userFromToken(token); uid = u && u.id; }
    if (!uid) return res.status(401).json({ error: 'Not allowed' });
    const result = await runSync(uid);
    console.log('sync', JSON.stringify(result));
    res.status(200).json(result);
  } catch (e) {
    console.error('sync failed', e);
    res.status(500).json({ error: String(e.message || e).slice(0, 200) });
  }
}
