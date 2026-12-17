/*
 * auth.js — username/password login with server-side sessions.
 * Passwords: scrypt with per-user salt. Sessions: random token in an
 * HttpOnly cookie; only its SHA-256 hash is stored in the database.
 */
'use strict';
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

const COOKIE = 'nk_session';
const SESSION_DAYS = 7;
const MAX_FAILS = 5;          // per username
const FAIL_WINDOW_MIN = 15;

async function hash_password(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(pw), salt, 64, { N: 16384, r: 8, p: 1 });
  return 'scrypt$' + salt.toString('base64') + '$' + key.toString('base64');
}
async function verify_password(pw, stored) {
  const [alg, s, k] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !s || !k) return false;
  const expected = Buffer.from(k, 'base64');
  const key = await scrypt(String(pw), Buffer.from(s, 'base64'), expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(key, expected);
}
function assert_password_ok(pw, DomainError) {
  if (typeof pw !== 'string' || pw.length < 8) throw new DomainError('VALIDATION', 'รหัสผ่านต้องยาวอย่างน้อย 8 ตัวอักษร');
  if (pw.length > 128) throw new DomainError('VALIDATION', 'รหัสผ่านยาวเกินไป');
}
const sha256 = (t) => crypto.createHash('sha256').update(t).digest('hex');

// Dummy hash so unknown usernames take the same time as wrong passwords.
let DUMMY_HASH = null;

async function login(pool, username, password, DomainError) {
  username = String(username || '').trim().toLowerCase();
  const fails = await pool.query(
    "SELECT count(*)::int AS n FROM login_attempts WHERE username=$1 AND success=false AND attempted_at > now() - ($2 || ' minutes')::interval",
    [username, String(FAIL_WINDOW_MIN)]);
  if (fails.rows[0].n >= MAX_FAILS) {
    throw new DomainError('RATE_LIMITED', 'ใส่รหัสผิดหลายครั้ง กรุณารอ ' + FAIL_WINDOW_MIN + ' นาที แล้วลองใหม่', null, 429);
  }
  const r = await pool.query('SELECT * FROM users WHERE username=$1', [username]);
  const u = r.rows[0];
  if (!DUMMY_HASH) DUMMY_HASH = await hash_password('dummy-password');
  const ok = await verify_password(password, u ? u.password_hash : DUMMY_HASH);
  if (!u || !ok || !u.is_active) {
    await pool.query('INSERT INTO login_attempts (username, success) VALUES ($1, false)', [username]);
    throw new DomainError('LOGIN_FAILED', 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง', null, 401);
  }
  await pool.query('INSERT INTO login_attempts (username, success) VALUES ($1, true)', [username]);
  await pool.query("DELETE FROM login_attempts WHERE attempted_at < now() - interval '7 days'");
  await pool.query('DELETE FROM sessions WHERE expires_at < now()');
  const token = crypto.randomBytes(32).toString('base64url');
  await pool.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + ($3 || ' days')::interval)",
    [sha256(token), u.user_id, String(SESSION_DAYS)]);
  return { token, user: { user_id: u.user_id, display_name: u.display_name, role: u.role } };
}

function read_cookie(req, name) {
  const h = req.headers.cookie || '';
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

async function actor_from_request(pool, req) {
  const token = read_cookie(req, COOKIE);
  if (!token) return null;
  const r = await pool.query(
    'SELECT u.user_id, u.display_name, u.role FROM sessions s JOIN users u ON u.user_id = s.user_id WHERE s.token_hash=$1 AND s.expires_at > now() AND u.is_active',
    [sha256(token)]);
  return r.rows[0] || null;
}

async function logout(pool, req) {
  const token = read_cookie(req, COOKIE);
  if (token) await pool.query('DELETE FROM sessions WHERE token_hash=$1', [sha256(token)]);
}

function session_cookie(token, secure) {
  return COOKIE + '=' + encodeURIComponent(token) + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + SESSION_DAYS * 86400 + (secure ? '; Secure' : '');
}
function clear_cookie(secure) {
  return COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + (secure ? '; Secure' : '');
}

module.exports = { hash_password, verify_password, assert_password_ok, login, logout, actor_from_request, session_cookie, clear_cookie };
