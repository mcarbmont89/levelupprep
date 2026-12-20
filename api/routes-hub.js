// Read-only feed for the owner's CRM (quailabs/levelup-crm), which runs as another Worker in the same Cloudflare account
// and calls this through a service binding. Same contract as the Hoops Academy feed. It is NOT for browsers:
// no cookie session, a shared secret instead.
//
//   GET /api/v1/hub/snapshot      Authorization: Bearer <HUB_TOKEN>
//
// Off until the HUB_TOKEN secret is set (answers 501). Returns every family with its students, applications,
// enrollments with tuition balance, payments and the interest list. Never returns passwords, internal admissions
// notes, attendance or academic checks: the CRM does not need them.
import { fail, json } from './http.js';
import { readAttribution } from './attribution.js';
import { timingSafeEqual } from './crypto.js';
import { balance, planStatus } from './rules.js';
import { today } from './util.js';

const MAX_ROWS = 20000;

export function requireHubToken(request, env) {
  if (!env.HUB_TOKEN) throw fail(501, 'HUB_OFF', 'The CRM feed is not configured.');
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token || !timingSafeEqual(token, env.HUB_TOKEN)) throw fail(401, 'BAD_HUB_TOKEN', 'Invalid CRM token.');
}

const all = async (db, sql) => {
  const rows = (await db.prepare(`${sql} LIMIT ${MAX_ROWS + 1}`).all()).results;
  if (rows.length > MAX_ROWS) throw fail(507, 'TOO_MANY_ROWS', 'The snapshot is too large; the CRM needs paging for this.');
  return rows;
};

export async function snapshot(c) {
  requireHubToken(c.request, c.env);
  const db = c.db;
  const [families, students, applications, enrollments, payments, inquiries, installments] = await Promise.all([
    all(db, `SELECT f.id, f.parent_name, f.phone, f.waiver_signed, f.attribution, f.created_at, u.email
               FROM families f JOIN users u ON u.id = f.user_id ORDER BY f.created_at`),
    all(db, 'SELECT id, family_id, first_name, last_name, birth_date, current_grade, gender, active, created_at FROM students ORDER BY created_at'),
    all(db, `SELECT id, family_id, student_id, school_year_id, entry_grade, program, education_provider, funding, status, submitted_at, decided_at, created_at, updated_at
               FROM applications ORDER BY created_at`),
    all(db, `SELECT id, family_id, student_id, school_year_id, grade, program, team, tuition_cents, status, withdrawn_on, created_at
               FROM enrollments ORDER BY created_at`),
    all(db, `SELECT p.id, p.enrollment_id, e.family_id, p.amount_cents, p.kind, p.method, p.paid_on, p.status, p.confirmed_at, p.created_at
               FROM payments p JOIN enrollments e ON e.id = p.enrollment_id ORDER BY p.paid_on, p.created_at`),
    all(db, `SELECT id, parent_name, email, phone, student_name, current_grade, entry_grade, program, source, stage, family_id, attribution, created_at, updated_at
               FROM inquiries ORDER BY created_at`),
    all(db, 'SELECT i.*, e.family_id FROM installments i JOIN enrollments e ON e.id = i.enrollment_id ORDER BY i.due_on, i.seq'),
  ]);

  const paysByEnrollment = new Map();
  for (const p of payments) {
    if (!paysByEnrollment.has(p.enrollment_id)) paysByEnrollment.set(p.enrollment_id, []);
    paysByEnrollment.get(p.enrollment_id).push(p);
  }

  return json({
    brand: 'prep',
    generatedAt: c.now.toISOString(),
    families: families.map((f) => ({
      id: f.id, parentName: f.parent_name, email: f.email, phone: f.phone, waiverSigned: f.waiver_signed === 1, attribution: readAttribution(f.attribution), createdAt: f.created_at,
    })),
    students: students.map((s) => ({
      id: s.id, familyId: s.family_id, name: `${s.first_name} ${s.last_name}`.trim(), birthDate: s.birth_date, grade: s.current_grade,
      gender: s.gender, active: s.active === 1, createdAt: s.created_at,
    })),
    applications: applications.map((a) => ({
      id: a.id, familyId: a.family_id, studentId: a.student_id, schoolYearId: a.school_year_id, entryGrade: a.entry_grade, program: a.program,
      educationProvider: a.education_provider, funding: a.funding, status: a.status, submittedAt: a.submitted_at, decidedAt: a.decided_at,
      createdAt: a.created_at, updatedAt: a.updated_at,
    })),
    enrollments: enrollments.map((e) => {
      const b = balance(e.tuition_cents, paysByEnrollment.get(e.id) ?? []);
      return {
        id: e.id, familyId: e.family_id, studentId: e.student_id, schoolYearId: e.school_year_id, grade: e.grade, program: e.program, team: e.team,
        status: e.status, withdrawnOn: e.withdrawn_on, tuitionCents: b.tuitionCents, paidCents: b.paidCents, dueCents: b.dueCents, creditCents: b.creditCents,
        pendingCents: b.pendingCents,
        createdAt: e.created_at,
      };
    }),
    payments: payments.map((p) => ({
      id: p.id, familyId: p.family_id, enrollmentId: p.enrollment_id, amountCents: p.amount_cents, kind: p.kind, method: p.method,
      paidOn: p.paid_on, status: p.status ?? 'received', confirmedAt: p.confirmed_at ?? null, createdAt: p.created_at,
    })),
    // Payment plans, with where each installment stands today (received money covers them in date order).
    installments: enrollments.flatMap((e) => planStatus(installments.filter((i) => i.enrollment_id === e.id), paysByEnrollment.get(e.id) ?? [], today(c.now))
      .map((i) => ({ ...i, enrollmentId: e.id, familyId: e.family_id }))),
    inquiries: inquiries.map((q) => ({
      id: q.id, parentName: q.parent_name, email: q.email, phone: q.phone, studentName: q.student_name, currentGrade: q.current_grade,
      entryGrade: q.entry_grade, program: q.program, source: q.source, stage: q.stage, familyId: q.family_id, attribution: readAttribution(q.attribution), createdAt: q.created_at, updatedAt: q.updated_at,
    })),
  });
}
