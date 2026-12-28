// Pure payment/subscription decisions — shared by /api routes, unit-tested.
export const DAY_MS = 864e5;

export function cleanUtr(v) {
  return String(v || '').replace(/[\s-]/g, '').trim();
}
export function utrError(utr) {
  if (!/^[0-9]{12}$/.test(utr)) return 'UTR must be exactly 12 digits';
  if (/^(\d)\1{11}$/.test(utr) || utr === '123456789012') {
    return 'That does not look like a real UTR — check PhonePe history';
  }
  return null;
}
export function screenshotPathOk(path, userId) {
  if (!path) return true;
  return new RegExp('^' + userId + '/[A-Za-z0-9][A-Za-z0-9._-]{0,80}\\.(jpg|jpeg|png|webp)$', 'i')
    .test(String(path));
}

// Decide a new payment submission against the latest subscription.
// Returns {error,status} to block, or {validUntil,graceUntil} to grant.
export function planSubmission({ current, currentPaymentStatus, now, periodDays = 30, graceDays = 2 }) {
  const t = now.getTime();
  if (current && current.status === 'provisional'
      && currentPaymentStatus === 'pending'
      && new Date(current.grace_until).getTime() > t) {
    return { error: 'Your previous payment is still being verified — access is already live. Renew after approval.', status: 409 };
  }
  const live = current && ['provisional', 'active', 'paused'].includes(current.status)
    && new Date(current.grace_until).getTime() > t;
  const base = live ? Math.max(t, new Date(current.valid_until).getTime()) : t;
  if (base > t + 61 * DAY_MS) {
    return { error: 'Already paid well ahead — renew closer to your renewal date.', status: 409 };
  }
  const validUntil = new Date(base + periodDays * DAY_MS);
  return { validUntil, graceUntil: new Date(validUntil.getTime() + graceDays * DAY_MS) };
}

// Admin transitions. Returns {paymentStatus?, subStatus} or {error,status}.
export function planReview({ action, paymentStatus, subStatus }) {
  if (action === 'approve') {
    if (paymentStatus === 'approved') return { error: 'Already approved', status: 409 };
    return { paymentStatus: 'approved', subStatus: subStatus === 'paused' ? 'paused' : 'active' };
  }
  if (action === 'reject') {
    if (paymentStatus === 'rejected') return { error: 'Already rejected', status: 409 };
    return { paymentStatus: 'rejected', subStatus: 'rejected' };
  }
  return { error: 'Unknown action', status: 400 };
}
export function planSubAction({ action, sub, paymentStatus, now, periodDays = 30, graceDays = 2 }) {
  const t = now.getTime();
  if (action === 'pause') {
    if (!['provisional', 'active'].includes(sub.status)) {
      return { error: 'Only a live subscription can be paused', status: 409 };
    }
    return { subStatus: 'paused' };
  }
  if (action === 'resume') {
    if (sub.status !== 'paused') return { error: 'Subscription is not paused', status: 409 };
    if (paymentStatus === 'rejected') return { error: 'Payment was rejected — customer must pay again', status: 409 };
    if (new Date(sub.grace_until).getTime() <= t) return { subStatus: 'expired' };
    return { subStatus: paymentStatus === 'approved' ? 'active' : 'provisional' };
  }
  if (action === 'extend') {
    const base = Math.max(t, new Date(sub.valid_until).getTime());
    const validUntil = new Date(base + periodDays * DAY_MS);
    return { subStatus: 'active', validUntil, graceUntil: new Date(validUntil.getTime() + graceDays * DAY_MS) };
  }
  return { error: 'Unknown action', status: 400 };
}
export function isLiveSub(sub, now = new Date()) {
  return !!sub && ['provisional', 'active'].includes(sub.status)
    && new Date(sub.grace_until).getTime() > now.getTime();
}
