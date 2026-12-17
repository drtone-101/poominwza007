/*
 * data.js — the ONLY data-access module (PRD 14: separate from UI).
 * All business rules BR-01..BR-11 are enforced here, never in the UI,
 * so the store can later be swapped for an API with the same surface.
 *
 * Persistence: one localStorage key per device (NFR-06). Every mutation
 * reloads from storage first, so two tabs on one device do not overwrite
 * each other (edge cases 1 and 5).
 */
(function (root) {
  'use strict';
  const IS_NODE = typeof module !== 'undefined' && module.exports;
  const ENUMS = IS_NODE ? require('./enums.js') : root.NK_ENUMS;
  const SEED = IS_NODE ? require('./seed.js') : root.NK_SEED;

  const R = ENUMS.role, S = ENUMS.request_status, M = ENUMS.movement_type;
  const SCHEMA_VERSION = 1;
  const STORAGE_KEY = 'nokluang_parts_v1';
  const ENTITY_KEYS = ['users', 'branches', 'parts', 'stock_locations', 'stock_movements', 'withdrawal_requests'];

  class DomainError extends Error {
    constructor(code, message, details) {
      super(message);
      this.name = 'DomainError';
      this.code = code;
      this.details = details || null;
    }
  }

  // ---------- helpers ----------
  const is_positive_int = (n) => typeof n === 'number' && Number.isInteger(n) && n > 0;
  const is_non_negative_int = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
  const to_number = (v) => (typeof v === 'string' ? (v.trim() === '' ? NaN : Number(v.trim())) : v);
  const clean = (v) => (typeof v === 'string' ? v.trim() : v);
  const clone = (o) => JSON.parse(JSON.stringify(o));

  function memory_storage() {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  }

  function create_store(opts) {
    opts = opts || {};
    const storage = opts.storage || memory_storage();
    const now = opts.now || (() => Date.now());
    let seq = 0;
    const new_id = opts.new_id || ((prefix) =>
      prefix + '_' + now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 6));

    let state = null;

    function seed_state() {
      return Object.assign({ schema_version: SCHEMA_VERSION }, SEED.build_seed(now()));
    }
    function load() {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) { state = seed_state(); save(); return state; }
      try { state = JSON.parse(raw); }
      catch (e) { throw new DomainError('STORAGE_CORRUPT', 'ข้อมูลในเครื่องเสียหาย กรุณานำเข้าไฟล์สำรอง (Import)'); }
      return state;
    }
    function save() { storage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    function fresh() { return load(); }

    // ---------- lookups ----------
    function get_user(user_id) {
      const u = fresh().users.find((x) => x.user_id === user_id);
      if (!u) throw new DomainError('USER_NOT_FOUND', 'ไม่พบผู้ใช้');
      return u;
    }
    function require_role(actor_id, roles, action_th) {
      const u = get_user(actor_id);
      if (!roles.includes(u.role)) {
        throw new DomainError('FORBIDDEN', 'บทบาท "' + ENUMS.labels.role[u.role] + '" ไม่มีสิทธิ์' + action_th);
      }
      return u;
    }
    const require_supervisor = (actor_id, action_th) => require_role(actor_id, [R.EN_SUPERVISOR], action_th); // BR-07

    function find_part(part_id) {
      const p = state.parts.find((x) => x.part_id === part_id);
      if (!p) throw new DomainError('PART_NOT_FOUND', 'ไม่พบอะไหล่');
      return p;
    }
    function find_request(request_id) {
      const r = state.withdrawal_requests.find((x) => x.request_id === request_id);
      if (!r) throw new DomainError('REQUEST_NOT_FOUND', 'ไม่พบคำขอเบิก');
      return r;
    }
    function default_location_id() { return state.stock_locations[0].location_id; }

    // stock_balance is derived (PRD 11): on_hand from movements, reserved from PENDING requests.
    function compute_balance(part_id, location_id) {
      location_id = location_id || default_location_id();
      let on_hand = 0;
      for (const m of state.stock_movements) {
        if (m.part_id !== part_id || m.location_id !== location_id) continue;
        if (m.movement_type === M.RECEIVE) on_hand += m.qty;
        else if (m.movement_type === M.ISSUE) on_hand -= m.qty;
        else if (m.movement_type === M.ADJUST) on_hand += m.qty; // ADJUST.qty is a signed delta
      }
      let reserved = 0;
      for (const r of state.withdrawal_requests) {
        if (r.part_id === part_id && r.status === S.PENDING) reserved += r.qty;
      }
      return { part_id, location_id, on_hand, reserved, available: on_hand - reserved };
    }
    const with_balance = (p) => Object.assign({}, p, compute_balance(p.part_id));

    // ---------- reads ----------
    function list_users() { return clone(fresh().users); }
    function list_branches() { return clone(fresh().branches); }
    function list_stock_locations() { return clone(fresh().stock_locations); }

    // FR-01 / US-01: partial match on name or code, case-insensitive.
    function search_parts(query, o) {
      o = o || {};
      fresh();
      const q = (query || '').trim().toLowerCase();
      return state.parts
        .filter((p) => o.include_inactive || p.is_active)
        .filter((p) => !q || p.part_code.toLowerCase().includes(q) || p.name_th.toLowerCase().includes(q))
        .sort((a, b) => a.part_code.localeCompare(b.part_code))
        .map(with_balance);
    }
    function get_part(part_id) { fresh(); return with_balance(find_part(part_id)); }
    function list_balances() { return search_parts('', { include_inactive: true }); }

    // BR-09: technicians see only their own requests; supervisor and AC see all.
    function list_requests(actor_id, o) {
      o = o || {};
      const u = get_user(actor_id);
      let rows = state.withdrawal_requests.slice();
      if (u.role === R.EN_TECHNICIAN) rows = rows.filter((r) => r.requested_by === u.user_id);
      if (o.status) rows = rows.filter((r) => r.status === o.status);
      // Pending: oldest first (edge case 2). Others: newest first.
      rows.sort((a, b) => {
        if (a.status === S.PENDING && b.status === S.PENDING) return a.requested_at.localeCompare(b.requested_at);
        if (a.status === S.PENDING) return -1;
        if (b.status === S.PENDING) return 1;
        return (b.decided_at || b.requested_at).localeCompare(a.decided_at || a.requested_at);
      });
      return clone(rows);
    }

    function list_movements(o) {
      o = o || {};
      fresh();
      return clone(state.stock_movements
        .filter((m) => !o.part_id || m.part_id === o.part_id)
        .sort((a, b) => b.created_at.localeCompare(a.created_at)));
    }

    // ---------- M1: part registry (FR-02, US-02) ----------
    function validate_part_fields(f) {
      const out = {
        part_code: clean(f.part_code || ''),
        name_th: clean(f.name_th || ''),
        category: clean(f.category || ''),
        unit: clean(f.unit || ''),
      };
      const missing = [];
      if (!out.part_code) missing.push('รหัส');
      if (!out.name_th) missing.push('ชื่อ');
      if (!out.unit) missing.push('หน่วย');
      if (!out.category) missing.push('หมวด');
      if (missing.length) throw new DomainError('VALIDATION', 'กรุณากรอก ' + missing.join(', '));
      return out;
    }
    function assert_unique_code(code, except_part_id) {
      const dup = state.parts.find((p) => p.part_code.toLowerCase() === code.toLowerCase() && p.part_id !== except_part_id);
      if (dup) throw new DomainError('DUPLICATE_PART_CODE', 'รหัสอะไหล่ "' + code + '" มีอยู่แล้ว (' + dup.name_th + ')');
    }

    function create_part(actor_id, fields) {
      require_supervisor(actor_id, 'เพิ่มอะไหล่');
      const f = validate_part_fields(fields);
      assert_unique_code(f.part_code, null);
      const part = Object.assign({ part_id: new_id('part') }, f, { is_active: true });
      state.parts.push(part);
      save();
      return with_balance(part);
    }

    function update_part(actor_id, part_id, fields) {
      require_supervisor(actor_id, 'แก้ไขทะเบียนอะไหล่');
      const part = find_part(part_id);
      const f = validate_part_fields(Object.assign({}, part, fields));
      assert_unique_code(f.part_code, part_id);
      Object.assign(part, f);
      save();
      return with_balance(part);
    }

    // Edge case 7: cannot deactivate while PENDING requests exist.
    function set_part_active(actor_id, part_id, is_active) {
      require_supervisor(actor_id, 'เปิด/ปิดใช้งานอะไหล่');
      const part = find_part(part_id);
      if (!is_active) {
        const pending = state.withdrawal_requests.filter((r) => r.part_id === part_id && r.status === S.PENDING).length;
        if (pending > 0) {
          throw new DomainError('HAS_PENDING_REQUESTS', 'ปิดใช้งานไม่ได้ ยังมีคำขอรออนุมัติ ' + pending + ' รายการ กรุณาอนุมัติหรือปฏิเสธก่อน');
        }
      }
      part.is_active = !!is_active;
      save();
      return with_balance(part);
    }

    // ---------- M2: withdrawal requests ----------
    // FR-03, FR-04, BR-01, BR-02
    function create_request(actor_id, input) {
      const u = require_role(actor_id, [R.EN_TECHNICIAN], 'ขอเบิก');
      input = input || {};
      const part = find_part(input.part_id);
      if (!part.is_active) throw new DomainError('PART_INACTIVE', 'อะไหล่นี้ถูกปิดใช้งาน เบิกไม่ได้');
      const qty = to_number(input.qty);
      if (!is_positive_int(qty)) throw new DomainError('INVALID_QTY', 'จำนวนต้องเป็นจำนวนเต็มมากกว่า 0');
      if (!input.branch_id) throw new DomainError('BRANCH_REQUIRED', 'กรุณาเลือกสาขา');
      if (!state.branches.some((b) => b.branch_id === input.branch_id)) throw new DomainError('BRANCH_NOT_FOUND', 'ไม่พบสาขาที่เลือก');
      const bal = compute_balance(part.part_id);
      if (qty > bal.available) { // BR-01
        throw new DomainError('INSUFFICIENT_AVAILABLE',
          'จำนวนเกินที่เบิกได้ เหลือ ' + Math.max(bal.available, 0) + ' ' + part.unit, { available: bal.available });
      }
      const requested_at = new Date(now()).toISOString();
      const req = {
        request_id: new_id('req'),
        part_id: part.part_id,
        qty,
        branch_id: input.branch_id,
        job_ref: clean(input.job_ref || '') || null, // optional [A4]
        status: S.PENDING, // BR-02: reserved += qty is implied by PENDING status
        requested_by: u.user_id,
        form_opened_at: input.form_opened_at || requested_at, // FR-10
        requested_at,
        decided_by: null,
        decided_at: null,
        reject_reason: null,
      };
      state.withdrawal_requests.push(req);
      save();
      return clone(req);
    }

    function assert_pending(req) { // BR-06
      if (req.status !== S.PENDING) {
        throw new DomainError('NOT_PENDING', 'คำขอนี้ถูกดำเนินการแล้ว (สถานะ: ' + ENUMS.labels.request_status[req.status] + ')');
      }
    }

    // BR-03
    function approve_request(actor_id, request_id) {
      const u = require_supervisor(actor_id, 'อนุมัติคำขอ');
      const req = find_request(request_id);
      assert_pending(req);
      const bal = compute_balance(req.part_id);
      if (bal.on_hand < req.qty) { // safety net; should not happen while reserve is honoured
        throw new DomainError('INSUFFICIENT_ON_HAND', 'ยอดในคลังไม่พอ (มี ' + bal.on_hand + ')');
      }
      const ts = new Date(now()).toISOString();
      req.status = S.APPROVED;
      req.decided_by = u.user_id;
      req.decided_at = ts;
      state.stock_movements.push({
        movement_id: new_id('mov'), part_id: req.part_id, location_id: default_location_id(),
        movement_type: M.ISSUE, qty: req.qty, reason: 'เบิกตามคำขอ', request_id: req.request_id,
        created_by: u.user_id, created_at: ts,
      });
      save();
      return clone(req);
    }

    // BR-04
    function reject_request(actor_id, request_id, reject_reason) {
      const u = require_supervisor(actor_id, 'ปฏิเสธคำขอ');
      const req = find_request(request_id);
      assert_pending(req);
      const reason = clean(reject_reason || '');
      if (!reason) throw new DomainError('REASON_REQUIRED', 'กรุณาใส่เหตุผลที่ปฏิเสธ');
      req.status = S.REJECTED;
      req.decided_by = u.user_id;
      req.decided_at = new Date(now()).toISOString();
      req.reject_reason = reason;
      save();
      return clone(req);
    }

    // BR-05 (owner only, PENDING only)
    function cancel_request(actor_id, request_id) {
      const u = get_user(actor_id);
      const req = find_request(request_id);
      if (req.requested_by !== u.user_id) throw new DomainError('FORBIDDEN', 'ยกเลิกได้เฉพาะคำขอของตัวเอง');
      assert_pending(req);
      req.status = S.CANCELLED;
      req.decided_by = u.user_id;
      req.decided_at = new Date(now()).toISOString();
      save();
      return clone(req);
    }

    // ---------- M3: receive + adjust ----------
    // FR-07, US-06, BR-11
    function receive_stock(actor_id, input) {
      const u = require_supervisor(actor_id, 'บันทึกรับเข้า');
      input = input || {};
      const part = find_part(input.part_id);
      const qty = to_number(input.qty);
      if (!is_positive_int(qty)) throw new DomainError('INVALID_QTY', 'จำนวนรับเข้าต้องเป็นจำนวนเต็มมากกว่า 0');
      const mov = {
        movement_id: new_id('mov'), part_id: part.part_id, location_id: default_location_id(),
        movement_type: M.RECEIVE, qty, reason: clean(input.reason || '') || 'รับเข้า', request_id: null,
        created_by: u.user_id, created_at: new Date(now()).toISOString(),
      };
      state.stock_movements.push(mov);
      save();
      return clone(mov);
    }

    // FR-08, US-07, BR-08. Input is the counted new on_hand; stored qty = signed delta.
    function adjust_stock(actor_id, input) {
      const u = require_supervisor(actor_id, 'ปรับยอด');
      input = input || {};
      const part = find_part(input.part_id);
      const reason = clean(input.reason || '');
      if (!reason) throw new DomainError('REASON_REQUIRED', 'กรุณาใส่เหตุผลการปรับยอด');
      const new_on_hand = to_number(input.new_on_hand);
      if (!is_non_negative_int(new_on_hand)) throw new DomainError('INVALID_QTY', 'ยอดใหม่ต้องเป็นจำนวนเต็ม 0 ขึ้นไป');
      const bal = compute_balance(part.part_id);
      if (new_on_hand < bal.reserved) {
        throw new DomainError('BELOW_RESERVED', 'ยอดใหม่ต่ำกว่ายอดที่ถูกจอง (' + bal.reserved + ') ไม่ได้ กรุณาจัดการคำขอที่ค้างก่อน');
      }
      const delta = new_on_hand - bal.on_hand;
      if (delta === 0) throw new DomainError('NO_CHANGE', 'ยอดใหม่เท่ากับยอดเดิม ไม่ต้องปรับ');
      const mov = {
        movement_id: new_id('mov'), part_id: part.part_id, location_id: default_location_id(),
        movement_type: M.ADJUST, qty: delta, reason, request_id: null,
        created_by: u.user_id, created_at: new Date(now()).toISOString(),
      };
      state.stock_movements.push(mov);
      save();
      return clone(mov);
    }
    // BR-10: there is deliberately no update/delete function for stock_movements.

    // ---------- FR-12: export / import ----------
    function export_json() {
      fresh();
      return JSON.stringify(Object.assign({ app: 'nokluang-parts', exported_at: new Date(now()).toISOString() }, state), null, 2);
    }

    function validate_snapshot(d) {
      if (!d || typeof d !== 'object') throw new DomainError('IMPORT_INVALID', 'ไฟล์ไม่ใช่ JSON ของระบบนี้');
      for (const k of ENTITY_KEYS) if (!Array.isArray(d[k])) throw new DomainError('IMPORT_INVALID', 'ไฟล์ขาดข้อมูล "' + k + '"');
      if (d.schema_version !== SCHEMA_VERSION) throw new DomainError('IMPORT_INVALID', 'เวอร์ชันข้อมูลไม่ตรง (' + d.schema_version + ')');
      const in_enum = (e, v) => Object.values(e).includes(v);
      if (!d.users.every((u) => u.user_id && u.display_name && in_enum(R, u.role))) throw new DomainError('IMPORT_INVALID', 'ข้อมูลผู้ใช้ไม่ถูกต้อง');
      if (!d.users.some((u) => u.role === R.EN_SUPERVISOR)) throw new DomainError('IMPORT_INVALID', 'ต้องมีหัวหน้างาน EN อย่างน้อย 1 คน');
      if (!d.branches.every((b) => b.branch_id && b.name && in_enum(ENUMS.brand, b.brand))) throw new DomainError('IMPORT_INVALID', 'ข้อมูลสาขาไม่ถูกต้อง');
      if (d.stock_locations.length < 1) throw new DomainError('IMPORT_INVALID', 'ต้องมีคลังอย่างน้อย 1 แห่ง');
      const codes = new Set();
      for (const p of d.parts) {
        if (!p.part_id || !p.part_code || !p.name_th) throw new DomainError('IMPORT_INVALID', 'ข้อมูลอะไหล่ไม่ครบ');
        const c = p.part_code.toLowerCase();
        if (codes.has(c)) throw new DomainError('IMPORT_INVALID', 'รหัสอะไหล่ซ้ำ: ' + p.part_code);
        codes.add(c);
      }
      if (!d.stock_movements.every((m) => m.movement_id && in_enum(M, m.movement_type) && Number.isInteger(m.qty))) throw new DomainError('IMPORT_INVALID', 'ข้อมูล movement ไม่ถูกต้อง');
      if (!d.withdrawal_requests.every((r) => r.request_id && in_enum(S, r.status) && is_positive_int(r.qty))) throw new DomainError('IMPORT_INVALID', 'ข้อมูลคำขอเบิกไม่ถูกต้อง');
    }

    // Full replace from a JSON backup. Supervisor only.
    function import_json(actor_id, text) {
      require_supervisor(actor_id, 'นำเข้าข้อมูล');
      let d;
      try { d = JSON.parse(text); } catch (e) { throw new DomainError('IMPORT_INVALID', 'อ่านไฟล์ JSON ไม่ได้'); }
      validate_snapshot(d);
      const next = { schema_version: SCHEMA_VERSION };
      for (const k of ENTITY_KEYS) next[k] = d[k];
      state = next;
      save();
      return { parts: next.parts.length, stock_movements: next.stock_movements.length, withdrawal_requests: next.withdrawal_requests.length };
    }

    const CSV_COLUMNS = {
      parts: ['part_id', 'part_code', 'name_th', 'category', 'unit', 'is_active'],
      stock_movements: ['movement_id', 'part_id', 'location_id', 'movement_type', 'qty', 'reason', 'request_id', 'created_by', 'created_at'],
      withdrawal_requests: ['request_id', 'part_id', 'qty', 'branch_id', 'job_ref', 'status', 'requested_by', 'form_opened_at', 'requested_at', 'decided_by', 'decided_at', 'reject_reason'],
    };

    function export_csv(entity) {
      const cols = CSV_COLUMNS[entity];
      if (!cols) throw new DomainError('CSV_UNSUPPORTED', 'ไม่รองรับ CSV สำหรับ ' + entity);
      fresh();
      return CSV.stringify(cols, state[entity]);
    }

    // Parts registry upsert by part_code; all-or-nothing. Movements/requests are
    // export-only in CSV because they are append-only history (BR-10).
    function import_parts_csv(actor_id, text) {
      require_supervisor(actor_id, 'นำเข้าทะเบียนอะไหล่');
      const rows = CSV.parse(text);
      if (rows.length < 2) throw new DomainError('IMPORT_INVALID', 'ไฟล์ CSV ไม่มีข้อมูล');
      const header = rows[0].map((h) => h.trim().replace(/^\uFEFF/, ''));
      for (const need of ['part_code', 'name_th', 'category', 'unit']) {
        if (!header.includes(need)) throw new DomainError('IMPORT_INVALID', 'CSV ต้องมีคอลัมน์ ' + need);
      }
      const work = clone(state.parts);
      const errors = [];
      let created = 0, updated = 0;
      const seen = new Set();
      rows.slice(1).forEach((cells, i) => {
        if (cells.every((c) => c.trim() === '')) return;
        const rec = {};
        header.forEach((h, j) => { rec[h] = cells[j] != null ? cells[j] : ''; });
        const line = i + 2;
        try {
          const f = validate_part_fields(rec);
          const key = f.part_code.toLowerCase();
          if (seen.has(key)) throw new DomainError('DUPLICATE_PART_CODE', 'รหัสซ้ำในไฟล์: ' + f.part_code);
          seen.add(key);
          const is_active = rec.is_active === undefined || rec.is_active === '' ? undefined : /^(true|1|yes|y)$/i.test(rec.is_active.trim());
          const existing = work.find((p) => p.part_code.toLowerCase() === key);
          if (existing) {
            Object.assign(existing, f);
            if (is_active !== undefined) existing.is_active = is_active;
            updated++;
          } else {
            work.push(Object.assign({ part_id: new_id('part') }, f, { is_active: is_active === undefined ? true : is_active }));
            created++;
          }
        } catch (e) { errors.push('แถว ' + line + ': ' + e.message); }
      });
      if (errors.length) throw new DomainError('IMPORT_INVALID', 'นำเข้าไม่สำเร็จ ไม่มีการเปลี่ยนแปลง', { errors });
      // Edge case 7 also applies to imports that deactivate parts.
      for (const p of work) {
        if (!p.is_active && state.withdrawal_requests.some((r) => r.part_id === p.part_id && r.status === S.PENDING)) {
          throw new DomainError('HAS_PENDING_REQUESTS', 'ปิดใช้งาน ' + p.part_code + ' ไม่ได้ เพราะมีคำขอรออนุมัติ');
        }
      }
      state.parts = work;
      save();
      return { created, updated };
    }

    function reset_demo() { state = seed_state(); save(); }

    load();
    return Object.freeze({
      // reads
      list_users, get_user, list_branches, list_stock_locations,
      search_parts, get_part, list_balances, list_requests, list_movements,
      // M1
      create_part, update_part, set_part_active,
      // M2
      create_request, approve_request, reject_request, cancel_request,
      // M3
      receive_stock, adjust_stock,
      // FR-12
      export_json, import_json, export_csv, import_parts_csv, CSV_COLUMNS,
      reset_demo,
    });
  }

  // ---------- CSV (RFC 4180) ----------
  const CSV = {
    escape(v) {
      if (v === null || v === undefined) return '';
      const s = String(v);
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    },
    stringify(cols, rows) {
      const lines = [cols.join(',')];
      for (const r of rows) lines.push(cols.map((c) => CSV.escape(r[c])).join(','));
      return '\uFEFF' + lines.join('\r\n') + '\r\n'; // BOM so Excel shows Thai correctly
    },
    parse(text) {
      text = String(text).replace(/^\uFEFF/, '');
      const rows = []; let row = []; let cell = ''; let q = false;
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (q) {
          if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
          else cell += ch;
        } else if (ch === '"') q = true;
        else if (ch === ',') { row.push(cell); cell = ''; }
        else if (ch === '\n' || ch === '\r') {
          if (ch === '\r' && text[i + 1] === '\n') i++;
          row.push(cell); rows.push(row); row = []; cell = '';
        } else cell += ch;
      }
      if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
      return rows;
    },
  };

  const api = Object.freeze({ create_store, memory_storage, DomainError, CSV, STORAGE_KEY, SCHEMA_VERSION });
  if (IS_NODE) module.exports = api;
  else root.NK_DATA = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
