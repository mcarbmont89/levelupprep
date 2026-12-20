// Marketing attribution sent by the site's forms (attribution.js): where the family first came from, and the
// latest visit with campaign information. Only known keys, short strings, nothing else is kept.
const TOUCH_KEYS = ['landing', 'referrer', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'click_type', 'click_id'];
const CLICK_TYPES = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid'];

function cleanTouch(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return null;
  const out = {};
  if (typeof t.at === 'string' && !Number.isNaN(Date.parse(t.at))) out.at = new Date(t.at).toISOString();
  for (const k of TOUCH_KEYS) {
    if (typeof t[k] !== 'string') continue;
    const s = t[k].trim().replace(/[\u0000-\u001f]/g, '').slice(0, k === 'referrer' ? 300 : k === 'click_id' ? 200 : 100);
    if (s) out[k] = s;
  }
  if (out.click_type && !CLICK_TYPES.includes(out.click_type)) { delete out.click_type; delete out.click_id; }
  return Object.keys(out).length ? out : null;
}

/** Accepts the object or its JSON text; returns JSON text to store, or null. */
export function cleanAttribution(raw) {
  let a = raw;
  if (typeof a === 'string') {
    if (a.length > 4000) return null;
    try { a = JSON.parse(a); } catch { return null; }
  }
  if (!a || typeof a !== 'object' || Array.isArray(a)) return null;
  const first = cleanTouch(a.first);
  const last = cleanTouch(a.last);
  if (!first && !last) return null;
  return JSON.stringify({ first: first ?? last, last: last ?? first });
}

/** Stored text back to an object for the hub feed. */
export const readAttribution = (text) => { try { return text ? JSON.parse(text) : null; } catch { return null; } };
