// Reads a ride screenshot with Claude and returns the ride fields as JSON.
// Needs ANTHROPIC_API_KEY. Only a logged-in user of this app can call it.
import { bearer, userFromToken } from './_lib/supa.js';

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const user = await userFromToken(bearer(req));
  if (!user) return res.status(401).json({ error: 'Not logged in', code: 'not_granted' });
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(503).json({ error: 'ANTHROPIC_API_KEY missing', code: 'images_unavailable' });

  const { prompt, image, mediaType } = req.body || {};
  if (typeof prompt !== 'string' || !prompt || prompt.length > 8000) return res.status(400).json({ error: 'Bad prompt', code: 'invalid_request' });
  if (typeof image !== 'string' || !image || image.length > 6_000_000) return res.status(400).json({ error: 'Bad image', code: 'image_rejected' });
  const type = TYPES.includes(mediaType) ? mediaType : 'image/jpeg';

  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 800,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: type, data: image } },
        { type: 'text', text: prompt + '\n\nAntwoord met alleen het JSON-object, zonder uitleg of codeblok.' }
      ] }]
    })
  });
  if (r.status === 429) return res.status(429).json({ error: 'Rate limited', code: 'rate_limited' });
  if (!r.ok) return res.status(502).json({ error: `Anthropic ${r.status}`, code: 'upstream_error' });
  const j = await r.json();
  const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
  const m = text.match(/\{[\s\S]*\}/);
  try {
    return res.status(200).json({ result: JSON.parse(m ? m[0] : text) });
  } catch {
    return res.status(502).json({ error: 'Answer was not JSON', code: 'invalid_json' });
  }
}
