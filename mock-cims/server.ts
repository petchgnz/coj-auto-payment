import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MockReportItem {
  seq: number
  caseType: string
  blackCaseNo: string
  receiptNo: string
  itemType: string
  receivedAmount: number
  payAmount: number
}

export interface MockPayeeRecord {
  id: number
  paybackRunning: number
  payeeName: string
  receiptName: string
  paymentMethod: string
  bankAccount: string
  bankCode: string
  bankBranch: string
  paymentDate: string
  amount: number
}

export interface MockPaymentRecord {
  paybackRunning: number
  moneyType: string
  refPrefix: string
  refNo: string
  refYear: string
  transactionDate: string
  reportRefNo: string
  reportRefYear: string
  totalAmount: number
  itemCount: number
  payees: MockPayeeRecord[]
}

export interface MockCimsState {
  nextRefByPrefix: Record<string, number>
  nextPaybackRunning: number
  payments: MockPaymentRecord[]
}

export interface MockCimsServerOptions {
  /** Port to listen on (`0` picks an ephemeral port). Default: `4567`. */
  port?: number
  /** Hostname to bind. Default: `127.0.0.1`. */
  host?: string
  /** Starting running number for prefix `ค`. Default: `485`. */
  initialRefNo?: number
  /** Simulated async loading delay in ms. Default: `150`. */
  loadingDelayMs?: number
}

export interface MockCimsServerInstance {
  server: Server
  host: string
  port: number
  baseUrl: string
  paymentPageUrl: string
  close(): Promise<void>
  reset(initialRefNo?: number): void
  getState(): MockCimsState
}

// ---------------------------------------------------------------------------
// State helpers
// ---------------------------------------------------------------------------

function createInitialState(initialRefNo: number): MockCimsState {
  return {
    nextRefByPrefix: {
      ค: initialRefNo,
      ก: 100,
      ธ: 1
    },
    nextPaybackRunning: 123826,
    payments: []
  }
}

function buildMockReportItems(reportRefNo: string): MockReportItem[] {
  if (reportRefNo === '99999') return []
  if (reportRefNo === '16656') {
    return Array.from({ length: 21 }, (_, idx) => ({
      seq: idx + 1,
      caseType: idx === 13 || idx === 20 ? 'อาญา' : 'แพ่ง',
      blackCaseNo: `ผบE${7100 + idx}/2569`,
      receiptNo: `D2570ผ/${900 + idx}`,
      itemType: 'ค่าส่งคำคู่ความ',
      receivedAmount: 700,
      payAmount: 700
    }))
  }
  return [
    {
      seq: 1,
      caseType: 'แพ่ง',
      blackCaseNo: `ผบE${reportRefNo}-1/2569`,
      receiptNo: `D2570ผ/${reportRefNo}-1`,
      itemType: 'ค่าส่งคำคู่ความ',
      receivedAmount: 700,
      payAmount: 700
    },
    {
      seq: 2,
      caseType: 'แพ่ง',
      blackCaseNo: `ผบE${reportRefNo}-2/2569`,
      receiptNo: `D2570ผ/${reportRefNo}-2`,
      itemType: 'ค่าส่งคำคู่ความ',
      receivedAmount: 700,
      payAmount: 700
    },
    {
      seq: 3,
      caseType: 'อาญา',
      blackCaseNo: `อ${reportRefNo}-3/2569`,
      receiptNo: `97137/${reportRefNo}-3`,
      itemType: 'ค่าส่งคำคู่ความ',
      receivedAmount: 700,
      payAmount: 700
    }
  ]
}

function getTodayThaiDate(): string {
  const now = new Date()
  const dd = String(now.getDate()).padStart(2, '0')
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const yyyy = String(now.getFullYear() + 543)
  return `${dd}/${mm}/${yyyy}`
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf-8')
  if (!raw.trim()) return {} as T
  return JSON.parse(raw) as T
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  res.end(body)
}

function sendHtml(res: ServerResponse, html: string): void {
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  res.end(html)
}

// ---------------------------------------------------------------------------
// HTML templates (matching config/selectors.default.json)
// ---------------------------------------------------------------------------

const COMMON_STYLES = `
  * { box-sizing: border-box; font-family: Tahoma, 'Leelawadee UI', sans-serif; font-size: 13px; }
  body { margin: 0; background: #e8eef5; color: #1b2838; }
  .topbar { background: #2c679b; color: #fff; padding: 8px 14px; font-weight: bold; display: flex; justify-content: space-between; }
  .panel { margin: 10px; background: #d9e6f2; border: 1px solid #9ab4ce; border-radius: 4px; padding: 10px 14px; }
  .panel-title { font-weight: bold; color: #163b5c; margin-bottom: 8px; border-bottom: 1px solid #b5c9dc; padding-bottom: 4px; }
  .form-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 8px; }
  label { font-weight: bold; color: #1d3557; }
  input, select { padding: 3px 6px; border: 1px solid #7f9db9; border-radius: 2px; background: #fff; }
  input[readonly] { background: #eceff1; }
  .btn { padding: 4px 12px; border: 1px solid rgba(0,0,0,0.2); border-radius: 3px; cursor: pointer; color: #fff; font-weight: bold; }
  .btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .btn-blue { background: #1e73be; }
  .btn-green { background: #4caf50; }
  .btn-red { background: #c62828; }
  .btn-gray { background: #607d8b; }
  table { width: 100%; border-collapse: collapse; background: #fff; margin-top: 6px; }
  th { background: #9dbbd8; color: #112233; padding: 5px 6px; border: 1px solid #7f9db9; text-align: left; }
  td { padding: 4px 6px; border: 1px solid #c5d4e2; }
  .text-right { text-align: right; }
  .text-center { text-align: center; }
  .hint-red { color: #c62828; font-size: 12px; }
  #loading_data { display: none; padding: 6px 10px; margin: 6px 0; background: #fff8e1; border: 1px solid #ffe082; color: #795548; font-weight: bold; }
  #server_modal { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.45); align-items: center; justify-content: center; z-index: 999; }
  #server_modal.open { display: flex; }
  .modal-card { background: #fff; min-width: 320px; max-width: 460px; border-radius: 8px; padding: 18px 20px; box-shadow: 0 8px 24px rgba(0,0,0,0.25); }
  .modal-title { font-weight: bold; margin-bottom: 8px; color: #333; }
  .modal-actions { display: flex; justify-content: flex-end; margin-top: 16px; }
  #server_modal_ok { background: #7b1fa2; color: #fff; border: none; border-radius: 16px; padding: 6px 18px; cursor: pointer; font-weight: bold; }
`

function renderPaymentPageHtml(loadingDelayMs: number): string {
  const defaultDate = getTodayThaiDate()
  return `<!doctype html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>รายการสั่งจ่ายเงิน [ffn0620] [Mock CIMS]</title>
  <style>${COMMON_STYLES}</style>
</head>
<body>
  <div class="topbar">
    <span>CIMS Mock — รายการสั่งจ่ายเงิน (ffn0620)</span>
    <span>ผู้ใช้ระบบ : เจ้าหน้าที่ทดสอบ (Mock)</span>
  </div>

  <div class="panel">
    <div class="panel-title">รายการสั่งจ่ายเงิน (ffn0620)</div>
    <div class="form-row">
      <label for="money_type">ประเภทเงิน</label>
      <select id="money_type">
        <option value="ค่าธรรมเนียม" selected>ค่าธรรมเนียม</option>
        <option value="เงินกลาง">เงินกลาง</option>
      </select>
    </div>

    <div class="form-row">
      <label for="ref_prefix">เลขที่อ้างอิง</label>
      <select id="ref_prefix">
        <option value="ธ" selected>ธ</option>
        <option value="ก">ก</option>
        <option value="ค">ค</option>
      </select>
      <input id="ref_no" type="text" style="width: 90px;" />
      <span>/</span>
      <input id="ref_year" type="text" value="2570" style="width: 65px;" />

      <label for="trans_date" style="margin-left: 16px;">*วันที่ทำรายการ</label>
      <input id="trans_date" type="text" value="${defaultDate}" style="width: 110px;" />
    </div>
  </div>

  <div class="panel">
    <div class="panel-title">ดึงข้อมูลตามเงื่อนไขใบรายงาน</div>
    <div class="form-row">
      <label for="report_ref_no">เลขที่อ้างอิง</label>
      <input id="report_ref_no" type="text" style="width: 110px;" />
      <span>/</span>
      <input id="report_ref_year" type="text" value="2569" style="width: 65px;" />
      <button id="btn_report_search" type="button" class="btn btn-blue">ค้นหา</button>
    </div>

    <div id="loading_data">Loading data....</div>

    <table id="payment_items">
      <thead>
        <tr>
          <th style="width: 40px;">ที่</th>
          <th style="width: 40px;">เลือก</th>
          <th>ความ</th>
          <th>หมายเลขคดีดำ</th>
          <th>เลขที่ใบเสร็จ</th>
          <th>ประเภทเงิน</th>
          <th class="text-right">จำนวนเงินรับ</th>
          <th class="text-right">จำนวนจ่าย</th>
        </tr>
      </thead>
      <tbody>
        <tr class="empty-row"><td colspan="8" class="text-center">ยังไม่มีข้อมูล</td></tr>
      </tbody>
    </table>

    <div class="form-row" style="justify-content: flex-end; margin-top: 8px;">
      <span>จำนวน <strong id="item_count">0</strong> รายการ</span>
      <span>รวมทั้งสิ้น <strong id="total_amount">0.00</strong> บาท</span>
    </div>

    <div class="form-row" style="justify-content: center; margin-top: 10px;">
      <button id="btn_save" type="button" class="btn btn-green">จัดเก็บ</button>
      <button id="btn_cancel" type="button" class="btn btn-gray">ยกเลิก</button>
      <button id="btn_add" type="button" class="btn btn-blue">เพิ่ม</button>
    </div>
  </div>

  <div class="panel">
    <div class="form-row">
      <button id="btn_payee" type="button" class="btn btn-blue" disabled>ผู้รับเงิน</button>
      <span id="saved_meta" style="color: #163b5c;"></span>
    </div>
    <table id="payee_items">
      <thead>
        <tr>
          <th>จ่ายเงินให้แก่</th>
          <th>*วันที่จ่าย/โอน/รับเช็ค</th>
          <th>ประเภทการจ่ายเงิน</th>
          <th class="text-right">จำนวนเงิน</th>
        </tr>
      </thead>
      <tbody>
        <tr class="empty-row"><td colspan="4" class="text-center">ยังไม่มีข้อมูล</td></tr>
      </tbody>
    </table>
  </div>

  <div id="server_modal" role="dialog" aria-modal="true">
    <div class="modal-card">
      <div class="modal-title">ข้อความจาก server ระบบแจ้งว่า:</div>
      <div id="server_modal_message"></div>
      <div class="modal-actions">
        <button id="server_modal_ok" type="button">ตกลง</button>
      </div>
    </div>
  </div>

  <script>
    const LOADING_DELAY_MS = ${loadingDelayMs};
    const DEFAULT_DATE = ${JSON.stringify(defaultDate)};
    let currentItems = [];
    let currentTotalAmount = 0;
    let currentPaybackRunning = null;
    let pendingModalAction = null;

    const el = (id) => document.getElementById(id);

    function showLoading(show) {
      el('loading_data').style.display = show ? 'block' : 'none';
    }

    function openModal(message, onOk) {
      el('server_modal_message').textContent = message;
      pendingModalAction = onOk || null;
      el('server_modal').classList.add('open');
    }

    el('server_modal_ok').addEventListener('click', () => {
      el('server_modal').classList.remove('open');
      const action = pendingModalAction;
      pendingModalAction = null;
      if (action) action();
    });

    el('money_type').addEventListener('change', () => {
      const val = el('money_type').value;
      el('ref_prefix').value = val === 'เงินกลาง' ? 'ก' : 'ธ';
      el('ref_no').value = '';
    });

    async function fetchNextRef() {
      const prefix = el('ref_prefix').value;
      const res = await fetch('/api/next-ref?prefix=' + encodeURIComponent(prefix));
      const data = await res.json();
      el('ref_no').value = String(data.nextRefNo);
    }

    el('ref_prefix').addEventListener('keydown', (e) => {
      if (e.key === 'Tab' || e.key === 'Enter') {
        fetchNextRef();
      }
    });

    el('ref_prefix').addEventListener('blur', () => {
      if (!el('ref_no').value) {
        fetchNextRef();
      }
    });

    function renderItems(items) {
      currentItems = items;
      const tbody = el('payment_items').querySelector('tbody');
      if (!items.length) {
        currentTotalAmount = 0;
        tbody.innerHTML = '<tr class="empty-row"><td colspan="8" class="text-center">ไม่พบข้อมูลใบรายงาน</td></tr>';
        el('item_count').textContent = '0';
        el('total_amount').textContent = '0.00';
        return;
      }
      currentTotalAmount = items.reduce((sum, item) => sum + item.payAmount, 0);
      tbody.innerHTML = items.map((item) =>
        '<tr class="item-row">' +
          '<td>' + item.seq + '</td>' +
          '<td class="text-center"><input type="checkbox" checked /></td>' +
          '<td>' + item.caseType + '</td>' +
          '<td>' + item.blackCaseNo + '</td>' +
          '<td>' + item.receiptNo + '</td>' +
          '<td>' + item.itemType + '</td>' +
          '<td class="text-right">' + item.receivedAmount.toFixed(2) + '</td>' +
          '<td class="text-right">' + item.payAmount.toFixed(2) + '</td>' +
        '</tr>'
      ).join('');
      el('item_count').textContent = String(items.length);
      el('total_amount').textContent = currentTotalAmount.toFixed(2);
    }

    el('btn_report_search').addEventListener('click', async () => {
      const refNo = el('report_ref_no').value.trim();
      if (!refNo) {
        openModal('กรุณาระบุเลขที่อ้างอิงใบรายงาน');
        return;
      }
      showLoading(true);
      await new Promise((r) => setTimeout(r, LOADING_DELAY_MS));
      const res = await fetch('/api/reports/' + encodeURIComponent(refNo));
      const data = await res.json();
      showLoading(false);
      if (!res.ok) {
        renderItems([]);
        openModal(data.error || 'เกิดข้อผิดพลาดในการดึงข้อมูล');
        return;
      }
      renderItems(data.items || []);
    });

    el('btn_save').addEventListener('click', async () => {
      if (!currentItems.length) {
        openModal('ไม่พบรายการสำหรับจัดเก็บ');
        return;
      }
      const payload = {
        moneyType: el('money_type').value,
        refPrefix: el('ref_prefix').value,
        refNo: el('ref_no').value.trim(),
        refYear: el('ref_year').value.trim(),
        transactionDate: el('trans_date').value.trim(),
        reportRefNo: el('report_ref_no').value.trim(),
        reportRefYear: el('report_ref_year').value.trim(),
        totalAmount: currentTotalAmount,
        itemCount: currentItems.length
      };
      const res = await fetch('/api/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        openModal(data.error || 'ไม่สามารถบันทึกข้อมูลได้');
        return;
      }
      currentPaybackRunning = data.payment.paybackRunning;
      openModal('บันทึกข้อมูลแล้ว', async () => {
        showLoading(true);
        await new Promise((r) => setTimeout(r, LOADING_DELAY_MS));
        showLoading(false);
        el('btn_payee').disabled = false;
        el('saved_meta').textContent = 'บันทึกแล้ว (payback_running=' + currentPaybackRunning + ')';
        history.replaceState(null, '', '/cims/ffn0620.php?payback_running=' + currentPaybackRunning);
        await window.refreshPayees(currentPaybackRunning);
      });
    });

    el('btn_payee').addEventListener('click', () => {
      if (!currentPaybackRunning) return;
      const url = '/cims/ffn0421.php?payback_running=' + encodeURIComponent(currentPaybackRunning) +
        '&rcv_amt=' + encodeURIComponent(currentTotalAmount.toFixed(2));
      window.open(url, 'ffn0421', 'width=980,height=640');
    });

    window.refreshPayees = async function(paybackRunning) {
      const id = paybackRunning || currentPaybackRunning;
      if (!id) return;
      const res = await fetch('/api/payments/' + encodeURIComponent(id));
      if (!res.ok) return;
      const data = await res.json();
      const payees = (data.payment && data.payment.payees) || [];
      const tbody = el('payee_items').querySelector('tbody');
      if (!payees.length) {
        tbody.innerHTML = '<tr class="empty-row"><td colspan="4" class="text-center">ยังไม่มีข้อมูล</td></tr>';
        return;
      }
      tbody.innerHTML = payees.map((p) =>
        '<tr class="payee-row">' +
          '<td>' + p.payeeName + '</td>' +
          '<td>' + p.paymentDate + '</td>' +
          '<td>' + p.paymentMethod + '</td>' +
          '<td class="text-right">' + Number(p.amount).toFixed(2) + '</td>' +
        '</tr>'
      ).join('');
    };

    el('btn_add').addEventListener('click', () => {
      currentItems = [];
      currentTotalAmount = 0;
      currentPaybackRunning = null;
      el('money_type').value = 'ค่าธรรมเนียม';
      el('ref_prefix').value = 'ธ';
      el('ref_no').value = '';
      el('trans_date').value = DEFAULT_DATE;
      el('report_ref_no').value = '';
      el('btn_payee').disabled = true;
      el('saved_meta').textContent = '';
      el('payment_items').querySelector('tbody').innerHTML =
        '<tr class="empty-row"><td colspan="8" class="text-center">ยังไม่มีข้อมูล</td></tr>';
      el('payee_items').querySelector('tbody').innerHTML =
        '<tr class="empty-row"><td colspan="4" class="text-center">ยังไม่มีข้อมูล</td></tr>';
      el('item_count').textContent = '0';
      el('total_amount').textContent = '0.00';
      history.replaceState(null, '', '/cims/ffn0620.php');
    });
  </script>
</body>
</html>`
}

function renderPayeePageHtml(paybackRunning: string, rcvAmt: string): string {
  return `<!doctype html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>ข้อมูลผู้รับเงิน (ffn0421) [Mock CIMS]</title>
  <style>${COMMON_STYLES}</style>
</head>
<body>
  <div class="topbar">
    <span>CIMS Mock — ข้อมูลผู้รับเงิน (ffn0421)</span>
    <span>payback_running: ${paybackRunning}</span>
  </div>

  <div class="panel">
    <div class="panel-title">ข้อมูลผู้รับเงิน</div>

    <div class="form-row">
      <label for="payee_name">ชื่อ/ชื่อสกุล</label>
      <input id="payee_name" type="text" style="width: 280px;" />
    </div>

    <div class="form-row">
      <label for="chk_receipt_name">ชื่อผู้รับเงิน</label>
      <input id="chk_receipt_name" type="checkbox" />
      <input id="receipt_name" type="text" style="width: 260px;" />
      <span class="hint-red">(จะแสดงชื่อผู้รับเงินใน ใบสั่งคืนเงินด้วย)</span>
    </div>

    <div class="form-row">
      <label for="pay_method">ประเภทการจ่ายเงิน</label>
      <select id="pay_method">
        <option value="เงินสด" selected>เงินสด</option>
        <option value="เช็ค">เช็ค</option>
        <option value="โอนเงินเข้าบัญชี">โอนเงินเข้าบัญชี</option>
      </select>
    </div>

    <div id="bank_fields" style="display: none;">
      <div class="form-row">
        <label for="bank_account">เลขที่บัญชีธนาคาร</label>
        <input id="bank_account" type="text" style="width: 150px;" />
        <label for="bank_code">ธนาคาร</label>
        <input id="bank_code" type="text" style="width: 60px;" />
        <label for="bank_branch">สาขา</label>
        <input id="bank_branch" type="text" style="width: 150px;" />
      </div>
    </div>

    <div class="form-row">
      <label for="rcv_amt">จำนวนเงิน</label>
      <input id="rcv_amt" type="text" value="${rcvAmt}" style="width: 110px;" />
      <span>บาท</span>
    </div>

    <div class="form-row">
      <label for="pay_date">*วันที่จ่าย/โอน/รับเช็ค</label>
      <input id="pay_date" type="text" style="width: 110px;" />
    </div>

    <div class="form-row" style="justify-content: center; margin-top: 12px;">
      <button id="btn_save" type="button" class="btn btn-green">จัดเก็บ</button>
      <button id="btn_close" type="button" class="btn btn-red">ปิด</button>
    </div>
  </div>

  <div class="panel">
    <div id="loading_data">Loading data....</div>
    <table id="receipt_items">
      <thead>
        <tr>
          <th>จ่ายเงินให้แก่</th>
          <th>ชื่อผู้รับเงิน</th>
          <th class="text-right">จำนวนเงิน</th>
          <th>*วันที่จ่าย/โอน/รับเช็ค</th>
          <th>ประเภทการจ่ายเงิน</th>
        </tr>
      </thead>
      <tbody>
        <tr class="empty-row"><td colspan="5" class="text-center">***** ยังไม่มีข้อมูล *****</td></tr>
      </tbody>
    </table>
  </div>

  <div id="server_modal" role="dialog" aria-modal="true">
    <div class="modal-card">
      <div class="modal-title">ข้อความจาก server ระบบแจ้งว่า:</div>
      <div id="server_modal_message"></div>
      <div class="modal-actions">
        <button id="server_modal_ok" type="button">ตกลง</button>
      </div>
    </div>
  </div>

  <script>
    const PAYBACK_RUNNING = ${JSON.stringify(paybackRunning)};
    let pendingModalAction = null;
    const el = (id) => document.getElementById(id);

    function openModal(message, onOk) {
      el('server_modal_message').textContent = message;
      pendingModalAction = onOk || null;
      el('server_modal').classList.add('open');
    }

    el('server_modal_ok').addEventListener('click', () => {
      el('server_modal').classList.remove('open');
      const action = pendingModalAction;
      pendingModalAction = null;
      if (action) action();
    });

    el('chk_receipt_name').addEventListener('change', () => {
      if (el('chk_receipt_name').checked) {
        el('receipt_name').value = el('payee_name').value;
      }
    });

    el('payee_name').addEventListener('input', () => {
      if (el('chk_receipt_name').checked) {
        el('receipt_name').value = el('payee_name').value;
      }
    });

    el('pay_method').addEventListener('change', () => {
      const showBank = el('pay_method').value === 'โอนเงินเข้าบัญชี';
      el('bank_fields').style.display = showBank ? 'block' : 'none';
    });

    function renderReceiptRows(payees) {
      const tbody = el('receipt_items').querySelector('tbody');
      if (!payees.length) {
        tbody.innerHTML = '<tr class="empty-row"><td colspan="5" class="text-center">***** ยังไม่มีข้อมูล *****</td></tr>';
        return;
      }
      tbody.innerHTML = payees.map((p) =>
        '<tr class="receipt-row">' +
          '<td>' + p.payeeName + '</td>' +
          '<td>' + p.receiptName + '</td>' +
          '<td class="text-right">' + Number(p.amount).toFixed(2) + '</td>' +
          '<td>' + p.paymentDate + '</td>' +
          '<td>' + p.paymentMethod + '</td>' +
        '</tr>'
      ).join('');
    }

    el('btn_save').addEventListener('click', async () => {
      const payload = {
        payeeName: el('payee_name').value.trim(),
        receiptName: el('receipt_name').value.trim(),
        paymentMethod: el('pay_method').value,
        bankAccount: el('bank_account').value.trim(),
        bankCode: el('bank_code').value.trim(),
        bankBranch: el('bank_branch').value.trim(),
        paymentDate: el('pay_date').value.trim(),
        amount: Number(el('rcv_amt').value) || 0
      };
      const res = await fetch('/api/payments/' + encodeURIComponent(PAYBACK_RUNNING) + '/payees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        openModal(data.error || 'ไม่สามารถบันทึกข้อมูลผู้รับเงินได้');
        return;
      }
      openModal('บันทึกข้อมูลแล้ว', () => {
        renderReceiptRows(data.payees || []);
        el('payee_name').value = '';
        el('chk_receipt_name').checked = false;
        el('receipt_name').value = '';
        el('pay_method').value = 'เงินสด';
        el('bank_fields').style.display = 'none';
        el('bank_account').value = '';
        el('bank_code').value = '';
        el('bank_branch').value = '';
        el('pay_date').value = '';
      });
    });

    el('btn_close').addEventListener('click', async () => {
      if (window.opener && typeof window.opener.refreshPayees === 'function') {
        await window.opener.refreshPayees(PAYBACK_RUNNING);
      }
      window.close();
    });
  </script>
</body>
</html>`
}

// ---------------------------------------------------------------------------
// Server factory
// ---------------------------------------------------------------------------

export async function startMockCimsServer(
  options: MockCimsServerOptions = {}
): Promise<MockCimsServerInstance> {
  const host = options.host ?? '127.0.0.1'
  const requestedPort = options.port ?? 4567
  const defaultInitialRef = options.initialRefNo ?? 485
  const loadingDelayMs = options.loadingDelayMs ?? 150

  let state = createInitialState(defaultInitialRef)

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${host}`)
      const { pathname } = url
      const method = req.method ?? 'GET'

      // -- HTML Pages -------------------------------------------------------
      if (method === 'GET' && (pathname === '/' || pathname === '/cims/ffn0620.php')) {
        sendHtml(res, renderPaymentPageHtml(loadingDelayMs))
        return
      }

      if (method === 'GET' && pathname === '/cims/ffn0421.php') {
        const paybackRunning = url.searchParams.get('payback_running') ?? ''
        const rcvAmt = url.searchParams.get('rcv_amt') ?? '0.00'
        sendHtml(res, renderPayeePageHtml(paybackRunning, rcvAmt))
        return
      }

      // -- API: next running reference number -------------------------------
      if (method === 'GET' && pathname === '/api/next-ref') {
        const prefix = url.searchParams.get('prefix') ?? 'ค'
        const nextRefNo = state.nextRefByPrefix[prefix] ?? 1
        sendJson(res, 200, { prefix, nextRefNo })
        return
      }

      // -- API: report lookup -----------------------------------------------
      if (method === 'GET' && pathname.startsWith('/api/reports/')) {
        const reportRefNo = decodeURIComponent(pathname.slice('/api/reports/'.length))
        if (reportRefNo === '88888') {
          sendJson(res, 500, { error: 'ระบบจำลองเกิดข้อผิดพลาดจากเซิร์ฟเวอร์ (88888)' })
          return
        }
        const items = buildMockReportItems(reportRefNo)
        sendJson(res, 200, { reportRefNo, items })
        return
      }

      // -- API: save payment (ffn0620) --------------------------------------
      if (method === 'POST' && pathname === '/api/payments') {
        const body = await readJsonBody<Partial<MockPaymentRecord>>(req)
        if (!body.transactionDate || !body.reportRefNo || !body.refNo) {
          sendJson(res, 400, { error: 'กรุณากรอกข้อมูลเลขที่อ้างอิง วันที่ทำรายการ และใบรายงานให้ครบถ้วน' })
          return
        }

        const prefix = body.refPrefix ?? 'ค'
        const paybackRunning = state.nextPaybackRunning++
        const record: MockPaymentRecord = {
          paybackRunning,
          moneyType: body.moneyType ?? 'เงินกลาง',
          refPrefix: prefix,
          refNo: String(body.refNo),
          refYear: body.refYear ?? '2570',
          transactionDate: body.transactionDate,
          reportRefNo: body.reportRefNo,
          reportRefYear: body.reportRefYear ?? '2569',
          totalAmount: Number(body.totalAmount ?? 0),
          itemCount: Number(body.itemCount ?? 0),
          payees: []
        }
        state.payments.push(record)

        const parsedRef = Number.parseInt(record.refNo, 10)
        if (Number.isFinite(parsedRef)) {
          state.nextRefByPrefix[prefix] = Math.max(
            (state.nextRefByPrefix[prefix] ?? 0) + 1,
            parsedRef + 1
          )
        } else {
          state.nextRefByPrefix[prefix] = (state.nextRefByPrefix[prefix] ?? 1) + 1
        }

        sendJson(res, 201, { message: 'บันทึกข้อมูลแล้ว', payment: record })
        return
      }

      // -- API: get single payment ------------------------------------------
      const paymentMatch = pathname.match(/^\/api\/payments\/(\d+)$/)
      if (method === 'GET' && paymentMatch) {
        const id = Number(paymentMatch[1])
        const payment = state.payments.find((p) => p.paybackRunning === id)
        if (!payment) {
          sendJson(res, 404, { error: `ไม่พบรายการ payback_running=${id}` })
          return
        }
        sendJson(res, 200, { payment })
        return
      }

      // -- API: save payee (ffn0421) ----------------------------------------
      const payeeMatch = pathname.match(/^\/api\/payments\/(\d+)\/payees$/)
      if (method === 'POST' && payeeMatch) {
        const id = Number(payeeMatch[1])
        const payment = state.payments.find((p) => p.paybackRunning === id)
        if (!payment) {
          sendJson(res, 404, { error: `ไม่พบรายการ payback_running=${id}` })
          return
        }
        const body = await readJsonBody<Partial<MockPayeeRecord>>(req)
        if (!body.payeeName || !body.paymentDate) {
          sendJson(res, 400, { error: 'กรุณากรอกชื่อผู้รับเงินและวันที่จ่าย/โอน/รับเช็ค' })
          return
        }
        if (body.paymentMethod === 'โอนเงินเข้าบัญชี' && (!body.bankAccount || !body.bankCode)) {
          sendJson(res, 400, { error: 'กรุณากรอกเลขที่บัญชีธนาคารและรหัสธนาคาร' })
          return
        }
        const payee: MockPayeeRecord = {
          id: payment.payees.length + 1,
          paybackRunning: id,
          payeeName: body.payeeName,
          receiptName: body.receiptName ?? '',
          paymentMethod: body.paymentMethod ?? 'เงินสด',
          bankAccount: body.bankAccount ?? '',
          bankCode: body.bankCode ?? '',
          bankBranch: body.bankBranch ?? '',
          paymentDate: body.paymentDate,
          amount: Number(body.amount ?? payment.totalAmount)
        }
        payment.payees.push(payee)
        sendJson(res, 201, { message: 'บันทึกข้อมูลแล้ว', payee, payees: payment.payees })
        return
      }

      // -- API: inspect / reset state (for tests) ---------------------------
      if (method === 'GET' && pathname === '/api/state') {
        sendJson(res, 200, state)
        return
      }

      if (method === 'POST' && pathname === '/api/reset') {
        const body = await readJsonBody<{ initialRefNo?: number }>(req)
        state = createInitialState(body.initialRefNo ?? defaultInitialRef)
        sendJson(res, 200, { ok: true, state })
        return
      }

      sendJson(res, 404, { error: `Not found: ${method} ${pathname}` })
    } catch (error) {
      sendJson(res, 500, {
        error: error instanceof Error ? error.message : 'Internal server error'
      })
    }
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(requestedPort, host, () => resolve())
  })

  const actualPort = (server.address() as AddressInfo).port
  const baseUrl = `http://${host}:${actualPort}`

  return {
    server,
    host,
    port: actualPort,
    baseUrl,
    paymentPageUrl: `${baseUrl}/cims/ffn0620.php`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
      }),
    reset: (initialRefNo?: number) => {
      state = createInitialState(initialRefNo ?? defaultInitialRef)
    },
    getState: () => structuredClone(state)
  }
}
