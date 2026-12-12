// Teachers, coaches and study hall: the roster of enrolled students, daily attendance and weekly academic checks.
// Staff see names, grade, program and team. Never money, applications or family contact details.
import { fail, json, readJson, v } from './http.js';
import { requireRole } from './auth.js';
import { ATTENDANCE, BLOCKS, CHECKS, attendanceRate, mondayOf } from './rules.js';
import { auditStmt, csv, currentYear, iso, studentName, today, uuid } from './util.js';

const staff = (c) => requireRole(c.auth, 'staff', 'admin');

async function rosterRows(c, yearId, { grade, program, team } = {}) {
  const where = ["e.school_year_id = ?", "e.status = 'active'"];
  const args = [yearId];
  if (grade) { where.push('e.grade = ?'); args.push(grade); }
  if (program) { where.push('e.program = ?'); args.push(program); }
  if (team) { where.push('e.team = ?'); args.push(team); }
  return (await c.db.prepare(
    `SELECT e.id, e.grade, e.program, e.team, s.first_name, s.last_name FROM enrollments e JOIN students s ON s.id = e.student_id
      WHERE ${where.join(' AND ')} ORDER BY e.grade, s.last_name, s.first_name`).bind(...args).all()).results;
}
function rosterFilters(c) {
  const q = c.url.searchParams;
  return {
    grade: q.get('grade') ? v.int(Number(q.get('grade')), 'grade', { min: 5, max: 12 }) : null,
    program: q.get('program') ? v.oneOf(q.get('program'), 'program', ['boys_basketball', 'girls_basketball']) : null,
    team: q.get('team') ? v.str(q.get('team'), 'team', { max: 60 }) : null,
  };
}

export async function roster(c) {
  staff(c);
  const year = await currentYear(c.db, c.url.searchParams.get('schoolYearId'));
  const rows = await rosterRows(c, year.id, rosterFilters(c));
  const list = rows.map((r) => ({ enrollmentId: r.id, name: `${r.first_name} ${r.last_name}`, grade: r.grade, program: r.program, team: r.team }));
  if (c.url.searchParams.get('format') === 'csv') {
    return csv(list, [['name', 'Student'], ['grade', 'Grade'], ['program', 'Program'], ['team', 'Team']], `prep-roster-${year.id}.csv`);
  }
  return json({ schoolYear: { id: year.id, name: year.name }, students: list });
}

/** One day: every enrolled student with their marks for each block. */
export async function getAttendance(c) {
  staff(c);
  const day = c.url.searchParams.get('day') ? v.date(c.url.searchParams.get('day'), 'day') : today(c.now);
  const year = await currentYear(c.db, c.url.searchParams.get('schoolYearId'));
  const rows = await rosterRows(c, year.id, rosterFilters(c));
  const marks = (await c.db.prepare(
    `SELECT a.enrollment_id, a.block, a.status FROM attendance a JOIN enrollments e ON e.id = a.enrollment_id
      WHERE a.day = ? AND e.school_year_id = ?`).bind(day, year.id).all()).results;
  const byId = new Map();
  for (const m of marks) {
    if (!byId.has(m.enrollment_id)) byId.set(m.enrollment_id, {});
    byId.get(m.enrollment_id)[m.block] = m.status;
  }
  const closed = await c.db.prepare("SELECT name FROM calendar_events WHERE type = 'closed' AND start_date <= ? AND end_date >= ?").bind(day, day).first();
  return json({
    day, closed: closed?.name ?? null, blocks: BLOCKS,
    students: rows.map((r) => ({ enrollmentId: r.id, name: studentName(r), grade: r.grade, team: r.team, marks: byId.get(r.id) ?? {} })),
  });
}

/** Save marks for one day and block. Body: { day, block, marks: [{ enrollmentId, status }] }. Re-saving overwrites. */
export async function putAttendance(c) {
  const a = staff(c);
  const b = await readJson(c.request);
  const day = v.date(b.day, 'day');
  const block = v.oneOf(b.block, 'block', BLOCKS);
  if (day > today(c.now)) throw fail(400, 'FUTURE_DAY', 'Attendance can only be taken for today or earlier.');
  if (!Array.isArray(b.marks) || b.marks.length === 0 || b.marks.length > 300) throw fail(400, 'VALIDATION', 'marks must list 1 to 300 students.', { field: 'marks' });
  const ids = b.marks.map((m) => v.str(m?.enrollmentId, 'enrollmentId', { max: 64 }));
  const valid = new Set((await c.db.prepare(`SELECT id FROM enrollments WHERE status = 'active' AND id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results.map((r) => r.id));
  const unknown = ids.filter((id) => !valid.has(id));
  if (unknown.length) throw fail(400, 'UNKNOWN_STUDENT', 'Some students are not enrolled.', { unknown });
  const stmts = b.marks.map((m) => c.db.prepare(
    `INSERT INTO attendance(id,enrollment_id,day,block,status,marked_by,marked_at) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(enrollment_id, day, block) DO UPDATE SET status = excluded.status, marked_by = excluded.marked_by, marked_at = excluded.marked_at`)
    .bind(uuid(), m.enrollmentId, day, block, v.oneOf(m.status, 'status', ATTENDANCE), a.email, iso(c.now)));
  await c.db.batch(stmts);
  return json({ saved: stmts.length });
}

/** Weekly academic accountability. Body: { weekOf (any date in the week), checks: [{ enrollmentId, status, note }] }. */
export async function putAcademicChecks(c) {
  const a = staff(c);
  const b = await readJson(c.request);
  const week = mondayOf(v.date(b.weekOf, 'weekOf'));
  if (!Array.isArray(b.checks) || b.checks.length === 0 || b.checks.length > 300) throw fail(400, 'VALIDATION', 'checks must list 1 to 300 students.', { field: 'checks' });
  const ids = b.checks.map((k) => v.str(k?.enrollmentId, 'enrollmentId', { max: 64 }));
  const valid = new Set((await c.db.prepare(`SELECT id FROM enrollments WHERE status = 'active' AND id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results.map((r) => r.id));
  if (ids.some((id) => !valid.has(id))) throw fail(400, 'UNKNOWN_STUDENT', 'Some students are not enrolled.');
  const stmts = b.checks.map((k) => c.db.prepare(
    `INSERT INTO academic_checks(id,enrollment_id,week_of,status,note,author,created_at) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(enrollment_id, week_of) DO UPDATE SET status = excluded.status, note = excluded.note, author = excluded.author, created_at = excluded.created_at`)
    .bind(uuid(), k.enrollmentId, week, v.oneOf(k.status, 'status', CHECKS), v.optStr(k.note, 'note', { max: 500 }), a.email, iso(c.now)));
  stmts.push(auditStmt(c, 'academic_checks', 'week', week, `${b.checks.length} students`));
  await c.db.batch(stmts);
  return json({ weekOf: week, saved: b.checks.length });
}

export async function getAcademicChecks(c) {
  staff(c);
  const week = mondayOf(c.url.searchParams.get('weekOf') ? v.date(c.url.searchParams.get('weekOf'), 'weekOf') : today(c.now));
  const year = await currentYear(c.db, c.url.searchParams.get('schoolYearId'));
  const rows = await rosterRows(c, year.id, rosterFilters(c));
  const checks = new Map((await c.db.prepare('SELECT enrollment_id, status, note FROM academic_checks WHERE week_of = ?').bind(week).all()).results.map((k) => [k.enrollment_id, k]));
  return json({
    weekOf: week,
    students: rows.map((r) => ({ enrollmentId: r.id, name: studentName(r), grade: r.grade, team: r.team, status: checks.get(r.id)?.status ?? null, note: checks.get(r.id)?.note ?? null })),
  });
}

/** Attendance rate per student over a period, for staff meetings and eligibility. */
export async function attendanceReport(c) {
  staff(c);
  const q = c.url.searchParams;
  const to = q.get('to') ? v.date(q.get('to'), 'to') : today(c.now);
  const from = q.get('from') ? v.date(q.get('from'), 'from') : mondayOf(to);
  const year = await currentYear(c.db, q.get('schoolYearId'));
  const rows = await rosterRows(c, year.id, rosterFilters(c));
  const marks = (await c.db.prepare(
    `SELECT a.enrollment_id, a.status FROM attendance a JOIN enrollments e ON e.id = a.enrollment_id
      WHERE a.day BETWEEN ? AND ? AND e.school_year_id = ?`).bind(from, to, year.id).all()).results;
  const byId = new Map();
  for (const m of marks) (byId.get(m.enrollment_id) ?? byId.set(m.enrollment_id, []).get(m.enrollment_id)).push(m);
  const list = rows.map((r) => {
    const ms = byId.get(r.id) ?? [];
    return { name: studentName(r), grade: r.grade, team: r.team, marked: ms.length, absent: ms.filter((m) => m.status === 'absent').length, late: ms.filter((m) => m.status === 'late').length, rate: attendanceRate(ms) };
  });
  if (q.get('format') === 'csv') return csv(list, [['name', 'Student'], ['grade', 'Grade'], ['team', 'Team'], ['marked', 'Blocks marked'], ['absent', 'Absent'], ['late', 'Late'], ['rate', 'Attendance %']], `prep-attendance-${from}-${to}.csv`);
  return json({ from, to, students: list });
}
