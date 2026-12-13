// Public settings the page needs to reach Supabase. The anon key is meant to be public;
// row level security in supabase/schema.sql keeps each account's data private.
import { cfg } from './_lib/supa.js';

export default function handler(req, res) {
  const { url, anon } = cfg();
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ url, anon, shot: !!process.env.ANTHROPIC_API_KEY });
}
