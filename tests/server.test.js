// Server rules against a real Postgres.
// Run: DATABASE_URL=postgres://... NK_USE_PG=1 node --test tests/server.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const svc = require('../server/service.js');
const auth = require('../server/auth.js');
const handler = require('../api/index.js');

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
let SUP, TECH, TECH2, AC;
const rejects = async (p, code) => assert.rejects(p, (e) => { assert.equal(e.code, code, e.message); return true; });
const part = async (code) => (await pool.query('SELECT p.*, b.on_hand, b.reserved, b.on_hand-b.reserved AS available FROM parts p JOIN stock_balance b USING (part_id) WHERE part_code=$1', [code])).rows[0];
const actor = async (username) => (await pool.query('SELECT user_id, display_name, role FROM users WHERE username=$1', [username])).rows[0];

test.before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await pool.query(fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8'));
  assert.equal(await svc.needs_setup(pool), true);
  await svc.setup(pool, { display_name: 'หัวหน้า', username: 'sup', password: 'supersecret1' });
  await rejects(svc.setup(pool, { display_name: 'x', username: 'sup2', password: 'supersecret1' }), 'FORBIDDEN');
  SUP = await actor('sup');
  await svc.create_user(pool, SUP, { display_name: 'ช่าง 1', username: 'tech1', role: 'EN_TECHNICIAN', password: 'techpass11' });
  await svc.create_user(pool, SUP, { display_name: 'ช่าง 2', username: 'tech2', role: 'EN_TECHNICIAN', password: 'techpass22' });
  await svc.create_user(pool, SUP, { display_name: 'บัญชี', username: 'ac1', role: 'AC', password: 'acpass1234' });
  TECH = await actor('tech1'); TECH2 = await actor('tech2'); AC = await actor('ac1');
});
test.after(async () => { await pool.end(); });

test('setup loaded sample parts with opening stock', async () => {
  const p = await part('EL-001');
  assert.equal(p.on_hand, 5);
  assert.equal(p.reserved, 0);
});

test('auth: login ok, wrong password fails, rate limit after 5 fails, short password rejected', async () => {
  const r = await auth.login(pool, 'TECH1', 'techpass11', svc.DomainError);
  assert.equal(r.user.role, 'EN_TECHNICIAN');
  const fake_req = { headers: { cookie: 'nk_session=' + encodeURIComponent(r.token) } };
  assert.equal((await auth.actor_from_request(pool, fake_req)).user_id, TECH.user_id);
  for (let i = 0; i < 5; i++) await rejects(auth.login(pool, 'ac1', 'wrong-pass', svc.DomainError), 'LOGIN_FAILED');
  await rejects(auth.login(pool, 'ac1', 'acpass1234', svc.DomainError), 'RATE_LIMITED');
  await rejects(auth.login(pool, 'nobody', 'whatever1', svc.DomainError), 'LOGIN_FAILED');
  await rejects(svc.create_user(pool, SUP, { display_name: 'x', username: 'xx1', role: 'AC', password: 'short' }), 'VALIDATION');
  await rejects(svc.create_user(pool, TECH, { display_name: 'x', username: 'xx2', role: 'AC', password: 'longenough1' }), 'FORBIDDEN');
  const hash = (await pool.query("SELECT password_hash FROM users WHERE username='tech1'")).rows[0].password_hash;
  assert.match(hash, /^scrypt\$/);
});

test('US-03 BR-01 BR-02: request reserves; over-available and missing branch rejected', async () => {
  const p = await part('EL-001');
  await rejects(svc.create_request(pool, TECH, { part_id: p.part_id, qty: 6, branch_id: 'br_wag_01' }), 'INSUFFICIENT_AVAILABLE');
  await rejects(svc.create_request(pool, TECH, { part_id: p.part_id, qty: 1, branch_id: '' }), 'BRANCH_REQUIRED');
  for (const qty of [0, -1, 1.5, 'abc']) await rejects(svc.create_request(pool, TECH, { part_id: p.part_id, qty, branch_id: 'br_wag_01' }), 'INVALID_QTY');
  const r = await svc.create_request(pool, TECH, { part_id: p.part_id, qty: 2, branch_id: 'br_wag_01', form_opened_at: new Date(Date.now() - 60000).toISOString() });
  assert.equal(r.status, 'PENDING');
  assert.ok(r.requested_at > r.form_opened_at);
  const after = await part('EL-001');
  assert.equal(after.reserved, 2);
  assert.equal(after.available, 3);
  await rejects(svc.create_request(pool, AC, { part_id: p.part_id, qty: 1, branch_id: 'br_wag_01' }), 'FORBIDDEN');
});

test('edge 1: concurrent requests for the last units never oversell', async () => {
  const p = await part('ME-002'); // on_hand 1
  const results = await Promise.allSettled([
    svc.create_request(pool, TECH, { part_id: p.part_id, qty: 1, branch_id: 'br_wag_01' }),
    svc.create_request(pool, TECH2, { part_id: p.part_id, qty: 1, branch_id: 'br_qw_01' }),
    svc.create_request(pool, TECH2, { part_id: p.part_id, qty: 1, branch_id: 'br_qw_02' }),
  ]);
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  assert.ok(results.filter((x) => x.status === 'rejected').every((x) => x.reason.code === 'INSUFFICIENT_AVAILABLE'));
  assert.equal((await part('ME-002')).available, 0);
});

test('US-04 BR-03 BR-06: approve issues stock once, even when double-clicked', async () => {
  const p = await part('WT-001'); // 15
  const r = await svc.create_request(pool, TECH, { part_id: p.part_id, qty: 5, branch_id: 'br_qw_01' });
  const results = await Promise.allSettled([svc.approve_request(pool, SUP, r.request_id), svc.approve_request(pool, SUP, r.request_id)]);
  assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(results.find((x) => x.status === 'rejected').reason.code, 'NOT_PENDING');
  const after = await part('WT-001');
  assert.equal(after.on_hand, 10);
  assert.equal(after.reserved, 0);
  const issues = (await pool.query("SELECT * FROM stock_movements WHERE request_id=$1", [r.request_id])).rows;
  assert.equal(issues.length, 1);
  assert.equal(issues[0].movement_type, 'ISSUE');
  assert.equal(issues[0].created_by, SUP.user_id);
  await rejects(svc.approve_request(pool, TECH, r.request_id), 'FORBIDDEN');
});

test('US-04 BR-04: reject needs reason, returns reservation', async () => {
  const p = await part('HP-002');
  const r = await svc.create_request(pool, TECH, { part_id: p.part_id, qty: 2, branch_id: 'br_qw_01' });
  await rejects(svc.reject_request(pool, SUP, r.request_id, '  '), 'REASON_REQUIRED');
  const x = await svc.reject_request(pool, SUP, r.request_id, 'ใช้ของเดิมได้');
  assert.equal(x.status, 'REJECTED');
  assert.equal((await part('HP-002')).reserved, 0);
});

test('US-05 BR-05: only owner cancels pending', async () => {
  const p = await part('HP-002');
  const r = await svc.create_request(pool, TECH, { part_id: p.part_id, qty: 1, branch_id: 'br_qw_01' });
  await rejects(svc.cancel_request(pool, TECH2, r.request_id), 'FORBIDDEN');
  assert.equal((await svc.cancel_request(pool, TECH, r.request_id)).status, 'CANCELLED');
  await rejects(svc.cancel_request(pool, TECH, r.request_id), 'NOT_PENDING');
  assert.equal((await part('HP-002')).reserved, 0);
});

test('US-06 BR-11 + US-07 BR-08: receive and adjust', async () => {
  const p = await part('BR-001');
  await svc.receive_stock(pool, SUP, { part_id: p.part_id, qty: '4' });
  assert.equal((await part('BR-001')).on_hand, 4);
  for (const qty of [0, -1, 2.5, '']) await rejects(svc.receive_stock(pool, SUP, { part_id: p.part_id, qty }), 'INVALID_QTY');
  await rejects(svc.receive_stock(pool, AC, { part_id: p.part_id, qty: 1 }), 'FORBIDDEN');
  await svc.create_request(pool, TECH, { part_id: p.part_id, qty: 2, branch_id: 'br_wag_01' });
  await rejects(svc.adjust_stock(pool, SUP, { part_id: p.part_id, new_on_hand: 3, reason: '' }), 'REASON_REQUIRED');
  await rejects(svc.adjust_stock(pool, SUP, { part_id: p.part_id, new_on_hand: 1, reason: 'นับ' }), 'BELOW_RESERVED');
  const m = await svc.adjust_stock(pool, SUP, { part_id: p.part_id, new_on_hand: 3, reason: 'นับได้ 3' });
  assert.equal(m.qty, -1);
  assert.equal((await part('BR-001')).on_hand, 3);
});

test('BR-10: database refuses UPDATE/DELETE/TRUNCATE on stock_movements', async () => {
  await assert.rejects(pool.query('UPDATE stock_movements SET qty = 999'), /append-only/);
  await assert.rejects(pool.query('DELETE FROM stock_movements'), /append-only/);
  await assert.rejects(pool.query('TRUNCATE stock_movements CASCADE'), /append-only/);
});

test('US-02 + edge 6/7: registry duplicate code and deactivate with pending', async () => {
  await rejects(svc.create_part(pool, SUP, { part_code: 'hp-001', name_th: 'x', category: 'y', unit: 'z' }), 'DUPLICATE_PART_CODE');
  const { part_id } = await svc.create_part(pool, SUP, { part_code: 'NEW-1', name_th: 'ใหม่', category: 'ไฟฟ้า', unit: 'ตัว' });
  await rejects(svc.update_part(pool, SUP, part_id, { part_code: 'HP-001' }), 'DUPLICATE_PART_CODE');
  const el = await part('EL-001'); // has pending
  await rejects(svc.set_part_active(pool, SUP, el.part_id, false), 'HAS_PENDING_REQUESTS');
  await rejects(svc.create_part(pool, AC, { part_code: 'Z', name_th: 'z', category: 'z', unit: 'z' }), 'FORBIDDEN');
});

test('BR-09: state per role (tech sees own requests only, no movements; usernames only for supervisor)', async () => {
  const s_t = await svc.get_state(pool, TECH2);
  assert.ok(s_t.withdrawal_requests.every((r) => r.requested_by === TECH2.user_id));
  assert.equal(s_t.stock_movements.length, 0);
  assert.ok(s_t.users.every((u) => !('username' in u) && !('password_hash' in u)));
  const s_ac = await svc.get_state(pool, AC);
  assert.ok(s_ac.withdrawal_requests.length > s_t.withdrawal_requests.length);
  assert.ok(s_ac.stock_movements.length > 0);
  const s_sup = await svc.get_state(pool, SUP);
  assert.ok(s_sup.users.every((u) => 'username' in u && !('password_hash' in u)));
});

test('parts CSV rows import: upsert, all-or-nothing', async () => {
  const ok = await svc.import_parts_rows(pool, SUP, [
    { part_code: 'HP-001', name_th: 'ซีลปั๊ม รุ่นใหม่', category: 'ปั๊มแรงดันสูง', unit: 'ชุด' },
    { part_code: 'NEW-9', name_th: 'ใหม่', category: 'ไฟฟ้า', unit: 'ตัว' }]);
  assert.deepEqual(ok, { created: 1, updated: 1 });
  await rejects(svc.import_parts_rows(pool, SUP, [{ part_code: 'NEW-10', name_th: 'x', category: 'y', unit: 'z' }, { part_code: 'new-10', name_th: 'x', category: 'y', unit: 'z' }]), 'IMPORT_INVALID');
  assert.equal(await part('NEW-10'), undefined);
});

test('users: deactivate kills sessions and blocks login; reset password', async () => {
  await svc.create_user(pool, SUP, { display_name: 'ชั่วคราว', username: 'temp1', role: 'EN_TECHNICIAN', password: 'temppass11' });
  const t = await actor('temp1');
  const r = await auth.login(pool, 'temp1', 'temppass11', svc.DomainError);
  await svc.set_user_active(pool, SUP, t.user_id, false);
  assert.equal(await auth.actor_from_request(pool, { headers: { cookie: 'nk_session=' + r.token } }), null);
  await rejects(auth.login(pool, 'temp1', 'temppass11', svc.DomainError), 'LOGIN_FAILED');
  await rejects(svc.set_user_active(pool, SUP, SUP.user_id, false), 'VALIDATION');
  await svc.set_user_active(pool, SUP, t.user_id, true);
  await svc.reset_password(pool, SUP, t.user_id, 'newpass1234');
  assert.equal((await auth.login(pool, 'temp1', 'newpass1234', svc.DomainError)).user.user_id, t.user_id);
});

// ---- HTTP layer ----
function call(method, url, body, cookie, extra_headers) {
  return new Promise((resolve) => {
    const req = { method, url, headers: Object.assign({ cookie: cookie || '', 'x-forwarded-proto': 'https' }, method === 'GET' ? {} : { 'x-nokluang': '1' }, extra_headers || {}), body };
    const res = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end(s) { resolve({ status: this.statusCode, headers: this.headers, body: JSON.parse(s) }); } };
    handler(req, res);
  });
}
test('HTTP: login cookie flags, auth required, CSRF header required, role enforced', async () => {
  process.env.DATABASE_URL = process.env.DATABASE_URL; // handler uses get_pool with NK_USE_PG
  const unauth = await call('GET', '/api/state?path=state');
  assert.equal(unauth.status, 401);
  const login = await call('POST', '/api/login?path=login', { username: 'tech2', password: 'techpass22' });
  assert.equal(login.status, 200);
  const ck = login.headers['set-cookie'];
  assert.match(ck, /HttpOnly/); assert.match(ck, /Secure/); assert.match(ck, /SameSite=Lax/);
  const cookie = ck.split(';')[0];
  const st = await call('GET', '/api/state?path=state', undefined, cookie);
  assert.equal(st.status, 200);
  assert.equal(st.body.me.role, 'EN_TECHNICIAN');
  const p = st.body.parts.find((x) => x.part_code === 'WT-001');
  const forbidden = await call('POST', '/api/receive?path=receive', { part_id: p.part_id, qty: 1 }, cookie);
  assert.equal(forbidden.status, 403);
  const no_csrf = await call('POST', '/api/requests?path=requests', { part_id: p.part_id, qty: 1, branch_id: 'br_wag_01' }, cookie, { 'x-nokluang': '' });
  assert.equal(no_csrf.status, 403);
  const ok = await call('POST', '/api/requests?path=requests', { part_id: p.part_id, qty: 1, branch_id: 'br_wag_01' }, cookie);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.requested_by, st.body.me.user_id); // actor from session, not body
  const out = await call('POST', '/api/logout?path=logout', {}, cookie);
  assert.match(out.headers['set-cookie'], /Max-Age=0/);
  assert.equal((await call('GET', '/api/state?path=state', undefined, cookie)).status, 401);
});
