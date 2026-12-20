// Money: only the owner (admin with finance access). Nobody else sees tuition, balances or payments of other families.
import { fail, json, readJson, v } from './http.js';
import { requireFinance } from './auth.js';
import { balance, planStatus } from './rules.js';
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
  // A bank transfer is "pending" until someone with money access sees it in the bank, unless they say so now.
  const status = method === 'bank_transfer' && b.inBank !== true ? 'pending' : 'received';
  const t = iso(c.now);
  await c.db.batch([
    c.db.prepare('INSERT INTO payments(id,enrollment_id,amount_cents,kind,method,paid_on,reference,note,recorded_by,created_at,status,confirmed_by,confirmed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, e.id, signed, kind, method, b.paidOn ? v.date(b.paidOn, 'paidOn') : today(c.now),
        v.optStr(b.reference, 'reference', { max: 120 }), v.optStr(b.note, 'note', { max: 500 }), c.auth.email, t,
        status, status === 'received' && method === 'bank_transfer' ? c.auth.email : null, status === 'received' && method === 'bank_transfer' ? t : null),
    auditStmt(c, 'payment', 'enrollment', e.id, `${kind} ${signed} ${method} ${status}`),
  ]);
  return enrollmentMoney(c, e.id, 201);
}

async function enrollmentMoney(c, id, status = 200) {
  const e = await c.db.prepare('SELECT e.*, s.first_name, s.last_name FROM enrollments e JOIN students s ON s.id = e.student_id WHERE e.id = ?').bind(id).first();
  const pays = (await c.db.prepare('SELECT * FROM payments WHERE enrollment_id = ? ORDER BY paid_on, created_at').bind(id).all()).results;
  const inst = (await c.db.prepare('SELECT * FROM installments WHERE enrollment_id = ? ORDER BY due_on, seq').bind(id).all()).results;
  return json({
    enrollmentId: e.id, studentName: studentName(e), balance: balance(e.tuition_cents, pays),
    plan: planStatus(inst, pays, today(c.now)),
    payments: pays.map(paymentJson),
  }, status);
}

const paymentJson = (p) => ({
  id: p.id, amountCents: p.amount_cents, kind: p.kind, method: p.method, paidOn: p.paid_on, reference: p.reference, note: p.note,
  recordedBy: p.recorded_by, status: p.status ?? 'received', confirmedBy: p.confirmed_by ?? null, confirmedAt: p.confirmed_at ?? null,
});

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
            COALESCE((SELECT SUM(amount_cents) FROM payments p WHERE p.enrollment_id = e.id AND p.status = 'received'), 0) AS paid,
            COALESCE((SELECT SUM(amount_cents) FROM payments p WHERE p.enrollment_id = e.id AND p.status = 'pending'), 0) AS pending
       FROM enrollments e JOIN students s ON s.id = e.student_id JOIN families f ON f.id = e.family_id JOIN users u ON u.id = f.user_id
      WHERE e.school_year_id = ? AND e.status = 'active' ORDER BY s.last_name`).bind(year.id).all()).results;
  const inst = (await c.db.prepare(
    `SELECT i.* FROM installments i JOIN enrollments e ON e.id = i.enrollment_id WHERE e.school_year_id = ? AND e.status = 'active'`).bind(year.id).all()).results;
  const t = today(c.now);
  const list = rows.map((r) => {
    const plan = planStatus(inst.filter((i) => i.enrollment_id === r.id), [{ amount_cents: r.paid }], t);
    const overdue = plan.filter((i) => i.status === 'overdue');
    return {
      enrollmentId: r.id, studentName: studentName(r), grade: r.grade, parentName: r.parent_name, email: r.email,
      tuitionCents: r.tuition_cents, paidCents: r.paid, dueCents: Math.max(0, r.tuition_cents - r.paid), pendingCents: r.pending,
      hasPlan: plan.length > 0, overdueCents: overdue.reduce((s2, i) => s2 + i.amountCents - i.coveredCents, 0), nextDueOn: plan.find((i) => i.status !== 'paid')?.dueOn ?? null,
    };
  });
  if (c.url.searchParams.get('format') === 'csv') {
    return csv(list.map((r) => ({ ...r, tuition: (r.tuitionCents / 100).toFixed(2), paid: (r.paidCents / 100).toFixed(2), due: (r.dueCents / 100).toFixed(2), pending: (r.pendingCents / 100).toFixed(2), overdue: (r.overdueCents / 100).toFixed(2) })),
      [['studentName', 'Student'], ['grade', 'Grade'], ['parentName', 'Parent'], ['email', 'Email'], ['tuition', 'Tuition'], ['paid', 'Paid'], ['due', 'Due'], ['pending', 'Waiting for bank'], ['overdue', 'Overdue']], `prep-balances-${year.id}.csv`);
  }
  const sum = (k) => list.reduce((s, r) => s + r[k], 0);
  return json({ schoolYear: { id: year.id, name: year.name }, totals: { tuitionCents: sum('tuitionCents'), paidCents: sum('paidCents'), dueCents: sum('dueCents'), pendingCents: sum('pendingCents'), overdueCents: sum('overdueCents') }, enrollments: list });
}

/** Money received in a period, by month and by method. */
export async function summary(c) {
  requireFinance(c.auth);
  const t = today(c.now);
  const r = dateRange(c, { defaultFrom: `${t.slice(0, 4)}-01-01`, defaultTo: t, maxDays: 800 });
  const rows = (await c.db.prepare(
    `SELECT p.*, s.first_name, s.last_name FROM payments p JOIN enrollments e ON e.id = p.enrollment_id JOIN students s ON s.id = e.student_id
      WHERE p.paid_on BETWEEN ? AND ? AND p.status = 'received' ORDER BY p.paid_on`).bind(r.from, r.to).all()).results;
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

/** Set (or replace) the payment plan of one enrollment. The installments must add up to its tuition. */
export async function setPlan(c) {
  requireFinance(c.auth);
  const b = await readJson(c.request);
  const e = await c.db.prepare('SELECT * FROM enrollments WHERE id = ?').bind(c.params.id).first();
  if (!e) throw fail(404, 'NOT_FOUND', 'Enrollment not found.');
  if (!Array.isArray(b.installments) || b.installments.length > 24) throw fail(400, 'VALIDATION', 'Send 0 to 24 installments.', { field: 'installments' });
  const rows = b.installments.map((i, k) => ({
    dueOn: v.date(i?.dueOn, `installments[${k}].dueOn`),
    amountCents: v.int(i?.amountCents, `installments[${k}].amountCents`, { min: 1, max: 10_000_000 }),
    label: v.optStr(i?.label, `installments[${k}].label`, { max: 60 }),
  })).sort((x, y) => x.dueOn.localeCompare(y.dueOn));
  const total = rows.reduce((s2, i) => s2 + i.amountCents, 0);
  if (rows.length && total !== e.tuition_cents) {
    throw fail(400, 'PLAN_TOTAL', `The installments add up to $${(total / 100).toFixed(2)} but the tuition is $${(e.tuition_cents / 100).toFixed(2)}.`, { totalCents: total, tuitionCents: e.tuition_cents });
  }
  const t = iso(c.now);
  await c.db.batch([
    c.db.prepare('DELETE FROM installments WHERE enrollment_id = ?').bind(e.id),
    ...rows.map((i, k) => c.db.prepare('INSERT INTO installments(id,enrollment_id,seq,due_on,amount_cents,label,created_at) VALUES (?,?,?,?,?,?,?)')
      .bind(uuid(), e.id, k + 1, i.dueOn, i.amountCents, i.label ?? (k === 0 && rows.length > 1 ? 'First payment' : `Installment ${k + 1}`), t)),
    auditStmt(c, 'plan_set', 'enrollment', e.id, rows.map((i) => `${i.dueOn}:${i.amountCents}`).join(' ') || 'cleared'),
  ]);
  return enrollmentMoney(c, e.id);
}

/** Someone with money access looked at the bank: the transfer arrived (received) or it did not (rejected). */
export async function confirmPayment(c) {
  requireFinance(c.auth);
  const b = await readJson(c.request);
  if (typeof b.received !== 'boolean') throw fail(400, 'VALIDATION', 'received must be true or false.', { field: 'received' });
  const p = await c.db.prepare('SELECT * FROM payments WHERE id = ?').bind(c.params.id).first();
  if (!p) throw fail(404, 'NOT_FOUND', 'Payment not found.');
  if (p.status !== 'pending') throw fail(409, 'ALREADY_DECIDED', `This payment is already ${p.status}.`);
  const status = b.received ? 'received' : 'rejected';
  const note = v.optStr(b.note, 'note', { max: 500 });
  const paidOn = b.received && b.receivedOn ? v.date(b.receivedOn, 'receivedOn') : p.paid_on;
  await c.db.batch([
    c.db.prepare("UPDATE payments SET status = ?, confirmed_by = ?, confirmed_at = ?, paid_on = ?, note = COALESCE(?, note) WHERE id = ? AND status = 'pending'")
      .bind(status, c.auth.email, iso(c.now), paidOn, note, p.id),
    auditStmt(c, b.received ? 'payment_received' : 'payment_rejected', 'enrollment', p.enrollment_id, `${p.id} ${p.amount_cents}`),
  ]);
  return enrollmentMoney(c, p.enrollment_id);
}

/** What needs the owner: transfers waiting for the bank, and installments whose date passed. */
export async function pending(c) {
  requireFinance(c.auth);
  const transfers = (await c.db.prepare(
    `SELECT p.*, s.first_name, s.last_name, f.parent_name FROM payments p JOIN enrollments e ON e.id = p.enrollment_id
       JOIN students s ON s.id = e.student_id JOIN families f ON f.id = e.family_id
      WHERE p.status = 'pending' ORDER BY p.paid_on, p.created_at`).all()).results;
  const active = (await c.db.prepare(
    `SELECT e.id, e.tuition_cents, s.first_name, s.last_name, f.parent_name FROM enrollments e JOIN students s ON s.id = e.student_id JOIN families f ON f.id = e.family_id
      WHERE e.status = 'active' AND EXISTS (SELECT 1 FROM installments i WHERE i.enrollment_id = e.id)`).all()).results;
  const t = today(c.now);
  const overdue = [];
  for (const e of active) {
    const inst = (await c.db.prepare('SELECT * FROM installments WHERE enrollment_id = ?').bind(e.id).all()).results;
    const pays = (await c.db.prepare('SELECT amount_cents, status FROM payments WHERE enrollment_id = ?').bind(e.id).all()).results;
    for (const i of planStatus(inst, pays, t).filter((x) => x.status === 'overdue')) {
      overdue.push({ enrollmentId: e.id, studentName: studentName(e), parentName: e.parent_name, ...i, owedCents: i.amountCents - i.coveredCents,
        waitingForBankCents: pays.filter((p) => p.status === 'pending').reduce((s2, p) => s2 + p.amount_cents, 0) });
    }
  }
  overdue.sort((a, b2) => a.dueOn.localeCompare(b2.dueOn));
  return json({
    transfers: transfers.map((p) => ({ ...paymentJson(p), enrollmentId: p.enrollment_id, studentName: studentName(p), parentName: p.parent_name })),
    overdue,
  });
}
