// POST /api/admin-review  { action, paymentId?, shopId?, note? }
// action: approve | reject | pause | resume | extend
// GET  /api/admin-review  → pending payments + shops overview for admin panel
import { admin, requireAdmin, json } from '../lib/supabase-server.js';

const PERIOD_DAYS = Number(process.env.OKSHOP_PERIOD_DAYS || 30);
const GRACE_DAYS = Number(process.env.OKSHOP_GRACE_DAYS || 2);

async function latestSub(shopId) {
  const { data } = await admin
    .from('subscriptions').select('*').eq('shop_id', shopId)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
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
    const { data: payments } = await admin
      .from('payments')
      .select('*, shops(slug, name, about, whatsapp, sections), profiles(email, display_name)')
      .order('submitted_at', { ascending: false }).limit(200);
    // signed URLs so admin can view private screenshots (10 min)
    for (const p of payments || []) {
      if (p.screenshot_path) {
        const { data } = await admin.storage
          .from('payment-screenshots')
          .createSignedUrl(p.screenshot_path, 600);
        p.screenshot_url = data?.signedUrl ?? null;
      }
    }
    const { data: subs } = await admin
      .from('subscriptions').select('*')
      .order('created_at', { ascending: false }).limit(500);
    return json(res, 200, { payments: payments ?? [], subscriptions: subs ?? [] });
  }

  if (req.method !== 'POST') return json(res, 405, { error: 'GET or POST' });
  const { action, paymentId, shopId, note } = req.body || {};

  if (action === 'approve' || action === 'reject') {
    const { data: payment } = await admin
      .from('payments').select('*').eq('id', paymentId).maybeSingle();
    if (!payment) return json(res, 404, { error: 'Payment not found' });
    const sub = await latestSub(payment.shop_id);

    await admin.from('payments').update({
      status: action === 'approve' ? 'approved' : 'rejected',
      reviewed_at: new Date().toISOString(),
      reviewed_by: adminUser.id,
      review_note: note || null,
    }).eq('id', payment.id);

    if (sub && sub.payment_id === payment.id) {
      await admin.from('subscriptions')
        .update({ status: action === 'approve' ? 'active' : 'rejected' })
        .eq('id', sub.id);
    }
    await logEvent(payment.shop_id, sub?.id, payment.id, adminUser.id,
      action === 'approve' ? 'approved' : 'rejected', note);
    return json(res, 200, { ok: true });
  }

  if (action === 'pause' || action === 'resume' || action === 'extend') {
    const sub = await latestSub(shopId);
    if (!sub) return json(res, 404, { error: 'No subscription for this shop' });

    if (action === 'pause') {
      await admin.from('subscriptions').update({ status: 'paused' }).eq('id', sub.id);
    } else if (action === 'resume') {
      const live = new Date(sub.grace_until) > new Date();
      await admin.from('subscriptions')
        .update({ status: live ? 'active' : 'expired' }).eq('id', sub.id);
    } else {
      // extend +30 days from valid_until (or now if already expired)
      const base = new Date(sub.valid_until) > new Date()
        ? new Date(sub.valid_until) : new Date();
      const validUntil = new Date(base.getTime() + PERIOD_DAYS * 864e5);
      const graceUntil = new Date(validUntil.getTime() + GRACE_DAYS * 864e5);
      await admin.from('subscriptions').update({
        status: 'active',
        valid_until: validUntil.toISOString(),
        grace_until: graceUntil.toISOString(),
      }).eq('id', sub.id);
    }
    await logEvent(shopId, sub.id, sub.payment_id, adminUser.id,
      action === 'extend' ? 'extended' : action + 'd', note);
    return json(res, 200, { ok: true });
  }

  return json(res, 400, { error: 'Unknown action' });
}
