/*
 * enums.js — single source of truth for all enums (PRD section 11).
 * Codes are the stored values; *_label maps are Thai UI labels only.
 */
(function (root) {
  'use strict';

  const role = Object.freeze({
    EN_TECHNICIAN: 'EN_TECHNICIAN',
    EN_SUPERVISOR: 'EN_SUPERVISOR',
    AC: 'AC',
  });

  const request_status = Object.freeze({
    PENDING: 'PENDING',
    APPROVED: 'APPROVED',
    REJECTED: 'REJECTED',
    CANCELLED: 'CANCELLED',
  });

  const movement_type = Object.freeze({
    RECEIVE: 'RECEIVE',
    ISSUE: 'ISSUE',
    ADJUST: 'ADJUST',
  });

  const brand = Object.freeze({
    WAG: 'WAG',
    QW: 'QW',
  });

  // Not an enum in PRD section 11; v1 has a single central location.
  const location_type = Object.freeze({
    CENTRAL: 'CENTRAL',
  });

  const labels = Object.freeze({
    role: Object.freeze({
      EN_TECHNICIAN: 'ช่าง',
      EN_SUPERVISOR: 'หัวหน้างาน EN',
      AC: 'จัดซื้อ/บัญชี (AC)',
    }),
    request_status: Object.freeze({
      PENDING: 'รออนุมัติ',
      APPROVED: 'อนุมัติแล้ว',
      REJECTED: 'ปฏิเสธ',
      CANCELLED: 'ยกเลิกแล้ว',
    }),
    movement_type: Object.freeze({
      RECEIVE: 'รับเข้า',
      ISSUE: 'เบิกออก',
      ADJUST: 'ปรับยอด',
    }),
    brand: Object.freeze({
      WAG: 'Lodon Wash & GO (WAG)',
      QW: 'Quickwash (QW)',
    }),
  });

  const api = Object.freeze({ role, request_status, movement_type, brand, location_type, labels });

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NK_ENUMS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
