// Browser client for the static okshop site.
// Load supabase-js first (CDN or bundler), then this file.
// Only the anon key goes here — RLS protects the data.

import { createClient } from '@supabase/supabase-js';
// Static/no-build alternative:
// import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const SUPABASE_URL = 'https://YOUR-PROJECT-REF.supabase.co'; // TODO: fill after project creation
const SUPABASE_ANON_KEY = 'YOUR_ANON_PUBLIC_KEY';            // TODO: anon public key

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export const UPI_ID = '7020672694@axl';
export const PRICE_INR = 399;

// ------------------------------------------------------------- Google login
export async function signInWithGoogle() {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin + '/builder' },
  });
  if (error) throw error;
}

export async function signOut() {
  await supabase.auth.signOut();
}

export async function currentUser() {
  const { data } = await supabase.auth.getUser();
  return data.user ?? null;
}

// ------------------------------------------------------------------- shops
export async function myShop() {
  const user = await currentUser();
  if (!user) return null;
  const { data, error } = await supabase
    .from('shops').select('*').eq('owner_id', user.id)
    .order('created_at').limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

export async function saveShop(shop) {
  const user = await currentUser();
  if (!user) throw new Error('Sign in first');
  const row = { ...shop, owner_id: user.id };
  const { data, error } = row.id
    ? await supabase.from('shops').update(row).eq('id', row.id).eq('owner_id', user.id).select().single()
    : await supabase.from('shops').insert(row).select().single();
  if (error) {
    if (error.code === '23505') throw new Error('That link name is already taken');
    throw error;
  }
  return data;
}

export async function saveProducts(shopId, products) {
  // shop must belong to the caller (RLS also enforces this)
  const user = await currentUser();
  if (!user) throw new Error('Sign in first');
  const { data: shop } = await supabase.from('shops')
    .select('id').eq('id', shopId).eq('owner_id', user.id).maybeSingle();
  if (!shop) throw new Error('Shop not found for this account');
  // simple replace-all; fine at okshop scale (tens of products)
  const { error: delErr } = await supabase.from('products').delete().eq('shop_id', shopId);
  if (delErr) throw delErr;
  if (!products.length) return [];
  const rows = products.map((p, i) => ({ ...p, shop_id: shopId, sort_order: i }));
  const { data, error } = await supabase.from('products').insert(rows).select();
  if (error) throw error;
  return data;
}

// --------------------------------------------------------- public shop page
export async function publicShop(slug) {
  // RLS returns the shop only while its subscription is live (incl. grace).
  const { data: shop } = await supabase
    .from('shops').select('*').eq('slug', slug).maybeSingle();
  if (!shop) return null; // not found OR paused/expired → show paused page
  const { data: products } = await supabase
    .from('products').select('*').eq('shop_id', shop.id).order('sort_order');
  return { shop, products: products ?? [] };
}

// --------------------------------------------------------------- payments
export async function uploadScreenshot(file) {
  const user = await currentUser();
  if (!user) throw new Error('Sign in first');
  const path = `${user.id}/${Date.now()}-${file.name.replace(/[^\w.-]/g, '_')}`;
  const { error } = await supabase.storage
    .from('payment-screenshots').upload(path, file, { upsert: false });
  if (error) throw error;
  return path;
}

export async function submitPayment({ shopId, utr, screenshotPath }) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch('/api/submit-payment', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session?.access_token ?? ''}`,
    },
    body: JSON.stringify({ shopId, utr, screenshotPath }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || 'Payment submit failed');
  return body; // { status:'provisional', validUntil }
}

export async function mySubscription(shopId) {
  const user = await currentUser();
  if (!user) return null;
  const { data: shop } = await supabase.from('shops')
    .select('id').eq('id', shopId).eq('owner_id', user.id).maybeSingle();
  if (!shop) return null;
  const { data } = await supabase
    .from('subscriptions').select('status, valid_until, starts_at')
    .eq('shop_id', shopId).order('created_at', { ascending: false })
    .limit(1).maybeSingle();
  return data; // grace_until intentionally never selected/shown
}
