// GET /api/shop-status?slug=yourbrand
// Public shop page data: live shop + products, or paused / not-found.
// Never exposes owner, payment or grace data.
import { admin, json } from '../lib/supabase-server.js';

export default async function handler(req, res) {
  try {
    const slug = String(req.query.slug || '').toLowerCase().trim();
    if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) {
      return json(res, 400, { error: 'valid slug required' });
    }
    const { data: shop, error } = await admin.from('shops')
      .select('id,slug,name,tagline,about,whatsapp,template,accent_color,font,logo_url,cover_url,offer_banner,timings,location,instagram,delivery_info,rating,sections')
      .eq('slug', slug).maybeSingle();
    if (error) return json(res, 500, { error: 'Shop lookup failed' });
    if (!shop) return json(res, 200, { status: 'not_found' });
    const { data: sub } = await admin.from('subscriptions')
      .select('status,grace_until').eq('shop_id', shop.id)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    const live = sub && ['provisional', 'active'].includes(sub.status)
      && new Date(sub.grace_until) > new Date();
    if (!live) return json(res, 200, { status: 'paused', slug: shop.slug });
    const { data: products } = await admin.from('products')
      .select('name,description,price_inr,mrp_inr,category,image_url,badge,in_stock,sort_order')
      .eq('shop_id', shop.id).order('sort_order');
    const extra = (shop.sections && shop.sections._extra) || {};
    const sections = { ...(shop.sections || {}) }; delete sections._extra;
    return json(res, 200, {
      status: 'live',
      shop: { ...shop, sections, gallery: extra.gallery || [],
        categories: extra.categories || [], reviewCount: extra.reviewCount || 0 },
      products: products || [],
    });
  } catch (e) {
    return json(res, 500, { error: 'Shop lookup failed' });
  }
}
