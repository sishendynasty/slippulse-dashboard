const fs = require('node:fs');
const path = require('node:path');
const { db } = require('../src/db');

function classifyCategory(type, action, detail) {
  const text = `${action} ${detail}`.toLowerCase();
  if (type === 'income') {
    if (text.includes('เงินเดือน')) return 'เงินเดือน';
    if (text.includes('ดอกเบี้ย')) return 'รายรับอื่นๆ';
    return 'รายรับอื่นๆ';
  }
  if (
    text.includes('awn') ||
    text.includes('ais') ||
    text.includes('dtac') ||
    text.includes('true online') ||
    text.includes('ไฟฟ้า') ||
    text.includes('ประปา') ||
    text.includes('กฟน') ||
    text.includes('กฟภ') ||
    text.includes('จ่ายบิล') && (text.includes('postpaid') || text.includes('fibre') || text.includes('internet'))
  ) {
    return 'บิลและสาธารณูปโภค';
  }
  if (
    text.includes('grab') ||
    text.includes('bolt') ||
    text.includes('ptt') ||
    text.includes('บางจาก') ||
    text.includes('shell') ||
    text.includes('caltex') ||
    text.includes('ทางด่วน') ||
    text.includes('bts') ||
    text.includes('mrt')
  ) {
    return 'เดินทาง';
  }
  if (
    text.includes('วงใน') ||
    text.includes('wongnai') ||
    text.includes('lineman') ||
    text.includes('line man') ||
    text.includes('foodpanda') ||
    text.includes('ซันเวนดิ้ง') ||
    text.includes('7-eleven') ||
    text.includes('cp all') ||
    text.includes('ซีพี ออลล์') ||
    text.includes('cafe') ||
    text.includes('coffee') ||
    text.includes('กาแฟ') ||
    text.includes('อาหาร') ||
    text.includes('ก๋วยเตี๋ยว') ||
    text.includes('ข้าว') ||
    text.includes('ชา') ||
    text.includes('mk ') ||
    text.includes('kfc') ||
    text.includes('starbucks') ||
    text.includes('amazon')
  ) {
    return 'อาหารและเครื่องดื่ม';
  }
  if (
    text.includes('shopee') ||
    text.includes('lazada') ||
    text.includes('tiktok') ||
    text.includes('ทรูมันนี่') ||
    text.includes('truemoney') ||
    text.includes('2c2p') ||
    text.includes('apple') ||
    text.includes('google')
  ) {
    return 'ช้อปปิ้ง';
  }
  if (text.includes('netflix') || text.includes('spotify') || text.includes('youtube')) {
    return 'สมาชิก/บันเทิง';
  }
  if (text.includes('โรงพยาบาล') || text.includes('คลินิก') || text.includes('เภสัช') || text.includes('ยา')) {
    return 'สุขภาพ';
  }
  if (text.includes('ถอนเงิน')) {
    return 'ถอนเงินสด';
  }
  if (text.includes('จ่ายบิล')) {
    return 'บิลและสาธารณูปโภค';
  }
  return 'อื่นๆ';
}

function parseAmount(str) {
  const cleaned = String(str || '').replace(/,/g, '').trim();
  if (!/^\d+(\.\d{2})$/.test(cleaned)) return null;
  return Number(cleaned);
}

async function importStatement(pdfPath, password) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(fs.readFileSync(pdfPath));
  const doc = await pdfjs.getDocument({ data, password }).promise;

  const transactions = [];
  let prevBalance = null;
  let lastTx = null;

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();

    // Group items by Y coordinate (within +-2px)
    const rows = {};
    for (const item of content.items) {
      const str = (item.str || '').trim();
      if (!str) continue;
      const y = Math.round(item.transform[5]);
      const x = Math.round(item.transform[4]);
      const key = Object.keys(rows).find((k) => Math.abs(Number(k) - y) <= 2) || String(y);
      if (!rows[key]) rows[key] = [];
      rows[key].push({ x, str });
    }

    const sortedY = Object.keys(rows)
      .map(Number)
      .sort((a, b) => b - a);

    for (const y of sortedY) {
      const items = rows[String(y)].sort((a, b) => a.x - b.x);
      const first = items[0];

      // Check if this row starts with DD/MM/YYYY HH:mm:ss
      const txMatch = first && first.x < 60
        ? first.str.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})(?::\d{2})?\s*(.*)$/)
        : null;

      if (txMatch) {
        const [, dd, mm, yyyy, hh, min, actionFromFirst] = txMatch;
        let yearNum = Number(yyyy);
        if (yearNum > 2400) yearNum -= 543;
        const txDate = `${yearNum}-${mm}-${dd}`;
        const txTime = `${hh}:${min}`;

        let action = (actionFromFirst || '').trim();
        let amount = null;
        let amountX = null;
        let balance = null;
        let channel = '';
        const detailParts = [];

        for (let i = 1; i < items.length; i++) {
          const it = items[i];
          if (it.x >= 95 && it.x < 230) {
            action = action ? `${action} ${it.str}` : it.str;
          } else if (it.x >= 230 && it.x < 345) {
            const num = parseAmount(it.str);
            if (num !== null) {
              amount = num;
              amountX = it.x;
            }
          } else if (it.x >= 345 && it.x < 415) {
            const num = parseAmount(it.str);
            if (num !== null) balance = num;
          } else if (it.x >= 415 && it.x < 460) {
            channel = it.str;
          } else if (it.x >= 460) {
            detailParts.push(it.str);
          }
        }

        if (amount !== null) {
          // Determine income vs expense using balance delta first (exact), fallback to X-coord
          let type = amountX >= 285 ? 'income' : 'expense';
          if (prevBalance !== null && balance !== null) {
            const delta = Math.round((balance - prevBalance) * 100) / 100;
            if (Math.abs(delta - amount) < 0.02) type = 'income';
            else if (Math.abs(delta + amount) < 0.02) type = 'expense';
          }
          if (balance !== null) prevBalance = balance;

          const detail = detailParts.join(' ').trim();
          const tx = {
            type,
            amount,
            action: action || (type === 'income' ? 'รับโอนเงิน' : 'จ่าย/โอนเงิน'),
            detail,
            channel,
            tx_date: txDate,
            tx_time: txTime,
            tx_year: yearNum,
            tx_month: Number(mm),
            tx_day: Number(dd),
            notes: '',
          };
          transactions.push(tx);
          lastTx = tx;
        }
      } else if (lastTx && items.length === 1 && items[0].x >= 460 && y > 45) {
        // Continuation detail line (e.g., "รหัสพร้อมเพย์ : X662061" or "บัญชีปลายทาง : X056202")
        const extra = items[0].str;
        if (!extra.includes('ธนาคารกรุงศรี')) {
          lastTx.notes = lastTx.notes ? `${lastTx.notes} | ${extra}` : extra;
        }
      }
    }
  }

  // Insert all transactions into SQLite cleanly
  const insertStmt = db.prepare(`
    INSERT INTO transactions (
      type, amount, title, category, bank_name, sender_name, receiver_name,
      slip_ref, slip_image_url, source, tx_date, tx_time, tx_year, tx_month, tx_day, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN');
  try {
    for (const tx of transactions) {
      const title = tx.detail ? `${tx.action} — ${tx.detail}` : tx.action;
      const category = classifyCategory(tx.type, tx.action, tx.detail);
      const bankLabel = tx.channel ? `Krungsri (${tx.channel})` : 'Krungsri';
      insertStmt.run(
        tx.type,
        tx.amount,
        title,
        category,
        bankLabel,
        tx.type === 'income' ? tx.detail : 'บัญชี Krungsri',
        tx.type === 'expense' ? tx.detail : 'บัญชี Krungsri',
        '',
        '',
        'statement',
        tx.tx_date,
        tx.tx_time,
        tx.tx_year,
        tx.tx_month,
        tx.tx_day,
        tx.notes
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  let totalIncome = 0;
  let totalExpense = 0;
  const byMonth = {};
  for (const tx of transactions) {
    if (tx.type === 'income') totalIncome += tx.amount;
    else totalExpense += tx.amount;
    const ym = `${tx.tx_year}-${String(tx.tx_month).padStart(2, '0')}`;
    if (!byMonth[ym]) byMonth[ym] = { count: 0, income: 0, expense: 0 };
    byMonth[ym].count += 1;
    if (tx.type === 'income') byMonth[ym].income += tx.amount;
    else byMonth[ym].expense += tx.amount;
  }

  console.log(`✅ Imported ${transactions.length} transactions from ${doc.numPages} pages!`);
  console.log(`   Total Income : ${totalIncome.toLocaleString('th-TH', { minimumFractionDigits: 2 })} THB`);
  console.log(`   Total Expense: ${totalExpense.toLocaleString('th-TH', { minimumFractionDigits: 2 })} THB`);
  console.log('   Monthly breakdown:');
  for (const [ym, m] of Object.entries(byMonth).sort()) {
    console.log(
      `   - ${ym}: ${m.count} items | +${m.income.toLocaleString('th-TH', { minimumFractionDigits: 2 })} | -${m.expense.toLocaleString('th-TH', { minimumFractionDigits: 2 })}`
    );
  }
}

const pdfPath = process.argv[2] || 'C:\\Users\\5-2-1-2024\\Downloads\\STM_SA_20DEC25_19DEC26.pdf';
const password = process.argv[3] || '01051997';
importStatement(pdfPath, password).catch((err) => {
  console.error('❌ Import failed:', err);
  process.exit(1);
});
