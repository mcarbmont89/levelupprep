// Money: only the owner (admin with finance access). Nobody else sees tuition, balances or payments of other families.
import { fail, json, readJson, v } from './http.js';
import { requireFinance } from './auth.js';
import { balance } from './rules.js';
import { auditStmt, csv, currentYear, dateRange, iso, studentName, today, uuid } from './util.js';

/** Record money received (or a refund, as a negative amount with kind 'refund'). */
export async function recordPayment(c) {
  requireFinance(c.auth);
  const b = await readJson(c.request);
  const e = await c.db.prepare('SELECT * FROM enrollments WHERE id = ?').bind(c.params.id).first();
  if (!e) throw fail(404, 'NOT_FOUND', 'Enrollment not found.');
  const kind = v.oneOf(b.kind, 'kind', ['deposit', 'tuition', 'fee', 'refund']);
  // Always a positive number of cents; a refund is stored as negative.
  const amount = v.int(b.amountCents, 'amountCents', { min: 1, max: 10_000_000 });
  const signed = kind === 'refund' ? -amount : amount;
  const id = uuid();
  const method = v.oneOf(b.method, 'method', ['cash', 'check', 'card', 'bank_transfer', 'provider_funding', 'assistance']);
  await c.db.batch([
    c.db.prepare('INSERT INTO payments(id,enrollment_id,amount_cents,kind,method,paid_on,reference,note,recorded_by,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(id, e.id, signed, kind, method, b.paidOn ? v.date(b.paidOn, 'paidOn') : today(c.now),
        v.optStr(b.reference, 'reference', { max: 120 }), v.optStr(b.note, 'note', { max: 500 }), c.auth.email, iso(c.now)),
    auditStmt(c, 'payment', 'enrollment', e.id, `${kind} ${signed} ${method}`),
  ]);
  return enrollmentMoney(c, e.id, 201);
}

async function enrollmentMoney(c, id, status = 200) {
  const e = await c.db.prepare('SELECT e.*, s.first_name, s.last_name FROM enrollments e JOIN students s ON s.id = e.student_id WHERE e.id = ?').bind(id).first();
  const pays = (await c.db.prepare('SELECT * FROM payments WHERE enrollment_id = ? ORDER BY paid_on, created_at').bind(id).all()).results;
  return json({
    enrollmentId: e.id, studentName: studentName(e), balance: balance(e.tuition_cents, pays),
    payments: pays.map((p) => ({ id: p.id, amountCents: p.amount_cents, kind: p.kind, method: p.method, paidOn: p.paid_on, reference: p.reference, note: p.note, recordedBy: p.recorded_by })),
  }, status);
}

export async function getEnrollmentMoney(c) {
  requireFinance(c.auth);
  const e = await c.db.prepare('SELECT id FROM enrollments WHERE id = ?').bind(c.params.id).first();
  if (!e) throw fail(404, 'NOT_FOUND', 'Enrollment not found.');
  return enrollmentMoney(c, e.id);
}

/** Owner can adjust one student's tuition (scholarship, sibling discount). */
export async function setEnrollmentTuition(c) {
  requireFinance(c.auth);
  const b = await readJson(c.request);
  const cents = v.int(b.tuitionCents, 'tuitionCents', { max: 10_000_000 });
  const r = await c.db.prepare('UPDATE enrollments SET tuition_cents = ? WHERE id = ?').bind(cents, c.params.id).run();
  if (r.meta.changes !== 1) throw fail(404, 'NOT_FOUND', 'Enrollment not found.');
  await auditStmt(c, 'tuition_set', 'enrollment', c.params.id, `${cents}${b.note ? ` · ${String(b.note).slice(0, 200)}` : ''}`).run();
  return enrollmentMoney(c, c.params.id);
}

/** Every active enrollment of a school year with what is owed. */
export async function balances(c) {
  requireFinance(c.auth);
  const year = await currentYear(c.db, c.url.searchParams.get('schoolYearId'));
  const rows = (await c.db.prepare(
    `SELECT e.id, e.grade, e.tuition_cents, s.first_name, s.last_name, f.parent_name, u.email,
            COALESCE((SELECT SUM(amount_cents) FROM payments p WHERE p.enrollment_id = e.id), 0) AS paid
       FROM enrollments e JOIN students s ON s.id = e.student_id JOIN families f ON f.id = e.family_id JOIN users u ON u.id = f.user_id
      WHERE e.school_year_id = ? AND e.status = 'active' ORDER BY s.last_name`).bind(year.id).all()).results;
  const list = rows.map((r) => ({
    enrollmentId: r.id, studentName: studentName(r), grade: r.grade, parentName: r.parent_name, email: r.email,
    tuitionCents: r.tuition_cents, paidCents: r.paid, dueCents: Math.max(0, r.tuition_cents - r.paid),
  }));
  if (c.url.searchParams.get('format') === 'csv') {
    return csv(list.map((r) => ({ ...r, tuition: (r.tuitionCents / 100).toFixed(2), paid: (r.paidCents / 100).toFixed(2), due: (r.dueCents / 100).toFixed(2) })),
      [['studentName', 'Student'], ['grade', 'Grade'], ['parentName', 'Parent'], ['email', 'Email'], ['tuition', 'Tuition'], ['paid', 'Paid'], ['due', 'Due']], `prep-balances-${year.id}.csv`);
  }
  const sum = (k) => list.reduce((s, r) => s + r[k], 0);
  return json({ schoolYear: { id: year.id, name: year.name }, totals: { tuitionCents: sum('tuitionCents'), paidCents: sum('paidCents'), dueCents: sum('dueCents') }, enrollments: list });
}

/** Money received in a period, by month and by method. */
export async function summary(c) {
  requireFinance(c.auth);
  const t = today(c.now);
  const r = dateRange(c, { defaultFrom: `${t.slice(0, 4)}-01-01`, defaultTo: t, maxDays: 800 });
  const rows = (await c.db.prepare(
    `SELECT p.*, s.first_name, s.last_name FROM payments p JOIN enrollments e ON e.id = p.enrollment_id JOIN students s ON s.id = e.student_id
      WHERE p.paid_on BETWEEN ? AND ? ORDER BY p.paid_on`).bind(r.from, r.to).all()).results;
  if (c.url.searchParams.get('format') === 'csv') {
    return csv(rows.map((p) => ({ ...p, student: studentName(p), amount: (p.amount_cents / 100).toFixed(2) })),
      [['paid_on', 'Date'], ['student', 'Student'], ['kind', 'Kind'], ['method', 'Method'], ['amount', 'Amount'], ['reference', 'Reference'], ['recorded_by', 'Recorded by']], `prep-payments-${r.from}-${r.to}.csv`);
  }
  const byMonth = {};
  const byMethod = {};
  for (const p of rows) {
    const m = p.paid_on.slice(0, 7);
    byMonth[m] = (byMonth[m] ?? 0) + p.amount_cents;
    byMethod[p.method] = (byMethod[p.method] ?? 0) + p.amount_cents;
  }
  return json({ from: r.from, to: r.to, totalCents: rows.reduce((s, p) => s + p.amount_cents, 0), byMonth, byMethod, count: rows.length });
}
