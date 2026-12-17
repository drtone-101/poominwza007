/*
 * seed.js — SAMPLE demo data only (PRD 17 step 1).
 * Parts, branches and people here are placeholders, not real DRT data
 * (real part list is Open Question OQ-05). Display names only (NFR-03).
 */
(function (root) {
  'use strict';
  const ENUMS = (typeof require === 'function' && typeof module !== 'undefined') ? require('./enums.js') : root.NK_ENUMS;
  const R = ENUMS.role, S = ENUMS.request_status, M = ENUMS.movement_type, B = ENUMS.brand;

  const LOCATION_ID = 'loc_central';

  function build_seed(now_ms) {
    const iso = (ms_ago) => new Date(now_ms - ms_ago).toISOString();
    const H = 3600 * 1000, D = 24 * H, MIN = 60 * 1000;

    const users = [
      { user_id: 'usr_tech_01', display_name: 'ช่างต้น (ตัวอย่าง)', role: R.EN_TECHNICIAN },
      { user_id: 'usr_tech_02', display_name: 'ช่างเก่ง (ตัวอย่าง)', role: R.EN_TECHNICIAN },
      { user_id: 'usr_sup_01', display_name: 'หัวหน้าวิทย์ (ตัวอย่าง)', role: R.EN_SUPERVISOR },
      { user_id: 'usr_ac_01', display_name: 'บัญชีนุ่น (ตัวอย่าง)', role: R.AC },
    ];

    const branches = [
      { branch_id: 'br_wag_01', name: 'WAG สาขาตัวอย่าง 1', brand: B.WAG },
      { branch_id: 'br_wag_02', name: 'WAG สาขาตัวอย่าง 2', brand: B.WAG },
      { branch_id: 'br_qw_01', name: 'QW สาขาตัวอย่าง 1', brand: B.QW },
      { branch_id: 'br_qw_02', name: 'QW สาขาตัวอย่าง 2', brand: B.QW },
    ];

    const stock_locations = [
      { location_id: LOCATION_ID, name: 'คลังกลาง', type: ENUMS.location_type.CENTRAL },
    ];

    // [part_code, name_th, category, unit, opening_qty, is_active]
    const part_rows = [
      ['HP-001', 'ซีลปั๊มแรงดันสูง', 'ปั๊มแรงดันสูง', 'ชุด', 12, true],
      ['HP-002', 'ชุดวาล์วปั๊มแรงดันสูง', 'ปั๊มแรงดันสูง', 'ชุด', 6, true],
      ['HP-003', 'สายแรงดันสูง 10 เมตร', 'ปั๊มแรงดันสูง', 'เส้น', 4, true],
      ['NZ-001', 'หัวฉีดน้ำแรงดันสูง 25°', 'หัวฉีด', 'ตัว', 20, true],
      ['NZ-002', 'หัวฉีดโฟม', 'หัวฉีด', 'ตัว', 8, true],
      ['EL-001', 'โซลินอยด์วาล์ว 24V', 'ไฟฟ้า', 'ตัว', 5, true],
      ['EL-002', 'คอนแทคเตอร์ 3 เฟส 18A', 'ไฟฟ้า', 'ตัว', 3, true],
      ['EL-003', 'ฟิวส์ 10A', 'ไฟฟ้า', 'ชิ้น', 30, true],
      ['EL-004', 'เซนเซอร์ตรวจจับรถ', 'ไฟฟ้า', 'ตัว', 2, true],
      ['ME-001', 'ลูกปืน 6205', 'กลไก', 'ชิ้น', 10, true],
      ['ME-002', 'สายพาน A-42', 'กลไก', 'เส้น', 1, true],
      ['WT-001', 'ไส้กรองน้ำ 20 นิ้ว', 'ระบบน้ำ', 'ชิ้น', 15, true],
      ['BR-001', 'ชุดแปรงข้าง', 'แปรง', 'ชุด', 0, true],
      ['NZ-900', 'หัวฉีดรุ่นเก่า (เลิกใช้)', 'หัวฉีด', 'ตัว', 0, false],
    ];

    const parts = [];
    const stock_movements = [];
    part_rows.forEach((r, i) => {
      const part_id = 'part_' + String(i + 1).padStart(4, '0');
      parts.push({ part_id, part_code: r[0], name_th: r[1], category: r[2], unit: r[3], is_active: r[5] });
      if (r[4] > 0) {
        stock_movements.push({
          movement_id: 'mov_seed_' + String(i + 1).padStart(4, '0'),
          part_id, location_id: LOCATION_ID, movement_type: M.RECEIVE, qty: r[4],
          reason: 'ยอดตั้งต้น (ข้อมูลตัวอย่าง)', request_id: null,
          created_by: 'usr_sup_01', created_at: iso(7 * D),
        });
      }
    });
    const pid = (code) => parts.find((p) => p.part_code === code).part_id;

    const withdrawal_requests = [
      { request_id: 'req_seed_0001', part_id: pid('NZ-001'), qty: 4, branch_id: 'br_wag_01', job_ref: 'JOB-1188',
        status: S.APPROVED, requested_by: 'usr_tech_01', form_opened_at: iso(D + 3 * MIN), requested_at: iso(D),
        decided_by: 'usr_sup_01', decided_at: iso(D - 25 * MIN), reject_reason: null },
      { request_id: 'req_seed_0002', part_id: pid('HP-003'), qty: 2, branch_id: 'br_qw_01', job_ref: null,
        status: S.REJECTED, requested_by: 'usr_tech_01', form_opened_at: iso(20 * H + 2 * MIN), requested_at: iso(20 * H),
        decided_by: 'usr_sup_01', decided_at: iso(19 * H), reject_reason: 'สายเดิมยังซ่อมใช้ได้ ให้ลองต่อก่อน' },
      { request_id: 'req_seed_0003', part_id: pid('EL-001'), qty: 2, branch_id: 'br_wag_02', job_ref: 'JOB-1203',
        status: S.PENDING, requested_by: 'usr_tech_01', form_opened_at: iso(3 * H + 4 * MIN), requested_at: iso(3 * H),
        decided_by: null, decided_at: null, reject_reason: null },
      { request_id: 'req_seed_0004', part_id: pid('HP-001'), qty: 1, branch_id: 'br_qw_02', job_ref: null,
        status: S.PENDING, requested_by: 'usr_tech_02', form_opened_at: iso(41 * MIN), requested_at: iso(40 * MIN),
        decided_by: null, decided_at: null, reject_reason: null },
    ];

    stock_movements.push({
      movement_id: 'mov_seed_issue_0001', part_id: pid('NZ-001'), location_id: LOCATION_ID,
      movement_type: M.ISSUE, qty: 4, reason: 'เบิกตามคำขอ', request_id: 'req_seed_0001',
      created_by: 'usr_sup_01', created_at: iso(D - 25 * MIN),
    });

    return { users, branches, parts, stock_locations, stock_movements, withdrawal_requests };
  }

  const api = Object.freeze({ build_seed, LOCATION_ID });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NK_SEED = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
