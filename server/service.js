/*
 * service.js — server-side business rules (BR-01..BR-11) on Postgres.
 * Every mutation runs in one transaction and locks the affected part row,
 * so concurrent requests from different devices cannot oversell
 * (edge cases 1 and 5). The actor always comes from the session, never the client.
 */
'use strict';
const crypto = require('node:crypto');
const ENUMS = require('../js/enums.js');
const { build_seed } = require('../js/seed.js');
const auth = require('./auth.js');

const R = ENUMS.role, S = ENUMS.request_status, M = ENUMS.movement_type;
const LOCATION_ID = 'loc_central';

class DomainError extends Error {
  constructor(code, message, details, status) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.details = details || null;
    this.status = status || (code === 'FORBIDDEN' ? 403 : code === 'UNAUTHENTICATED' ? 401 : code.endsWith('NOT_FOUND') ? 404 : 400);
  }
}

const new_id = (prefix) => prefix + '_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
const clean = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v));
const to_number = (v) => (typeof v === 'string' ? (v.trim() === '' ? NaN : Number(v.trim())) : typeof v === 'number' ? v : NaN);
const is_positive_int = (n) => Number.isInteger(n) && n > 0;
const is_non_negative_int = (n) => Number.isInteger(n) && n >= 0;

function require_role(actor, roles, action_th) {
  if (!actor) throw new DomainError('UNAUTHENTICATED', 'กรุณาเข้าสู่ระบบ');
  if (!roles.includes(actor.role)) throw new DomainError('FORBIDDEN', 'บทบาท "' + ENUMS.labels.role[actor.role] + '" ไม่มีสิทธิ์' + action_th);
}
const require_supervisor = (a, t) => require_role(a, [R.EN_SUPERVISOR], t); // BR-07

async function tx(pool, fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    try { await c.query('ROLLBACK'); } catch (_) { /* ignore */ }
    if (e && e.code === '23505' && /parts_code_uq/.test(e.constraint || e.message)) {
      throw new DomainError('DUPLICATE_PART_CODE', 'รหัสอะไหล่นี้มีอยู่แล้ว');
    }
    if (e && e.code === '23505' && /users_username_uq/.test(e.constraint || e.message)) {
      throw new DomainError('DUPLICATE_USERNAME', 'ชื่อผู้ใช้นี้มีอยู่แล้ว');
    }
    throw e;
  } finally { c.release(); }
}

async function balance(c, part_id) {
  const r = await c.query('SELECT on_hand, reserved FROM stock_balance WHERE part_id = $1 AND location_id = $2', [part_id, LOCATION_ID]);
  const b = r.rows[0] || { on_hand: 0, reserved: 0 };
  return { on_hand: b.on_hand, reserved: b.reserved, available: b.on_hand - b.reserved };
}
async function lock_part(c, part_id) {
  const r = await c.query('SELECT * FROM parts WHERE part_id = $1 FOR UPDATE', [part_id || '']);
  if (!r.rows[0]) throw new DomainError('PART_NOT_FOUND', 'ไม่พบอะไหล่');
  return r.rows[0];
}
async function lock_request(c, request_id) {
  const r = await c.query('SELECT * FROM withdrawal_requests WHERE request_id = $1 FOR UPDATE', [request_id || '']);
  if (!r.rows[0]) throw new DomainError('REQUEST_NOT_FOUND', 'ไม่พบคำขอเบิก');
  return r.rows[0];
}
function assert_pending(req) { // BR-06
  if (req.status !== S.PENDING) throw new DomainError('NOT_PENDING', 'คำขอนี้ถูกดำเนินการแล้ว (สถานะ: ' + ENUMS.labels.request_status[req.status] + ')');
}

// ---------- state (reads) ----------
async function get_state(pool, actor) {
  require_role(actor, Object.values(R), 'ดูข้อมูล');
  const is_sup = actor.role === R.EN_SUPERVISOR;
  const [users, branches, locs, parts, reqs, movs] = await Promise.all([
    pool.query('SELECT user_id, display_name, role, is_active' + (is_sup ? ', username' : '') + ' FROM users ORDER BY role, display_name'),
    pool.query('SELECT * FROM branches ORDER BY branch_id'),
    pool.query('SELECT * FROM stock_locations ORDER BY location_id'),
    pool.query('SELECT p.*, b.on_hand, b.reserved, b.on_hand - b.reserved AS available FROM parts p JOIN stock_balance b ON b.part_id = p.part_id AND b.location_id = $1 ORDER BY p.part_code', [LOCATION_ID]),
    actor.role === R.EN_TECHNICIAN // BR-09
      ? pool.query('SELECT * FROM withdrawal_requests WHERE requested_by = $1 ORDER BY requested_at DESC', [actor.user_id])
      : pool.query('SELECT * FROM withdrawal_requests ORDER BY requested_at DESC'),
    actor.role === R.EN_TECHNICIAN
      ? Promise.resolve({ rows: [] })
      : pool.query('SELECT * FROM stock_movements ORDER BY created_at DESC'),
  ]);
  return {
    me: { user_id: actor.user_id, display_name: actor.display_name, role: actor.role },
    users: users.rows, branches: branches.rows, stock_locations: locs.rows,
    parts: parts.rows, withdrawal_requests: reqs.rows, stock_movements: movs.rows,
  };
}

// ---------- M1 registry ----------
function validate_part_fields(f) {
  const out = { part_code: clean(f.part_code), name_th: clean(f.name_th), category: clean(f.category), unit: clean(f.unit) };
  const missing = [];
  if (!out.part_code) missing.push('รหัส');
  if (!out.name_th) missing.push('ชื่อ');
  if (!out.unit) missing.push('หน่วย');
  if (!out.category) missing.push('หมวด');
  if (missing.length) throw new DomainError('VALIDATION', 'กรุณากรอก ' + missing.join(', '));
  if (out.part_code.length > 30 || out.name_th.length > 100 || out.category.length > 40 || out.unit.length > 20) throw new DomainError('VALIDATION', 'ข้อความยาวเกินกำหนด');
  return out;
}
async function assert_unique_code(c, code, except_id) {
  const r = await c.query('SELECT name_th FROM parts WHERE lower(part_code) = lower($1) AND part_id <> $2', [code, except_id || '']);
  if (r.rows[0]) throw new DomainError('DUPLICATE_PART_CODE', 'รหัสอะไหล่ "' + code + '" มีอยู่แล้ว (' + r.rows[0].name_th + ')');
}

async function create_part(pool, actor, input) {
  require_supervisor(actor, 'เพิ่มอะไหล่');
  const f = validate_part_fields(input || {});
  return tx(pool, async (c) => {
    await assert_unique_code(c, f.part_code);
    const part_id = new_id('part');
    await c.query('INSERT INTO parts (part_id, part_code, name_th, category, unit, is_active) VALUES ($1,$2,$3,$4,$5,true)', [part_id, f.part_code, f.name_th, f.category, f.unit]);
    return { part_id };
  });
}
async function update_part(pool, actor, part_id, input) {
  require_supervisor(actor, 'แก้ไขทะเบียนอะไหล่');
  return tx(pool, async (c) => {
    const p = await lock_part(c, part_id);
    const f = validate_part_fields(Object.assign({}, p, input || {}));
    await assert_unique_code(c, f.part_code, part_id);
    await c.query('UPDATE parts SET part_code=$2, name_th=$3, category=$4, unit=$5 WHERE part_id=$1', [part_id, f.part_code, f.name_th, f.category, f.unit]);
    return { part_id };
  });
}
async function set_part_active(pool, actor, part_id, is_active) {
  require_supervisor(actor, 'เปิด/ปิดใช้งานอะไหล่');
  return tx(pool, async (c) => {
    await lock_part(c, part_id);
    if (!is_active) { // edge case 7
      const r = await c.query("SELECT count(*)::int AS n FROM withdrawal_requests WHERE part_id=$1 AND status='PENDING'", [part_id]);
      if (r.rows[0].n > 0) throw new DomainError('HAS_PENDING_REQUESTS', 'ปิดใช้งานไม่ได้ ยังมีคำขอรออนุมัติ ' + r.rows[0].n + ' รายการ กรุณาอนุมัติหรือปฏิเสธก่อน');
    }
    await c.query('UPDATE parts SET is_active=$2 WHERE part_id=$1', [part_id, !!is_active]);
    return { part_id, is_active: !!is_active };
  });
}

// ---------- M2 requests ----------
async function create_request(pool, actor, input) { // FR-03, FR-04, BR-01, BR-02
  require_role(actor, [R.EN_TECHNICIAN], 'ขอเบิก');
  input = input || {};
  const qty = to_number(input.qty);
  if (!is_positive_int(qty)) throw new DomainError('INVALID_QTY', 'จำนวนต้องเป็นจำนวนเต็มมากกว่า 0');
  if (!input.branch_id) throw new DomainError('BRANCH_REQUIRED', 'กรุณาเลือกสาขา');
  const job_ref = clean(input.job_ref).slice(0, 40) || null;
  let form_opened_at = input.form_opened_at ? new Date(input.form_opened_at) : null;
  if (!form_opened_at || isNaN(form_opened_at) || form_opened_at > new Date(Date.now() + 60000)) form_opened_at = new Date();
  return tx(pool, async (c) => {
    const part = await lock_part(c, input.part_id);
    if (!part.is_active) throw new DomainError('PART_INACTIVE', 'อะไหล่นี้ถูกปิดใช้งาน เบิกไม่ได้');
    const br = await c.query('SELECT 1 FROM branches WHERE branch_id=$1', [input.branch_id]);
    if (!br.rows[0]) throw new DomainError('BRANCH_NOT_FOUND', 'ไม่พบสาขาที่เลือก');
    const bal = await balance(c, part.part_id);
    if (qty > bal.available) {
      throw new DomainError('INSUFFICIENT_AVAILABLE', 'จำนวนเกินที่เบิกได้ เหลือ ' + Math.max(bal.available, 0) + ' ' + part.unit, { available: bal.available });
    }
    const request_id = new_id('req');
    const r = await c.query(
      "INSERT INTO withdrawal_requests (request_id, part_id, qty, branch_id, job_ref, status, requested_by, form_opened_at) VALUES ($1,$2,$3,$4,$5,'PENDING',$6,$7) RETURNING *",
      [request_id, part.part_id, qty, input.branch_id, job_ref, actor.user_id, form_opened_at]);
    return r.rows[0];
  });
}

async function approve_request(pool, actor, request_id) { // BR-03
  require_supervisor(actor, 'อนุมัติคำขอ');
  return tx(pool, async (c) => {
    const pre = await c.query('SELECT part_id FROM withdrawal_requests WHERE request_id=$1', [request_id || '']);
    if (!pre.rows[0]) throw new DomainError('REQUEST_NOT_FOUND', 'ไม่พบคำขอเบิก');
    await lock_part(c, pre.rows[0].part_id); // lock order: part then request
    const req = await lock_request(c, request_id);
    assert_pending(req);
    const bal = await balance(c, req.part_id);
    if (bal.on_hand < req.qty) throw new DomainError('INSUFFICIENT_ON_HAND', 'ยอดในคลังไม่พอ (มี ' + bal.on_hand + ')');
    const r = await c.query("UPDATE withdrawal_requests SET status='APPROVED', decided_by=$2, decided_at=now() WHERE request_id=$1 RETURNING *", [request_id, actor.user_id]);
    await c.query("INSERT INTO stock_movements (movement_id, part_id, location_id, movement_type, qty, reason, request_id, created_by) VALUES ($1,$2,$3,'ISSUE',$4,'เบิกตามคำขอ',$5,$6)",
      [new_id('mov'), req.part_id, LOCATION_ID, req.qty, request_id, actor.user_id]);
    return r.rows[0];
  });
}

async function reject_request(pool, actor, request_id, reject_reason) { // BR-04
  require_supervisor(actor, 'ปฏิเสธคำขอ');
  const reason = clean(reject_reason).slice(0, 300);
  if (!reason) throw new DomainError('REASON_REQUIRED', 'กรุณาใส่เหตุผลที่ปฏิเสธ');
  return tx(pool, async (c) => {
    const req = await lock_request(c, request_id);
    assert_pending(req);
    const r = await c.query("UPDATE withdrawal_requests SET status='REJECTED', decided_by=$2, decided_at=now(), reject_reason=$3 WHERE request_id=$1 RETURNING *", [request_id, actor.user_id, reason]);
    return r.rows[0];
  });
}

async function cancel_request(pool, actor, request_id) { // BR-05
  require_role(actor, Object.values(R), 'ยกเลิกคำขอ');
  return tx(pool, async (c) => {
    const req = await lock_request(c, request_id);
    if (req.requested_by !== actor.user_id) throw new DomainError('FORBIDDEN', 'ยกเลิกได้เฉพาะคำขอของตัวเอง');
    assert_pending(req);
    const r = await c.query("UPDATE withdrawal_requests SET status='CANCELLED', decided_by=$2, decided_at=now() WHERE request_id=$1 RETURNING *", [request_id, actor.user_id]);
    return r.rows[0];
  });
}

// ---------- M3 receive / adjust ----------
async function receive_stock(pool, actor, input) { // FR-07, BR-11
  require_supervisor(actor, 'บันทึกรับเข้า');
  input = input || {};
  const qty = to_number(input.qty);
  if (!is_positive_int(qty)) throw new DomainError('INVALID_QTY', 'จำนวนรับเข้าต้องเป็นจำนวนเต็มมากกว่า 0');
  return tx(pool, async (c) => {
    const part = await lock_part(c, input.part_id);
    const r = await c.query("INSERT INTO stock_movements (movement_id, part_id, location_id, movement_type, qty, reason, created_by) VALUES ($1,$2,$3,'RECEIVE',$4,$5,$6) RETURNING *",
      [new_id('mov'), part.part_id, LOCATION_ID, qty, clean(input.reason).slice(0, 120) || 'รับเข้า', actor.user_id]);
    return r.rows[0];
  });
}

async function adjust_stock(pool, actor, input) { // FR-08, BR-08
  require_supervisor(actor, 'ปรับยอด');
  input = input || {};
  const reason = clean(input.reason).slice(0, 300);
  if (!reason) throw new DomainError('REASON_REQUIRED', 'กรุณาใส่เหตุผลการปรับยอด');
  const new_on_hand = to_number(input.new_on_hand);
  if (!is_non_negative_int(new_on_hand)) throw new DomainError('INVALID_QTY', 'ยอดใหม่ต้องเป็นจำนวนเต็ม 0 ขึ้นไป');
  return tx(pool, async (c) => {
    const part = await lock_part(c, input.part_id);
    const bal = await balance(c, part.part_id);
    if (new_on_hand < bal.reserved) throw new DomainError('BELOW_RESERVED', 'ยอดใหม่ต่ำกว่ายอดที่ถูกจอง (' + bal.reserved + ') ไม่ได้ กรุณาจัดการคำขอที่ค้างก่อน');
    const delta = new_on_hand - bal.on_hand;
    if (delta === 0) throw new DomainError('NO_CHANGE', 'ยอดใหม่เท่ากับยอดเดิม ไม่ต้องปรับ');
    const r = await c.query("INSERT INTO stock_movements (movement_id, part_id, location_id, movement_type, qty, reason, created_by) VALUES ($1,$2,$3,'ADJUST',$4,$5,$6) RETURNING *",
      [new_id('mov'), part.part_id, LOCATION_ID, delta, reason, actor.user_id]);
    return r.rows[0];
  });
}

// ---------- parts CSV import (upsert by part_code, all-or-nothing) ----------
async function import_parts_rows(pool, actor, rows) {
  require_supervisor(actor, 'นำเข้าทะเบียนอะไหล่');
  if (!Array.isArray(rows) || rows.length === 0) throw new DomainError('IMPORT_INVALID', 'ไฟล์ CSV ไม่มีข้อมูล');
  if (rows.length > 5000) throw new DomainError('IMPORT_INVALID', 'ไฟล์ใหญ่เกินไป (สูงสุด 5,000 แถว)');
  const errors = []; const seen = new Set(); const clean_rows = [];
  rows.forEach((rec, i) => {
    try {
      const f = validate_part_fields(rec);
      const key = f.part_code.toLowerCase();
      if (seen.has(key)) throw new DomainError('DUPLICATE_PART_CODE', 'รหัสซ้ำในไฟล์: ' + f.part_code);
      seen.add(key);
      const ia = rec.is_active == null || rec.is_active === '' ? null : /^(true|1|yes|y)$/i.test(String(rec.is_active).trim());
      clean_rows.push(Object.assign(f, { is_active: ia }));
    } catch (e) { errors.push('แถว ' + (i + 2) + ': ' + e.message); }
  });
  if (errors.length) throw new DomainError('IMPORT_INVALID', 'นำเข้าไม่สำเร็จ ไม่มีการเปลี่ยนแปลง', { errors });
  return tx(pool, async (c) => {
    let created = 0, updated = 0;
    for (const f of clean_rows) {
      const ex = await c.query('SELECT part_id FROM parts WHERE lower(part_code) = lower($1) FOR UPDATE', [f.part_code]);
      if (ex.rows[0]) {
        const id = ex.rows[0].part_id;
        if (f.is_active === false) {
          const p = await c.query("SELECT count(*)::int n FROM withdrawal_requests WHERE part_id=$1 AND status='PENDING'", [id]);
          if (p.rows[0].n) throw new DomainError('HAS_PENDING_REQUESTS', 'ปิดใช้งาน ' + f.part_code + ' ไม่ได้ เพราะมีคำขอรออนุมัติ');
        }
        await c.query('UPDATE parts SET part_code=$2, name_th=$3, category=$4, unit=$5, is_active=COALESCE($6, is_active) WHERE part_id=$1', [id, f.part_code, f.name_th, f.category, f.unit, f.is_active]);
        updated++;
      } else {
        await c.query('INSERT INTO parts VALUES ($1,$2,$3,$4,$5,$6)', [new_id('part'), f.part_code, f.name_th, f.category, f.unit, f.is_active == null ? true : f.is_active]);
        created++;
      }
    }
    return { created, updated };
  });
}

// ---------- user management (supervisor) ----------
function validate_new_user(input) {
  const display_name = clean(input.display_name).slice(0, 60);
  const username = clean(input.username).toLowerCase();
  if (!display_name) throw new DomainError('VALIDATION', 'กรุณากรอกชื่อที่แสดง');
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw new DomainError('VALIDATION', 'ชื่อผู้ใช้ต้องเป็น a-z, 0-9, . _ - ยาว 3-32 ตัว');
  if (!Object.values(R).includes(input.role)) throw new DomainError('VALIDATION', 'กรุณาเลือกบทบาท');
  auth.assert_password_ok(input.password, DomainError);
  return { display_name, username, role: input.role };
}
async function create_user(pool, actor, input) {
  require_supervisor(actor, 'เพิ่มผู้ใช้');
  input = input || {};
  const u = validate_new_user(input);
  const hash = await auth.hash_password(input.password);
  return tx(pool, async (c) => {
    const user_id = new_id('usr');
    await c.query('INSERT INTO users (user_id, display_name, role, username, password_hash) VALUES ($1,$2,$3,$4,$5)', [user_id, u.display_name, u.role, u.username, hash]);
    return { user_id };
  });
}
async function reset_password(pool, actor, user_id, password) {
  require_supervisor(actor, 'ตั้งรหัสผ่านใหม่');
  auth.assert_password_ok(password, DomainError);
  const hash = await auth.hash_password(password);
  return tx(pool, async (c) => {
    const r = await c.query('UPDATE users SET password_hash=$2 WHERE user_id=$1 RETURNING user_id', [user_id, hash]);
    if (!r.rows[0]) throw new DomainError('USER_NOT_FOUND', 'ไม่พบผู้ใช้');
    await c.query('DELETE FROM sessions WHERE user_id=$1', [user_id]);
    return { user_id };
  });
}
async function set_user_active(pool, actor, user_id, is_active) {
  require_supervisor(actor, 'ปิด/เปิดบัญชีผู้ใช้');
  if (user_id === actor.user_id && !is_active) throw new DomainError('VALIDATION', 'ปิดบัญชีของตัวเองไม่ได้');
  return tx(pool, async (c) => {
    const r = await c.query('UPDATE users SET is_active=$2 WHERE user_id=$1 RETURNING user_id', [user_id, !!is_active]);
    if (!r.rows[0]) throw new DomainError('USER_NOT_FOUND', 'ไม่พบผู้ใช้');
    if (!is_active) await c.query('DELETE FROM sessions WHERE user_id=$1', [user_id]);
    return { user_id, is_active: !!is_active };
  });
}

// ---------- first-run setup ----------
async function needs_setup(pool) {
  const r = await pool.query('SELECT count(*)::int AS n FROM users');
  return r.rows[0].n === 0;
}
// Creates the first supervisor (only while no users exist) and loads sample parts.
async function setup(pool, input) {
  input = input || {};
  const u = validate_new_user(Object.assign({}, input, { role: R.EN_SUPERVISOR }));
  const hash = await auth.hash_password(input.password);
  return tx(pool, async (c) => {
    await c.query('LOCK TABLE users IN EXCLUSIVE MODE');
    const n = await c.query('SELECT count(*)::int AS n FROM users');
    if (n.rows[0].n > 0) throw new DomainError('FORBIDDEN', 'ตั้งค่าเริ่มต้นไปแล้ว');
    const user_id = new_id('usr');
    await c.query('INSERT INTO users (user_id, display_name, role, username, password_hash) VALUES ($1,$2,$3,$4,$5)', [user_id, u.display_name, R.EN_SUPERVISOR, u.username, hash]);
    if (input.load_sample !== false) {
      const seed = build_seed(Date.now());
      for (const p of seed.parts) {
        await c.query('INSERT INTO parts VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [p.part_id, p.part_code, p.name_th, p.category, p.unit, p.is_active]);
      }
      for (const m of seed.stock_movements.filter((x) => x.movement_type === M.RECEIVE)) {
        await c.query("INSERT INTO stock_movements (movement_id, part_id, location_id, movement_type, qty, reason, created_by) VALUES ($1,$2,$3,'RECEIVE',$4,$5,$6)",
          [new_id('mov'), m.part_id, LOCATION_ID, m.qty, m.reason, user_id]);
      }
    }
    return { user_id };
  });
}

module.exports = {
  DomainError, get_state,
  create_part, update_part, set_part_active,
  create_request, approve_request, reject_request, cancel_request,
  receive_stock, adjust_stock, import_parts_rows,
  create_user, reset_password, set_user_active,
  needs_setup, setup,
};
