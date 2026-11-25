# CIMS Payment-List Automation

Windows Desktop Application (Electron + React + TypeScript + Playwright) สำหรับทำ Automation รายการสั่งจ่ายเงิน (`ffn0620` / `ffn0421`) บนระบบ CIMS ของศาลยุติธรรมจากไฟล์ Excel (`.xlsx`)

---

## ข้อกำหนดเบื้องต้น (Prerequisites)
- Windows 10 / 11 (x64)
- Node.js 22+ *(สำหรับพัฒนา/Build — แนะนำให้รันคำสั่ง `npm` จาก **Windows PowerShell หรือ CMD** แทน WSL)*
- Google Chrome (หรือ Microsoft Edge) ที่ติดตั้งอยู่บนเครื่อง

---

## คำสั่งสำหรับพัฒนาและแพ็กไฟล์ (Scripts)

```powershell
# ติดตั้ง dependencies
npm install

# เปิดแอปในโหมดพัฒนา
npm run dev

# ตรวจ TypeScript
npm run typecheck

# รันชุดทดสอบทั้งหมด (Unit + Playwright E2E บน Mock CIMS)
npm test

# Build production
npm run build

# แพ็กเป็นไฟล์ Windows (.exe NSIS Installer และ Portable)
npm run package:win
```

---

## ขั้นตอนการใช้งานสำหรับเจ้าหน้าที่

1. **เตรียมไฟล์ Excel (`.xlsx`):**
   - กดปุ่ม **"ดาวน์โหลด Template (.xlsx)"** ในแอป หรือใช้ `templates/payment-list-template.xlsx`
   - กรอกข้อมูลในแผ่นงาน `payment_list`:
     - `วันที่ทำรายการ`: รูปแบบ `DD/MM/YYYY` พ.ศ. เช่น `13/11/2569` *(หรือเว้นว่างแล้วกำหนดวันที่ทั้งรอบในหน้าแอปได้)*
     - `เลขที่อ้างอิงใบรายงาน`: เลขใบรายงานที่ใช้ค้นหา เช่น `16656`
     - `เลขที่อ้างอิง`: เลขที่คาดหวังหลังคำนำหน้า `ค` เช่น `485` (แอปจะตรวจเทียบกับเลขที่ระบบรันให้อัตโนมัติ)
     - `ชื่อ-สกุลผู้รับเงิน`: ชื่อเต็มของเจ้าหน้าที่ผู้รับเงิน
2. **เปิด Chrome และ Login:**
   - เลือกโหมด **"ระบบจริง CIMS"** (หรือ **"โหมดทดสอบ Mock CIMS"** เพื่อซ้อมก่อน)
   - กด **"เปิด Chrome เพื่อ Login"** → Login เข้าระบบ CIMS และเปิดหน้า `ffn0620.php` ให้พร้อม
3. **นำเข้าและตรวจสอบข้อมูล:**
   - กด **"เลือกไฟล์ .xlsx"** → ตรวจสอบตาราง Preview (สามารถติ๊กเลือก/ข้ามบางแถว หรือทับวันที่ทำรายการทั้งรอบได้)
4. **เริ่มทำงานและส่งออกรายงาน:**
   - กด **"เริ่มทำงาน (Start)"** — สามารถกด **พัก (Pause)**, **ทำต่อ (Resume)**, **หยุด (Stop)** หรือ **รันซ้ำเฉพาะที่พลาด (Retry Failed)** ได้ตลอดเวลา
   - หลังจบงาน กด **"ส่งออกรายงานผล (.xlsx)"** เพื่อเก็บหลักฐานการทำงาน

---

## วิธีปรับเทียบ CSS Selector กับหน้าเว็บ CIMS จริง (Chrome DevTools)

แอปแยก Selector ของหน้าเว็บทั้งหมดไว้ใน `config/selectors.default.json` และสามารถแก้ไขได้โดยตรงจากเมนู **ตั้งค่า / Selectors → แท็บ CIMS Selectors (JSON)** โดยไม่ต้องแก้โค้ด:

1. เปิดหน้า `http://tbmcserver/cims/ffn0620.php` ใน Google Chrome แล้วกด **`F12`** (DevTools)
2. คลิกขวาที่แต่ละช่องกรอก/ปุ่ม → เลือก **Inspect** แล้วดูค่า `id="..."` หรือ `name="..."` ของ Element นั้น เช่น:
   - ถ้ามี `id="pay_type"` → ใช้ `#pay_type`
   - ถ้ามี `name="pay_type"` → ใช้ `[name="pay_type"]`
3. นำค่าที่ได้มาใส่แทนในแท็บ **CIMS Selectors (JSON)** ให้ครบทั้งกลุ่ม:
   - `common`: `loadingIndicator`, `serverModal`, `serverModalMessage`, `serverModalOkButton`
   - `paymentPage` (`ffn0620.php`): `moneyTypeSelect`, `refPrefixSelect`, `refNoInput`, `transactionDateInput`, `reportRefNoInput`, `reportSearchButton`, `resultTableRows`, `saveButton`, `payeeButton`, `addButton`, `payeeTableRows`
   - `payeePage` (`ffn0421.php`): `payeeNameInput`, `payeeNameCheckbox`, `receiptNameInput`, `paymentMethodSelect`, `bankAccountInput`, `bankCodeInput`, `paymentDateInput`, `saveButton`, `closeButton`, `resultTableRows`
4. กด **"บันทึก Selectors"** และสามารถกด **"Export JSON"** เก็บไว้เพื่อนำไป **Import JSON** บนเครื่องเจ้าหน้าที่เครื่องอื่นได้ทันที
