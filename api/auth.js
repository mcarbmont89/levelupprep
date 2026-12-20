// Accounts and sessions. Passwords: PBKDF2-SHA256. Sessions: random token in an HttpOnly cookie, stored hashed.
// Roles: parent (self-signup), staff and admin (invite only; the first admin uses env.BOOTSTRAP_TOKEN).
// Same design as the Level Up Hoops Academy members area, with its own cookie and database.
import { fail, json, readJson, v } from './http.js';
import { cleanAttribution } from './attribution.js';
import { hashPassword, randomToken, sha256hex, timingSafeEqual } from './crypto.js';

export const COOKIE = 'prep_session';
const SESSION_DAYS = 30;
const MAX_FAILS = 5;
const WINDOW_MIN = 15;
const iso = (ms) => new Date(ms).toISOString();

function cookieValue(request, name) {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return rest.join('=');
  }
  return null;
}
const setCookie = (value, maxAge) => `${COOKIE}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;

function checkPassword(password) {
  if (typeof password !== 'string' || password.length < 10 || password.length > 200) throw fail(400, 'WEAK_PASSWORD', 'Use a password with at least 10 characters.', { field: 'password' });
  return password;
}

async function startSession(db, userId, now) {
  const token = randomToken();
  await db.prepare('INSERT INTO auth_sessions(token_hash,user_id,created_at,expires_at) VALUES (?,?,?,?)')
    .bind(await sha256hex(token), userId, iso(now), iso(+now + SESSION_DAYS * 864e5)).run();
  return json({ ok: true }, 200, { 'set-cookie': setCookie(token, SESSION_DAYS * 86400) });
}

/** Who is calling? Returns null when not signed in. */
export async function getAuth(request, db, now) {
  const token = cookieValue(request, COOKIE);
  if (!token) return null;
  const row = await db.prepare(
    `SELECT u.id, u.email, u.role, u.finance_access, f.id AS family_id, st.id AS staff_id
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
       LEFT JOIN families f ON f.user_id = u.id
       LEFT JOIN staff st ON st.user_id = u.id AND st.active = 1
      WHERE s.token_hash = ? AND s.expires_at > ?`).bind(await sha256hex(token), iso(now)).first();
  return row ? { userId: row.id, email: row.email, role: row.role, finance: row.role === 'admin' && row.finance_access === 1, familyId: row.family_id, staffId: row.staff_id } : null;
}

export function requireRole(auth, ...roles) {
  if (!auth) throw fail(401, 'UNAUTHENTICATED', 'Please sign in.');
  if (!roles.includes(auth.role)) throw fail(403, 'FORBIDDEN', 'You do not have access to this.');
  return auth;
}

/** Money and the CRM: only admins who were given finance access (the owner). */
export function requireFinance(auth) {
  requireRole(auth, 'admin');
  if (!auth.finance) throw fail(403, 'FORBIDDEN', 'Only the owner can see financial information.');
  return auth;
}

export async function register(request, db, env, now) {
  const body = await readJson(request);
  const email = v.email(body.email);
  const password = checkPassword(body.password);
  const parentName = v.str(body.parentName, 'parentName', { max: 120 });
  const phone = v.phone(body.phone);

  let role = 'parent';
  let invite = null;
  if (body.inviteToken) {
    invite = await db.prepare('SELECT * FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').bind(await sha256hex(String(body.inviteToken)), iso(now)).first();
    if (!invite || invite.email !== email) throw fail(400, 'BAD_INVITE', 'This invitation is invalid or has expired.');
    role = invite.role;
  } else if (body.bootstrapToken) {
    const expected = env.BOOTSTRAP_TOKEN;
    const admins = await db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").first();
    if (!expected || !timingSafeEqual(String(body.bootstrapToken), expected) || admins.n > 0) throw fail(403, 'BAD_BOOTSTRAP', 'Bootstrap is not available.');
    role = 'admin';
  }

  const exists = await db.prepare('SELECT 1 AS x FROM users WHERE email = ?').bind(email).first();
  if (exists) throw fail(409, 'EMAIL_TAKEN', 'An account with this email already exists.');

  const { hash, salt } = await hashPassword(password);
  const userId = crypto.randomUUID();
  // The admin created with the setup code is the owner and the only one who sees money.
  const finance = body.bootstrapToken && role === 'admin' ? 1 : 0;
  const stmts = [db.prepare('INSERT INTO users(id,email,password_hash,password_salt,role,finance_access,created_at) VALUES (?,?,?,?,?,?,?)').bind(userId, email, hash, salt, role, finance, iso(now))];
  if (role === 'parent') {
    stmts.push(db.prepare('INSERT INTO families(id,user_id,parent_name,phone,attribution,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(), userId, parentName, phone, cleanAttribution(body.attribution), iso(now)));
  }
  if (invite) {
    stmts.push(db.prepare('UPDATE invites SET used_at = ? WHERE token_hash = ?').bind(iso(now), invite.token_hash));
    if (invite.staff_id) stmts.push(db.prepare('UPDATE staff SET user_id = ? WHERE id = ?').bind(userId, invite.staff_id));
  }
  await db.batch(stmts);
  return startSession(db, userId, now);
}

export async function login(request, db, now) {
  const body = await readJson(request);
  const email = v.email(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const keys = [`e:${email}`, `i:${ip}`];

  const since = iso(+now - WINDOW_MIN * 60000);
  for (const key of keys) {
    const n = await db.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND at > ?').bind(key, since).first();
    if (n.n >= MAX_FAILS * (key.startsWith('i:') ? 4 : 1)) throw fail(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Try again in 15 minutes.');
  }

  const user = await db.prepare('SELECT id, password_hash, password_salt FROM users WHERE email = ?').bind(email).first();
  // Always hash, so unknown emails take the same time as wrong passwords.
  const { hash } = await hashPassword(password, user?.password_salt ?? 'x'.repeat(22));
  if (!user || !timingSafeEqual(hash, user.password_hash)) {
    await db.batch(keys.map((k) => db.prepare('INSERT INTO login_attempts(key,at) VALUES (?,?)').bind(k, iso(now))));
    throw fail(401, 'BAD_CREDENTIALS', 'Email or password is incorrect.');
  }
  await db.prepare('DELETE FROM login_attempts WHERE key = ?').bind(`e:${email}`).run();
  return startSession(db, user.id, now);
}

export async function logout(request, db) {
  const token = cookieValue(request, COOKIE);
  if (token) await db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(await sha256hex(token)).run();
  return json({ ok: true }, 200, { 'set-cookie': setCookie('', 0) });
}

/** Always answers ok, so the endpoint cannot be used to discover which emails have accounts. */
export async function forgotPassword(request, db, env, now, origin) {
  const body = await readJson(request);
  const email = v.email(body.email);
  const user = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (user) {
    const token = randomToken();
    await db.prepare('INSERT INTO reset_tokens(token_hash,user_id,expires_at) VALUES (?,?,?)').bind(await sha256hex(token), user.id, iso(+now + 3600e3)).run();
    if (env.RESEND_API_KEY) {
      const link = `${origin}/members/reset/?token=${token}`;
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: env.MAIL_FROM || 'Level Up Prep <noreply@levelupprep.org>', to: [email], subject: 'Reset your Level Up Prep password',
          html: `<p>Use this link within one hour to choose a new password:</p><p><a href="${link}">${link}</a></p><p>If you did not ask for this, ignore this email.</p>` }),
      }).catch(() => {});
    }
  }
  return json({ ok: true });
}

export async function resetPassword(request, db, now) {
  const body = await readJson(request);
  const password = checkPassword(body.password);
  const row = await db.prepare('SELECT * FROM reset_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').bind(await sha256hex(String(body.token ?? '')), iso(now)).first();
  if (!row) throw fail(400, 'BAD_TOKEN', 'This reset link is invalid or has expired.');
  const { hash, salt } = await hashPassword(password);
  await db.batch([
    db.prepare('UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?').bind(hash, salt, row.user_id),
    db.prepare('UPDATE reset_tokens SET used_at = ? WHERE token_hash = ?').bind(iso(now), row.token_hash),
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').bind(row.user_id), // sign out everywhere
  ]);
  return json({ ok: true });
}

/** Admin creates a staff profile and gets a one-time invite token to hand over. */
export async function createInvite(db, { email, role, staffId }, now) {
  const token = randomToken();
  await db.prepare('INSERT INTO invites(token_hash,email,role,staff_id,created_at,expires_at) VALUES (?,?,?,?,?,?)')
    .bind(await sha256hex(token), email, role, staffId ?? null, iso(now), iso(+now + 7 * 864e5)).run();
  return token;
}
