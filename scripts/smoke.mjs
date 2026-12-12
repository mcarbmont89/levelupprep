#!/usr/bin/env node
// End-to-end check against a running Worker (local `wrangler dev` or a staging deploy). Creates test data: never run it on production.
//   BASE_URL=http://localhost:8787 BOOTSTRAP_TOKEN=... node scripts/smoke.mjs
const BASE = process.env.BASE_URL ?? 'http://localhost:8787';
const BOOT = process.env.BOOTSTRAP_TOKEN;
const stamp = Date.now();
const jar = {};

async function call(who, method, path, body, extra = {}) {
  const res = await fetch(`${BASE}${path.startsWith('/api/') ? path : `/api/v1${path}`}`, {
    method,
    headers: { origin: BASE, ...(body ? { 'content-type': 'application/json' } : {}), ...(jar[who] ? { cookie: jar[who] } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) jar[who] = set.split(';')[0];
  const text = await res.text();
  let j = null;
  try { j = JSON.parse(text); } catch { /* csv */ }
  return { status: res.status, j, text };
}
let failures = 0;
function check(label, ok, detail = '') {
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : `  ${detail}`}`);
  if (!ok) failures++;
}
const PW = 'smoke-test-password-1';

const years = await call('anon', 'GET', '/school-years');
check('public school years', years.status === 200 && years.j.data.length >= 1, years.text);

const inq = await call('anon', 'POST', '/api/prep/inquiries', { parentName: 'Smoke Parent', parentEmail: `smoke-${stamp}@example.com`, firstName: 'Smoke', grade: '7th Grade' }, { 'idempotency-key': `smoke-${stamp}` });
check('interest form saves and echoes the receipt', inq.status === 201 && inq.j.receipt === `smoke-${stamp}`, inq.text);

if (BOOT) {
  const r = await call('owner', 'POST', '/auth/register', { email: `owner-${stamp}@example.com`, password: PW, parentName: 'Owner', bootstrapToken: BOOT });
  check('owner account with setup code', r.status === 200 || r.j?.error?.code === 'BAD_BOOTSTRAP', r.text);
}

const reg = await call('parent', 'POST', '/auth/register', { email: `smoke-${stamp}@example.com`, password: PW, parentName: 'Smoke Parent' });
check('family sign-up sets a cookie', reg.status === 200 && jar.parent?.startsWith('prep_session='), reg.text);
const s = await call('parent', 'POST', '/students', { firstName: 'Smoke', lastName: 'Kid', birthDate: '2014-01-01', currentGrade: 6 });
check('add student', s.status === 201, s.text);
const a = await call('parent', 'POST', '/applications', { studentId: s.j?.data?.id, entryGrade: 7, program: 'boys_basketball', academicGoals: 'A', athleticGoals: 'B' });
check('start application', a.status === 201, a.text);
const sub = await call('parent', 'POST', `/applications/${a.j?.data?.id}/submit`);
check('submit application', sub.status === 200 && sub.j.data.status === 'submitted', sub.text);

if (jar.owner) {
  const list = await call('owner', 'GET', '/admin/applications');
  check('office sees the application', list.status === 200 && list.j.data.applications.some((x) => x.id === a.j.data.id), list.text);
  const acc = await call('owner', 'PATCH', `/admin/applications/${a.j.data.id}`, { status: 'accepted', decisionNote: 'Welcome' });
  check('office accepts', acc.status === 200, acc.text);
  const leads = await call('owner', 'GET', '/admin/inquiries?stage=applied');
  check('interest entry moved to applied', leads.j?.data?.some((x) => x.email === `smoke-${stamp}@example.com`), leads.text);
}
const forbidden = await call('parent', 'GET', '/finance/balances');
check('families cannot see money', forbidden.status === 403, forbidden.text);
const page = await fetch(`${BASE}/members/`);
check('members page is served', page.status === 200 && (await page.text()).includes('/members/app.js'));

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
