// Run: node --test tests/
// Tests map to PRD section 7 (acceptance criteria) and section 10 (BR-01..BR-11).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { create_store, memory_storage, CSV } = require('../js/data.js');
const E = require('../js/enums.js');

const TECH = 'usr_tech_01', TECH2 = 'usr_tech_02', SUP = 'usr_sup_01', AC = 'usr_ac_01';

function setup() {
  let t = Date.parse('2026-12-17T08:00:00Z');
  const storage = memory_storage();
  const store = create_store({ storage, now: () => t });
  return { store, storage, tick: (ms) => { t += ms; } };
}
const part_by_code = (store, code) => store.search_parts(code, { include_inactive: true }).find((p) => p.part_code === code);
const rejects = (fn, code) => assert.throws(fn, (e) => e.code === code);

// ---------- US-01 / FR-01 ----------
test('US-01 search by partial name or code shows on_hand/reserved/available', () => {
  const { store } = setup();
  const by_code = store.search_parts('hp-00');
  assert.ok(by_code.length >= 3);
  const by_name = store.search_parts('ซีล');
  assert.equal(by_name[0].part_code, 'HP-001');
  for (const k of ['on_hand', 'reserved', 'available']) assert.equal(typeof by_name[0][k], 'number');
  assert.equal(by_name[0].available, by_name[0].on_hand - by_name[0].reserved);
});
test('US-01 no match returns empty list', () => {
  const { store } = setup();
  assert.deepEqual(store.search_parts('ไม่มีของนี้แน่นอน'), []);
});
test('inactive parts hidden from default search', () => {
  const { store } = setup();
  assert.equal(store.search_parts('NZ-900').length, 0);
  assert.equal(store.search_parts('NZ-900', { include_inactive: true }).length, 1);
});

// ---------- US-02 / FR-02 ----------
test('US-02 supervisor can add part; duplicate code rejected (case-insensitive)', () => {
  const { store } = setup();
  const p = store.create_part(SUP, { part_code: 'NEW-1', name_th: 'ทดสอบ', category: 'ไฟฟ้า', unit: 'ตัว' });
  assert.equal(p.is_active, true);
  assert.equal(p.on_hand, 0);
  rejects(() => store.create_part(SUP, { part_code: 'new-1', name_th: 'x', category: 'y', unit: 'z' }), 'DUPLICATE_PART_CODE');
  rejects(() => store.create_part(SUP, { part_code: 'X', name_th: '', category: 'y', unit: 'z' }), 'VALIDATION');
});
test('US-02 supervisor can edit part; editing to an existing code is rejected', () => {
  const { store } = setup();
  const p = part_by_code(store, 'ME-001');
  assert.equal(store.update_part(SUP, p.part_id, { name_th: 'ลูกปืน 6205 ZZ' }).name_th, 'ลูกปืน 6205 ZZ');
  rejects(() => store.update_part(SUP, p.part_id, { part_code: 'HP-001' }), 'DUPLICATE_PART_CODE');
});
test('BR-07 non-supervisor cannot edit registry', () => {
  const { store } = setup();
  for (const who of [TECH, AC]) {
    rejects(() => store.create_part(who, { part_code: 'Z', name_th: 'z', category: 'z', unit: 'z' }), 'FORBIDDEN');
  }
});
test('edge 7 cannot deactivate a part with PENDING requests', () => {
  const { store } = setup();
  const p = part_by_code(store, 'EL-001'); // seed has a pending request
  rejects(() => store.set_part_active(SUP, p.part_id, false), 'HAS_PENDING_REQUESTS');
  const q = part_by_code(store, 'ME-001');
  assert.equal(store.set_part_active(SUP, q.part_id, false).is_active, false);
});

// ---------- US-03 / BR-01 / BR-02 ----------
test('US-03 + BR-02 request creates PENDING and reserves immediately', () => {
  const { store } = setup();
  const p = part_by_code(store, 'WT-001');
  const before = store.get_part(p.part_id);
  const r = store.create_request(TECH, { part_id: p.part_id, qty: 3, branch_id: 'br_wag_01', form_opened_at: '2026-12-17T07:59:00.000Z' });
  assert.equal(r.status, E.request_status.PENDING);
  const after = store.get_part(p.part_id);
  assert.equal(after.reserved, before.reserved + 3);
  assert.equal(after.on_hand, before.on_hand);
  assert.equal(after.available, before.available - 3);
  // FR-10 timestamps
  assert.equal(r.form_opened_at, '2026-12-17T07:59:00.000Z');
  assert.equal(r.requested_at, '2026-12-17T08:00:00.000Z');
  assert.equal(r.job_ref, null); // optional [A4]
});
test('US-03 + BR-01 qty above available is rejected with available shown', () => {
  const { store } = setup();
  const p = part_by_code(store, 'EL-001'); // on_hand 5, reserved 2 -> available 3
  assert.equal(p.available, 3);
  assert.throws(() => store.create_request(TECH, { part_id: p.part_id, qty: 4, branch_id: 'br_wag_01' }),
    (e) => e.code === 'INSUFFICIENT_AVAILABLE' && e.details.available === 3 && /เหลือ 3/.test(e.message));
  assert.equal(store.create_request(TECH, { part_id: p.part_id, qty: 3, branch_id: 'br_wag_01' }).status, 'PENDING');
});
test('US-03 missing branch is rejected', () => {
  const { store } = setup();
  const p = part_by_code(store, 'WT-001');
  rejects(() => store.create_request(TECH, { part_id: p.part_id, qty: 1, branch_id: '' }), 'BRANCH_REQUIRED');
});
test('edge 8 qty must be positive integer (decimal, negative, zero, text)', () => {
  const { store } = setup();
  const p = part_by_code(store, 'WT-001');
  for (const qty of [0, -1, 1.5, '1.5', '', 'abc']) {
    rejects(() => store.create_request(TECH, { part_id: p.part_id, qty, branch_id: 'br_wag_01' }), 'INVALID_QTY');
  }
  assert.equal(store.create_request(TECH, { part_id: p.part_id, qty: '2', branch_id: 'br_wag_01' }).qty, 2);
});
test('edge 1 two technicians race for the last unit: second sees available 0', () => {
  const { store } = setup();
  const p = part_by_code(store, 'ME-002'); // on_hand 1
  store.create_request(TECH, { part_id: p.part_id, qty: 1, branch_id: 'br_wag_01' });
  assert.equal(store.get_part(p.part_id).available, 0);
  assert.throws(() => store.create_request(TECH2, { part_id: p.part_id, qty: 1, branch_id: 'br_qw_01' }),
    (e) => e.code === 'INSUFFICIENT_AVAILABLE' && /เหลือ 0/.test(e.message));
});
test('only technicians create requests; inactive parts cannot be requested', () => {
  const { store } = setup();
  const p = part_by_code(store, 'WT-001');
  rejects(() => store.create_request(AC, { part_id: p.part_id, qty: 1, branch_id: 'br_wag_01' }), 'FORBIDDEN');
  const old = part_by_code(store, 'NZ-900');
  rejects(() => store.create_request(TECH, { part_id: old.part_id, qty: 1, branch_id: 'br_wag_01' }), 'PART_INACTIVE');
});

// ---------- US-04 / BR-03 / BR-04 / BR-06 ----------
test('US-04 + BR-03 approve: APPROVED, ISSUE movement, on_hand and reserved drop', () => {
  const { store, tick } = setup();
  const p = part_by_code(store, 'WT-001');
  const r = store.create_request(TECH, { part_id: p.part_id, qty: 5, branch_id: 'br_qw_01' });
  const mid = store.get_part(p.part_id);
  tick(10 * 60 * 1000);
  const a = store.approve_request(SUP, r.request_id);
  assert.equal(a.status, 'APPROVED');
  assert.equal(a.decided_by, SUP);
  assert.equal(a.decided_at, '2026-12-17T08:10:00.000Z');
  const after = store.get_part(p.part_id);
  assert.equal(after.on_hand, mid.on_hand - 5);
  assert.equal(after.reserved, mid.reserved - 5);
  const issue = store.list_movements({ part_id: p.part_id }).find((m) => m.request_id === r.request_id);
  assert.equal(issue.movement_type, 'ISSUE');
  assert.equal(issue.qty, 5);
  assert.equal(issue.created_by, SUP);
});
test('US-04 + BR-04 reject requires reason; with reason returns reserved', () => {
  const { store } = setup();
  const p = part_by_code(store, 'WT-001');
  const before = store.get_part(p.part_id);
  const r = store.create_request(TECH, { part_id: p.part_id, qty: 2, branch_id: 'br_qw_01' });
  rejects(() => store.reject_request(SUP, r.request_id, '   '), 'REASON_REQUIRED');
  assert.equal(store.get_part(p.part_id).reserved, before.reserved + 2);
  const x = store.reject_request(SUP, r.request_id, 'ใช้ของเดิมได้');
  assert.equal(x.status, 'REJECTED');
  assert.equal(x.reject_reason, 'ใช้ของเดิมได้');
  const after = store.get_part(p.part_id);
  assert.equal(after.reserved, before.reserved);
  assert.equal(after.on_hand, before.on_hand);
});
test('BR-06 / edge 5 cannot approve, reject or cancel twice', () => {
  const { store } = setup();
  const p = part_by_code(store, 'WT-001');
  const r = store.create_request(TECH, { part_id: p.part_id, qty: 1, branch_id: 'br_qw_01' });
  store.approve_request(SUP, r.request_id);
  rejects(() => store.approve_request(SUP, r.request_id), 'NOT_PENDING');
  rejects(() => store.reject_request(SUP, r.request_id, 'x'), 'NOT_PENDING');
  rejects(() => store.cancel_request(TECH, r.request_id), 'NOT_PENDING');
  assert.equal(store.list_movements({ part_id: p.part_id }).filter((m) => m.request_id === r.request_id).length, 1);
});
test('BR-07 technician and AC cannot approve or reject', () => {
  const { store } = setup();
  for (const who of [TECH, AC]) {
    rejects(() => store.approve_request(who, 'req_seed_0003'), 'FORBIDDEN');
    rejects(() => store.reject_request(who, 'req_seed_0003', 'x'), 'FORBIDDEN');
  }
});

// ---------- US-05 / BR-05 ----------
test('US-05 + BR-05 owner cancels PENDING; reserved returned; others cannot', () => {
  const { store } = setup();
  const p = part_by_code(store, 'WT-001');
  const before = store.get_part(p.part_id);
  const r = store.create_request(TECH, { part_id: p.part_id, qty: 2, branch_id: 'br_qw_01' });
  rejects(() => store.cancel_request(TECH2, r.request_id), 'FORBIDDEN');
  rejects(() => store.cancel_request(SUP, r.request_id), 'FORBIDDEN');
  assert.equal(store.cancel_request(TECH, r.request_id).status, 'CANCELLED');
  assert.equal(store.get_part(p.part_id).reserved, before.reserved);
});

// ---------- US-06 / BR-11 ----------
test('US-06 + BR-11 receive creates RECEIVE and increases on_hand; qty must be int > 0', () => {
  const { store } = setup();
  const p = part_by_code(store, 'BR-001');
  const m = store.receive_stock(SUP, { part_id: p.part_id, qty: '4' });
  assert.equal(m.movement_type, 'RECEIVE');
  assert.equal(store.get_part(p.part_id).on_hand, p.on_hand + 4);
  for (const qty of [0, -3, 2.5, '']) rejects(() => store.receive_stock(SUP, { part_id: p.part_id, qty }), 'INVALID_QTY');
  rejects(() => store.receive_stock(TECH, { part_id: p.part_id, qty: 1 }), 'FORBIDDEN');
  rejects(() => store.receive_stock(AC, { part_id: p.part_id, qty: 1 }), 'FORBIDDEN');
});

// ---------- US-07 / BR-08 ----------
test('US-07 adjust with reason creates ADJUST (signed delta) and keeps history', () => {
  const { store } = setup();
  const p = part_by_code(store, 'EL-003'); // on_hand 30
  const m = store.adjust_stock(SUP, { part_id: p.part_id, new_on_hand: 27, reason: 'นับจริงได้ 27' });
  assert.equal(m.movement_type, 'ADJUST');
  assert.equal(m.qty, -3);
  assert.equal(store.get_part(p.part_id).on_hand, 27);
  store.adjust_stock(SUP, { part_id: p.part_id, new_on_hand: 29, reason: 'เจออีก 2' });
  assert.equal(store.get_part(p.part_id).on_hand, 29);
  assert.equal(store.list_movements({ part_id: p.part_id }).filter((x) => x.movement_type === 'ADJUST').length, 2);
});
test('US-07 + BR-08 adjust without reason / below reserved / by non-supervisor fails', () => {
  const { store } = setup();
  const p = part_by_code(store, 'EL-001'); // reserved 2
  rejects(() => store.adjust_stock(SUP, { part_id: p.part_id, new_on_hand: 4, reason: '' }), 'REASON_REQUIRED');
  rejects(() => store.adjust_stock(SUP, { part_id: p.part_id, new_on_hand: 1, reason: 'นับใหม่' }), 'BELOW_RESERVED');
  assert.equal(store.adjust_stock(SUP, { part_id: p.part_id, new_on_hand: 2, reason: 'นับใหม่' }).qty, -3);
  rejects(() => store.adjust_stock(TECH, { part_id: p.part_id, new_on_hand: 3, reason: 'x' }), 'FORBIDDEN');
});

// ---------- US-08 / BR-09 ----------
test('BR-09 technician sees only own requests; supervisor and AC see all', () => {
  const { store } = setup();
  const all = store.list_requests(SUP);
  assert.equal(store.list_requests(AC).length, all.length);
  const mine = store.list_requests(TECH2);
  assert.ok(mine.length > 0 && mine.every((r) => r.requested_by === TECH2));
  assert.ok(mine.length < all.length);
});
test('US-08 AC sees all balances (including inactive) but cannot mutate', () => {
  const { store } = setup();
  assert.equal(store.list_balances().length, store.search_parts('', { include_inactive: true }).length);
  const p = part_by_code(store, 'HP-001');
  rejects(() => store.adjust_stock(AC, { part_id: p.part_id, new_on_hand: 1, reason: 'x' }), 'FORBIDDEN');
  rejects(() => store.import_json(AC, store.export_json()), 'FORBIDDEN');
});
test('edge 2 pending queue sorted oldest first', () => {
  const { store } = setup();
  const pend = store.list_requests(SUP, { status: 'PENDING' });
  for (let i = 1; i < pend.length; i++) assert.ok(pend[i - 1].requested_at <= pend[i].requested_at);
});

// ---------- BR-10 ----------
test('BR-10 store exposes no way to edit or delete movements', () => {
  const { store } = setup();
  const keys = Object.keys(store).filter((k) => /movement/.test(k));
  assert.deepEqual(keys, ['list_movements']);
  const list = store.list_movements();
  list[0].qty = 9999; // returned copies must not affect stored history
  assert.notEqual(store.list_movements()[0].qty, 9999);
});

// ---------- FR-12 export / import ----------
test('FR-12 JSON export -> import round trip restores state', () => {
  const a = setup();
  const p = part_by_code(a.store, 'WT-001');
  a.store.receive_stock(SUP, { part_id: p.part_id, qty: 7 });
  const snap = a.store.export_json();
  const b = setup();
  b.store.import_json(SUP, snap);
  assert.equal(b.store.get_part(p.part_id).on_hand, a.store.get_part(p.part_id).on_hand);
  rejects(() => b.store.import_json(SUP, '{"x":1}'), 'IMPORT_INVALID');
  rejects(() => b.store.import_json(SUP, 'not json'), 'IMPORT_INVALID');
});
test('FR-12 CSV export for parts, movements, requests with header and Thai text', () => {
  const { store } = setup();
  for (const ent of ['parts', 'stock_movements', 'withdrawal_requests']) {
    const rows = CSV.parse(store.export_csv(ent));
    assert.deepEqual(rows[0], store.CSV_COLUMNS[ent]);
    assert.ok(rows.length > 1);
  }
  assert.match(store.export_csv('parts'), /ซีลปั๊มแรงดันสูง/);
});
test('FR-12 parts CSV import upserts by part_code, all-or-nothing', () => {
  const { store } = setup();
  const n = store.search_parts('', { include_inactive: true }).length;
  const ok = 'part_code,name_th,category,unit\nHP-001,"ซีลปั๊ม, รุ่นใหม่",ปั๊มแรงดันสูง,ชุด\nNEW-9,ใหม่,ไฟฟ้า,ตัว\n';
  assert.deepEqual(store.import_parts_csv(SUP, ok), { created: 1, updated: 1 });
  assert.equal(part_by_code(store, 'HP-001').name_th, 'ซีลปั๊ม, รุ่นใหม่');
  assert.equal(store.search_parts('', { include_inactive: true }).length, n + 1);
  const bad = 'part_code,name_th,category,unit\nNEW-10,x,y,z\nNEW-10,dup,y,z\n';
  assert.throws(() => store.import_parts_csv(SUP, bad), (e) => e.code === 'IMPORT_INVALID' && e.details.errors.length === 1);
  assert.equal(part_by_code(store, 'NEW-10'), undefined);
});

// ---------- persistence ----------
test('NFR-06 data persists in storage across store instances', () => {
  const { store, storage } = setup();
  const p = part_by_code(store, 'WT-001');
  store.receive_stock(SUP, { part_id: p.part_id, qty: 1 });
  const again = create_store({ storage });
  assert.equal(again.get_part(p.part_id).on_hand, p.on_hand + 1);
});
test('NFR-03 user entity holds only id, display name and role', () => {
  const { store } = setup();
  for (const u of store.list_users()) assert.deepEqual(Object.keys(u).sort(), ['display_name', 'role', 'user_id']);
});
