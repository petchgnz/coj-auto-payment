import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MockReportItem {
  seq: number
  caseType: string
  blackCaseNo: string
  redCaseNo: string
  receiptNo: string
  itemType: string
  receivedAmount: number
  payAmount: number
}

export interface MockPayeeRecord {
  id: number
  paybackRunning: number
  payTo: string
  payeeName: string
  receiptName: string
  rcvCard: string
  cardNo: string
  cardDate: string
  expireDate: string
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
  ordererId1: string
  payerId: string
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
  /** Main menu page that opens ffn0620 in a popup window (like real CIMS). */
  menuPageUrl: string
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
      ธ: 1,
      ป: 1,
      ท: 1,
      กอ: 1
    },
    nextPaybackRunning: 123922,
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
      redCaseNo: idx < 4 ? `ผบE${405 + idx}/2569` : '',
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
      redCaseNo: '',
      receiptNo: `D2570ผ/${reportRefNo}-1`,
      itemType: 'ค่าส่งคำคู่ความ',
      receivedAmount: 700,
      payAmount: 700
    },
    {
      seq: 2,
      caseType: 'แพ่ง',
      blackCaseNo: `ผบE${reportRefNo}-2/2569`,
      redCaseNo: '',
      receiptNo: `D2570ผ/${reportRefNo}-2`,
      itemType: 'ค่าส่งคำคู่ความ',
      receivedAmount: 700,
      payAmount: 700
    },
    {
      seq: 3,
      caseType: 'อาญา',
      blackCaseNo: `อ${reportRefNo}-3/2569`,
      redCaseNo: '',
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
// Shared CIMS Look & Feel (matching real ffn0620.htm & ffn0421.html)
// ---------------------------------------------------------------------------

const COMMON_STYLES = `
  * { box-sizing: border-box; font-family: Tahoma, 'Leelawadee UI', sans-serif; font-size: 12px; }
  body { margin: 0; background: #eef3f8; color: #1b2838; }
  .cims-menubar { background: linear-gradient(#2c679b, #1d4f7c); color: #fff; padding: 6px 12px; display: flex; flex-wrap: wrap; align-items: center; gap: 14px; border-bottom: 2px solid #153b5e; }
  .cims-menubar a { color: #fff; text-decoration: none; font-weight: bold; }
  .cims-menubar a:hover { text-decoration: underline; }
  .cims-menubar .user-info { margin-left: auto; color: #ffe082; font-weight: bold; }
  .header-strip { margin: 6px 8px 0; background: #c5d9ec; border: 1px solid #8aa9c7; border-radius: 3px; padding: 5px 8px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; }
  .header-strip .title { font-weight: bold; font-size: 13px; color: #102a43; }
  .shortcut-bar { display: flex; flex-wrap: wrap; gap: 3px; }
  .panel { margin: 6px 8px; background: #d9e6f2; border: 1px solid #9ab4ce; border-radius: 3px; padding: 8px 10px; }
  .panel-sub { margin-top: 6px; padding-top: 6px; border-top: 1px solid #b5c9dc; }
  .panel-title { font-weight: bold; color: #163b5c; margin-bottom: 6px; border-bottom: 1px solid #b5c9dc; padding-bottom: 3px; }
  .form-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 6px; }
  label { font-weight: bold; color: #1d3557; }
  input[type="text"], select, textarea { padding: 2px 5px; border: 1px solid #7f9db9; border-radius: 2px; background: #fff; height: 22px; }
  textarea { height: auto; }
  input.blackd { background: #e2e6ea; color: #333; }
  .btnSearch, .btnSearchS, .btn, .btnDel { padding: 3px 9px; border: 1px solid rgba(0,0,0,0.25); border-radius: 3px; cursor: pointer; color: #fff; font-weight: bold; font-size: 12px; }
  .btnSearch:disabled, .btnSearchS:disabled, .btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .btnSearch, .btnSearchS { background: #1769aa; }
  .btn-green { background: #4caf50; }
  .btnDel { background: #c62828; }
  .btn-gray { background: #607d8b; }
  table { width: 100%; border-collapse: collapse; background: #fff; margin-top: 4px; }
  th { background: #9dbbd8; color: #112233; padding: 4px 6px; border: 1px solid #7f9db9; text-align: left; white-space: nowrap; }
  td { padding: 3px 6px; border: 1px solid #c5d4e2; }
  .text-right { text-align: right; }
  .text-center { text-align: center; }
  .hint-red { color: #c62828; font-size: 11px; }
  .hint-blue { color: #1565c0; font-weight: bold; }
  .meta-line { text-align: center; color: #1565c0; font-size: 11px; margin: 6px 0; }
  .summary-strip { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; background: #cdddec; border: 1px solid #9ab4ce; padding: 6px 10px; margin-top: 6px; }
  .msgBoxBackGround { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.45); align-items: center; justify-content: center; z-index: 999; }
  .msgBoxBackGround.open { display: flex; }
  .msgBox { background: #fff; min-width: 320px; max-width: 460px; border-radius: 6px; padding: 16px 20px; box-shadow: 0 8px 24px rgba(0,0,0,0.25); }
  .msgBoxTitle { font-weight: bold; margin-bottom: 8px; color: #333; border-bottom: 1px solid #eee; padding-bottom: 6px; }
  .msgBoxContent { padding: 6px 0; }
  .msgBoxButtons { display: flex; justify-content: flex-end; margin-top: 14px; }
  .msgBoxButtons input { background: #7b1fa2; color: #fff; border: none; border-radius: 16px; padding: 6px 18px; cursor: pointer; font-weight: bold; }
`

const TOP_MENU_HTML = `
  <div class="cims-menubar">
    <a href="#" onclick="return false;">หน้าจอ ▾</a>
    <a href="#" onclick="return false;">รายงาน ▾</a>
    <a href="#" onclick="return false;">งานส่วนกลาง ▾</a>
    <a href="#" onclick="return false;">คู่มือ ▾</a>
    <a href="#" onclick="return false;">จบการทำงาน</a>
    <span class="user-info">ผู้ใช้ระบบ : นางสาวชุติมา โรจนมาน [ศาลแขวงธนบุรี - Mock]</span>
  </div>
`

function renderMenuPageHtml(): string {
  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="utf-8">
  <title>CIMS เมนูหลัก [ศาลแขวงธนบุรี - Mock]</title>
  <style>${COMMON_STYLES}
    .menu-box { margin: 24px auto; max-width: 420px; background: #fff; border: 1px solid #9ab4ce; padding: 16px 20px; }
    .menu-box a { display: block; padding: 6px 0; color: #1565c0; font-weight: bold; }
  </style>
</head>
<body>
  ${TOP_MENU_HTML}
  <div class="menu-box">
    <div class="hint-blue">เมนูหลัก (Mock) — หน้าสั่งจ่ายจะเปิดเป็นหน้าต่างใหม่เหมือนระบบจริง</div>
    <a href="#" id="menu-ffn0620" onclick="window.open('/cims/ffn0620.php', 'ffn0620', 'width=1200,height=800'); return false;">รายการสั่งจ่ายเงิน (ffn0620)</a>
  </div>
</body>
</html>`
}

function renderPaymentPageHtml(loadingDelayMs: number): string {
  const defaultDate = getTodayThaiDate()
  return `<!doctype html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>รายการสั่งจ่ายเงิน (ffn0620)[ศาลแขวงธนบุรี]</title>
  <style>${COMMON_STYLES}</style>
</head>
<body>
  ${TOP_MENU_HTML}

  <div class="header-strip">
    <span class="title">📁 รายการสั่งจ่ายเงิน (ffn0620)</span>
    <div class="shortcut-bar">
      <input type="button" class="btnSearch" value="ข้อมูลคดี" onclick="mockInfo('ข้อมูลคดี')" />
      <input type="button" class="btnSearch" value="รายงานจนท." onclick="mockInfo('รายงานจนท.')" />
      <input type="button" class="btnSearch" value="คำคู่ความ" onclick="mockInfo('คำคู่ความ')" />
      <input type="button" class="btnSearch" value="ความเคลื่อนไหว" onclick="mockInfo('ความเคลื่อนไหว')" />
      <input type="button" class="btnSearch" value="ส่งหนังสือ" onclick="mockInfo('ส่งหนังสือ')" />
      <input type="button" class="btnSearch" value="รับหนังสือ" onclick="mockInfo('รับหนังสือ')" />
      <input type="button" class="btnSearch" value="จัดปก" onclick="mockInfo('จัดปก')" />
      <input type="button" class="btnSearch" value="ค้นหาคดี" onclick="mockInfo('ค้นหาคดี')" />
      <input type="button" class="btnSearch" value="ค้นหาชื่อ" onclick="mockInfo('ค้นหาชื่อ')" />
      <input type="button" class="btnSearch" value="ข้อมูลคู่ความ" onclick="mockInfo('ข้อมูลคู่ความ')" />
      <input type="button" class="btnSearch" value="สำนวนพ่วง" onclick="mockInfo('สำนวนพ่วง')" />
      <input type="button" class="btnSearch" value="แนบไฟล์" onclick="mockInfo('แนบไฟล์')" />
      <input type="button" class="btnSearch" value="ตรวจนัด" onclick="mockInfo('ตรวจนัด')" />
    </div>
  </div>

  <form name="MyForm" onsubmit="return false;">
    <input type="hidden" id="payback_running" name="payback_running" value="" />
    <input type="hidden" id="ref_autoid" name="ref_autoid" value="" />
    <input type="hidden" id="saveCase" name="saveCase" value="" />

    <div class="panel">
      <div class="form-row">
        <label for="pay_type">ประเภทเงิน</label>
        <select id="pay_type" name="pay_type" onchange="assgnTitle();">
          <option value="1" selected>ค่าธรรมเนียม</option>
          <option value="2">ค่าปรับ</option>
          <option value="4">เงินกลาง</option>
          <option value="5">เบ็ดเตล็ดอื่นๆ</option>
        </select>
        <input type="button" class="btnSearch" value="พิมพ์ใบสั่งคืน (แบบใหม่)" onclick="mockInfo('พิมพ์ใบสั่งคืน (แบบใหม่)')" />
        <input type="button" class="btnSearch" value="ใบรับของกลาง (A4)" onclick="mockInfo('ใบรับของกลาง (A4)')" />
      </div>

      <div class="form-row">
        <label for="ref_title">เลขที่อ้างอิง</label>
        <select id="ref_title" name="ref_title">
          <option value="ธ" selected>ธ</option>
          <option value="ก">ก</option>
          <option value="ป">ป</option>
          <option value="ค">ค</option>
          <option value="ท">ท</option>
          <option value="กอ">กอ</option>
        </select>
        <input id="ref_id" name="ref_id" type="text" value="" size="5" onfocus="runRefId();" style="width: 75px;" />
        <span>/</span>
        <input id="ref_yy" name="ref_yy" type="text" value="2570" style="width: 55px;" />
        <input type="button" class="btnSearchS" value="ค้นหา" onclick="mockInfo('ค้นหาเลขที่อ้างอิง')" />

        <label for="ctfin_title">เลขที่เอกสาร บค.</label>
        <select id="ctfin_title" name="ctfin_title">
          <option value="ธ" selected>ธ</option>
          <option value="ก">ก</option>
          <option value="ป">ป</option>
          <option value="ค">ค</option>
          <option value="ท">ท</option>
          <option value="กอ">กอ</option>
        </select>
        <input id="ctfin_id" name="ctfin_id" type="text" style="width: 65px;" />
        <span>/</span>
        <input id="ctfin_yy" name="ctfin_yy" type="text" value="2570" style="width: 55px;" />
        <input type="button" class="btnSearchS" value="ค้นหา" onclick="mockInfo('ค้นหาเอกสาร บค.')" />

        <label for="pay_date">*วันที่ทำรายการ</label>
        <input id="pay_date" name="pay_date" type="text" value="${defaultDate}" style="width: 95px;" />

        <input type="button" class="btnSearch" value="พิมพ์ใบสั่งคืน (รวมคดี/ไม่มีเลขคดี)" onclick="mockInfo('พิมพ์ใบสั่งคืน (รวมคดี)')" />
        <input type="button" class="btnSearch" value="พิมพ์ใบสั่งคืน (แยกใบสั่งจ่ายทีละคดี)" onclick="mockInfo('พิมพ์ใบสั่งคืน (แยกคดี)')" />
      </div>

      <div class="form-row">
        <label for="mng_id">ผู้สั่งจ่ายเงินคนที่ 1</label>
        <input id="mng_id" name="mng_id" type="text" style="width: 45px;" onchange="getOffPost2();" />
        <input id="mng_name" name="mng_name" type="text" class="blackd" style="width: 140px;" />
        <label for="mng_post_name">ตำแหน่ง</label>
        <input id="mng_post_name" name="mng_post_name" type="text" style="width: 150px;" />

        <label for="judge_id">ผู้สั่งจ่ายเงินคนที่ 2</label>
        <input id="judge_id" name="judge_id" type="text" style="width: 45px;" />
        <input id="judge_name" name="judge_name" type="text" class="blackd" style="width: 140px;" />
        <label for="judge_post_name">ตำแหน่ง</label>
        <input id="judge_post_name" name="judge_post_name" type="text" style="width: 150px;" />
        <input type="checkbox" id="chk_judge_post_name" name="chk_judge_post_name" onclick="document.getElementById('judge_post_name').value = this.checked ? 'ผู้พิพากษา' : '';" />
        <label for="chk_judge_post_name" style="font-weight: normal;">ใส่ตำแหน่ง เป็น ผู้พิพากษา</label>
      </div>

      <div class="form-row">
        <label for="usermng_id">ผู้จ่ายเงิน/ผู้ทำรายการ</label>
        <input id="usermng_id" name="usermng_id" type="text" style="width: 45px;" onblur="getOffname3();" />
        <input id="usermng_name" name="usermng_name" type="text" class="blackd" style="width: 140px;" />
        <span class="hint-blue">*** ผู้รับเงินป้อนข้อมูลในส่วนด้านล่างของหน้าจอ ***</span>
        <label for="to_dep">ส่งเช็คไปหน่วยงาน</label>
        <input id="to_dep" name="to_dep" type="text" style="width: 45px;" />
        <input id="to_dep_name" name="to_dep_name" type="text" style="width: 170px;" />
      </div>
    </div>

    <div class="panel">
      <div class="panel-title">ดึงข้อมูลตามเงื่อนไขใบรายงาน</div>
      <div class="form-row">
        <label for="notice_date">วันที่</label>
        <input id="notice_date" name="notice_date" type="text" style="width: 95px;" />
        <input type="button" class="btnSearch" value="ค้นหา" onclick="mockInfo('ค้นหาตามวันที่ส่งหมาย')" />
        <input type="button" class="btnSearch" value="ใบเสร็จรับเงิน" onclick="mockInfo('ใบเสร็จรับเงิน')" />
      </div>
      <div class="form-row">
        <label for="run_no">เลขที่อ้างอิง</label>
        <input id="run_no" name="run_no" type="text" style="width: 95px;" />
        <span>/</span>
        <input id="run_yy" name="run_yy" type="text" value="2569" style="width: 55px;" />
        <input type="button" name="Button" value="ค้นหา" class="btnSearch" onclick="searchNoticeRunNoRPT();" />
        <input type="button" class="btnSearch" value="ใบเสร็จรับเงิน" onclick="mockInfo('ใบเสร็จรับเงิน')" />
      </div>
      <div class="form-row">
        <label for="pdep_code">หน่วยงาน</label>
        <input id="pdep_code" name="pdep_code" type="text" value="9" style="width: 45px;" />
        <input id="dep_name" name="dep_name" type="text" value="งานการเงิน" style="width: 140px;" />
        <label for="pdate_start">วันที่</label>
        <input id="pdate_start" name="pdate_start" type="text" style="width: 90px;" />
        <span>ถึง</span>
        <input id="pdate_end" name="pdate_end" type="text" style="width: 90px;" />
        <input type="button" class="btnSearch" value="ค้นหาข้อมูล" onclick="mockInfo('ค้นหาตามช่วงวันที่หน่วยงาน')" />
      </div>

      <div class="panel-sub">
        <div class="panel-title">ดึงข้อมูลใบเสร็จตามช่วงวันที่</div>
        <div class="form-row">
          <label for="rcv_flag">ประเภทเงิน</label>
          <select id="rcv_flag" name="rcv_flag">
            <option value="1" selected>ค่าธรรมเนียม</option>
            <option value="2">ค่าปรับ</option>
            <option value="4">เงินกลาง</option>
            <option value="5">เบ็ดเตล็ดอื่นๆ</option>
          </select>
          <select id="s_type" name="s_type" style="width: 170px;">
            <option value="1" selected>ค่าขึ้นศาล</option>
            <option value="2">ค่าขึ้นศาลอนาคต</option>
            <option value="99">ค่าอื่นๆ</option>
          </select>
          <label for="sdate">วันที่</label>
          <input id="sdate" name="sdate" type="text" style="width: 90px;" />
          <span>ถึงวันที่</span>
          <input id="edate" name="edate" type="text" style="width: 90px;" />
          <input type="button" class="btnSearch" value="ค้นหา" onclick="mockInfo('ค้นหาใบเสร็จตามช่วงวันที่')" />
        </div>
      </div>

      <div class="form-row" style="margin-top: 4px; font-size: 11px;">
        <select id="pno_money"><option value="0">ทั้งหมด</option><option value="1">หมายศาล</option><option value="2">หมายนำ</option></select>
        <select id="pcase_flag"><option value="0">ทั้งหมด</option><option value="1">คดีผู้บริโภค</option></select>
        <select id="pinout_flag"><option value="0">ทั้งหมด</option><option value="1">ในเขต</option><option value="2">ข้ามเขต</option></select>
        <select id="psend_by"><option value="0">ทั้งหมด</option><option value="1">ไปรษณีย์</option><option value="2">เจ้าหน้าที่</option></select>
        <select id="pown_court"><option value="1">ศาลนี้</option><option value="2">ศาลอื่น</option></select>
        <select id="porder"><option value="1">เลขคดีดำ</option><option value="2">ใบเสร็จ</option></select>
        <select id="ptype2"><option value="0">พิมพ์รวม</option><option value="1">แยกตามเขต</option></select>
      </div>

      <span id="subView" style="display: block; overflow-x: auto;">
        <table id="payment_items">
          <thead>
            <tr>
              <th>ที่</th>
              <th>ลบ</th>
              <th>Barcode</th>
              <th>ความ</th>
              <th>หมายเลขฝากขัง</th>
              <th>หมายเลขคดีดำ</th>
              <th>หมายเลขคดีแดง</th>
              <th>จ่ายเงินให้ทนาย</th>
              <th>เลขที่ใบเสร็จ</th>
              <th>ประเภทเงิน</th>
              <th>หมายเหตุ</th>
              <th class="text-right">จำนวนเงินรับ</th>
              <th class="text-right">จำนวนจ่าย</th>
            </tr>
          </thead>
          <tbody>
            <tr class="empty-row"><td colspan="13" class="text-center">ยังไม่มีข้อมูล</td></tr>
          </tbody>
        </table>
      </span>

      <div class="form-row" style="justify-content: flex-end; margin-top: 6px;">
        <span>จำนวน <input id="sum_feex" name="sum_feex" type="text" value="0" readonly class="blackd" style="width: 55px; text-align: center;" /> รายการ</span>
        <span>จำนวนเงินรับ <input id="sum_feey" name="sum_feey" type="text" value="0.00" readonly class="blackd" style="width: 110px; text-align: right;" /></span>
        <span>รวมทั้งสิ้น <input id="sum_fee" name="sum_fee" type="text" value="0.00" readonly class="blackd" style="width: 110px; text-align: right;" /> บาท</span>
      </div>

      <div id="saved_meta" class="meta-line">หน่วยงานที่บันทึก ผู้บันทึก วันที่บันทึก หน่วยงานที่แก้ไข ผู้แก้ไข วันที่แก้ไข</div>

      <div class="form-row" style="justify-content: center; margin-top: 6px;">
        <input type="submit" id="btnSave" name="btnSave" value=" จัดเก็บ " class="btn btn-green" onclick="document.getElementById('saveCase').value=1; return savePayment();" />
        <input type="reset" id="CancelAlle" name="CancelAlle" value=" ยกเลิก " class="btn btn-gray" />
        <input type="button" id="Save" name="Save" value=" เพิ่ม " class="btnSearch" onclick="loadForm(0);" />
        <input type="button" name="cancel22" value="ปิดหน้าจอ" class="btnDel" onclick="mockInfo('ปิดหน้าจอ (Mock)')" />
      </div>
    </div>

    <div class="panel">
      <div class="summary-strip">
        <div>
          <div style="margin-bottom: 4px;">
            <label for="sum_cash">เงินสดรวม</label>
            <input id="sum_cash" name="sum_cash" type="text" value="0.00" style="width: 100px; text-align: right;" /> บาท
            <input type="button" id="check_btn" name="check_btn" value="เช็ค" class="btnSearch" onclick="mockInfo('จ่ายเช็ค')" />
          </div>
          <div>
            <label for="sum_check">เช็ครวม</label>
            <input id="sum_check" name="sum_check" type="text" value="0.00" readonly class="blackd" style="width: 100px; text-align: right;" /> บาท
            <input type="button" id="Save2" name="Save2" value="พิมพ์เช็ค" class="btnSearch" onclick="mockInfo('พิมพ์เช็ค')" />
          </div>
        </div>
        <div>
          <input type="checkbox" id="cancel_flag" name="cancel_flag" value="1" />
          <label for="cancel_flag">ยกเลิกรายการคืนเงิน</label>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th>ผู้รับเช็ค</th>
            <th>เลขที่เช็ค</th>
            <th>ธนาคาร</th>
            <th>สาขา</th>
            <th>วันที่สั่งจ่าย</th>
            <th class="text-right">จำนวนเงิน</th>
            <th>ผู้บันทึก/แก้ไข</th>
          </tr>
        </thead>
        <tbody>
          <tr class="empty-row"><td colspan="7" class="text-center">ยังไม่มีข้อมูล</td></tr>
        </tbody>
      </table>

      <div class="form-row" style="margin-top: 8px;">
        <input type="button" id="check_btn" name="check_btn" value="ผู้รับเงิน" class="btnSearch" onclick="openPayeePopup('ffn0421');" disabled />
      </div>

      <table class="payee-table">
        <tbody>
          <tr class="headb">
            <td>จ่ายเงินให้แก่</td>
            <td>สิ่งที่ตรวจรับ</td>
            <td>เลขที่</td>
            <td>วันที่ออกบัตร</td>
            <td>วันที่หมดอายุ</td>
            <td>*วันที่จ่าย/โอน/รับเช็ค</td>
            <td>ประเภทการจ่ายเงิน</td>
            <td class="text-right">จำนวนเงิน</td>
            <td>ผู้บันทึก/แก้ไข</td>
          </tr>
          <tr class="row_even"><td colspan="9" class="text-center">ยังไม่มีข้อมูล</td></tr>
        </tbody>
      </table>
    </div>
  </form>

  <div class="msgBoxBackGround" role="dialog" aria-modal="true">
    <div class="msgBox">
      <div class="msgBoxTitle">ข้อความจาก server ระบบแจ้งว่า:</div>
      <div class="msgBoxContent"></div>
      <div class="msgBoxButtons">
        <input type="button" value="ตกลง" />
      </div>
    </div>
  </div>

  <script>
    const LOADING_DELAY_MS = ${loadingDelayMs};
    const DEFAULT_DATE = ${JSON.stringify(defaultDate)};
    let currentItems = [];
    let currentTotalAmount = 0;
    let pendingModalAction = null;

    const el = (id) => document.getElementById(id);
    const getPayeeBtn = () => document.querySelector('#check_btn[value="ผู้รับเงิน"]');

    function openMsgBox(message, onOk) {
      document.querySelector('.msgBox .msgBoxContent').textContent = message;
      pendingModalAction = onOk || null;
      document.querySelector('.msgBoxBackGround').classList.add('open');
    }

    function mockInfo(label) {
      openMsgBox('โหมดจำลอง Mock CIMS: ปุ่ม "' + label + '" ไม่ได้ใช้งานใน Flow อัตโนมัติ');
    }

    document.querySelector('.msgBox .msgBoxButtons input').addEventListener('click', () => {
      document.querySelector('.msgBoxBackGround').classList.remove('open');
      const action = pendingModalAction;
      pendingModalAction = null;
      if (action) action();
    });

    function getOffPost2() {
      const id = el('mng_id').value.trim();
      if (!id) {
        el('mng_name').value = '';
        el('mng_post_name').value = '';
        return;
      }
      if (id === '00001') {
        el('mng_name').value = 'นายผู้สั่งจ่าย ตัวอย่าง';
        el('mng_post_name').value = 'ผู้อำนวยการสำนักงานประจำศาล';
      } else {
        el('mng_name').value = 'เจ้าหน้าที่รหัส ' + id;
      }
    }

    function getOffname3() {
      const id = el('usermng_id').value.trim();
      if (!id) {
        el('usermng_name').value = '';
        return;
      }
      if (id === '00041') {
        el('usermng_name').value = 'นางสาวชุติมา โรจนมาน';
      } else {
        el('usermng_name').value = 'ผู้จ่ายเงินรหัส ' + id;
      }
    }

    function assgnTitle() {
      if (el('payback_running').value === '') {
        const val = el('pay_type').value;
        el('ref_title').value = val === '4' ? 'ก' : 'ธ';
        el('ref_id').value = '';
        el('ref_autoid').value = '';
      }
    }

    async function runRefId() {
      if (el('payback_running').value === '') {
        const prefix = el('ref_title').value;
        const res = await fetch('/api/next-ref?prefix=' + encodeURIComponent(prefix));
        const data = await res.json();
        el('ref_id').value = String(data.nextRefNo);
        el('ref_autoid').value = String(data.nextRefNo);
      }
    }

    el('ref_title').addEventListener('keydown', (e) => {
      if (e.key === 'Tab' || e.key === 'Enter') {
        void runRefId();
      }
    });

    function renderItems(items) {
      currentItems = items;
      const subView = el('subView');
      const tableHtml = (rowsHtml) =>
        '<table id="payment_items"><thead><tr>' +
        '<th>ที่</th><th>ลบ</th><th>Barcode</th><th>ความ</th><th>หมายเลขฝากขัง</th>' +
        '<th>หมายเลขคดีดำ</th><th>หมายเลขคดีแดง</th><th>จ่ายเงินให้ทนาย</th><th>เลขที่ใบเสร็จ</th>' +
        '<th>ประเภทเงิน</th><th>หมายเหตุ</th><th class="text-right">จำนวนเงินรับ</th><th class="text-right">จำนวนจ่าย</th>' +
        '</tr></thead><tbody>' + rowsHtml + '</tbody></table>';

      if (!items.length) {
        currentTotalAmount = 0;
        subView.innerHTML = tableHtml('<tr class="empty-row"><td colspan="13" class="text-center">ไม่พบข้อมูลใบรายงาน</td></tr>');
        el('sum_feex').value = '0';
        el('sum_feey').value = '0.00';
        el('sum_fee').value = '0.00';
        el('sum_cash').value = '0.00';
        return;
      }

      const totalReceived = items.reduce((sum, item) => sum + item.receivedAmount, 0);
      currentTotalAmount = items.reduce((sum, item) => sum + item.payAmount, 0);
      const rowsHtml = items.map((item, idx) =>
        '<tr class="' + (idx % 2 === 0 ? 'row_odd' : 'row_even') + '" id="dRow[' + idx + ']">' +
          '<td>' + item.seq + '</td>' +
          '<td class="text-center"><input type="checkbox" id="sel[' + idx + ']" name="sel[' + idx + ']" value="1" checked /></td>' +
          '<td></td>' +
          '<td>' + item.caseType + '</td>' +
          '<td></td>' +
          '<td>' + item.blackCaseNo + '</td>' +
          '<td>' + item.redCaseNo + '</td>' +
          '<td></td>' +
          '<td>' + item.receiptNo + '</td>' +
          '<td>' + item.itemType + '</td>' +
          '<td></td>' +
          '<td class="text-right">' + item.receivedAmount.toFixed(2) + '</td>' +
          '<td class="text-right">' + item.payAmount.toFixed(2) + '</td>' +
        '</tr>'
      ).join('');
      subView.innerHTML = tableHtml(rowsHtml);
      el('sum_feex').value = String(items.length);
      el('sum_feey').value = totalReceived.toFixed(2);
      el('sum_fee').value = currentTotalAmount.toFixed(2);
      el('sum_cash').value = '';
    }

    async function searchNoticeRunNoRPT() {
      const refNo = el('run_no').value.trim();
      if (!refNo) {
        openMsgBox('คุณยังไม่ได้เลือกบัญชีส่งคำคู่ความลำดับที่');
        return;
      }
      el('subView').innerHTML = '<b>Loading data....</b>';
      await new Promise((r) => setTimeout(r, LOADING_DELAY_MS));
      const res = await fetch('/api/reports/' + encodeURIComponent(refNo));
      const data = await res.json();
      if (!res.ok) {
        renderItems([]);
        openMsgBox(data.error || 'เกิดข้อผิดพลาดในการดึงข้อมูล');
        return;
      }
      renderItems(data.items || []);
    }

    async function savePayment() {
      if (!currentItems.length) {
        openMsgBox('ไม่พบรายการสำหรับจัดเก็บ');
        return false;
      }
      const payTypeSel = el('pay_type');
      const moneyTypeText = payTypeSel.options[payTypeSel.selectedIndex]?.textContent || payTypeSel.value;
      const payload = {
        moneyType: moneyTypeText,
        refPrefix: el('ref_title').value,
        refNo: el('ref_id').value.trim(),
        refYear: el('ref_yy').value.trim(),
        transactionDate: el('pay_date').value.trim(),
        ordererId1: el('mng_id').value.trim(),
        payerId: el('usermng_id').value.trim(),
        reportRefNo: el('run_no').value.trim(),
        reportRefYear: el('run_yy').value.trim(),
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
        openMsgBox(data.error || 'ไม่สามารถบันทึกข้อมูลได้');
        return false;
      }
      const savedRunning = data.payment.paybackRunning;
      // Simulate real CIMS full-page refresh after saving
      openMsgBox('บันทึกข้อมูลแล้ว', () => {
        window.location.href = '/cims/ffn0620.php?payback_running=' + savedRunning;
      });
      return false;
    }

    async function loadForm(paybackRunning) {
      if (!paybackRunning || paybackRunning === 0) {
        el('payback_running').value = '';
        el('pay_type').value = '1';
        el('ref_title').value = 'ธ';
        el('ref_id').value = '';
        el('ref_autoid').value = '';
        el('pay_date').value = DEFAULT_DATE;
        el('mng_id').value = '';
        el('mng_name').value = '';
        el('mng_post_name').value = '';
        el('usermng_id').value = '';
        el('usermng_name').value = '';
        el('run_no').value = '';
        getPayeeBtn().disabled = true;
        el('saved_meta').textContent = 'หน่วยงานที่บันทึก ผู้บันทึก วันที่บันทึก หน่วยงานที่แก้ไข ผู้แก้ไข วันที่แก้ไข';
        renderItems([]);
        const payeeTbody = document.querySelector('.payee-table tbody');
        const payeeHeader = payeeTbody.querySelector('tr.headb').outerHTML;
        payeeTbody.innerHTML = payeeHeader +
          '<tr class="row_even"><td colspan="9" class="text-center">ยังไม่มีข้อมูล</td></tr>';
        history.replaceState(null, '', '/cims/ffn0620.php');
        return;
      }

      el('payback_running').value = String(paybackRunning);
      getPayeeBtn().disabled = false;
      el('saved_meta').textContent =
        'หน่วยงานที่บันทึก งานการเงิน ผู้บันทึก นางสาวชุติมา โรจนมาน (payback_running=' + paybackRunning + ')';
      history.replaceState(null, '', '/cims/ffn0620.php?payback_running=' + paybackRunning);

      const res = await fetch('/api/payments/' + encodeURIComponent(paybackRunning));
      if (!res.ok) return;
      const data = await res.json();
      const payment = data.payment;
      if (payment) {
        if (el('sum_fee').value === '0.00' && payment.totalAmount) {
          el('sum_fee').value = Number(payment.totalAmount).toFixed(2);
        }
        if (payment.refNo && !el('ref_id').value) el('ref_id').value = payment.refNo;
        if (payment.transactionDate) el('pay_date').value = payment.transactionDate;
        if (payment.reportRefNo && !el('run_no').value) {
          el('run_no').value = payment.reportRefNo;
          const rptRes = await fetch('/api/reports/' + encodeURIComponent(payment.reportRefNo));
          if (rptRes.ok) {
            const rptData = await rptRes.json();
            renderItems(rptData.items || []);
          }
        }
      }
      const payees = (payment && payment.payees) || [];
      const tbody = document.querySelector('.payee-table tbody');
      const headerRow = tbody.querySelector('tr.headb').outerHTML;
      if (!payees.length) {
        tbody.innerHTML = headerRow + '<tr class="row_even"><td colspan="9" class="text-center">ยังไม่มีข้อมูล</td></tr>';
        return;
      }
      tbody.innerHTML = headerRow + payees.map((p, idx) =>
        '<tr class="' + (idx % 2 === 0 ? 'row_odd' : 'row_even') + '">' +
          '<td>' + p.payeeName + '</td>' +
          '<td>' + (p.rcvCard || '') + '</td>' +
          '<td>' + (p.cardNo || '') + '</td>' +
          '<td>' + (p.cardDate || '') + '</td>' +
          '<td>' + (p.expireDate || '') + '</td>' +
          '<td>' + p.paymentDate + '</td>' +
          '<td>' + p.paymentMethod + '</td>' +
          '<td class="text-right">' + Number(p.amount).toFixed(2) + '</td>' +
          '<td>นางสาวชุติมา โรจนมาน</td>' +
        '</tr>'
      ).join('');
    }

    function openPayeePopup(_page) {
      const running = el('payback_running').value;
      if (!running) return;
      const url = '/cims/ffn0421.php?payback_running=' + encodeURIComponent(running) +
        '&run_id=830107&pay_flag=2&rcv_amt=' + encodeURIComponent(el('sum_fee').value);
      window.open(url, 'ffn0421', 'width=1020,height=680');
    }

    // Restore state when navigated to ?payback_running=... (after save refresh)
    const initialRunning = new URLSearchParams(window.location.search).get('payback_running');
    if (initialRunning && Number(initialRunning) > 0) {
      void loadForm(Number(initialRunning));
    }
  </script>
</body>
</html>`
}

function renderPayeePageHtml(paybackRunning: string, rcvAmt: string): string {
  return `<!doctype html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>ข้อมูลผู้รับเงิน (ffn0421)[ศาลแขวงธนบุรี]</title>
  <style>${COMMON_STYLES}</style>
</head>
<body>
  ${TOP_MENU_HTML}

  <div class="header-strip">
    <span class="title">📁 ข้อมูลผู้รับเงิน (ffn0421)</span>
    <span>payback_running: ${paybackRunning}</span>
  </div>

  <form name="MyForm" onsubmit="return false;">
    <input type="hidden" id="payback_running" name="payback_running" value="${paybackRunning}" />
    <input type="hidden" id="rcv_amt" name="rcv_amt" value="${rcvAmt}" />

    <div class="panel">
      <div class="panel-title">ข้อมูลผู้รับเงิน</div>

      <div class="form-row">
        <label for="pay_to">จ่ายเงินให้แก่</label>
        <select id="pay_to" name="pay_to">
          <option value="" selected></option>
          <option value="1">โจทก์</option>
          <option value="2">จำเลย</option>
          <option value="3">ผู้ร้อง</option>
          <option value="10">ทนาย</option>
          <option value="12">เจ้าพนักงานบังคับคดี</option>
        </select>
        <label for="item">ที่</label>
        <input id="item" name="item" type="text" style="width: 45px;" />
        <label for="pay_name">ชื่อ/ชื่อสกุล</label>
        <input id="pay_name" name="pay_name" type="text" style="width: 260px;" />
        <input type="button" class="btnSearch" value="เลือกข้อมูลศาล" onclick="mockInfo('เลือกข้อมูลศาล')" />
        <input type="button" class="btnSearch" value="สำนักพิมพ์" onclick="mockInfo('สำนักพิมพ์')" />
      </div>

      <div class="form-row">
        <label for="chkDiss">ชื่อผู้รับเงิน</label>
        <input id="chkDiss" name="chkDiss" type="checkbox" onclick="clear_rcv_name();" />
        <input id="rcv_name" name="rcv_name" type="text" style="width: 260px;" />
        <span class="hint-red">(จะแสดงชื่อผู้รับเงินใน ใบสั่งคืนเงินด้วย)</span>
      </div>

      <div class="form-row">
        <label for="rcv_card">สิ่งที่ใช้ตรวจรับ</label>
        <select id="rcv_card" name="rcv_card">
          <option value="" selected></option>
          <option value="1">บัตรประจำตัวประชาชน</option>
          <option value="2">ใบอนุญาตขับขี่รถยนต์</option>
          <option value="3">ใบอนุญาตขับขี่รถจักรยานยนต์</option>
          <option value="4">บัตรประจำตัวข้าราชการ</option>
          <option value="5">หนังสือเดินทาง</option>
          <option value="6">บัตรทนายความ</option>
        </select>
        <label for="card_no">เลขที่</label>
        <input id="card_no" name="card_no" type="text" style="width: 150px;" />
        <label for="card_date">วันที่ออกบัตร</label>
        <input id="card_date" name="card_date" type="text" style="width: 90px;" />
        <label for="expire_date">วันที่บัตรหมดอายุ</label>
        <input id="expire_date" name="expire_date" type="text" style="width: 90px;" />
      </div>

      <div class="form-row">
        <label for="payback_rcv_type">ประเภทการจ่ายเงิน</label>
        <select id="payback_rcv_type" name="payback_rcv_type" onchange="assCheck();">
          <option value="1" selected>เงินสด</option>
          <option value="2">เช็ค</option>
          <option value="3">โอนเงินเข้าบัญชี</option>
        </select>
      </div>

      <div id="tr_bank1" style="display: none;">
        <div class="form-row">
          <label for="book_account">เลขที่บัญชีธนาคาร</label>
          <input id="book_account" name="book_account" type="text" style="width: 140px;" />
          <label for="bank_id">ธนาคาร</label>
          <input id="bank_id" name="bank_id" type="text" style="width: 55px;" onchange="getBank();" />
          <input id="bank_name" name="bank_name" type="text" class="blackd" readonly style="width: 220px;" />
        </div>
      </div>

      <div id="tr_bank2" style="display: none;">
        <div class="form-row">
          <label for="bankbranch">สาขา</label>
          <input id="bankbranch" name="bankbranch" type="text" style="width: 180px;" />
        </div>
      </div>

      <div class="form-row">
        <label for="payback_rcv_amt">จำนวนเงิน</label>
        <input id="payback_rcv_amt" name="payback_rcv_amt" type="text" value="${rcvAmt}" style="width: 110px;" />
        <span>บาท</span>
      </div>

      <div class="form-row">
        <label for="rcv_date">*วันที่จ่าย/โอน/รับเช็ค</label>
        <input id="rcv_date" name="rcv_date" type="text" style="width: 100px;" />
      </div>

      <div class="form-row">
        <label for="tel_no">หมายเลขโทรศัพท์</label>
        <input id="tel_no" name="tel_no" type="text" style="width: 160px;" />
      </div>

      <div class="form-row">
        <label for="remark">หมายเหตุ</label>
        <textarea id="remark" name="remark" rows="2" style="width: 420px;"></textarea>
      </div>

      <div class="form-row" style="justify-content: center; margin-top: 10px;">
        <input type="submit" id="SaveAlle3" name="SaveAlle" value=" จัดเก็บ " class="btn btn-green" onclick="return savePayee();" />
        <input type="button" id="CancelAlle3" name="CancelAlle" value=" ยกเลิก " class="btn btn-gray" onclick="resetForm();" />
        <input type="button" name="Button" value="ปิด" class="btnDel" onclick="closePopup();" />
      </div>
    </div>

    <div class="panel panesT">
      <table>
        <thead>
          <tr>
            <th>ลบ</th>
            <th>แก้ไข</th>
            <th>จ่ายเงินให้แก่</th>
            <th>ชื่อผู้รับเงิน</th>
            <th>สิ่งที่ตรวจรับ</th>
            <th>เลขที่</th>
            <th>วันที่ออกบัตร</th>
            <th>วันที่หมดอายุ</th>
            <th class="text-right">จำนวนเงิน</th>
            <th>*วันที่จ่าย/โอน/รับเช็ค</th>
            <th>ประเภทการจ่ายเงิน</th>
          </tr>
        </thead>
        <tbody>
          <tr class="empty-row"><td colspan="11" class="text-center">***** ยังไม่มีข้อมูล *****</td></tr>
        </tbody>
      </table>
    </div>
  </form>

  <div class="msgBoxBackGround" role="dialog" aria-modal="true">
    <div class="msgBox">
      <div class="msgBoxTitle">ข้อความจาก server ระบบแจ้งว่า:</div>
      <div class="msgBoxContent"></div>
      <div class="msgBoxButtons">
        <input type="button" value="ตกลง" />
      </div>
    </div>
  </div>

  <script>
    const PAYBACK_RUNNING = ${JSON.stringify(paybackRunning)};
    const BANK_NAMES = { '5': 'ธนาคารกรุงไทย จำกัด (มหาชน)', '1': 'ธนาคารกรุงเทพ จำกัด (มหาชน)', '4': 'ธนาคารกสิกรไทย จำกัด (มหาชน)' };
    let pendingModalAction = null;
    const el = (id) => document.getElementById(id);

    function openMsgBox(message, onOk) {
      document.querySelector('.msgBox .msgBoxContent').textContent = message;
      pendingModalAction = onOk || null;
      document.querySelector('.msgBoxBackGround').classList.add('open');
    }

    function mockInfo(label) {
      openMsgBox('โหมดจำลอง Mock CIMS: ปุ่ม "' + label + '" ไม่ได้ใช้งานใน Flow อัตโนมัติ');
    }

    document.querySelector('.msgBox .msgBoxButtons input').addEventListener('click', () => {
      document.querySelector('.msgBoxBackGround').classList.remove('open');
      const action = pendingModalAction;
      pendingModalAction = null;
      if (action) action();
    });

    function clear_rcv_name() {
      if (el('chkDiss').checked) {
        el('rcv_name').value = el('pay_name').value;
      } else {
        el('rcv_name').value = '';
      }
    }

    el('pay_name').addEventListener('input', () => {
      if (el('chkDiss').checked) {
        el('rcv_name').value = el('pay_name').value;
      }
    });

    function getBank() {
      const code = el('bank_id').value.trim();
      el('bank_name').value = BANK_NAMES[code] || (code ? 'ธนาคารรหัส ' + code : '');
    }

    el('bank_id').addEventListener('input', getBank);

    function assCheck() {
      const showBank = el('payback_rcv_type').value === '3';
      el('tr_bank1').style.display = showBank ? 'block' : 'none';
      el('tr_bank2').style.display = showBank ? 'block' : 'none';
    }

    function resetForm() {
      el('pay_to').value = '';
      el('item').value = '';
      el('pay_name').value = '';
      el('chkDiss').checked = false;
      el('rcv_name').value = '';
      el('rcv_card').value = '';
      el('card_no').value = '';
      el('card_date').value = '';
      el('expire_date').value = '';
      el('payback_rcv_type').value = '1';
      assCheck();
      el('book_account').value = '';
      el('bank_id').value = '';
      el('bank_name').value = '';
      el('bankbranch').value = '';
      el('rcv_date').value = '';
      el('tel_no').value = '';
      el('remark').value = '';
    }

    function renderReceiptRows(payees) {
      const tbody = document.querySelector('.panesT table tbody');
      if (!payees.length) {
        tbody.innerHTML = '<tr class="empty-row"><td colspan="11" class="text-center">***** ยังไม่มีข้อมูล *****</td></tr>';
        return;
      }
      tbody.innerHTML = payees.map((p, idx) =>
        '<tr class="' + (idx % 2 === 0 ? 'row_odd' : 'row_even') + '">' +
          '<td class="text-center">✗</td>' +
          '<td class="text-center">✎</td>' +
          '<td>' + p.payeeName + '</td>' +
          '<td>' + p.receiptName + '</td>' +
          '<td>' + (p.rcvCard || '') + '</td>' +
          '<td>' + (p.cardNo || '') + '</td>' +
          '<td>' + (p.cardDate || '') + '</td>' +
          '<td>' + (p.expireDate || '') + '</td>' +
          '<td class="text-right">' + Number(p.amount).toFixed(2) + '</td>' +
          '<td>' + p.paymentDate + '</td>' +
          '<td>' + p.paymentMethod + '</td>' +
        '</tr>'
      ).join('');
    }

    async function savePayee() {
      const methodSel = el('payback_rcv_type');
      const methodText = methodSel.options[methodSel.selectedIndex]?.textContent || methodSel.value;
      const cardSel = el('rcv_card');
      const cardText = cardSel.options[cardSel.selectedIndex]?.textContent || '';
      const payload = {
        payTo: el('pay_to').value,
        payeeName: el('pay_name').value.trim(),
        receiptName: el('rcv_name').value.trim(),
        rcvCard: cardText,
        cardNo: el('card_no').value.trim(),
        cardDate: el('card_date').value.trim(),
        expireDate: el('expire_date').value.trim(),
        paymentMethod: methodText,
        bankAccount: el('book_account').value.trim(),
        bankCode: el('bank_id').value.trim(),
        bankBranch: el('bankbranch').value.trim(),
        paymentDate: el('rcv_date').value.trim(),
        amount: Number(el('payback_rcv_amt').value) || 0
      };
      const res = await fetch('/api/payments/' + encodeURIComponent(PAYBACK_RUNNING) + '/payees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        openMsgBox(data.error || 'ไม่สามารถบันทึกข้อมูลผู้รับเงินได้');
        return false;
      }
      openMsgBox('บันทึกข้อมูลแล้ว', () => {
        renderReceiptRows(data.payees || []);
        resetForm();
      });
      return false;
    }

    async function closePopup() {
      if (window.opener && typeof window.opener.loadForm === 'function') {
        await window.opener.loadForm(Number(PAYBACK_RUNNING));
      }
      window.close();
    }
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

      if (method === 'GET' && (pathname === '/cims/menu.php' || pathname === '/cims/main.php')) {
        sendHtml(res, renderMenuPageHtml())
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
          ordererId1: body.ordererId1 ?? '',
          payerId: body.payerId ?? '',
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
          payTo: body.payTo ?? '',
          payeeName: body.payeeName,
          receiptName: body.receiptName ?? '',
          rcvCard: body.rcvCard ?? '',
          cardNo: body.cardNo ?? '',
          cardDate: body.cardDate ?? '',
          expireDate: body.expireDate ?? '',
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
    menuPageUrl: `${baseUrl}/cims/menu.php`,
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
