/* Fietswerkplaats backend: Supabase login + data, and the screenshot reader.
   It offers the same small interface the app was written against
   (window.claude.use('db') and window.claude.use('sample')), so the app code stays the same. */
(function () {
  let sb = null, session = null, resolveReady, shotOn = false;
  const ready = new Promise(r => (resolveReady = r));
  const listeners = [];

  async function boot() {
    if (!window.supabase) { showLogin('De Supabase-bibliotheek is niet geladen. Herlaad de pagina.'); return; }
    let cfg = null;
    try { const r = await fetch('/api/config', { cache: 'no-store' }); cfg = r.ok ? await r.json() : { error: 'status ' + r.status }; } catch (e) { cfg = { error: String(e.message || e) }; }
    if (!cfg || cfg.error) { showLogin('De server antwoordt niet (' + (cfg && cfg.error) + '). Staat Deployment Protection uit?'); return; }
    shotOn = !!cfg.shot;
    if (!cfg.url || !cfg.anon) { showLogin('De app is nog niet ingesteld: ' + (!cfg.url ? 'SUPABASE_URL' : 'SUPABASE_ANON_KEY') + ' ontbreekt in Vercel, of er is na het invullen niet opnieuw gedeployed.'); return; }
    sb = window.supabase.createClient(cfg.url, cfg.anon, { auth: { persistSession: true, autoRefreshToken: true } });
    const { data } = await sb.auth.getSession();
    session = data.session;
    sb.auth.onAuthStateChange((_e, s) => { session = s; });
    if (session) { resolveReady(true); } else { showLogin(); }
  }

  function showLogin(err) {
    let el = document.getElementById('login');
    if (!el) {
      el = document.createElement('div');
      el.id = 'login';
      el.innerHTML = `<form><img src="/icon.png" alt="" width="72" height="72" style="border-radius:16px;display:block;margin-bottom:16px"><h2>Fietswerkplaats</h2><p class="mut">Log in om je fietsen te zien.</p>
        <label for="lg-mail">E-mail</label><input id="lg-mail" type="email" autocomplete="username" required>
        <label for="lg-pw">Wachtwoord</label><input id="lg-pw" type="password" autocomplete="current-password" required>
        <p id="lg-err" role="alert"></p><button class="btn" type="submit">Inloggen</button></form>`;
      document.body.appendChild(el);
      el.querySelector('form').addEventListener('submit', async e => {
        e.preventDefault();
        const errEl = el.querySelector('#lg-err');
        errEl.textContent = '';
        if (!sb) return;
        const { data, error } = await sb.auth.signInWithPassword({ email: el.querySelector('#lg-mail').value.trim(), password: el.querySelector('#lg-pw').value });
        if (error) { errEl.textContent = 'Inloggen mislukt. Controleer je e-mail en wachtwoord.'; return; }
        session = data.session; el.remove(); resolveReady(true);
      });
    }
    if (err) el.querySelector('#lg-err').textContent = err;
  }

  function banner(e) {
    const msg = (e && (e.message || e.error_description || e.hint)) || String(e);
    let b = document.getElementById('fw-err');
    if (!b) { b = document.createElement('div'); b.id = 'fw-err'; b.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:40;background:#d22f25;color:#fff;padding:12px 14px;border-radius:12px;font:600 14px/1.4 system-ui'; document.body.appendChild(b); }
    b.textContent = 'Database-fout: ' + msg + (e && e.code ? ' (' + e.code + ')' : '');
  }
  const byField = (rows, f) => rows.sort((a, b) => String(b.data?.[f] ?? '').localeCompare(String(a.data?.[f] ?? '')));
  async function load(coll) {
    const { data, error } = await sb.from('docs').select('id,data').eq('coll', coll);
    if (error) throw error;
    return data;
  }
  async function fire(coll) {
    const ls = listeners.filter(l => l.coll === coll);
    if (!ls.length) return;
    const rows = await load(coll);
    for (const l of ls) {
      let rs = rows.slice();
      if (l.order) rs = byField(rs, l.order);
      if (l.limit) rs = rs.slice(0, l.limit);
      l.fn({ docs: rs.map(r => ({ id: r.id, data: () => r.data })) });
    }
  }
  async function refreshAll() { for (const c of new Set(listeners.map(l => l.coll))) { try { await fire(c); } catch (e) {} } }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && session) refreshAll(); });

  const db = {
    doc(path) {
      const [coll, id] = path.split('/');
      return {
        async set(obj) {
          const { error } = await sb.from('docs').upsert({ coll, id, data: obj, updated_at: new Date().toISOString() }, { onConflict: 'user_id,coll,id' });
          if (error) throw error;
          fire(coll).catch(() => {});
        },
        async delete() {
          const { error } = await sb.from('docs').delete().eq('coll', coll).eq('id', id);
          if (error) throw error;
          fire(coll).catch(() => {});
        }
      };
    },
    collection(coll) {
      const q = { coll, order: null, limit: null };
      const api = {
        orderBy(f) { q.order = f; return api; },
        limit(n) { q.limit = n; return api; },
        onSnapshot(fn, err) { listeners.push({ ...q, fn }); fire(coll).catch(e => { banner(e); err && err(e); }); return () => {}; },
        async add(obj) { await db.doc(coll + '/' + crypto.randomUUID()).set(obj); }
      };
      return api;
    }
  };

  function toB64(blob) {
    return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
  }
  const sample = {
    async limits() { return shotOn ? { images: { maxCount: 1 } } : {}; },
    async json(prompt, opts = {}) {
      const img = Array.isArray(opts.images) ? opts.images[0] : opts.images;
      const body = { prompt, image: img ? await toB64(img) : null, mediaType: img?.type || 'image/jpeg' };
      const r = await fetch('/api/shot', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session?.access_token }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw { code: j.code || (r.status === 429 ? 'rate_limited' : 'upstream_error'), message: j.error || 'failed' };
      return j.result;
    }
  };

  window.fw = {
    async syncNow() {
      const r = await fetch('/api/sync', { method: 'POST', headers: { Authorization: 'Bearer ' + session?.access_token } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'sync failed');
      await refreshAll();
      return j;
    },
    async importData(json) {
      const rows = (json.docs || []).filter(d => d && d.coll && d.id && d.data);
      for (let i = 0; i < rows.length; i += 200) {
        const { error } = await sb.from('docs').upsert(rows.slice(i, i + 200).map(d => ({ coll: d.coll, id: d.id, data: d.data, updated_at: new Date().toISOString() })), { onConflict: 'user_id,coll,id' });
        if (error) throw error;
      }
      await refreshAll();
      return rows.length;
    },
    docs: {
      bucket: 'documenten',
      dir(bike) { return `${session.user.id}/${bike}`; },
      async list(bike) {
        const { data, error } = await sb.storage.from(this.bucket).list(this.dir(bike), { limit: 200, sortBy: { column: 'created_at', order: 'desc' } });
        if (error) throw error;
        return (data || []).filter(f => f.id && !f.name.startsWith('.')).map(f => ({
          path: `${this.dir(bike)}/${f.name}`, size: f.metadata?.size || 0, label: f.name.replace(/^\d{13}-/, '').replace(/_/g, ' ')
        }));
      },
      async upload(bike, file) {
        const safe = (file.name || 'document').normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '_').slice(-100) || 'document';
        const { error } = await sb.storage.from(this.bucket).upload(`${this.dir(bike)}/${Date.now()}-${safe}`, file, { contentType: file.type || 'application/octet-stream', upsert: false });
        if (error) throw error;
      },
      async url(path) {
        const { data, error } = await sb.storage.from(this.bucket).createSignedUrl(path, 300);
        if (error) throw error;
        return data.signedUrl;
      },
      async remove(path) {
        const { error } = await sb.storage.from(this.bucket).remove([path]);
        if (error) throw error;
      }
    },
    async logout() { await sb.auth.signOut(); location.reload(); }
  };

  window.claude = {
    async use(name) {
      if (name === 'db') { await ready; return db; }
      if (name === 'sample') { await ready; return sample; }
      return null;
    }
  };

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  boot().catch(e => showLogin('De app kon niet starten: ' + (e && e.message ? e.message : e)));
})();
