// POST /api/submit-payment  { shopId, utr, screenshotPath? }
// UTR format + duplicate check → provisional access (30 days + hidden 2 grace).
import { admin, requireUser, json } from '../lib/supabase-server.js';

const PRICE = Number(process.env.OKSHOP_PRICE_INR || 399);
const PERIOD_DAYS = Number(process.env.OKSHOP_PERIOD_DAYS || 30);
const GRACE_DAYS = Number(process.env.OKSHOP_GRACE_DAYS || 2);
const UPI_ID = process.env.OKSHOP_UPI_ID || '7020672694@axl';

export default async function handler(req, res) {
  if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
  const user = await requireUser(req);
  if (!user) return json(res, 401, { error: 'Sign in first' });

  const { shopId, utr, screenshotPath } = req.body || {};
  if (screenshotPath && !String(screenshotPath).startsWith(user.id + '/')) {
    return json(res, 400, { error: 'Invalid screenshot' });
  }
  const cleanUtr = String(utr || '').trim();
  if (!/^[0-9]{12}$/.test(cleanUtr)) {
    return json(res, 400, { error: 'UTR must be exactly 12 digits' });
  }

  // shop must belong to the caller
  const { data: shop } = await admin
    .from('shops').select('id, owner_id, slug').eq('id', shopId).maybeSingle();
  if (!shop || shop.owner_id !== user.id) {
    return json(res, 403, { error: 'Shop not found for this account' });
  }

  // insert payment; unique(utr) is the duplicate checker
  const { data: payment, error: payErr } = await admin
    .from('payments')
    .insert({
      shop_id: shop.id,
      owner_id: user.id,
      amount_inr: PRICE,
      upi_id: UPI_ID,
      utr: cleanUtr,
      screenshot_path: screenshotPath || null,
      status: 'pending',
    })
    .select().single();
  if (payErr) {
    if (payErr.code === '23505') {
      return json(res, 409, { error: 'This UTR was already used' });
    }
    return json(res, 500, { error: 'Could not record payment' });
  }

  // provisional subscription: extend from current valid_until if still live
  const { data: current } = await admin
    .from('subscriptions').select('*').eq('shop_id', shop.id)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  const now = new Date();
  const base = current && new Date(current.grace_until) > now
    && ['provisional', 'active'].includes(current.status)
    ? new Date(current.valid_until)
    : now;
  const validUntil = new Date(base.getTime() + PERIOD_DAYS * 864e5);
  const graceUntil = new Date(validUntil.getTime() + GRACE_DAYS * 864e5);

  const { data: sub, error: subErr } = await admin
    .from('subscriptions')
    .insert({
      shop_id: shop.id,
      payment_id: payment.id,
      status: 'provisional',
      starts_at: now.toISOString(),
      valid_until: validUntil.toISOString(),
      grace_until: graceUntil.toISOString(),
    })
    .select().single();
  if (subErr) return json(res, 500, { error: 'Payment saved, activation failed — contact support' });

  await admin.from('subscription_events').insert({
    shop_id: shop.id, subscription_id: sub.id, payment_id: payment.id,
    actor_id: user.id, action: 'submitted',
    note: `UTR ${cleanUtr}, provisional access granted`,
  });

  // grace_until deliberately not returned
  return json(res, 200, {
    status: 'provisional',
    verification: 'pending',
    validUntil: validUntil.toISOString(),
    slug: shop.slug,
  });
}
