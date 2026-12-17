/*
 * remote.js — API-backed store (Phase 3). Same read surface as data.js
 * (sync reads over a cached snapshot from GET /api/state) plus async
 * mutations that call the server and then refresh the snapshot.
 * Business rules live on the server (server/service.js); nothing here is trusted.
 */
(function (root) {
  'use strict';
  const NK = root.NK_DATA;
  const S = root.NK_ENUMS.request_status;
  const CSV_COLUMNS = {
    parts: ['part_id', 'part_code', 'name_th', 'category', 'unit', 'is_active'],
    stock_movements: ['movement_id', 'part_id', 'location_id', 'movement_type', 'qty', 'reason', 'request_id', 'created_by', 'created_at'],
    withdrawal_requests: ['request_id', 'part_id', 'qty', 'branch_id', 'job_ref', 'status', 'requested_by', 'form_opened_at', 'requested_at', 'decided_by', 'decided_at', 'reject_reason'],
  };

  async function call(method, path, body) {
    let r;
    try {
      r = await fetch('/api/' + path, {
        method, credentials: 'same-origin', cache: 'no-store',
        headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Nokluang': '1' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new NK.DomainError('NETWORK', 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
    }
    let data = {};
    try { data = await r.json(); } catch (e) { /* non-JSON */ }
    if (!r.ok) {
      const err = data.error || {};
      throw new NK.DomainError(err.code || 'SERVER_ERROR', err.message || 'ระบบขัดข้อง กรุณาลองใหม่', err.details);
    }
    return data;
  }

  function create_remote_store() {
    let s = null; // snapshot
    let me = null;

    const not_found = (what) => { throw new NK.DomainError('NOT_FOUND', 'ไม่พบ' + what); };
    async function refresh() { s = await call('GET', 'state'); me = s.me; return s; }
    async function mutate(method, path, body) { const out = await call(method, path, body); await refresh(); return out; }

    // ---------- session ----------
    async function boot() {
      const r = await call('GET', 'me');
      me = r.user;
      if (me) await refresh();
      return { user: me, needs_setup: r.needs_setup };
    }
    async function login(username, password) { const r = await call('POST', 'login', { username, password }); me = r.user; await refresh(); return me; }
    async function setup(input) { const r = await call('POST', 'setup', input); me = r.user; await refresh(); return me; }
    async function logout() { try { await call('POST', 'logout', {}); } finally { me = null; s = null; } }

    // ---------- reads (sync) ----------
    const list_users = () => s.users.slice();
    const get_user = (id) => s.users.find((u) => u.user_id === id) || not_found('ผู้ใช้');
    const list_branches = () => s.branches.slice();
    const list_stock_locations = () => s.stock_locations.slice();
    function search_parts(query, o) {
      o = o || {};
      const q = (query || '').trim().toLowerCase();
      return s.parts.filter((p) => (o.include_inactive || p.is_active) &&
        (!q || p.part_code.toLowerCase().includes(q) || p.name_th.toLowerCase().includes(q)));
    }
    const get_part = (id) => s.parts.find((p) => p.part_id === id) || not_found('อะไหล่');
    const list_balances = () => s.parts.slice();
    function list_requests(actor_id, o) { // server already applied BR-09
      o = o || {};
      const rows = s.withdrawal_requests.filter((r) => !o.status || r.status === o.status).slice();
      rows.sort((a, b) => {
        if (a.status === S.PENDING && b.status === S.PENDING) return String(a.requested_at).localeCompare(String(b.requested_at));
        if (a.status === S.PENDING) return -1;
        if (b.status === S.PENDING) return 1;
        return String(b.decided_at || b.requested_at).localeCompare(String(a.decided_at || a.requested_at));
      });
      return rows;
    }
    const list_movements = (o) => s.stock_movements.filter((m) => !(o && o.part_id) || m.part_id === o.part_id);

    // ---------- mutations (async) ----------
    const create_part = async (_a, f) => get_part((await mutate('POST', 'parts', f)).part_id);
    const update_part = async (_a, id, f) => get_part((await mutate('POST', 'parts/' + encodeURIComponent(id), f)).part_id);
    const set_part_active = (_a, id, v) => mutate('POST', 'parts/' + encodeURIComponent(id) + '/active', { is_active: v });
    const create_request = (_a, input) => mutate('POST', 'requests', input);
    const approve_request = (_a, id) => mutate('POST', 'requests/' + encodeURIComponent(id) + '/approve', {});
    const reject_request = (_a, id, reason) => mutate('POST', 'requests/' + encodeURIComponent(id) + '/reject', { reason });
    const cancel_request = (_a, id) => mutate('POST', 'requests/' + encodeURIComponent(id) + '/cancel', {});
    const receive_stock = (_a, input) => mutate('POST', 'receive', input);
    const adjust_stock = (_a, input) => mutate('POST', 'adjust', input);
    async function import_parts_csv(_a, text) {
      const rows = NK.CSV.parse(text);
      if (rows.length < 2) throw new NK.DomainError('IMPORT_INVALID', 'ไฟล์ CSV ไม่มีข้อมูล');
      const header = rows[0].map((h) => h.trim().replace(/^\uFEFF/, ''));
      for (const need of ['part_code', 'name_th', 'category', 'unit']) {
        if (!header.includes(need)) throw new NK.DomainError('IMPORT_INVALID', 'CSV ต้องมีคอลัมน์ ' + need);
      }
      const recs = rows.slice(1).filter((c) => c.some((x) => x.trim() !== '')).map((c) => {
        const o = {}; header.forEach((h, j) => { o[h] = c[j] != null ? c[j] : ''; }); return o;
      });
      return mutate('POST', 'parts/import', { rows: recs });
    }
    const create_user = (_a, input) => mutate('POST', 'users', input);
    const reset_password = (_a, id, password) => mutate('POST', 'users/' + encodeURIComponent(id) + '/password', { password });
    const set_user_active = (_a, id, v) => mutate('POST', 'users/' + encodeURIComponent(id) + '/active', { is_active: v });

    // ---------- export (from snapshot) ----------
    function export_json() {
      const out = { app: 'nokluang-parts', schema_version: 1, exported_at: new Date().toISOString() };
      for (const k of ['branches', 'parts', 'stock_locations', 'stock_movements', 'withdrawal_requests']) out[k] = s[k];
      out.users = s.users.map((u) => ({ user_id: u.user_id, display_name: u.display_name, role: u.role }));
      return JSON.stringify(out, null, 2);
    }
    const export_csv = (entity) => NK.CSV.stringify(CSV_COLUMNS[entity], s[entity]);

    return {
      is_remote: true, boot, login, setup, logout, refresh, me: () => me,
      list_users, get_user, list_branches, list_stock_locations,
      search_parts, get_part, list_balances, list_requests, list_movements,
      create_part, update_part, set_part_active,
      create_request, approve_request, reject_request, cancel_request,
      receive_stock, adjust_stock, import_parts_csv,
      create_user, reset_password, set_user_active,
      export_json, export_csv, CSV_COLUMNS,
    };
  }

  root.NK_REMOTE = Object.freeze({ create_remote_store });
})(typeof globalThis !== 'undefined' ? globalThis : this);
