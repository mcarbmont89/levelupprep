import { fail, v } from './http.js';
import { pacificDate } from './rules.js';

export const iso = (d) => new Date(d).toISOString();
export const today = (now) => pacificDate(now);
export const uuid = () => crypto.randomUUID();

/** Append-only audit row, as a prepared statement to put in the same batch as the change. */
export const auditStmt = (c, action, entity, entityId, note = null) =>
  c.db.prepare('INSERT INTO audit_log(id,action,entity,entity_id,actor_email,note,created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(uuid(), action, entity, entityId, c.auth?.email ?? null, note, iso(c.now));

/** ?from=YYYY-MM-DD&to=YYYY-MM-DD with defaults and a maximum span. */
export function dateRange(c, { defaultFrom, defaultTo, maxDays = 400 }) {
  const q = c.url.searchParams;
  const from = q.get('from') ? v.date(q.get('from'), 'from') : defaultFrom;
  const to = q.get('to') ? v.date(q.get('to'), 'to') : defaultTo;
  if (to < from) throw fail(400, 'VALIDATION', '"to" must be on or after "from".');
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > maxDays) throw fail(400, 'VALIDATION', `Choose at most ${maxDays} days.`);
  return { from, to };
}

export function csv(rows, columns, filename) {
  const cell = (x) => {
    const s = x === null || x === undefined ? '' : String(x);
    // Formula injection guard for spreadsheets.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const body = [columns.map(([, label]) => cell(label)).join(','), ...rows.map((r) => columns.map(([k]) => cell(r[k])).join(','))].join('\n');
  return new Response(body, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${filename}"`, 'cache-control': 'no-store' } });
}

export const studentName = (s) => `${s.first_name} ${s.last_name}`.trim();

export async function currentYear(db, id) {
  if (id) {
    const y = await db.prepare('SELECT * FROM school_years WHERE id = ?').bind(id).first();
    if (!y) throw fail(404, 'NOT_FOUND', 'School year not found.');
    return y;
  }
  return (await db.prepare('SELECT * FROM school_years WHERE applications_open = 1 ORDER BY starts_on LIMIT 1').first())
    ?? (await db.prepare('SELECT * FROM school_years ORDER BY starts_on DESC LIMIT 1').first());
}

export const yearJson = (y, { withMoney = true } = {}) => y && ({
  id: y.id, name: y.name, startsOn: y.starts_on, endsOn: y.ends_on, applicationsOpen: !!y.applications_open,
  minGrade: y.min_grade, maxGrade: y.max_grade,
  ...(withMoney ? { tuitionCents: y.tuition_cents, depositCents: y.deposit_cents } : {}),
});
