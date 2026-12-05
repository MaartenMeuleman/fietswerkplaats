// Server-side helpers: Supabase REST with the service role key, and checking a user's login token.
const env = k => process.env[k] || '';

export function cfg() {
  return { url: env('SUPABASE_URL').replace(/\/$/, ''), anon: env('SUPABASE_ANON_KEY'), service: env('SUPABASE_SERVICE_ROLE_KEY') };
}

export async function userFromToken(token) {
  const { url, anon } = cfg();
  if (!token || !url || !anon) return null;
  const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? u : null;
}

export function bearer(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : '';
}

async function rest(path, init = {}) {
  const { url, service } = cfg();
  const r = await fetch(`${url}${path}`, {
    ...init,
    headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json', ...(init.headers || {}) }
  });
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

// The app has one user: the account created in Supabase. The daily cron syncs for that account.
export async function ownerId() {
  const j = await rest('/auth/v1/admin/users?page=1&per_page=1');
  const u = (j.users || [])[0];
  if (!u) throw new Error('No user in Supabase yet');
  return u.id;
}

export async function getGarage(uid) {
  const rows = await rest(`/rest/v1/docs?user_id=eq.${encodeURIComponent(uid)}&coll=eq.garage&select=id,data`);
  return Object.fromEntries(rows.map(r => [r.id, r.data]));
}

export async function upsertDocs(uid, docs) {
  if (!docs.length) return;
  const now = new Date().toISOString();
  await rest('/rest/v1/docs?on_conflict=user_id,coll,id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(docs.map(d => ({ user_id: uid, coll: d.coll, id: d.id, data: d.data, updated_at: now })))
  });
}
