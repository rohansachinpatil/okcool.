// POST /api/admin-review  { action, paymentId?, shopId?, note? }
// action: approve | reject | pause | resume | extend
// GET  /api/admin-review  → pending payments + shops overview for admin panel
import { admin, requireAdmin, json } from '../lib/supabase-server.js';
import { planReview, planSubAction } from '../lib/payment-logic.js';

const PERIOD_DAYS = Number(process.env.OKSHOP_PERIOD_DAYS || 30);
const GRACE_DAYS = Number(process.env.OKSHOP_GRACE_DAYS || 2);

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
async function logEvent(shopId, subId, paymentId, actorId, action, note) {
  await admin.from('subscription_events').insert({
    shop_id: shopId, subscription_id: subId, payment_id: paymentId,
    actor_id: actorId, action, note: note || null,
  });
}

export default async function handler(req, res) {
  const adminUser = await requireAdmin(req);
  if (!adminUser) return json(res, 403, { error: 'Admin only' });

  if (req.method === 'GET' && req.query && req.query.check) {
    return json(res, 200, { admin: true }); // allowlist check only, no data
  }

  if (req.method === 'GET') {
    // payments has TWO FKs to profiles (owner_id, reviewed_by), so the
    // embed must name the FK — bare profiles(...) is ambiguous and
    // PostgREST errors, which used to show admin an empty list.
    const { data: payments, error: payErr } = await admin
      .from('payments')
      .select('*, shops(slug, name, about, whatsapp, sections), profiles:profiles!payments_owner_id_fkey(email, display_name)')
      .order('submitted_at', { ascending: false }).limit(200);
    if (payErr) return json(res, 500, { error: 'Could not load payments: ' + payErr.message });
    // signed URLs so admin can view private screenshots (10 min)
    for (const p of payments || []) {
      if (p.screenshot_path) {
        const { data } = await admin.storage
          .from('payment-screenshots')
          .createSignedUrl(p.screenshot_path, 600);
        p.screenshot_url = data?.signedUrl ?? null;
      }
    }
    const { data: subs, error: subErr } = await admin
      .from('subscriptions').select('*')
      .order('created_at', { ascending: false }).limit(500);
    if (subErr) return json(res, 500, { error: 'Could not load subscriptions: ' + subErr.message });
    return json(res, 200, { payments: payments ?? [], subscriptions: subs ?? [] });
  }

  if (req.method !== 'POST') return json(res, 405, { error: 'GET or POST' });
  const { action, paymentId, shopId, note } = req.body || {};

  if (action === 'approve' || action === 'reject') {
    const { data: payment } = await admin
      .from('payments').select('*').eq('id', paymentId).maybeSingle();
    if (!payment) return json(res, 404, { error: 'Payment not found' });
    // The subscription THIS payment bought — never the shop's latest, so
    // reviewing an old payment can't pause/activate a newer period.
    const sub = await subForPayment(payment.id);
    const plan = planReview({ action, paymentStatus: payment.status, subStatus: sub?.status });
    if (plan.error) return json(res, plan.status, { error: plan.error });

    // Optimistic lock: only transition from the status we just read.
    const { data: updated, error: upErr } = await admin.from('payments').update({
      status: plan.paymentStatus,
      reviewed_at: new Date().toISOString(),
      reviewed_by: adminUser.id,
      review_note: note || null,
    }).eq('id', payment.id).eq('status', payment.status).select().maybeSingle();
    if (upErr || !updated) return json(res, 409, { error: 'Already reviewed — refresh the panel' });

    if (sub) {
      await admin.from('subscriptions')
        .update({ status: plan.subStatus }).eq('id', sub.id);
    }
    await logEvent(payment.shop_id, sub?.id, payment.id, adminUser.id,
      action === 'approve' ? 'approved' : 'rejected', note);
    return json(res, 200, { ok: true });
  }

  if (action === 'pause' || action === 'resume' || action === 'extend') {
    const sub = await latestSub(shopId);
    if (!sub) return json(res, 404, { error: 'No subscription for this shop' });
    let paymentStatus = null;
    if (sub.payment_id) {
      const { data: pay } = await admin.from('payments')
        .select('status').eq('id', sub.payment_id).maybeSingle();
      paymentStatus = pay?.status ?? null;
    }
    const plan = planSubAction({
      action, sub, paymentStatus, now: new Date(),
      periodDays: PERIOD_DAYS, graceDays: GRACE_DAYS,
    });
    if (plan.error) return json(res, plan.status, { error: plan.error });
    const patch = { status: plan.subStatus };
    if (plan.validUntil) {
      patch.valid_until = plan.validUntil.toISOString();
      patch.grace_until = plan.graceUntil.toISOString();
    }
    const { data: updated, error: upErr } = await admin.from('subscriptions')
      .update(patch).eq('id', sub.id).eq('status', sub.status).select().maybeSingle();
    if (upErr || !updated) return json(res, 409, { error: 'Changed just now — refresh the panel' });
    await logEvent(shopId, sub.id, sub.payment_id, adminUser.id,
      action === 'extend' ? 'extended' : action + 'd', note);
    return json(res, 200, { ok: true, status: plan.subStatus });
  }

  return json(res, 400, { error: 'Unknown action' });
}
