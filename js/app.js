/*
 * app.js — UI only. Reads/writes exclusively through NK_DATA store.
 * Hash router, role-based nav (demo role picker; NOT real security, NFR-04).
 */
(function () {
  'use strict';
  const E = window.NK_ENUMS;
  const L = E.labels;
  const R = E.role, S = E.request_status;
  const SESSION_KEY = 'nokluang_parts_session';

  // Remote mode (Phase 3) when js/remote.js is loaded; otherwise local demo (Phase 1).
  const REMOTE = !!window.NK_REMOTE;
  let store;
  let needs_setup = false;
  try {
    store = REMOTE ? window.NK_REMOTE.create_remote_store() : window.NK_DATA.create_store({ storage: window.localStorage });
  } catch (e) {
    document.getElementById('app').innerHTML = '<div class="notice danger">' + esc(e.message) + '</div>';
    return;
  }

  // ---------- utils ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const $ = (sel, el) => (el || document).querySelector(sel);
  const fmt_dt = (iso) => iso ? new Date(iso).toLocaleString('th-TH', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-';
  function fmt_age(iso) {
    const mins = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
    if (mins < 1) return 'เพิ่งส่ง';
    const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
    if (d) return d + ' วัน ' + h + ' ชม.';
    if (h) return h + ' ชม. ' + m + ' นาที';
    return m + ' นาที';
  }
  const user_name = (id) => { const u = store.list_users().find((x) => x.user_id === id); return u ? u.display_name : id; };
  const branch_of = (id) => store.list_branches().find((b) => b.branch_id === id);

  // ---------- icons (thick stroke) ----------
  const ICON = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
    check: '<path d="M4 12.5 9.5 18 20 6"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    inbox: '<path d="M4 13h4l2 3h4l2-3h4"/><path d="M5 5h14l2 8v6H3v-6z"/>',
    sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    wrench: '<path d="M14.5 6.5a4 4 0 0 0 5 5L13 18a2.1 2.1 0 0 1-3-3l6.5-6.5a4 4 0 0 0-5-5l2.5 2.5-1.5 1.5z"/>',
    clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4h6v3H9zM9 12h6M9 16h4"/>',
    db: '<ellipse cx="12" cy="5.5" rx="8" ry="2.5"/><path d="M4 5.5v13c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5v-13M4 12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    warn: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h0"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h0"/>',
    back: '<path d="M15 5 8 12l7 7"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M4 20h16"/>',
    upload: '<path d="M12 16V5M7 10l5-5 5 5M4 20h16"/>',
    history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  };
  const icon = (n) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[n] + '</svg>';

  // ---------- session (demo role picker) ----------
  function current_user() {
    if (REMOTE) return store.me();
    const id = localStorage.getItem(SESSION_KEY);
    if (!id) return null;
    return store.list_users().find((u) => u.user_id === id) || null;
  }
  const set_user = (id) => { if (id) localStorage.setItem(SESSION_KEY, id); else localStorage.removeItem(SESSION_KEY); };

  // ---------- nav per role ----------
  const NAV = {
    [R.EN_TECHNICIAN]: [
      { href: '#/search', label: 'ค้นอะไหล่', icon: 'search' },
      { href: '#/my-requests', label: 'คำขอของฉัน', icon: 'clipboard', badge: 'mine_pending' },
    ],
    [R.EN_SUPERVISOR]: [
      { href: '#/queue', label: 'คิวอนุมัติ', icon: 'check', badge: 'pending' },
      { href: '#/search', label: 'ค้น/ยอด', icon: 'search' },
      { href: '#/receive', label: 'รับเข้า', icon: 'inbox' },
      { href: '#/adjust', label: 'ปรับยอด', icon: 'sliders' },
      { href: '#/more', label: 'เพิ่มเติม', icon: 'menu' },
    ],
    [R.AC]: [
      { href: '#/balances', label: 'ยอดคงเหลือ', icon: 'chart' },
      { href: '#/requests', label: 'คำขอทั้งหมด', icon: 'list' },
      { href: '#/data', label: 'Export', icon: 'db' },
    ],
  };
  const HOME = { [R.EN_TECHNICIAN]: '#/search', [R.EN_SUPERVISOR]: '#/queue', [R.AC]: '#/balances' };

  // Route table: pattern -> { roles, render }
  const ROUTES = [
    ['/search', [R.EN_TECHNICIAN, R.EN_SUPERVISOR], page_search],
    ['/part/:id', [R.EN_TECHNICIAN, R.EN_SUPERVISOR, R.AC], page_part],
    ['/request/:id', [R.EN_TECHNICIAN], page_request_form],
    ['/my-requests', [R.EN_TECHNICIAN], page_my_requests],
    ['/queue', [R.EN_SUPERVISOR], page_queue],
    ['/requests', [R.EN_SUPERVISOR, R.AC], page_all_requests],
    ['/receive', [R.EN_SUPERVISOR], page_receive],
    ['/adjust', [R.EN_SUPERVISOR], page_adjust],
    ['/registry', [R.EN_SUPERVISOR], page_registry],
    ['/registry/:id', [R.EN_SUPERVISOR], page_registry_form],
    ['/balances', [R.EN_SUPERVISOR, R.AC], page_balances],
    ['/data', [R.EN_SUPERVISOR, R.AC], page_data],
    ['/more', [R.EN_SUPERVISOR], page_more],
    ['/users', [R.EN_SUPERVISOR], page_users],
  ];

  function match_route(path) {
    const [p, qs] = path.split('?');
    const query = new URLSearchParams(qs || '');
    for (const [pattern, roles, render] of ROUTES) {
      const a = pattern.split('/'), b = p.split('/');
      if (a.length !== b.length) continue;
      const params = {};
      if (a.every((seg, i) => seg.startsWith(':') ? (params[seg.slice(1)] = decodeURIComponent(b[i]), true) : seg === b[i])) {
        return { roles, render, params, query };
      }
    }
    return null;
  }

  // ---------- render shell ----------
  const app = document.getElementById('app');
  let page_cleanup = null;

  function render() {
    if (page_cleanup) { page_cleanup(); page_cleanup = null; }
    const user = current_user();
    const path = (location.hash || '#/').slice(1);
    if (!user || path === '/login') { render_login(); return; }
    const m = match_route(path);
    if (!m || !m.roles.includes(user.role)) { location.replace(HOME[user.role]); return; }

    const pending = store.list_requests(user.user_id, { status: S.PENDING }).length;
    const badges = { pending, mine_pending: pending };
    const nav = NAV[user.role].map((n) => {
      const active = path === n.href.slice(1) || path.startsWith(n.href.slice(1) + '/') ||
        (n.href === '#/more' && /^\/(registry|data|requests|balances|users)/.test(path)) ||
        (n.href === '#/search' && /^\/(part|request)\//.test(path));
      const b = n.badge && badges[n.badge] ? '<span class="badge">' + badges[n.badge] + '</span>' : '';
      return '<a href="' + n.href + '" class="' + (active ? 'active' : '') + '">' + icon(n.icon) + '<span>' + n.label + '</span>' + b + '</a>';
    }).join('');

    app.innerHTML =
      '<header class="app-header">' + wordmark() +
        '<div class="header-user"><span class="user-chip" title="บทบาทจำลอง (demo)">' + esc(user.display_name) + ' · <b>' + esc(L.role[user.role]) + '</b></span>' +
        '<button class="btn-switch" data-action="switch-role">' + (REMOTE ? 'ออกจากระบบ' : 'เปลี่ยน') + '</button></div>' +
      '</header>' +
      '<nav class="app-nav" aria-label="เมนูหลัก">' + nav + '</nav>' +
      '<main class="app-main" id="page"></main>';
    m.render($('#page'), user, m.params, m.query);
    window.scrollTo(0, 0);
  }

  const wordmark = () => '<div class="wordmark"><span class="bird">นกเหลือง</span><span class="sub">คลังอะไหล่</span></div>';

  function render_login() {
    if (REMOTE) { render_remote_login(); return; }
    const users = store.list_users();
    const groups = [R.EN_TECHNICIAN, R.EN_SUPERVISOR, R.AC].map((role) => {
      const ic = role === R.EN_TECHNICIAN ? 'wrench' : role === R.EN_SUPERVISOR ? 'shield' : 'chart';
      const btns = users.filter((u) => u.role === role).map((u) =>
        '<button class="role-btn" data-action="pick-user" data-id="' + esc(u.user_id) + '">' +
          '<span class="ic">' + icon(ic) + '</span><span><div class="nm">' + esc(u.display_name) + '</div><div class="rl">' + esc(L.role[role]) + '</div></span></button>').join('');
      return '<div class="role-group"><h3>' + esc(L.role[role]) + '</h3>' + btns + '</div>';
    }).join('');
    app.innerHTML =
      '<main class="app-main" style="max-width:560px">' +
        '<div class="login-hero">' + wordmark() + '<p style="margin:8px 0 0;opacity:.9">ระบบคลังอะไหล่กลาง แผนก EN · สาขา WAG และ QW</p></div>' +
        '<div class="notice warn" style="margin-top:12px">' + icon('warn') + '<div><b>โหมดทดลอง (demo):</b> เลือกบทบาทเพื่อทดลองใช้งาน ไม่ใช่การ login จริง ข้อมูลเก็บในเครื่องนี้เท่านั้น</div></div>' +
        '<h2 style="margin-top:20px">เลือกผู้ใช้งาน</h2>' + groups +
      '</main>';
  }

  // ---------- remote login / first-run setup ----------
  function render_remote_login() {
    const setup = needs_setup;
    app.innerHTML =
      '<main class="app-main" style="max-width:480px">' +
        '<div class="login-hero">' + wordmark() + '<p style="margin:8px 0 0;opacity:.9">ระบบคลังอะไหล่กลาง แผนก EN · สาขา WAG และ QW</p></div>' +
        '<form class="card stack" id="lf" novalidate style="margin-top:12px">' +
          (setup
            ? '<h2>ตั้งค่าครั้งแรก</h2><div class="notice info">' + icon('info') + '<div>สร้างบัญชีหัวหน้างาน EN คนแรก หลังจากนี้หน้านี้จะปิดถาวร และการเพิ่มผู้ใช้คนอื่นต้องทำผ่านเมนู "ผู้ใช้งาน"</div></div>' +
              '<label class="field"><span>ชื่อที่แสดง <span class="req">*</span></span><input class="input" name="display_name" maxlength="60" autocomplete="name"></label>'
            : '<h2>เข้าสู่ระบบ</h2>') +
          '<label class="field"><span>ชื่อผู้ใช้ <span class="req">*</span></span><input class="input" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32"></label>' +
          '<label class="field"><span>รหัสผ่าน <span class="req">*</span></span><input class="input" name="password" type="password" autocomplete="' + (setup ? 'new-password' : 'current-password') + '" maxlength="128">' + (setup ? '<div class="hint">อย่างน้อย 8 ตัวอักษร</div>' : '') + '</label>' +
          (setup ? '<label class="field"><span>ยืนยันรหัสผ่าน <span class="req">*</span></span><input class="input" name="password2" type="password" autocomplete="new-password" maxlength="128"></label>' +
            '<label class="row" style="gap:8px"><input type="checkbox" name="load_sample" checked style="width:22px;height:22px"> โหลดรายการอะไหล่ตัวอย่าง (ลบ/แก้ภายหลังได้)</label>' : '') +
          '<div id="lerr"></div>' +
          '<button class="btn btn-primary btn-block btn-lg">' + (setup ? 'สร้างบัญชีและเข้าสู่ระบบ' : 'เข้าสู่ระบบ') + '</button>' +
          (setup ? '' : '<p class="small muted" style="margin:0">ลืมรหัสผ่าน ติดต่อหัวหน้างาน EN เพื่อตั้งรหัสใหม่</p>') +
        '</form></main>';
    $('#lf').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target));
      if (setup && fd.password !== fd.password2) { $('#lerr').innerHTML = '<div class="error-text">รหัสผ่านทั้งสองช่องไม่ตรงกัน</div>'; return; }
      const job = setup
        ? () => store.setup({ display_name: fd.display_name, username: fd.username, password: fd.password, load_sample: !!fd.load_sample })
        : () => store.login(fd.username, fd.password);
      attempt(job).then((u) => {
        if (!u) return;
        needs_setup = false;
        location.hash = HOME[u.role];
        render();
      });
    });
    const first = $('#lf input'); if (first) first.focus();
  }

  // ---------- user management (remote, supervisor) ----------
  function page_users(el, user) {
    const users = store.list_users();
    const role_opts = Object.values(R).map((r) => '<option value="' + r + '">' + esc(L.role[r]) + '</option>').join('');
    el.innerHTML = back_link('#/more', 'เพิ่มเติม') +
      '<div class="page-head"><h1>ผู้ใช้งาน</h1><span class="spacer"></span><button class="btn btn-primary" data-action="add-user">' + icon('plus') + 'เพิ่มผู้ใช้</button></div>' +
      '<div class="notice info" style="margin-bottom:12px">' + icon('info') + '<div>เก็บเฉพาะชื่อที่แสดง ชื่อผู้ใช้ และบทบาท ไม่เก็บเบอร์โทรหรือเลขบัตร</div></div>' +
      '<div class="stack">' + users.map((u) =>
        '<div class="card row" style="justify-content:space-between">' +
          '<div><div class="name" style="font-weight:600">' + esc(u.display_name) + (u.user_id === user.user_id ? ' <span class="chip brand">คุณ</span>' : '') + '</div>' +
          '<div class="small muted mono">' + esc(u.username || '') + ' · ' + esc(L.role[u.role]) + '</div>' +
          (u.is_active ? '' : '<span class="chip inactive">ปิดบัญชี</span>') + '</div>' +
          '<div class="row" style="gap:8px"><button class="btn btn-outline" data-action="reset-pw" data-id="' + u.user_id + '">ตั้งรหัสใหม่</button>' +
          (u.user_id === user.user_id ? '' : '<button class="btn ' + (u.is_active ? 'btn-danger' : 'btn-outline') + '" data-action="toggle-user" data-id="' + u.user_id + '">' + (u.is_active ? 'ปิดบัญชี' : 'เปิดบัญชี') + '</button>') +
          '</div></div>').join('') + '</div>';
    page_actions['add-user'] = () => open_dialog(
      '<h2>เพิ่มผู้ใช้</h2><div class="stack" style="margin-top:12px">' +
      '<label class="field"><span>ชื่อที่แสดง <span class="req">*</span></span><input class="input" name="display_name" maxlength="60"></label>' +
      '<label class="field"><span>ชื่อผู้ใช้ <span class="req">*</span></span><input class="input" name="username" autocapitalize="none" spellcheck="false" maxlength="32"><div class="hint">a-z, 0-9, . _ - ยาว 3-32 ตัว</div></label>' +
      '<label class="field"><span>บทบาท <span class="req">*</span></span><select class="input" name="role">' + role_opts + '</select></label>' +
      '<label class="field"><span>รหัสผ่านเริ่มต้น <span class="req">*</span></span><input class="input" name="password" type="password" autocomplete="new-password" maxlength="128"><div class="hint">อย่างน้อย 8 ตัว แจ้งผู้ใช้ด้วยตัวเอง</div></label></div>' +
      '<div class="actions"><button type="button" class="btn btn-outline" data-close>ยกเลิก</button><button class="btn btn-primary">เพิ่ม</button></div>',
      (fd) => { attempt(() => store.create_user(user.user_id, Object.fromEntries(fd)), 'เพิ่มผู้ใช้แล้ว').then((ok) => { if (ok) render(); }); });
    page_actions['reset-pw'] = (id) => {
      const u = users.find((x) => x.user_id === id);
      open_dialog('<h2>ตั้งรหัสผ่านใหม่</h2><p>' + esc(u.display_name) + ' จะถูกออกจากระบบทุกเครื่อง</p>' +
        '<label class="field"><span>รหัสผ่านใหม่ <span class="req">*</span></span><input class="input" name="password" type="password" autocomplete="new-password" maxlength="128"><div class="hint">อย่างน้อย 8 ตัว</div></label>' +
        '<div class="actions"><button type="button" class="btn btn-outline" data-close>ยกเลิก</button><button class="btn btn-primary">บันทึก</button></div>',
        (fd) => { attempt(() => store.reset_password(user.user_id, id, fd.get('password')), 'ตั้งรหัสผ่านใหม่แล้ว').then((ok) => { if (ok && id === user.user_id) { location.hash = '#/login'; render(); } }); });
    };
    page_actions['toggle-user'] = (id) => {
      const u = users.find((x) => x.user_id === id);
      confirm_dialog((u.is_active ? 'ปิดบัญชี ' : 'เปิดบัญชี ') + u.display_name + '?', u.is_active ? 'ผู้ใช้จะเข้าสู่ระบบไม่ได้และถูกออกจากระบบทันที ประวัติเดิมยังอยู่ครบ' : 'ผู้ใช้จะเข้าสู่ระบบได้อีกครั้ง',
        u.is_active ? 'ปิดบัญชี' : 'เปิดบัญชี', u.is_active ? 'btn-danger' : 'btn-primary',
        () => { attempt(() => store.set_user_active(user.user_id, id, !u.is_active), 'บันทึกแล้ว').then((ok) => { if (ok) render(); }); });
    };
  }

  // ---------- toast + dialog ----------
  function toast(msg, kind) {
    let wrap = $('.toast-wrap');
    if (!wrap) { wrap = document.createElement('div'); wrap.className = 'toast-wrap'; wrap.setAttribute('role', 'status'); document.body.appendChild(wrap); }
    const t = document.createElement('div');
    t.className = 'toast ' + (kind || '');
    t.textContent = msg;
    wrap.appendChild(t);
    setTimeout(() => t.remove(), kind === 'err' ? 4500 : 2800);
  }
  // Runs a store call; shows Thai error on DomainError. Returns result or null.
  // Always returns a Promise of the result (or null on error). Works for sync (local) and async (remote) stores.
  let busy = false;
  function attempt(fn, ok_msg) {
    if (busy) return Promise.resolve(null); // prevent double submit
    busy = true;
    document.body.classList.add('busy');
    return Promise.resolve().then(fn).then((r) => {
      if (ok_msg) toast(ok_msg, 'ok');
      return r === undefined ? true : r;
    }).catch((e) => {
      if (e && e.name === 'DomainError') {
        if (e.code === 'UNAUTHENTICATED') { toast('หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่', 'err'); location.hash = '#/login'; render(); return null; }
        const extra = e.details && e.details.errors ? '\n' + e.details.errors.slice(0, 5).join('\n') : '';
        toast(e.message + extra, 'err');
        return null;
      }
      console.error(e); toast('เกิดข้อผิดพลาด: ' + e.message, 'err'); return null;
    }).finally(() => { busy = false; document.body.classList.remove('busy'); });
  }

  function open_dialog(html, on_submit) {
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = '<form class="dialog" novalidate>' + html + '</form>';
    document.body.appendChild(ov);
    const close = () => ov.remove();
    ov.addEventListener('click', (e) => { if (e.target === ov || e.target.closest('[data-close]')) close(); });
    $('form', ov).addEventListener('submit', (e) => { e.preventDefault(); if (on_submit(new FormData(e.target), ov) !== false) close(); });
    const first = $('textarea, input', ov); if (first) first.focus();
    return close;
  }
  function confirm_dialog(title, body, ok_label, ok_class, on_ok) {
    open_dialog('<h2>' + esc(title) + '</h2><p>' + body + '</p><div class="actions"><button type="button" class="btn btn-outline" data-close>ยกเลิก</button><button class="btn ' + ok_class + '">' + esc(ok_label) + '</button></div>',
      () => on_ok());
  }

  // ---------- shared fragments ----------
  function part_card(p, href) {
    return '<a class="card tap part-card" href="' + href + '">' +
      '<div class="info"><div class="code mono">' + esc(p.part_code) + (p.is_active ? '' : ' <span class="chip inactive">ปิดใช้งาน</span>') + '</div>' +
      '<div class="name">' + esc(p.name_th) + '</div>' +
      '<div class="meta">' + esc(p.category) + ' · ในคลัง ' + p.on_hand + ' · จอง ' + p.reserved + '</div></div>' +
      '<div class="avail ' + (p.available <= 0 ? 'zero' : '') + '"><div class="num mono">' + p.available + '</div><div class="lbl">เบิกได้ (' + esc(p.unit) + ')</div></div></a>';
  }
  function balance_grid(p) {
    return '<div class="balance-grid">' +
      '<div class="cell main ' + (p.available <= 0 ? 'zero' : '') + '"><div class="num mono">' + p.available + '</div><div class="lbl">เบิกได้</div></div>' +
      '<div class="cell"><div class="num mono">' + p.on_hand + '</div><div class="lbl">ในคลัง</div></div>' +
      '<div class="cell"><div class="num mono">' + p.reserved + '</div><div class="lbl">ถูกจอง</div></div></div>';
  }
  const empty = (ic, title, sub) => '<div class="card empty">' + icon(ic) + '<div class="title">' + esc(title) + '</div>' + (sub ? '<div>' + sub + '</div>' : '') + '</div>';
  const back_link = (href, label) => '<a class="btn btn-ghost" href="' + href + '" style="padding-left:0">' + icon('back') + esc(label) + '</a>';

  function request_card(r, user, mode) {
    const p = store.get_part(r.part_id);
    const br = branch_of(r.branch_id);
    const age_min = (Date.now() - Date.parse(r.requested_at)) / 60000;
    const rows = [
      ['สาขา', br ? esc(br.name) + ' <span class="chip brand">' + esc(br.brand) + '</span>' : esc(r.branch_id)],
      ['เลขงาน', r.job_ref ? esc(r.job_ref) : '<span class="muted">-</span>'],
    ];
    if (mode !== 'mine') rows.unshift(['ผู้ขอ', esc(user_name(r.requested_by))]);
    rows.push(['ส่งเมื่อ', fmt_dt(r.requested_at)]);
    if (r.status === S.PENDING) rows.push(['รอมาแล้ว', '<span class="age ' + (age_min > 120 ? 'old' : '') + '">' + fmt_age(r.requested_at) + '</span>']);
    else rows.push([r.status === S.CANCELLED ? 'ยกเลิกเมื่อ' : 'ตัดสินเมื่อ', fmt_dt(r.decided_at) + (r.status !== S.CANCELLED ? ' โดย ' + esc(user_name(r.decided_by)) : '')]);

    let actions = '';
    if (r.status === S.PENDING && mode === 'queue') {
      actions = '<div class="actions"><button class="btn btn-danger" data-action="reject" data-id="' + r.request_id + '">' + icon('x') + 'ปฏิเสธ</button>' +
        '<button class="btn btn-ok" data-action="approve" data-id="' + r.request_id + '">' + icon('check') + 'อนุมัติ</button></div>';
      if (p.on_hand < r.qty) actions = '<div class="notice danger" style="margin-top:8px">' + icon('warn') + 'ยอดในคลังไม่พอสำหรับคำขอนี้ (มี ' + p.on_hand + ')</div>' + actions;
    } else if (r.status === S.PENDING && mode === 'mine' && r.requested_by === user.user_id) {
      actions = '<div class="actions"><button class="btn btn-danger" data-action="cancel" data-id="' + r.request_id + '">ยกเลิกคำขอ</button></div>';
    }
    return '<div class="card req-card">' +
      '<div class="top"><div><div class="small muted mono">' + esc(p.part_code) + '</div><h3>' + esc(p.name_th) + '</h3></div>' +
      '<div style="text-align:right"><div class="qty mono">' + r.qty + ' <span class="small">' + esc(p.unit) + '</span></div><span class="chip ' + r.status + '">' + L.request_status[r.status] + '</span></div></div>' +
      '<dl>' + rows.map((x) => '<dt>' + x[0] + '</dt><dd>' + x[1] + '</dd>').join('') + '</dl>' +
      (r.reject_reason ? '<div class="reason-box"><b>เหตุผลที่ปฏิเสธ:</b> ' + esc(r.reject_reason) + '</div>' : '') +
      actions + '</div>';
  }

  // Part picker used by receive/adjust.
  function part_picker(container, selected_id, on_pick) {
    function draw(q) {
      if (selected_id) {
        const p = store.get_part(selected_id);
        container.innerHTML = '<label class="field"><span>อะไหล่ <span class="req">*</span></span></label>' +
          '<div class="card part-card" style="box-shadow:none;border:1.5px solid var(--drt-blue)"><div class="info"><div class="code mono">' + esc(p.part_code) + '</div><div class="name">' + esc(p.name_th) + '</div>' +
          '<div class="meta">ในคลัง ' + p.on_hand + ' · จอง ' + p.reserved + ' · เบิกได้ ' + p.available + ' ' + esc(p.unit) + '</div></div>' +
          '<button type="button" class="btn btn-outline" data-pick-clear>เปลี่ยน</button></div>';
        $('[data-pick-clear]', container).onclick = () => { selected_id = null; on_pick(null); draw(''); };
        return;
      }
      const list = q ? store.search_parts(q, { include_inactive: true }).slice(0, 8) : [];
      container.innerHTML = '<label class="field"><span>อะไหล่ <span class="req">*</span></span>' +
        '<div class="search-box">' + icon('search') + '<input class="input" data-pick-q placeholder="พิมพ์ชื่อหรือรหัสอะไหล่" value="' + esc(q) + '" autocomplete="off"></div></label>' +
        (q ? (list.length ? '<div class="pick-list">' + list.map((p) => '<button type="button" data-pick="' + p.part_id + '"><span><span class="mono muted small">' + esc(p.part_code) + '</span> ' + esc(p.name_th) + '</span><span class="mono">' + p.on_hand + ' ' + esc(p.unit) + '</span></button>').join('') + '</div>'
          : '<div class="hint">ไม่พบอะไหล่</div>') : '');
      const inp = $('[data-pick-q]', container);
      inp.oninput = () => { const v = inp.value; draw(v); const n = $('[data-pick-q]', container); n.focus(); n.setSelectionRange(v.length, v.length); };
      container.querySelectorAll('[data-pick]').forEach((b) => { b.onclick = () => { selected_id = b.dataset.pick; on_pick(selected_id); draw(''); }; });
    }
    draw('');
  }

  // ---------- pages ----------
  // US-01: search
  function page_search(el, user, params, query) {
    let q = query.get('q') || '';
    el.innerHTML = '<div class="page-head"><h1>ค้นหาอะไหล่</h1></div>' +
      '<div class="search-box">' + icon('search') + '<input class="input" id="q" type="search" inputmode="search" placeholder="พิมพ์ชื่อหรือรหัส เช่น ซีล, HP-001" value="' + esc(q) + '" autocomplete="off" aria-label="ค้นหาอะไหล่"></div>' +
      '<div id="results" class="stack" style="margin-top:12px"></div>';
    const draw = () => {
      const list = store.search_parts(q, { include_inactive: user.role === R.EN_SUPERVISOR });
      $('#results').innerHTML = list.length
        ? '<div class="small muted">' + list.length + ' รายการ</div>' + list.map((p) => part_card(p, '#/part/' + p.part_id)).join('')
        : empty('box', 'ไม่พบอะไหล่', 'ลองค้นด้วยคำอื่น หรือรหัสบางส่วน');
    };
    $('#q').addEventListener('input', (e) => { q = e.target.value; history.replaceState(null, '', '#/search' + (q ? '?q=' + encodeURIComponent(q) : '')); draw(); });
    draw();
  }

  function page_part(el, user, params) {
    let p;
    try { p = store.get_part(params.id); } catch (e) { el.innerHTML = empty('box', 'ไม่พบอะไหล่'); return; }
    const can_request = user.role === R.EN_TECHNICIAN && p.is_active;
    let html = back_link(user.role === R.AC ? '#/balances' : '#/search', 'กลับ') +
      '<div class="card stack"><div><div class="small muted mono">' + esc(p.part_code) + (p.is_active ? '' : ' <span class="chip inactive">ปิดใช้งาน</span>') + '</div>' +
      '<h1>' + esc(p.name_th) + '</h1><div class="muted">' + esc(p.category) + ' · หน่วย: ' + esc(p.unit) + ' · คลังกลาง</div></div>' + balance_grid(p);
    if (can_request) {
      html += p.available > 0
        ? '<a class="btn btn-accent btn-block btn-lg" href="#/request/' + p.part_id + '">' + icon('clipboard') + 'ขอเบิก</a>'
        : '<div class="notice danger">' + icon('warn') + '<div>ของหมด เบิกได้ 0 ' + esc(p.unit) + ' แจ้งหัวหน้างาน EN</div></div>';
    }
    if (user.role === R.EN_SUPERVISOR) {
      html += '<div class="row"><a class="btn btn-primary" style="flex:1" href="#/receive?part=' + p.part_id + '">' + icon('inbox') + 'รับเข้า</a>' +
        '<a class="btn btn-outline" style="flex:1" href="#/adjust?part=' + p.part_id + '">' + icon('sliders') + 'ปรับยอด</a>' +
        '<a class="btn btn-ghost" href="#/registry/' + p.part_id + '">' + icon('edit') + 'แก้ทะเบียน</a></div>';
    }
    html += '</div>';
    if (user.role !== R.EN_TECHNICIAN) {
      const movs = store.list_movements({ part_id: p.part_id });
      html += '<div class="card" style="margin-top:12px"><h2>' + icon('history').replace('<svg', '<svg style="width:20px;height:20px;vertical-align:-3px"') + ' ประวัติความเคลื่อนไหว</h2>' +
        (movs.length ? movs.map((m) => {
          const delta = m.movement_type === 'ISSUE' ? -m.qty : m.qty;
          return '<div class="history-item"><div><span class="chip ' + m.movement_type + '">' + L.movement_type[m.movement_type] + '</span> ' +
            '<div class="small">' + esc(m.reason || '') + '</div><div class="small muted">' + fmt_dt(m.created_at) + ' · ' + esc(user_name(m.created_by)) + '</div></div>' +
            '<div class="delta mono ' + (delta >= 0 ? 'pos' : 'neg') + '">' + (delta > 0 ? '+' : '') + delta + '</div></div>';
        }).join('') : '<p class="muted">ยังไม่มีความเคลื่อนไหว</p>') + '</div>';
    }
    el.innerHTML = html;
  }

  // US-03: request form. form_opened_at captured on render (FR-10).
  function page_request_form(el, user, params) {
    let p;
    try { p = store.get_part(params.id); } catch (e) { el.innerHTML = empty('box', 'ไม่พบอะไหล่'); return; }
    const form_opened_at = new Date().toISOString();
    const branches = store.list_branches();
    const opts = Object.values(E.brand).map((b) =>
      '<optgroup label="' + esc(L.brand[b]) + '">' + branches.filter((x) => x.brand === b).map((x) => '<option value="' + x.branch_id + '">' + esc(x.name) + '</option>').join('') + '</optgroup>').join('');
    el.innerHTML = back_link('#/part/' + p.part_id, 'กลับ') +
      '<form class="card stack" id="f" novalidate>' +
        '<div><h1>ขอเบิกอะไหล่</h1></div>' +
        '<div class="card part-card" style="box-shadow:none;background:var(--drt-gray)"><div class="info"><div class="code mono">' + esc(p.part_code) + '</div><div class="name">' + esc(p.name_th) + '</div></div>' +
        '<div class="avail ' + (p.available <= 0 ? 'zero' : '') + '"><div class="num mono" id="avail">' + p.available + '</div><div class="lbl">เบิกได้ (' + esc(p.unit) + ')</div></div></div>' +
        '<label class="field"><span>จำนวน (' + esc(p.unit) + ') <span class="req">*</span></span>' +
          '<div class="stepper"><button type="button" class="btn-icon" data-step="-1" aria-label="ลด">−</button>' +
          '<input class="input mono" name="qty" id="qty" type="number" inputmode="numeric" min="1" step="1" value="1" aria-label="จำนวน">' +
          '<button type="button" class="btn-icon" data-step="1" aria-label="เพิ่ม">+</button></div><div id="qty_err"></div></label>' +
        '<label class="field"><span>สาขา <span class="req">*</span></span><select class="input" name="branch_id" id="branch"><option value="">— เลือกสาขา —</option>' + opts + '</select><div id="br_err"></div></label>' +
        '<label class="field"><span>เลขงาน <span class="muted small">(ไม่บังคับ)</span></span><input class="input" name="job_ref" maxlength="40" placeholder="เช่น JOB-1234" autocomplete="off"></label>' +
        '<button class="btn btn-accent btn-block btn-lg" id="submit">' + icon('check') + 'ส่งคำขอเบิก</button>' +
      '</form>';
    const qty = $('#qty');
    const validate = () => {
      const v = Number(qty.value), cur = store.get_part(p.part_id);
      $('#avail').textContent = cur.available;
      let msg = '';
      if (!Number.isInteger(v) || v <= 0) msg = 'จำนวนต้องเป็นจำนวนเต็มมากกว่า 0';
      else if (v > cur.available) msg = 'จำนวนเกินที่เบิกได้ เหลือ ' + Math.max(cur.available, 0) + ' ' + cur.unit; // BR-01
      $('#qty_err').innerHTML = msg ? '<div class="error-text">' + esc(msg) + '</div>' : '';
      qty.classList.toggle('invalid', !!msg);
      return !msg;
    };
    el.querySelectorAll('[data-step]').forEach((b) => b.onclick = () => { qty.value = Math.max(1, (parseInt(qty.value, 10) || 0) + Number(b.dataset.step)); validate(); });
    qty.addEventListener('input', validate);
    $('#branch').addEventListener('change', () => { $('#br_err').innerHTML = ''; $('#branch').classList.remove('invalid'); });
    validate();
    $('#f').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      if (!fd.get('branch_id')) { $('#br_err').innerHTML = '<div class="error-text">กรุณาเลือกสาขา</div>'; $('#branch').classList.add('invalid'); }
      attempt(() => store.create_request(user.user_id, {
        part_id: p.part_id, qty: fd.get('qty'), branch_id: fd.get('branch_id'), job_ref: fd.get('job_ref'), form_opened_at,
      }), 'ส่งคำขอแล้ว รอหัวหน้าอนุมัติ').then((r) => {
        if (r) location.hash = '#/my-requests';
        else if (document.getElementById('qty')) validate();
      });
    });
  }

  // US-05 + FR-11: my requests
  function page_my_requests(el, user) {
    let filter = 'ALL';
    const draw = () => {
      let list = store.list_requests(user.user_id);
      const n_pending = list.filter((r) => r.status === S.PENDING).length;
      if (filter === 'PENDING') list = list.filter((r) => r.status === S.PENDING);
      if (filter === 'DONE') list = list.filter((r) => r.status !== S.PENDING);
      el.innerHTML = '<div class="page-head"><h1>คำขอของฉัน</h1></div>' +
        '<div class="segmented" style="margin-bottom:12px">' +
          [['ALL', 'ทั้งหมด'], ['PENDING', 'รออนุมัติ (' + n_pending + ')'], ['DONE', 'ดำเนินการแล้ว']].map((x) => '<button data-filter="' + x[0] + '" class="' + (filter === x[0] ? 'on' : '') + '">' + x[1] + '</button>').join('') + '</div>' +
        '<div class="stack">' + (list.length ? list.map((r) => request_card(r, user, 'mine')).join('') : empty('clipboard', 'ยังไม่มีคำขอ', '<a href="#/search">ค้นอะไหล่เพื่อขอเบิก</a>')) + '</div>';
      el.querySelectorAll('[data-filter]').forEach((b) => b.onclick = () => { filter = b.dataset.filter; draw(); });
    };
    draw();
    page_actions.cancel = (id) => confirm_dialog('ยกเลิกคำขอนี้?', 'ยอดที่จองไว้จะถูกคืนให้คนอื่นเบิกได้', 'ยืนยันยกเลิก', 'btn-danger', () => {
      attempt(() => store.cancel_request(user.user_id, id), 'ยกเลิกคำขอแล้ว').then((ok) => { if (ok) render(); });
    });
  }

  // US-04 + FR-11 + edge 2: approval queue, oldest first, with age
  function page_queue(el, user) {
    const list = store.list_requests(user.user_id, { status: S.PENDING });
    el.innerHTML = '<div class="page-head"><h1>คิวอนุมัติ</h1><span class="chip PENDING">' + list.length + ' รายการ</span><span class="spacer"></span><a class="btn btn-ghost" href="#/requests">' + icon('list') + 'ดูคำขอทั้งหมด</a></div>' +
      (list.length ? '<p class="small muted" style="margin-top:0">เรียงจากค้างนานที่สุดก่อน</p><div class="grid-2">' + list.map((r) => request_card(r, user, 'queue')).join('') + '</div>'
        : empty('check', 'ไม่มีคำขอค้าง', 'คำขอใหม่จะแสดงที่นี่'));
    bind_decisions(user);
  }
  function bind_decisions(user) {
    page_actions.approve = (id) => {
      const r = store.list_requests(user.user_id).find((x) => x.request_id === id);
      const p = store.get_part(r.part_id);
      confirm_dialog('อนุมัติคำขอ?', 'ตัดยอด <b>' + esc(p.name_th) + '</b> จำนวน <b>' + r.qty + ' ' + esc(p.unit) + '</b> ให้ ' + esc(user_name(r.requested_by)), 'อนุมัติ', 'btn-ok', () => {
        attempt(() => store.approve_request(user.user_id, id), 'อนุมัติแล้ว ตัดยอดเรียบร้อย').then(() => render());
      });
    };
    page_actions.reject = (id) => {
      open_dialog('<h2>ปฏิเสธคำขอ</h2><label class="field" style="margin-top:12px"><span>เหตุผล <span class="req">*</span></span><textarea class="input" name="reason" placeholder="เช่น ใช้ของเดิมซ่อมได้ก่อน"></textarea><div data-err></div></label>' +
        '<div class="actions"><button type="button" class="btn btn-outline" data-close>ยกเลิก</button><button class="btn btn-danger" style="background:var(--danger);color:#fff">ยืนยันปฏิเสธ</button></div>',
      (fd, ov) => {
        if (!String(fd.get('reason') || '').trim()) { $('[data-err]', ov).innerHTML = '<div class="error-text">กรุณาใส่เหตุผลที่ปฏิเสธ</div>'; return false; }
        attempt(() => store.reject_request(user.user_id, id, fd.get('reason')), 'ปฏิเสธคำขอแล้ว คืนยอดจอง').then(() => render());
      });
    };
  }

  function page_all_requests(el, user) {
    let filter = '';
    const draw = () => {
      const list = store.list_requests(user.user_id, filter ? { status: filter } : {});
      el.innerHTML = (user.role === R.EN_SUPERVISOR ? back_link('#/queue', 'คิวอนุมัติ') : '') +
        '<div class="page-head"><h1>คำขอเบิกทั้งหมด</h1>' + (user.role === R.AC ? '<span class="chip CANCELLED">อ่านอย่างเดียว</span>' : '') + '<span class="spacer"></span>' +
        '<select class="input" id="st" style="width:auto"><option value="">ทุกสถานะ</option>' + Object.values(S).map((s) => '<option value="' + s + '"' + (filter === s ? ' selected' : '') + '>' + L.request_status[s] + '</option>').join('') + '</select></div>' +
        (list.length ? '<div class="grid-2">' + list.map((r) => request_card(r, user, user.role === R.EN_SUPERVISOR ? 'queue' : 'readonly')).join('') + '</div>' : empty('list', 'ไม่มีคำขอ'));
      $('#st').onchange = (e) => { filter = e.target.value; draw(); };
    };
    draw();
    if (user.role === R.EN_SUPERVISOR) bind_decisions(user);
  }

  // US-06: receive
  function page_receive(el, user, params, query) {
    let part_id = query.get('part');
    el.innerHTML = '<div class="page-head"><h1>บันทึกรับเข้า</h1></div>' +
      '<form class="card stack" id="f" novalidate><div id="picker"></div>' +
        '<label class="field"><span>จำนวนที่รับเข้า <span class="req">*</span></span><input class="input mono" name="qty" type="number" inputmode="numeric" min="1" step="1" placeholder="0"><div class="hint">จำนวนเต็มมากกว่า 0</div></label>' +
        '<label class="field"><span>หมายเหตุ / ที่มา <span class="muted small">(ไม่บังคับ)</span></span><input class="input" name="reason" maxlength="120" placeholder="เช่น ของเข้าจากการสั่งซื้อรอบ ธ.ค."></label>' +
        '<button class="btn btn-primary btn-block btn-lg">' + icon('inbox') + 'บันทึกรับเข้า</button></form>';
    part_picker($('#picker'), part_id, (id) => { part_id = id; });
    $('#f').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!part_id) { toast('กรุณาเลือกอะไหล่', 'err'); return; }
      const fd = new FormData(e.target);
      attempt(() => store.receive_stock(user.user_id, { part_id, qty: fd.get('qty'), reason: fd.get('reason') }), 'บันทึกรับเข้าแล้ว')
        .then((ok) => { if (ok) location.hash = '#/part/' + part_id; });
    });
  }

  // US-07: adjust (enter counted quantity + reason)
  function page_adjust(el, user, params, query) {
    let part_id = query.get('part');
    el.innerHTML = '<div class="page-head"><h1>ปรับยอด</h1></div>' +
      '<div class="notice info" style="margin-bottom:12px">' + icon('info') + '<div>ใส่ยอดที่นับได้จริง ระบบจะบันทึกส่วนต่างเป็นรายการ "ปรับยอด" พร้อมเหตุผล (ประวัติแก้หรือลบไม่ได้)</div></div>' +
      '<form class="card stack" id="f" novalidate><div id="picker"></div>' +
        '<label class="field"><span>ยอดในคลังที่นับได้จริง <span class="req">*</span></span><input class="input mono" name="new_on_hand" id="noh" type="number" inputmode="numeric" min="0" step="1"><div id="diff" class="hint"></div></label>' +
        '<label class="field"><span>เหตุผล <span class="req">*</span></span><textarea class="input" name="reason" placeholder="เช่น นับสต็อกประจำเดือน พบของชำรุด 2 ชิ้น"></textarea></label>' +
        '<button class="btn btn-primary btn-block btn-lg">' + icon('sliders') + 'บันทึกปรับยอด</button></form>';
    const show_diff = () => {
      const d = $('#diff');
      if (!part_id || $('#noh').value === '') { d.textContent = ''; return; }
      const p = store.get_part(part_id), v = Number($('#noh').value);
      if (!Number.isInteger(v) || v < 0) { d.innerHTML = '<span class="error-text">ยอดต้องเป็นจำนวนเต็ม 0 ขึ้นไป</span>'; return; }
      if (v < p.reserved) { d.innerHTML = '<span class="error-text">ต่ำกว่ายอดที่ถูกจอง (' + p.reserved + ') ไม่ได้</span>'; return; }
      const delta = v - p.on_hand;
      d.innerHTML = 'ยอดเดิม ' + p.on_hand + ' → ใหม่ ' + v + ' (<b class="delta ' + (delta >= 0 ? 'pos' : 'neg') + '">' + (delta > 0 ? '+' : '') + delta + '</b>)';
    };
    part_picker($('#picker'), part_id, (id) => { part_id = id; show_diff(); });
    $('#noh').addEventListener('input', show_diff);
    $('#f').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!part_id) { toast('กรุณาเลือกอะไหล่', 'err'); return; }
      const fd = new FormData(e.target);
      attempt(() => store.adjust_stock(user.user_id, { part_id, new_on_hand: fd.get('new_on_hand'), reason: fd.get('reason') }), 'ปรับยอดแล้ว')
        .then((ok) => { if (ok) location.hash = '#/part/' + part_id; });
    });
  }

  // US-02: registry
  function page_registry(el, user) {
    let q = '';
    el.innerHTML = back_link('#/more', 'เพิ่มเติม') + '<div class="page-head"><h1>ทะเบียนอะไหล่</h1><span class="spacer"></span><a class="btn btn-primary" href="#/registry/new">' + icon('plus') + 'เพิ่มอะไหล่</a></div>' +
      '<div class="search-box">' + icon('search') + '<input class="input" id="q" type="search" placeholder="ค้นชื่อหรือรหัส"></div><div id="list" class="stack" style="margin-top:12px"></div>';
    const draw = () => {
      const list = store.search_parts(q, { include_inactive: true });
      $('#list').innerHTML = list.length ? list.map((p) => part_card(p, '#/registry/' + p.part_id)).join('') : empty('box', 'ไม่พบอะไหล่');
    };
    $('#q').oninput = (e) => { q = e.target.value; draw(); };
    draw();
  }

  function page_registry_form(el, user, params) {
    const is_new = params.id === 'new';
    let p = null;
    if (!is_new) { try { p = store.get_part(params.id); } catch (e) { el.innerHTML = empty('box', 'ไม่พบอะไหล่'); return; } }
    const v = (k) => esc(p ? p[k] : '');
    const cats = Array.from(new Set(store.search_parts('', { include_inactive: true }).map((x) => x.category))).sort();
    const units = Array.from(new Set(store.search_parts('', { include_inactive: true }).map((x) => x.unit))).sort();
    el.innerHTML = back_link('#/registry', 'ทะเบียนอะไหล่') +
      '<form class="card stack" id="f" novalidate><h1>' + (is_new ? 'เพิ่มอะไหล่ใหม่' : 'แก้ไขอะไหล่') + '</h1>' +
        '<label class="field"><span>รหัสอะไหล่ <span class="req">*</span></span><input class="input mono" name="part_code" value="' + v('part_code') + '" maxlength="30" autocomplete="off"><div class="hint">ห้ามซ้ำกับรหัสที่มีอยู่</div></label>' +
        '<label class="field"><span>ชื่ออะไหล่ <span class="req">*</span></span><input class="input" name="name_th" value="' + v('name_th') + '" maxlength="100"></label>' +
        '<div class="grid-2"><label class="field"><span>หมวด <span class="req">*</span></span><input class="input" name="category" list="cats" value="' + v('category') + '" maxlength="40"></label>' +
        '<label class="field"><span>หน่วย <span class="req">*</span></span><input class="input" name="unit" list="units" value="' + v('unit') + '" maxlength="20"></label></div>' +
        '<datalist id="cats">' + cats.map((c) => '<option value="' + esc(c) + '">').join('') + '</datalist>' +
        '<datalist id="units">' + units.map((c) => '<option value="' + esc(c) + '">').join('') + '</datalist>' +
        (is_new ? '<div class="hint">ยอดเริ่มต้นเป็น 0 บันทึกยอดตั้งต้นผ่านหน้า "รับเข้า"</div>' : '') +
        '<button class="btn btn-primary btn-block btn-lg">บันทึก</button>' +
        (is_new ? '' : '<div class="row" style="justify-content:space-between"><span>สถานะ: ' + (p.is_active ? '<span class="chip APPROVED">ใช้งาน</span>' : '<span class="chip inactive">ปิดใช้งาน</span>') + '</span>' +
          '<button type="button" class="btn ' + (p.is_active ? 'btn-danger' : 'btn-outline') + '" data-action="toggle-active">' + (p.is_active ? 'ปิดใช้งาน' : 'เปิดใช้งาน') + '</button></div>') +
      '</form>';
    $('#f').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target));
      attempt(() => is_new ? store.create_part(user.user_id, fd) : store.update_part(user.user_id, p.part_id, fd), 'บันทึกทะเบียนแล้ว')
        .then((r) => { if (r) location.hash = '#/part/' + r.part_id; });
    });
    page_actions['toggle-active'] = () => {
      attempt(() => store.set_part_active(user.user_id, p.part_id, !p.is_active), p.is_active ? 'ปิดใช้งานแล้ว' : 'เปิดใช้งานแล้ว').then((ok) => { if (ok) render(); });
    };
  }

  // US-08: balances (read-only for AC; supervisor can open)
  function page_balances(el, user) {
    let q = '', cat = '';
    const all = store.list_balances();
    const cats = Array.from(new Set(all.map((p) => p.category))).sort();
    el.innerHTML = (user.role === R.EN_SUPERVISOR ? back_link('#/more', 'เพิ่มเติม') : '') +
      '<div class="page-head"><h1>ยอดคงเหลือ</h1>' + (user.role === R.AC ? '<span class="chip CANCELLED">อ่านอย่างเดียว</span>' : '') + '<span class="spacer"></span><span class="small muted">คลังกลาง · ณ ' + fmt_dt(new Date().toISOString()) + '</span></div>' +
      '<div class="grid-2"><div class="search-box">' + icon('search') + '<input class="input" id="q" type="search" placeholder="ค้นชื่อหรือรหัส"></div>' +
      '<select class="input" id="cat"><option value="">ทุกหมวด</option>' + cats.map((c) => '<option>' + esc(c) + '</option>').join('') + '</select></div>' +
      '<div id="out" style="margin-top:12px"></div>';
    const draw = () => {
      const ql = q.trim().toLowerCase();
      const list = all.filter((p) => (!cat || p.category === cat) && (!ql || p.part_code.toLowerCase().includes(ql) || p.name_th.toLowerCase().includes(ql)));
      if (!list.length) { $('#out').innerHTML = empty('box', 'ไม่พบอะไหล่'); return; }
      $('#out').innerHTML =
        '<div class="only-desktop table-wrap"><table class="data"><thead><tr><th>รหัส</th><th>ชื่ออะไหล่</th><th>หมวด</th><th>หน่วย</th><th class="num">ในคลัง</th><th class="num">ถูกจอง</th><th class="num">เบิกได้</th><th>สถานะ</th></tr></thead><tbody>' +
        list.map((p) => '<tr class="' + (p.is_active ? '' : 'inactive') + '"><td class="mono">' + esc(p.part_code) + '</td><td><a href="#/part/' + p.part_id + '">' + esc(p.name_th) + '</a></td><td>' + esc(p.category) + '</td><td>' + esc(p.unit) + '</td>' +
          '<td class="num">' + p.on_hand + '</td><td class="num">' + p.reserved + '</td><td class="num ' + (p.available <= 0 ? 'avail-zero' : '') + '">' + p.available + '</td><td>' + (p.is_active ? 'ใช้งาน' : '<span class="chip inactive">ปิดใช้งาน</span>') + '</td></tr>').join('') +
        '</tbody></table></div>' +
        '<div class="only-mobile stack">' + list.map((p) => part_card(p, '#/part/' + p.part_id)).join('') + '</div>' +
        '<p class="small muted">' + list.length + ' รายการ</p>';
    };
    $('#q').oninput = (e) => { q = e.target.value; draw(); };
    $('#cat').onchange = (e) => { cat = e.target.value; draw(); };
    draw();
  }

  function page_more(el) {
    el.innerHTML = '<div class="page-head"><h1>เพิ่มเติม</h1></div><div class="menu-list"><div class="card">' +
      '<a href="#/registry">' + icon('box') + '<div><b>ทะเบียนอะไหล่</b><div class="small muted">เพิ่ม/แก้/ปิดใช้งานอะไหล่</div></div></a>' +
      '<a href="#/balances">' + icon('chart') + '<div><b>ยอดคงเหลือทั้งหมด</b><div class="small muted">ตารางยอดทุกรายการ</div></div></a>' +
      '<a href="#/requests">' + icon('list') + '<div><b>คำขอเบิกทั้งหมด</b><div class="small muted">ประวัติคำขอทุกสถานะ</div></div></a>' +
      '<a href="#/data">' + icon('db') + '<div><b>Export / Import</b><div class="small muted">สำรองและนำเข้าข้อมูล</div></div></a>' +
      (REMOTE ? '<a href="#/users">' + icon('user') + '<div><b>ผู้ใช้งาน</b><div class="small muted">เพิ่มบัญชี ตั้งรหัสผ่านใหม่ ปิดบัญชี</div></div></a>' : '') +
      '</div></div>';
  }

  // FR-12: export / import
  function download(name, text, mime) {
    const blob = new Blob([text], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function page_data(el, user) {
    const is_sup = user.role === R.EN_SUPERVISOR;
    const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    el.innerHTML = (is_sup ? back_link('#/more', 'เพิ่มเติม') : '') + '<div class="page-head"><h1>Export / Import</h1></div>' +
      (REMOTE ? '<div class="notice info" style="margin-bottom:12px">' + icon('info') + '<div>ข้อมูลเก็บบนเซิร์ฟเวอร์กลาง ทุกเครื่องเห็นข้อมูลชุดเดียวกัน แนะนำ Export JSON สำรองทุกสัปดาห์</div></div>'
        : '<div class="notice warn" style="margin-bottom:12px">' + icon('warn') + '<div><b>ข้อมูลเก็บในเบราว์เซอร์ของเครื่องนี้เท่านั้น</b> ไม่ซิงก์ข้ามเครื่อง ถ้าล้างข้อมูลเบราว์เซอร์ข้อมูลจะหาย กรุณา Export JSON สำรองสม่ำเสมอ</div></div>') +
      '<div class="grid-2"><div class="card stack"><h2>' + icon('download').replace('<svg', '<svg style="width:20px;height:20px;vertical-align:-3px"') + ' Export</h2>' +
        '<button class="btn btn-primary btn-block" data-action="exp-json">สำรองทั้งหมด (JSON)</button>' +
        '<button class="btn btn-outline btn-block" data-action="exp-csv" data-entity="parts">ทะเบียนอะไหล่ (CSV)</button>' +
        '<button class="btn btn-outline btn-block" data-action="exp-csv" data-entity="stock_movements">ความเคลื่อนไหวสต็อก (CSV)</button>' +
        '<button class="btn btn-outline btn-block" data-action="exp-csv" data-entity="withdrawal_requests">คำขอเบิก (CSV)</button></div>' +
      (is_sup ? '<div class="card stack"><h2>' + icon('upload').replace('<svg', '<svg style="width:20px;height:20px;vertical-align:-3px"') + ' Import</h2>' +
        (REMOTE ? '' : '<label class="field"><span>กู้คืนจากไฟล์สำรอง (JSON)</span><input class="input" type="file" accept=".json,application/json" id="imp_json"><div class="hint">แทนที่ข้อมูลทั้งหมดในเครื่องนี้</div></label>') +
        '<label class="field"><span>นำเข้าทะเบียนอะไหล่ (CSV)</span><input class="input" type="file" accept=".csv,text/csv" id="imp_csv"><div class="hint">คอลัมน์: part_code, name_th, category, unit (is_active ไม่บังคับ) · รหัสที่มีอยู่จะถูกอัปเดต · ไม่นำเข้ายอด</div></label>' +
        (REMOTE ? '' : '<hr style="border:0;border-top:1px solid var(--drt-gray)"><button class="btn btn-danger btn-block" data-action="reset-demo">รีเซ็ตเป็นข้อมูลตัวอย่าง</button>') + '</div>' : '') +
      '</div>';
    page_actions['exp-json'] = () => { download('nokluang-parts-backup-' + stamp() + '.json', store.export_json(), 'application/json'); toast('ดาวน์โหลดไฟล์สำรองแล้ว', 'ok'); };
    page_actions['exp-csv'] = (id, btn) => { const ent = btn.dataset.entity; download('nokluang-parts-' + ent + '-' + stamp() + '.csv', store.export_csv(ent), 'text/csv;charset=utf-8'); toast('ดาวน์โหลด CSV แล้ว', 'ok'); };
    if (!is_sup) return;
    const read = (input, fn) => input.addEventListener('change', () => {
      const f = input.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = () => { fn(String(rd.result), f.name); input.value = ''; };
      rd.readAsText(f, 'utf-8');
    });
    if (!REMOTE) read($('#imp_json'), (text, name) => confirm_dialog('กู้คืนจาก ' + name + '?', 'ข้อมูลปัจจุบันในเครื่องนี้จะถูกแทนที่ทั้งหมด แนะนำให้ Export สำรองก่อน', 'กู้คืน', 'btn-primary', () => {
      attempt(() => store.import_json(user.user_id, text)).then((r) => {
        if (r) { toast('กู้คืนแล้ว: อะไหล่ ' + r.parts + ', movement ' + r.stock_movements + ', คำขอ ' + r.withdrawal_requests, 'ok'); if (!current_user()) set_user(null); render(); }
      });
    }));
    read($('#imp_csv'), (text) => {
      attempt(() => store.import_parts_csv(user.user_id, text)).then((r) => {
        if (r) toast('นำเข้าแล้ว: เพิ่ม ' + r.created + ', อัปเดต ' + r.updated, 'ok');
      });
    });
    page_actions['reset-demo'] = () => confirm_dialog('รีเซ็ตข้อมูล?', 'ข้อมูลทั้งหมดในเครื่องนี้จะถูกลบและแทนด้วยข้อมูลตัวอย่าง', 'รีเซ็ต', 'btn-danger', () => {
      store.reset_demo(); set_user(null); toast('รีเซ็ตแล้ว', 'ok'); location.hash = '#/login'; render();
    });
  }

  // ---------- global events ----------
  let page_actions = {};
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-action]');
    if (!b) return;
    const a = b.dataset.action;
    if (a === 'pick-user') { set_user(b.dataset.id); location.hash = HOME[current_user().role]; render(); return; }
    if (a === 'switch-role') {
      if (REMOTE) { store.logout().finally(() => { location.hash = '#/login'; render(); }); return; }
      set_user(null); location.hash = '#/login'; return;
    }
    if (page_actions[a]) { e.preventDefault(); page_actions[a](b.dataset.id, b); }
  });
  window.addEventListener('hashchange', () => { page_actions = {}; render(); });
  // Re-render when another tab on this device changes data.
  window.addEventListener('storage', (e) => { if (!REMOTE && e.key === window.NK_DATA.STORAGE_KEY && !document.querySelector('.overlay')) render(); });

  // Remote: refresh shared data periodically and when the tab becomes visible.
  function quiet_refresh() {
    if (!REMOTE || !store.me() || busy) return;
    store.refresh().then(() => {
      const typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      const live = /^#\/(queue|my-requests|balances|requests)/.test(location.hash);
      if (live && !typing && !document.querySelector('.overlay')) render();
    }).catch(() => { /* ignore; next user action will surface errors */ });
  }

  if (REMOTE) {
    app.innerHTML = '<main class="app-main"><p class="muted">กำลังโหลด…</p></main>';
    store.boot().then((r) => { needs_setup = r.needs_setup; render(); })
      .catch((e) => { app.innerHTML = '<main class="app-main"><div class="notice danger">' + esc(e.message) + '</div></main>'; });
    setInterval(quiet_refresh, 30000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') quiet_refresh(); });
  } else {
    render();
  }
})();
