// Level Up Prep business rules as pure functions: no database, no network, easy to test.

export const TZ = 'America/Los_Angeles';

const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
/** Calendar date in Indio for an instant. */
export const pacificDate = (d) => dateFmt.format(new Date(d));

export const addDays = (dateStr, n) => {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Monday of the week (Mon to Sun) that holds this calendar date. */
export const mondayOf = (dateStr) => {
  const wd = new Date(`${dateStr}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(dateStr, wd === 0 ? -6 : 1 - wd);
};
export const isWeekend = (dateStr) => [0, 6].includes(new Date(`${dateStr}T00:00:00Z`).getUTCDay());

export const PROVIDERS = ['mission_vista', 'best', 'pacific_coast', 'epic', 'other', 'undecided'];
export const FUNDING = ['provider_funding', 'private_pay', 'assistance', 'undecided'];
export const PROGRAMS = ['boys_basketball', 'girls_basketball'];
export const BLOCKS = ['academics', 'study_hall', 'training'];
export const ATTENDANCE = ['present', 'late', 'absent', 'excused'];
export const CHECKS = ['on_track', 'watch', 'ineligible'];

// ---------- application lifecycle ----------
// Who may move an application from one status to another. Everything else is refused by the server.
const PARENT_MOVES = {
  draft: ['submitted', 'withdrawn'],
  submitted: ['withdrawn'],
  assessment: ['withdrawn'],
  accepted: ['enrolled', 'withdrawn'], // the family confirms the place
  waitlisted: ['withdrawn'],
};
const ADMIN_MOVES = {
  submitted: ['assessment', 'accepted', 'waitlisted', 'declined'],
  assessment: ['accepted', 'waitlisted', 'declined'],
  waitlisted: ['accepted', 'declined'],
  accepted: ['enrolled', 'waitlisted', 'declined', 'withdrawn'],
  declined: ['submitted'], // reopen a decision made by mistake
};

/** null when allowed, otherwise an error code. */
export function checkTransition(role, from, to) {
  const table = role === 'admin' ? ADMIN_MOVES : role === 'parent' ? PARENT_MOVES : {};
  if (from === to) return 'NO_CHANGE';
  return (table[from] ?? []).includes(to) ? null : 'BAD_TRANSITION';
}

/** A family may edit the answers only while the application is a draft. */
export const parentCanEdit = (status) => status === 'draft';

/** What a family must have done before submitting. Returns the list of missing items (empty = ready). */
export function missingForSubmit(app, student, year) {
  const missing = [];
  if (!year?.applications_open) missing.push('applications_closed');
  if (!student?.birth_date) missing.push('student_birth_date');
  if (student?.current_grade == null) missing.push('student_current_grade');
  if (year && (app.entry_grade < year.min_grade || app.entry_grade > year.max_grade)) missing.push('entry_grade_out_of_range');
  if (!app.academic_goals) missing.push('academic_goals');
  if (!app.athletic_goals) missing.push('athletic_goals');
  return missing;
}

/** What a family must have done before confirming an offered place. */
export function missingForEnroll(family) {
  const missing = [];
  if (!family?.waiver_signed) missing.push('waiver');
  if (!family?.emergency_contact) missing.push('emergency_contact');
  return missing;
}

// ---------- money ----------
/** Balance for one enrollment: tuition minus everything received (refunds are negative payments). */
export function balance(tuitionCents, payments) {
  const paid = payments.reduce((s, p) => s + p.amount_cents, 0);
  return { tuitionCents, paidCents: paid, dueCents: Math.max(0, tuitionCents - paid), creditCents: Math.max(0, paid - tuitionCents) };
}

// ---------- attendance ----------
/** Share of marked blocks where the student was there (present or late). Excused blocks do not count against. */
export function attendanceRate(rows) {
  const counted = rows.filter((r) => r.status !== 'excused');
  if (counted.length === 0) return null;
  return Math.round((counted.filter((r) => r.status === 'present' || r.status === 'late').length / counted.length) * 100);
}

// ---------- website forms ----------
const GRADE_WORDS = { '4th': 4, '5th': 5, '6th': 6, '7th': 7, '8th': 8, '9th': 9, '10th': 10, '11th': 11, '12th': 12, freshman: 9, sophomore: 10, junior: 11, senior: 12 };
/** "6th Grade", "6th", "6", "4th (entering 5th)" -> 6 / 4. null when unknown. */
export function parseGrade(text) {
  if (text === undefined || text === null || text === '') return null;
  const s = String(text).toLowerCase().trim();
  const word = Object.keys(GRADE_WORDS).find((w) => s.startsWith(w));
  if (word) return GRADE_WORDS[word];
  const n = parseInt(s, 10);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : null;
}
export function parseProgram(text) {
  const s = String(text ?? '').toLowerCase();
  if (s.includes('girl')) return 'girls_basketball';
  if (s.includes('boy')) return 'boys_basketball';
  return null;
}
export function parseProvider(text) {
  const s = String(text ?? '').toLowerCase();
  if (s.includes('mission')) return 'mission_vista';
  if (s.includes('best')) return 'best';
  if (s.includes('pacific')) return 'pacific_coast';
  if (s.includes('epic')) return 'epic';
  return s ? 'undecided' : null;
}
