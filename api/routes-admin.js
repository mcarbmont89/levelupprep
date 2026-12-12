// Admissions office and front desk. Money lives in routes-finance.js and needs finance access.
import { fail, json, readJson, v } from './http.js';
import { createInvite, requireRole } from './auth.js';
import { checkTransition } from './rules.js';
import { applicationJson, createEnrollment, enrollmentJson, familyJson, studentJson } from './routes-parent.js';
import { auditStmt, csv, currentYear, iso, studentName, today, uuid, yearJson } from './util.js';

const admin = (c) => requireRole(c.auth, 'admin');

// ---------------- applications ----------------
export async function listApplications(c) {
  admin(c);
  const q = c.url.searchParams;
  const year = await currentYear(c.db, q.get('schoolYearId'));
  const where = ['ap.school_year_id = ?', "ap.status <> 'draft'"];
  const args = [year.id];
  if (q.get('status')) { where.push('ap.status = ?'); args.push(v.oneOf(q.get('status'), 'status', ['submitted', 'assessment', 'accepted', 'waitlisted', 'declined', 'withdrawn', 'enrolled'])); }
  const rows = (await c.db.prepare(
    `SELECT ap.*, s.first_name, s.last_name, s.current_grade, s.gender, f.parent_name, f.phone, u.email
       FROM applications ap JOIN students s ON s.id = ap.student_id JOIN families f ON f.id = ap.family_id JOIN users u ON u.id = f.user_id
      WHERE ${where.join(' AND ')} ORDER BY ap.submitted_at`).bind(...args).all()).results;
  const list = rows.map((r) => applicationJson(r, {
    studentName: studentName(r), currentGrade: r.current_grade, gender: r.gender, parentName: r.parent_name, email: r.email, phone: r.phone, internalNote: r.internal_note,
  }));
  if (q.get('format') === 'csv') {
    return csv(list, [['studentName', 'Student'], ['entryGrade', 'Entry grade'], ['program', 'Program'], ['status', 'Status'], ['educationProvider', 'Education provider'], ['funding', 'Funding'], ['parentName', 'Parent'], ['email', 'Email'], ['phone', 'Phone'], ['submittedAt', 'Submitted']], `prep-applications-${year.id}.csv`);
  }
  const counts = {};
  for (const r of list) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return json({ schoolYear: yearJson(year, { withMoney: false }), counts, applications: list });
}

export async function applicationDetail(c) {
  admin(c);
  const ap = await c.db.prepare('SELECT * FROM applications WHERE id = ?').bind(c.params.id).first();
  if (!ap) throw fail(404, 'NOT_FOUND', 'Application not found.');
  const s = await c.db.prepare('SELECT * FROM students WHERE id = ?').bind(ap.student_id).first();
  const f = await c.db.prepare('SELECT f.*, u.email FROM families f JOIN users u ON u.id = f.user_id WHERE f.id = ?').bind(ap.family_id).first();
  const history = (await c.db.prepare("SELECT action, actor_email, note, created_at FROM audit_log WHERE entity = 'application' AND entity_id = ? ORDER BY created_at").bind(ap.id).all()).results;
  return json({
    application: applicationJson(ap, { internalNote: ap.internal_note }),
    student: studentJson(s),
    family: { ...familyJson(f), email: f.email },
    history: history.map((h) => ({ action: h.action, by: h.actor_email, note: h.note, at: h.created_at })),
  });
}

/**
 * Move an application: { status, decisionNote?, internalNote?, assessmentAt? }.
 * status 'enrolled' enrolls the student now (in-person confirmation), skipping the family's online confirmation.
 */
export async function decideApplication(c) {
  admin(c);
  const b = await readJson(c.request);
  const ap = await c.db.prepare('SELECT * FROM applications WHERE id = ?').bind(c.params.id).first();
  if (!ap) throw fail(404, 'NOT_FOUND', 'Application not found.');
  const notes = {
    decision_note: b.decisionNote === undefined ? ap.decision_note : v.optStr(b.decisionNote, 'decisionNote', { max: 1000 }),
    internal_note: b.internalNote === undefined ? ap.internal_note : v.optStr(b.internalNote, 'internalNote', { max: 2000 }),
  };
  if (b.status === undefined || b.status === ap.status) {
    // Notes only.
    await c.db.prepare('UPDATE applications SET decision_note = ?, internal_note = ?, updated_at = ? WHERE id = ?').bind(notes.decision_note, notes.internal_note, iso(c.now), ap.id).run();
  } else {
    const to = v.oneOf(b.status, 'status', ['submitted', 'assessment', 'accepted', 'waitlisted', 'declined', 'withdrawn', 'enrolled']);
    const err = checkTransition('admin', ap.status, to);
    if (err) throw fail(409, err, `An application that is ${ap.status} cannot be moved to ${to}.`);
    if (to === 'enrolled') {
      await c.db.prepare('UPDATE applications SET decision_note = ?, internal_note = ? WHERE id = ?').bind(notes.decision_note, notes.internal_note, ap.id).run();
      const team = b.team ? v.str(b.team, 'team', { max: 60 }) : null;
      return json(await createEnrollment(c, ap, 'enrolled by the office', { team }), 201);
    }
    let assessmentAt = ap.assessment_at;
    if (to === 'assessment') {
      const when = v.str(b.assessmentAt, 'assessmentAt', { max: 30 });
      if (Number.isNaN(Date.parse(when))) throw fail(400, 'VALIDATION', 'assessmentAt must be a date and time.', { field: 'assessmentAt' });
      assessmentAt = iso(when);
    }
    const decided = ['accepted', 'waitlisted', 'declined'].includes(to) ? iso(c.now) : ap.decided_at;
    const r = await c.db.prepare('UPDATE applications SET status = ?, assessment_at = ?, decision_note = ?, internal_note = ?, decided_at = ?, updated_at = ? WHERE id = ? AND status = ?')
      .bind(to, assessmentAt, notes.decision_note, notes.internal_note, decided, iso(c.now), ap.id, ap.status).run();
    if (r.meta.changes !== 1) throw fail(409, 'CHANGED', 'Someone else just changed this application. Reload and try again.');
    await c.db.batch([
      auditStmt(c, to, 'application', ap.id, to === 'assessment' ? assessmentAt : null),
      ...(to === 'assessment' ? [c.db.prepare("UPDATE inquiries SET stage = 'assessment', updated_at = ? WHERE family_id = ? AND stage IN ('new','contacted','applied')").bind(iso(c.now), ap.family_id)] : []),
    ]);
  }
  return applicationDetail(c);
}

// ---------------- enrollments ----------------
export async function listEnrollments(c) {
  admin(c);
  const year = await currentYear(c.db, c.url.searchParams.get('schoolYearId'));
  const rows = (await c.db.prepare(
    `SELECT e.*, s.first_name, s.last_name, f.parent_name FROM enrollments e JOIN students s ON s.id = e.student_id JOIN families f ON f.id = e.family_id
      WHERE e.school_year_id = ? ORDER BY e.status, e.grade, s.last_name`).bind(year.id).all()).results;
  return json(rows.map((e) => enrollmentJson(e, { studentName: studentName(e), parentName: e.parent_name })));
}

/** { team?, status: 'withdrawn'? } */
export async function updateEnrollment(c) {
  admin(c);
  const b = await readJson(c.request);
  const e = await c.db.prepare('SELECT * FROM enrollments WHERE id = ?').bind(c.params.id).first();
  if (!e) throw fail(404, 'NOT_FOUND', 'Enrollment not found.');
  const stmts = [];
  if (b.team !== undefined) stmts.push(c.db.prepare('UPDATE enrollments SET team = ? WHERE id = ?').bind(v.optStr(b.team, 'team', { max: 60 }), e.id));
  if (b.status !== undefined) {
    v.oneOf(b.status, 'status', ['withdrawn']);
    if (e.status !== 'active') throw fail(409, 'BAD_TRANSITION', 'This enrollment is already withdrawn.');
    stmts.push(c.db.prepare("UPDATE enrollments SET status = 'withdrawn', withdrawn_on = ? WHERE id = ?").bind(today(c.now), e.id));
    stmts.push(c.db.prepare("UPDATE applications SET status = 'withdrawn', updated_at = ? WHERE id = ?").bind(iso(c.now), e.application_id));
    stmts.push(auditStmt(c, 'withdrawn', 'enrollment', e.id, v.optStr(b.note, 'note', { max: 500 })));
  }
  if (stmts.length) await c.db.batch(stmts);
  return json(enrollmentJson(await c.db.prepare('SELECT * FROM enrollments WHERE id = ?').bind(e.id).first()));
}

// ---------------- families ----------------
export async function listFamilies(c) {
  admin(c);
  const rows = (await c.db.prepare(
    `SELECT f.*, u.email,
        (SELECT COUNT(*) FROM students s WHERE s.family_id = f.id AND s.active = 1) AS students,
        (SELECT COUNT(*) FROM enrollments e WHERE e.family_id = f.id AND e.status = 'active') AS enrolled
       FROM families f JOIN users u ON u.id = f.user_id ORDER BY f.parent_name COLLATE NOCASE`).all()).results;
  return json(rows.map((f) => ({ ...familyJson(f), email: f.email, students: f.students, enrolled: f.enrolled })));
}

export async function familyDetail(c) {
  admin(c);
  const f = await c.db.prepare('SELECT f.*, u.email FROM families f JOIN users u ON u.id = f.user_id WHERE f.id = ?').bind(c.params.id).first();
  if (!f) throw fail(404, 'NOT_FOUND', 'Family not found.');
  const students = (await c.db.prepare('SELECT * FROM students WHERE family_id = ? AND active = 1 ORDER BY first_name').bind(f.id).all()).results;
  const apps = (await c.db.prepare('SELECT ap.*, s.first_name, s.last_name FROM applications ap JOIN students s ON s.id = ap.student_id WHERE ap.family_id = ? ORDER BY ap.created_at DESC').bind(f.id).all()).results;
  const enr = (await c.db.prepare('SELECT e.*, s.first_name, s.last_name FROM enrollments e JOIN students s ON s.id = e.student_id WHERE e.family_id = ? ORDER BY e.created_at DESC').bind(f.id).all()).results;
  return json({
    family: { ...familyJson(f), email: f.email },
    students: students.map(studentJson),
    applications: apps.map((a) => applicationJson(a, { studentName: studentName(a), internalNote: a.internal_note })),
    enrollments: enr.map((e) => enrollmentJson(e, { studentName: studentName(e) })),
  });
}

// ---------------- staff ----------------
export async function listStaff(c) {
  admin(c);
  const rows = (await c.db.prepare('SELECT * FROM staff ORDER BY name COLLATE NOCASE').all()).results;
  return json(rows.map((s) => ({ id: s.id, name: s.name, email: s.email, title: s.title, active: !!s.active, hasLogin: !!s.user_id })));
}
export async function createStaff(c) {
  admin(c);
  const b = await readJson(c.request);
  const name = v.str(b.name, 'name', { max: 120 });
  const email = v.email(b.email);
  const title = v.optStr(b.title, 'title', { max: 80 });
  if (await c.db.prepare('SELECT 1 AS x FROM staff WHERE email = ?').bind(email).first()) throw fail(409, 'EMAIL_TAKEN', 'A staff member with this email already exists.');
  const id = uuid();
  await c.db.prepare('INSERT INTO staff(id,name,email,title,created_at) VALUES (?,?,?,?,?)').bind(id, name, email, title, iso(c.now)).run();
  const inviteToken = await createInvite(c.db, { email, role: 'staff', staffId: id }, c.now);
  return json({ id, name, email, title, inviteToken, inviteUrl: `${c.url.origin}/members/join/?token=${inviteToken}&email=${encodeURIComponent(email)}` }, 201);
}
export async function updateStaff(c) {
  admin(c);
  const b = await readJson(c.request);
  const s = await c.db.prepare('SELECT * FROM staff WHERE id = ?').bind(c.params.id).first();
  if (!s) throw fail(404, 'NOT_FOUND', 'Staff member not found.');
  const name = b.name === undefined ? s.name : v.str(b.name, 'name', { max: 120 });
  const title = b.title === undefined ? s.title : v.optStr(b.title, 'title', { max: 80 });
  const active = b.active === undefined ? s.active : b.active ? 1 : 0;
  const stmts = [c.db.prepare('UPDATE staff SET name = ?, title = ?, active = ? WHERE id = ?').bind(name, title, active, s.id)];
  // Deactivating signs them out everywhere.
  if (!active && s.user_id) stmts.push(c.db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').bind(s.user_id));
  await c.db.batch(stmts);
  return json({ id: s.id, name, title, active: !!active });
}

// ---------------- school years (dates and opening; tuition is finance-only) ----------------
export async function listSchoolYearsAdmin(c) {
  const a = admin(c);
  const rows = (await c.db.prepare('SELECT * FROM school_years ORDER BY starts_on').all()).results;
  return json(rows.map((y) => yearJson(y, { withMoney: a.finance })));
}
export async function updateSchoolYear(c) {
  const a = admin(c);
  const b = await readJson(c.request);
  const y = await c.db.prepare('SELECT * FROM school_years WHERE id = ?').bind(c.params.id).first();
  if (!y) throw fail(404, 'NOT_FOUND', 'School year not found.');
  if ((b.tuitionCents !== undefined || b.depositCents !== undefined) && !a.finance) throw fail(403, 'FORBIDDEN', 'Only the owner can set tuition.');
  const next = {
    name: b.name === undefined ? y.name : v.str(b.name, 'name', { max: 60 }),
    starts_on: b.startsOn === undefined ? y.starts_on : v.date(b.startsOn, 'startsOn'),
    ends_on: b.endsOn === undefined ? y.ends_on : v.date(b.endsOn, 'endsOn'),
    applications_open: b.applicationsOpen === undefined ? y.applications_open : b.applicationsOpen ? 1 : 0,
    min_grade: b.minGrade === undefined ? y.min_grade : v.int(b.minGrade, 'minGrade', { min: 5, max: 12 }),
    max_grade: b.maxGrade === undefined ? y.max_grade : v.int(b.maxGrade, 'maxGrade', { min: 5, max: 12 }),
    tuition_cents: b.tuitionCents === undefined ? y.tuition_cents : b.tuitionCents === null ? null : v.int(b.tuitionCents, 'tuitionCents', { max: 10_000_000 }),
    deposit_cents: b.depositCents === undefined ? y.deposit_cents : b.depositCents === null ? null : v.int(b.depositCents, 'depositCents', { max: 10_000_000 }),
  };
  if (next.ends_on <= next.starts_on) throw fail(400, 'VALIDATION', 'The school year must end after it starts.');
  if (next.max_grade < next.min_grade) throw fail(400, 'VALIDATION', 'maxGrade must be at least minGrade.');
  await c.db.batch([
    c.db.prepare('UPDATE school_years SET name=?, starts_on=?, ends_on=?, applications_open=?, min_grade=?, max_grade=?, tuition_cents=?, deposit_cents=? WHERE id = ?')
      .bind(next.name, next.starts_on, next.ends_on, next.applications_open, next.min_grade, next.max_grade, next.tuition_cents, next.deposit_cents, y.id),
    auditStmt(c, 'updated', 'school_year', y.id, JSON.stringify(b).slice(0, 500)),
  ]);
  return json(yearJson(await c.db.prepare('SELECT * FROM school_years WHERE id = ?').bind(y.id).first(), { withMoney: a.finance }));
}
export async function createSchoolYear(c) {
  admin(c);
  const b = await readJson(c.request);
  const id = v.str(b.id, 'id', { max: 20 });
  if (!/^\d{4}-\d{2}$/.test(id)) throw fail(400, 'VALIDATION', 'id must look like 2029-30.', { field: 'id' });
  const startsOn = v.date(b.startsOn, 'startsOn');
  const endsOn = v.date(b.endsOn, 'endsOn');
  if (endsOn <= startsOn) throw fail(400, 'VALIDATION', 'The school year must end after it starts.');
  if (await c.db.prepare('SELECT 1 AS x FROM school_years WHERE id = ?').bind(id).first()) throw fail(409, 'EXISTS', 'That school year already exists.');
  await c.db.prepare('INSERT INTO school_years(id,name,starts_on,ends_on,applications_open,min_grade,max_grade,created_at) VALUES (?,?,?,?,0,?,?,?)')
    .bind(id, v.str(b.name ?? `${id} school year`, 'name', { max: 60 }), startsOn, endsOn, v.int(b.minGrade ?? 5, 'minGrade', { min: 5, max: 12 }), v.int(b.maxGrade ?? 12, 'maxGrade', { min: 5, max: 12 }), iso(c.now)).run();
  return json(yearJson(await c.db.prepare('SELECT * FROM school_years WHERE id = ?').bind(id).first()), 201);
}

// ---------------- calendar and announcements ----------------
export async function createCalendarEvent(c) {
  admin(c);
  const b = await readJson(c.request);
  const start = v.date(b.startDate, 'startDate');
  const end = b.endDate ? v.date(b.endDate, 'endDate') : start;
  if (end < start) throw fail(400, 'VALIDATION', 'endDate must be on or after startDate.');
  const id = uuid();
  await c.db.prepare('INSERT INTO calendar_events(id,type,start_date,end_date,name) VALUES (?,?,?,?,?)')
    .bind(id, v.oneOf(b.type, 'type', ['closed', 'event', 'deadline']), start, end, v.str(b.name, 'name', { max: 120 })).run();
  return json({ id }, 201);
}
export async function deleteCalendarEvent(c) {
  admin(c);
  const r = await c.db.prepare('DELETE FROM calendar_events WHERE id = ?').bind(c.params.id).run();
  if (r.meta.changes !== 1) throw fail(404, 'NOT_FOUND', 'Event not found.');
  return json({ deleted: true });
}
export async function createAnnouncement(c) {
  admin(c);
  const b = await readJson(c.request);
  const id = uuid();
  const publishedAt = b.publishAt ? iso(v.str(b.publishAt, 'publishAt', { max: 30 })) : iso(c.now);
  await c.db.prepare('INSERT INTO announcements(id,title,body,audience,published_at,author) VALUES (?,?,?,?,?,?)')
    .bind(id, v.str(b.title, 'title', { max: 120 }), v.str(b.body, 'body', { max: 5000 }), v.oneOf(b.audience ?? 'families', 'audience', ['families', 'enrolled', 'staff', 'everyone']), publishedAt, c.auth.email).run();
  return json({ id }, 201);
}
export async function deleteAnnouncement(c) {
  admin(c);
  const r = await c.db.prepare('DELETE FROM announcements WHERE id = ?').bind(c.params.id).run();
  if (r.meta.changes !== 1) throw fail(404, 'NOT_FOUND', 'Announcement not found.');
  return json({ deleted: true });
}

// ---------------- interest list ----------------
const inquiryJson = (r) => ({
  id: r.id, parentName: r.parent_name, email: r.email, phone: r.phone, studentName: r.student_name, studentAge: r.student_age,
  currentGrade: r.current_grade, entryGrade: r.entry_grade, program: r.program, educationProvider: r.education_provider,
  details: r.details ? JSON.parse(r.details) : {}, notes: r.notes, source: r.source, stage: r.stage, familyId: r.family_id,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
export async function listInquiries(c) {
  admin(c);
  const q = c.url.searchParams;
  const stage = q.get('stage') ? v.oneOf(q.get('stage'), 'stage', ['new', 'contacted', 'assessment', 'applied', 'lost']) : null;
  const rows = (await c.db.prepare(`SELECT * FROM inquiries ${stage ? 'WHERE stage = ?' : ''} ORDER BY created_at DESC LIMIT 1000`).bind(...(stage ? [stage] : [])).all()).results;
  const list = rows.map(inquiryJson);
  if (q.get('format') === 'csv') {
    return csv(list.map((r) => ({ ...r, details: JSON.stringify(r.details) })), [['createdAt', 'Received'], ['stage', 'Stage'], ['parentName', 'Parent'], ['email', 'Email'], ['phone', 'Phone'], ['studentName', 'Student'], ['entryGrade', 'Grade'], ['program', 'Program'], ['educationProvider', 'Education provider'], ['notes', 'Notes'], ['details', 'Other answers']], 'prep-interest-list.csv');
  }
  return json(list);
}
export async function updateInquiry(c) {
  admin(c);
  const b = await readJson(c.request);
  const r = await c.db.prepare('UPDATE inquiries SET stage = ?, updated_at = ? WHERE id = ?')
    .bind(v.oneOf(b.stage, 'stage', ['new', 'contacted', 'assessment', 'applied', 'lost']), iso(c.now), c.params.id).run();
  if (r.meta.changes !== 1) throw fail(404, 'NOT_FOUND', 'Inquiry not found.');
  return json(inquiryJson(await c.db.prepare('SELECT * FROM inquiries WHERE id = ?').bind(c.params.id).first()));
}
