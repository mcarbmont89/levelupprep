// Level Up Prep members area: families, staff and the admissions office, on top of /api/v1.
// Same building blocks as the Level Up Hoops Academy members area.
// No framework. Every piece of user data goes into the page as text, never as HTML.

const TZ = 'America/Los_Angeles';

const app = document.getElementById('app');
const state = { me: null, year: null };

// ---------- small helpers ----------
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const $ = (sel, root = document) => root.querySelector(sel);
// replaceChildren that accepts nested arrays and skips empty values, like h().
const fill = (el, ...kids) => { el.replaceChildren(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false)); return el; };

async function api(method, path, body) {
  const send = body !== undefined || method !== 'GET';
  let res;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      credentials: 'same-origin',
      headers: send ? { 'content-type': 'application/json' } : {},
      body: send ? JSON.stringify(body ?? {}) : undefined,
    });
  } catch {
    throw Object.assign(new Error('We could not reach Level Up Prep. Check your connection and try again.'), { code: 'NETWORK' });
  }
  let j = null;
  try { j = await res.json(); } catch { /* not JSON */ }
  if (!j || !j.ok) {
    const e = new Error(j?.error?.message ?? 'Something went wrong. Please try again.');
    e.code = j?.error?.code ?? 'UNKNOWN';
    e.missing = j?.error?.missing ?? null;
    if (e.code === 'INCOMPLETE' && e.missing) e.message = `${e.message} ${e.missing.map((m) => MISSING[m] ?? m).join(' ')}`;
    e.status = res.status;
    throw e;
  }
  return j.data;
}

let toastTimer;
function toast(msg, bad = false) {
  let t = $('#toast');
  if (!t) { t = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(t); }
  t.textContent = msg;
  t.className = bad ? 'bad' : '';
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
}

// Runs an action from a button, disabling it while it works and reporting the result.
async function act(button, fn, okMsg) {
  if (button) button.disabled = true;
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    return r;
  } catch (e) {
    toast(e.message, true);
    return undefined;
  } finally {
    if (button) button.disabled = false;
  }
}

function formData(form) {
  const out = {};
  for (const [k, v] of new FormData(form).entries()) out[k] = typeof v === 'string' ? v.trim() : v;
  return out;
}
function formError(form, msg) {
  let box = form.querySelector('.form-error');
  if (!box) { box = h('div', { class: 'notice bad form-error', role: 'alert' }); form.prepend(box); }
  box.textContent = msg;
  box.hidden = !msg;
}
// Wires a form: prevents default, disables the submit button, shows errors in place.
function onSubmit(form, fn) {
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector('[type=submit]');
    if (btn) btn.disabled = true;
    formError(form, '');
    try { await fn(formData(form), form); } catch (e) { formError(form, e.message); } finally { if (btn) btn.disabled = false; }
  });
  return form;
}

// ---------- dates and labels ----------
const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const pacificDate = (d) => ymdFmt.format(new Date(d));
const todayYmd = () => pacificDate(Date.now());
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const mondayOf = (ymd) => addDays(ymd, -((new Date(`${ymd}T12:00:00Z`).getUTCDay() + 6) % 7));
const fmtDay = (ymd, opts = { weekday: 'long', month: 'short', day: 'numeric' }) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
const fmtShortDay = (ymd) => fmtDay(ymd, { month: 'short', day: 'numeric', year: 'numeric' });
const fmtWhen = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const money = (cents) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: cents % 100 ? 2 : 0 }).format((cents ?? 0) / 100);
const ordinal = (n) => (n == null ? '' : `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`);
const gradeLabel = (n) => (n == null ? 'Grade not set' : `${ordinal(n)} grade`);

const PROGRAMS = { boys_basketball: 'Boys basketball', girls_basketball: 'Girls basketball' };
const PROVIDERS = { mission_vista: 'Mission Vista Academy', best: 'BEST Academy', pacific_coast: 'Pacific Coast Academy', epic: 'EPIC California Academy', other: 'Another provider', undecided: 'Not sure yet' };
const FUNDING = { provider_funding: 'Education provider funding', private_pay: 'Private pay', assistance: 'Financial assistance', undecided: 'Not sure yet' };
const STATUS = {
  draft: ['', 'Draft'], submitted: ['brand', 'Submitted'], assessment: ['warn', 'Assessment scheduled'], accepted: ['ok', 'Accepted'],
  waitlisted: ['warn', 'Waitlist'], declined: ['bad', 'Not offered'], withdrawn: ['', 'Withdrawn'], enrolled: ['ok', 'Enrolled'],
};
const statusPill = (s) => { const [cls, label] = STATUS[s] ?? ['', s]; return h('span', { class: `pill ${cls}` }, label); };
const CHECK = { on_track: ['ok', 'On track'], watch: ['warn', 'Watch'], ineligible: ['bad', 'Not eligible to play'] };
const checkPill = (s) => { const [cls, label] = CHECK[s] ?? ['', 'Not checked']; return h('span', { class: `pill ${cls}` }, label); };
const BLOCKS = { academics: 'Academics', study_hall: 'Study hall', training: 'Training' };
const MISSING = {
  applications_closed: 'Applications for this school year are closed.', student_birth_date: "The student's date of birth (Students page).",
  student_current_grade: "The student's current grade (Students page).", entry_grade_out_of_range: 'An entry grade this school year accepts.',
  academic_goals: 'Academic goals.', athletic_goals: 'Basketball goals.', waiver: 'Sign the participation waiver (Family page).',
  emergency_contact: 'Add an emergency contact (Family page).',
};
const opts = (map, current) => Object.entries(map).map(([v, label]) => h('option', { value: v, selected: v === current }, label));
const sel = (name, map, current, extra = {}) => h('select', { name, ...extra }, opts(map, current));

// ---------- routing and layout ----------
function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  return { parts: path.split('/').filter(Boolean), query: new URLSearchParams(query) };
}
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

function navFor(me) {
  if (me.role === 'parent') return [['#/', 'Home'], ['#/apply', 'Applications'], ['#/students', 'Students'], ['#/family', 'Family']];
  if (me.role === 'staff') return [['#/', 'Attendance'], ['#/checks', 'Academic checks'], ['#/roster', 'Roster']];
  return [['#/admin/applications', 'Applications'], ['#/admin/interest', 'Interest list'], ['#/admin/families', 'Families'],
    ...(me.finance ? [['#/admin/money', 'Money']] : []), ['#/', 'Attendance'], ['#/checks', 'Checks'], ['#/admin/settings', 'Settings']];
}
function header() {
  const me = state.me;
  const current = `#/${parseHash().parts.slice(0, me?.role === 'admin' && parseHash().parts[0] === 'admin' ? 2 : 1).join('/')}`;
  return h('header', { class: 'm-header' },
    h('a', { class: 'm-brand', href: '/' }, h('span', {}, 'LEVEL UP', h('small', {}, 'PREP MEMBERS'))),
    me ? h('nav', { class: 'm-nav', 'aria-label': 'Members navigation' }, navFor(me).map(([href, label]) => h('a', { href, 'aria-current': href === current ? 'page' : false }, label))) : null,
    me ? h('div', { class: 'm-user' }, h('span', { class: 'sr-only' }, 'Signed in as '), h('span', {}, me.email), h('button', { class: 'btn ghost sm', type: 'button', onclick: logout }, 'Log out'))
      : h('a', { class: 'btn ghost sm', href: '/' }, 'Back to website'));
}
function render(...content) {
  fill(app, header(), h('main', { id: 'main', tabindex: '-1' }, ...content));
  document.title = `${$('h1', app)?.textContent ?? 'Members'} | Level Up Prep`;
}
const pageHead = (eyebrow, title, text, ...actions) => h('div', { class: 'page-head' },
  h('div', {}, eyebrow ? h('p', { class: 'eyebrow' }, eyebrow) : null, h('h1', {}, title), text ? h('p', {}, text) : null),
  actions.length ? h('div', { class: 'row' }, ...actions) : null);
const field = (label, input, hint) => h('label', { class: 'field' }, label, hint ? h('small', {}, hint) : null, input);
const empty = (text, ...kids) => h('div', { class: 'empty' }, h('p', {}, text), ...kids);

async function route() {
  window.scrollTo(0, 0);
  const path = location.pathname.replace(/\/+$/, '/');
  const search = new URLSearchParams(location.search);
  if (path.endsWith('/members/join/')) return joinView(search);
  if (path.endsWith('/members/reset/')) return resetView(search);
  const { parts, query } = parseHash();
  try {
    if (!state.me) {
      if (parts[0] === 'register') return registerView();
      if (parts[0] === 'forgot') return forgotView();
      return loginView();
    }
    const role = state.me.role;
    if (role === 'parent') {
      if (parts[0] === 'apply') return await applicationsView(parts[1]);
      if (parts[0] === 'students') return await studentsView();
      if (parts[0] === 'family') return await familyView();
      if (parts[0] === 'student' && parts[1]) return await enrollmentView(parts[1]);
      return await parentHome();
    }
    if (parts[0] === 'checks') return await checksView(query);
    if (parts[0] === 'roster') return await rosterView(query);
    if (role === 'admin' && parts[0] === 'admin') {
      if (parts[1] === 'application' && parts[2]) return await adminApplication(parts[2]);
      if (parts[1] === 'interest') return await adminInterest(query);
      if (parts[1] === 'families') return await adminFamilies();
      if (parts[1] === 'family' && parts[2]) return await adminFamily(parts[2]);
      if (parts[1] === 'money' && state.me.finance) return await moneyView(parts[2]);
      if (parts[1] === 'settings') return await settingsView();
      return await adminApplications(query);
    }
    if (role === 'admin' && !location.hash) return go('#/admin/applications');
    return await attendanceView(query);
  } catch (e) {
    if (e.status === 401) { state.me = null; return loginView('Your session ended. Please log in again.'); }
    render(pageHead('', 'Something went wrong', e.message), h('button', { class: 'btn', type: 'button', onclick: route }, 'Try again'));
  }
}

async function logout() {
  await api('POST', '/auth/logout').catch(() => {});
  state.me = null;
  history.replaceState(null, '', '/members/');
  go('#/');
}
async function afterLogin() {
  state.me = await api('GET', '/me');
  history.replaceState(null, '', '/members/');
  go(state.me.role === 'admin' ? '#/admin/applications' : '#/');
}

// ---------- sign in, sign up, reset, invitations ----------
function authCard(title, text, form, links) {
  render(h('div', { class: 'auth-wrap' }, h('div', { class: 'card' },
    h('p', { class: 'eyebrow' }, 'Level Up Prep'), h('h1', {}, title), text ? h('p', { class: 'muted', style: 'margin-bottom:18px' }, text) : null,
    form, links ? h('div', { class: 'auth-links' }, ...links) : null)));
}
function loginView(message) {
  const form = onSubmit(h('form', { class: 'stack', novalidate: true },
    message ? h('div', { class: 'notice warn' }, message) : null,
    field('Email', h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true })),
    field('Password', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    h('button', { class: 'btn', type: 'submit' }, 'Log in')), async (d) => {
    await api('POST', '/auth/login', { email: d.email, password: d.password });
    await afterLogin();
  });
  authCard('Log in', 'Apply, follow your application, and once enrolled see attendance, academic checks and tuition.', form,
    [h('a', { href: '#/register' }, 'Create a family account'), h('a', { href: '#/forgot' }, 'Forgot password?')]);
}
function registerView() {
  const form = onSubmit(h('form', { class: 'stack', novalidate: true },
    field('Parent or guardian name', h('input', { name: 'parentName', autocomplete: 'name', required: true })),
    field('Email', h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true }), 'Use the email you gave on the interest list, if you joined it.'),
    field('Mobile phone', h('input', { name: 'phone', type: 'tel', autocomplete: 'tel' })),
    field('Password', h('input', { name: 'password', type: 'password', autocomplete: 'new-password', minlength: 10, required: true }), 'At least 10 characters.'),
    h('button', { class: 'btn', type: 'submit' }, 'Create account')), async (d) => {
    // Where the family came from (attribution.js on the public pages), for the owner's marketing report.
    await api('POST', '/auth/register', { ...d, attribution: window.luAttribution?.() ?? undefined });
    await afterLogin();
  });
  authCard('Create your family account', 'A parent or guardian creates the account. You will add each student athlete next.', form, [h('a', { href: '#/' }, 'I already have an account')]);
}
function forgotView() {
  const form = onSubmit(h('form', { class: 'stack', novalidate: true },
    field('Email', h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true })),
    h('button', { class: 'btn', type: 'submit' }, 'Send reset link')), async (d, f) => {
    await api('POST', '/auth/forgot', { email: d.email });
    fill(f, h('div', { class: 'notice ok' }, 'If that email has an account, we sent a link to choose a new password. It works for one hour.'));
  });
  authCard('Reset your password', 'We will email you a link.', form, [h('a', { href: '#/' }, 'Back to log in')]);
}
function resetView(search) {
  const token = search.get('token');
  if (!token) return authCard('Reset link missing', 'Open the link from your email again, or ask for a new one.', h('a', { class: 'btn', href: '/members/#/forgot' }, 'Ask for a new link'));
  const form = onSubmit(h('form', { class: 'stack', novalidate: true },
    field('New password', h('input', { name: 'password', type: 'password', autocomplete: 'new-password', minlength: 10, required: true }), 'At least 10 characters.'),
    h('button', { class: 'btn', type: 'submit' }, 'Save new password')), async (d, f) => {
    await api('POST', '/auth/reset', { token, password: d.password });
    fill(f, h('div', { class: 'notice ok' }, 'Your password is updated.'), h('a', { class: 'btn', href: '/members/' }, 'Log in'));
  });
  authCard('Choose a new password', '', form);
}
function joinView(search) {
  const invite = search.get('token');
  const bootstrap = search.has('setup');
  if (!invite && !bootstrap) return authCard('Invitation missing', 'Open the invitation link you received again, or ask the office for a new one.', h('a', { class: 'btn', href: '/members/' }, 'Go to log in'));
  const form = onSubmit(h('form', { class: 'stack', novalidate: true },
    field('Your name', h('input', { name: 'parentName', autocomplete: 'name', required: true })),
    field('Email', h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true, value: search.get('email') ?? '' }), invite ? 'Use the email the invitation was sent to.' : null),
    field('Password', h('input', { name: 'password', type: 'password', autocomplete: 'new-password', minlength: 10, required: true }), 'At least 10 characters.'),
    bootstrap ? field('Setup code', h('input', { name: 'bootstrapToken', autocomplete: 'off', required: true }), 'The code printed by the setup script.') : null,
    h('button', { class: 'btn', type: 'submit' }, bootstrap ? 'Create owner account' : 'Create staff account')), async (d) => {
    await api('POST', '/auth/register', invite ? { ...d, inviteToken: invite } : d);
    await afterLogin();
  });
  authCard(bootstrap ? 'Set up Level Up Prep' : 'Join the Level Up Prep staff',
    bootstrap ? 'This creates the owner account, the only one that sees money. It works once.' : 'Create your login to take attendance and academic checks.', form);
}

// ---------- family ----------
function appSteps(status) {
  const order = ['submitted', 'assessment', 'accepted', 'enrolled'];
  const at = order.indexOf(status);
  return h('ol', { class: 'steps', 'aria-label': 'Application progress' },
    ['Submitted', 'Assessment', 'Decision', 'Enrolled'].map((label, i) => h('li', { class: at < 0 ? '' : i < at ? 'done' : i === at ? 'now' : '' }, label)));
}
function nextStep(a) {
  switch (a.status) {
    case 'draft': return 'Finish the answers and submit when ready.';
    case 'submitted': return 'We received it. The admissions office will contact you to schedule a free assessment.';
    case 'assessment': return a.assessmentAt ? `Assessment: ${fmtWhen(a.assessmentAt)} at the Indio facility.` : 'Assessment to be scheduled.';
    case 'accepted': return 'Congratulations! Confirm your place to enroll.';
    case 'waitlisted': return 'Your student is on the waitlist. We will contact you if a place opens.';
    case 'declined': return 'We could not offer a place this time.';
    case 'enrolled': return 'Enrolled. See attendance, academic checks and tuition on the home page.';
    default: return '';
  }
}

async function parentHome() {
  const [me, students, apps, enrollments, news] = await Promise.all([api('GET', '/me'), api('GET', '/students'), api('GET', '/applications'), api('GET', '/enrollments'), api('GET', '/announcements')]);
  state.me = me;
  const live = apps.filter((a) => !['withdrawn'].includes(a.status));
  const todo = [];
  if (!students.length) todo.push(h('div', { class: 'notice warn' }, 'Start by adding your student athlete. ', h('a', { href: '#/students' }, 'Add a student')));
  else if (!live.length) todo.push(h('div', { class: 'notice warn' }, 'Ready to apply? ', h('a', { href: '#/apply/new' }, 'Start an application')));
  if (live.some((a) => a.status === 'accepted')) todo.push(h('div', { class: 'notice ok' }, 'You have an offer waiting. ', h('a', { href: '#/apply' }, 'Confirm your place')));
  render(
    pageHead(me.family?.parentName ? `Welcome, ${me.family.parentName}` : 'Welcome', 'Your family', 'Applications, enrollment and your student’s progress at Level Up Prep.'),
    todo.length ? h('section', {}, todo) : null,
    enrollments.length ? h('section', {}, h('h2', {}, 'Enrolled'), h('div', { class: 'grid' }, enrollments.map((e) => h('article', { class: `card ${e.status === 'active' ? 'highlight' : ''}` },
      h('div', { class: 'spread' }, h('h3', {}, e.studentName), e.status === 'active' ? h('span', { class: 'pill ok' }, e.schoolYearName) : h('span', { class: 'pill' }, 'Withdrawn')),
      h('p', { class: 'muted small' }, [gradeLabel(e.grade), PROGRAMS[e.program], e.team].filter(Boolean).join(' · ')),
      h('dl', { class: 'facts', style: 'margin-top:12px' },
        h('dt', {}, 'Attendance, 30 days'), h('dd', {}, e.attendance30d == null ? 'Not taken yet' : `${e.attendance30d}%`),
        h('dt', {}, 'Academic check'), h('dd', {}, checkPill(e.latestCheck?.status), e.latestCheck?.note ? h('span', { class: 'small muted', style: 'display:block' }, e.latestCheck.note) : null),
        e.balance.tuitionCents ? [h('dt', {}, 'Tuition'), h('dd', {}, `${money(e.balance.paidCents)} paid of ${money(e.balance.tuitionCents)}`)] : null,
        e.balance.dueCents ? [h('dt', {}, 'Balance'), h('dd', {}, h('strong', {}, money(e.balance.dueCents)))] : null,
        e.balance.pendingCents ? [h('dt', {}, 'Being checked'), h('dd', {}, `${money(e.balance.pendingCents)} sent, waiting for the bank`)] : null,
        (() => { const next = (e.plan ?? []).find((i) => i.status !== 'paid'); return next ? [h('dt', {}, next.status === 'overdue' ? 'Overdue' : 'Next payment'),
          h('dd', {}, next.status === 'overdue' ? h('strong', {}, `${money(next.amountCents - next.coveredCents)} since ${fmtShortDay(next.dueOn)}`) : `${money(next.amountCents - next.coveredCents)} by ${fmtShortDay(next.dueOn)}`)] : null; })()),
      h('a', { class: 'btn ghost sm', style: 'margin-top:14px', href: `#/student/${e.id}` }, 'Attendance and checks'))))) : null,
    live.filter((a) => a.status !== 'enrolled').length ? h('section', {}, h('h2', {}, 'Applications'), h('div', { class: 'grid' }, live.filter((a) => a.status !== 'enrolled').map((a) => h('article', { class: 'card' },
      h('div', { class: 'spread' }, h('h3', {}, a.studentName), statusPill(a.status)),
      h('p', { class: 'muted small' }, `${a.schoolYearName} · entering ${gradeLabel(a.entryGrade)}`),
      a.status !== 'draft' ? appSteps(a.status) : null,
      h('p', { style: 'margin-top:8px' }, nextStep(a)),
      a.decisionNote ? h('p', { class: 'notice small pre', style: 'margin-top:10px' }, a.decisionNote) : null,
      h('a', { class: 'btn ghost sm', style: 'margin-top:12px', href: `#/apply/${a.id}` }, a.status === 'draft' ? 'Continue' : 'Open'))))) : null,
    h('section', {}, h('h2', {}, 'News'), news.length ? h('div', { class: 'list' }, news.map((n) => h('div', {},
      h('div', { class: 'spread' }, h('strong', {}, n.title), h('span', { class: 'small muted' }, fmtShortDay(pacificDate(n.publishedAt)))), h('p', { class: 'pre muted', style: 'margin-top:6px' }, n.body)))) : empty('No news yet.')),
  );
}

async function enrollmentView(id) {
  const [enrollments, data] = await Promise.all([api('GET', '/enrollments'), api('GET', `/enrollments/${id}/attendance`)]);
  const e = enrollments.find((x) => x.id === id);
  if (!e) return go('#/');
  const byDay = new Map();
  for (const r of data.attendance) (byDay.get(r.day) ?? byDay.set(r.day, {}).get(r.day))[r.block] = r.status;
  const MARK = { present: 'Present', late: 'Late', absent: 'Absent', excused: 'Excused' };
  render(
    pageHead(e.schoolYearName, e.studentName, [gradeLabel(e.grade), PROGRAMS[e.program], e.team].filter(Boolean).join(' · '), h('a', { class: 'btn ghost', href: '#/' }, 'Back')),
    h('section', {}, h('h2', {}, 'Academic checks'), data.academicChecks.length ? h('div', { class: 'list' }, data.academicChecks.map((k) => h('div', { class: 'item' },
      h('span', { class: 'when' }, `Week of ${fmtShortDay(k.weekOf)}`), h('span', { class: 'what' }, k.note ?? ''), checkPill(k.status)))) : empty('No academic checks yet.')),
    h('section', {}, h('h2', {}, 'Attendance'), byDay.size ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Day'), Object.values(BLOCKS).map((b) => h('th', {}, b)))),
      h('tbody', {}, [...byDay].map(([day, m]) => h('tr', {}, h('td', {}, fmtDay(day)), Object.keys(BLOCKS).map((b) => h('td', {}, m[b] ? MARK[m[b]] : '·'))))))) : empty('Attendance has not been taken yet.')),
    e.plan?.length ? h('section', {}, h('h2', {}, 'Payment plan'), h('div', { class: 'list' }, e.plan.map((i) => h('div', { class: 'item' },
      h('span', { class: 'when' }, fmtShortDay(i.dueOn)), h('span', { class: 'what' }, i.label ?? `Installment ${i.seq}`), instPill(i.status), h('strong', {}, money(i.amountCents)))))) : null,
    e.payments.length ? h('section', {}, h('h2', {}, 'Payments'), h('div', { class: 'list' }, e.payments.map((p) => h('div', { class: 'item' },
      h('span', { class: 'when' }, fmtShortDay(p.paidOn)), h('span', { class: 'what' }, `${p.kind} · ${p.method.replace('_', ' ')}`),
      p.status === 'pending' ? h('span', { class: 'pill warn' }, 'Being checked') : null, h('strong', {}, money(p.amountCents)))))) : null,
  );
}

async function studentsView() {
  const students = await api('GET', '/students');
  const refresh = () => studentsView();
  const form = (s) => onSubmit(h('form', { class: 'stack' },
    h('div', { class: 'fields-2' },
      field('First name', h('input', { name: 'firstName', required: true, value: s?.firstName ?? '' })),
      field('Last name', h('input', { name: 'lastName', required: true, value: s?.lastName ?? '' }))),
    h('div', { class: 'fields-2' },
      field('Date of birth', h('input', { name: 'birthDate', type: 'date', value: s?.birthDate ?? '' })),
      field('Current grade', h('select', { name: 'currentGrade' }, h('option', { value: '' }, 'Choose'), [4, 5, 6, 7, 8, 9, 10, 11, 12].map((g) => h('option', { value: g, selected: s?.currentGrade === g }, gradeLabel(g))))),
      field('Gender', sel('gender', { unspecified: 'Prefer not to say', girl: 'Girl', boy: 'Boy' }, s?.gender ?? 'unspecified'))),
    h('div', { class: 'fields-2' },
      field('Current school', h('input', { name: 'currentSchool', value: s?.currentSchool ?? '' })),
      field('Primary position', h('input', { name: 'position', value: s?.position ?? '' })),
      field('Height', h('input', { name: 'height', value: s?.height ?? '', placeholder: "5'6\"" }))),
    field('Highlight film link (optional)', h('input', { name: 'filmLink', type: 'url', value: s?.filmLink ?? '', placeholder: 'https://' })),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'submit' }, s ? 'Save' : 'Add student'),
      s ? h('button', { class: 'btn danger sm', type: 'button', onclick: async (e) => {
        if (!confirm(`Remove ${s.name} from your account?`)) return;
        await act(e.currentTarget, () => api('DELETE', `/students/${s.id}`), 'Student removed.');
        refresh();
      } }, 'Remove') : null)), async (d) => {
    const body = { ...d, currentGrade: d.currentGrade ? Number(d.currentGrade) : null };
    await api(s ? 'PATCH' : 'POST', s ? `/students/${s.id}` : '/students', body);
    toast(s ? 'Saved.' : 'Student added.');
    refresh();
  });
  render(
    pageHead('Family', 'Student athletes', 'Add each student who is applying. Their details are shared only with the admissions office.'),
    h('div', { class: 'stack' }, students.map((s) => h('details', { class: 'card' }, h('summary', {}, `${s.name} · ${gradeLabel(s.currentGrade)}`), form(s))),
      h('details', { class: 'card', open: !students.length }, h('summary', {}, 'Add a student'), form(null))),
  );
}

async function familyView() {
  const me = await api('GET', '/me');
  state.me = me;
  const f = me.family;
  const profile = onSubmit(h('form', { class: 'stack' },
    field('Parent or guardian name', h('input', { name: 'parentName', required: true, value: f.parentName ?? '' })),
    h('div', { class: 'fields-2' }, field('Mobile phone', h('input', { name: 'phone', type: 'tel', value: f.phone ?? '' })), field('Home address', h('input', { name: 'address', value: f.address ?? '' }))),
    field('Emergency contact', h('input', { name: 'emergencyContact', value: f.emergencyContact ?? '', placeholder: 'Name, relationship, phone' }), 'Someone other than you we can call during the school day.'),
    h('button', { class: 'btn', type: 'submit' }, 'Save')), async (d) => { await api('PUT', '/family', d); toast('Saved.'); familyView(); });
  const waiver = f.waiverSigned ? h('div', { class: 'notice ok' }, `Waiver signed on ${fmtShortDay(f.waiverSignedOn)}.`) : onSubmit(h('form', { class: 'stack' },
    h('p', { class: 'muted' }, 'I give permission for my student to take part in Level Up Prep academics support, study hall, basketball training, performance training and competition, and I understand the risks of athletic activity. Level Up Prep will share the official waiver wording before the first day.'),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'accepted', required: true }), 'I am the parent or legal guardian and I accept.'),
    field('Type your full name to sign', h('input', { name: 'signedName', required: true })),
    h('button', { class: 'btn', type: 'submit' }, 'Sign waiver')), async (d) => { await api('POST', '/family/waiver', { accepted: d.accepted === 'on', signedName: d.signedName }); toast('Waiver signed.'); familyView(); });
  render(pageHead('Family', 'Contact and waiver', me.email), h('section', { class: 'card' }, profile), h('section', { class: 'card' }, h('h2', {}, 'Participation waiver'), waiver));
}

async function applicationsView(id) {
  const [apps, students, year] = await Promise.all([api('GET', '/applications'), api('GET', '/students'), api('GET', '/school-year')]);
  if (!id) {
    return render(
      pageHead('Admissions', 'Applications', year?.applicationsOpen ? `Applications are open for the ${year.name}.` : 'Applications are not open right now.',
        year?.applicationsOpen && students.length ? h('a', { class: 'btn', href: '#/apply/new' }, 'Start an application') : null),
      apps.length ? h('div', { class: 'list' }, apps.map((a) => h('a', { class: 'item', href: `#/apply/${a.id}`, style: 'color:inherit;text-decoration:none' },
        h('span', { class: 'when' }, a.studentName), h('span', { class: 'what muted' }, `${a.schoolYearName} · entering ${gradeLabel(a.entryGrade)}`), statusPill(a.status))))
        : empty(students.length ? 'No applications yet.' : 'Add your student first.', h('a', { class: 'btn', style: 'margin-top:12px', href: students.length ? '#/apply/new' : '#/students' }, students.length ? 'Start an application' : 'Add a student')),
    );
  }
  const a = id === 'new' ? null : apps.find((x) => x.id === id);
  if (id !== 'new' && !a) return go('#/apply');
  const editable = !a || a.status === 'draft';
  const usable = students.filter((s) => !apps.some((x) => x.studentId === s.id && !['withdrawn', 'declined'].includes(x.status)) || s.id === a?.studentId);
  if (!a && !usable.length) return render(pageHead('Admissions', 'New application'), empty('Every student already has an application. Add another student first.', h('a', { class: 'btn', style: 'margin-top:12px', href: '#/students' }, 'Students')));

  const form = onSubmit(h('form', { class: 'stack' },
    !a ? field('Student', h('select', { name: 'studentId', required: true }, usable.map((s) => h('option', { value: s.id }, s.name)))) : null,
    h('div', { class: 'fields-2' },
      field('Grade entering', h('select', { name: 'entryGrade', required: true, disabled: !editable }, [5, 6, 7, 8, 9, 10, 11, 12].filter((g) => g >= (year?.minGrade ?? 5) && g <= (year?.maxGrade ?? 12)).map((g) => h('option', { value: g, selected: a?.entryGrade === g }, gradeLabel(g))))),
      field('Basketball program', sel('program', PROGRAMS, a?.program, { required: true, disabled: !editable }))),
    h('div', { class: 'fields-2' },
      field('Education provider', sel('educationProvider', PROVIDERS, a?.educationProvider ?? 'undecided', { disabled: !editable }), 'Students complete coursework through a participating provider chosen by the family.'),
      field('How you plan to pay', sel('funding', FUNDING, a?.funding ?? 'undecided', { disabled: !editable }))),
    field('Academic goals', h('textarea', { name: 'academicGoals', disabled: !editable }, a?.academicGoals ?? '')),
    field('Basketball goals', h('textarea', { name: 'athleticGoals', disabled: !editable }, a?.athleticGoals ?? '')),
    field('Anything else we should know', h('textarea', { name: 'notes', disabled: !editable }, a?.notes ?? '')),
    editable ? h('div', { class: 'row' }, h('button', { class: 'btn ghost', type: 'submit', name: 'save' }, 'Save draft'), h('button', { class: 'btn', type: 'submit', value: 'submit', 'data-submit': '1' }, 'Save and submit')) : null), async (d, f) => {
    const submit = f.dataset.intent === 'submit';
    const body = { ...d, entryGrade: Number(d.entryGrade) };
    let saved;
    if (a) saved = await api('PATCH', `/applications/${a.id}`, body);
    else saved = await api('POST', '/applications', body);
    if (submit) {
      try { await api('POST', `/applications/${saved.id}/submit`); toast('Application submitted.'); }
      catch (e) { if (e.code === 'INCOMPLETE') { toast('Saved as a draft. Some answers are still missing.', true); return go(`#/apply/${saved.id}`); } throw e; }
    } else toast('Draft saved.');
    go(`#/apply/${saved.id}`);
  });
  form.querySelectorAll('[type=submit]').forEach((b) => b.addEventListener('click', () => { form.dataset.intent = b.dataset.submit ? 'submit' : 'save'; }));

  const actions = [];
  if (a?.status === 'accepted') actions.push(h('button', { class: 'btn', type: 'button', onclick: async (e) => {
    const r = await act(e.currentTarget, () => api('POST', `/applications/${a.id}/confirm`).catch((err) => {
      if (err.code === 'INCOMPLETE') throw new Error(`Before confirming: ${(err.missing ?? []).map((m) => MISSING[m]).join(' ')}`);
      throw err;
    }), 'Welcome to Level Up Prep! Your place is confirmed.');
    if (r) go('#/');
  } }, 'Confirm our place'));
  if (a && ['draft', 'submitted', 'assessment', 'accepted', 'waitlisted'].includes(a.status)) actions.push(h('button', { class: 'btn danger sm', type: 'button', onclick: async (e) => {
    if (!confirm('Withdraw this application?')) return;
    await act(e.currentTarget, () => api('POST', `/applications/${a.id}/withdraw`), 'Application withdrawn.');
    go('#/apply');
  } }, 'Withdraw'));

  render(
    pageHead(a ? `${a.schoolYearName}` : year?.name ?? 'Admissions', a ? a.studentName : 'New application', a ? nextStep(a) : 'You can save and come back. Submitting sends it to the admissions office.', h('a', { class: 'btn ghost', href: '#/apply' }, 'All applications')),
    a ? h('div', { class: 'spread', style: 'margin-bottom:18px' }, h('div', {}, ['draft', 'withdrawn', 'declined', 'waitlisted'].includes(a.status) ? statusPill(a.status) : appSteps(a.status)), h('div', { class: 'row' }, actions)) : null,
    a?.decisionNote ? h('div', { class: 'notice pre', style: 'margin-bottom:18px' }, a.decisionNote) : null,
    h('section', { class: 'card' }, form),
  );
}

// ---------- staff: attendance, academic checks, roster ----------
function markButtons(values, current, onPick) {
  const wrap = h('div', { class: 'mark', role: 'group' });
  for (const [v, label] of values) {
    wrap.append(h('button', { type: 'button', 'data-v': v, 'aria-pressed': String(current === v), onclick: () => {
      wrap.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
      onPick(v);
    } }, label));
  }
  return wrap;
}

async function attendanceView(query) {
  const day = query.get('day') ?? todayYmd();
  const block = query.get('block') ?? 'academics';
  const data = await api('GET', `/staff/attendance?day=${day}`);
  const picks = new Map(data.students.map((s) => [s.enrollmentId, s.marks[block] ?? null]));
  const nav = (d, b = block) => go(`#/?day=${d}&block=${b}`);
  const MARKS = [['present', 'Present'], ['late', 'Late'], ['absent', 'Absent'], ['excused', 'Excused']];
  const save = h('button', { class: 'btn', type: 'button', disabled: day > todayYmd(), onclick: async (e) => {
    const marks = [...picks].filter(([, v]) => v).map(([enrollmentId, status]) => ({ enrollmentId, status }));
    if (!marks.length) return toast('Mark at least one student.', true);
    await act(e.currentTarget, () => api('PUT', '/staff/attendance', { day, block, marks }), `${BLOCKS[block]} saved for ${marks.length} students.`);
  } }, 'Save attendance');
  render(
    pageHead('Daily program', 'Attendance', 'Academics 8 AM to 1 PM, then study hall and training. Re-saving a block overwrites it.'),
    h('div', { class: 'week-nav' },
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => nav(addDays(day, -1)) }, '← Previous day'),
      h('strong', {}, fmtDay(day)),
      h('button', { class: 'btn ghost sm', type: 'button', disabled: day >= todayYmd(), onclick: () => nav(addDays(day, 1)) }, 'Next day →')),
    h('div', { class: 'tabs', role: 'group', 'aria-label': 'Block' }, Object.entries(BLOCKS).map(([b, label]) => h('button', { type: 'button', 'aria-selected': String(b === block), onclick: () => nav(day, b) }, label))),
    data.closed ? h('div', { class: 'notice warn', style: 'margin-bottom:14px' }, `Closed: ${data.closed}`) : null,
    data.students.length ? [
      h('div', { class: 'row no-print', style: 'margin-bottom:12px' }, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => {
        $$all('.mark').forEach((m) => m.querySelector('[data-v="present"]').click());
      } }, 'Everyone present')),
      h('div', { class: 'list' }, data.students.map((s) => h('div', { class: 'item' },
        h('span', { class: 'what' }, h('strong', {}, s.name), h('span', { class: 'small muted', style: 'display:block' }, [gradeLabel(s.grade), s.team].filter(Boolean).join(' · '))),
        markButtons(MARKS, picks.get(s.enrollmentId), (v) => picks.set(s.enrollmentId, v))))),
      h('div', { class: 'booking-bar' }, h('strong', {}, `${BLOCKS[block]} · ${fmtDay(day, { month: 'short', day: 'numeric' })}`), save),
    ] : empty('No students are enrolled yet.'),
  );
}
const $$all = (sel) => [...document.querySelectorAll(sel)];

async function checksView(query) {
  const week = mondayOf(query.get('week') ?? todayYmd());
  const data = await api('GET', `/staff/academic-checks?weekOf=${week}`);
  const picks = new Map(data.students.map((s) => [s.enrollmentId, { status: s.status, note: s.note ?? '' }]));
  const nav = (w) => go(`#/checks?week=${w}`);
  render(
    pageHead('Academic accountability', 'Weekly academic checks', 'Grade monitoring decides who is eligible to play that week. Families see the status and the note.'),
    h('div', { class: 'week-nav' },
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => nav(addDays(week, -7)) }, '← Previous week'),
      h('strong', {}, `Week of ${fmtShortDay(week)}`),
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => nav(addDays(week, 7)) }, 'Next week →')),
    data.students.length ? [
      h('div', { class: 'list' }, data.students.map((s) => h('div', { class: 'item' },
        h('span', { class: 'what' }, h('strong', {}, s.name), h('span', { class: 'small muted', style: 'display:block' }, gradeLabel(s.grade))),
        markButtons([['on_track', 'On track'], ['watch', 'Watch'], ['ineligible', 'Not eligible']], s.status, (v) => { picks.get(s.enrollmentId).status = v; }),
        h('input', { style: 'flex:1 1 220px', placeholder: 'Note for the family (optional)', value: s.note ?? '', oninput: (e) => { picks.get(s.enrollmentId).note = e.target.value; } })))),
      h('div', { class: 'booking-bar' }, h('strong', {}, `Week of ${fmtShortDay(week)}`), h('button', { class: 'btn', type: 'button', onclick: async (e) => {
        const checks = [...picks].filter(([, p]) => p.status).map(([enrollmentId, p]) => ({ enrollmentId, status: p.status, note: p.note || null }));
        if (!checks.length) return toast('Choose a status for at least one student.', true);
        await act(e.currentTarget, () => api('PUT', '/staff/academic-checks', { weekOf: week, checks }), 'Academic checks saved.');
      } }, 'Save checks')),
    ] : empty('No students are enrolled yet.'),
  );
}

async function rosterView(query) {
  const from = query.get('from') ?? mondayOf(todayYmd());
  const to = query.get('to') ?? todayYmd();
  const [roster, report] = await Promise.all([api('GET', '/staff/roster'), api('GET', `/staff/attendance/report?from=${from}&to=${to}`)]);
  const rate = new Map(report.students.map((r) => [r.name, r]));
  render(
    pageHead(roster.schoolYear.name, 'Roster', `${roster.students.length} enrolled students. Attendance from ${fmtShortDay(from)} to ${fmtShortDay(to)}.`,
      h('a', { class: 'btn ghost', href: '/api/v1/staff/roster?format=csv' }, 'Roster CSV'),
      h('a', { class: 'btn ghost', href: `/api/v1/staff/attendance/report?from=${from}&to=${to}&format=csv` }, 'Attendance CSV'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => print() }, 'Print')),
    h('div', { class: 'row no-print', style: 'margin-bottom:14px' },
      field('From', h('input', { type: 'date', value: from, onchange: (e) => go(`#/roster?from=${e.target.value}&to=${to}`) })),
      field('To', h('input', { type: 'date', value: to, onchange: (e) => go(`#/roster?from=${from}&to=${e.target.value}`) }))),
    roster.students.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Student'), h('th', {}, 'Grade'), h('th', {}, 'Program'), h('th', {}, 'Team'), h('th', { class: 'num' }, 'Absent'), h('th', { class: 'num' }, 'Attendance'))),
      h('tbody', {}, roster.students.map((s) => {
        const r = rate.get(s.name);
        return h('tr', {}, h('td', {}, s.name), h('td', {}, ordinal(s.grade)), h('td', {}, PROGRAMS[s.program]), h('td', {}, s.team ?? ''),
          h('td', { class: 'num' }, r?.absent ?? 0), h('td', { class: 'num' }, r?.rate == null ? '·' : `${r.rate}%`));
      })))) : empty('No students are enrolled yet.'),
  );
}

// ---------- admissions office ----------
async function adminApplications(query) {
  const status = query.get('status') ?? '';
  const data = await api('GET', `/admin/applications${status ? `?status=${status}` : ''}`);
  const all = status ? (await api('GET', '/admin/applications')).counts : data.counts;
  const tabs = [['', 'All'], ['submitted', 'New'], ['assessment', 'Assessment'], ['accepted', 'Accepted'], ['waitlisted', 'Waitlist'], ['enrolled', 'Enrolled'], ['declined', 'Not offered'], ['withdrawn', 'Withdrawn']];
  const total = Object.values(all).reduce((s, n) => s + n, 0);
  render(
    pageHead(data.schoolYear.name, 'Applications', data.schoolYear.applicationsOpen ? 'Applications are open.' : 'Applications are closed. Open them in Settings.',
      h('a', { class: 'btn ghost', href: `/api/v1/admin/applications?format=csv${status ? `&status=${status}` : ''}` }, 'Export CSV')),
    h('div', { class: 'tabs', role: 'group', 'aria-label': 'Status' }, tabs.map(([k, label]) => h('button', { type: 'button', 'aria-selected': String(k === status), onclick: () => go(k ? `#/admin/applications?status=${k}` : '#/admin/applications') },
      `${label} ${k ? all[k] ?? 0 : total}`))),
    data.applications.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Student'), h('th', {}, 'Entering'), h('th', {}, 'Program'), h('th', {}, 'Provider'), h('th', {}, 'Parent'), h('th', {}, 'Submitted'), h('th', {}, 'Status'))),
      h('tbody', {}, data.applications.map((a) => h('tr', {},
        h('td', {}, h('a', { href: `#/admin/application/${a.id}` }, h('strong', {}, a.studentName))),
        h('td', {}, ordinal(a.entryGrade)), h('td', {}, PROGRAMS[a.program]), h('td', { class: 'small' }, PROVIDERS[a.educationProvider]),
        h('td', { class: 'small' }, a.parentName, h('span', { class: 'muted', style: 'display:block' }, [a.phone, a.email].filter(Boolean).join(' · '))),
        h('td', { class: 'small' }, a.submittedAt ? fmtShortDay(pacificDate(a.submittedAt)) : ''), h('td', {}, statusPill(a.status))))))) : empty('Nothing here yet.'),
  );
}

async function adminApplication(id) {
  const d = await api('GET', `/admin/applications/${id}`);
  const a = d.application;
  const MOVES = {
    submitted: [['assessment', 'Schedule assessment'], ['accepted', 'Accept'], ['waitlisted', 'Waitlist'], ['declined', 'Decline']],
    assessment: [['accepted', 'Accept'], ['waitlisted', 'Waitlist'], ['declined', 'Decline']],
    waitlisted: [['accepted', 'Accept'], ['declined', 'Decline']],
    accepted: [['enrolled', 'Enroll now (in person)'], ['waitlisted', 'Move to waitlist'], ['declined', 'Decline'], ['withdrawn', 'Mark withdrawn']],
    declined: [['submitted', 'Reopen']],
  }[a.status] ?? [];
  const form = onSubmit(h('form', { class: 'stack' },
    MOVES.length ? field('Move to', h('select', { name: 'status' }, h('option', { value: '' }, 'Keep as is (save notes only)'), MOVES.map(([v, label]) => h('option', { value: v }, label)))) : null,
    field('Assessment date and time', h('input', { name: 'assessmentAt', type: 'datetime-local' }), 'Only when scheduling an assessment. Indio time.'),
    field('Team', h('input', { name: 'team', placeholder: '7th Boys' }), 'Only when enrolling in person.'),
    field('Message to the family', h('textarea', { name: 'decisionNote' }, a.decisionNote ?? ''), 'The family sees this on their application.'),
    field('Internal note', h('textarea', { name: 'internalNote' }, a.internalNote ?? ''), 'Only the office sees this.'),
    h('button', { class: 'btn', type: 'submit' }, 'Save')), async (v) => {
    const body = { decisionNote: v.decisionNote, internalNote: v.internalNote };
    if (v.status) body.status = v.status;
    if (v.status === 'assessment') {
      if (!v.assessmentAt) throw new Error('Choose the assessment date and time.');
      body.assessmentAt = localToIso(v.assessmentAt);
    }
    if (v.status === 'enrolled' && v.team) body.team = v.team;
    await api('PATCH', `/admin/applications/${a.id}`, body);
    toast('Saved.');
    adminApplication(id);
  });
  const s = d.student;
  const f = d.family;
  render(
    pageHead(`Application · ${STATUS[a.status]?.[1] ?? a.status}`, s.name, `Entering ${gradeLabel(a.entryGrade)} · ${PROGRAMS[a.program]}`, h('a', { class: 'btn ghost', href: '#/admin/applications' }, 'All applications')),
    h('div', { class: 'grid' },
      h('article', { class: 'card' }, h('h3', {}, 'Student'), h('dl', { class: 'facts', style: 'margin-top:10px' },
        h('dt', {}, 'Born'), h('dd', {}, s.birthDate ? fmtShortDay(s.birthDate) : '·'), h('dt', {}, 'Now in'), h('dd', {}, gradeLabel(s.currentGrade)),
        h('dt', {}, 'School'), h('dd', {}, s.currentSchool ?? '·'), h('dt', {}, 'Position'), h('dd', {}, [s.position, s.height].filter(Boolean).join(' · ') || '·'),
        h('dt', {}, 'Film'), h('dd', {}, s.filmLink ? h('a', { href: s.filmLink, target: '_blank', rel: 'noopener noreferrer' }, 'Open link') : '·'))),
      h('article', { class: 'card' }, h('h3', {}, 'Family'), h('dl', { class: 'facts', style: 'margin-top:10px' },
        h('dt', {}, 'Parent'), h('dd', {}, h('a', { href: `#/admin/family/${f.id}` }, f.parentName)), h('dt', {}, 'Email'), h('dd', {}, f.email), h('dt', {}, 'Phone'), h('dd', {}, f.phone ?? '·'),
        h('dt', {}, 'Waiver'), h('dd', {}, f.waiverSigned ? `Signed ${fmtShortDay(f.waiverSignedOn)}` : 'Not signed'), h('dt', {}, 'Emergency'), h('dd', {}, f.emergencyContact ?? '·'))),
      h('article', { class: 'card' }, h('h3', {}, 'Plans'), h('dl', { class: 'facts', style: 'margin-top:10px' },
        h('dt', {}, 'Provider'), h('dd', {}, PROVIDERS[a.educationProvider]), h('dt', {}, 'Paying with'), h('dd', {}, FUNDING[a.funding]),
        a.assessmentAt ? [h('dt', {}, 'Assessment'), h('dd', {}, fmtWhen(a.assessmentAt))] : null))),
    h('section', {}, h('h2', {}, 'Answers'), h('div', { class: 'list' },
      [['Academic goals', a.academicGoals], ['Basketball goals', a.athleticGoals], ['Anything else', a.notes]].map(([k, val]) => h('div', {}, h('strong', {}, k), h('p', { class: 'pre muted', style: 'margin-top:4px' }, val || '·'))))),
    h('section', {}, h('h2', {}, 'Decision'), h('div', { class: 'card' }, form)),
    h('section', {}, h('h2', {}, 'History'), h('div', { class: 'list' }, d.history.map((x) => h('div', { class: 'item' },
      h('span', { class: 'when' }, fmtWhen(x.at)), h('span', { class: 'what' }, `${STATUS[x.action]?.[1] ?? x.action}${x.note ? ` · ${x.note.includes('T') && !Number.isNaN(Date.parse(x.note)) ? fmtWhen(x.note) : x.note}` : ''}`), h('span', { class: 'small muted' }, x.by ?? ''))))),
  );
}
/** "2027-01-08T09:00" typed in Indio time -> UTC ISO. */
function localToIso(local) {
  const [d, t] = local.split('T');
  const guess = Date.parse(`${d}T${t}:00Z`);
  const offset = (ms) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(ms / 60000) * 60000;
  };
  return new Date(guess - offset(guess - offset(guess))).toISOString();
}

async function adminInterest(query) {
  const stage = query.get('stage') ?? '';
  const list = await api('GET', `/admin/inquiries${stage ? `?stage=${stage}` : ''}`);
  const STAGES = { new: 'New', contacted: 'Contacted', assessment: 'Assessment', applied: 'Applied', lost: 'Not interested' };
  render(
    pageHead('Admissions', 'Interest list', 'Every website form lands here. Families who create an account and apply move to Applied on their own.',
      h('a', { class: 'btn ghost', href: '/api/v1/admin/inquiries?format=csv' }, 'Export CSV')),
    h('div', { class: 'tabs', role: 'group' }, [['', 'All'], ...Object.entries(STAGES)].map(([k, label]) => h('button', { type: 'button', 'aria-selected': String(k === stage), onclick: () => go(k ? `#/admin/interest?stage=${k}` : '#/admin/interest') }, label))),
    list.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Received'), h('th', {}, 'Parent'), h('th', {}, 'Student'), h('th', {}, 'Details'), h('th', {}, 'Stage'))),
      h('tbody', {}, list.map((r) => h('tr', {},
        h('td', { class: 'small' }, fmtShortDay(pacificDate(r.createdAt))),
        h('td', {}, h('strong', {}, r.parentName), h('span', { class: 'small muted', style: 'display:block' }, [r.phone, r.email].filter(Boolean).join(' · '))),
        h('td', {}, r.studentName ?? '·', h('span', { class: 'small muted', style: 'display:block' }, [r.entryGrade ?? r.currentGrade, r.studentAge ? `age ${r.studentAge}` : null].filter(Boolean).join(' · '))),
        h('td', { class: 'small' }, [PROGRAMS[r.program], PROVIDERS[r.educationProvider], r.details.position, r.details.currentSchool, (r.details.sports ?? []).join(', ')].filter(Boolean).join(' · '),
          r.details.filmLink && /^https:\/\//.test(r.details.filmLink) ? h('a', { href: r.details.filmLink, target: '_blank', rel: 'noopener noreferrer', style: 'display:block' }, 'Film') : null,
          r.notes ? h('span', { class: 'muted pre', style: 'display:block;margin-top:4px' }, r.notes) : null),
        h('td', {}, h('select', { 'aria-label': 'Stage', onchange: (e) => act(null, () => api('PATCH', `/admin/inquiries/${r.id}`, { stage: e.target.value }), 'Stage updated.') }, opts(STAGES, r.stage)))))))) : empty('No interest forms yet.'),
  );
}

async function adminFamilies() {
  const list = await api('GET', '/admin/families');
  render(pageHead('Office', 'Families', `${list.length} family accounts.`),
    list.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Parent'), h('th', {}, 'Contact'), h('th', { class: 'num' }, 'Students'), h('th', { class: 'num' }, 'Enrolled'), h('th', {}, 'Waiver'))),
      h('tbody', {}, list.map((f) => h('tr', {}, h('td', {}, h('a', { href: `#/admin/family/${f.id}` }, h('strong', {}, f.parentName))), h('td', { class: 'small' }, [f.email, f.phone].filter(Boolean).join(' · ')),
        h('td', { class: 'num' }, f.students), h('td', { class: 'num' }, f.enrolled), h('td', {}, f.waiverSigned ? h('span', { class: 'pill ok' }, 'Signed') : h('span', { class: 'pill' }, 'No')))))))
      : empty('No families yet.'));
}

async function adminFamily(id) {
  const d = await api('GET', `/admin/families/${id}`);
  const f = d.family;
  render(
    pageHead('Family', f.parentName, [f.email, f.phone].filter(Boolean).join(' · '), h('a', { class: 'btn ghost', href: '#/admin/families' }, 'All families')),
    h('section', { class: 'card' }, h('dl', { class: 'facts' }, h('dt', {}, 'Address'), h('dd', {}, f.address ?? '·'), h('dt', {}, 'Emergency'), h('dd', {}, f.emergencyContact ?? '·'),
      h('dt', {}, 'Waiver'), h('dd', {}, f.waiverSigned ? `Signed ${fmtShortDay(f.waiverSignedOn)}` : 'Not signed'))),
    h('section', {}, h('h2', {}, 'Students'), d.students.length ? h('div', { class: 'list' }, d.students.map((s) => h('div', { class: 'item' }, h('strong', {}, s.name), h('span', { class: 'muted small' }, [gradeLabel(s.currentGrade), s.currentSchool].filter(Boolean).join(' · '))))) : empty('No students yet.')),
    h('section', {}, h('h2', {}, 'Applications'), d.applications.length ? h('div', { class: 'list' }, d.applications.map((a) => h('a', { class: 'item', href: `#/admin/application/${a.id}`, style: 'color:inherit;text-decoration:none' },
      h('span', { class: 'when' }, a.studentName), h('span', { class: 'what muted' }, `${a.schoolYearId} · entering ${gradeLabel(a.entryGrade)}`), statusPill(a.status)))) : empty('No applications.')),
    h('section', {}, h('h2', {}, 'Enrollments'), d.enrollments.length ? h('div', { class: 'list' }, d.enrollments.map((e) => h('div', { class: 'item' },
      h('span', { class: 'when' }, e.studentName), h('span', { class: 'what muted' }, [e.schoolYearId, gradeLabel(e.grade), e.team].filter(Boolean).join(' · ')),
      h('div', { class: 'row' },
        state.me.finance ? h('a', { class: 'btn ghost sm', href: `#/admin/money/${e.id}` }, 'Tuition') : null,
        h('button', { class: 'btn ghost sm', type: 'button', onclick: async (ev) => {
          const team = prompt('Team name', e.team ?? '');
          if (team === null) return;
          await act(ev.currentTarget, () => api('PATCH', `/admin/enrollments/${e.id}`, { team }), 'Team saved.');
          adminFamily(id);
        } }, 'Set team'),
        e.status === 'active' ? h('button', { class: 'btn danger sm', type: 'button', onclick: async (ev) => {
          if (!confirm(`Withdraw ${e.studentName} from Level Up Prep?`)) return;
          await act(ev.currentTarget, () => api('PATCH', `/admin/enrollments/${e.id}`, { status: 'withdrawn' }), 'Withdrawn.');
          adminFamily(id);
        } }, 'Withdraw') : h('span', { class: 'pill' }, 'Withdrawn'))))) : empty('Not enrolled.')),
  );
}

// ---------- owner: money ----------
const PAY_STATUS = { pending: ['warn', 'Waiting for the bank'], received: ['ok', 'Received'], rejected: ['bad', 'Not received'] };
const INST_STATUS = { paid: ['ok', 'Paid'], partial: ['warn', 'Part paid'], due: ['', 'Upcoming'], overdue: ['bad', 'Overdue'] };
const payPill = (st) => { const [tone, label] = PAY_STATUS[st] ?? ['', st]; return h('span', { class: `pill ${tone}` }, label); };
const instPill = (st) => { const [tone, label] = INST_STATUS[st] ?? ['', st]; return h('span', { class: `pill ${tone}` }, label); };
const usd = (text) => Math.round(Number(String(text).replace(/[$,\s]/g, '')) * 100);

/** "Received" / "Not received" buttons for a transfer waiting for the bank. */
function confirmButtons(p, after) {
  return h('span', { class: 'row', style: 'gap:6px' },
    h('button', { class: 'btn sm', type: 'button', onclick: (ev) => act(ev.currentTarget, async () => {
      const on = prompt('Date the money arrived in the bank (YYYY-MM-DD):', todayYmd());
      if (on === null) return;
      await api('POST', `/finance/payments/${p.id}/confirm`, { received: true, receivedOn: on });
      toast('Marked as received.');
      after();
    }) }, 'Received in bank'),
    h('button', { class: 'btn ghost sm', type: 'button', onclick: (ev) => act(ev.currentTarget, async () => {
      const note = prompt('Why was it not received? (optional)', '');
      if (note === null) return;
      await api('POST', `/finance/payments/${p.id}/confirm`, { received: false, note: note || null });
      toast('Marked as not received.');
      after();
    }) }, 'Not received'));
}

async function moneyView(enrollmentId) {
  if (enrollmentId) return tuitionView(enrollmentId);
  const t = todayYmd();
  const [bal, sum, todo] = await Promise.all([api('GET', '/finance/balances'), api('GET', `/finance/summary?from=${t.slice(0, 4)}-01-01&to=${t}`), api('GET', '/finance/pending')]);
  render(
    pageHead('Owner only', 'Money', `${bal.schoolYear.name}. Only your account sees this page.`,
      h('a', { class: 'btn ghost', href: '/api/v1/finance/balances?format=csv' }, 'Balances CSV'),
      h('a', { class: 'btn ghost', href: `/api/v1/finance/summary?from=${t.slice(0, 4)}-01-01&to=${t}&format=csv` }, 'Payments CSV')),
    h('div', { class: 'kpis' },
      h('div', { class: 'kpi' }, h('div', { class: 'kpi-label' }, 'Tuition billed'), h('div', { class: 'kpi-value' }, money(bal.totals.tuitionCents))),
      h('div', { class: 'kpi ok' }, h('div', { class: 'kpi-label' }, 'Received'), h('div', { class: 'kpi-value' }, money(bal.totals.paidCents))),
      h('div', { class: `kpi ${bal.totals.pendingCents ? 'warn' : ''}` }, h('div', { class: 'kpi-label' }, 'Waiting for the bank'), h('div', { class: 'kpi-value' }, money(bal.totals.pendingCents)), h('div', { class: 'kpi-note' }, `${todo.transfers.length} transfers to confirm`)),
      h('div', { class: `kpi ${bal.totals.overdueCents ? 'bad' : ''}` }, h('div', { class: 'kpi-label' }, 'Overdue installments'), h('div', { class: 'kpi-value' }, money(bal.totals.overdueCents))),
      h('div', { class: `kpi ${bal.totals.dueCents ? 'warn' : ''}` }, h('div', { class: 'kpi-label' }, 'Still due this year'), h('div', { class: 'kpi-value' }, money(bal.totals.dueCents))),
      h('div', { class: 'kpi' }, h('div', { class: 'kpi-label' }, `Received in ${t.slice(0, 4)}`), h('div', { class: 'kpi-value' }, money(sum.totalCents)), h('div', { class: 'kpi-note' }, `${sum.count} payments`))),
    todo.transfers.length ? h('section', {}, h('h2', {}, 'Transfers to confirm'),
      h('p', { class: 'muted small', style: 'margin-bottom:10px' }, 'Check the bank. Only money marked as received counts toward the family’s balance.'),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Sent'), h('th', {}, 'Student'), h('th', {}, 'Reference'), h('th', { class: 'num' }, 'Amount'), h('th', {}, ''))),
        h('tbody', {}, todo.transfers.map((p) => h('tr', {}, h('td', {}, fmtShortDay(p.paidOn)),
          h('td', {}, h('a', { href: `#/admin/money/${p.enrollmentId}` }, h('strong', {}, p.studentName)), h('div', { class: 'small muted' }, p.parentName)),
          h('td', { class: 'small' }, p.reference ?? ''), h('td', { class: 'num' }, money(p.amountCents)), h('td', {}, confirmButtons(p, () => moneyView())))))))) : null,
    todo.overdue.length ? h('section', {}, h('h2', {}, 'Overdue installments'), h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Due'), h('th', {}, 'Student'), h('th', {}, 'Installment'), h('th', { class: 'num' }, 'Owed'), h('th', {}, ''))),
      h('tbody', {}, todo.overdue.map((i) => h('tr', {}, h('td', {}, fmtShortDay(i.dueOn)),
        h('td', {}, h('a', { href: `#/admin/money/${i.enrollmentId}` }, h('strong', {}, i.studentName)), h('div', { class: 'small muted' }, i.parentName)),
        h('td', {}, i.label ?? `Installment ${i.seq}`), h('td', { class: 'num' }, money(i.owedCents)),
        h('td', { class: 'small muted' }, i.waitingForBankCents ? `${money(i.waitingForBankCents)} waiting for the bank` : ''))))))) : null,
    bal.enrollments.some((r) => !r.tuitionCents) ? h('div', { class: 'notice warn', style: 'margin-bottom:16px' }, 'Some students enrolled before the yearly tuition was set, so their tuition is $0. Open each one to set it, and set the yearly tuition in Settings so new enrollments get it.') : null,
    h('section', {}, h('h2', {}, 'Balances'), bal.enrollments.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Student'), h('th', {}, 'Parent'), h('th', { class: 'num' }, 'Tuition'), h('th', { class: 'num' }, 'Paid'), h('th', { class: 'num' }, 'Due'), h('th', {}, 'Plan'))),
      h('tbody', {}, bal.enrollments.map((r) => h('tr', {}, h('td', {}, h('a', { href: `#/admin/money/${r.enrollmentId}` }, h('strong', {}, r.studentName))), h('td', { class: 'small' }, r.parentName),
        h('td', { class: 'num' }, money(r.tuitionCents)), h('td', { class: 'num' }, money(r.paidCents), r.pendingCents ? h('div', { class: 'small muted' }, `+ ${money(r.pendingCents)} to confirm`) : null),
        h('td', { class: 'num' }, r.dueCents ? h('strong', {}, money(r.dueCents)) : '·'),
        h('td', { class: 'small' }, !r.hasPlan ? h('span', { class: 'muted' }, 'No plan') : r.overdueCents ? h('span', { class: 'pill bad' }, `${money(r.overdueCents)} overdue`) : r.nextDueOn ? `Next ${fmtShortDay(r.nextDueOn)}` : h('span', { class: 'pill ok' }, 'Done'))))))) : empty('No enrolled students yet.')),
  );
}

async function tuitionView(id) {
  const m = await api('GET', `/finance/enrollments/${id}`);
  const again = () => tuitionView(id);
  const inBank = h('label', { class: 'check', hidden: true }, h('input', { type: 'checkbox', name: 'inBank' }), 'I already see it in the bank');
  const methodSel = sel('method', { check: 'Check', cash: 'Cash', card: 'Card at the desk', bank_transfer: 'Bank transfer', provider_funding: 'Education provider funding', assistance: 'Financial assistance' }, 'check',
    { onchange: (ev) => { inBank.hidden = ev.currentTarget.value !== 'bank_transfer'; } });
  const pay = onSubmit(h('form', { class: 'stack' },
    h('div', { class: 'fields-2' },
      field('Kind', sel('kind', { tuition: 'Tuition', deposit: 'Deposit', fee: 'Fee', refund: 'Refund' }, 'tuition')),
      field('Amount (USD)', h('input', { name: 'amount', inputmode: 'decimal', required: true, placeholder: '500.00' })),
      field('Method', methodSel),
      field('Date sent or received', h('input', { name: 'paidOn', type: 'date', value: todayYmd() }))),
    field('Reference', h('input', { name: 'reference', placeholder: 'Check number, wire reference, provider PO…' })),
    inBank,
    h('p', { class: 'small muted' }, 'A bank transfer waits as "Waiting for the bank" until you confirm the money arrived.'),
    h('button', { class: 'btn', type: 'submit' }, 'Record')), async (d) => {
    const cents = usd(d.amount);
    if (!Number.isFinite(cents) || cents <= 0) throw new Error('Enter an amount like 500 or 500.00.');
    await api('POST', `/finance/enrollments/${id}/payments`, { kind: d.kind, amountCents: cents, method: d.method, paidOn: d.paidOn, reference: d.reference || null, inBank: d.inBank === 'on' || d.inBank === true });
    toast('Recorded.');
    again();
  });
  const tuition = onSubmit(h('form', { class: 'row' },
    h('input', { name: 'amount', inputmode: 'decimal', style: 'max-width:180px', value: (m.balance.tuitionCents / 100).toFixed(2), 'aria-label': 'Tuition for this student' }),
    h('input', { name: 'note', style: 'max-width:260px', placeholder: 'Reason (scholarship, sibling…)' }),
    h('button', { class: 'btn ghost sm', type: 'submit' }, 'Change tuition')), async (d) => {
    await api('PUT', `/finance/enrollments/${id}/tuition`, { tuitionCents: usd(d.amount), note: d.note || null });
    toast('Tuition updated.');
    again();
  });

  // Payment plan: quick split, then each date and amount can be edited before saving.
  const rowsBox = h('div', { class: 'stack', style: 'gap:8px' });
  const totalNote = h('p', { class: 'small muted' });
  const addRow = (i = {}) => {
    const row = h('div', { class: 'plan-row' },
      h('input', { name: 'label', placeholder: 'Installment', value: i.label ?? '', 'aria-label': 'Name' }),
      h('input', { name: 'dueOn', type: 'date', required: true, value: i.dueOn ?? '', 'aria-label': 'Due date' }),
      h('input', { name: 'amount', inputmode: 'decimal', required: true, value: i.amountCents ? (i.amountCents / 100).toFixed(2) : '', 'aria-label': 'Amount (USD)', oninput: recount }),
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { row.remove(); recount(); } }, 'Remove'));
    rowsBox.append(row);
  };
  function recount() {
    const total = [...rowsBox.querySelectorAll('input[name=amount]')].reduce((s2, el) => s2 + (usd(el.value) || 0), 0);
    const diff = m.balance.tuitionCents - total;
    totalNote.textContent = `Plan total ${money(total)} of ${money(m.balance.tuitionCents)} tuition${diff ? ` (${diff > 0 ? 'missing' : 'over by'} ${money(Math.abs(diff))})` : '. Matches.'}`;
  }
  m.plan.forEach((i) => addRow(i));
  recount();
  const split = onSubmit(h('form', { class: 'plan-split' },
    h('input', { name: 'n', type: 'number', min: 1, max: 24, value: 10, style: 'max-width:90px', 'aria-label': 'Number of installments' }),
    h('span', { class: 'small muted' }, 'monthly installments from'),
    h('input', { name: 'first', type: 'date', required: true, value: todayYmd(), 'aria-label': 'First due date' }),
    h('button', { class: 'btn ghost sm', type: 'submit' }, 'Fill in')), async (d) => {
    const n = Number(d.n);
    if (!(n >= 1 && n <= 24)) throw new Error('Choose 1 to 24 installments.');
    const total = m.balance.tuitionCents;
    const base = Math.floor(total / n);
    const [y, mo, day] = d.first.split('-').map(Number);
    rowsBox.replaceChildren();
    for (let k = 0; k < n; k++) {
      const mm = mo - 1 + k; const yy = y + Math.floor(mm / 12); const mon = (mm % 12) + 1;
      const last = new Date(Date.UTC(yy, mon, 0)).getUTCDate();
      addRow({ dueOn: `${yy}-${String(mon).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`, amountCents: base + (k === 0 ? total - base * n : 0) });
    }
    recount();
  });
  const savePlan = h('button', { class: 'btn', type: 'button', onclick: (ev) => act(ev.currentTarget, async () => {
    const installments = [...rowsBox.querySelectorAll('.plan-row')].map((r) => ({
      label: r.querySelector('[name=label]').value.trim() || null, dueOn: r.querySelector('[name=dueOn]').value, amountCents: usd(r.querySelector('[name=amount]').value),
    }));
    await api('PUT', `/finance/enrollments/${id}/plan`, { installments });
    again();
  }, 'Payment plan saved.') }, 'Save plan');

  render(
    pageHead('Owner only', m.studentName, `${money(m.balance.paidCents)} received of ${money(m.balance.tuitionCents)}. Due: ${money(m.balance.dueCents)}.${m.balance.pendingCents ? ` ${money(m.balance.pendingCents)} waiting for the bank.` : ''}`, h('a', { class: 'btn ghost', href: '#/admin/money' }, 'All balances')),
    m.plan.length ? h('section', {}, h('h2', {}, 'Payment plan'), h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Due'), h('th', {}, 'Installment'), h('th', { class: 'num' }, 'Amount'), h('th', { class: 'num' }, 'Covered'), h('th', {}, ''))),
      h('tbody', {}, m.plan.map((i) => h('tr', {}, h('td', {}, fmtShortDay(i.dueOn)), h('td', {}, i.label ?? `Installment ${i.seq}`),
        h('td', { class: 'num' }, money(i.amountCents)), h('td', { class: 'num' }, money(i.coveredCents)), h('td', {}, instPill(i.status)))))))) : null,
    h('section', {}, h('h2', {}, 'Payments'), m.payments.length ? h('div', { class: 'list' }, m.payments.map((p) => h('div', { class: 'item' },
      h('span', { class: 'when' }, fmtShortDay(p.paidOn)),
      h('span', { class: 'what' }, [p.kind, p.method.replace('_', ' '), p.reference].filter(Boolean).join(' · '), p.note ? h('span', { class: 'small muted', style: 'display:block' }, p.note) : null),
      p.method === 'bank_transfer' || p.status !== 'received' ? payPill(p.status) : null,
      p.status === 'pending' ? confirmButtons(p, again) : null,
      h('strong', {}, money(p.amountCents))))) : empty('No payments yet.')),
    h('section', { class: 'card' }, h('h3', { style: 'margin-bottom:12px' }, 'Record a payment'), pay),
    h('section', { class: 'card' }, h('h3', { style: 'margin-bottom:6px' }, m.plan.length ? 'Change the payment plan' : 'Set a payment plan'),
      h('p', { class: 'small muted', style: 'margin-bottom:12px' }, 'The dates and amounts the family agreed to pay, deposit included. They must add up to the tuition. Money received covers them in date order.'),
      split, h('div', { style: 'height:12px' }), rowsBox, h('div', { class: 'row', style: 'gap:8px;margin-top:10px' },
        h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { addRow(); recount(); } }, 'Add a row'), totalNote, h('span', { style: 'flex:1' }), savePlan)),
    h('section', { class: 'card' }, h('h3', { style: 'margin-bottom:12px' }, 'Tuition for this student'), tuition),
  );
}

// ---------- settings: school years, staff, announcements, calendar ----------
async function settingsView() {
  const [years, staff, news, cal] = await Promise.all([api('GET', '/admin/school-years'), api('GET', '/admin/staff'), api('GET', '/announcements'), fetch('/api/v1/calendar').then((r) => r.json()).then((j) => j.data ?? [])]);
  const finance = state.me.finance;
  const yearForm = (y) => onSubmit(h('form', { class: 'stack' },
    h('div', { class: 'fields-2' },
      field('Starts', h('input', { name: 'startsOn', type: 'date', value: y.startsOn })), field('Ends', h('input', { name: 'endsOn', type: 'date', value: y.endsOn })),
      field('Lowest grade', h('input', { name: 'minGrade', type: 'number', min: 5, max: 12, value: y.minGrade })), field('Highest grade', h('input', { name: 'maxGrade', type: 'number', min: 5, max: 12, value: y.maxGrade }))),
    finance ? h('div', { class: 'fields-2' },
      field('Yearly tuition (USD)', h('input', { name: 'tuition', inputmode: 'decimal', value: y.tuitionCents == null ? '' : (y.tuitionCents / 100).toFixed(2) }), 'Copied to each student when they enroll.'),
      field('Deposit (USD)', h('input', { name: 'deposit', inputmode: 'decimal', value: y.depositCents == null ? '' : (y.depositCents / 100).toFixed(2) }))) : null,
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'applicationsOpen', checked: y.applicationsOpen }), 'Applications are open'),
    h('button', { class: 'btn', type: 'submit' }, 'Save')), async (d) => {
    const cents = (x) => (x === '' || x === undefined ? null : Math.round(Number(x.replace(/[$,]/g, '')) * 100));
    await api('PATCH', `/admin/school-years/${y.id}`, {
      startsOn: d.startsOn, endsOn: d.endsOn, minGrade: Number(d.minGrade), maxGrade: Number(d.maxGrade), applicationsOpen: d.applicationsOpen === 'on',
      ...(finance ? { tuitionCents: cents(d.tuition), depositCents: cents(d.deposit) } : {}),
    });
    toast('Saved.');
    settingsView();
  });
  const invite = onSubmit(h('form', { class: 'stack' },
    h('div', { class: 'fields-2' }, field('Name', h('input', { name: 'name', required: true })), field('Email', h('input', { name: 'email', type: 'email', required: true })), field('Role', h('input', { name: 'title', placeholder: 'Teacher, coach, study hall…' }))),
    h('button', { class: 'btn', type: 'submit' }, 'Create invitation')), async (d, f) => {
    const r = await api('POST', '/admin/staff', d);
    fill(f, h('div', { class: 'notice ok' }, `Send this link to ${r.name}. It works once, for 7 days.`), h('code', { class: 'copy' }, r.inviteUrl),
      h('button', { class: 'btn ghost sm', type: 'button', onclick: () => settingsView() }, 'Done'));
  });
  const post = onSubmit(h('form', { class: 'stack' },
    field('Title', h('input', { name: 'title', required: true })), field('Message', h('textarea', { name: 'body', required: true })),
    field('Who sees it', sel('audience', { families: 'All families (applicants too)', enrolled: 'Enrolled families', staff: 'Staff', everyone: 'Everyone' }, 'families')),
    h('button', { class: 'btn', type: 'submit' }, 'Publish')), async (d) => { await api('POST', '/admin/announcements', d); toast('Published.'); settingsView(); });
  const event = onSubmit(h('form', { class: 'stack' },
    h('div', { class: 'fields-2' }, field('Type', sel('type', { closed: 'Closed', event: 'Event', deadline: 'Deadline' }, 'event')), field('Name', h('input', { name: 'name', required: true })),
      field('From', h('input', { name: 'startDate', type: 'date', required: true })), field('To', h('input', { name: 'endDate', type: 'date' }))),
    h('button', { class: 'btn', type: 'submit' }, 'Add to calendar')), async (d) => { await api('POST', '/admin/calendar', { ...d, endDate: d.endDate || undefined }); toast('Added.'); settingsView(); });
  render(
    pageHead('Office', 'Settings', 'School years, staff, news and the calendar.'),
    h('section', {}, h('h2', {}, 'School years'), h('div', { class: 'stack' }, years.map((y) => h('details', { class: 'card', open: y.applicationsOpen }, h('summary', {}, `${y.name}${y.applicationsOpen ? ' · applications open' : ''}`), yearForm(y))))),
    h('section', {}, h('h2', {}, 'Staff'), staff.length ? h('div', { class: 'list' }, staff.map((s) => h('div', { class: 'item' },
      h('span', { class: 'what' }, h('strong', {}, s.name), h('span', { class: 'small muted', style: 'display:block' }, [s.title, s.email, s.hasLogin ? 'has a login' : 'invitation pending'].filter(Boolean).join(' · '))),
      h('button', { class: `btn ${s.active ? 'danger' : 'ghost'} sm`, type: 'button', onclick: async (e) => {
        await act(e.currentTarget, () => api('PATCH', `/admin/staff/${s.id}`, { active: !s.active }), s.active ? 'Deactivated and signed out.' : 'Reactivated.');
        settingsView();
      } }, s.active ? 'Deactivate' : 'Reactivate')))) : null,
      h('details', { class: 'card', style: 'margin-top:12px' }, h('summary', {}, 'Invite a staff member'), invite)),
    h('section', {}, h('h2', {}, 'News'), news.length ? h('div', { class: 'list' }, news.map((n) => h('div', { class: 'item' },
      h('span', { class: 'what' }, h('strong', {}, n.title), h('span', { class: 'small muted', style: 'display:block' }, `${n.audience} · ${fmtShortDay(pacificDate(n.publishedAt))}`)),
      h('button', { class: 'btn danger sm', type: 'button', onclick: async (e) => { if (!confirm('Delete this announcement?')) return; await act(e.currentTarget, () => api('DELETE', `/admin/announcements/${n.id}`), 'Deleted.'); settingsView(); } }, 'Delete')))) : null,
      h('details', { class: 'card', style: 'margin-top:12px' }, h('summary', {}, 'Post an announcement'), post)),
    h('section', {}, h('h2', {}, 'Calendar'), cal.length ? h('div', { class: 'list' }, cal.map((e) => h('div', { class: 'item' },
      h('span', { class: 'when' }, e.startDate === e.endDate ? fmtShortDay(e.startDate) : `${fmtShortDay(e.startDate)} to ${fmtShortDay(e.endDate)}`), h('span', { class: 'what' }, `${e.name} · ${e.type}`),
      h('button', { class: 'btn danger sm', type: 'button', onclick: async (ev) => { await act(ev.currentTarget, () => api('DELETE', `/admin/calendar/${e.id}`), 'Removed.'); settingsView(); } }, 'Remove')))) : null,
      h('details', { class: 'card', style: 'margin-top:12px' }, h('summary', {}, 'Add a date'), event)),
  );
}

// ---------- start ----------
async function boot() {
  try {
    await api('GET', '/school-years');
  } catch (e) {
    if (e.code === 'DB_NOT_CONFIGURED') {
      return render(h('div', { class: 'auth-wrap' }, h('div', { class: 'card' }, h('p', { class: 'eyebrow' }, 'Level Up Prep'),
        h('h1', {}, 'Coming soon'), h('p', { class: 'muted', style: 'margin:10px 0 18px' }, 'The family portal is not open yet. Join the interest list and we will let you know.'),
        h('a', { class: 'btn', href: '/#interest' }, 'Join the interest list'))));
    }
    return render(pageHead('', 'We could not load the members area', e.message), h('button', { class: 'btn', type: 'button', onclick: boot }, 'Try again'));
  }
  state.me = await api('GET', '/me').catch(() => null);
  route();
}
window.addEventListener('hashchange', route);
boot();
