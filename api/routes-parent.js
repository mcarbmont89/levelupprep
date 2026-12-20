// Everything a parent does: family profile, student athletes, applications, enrollment, and following their student.
import { fail, json, readJson, v } from './http.js';
import { requireRole } from './auth.js';
import { FUNDING, PROGRAMS, PROVIDERS, attendanceRate, balance, planStatus, checkTransition, missingForEnroll, missingForSubmit, parentCanEdit } from './rules.js';
import { auditStmt, currentYear, iso, studentName, today, uuid, yearJson } from './util.js';

const parent = (c) => requireRole(c.auth, 'parent');

export const familyJson = (f) => f && ({
  id: f.id, parentName: f.parent_name, phone: f.phone, address: f.address, emergencyContact: f.emergency_contact,
  waiverSigned: !!f.waiver_signed, waiverSignedOn: f.waiver_signed_on,
});
export const studentJson = (s) => ({
  id: s.id, firstName: s.first_name, lastName: s.last_name, name: studentName(s), birthDate: s.birth_date, currentGrade: s.current_grade,
  gender: s.gender, currentSchool: s.current_school, position: s.position, height: s.height, filmLink: s.film_link,
});
/** What a family sees about an application. Internal notes never leave the admin pages. */
export const applicationJson = (a, extra = {}) => ({
  id: a.id, studentId: a.student_id, schoolYearId: a.school_year_id, entryGrade: a.entry_grade, program: a.program,
  educationProvider: a.education_provider, funding: a.funding, academicGoals: a.academic_goals, athleticGoals: a.athletic_goals, notes: a.notes,
  status: a.status, assessmentAt: a.assessment_at, decisionNote: a.decision_note, submittedAt: a.submitted_at, decidedAt: a.decided_at,
  createdAt: a.created_at, updatedAt: a.updated_at, ...extra,
});

export async function me(c) {
  const a = requireRole(c.auth, 'parent', 'staff', 'admin');
  const family = a.familyId ? await c.db.prepare('SELECT * FROM families WHERE id = ?').bind(a.familyId).first() : null;
  return json({ email: a.email, role: a.role, finance: !!a.finance, staffId: a.staffId ?? null, family: familyJson(family) });
}

export async function updateFamily(c) {
  const a = parent(c);
  const b = await readJson(c.request);
  await c.db.prepare('UPDATE families SET parent_name = ?, phone = ?, address = ?, emergency_contact = ? WHERE id = ?')
    .bind(v.str(b.parentName, 'parentName', { max: 120 }), v.phone(b.phone), v.optStr(b.address, 'address', { max: 300 }),
      v.optStr(b.emergencyContact, 'emergencyContact', { max: 300 }), a.familyId).run();
  return me(c);
}

export async function signWaiver(c) {
  const a = parent(c);
  const b = await readJson(c.request);
  if (b.accepted !== true) throw fail(400, 'VALIDATION', 'The waiver must be accepted.', { field: 'accepted' });
  const name = v.str(b.signedName, 'signedName', { max: 120 });
  await c.db.batch([
    c.db.prepare('UPDATE families SET waiver_signed = 1, waiver_signed_on = ?, waiver_signed_name = ? WHERE id = ?').bind(today(c.now), name, a.familyId),
    auditStmt(c, 'waiver_signed', 'family', a.familyId, name),
  ]);
  return me(c);
}

// ---------------- students ----------------
function studentFields(b, partial = false) {
  const out = {};
  const has = (k) => !partial || b[k] !== undefined;
  if (has('firstName')) out.first_name = v.str(b.firstName, 'firstName', { max: 60 });
  if (has('lastName')) out.last_name = v.str(b.lastName, 'lastName', { max: 60 });
  if (has('birthDate')) out.birth_date = b.birthDate ? v.date(b.birthDate, 'birthDate') : null;
  if (has('currentGrade')) out.current_grade = b.currentGrade === null || b.currentGrade === undefined || b.currentGrade === '' ? null : v.int(b.currentGrade, 'currentGrade', { min: 4, max: 12 });
  if (has('gender')) out.gender = v.oneOf(b.gender ?? 'unspecified', 'gender', ['girl', 'boy', 'unspecified']);
  if (has('currentSchool')) out.current_school = v.optStr(b.currentSchool, 'currentSchool', { max: 120 });
  if (has('position')) out.position = v.optStr(b.position, 'position', { max: 60 });
  if (has('height')) out.height = v.optStr(b.height, 'height', { max: 20 });
  if (has('filmLink')) {
    out.film_link = v.optStr(b.filmLink, 'filmLink', { max: 500 });
    if (out.film_link && !/^https:\/\//i.test(out.film_link)) throw fail(400, 'VALIDATION', 'The film link must start with https://', { field: 'filmLink' });
  }
  return out;
}
export async function listStudents(c) {
  const a = parent(c);
  const rows = (await c.db.prepare('SELECT * FROM students WHERE family_id = ? AND active = 1 ORDER BY first_name').bind(a.familyId).all()).results;
  return json(rows.map(studentJson));
}
export async function createStudent(c) {
  const a = parent(c);
  const f = studentFields(await readJson(c.request));
  const id = uuid();
  const cols = Object.keys(f);
  await c.db.prepare(`INSERT INTO students(id,family_id,${cols.join(',')},created_at) VALUES (?,?,${cols.map(() => '?').join(',')},?)`)
    .bind(id, a.familyId, ...cols.map((k) => f[k]), iso(c.now)).run();
  return json(studentJson(await c.db.prepare('SELECT * FROM students WHERE id = ?').bind(id).first()), 201);
}
async function ownedStudent(c, id) {
  const a = parent(c);
  const s = await c.db.prepare('SELECT * FROM students WHERE id = ? AND family_id = ? AND active = 1').bind(id, a.familyId).first();
  if (!s) throw fail(404, 'NOT_FOUND', 'Student not found.');
  return s;
}
export async function updateStudent(c) {
  const s = await ownedStudent(c, c.params.id);
  const f = studentFields(await readJson(c.request), true);
  const cols = Object.keys(f);
  if (cols.length) await c.db.prepare(`UPDATE students SET ${cols.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).bind(...cols.map((k) => f[k]), s.id).run();
  return json(studentJson(await c.db.prepare('SELECT * FROM students WHERE id = ?').bind(s.id).first()));
}
export async function removeStudent(c) {
  const s = await ownedStudent(c, c.params.id);
  const live = await c.db.prepare("SELECT 1 AS x FROM applications WHERE student_id = ? AND status NOT IN ('draft','withdrawn','declined')").bind(s.id).first();
  if (live) throw fail(409, 'HAS_APPLICATION', 'This student has an application in progress. Withdraw it first, or contact the admissions office.');
  await c.db.batch([
    c.db.prepare("UPDATE applications SET status = 'withdrawn', updated_at = ? WHERE student_id = ? AND status = 'draft'").bind(iso(c.now), s.id),
    c.db.prepare('UPDATE students SET active = 0 WHERE id = ?').bind(s.id),
  ]);
  return json({ removed: true });
}

// ---------------- applications ----------------
function appFields(b, partial = false) {
  const out = {};
  const has = (k) => !partial || b[k] !== undefined;
  if (has('entryGrade')) out.entry_grade = v.int(b.entryGrade, 'entryGrade', { min: 5, max: 12 });
  if (has('program')) out.program = v.oneOf(b.program, 'program', PROGRAMS);
  if (has('educationProvider')) out.education_provider = v.oneOf(b.educationProvider ?? 'undecided', 'educationProvider', PROVIDERS);
  if (has('funding')) out.funding = v.oneOf(b.funding ?? 'undecided', 'funding', FUNDING);
  if (has('academicGoals')) out.academic_goals = v.optStr(b.academicGoals, 'academicGoals', { max: 2000 });
  if (has('athleticGoals')) out.athletic_goals = v.optStr(b.athleticGoals, 'athleticGoals', { max: 2000 });
  if (has('notes')) out.notes = v.optStr(b.notes, 'notes', { max: 2000 });
  return out;
}
async function ownedApplication(c, id) {
  const a = parent(c);
  const app = await c.db.prepare('SELECT * FROM applications WHERE id = ? AND family_id = ?').bind(id, a.familyId).first();
  if (!app) throw fail(404, 'NOT_FOUND', 'Application not found.');
  return app;
}

export async function listApplications(c) {
  const a = parent(c);
  const rows = (await c.db.prepare(
    `SELECT ap.*, s.first_name, s.last_name, y.name AS year_name FROM applications ap
       JOIN students s ON s.id = ap.student_id JOIN school_years y ON y.id = ap.school_year_id
      WHERE ap.family_id = ? ORDER BY ap.created_at DESC`).bind(a.familyId).all()).results;
  return json(rows.map((r) => applicationJson(r, { studentName: studentName(r), schoolYearName: r.year_name })));
}

export async function createApplication(c) {
  const a = parent(c);
  const b = await readJson(c.request);
  const student = await ownedStudent(c, v.str(b.studentId, 'studentId', { max: 64 }));
  const year = await currentYear(c.db, b.schoolYearId ? v.str(b.schoolYearId, 'schoolYearId', { max: 20 }) : null);
  if (!year?.applications_open) throw fail(409, 'APPLICATIONS_CLOSED', 'Applications for this school year are not open.');
  const f = appFields(b);
  if (f.entry_grade < year.min_grade || f.entry_grade > year.max_grade) throw fail(400, 'VALIDATION', `This school year accepts grades ${year.min_grade} to ${year.max_grade}.`, { field: 'entryGrade' });
  const id = uuid();
  try {
    await c.db.prepare(`INSERT INTO applications(id,student_id,family_id,school_year_id,entry_grade,program,education_provider,funding,academic_goals,athletic_goals,notes,status,created_at,updated_at)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?,'draft',?,?)`)
      .bind(id, student.id, a.familyId, year.id, f.entry_grade, f.program, f.education_provider, f.funding, f.academic_goals, f.athletic_goals, f.notes, iso(c.now), iso(c.now)).run();
  } catch (e) {
    if (String(e?.message).includes('UNIQUE')) throw fail(409, 'ALREADY_APPLIED', `${student.first_name} already has an application for ${year.name}.`);
    throw e;
  }
  return json(applicationJson(await c.db.prepare('SELECT * FROM applications WHERE id = ?').bind(id).first()), 201);
}

export async function updateApplication(c) {
  const app = await ownedApplication(c, c.params.id);
  if (!parentCanEdit(app.status)) throw fail(409, 'NOT_EDITABLE', 'A submitted application can no longer be changed. Contact the admissions office if something is wrong.');
  const f = appFields(await readJson(c.request), true);
  if (f.entry_grade !== undefined) {
    const year = await currentYear(c.db, app.school_year_id);
    if (f.entry_grade < year.min_grade || f.entry_grade > year.max_grade) throw fail(400, 'VALIDATION', `This school year accepts grades ${year.min_grade} to ${year.max_grade}.`, { field: 'entryGrade' });
  }
  const cols = Object.keys(f);
  if (cols.length) await c.db.prepare(`UPDATE applications SET ${cols.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).bind(...cols.map((k) => f[k]), iso(c.now), app.id).run();
  return json(applicationJson(await c.db.prepare('SELECT * FROM applications WHERE id = ?').bind(app.id).first()));
}

export async function submitApplication(c) {
  const app = await ownedApplication(c, c.params.id);
  const err = checkTransition('parent', app.status, 'submitted');
  if (err) throw fail(409, 'BAD_TRANSITION', 'This application has already been submitted.');
  const student = await c.db.prepare('SELECT * FROM students WHERE id = ?').bind(app.student_id).first();
  const year = await currentYear(c.db, app.school_year_id);
  const missing = missingForSubmit(app, student, year);
  if (missing.length) throw fail(400, 'INCOMPLETE', 'Some answers are missing before you can submit.', { missing });
  const r = await c.db.prepare("UPDATE applications SET status = 'submitted', submitted_at = ?, updated_at = ? WHERE id = ? AND status = 'draft'").bind(iso(c.now), iso(c.now), app.id).run();
  if (r.meta.changes !== 1) throw fail(409, 'BAD_TRANSITION', 'This application has already been submitted.');
  await c.db.batch([
    // An interest list entry from the same email moves to "applied".
    c.db.prepare("UPDATE inquiries SET stage = 'applied', family_id = ?, updated_at = ? WHERE email = ? AND stage <> 'lost'").bind(app.family_id, iso(c.now), c.auth.email),
    auditStmt(c, 'submitted', 'application', app.id),
  ]);
  return json(applicationJson(await c.db.prepare('SELECT * FROM applications WHERE id = ?').bind(app.id).first()));
}

export async function withdrawApplication(c) {
  const app = await ownedApplication(c, c.params.id);
  const err = checkTransition('parent', app.status, 'withdrawn');
  if (err) throw fail(409, 'BAD_TRANSITION', app.status === 'enrolled' ? 'Your student is enrolled. Contact the office to withdraw.' : 'This application cannot be withdrawn.');
  await c.db.batch([
    c.db.prepare("UPDATE applications SET status = 'withdrawn', updated_at = ? WHERE id = ?").bind(iso(c.now), app.id),
    auditStmt(c, 'withdrawn', 'application', app.id, 'by family'),
  ]);
  return json(applicationJson(await c.db.prepare('SELECT * FROM applications WHERE id = ?').bind(app.id).first()));
}

/** The family accepts an offered place: creates the enrollment at the school year's tuition. */
export async function confirmEnrollment(c) {
  const app = await ownedApplication(c, c.params.id);
  const err = checkTransition('parent', app.status, 'enrolled');
  if (err) throw fail(409, 'BAD_TRANSITION', 'Only an accepted application can be confirmed.');
  const family = await c.db.prepare('SELECT * FROM families WHERE id = ?').bind(app.family_id).first();
  const missing = missingForEnroll(family);
  if (missing.length) throw fail(400, 'INCOMPLETE', 'Please sign the waiver and add an emergency contact first.', { missing });
  const enrollment = await createEnrollment(c, app, 'confirmed by family');
  return json(enrollment, 201);
}

/** Shared by the family confirmation and the admin "enroll now" action. */
export async function createEnrollment(c, app, note, { team = null } = {}) {
  const year = await currentYear(c.db, app.school_year_id);
  const id = uuid();
  try {
    // Both statements only act while the application is still 'accepted', inside one transaction:
    // two clicks (or a family and an admin at once) produce one enrollment.
    const r = await c.db.batch([
      c.db.prepare(`INSERT INTO enrollments(id,application_id,student_id,family_id,school_year_id,grade,program,team,tuition_cents,status,created_at)
                    SELECT ?, id, student_id, family_id, school_year_id, entry_grade, program, ?, ?, 'active', ? FROM applications WHERE id = ? AND status = 'accepted'`)
        .bind(id, team, year.tuition_cents ?? 0, iso(c.now), app.id),
      c.db.prepare("UPDATE applications SET status = 'enrolled', updated_at = ? WHERE id = ? AND status = 'accepted'").bind(iso(c.now), app.id),
    ]);
    if (r[0].meta.changes !== 1) throw fail(409, 'BAD_TRANSITION', 'This application is no longer waiting for confirmation.');
    await auditStmt(c, 'enrolled', 'application', app.id, note).run();
  } catch (e) {
    if (String(e?.message).includes('UNIQUE')) throw fail(409, 'ALREADY_ENROLLED', 'This student is already enrolled for this school year.');
    throw e;
  }
  return enrollmentJson(await c.db.prepare('SELECT * FROM enrollments WHERE id = ?').bind(id).first());
}

export const enrollmentJson = (e, extra = {}) => ({
  id: e.id, applicationId: e.application_id, studentId: e.student_id, schoolYearId: e.school_year_id, grade: e.grade,
  program: e.program, team: e.team, status: e.status, createdAt: e.created_at, ...extra,
});

/** The family's enrolled students with their own balance, attendance and latest academic check. */
export async function listEnrollments(c) {
  const a = parent(c);
  const rows = (await c.db.prepare(
    `SELECT e.*, s.first_name, s.last_name, y.name AS year_name FROM enrollments e
       JOIN students s ON s.id = e.student_id JOIN school_years y ON y.id = e.school_year_id
      WHERE e.family_id = ? ORDER BY y.starts_on DESC, s.first_name`).bind(a.familyId).all()).results;
  const out = [];
  for (const e of rows) {
    const pays = (await c.db.prepare("SELECT amount_cents, kind, method, paid_on, status FROM payments WHERE enrollment_id = ? AND status <> 'rejected' ORDER BY paid_on").bind(e.id).all()).results;
    const inst = (await c.db.prepare('SELECT * FROM installments WHERE enrollment_id = ? ORDER BY due_on, seq').bind(e.id).all()).results;
    const att = (await c.db.prepare('SELECT status FROM attendance WHERE enrollment_id = ? AND day >= ?').bind(e.id, addDaysIso(c.now, -30)).all()).results;
    const check = await c.db.prepare('SELECT week_of, status, note FROM academic_checks WHERE enrollment_id = ? ORDER BY week_of DESC LIMIT 1').bind(e.id).first();
    out.push(enrollmentJson(e, {
      studentName: studentName(e), schoolYearName: e.year_name,
      balance: balance(e.tuition_cents, pays),
      payments: pays.map((p) => ({ amountCents: p.amount_cents, kind: p.kind, method: p.method, paidOn: p.paid_on, status: p.status })),
      plan: planStatus(inst, pays, today(c.now)).map(({ id, ...i }) => i),
      attendance30d: attendanceRate(att),
      latestCheck: check ? { weekOf: check.week_of, status: check.status, note: check.note } : null,
    }));
  }
  return json(out);
}
const addDaysIso = (now, n) => today(new Date(+now + n * 864e5));

/** Day by day attendance for one of the family's enrolled students. */
export async function enrollmentAttendance(c) {
  const a = parent(c);
  const e = await c.db.prepare('SELECT * FROM enrollments WHERE id = ? AND family_id = ?').bind(c.params.id, a.familyId).first();
  if (!e) throw fail(404, 'NOT_FOUND', 'Enrollment not found.');
  const rows = (await c.db.prepare('SELECT day, block, status FROM attendance WHERE enrollment_id = ? ORDER BY day DESC, block LIMIT 300').bind(e.id).all()).results;
  const checks = (await c.db.prepare('SELECT week_of, status, note FROM academic_checks WHERE enrollment_id = ? ORDER BY week_of DESC LIMIT 20').bind(e.id).all()).results;
  return json({ attendance: rows, academicChecks: checks.map((k) => ({ weekOf: k.week_of, status: k.status, note: k.note })) });
}

export async function listAnnouncements(c) {
  const a = requireRole(c.auth, 'parent', 'staff', 'admin');
  let audiences = ['everyone'];
  if (a.role === 'admin') audiences = ['everyone', 'families', 'enrolled', 'staff'];
  else if (a.role === 'staff') audiences = ['everyone', 'staff'];
  else {
    audiences = ['everyone', 'families'];
    const enrolled = await c.db.prepare("SELECT 1 AS x FROM enrollments WHERE family_id = ? AND status = 'active'").bind(a.familyId).first();
    if (enrolled) audiences.push('enrolled');
  }
  const rows = (await c.db.prepare(`SELECT * FROM announcements WHERE audience IN (${audiences.map(() => '?').join(',')}) AND published_at <= ? ORDER BY published_at DESC LIMIT 30`)
    .bind(...audiences, iso(c.now)).all()).results;
  return json(rows.map((r) => ({ id: r.id, title: r.title, body: r.body, audience: r.audience, publishedAt: r.published_at })));
}

export async function openYear(c) {
  requireRole(c.auth, 'parent', 'staff', 'admin');
  return json(yearJson(await currentYear(c.db), { withMoney: false }));
}
