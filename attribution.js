// Where did this visitor come from? Remembers the first visit and the latest one that had campaign
// information (UTM tags, an ad click id or another website), for 90 days, in this browser only.
// Forms send it along with what the family typed, so the owner's CRM can tell which campaign brought each family.
// No cookies and nothing sent anywhere else.
(() => {
  const KEY = 'lu_attr';
  const DAYS = 90;
  const FIELDS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
  const CLICK_IDS = ['gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'ttclid'];
  const clip = (s, n) => String(s).trim().slice(0, n);
  let stored = null;
  try {
    const q = new URLSearchParams(location.search);
    const touch = { at: new Date().toISOString(), landing: clip(location.pathname, 200) };
    for (const k of FIELDS) if (q.get(k)) touch[k] = clip(q.get(k), 100);
    const click = CLICK_IDS.find((k) => q.get(k));
    if (click) { touch.click_type = click; touch.click_id = clip(q.get(click), 200); }
    let ref = '';
    try { const r = document.referrer ? new URL(document.referrer) : null; if (r && r.hostname !== location.hostname) ref = `${r.protocol}//${r.hostname}${r.pathname}`; } catch { /* no referrer */ }
    if (ref) touch.referrer = clip(ref, 300);
    const meaningful = FIELDS.some((k) => touch[k]) || click || ref;
    try { stored = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { stored = null; }
    if (!stored || !stored.first || Date.now() - Date.parse(stored.first.at) > DAYS * 864e5) stored = { first: touch, last: touch };
    else if (meaningful) stored.last = touch;
    try { localStorage.setItem(KEY, JSON.stringify(stored)); } catch { /* private mode: still sent with this page's forms */ }
  } catch { stored = null; }

  // Read again when a form is sent: another tab may have saved a newer campaign visit since this page opened.
  const current = () => {
    try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && s.first) return s; } catch { /* use this page's copy */ }
    return stored;
  };
  window.luAttribution = current;

  // Plain HTML forms that post to the site's own form handler get it as a hidden field.
  document.addEventListener('submit', (ev) => {
    const form = ev.target;
    const attr = current();
    if (!(form instanceof HTMLFormElement) || !attr) return;
    const action = form.getAttribute('action') || '';
    if (!action.startsWith('/api/')) return;
    let input = form.querySelector('input[name="_attribution"]');
    if (!input) { input = document.createElement('input'); input.type = 'hidden'; input.name = '_attribution'; form.append(input); }
    input.value = JSON.stringify(attr);
  }, true);
})();
