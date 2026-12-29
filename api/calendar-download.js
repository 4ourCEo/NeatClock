import {Buffer} from 'node:buffer'; import process from 'node:process';
import {createHash} from 'node:crypto';

const release = 'b9aa3fb433f2fc7adac6c08d1a0a601ab0351b44829753cecfb803b50edbc1c5';

export function createDownload(env, request) {
  return async function download(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const fail = (status, message) => {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.status(status).end(message);
    };
    const unavailable = () => fail(503, 'Download temporarily unavailable. Save this private link and retry. Do not pay again.');
    if (req.method !== 'GET') return fail(405, 'GET required.');
    const live = env.VERCEL_ENV === 'production';
    const mode = live ? 'live' : 'test';
    const key = env.NC9_STRIPE_READ_KEY;
    const link = env.NC9_PAYMENT_LINK_ID;
    const price = env.NC9_PRICE_ID;
    const zip = Buffer.from(env.NC9_ZIP_BASE64 || '', 'base64');
    if ((!live && env.VERCEL_ENV !== 'preview') || !key?.startsWith('rk_'+mode+'_') ||
        !/^plink_[a-zA-Z0-9]+$/.test(link || '') || !/^price_[a-zA-Z0-9]+$/.test(price || '') ||
        createHash('sha256').update(zip).digest('hex') !== release) return unavailable();
    const id = req.query?.session_id;
    const denied = () => fail(403, 'Unable to confirm a completed NeatClock payment. Check your receipt before trying again.');
    if (typeof id !== 'string' || !new RegExp('^cs_'+mode+'_[a-zA-Z0-9]{16,200}$').test(id)) return denied();
    try {
      const query = new URLSearchParams();
      query.append('expand[]', 'line_items');
      query.append('expand[]', 'payment_intent.latest_charge');
      const response = await request('https://api.stripe.com/v1/checkout/sessions/'+id+'?'+query, {
        headers:{Authorization:'Bearer '+key}, redirect:'error',signal:AbortSignal.timeout(8000)
      });
      if (response.status === 404) return denied();
      if (!response.ok) return unavailable();
      const s = await response.json();
      const items = s.line_items;
      const p = s.payment_intent;
      const charge = p?.latest_charge;
      if (s.id !== id || s.livemode !== live || s.payment_link !== link ||
          s.mode !== 'payment' || s.status !== 'complete' || s.payment_status !== 'paid' ||
          s.amount_subtotal !== 900 || !Number.isSafeInteger(s.total_details?.amount_tax) ||
          s.total_details.amount_tax < 0 || s.total_details.amount_discount !== 0 ||
          s.amount_total !== 900 + s.total_details.amount_tax || s.currency !== 'usd' || items?.has_more !== false ||
          items.data?.length !== 1 || items.data[0].price?.id !== price || items.data[0].quantity !== 1 ||
          p?.status !== 'succeeded' || p.amount_received !== s.amount_total || p.currency !== 'usd' ||
          charge?.paid !== true || charge.amount_refunded !== 0 || charge.disputed !== false) return denied();
    } catch { return unavailable(); }
    res.setHeader('Content-Type','application/zip');
    res.setHeader('Content-Disposition','attachment; filename="NeatClock-Business.zip"');
    return res.status(200).end(zip);
  };
}
export default createDownload(process.env, fetch);
