/*
 * api/index.js — single Vercel Function; vercel.json rewrites /api/* here
 * with ?path=<rest>. Every route resolves the actor from the session cookie.
 */
'use strict';
const { get_pool } = require('../server/db.js');
const auth = require('../server/auth.js');
const svc = require('../server/service.js');
const { DomainError } = svc;

function send(res, status, body, headers) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers || {})) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}

async function read_body(req) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') { try { return JSON.parse(req.body || '{}'); } catch (e) { throw new DomainError('BAD_REQUEST', 'ข้อมูลไม่ถูกต้อง'); } }
    return req.body || {};
  }
  const chunks = []; let size = 0;
  for await (const ch of req) { size += ch.length; if (size > 4e6) throw new DomainError('BAD_REQUEST', 'ข้อมูลใหญ่เกินไป'); chunks.push(ch); }
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return raw ? JSON.parse(raw) : {}; } catch (e) { throw new DomainError('BAD_REQUEST', 'ข้อมูลไม่ถูกต้อง'); }
}

function route_path(req) {
  const u = new URL(req.url, 'http://x');
  let p = u.searchParams.get('path');
  if (p == null) p = u.pathname.replace(/^\/api\/?/, '');
  return p.replace(/^\/+|\/+$/g, '');
}

module.exports = async function handler(req, res) {
  const secure = (req.headers['x-forwarded-proto'] || '').includes('https');
  try {
    const pool = get_pool();
    const method = req.method;
    const path = route_path(req);
    const seg = path.split('/');

    // CSRF defence in depth: mutations must carry our custom header (forces CORS preflight cross-site).
    if (method !== 'GET' && req.headers['x-nokluang'] !== '1') throw new DomainError('FORBIDDEN', 'คำขอไม่ถูกต้อง');

    // ---- public routes ----
    if (method === 'GET' && path === 'me') {
      const actor = await auth.actor_from_request(pool, req);
      return send(res, 200, { user: actor, needs_setup: actor ? false : await svc.needs_setup(pool) });
    }
    if (method === 'POST' && path === 'setup') {
      const b = await read_body(req);
      await svc.setup(pool, b);
      const r = await auth.login(pool, b.username, b.password, DomainError);
      return send(res, 200, { user: r.user }, { 'Set-Cookie': auth.session_cookie(r.token, secure) });
    }
    if (method === 'POST' && path === 'login') {
      const b = await read_body(req);
      const r = await auth.login(pool, b.username, b.password, DomainError);
      return send(res, 200, { user: r.user }, { 'Set-Cookie': auth.session_cookie(r.token, secure) });
    }
    if (method === 'POST' && path === 'logout') {
      await auth.logout(pool, req);
      return send(res, 200, { ok: true }, { 'Set-Cookie': auth.clear_cookie(secure) });
    }

    // ---- authenticated routes ----
    const actor = await auth.actor_from_request(pool, req);
    if (!actor) throw new DomainError('UNAUTHENTICATED', 'กรุณาเข้าสู่ระบบ');

    if (method === 'GET' && path === 'state') return send(res, 200, await svc.get_state(pool, actor));

    if (method !== 'POST') throw new DomainError('NOT_FOUND', 'ไม่พบ API');
    const b = await read_body(req);
    let out;
    if (path === 'parts') out = await svc.create_part(pool, actor, b);
    else if (path === 'parts/import') out = await svc.import_parts_rows(pool, actor, b.rows);
    else if (seg[0] === 'parts' && seg.length === 2) out = await svc.update_part(pool, actor, seg[1], b);
    else if (seg[0] === 'parts' && seg[2] === 'active') out = await svc.set_part_active(pool, actor, seg[1], !!b.is_active);
    else if (path === 'requests') out = await svc.create_request(pool, actor, b);
    else if (seg[0] === 'requests' && seg[2] === 'approve') out = await svc.approve_request(pool, actor, seg[1]);
    else if (seg[0] === 'requests' && seg[2] === 'reject') out = await svc.reject_request(pool, actor, seg[1], b.reason);
    else if (seg[0] === 'requests' && seg[2] === 'cancel') out = await svc.cancel_request(pool, actor, seg[1]);
    else if (path === 'receive') out = await svc.receive_stock(pool, actor, b);
    else if (path === 'adjust') out = await svc.adjust_stock(pool, actor, b);
    else if (path === 'users') out = await svc.create_user(pool, actor, b);
    else if (seg[0] === 'users' && seg[2] === 'password') out = await svc.reset_password(pool, actor, seg[1], b.password);
    else if (seg[0] === 'users' && seg[2] === 'active') out = await svc.set_user_active(pool, actor, seg[1], !!b.is_active);
    else throw new DomainError('NOT_FOUND', 'ไม่พบ API');
    return send(res, 200, out);
  } catch (e) {
    if (e && e.name === 'DomainError') return send(res, e.status, { error: { code: e.code, message: e.message, details: e.details } });
    console.error(e);
    return send(res, 500, { error: { code: 'SERVER_ERROR', message: 'ระบบขัดข้อง กรุณาลองใหม่' } });
  }
};
