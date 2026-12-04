// รุ่นของไฟล์นี้ — ต้องตรงกับ APP_VERSION ใน index.html (ใช้ตรวจว่าโหลดไฟล์เก่าค้างอยู่ไหม)
window.OT_JS_VERSION = '8.79.0';

/* ═══════════════════════════════════════════════════════════════
 *  ot.js — Frontend ระบบ OT (SOM HR System)
 *  ยึดโครงจาก leave.js — ใช้ gasRun, S, go, showToast จาก index.html
 * ═══════════════════════════════════════════════════════════════ */

const OT = {
  types: [],
  myShift: 'A',
  myRequests: [],
  pending: [],
  report: [],
  reportCanVoid: false,
  team: [],
  isApprover: false,
  isHR: false,
  currentReject: null,
  teamAt: 0,        // เวลาที่โหลดรายชื่อทีมล่าสุด (ms)

  // ── ตัวกรองฝ่าย/ประเภทค่าใช้จ่าย/แผนก ในหน้ารายงาน (8.60.0) ──
  //  ⚠️ fil เป็นสถานะระดับหน้า → ต้องถูกล้างใน loadOTReport() ด้วย (บทเรียนข้อ 66)
  seesAll: false,   // 🔑 มาจากหลังบ้าน (team_for) ไม่คิดเองที่นี่
  fil: { ฝ่าย: {}, ประเภท: {}, แผนก: {} },

  // ── โหมดสรุป (รายคน) 8.61.0 ──
  //  ⚠️ สถานะระดับหน้า → ต้องถูกล้างใน loadOTReport() ด้วย (บทเรียนข้อ 66)
  สรุป: false,
  ผลสรุป: null,
};

// ── โหลดรายชื่อทีม (แคชไว้ใช้ซ้ำ) ──────────────────────────────
// เดิม 3 หน้าต่างหาก (ฟอร์มขอ OT / ประวัติ OT / รายงาน OT) ยิง otGetMyTeam
// ใหม่ทุกครั้งที่เปิดหน้า ทั้งที่รายชื่อลูกทีมแทบไม่เปลี่ยน → ผู้ใช้ต้องรอทุกครั้ง
// เก็บไว้ 10 นาที และถ้ามีคำขอซ้อนกัน ให้ต่อคิวกับคำขอเดิม ไม่ยิงซ้ำ
const OT_TEAM_TTL_MS = 10 * 60 * 1000;
let _otTeamPending = null;

function otClearTeamCache() { OT.teamAt = 0; }

function otFetchTeam(onOk, onErr) {
  // ยังไม่หมดอายุ → ตอบทันที ไม่ต้องรอ server
  if (OT.teamAt && (Date.now() - OT.teamAt) < OT_TEAM_TTL_MS) {
    // 🔑🔑 ต้องส่ง seesAll กลับไปด้วย
    //    🚫 ถ้าลืม: เข้าหน้าครั้งแรกชิปขึ้น (ตอบจาก server) แต่ครั้งที่สอง
    //       ภายใน 10 นาทีจะตอบจากแคชที่ไม่มี seesAll → ชิปหายไปเฉย ๆ
    //       เป็นอาการ "เดี๋ยวมีเดี๋ยวไม่มี" ที่หาสาเหตุยากมาก
    onOk({ success: true, team: OT.team, isApprover: OT.isApprover, isHR: OT.isHR,
           seesAll: OT.seesAll, myShift: OT.myShift });
    return;
  }
  if (_otTeamPending) { _otTeamPending.push({ ok: onOk, err: onErr }); return; }

  _otTeamPending = [{ ok: onOk, err: onErr }];
  gasRun('otGetMyTeam', { hrToken: S.hrToken }, 30000)
    .withSuccessHandler(function(r) {
      const waiting = _otTeamPending; _otTeamPending = null;
      if (r && r.success) {
        OT.team = r.team || [];
        OT.isApprover = !!r.isApprover;
        OT.isHR = !!r.isHR;
        // 🔑 หลังบ้านรุ่นเก่าไม่ส่ง seesAll → ได้ false → ไม่วาดชิป (ปลอดภัย)
        OT.seesAll = !!r.seesAll;
        OT.myShift = r.myShift || OT.myShift || 'A';
        OT.teamAt = Date.now();
      }
      waiting.forEach(function(w) { w.ok(r); });
    })
    .withFailureHandler(function(e) {
      const waiting = _otTeamPending; _otTeamPending = null;
      waiting.forEach(function(w) { if (w.err) w.err(e); });
    });
}

const OT_STATUS = {
  PENDING_L1: { text: 'รออนุมัติ (หัวหน้า)', cls: 'pending' },
  PENDING_L2: { text: 'รออนุมัติ (ผู้จัดการ)', cls: 'pending' },
  PENDING_HR: { text: 'รออนุมัติ (บุคคล)', cls: 'pending' },
  APPROVED:   { text: 'อนุมัติแล้ว', cls: 'approved' },
  REJECTED:   { text: 'ไม่อนุมัติ', cls: 'rejected' },
  CANCELLED:  { text: 'ยกเลิกแล้ว', cls: 'cancelled' },
  VOIDED:     { text: 'ถูกยกเลิก', cls: 'cancelled' },
};

function otEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function otTypeName(id) {
  const t = OT.types.find(x => x.id === id);
  return t ? t.name : id;
}
function otHoursText(h) {
  const n = Number(h) || 0;
  return n + ' ชม.';
}
// yyyy-MM-dd → dd/MM/yyyy
function otFmtDate(s) {
  if (!s) return '';
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
}
// datetime → dd/MM/yyyy HH:mm
function otShortDT(s) {
  if (!s) return '';
  const m = String(s).match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : String(s);
}
// แสดงช่วง OT (รองรับข้ามวัน)
function otFormatRange(r) {
  const df = otFmtDate(r.dateFrom), dt = otFmtDate(r.dateTo);
  if (r.dateFrom === r.dateTo) {
    return `${df} ${r.timeFrom}-${r.timeTo}`;
  }
  return `${df} ${r.timeFrom} – ${dt} ${r.timeTo}`;
}

// ════════ ฟอร์มขอ OT ════════
function loadOTForm() {
  // โหลดประเภท OT
  const typeSel = document.getElementById('ot-type');
  const fillTypes = () => {
    if (!typeSel) return;
    typeSel.innerHTML = '<option value="">เลือกประเภท</option>' +
      OT.types.map(t => `<option value="${otEsc(t.id)}" data-rate="${t.rate}">${otEsc(t.name)} (${t.rate}x)</option>`).join('');
  };
  if (OT.types.length) fillTypes();
  else gasRun('otGetTypes', { hrToken: S.hrToken })
    .withSuccessHandler(r => { if (r && r.success) { OT.types = r.types || []; OT.myShift = r.myShift || 'A'; fillTypes(); } });

  // โหลดทีม (เผื่อหัวหน้าคีย์ให้ลูกทีม) — ใช้แคช เปิดซ้ำจะขึ้นทันที
  const empSelEl = document.getElementById('ot-emp');
  const cached = OT.teamAt && (Date.now() - OT.teamAt) < OT_TEAM_TTL_MS;
  if (!cached && empSelEl) empSelEl.innerHTML = '<option value="">กำลังโหลดรายชื่อ…</option>';
  otFetchTeam(
    r => { if (r && r.success) otFillEmpDropdown(); },
    () => { if (empSelEl) empSelEl.innerHTML = '<option value="">ตัวเอง</option>'; }
  );

  // reset ฟอร์ม
  ['ot-date-from','ot-time-from','ot-date-to','ot-time-to','ot-detail'].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = '';
  });
  OT.formFile = null;
  const fl = document.getElementById('ot-file-label'); if (fl) fl.textContent = 'แนบไฟล์ (ถ้ามี)';
  const prev = document.getElementById('ot-preview'); if (prev) prev.textContent = '';
}

// หากะของคนที่จะขอ OT (ถ้าหัวหน้าเลือกลูกทีม ใช้กะลูกทีม, ไม่งั้นกะตัวเอง)
function otTargetShift() {
  const empSel = document.getElementById('ot-emp');
  const empId = empSel ? empSel.value : '';
  if (empId) {
    const m = OT.team.find(x => x.id.toUpperCase() === empId.toUpperCase());
    if (m && m.shift) return m.shift;
  }
  return OT.myShift || 'A';
}

// ══════════════════════════════════════════════════════════════
//  ตารางเวลาของโอที ต้องเป็นของ "กะในวันที่ทำโอที" (Edge 5.56)
//
//  ⚠️⚠️ ทำไมต้องถามใหม่ตอนเลือกวันเสร็จ
//     ตอนเปิดฟอร์มระบบยังไม่รู้ว่าจะทำโอทีวันไหน จึงได้ตารางของกะในทะเบียนมา
//     ถ้าวันนั้นเป็นวันที่ฝ่ายบุคคลย้ายกะไว้ ตารางจะผิดกะ
//  ⚠️ โอทีข้ามคืนยึด "วันเริ่ม" (ot-date-from) ระบบเติม ot-date-to ให้เอง
//     จึงมี "วันเดียว" ที่ชัดเจนให้ส่งไปทุกกรณี
//  🚫 ห้ามให้หน้าเว็บคิดเองว่าวันนั้นอยู่กะอะไร — ส่งวันที่ไปให้เซิร์ฟเวอร์ตัดสิน
//  ⚠️ อัปเดตแค่ช่อง grid ไม่แทน OT.types ทั้งก้อน เพราะรายการประเภท
//     ไม่ได้ขึ้นกับกะ และสร้าง dropdown ใหม่จะทำให้ประเภทที่เลือกไว้หลุด
// ══════════════════════════════════════════════════════════════
var OT_GRID_DATE = '';
var OT_GRID_BUSY = false;

function otShiftNote(ข้อความ) {
  const el = document.getElementById('ot-shift-note');
  if (!el) return;
  if (!ข้อความ) { el.style.display = 'none'; el.textContent = ''; return; }
  el.textContent = ข้อความ;
  el.style.display = '';
}

function otRefreshGridForDate() {
  const d = String((document.getElementById('ot-date-from') || {}).value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { otShiftNote(''); return; }
  if (d === OT_GRID_DATE || OT_GRID_BUSY) return;

  OT_GRID_BUSY = true;
  gasRun('otGetTypes', { hrToken: S.hrToken, date: d })
    .withSuccessHandler(function (r) {
      OT_GRID_BUSY = false;
      if (!r || !r.success) {
        // 🚫 ถามไม่ได้ = คงตารางเดิมไว้ ไม่ล้างทิ้ง (ล้างแล้วจะยื่นไม่ได้เลย)
        otShiftNote('⚠️ ตรวจกะของวันที่ทำโอทีไม่ได้ — ตัวเลือกเวลาอาจไม่ใช่ของกะวันนั้น');
        return;
      }
      OT_GRID_DATE = d;
      const ใหม่ = {};
      (r.types || []).forEach(function (t) { ใหม่[t.id] = t.grid; });
      OT.types.forEach(function (t) {
        if (Object.prototype.hasOwnProperty.call(ใหม่, t.id)) t.grid = ใหม่[t.id];
      });
      const otType = (document.getElementById('ot-type') || {}).value || '';
      if (otType) {
        const typeObj = OT.types.find(function (t) { return t.id === otType; });
        OT._grid = (typeObj && typeObj.grid) ? typeObj.grid : null;
        otSetupTimeInputs(OT._grid);
      }
      otShiftNote(r.shiftFrom === 'วันที่ขอ'
        ? 'ตัวเลือกเวลาเป็นของกะ ' + (r.myShift || '?') + ' ตามกะของวันที่ทำโอที'
        : 'ตัวเลือกเวลาเป็นของกะ ' + (r.myShift || '?') + ' (จากทะเบียน)');
    })
    .withFailureHandler(function () {
      OT_GRID_BUSY = false;
      otShiftNote('⚠️ ตรวจกะของวันที่ทำโอทีไม่ได้ — ตัวเลือกเวลาอาจไม่ใช่ของกะวันนั้น');
    });
}

// วันนี้ / พรุ่งนี้ เป็น yyyy-MM-dd
function otToday() { const d = new Date(); return d.toISOString().slice(0, 10); }
function otTomorrow() { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); }

// set ค่า default ตามประเภท OT + กะ (2.1-2.3)
function otApplyTypeDefaults() {
  const otType = document.getElementById('ot-type').value;
  if (!otType) return;
  const shift = (otTargetShift() || 'A').toUpperCase();
  const isB = (shift === 'B');

  // หา grid ของประเภทที่เลือก (จากข้อมูลที่ backend ส่งมา) แล้วตั้งค่า dropdown/time
  const typeObj = OT.types.find(t => t.id === otType);
  OT._grid = (typeObj && typeObj.grid) ? typeObj.grid : null;
  otSetupTimeInputs(OT._grid);

  const df = document.getElementById('ot-date-from');
  const tf = document.getElementById('ot-time-from');
  const dt = document.getElementById('ot-date-to');
  const tt = document.getElementById('ot-time-to');
  const today = otToday();

  if (otType === 'HOLIDAY_WORK') {
    // ทำงานวันหยุด: A/CLEANING/DRIVER วันนี้ 08:30-18:00 / B วันนี้→พรุ่งนี้ 20:30-06:00
    if (isB) {
      df.value = today; dt.value = otTomorrow(); setTimeVal(tf, '20:30'); setTimeVal(tt, '06:00');
    } else {
      df.value = today; dt.value = today; setTimeVal(tf, '08:30'); setTimeVal(tt, '18:00');
    }
  } else {
    // NORMAL / NORMAL_BEFORE / HOLIDAY_OT / HOLIDAY_OT_BEFORE
    df.value = today; dt.value = today;
    // เวลาเริ่ม: ถ้ามี grid ไม่ preset (ให้เลือกเอง), ถ้าไม่มี grid ใช้ default เดิม
    if (!OT._grid) { setTimeVal(tf, isB ? '06:10' : '18:10'); }
    else { setTimeVal(tf, ''); }
    setTimeVal(tt, '');
  }
  // ถ้าเป็น dropdown + มีค่าเริ่ม → กรองเวลาเลิกให้สอดคล้อง
  if (tf.tagName === 'SELECT' && tf.value) otOnTimeFromChange();
  otUpdatePreview();
}

// set ค่าเวลาให้ input/select (select ต้อง option ตรงถึงติด)
function setTimeVal(el, val) {
  if (!el) return;
  el.value = val;
}

// แปลงช่องเวลาเป็น dropdown (ถ้าประเภทนี้มี grid) หรือคง type="time" (ถ้าไม่มี = คีย์เอง)
// grid = array ['HH:mm',...] หรือ null
function otSetupTimeInputs(grid) {
  const tf = document.getElementById('ot-time-from');
  const tt = document.getElementById('ot-time-to');
  if (!tf || !tt) return;

  if (!grid || !grid.length) {
    // ไม่มี grid → คืนเป็น input type="time" (คีย์เอง) ถ้าตอนนี้เป็น select อยู่
    if (tf.tagName === 'SELECT') otSwapToTime('ot-time-from');
    if (tt.tagName === 'SELECT') otSwapToTime('ot-time-to');
    return;
  }
  // มี grid → ทำเป็น dropdown
  otSwapToSelect('ot-time-from', grid, 'เลือกเวลาเริ่ม');
  // เวลาเลิก: ตอนแรกให้ทั้ง grid ไว้ก่อน (จะกรองตามเวลาเริ่มอีกที)
  otSwapToSelect('ot-time-to', grid, 'เลือกเวลาเลิก');
  OT._grid = grid;
}

// เปลี่ยน element เป็น <select> พร้อม options (คงค่า id/class เดิม)
function otSwapToSelect(id, times, placeholder) {
  const old = document.getElementById(id);
  if (!old) return;
  const sel = document.createElement('select');
  sel.id = id; sel.className = old.className;
  sel.innerHTML = `<option value="">${placeholder}</option>` +
    times.map(t => `<option value="${t}">${t}</option>`).join('');
  old.parentNode.replaceChild(sel, old);
  // bind: เปลี่ยนเวลาเริ่ม → กรองเวลาเลิก + preview
  if (id === 'ot-time-from') sel.addEventListener('change', otOnTimeFromChange);
  else sel.addEventListener('change', otUpdatePreview);
}

// เปลี่ยนกลับเป็น input type="time"
function otSwapToTime(id) {
  const old = document.getElementById(id);
  if (!old) return;
  const inp = document.createElement('input');
  inp.id = id; inp.className = old.className; inp.type = 'time';
  old.parentNode.replaceChild(inp, old);
  inp.addEventListener('input', otUpdatePreview);
}

// เมื่อเลือกเวลาเริ่ม → เวลาเลิกแสดงเฉพาะเวลา "หลัง" เวลาเริ่ม (ตามลำดับใน grid)
function otOnTimeFromChange() {
  const tf = document.getElementById('ot-time-from');
  const tt = document.getElementById('ot-time-to');
  if (!tf || !tt || tt.tagName !== 'SELECT' || !OT._grid) { otUpdatePreview(); return; }
  const startIdx = OT._grid.indexOf(tf.value);
  const cur = tt.value;
  // เวลาเลิก = เฉพาะ grid ที่อยู่ "หลัง" เวลาเริ่ม
  const opts = (startIdx >= 0) ? OT._grid.slice(startIdx + 1) : OT._grid;
  tt.innerHTML = `<option value="">เลือกเวลาเลิก</option>` +
    opts.map(t => `<option value="${t}">${t}</option>`).join('');
  if (opts.indexOf(cur) >= 0) tt.value = cur;   // คงค่าเดิมถ้ายังเลือกได้
  otUpdatePreview();
}

// dropdown เลือกพนักงาน (สำหรับหัวหน้า/HR คีย์ให้ลูกทีม)
function otFillEmpDropdown() {
  const wrap = document.getElementById('ot-emp-wrap');
  const sel = document.getElementById('ot-emp');
  if (!sel || !wrap) return;
  // พนักงานทั่วไป (ไม่ใช่ผู้อนุมัติ/HR) → ซ่อน คีย์ให้ตัวเองเท่านั้น
  if (!OT.isApprover && !OT.isHR) { wrap.style.display = 'none'; return; }
  wrap.style.display = '';
  const selfName = S.name ? `${S.name} (ตัวเอง)` : 'ตัวเอง';
  sel.innerHTML = `<option value="">${otEsc(selfName)}</option>` +
    OT.team.filter(m => m.id.toUpperCase() !== S.empId.toUpperCase())
      .map(m => `<option value="${otEsc(m.id)}">${otEsc(m.name)} (${otEsc(m.id)})</option>`).join('');
}

// ══════════════════════════════════════════════════════════════
//  🔑 คิด "วันที่สิ้นสุด" ให้เอง — ผู้ใช้เลือกแค่วันเริ่ม
//
//  🚫 ที่มา (3 ธ.ค. 2569): มีใบคีย์วันสิ้นสุดเป็นวันถัดไป ทั้งที่เวลา
//     18:10–20:10 ไม่ข้ามเที่ยงคืน → ระบบคิดชั่วโมงได้ 26 ชั่วโมง
//  🔑 ตรรกะมีอยู่แล้วใน otIsOvernight() แค่ไม่ได้เอามาใช้บังคับ
//     ✅ วันสิ้นสุด = วันเริ่ม + (ข้ามเที่ยงคืน ? 1 : 0) เท่านั้น
//  ⚠️ ด่านที่ฐานข้อมูล (ไฟล์ 126) ยังต้องมี เพราะ GAS เป็นทางที่สอง
//     🔑 หน้าเว็บกันไม่ให้เกิด · ด่านกันทุกทาง
// ══════════════════════════════════════════════════════════════
function otคิดวันสิ้นสุด() {
  const df = document.getElementById('ot-date-from');
  const tf = document.getElementById('ot-time-from');
  const tt = document.getElementById('ot-time-to');
  const dt = document.getElementById('ot-date-to');
  const note = document.getElementById('ot-date-to-note');
  if (!df || !tf || !tt || !dt) return;

  if (!df.value || !tf.value || !tt.value) { dt.value = df.value || ''; return; }

  const ข้ามคืน = otIsOvernight(tf.value, tt.value);
  // 🔑 บวกวันด้วย Date แบบ UTC เพื่อไม่ให้เขตเวลาทำให้เลื่อนวัน
  const d = new Date(df.value + 'T00:00:00Z');
  if (isNaN(d.getTime())) { dt.value = df.value; return; }
  if (ข้ามคืน) d.setUTCDate(d.getUTCDate() + 1);
  dt.value = d.toISOString().slice(0, 10);

  if (note) {
    note.textContent = ข้ามคืน
      ? 'ข้ามเที่ยงคืน → ระบบเลื่อนเป็นวันถัดไปให้แล้ว'
      : 'ระบบคิดให้จากเวลาที่เลือก';
  }
}

// แสดง preview เวลา + ชั่วโมงโดยประมาณเมื่อกรอกครบ
function otUpdatePreview() {
  // 🔑 คิดวันสิ้นสุดก่อนทุกครั้ง เพื่อให้ preview กับค่าที่จะส่งตรงกัน
  otคิดวันสิ้นสุด();
  const df = document.getElementById('ot-date-from').value;
  const tf = document.getElementById('ot-time-from').value;
  let dt = document.getElementById('ot-date-to').value || df;
  const tt = document.getElementById('ot-time-to').value;
  const prev = document.getElementById('ot-preview');
  if (!prev) return;
  if (!df || !tf || !tt) { prev.textContent = ''; return; }

  const otCross = otIsOvernight(tf, tt);
  if (otCross && df === dt) {
    const dd = new Date(df + 'T00:00:00'); dd.setDate(dd.getDate() + 1);
    dt = dd.toISOString().slice(0, 10);
  }

  // ── คิดชั่วโมงให้ตรงกับที่เซิร์ฟเวอร์จะบันทึกจริง ──
  //
  // ⚠️ เดิมบรรทัดนี้โชว์ "ประมาณ 9.5 ชม. (ฝ่ายบุคคลจะหักพักเที่ยงให้ถ้าเป็นงานวันหยุด)"
  //    แต่ระบบบันทึก 8.5 — พนักงานเห็นเลขหนึ่ง ได้เงินตามอีกเลขหนึ่ง
  //    ตอนนี้หักพักเที่ยงด้วยกฎเดียวกับ calcOTHours_ / ot_calc_hours เป๊ะ:
  //      พักเที่ยง 12:00–13:00 ของ "วันเริ่ม" · หักเฉพาะส่วนที่ทับ · แล้วตัดเศษลง 30 นาที
  //
  // ⚠️ ถ้าเซิร์ฟเวอร์ยังไม่ส่ง deductLunch มา (หน้าเว็บใหม่ + เซิร์ฟเวอร์เก่า)
  //    จะไม่เดา แต่กลับไปใช้ข้อความเดิมที่บอกว่า "ฝ่ายบุคคลจะหักให้"
  //    เดาแล้วโชว์เลขผิดแย่กว่าโชว์เลขคร่าว ๆ ที่บอกตรง ๆ ว่ายังไม่รวม
  const typeSel = document.getElementById('ot-type');
  const typeObj = OT.types.find(t => t.id === (typeSel ? typeSel.value : ''));
  const dl = typeObj ? typeObj.deductLunch : undefined;

  const start = new Date(df + 'T' + tf + ':00');
  const end = new Date(dt + 'T' + tt + ':00');
  let diffMin = (end - start) / 60000;
  if (diffMin <= 0) { prev.innerHTML = '<span style="color:var(--er)">เวลาสิ้นสุดต้องหลังเวลาเริ่ม</span>'; return; }

  let lunchMin = 0;
  if (dl === true) {
    const noonS = new Date(df + 'T12:00:00');
    const noonE = new Date(df + 'T13:00:00');
    if (start < noonE && end > noonS) {
      const os = start > noonS ? start : noonS;
      const oe = end < noonE ? end : noonE;
      const ov = (oe - os) / 60000;
      if (ov > 0) { lunchMin = ov; diffMin -= ov; }
    }
  }

  const hours = Math.floor(diffMin / 30) * 0.5;
  const crossDay = (otCross || df !== dt) ? ' (ข้ามวัน)' : '';

  if (dl === undefined) {
    // เซิร์ฟเวอร์รุ่นเก่า — บอกตามจริงว่ายังไม่รวมพักเที่ยง
    prev.innerHTML = `ประมาณ <b>${hours}</b> ชม.${crossDay} <span style="color:var(--tx3)">(ยังไม่รวมการหักพักเที่ยง)</span>`;
    return;
  }
  const lunchNote = lunchMin > 0
    ? ` <span style="color:var(--tx3)">(หักพักเที่ยง ${lunchMin / 60} ชม. แล้ว)</span>` : '';
  prev.innerHTML = `<b>${hours}</b> ชม.${crossDay}${lunchNote}`;
}

// ตรวจว่าคู่เวลานี้ข้ามคืนไหม (ดูลำดับใน grid)
function otIsOvernight(tf, tt) {
  if (!OT._grid || OT._grid.length === 0) return tt < tf;
  const iFrom = OT._grid.indexOf(tf);
  const iTo = OT._grid.indexOf(tt);
  if (iFrom < 0 || iTo < 0) return tt < tf;
  return (iTo > iFrom) && (tt <= tf);
}

// ส่งคำขอ OT
function submitOT() {
  const otType = document.getElementById('ot-type').value;
  const empId = (document.getElementById('ot-emp') || {}).value || '';
  const dateFrom = document.getElementById('ot-date-from').value;
  const timeFrom = document.getElementById('ot-time-from').value;
  let dateTo = document.getElementById('ot-date-to').value || dateFrom;
  const timeTo = document.getElementById('ot-time-to').value;
  const detail = document.getElementById('ot-detail').value.trim();

  if (!otType) { showToast('เลือกประเภท OT'); return; }
  if (!dateFrom || !timeFrom || !timeTo) { showToast('กรอกวันและเวลาให้ครบ'); return; }
  if (!detail) { showToast('กรุณากรอกรายละเอียดงานที่ทำ'); return; }

  // ข้ามคืนอัตโนมัติ: เวลาเลิกวนกลับ + วันเริ่ม=วันจบ → ตั้งวันจบเป็นวันถัดไป
  if (otIsOvernight(timeFrom, timeTo) && dateFrom === dateTo) {
    const dd = new Date(dateFrom + 'T00:00:00'); dd.setDate(dd.getDate() + 1);
    dateTo = dd.toISOString().slice(0, 10);
  }

  const btn = document.getElementById('ot-submit');
  // ใช้ตัวช่วยกลาง: ได้วงหมุน + ด่านกันกดซ้ำ และคืนสภาพปุ่มให้เองที่เดียว
  // ⚠️ เขียนให้ยาวพออ่านรู้เรื่อง — ปุ่มนี้กดแล้วรอหลายวินาทีถ้ามีไฟล์แนบ
  //    ข้อความสั้น ๆ ทำให้คนคิดว่าเครื่องค้าง แล้วกดซ้ำ (ปุ่มล็อกไว้แล้วก็จริง)
  const done = btnBusy(btn, OT.formFile
    ? 'กำลังอัปโหลดไฟล์ กรุณารอสักครู่...'
    : 'กำลังส่งใบคำขอโอที กรุณารอสักครู่...');
  if (!done) return;

  const doSubmit = (fileUrl) => {
    gasRun('otSubmit', {
      hrToken: S.hrToken, empId: empId, otType: otType,
      dateFrom: dateFrom, timeFrom: timeFrom, dateTo: dateTo, timeTo: timeTo,
      detail: detail, fileUrl: fileUrl || '',
    })
      .withSuccessHandler(r => {
        done();
        if (!r || !r.success) { showToast((r && r.message) || 'ส่งไม่สำเร็จ'); return; }
        showToast('ส่งคำขอ OT แล้ว (' + r.hours + ' ชม.)', true);
        go(S.role === 'HR' ? 'hr-dash' : 'ot-history');
      })
      .withFailureHandler(() => { done(); showToast('เกิดข้อผิดพลาด'); });
  };

  // อัปโหลดไฟล์ก่อน (ถ้ามี) — ใช้ leaveUploadFile ร่วมกับระบบลา
  if (OT.formFile) {
    const toStep2 = () => {
      if (btn && btn.dataset.busy === '1') btn.innerHTML = '<span class="spin"></span> กำลังส่ง...';
    };
    gasRun('leaveUploadFile', { hrToken: S.hrToken, fileData: OT.formFile.data, fileName: OT.formFile.name, mimeType: OT.formFile.type })
      // ⚠️ ของเดิมอ่าน r.url ซึ่งไม่มีจริง — leaveUploadFile คืนชื่อ fileUrl
      //    ผลคือไฟล์ขึ้น Drive สำเร็จ แต่ลิงก์เป็นค่าว่างทุกครั้ง
      //    ใบโอทีจึงไม่เคยมีไฟล์แนบเลย และไฟล์ค้างอยู่ใน Drive โดยไม่มีใครชี้ถึง
      .withSuccessHandler(r => {
        toStep2();
        if (r && r.success && r.fileUrl) { doSubmit(r.fileUrl); return; }
        // อัปโหลดไม่สำเร็จ → บอกให้รู้ ไม่ใช่ส่งใบเปล่าเงียบ ๆ
        showToast((r && r.message) || 'แนบไฟล์ไม่สำเร็จ — ส่งคำขอโดยไม่มีไฟล์แนบ');
        doSubmit('');
      })
      .withFailureHandler(() => {
        toStep2();
        showToast('แนบไฟล์ไม่สำเร็จ — ส่งคำขอโดยไม่มีไฟล์แนบ');
        doSubmit('');
      });
  } else {
    doSubmit('');
  }
}

// ════════ ประวัติ OT ของตัวเอง ════════
function loadOTHistory() {
  const box = document.getElementById('ot-history-list');
  if (box) box.innerHTML = '<div style="text-align:center;padding:20px;color:var(--tx3)">กำลังโหลด...</div>';
  // เดิมตรงนี้เรียก otFetchTeam เพื่อตัดสินว่าจะโชว์ปุ่ม "อนุมัติ OT" ไหม
  // ตอนนี้ปุ่มนั้นเปลี่ยนเป็น "รายงาน OT" ซึ่งแสดงให้ทุกคนเหมือนฝั่งลา
  // จึงไม่ต้องถามเซิร์ฟเวอร์ก่อนวาดหน้า — ประหยัดไปหนึ่งคำขอทุกครั้งที่เปิดหน้านี้
  // โหลดประเภทก่อน (ถ้ายังไม่มี) เพื่อแสดงชื่อ
  const load = () => gasRun('otGetMyRequests', { hrToken: S.hrToken })
    .withSuccessHandler(r => {
      if (!r || !r.success) { if (box) box.innerHTML = '<div style="padding:20px;color:var(--er)">โหลดไม่สำเร็จ</div>'; return; }
      OT.myRequests = r.requests || [];
      renderOTHistory(r);
    })
    .withFailureHandler(() => { if (box) box.innerHTML = '<div style="padding:20px;color:var(--er)">เกิดข้อผิดพลาด</div>'; });
  if (OT.types.length) load();
  else gasRun('otGetTypes', { hrToken: S.hrToken }).withSuccessHandler(r => { if (r && r.success) OT.types = r.types || []; load(); });
}

function renderOTHistory(r) {
  const box = document.getElementById('ot-history-list');
  if (!box) return;
  const reqs = OT.myRequests;
  if (!reqs.length) { box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">ยังไม่มีรายการ OT</div>'; return; }

  const pending = reqs.filter(x => x.status.indexOf('PENDING') === 0);
  const approved = reqs.filter(x => x.status === 'APPROVED');
  const others = reqs.filter(x => x.status.indexOf('PENDING') !== 0 && x.status !== 'APPROVED');

  let html = '';

  // รออนุมัติ
  if (pending.length) {
    html += '<div style="font-size:13px;font-weight:600;margin:4px 0 8px">รออนุมัติ</div>';
    html += pending.map(otHistoryCard).join('');
  }

  // อนุมัติแล้ว — รวมชั่วโมงตามประเภท (ปีปัจจุบัน)
  if (r.summary && Object.keys(r.summary).length) {
    html += `<div style="font-size:13px;font-weight:600;margin:14px 0 8px">อนุมัติแล้ว (ปี ${r.year})</div>`;
    Object.keys(r.summary).forEach(typeId => {
      const s = r.summary[typeId];
      const items = approved.filter(x => x.otType === typeId);
      html += `<div class="lv-card">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <div style="font-weight:600;color:var(--ac)">${otEsc(s.name)}</div>
          <div style="font-size:13px"><b>${s.hours}</b> ชม.</div>
        </div>
        <div style="margin-top:8px;display:flex;flex-direction:column;gap:6px">
          ${items.map(it => `<div style="font-size:12px;color:var(--tx2);display:flex;justify-content:space-between;gap:8px;border-top:1px solid var(--bd);padding-top:6px">
            <span>${otEsc(otFormatRange(it))}${it.fileUrl ? ` · <a href="${otEsc(it.fileUrl)}" target="_blank" style="color:var(--ac)">📎 ไฟล์แนบ</a>` : ''}</span><span style="white-space:nowrap">${it.hours} ชม.</span></div>`).join('')}
        </div>
      </div>`;
    });
  }

  // อื่นๆ (ยกเลิก/ปฏิเสธ) — พับเก็บไว้ แต่ยังบอกจำนวน (ดู foldSection)
  html += foldSection('ot-hist-other', 'ไม่อนุมัติ / ยกเลิก', others.length,
    others.map(otHistoryCard).join(''));

  box.innerHTML = html;
  foldBind(box);
  box.querySelectorAll('.ot-cancel-btn').forEach(b => b.addEventListener('click', () => otCancelRequest(b.getAttribute('data-id'), b)));
}

function otHistoryCard(r) {
  const st = OT_STATUS[r.status] || { text: r.status, cls: '' };
  const canCancel = r.status.indexOf('PENDING') === 0;
  return `<div class="lv-card">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
      <div style="font-weight:600">${otEsc(r.otTypeName)}</div>
      <span class="lv-badge ${st.cls}">${otEsc(st.text)}</span>
    </div>
    <div style="font-size:13px;color:var(--tx2);margin-top:4px">${otEsc(otFormatRange(r))} · ${otEsc(otHoursText(r.hours))}</div>
    ${r.detail ? `<div style="font-size:13px;margin-top:6px">${otEsc(r.detail)}</div>` : ''}
    ${otStepper(r.status)}
    ${r.fileUrl ? `<a href="${otEsc(r.fileUrl)}" target="_blank" style="font-size:12px;color:var(--ac)">📎 ไฟล์แนบ</a>` : ''}
    ${canCancel ? `<div style="margin-top:10px"><button class="btn o sm ot-cancel-btn" data-id="${otEsc(r.requestId)}" style="width:auto;padding:5px 14px;font-size:12px">ยกเลิกคำขอ</button></div>` : ''}
  </div>`;
}

// stepper (ใช้ร่วมแนวเดียวกับระบบลา)
function otStepper(status) {
  const steps = [{ label: 'หัวหน้า' }, { label: 'ผู้จัดการ' }, { label: 'บุคคล' }, { label: 'อนุมัติ' }];
  let activeIdx;
  if (status === 'PENDING_L1') activeIdx = 0;
  else if (status === 'PENDING_L2') activeIdx = 1;
  else if (status === 'PENDING_HR') activeIdx = 2;
  else if (status === 'APPROVED') activeIdx = 4;
  else return '';
  const dots = steps.map((s, i) => {
    let bg, col;
    if (i < activeIdx) { bg = 'var(--ok)'; col = '#fff'; }
    else if (i === activeIdx) { bg = '#c47d0a'; col = '#fff'; }
    else { bg = 'var(--sf2)'; col = 'var(--tx3)'; }
    const line = i < steps.length - 1 ? `<div style="flex:1;height:2px;background:${i < activeIdx ? 'var(--ok)' : 'var(--bd)'};margin:0 2px"></div>` : '';
    return `<div style="display:flex;align-items:center;${i < steps.length-1 ? 'flex:1' : ''}">
      <div style="display:flex;flex-direction:column;align-items:center;gap:2px">
        <div style="width:18px;height:18px;border-radius:50%;background:${bg};color:${col};font-size:10px;display:flex;align-items:center;justify-content:center">${i < activeIdx ? '✓' : (i+1)}</div>
        <div style="font-size:9px;color:var(--tx3);white-space:nowrap">${s.label}</div>
      </div>${line}</div>`;
  }).join('');
  return `<div style="display:flex;align-items:center;margin-top:10px;padding-top:8px;border-top:1px solid var(--bd)">${dots}</div>`;
}

function otCancelRequest(reqId, btn) {
  if (!reqId) return;
  if (!confirm('ยกเลิกคำขอ OT นี้?')) return;
  const done = btnBusy(btn, 'กำลังยกเลิก...');
  if (!done) return;
  gasRun('otCancel', { hrToken: S.hrToken, requestId: reqId })
    .withSuccessHandler(r => {
      done();
      if (!r || !r.success) { showToast((r && r.message) || 'ยกเลิกไม่สำเร็จ'); return; }
      showToast('ยกเลิกแล้ว', true);
      loadOTHistory();
    })
    .withFailureHandler(() => { done(); showToast('เกิดข้อผิดพลาด'); });
}

// ════════ อนุมัติ OT ════════
function loadOTApprovals() {
  const box = document.getElementById('ot-approve-list');
  if (box) box.innerHTML = '<div style="text-align:center;padding:20px;color:var(--tx3)">กำลังโหลด...</div>';
  const load = () => gasRun('otGetPendingApprovals', { hrToken: S.hrToken })
    .withSuccessHandler(r => {
      if (!r || !r.success) { if (box) box.innerHTML = '<div style="padding:20px;color:var(--er)">โหลดไม่สำเร็จ</div>'; return; }
      // กรองใบที่เพิ่งจัดการไปแล้วออก — สำเนาอาจยังตามไม่ทัน (ดู apprFilter)
      OT.pending = apprFilter(r.requests || []);
      renderOTApprovals();
    })
    .withFailureHandler(() => { if (box) box.innerHTML = '<div style="padding:20px;color:var(--er)">เกิดข้อผิดพลาด</div>'; });
  if (OT.types.length) load();
  else gasRun('otGetTypes', { hrToken: S.hrToken }).withSuccessHandler(r => { if (r && r.success) OT.types = r.types || []; load(); });
}

/**
 * เอาใบที่เพิ่งจัดการแล้วออกจากรายการ โดยไม่ถามเซิร์ฟเวอร์ใหม่
 * เหตุผลเดียวกับ lvDropPending ใน leave.js — ดูคำอธิบายเต็มที่นั่น
 * สรุป: การเขียนลงชีต การอ่านมาจากสำเนาที่ตามหลัง ถ้าโหลดใหม่ทุกครั้ง
 * หลังอนุมัติใบแรกจะช้ากลับไป 8–20 วินาที ซึ่งกระทบคนที่นั่งเคลียร์ใบรวดเดียว
 */
function otDropPending(ids) {
  apprMarkDone(ids);          // จำไว้เผื่อออกจากหน้าแล้วกลับเข้ามาก่อนสำเนาตามทัน
  const gone = {};
  (Array.isArray(ids) ? ids : [ids]).forEach(function (x) { gone[String(x)] = true; });
  OT.pending = (OT.pending || []).filter(function (x) { return !gone[String(x.requestId)]; });
  renderOTApprovals();
}

function renderOTApprovals() {
  const box = document.getElementById('ot-approve-list');
  if (!box) return;
  if (!OT.pending.length) { box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">ไม่มีคำขอรออนุมัติ</div>'; return; }

  box.innerHTML = OT.pending.map(r => {
    const hasAtt = r.attIn || r.attOut;
    const attLine = `<div style="font-size:14px;margin-top:8px;padding:7px 10px;border-radius:6px;background:${hasAtt ? 'rgba(196,125,10,.1)' : 'var(--sf2)'};color:${hasAtt ? '#c47d0a' : 'var(--tx3)'};font-weight:${hasAtt ? '600' : '400'}">
      เวลาเข้า/ออกจริง: ${hasAtt ? otEsc((r.attIn || '—') + ' - ' + (r.attOut || '—')) + ' ⚠️' : 'ไม่มี'}
    </div>`;
    return `<div class="lv-card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <div>
          <div style="font-weight:600">${otEsc(r.empName)} <span style="color:var(--tx3);font-weight:400;font-size:12px">(${otEsc(r.empId)})</span></div>
          <div style="font-size:13px;color:var(--ac);margin-top:2px">${otEsc(r.otTypeName)}</div>
        </div>
      </div>
      <div style="font-size:16px;font-weight:600;color:var(--tx1);margin-top:8px;padding:8px 10px;background:var(--sf2);border-radius:6px">
        ⏱ ${otEsc(otFormatRange(r))} · <span style="color:var(--ac)">${otEsc(otHoursText(r.hours))}</span>
      </div>
      ${r.detail ? `<div style="font-size:13px;margin-top:6px;padding:8px;background:var(--sf2);border-radius:6px">${otEsc(r.detail)}</div>` : ''}
      ${r.fileUrl ? `<a href="${otEsc(r.fileUrl)}" target="_blank" style="font-size:12px;color:var(--ac)">📎 ไฟล์แนบ</a>` : ''}
      ${attLine}
      <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:4px;font-size:12px;cursor:pointer"><input type="checkbox" class="ot-check" data-id="${otEsc(r.requestId)}"> เลือก</label>
        <button class="btn sm ot-approve-btn" data-id="${otEsc(r.requestId)}" style="width:auto;padding:5px 16px;font-size:13px;background:var(--ok)">อนุมัติ</button>
        <button class="btn o sm ot-reject-btn" data-id="${otEsc(r.requestId)}" style="width:auto;padding:5px 16px;font-size:13px;color:var(--er);border-color:var(--er)">ไม่อนุมัติ</button>
        <button class="btn o sm ot-apcancel-btn" data-id="${otEsc(r.requestId)}" style="width:auto;padding:5px 14px;font-size:13px;color:var(--tx2)">ยกเลิกให้</button>
      </div>
    </div>`;
  }).join('');

  // แถบเลือกหลายรายการ
  const bar = `<div style="display:flex;gap:8px;align-items:center;margin-bottom:12px;padding:10px;background:var(--sf2);border-radius:8px">
    <label style="display:flex;align-items:center;gap:4px;font-size:13px;cursor:pointer"><input type="checkbox" id="ot-check-all"> เลือกทั้งหมด</label>
    <button class="btn sm" id="ot-approve-selected" style="width:auto;padding:5px 16px;font-size:13px;background:var(--ok)">อนุมัติที่เลือก</button>
  </div>`;
  box.innerHTML = bar + box.innerHTML;

  box.querySelectorAll('.ot-approve-btn').forEach(b => b.addEventListener('click', () => otApproveRequest(b.getAttribute('data-id'), b)));
  box.querySelectorAll('.ot-reject-btn').forEach(b => b.addEventListener('click', () => otRejectRequest(b.getAttribute('data-id'), b)));
  box.querySelectorAll('.ot-apcancel-btn').forEach(b => b.addEventListener('click', () => otCancelByApproverAction(b.getAttribute('data-id'), b)));
  // ปุ่ม "อนุมัติที่เลือก" เริ่มเป็นสีเทากดไม่ได้ จนกว่าจะติ๊กอย่างน้อยหนึ่งรายการ
  bulkBtnBind('ot-approve-selected', 'ot-check-all', '.ot-check', box, 'อนุมัติที่เลือก');
  const apprSel = document.getElementById('ot-approve-selected');
  if (apprSel) apprSel.addEventListener('click', otApproveSelected);
}

function otApproveRequest(reqId, btn) {
  if (!reqId) return;
  const done = btnBusy(btn, 'กำลังอนุมัติ...');
  if (!done) return;          // กดซ้ำระหว่างรอ
  gasRun('otApprove', { hrToken: S.hrToken, requestId: reqId })
    .withSuccessHandler(r => {
      done();
      if (!r || !r.success) { showToast((r && r.message) || 'อนุมัติไม่สำเร็จ'); return; }
      showToast(r.message || 'อนุมัติเรียบร้อย', true);
      otDropPending(reqId);
    })
    .withFailureHandler(() => { done(); showToast('เกิดข้อผิดพลาด'); });
}

// อนุมัติหลายรายการที่เลือก (ทีละอันต่อเนื่อง)
function otApproveSelected() {
  const ids = Array.from(document.querySelectorAll('.ot-check:checked')).map(c => c.getAttribute('data-id'));
  if (!ids.length) { showToast('ยังไม่ได้เลือกรายการ'); return; }
  if (!confirm('อนุมัติ ' + ids.length + ' รายการที่เลือก?')) return;
  // ปุ่มเดียวแต่ยิงหลายรอบต่อเนื่อง — ต้องหมุนจนครบ และบอกว่าถึงรายการที่เท่าไร
  const btnSel = document.getElementById('ot-approve-selected');
  const unbusy = btnBusy(btnSel, 'กำลังอนุมัติ 1/' + ids.length + '...');
  if (!unbusy) return;
  let done = 0, ok = 0;
  const okIds = [];           // เอาออกเฉพาะใบที่สำเร็จจริง
  const next = () => {
    if (done >= ids.length) {
      unbusy();
      showToast('อนุมัติสำเร็จ ' + ok + '/' + ids.length + ' รายการ', true);
      otDropPending(okIds);
      return;
    }
    if (btnSel && btnSel.dataset.busy === '1') {
      btnSel.innerHTML = '<span class="spin"></span> กำลังอนุมัติ ' + (done + 1) + '/' + ids.length + '...';
    }
    gasRun('otApprove', { hrToken: S.hrToken, requestId: ids[done] })
      .withSuccessHandler(r => {
        if (r && r.success) { ok++; okIds.push(ids[done]); }
        done++; next();
      })
      .withFailureHandler(() => { done++; next(); });
  };
  next();
}

function otRejectRequest(reqId, btn) {
  const reason = prompt('เหตุผลที่ไม่อนุมัติ (จำเป็น):', '');
  if (reason === null) return;
  if (!reason.trim()) { showToast('กรุณากรอกเหตุผล'); return; }
  // เริ่มหมุนหลังปิดกล่องถามเหตุผลแล้ว
  const done = btnBusy(btn, 'กำลังบันทึกการไม่อนุมัติ...');
  if (!done) return;
  gasRun('otReject', { hrToken: S.hrToken, requestId: reqId, rejectReason: reason.trim() })
    .withSuccessHandler(r => {
      done();
      if (!r || !r.success) { showToast((r && r.message) || 'ไม่สำเร็จ'); return; }
      showToast('ปฏิเสธคำขอแล้ว', true);
      otDropPending(reqId);
    })
    .withFailureHandler(() => { done(); showToast('เกิดข้อผิดพลาด'); });
}

function otCancelByApproverAction(reqId, btn) {
  const reason = prompt('ยกเลิกใบ OT ให้พนักงาน\nระบุเหตุผล (จำเป็น):', '');
  if (reason === null) return;
  if (!reason.trim()) { showToast('กรุณากรอกเหตุผล'); return; }
  const done = btnBusy(btn, 'กำลังยกเลิก...');
  if (!done) return;
  gasRun('otCancelByApprover', { hrToken: S.hrToken, requestId: reqId, cancelReason: reason.trim() })
    .withSuccessHandler(r => {
      done();
      if (!r || !r.success) { showToast((r && r.message) || 'ยกเลิกไม่สำเร็จ'); return; }
      showToast('ยกเลิกใบ OT แล้ว', true);
      otDropPending(reqId);
    })
    .withFailureHandler(() => { done(); showToast('เกิดข้อผิดพลาด'); });
}

// ══════════════════════════════════════════════════════════════
//  🔑 ตัวตัดสินว่า "คำตอบนี้คือรายงานสรุปไหม" — ตัวเดียวใช้ทุกที่
//
//  🚫🚫 บทเรียน 2 ธ.ค. 2569: แอปนี้ใช้ชื่อ r.summary เป็น "ก้อนสถิติ"
//     อยู่แล้วในหลายที่ ตัดสินด้วย truthy จึงส่งรายงานรายวันเข้าตัววาดสรุป
//  ✅ เทียบชนิดตรง === true (object ไม่เท่ากับ true) + รับชื่อ reportKind
// ══════════════════════════════════════════════════════════════
function otเป็นสรุป(r) {
  return !!(r && (r.summary === true || r.reportKind === 'otSummary'));
}

// ── คอลัมน์ของผลลัพธ์ชุดนี้ — ที่เดียวที่นิยามว่ามีช่องอะไร ──
//  🔑 ตารางบนจอกับ CSV ต้องใช้ตัวนี้ตัวเดียวกัน
//     🚫 ถ้าเขียนซ้ำสองที่ วันหนึ่งจะไม่ตรงกันแล้วไม่มีใครรู้ (เจอมาแล้วในรายงานลา)
//  🔑 หัวคอลัมน์ = ชื่อประเภท + อัตราในวงเล็บ ตามที่ ED ออกแบบ
//     เพราะ 1 ประเภทมีอัตราเดียว จึงไม่ต้องทำหัวตารางสองชั้น
function otคอลัมน์(r) {
  const types = Array.isArray(r && r.types) ? r.types : [];
  const หัว = function (t) {
    const อัตรา = (t.rate === null || t.rate === undefined || t.rate === '')
      ? '' : ' (' + t.rate + ')';
    return String(t.name || t.id) + อัตรา;
  };
  return { types: types, หัว: หัว };
}

// ── สลับโหมดสรุป ──
function otโหมดเปลี่ยน() {
  const ชบ = document.getElementById('otr-summary');
  OT.สรุป = !!(ชบ && ชบ.checked);

  // 🚫 ซ่อนตัวกรองสถานะในโหมดสรุป — รายงานสรุปนิยามสถานะของตัวเอง
  const st = document.getElementById('otr-status-wrap');
  if (st) st.style.display = OT.สรุป ? 'none' : '';

  const ปุ่ม = document.getElementById('otr-search');
  if (ปุ่ม && !ปุ่ม.disabled) ปุ่ม.textContent = OT.สรุป ? 'ค้นหาแบบสรุป' : 'ค้นหา';

  // ⚠️ ล้างผลเดิมทิ้ง คอลัมน์สองโหมดไม่เหมือนกันเลย
  OT.report = [];
  OT.ผลสรุป = null;
  const box = document.getElementById('otr-result');
  if (box) box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">เลือกเงื่อนไขแล้วกด “ค้นหา”</div>';
  otเตือนธง(null);
}

// ── คำเตือนจากธงที่ฐานข้อมูลส่งมา ──
//  🔑 ห้าตัว ตรวจคนละเรื่อง — แสดงทุกตัวที่เป็นปัญหา ไม่เลือกตัวเดียว
//  🚫 ห้ามเงียบ ชั่วโมงโอทีเอาไปคิดเงิน
function otเตือนธง(r) {
  const box = document.getElementById('otr-sumwarn');
  if (!box) return;
  if (!otเป็นสรุป(r)) { box.style.display = 'none'; box.innerHTML = ''; return; }

  const ปัญหา = [];
  if (r.overlapOk === false) {
    ปัญหา.push('<b>มีใบโอทีของคนเดียวกันซ้อนเวลากัน ' +
               (Number(r.overlaps) || 0) + ' คู่</b><br>' +
               'ชั่วโมงถูกนับสองรอบ — เสี่ยงจ่ายเกิน');
  }
  if (r.typesOk === false) {
    const ชื่อ = (r.typesBad || []).map(otEsc).join(', ');
    ปัญหา.push('<b>มีใบโอทีที่ประเภทไม่ตรงกับตารางประเภทโอที</b>' +
               (ชื่อ ? ' — ' + ชื่อ : '') +
               '<br>ใบเหล่านั้นไม่ถูกนับในรายงานนี้ กรุณาซิงก์ตารางประเภทโอที');
  }
  if (r.keysOk === false) {
    ปัญหา.push('<b>ตารางประเภทโอทีมีชื่อซ้ำกันข้ามประเภท</b> — การจับคู่จึงกำกวม');
  }
  if (r.ratesOk === false) {
    ปัญหา.push('<b>มีประเภทที่ไม่มีอัตรา</b> — หัวคอลัมน์จะไม่มีตัวเลขอัตรากำกับ');
  }
  if (r.sumOk === false) {
    ปัญหา.push('<b>ตัวเลขบางส่วนไม่ได้แสดง</b> — มีประเภทที่ถูกซ่อนทั้งที่มีข้อมูล');
  }

  if (!ปัญหา.length) { box.style.display = 'none'; box.innerHTML = ''; return; }
  box.style.display = '';
  box.innerHTML =
    '<div class="card" style="padding:12px;margin:0;border-color:var(--er)">' +
    '<div style="font-size:12px;color:var(--er);font-weight:600;line-height:1.6">' +
    '🚫 ฐานข้อมูลแจ้งว่าตรวจตัวเลขไม่ผ่าน<br>' +
    '<span style="font-weight:400">• ' + ปัญหา.join('<br>• ') +
    '<br><b>อย่าใช้ตัวเลขชุดนี้คิดเงิน</b> กรุณาแจ้งผู้ดูแลระบบ</span></div></div>';
}

// ════════ รายงาน OT ════════
function loadOTReport() {
  // ── ล้างรายชื่อที่ติ๊กไว้ทุกครั้งที่เข้าหน้า (ED ขอไว้ตอนทำหน้าขอแก้เวลา) ──
  //  🚫 ถ้าค้างไว้ ผู้ใช้กดสร้างรายงานจะได้ของคนที่ไม่ได้ตั้งใจเลือก
  //     โดยไม่มีอะไรบอก เพราะการ์ดอาจยังไม่ถูกวาดตอนนั้น
  if (typeof filล้างติ๊ก === 'function') filล้างติ๊ก('otr');

  // ⚠️⚠️ ล้างตัวกรองฝ่าย/ประเภท/แผนกทุกครั้งที่เข้าหน้า — บทเรียนข้อ 66
  //    🚫 ถ้าไม่ล้าง ผู้ใช้กลับเข้ามาเจอรายงานที่กรองไว้โดยไม่เห็นว่ากรองอยู่
  OT.fil = { ฝ่าย: {}, ประเภท: {}, แผนก: {} };

  // ⚠️ ล้างโหมดสรุปด้วย — บทเรียนข้อ 66 เหมือนกัน
  OT.ผลสรุป = null;
  const ชบสรุป = document.getElementById('otr-summary');
  if (ชบสรุป) ชบสรุป.checked = false;
  otโหมดเปลี่ยน();

  // ประเภทลงตัวกรอง
  const typeSel = document.getElementById('otr-f-type');
  if (typeSel) {
    const fill = () => { typeSel.innerHTML = '<option value="">ทุกประเภท</option>' + OT.types.map(t => `<option value="${otEsc(t.id)}">${otEsc(t.name)}</option>`).join(''); };
    if (OT.types.length) fill();
    else gasRun('otGetTypes', { hrToken: S.hrToken }).withSuccessHandler(r => { if (r && r.success) { OT.types = r.types || []; fill(); } });
  }
  // วันที่ default: ต้นเดือน - วันนี้
  const today = new Date();
  const first = new Date(today.getFullYear(), today.getMonth(), 1);
  const fmt = d => d.toISOString().slice(0, 10);
  const ff = document.getElementById('otr-f-from'); if (ff && !ff.value) ff.value = fmt(first);
  const ft = document.getElementById('otr-f-to'); if (ft && !ft.value) ft.value = fmt(today);

  // ดึงทีมเติม dropdown (เบา)
  const sel = document.getElementById('otr-f-emp');
  if (sel) sel.innerHTML = '<option value="">กำลังโหลด...</option>';
  otFetchTeam(
    r => {
      if (r && r.success) {
        OT.reportCanVoid = !!r.isHR;
        OT.seesAll = !!r.seesAll;
        otFillReportDropdown(r.team || []);
      }
      else if (sel) sel.innerHTML = '<option value="">เลือกชื่อพนักงาน</option>';
    },
    () => { if (sel) sel.innerHTML = '<option value="">เลือกชื่อพนักงาน</option>'; }
  );

  const box = document.getElementById('otr-result');
  if (box) box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">เลือกเงื่อนไขแล้วกด “ค้นหา”</div>';
}

/** ชิปเปลี่ยน → เติม dropdown ใหม่ (รายชื่ออยู่ในมือแล้ว ไม่ถามเซิร์ฟเวอร์) */
/** การติ๊กเปลี่ยน → อัปเดตปุ่มสร้างรายงาน
 *  🚫 ปิดปุ่มเมื่อชิปกรองจนไม่เหลือใคร "และ" ยังไม่ติ๊กใคร
 *     ไม่งั้นหน้าเว็บจะส่งรายชื่อว่างไป ซึ่งหลังบ้านตีความว่า "ทุกคน"
 *     → รายงานออกมาตรงข้ามกับที่ผู้ใช้สั่งโดยสมบูรณ์ */
function otติ๊กเปลี่ยน() {
  const btn = document.getElementById('otr-run');
  if (!btn) return;
  const ติ๊ก = (typeof filคนที่ติ๊ก === 'function') ? filคนที่ติ๊ก('otr') : [];
  if (ติ๊ก.length) { btn.disabled = false; return; }
  const ผล = filคัด(OT.team || [], OT.fil);
  btn.disabled = !!(ผล.ใช้ตัวกรอง && ผล.ผ่าน.length === 0);
}

function otFilChanged() { otFillReportDropdown(OT.team); }

function otDeptNone() {
  OT.fil.แผนก = {};
  otFillReportDropdown(OT.team);
}

function otFillReportDropdown(list) {
  const sel = document.getElementById('otr-f-emp');
  if (!sel) return;
  const people = Array.isArray(list) ? list : [];

  // ── ชิปฝ่าย/ประเภท/แผนก — วาดเฉพาะคนที่เห็นพนักงานทุกคน ──
  //  🔑 เหตุผลเดียวกับหน้ารายงานการลา (ED เสนอ 27 พ.ย. 2569)
  const มีชิป = filวาดการ์ด('otr', OT.seesAll && people.length > 1, otDeptNone);
  let ผลกรอง = { ผ่าน: people, ตัดออก: 0, ใช้ตัวกรอง: false };
  if (มีชิป) {
    ผลกรอง = filคัด(people, OT.fil);
    filวาดชิป('otr', people, OT.fil, otFilChanged);
    filบอกผล('otr-fil-note', ผลกรอง);
  }

  // ── ติ๊กเลือกรายคน — เพิ่ม 4 ธ.ค. 2569 (ฟังก์ชันร่วมกับรายงานลา) ──
  //  🔑 วาดหลังชิป เพราะรายชื่อที่ติ๊กได้ต้องเป็นชุดที่ชิปเหลือไว้
  //  ✅ ชิปเปลี่ยน → otFilChanged เรียก otFillReportDropdown ซ้ำ → การ์ดนี้วาดใหม่เอง
  //     จึงไม่ต้องต่อสายเพิ่มที่ otFilChanged
  //  ⚠️ เงื่อนไขเดียวกับชิป — คนที่เห็นแต่ของตัวเองไม่ต้องมีการ์ดนี้
  filวาดติ๊ก('otr', OT.seesAll && people.length > 1, people, otติ๊กเปลี่ยน);

  const wrap = sel.parentElement;
  if (people.length <= 1) { if (wrap) wrap.style.display = 'none'; return; }
  if (wrap) wrap.style.display = '';
  const cur = sel.value;

  // ── 🔑 "เลือกคนเดียวไว้ มีชิปเพิ่ม → คนเดียวชนะ" (ED ตัดสิน 27 พ.ย. 2569) ──
  //   🚫 ถ้าตัวเลือกที่เลือกไว้หายจาก <select> เบราว์เซอร์จะเด้งกลับเป็น "ทุกคน"
  //      เงียบ ๆ แล้วได้รายงานทุกคนทั้งที่เพิ่งเลือกคนเดียวไว้
  let แสดง = ผลกรอง.ผ่าน;
  let หลุด = null;
  if (cur && !แสดง.some(m => String(m.id) === cur)) {
    หลุด = people.filter(m => String(m.id) === cur)[0] || null;
    if (หลุด) แสดง = [หลุด].concat(แสดง);
  }

  sel.innerHTML = '<option value="">' +
      (ผลกรอง.ใช้ตัวกรอง
        ? 'ทุกคนที่ตัวกรองเหลือไว้ (' + ผลกรอง.ผ่าน.length + ' คน)'
        : 'ทุกคน') + '</option>' +
    แสดง.map(m => {
      const ป้าย = (หลุด && String(m.id) === cur) ? ' — ไม่ตรงตัวกรอง' : '';
      return `<option value="${otEsc(m.id)}">${otEsc(m.name || m.id)} (${otEsc(m.id)})${otEsc(ป้าย)}</option>`;
    }).join('');
  if (cur) sel.value = cur;

  // ⚠️ ต่อท้ายข้อความของ filบอกผล ไม่เขียนทับ — สองเรื่องต้องเห็นพร้อมกัน
  if (มีชิป && cur) {
    const หมาย = document.getElementById('otr-fil-note');
    if (หมาย) {
      หมาย.innerHTML +=
        '<br><span style="color:var(--ac);font-weight:600">เลือกชื่อไว้ 1 คน — ' +
        'รายงานจะใช้คนนี้คนเดียว ตัวกรองฝ่าย/ประเภท/แผนกไม่มีผล</span>' +
        (หลุด ? '<br><span style="color:#b45309">⚠️ คนที่เลือกไว้ไม่ตรงกับตัวกรอง</span>' : '');
    }
  }

  const ปุ่ม = document.getElementById('otr-search');
  if (ปุ่ม) ปุ่ม.disabled = (!cur && ผลกรอง.ใช้ตัวกรอง && ผลกรอง.ผ่าน.length === 0);
}

/** เปลี่ยนสถานะใบในรายงานที่ถืออยู่เป็น "ถูกยกเลิก" แล้ววาดใหม่ (ไม่ถามเซิร์ฟเวอร์) */
function otMarkVoided(reqId) {
  (OT.report || []).forEach(function (r) {
    if (String(r.requestId) === String(reqId)) r.status = 'VOIDED';
  });
  renderOTReport(OT.report || []);
}

function runOTReport() {
  const box = document.getElementById('otr-result');
  box.innerHTML = '<div style="text-align:center;padding:20px;color:var(--tx3)">กำลังโหลด...</div>';
  const done = btnBusy(document.getElementById('otr-search'), 'กำลังค้นหา...');
  if (!done) return;
  const empVal = document.getElementById('otr-f-emp').value;

  // ── ชื่อที่จะส่งไปให้รายงาน (เหตุผลเต็มอยู่ใน leave.js ที่ runLeaveReport) ──
  //  🚫🚫 ห้ามส่งอาร์เรย์ว่าง — Edge แปลง [] เป็น null แล้ว ot_report_for
  //     ตีความว่า "ไม่กรอง = ทุกคน" ซึ่งตรงข้ามกับที่ผู้ใช้สั่ง
  // ── ติ๊กไว้ = ชนะทุกอย่าง (เพิ่ม 4 ธ.ค. 2569) ──
  //  🔑 ลำดับเดิมยังอยู่ครบ แค่เติมชั้นบนสุดเข้ามา
  //     ติ๊กไว้ → เฉพาะคนที่ติ๊ก · ไม่ติ๊ก + มีชิป → ชิป · ไม่เลือกอะไร → ทุกคน
  const otติ๊ก = (typeof filคนที่ติ๊ก === 'function') ? filคนที่ติ๊ก('otr') : [];
  let otEmpIds = null;
  if (otติ๊ก.length) {
    otEmpIds = otติ๊ก.map(x => String(x));
  } else if (empVal) {
    otEmpIds = [empVal];
  } else if (OT.seesAll) {
    const ผล = filคัด(OT.team, OT.fil);
    if (ผล.ใช้ตัวกรอง) {
      if (ผล.ผ่าน.length === 0) {
        done();
        showToast('ตัวกรองฝ่าย/ประเภท/แผนกไม่ตรงกับใครเลย — กรุณาเลือกใหม่');
        box.innerHTML = '';
        return;
      }
      otEmpIds = ผล.ผ่าน.map(m => String(m.id));
    }
  }

  const ของส่ง = {
    hrToken: S.hrToken,
    empIds: otEmpIds,
    otType: document.getElementById('otr-f-type').value,
    dateFrom: document.getElementById('otr-f-from').value,
    dateTo: document.getElementById('otr-f-to').value,
  };
  // 🚫 โหมดสรุปไม่ส่งตัวกรองสถานะ — รายงานสรุปนิยามสถานะของตัวเอง
  if (!OT.สรุป) ของส่ง.status = document.getElementById('otr-f-status').value;

  gasRun(OT.สรุป ? 'hrGetOtSummary' : 'otGetReport', ของส่ง)
    .withSuccessHandler(r => {
      done();
      if (!r || !r.success) { box.innerHTML = '<div style="padding:20px;color:var(--er)">' + otEsc((r && r.message) || 'โหลดไม่สำเร็จ') + '</div>'; return; }
      // 🔑 วาดตามธงที่เซิร์ฟเวอร์ส่งมา ไม่ใช่เช็กบ็อกซ์บนจอ
      //    ⚠️ ผู้ใช้อาจติ๊กเปลี่ยนโหมดระหว่างที่คำขอยังค้างอยู่
      if (otเป็นสรุป(r)) {
        OT.ผลสรุป = r;
        OT.report = [];
        renderOTSummary(r);
      } else {
        OT.ผลสรุป = null;
        OT.report = r.rows || [];
        OT.reportCanVoid = !!r.canVoid;
        renderOTReport(OT.report);
      }
    })
    .withFailureHandler(() => { done(); box.innerHTML = '<div style="padding:20px;color:var(--er)">เกิดข้อผิดพลาด</div>'; });
}

// 🔑🔑 ตัววาดต้องตั้งสภาพหน้าของตัวเองทุกครั้ง ไม่ฝากไว้กับตัวสลับโหมด
//    🚫 บทเรียน 2 ธ.ค. 2569: ทางไหนที่ไม่ผ่านตัวสลับ จะทิ้งหน้าตาโหมดอื่นค้างไว้
function renderOTReport(rows) {
  const stw = document.getElementById('otr-status-wrap');
  if (stw) stw.style.display = '';
  otเตือนธง(null);

  const box = document.getElementById('otr-result');
  if (!rows.length) { box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">ไม่พบข้อมูล</div>'; return; }

  const totalHours = rows.filter(r => r.status === 'APPROVED').reduce((s, r) => s + (Number(r.hours) || 0), 0);
  let html = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:6px">
    <div style="font-size:13px;color:var(--tx2)">พบ ${rows.length} รายการ · อนุมัติแล้วรวม <b>${totalHours}</b> ชม.</div>
    <div style="display:flex;gap:6px">
      <button class="btn o sm" id="otr-pdf" style="width:auto;padding:5px 14px;font-size:12px">พิมพ์ PDF</button>
      <button class="btn o sm" id="otr-export" style="width:auto;padding:5px 14px;font-size:12px">Export CSV</button>
    </div>
  </div>`;

  html += `<div style="overflow-x:auto;border:1px solid var(--bd);border-radius:12px">
    <table style="width:100%;border-collapse:collapse;font-size:13px;white-space:nowrap">
    <thead><tr style="background:var(--sf2)">
      <th style="padding:9px 10px;text-align:left;position:sticky;left:0;background:var(--sf2)">พนักงาน</th>
      <th style="padding:9px 10px;text-align:left">ประเภท</th>
      <th style="padding:9px 10px;text-align:left">ช่วง OT</th>
      <th style="padding:9px 10px;text-align:center">เวลาออกงาน</th>
      <th style="padding:9px 10px;text-align:center">สถานะ</th>
    </tr></thead><tbody>`;

  rows.forEach((r, idx) => {
    const st = OT_STATUS[r.status] || { text: r.status, cls: '' };
    html += `<tr class="otr-row" data-idx="${idx}" style="border-top:1px solid var(--bd);cursor:pointer">
      <td style="padding:8px 10px;position:sticky;left:0;background:var(--bg)">
        <div style="font-weight:600">${otEsc(r.empName)}</div>
        <div style="font-size:11px;color:var(--tx3)">${otEsc(r.empId)}</div>
      </td>
      <td style="padding:8px 10px;color:var(--ac)">${otEsc(r.otTypeName)}</td>
      <td style="padding:8px 10px">
        <div>${otEsc(otFormatRange(r))}</div>
        <div style="font-size:11px;color:var(--tx3)"><b>${otEsc(otHoursText(r.hours))}</b></div>
      </td>
      <td style="padding:8px 10px;text-align:center;color:${r.attOut ? '#c47d0a' : 'var(--tx3)'}">${r.attOut ? otEsc(r.attOut) : '—'}</td>
      <td style="padding:8px 10px;text-align:center"><span class="lv-badge ${st.cls}">${otEsc(st.text)}</span></td>
    </tr>`;
    const canVoid = OT.reportCanVoid && (r.status === 'APPROVED' || r.status.indexOf('PENDING') === 0);
    const chain = [];
    if (r.l1By) chain.push(`หัวหน้า: ${otEsc(r.l1By)}${r.l1At ? ' (' + otEsc(otShortDT(r.l1At)) + ')' : ''}`);
    if (r.l2By) chain.push(`ผู้จัดการ: ${otEsc(r.l2By)}${r.l2At ? ' (' + otEsc(otShortDT(r.l2At)) + ')' : ''}`);
    if (r.hrBy) chain.push(`บุคคล: ${otEsc(r.hrBy)}${r.hrAt ? ' (' + otEsc(otShortDT(r.hrAt)) + ')' : ''}`);
    if (r.rejectBy) chain.push(`ปฏิเสธ/ยกเลิก: ${otEsc(r.rejectBy)}`);
    html += `<tr class="otr-detail" data-detail="${idx}" style="display:none;background:var(--sf)">
      <td colspan="5" style="padding:12px 14px;border-top:1px solid var(--bd);white-space:normal">
        ${r.detail ? `<div style="font-size:13px;margin-bottom:6px"><b>รายละเอียด:</b> ${otEsc(r.detail)}</div>` : ''}
        ${chain.length ? `<div style="font-size:12px;color:var(--tx2);margin-bottom:6px">${chain.join(' · ')}</div>` : ''}
        <div style="font-size:11px;color:var(--tx3);margin-bottom:6px">เลขที่: ${otEsc(r.requestId)}${r.createdBy ? ' · ผู้บันทึก: ' + otEsc(r.createdBy) : ''}</div>
        ${r.fileUrl ? `<a href="${otEsc(r.fileUrl)}" target="_blank" style="font-size:12px;color:var(--ac)">📎 ไฟล์แนบ</a>` : ''}
        ${canVoid ? `<div style="margin-top:8px"><button class="btn o sm otr-void-btn" data-id="${otEsc(r.requestId)}" style="width:auto;padding:5px 14px;font-size:12px;color:var(--er);border-color:var(--er)">ยกเลิกใบ OT</button></div>` : ''}
      </td>
    </tr>`;
  });
  html += '</tbody></table></div>';

  box.innerHTML = html;
  const exp = document.getElementById('otr-export'); if (exp) exp.addEventListener('click', exportOTReportCSV);
  const pdf = document.getElementById('otr-pdf'); if (pdf) pdf.addEventListener('click', printOTReportPDF);
  box.querySelectorAll('.otr-row').forEach(row => {
    row.addEventListener('click', () => {
      const idx = row.getAttribute('data-idx');
      const detail = box.querySelector('.otr-detail[data-detail="' + idx + '"]');
      if (detail) detail.style.display = (detail.style.display === 'none') ? 'table-row' : 'none';
    });
  });
  box.querySelectorAll('.otr-void-btn').forEach(b => b.addEventListener('click', (e) => { e.stopPropagation(); otVoidRequest(b.getAttribute('data-id'), b); }));
}

// พิมพ์รายงาน OT เป็น PDF (เปิดหน้าต่างพิมพ์ → ผู้ใช้ Save as PDF)
// คอลัมน์ตามที่ฝ่ายบุคคลระบุ สำหรับพนักงานเซ็นตอนเลิกงาน
function printOTReportPDF() {
  if (!OT.report.length) { showToast('ไม่มีข้อมูล'); return; }
  const esc = s => String(s == null ? '' : s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const rows = OT.report;

  let body = '';
  rows.forEach((r, idx) => {
    const st = (OT_STATUS[r.status] || { text: r.status }).text;
    body += `<tr>
      <td>${idx + 1}</td>
      <td>${esc(r.requestId)}</td>
      <td>${esc(r.empId)}</td>
      <td>${esc(r.empName)}</td>
      <td>${esc(r.otTypeName)}</td>
      <td>${esc(r.detail)}</td>
      <td>${esc(otFmtDate(r.dateFrom))}</td>
      <td>${esc(otFmtDate(r.dateTo))}</td>
      <td>${esc(r.timeFrom)}-${esc(r.timeTo)}</td>
      <td style="text-align:center">${esc(r.hours)}</td>
      <td>${esc(r.attOut || '')}</td>
      <td>${esc(st)}</td>
      <td>${esc(r.l1By || '')}</td>
      <td>${esc(r.l2By || '')}</td>
      <td>${esc(r.hrBy || '')}</td>
      <td style="min-width:60px"></td>
    </tr>`;
  });

  const totalHours = rows.filter(r => r.status === 'APPROVED').reduce((s, r) => s + (Number(r.hours) || 0), 0);
  const win = window.open('', '_blank');
  win.document.write(`<!DOCTYPE html><html lang="th"><head><meta charset="utf-8">
    <title>รายงานการขอ OT</title>
    <style>
      body{font-family:'Sarabun','TH Sarabun New',sans-serif;padding:16px;font-size:12px;color:#000}
      h2{text-align:center;margin:0 0 4px}
      .sub{text-align:center;font-size:12px;color:#555;margin-bottom:12px}
      table{width:100%;border-collapse:collapse}
      th,td{border:1px solid #333;padding:4px 6px;font-size:11px;vertical-align:top}
      th{background:#eee;text-align:center}
      .foot{margin-top:8px;font-size:12px;font-weight:bold;text-align:right}
      @media print{ .noprint{display:none} }
    </style></head><body>
    <h2>รายงานการขอทำงานล่วงเวลา (OT)</h2>
    <div class="sub">SOM HR System — พิมพ์วันที่ ${otFmtDate(new Date().toISOString().slice(0,10))}</div>
    <table>
      <thead><tr>
        <th>#</th><th>เลขที่</th><th>รหัส</th><th>ชื่อ</th><th>ประเภท</th><th>รายละเอียดงาน</th>
        <th>เริ่ม</th><th>ถึง</th><th>เวลา</th><th>ชม.OT</th><th>เวลาออกงาน</th><th>สถานะ</th>
        <th>หัวหน้า</th><th>ผู้จัดการ</th><th>บุคคล</th><th>ลายเซ็น</th>
      </tr></thead>
      <tbody>${body}</tbody>
    </table>
    <div class="foot">รวมชั่วโมง OT ที่อนุมัติแล้ว: ${totalHours} ชม.</div>
    <div class="noprint" style="text-align:center;margin-top:16px">
      <button onclick="window.print()" style="padding:8px 24px;font-size:14px;cursor:pointer">พิมพ์ / บันทึกเป็น PDF</button>
    </div>
  </body></html>`);
  win.document.close();
}

function otVoidRequest(reqId, btn) {
  const reason = prompt('ยกเลิกใบ OT (HR)\nระบุเหตุผล:', '');
  if (reason === null) return;
  const done = btnBusy(btn, 'กำลังยกเลิก...');
  if (!done) return;
  gasRun('otVoidByHR', { hrToken: S.hrToken, requestId: reqId, voidReason: reason.trim() })
    .withSuccessHandler(r => {
      done();
      if (!r || !r.success) { showToast((r && r.message) || 'ยกเลิกไม่สำเร็จ'); return; }
      showToast('ยกเลิกใบ OT แล้ว', true);
      otMarkVoided(reqId);   // แก้สถานะในมือ ไม่ค้นใหม่ (ดูเหตุผลที่ lvMarkVoided)
    })
    .withFailureHandler(() => { done(); showToast('เกิดข้อผิดพลาด'); });
}

// Export CSV (ตามคอลัมน์ที่ผู้ใช้ระบุ)
// ══════════════════════════════════════════════════════════════
//  ตารางรายงานสรุปโอที (รายคน)
//
//  🔑 หัวคอลัมน์ = ชื่อประเภท + อัตราในวงเล็บ เช่น "OT วันหยุด (3)"
//     ED ชี้ว่า 1 ประเภทมีอัตราเดียว จึงเป็นหัวชั้นเดียว
//  🔑 คอลัมน์มาจาก r.types ที่ฐานข้อมูลส่งมา ไม่ใช่รายการที่ฝังไว้ที่นี่
//  🚫 ไม่มีการคำนวณใด ๆ ในหน้าเว็บ — ทุกเลขมาจากฐานข้อมูลตรง ๆ
//  🚫 ไม่มีช่อง "ชั่วโมงคิดอัตรา" ตามที่ตกลงกับ ED — ระบบไม่มีข้อมูลค่าแรง
//     แต่ค่าอัตรามาอยู่ใน r.types แล้ว วันหน้าคิดเงินไม่ต้องหาใหม่
// ══════════════════════════════════════════════════════════════
function renderOTSummary(r) {
  const box = document.getElementById('otr-result');
  if (!box) return;

  // ⚠️ โหมดสรุปซ่อนตัวกรองสถานะ — ตัววาดตั้งเองไม่ฝากตัวสลับโหมด
  const stw = document.getElementById('otr-status-wrap');
  if (stw) stw.style.display = 'none';
  otเตือนธง(r);

  const คอ = otคอลัมน์(r);
  const types = คอ.types;
  const หัว = คอ.หัว;
  const rows = Array.isArray(r.rows) ? r.rows : [];

  if (!rows.length) {
    box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">ไม่พบข้อมูลตามเงื่อนไขที่เลือก</div>';
    return;
  }
  if (!types.length) {
    box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">' +
      'ไม่มีใบโอทีที่อนุมัติแล้วในช่วงนี้<br>' +
      '<span style="font-size:12px">ถ้ามีใบที่รออนุมัติ จะเห็นในรายงานแบบรายวัน</span></div>';
    return;
  }

  const เลข = (v) => (v === null || v === undefined || v === '') ? '' : String(v);

  let h = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
    '<div style="font-size:13px;color:var(--tx2)">รายงานสรุปโอที · ' +
    otEsc(r.dateFrom || '') + ' ถึง ' + otEsc(r.dateTo || '') +
    ' · ' + rows.length + ' คน</div>' +
    '<button class="btn o sm" id="otr-export-sum" style="width:auto;padding:5px 14px;font-size:12px">Export CSV</button>' +
    '</div>';

  h += '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12px;white-space:nowrap">';
  h += '<thead><tr style="background:var(--sf)">';
  ['รหัส', 'ชื่อ', 'แผนก', 'ฝ่าย', 'ประเภทค่าใช้จ่าย'].forEach(function (t) {
    h += '<th style="padding:8px;text-align:left;border:1px solid var(--bd)">' + t + '</th>';
  });
  types.forEach(function (t) {
    h += '<th style="padding:8px;text-align:right;border:1px solid var(--bd)">' + otEsc(หัว(t)) + '</th>';
  });
  ['วันที่ทำโอที', 'รออนุมัติ (ชม.)', 'รออนุมัติ (ใบ)', 'จำนวนใบ', 'รวม (ชม.)'].forEach(function (t) {
    h += '<th style="padding:8px;text-align:right;border:1px solid var(--bd)">' + t + '</th>';
  });
  h += '</tr></thead><tbody>';

  rows.forEach(function (x) {
    const bt = x.byType || {};
    h += '<tr style="border-top:1px solid var(--bd)">';
    [x.empId, x.name, x.department, x.division, x.costType].forEach(function (v) {
      h += '<td style="padding:8px;border:1px solid var(--bd)">' + otEsc(v) + '</td>';
    });
    types.forEach(function (t) {
      const v = bt[t.id] || {};
      h += '<td style="padding:8px;text-align:right;border:1px solid var(--bd)">' + เลข(v.hours) + '</td>';
    });
    [x.otDays, x.pendingHours, x.pendingReqs, x.reqs].forEach(function (v) {
      h += '<td style="padding:8px;text-align:right;border:1px solid var(--bd)">' + เลข(v) + '</td>';
    });
    h += '<td style="padding:8px;text-align:right;font-weight:600;border:1px solid var(--bd)">' + เลข(x.hours) + '</td>';
    h += '</tr>';
  });

  h += '</tbody></table></div>';
  box.innerHTML = h;

  const exp = document.getElementById('otr-export-sum');
  if (exp) exp.addEventListener('click', exportOTSummaryCSV);
}

// ── CSV ของโหมดสรุป ──
//  ⚠️ หัวคอลัมน์ประเภทเปลี่ยนตามช่วงที่เรียก (ซ่อนประเภทที่ไม่มีข้อมูล)
//     → CSV สองไฟล์ต่างช่วงเอามาต่อกันใน Excel ไม่ได้
function exportOTSummaryCSV() {
  const r = OT.ผลสรุป;
  if (!r || !Array.isArray(r.rows) || !r.rows.length) { showToast('ไม่มีข้อมูลให้ส่งออก'); return; }
  const คอ = otคอลัมน์(r);
  const types = คอ.types;
  const หัว = คอ.หัว;
  const q = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';

  const h = ['รหัส', 'ชื่อ', 'แผนก', 'ฝ่าย', 'ประเภทค่าใช้จ่าย'];
  types.forEach(function (t) { h.push(หัว(t)); });
  h.push('วันที่ทำโอที', 'รออนุมัติชั่วโมง', 'รออนุมัติใบ', 'จำนวนใบ', 'รวมชั่วโมง');

  let csv = '\uFEFF' + h.map(q).join(',') + '\r\n';
  r.rows.forEach(function (x) {
    const bt = x.byType || {};
    const line = [x.empId, x.name, x.department, x.division, x.costType];
    types.forEach(function (t) { line.push((bt[t.id] || {}).hours); });
    line.push(x.otDays, x.pendingHours, x.pendingReqs, x.reqs, x.hours);
    csv += line.map(q).join(',') + '\r\n';
  });

  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'ot_summary_' + (r.dateFrom || '') + '_' + (r.dateTo || '') + '.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}

function exportOTReportCSV() {
  if (!OT.report.length) { showToast('ไม่มีข้อมูล'); return; }
  const head = ['เลขที่','รหัส','ชื่อ','ประเภท','รายละเอียดงานที่ทำ','เริ่ม','ถึง','เวลา','จำนวนชั่วโมงโอที','เวลาออกงาน','สถานะ',
                'อนุมัติหัวหน้า','เวลา','อนุมัติผู้จัดการ','เวลา','อนุมัติบุคคล','เวลา','ปฏิเสธ/ยกเลิกโดย','เหตุผล','วันที่ยื่น'];
  const esc = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const lines = [head.join(',')];
  OT.report.forEach(r => {
    lines.push([
      r.requestId, r.empId, r.empName, r.otTypeName, r.detail,
      otFmtDate(r.dateFrom), otFmtDate(r.dateTo), `${r.timeFrom}-${r.timeTo}`, r.hours, r.attOut || '',
      (OT_STATUS[r.status] || { text: r.status }).text,
      r.l1By, r.l1At, r.l2By, r.l2At, r.hrBy, r.hrAt, r.rejectBy, r.rejectReason, r.createdAt,
    ].map(esc).join(','));
  });
  const csv = '\uFEFF' + lines.join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'ot-report-' + new Date().toISOString().slice(0, 10) + '.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ════════ ผูก event ════════
function initOTBindings() {
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
  // ฟอร์ม
  on('ot-type', 'change', otApplyTypeDefaults);
  on('ot-emp', 'change', otApplyTypeDefaults);
  on('ot-date-from', 'change', function () {
    otUpdatePreview();
    // ⚠️ เลือกวันเสร็จแล้วค่อยถามกะของวันนั้น (ED เลือกวิธีนี้ 23 พ.ย. 2569)
    otRefreshGridForDate();
  });
  on('ot-time-from', 'change', otUpdatePreview);
  // 🚫 ไม่ผูก change ของ ot-date-to อีก — เป็น readonly ระบบคิดให้เอง
  on('ot-time-to', 'change', otUpdatePreview);
  on('ot-submit', 'click', submitOT);
  on('ot-form-back', 'click', () => go(S.role === 'HR' ? 'hr-dash' : 'home'));
  on('ot-file', 'change', function(e) {
    const f = e.target.files && e.target.files[0];
    const lbl = document.getElementById('ot-file-label');
    const st  = document.getElementById('ot-file-status');
    if (!f) { OT.formFile = null; return; }

    // ⚠️ ของเดิมรับไฟล์ "ทุกชนิดทุกขนาด" ขึ้น Drive โดยไม่ตรวจอะไรเลย
    //    และไม่ย่อรูปด้วย — ต่างจากฝั่งลาที่มีกติกาครบ
    //    ตอนนี้ใช้ attachPrepare ตัวเดียวกับใบลา (ดู index.html)
    OT.formFile = null;
    if (st) { st.textContent = 'กำลังเตรียมไฟล์...'; st.style.color = 'var(--tx3)'; }
    attachPrepare(f,
      (dataUrl, mime, bytes) => {
        // ⚠️ เก็บ data URL เต็ม ไม่ใช่ตัดหัวทิ้ง — ฝั่ง GAS ตัดเองอยู่แล้ว
        //    และการตัดที่นี่ทำให้ชนิดไฟล์จริงหายไปจากก้อนข้อมูล
        OT.formFile = { data: dataUrl, name: f.name, type: mime };
        if (lbl) lbl.textContent = f.name;
        if (st) { st.textContent = '✓ พร้อมแนบ (' + attachSizeText(bytes) + ')'; st.style.color = 'var(--ok)'; }
      },
      (msg) => {
        OT.formFile = null;
        e.target.value = '';
        if (lbl) lbl.textContent = 'แนบไฟล์ (ถ้ามี)';
        if (st) { st.textContent = msg; st.style.color = 'var(--er)'; }
      });
  });
  // ประวัติ
  on('ot-history-back', 'click', () => go(S.role === 'HR' ? 'hr-dash' : 'home'));
  // อนุมัติ
  on('ot-approve-back', 'click', () => go(S.role === 'HR' ? 'hr-dash' : 'home'));
  on('ot-approve-refresh', 'click', loadOTApprovals);
  // รายงาน
  on('otr-search', 'click', runOTReport);
  // ⚠️ เลือกชื่อแล้วต้องวาดหมายเหตุใหม่ และเปิดปุ่มค้นหากลับมา
  on('otr-f-emp', 'change', otFilChanged);
  // ⚠️ ต้องผูก ไม่งั้นติ๊กเช็กบ็อกซ์แล้วโหมดไม่เปลี่ยน
  on('otr-summary', 'change', otโหมดเปลี่ยน);
  on('otr-back', 'click', () => go(S.role === 'HR' ? 'hr-dash' : 'home'));
  // เมนู HR
  on('hr-menu-ot-approve', 'click', () => go('ot-approve'));
  on('hr-menu-ot-report', 'click', () => go('ot-report'));
  // แท็บพนักงาน — ไปหน้าประวัติ (hub) ที่มีปุ่มขอ OT + รายงาน OT
  on('tab-ot', 'click', () => go('ot-history'));
  on('tab-ot-appr', 'click', () => go('ot-approve'));
  on('ot-goto-form', 'click', () => go('ot-form'));
  on('ot-goto-report', 'click', () => go('ot-report'));
}
