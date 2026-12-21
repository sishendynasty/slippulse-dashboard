const { getBangkokDateParts } = require('../db');

const INCOME_HINTS = ['รายรับ', 'รับเงิน', 'โอนเข้า', 'เงินเข้า', 'income', '+'];
const EXPENSE_HINTS = ['รายจ่าย', 'จ่าย', 'โอนออก', 'ซื้อ', 'expense', '-'];

function detectTypeFromHint(hintText = '') {
  const lower = String(hintText).toLowerCase().trim();
  if (!lower) return null;
  if (INCOME_HINTS.some((kw) => lower.includes(kw))) return 'income';
  if (EXPENSE_HINTS.some((kw) => lower.includes(kw))) return 'expense';
  return null;
}

/**
 * Parse Thai bank slip image buffer using Gemini Vision API.
 * Falls back to a clear mock/demo extraction if GEMINI_API_KEY is not configured.
 */
async function parseSlipImage(imageBuffer, mimeType = 'image/jpeg', userHint = '') {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  let model = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  if (model === 'gemini-2.5-flash' || model === 'gemini-2.0-flash') {
    model = 'gemini-3.5-flash-lite';
  }
  const now = getBangkokDateParts();
  const hintedType = detectTypeFromHint(userHint);

  if (!apiKey) {
    return {
      mode: 'demo',
      parsed: {
        type: hintedType || 'expense',
        amount: 350,
        title: userHint ? userHint.slice(0, 60) : 'รายการจากสลิป (โหมดทดสอบ)',
        category: hintedType === 'income' ? 'รายรับอื่นๆ' : 'อาหารและเครื่องดื่ม',
        bank_name: 'KBank (Demo)',
        sender_name: 'ผู้โอน (Demo)',
        receiver_name: 'ผู้รับโอน (Demo)',
        slip_ref: `DEMO-${Date.now().toString().slice(-6)}`,
        tx_date: now.dateStr,
        tx_time: now.timeStr,
        notes: 'ยังไม่ได้ตั้งค่า GEMINI_API_KEY ระบบจึงจำลองข้อมูลสลิปให้ทดสอบ',
      },
    };
  }

  const base64Data = imageBuffer.toString('base64');
  const prompt = `คุณคือผู้เชี่ยวชาญในการอ่านสลิปโอนเงินของธนาคารไทย (เช่น กสิกร KBank, ไทยพาณิชย์ SCB, กรุงไทย KTB, กรุงเทพ BBL, กรุงศรี BAY, TTB, PromptPay, TrueMoney Wallet ฯลฯ)
กรุณาวิเคราะห์รูปสลิปนี้และส่งกลับเป็น JSON เท่านั้น (ห้ามใส่ markdown หรือข้อความอื่นนอก JSON)

โครงสร้าง JSON ที่ต้องการ:
{
  "is_slip": true/false,
  "type": "expense" หรือ "income" (ค่าเริ่มต้นคือ "expense" ยกเว้นคำใบ้จากผู้ใช้ระบุว่าเป็นรายรับ/โอนเข้า),
  "amount": ตัวเลขจำนวนเงิน (number เช่น 450.50),
  "title": "สรุปชื่อรายการสั้นๆ ภาษาไทย เช่น โอนให้ร้านกาแฟ / ค่าอาหาร / รับเงินโอนจาก...",
  "category": เลือก 1 หมวดหมู่ที่เหมาะสมที่สุดจาก ["อาหารและเครื่องดื่ม", "เดินทาง", "ที่อยู่อาศัย", "บิลและสาธารณูปโภค", "ช้อปปิ้ง", "สุขภาพ", "สมาชิก/บันเทิง", "เงินเดือน", "รายได้เสริม", "รายรับอื่นๆ", "อื่นๆ"],
  "bank_name": "ชื่อธนาคารต้นทางหรือปลายทาง เช่น KBank, SCB, BBL, KTB, TTB, BAY, ธอส (GHB), PromptPay, TrueMoney (หากโอนไปธนาคารอาคารสงเคราะห์/ธอส/GHB ให้ระบุคำว่า ธอส หรือ GHB ใน receiver_name หรือ title ด้วย)",
  "sender_name": "ชื่อผู้โอน (ถ้าเห็น)",
  "receiver_name": "ชื่อผู้รับโอนหรือร้านค้า (ถ้าเห็น)",
  "slip_ref": "เลขที่อ้างอิง/รหัสธุรกรรม (ถ้าเห็น)",
  "tx_date": "วันที่ในสลิป รูปแบบ YYYY-MM-DD (แปลง พ.ศ. เป็น ค.ศ. เสมอ เช่น 2569 -> 2026 หากไม่เห็นให้ใช้ ${now.dateStr})",
  "tx_time": "เวลาในสลิป รูปแบบ HH:mm (24 ชม. หากไม่เห็นให้ใช้ ${now.timeStr})"
}

คำใบ้เพิ่มเติมจากผู้ใช้: "${userHint || 'ไม่มี'}"`;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inline_data: {
                mime_type: mimeType || 'image/jpeg',
                data: base64Data,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API Error (${response.status}): ${errText.slice(0, 300)}`);
  }

  const json = await response.json();
  const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  let data;
  try {
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    data = JSON.parse(cleaned);
  } catch {
    throw new Error(`ไม่สามารถแปลงผลลัพธ์จาก Gemini เป็น JSON ได้: ${rawText.slice(0, 200)}`);
  }

  // Normalize Buddhist Era year if accidentally returned (e.g. 2569 -> 2026)
  let txDate = String(data.tx_date || now.dateStr);
  const dateMatch = txDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateMatch) {
    let yr = Number(dateMatch[1]);
    if (yr > 2400) yr -= 543;
    txDate = `${yr}-${dateMatch[2]}-${dateMatch[3]}`;
  } else {
    txDate = now.dateStr;
  }

  return {
    mode: 'gemini',
    is_slip: data.is_slip !== false,
    parsed: {
      type: hintedType || (data.type === 'income' ? 'income' : 'expense'),
      amount: Math.abs(Number(data.amount) || 0),
      title: String(data.title || data.receiver_name || 'รายการจากสลิป').trim(),
      category: String(data.category || 'อื่นๆ').trim(),
      bank_name: String(data.bank_name || '').trim(),
      sender_name: String(data.sender_name || '').trim(),
      receiver_name: String(data.receiver_name || '').trim(),
      slip_ref: String(data.slip_ref || '').trim(),
      tx_date: txDate,
      tx_time: String(data.tx_time || now.timeStr).slice(0, 5),
      notes: userHint ? `ข้อความแนบ: ${userHint}` : '',
    },
  };
}

/**
 * Decrypt and extract text from a PDF attachment buffer using pdfjs-dist.
 * Tries no password first, then iterates through PDF_PASSWORDS (default: babe01051997, 01051997).
 */
async function extractTextFromPdfBuffer(pdfBuffer, extraPasswords = []) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const envPasswords = String(process.env.PDF_PASSWORDS || 'babe01051997,01051997')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const candidates = ['', ...extraPasswords, ...envPasswords];

  let doc = null;
  let lastErr = null;
  for (const pwd of candidates) {
    try {
      const data = new Uint8Array(pdfBuffer);
      doc = await pdfjs.getDocument({ data, password: pwd || undefined }).promise;
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!doc) {
    throw new Error(`ไม่สามารถปลดล็อกไฟล์ PDF ได้ (${lastErr?.message || 'wrong password'})`);
  }

  const pageTexts = [];
  const maxPages = Math.min(doc.numPages, 5);
  for (let p = 1; p <= maxPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => (item.str || '').trim())
      .filter(Boolean)
      .join(' ');
    if (text) pageTexts.push(text);
  }
  return pageTexts.join('\n');
}

/**
 * Parse bank notification email (Krungsri KMA / Salary slip email + optional decrypted PDF text) using Gemini API.
 */
async function parseEmailNotification({ subject = '', from = '', body = '', date = '', pdfText = '' }) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  let model = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  if (model === 'gemini-2.5-flash' || model === 'gemini-2.0-flash') {
    model = 'gemini-3.5-flash-lite';
  }
  const now = getBangkokDateParts();

  if (!apiKey) {
    throw new Error('ยังไม่ได้ตั้งค่า GEMINI_API_KEY');
  }

  const prompt = `คุณคือระบบวิเคราะห์อีเมลแจ้งเตือนธุรกรรมทางการเงิน (เช่น อีเมลแจ้งเตือนโอนเงิน/จ่ายบิลจากแอปธนาคารกรุงศรี KMA, อีเมลแจ้งเตือนเงินเข้า, หรืออีเมลสลิปเงินเดือน/Payslip)
กรุณาวิเคราะห์ข้อมูลด้านล่างและตอบกลับเป็น JSON เท่านั้น (ห้ามใส่ markdown)

กฎสำคัญ:
1. ถ้าเป็นอีเมลโฆษณา, โปรโมชั่น, OTP, แจ้งเข้าสู่ระบบ, เปลี่ยนรหัสผ่าน หรือไม่ใช่รายการเงินเข้า/เงินออกจริง ให้ตั้ง "is_transaction": false
2. ถ้าเป็นอีเมลสลิปเงินเดือน (Payslip) ให้ดึงยอด "เงินได้สุทธิ / รายรับสุทธิ / Net Pay / Net Income" เป็น amount และตั้ง "type": "income", "category": "เงินเดือน"
3. ถ้าเป็นอีเมลโอนเงินออก / จ่ายบิล / ชำระสินค้า / ถอนเงิน ให้ตั้ง "type": "expense"
4. ถ้าโอนไป ธอส / ธนาคารอาคารสงเคราะห์ / GHB ให้ใส่คำว่า "ธอส" หรือ "GHB" ใน title หรือ receiver_name ด้วย

โครงสร้าง JSON:
{
  "is_transaction": true/false,
  "type": "income" หรือ "expense",
  "amount": ตัวเลขจำนวนเงิน (number),
  "title": "ชื่อรายการสั้นๆ ภาษาไทย",
  "category": เลือก 1 จาก ["อาหารและเครื่องดื่ม", "เดินทาง", "ที่อยู่อาศัย", "บิลและสาธารณูปโภค", "ช้อปปิ้ง", "สุขภาพ", "สมาชิก/บันเทิง", "ถอนเงินสด", "เงินเดือน", "รายได้เสริม", "รายรับอื่นๆ", "อื่นๆ"],
  "bank_name": "ชื่อธนาคาร เช่น Krungsri (KMA) หรือ Payroll",
  "sender_name": "ผู้โอน (ถ้ามี)",
  "receiver_name": "ผู้รับโอนหรือร้านค้า (ถ้ามี)",
  "slip_ref": "เลขอ้างอิงธุรกรรม (ถ้ามี)",
  "tx_date": "YYYY-MM-DD (แปลง พ.ศ. เป็น ค.ศ. เสมอ หากไม่พบให้ใช้ ${now.dateStr})",
  "tx_time": "HH:mm (24 ชม. หากไม่พบให้ใช้ ${now.timeStr})"
}

ข้อมูลอีเมล:
From: ${from}
Subject: ${subject}
Date: ${date}
Body:
${String(body || '').slice(0, 5000)}
${pdfText ? `\nเนื้อหาจากไฟล์แนบ PDF:\n${String(pdfText).slice(0, 6000)}` : ''}`;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const reqBody = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
    },
  });

  let response;
  for (let attempt = 1; attempt <= 3; attempt++) {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: reqBody,
    });
    if (response.ok || (response.status !== 503 && response.status !== 429) || attempt === 3) {
      break;
    }
    await new Promise((r) => setTimeout(r, attempt * 1500));
  }

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini API Error (${response.status}): ${errText.slice(0, 250)}`);
  }

  const json = await response.json();
  const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const data = JSON.parse(cleaned);

  if (!data.is_transaction || !Number(data.amount)) {
    return { is_transaction: false };
  }

  let txDate = String(data.tx_date || now.dateStr);
  const dm = txDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dm) {
    let yr = Number(dm[1]);
    if (yr > 2400) yr -= 543;
    txDate = `${yr}-${dm[2]}-${dm[3]}`;
  } else {
    txDate = now.dateStr;
  }

  return {
    is_transaction: true,
    parsed: {
      type: data.type === 'income' ? 'income' : 'expense',
      amount: Math.abs(Number(data.amount) || 0),
      title: String(data.title || subject || 'รายการจากอีเมล').trim(),
      category: String(data.category || 'อื่นๆ').trim(),
      bank_name: String(data.bank_name || 'Krungsri (Email)').trim(),
      sender_name: String(data.sender_name || '').trim(),
      receiver_name: String(data.receiver_name || '').trim(),
      slip_ref: String(data.slip_ref || '').trim(),
      tx_date: txDate,
      tx_time: String(data.tx_time || now.timeStr).slice(0, 5),
      notes: `Auto Email: ${String(subject || '').slice(0, 100)}`,
    },
  };
}

module.exports = {
  parseSlipImage,
  extractTextFromPdfBuffer,
  parseEmailNotification,
  detectTypeFromHint,
};
