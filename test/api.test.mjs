import test from 'node:test';
import assert from 'node:assert/strict';
import { createApi } from '../api/index.js';
import { createD1 } from './d1-shim.mjs';

const ORIGIN = 'https://prep.test';
const clock = { t: new Date('2026-12-15T18:00:00Z') }; // Tuesday 10:00 in Indio
const api = createApi({ now: () => clock.t });
const baseEnv = () => ({ DB: createD1(), BOOTSTRAP_TOKEN: 'boot-secret-123' });

async function call(env, method, path, { body, cookie, headers = {}, raw, origin = ORIGIN } = {}) {
  const url = path.startsWith('/api/') ? `${ORIGIN}${path}` : `${ORIGIN}/api/v1${path}`;
  const res = await api(new Request(url, {
    method, headers: { ...(origin ? { origin } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  }), env);
  const ct = res.headers.get('content-type') ?? '';
  const text = await res.text();
  const set = res.headers.get('set-cookie');
  return { status: res.status, headers: res.headers, text, body: ct.includes('json') ? JSON.parse(text) : null, cookie: set ? set.split(';')[0] : null, setCookie: set };
}
const data = (r) => { assert.ok(r.body?.ok, `expected ok, got ${r.status} ${r.text}`); return r.body.data; };
const code = (r) => r.body?.error?.code;
const PW = 'correct-horse-battery';

async function signup(env, email = 'parent@prep.test', name = 'Parent') {
  const r = await call(env, 'POST', '/auth/register', { body: { email, password: PW, parentName: name, phone: '760-555-0100' } });
  assert.equal(r.status, 200, r.text);
  return r.cookie;
}
async function owner(env) {
  const r = await call(env, 'POST', '/auth/register', { body: { email: 'owner@prep.test', password: PW, parentName: 'Owner', bootstrapToken: 'boot-secret-123' } });
  assert.equal(r.status, 200, r.text);
  return r.cookie;
}
async function staffMember(env, ownerCookie, email = 'teacher@prep.test') {
  const made = data(await call(env, 'POST', '/admin/staff', { cookie: ownerCookie, body: { name: 'Ms. Lee', email, title: 'Study hall' } }));
  const r = await call(env, 'POST', '/auth/register', { body: { email, password: PW, parentName: 'Ms. Lee', inviteToken: made.inviteToken } });
  assert.equal(r.status, 200, r.text);
  return { id: made.id, cookie: r.cookie };
}
async function student(env, cookie, extra = {}) {
  return data(await call(env, 'POST', '/students', { cookie, body: { firstName: 'Jay', lastName: 'Diaz', birthDate: '2014-05-02', currentGrade: 6, gender: 'boy', ...extra } }));
}
async function draft(env, cookie, studentId, extra = {}) {
  return data(await call(env, 'POST', '/applications', { cookie, body: { studentId, entryGrade: 7, program: 'boys_basketball', educationProvider: 'epic', funding: 'provider_funding', academicGoals: 'Honors track', athleticGoals: 'Play varsity', ...extra } }));
}
/** Parent with a student enrolled for 2027-28. */
async function enrolledFamily(env, ownerCookie, email = 'parent@prep.test') {
  const p = await signup(env, email);
  const s = await student(env, p);
  const app = await draft(env, p, s.id);
  data(await call(env, 'POST', `/applications/${app.id}/submit`, { cookie: p }));
  data(await call(env, 'PATCH', `/admin/applications/${app.id}`, { cookie: ownerCookie, body: { status: 'accepted', decisionNote: 'Welcome!' } }));
  data(await call(env, 'PUT', '/family', { cookie: p, body: { parentName: 'Parent', phone: '760-555-0100', emergencyContact: 'Abuela, 760-555-0199' } }));
  data(await call(env, 'POST', '/family/waiver', { cookie: p, body: { accepted: true, signedName: 'Parent' } }));
  const enr = data(await call(env, 'POST', `/applications/${app.id}/confirm`, { cookie: p }));
  return { cookie: p, student: s, app, enrollment: enr };
}

test('answers 503 until the database is bound', async () => {
  const r = await call({}, 'GET', '/school-years');
  assert.equal(r.status, 503);
  assert.equal(code(r), 'DB_NOT_CONFIGURED');
});

test('public school years hide tuition', async () => {
  const env = baseEnv();
  const years = data(await call(env, 'GET', '/school-years'));
  assert.equal(years.length, 2);
  assert.equal(years[0].id, '2027-28');
  assert.equal(years[0].applicationsOpen, true);
  assert.ok(!('tuitionCents' in years[0]));
});

test('accounts: own cookie name, secure flags, me, weak password', async () => {
  const env = baseEnv();
  assert.equal(code(await call(env, 'POST', '/auth/register', { body: { email: 'a@x.com', password: 'short', parentName: 'A' } })), 'WEAK_PASSWORD');
  const r = await call(env, 'POST', '/auth/register', { body: { email: 'Maria@Example.com', password: PW, parentName: 'Maria' } });
  assert.ok(r.cookie.startsWith('prep_session='));
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax']) assert.ok(r.setCookie.includes(flag), flag);
  const me = data(await call(env, 'GET', '/me', { cookie: r.cookie }));
  assert.equal(me.email, 'maria@example.com');
  assert.equal(me.role, 'parent');
  assert.equal(me.family.parentName, 'Maria');
  assert.equal(code(await call(env, 'GET', '/me')), 'UNAUTHENTICATED');
});

test('cross-site writes are refused', async () => {
  const env = baseEnv();
  const r = await call(env, 'POST', '/auth/login', { body: { email: 'x@y.com', password: PW }, origin: 'https://evil.test' });
  assert.equal(code(r), 'BAD_ORIGIN');
});

test('application lifecycle: draft, edit, submit, locked after submit', async () => {
  const env = baseEnv();
  const p = await signup(env);
  const s = await student(env, p, { birthDate: undefined });
  const app = await draft(env, p, s.id, { athleticGoals: '' });
  assert.equal(app.status, 'draft');

  const incomplete = await call(env, 'POST', `/applications/${app.id}/submit`, { cookie: p });
  assert.equal(code(incomplete), 'INCOMPLETE');
  assert.deepEqual(incomplete.body.error.missing, ['student_birth_date', 'athletic_goals']);

  data(await call(env, 'PATCH', `/students/${s.id}`, { cookie: p, body: { birthDate: '2014-05-02' } }));
  data(await call(env, 'PATCH', `/applications/${app.id}`, { cookie: p, body: { athleticGoals: 'Play varsity' } }));
  const sub = data(await call(env, 'POST', `/applications/${app.id}/submit`, { cookie: p }));
  assert.equal(sub.status, 'submitted');
  assert.ok(sub.submittedAt);

  assert.equal(code(await call(env, 'PATCH', `/applications/${app.id}`, { cookie: p, body: { notes: 'late change' } })), 'NOT_EDITABLE');
  assert.equal(code(await call(env, 'POST', `/applications/${app.id}/submit`, { cookie: p })), 'BAD_TRANSITION');
  assert.equal(code(await call(env, 'POST', `/applications/${app.id}/confirm`, { cookie: p })), 'BAD_TRANSITION');
});

test('one live application per student and year; grade range enforced', async () => {
  const env = baseEnv();
  const p = await signup(env);
  const s = await student(env, p);
  assert.equal(code(await call(env, 'POST', '/applications', { cookie: p, body: { studentId: s.id, entryGrade: 4, program: 'boys_basketball' } })), 'VALIDATION');
  const a = await draft(env, p, s.id);
  assert.equal(code(await call(env, 'POST', '/applications', { cookie: p, body: { studentId: s.id, entryGrade: 7, program: 'boys_basketball' } })), 'ALREADY_APPLIED');
  data(await call(env, 'POST', `/applications/${a.id}/withdraw`, { cookie: p }));
  await draft(env, p, s.id); // a withdrawn one can be replaced
});

test('applications closed: refused', async () => {
  const env = baseEnv();
  const o = await owner(env);
  data(await call(env, 'PATCH', '/admin/school-years/2027-28', { cookie: o, body: { applicationsOpen: false } }));
  const p = await signup(env);
  const s = await student(env, p);
  assert.equal(code(await call(env, 'POST', '/applications', { cookie: p, body: { studentId: s.id, schoolYearId: '2027-28', entryGrade: 7, program: 'boys_basketball' } })), 'APPLICATIONS_CLOSED');
});

test('families only ever see their own data', async () => {
  const env = baseEnv();
  const a = await signup(env, 'a@prep.test');
  const b = await signup(env, 'b@prep.test');
  const s = await student(env, a);
  const app = await draft(env, a, s.id);
  assert.equal(code(await call(env, 'PATCH', `/students/${s.id}`, { cookie: b, body: { firstName: 'X' } })), 'NOT_FOUND');
  assert.equal(code(await call(env, 'POST', `/applications/${app.id}/submit`, { cookie: b })), 'NOT_FOUND');
  assert.equal(data(await call(env, 'GET', '/applications', { cookie: b })).length, 0);
  assert.equal(code(await call(env, 'GET', '/admin/applications', { cookie: a })), 'FORBIDDEN');
  assert.equal(code(await call(env, 'GET', '/staff/roster', { cookie: a })), 'FORBIDDEN');
  assert.equal(code(await call(env, 'GET', '/finance/balances', { cookie: a })), 'FORBIDDEN');
});

test('office decisions: assessment, accept, internal note stays internal, bad moves refused', async () => {
  const env = baseEnv();
  const o = await owner(env);
  const p = await signup(env);
  const s = await student(env, p);
  const app = await draft(env, p, s.id);
  assert.equal(code(await call(env, 'PATCH', `/admin/applications/${app.id}`, { cookie: o, body: { status: 'accepted' } })), 'BAD_TRANSITION'); // still a draft
  assert.equal(data(await call(env, 'GET', '/admin/applications', { cookie: o })).applications.length, 0); // drafts are private

  data(await call(env, 'POST', `/applications/${app.id}/submit`, { cookie: p }));
  const missingTime = await call(env, 'PATCH', `/admin/applications/${app.id}`, { cookie: o, body: { status: 'assessment' } });
  assert.equal(code(missingTime), 'VALIDATION');
  const d = data(await call(env, 'PATCH', `/admin/applications/${app.id}`, { cookie: o, body: { status: 'assessment', assessmentAt: '2027-01-08T17:00:00Z', internalNote: 'Strong shooter' } }));
  assert.equal(d.application.status, 'assessment');
  data(await call(env, 'PATCH', `/admin/applications/${app.id}`, { cookie: o, body: { status: 'accepted', decisionNote: 'Welcome to Prep!' } }));

  const mine = data(await call(env, 'GET', '/applications', { cookie: p }))[0];
  assert.equal(mine.status, 'accepted');
  assert.equal(mine.decisionNote, 'Welcome to Prep!');
  assert.ok(!('internalNote' in mine));
  const detail = data(await call(env, 'GET', `/admin/applications/${app.id}`, { cookie: o }));
  assert.deepEqual(detail.history.map((h) => h.action), ['submitted', 'assessment', 'accepted']);
  assert.equal(detail.application.internalNote, 'Strong shooter');
});

test('confirming a place needs the waiver and an emergency contact, and happens once', async () => {
  const env = baseEnv();
  const o = await owner(env);
  const p = await signup(env);
  const s = await student(env, p);
  const app = await draft(env, p, s.id);
  data(await call(env, 'POST', `/applications/${app.id}/submit`, { cookie: p }));
  data(await call(env, 'PATCH', `/admin/applications/${app.id}`, { cookie: o, body: { status: 'accepted' } }));

  const blocked = await call(env, 'POST', `/applications/${app.id}/confirm`, { cookie: p });
  assert.equal(code(blocked), 'INCOMPLETE');
  assert.deepEqual(blocked.body.error.missing, ['waiver', 'emergency_contact']);

  data(await call(env, 'PUT', '/family', { cookie: p, body: { parentName: 'Parent', emergencyContact: 'Abuela 760-555-0199' } }));
  data(await call(env, 'POST', '/family/waiver', { cookie: p, body: { accepted: true, signedName: 'Parent' } }));
  const [first, second] = await Promise.all([
    call(env, 'POST', `/applications/${app.id}/confirm`, { cookie: p }),
    call(env, 'POST', `/applications/${app.id}/confirm`, { cookie: p }),
  ]);
  assert.deepEqual([first.status, second.status].sort(), [201, 409]);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM enrollments').get().n, 1);
  assert.equal(data(await call(env, 'GET', '/applications', { cookie: p }))[0].status, 'enrolled');
});

test('the office can enroll in person and set a team', async () => {
  const env = baseEnv();
  const o = await owner(env);
  const p = await signup(env);
  const s = await student(env, p);
  const app = await draft(env, p, s.id);
  data(await call(env, 'POST', `/applications/${app.id}/submit`, { cookie: p }));
  data(await call(env, 'PATCH', `/admin/applications/${app.id}`, { cookie: o, body: { status: 'accepted' } }));
  const e = data(await call(env, 'PATCH', `/admin/applications/${app.id}`, { cookie: o, body: { status: 'enrolled', team: '7th Boys' } }));
  assert.equal(e.team, '7th Boys');
  assert.equal(e.grade, 7);
});

test('staff: roster without money or contacts, attendance, academic checks', async () => {
  const env = baseEnv();
  const o = await owner(env);
  const t = await staffMember(env, o);
  const fam = await enrolledFamily(env, o);

  const roster = data(await call(env, 'GET', '/staff/roster', { cookie: t.cookie }));
  assert.equal(roster.students.length, 1);
  assert.deepEqual(Object.keys(roster.students[0]).sort(), ['enrollmentId', 'grade', 'name', 'program', 'team']);
  assert.equal(code(await call(env, 'GET', '/finance/balances', { cookie: t.cookie })), 'FORBIDDEN');
  assert.equal(code(await call(env, 'GET', '/admin/families', { cookie: t.cookie })), 'FORBIDDEN');

  const eid = fam.enrollment.id;
  assert.equal(code(await call(env, 'PUT', '/staff/attendance', { cookie: t.cookie, body: { day: '2026-12-16', block: 'training', marks: [{ enrollmentId: eid, status: 'present' }] } })), 'FUTURE_DAY');
  assert.equal(code(await call(env, 'PUT', '/staff/attendance', { cookie: t.cookie, body: { day: '2026-12-15', block: 'training', marks: [{ enrollmentId: 'nope', status: 'present' }] } })), 'UNKNOWN_STUDENT');
  data(await call(env, 'PUT', '/staff/attendance', { cookie: t.cookie, body: { day: '2026-12-15', block: 'study_hall', marks: [{ enrollmentId: eid, status: 'late' }] } }));
  data(await call(env, 'PUT', '/staff/attendance', { cookie: t.cookie, body: { day: '2026-12-15', block: 'study_hall', marks: [{ enrollmentId: eid, status: 'present' }] } })); // re-save overwrites
  data(await call(env, 'PUT', '/staff/attendance', { cookie: t.cookie, body: { day: '2026-12-15', block: 'training', marks: [{ enrollmentId: eid, status: 'absent' }] } }));
  const day = data(await call(env, 'GET', '/staff/attendance?day=2026-12-15', { cookie: t.cookie }));
  assert.deepEqual(day.students[0].marks, { study_hall: 'present', training: 'absent' });

  const chk = data(await call(env, 'PUT', '/staff/academic-checks', { cookie: t.cookie, body: { weekOf: '2026-12-17', checks: [{ enrollmentId: eid, status: 'watch', note: 'Math quiz missing' }] } }));
  assert.equal(chk.weekOf, '2026-12-14');

  const report = await call(env, 'GET', '/staff/attendance/report?from=2026-12-14&to=2026-12-15&format=csv', { cookie: t.cookie });
  assert.ok(report.text.includes('Jay Diaz,7,,2,1,0,50'), report.text);

  // The family sees it too.
  const mine = data(await call(env, 'GET', '/enrollments', { cookie: fam.cookie }))[0];
  assert.equal(mine.attendance30d, 50);
  assert.equal(mine.latestCheck.status, 'watch');
  const hist = data(await call(env, 'GET', `/enrollments/${eid}/attendance`, { cookie: fam.cookie }));
  assert.equal(hist.attendance.length, 2);
  const other = await signup(env, 'other@prep.test');
  assert.equal(code(await call(env, 'GET', `/enrollments/${eid}/attendance`, { cookie: other })), 'NOT_FOUND');
});

test('deactivated staff are signed out', async () => {
  const env = baseEnv();
  const o = await owner(env);
  const t = await staffMember(env, o);
  data(await call(env, 'PATCH', `/admin/staff/${t.id}`, { cookie: o, body: { active: false } }));
  assert.equal(code(await call(env, 'GET', '/staff/roster', { cookie: t.cookie })), 'UNAUTHENTICATED');
});

test('money: only the owner; tuition copied at enrollment; payments, refunds, balances', async () => {
  const env = baseEnv();
  const o = await owner(env);
  data(await call(env, 'PATCH', '/admin/school-years/2027-28', { cookie: o, body: { tuitionCents: 900000, depositCents: 50000 } }));
  const fam = await enrolledFamily(env, o);
  // A later price change does not touch an enrollment already made.
  data(await call(env, 'PATCH', '/admin/school-years/2027-28', { cookie: o, body: { tuitionCents: 1000000 } }));
  const eid = fam.enrollment.id;

  // A second admin (front desk) without finance access.
  const inv = env.DB.raw;
  const desk = await signup(env, 'desk@prep.test', 'Desk');
  inv.prepare("UPDATE users SET role = 'admin' WHERE email = 'desk@prep.test'").run();
  assert.equal(code(await call(env, 'POST', `/finance/enrollments/${eid}/payments`, { cookie: desk, body: { kind: 'deposit', amountCents: 50000, method: 'check' } })), 'FORBIDDEN');
  assert.equal(code(await call(env, 'PATCH', '/admin/school-years/2027-28', { cookie: desk, body: { tuitionCents: 1 } })), 'FORBIDDEN');
  assert.ok(!('tuitionCents' in data(await call(env, 'GET', '/admin/school-years', { cookie: desk }))[0]));

  assert.equal(code(await call(env, 'POST', `/finance/enrollments/${eid}/payments`, { cookie: o, body: { kind: 'tuition', amountCents: 0, method: 'cash' } })), 'VALIDATION');
  data(await call(env, 'POST', `/finance/enrollments/${eid}/payments`, { cookie: o, body: { kind: 'deposit', amountCents: 50000, method: 'check', reference: '#1042', paidOn: '2026-12-15' } }));
  data(await call(env, 'POST', `/finance/enrollments/${eid}/payments`, { cookie: o, body: { kind: 'tuition', amountCents: 400000, method: 'provider_funding', paidOn: '2026-12-15' } }));
  const m = data(await call(env, 'POST', `/finance/enrollments/${eid}/payments`, { cookie: o, body: { kind: 'refund', amountCents: 10000, method: 'check', paidOn: '2026-12-15' } }));
  assert.deepEqual(m.balance, { tuitionCents: 900000, paidCents: 440000, dueCents: 460000, creditCents: 0, pendingCents: 0 });

  const bal = data(await call(env, 'GET', '/finance/balances', { cookie: o }));
  assert.equal(bal.totals.dueCents, 460000);
  const sum = data(await call(env, 'GET', '/finance/summary?from=2026-12-01&to=2026-12-31', { cookie: o }));
  assert.equal(sum.totalCents, 440000);
  assert.equal(sum.byMethod.provider_funding, 400000);

  // Scholarship
  const adj = data(await call(env, 'PUT', `/finance/enrollments/${eid}/tuition`, { cookie: o, body: { tuitionCents: 700000, note: 'sibling discount' } }));
  assert.equal(adj.balance.dueCents, 260000);

  // The family sees its own balance.
  assert.equal(data(await call(env, 'GET', '/enrollments', { cookie: fam.cookie }))[0].balance.dueCents, 260000);
});

test('tuition installments: plan must match tuition; bank transfers wait for the owner to confirm them', async () => {
  const env = baseEnv();
  const o = await owner(env);
  data(await call(env, 'PATCH', '/admin/school-years/2027-28', { cookie: o, body: { tuitionCents: 900000, depositCents: 50000 } }));
  const fam = await enrolledFamily(env, o);
  const eid = fam.enrollment.id;
  const desk = await signup(env, 'desk@prep.test', 'Desk');
  env.DB.raw.prepare("UPDATE users SET role = 'admin' WHERE email = 'desk@prep.test'").run();

  // Plan: deposit + 2 installments. Must add up to the tuition.
  const bad = await call(env, 'PUT', `/finance/enrollments/${eid}/plan`, { cookie: o, body: { installments: [{ dueOn: '2026-12-10', amountCents: 50000 }, { dueOn: '2027-01-10', amountCents: 100000 }] } });
  assert.equal(code(bad), 'PLAN_TOTAL');
  const plan = [{ dueOn: '2026-12-10', amountCents: 50000, label: 'Deposit' }, { dueOn: '2027-01-10', amountCents: 425000 }, { dueOn: '2027-02-10', amountCents: 425000 }];
  assert.equal(code(await call(env, 'PUT', `/finance/enrollments/${eid}/plan`, { cookie: desk, body: { installments: plan } })), 'FORBIDDEN');
  let m = data(await call(env, 'PUT', `/finance/enrollments/${eid}/plan`, { cookie: o, body: { installments: plan } }));
  assert.deepEqual(m.plan.map((i) => [i.label, i.status]), [['Deposit', 'overdue'], ['Installment 2', 'due'], ['Installment 3', 'due']], 'today is Dec 15: the deposit date passed');

  // A bank transfer is recorded as pending: it does not lower the balance yet, and the deposit stays overdue.
  m = data(await call(env, 'POST', `/finance/enrollments/${eid}/payments`, { cookie: o, body: { kind: 'deposit', amountCents: 50000, method: 'bank_transfer', reference: 'Wire 88812', paidOn: '2026-12-14' } }));
  const transfer = m.payments[0];
  assert.equal(transfer.status, 'pending');
  assert.equal(m.balance.paidCents, 0);
  assert.equal(m.balance.pendingCents, 50000);
  assert.equal(m.plan[0].status, 'overdue');

  const p = data(await call(env, 'GET', '/finance/pending', { cookie: o }));
  assert.equal(p.transfers.length, 1);
  assert.equal(p.transfers[0].reference, 'Wire 88812');
  assert.equal(p.overdue.length, 1);
  assert.equal(p.overdue[0].waitingForBankCents, 50000);
  assert.equal(code(await call(env, 'GET', '/finance/pending', { cookie: desk })), 'FORBIDDEN');

  // The family sees it as being checked, not as paid.
  let mine = data(await call(env, 'GET', '/enrollments', { cookie: fam.cookie }))[0];
  assert.equal(mine.balance.paidCents, 0);
  assert.equal(mine.payments[0].status, 'pending');
  assert.equal(mine.plan.length, 3);

  // Only money access can confirm; then it counts.
  assert.equal(code(await call(env, 'POST', `/finance/payments/${transfer.id}/confirm`, { cookie: desk, body: { received: true } })), 'FORBIDDEN');
  m = data(await call(env, 'POST', `/finance/payments/${transfer.id}/confirm`, { cookie: o, body: { received: true, receivedOn: '2026-12-15' } }));
  assert.equal(m.payments[0].status, 'received');
  assert.equal(m.payments[0].confirmedBy, 'owner@prep.test');
  assert.equal(m.payments[0].paidOn, '2026-12-15');
  assert.equal(m.balance.paidCents, 50000);
  assert.equal(m.plan[0].status, 'paid');
  assert.equal(code(await call(env, 'POST', `/finance/payments/${transfer.id}/confirm`, { cookie: o, body: { received: false } })), 'ALREADY_DECIDED');

  // A transfer that never arrived is rejected and never counts.
  m = data(await call(env, 'POST', `/finance/enrollments/${eid}/payments`, { cookie: o, body: { kind: 'tuition', amountCents: 425000, method: 'bank_transfer', paidOn: '2026-12-15' } }));
  const ghost = m.payments.find((x) => x.status === 'pending');
  m = data(await call(env, 'POST', `/finance/payments/${ghost.id}/confirm`, { cookie: o, body: { received: false, note: 'Not in the bank after 5 days' } }));
  assert.equal(m.balance.paidCents, 50000);
  assert.equal(m.balance.pendingCents, 0);
  mine = data(await call(env, 'GET', '/enrollments', { cookie: fam.cookie }))[0];
  assert.equal(mine.payments.length, 1, 'the family does not see the rejected transfer');

  // Already in the bank when recorded: received at once. Other methods are always received.
  m = data(await call(env, 'POST', `/finance/enrollments/${eid}/payments`, { cookie: o, body: { kind: 'tuition', amountCents: 100000, method: 'bank_transfer', inBank: true, paidOn: '2026-12-15' } }));
  assert.equal(m.balance.paidCents, 150000);
  const bal = data(await call(env, 'GET', '/finance/balances', { cookie: o }));
  assert.equal(bal.totals.paidCents, 150000);
  assert.equal(bal.enrollments[0].hasPlan, true);
  assert.equal(bal.enrollments[0].nextDueOn, '2027-01-10');
  const sum = data(await call(env, 'GET', '/finance/summary?from=2026-12-01&to=2026-12-31', { cookie: o }));
  assert.equal(sum.totalCents, 150000, 'the summary counts only received money');

  // The CRM feed carries the status of each payment and the plan.
  env.HUB_TOKEN = 'hub-secret-for-tests-0001';
  const snap = data(await call(env, 'GET', '/hub/snapshot', { headers: { authorization: 'Bearer hub-secret-for-tests-0001' } }));
  assert.deepEqual(snap.payments.map((x) => x.status).sort(), ['received', 'received', 'rejected']);
  assert.deepEqual(snap.installments.map((i) => i.status), ['paid', 'partial', 'due']);
  assert.equal(snap.installments[0].familyId, fam.enrollment.familyId ?? snap.enrollments[0].familyId);
  assert.equal(snap.enrollments[0].paidCents, 150000);

  // Clearing the plan
  m = data(await call(env, 'PUT', `/finance/enrollments/${eid}/plan`, { cookie: o, body: { installments: [] } }));
  assert.deepEqual(m.plan, []);
});

test('interest list: all three website forms, idempotent, linked to accounts, admin pipeline', async () => {
  const env = baseEnv();
  const send = (body, key) => call(env, 'POST', '/api/prep/inquiries', { body, headers: key ? { 'idempotency-key': key } : {} });

  const home = await send({ firstName: 'Ana', lastName: 'Ruiz', parentName: 'Rosa Ruiz', parentEmail: 'Rosa@Example.com', parentPhone: '760-555-0111', grade: '7th Grade', program: 'Girls Basketball', eduProvider: 'BEST Academy', position: 'PG', filmLink: 'https://youtu.be/x', notes: 'Loves defense' }, 'receipt-home-0001');
  assert.equal(home.status, 201);
  assert.deepEqual(home.body, { ok: true, receipt: 'receipt-home-0001' });
  assert.equal((await send({ parentName: 'Rosa Ruiz', parentEmail: 'rosa@example.com' }, 'receipt-home-0001')).status, 201); // double click
  await send({ parentName: 'Sam', parentEmail: 'sam@example.com', firstName: 'Leo', grade: '5th', notes: '' }, 'receipt-adm-0002');
  await send({ parentName: 'Kim', email: 'kim@example.com', phone: '760-555-0122', studentName: 'Max Kim', age: 11, currentGrade: '5', entryGrade: '6', gender: 'boy', sports: ['basketball', 'track'], consent: true, notes: 'From the Hoops site' }, 'receipt-luha-0003');

  assert.equal((await send({ parentName: '', parentEmail: 'x@y.com' })).body.error, 'Please enter the parent or guardian name.');
  assert.equal((await send({ parentName: 'No contact' })).status, 400);
  assert.equal((await send({ parentName: 'Bot', parentEmail: 'bot@x.com', _honey: 'yes' })).status, 201); // silently dropped

  const o = await owner(env);
  const list = data(await call(env, 'GET', '/admin/inquiries', { cookie: o }));
  assert.equal(list.length, 3);
  const rosa = list.find((r) => r.email === 'rosa@example.com');
  assert.equal(rosa.program, 'girls_basketball');
  assert.equal(rosa.educationProvider, 'best');
  assert.equal(rosa.details.position, 'PG');
  assert.deepEqual(list.find((r) => r.email === 'kim@example.com').details.sports, ['basketball', 'track']);

  // When Rosa creates an account and submits an application, her interest entry becomes "applied".
  const p = await signup(env, 'rosa@example.com', 'Rosa Ruiz');
  const s = await student(env, p, { firstName: 'Ana', lastName: 'Ruiz', gender: 'girl' });
  const app = await draft(env, p, s.id, { program: 'girls_basketball' });
  data(await call(env, 'POST', `/applications/${app.id}/submit`, { cookie: p }));
  const after = data(await call(env, 'GET', '/admin/inquiries?stage=applied', { cookie: o }));
  assert.equal(after.length, 1);
  assert.equal(after[0].email, 'rosa@example.com');

  data(await call(env, 'PATCH', `/admin/inquiries/${list.find((r) => r.email === 'sam@example.com').id}`, { cookie: o, body: { stage: 'contacted' } }));
  const csvRes = await call(env, 'GET', '/admin/inquiries?format=csv', { cookie: o });
  assert.ok(csvRes.headers.get('content-type').includes('text/csv'));
  assert.ok(csvRes.text.split('\n').length === 4);
});

test('interest form accepts the Hoops site, not other sites', async () => {
  const env = baseEnv();
  const pre = await api(new Request(`${ORIGIN}/api/prep/inquiries`, { method: 'OPTIONS', headers: { origin: 'https://leveluphoopsacademy.com', 'access-control-request-method': 'POST' } }), env);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'https://leveluphoopsacademy.com');
  const r = await call(env, 'POST', '/api/prep/inquiries', { body: { parentName: 'Kim', email: 'kim@example.com' }, origin: 'https://leveluphoopsacademy.com' });
  assert.equal(r.status, 201);
  assert.equal(r.headers.get('access-control-allow-origin'), 'https://leveluphoopsacademy.com');
  const evil = await call(env, 'POST', '/api/prep/inquiries', { body: { parentName: 'X', email: 'x@example.com' }, origin: 'https://evil.test' });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
});

test('interest form is rate limited per address', async () => {
  const env = baseEnv();
  for (let i = 0; i < 10; i++) {
    const r = await call(env, 'POST', '/api/prep/inquiries', { body: { parentName: `P${i}`, parentEmail: `p${i}@x.com` }, headers: { 'cf-connecting-ip': '1.2.3.4' } });
    assert.equal(r.status, 201);
  }
  const r = await call(env, 'POST', '/api/prep/inquiries', { body: { parentName: 'P', parentEmail: 'p@x.com' }, headers: { 'cf-connecting-ip': '1.2.3.4' } });
  assert.equal(r.status, 429);
});

test('announcements reach the right audience', async () => {
  const env = baseEnv();
  const o = await owner(env);
  const t = await staffMember(env, o);
  const fam = await enrolledFamily(env, o);
  const applicant = await signup(env, 'new@prep.test');
  data(await call(env, 'POST', '/admin/announcements', { cookie: o, body: { title: 'Open house', body: 'Jan 10', audience: 'families' } }));
  data(await call(env, 'POST', '/admin/announcements', { cookie: o, body: { title: 'Uniform pickup', body: 'Friday', audience: 'enrolled' } }));
  data(await call(env, 'POST', '/admin/announcements', { cookie: o, body: { title: 'Staff meeting', body: 'Monday', audience: 'staff' } }));
  const titles = async (cookie) => data(await call(env, 'GET', '/announcements', { cookie })).map((a) => a.title).sort();
  assert.deepEqual(await titles(fam.cookie), ['Open house', 'Uniform pickup']);
  assert.deepEqual(await titles(applicant), ['Open house']);
  assert.deepEqual(await titles(t.cookie), ['Staff meeting']);
});

test('withdrawing an enrollment removes the student from rosters', async () => {
  const env = baseEnv();
  const o = await owner(env);
  const fam = await enrolledFamily(env, o);
  data(await call(env, 'PATCH', `/admin/enrollments/${fam.enrollment.id}`, { cookie: o, body: { status: 'withdrawn', note: 'Moved away' } }));
  assert.equal(data(await call(env, 'GET', '/staff/roster', { cookie: o })).students.length, 0);
  assert.equal(data(await call(env, 'GET', '/applications', { cookie: fam.cookie }))[0].status, 'withdrawn');
});

test('CRM feed: off without a token, refuses wrong tokens, returns families, enrollments with balance, payments and interest list', async () => {
  const env = baseEnv();
  const hub = (token) => call(env, 'GET', '/hub/snapshot', { headers: token ? { authorization: `Bearer ${token}` } : {} });
  assert.equal(code(await hub('anything')), 'HUB_OFF');
  env.HUB_TOKEN = 'hub-secret-token-123';
  assert.equal(code(await hub()), 'BAD_HUB_TOKEN');
  assert.equal(code(await hub('hub-secret-token-12')), 'BAD_HUB_TOKEN');

  const o = await owner(env);
  data(await call(env, 'PATCH', '/admin/school-years/2027-28', { cookie: o, body: { tuitionCents: 900000 } }));
  const fam = await enrolledFamily(env, o);
  data(await call(env, 'POST', `/finance/enrollments/${fam.enrollment.id}/payments`, { cookie: o, body: { kind: 'deposit', amountCents: 50000, method: 'check', paidOn: '2026-12-15' } }));
  env.DB.raw.prepare('UPDATE applications SET internal_note = ? WHERE id = ?').run('secret office note', fam.app.id);
  await call(env, 'POST', '/api/prep/inquiries', { body: { parentName: 'Rosa Ruiz', parentEmail: 'rosa@example.com', parentPhone: '760-555-0111', firstName: 'Ana', lastName: 'Ruiz', grade: '7th Grade' }, headers: { 'idempotency-key': 'receipt-hub-0001' } });

  const snap = data(await hub('hub-secret-token-123'));
  assert.equal(snap.brand, 'prep');
  const f = snap.families.find((x) => x.email === 'parent@prep.test');
  assert.ok(f);
  assert.equal(snap.students.find((s) => s.id === fam.student.id).name, 'Jay Diaz');
  assert.equal(snap.applications.find((a) => a.id === fam.app.id).status, 'enrolled');
  const e = snap.enrollments.find((x) => x.id === fam.enrollment.id);
  assert.deepEqual([e.tuitionCents, e.paidCents, e.dueCents, e.familyId], [900000, 50000, 850000, f.id]);
  assert.ok(snap.payments.some((p) => p.enrollmentId === e.id && p.amountCents === 50000 && p.method === 'check'));
  assert.ok(snap.inquiries.some((q) => q.email === 'rosa@example.com' && q.stage === 'new'));
  const text = JSON.stringify(snap);
  assert.ok(!text.includes('password') && !text.includes('secret office note'), 'no passwords, no internal notes');
});

test('marketing attribution: interest forms and sign-ups keep where the family came from, and the CRM feed carries it', async () => {
  const env = baseEnv();
  env.HUB_TOKEN = 'hub-secret-token-123';
  const first = { at: '2026-11-01T17:00:00Z', landing: '/', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'prep-2028', click_type: 'gclid', click_id: 'g1', junk: 'x' };
  const last = { at: '2026-11-04T17:00:00Z', landing: '/admissions/', referrer: 'https://leveluphoopsacademy.com/prep/' };
  const r = await call(env, 'POST', '/api/prep/inquiries', { body: { parentName: 'Ad Parent', parentEmail: 'ad@example.com', attribution: { first, last } }, headers: { 'idempotency-key': 'receipt-attr-0001' } });
  assert.equal(r.status, 201);
  await call(env, 'POST', '/api/prep/inquiries', { body: { parentName: 'Plain', parentEmail: 'plain@example.com', attribution: 'not json' }, headers: { 'idempotency-key': 'receipt-attr-0002' } });
  const s = await call(env, 'POST', '/auth/register', { body: { email: 'signup@prep.test', password: 'correct-horse-battery', parentName: 'Direct', attribution: { first: last, last } } });
  assert.equal(s.status, 200, s.text);

  const snap = data(await call(env, 'GET', '/hub/snapshot', { headers: { authorization: 'Bearer hub-secret-token-123' } }));
  const q = snap.inquiries.find((x) => x.email === 'ad@example.com');
  assert.deepEqual(q.attribution.first, { at: '2026-11-01T17:00:00.000Z', landing: '/', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'prep-2028', click_type: 'gclid', click_id: 'g1' });
  assert.equal(snap.inquiries.find((x) => x.email === 'plain@example.com').attribution, null, 'junk is not stored');
  assert.equal(snap.families.find((f) => f.email === 'signup@prep.test').attribution.first.referrer, 'https://leveluphoopsacademy.com/prep/');
});
