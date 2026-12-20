// Public endpoints: no sign-in needed.
import { json } from './http.js';
import { cleanAttribution } from './attribution.js';
import { parseGrade, parseProgram, parseProvider } from './rules.js';
import { iso, uuid, yearJson } from './util.js';

export async function listSchoolYears(c) {
  const rows = (await c.db.prepare('SELECT * FROM school_years ORDER BY starts_on').all()).results;
  return json(rows.map((y) => yearJson(y, { withMoney: false })));
}

export async function listCalendar(c) {
  const rows = (await c.db.prepare('SELECT * FROM calendar_events ORDER BY start_date').all()).results;
  return json(rows.map((e) => ({ id: e.id, type: e.type, startDate: e.start_date, endDate: e.end_date, name: e.name })));
}

// ---------------- interest list (website forms) ----------------
// Three forms post here today with different field names:
//   home page (firstName, lastName, parentName, parentEmail, parentPhone, grade, program, eduProvider, currentSchool, height, position, currentTeam, filmLink, notes)
//   admissions page (parentName, parentEmail, firstName, grade, notes)
//   the Prep page on the Hoops site (parentName, email, phone, studentName, age, currentGrade, entryGrade, gender, sports, otherSport, notes, consent)
// Answers { ok, receipt } where receipt echoes the Idempotency-Key header, and { ok:false, error } with a readable message.

const plain = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const bad = (status, error) => plain(status, { ok: false, error });
const MAX_PER_WINDOW = 10;
const WINDOW_MIN = 15;

// The Prep page on the Hoops site may post here from its own domain.
const allowedOrigins = (env) => (env.INQUIRY_ORIGINS ?? 'https://leveluphoopsacademy.com,https://www.leveluphoopsacademy.com').split(',').map((x) => x.trim()).filter(Boolean);
function withCors(response, request, env) {
  const origin = request.headers.get('origin');
  if (!origin || !allowedOrigins(env).includes(origin)) return response;
  const headers = new Headers(response.headers);
  headers.set('access-control-allow-origin', origin);
  headers.set('access-control-allow-methods', 'POST');
  headers.set('access-control-allow-headers', 'content-type, idempotency-key');
  headers.set('access-control-max-age', '86400');
  headers.set('vary', 'origin');
  return new Response(response.body, { status: response.status, headers });
}

export async function inquiry(request, env, now) {
  if (request.method === 'OPTIONS') return withCors(new Response(null, { status: 204 }), request, env);
  return withCors(await saveInquiry(request, env, now), request, env);
}

async function saveInquiry(request, env, now) {
  if (request.method !== 'POST') return bad(405, 'Method not allowed.');
  if (!env.DB) return bad(503, 'Our interest list is not open yet. Please email amy@levelupprep.org.');
  const db = env.DB;
  const text = await request.text();
  if (text.length > 16 * 1024) return bad(413, 'That is too much text. Please shorten your notes.');
  let f;
  try {
    f = JSON.parse(text || '{}');
    if (!f || typeof f !== 'object' || Array.isArray(f)) throw new Error('not an object');
  } catch {
    return bad(400, 'We could not read the form. Please try again.');
  }
  const receiptHeader = request.headers.get('idempotency-key');
  const receipt = receiptHeader && /^[\w-]{8,64}$/.test(receiptHeader) ? receiptHeader : uuid();

  // Bots fill hidden fields; answer as if it worked.
  if (f._honey || f._gotcha || f.website) return plain(201, { ok: true, receipt });

  const s = (k, max = 200) => (typeof f[k] === 'string' && f[k].trim() ? f[k].trim().slice(0, max) : null);
  const email = (s('parentEmail', 254) ?? s('email', 254))?.toLowerCase() ?? null;
  const phone = s('parentPhone', 30) ?? s('phone', 30);
  const parentName = s('parentName', 120);
  if (!parentName) return bad(400, 'Please enter the parent or guardian name.');
  if (!email && !phone) return bad(400, 'Please enter an email or phone number so we can reach you.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return bad(400, 'Please enter a valid email address.');

  // Already saved with this receipt: same answer, no second row.
  const existing = await db.prepare('SELECT id FROM inquiries WHERE receipt = ?').bind(receipt).first();
  if (existing) return plain(201, { ok: true, receipt });

  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const since = iso(+now - WINDOW_MIN * 60000);
  const n = await db.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND at > ?').bind(`q:${ip}`, since).first();
  if (n.n >= MAX_PER_WINDOW) return bad(429, 'Too many submissions. Please try again in 15 minutes.');

  const studentName = s('studentName', 120) ?? ([s('firstName', 60), s('lastName', 60)].filter(Boolean).join(' ') || null);
  const age = Number.isInteger(f.age) && f.age > 0 && f.age < 25 ? f.age : null;
  const currentGrade = s('currentGrade', 40);
  const entryGrade = s('entryGrade', 40) ?? s('grade', 40);
  const sports = Array.isArray(f.sports) ? f.sports.filter((x) => typeof x === 'string').map((x) => x.slice(0, 40)).slice(0, 10) : null;
  const details = Object.fromEntries(Object.entries({
    currentSchool: s('currentSchool'), height: s('height', 20), position: s('position', 60), currentTeam: s('currentTeam'),
    filmLink: s('filmLink', 500), gender: s('gender', 30), genderDetail: s('genderDetail', 60), sports, otherSport: s('otherSport', 60),
    consent: f.consent === true ? true : undefined,
  }).filter(([, val]) => val !== null && val !== undefined && !(Array.isArray(val) && val.length === 0)));
  const program = parseProgram(s('program')) ?? (s('gender', 30) === 'girl' ? 'girls_basketball' : null);
  const provider = parseProvider(s('eduProvider'));
  const family = email ? await db.prepare('SELECT f.id FROM families f JOIN users u ON u.id = f.user_id WHERE u.email = ?').bind(email).first() : null;

  const id = uuid();
  try {
    await db.batch([
      db.prepare(`INSERT INTO inquiries(id,receipt,parent_name,email,phone,student_name,student_age,current_grade,entry_grade,program,education_provider,details,notes,source,stage,family_id,attribution,created_at,updated_at)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(id, receipt, parentName, email, phone, studentName, age, currentGrade, entryGrade, program, provider,
          Object.keys(details).length ? JSON.stringify(details) : null, s('notes', 4000), 'website', 'new', family?.id ?? null, cleanAttribution(f.attribution), iso(now), iso(now)),
      db.prepare('INSERT INTO login_attempts(key,at) VALUES (?,?)').bind(`q:${ip}`, iso(now)),
    ]);
  } catch (e) {
    // Two identical requests at the same time: the unique receipt keeps one.
    if (String(e?.message).includes('UNIQUE')) return plain(201, { ok: true, receipt });
    throw e;
  }

  if (env.RESEND_API_KEY) {
    const grade = parseGrade(entryGrade);
    const lines = [
      ['Parent', parentName], ['Email', email], ['Phone', phone], ['Student', studentName], ['Age', age],
      ['Grade', entryGrade ?? currentGrade], ['Program', program], ['Education provider', provider], ['Notes', s('notes', 4000)],
    ].filter(([, val]) => val !== null && val !== undefined);
    const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.MAIL_FROM || 'Level Up Prep <noreply@levelupprep.org>',
        to: [env.INQUIRY_EMAIL || 'amy@levelupprep.org'],
        reply_to: email ?? undefined,
        subject: `New Prep interest: ${studentName ?? parentName}${grade ? `, grade ${grade}` : ''}`,
        html: `<table>${lines.map(([k, val]) => `<tr><td><b>${esc(k)}</b></td><td>${esc(val)}</td></tr>`).join('')}</table><p>Saved in the members area under Interest list.</p>`,
      }),
    }).catch(() => {});
  }
  return plain(201, { ok: true, receipt });
}
