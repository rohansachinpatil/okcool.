// Server-only helpers for Vercel functions. Uses the service role key,
// which bypasses RLS — every route must verify the caller first.
import { createClient } from '@supabase/supabase-js';

export const admin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } },
);

// Verify the Bearer JWT from the browser; returns the auth user or null.
export async function requireUser(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data, error } = await admin.auth.getUser(token);
  return error ? null : data.user;
}

// Admin = email allowlist (profiles.is_admin is set from it on first use).
export async function requireAdmin(req) {
  const user = await requireUser(req);
  if (!user) return null;
  const allow = (process.env.ADMIN_EMAILS || '')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!allow.includes((user.email || '').toLowerCase())) return null;
  const { data } = await admin
    .from('profiles').select('is_admin').eq('id', user.id).maybeSingle();
  if (data?.is_admin) return user;
  // Allowlisted admin emails are promoted on first admin access, so the
  // panel works without manual SQL. Email is verified by Google sign-in.
  await admin.from('profiles')
    .upsert({ id: user.id, email: user.email, is_admin: true }, { onConflict: 'id' });
  return user;
}

export function json(res, status, body) {
  res.status(status).json(body);
}
