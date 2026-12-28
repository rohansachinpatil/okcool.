// node tests/payment-logic.test.mjs
import assert from 'node:assert';
import { cleanUtr, utrError, screenshotPathOk, planSubmission, planReview, planSubAction, isLiveSub, DAY_MS } from '../lib/payment-logic.js';

const now = new Date('2026-12-28T10:00:00Z');
const iso = (d) => new Date(now.getTime() + d * DAY_MS).toISOString();
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };

t('utr clean/format', () => {
  assert.equal(cleanUtr(' 5123 4567-8901 '), '512345678901');
  assert.equal(utrError('512345678901'), null);
  assert.ok(utrError('12345')); assert.ok(utrError('51234567890a'));
  assert.ok(utrError('111111111111')); assert.ok(utrError('123456789012'));
});
t('screenshot path', () => {
  assert.ok(screenshotPathOk(null, 'u1'));
  assert.ok(screenshotPathOk('u1/123-payment.jpg', 'u1'));
  assert.ok(!screenshotPathOk('u2/123-payment.jpg', 'u1'));
  assert.ok(!screenshotPathOk('u1/../u2/x.jpg', 'u1'));
  assert.ok(!screenshotPathOk('u1/x.exe', 'u1'));
});
t('first payment: 30d + hidden 2d grace', () => {
  const p = planSubmission({ current: null, now });
  assert.equal(p.validUntil.toISOString(), iso(30));
  assert.equal(p.graceUntil.toISOString(), iso(32));
});
t('pending provisional blocks stacking fake UTRs', () => {
  const cur = { status: 'provisional', valid_until: iso(30), grace_until: iso(32) };
  assert.equal(planSubmission({ current: cur, currentPaymentStatus: 'pending', now }).status, 409);
});
t('early renewal stacks from valid_until', () => {
  const cur = { status: 'active', valid_until: iso(10), grace_until: iso(12) };
  assert.equal(planSubmission({ current: cur, currentPaymentStatus: 'approved', now }).validUntil.toISOString(), iso(40));
});
t('grace renewal gets full 30d from now (not from past valid_until)', () => {
  const cur = { status: 'active', valid_until: iso(-1), grace_until: iso(1) };
  assert.equal(planSubmission({ current: cur, currentPaymentStatus: 'approved', now }).validUntil.toISOString(), iso(30));
});
t('expired/rejected/paused-expired repay reactivates from now', () => {
  for (const status of ['expired', 'rejected', 'paused']) {
    const cur = { status, valid_until: iso(-5), grace_until: iso(-3) };
    assert.equal(planSubmission({ current: cur, currentPaymentStatus: 'rejected', now }).validUntil.toISOString(), iso(30), status);
  }
});
t('paused with time left: repay keeps remaining + 30', () => {
  const cur = { status: 'paused', valid_until: iso(10), grace_until: iso(12) };
  assert.equal(planSubmission({ current: cur, currentPaymentStatus: 'approved', now }).validUntil.toISOString(), iso(40));
});
t('paying far ahead blocked', () => {
  const cur = { status: 'active', valid_until: iso(80), grace_until: iso(82) };
  assert.equal(planSubmission({ current: cur, currentPaymentStatus: 'approved', now }).status, 409);
});
t('review transitions', () => {
  assert.deepEqual(planReview({ action: 'approve', paymentStatus: 'pending', subStatus: 'provisional' }),
    { paymentStatus: 'approved', subStatus: 'active' });
  assert.equal(planReview({ action: 'approve', paymentStatus: 'approved', subStatus: 'active' }).status, 409);
  assert.deepEqual(planReview({ action: 'reject', paymentStatus: 'approved', subStatus: 'active' }),
    { paymentStatus: 'rejected', subStatus: 'rejected' });
  assert.equal(planReview({ action: 'reject', paymentStatus: 'rejected', subStatus: 'rejected' }).status, 409);
  // approving a paused shop does not silently unpause
  assert.equal(planReview({ action: 'approve', paymentStatus: 'pending', subStatus: 'paused' }).subStatus, 'paused');
});
t('pause/resume/extend', () => {
  const live = { status: 'active', valid_until: iso(10), grace_until: iso(12) };
  assert.equal(planSubAction({ action: 'pause', sub: live, now }).subStatus, 'paused');
  assert.equal(planSubAction({ action: 'pause', sub: { ...live, status: 'rejected' }, now }).status, 409);
  assert.equal(planSubAction({ action: 'resume', sub: { ...live, status: 'paused' }, paymentStatus: 'approved', now }).subStatus, 'active');
  assert.equal(planSubAction({ action: 'resume', sub: { ...live, status: 'paused' }, paymentStatus: 'pending', now }).subStatus, 'provisional');
  assert.equal(planSubAction({ action: 'resume', sub: { ...live, status: 'paused' }, paymentStatus: 'rejected', now }).status, 409);
  assert.equal(planSubAction({ action: 'resume', sub: { status: 'paused', valid_until: iso(-5), grace_until: iso(-3) }, paymentStatus: 'approved', now }).subStatus, 'expired');
  const ext = planSubAction({ action: 'extend', sub: live, now });
  assert.equal(ext.validUntil.toISOString(), iso(40)); assert.equal(ext.graceUntil.toISOString(), iso(42));
  const extOld = planSubAction({ action: 'extend', sub: { status: 'expired', valid_until: iso(-5), grace_until: iso(-3) }, now });
  assert.equal(extOld.validUntil.toISOString(), iso(30));
});
t('isLiveSub latest semantics', () => {
  assert.ok(isLiveSub({ status: 'provisional', grace_until: iso(1) }, now));
  assert.ok(!isLiveSub({ status: 'paused', grace_until: iso(1) }, now));
  assert.ok(!isLiveSub({ status: 'active', grace_until: iso(-1) }, now));
  assert.ok(!isLiveSub(null, now));
});
console.log(n + ' tests passed');
