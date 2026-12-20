import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceRate, balance, planStatus, splitPlan, checkTransition, missingForEnroll, missingForSubmit, mondayOf, pacificDate, parseGrade, parseProgram, parseProvider, parentCanEdit } from '../api/rules.js';

test('pacific date and week start', () => {
  assert.equal(pacificDate('2026-12-02T07:30:00Z'), '2026-12-01'); // 11:30 PM Tuesday in Indio
  assert.equal(mondayOf('2026-12-06'), '2026-11-30'); // Sunday belongs to the week that is ending
  assert.equal(mondayOf('2026-12-07'), '2026-12-07');
  assert.equal(mondayOf('2026-12-10'), '2026-12-07');
});

test('families move their own applications only along allowed paths', () => {
  assert.equal(checkTransition('parent', 'draft', 'submitted'), null);
  assert.equal(checkTransition('parent', 'accepted', 'enrolled'), null);
  assert.equal(checkTransition('parent', 'submitted', 'accepted'), 'BAD_TRANSITION');
  assert.equal(checkTransition('parent', 'declined', 'submitted'), 'BAD_TRANSITION');
  assert.equal(checkTransition('parent', 'enrolled', 'withdrawn'), 'BAD_TRANSITION');
  assert.equal(checkTransition('staff', 'submitted', 'accepted'), 'BAD_TRANSITION');
  assert.equal(checkTransition('parent', 'draft', 'draft'), 'NO_CHANGE');
});

test('the office decides; drafts are the family’s', () => {
  assert.equal(checkTransition('admin', 'submitted', 'assessment'), null);
  assert.equal(checkTransition('admin', 'assessment', 'accepted'), null);
  assert.equal(checkTransition('admin', 'waitlisted', 'accepted'), null);
  assert.equal(checkTransition('admin', 'declined', 'submitted'), null);
  assert.equal(checkTransition('admin', 'draft', 'accepted'), 'BAD_TRANSITION');
  assert.equal(checkTransition('admin', 'withdrawn', 'accepted'), 'BAD_TRANSITION');
  assert.ok(parentCanEdit('draft'));
  assert.ok(!parentCanEdit('submitted'));
});

test('what is needed to submit and to enroll', () => {
  const year = { applications_open: 1, min_grade: 5, max_grade: 12 };
  const student = { birth_date: '2014-03-01', current_grade: 6 };
  const app = { entry_grade: 7, academic_goals: 'Honors', athletic_goals: 'Varsity' };
  assert.deepEqual(missingForSubmit(app, student, year), []);
  assert.deepEqual(missingForSubmit({ ...app, athletic_goals: null }, { current_grade: 6 }, { ...year, applications_open: 0 }), ['applications_closed', 'student_birth_date', 'athletic_goals']);
  assert.deepEqual(missingForSubmit({ ...app, entry_grade: 5 }, student, { ...year, min_grade: 6 }), ['entry_grade_out_of_range']);
  assert.deepEqual(missingForEnroll({ waiver_signed: 0, emergency_contact: null }), ['waiver', 'emergency_contact']);
  assert.deepEqual(missingForEnroll({ waiver_signed: 1, emergency_contact: 'Grandma 760' }), []);
});

test('balance counts refunds as negative', () => {
  assert.deepEqual(balance(900000, [{ amount_cents: 50000 }, { amount_cents: 400000 }]), { tuitionCents: 900000, paidCents: 450000, dueCents: 450000, creditCents: 0, pendingCents: 0 });
  assert.deepEqual(balance(100, [{ amount_cents: 300 }, { amount_cents: -100 }]), { tuitionCents: 100, paidCents: 200, dueCents: 0, creditCents: 100, pendingCents: 0 });
});

test('attendance rate ignores excused blocks', () => {
  assert.equal(attendanceRate([]), null);
  assert.equal(attendanceRate([{ status: 'present' }, { status: 'late' }, { status: 'absent' }, { status: 'excused' }]), 67);
  assert.equal(attendanceRate([{ status: 'excused' }]), null);
});

test('website form values are understood', () => {
  assert.equal(parseGrade('6th Grade'), 6);
  assert.equal(parseGrade('4th (entering 5th)'), 4);
  assert.equal(parseGrade('10'), 10);
  assert.equal(parseGrade('Freshman'), 9);
  assert.equal(parseGrade('kinder'), null);
  assert.equal(parseProgram('Girls Basketball'), 'girls_basketball');
  assert.equal(parseProgram(''), null);
  assert.equal(parseProvider('EPIC California Academy'), 'epic');
  assert.equal(parseProvider('Not Sure Yet'), 'undecided');
  assert.equal(parseProvider(''), null);
});

test('balance: a bank transfer waiting for confirmation does not count, a rejected one never does', () => {
  const b = balance(900000, [{ amount_cents: 50000, status: 'received' }, { amount_cents: 200000, status: 'pending' }, { amount_cents: 100000, status: 'rejected' }]);
  assert.deepEqual(b, { tuitionCents: 900000, paidCents: 50000, dueCents: 850000, creditCents: 0, pendingCents: 200000 });
});

test('plan: received money covers installments in date order; overdue only after the due date', () => {
  const inst = [
    { id: 'c', seq: 3, due_on: '2027-02-01', amount_cents: 300000 },
    { id: 'a', seq: 1, due_on: '2026-12-01', amount_cents: 300000 },
    { id: 'b', seq: 2, due_on: '2027-01-01', amount_cents: 300000 },
  ];
  const st = (pays, day) => planStatus(inst, pays, day).map((i) => `${i.id}:${i.status}:${i.coveredCents}`);
  assert.deepEqual(st([], '2026-11-30'), ['a:due:0', 'b:due:0', 'c:due:0']);
  assert.deepEqual(st([], '2026-12-02'), ['a:overdue:0', 'b:due:0', 'c:due:0']);
  assert.deepEqual(st([{ amount_cents: 400000 }], '2026-12-20'), ['a:paid:300000', 'b:partial:100000', 'c:due:0']);
  assert.deepEqual(st([{ amount_cents: 400000 }], '2027-01-02'), ['a:paid:300000', 'b:overdue:100000', 'c:due:0']);
  assert.deepEqual(st([{ amount_cents: 400000, status: 'pending' }], '2026-12-20'), ['a:overdue:0', 'b:due:0', 'c:due:0'], 'pending money does not cover anything yet');
  assert.deepEqual(st([{ amount_cents: 900000 }, { amount_cents: -100000 }], '2027-03-01'), ['a:paid:300000', 'b:paid:300000', 'c:overdue:200000'], 'refunds reduce what covers the plan');
});

test('plan: split into monthly installments, odd cents on the first, month ends kept', () => {
  assert.deepEqual(splitPlan(1000, 3, '2027-01-31'), [{ dueOn: '2027-01-31', amountCents: 334 }, { dueOn: '2027-02-28', amountCents: 333 }, { dueOn: '2027-03-31', amountCents: 333 }]);
  assert.deepEqual(splitPlan(500, 2, '2027-11-15').map((i) => i.dueOn), ['2027-11-15', '2027-12-15']);
  assert.deepEqual(splitPlan(500, 3, '2027-11-15').map((i) => i.dueOn), ['2027-11-15', '2027-12-15', '2028-01-15']);
});
