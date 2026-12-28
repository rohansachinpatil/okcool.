// GET /api/shop-status?slug=yourbrand
// Public: lets the shop page show live / paused / not-found without
// exposing owner or payment data. (Shop content itself loads via RLS.)
import { admin, json } from '../lib/supabase-server.js';

export default async function handler(req, res) {
  const slug = String(req.query.slug || '').toLowerCase().trim();
  if (!slug) return json(res, 400, { error: 'slug required' });

  const { data: shop } = await admin
    .from('shops').select('id, slug, name').eq('slug', slug).maybeSingle();
  if (!shop) return json(res, 200, { status: 'not_found' });

  const { data: sub } = await admin
    .from('subscriptions').select('status, grace_until')
    .eq('shop_id', shop.id)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();

  const live = sub
    && ['provisional', 'active'].includes(sub.status)
    && new Date(sub.grace_until) > new Date();

  // never return dates/grace here — just live or paused
  return json(res, 200, {
    status: live ? 'live' : 'paused',
    slug: shop.slug,
    name: live ? shop.name : undefined,
  });
}
