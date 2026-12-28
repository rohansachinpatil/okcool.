// POST /api/submit-payment  { shopId, utr, screenshotPath? }
// UTR format + duplicate check → provisional access (30 days + hidden 2 grace).
// Idempotent: same UTR + same shop returns the existing activation (double
// tap / retry safe). A still-pending provisional blocks stacking more
// unverified periods. If activation fails, the payment row is rolled back
// so the UTR is not burned.
import { admin, requireUser, json } from '../lib/supabase-server.js';
import { cleanUtr, utrError, screenshotPathOk, planSubmission } from '../lib/payment-logic.js';

const PRICE = Number(process.env.OKSHOP_PRICE_INR || 399);
const PERIOD_DAYS = Number(process.env.OKSHOP_PERIOD_DAYS || 30);
const GRACE_DAYS = Number(process.env.OKSHOP_GRACE_DAYS || 2);
const UPI_ID = process.env.OKSHOP_UPI_ID || '7020672694@axl';

async function latestSub(shopId) {
  const { data } = await admin
    .from('subscriptions').select('*').eq('shop_id', shopId)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  return data;
}
async function subForPayment(paymentId) {
  const { data } = await admin
    .from('subscriptions').select('*').eq('payment_id', paymentId).maybeSingle();
  return data;
}
function ok(res, sub, shop, extra = {}) {
  return json(res, 200, {
    status: sub.status, verification: 'pending',
    validUntil: sub.valid_until, slug: shop.slug, ...extra,
  });
}

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
    const user = await requireUser(req);
    if (!user) return json(res, 401, { error: 'Sign in first' });

    const { shopId, utr, screenshotPath } = req.body || {};
    if (!screenshotPathOk(screenshotPath, user.id)) {
      return json(res, 400, { error: 'Invalid screenshot' });
    }
    const clean = cleanUtr(utr);
    const bad = utrError(clean);
    if (bad) return json(res, 400, { error: bad });
    if (!shopId) return json(res, 400, { error: 'Shop missing — save your shop first' });

    const { data: shop } = await admin
      .from('shops').select('id, owner_id, slug').eq('id', shopId).maybeSingle();
    if (!shop || shop.owner_id !== user.id) {
      return json(res, 403, { error: 'Shop not found for this account' });
    }

    // Same UTR again: same shop → return existing activation; other shop → block.
    const { data: existing } = await admin
      .from('payments').select('*').eq('utr', clean).maybeSingle();
    if (existing) {
      if (existing.shop_id !== shop.id || existing.owner_id !== user.id) {
        return json(res, 409, { error: 'This UTR was already used' });
      }
      if (existing.status === 'rejected') {
        return json(res, 409, { error: 'This UTR was rejected — pay again and enter the new UTR' });
      }
      let sub = await subForPayment(existing.id);
      if (!sub) sub = await activate(existing, shop, user); // heal a half-finished submit
      if (!sub) return json(res, 500, { error: 'Activation failed — contact support' });
      return ok(res, sub, shop, { duplicate: true });
    }

    // Block stacking unverified periods / paying far ahead.
    const current = await latestSub(shop.id);
    let currentPaymentStatus = null;
    if (current?.payment_id) {
      const { data: cp } = await admin.from('payments')
        .select('status').eq('id', current.payment_id).maybeSingle();
      currentPaymentStatus = cp?.status ?? null;
    }
    const plan = planSubmission({
      current, currentPaymentStatus, now: new Date(),
      periodDays: PERIOD_DAYS, graceDays: GRACE_DAYS,
    });
    if (plan.error) return json(res, plan.status, { error: plan.error });

    const { data: payment, error: payErr } = await admin
      .from('payments')
      .insert({
        shop_id: shop.id, owner_id: user.id, amount_inr: PRICE, upi_id: UPI_ID,
        utr: clean, screenshot_path: screenshotPath || null, status: 'pending',
      })
      .select().single();
    if (payErr) {
      if (payErr.code === '23505') { // concurrent submit of same UTR won the race
        const { data: raced } = await admin.from('payments')
          .select('*').eq('utr', clean).maybeSingle();
        if (raced && raced.shop_id === shop.id && raced.owner_id === user.id
            && raced.status !== 'rejected') {
          const sub = await subForPayment(raced.id);
          if (sub) return ok(res, sub, shop, { duplicate: true });
        }
        return json(res, 409, { error: 'This UTR was already used' });
      }
      return json(res, 500, { error: 'Could not record payment' });
    }

    const sub = await activate(payment, shop, user, plan);
    if (!sub) {
      // Roll back so the customer can retry with the same UTR.
      await admin.from('payments').delete().eq('id', payment.id);
      return json(res, 500, { error: 'Activation failed — please submit again' });
    }
    return ok(res, sub, shop);
  } catch (e) {
    return json(res, 500, { error: 'Payment submit failed — try again' });
  }
}

async function activate(payment, shop, user, plan) {
  if (!plan) {
    const current = await latestSub(shop.id);
    plan = planSubmission({
      current, currentPaymentStatus: null, now: new Date(),
      periodDays: PERIOD_DAYS, graceDays: GRACE_DAYS,
    });
    if (plan.error) { // heal path: grant from now regardless of pending block
      const now = new Date();
      const validUntil = new Date(now.getTime() + PERIOD_DAYS * 864e5);
      plan = { validUntil, graceUntil: new Date(validUntil.getTime() + GRACE_DAYS * 864e5) };
    }
  }
  const { data: sub, error } = await admin
    .from('subscriptions')
    .insert({
      shop_id: shop.id, payment_id: payment.id, status: 'provisional',
      starts_at: new Date().toISOString(),
      valid_until: plan.validUntil.toISOString(),
      grace_until: plan.graceUntil.toISOString(),
    })
    .select().single();
  if (error) {
    if (error.code === '23505') return subForPayment(payment.id); // concurrent heal
    return null;
  }
  await admin.from('subscription_events').insert({
    shop_id: shop.id, subscription_id: sub.id, payment_id: payment.id,
    actor_id: user.id, action: 'submitted',
    note: `UTR ${payment.utr}, provisional access granted`,
  });
  return sub;
}
