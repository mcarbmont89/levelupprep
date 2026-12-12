// Response helpers, errors and input validation. No framework on purpose.
export class ApiError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
export const fail = (status, code, message, extra) => new ApiError(status, code, message, extra);

const BASE_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
export const json = (data, status = 200, headers = {}) => new Response(JSON.stringify({ ok: true, data }), { status, headers: { ...BASE_HEADERS, ...headers } });
export const errorResponse = (e) =>
  new Response(JSON.stringify({ ok: false, error: { code: e.code, message: e.message, ...(e.extra ?? {}) } }), { status: e.status, headers: BASE_HEADERS });

export async function readJson(request, maxBytes = 64 * 1024) {
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) throw fail(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send JSON with content-type: application/json.');
  const text = await request.text();
  if (text.length > maxBytes) throw fail(413, 'TOO_LARGE', 'Request body is too large.');
  try {
    const body = JSON.parse(text || '{}');
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
    return body;
  } catch {
    throw fail(400, 'BAD_JSON', 'Request body is not valid JSON.');
  }
}

// CSRF: cookies are SameSite=Lax, and every state-changing call must also come from our own origin.
export function requireSameOrigin(request, url) {
  const origin = request.headers.get('origin');
  if (origin !== url.origin) throw fail(403, 'BAD_ORIGIN', 'Cross-site requests are not allowed.');
}

export const v = {
  str(value, name, { min = 1, max = 200 } = {}) {
    if (typeof value !== 'string') throw fail(400, 'VALIDATION', `${name} is required.`, { field: name });
    const s = value.trim();
    if (s.length < min || s.length > max) throw fail(400, 'VALIDATION', `${name} must be ${min} to ${max} characters.`, { field: name });
    return s;
  },
  optStr(value, name, opts = {}) {
    return value === undefined || value === null || value === '' ? null : v.str(value, name, { min: 0, ...opts });
  },
  email(value) {
    const s = v.str(value, 'email', { max: 254 }).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw fail(400, 'VALIDATION', 'Enter a valid email address.', { field: 'email' });
    return s;
  },
  phone(value) {
    if (value === undefined || value === null || value === '') return null;
    const s = v.str(value, 'phone', { max: 30 });
    if (!/^[+()\-.\s\d]{7,30}$/.test(s)) throw fail(400, 'VALIDATION', 'Enter a valid phone number.', { field: 'phone' });
    return s;
  },
  date(value, name) {
    const s = v.str(value, name, { max: 10 });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`)) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s)
      throw fail(400, 'VALIDATION', `${name} must be a date like 2026-12-31.`, { field: name });
    return s;
  },
  int(value, name, { min = 0, max = 1_000_000 } = {}) {
    if (!Number.isInteger(value) || value < min || value > max) throw fail(400, 'VALIDATION', `${name} must be a whole number from ${min} to ${max}.`, { field: name });
    return value;
  },
  oneOf(value, name, allowed) {
    if (!allowed.includes(value)) throw fail(400, 'VALIDATION', `${name} must be one of: ${allowed.join(', ')}.`, { field: name });
    return value;
  },
  ids(value, name, max = 100) {
    if (!Array.isArray(value) || value.length === 0 || value.length > max || value.some((x) => typeof x !== 'string' || x.length > 64))
      throw fail(400, 'VALIDATION', `${name} must be a list of 1 to ${max} ids.`, { field: name });
    return value;
  },
};
