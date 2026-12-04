// รุ่นของไฟล์นี้ — ต้องตรงกับ APP_VERSION ใน index.html (ใช้ตรวจว่าโหลดไฟล์เก่าค้างอยู่ไหม)
window.LEAVE_JS_VERSION = '8.79.0';

/*═══════════════════════════════════════════════════════════════
  leave.js — Frontend ระบบลางาน (เฟส 1)
  แยกจาก index.html เพื่อไม่กระทบระบบบันทึกเวลาเดิม
  ใช้ฟังก์ชันกลางจาก index.html: gasRun, go, showToast, S (state)

  โหลดหลัง index.html <script> หลัก (ต้องมี gasRun/S/go พร้อมก่อน)
  ผูก event ใน initLeaveBindings() เรียกตอนท้าย
═══════════════════════════════════════════════════════════════*/

// state ของระบบลา (แยก namespace กันชนกับของเดิม)
const LV = {
  types: [],            // ประเภทการลา (cache จาก server)
  myRequests: [],       // ประวัติของฉัน
  pending: [],          // รายการรออนุมัติ
  currentReject: null,  // requestId ที่กำลังจะปฏิเสธ
  report: [],           // ผลรายงาน (หน้ารายงาน)
  reportCanVoid: false, // ผู้ใช้ปัจจุบันยกเลิกใบลาได้ไหม (HR)
  currentVoid: null,    // requestId ที่กำลังจะยกเลิกโดย HR

  // ── ตัวกรองฝ่าย/ประเภทค่าใช้จ่าย/แผนก ในหน้ารายงาน (8.61.0) ──
  //  ⚠️ สามตัวนี้เป็นสถานะระดับหน้า → ต้องถูกล้างใน loadLeaveReport() ด้วย
  //     (บทเรียนข้อ 66 — ลืมใส่ในจุดล้างแล้วตัวกรองค้างข้ามการเข้าหน้า)
  team: [],             // รายชื่อที่หน้านี้ได้รับจาก team_for
  seesAll: false,       // 🔑 มาจากหลังบ้าน ไม่คิดเองที่นี่ — เห็นพนักงานทุกคนไหม
  fil: { ฝ่าย: {}, ประเภท: {}, แผนก: {} },

  // ── โหมดสรุป (รายคน) 8.62.0 ──
  //  ⚠️ สถานะระดับหน้า → ต้องถูกล้างใน loadLeaveReport() ด้วย (บทเรียนข้อ 66)
  สรุป: false,          // เช็กบ็อกซ์ติ๊กอยู่ไหม
  ผลสรุป: null,         // คำตอบของโหมดสรุปที่ถืออยู่ (ใช้ตอนออก CSV)
};

// ══════════════════════════════════════════════════════════════
//  🔑 ตัวตัดสินว่า "คำตอบนี้คือรายงานสรุปไหม" — ตัวเดียวใช้ทุกที่
//
//  🚫🚫 บทเรียน 2 ธ.ค. 2569 จากรายงานลงเวลา: แอปนี้ใช้ชื่อ r.summary
//     เป็น "ก้อนสถิติ" อยู่แล้วในหลายที่ ตัดสินด้วย truthy จึงผิด
//  ✅ เทียบชนิดตรง === true (object ไม่เท่ากับ true) + รับชื่อ reportKind
// ══════════════════════════════════════════════════════════════
function lvเป็นสรุป(r) {
  return !!(r && (r.summary === true || r.reportKind === 'leaveSummary'));
}

// ป้ายชื่อสถานะ (ไทย) + สี
const LV_STATUS = {
  PENDING_L1: { text: 'รออนุมัติ (หัวหน้าแผนก)', cls: 'lv-wait' },
  PENDING_L2: { text: 'รออนุมัติ (ผู้จัดการ)',   cls: 'lv-wait' },
  PENDING_HR: { text: 'รออนุมัติ (ฝ่ายบุคคล)',   cls: 'lv-wait' },
  APPROVED:   { text: 'อนุมัติแล้ว',             cls: 'lv-ok' },
  REJECTED:   { text: 'ไม่อนุมัติ',              cls: 'lv-no' },
  CANCELLED:  { text: 'ยกเลิกแล้ว',              cls: 'lv-no' },
  VOIDED:     { text: 'ยกเลิกโดย HR',            cls: 'lv-no' },
};

// ป้ายชื่อโหมดการลา
const LV_MODE = {
  FULL:    'เต็มวัน',
  HALF_AM: 'ครึ่งเช้า',
  HALF_PM: 'ครึ่งบ่าย',
  HOURLY:  'รายชั่วโมง',
};

function lvEsc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// map TypeID → ชื่อไทย (จาก LV.types)
function lvTypeName(id) {
  const t = LV.types.find(x => x.id === id);
  return t ? t.name : id;
}

// ═══════════════ หน้า "ขอลา" ═══════════════

// โหลดประเภทการลาลง dropdown (เรียกตอนเปิดหน้าขอลา)
function loadLeaveForm() {
  // reset ฟอร์ม (เคลียร์ทีละช่อง)
  ['lv-date-from','lv-date-to','lv-hourly','lv-reason','lv-file'].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = '';
  });
  const modeEl = document.getElementById('lv-mode'); if (modeEl) modeEl.value = '';
  const fileInput = document.getElementById('lv-file-input'); if (fileInput) fileInput.value = '';
  const fileStatus = document.getElementById('lv-file-status'); if (fileStatus) fileStatus.textContent = '';
  const prev = document.getElementById('lv-preview'); if (prev) prev.style.display = 'none';
  document.getElementById('lv-hourly-wrap').style.display = 'none';

  // โหลดประเภท (ถ้ายังไม่มี cache)
  if (LV.types.length > 0) { lvFillTypes(); lvOnTypeChange(); return; }
  const sel = document.getElementById('lv-type');
  sel.innerHTML = '<option>กำลังโหลด...</option>';
  gasRun('leaveGetTypes', { hrToken: S.hrToken })
    .withSuccessHandler(r => {
      if (!r || !r.success) { showToast((r && r.message) || 'โหลดประเภทการลาไม่สำเร็จ'); return; }
      LV.types = r.types || [];
      lvFillTypes();
      lvOnTypeChange();   // ปิดช่องรูปแบบไว้จนกว่าจะเลือกประเภท
    })
    .withFailureHandler(e => showToast('เกิดข้อผิดพลาด: ' + (e && e.message ? e.message : e)));
}

function lvFillTypes() {
  const sel = document.getElementById('lv-type');
  if (!LV.types.length) { sel.innerHTML = '<option value="">— ไม่มีประเภทการลา —</option>'; return; }
  sel.innerHTML = '<option value="">— เลือกประเภท —</option>' +
    LV.types.map(t => `<option value="${lvEsc(t.id)}">${lvEsc(t.name)}${t.maxDays ? ` (สิทธิ์ ${t.maxDays} วัน)` : ''}</option>`).join('');
}

// ════════════════════════════════════════════════════════════════
//  เลือกประเภทก่อน → เปิดเฉพาะรูปแบบที่ประเภทนั้นลาได้
//
//  ⚠️ นี่เป็นแค่ความสะดวก ด่านจริงอยู่ที่ leave_submit ฝั่งเซิร์ฟเวอร์
//     ซ่อนตัวเลือกไม่ใช่การกันจริง ใครก็ยิงค่าอื่นเข้ามาได้
//
//  ⚠️ allowedModes ไม่มี/เป็น null = ไม่จำกัด → แสดงครบทุกแบบ
//     หลังบ้านรุ่นเก่ายังไม่ส่งค่านี้มา ต้องทำงานได้เหมือนเดิม ไม่ใช่ว่างเปล่า
// ════════════════════════════════════════════════════════════════
const LV_MODE_ORDER = ['FULL', 'HALF_AM', 'HALF_PM', 'HOURLY'];

// ป้ายในฟอร์ม (ยาวกว่า LV_MODE เพราะบอกจำนวนชั่วโมงด้วย)
const LV_MODE_FORM = {
  FULL:    'เต็มวัน',
  HALF_AM: 'ครึ่งวันเช้า (3.5 ชม.)',
  HALF_PM: 'ครึ่งวันบ่าย (5 ชม.)',
  HOURLY:  'ลาเป็นชั่วโมง',
};

/** รูปแบบที่ประเภทนี้ลาได้ — null/ไม่มี = ทุกแบบ */
function lvModesFor(typeId) {
  const t = LV.types.find(x => x.id === typeId);
  const a = t && t.allowedModes;
  if (!Array.isArray(a) || !a.length) return LV_MODE_ORDER.slice();
  // เรียงตามลำดับมาตรฐาน ไม่ใช่ตามที่กรอกในชีต จะได้เหมือนกันทุกประเภท
  const set = {};
  a.forEach(m => { set[String(m).toUpperCase()] = 1; });
  const out = LV_MODE_ORDER.filter(m => set[m]);
  // ⚠️ กรอกมาแต่ไม่ตรงสักตัว → ถือว่าไม่จำกัด ดีกว่าปล่อยให้ว่างจนลาไม่ได้
  return out.length ? out : LV_MODE_ORDER.slice();
}

/** ตารางเวลาของประเภทนี้ — null/ไม่มี = ให้คีย์เวลาเอง */
function lvGridFor(typeId) {
  const t = LV.types.find(x => x.id === typeId);
  const g = t && t.grid;
  return (Array.isArray(g) && g.length) ? g : null;
}

/**
 * ── ช่องเลือกเวลาของลารายชั่วโมง ─────────────────────────
 *
 *  ⚠️ มีตารางเวลา → เปลี่ยนจากช่องคีย์เวลาเป็นรายการให้เลือก
 *     ไม่มี → คงช่องคีย์เวลาไว้เหมือนเดิม (ถอยอย่างปลอดภัย ไม่ใช่บล็อก)
 *     หลังบ้านรุ่นเก่ายังไม่ส่ง grid มา ต้องใช้งานได้เหมือนเดิม
 *
 *  ⚠️ สลับชนิดช่อง (time ↔ select) แทนการสร้าง element ใหม่
 *     เพราะที่อื่นอ้างถึง id นี้อยู่ (lvUpdatePreview · submitLeave)
 *     ถ้าสร้างใหม่แล้ว id ซ้ำหรือหาย จะพังเงียบ ๆ
 */
function lvFillTimeChoices(typeId) {
  const grid = lvGridFor(typeId);
  ['lv-time-from', 'lv-time-to'].forEach(function (id) {
    const old = document.getElementById(id);
    if (!old) return;
    const เดิม = old.value;
    const อยากได้ = grid ? 'select' : 'input';
    const เป็นอยู่ = old.tagName.toLowerCase();
    let el = old;
    if (เป็นอยู่ !== อยากได้) {
      el = document.createElement(อยากได้);
      el.id = id;
      el.className = 'inp';
      if (อยากได้ === 'input') el.type = 'time';
      old.parentNode.replaceChild(el, old);
      // ⚠️ ต้องผูก event ใหม่ เพราะเป็นคนละ element แล้ว
      el.addEventListener('change', lvUpdatePreview);
    }
    if (grid) {
      el.innerHTML = '<option value="">— เลือกเวลา —</option>' +
        grid.map(function (t) { return '<option value="' + lvEsc(t) + '">' + lvEsc(t) + '</option>'; }).join('');
      // คงค่าเดิมไว้ถ้ายังอยู่ในตาราง
      el.value = (เดิม && grid.indexOf(เดิม) >= 0) ? เดิม : '';
    } else if (เป็นอยู่ !== อยากได้) {
      el.value = (id === 'lv-time-from') ? '09:00' : '11:00';
    }
  });
}

// ══════════════════════════════════════════════════════════════
//  ตารางเวลาของลารายชั่วโมง ต้องเป็นของ "กะในวันที่ลา" (Edge 5.56)
//
//  ⚠️⚠️ ทำไมต้องถามใหม่ตอนเลือกวันเสร็จ
//     ตอนเปิดฟอร์มระบบยังไม่รู้ว่าผู้ใช้จะลาวันไหน จึงได้ตารางของกะในทะเบียนมา
//     ถ้าวันที่ลาเป็นวันที่ฝ่ายบุคคลย้ายกะไว้ ตารางจะผิดกะ
//     → พนักงานเห็นตัวเลือกเวลาของกะอื่น แล้ว "ยื่นใบลาไม่ได้เลย"
//        (submitLeave ตรวจว่าเวลาที่เลือกต้องอยู่ในตาราง)
//
//  🚫 ห้ามให้หน้าเว็บคิดเองว่าวันนั้นอยู่กะอะไร — ส่งวันที่ไปให้เซิร์ฟเวอร์ตัดสิน
//     กติกาการตัดสินกะอยู่ใน shift_on ที่เดียว
//
//  ⚠️ อัปเดตแค่ช่อง grid ของแต่ละประเภท ไม่แทน LV.types ทั้งก้อน
//     เพราะรายการประเภทไม่ได้ขึ้นกับกะ และการสร้าง dropdown ใหม่
//     จะทำให้ประเภทที่ผู้ใช้เลือกไว้หลุด (บทเรียนช่องผู้อนุมัติ 18 พ.ย. 2569)
//  ⚠️ ลารายชั่วโมงเป็นวันเดียวเสมอ จึงมี "วันเดียว" ที่ชัดเจนให้ส่งไปทุกกรณี
// ══════════════════════════════════════════════════════════════
var LV_GRID_DATE = '';     // วันที่ที่ขอตารางไปแล้ว (กันยิงซ้ำวันเดิม)
var LV_GRID_BUSY = false;
// ⚠️⚠️ ช่วงเวลาของแต่ละโหมด ตามกะของวันที่ลา — เซิร์ฟเวอร์คิดมาให้
//    null ในโหมดไหน = ระบบไม่ได้กำหนดช่วงนั้นไว้ (ห้ามเดา ดู lvFormatRange)
var LV_WINDOWS = null;

function lvShiftNote(ข้อความ) {
  const el = document.getElementById('lv-shift-note');
  if (!el) return;
  if (!ข้อความ) { el.style.display = 'none'; el.textContent = ''; return; }
  el.textContent = ข้อความ;
  el.style.display = '';
}

function lvRefreshGridForDate() {
  const modeEl = document.getElementById('lv-mode');
  const mode = modeEl ? modeEl.value : '';

  // ⚠️⚠️ ยิงทุกโหมด ไม่ใช่แค่รายชั่วโมง (เปลี่ยน 24 พ.ย. 2569)
  //    เพราะเต็มวัน/ครึ่งวันก็ต้องรู้ช่วงเวลาของกะไปแสดงบนพรีวิว
  //    ของเดิมยิงแต่โหมดรายชั่วโมง พรีวิวจึงยังโชว์ 08:30–18:00 ของกะ A
  //    ⚠️ ยังกันยิงซ้ำวันเดิมอยู่ จึงไม่ได้ยิงถี่ขึ้นเวลาสลับโหมดไปมา
  const d = String((document.getElementById('lv-date-from') || {}).value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { lvShiftNote(''); return; }
  if (d === LV_GRID_DATE || LV_GRID_BUSY) return;

  LV_GRID_BUSY = true;
  gasRun('leaveGetTypes', { hrToken: S.hrToken, date: d })
    .withSuccessHandler(function (r) {
      LV_GRID_BUSY = false;
      if (!r || !r.success) {
        // 🚫 ถามไม่ได้ = คงตารางเดิมไว้ ไม่ล้างทิ้ง (ล้างแล้วจะยื่นไม่ได้เลย)
        lvShiftNote('⚠️ ตรวจกะของวันที่ลาไม่ได้ — ตัวเลือกเวลาอาจไม่ใช่ของกะวันนั้น');
        return;
      }
      LV_GRID_DATE = d;
      // ⚠️ เก็บช่วงเวลาของทุกโหมดไว้ให้พรีวิวใช้ (เซิร์ฟเวอร์คิดมาแล้ว)
      LV_WINDOWS = (r.windows && typeof r.windows === 'object') ? r.windows : null;
      if (typeof lvUpdatePreview === 'function') lvUpdatePreview();
      const ใหม่ = {};
      (r.types || []).forEach(function (t) { ใหม่[t.id] = t.grid; });
      LV.types.forEach(function (t) {
        if (Object.prototype.hasOwnProperty.call(ใหม่, t.id)) t.grid = ใหม่[t.id];
      });
      const typeId = (document.getElementById('lv-type') || {}).value || '';
      if (typeId && mode === 'HOURLY') lvFillTimeChoices(typeId);
      lvShiftNote(r.shiftFrom === 'วันที่ขอ'
        ? 'ตัวเลือกเวลาเป็นของกะ ' + (r.myShift || '?') + ' ตามกะของวันที่ลา'
        : 'ตัวเลือกเวลาเป็นของกะ ' + (r.myShift || '?') + ' (จากทะเบียน)');
    })
    .withFailureHandler(function () {
      LV_GRID_BUSY = false;
      lvShiftNote('⚠️ ตรวจกะของวันที่ลาไม่ได้ — ตัวเลือกเวลาอาจไม่ใช่ของกะวันนั้น');
    });
}

function lvOnTypeChange() {
  const typeId = document.getElementById('lv-type').value;
  const sel = document.getElementById('lv-mode');
  const hint = document.getElementById('lv-mode-hint');
  if (!sel) return;

  // ยังไม่เลือกประเภท → ปิดช่องรูปแบบไว้ก่อน
  if (!typeId) {
    sel.innerHTML = '<option value="">— เลือกประเภทการลาก่อน —</option>';
    sel.disabled = true;
    sel.value = '';
    if (hint) hint.textContent = '';
    lvOnModeChange();
    return;
  }

  const allowed = lvModesFor(typeId);
  const เดิม = sel.value;
  sel.disabled = false;
  sel.innerHTML = '<option value="">— เลือกรูปแบบ —</option>' +
    allowed.map(m => `<option value="${m}">${lvEsc(LV_MODE_FORM[m] || m)}</option>`).join('');

  // ⚠️ ถ้าเคยเลือกไว้แล้วรูปแบบนั้นยังใช้ได้ ให้คงไว้ ไม่ต้องบังคับเลือกใหม่
  //    (พนักงานเปลี่ยนประเภทไปมา ไม่ควรโดนล้างค่าทุกครั้ง)
  sel.value = (เดิม && allowed.indexOf(เดิม) >= 0) ? เดิม : '';

  if (hint) {
    hint.textContent = (allowed.length < LV_MODE_ORDER.length)
      ? ('ประเภทนี้ลาได้เฉพาะ: ' + allowed.map(m => LV_MODE[m] || m).join(' · '))
      : '';
  }
  lvFillTimeChoices(typeId);
  lvOnModeChange();
}

// ── อัปโหลดไฟล์แนบ (รูป/PDF) ──
function lvOnFilePick() {
  const input = document.getElementById('lv-file-input');
  const status = document.getElementById('lv-file-status');
  const hidden = document.getElementById('lv-file');
  hidden.value = '';
  if (!input.files || !input.files[0]) { status.textContent = ''; return; }

  const file = input.files[0];
  status.textContent = 'กำลังเตรียมไฟล์...'; status.style.color = 'var(--tx3)';

  // ⚠️ ล็อกตั้งแต่ "เตรียมไฟล์" ไม่ใช่รอถึงตอนอัปโหลด
  //    การย่อรูป/อ่านไฟล์ก็กินเวลา และช่องซ่อนก็ยังว่างอยู่ในช่วงนั้นเหมือนกัน
  lvSetUploading(true);

  // ⚠️ กติกาไฟล์แนบ (ชนิด · ขนาด 2 MB · ย่อรูป) อยู่ที่ attachPrepare ใน index.html
  //    ใช้ร่วมกับฝั่งโอที — ของเดิมแยกกันคนละชุด แล้วฝั่งโอทีไม่มีกติกาเลย
  attachPrepare(file,
    (dataUrl, mime, bytes) => {
      lvSetUploading(false);        // ปล่อยของช่วงเตรียม แล้ว lvDoUpload จะจับใหม่
      lvDoUpload(dataUrl, file.name, mime, status, hidden, bytes);
    },
    (msg) => {
      lvSetUploading(false);
      status.textContent = msg; status.style.color = 'var(--er)';
      input.value = '';
    });
}

// ════════════════════════════════════════════════════════════════
//  ⚠️ ล็อกปุ่ม "ส่งคำขอลา" ระหว่างแนบไฟล์ (ซ่อมในเฟส 5T)
//
//  ของเดิม: submitLeave อ่าน fileUrl จากช่องซ่อน lv-file ซึ่ง "ว่าง"
//  จนกว่าการอัปโหลดจะสำเร็จ และการอัปโหลดวัดได้ 8.5 วินาที
//
//  ถ้ากดส่งในช่วงนั้น: ใบลาถูกบันทึก "สำเร็จ" โดยไม่มีไฟล์แนบ
//  แล้วหน้าเว็บเด้งไปหน้าประวัติทันที — ไฟล์ขึ้น Drive ไปแล้วแต่ไม่มีใครชี้ถึง
//  พนักงานเชื่อว่าแนบใบรับรองแพทย์แล้ว ฝ่ายบุคคลเห็นใบลาเปล่า
//
//  ฝั่ง OT ทำถูกอยู่แล้ว (เรียก otSubmit ข้างใน success handler ของการอัปโหลด)
//  ฝั่งลาใช้ช่องซ่อนจึงพลาดจุดนี้ — ที่นี่แก้ด้วยการล็อกปุ่มตรง ๆ
//  ให้เห็นชัดว่า "ยังส่งไม่ได้เพราะอะไร" ไม่ใช่ปล่อยให้กดแล้วเสียของ
// ════════════════════════════════════════════════════════════════
var LV_UPLOADING = 0;   // จำนวนงานอัปโหลดที่ยังไม่จบ

function lvSetUploading(on) {
  LV_UPLOADING = Math.max(0, LV_UPLOADING + (on ? 1 : -1));
  const btn = document.getElementById('lv-submit');
  if (!btn) return;
  // ถ้าปุ่มกำลังส่งอยู่ (btnBusy) อย่าไปยุ่ง — เจ้าของเดิมจะคืนสภาพให้เอง
  if (btn.dataset.busy === '1') return;
  if (LV_UPLOADING > 0) {
    btn.disabled = true;
    btn.dataset.lvWait = '1';
    btn.textContent = 'กำลังแนบไฟล์...';
  } else if (btn.dataset.lvWait === '1') {
    btn.disabled = false;
    delete btn.dataset.lvWait;
    btn.textContent = 'ส่งคำขอลา';
  }
}

// อัปโหลดจริง (ใช้ร่วมทั้งรูปที่ย่อแล้วและ PDF)
function lvDoUpload(dataUrl, fileName, mimeType, status, hidden, bytes) {
  status.textContent = 'กำลังอัปโหลด' + (bytes ? ' (' + attachSizeText(bytes) + ')' : '') + '...';
  status.style.color = 'var(--tx3)';
  lvSetUploading(true);
  gasRun('leaveUploadFile', {
    hrToken: S.hrToken, fileData: dataUrl, fileName: fileName, mimeType: mimeType,
  })
    .withSuccessHandler(r => {
      lvSetUploading(false);
      if (!r || !r.success) { status.textContent = (r && r.message) || 'อัปโหลดไม่สำเร็จ'; status.style.color = 'var(--er)'; return; }
      hidden.value = r.fileUrl;
      status.textContent = '✓ แนบไฟล์แล้ว'; status.style.color = 'var(--ok)';
    })
    .withFailureHandler(e => {
      lvSetUploading(false);
      status.textContent = 'อัปโหลดไม่สำเร็จ'; status.style.color = 'var(--er)';
    });
}

// เปลี่ยนโหมดการลา → แสดง/ซ่อนช่อง + อัปเดตสรุปเวลา
function lvOnModeChange() {
  const mode = document.getElementById('lv-mode').value;
  const hourlyWrap = document.getElementById('lv-hourly-wrap');
  const datetoWrap = document.getElementById('lv-dateto-wrap');

  // HOURLY = แสดงช่องเวลา + ซ่อนช่อง "ถึงวันที่" (ลาชั่วโมง = วันเดียว)
  hourlyWrap.style.display = (mode === 'HOURLY') ? 'block' : 'none';
  // ครึ่งวัน/ชั่วโมง = วันเดียว ซ่อน "ถึงวันที่"
  const singleDay = (mode === 'HALF_AM' || mode === 'HALF_PM' || mode === 'HOURLY');
  datetoWrap.style.visibility = singleDay ? 'hidden' : 'visible';

  lvUpdatePreview();
}

// อัปเดตข้อความสรุปช่วงเวลาที่จะลา (ตามโหมด)
function lvUpdatePreview() {
  const mode = document.getElementById('lv-mode').value;
  const prev = document.getElementById('lv-preview');
  const df = document.getElementById('lv-date-from').value;
  if (!mode || !df) { prev.style.display = 'none'; return; }

  const fmt = (d) => {
    const [y,m,dd] = d.split('-');
    return `${dd}/${m}/${y}`;
  };
  const dt = document.getElementById('lv-date-to').value || df;
  let text = '';

  if (mode === 'FULL') {
    // นับจำนวนวัน (รวมวันแรก) — มีประโยชน์กับลายาว เช่นลาคลอด
    const d1 = new Date(df + 'T00:00:00');
    const d2 = new Date(dt + 'T00:00:00');
    const days = Math.floor((d2 - d1) / 86400000) + 1;
    const dayText = (days > 1) ? ` · ${days} วัน` : '';
    // ⚠️⚠️ ช่วงเวลามาจากเซิร์ฟเวอร์ (LV_WINDOWS) คิดจากกะของวันที่ลา
    //    🚫 ของเดิมฝัง 08:30/18:00 ไว้ คนกะ B (20:30–06:00) จึงเห็นเวลาผิดทุกใบ
    //    ⚠️ ไม่มีช่วงเวลา = ระบบไม่ได้กำหนดไว้ → แสดงแค่วันที่ ไม่เดาเวลา
    const wF = LV_WINDOWS && LV_WINDOWS.FULL;
    text = wF
      ? `${fmt(df)} (${wF.from}) – ${fmt(dt)} (${wF.to}) · เต็มวัน${dayText}`
      : `${fmt(df)} – ${fmt(dt)} · เต็มวัน${dayText}`;
  } else if (mode === 'HALF_AM') {
    const wA = LV_WINDOWS && LV_WINDOWS.HALF_AM;
    text = wA
      ? `${fmt(df)} (${wA.from}) – ${fmt(df)} (${wA.to}) · ครึ่งวันเช้า 3.5 ชม.`
      : `${fmt(df)} · ครึ่งวันเช้า 3.5 ชม.`;
  } else if (mode === 'HALF_PM') {
    const wP = LV_WINDOWS && LV_WINDOWS.HALF_PM;
    text = wP
      ? `${fmt(df)} (${wP.from}) – ${fmt(df)} (${wP.to}) · ครึ่งวันบ่าย 5 ชม.`
      : `${fmt(df)} · ครึ่งวันบ่าย 5 ชม.`;
  } else if (mode === 'HOURLY') {
    const tf = document.getElementById('lv-time-from').value;
    const tt = document.getElementById('lv-time-to').value;
    if (tf && tt) {
      const hrs = lvCalcHourlyClient(tf, tt);
      text = `${fmt(df)} (${tf}) – ${fmt(df)} (${tt}) · ${hrs > 0 ? hrs + ' ชม.' : 'เวลาไม่ถูกต้อง'}`;
    } else {
      text = 'กรุณาเลือกเวลาเริ่ม-สิ้นสุด';
    }
  }
  prev.textContent = text;
  prev.style.display = 'block';
}

// คำนวณชั่วโมงฝั่ง client (หักพักเที่ยง 12:00-13:00) — โชว์ preview เท่านั้น server คำนวณจริง
function lvCalcHourlyClient(tf, tt) {
  const [h1,m1] = tf.split(':').map(Number);
  const [h2,m2] = tt.split(':').map(Number);
  let s = h1*60+m1, e = h2*60+m2;
  if (e <= s) return 0;
  const overlap = Math.max(0, Math.min(e,780) - Math.max(s,720));
  return +((e - s - overlap)/60).toFixed(2);
}

// ส่งคำขอลา
function submitLeave() {
  const btn = document.getElementById('lv-submit');
  const leaveType = document.getElementById('lv-type').value;
  const dateFrom  = document.getElementById('lv-date-from').value;
  const dateTo    = document.getElementById('lv-date-to').value || dateFrom;
  const mode      = document.getElementById('lv-mode').value;
  const timeFrom  = document.getElementById('lv-time-from') ? document.getElementById('lv-time-from').value : '';
  const timeTo    = document.getElementById('lv-time-to') ? document.getElementById('lv-time-to').value : '';
  const reason    = document.getElementById('lv-reason').value.trim();
  const fileUrl   = document.getElementById('lv-file').value.trim();

  // ⚠️ ด่านสุดท้าย — ถึงปุ่มถูกล็อกไว้แล้ว ก็ยังกันไว้อีกชั้น
  //    (กดด้วยคีย์บอร์ด · เรียกจากที่อื่น · ปุ่มถูกปลดล็อกด้วยเหตุอื่น)
  //    ของที่เสียคือไฟล์แนบของพนักงาน ซึ่งกู้คืนไม่ได้ จึงกันสองชั้น
  if (LV_UPLOADING > 0) { showToast('กำลังแนบไฟล์อยู่ กรุณารอให้ขึ้น "แนบไฟล์แล้ว" ก่อนส่ง'); return; }

  // ตรวจเบื้องต้นฝั่ง client (server ตรวจซ้ำ)
  if (!leaveType) { showToast('กรุณาเลือกประเภทการลา'); return; }
  if (!dateFrom)  { showToast('กรุณาเลือกวันที่ลา'); return; }
  if (!mode)      { showToast('กรุณาเลือกรูปแบบการลา'); return; }
  // ⚠️ ด่านซ้ำฝั่งหน้าเว็บ — กันกรณีเลือกรูปแบบไว้ก่อนแล้วไปเปลี่ยนประเภททีหลัง
  //    ด่านจริงยังอยู่ที่ leave_submit เสมอ ตรงนี้แค่ให้รู้ตัวเร็วขึ้น
  if (lvModesFor(leaveType).indexOf(mode) < 0) {
    showToast(lvTypeName(leaveType) + ' ลาได้เฉพาะ: ' +
              lvModesFor(leaveType).map(m => LV_MODE[m] || m).join(' · '));
    return;
  }
  if (!reason)    { showToast('กรุณากรอกเหตุผลการลา'); return; }
  if (mode === 'HOURLY' && (!timeFrom || !timeTo)) {
    showToast('กรุณาเลือกเวลาเริ่มและสิ้นสุด'); return;
  }
  // ⚠️ ด่านซ้ำฝั่งหน้าเว็บ — กันกรณีเลือกเวลาไว้ก่อนแล้วไปเปลี่ยนประเภททีหลัง
  //    ถ้าไม่มีตารางเวลา (หลังบ้านรุ่นเก่า) ข้ามด่านนี้ไป ไม่ใช่ปฏิเสธ
  if (mode === 'HOURLY') {
    const grid = lvGridFor(leaveType);
    if (grid && (grid.indexOf(timeFrom) < 0 || grid.indexOf(timeTo) < 0)) {
      showToast('เวลาที่เลือกไม่อยู่ในช่วงที่กำหนด กรุณาเลือกใหม่'); return;
    }
  }
  // ครึ่งวัน/รายชั่วโมง = วันเดียว (บังคับ dateTo = dateFrom)
  const singleDay = (mode === 'HALF_AM' || mode === 'HALF_PM' || mode === 'HOURLY');
  const finalDateTo = singleDay ? dateFrom : dateTo;

  // ⚠️ เขียนให้ยาวพออ่านรู้เรื่อง — ปุ่มนี้กดแล้วรอ 3-6 วินาที
  //    ข้อความสั้น ๆ ทำให้คนคิดว่าเครื่องค้าง แล้วกดซ้ำ (ปุ่มล็อกไว้แล้วก็จริง)
  const done = btnBusy(btn, 'กำลังส่งใบคำขอลา กรุณารอสักครู่...');
  if (!done) return;
  gasRun('leaveSubmit', {
    hrToken: S.hrToken,
    leaveType, dateFrom, dateTo: finalDateTo, mode,
    timeFrom: mode === 'HOURLY' ? timeFrom : '',
    timeTo:   mode === 'HOURLY' ? timeTo : '',
    reason, fileUrl,
  })
    .withSuccessHandler(r => {
      done();
      if (!r || !r.success) { showToast((r && r.message) || 'ส่งคำขอไม่สำเร็จ'); return; }
      showToast('ส่งคำขอลาเรียบร้อย (' + r.hoursText + ')', true);
      go('leave-history');   // ไปหน้าประวัติ
    })
    .withFailureHandler(e => {
      done();
      showToast('เกิดข้อผิดพลาด: ' + (e && e.message ? e.message : e));
    });
}

// ═══════════════ หน้า "ประวัติการลา" ═══════════════

function loadLeaveHistory() {
  const box = document.getElementById('lv-history-list');
  const sum = document.getElementById('lv-history-summary');
  box.innerHTML = '<div style="text-align:center;padding:20px;color:var(--tx3)">กำลังโหลด...</div>';
  if (sum) sum.innerHTML = '';   // ไม่ใช้การ์ดสรุปแยกแล้ว (รวมเข้าการ์ดอนุมัติแล้ว)

  gasRun('leaveGetMyRequests', { hrToken: S.hrToken })
    .withSuccessHandler(r => {
      if (!r || !r.success) { box.innerHTML = '<div style="padding:20px;color:var(--er)">' + lvEsc((r && r.message) || 'โหลดไม่สำเร็จ') + '</div>'; return; }
      LV.myRequests = r.requests || [];
      lvRenderHistory(LV.myRequests, r.summary || {});
    })
    .withFailureHandler(e => { box.innerHTML = '<div style="padding:20px;color:var(--er)">เกิดข้อผิดพลาด</div>'; });
}

// format ช่วงรอบ yyyy-MM-dd → dd/mm/yyyy
function lvFmtCycle(s) { if (!s) return ''; const [y,m,d] = s.split('-'); return `${d}/${m}/${y}`; }

function lvRenderHistory(list, summary) {
  const box = document.getElementById('lv-history-list');
  summary = summary || {};
  if (!list.length) {
    box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">ยังไม่มีประวัติการลา</div>';
    return;
  }

  // แยก 3 กลุ่ม: รออนุมัติ (แยกการ์ด), อนุมัติแล้ว (รวมตามประเภท), ปฏิเสธ (ไม่แสดง)
  const pending = list.filter(r => r.status.indexOf('PENDING') === 0);
  const approved = list.filter(r => r.status === 'APPROVED');
  // เดิมใบที่ไม่อนุมัติ/ยกเลิกถูกทิ้งไปเฉย ๆ พนักงานที่โดนไม่อนุมัติจึงหาใบ
  // ของตัวเองไม่เจอในหน้าประวัติของตัวเอง ตอนนี้พับเก็บไว้แต่ยังเข้าถึงได้
  const others = list.filter(r => r.status.indexOf('PENDING') !== 0 && r.status !== 'APPROVED');

  let html = '';

  // ── รออนุมัติ: แยกการ์ดแต่ละรายการ ──
  if (pending.length) {
    html += '<div style="font-size:13px;font-weight:600;margin-bottom:8px;color:#c47d0a">รออนุมัติ</div>';
    html += pending.map(r => lvHistoryCard(r)).join('');
  }

  // ── อนุมัติแล้ว: รวมการ์ดตามประเภท (ยอด+รอบมาจาก summary ที่นับถูกตามรอบ) ──
  // แสดงเฉพาะรายการในรอบปัจจุบัน (inCycle) เพื่อให้ยอดหัวการ์ดตรงกับรายการย่อย
  // ดูข้ามปี/เลือกช่วง → เมนูรายงานการลา (ทำเพิ่มภายหลัง)
  const approvedInCycle = approved.filter(r => r.inCycle);
  if (approvedInCycle.length) {
    const byType = {};
    approvedInCycle.forEach(r => { (byType[r.leaveType] = byType[r.leaveType] || []).push(r); });

    html += '<div style="font-size:13px;font-weight:600;margin:16px 0 8px">อนุมัติแล้ว (รอบปัจจุบัน)</div>';
    Object.keys(byType).forEach(type => {
      const items = byType[type];
      const s = summary[type] || {};
      // ยอดรวม "ในรอบ" จาก server (ถ้าไม่มี = 0 วัน)
      const totalText = s.text || '0 ชม.';
      const cycle = (s.cycleStart && s.cycleEnd) ? `${lvFmtCycle(s.cycleStart)} – ${lvFmtCycle(s.cycleEnd)}` : '';

      html += `<div class="lv-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:2px">
          <div style="font-weight:600">${lvEsc(lvTypeName(type))}: ${lvEsc(totalText)}</div>
          <span class="lv-badge lv-ok">อนุมัติแล้ว</span>
        </div>
        ${cycle ? `<div style="font-size:11px;color:var(--tx3);margin-bottom:8px">รอบ ${lvEsc(cycle)}</div>` : '<div style="margin-bottom:8px"></div>'}
        <div style="display:flex;flex-direction:column;gap:6px">
          ${items.map(r => `<div style="font-size:13px;color:var(--tx2);padding-left:8px;border-left:2px solid var(--bd)">
            ${lvEsc(lvFormatRange(r))} · ${lvEsc(LV_MODE[r.mode] || r.mode)} · ${lvEsc(r.hoursText)}
            ${r.fileUrl ? ` · <a href="${lvEsc(r.fileUrl)}" target="_blank" style="color:var(--ac)">📎 ไฟล์แนบ</a>` : ''}
          </div>`).join('')}
        </div>
      </div>`;
    });
  }

  // ── ไม่อนุมัติ / ยกเลิก: พับเก็บไว้ แต่ยังบอกจำนวน (ดู foldSection) ──
  html += foldSection('lv-hist-other', 'ไม่อนุมัติ / ยกเลิก', others.length,
    others.map(r => lvHistoryCard(r)).join(''));

  if (!html) html = '<div style="text-align:center;padding:30px;color:var(--tx3)">ยังไม่มีรายการ</div>';
  box.innerHTML = html;
  foldBind(box);

  // ผูกปุ่มยกเลิก (สร้างใหม่ทุกครั้งที่ render)
  box.querySelectorAll('.lv-cancel-btn').forEach(b => {
    b.addEventListener('click', () => cancelLeave(b.getAttribute('data-id'), b));
  });
}

// ยกเลิกคำขอของตัวเอง (เฉพาะที่ยังรออนุมัติ)
function cancelLeave(reqId, btn) {
  if (!reqId) return;
  if (!confirm('ยืนยันยกเลิกคำขอลานี้?')) return;
  const done = btnBusy(btn, 'กำลังยกเลิก...');
  if (!done) return;
  gasRun('leaveCancel', { hrToken: S.hrToken, requestId: reqId })
    .withSuccessHandler(r => {
      done();
      if (!r || !r.success) { showToast((r && r.message) || 'ยกเลิกไม่สำเร็จ'); return; }
      showToast('ยกเลิกคำขอเรียบร้อย', true);
      loadLeaveHistory();
    })
    .withFailureHandler(e => { done(); showToast('เกิดข้อผิดพลาด'); });
}

// การ์ดรายการเดี่ยว (สำหรับรออนุมัติ)
function lvHistoryCard(r) {
  const st = LV_STATUS[r.status] || { text: r.status, cls: '' };
  const canCancel = r.status.indexOf('PENDING') === 0;
  return `<div class="lv-card">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
      <div style="font-weight:600">${lvEsc(lvTypeName(r.leaveType))}</div>
      <span class="lv-badge ${st.cls}">${lvEsc(st.text)}</span>
    </div>
    <div style="font-size:13px;color:var(--tx2);margin-top:4px">
      ${lvEsc(lvFormatRange(r))} · ${lvEsc(LV_MODE[r.mode] || r.mode)} · ${lvEsc(r.hoursText)}
    </div>
    <div style="font-size:13px;margin-top:6px">${lvEsc(r.reason)}</div>
    ${lvStepper(r.status)}
    ${r.fileUrl ? `<a href="${lvEsc(r.fileUrl)}" target="_blank" style="font-size:12px;color:var(--ac)">📎 ไฟล์แนบ</a>` : ''}
    ${canCancel ? `<div style="margin-top:10px"><button class="btn o sm lv-cancel-btn" data-id="${lvEsc(r.requestId)}" style="width:auto;padding:5px 14px;font-size:12px">ยกเลิกคำขอ</button></div>` : ''}
  </div>`;
}

// แถบแสดงขั้นตอนการอนุมัติ — ไฮไลต์ว่าอยู่ขั้นไหน
//  ขั้น: หัวหน้า → ผู้จัดการ → บุคคล → เสร็จ
function lvStepper(status) {
  const steps = [
    { key: 'L1', label: 'หัวหน้า' },
    { key: 'L2', label: 'ผู้จัดการ' },
    { key: 'HR', label: 'บุคคล' },
    { key: 'DONE', label: 'อนุมัติ' },
  ];
  // ขั้นที่กำลังรอ (index) — ขั้นก่อนหน้าถือว่าผ่านแล้ว
  let activeIdx;
  if (status === 'PENDING_L1') activeIdx = 0;
  else if (status === 'PENDING_L2') activeIdx = 1;
  else if (status === 'PENDING_HR') activeIdx = 2;
  else if (status === 'APPROVED') activeIdx = 4;   // ผ่านหมด
  else return '';   // REJECTED/CANCELLED/VOIDED ไม่แสดง stepper

  const dots = steps.map((s, i) => {
    let bg, col;
    if (i < activeIdx) { bg = 'var(--ok)'; col = '#fff'; }          // ผ่านแล้ว
    else if (i === activeIdx) { bg = '#c47d0a'; col = '#fff'; }     // กำลังรอ
    else { bg = 'var(--sf2)'; col = 'var(--tx3)'; }                 // ยังไม่ถึง
    const line = i < steps.length - 1 ? `<div style="flex:1;height:2px;background:${i < activeIdx ? 'var(--ok)' : 'var(--bd)'};margin:0 2px"></div>` : '';
    return `<div style="display:flex;align-items:center;${i < steps.length-1 ? 'flex:1' : ''}">
      <div style="display:flex;flex-direction:column;align-items:center;gap:2px">
        <div style="width:18px;height:18px;border-radius:50%;background:${bg};color:${col};font-size:10px;display:flex;align-items:center;justify-content:center">${i < activeIdx ? '✓' : (i+1)}</div>
        <div style="font-size:9px;color:var(--tx3);white-space:nowrap">${s.label}</div>
      </div>
      ${line}
    </div>`;
  }).join('');

  return `<div style="display:flex;align-items:center;margin-top:10px;padding-top:8px;border-top:1px solid var(--bd)">${dots}</div>`;
}

// format ช่วงวันเวลาแบบ dd/mm/yyyy (HH:mm) ตามโหมด
/**
 * ช่วงวันเวลาบนการ์ด
 *
 * ⚠️⚠️ ช่วงเวลา (r.win) มาจากเซิร์ฟเวอร์ คิดจากกะของ "เจ้าของใบ" ในวันที่ลา
 *    🚫 ของเดิมฝัง 08:30/12:00/13:00/18:00 ไว้ 4 บรรทัด ไม่ดูกะใครเลย
 *       คนกะ B · DRIVER · แม่บ้าน จึงเห็นเวลาผิดทุกใบ (ED เจอ 24 พ.ย. 2569)
 *    🚫 การ์ดนี้แสดงใบลาของคนอื่นด้วย (หน้าอนุมัติ) ห้ามใช้กะของคนที่กำลังดู
 *
 * ⚠️ ไม่มี r.win = ระบบไม่ได้กำหนดช่วงเวลานั้นไว้ เช่น
 *    · FLEX / DRIVER — ไม่มีเวลาเข้าออกที่กำหนด (ไม่คิดมาสาย)
 *    · ครึ่งวันของกะ B — พักเที่ยง 12:00–13:00 ไม่อยู่ในกะ 20:30–06:00
 *    → แสดงแค่วันที่ ดีกว่าแสดงเวลาที่ไม่มีใครเคยกำหนด
 */
function lvFormatRange(r) {
  const fmt = (d) => { if (!d) return ''; const [y,m,dd] = d.split('-'); return `${dd}/${m}/${y}`; };
  const df = fmt(r.dateFrom), dt = fmt(r.dateTo);
  const w = r.win;
  if (w && w.from && w.to) {
    // เต็มวันอาจกินหลายวัน · ครึ่งวันกับรายชั่วโมงเป็นวันเดียวเสมอ
    const จบ = (r.mode === 'FULL') ? dt : df;
    return `${df} (${w.from}) – ${จบ} (${w.to})`;
  }
  if (r.mode === 'HOURLY') return `${df} (${r.timeFrom || '?'}) – ${df} (${r.timeTo || '?'})`;
  return (r.dateFrom && r.dateFrom === r.dateTo) ? df : `${df} – ${dt}`;
}


// ═══════════════ หน้า "รออนุมัติ" (ผู้อนุมัติ) ═══════════════

function loadLeaveApprovals() {
  const box = document.getElementById('lv-approval-list');
  box.innerHTML = '<div style="text-align:center;padding:20px;color:var(--tx3)">กำลังโหลด...</div>';

  gasRun('leaveGetPendingApprovals', { hrToken: S.hrToken })
    .withSuccessHandler(r => {
      if (!r || !r.success) { box.innerHTML = '<div style="padding:20px;color:var(--er)">' + lvEsc((r && r.message) || 'โหลดไม่สำเร็จ') + '</div>'; return; }
      // กรองใบที่เพิ่งจัดการไปแล้วออก — สำเนาอาจยังตามไม่ทัน (ดู apprFilter)
      LV.pending = apprFilter(r.requests || []);
      lvRenderApprovals(LV.pending);
    })
    .withFailureHandler(e => { box.innerHTML = '<div style="padding:20px;color:var(--er)">เกิดข้อผิดพลาด</div>'; });
}

/**
 * ── เอาใบที่เพิ่งจัดการแล้วออกจากรายการ โดยไม่ถามเซิร์ฟเวอร์ใหม่ ────
 *
 * เดิมหลังกดอนุมัติจะเรียก loadLeaveApprovals() ไปอ่านรายการใหม่ทั้งชุด
 * ซึ่งมีปัญหาสองชั้นหลังย้ายขึ้น Supabase:
 *
 *  1. การเขียนยังลงที่ชีต ส่วนการอ่านมาจากสำเนาที่ตามหลังอยู่ราว 5 นาที
 *     ระบบจึงต้องถอยไปอ่านของเดิมชั่วคราว (เกราะกันสำเนาเก่า)
 *     แปลว่าหลังอนุมัติใบแรก การโหลดใหม่ทุกครั้งจะช้ากลับไป 8–20 วินาที
 *     — หัวหน้าที่นั่งเคลียร์ใบรวดเดียวคือคนที่เจอหนักที่สุด
 *
 *  2. ถ้าไม่ถอย ก็จะเห็นใบที่เพิ่งอนุมัติค้างอยู่ แล้วกดอนุมัติซ้ำ
 *
 * ทางออกคือไม่ต้องถามใหม่เลย — เรารู้อยู่แล้วว่าใบนั้นจัดการไปแล้ว
 * เอาออกจากรายการในมือแล้ววาดใหม่ เร็วกว่าเดิมด้วยเพราะไม่มีการคุยกับเซิร์ฟเวอร์
 * ถ้าหัวหน้าออกจากหน้านี้แล้วกลับเข้ามา จะได้ข้อมูลสดจากเซิร์ฟเวอร์ตามปกติ
 */
function lvDropPending(ids) {
  apprMarkDone(ids);          // จำไว้เผื่อออกจากหน้าแล้วกลับเข้ามาก่อนสำเนาตามทัน
  const gone = new Set((Array.isArray(ids) ? ids : [ids]).map(String));
  LV.pending = (LV.pending || []).filter(x => !gone.has(String(x.requestId)));
  lvRenderApprovals(LV.pending);
}

function lvRenderApprovals(list) {
  const box = document.getElementById('lv-approval-list');
  if (!list.length) {
    box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">ไม่มีคำขอรออนุมัติ</div>';
    return;
  }
  // แถบเครื่องมือ: เลือกทั้งหมด + อนุมัติที่เลือก
  let html = `<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;padding:10px 12px;background:var(--sf2);border-radius:8px">
    <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer">
      <input type="checkbox" id="lv-check-all" style="width:16px;height:16px"> เลือกทั้งหมด
    </label>
    <button class="btn sm" id="lv-approve-selected" style="width:auto;padding:6px 16px;font-size:13px;margin-left:auto;background:var(--ok)">อนุมัติที่เลือก</button>
  </div>`;

  html += list.map(r => {
    const dr = lvFormatRange(r);
    return `<div class="lv-card">
      <div style="display:flex;gap:10px">
        <input type="checkbox" class="lv-appr-check" data-id="${lvEsc(r.requestId)}" style="width:17px;height:17px;margin-top:2px;flex-shrink:0">
        <div style="flex:1">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
            <div>
              <div style="font-weight:600">${lvEsc(r.empName)} <span style="color:var(--tx3);font-weight:400;font-size:12px">(${lvEsc(r.empId)})</span></div>
              <div style="font-size:13px;color:var(--ac);margin-top:2px">${lvEsc(lvTypeName(r.leaveType))}</div>
            </div>
          </div>
          <div style="font-size:16px;font-weight:600;color:var(--tx1);margin-top:8px;padding:8px 10px;background:var(--sf2);border-radius:6px">⏱ ${lvEsc(dr)} · ${lvEsc(LV_MODE[r.mode] || r.mode)} · <span style="color:var(--ac)">${lvEsc(r.hoursText)}</span></div>
          <div style="font-size:13px;margin-top:6px;padding:8px;background:var(--sf2);border-radius:6px">${lvEsc(r.reason)}</div>
          ${r.fileUrl ? `<a href="${lvEsc(r.fileUrl)}" target="_blank" style="font-size:12px;color:var(--ac)">📎 ไฟล์แนบ</a>` : ''}
          <div style="font-size:14px;margin-top:8px;padding:7px 10px;border-radius:6px;background:${(r.attIn || r.attOut) ? 'rgba(196,125,10,.1)' : 'var(--sf2)'};color:${(r.attIn || r.attOut) ? '#c47d0a' : 'var(--tx3)'};font-weight:${(r.attIn || r.attOut) ? '600' : '400'}">
            เวลาเข้า/ออกจริง: ${(r.attIn || r.attOut) ? lvEsc((r.attIn || '—') + ' - ' + (r.attOut || '—')) + ' ⚠️' : 'ไม่มี'}
          </div>
          <div style="display:flex;gap:8px;margin-top:10px">
            <button class="btn sm lv-approve-btn" data-id="${lvEsc(r.requestId)}" style="width:auto;padding:5px 16px;font-size:13px;background:var(--ok)">อนุมัติ</button>
            <button class="btn o sm lv-reject-btn" data-id="${lvEsc(r.requestId)}" style="width:auto;padding:5px 16px;font-size:13px;color:var(--er);border-color:var(--er)">ไม่อนุมัติ</button>
            <button class="btn o sm lv-apcancel-btn" data-id="${lvEsc(r.requestId)}" style="width:auto;padding:5px 14px;font-size:13px;color:var(--tx2)">ยกเลิกให้</button>
          </div>
        </div>
      </div>
    </div>`;
  }).join('');

  box.innerHTML = html;

  // ผูก event
  box.querySelectorAll('.lv-approve-btn').forEach(b => b.addEventListener('click', () => approveLeave(b.getAttribute('data-id'), b)));
  box.querySelectorAll('.lv-reject-btn').forEach(b => b.addEventListener('click', () => openRejectDialog(b.getAttribute('data-id'))));
  box.querySelectorAll('.lv-apcancel-btn').forEach(b => b.addEventListener('click', () => cancelByApprover(b.getAttribute('data-id'), b)));

  // ปุ่ม "อนุมัติที่เลือก" เริ่มเป็นสีเทากดไม่ได้ จนกว่าจะติ๊กอย่างน้อยหนึ่งรายการ
  bulkBtnBind('lv-approve-selected', 'lv-check-all', '.lv-appr-check', box, 'อนุมัติที่เลือก');
  const btnSel = document.getElementById('lv-approve-selected');
  if (btnSel) btnSel.addEventListener('click', approveSelected);
}

// อนุมัติหลายรายการที่เลือก (ทีละอันแบบต่อเนื่อง)
function approveSelected() {
  const ids = Array.from(document.querySelectorAll('.lv-appr-check:checked')).map(c => c.getAttribute('data-id'));
  if (!ids.length) { showToast('กรุณาเลือกรายการที่ต้องการอนุมัติ'); return; }
  if (!confirm(`ยืนยันอนุมัติ ${ids.length} รายการที่เลือก?`)) return;

  // ปุ่มเดียวแต่ยิงหลายรอบต่อเนื่อง — ต้องหมุนจนครบทุกรอบ ไม่ใช่รอบแรก
  // และบอกด้วยว่าทำถึงรายการที่เท่าไรแล้ว เพราะรวม ๆ อาจใช้เวลาหลายสิบวินาที
  const btnSel = document.getElementById('lv-approve-selected');
  const unbusy = btnBusy(btnSel, `กำลังอนุมัติ 1/${ids.length}...`);
  if (!unbusy) return;

  let done = 0, failed = 0;
  const okIds = [];           // เอาออกเฉพาะใบที่สำเร็จจริง ใบที่ล้มต้องยังอยู่ให้ลองใหม่
  const next = (i) => {
    if (i >= ids.length) {
      unbusy();
      showToast(`อนุมัติสำเร็จ ${done} รายการ` + (failed ? ` (ไม่สำเร็จ ${failed})` : ''), true);
      lvDropPending(okIds);
      return;
    }
    if (btnSel && btnSel.dataset.busy === '1') {
      btnSel.innerHTML = '<span class="spin"></span> กำลังอนุมัติ ' + (i + 1) + '/' + ids.length + '...';
    }
    gasRun('leaveApprove', { hrToken: S.hrToken, requestId: ids[i] })
      .withSuccessHandler(r => {
        if (r && r.success) { done++; okIds.push(ids[i]); } else failed++;
        next(i + 1);
      })
      .withFailureHandler(() => { failed++; next(i + 1); });
  };
  next(0);
}

function approveLeave(reqId, btn) {
  if (!reqId) return;
  const done = btnBusy(btn, 'กำลังอนุมัติ...');
  if (!done) return;          // กดซ้ำระหว่างรอ
  gasRun('leaveApprove', { hrToken: S.hrToken, requestId: reqId })
    .withSuccessHandler(r => {
      done();
      if (!r || !r.success) { showToast((r && r.message) || 'อนุมัติไม่สำเร็จ'); return; }
      showToast(r.message || 'อนุมัติเรียบร้อย', true);
      lvDropPending(reqId);
    })
    .withFailureHandler(e => { done(); showToast('เกิดข้อผิดพลาด'); });
}

// ── ผู้อนุมัติยกเลิกใบลาให้พนักงาน (กรณีพนักงานขอยกเลิกแต่เลยขั้นแรกมาแล้ว) ──
function cancelByApprover(reqId, btn) {
  if (!reqId) return;
  const reason = prompt('ยกเลิกใบลาให้พนักงาน\nระบุเหตุผล (จำเป็น):', '');
  if (reason === null) return;   // กด cancel
  if (!reason.trim()) { showToast('กรุณากรอกเหตุผล'); return; }
  // เริ่มหมุนหลังปิดกล่องถามเหตุผลแล้ว ไม่งั้นปุ่มหมุนอยู่ขณะกล่องยังเปิดค้าง
  const done = btnBusy(btn, 'กำลังยกเลิก...');
  if (!done) return;
  gasRun('leaveCancelByApprover', { hrToken: S.hrToken, requestId: reqId, cancelReason: reason.trim() })
    .withSuccessHandler(r => {
      done();
      if (!r || !r.success) { showToast((r && r.message) || 'ยกเลิกไม่สำเร็จ'); return; }
      showToast('ยกเลิกใบลาเรียบร้อย', true);
      lvDropPending(reqId);
    })
    .withFailureHandler(e => { done(); showToast('เกิดข้อผิดพลาด'); });
}

// ── ปฏิเสธ: เปิด dialog กรอกเหตุผล ──
function openRejectDialog(reqId) {
  LV.currentReject = reqId;
  document.getElementById('lv-reject-reason').value = '';
  document.getElementById('lv-reject-overlay').style.display = 'flex';
}

function closeRejectDialog() {
  LV.currentReject = null;
  document.getElementById('lv-reject-overlay').style.display = 'none';
}

function confirmReject() {
  const reason = document.getElementById('lv-reject-reason').value.trim();
  if (!reason) { showToast('กรุณาระบุเหตุผลที่ไม่อนุมัติ'); return; }
  if (!LV.currentReject) return;

  const gone = LV.currentReject;   // เก็บไว้ก่อน เพราะ closeRejectDialog จะล้างค่า
  const done = btnBusy(document.getElementById('lv-reject-confirm'), 'กำลังส่ง...');
  if (!done) return;
  gasRun('leaveReject', { hrToken: S.hrToken, requestId: LV.currentReject, rejectReason: reason })
    .withSuccessHandler(r => {
      done();
      closeRejectDialog();
      if (!r || !r.success) { showToast((r && r.message) || 'ปฏิเสธไม่สำเร็จ'); return; }
      showToast('ปฏิเสธคำขอเรียบร้อย', true);
      lvDropPending(gone);
    })
    .withFailureHandler(e => { done(); closeRejectDialog(); showToast('เกิดข้อผิดพลาด'); });
}

// ═══════════════ หน้า "รายงานการลา" ═══════════════

// ── สลับโหมดสรุป ──
//  🔑 ตัววาดแต่ละตัวตั้งสภาพหน้าของตัวเองด้วย (ดู lvRenderReport / lvRenderSummary)
//     ตัวนี้ทำหน้าที่ "ล้างผลเดิม" เพราะคอลัมน์สองโหมดไม่เหมือนกันเลย
function lvโหมดเปลี่ยน() {
  const ชบ = document.getElementById('lvr-summary');
  LV.สรุป = !!(ชบ && ชบ.checked);

  // 🚫 ซ่อนตัวกรองสถานะในโหมดสรุป — รายงานสรุปนิยามสถานะของตัวเอง
  const st = document.getElementById('lvr-status-wrap');
  if (st) st.style.display = LV.สรุป ? 'none' : '';

  const ปุ่ม = document.getElementById('lvr-run');
  if (ปุ่ม && !ปุ่ม.disabled) ปุ่ม.textContent = LV.สรุป ? 'ค้นหาแบบสรุป' : 'ค้นหา';

  // ⚠️ ล้างผลเดิมทิ้ง ไม่งั้นผู้ใช้เห็นตารางโหมดเก่าใต้เช็กบ็อกซ์โหมดใหม่
  LV.report = [];
  LV.ผลสรุป = null;
  const box = document.getElementById('lvr-result');
  if (box) box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">เลือกเงื่อนไขแล้วกด “ค้นหา” เพื่อดูรายงาน</div>';
  lvเตือนธง(null);
}

// ── คำเตือนจากธงที่ฐานข้อมูลส่งมา ──
//  🔑 ธงสี่ตัว ตรวจคนละเรื่อง — แสดงทุกตัวที่เป็นปัญหา ไม่เลือกตัวเดียว
//  🚫 ห้ามเงียบ รายงานนี้เอาไปคิดสิทธิ์การลา
function lvเตือนธง(r) {
  const box = document.getElementById('lvr-sumwarn');
  if (!box) return;
  if (!lvเป็นสรุป(r)) { box.style.display = 'none'; box.innerHTML = ''; return; }

  const ปัญหา = [];
  if (r.typesOk === false) {
    const ชื่อ = (r.typesBad || []).map(lvEsc).join(', ');
    ปัญหา.push('<b>มีใบลาที่ประเภทไม่ตรงกับตารางประเภทการลา</b>' +
               (ชื่อ ? ' — ' + ชื่อ : '') +
               '<br>ใบเหล่านั้นไม่ถูกนับในรายงานนี้ กรุณาซิงก์ตารางประเภทการลา');
  }
  if (r.keysOk === false) {
    ปัญหา.push('<b>ตารางประเภทการลามีชื่อซ้ำกันข้ามประเภท</b> — ' +
               'การจับคู่ใบลากับประเภทจึงกำกวม');
  }
  if (r.sumOk === false) {
    ปัญหา.push('<b>ตัวเลขบางส่วนไม่ได้แสดง</b> — ' +
               'มีประเภทการลาที่ถูกซ่อนทั้งที่มีข้อมูล');
  }
  if (r.shiftOk === false) {
    ปัญหา.push('<b>ข้อมูลเวลากะไม่ครบ</b> — ช่องชั่วโมงรวมของบางคนเชื่อไม่ได้');
  }

  if (!ปัญหา.length) { box.style.display = 'none'; box.innerHTML = ''; return; }
  box.style.display = '';
  box.innerHTML =
    '<div class="card" style="padding:12px;margin:0;border-color:var(--er)">' +
    '<div style="font-size:12px;color:var(--er);font-weight:600;line-height:1.6">' +
    '🚫 ฐานข้อมูลแจ้งว่าตรวจตัวเลขไม่ผ่าน<br>' +
    '<span style="font-weight:400">• ' + ปัญหา.join('<br>• ') +
    '<br><b>อย่าใช้ตัวเลขชุดนี้คิดสิทธิ์การลา</b> กรุณาแจ้งผู้ดูแลระบบ</span></div></div>';
}

function loadLeaveReport() {
  // ── ล้างรายชื่อที่ติ๊กไว้ทุกครั้งที่เข้าหน้า (ED ขอไว้ตอนทำหน้าขอแก้เวลา) ──
  //  🚫 ถ้าค้างไว้ ผู้ใช้กดสร้างรายงานจะได้ของคนที่ไม่ได้ตั้งใจเลือก
  //     โดยไม่มีอะไรบอก เพราะการ์ดอาจยังไม่ถูกวาดตอนนั้น
  if (typeof filล้างติ๊ก === 'function') filล้างติ๊ก('lvr');

  // ⚠️⚠️ ล้างตัวกรองฝ่าย/ประเภท/แผนกทุกครั้งที่เข้าหน้า — บทเรียนข้อ 66
  //    🚫 ถ้าไม่ล้าง ผู้ใช้กลับเข้ามาเจอรายงานที่กรองไว้โดยไม่เห็นว่ากรองอยู่
  //       แล้วสรุปว่า "ข้อมูลพนักงานคนนี้หาย" (เคส 602351 เสียเวลาไปครึ่งวัน)
  LV.fil = { ฝ่าย: {}, ประเภท: {}, แผนก: {} };

  // ⚠️ ล้างโหมดสรุปด้วย — บทเรียนข้อ 66 เหมือนกัน
  //    🚫 ถ้าไม่ล้าง ผู้ใช้กลับเข้ามาเจอโหมดสรุปค้างโดยไม่เห็นเช็กบ็อกซ์ที่ติ๊กไว้
  LV.ผลสรุป = null;
  const ชบสรุป = document.getElementById('lvr-summary');
  if (ชบสรุป) ชบสรุป.checked = false;
  lvโหมดเปลี่ยน();

  // โหลดประเภทลงตัวกรอง (ใช้ cache ถ้ามี)
  const typeSel = document.getElementById('lvr-f-type');
  if (typeSel) {
    const fill = () => {
      typeSel.innerHTML = '<option value="">ทุกประเภท</option>' +
        LV.types.map(t => `<option value="${lvEsc(t.id)}">${lvEsc(t.name)}</option>`).join('');
    };
    if (LV.types.length) fill();
    else gasRun('leaveGetTypes', { hrToken: S.hrToken })
      .withSuccessHandler(r => { if (r && r.success) { LV.types = r.types || []; fill(); } });
  }
  // ตั้งค่าวันเริ่มต้น: ต้นเดือน - วันนี้
  const today = new Date();
  const first = new Date(today.getFullYear(), today.getMonth(), 1);
  const fmt = (d) => d.toISOString().slice(0,10);
  const fFrom = document.getElementById('lvr-f-from');
  const fTo = document.getElementById('lvr-f-to');
  if (fFrom && !fFrom.value) fFrom.value = fmt(first);
  if (fTo && !fTo.value) fTo.value = fmt(today);

  // ดึงรายชื่อทีมทันที (เบา เร็ว) เติม dropdown — ยังไม่ดึงข้อมูลการลา
  const sel = document.getElementById('lvr-f-emp');
  if (sel) sel.innerHTML = '<option value="">กำลังโหลดรายชื่อ...</option>';
  gasRun('leaveGetMyTeam', { hrToken: S.hrToken })
    .withSuccessHandler(r => {
      if (r && r.success) {
        LV.reportCanVoid = !!r.canVoid;
        LV.team = r.team || [];
        // 🔑 หลังบ้านรุ่นเก่าไม่ส่ง seesAll → ได้ false → ไม่วาดชิป
        //    หน้าจอใช้งานได้ปกติ ไม่ใช่สภาพที่พัง
        LV.seesAll = !!r.seesAll;
        lvFillTeamDropdown(LV.team);
      } else if (sel) {
        sel.innerHTML = '<option value="">เลือกชื่อพนักงาน</option>';
      }
    })
    .withFailureHandler(() => { if (sel) sel.innerHTML = '<option value="">เลือกชื่อพนักงาน</option>'; });

  // แสดงข้อความรอค้นหา (ยังไม่ดึงข้อมูลการลา)
  const box = document.getElementById('lvr-result');
  if (box) box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">เลือกเงื่อนไขแล้วกด “ค้นหา” เพื่อดูรายงาน</div>';
}

/** เปลี่ยนสถานะใบในรายงานที่ถืออยู่เป็น "ถูกยกเลิก" แล้ววาดใหม่ (ไม่ถามเซิร์ฟเวอร์) */
function lvMarkVoided(reqId) {
  (LV.report || []).forEach(function (r) {
    if (String(r.requestId) === String(reqId)) r.status = 'VOIDED';
  });
  lvRenderReport(LV.report || []);
}

function runLeaveReport() {
  const box = document.getElementById('lvr-result');
  box.innerHTML = '<div style="text-align:center;padding:20px;color:var(--tx3)">กำลังโหลด...</div>';
  // ปุ่มนี้วัดได้ 12 วินาที — ต้องบอกว่ากำลังทำงาน และกันกดซ้ำ
  const done = btnBusy(document.getElementById('lvr-run'), 'กำลังค้นหา...');
  if (!done) return;

  const empVal = document.getElementById('lvr-f-emp').value;

  // ── ชื่อที่จะส่งไปให้รายงาน ──
  //
  //  🔑 ลำดับ: เลือกชื่อไว้ → คนนั้นคนเดียว (คนเดียวชนะ)
  //            ไม่เลือกชื่อ + มีชิป → คนที่ชิปเหลือไว้
  //            ไม่เลือกอะไรเลย → null = ทุกคนที่มีสิทธิ์เห็น
  //
  //  🚫🚫 ห้ามส่งอาร์เรย์ว่างเด็ดขาด
  //     Edge Function แปลง [] เป็น null (ดู p_emp_ids ในไฟล์ 16)
  //     แล้ว leave_report_for ตีความ null ว่า "ไม่กรอง = ทุกคน"
  //     → ผู้ใช้กรองจนไม่เหลือใคร แต่ได้รายงานของทุกคน ตรงข้ามกับที่สั่ง
  // ── ติ๊กไว้ = ชนะทุกอย่าง (เพิ่ม 4 ธ.ค. 2569) ──
  //  🔑 ลำดับเดิมยังอยู่ครบ แค่เติมชั้นบนสุดเข้ามา
  const lvติ๊ก = (typeof filคนที่ติ๊ก === 'function') ? filคนที่ติ๊ก('lvr') : [];
  let lvEmpIds = null;
  if (lvติ๊ก.length) {
    lvEmpIds = lvติ๊ก.map(x => String(x));
  } else if (empVal) {
    lvEmpIds = [empVal];
  } else if (LV.seesAll) {
    const ผล = filคัด(LV.team, LV.fil);
    if (ผล.ใช้ตัวกรอง) {
      if (ผล.ผ่าน.length === 0) {
        done();
        showToast('ตัวกรองฝ่าย/ประเภท/แผนกไม่ตรงกับใครเลย — กรุณาเลือกใหม่');
        box.innerHTML = '';
        return;
      }
      lvEmpIds = ผล.ผ่าน.map(m => String(m.id));
    }
  }

  const payload = {
    hrToken: S.hrToken,
    empIds:    lvEmpIds,
    leaveType: document.getElementById('lvr-f-type').value,
    dateFrom:  document.getElementById('lvr-f-from').value,
    dateTo:    document.getElementById('lvr-f-to').value,
  };
  // 🚫 โหมดสรุปไม่ส่งตัวกรองสถานะ — รายงานสรุปนิยามสถานะของตัวเอง
  if (!LV.สรุป) payload.status = document.getElementById('lvr-f-status').value;

  gasRun(LV.สรุป ? 'hrGetLeaveSummary' : 'leaveGetReport', payload)
    .withSuccessHandler(r => {
      done();
      if (!r || !r.success) { box.innerHTML = '<div style="padding:20px;color:var(--er)">' + lvEsc((r && r.message) || 'โหลดไม่สำเร็จ') + '</div>'; return; }
      // 🔑 วาดตามธงที่เซิร์ฟเวอร์ส่งมา ไม่ใช่เช็กบ็อกซ์บนจอ
      //    ⚠️ ผู้ใช้อาจติ๊กเปลี่ยนโหมดระหว่างที่คำขอยังค้างอยู่
      if (lvเป็นสรุป(r)) {
        LV.ผลสรุป = r;
        LV.report = [];
        lvRenderSummary(r);
      } else {
        LV.ผลสรุป = null;
        LV.report = r.rows || [];
        LV.reportCanVoid = !!r.canVoid;
        lvRenderReport(LV.report);
      }
    })
    .withFailureHandler(e => { done(); box.innerHTML = '<div style="padding:20px;color:var(--er)">เกิดข้อผิดพลาด</div>'; });
}

// เติม dropdown ชื่อพนักงาน (คงค่าที่เลือกไว้)
/** ชิปเปลี่ยน → เติม dropdown ใหม่ (รายชื่ออยู่ในมือแล้ว ไม่ถามเซิร์ฟเวอร์) */
/** การติ๊กเปลี่ยน → อัปเดตปุ่มสร้างรายงาน
 *  🚫 ปิดปุ่มเมื่อชิปกรองจนไม่เหลือใคร "และ" ยังไม่ติ๊กใคร
 *     ไม่งั้นหน้าเว็บจะส่งรายชื่อว่างไป ซึ่งหลังบ้านตีความว่า "ทุกคน"
 *     → รายงานออกมาตรงข้ามกับที่ผู้ใช้สั่งโดยสมบูรณ์ */
function lvติ๊กเปลี่ยน() {
  const btn = document.getElementById('lvr-run');
  if (!btn) return;
  const ติ๊ก = (typeof filคนที่ติ๊ก === 'function') ? filคนที่ติ๊ก('lvr') : [];
  if (ติ๊ก.length) { btn.disabled = false; return; }
  const ผล = filคัด(LV.team || [], LV.fil);
  btn.disabled = !!(ผล.ใช้ตัวกรอง && ผล.ผ่าน.length === 0);
}

function lvFilChanged() { lvFillTeamDropdown(LV.team); }

function lvDeptNone() {
  LV.fil.แผนก = {};
  lvFillTeamDropdown(LV.team);
}

function lvFillTeamDropdown(list) {
  const sel = document.getElementById('lvr-f-emp');
  if (!sel) return;
  const people = Array.isArray(list) ? list : [];

  // ── ชิปฝ่าย/ประเภท/แผนก — วาดเฉพาะคนที่เห็นพนักงานทุกคน ──
  //  🔑 หัวหน้าทีมที่เห็นแค่ลูกทีมตัวเองไม่ได้รับสามช่องนั้นมาจากหลังบ้านด้วยซ้ำ
  //     จึงไม่วาด ไม่ใช่วาดแล้วซ่อน (ED เสนอ 27 พ.ย. 2569 — ทีมเล็กไม่ต้องกรอง)
  //  ⚠️ คนเดียว (= พนักงานทั่วไปเห็นแต่ตัวเอง) ก็ไม่ต้องมีชิป
  const มีชิป = filวาดการ์ด('lvr', LV.seesAll && people.length > 1, lvDeptNone);
  let ผลกรอง = { ผ่าน: people, ตัดออก: 0, ใช้ตัวกรอง: false };
  if (มีชิป) {
    ผลกรอง = filคัด(people, LV.fil);
    filวาดชิป('lvr', people, LV.fil, lvFilChanged);
    filบอกผล('lvr-fil-note', ผลกรอง);
  }

  // ── ติ๊กเลือกรายคน — เพิ่ม 4 ธ.ค. 2569 (ฟังก์ชันร่วมกับรายงานโอที) ──
  //  🔑 วาดหลังชิป เพราะรายชื่อที่ติ๊กได้ต้องเป็นชุดที่ชิปเหลือไว้
  //  ✅ ชิปเปลี่ยน → lvFilChanged เรียก lvFillTeamDropdown ซ้ำ → การ์ดนี้วาดใหม่เอง
  //  ⚠️ เงื่อนไขเดียวกับชิป — คนที่เห็นแต่ของตัวเองไม่ต้องมีการ์ดนี้
  filวาดติ๊ก('lvr', LV.seesAll && people.length > 1, people, lvติ๊กเปลี่ยน);

  // มีคนเดียว (ตัวเอง) = พนักงานทั่วไป → ซ่อน dropdown
  const wrap = sel.parentElement;
  if (people.length <= 1) { if (wrap) wrap.style.display = 'none'; return; }
  if (wrap) wrap.style.display = '';

  const cur = sel.value;

  // ── 🔑🔑 "เลือกคนเดียวไว้ มีชิปเพิ่ม → คนเดียวชนะ" (ED ตัดสิน 27 พ.ย. 2569) ──
  //
  //   คนที่เลือกไว้ต้องคงอยู่ในรายการเสมอ แม้ชิปจะตัดเขาออก
  //   🚫 ถ้าปล่อยให้ตัวเลือกนั้นหายไปจาก <select> เบราว์เซอร์จะเด้งกลับเป็น
  //      "ทุกคน" เงียบ ๆ แล้วผู้ใช้จะได้รายงานของทุกคน ทั้งที่เพิ่งเลือกคนเดียวไว้
  //      — ผิดแบบที่หน้าจอยังดูสมเหตุสมผล ซึ่งเป็นแบบที่หาสาเหตุยากที่สุด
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
      // ⚠️ ติดป้ายให้เห็นว่าคนที่เลือกไว้ไม่ตรงตัวกรอง ไม่ใช่ปล่อยให้งง
      const ป้าย = (หลุด && String(m.id) === cur) ? ' — ไม่ตรงตัวกรอง' : '';
      return `<option value="${lvEsc(m.id)}">${lvEsc(m.name || m.id)} (${lvEsc(m.id)})${lvEsc(ป้าย)}</option>`;
    }).join('');
  if (cur) sel.value = cur;

  // ── บอกให้ชัดว่ารายงานรอบนี้จะใช้อะไร ──
  //  ⚠️ ต่อท้ายข้อความของ filบอกผล ไม่เขียนทับ — สองเรื่องนี้ต้องเห็นพร้อมกัน
  if (มีชิป && cur) {
    const หมาย = document.getElementById('lvr-fil-note');
    if (หมาย) {
      หมาย.innerHTML +=
        '<br><span style="color:var(--ac);font-weight:600">เลือกชื่อไว้ 1 คน — ' +
        'รายงานจะใช้คนนี้คนเดียว ตัวกรองฝ่าย/ประเภท/แผนกไม่มีผล</span>' +
        (หลุด ? '<br><span style="color:#b45309">⚠️ คนที่เลือกไว้ไม่ตรงกับตัวกรอง</span>' : '');
    }
  }

  // 🚫 ปิดปุ่มค้นหาเมื่อ "ไม่ได้เลือกชื่อ" และ "ตัวกรองไม่เหลือใคร"
  //    ถ้าเลือกชื่อไว้ยังค้นได้ เพราะคนเดียวชนะ
  const ปุ่ม = document.getElementById('lvr-run');
  if (ปุ่ม) ปุ่ม.disabled = (!cur && ผลกรอง.ใช้ตัวกรอง && ผลกรอง.ผ่าน.length === 0);
}

// 🔑🔑 ตัววาดต้องตั้งสภาพหน้าของตัวเองทุกครั้ง ไม่ฝากไว้กับตัวสลับโหมด
//    🚫 บทเรียน 2 ธ.ค. 2569 จากรายงานลงเวลา: ทางไหนที่ไม่ผ่านตัวสลับ
//       จะทิ้งหน้าตาโหมดอื่นค้างไว้ (กล่องเตือนค้าง · ตัวกรองหาย)
function lvRenderReport(rows) {
  const stw = document.getElementById('lvr-status-wrap');
  if (stw) stw.style.display = '';
  lvเตือนธง(null);

  const box = document.getElementById('lvr-result');
  if (!rows.length) {
    box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">ไม่พบข้อมูลตามเงื่อนไข</div>';
    return;
  }
  // สรุปจำนวน + ปุ่ม export
  let html = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
    <div style="font-size:14px;color:var(--tx2)">พบ ${rows.length} รายการ · แตะแถวเพื่อดูรายละเอียด</div>
    <button class="btn sm" id="lvr-export" style="width:auto;padding:6px 16px;font-size:13px">↓ Excel (CSV)</button>
  </div>`;

  // ตาราง
  html += `<div style="overflow-x:auto;border:1px solid var(--bd);border-radius:12px">
    <table style="width:100%;border-collapse:collapse;font-size:13px;white-space:nowrap">
    <thead><tr style="background:var(--sf2)">
      <th style="padding:9px 10px;text-align:left;position:sticky;left:0;background:var(--sf2)">พนักงาน</th>
      <th style="padding:9px 10px;text-align:left">ประเภท</th>
      <th style="padding:9px 10px;text-align:left">ช่วงลา</th>
      <th style="padding:9px 10px;text-align:center">เวลาเข้า/ออก</th>
      <th style="padding:9px 10px;text-align:center">สถานะ</th>
    </tr></thead><tbody>`;

  rows.forEach((r, idx) => {
    const st = LV_STATUS[r.status] || { text: r.status, cls: '' };
    const hasAtt = (r.attIn || r.attOut);
    const attTxt = hasAtt ? ((r.attIn || '—') + ' - ' + (r.attOut || '—')) : 'ไม่มี';
    // แถวหลัก (แตะได้)
    html += `<tr class="lvr-row" data-idx="${idx}" style="border-top:1px solid var(--bd);cursor:pointer">
      <td style="padding:8px 10px;position:sticky;left:0;background:var(--bg)">
        <div style="font-weight:600">${lvEsc(r.empName)}</div>
        <div style="font-size:11px;color:var(--tx3)">${lvEsc(r.empId)}</div>
      </td>
      <td style="padding:8px 10px;color:var(--ac)">${lvEsc(lvTypeName(r.leaveType))}</td>
      <td style="padding:8px 10px">
        <div>${lvEsc(lvFormatRange(r))}</div>
        <div style="font-size:11px;color:var(--tx3)">${lvEsc(LV_MODE[r.mode] || r.mode)} · ${lvEsc(r.hoursText)}</div>
      </td>
      <td style="padding:8px 10px;text-align:center;color:${hasAtt ? '#c47d0a' : 'var(--tx3)'}">${lvEsc(attTxt)}${hasAtt ? ' ⚠️' : ''}</td>
      <td style="padding:8px 10px;text-align:center"><span class="lv-badge ${st.cls}">${lvEsc(st.text)}</span></td>
    </tr>`;
    // แถวรายละเอียด (ซ่อนไว้ แตะแถวหลักเพื่อเปิด)
    const chain = [];
    if (r.l1By) chain.push(`หัวหน้า: ${lvEsc(r.l1By)}${r.l1At ? ' (' + lvEsc(lvShortDT(r.l1At)) + ')' : ''}`);
    if (r.l2By) chain.push(`ผู้จัดการ: ${lvEsc(r.l2By)}${r.l2At ? ' (' + lvEsc(lvShortDT(r.l2At)) + ')' : ''}`);
    if (r.hrBy) chain.push(`บุคคล: ${lvEsc(r.hrBy)}${r.hrAt ? ' (' + lvEsc(lvShortDT(r.hrAt)) + ')' : ''}`);
    if (r.rejectBy) chain.push(`ปฏิเสธ/ยกเลิก: ${lvEsc(r.rejectBy)}`);
    const canVoid = LV.reportCanVoid && (r.status === 'APPROVED' || r.status.indexOf('PENDING') === 0);
    html += `<tr class="lvr-detail" data-detail="${idx}" style="display:none;background:var(--sf)">
      <td colspan="5" style="padding:12px 14px;border-top:1px solid var(--bd);white-space:normal">
        <div style="font-size:13px;margin-bottom:6px"><b>เหตุผล:</b> ${lvEsc(r.reason || '—')}</div>
        ${chain.length ? `<div style="font-size:12px;color:var(--tx2);margin-bottom:6px">${chain.join(' · ')}</div>` : ''}
        <div style="font-size:11px;color:var(--tx3);margin-bottom:6px">เลขที่: ${lvEsc(r.requestId)} · ยื่น ${lvEsc(lvShortDT(r.createdAt))}</div>
        ${r.fileUrl ? `<a href="${lvEsc(r.fileUrl)}" target="_blank" style="font-size:12px;color:var(--ac)">📎 ไฟล์แนบ</a>` : ''}
        ${canVoid ? `<div style="margin-top:8px"><button class="btn o sm lvr-void-btn" data-id="${lvEsc(r.requestId)}" style="width:auto;padding:5px 14px;font-size:12px;color:var(--er);border-color:var(--er)">ยกเลิกใบลา</button></div>` : ''}
      </td>
    </tr>`;
  });
  html += '</tbody></table></div>';

  box.innerHTML = html;

  // ผูกปุ่ม + แตะแถวขยาย
  const exp = document.getElementById('lvr-export');
  if (exp) exp.addEventListener('click', exportReportCSV);
  box.querySelectorAll('.lvr-row').forEach(row => {
    row.addEventListener('click', () => {
      const idx = row.getAttribute('data-idx');
      const detail = box.querySelector('.lvr-detail[data-detail="' + idx + '"]');
      if (detail) detail.style.display = (detail.style.display === 'none') ? 'table-row' : 'none';
    });
  });
  box.querySelectorAll('.lvr-void-btn').forEach(b => b.addEventListener('click', (e) => { e.stopPropagation(); openVoidDialog(b.getAttribute('data-id')); }));
}

// ══════════════════════════════════════════════════════════════
//  ตารางรายงานสรุปการลา (รายคน)
//
//  🔑 หัวตารางสองชั้นตามที่ ED ออกแบบ:
//     ชั้นบน  = ชื่อประเภทการลา (คร่อมช่องย่อยของมัน)
//     ชั้นล่าง = วัน · ครึ่งเช้า · ครึ่งบ่าย · ชั่วโมง (ช่องชั่วโมงมีเฉพาะประเภทที่ใช้)
//  🔑 คอลัมน์มาจาก r.types ที่ฐานข้อมูลส่งมา ไม่ใช่รายการที่ฝังไว้ที่นี่
//     🚫 ถ้าฝังไว้ วันที่ ED เพิ่มประเภทที่ 5 รายงานจะไม่มีที่ลง
//  🚫 ไม่มีการคำนวณใด ๆ ในหน้าเว็บ — ทุกเลขมาจากฐานข้อมูลตรง ๆ
// ══════════════════════════════════════════════════════════════
// ── คอลัมน์ของผลลัพธ์ชุดนี้ — ที่เดียวที่นิยามว่ามีช่องอะไร ──
//  🔑 ตารางบนจอกับ CSV ต้องใช้ตัวนี้ตัวเดียวกัน
//     🚫 เดิมผมเขียนซ้ำสองที่ วันหนึ่งสองที่จะไม่ตรงกันแล้วไม่มีใครรู้
//        (และตัวก่อวินาศกรรมก็ชี้จุดไม่ได้ เพราะข้อความซ้ำ)
function lvคอลัมน์(r) {
  const types = Array.isArray(r && r.types) ? r.types : [];
  // ช่องย่อยของแต่ละประเภท — ช่องชั่วโมงมีเฉพาะประเภทที่ใช้ลารายชั่วโมงจริง
  const ย่อย = function (t) {
    const a = [['days', 'วัน'], ['halfAm', 'ครึ่งเช้า'], ['halfPm', 'ครึ่งบ่าย']];
    if (t.hasHours) a.push(['hours', 'ชั่วโมง']);
    return a;
  };
  return { types: types, ย่อย: ย่อย };
}

function lvRenderSummary(r) {
  const box = document.getElementById('lvr-result');
  if (!box) return;

  // ⚠️ โหมดสรุปซ่อนตัวกรองสถานะ — ตัววาดตั้งเองไม่ฝากตัวสลับโหมด
  const stw = document.getElementById('lvr-status-wrap');
  if (stw) stw.style.display = 'none';
  lvเตือนธง(r);

  const คอ = lvคอลัมน์(r);
  const types = คอ.types;
  const ย่อย = คอ.ย่อย;
  const rows  = Array.isArray(r.rows)  ? r.rows  : [];

  if (!rows.length) {
    box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">ไม่พบข้อมูลตามเงื่อนไขที่เลือก</div>';
    return;
  }
  if (!types.length) {
    box.innerHTML = '<div style="text-align:center;padding:30px;color:var(--tx3)">' +
      'ไม่มีใบลาที่อนุมัติแล้วในช่วงนี้<br>' +
      '<span style="font-size:12px">ถ้ามีใบที่รออนุมัติ จะเห็นในรายงานแบบรายวัน</span></div>';
    return;
  }

  const เลข = (v) => (v === null || v === undefined || v === '') ? '' : String(v);

  let h = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
    '<div style="font-size:13px;color:var(--tx2)">รายงานสรุปการลา · ' +
    lvEsc(r.dateFrom || '') + ' ถึง ' + lvEsc(r.dateTo || '') +
    ' · ' + rows.length + ' คน</div>' +
    '<button class="btn sm" id="lvr-export-sum" style="width:auto;padding:6px 16px;font-size:13px">↓ Excel (CSV)</button>' +
    '</div>';

  h += '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12px;white-space:nowrap">';

  // ── หัวตารางชั้นบน ──
  h += '<thead><tr style="background:var(--sf)">';
  ['รหัส', 'ชื่อ', 'แผนก', 'ฝ่าย', 'ประเภทค่าใช้จ่าย'].forEach(function (t) {
    h += '<th rowspan="2" style="padding:8px;text-align:left;border:1px solid var(--bd)">' + t + '</th>';
  });
  types.forEach(function (t) {
    h += '<th colspan="' + ย่อย(t).length + '" ' +
         'style="padding:8px;text-align:center;border:1px solid var(--bd)">' +
         lvEsc(t.name) + '</th>';
  });
  h += '<th rowspan="2" style="padding:8px;text-align:right;border:1px solid var(--bd)">รออนุมัติ<br>(วัน)</th>';
  h += '<th rowspan="2" style="padding:8px;text-align:right;border:1px solid var(--bd)">รออนุมัติ<br>(ใบ)</th>';
  h += '<th rowspan="2" style="padding:8px;text-align:right;border:1px solid var(--bd)">จำนวนใบ</th>';
  h += '<th rowspan="2" style="padding:8px;text-align:right;border:1px solid var(--bd)">รวม<br>(ชม.)</th>';
  h += '</tr>';

  // ── หัวตารางชั้นล่าง ──
  h += '<tr style="background:var(--sf)">';
  types.forEach(function (t) {
    ย่อย(t).forEach(function (c) {
      h += '<th style="padding:6px;text-align:right;font-weight:500;border:1px solid var(--bd)">' +
           c[1] + '</th>';
    });
  });
  h += '</tr></thead><tbody>';

  rows.forEach(function (x) {
    const bt = x.byType || {};
    h += '<tr style="border-top:1px solid var(--bd)">';
    h += '<td style="padding:8px;border:1px solid var(--bd)">' + lvEsc(x.empId) + '</td>';
    h += '<td style="padding:8px;border:1px solid var(--bd)">' + lvEsc(x.name) + '</td>';
    h += '<td style="padding:8px;border:1px solid var(--bd)">' + lvEsc(x.department) + '</td>';
    h += '<td style="padding:8px;border:1px solid var(--bd)">' + lvEsc(x.division) + '</td>';
    h += '<td style="padding:8px;border:1px solid var(--bd)">' + lvEsc(x.costType) + '</td>';
    types.forEach(function (t) {
      const v = bt[t.id] || {};
      ย่อย(t).forEach(function (c) {
        h += '<td style="padding:8px;text-align:right;border:1px solid var(--bd)">' +
             เลข(v[c[0]]) + '</td>';
      });
    });
    h += '<td style="padding:8px;text-align:right;border:1px solid var(--bd)">' + เลข(x.pendingDays) + '</td>';
    h += '<td style="padding:8px;text-align:right;border:1px solid var(--bd)">' + เลข(x.pendingReqs) + '</td>';
    h += '<td style="padding:8px;text-align:right;border:1px solid var(--bd)">' + เลข(x.reqs) + '</td>';
    h += '<td style="padding:8px;text-align:right;font-weight:600;border:1px solid var(--bd)">' + เลข(x.hours) + '</td>';
    h += '</tr>';
  });

  h += '</tbody></table></div>';
  box.innerHTML = h;

  const exp = document.getElementById('lvr-export-sum');
  if (exp) exp.addEventListener('click', lvExportSummaryCSV);
}

// ── CSV ของโหมดสรุป ──
//  ⚠️ CSV รวมช่องหัวตารางไม่ได้ จึงแบนหัวสองชั้นเป็น "ประเภท_ช่องย่อย"
//  🚫 ประเภทที่แสดงเปลี่ยนตามช่วงที่เรียก → หัว CSV สองไฟล์ต่างช่วงไม่เหมือนกัน
//     เอามาต่อกันใน Excel ไม่ได้ (ผลพลอยได้ของการซ่อนประเภทที่ไม่มีข้อมูล)
function lvExportSummaryCSV() {
  const r = LV.ผลสรุป;
  if (!r || !Array.isArray(r.rows) || !r.rows.length) { showToast('ไม่มีข้อมูลให้ส่งออก'); return; }
  const คอ = lvคอลัมน์(r);
  const types = คอ.types;
  const ย่อย = คอ.ย่อย;
  const q = (v) => '"' + String(v === null || v === undefined ? '' : v).replace(/"/g, '""') + '"';

  const หัว = ['รหัส', 'ชื่อ', 'แผนก', 'ฝ่าย', 'ประเภทค่าใช้จ่าย'];
  types.forEach(function (t) {
    ย่อย(t).forEach(function (c) { หัว.push(t.name + '_' + c[1]); });
  });
  หัว.push('รออนุมัติวัน', 'รออนุมัติใบ', 'จำนวนใบ', 'รวมชั่วโมง');

  let csv = '\uFEFF' + หัว.map(q).join(',') + '\r\n';
  r.rows.forEach(function (x) {
    const bt = x.byType || {};
    const line = [x.empId, x.name, x.department, x.division, x.costType];
    types.forEach(function (t) {
      const v = bt[t.id] || {};
      ย่อย(t).forEach(function (c) { line.push(v[c[0]]); });
    });
    line.push(x.pendingDays, x.pendingReqs, x.reqs, x.hours);
    csv += line.map(q).join(',') + '\r\n';
  });

  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'leave_summary_' + (r.dateFrom || '') + '_' + (r.dateTo || '') + '.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}

// ย่อ datetime "yyyy-MM-dd HH:mm:ss" → "dd/MM/yyyy HH:mm"
function lvShortDT(s) {
  if (!s) return '';
  const m = String(s).match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`;
  return String(s);
}

// ── ส่งออก CSV (เปิดใน Excel, รองรับไทยด้วย UTF-8 BOM) ──
function exportReportCSV() {
  if (!LV.report.length) { showToast('ไม่มีข้อมูลให้ส่งออก'); return; }
  const head = ['เลขที่','รหัส','ชื่อ','ประเภท','เริ่ม','ถึง','เวลา','รูปแบบ','ชั่วโมง','สถานะ','เหตุผล',
                'อนุมัติหัวหน้า','เวลา','อนุมัติผู้จัดการ','เวลา','อนุมัติบุคคล','เวลา','ปฏิเสธ/ยกเลิกโดย','วันที่ยื่น'];
  const esc = (v) => {
    const s = String(v == null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g,'""') + '"' : s;
  };
  const lines = [head.join(',')];
  LV.report.forEach(r => {
    const timeRange = (r.mode === 'HOURLY' && r.timeFrom) ? `${r.timeFrom}-${r.timeTo}` : '';
    lines.push([
      r.requestId, r.empId, r.empName, lvTypeName(r.leaveType),
      lvFmtCycle(r.dateFrom), lvFmtCycle(r.dateTo), timeRange,
      LV_MODE[r.mode] || r.mode, r.hours,
      (LV_STATUS[r.status] || {text:r.status}).text, r.reason,
      r.l1By, r.l1At, r.l2By, r.l2At, r.hrBy, r.hrAt, r.rejectBy, r.createdAt,
    ].map(esc).join(','));
  });
  const csv = '\uFEFF' + lines.join('\r\n');   // BOM ให้ Excel อ่านไทยถูก
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'leave-report-' + new Date().toISOString().slice(0,10) + '.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ── HR ยกเลิกใบลา (void) ──
function openVoidDialog(reqId) {
  LV.currentVoid = reqId;
  document.getElementById('lvr-void-reason').value = '';
  document.getElementById('lvr-void-overlay').style.display = 'flex';
}
function closeVoidDialog() {
  LV.currentVoid = null;
  document.getElementById('lvr-void-overlay').style.display = 'none';
}
function confirmVoid() {
  const reason = document.getElementById('lvr-void-reason').value.trim();
  if (!reason) { showToast('กรุณาระบุเหตุผลที่ยกเลิก'); return; }
  if (!LV.currentVoid) return;
  const voided = LV.currentVoid;   // เก็บไว้ก่อน เพราะ closeVoidDialog จะล้างค่า
  const done = btnBusy(document.getElementById('lvr-void-confirm'), 'กำลังยกเลิก...');
  if (!done) return;
  gasRun('leaveVoidByHR', { hrToken: S.hrToken, requestId: LV.currentVoid, voidReason: reason })
    .withSuccessHandler(r => {
      done();
      closeVoidDialog();
      if (!r || !r.success) { showToast((r && r.message) || 'ยกเลิกไม่สำเร็จ'); return; }
      showToast('ยกเลิกใบลาเรียบร้อย', true);
      // แก้สถานะในรายการที่ถืออยู่แล้ววาดใหม่ แทนการค้นหาใหม่ทั้งชุด
      // เหตุผลเดียวกับหน้าอนุมัติ: เขียนลงชีต แต่สำเร็จอ่านจากสำเนาที่ตามหลัง 5 นาที
      // ถ้าค้นใหม่ทันที จะเห็นสถานะเดิม แล้ว HR จะกดยกเลิกซ้ำ
      lvMarkVoided(voided);
    })
    .withFailureHandler(e => { done(); closeVoidDialog(); showToast('เกิดข้อผิดพลาด'); });
}

// ═══════════════ ผูก event (เรียกตอนโหลดเสร็จ) ═══════════════
function initLeaveBindings() {
  const on = (id, evt, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(evt, fn); };

  // เมนู
  on('tab-leave', 'click', () => go('leave-form'));
  on('tab-leave-appr', 'click', () => go('leave-approve'));
  on('hr-menu-leave-approve', 'click', () => go('leave-approve'));
  on('menu-leave-request', 'click', () => go('leave-form'));
  on('menu-leave-history', 'click', () => go('leave-history'));

  // หน้าขอลา
  on('lv-type', 'change', lvOnTypeChange);
  on('lv-mode', 'change', function () {
    lvOnModeChange();
    // ⚠️ เพิ่งเปลี่ยนมาเป็นรายชั่วโมงทั้งที่เลือกวันไว้แล้ว ต้องถามกะด้วย
    lvRefreshGridForDate();
  });
  on('lv-date-from', 'change', function () {
    lvUpdatePreview();
    // ⚠️ เลือกวันเสร็จแล้วค่อยถามกะของวันนั้น (ED เลือกวิธีนี้ 23 พ.ย. 2569)
    lvRefreshGridForDate();
  });
  on('lv-date-to', 'change', lvUpdatePreview);
  on('lv-time-from', 'change', lvUpdatePreview);
  on('lv-time-to', 'change', lvUpdatePreview);
  on('lv-file-input', 'change', lvOnFilePick);
  on('lv-submit', 'click', submitLeave);
  on('lv-to-history', 'click', () => go('leave-history'));

  // หน้าประวัติ
  on('lv-to-form', 'click', () => go('leave-form'));

  // dialog ปฏิเสธ
  on('lv-reject-cancel', 'click', closeRejectDialog);
  on('lv-reject-confirm', 'click', confirmReject);

  // หน้ารายงาน
  on('lvr-run', 'click', runLeaveReport);
  // ⚠️ เลือกชื่อแล้วต้องวาดหมายเหตุใหม่ทันที ("คนเดียวชนะ" / ไม่ตรงตัวกรอง)
  //    และปุ่มค้นหาต้องกลับมากดได้ ถ้าก่อนหน้านี้ถูกปิดเพราะตัวกรองไม่เหลือใคร
  //    🚫 ถ้าไม่ผูกตัวนี้ ผู้ใช้จะเลือกชื่อแล้วปุ่มยังปิดอยู่ ซึ่งดูเหมือนระบบค้าง
  on('lvr-f-emp', 'change', lvFilChanged);
  // ⚠️ ต้องผูก ไม่งั้นติ๊กเช็กบ็อกซ์แล้วโหมดไม่เปลี่ยน
  on('lvr-summary', 'change', lvโหมดเปลี่ยน);
  on('lvr-void-cancel', 'click', closeVoidDialog);
  on('lvr-void-confirm', 'click', confirmVoid);
  on('lv-to-report', 'click', () => go('leave-report'));
  on('lvr-back', 'click', () => go(S.role === 'HR' ? 'hr-dash' : 'home'));
  on('hr-menu-leave-report', 'click', () => go('leave-report'));
  on('tab-leave-report', 'click', () => go('leave-report'));

  // back buttons
  on('lv-form-back', 'click', () => go(S.role === 'HR' ? 'hr-dash' : 'home'));
  on('lv-history-back', 'click', () => go(S.role === 'HR' ? 'hr-dash' : 'home'));
  on('lv-approve-back', 'click', () => go(S.role === 'HR' ? 'hr-dash' : 'home'));
  on('lv-approve-refresh', 'click', () => { if (typeof loadLeaveApprovals === 'function') loadLeaveApprovals(); });
}