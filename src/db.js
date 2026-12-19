const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', 'data');
const UPLOADS_DIR = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : process.env.DATA_DIR
  ? path.join(DATA_DIR, 'uploads')
  : path.join(__dirname, '..', 'uploads');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'finance.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL CHECK(type IN ('income', 'expense')),
    amount REAL NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'อื่นๆ',
    bank_name TEXT DEFAULT '',
    sender_name TEXT DEFAULT '',
    receiver_name TEXT DEFAULT '',
    slip_ref TEXT DEFAULT '',
    slip_image_url TEXT DEFAULT '',
    source TEXT NOT NULL DEFAULT 'web',
    tx_date TEXT NOT NULL,
    tx_time TEXT DEFAULT '00:00',
    tx_year INTEGER NOT NULL,
    tx_month INTEGER NOT NULL,
    tx_day INTEGER NOT NULL,
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  );

  CREATE INDEX IF NOT EXISTS idx_tx_ymd ON transactions(tx_year, tx_month, tx_day);
  CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(tx_date);

  CREATE TABLE IF NOT EXISTS recurring_bills (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    amount REAL NOT NULL,
    due_day INTEGER NOT NULL CHECK(due_day >= 1 AND due_day <= 31),
    category TEXT NOT NULL DEFAULT 'บิลรายเดือน',
    remind_days_before INTEGER NOT NULL DEFAULT 3,
    is_active INTEGER NOT NULL DEFAULT 1,
    last_paid_month TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now', '+7 hours'))
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS email_sync_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id TEXT DEFAULT '',
    subject TEXT DEFAULT '',
    sender TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'synced',
    reason TEXT DEFAULT '',
    tx_id INTEGER,
    synced_at TEXT DEFAULT (datetime('now', '+7 hours'))
  );
`);

function recordEmailSyncLog({ message_id = '', subject = '', sender = '', status = 'synced', reason = '', tx_id = null }) {
  db.prepare(
    `INSERT INTO email_sync_logs (message_id, subject, sender, status, reason, tx_id)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    String(message_id || '').slice(0, 120),
    String(subject || '').slice(0, 200),
    String(sender || '').slice(0, 160),
    String(status || 'synced'),
    String(reason || '').slice(0, 200),
    tx_id ? Number(tx_id) : null
  );
}

function getEmailSyncStats() {
  const totalSynced = db
    .prepare("SELECT COUNT(*) as cnt FROM email_sync_logs WHERE status = 'synced'")
    .get().cnt;
  const lastRow = db
    .prepare('SELECT synced_at, status, subject FROM email_sync_logs ORDER BY id DESC LIMIT 1')
    .get();
  const recentLogs = db
    .prepare('SELECT id, subject, sender, status, reason, tx_id, synced_at FROM email_sync_logs ORDER BY id DESC LIMIT 8')
    .all();
  return {
    totalSynced,
    lastSyncedAt: lastRow ? lastRow.synced_at : null,
    lastStatus: lastRow ? lastRow.status : null,
    recentLogs,
  };
}

function getSetting(key, defaultValue = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : defaultValue;
}

function setSetting(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, String(value));
}

function getCycleStartDay() {
  const val = Number(getSetting('cycle_start_day', '24'));
  return Number.isFinite(val) && val >= 1 && val <= 28 ? val : 24;
}

function getHomeLoanBase() {
  const val = Number(getSetting('home_loan_base', '9700'));
  return Number.isFinite(val) && val > 0 ? val : 9700;
}

function isHomeLoanTransaction(tx) {
  if (!tx || tx.type !== 'expense') return false;
  if (Number(tx.amount) < 1000) return false;
  const hay = `${tx.title || ''} ${tx.receiver_name || ''} ${tx.bank_name || ''} ${tx.notes || ''}`;
  return /ธอส|ธนาคารอาคารสงเคราะห์|\bghb\b|ค่าบ้าน|บ้านธอส/i.test(hay);
}

function getHomeLoanContract() {
  const raw = getSetting('home_loan_contract', '');
  const defaults = {
    bank: 'ธนาคารอาคารสงเคราะห์ (ธอส)',
    contract_no: '',
    original_principal: 0,
    current_balance: 0,
    interest_rate: 0,
    term_years: 30,
    start_date: '',
    refinance_date: '',
    monthly_installment: getHomeLoanBase(),
    notes: '',
  };
  if (!raw) return defaults;
  try {
    return { ...defaults, ...JSON.parse(raw), monthly_installment: getHomeLoanBase() };
  } catch {
    return defaults;
  }
}

function saveHomeLoanContract(data) {
  const current = getHomeLoanContract();
  const next = {
    ...current,
    ...data,
    original_principal: Number(data.original_principal ?? current.original_principal) || 0,
    current_balance: Number(data.current_balance ?? current.current_balance) || 0,
    interest_rate: Number(data.interest_rate ?? current.interest_rate) || 0,
    term_years: Number(data.term_years ?? current.term_years) || 30,
  };
  if (data.monthly_installment && Number(data.monthly_installment) > 0) {
    setSetting('home_loan_base', String(Number(data.monthly_installment)));
    next.monthly_installment = Number(data.monthly_installment);
  }
  setSetting('home_loan_contract', JSON.stringify(next));
  return next;
}

function getHomeLoanSummary(year, month) {
  const base = getHomeLoanBase();
  const y = Number(year);
  const m = Number(month);
  const lastDayOfMonth = new Date(y, m, 0).getDate();
  const dueDateStr = `${y}-${String(m).padStart(2, '0')}-${String(lastDayOfMonth).padStart(2, '0')}`;

  const allExpenses = db
    .prepare("SELECT * FROM transactions WHERE type = 'expense' AND amount >= 1000 ORDER BY tx_date DESC, id DESC")
    .all();

  const homeTxs = allExpenses.filter(isHomeLoanTransaction);

  let totalPaidAll = 0;
  let totalExtraAll = 0;
  let monthPaid = 0;
  let monthCount = 0;

  const history = homeTxs.map((tx) => {
    const extra = Number(tx.amount) - base;
    totalPaidAll += Number(tx.amount);
    totalExtraAll += extra;
    // Home loan is due by the last day of each calendar month (not payday cycle)
    if (tx.tx_year === y && tx.tx_month === m) {
      monthPaid += Number(tx.amount);
      monthCount += 1;
    }
    return {
      id: tx.id,
      tx_date: tx.tx_date,
      amount: Number(tx.amount),
      base,
      extra,
      title: tx.title,
    };
  });

  const monthExtra = monthCount > 0 ? monthPaid - base * monthCount : 0;

  return {
    base,
    contract: getHomeLoanContract(),
    year: y,
    month: m,
    dueDateStr,
    cyclePaid: monthPaid,
    cycleExtra: monthExtra,
    cyclePaidDone: monthCount > 0,
    totalPaidAll,
    totalExtraAll,
    paymentCount: homeTxs.length,
    history: history.slice(0, 24),
  };
}

function autoMarkHomeLoanBillPaid(txDate) {
  // Home loan due date follows calendar month (last day of month)
  const parts = parseDateParts(txDate);
  const targetYm = parts.ym;
  const bills = db.prepare('SELECT * FROM recurring_bills WHERE is_active = 1').all();
  const homeBill = bills.find((b) => /ธอส|บ้าน|ghb|คอนโด|ที่พัก/i.test(`${b.name} ${b.notes}`));
  if (homeBill) {
    updateRecurringBill(homeBill.id, { last_paid_month: targetYm });
    return homeBill.name;
  }
  return null;
}

/**
 * Compute the start/end YYYY-MM-DD dates for a given (year, month) and cycleStartDay.
 * - If cycleStartDay === 1: calendar month (YYYY-MM-01 to YYYY-MM-lastDay)
 * - If cycleStartDay > 1 (e.g. 24): from (prevMonth)-(24) to (year-month)-(23)
 */
function getCycleRange(year, month, cycleStartDay = getCycleStartDay()) {
  const y = Number(year);
  const m = Number(month);
  const fmt = (yy, mm, dd) =>
    `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;

  if (cycleStartDay <= 1) {
    const lastDay = new Date(y, m, 0).getDate();
    return {
      startDate: fmt(y, m, 1),
      endDate: fmt(y, m, lastDay),
      cycleStartDay: 1,
    };
  }

  let prevY = y;
  let prevM = m - 1;
  if (prevM < 1) {
    prevM = 12;
    prevY -= 1;
  }
  const prevMonthDays = new Date(prevY, prevM, 0).getDate();
  const startDay = Math.min(cycleStartDay, prevMonthDays);
  const currMonthDays = new Date(y, m, 0).getDate();
  const endDay = Math.min(cycleStartDay - 1, currMonthDays);

  return {
    startDate: fmt(prevY, prevM, startDay),
    endDate: fmt(y, m, endDay),
    cycleStartDay,
  };
}

/**
 * Determine which (year, month) cycle a Bangkok date belongs to.
 */
function getCurrentCyclePeriod(date = new Date(), cycleStartDay = getCycleStartDay()) {
  const now = getBangkokDateParts(date);
  if (cycleStartDay > 1 && now.day >= cycleStartDay) {
    let nextM = now.month + 1;
    let nextY = now.year;
    if (nextM > 12) {
      nextM = 1;
      nextY += 1;
    }
    return { year: nextY, month: nextM };
  }
  return { year: now.year, month: now.month };
}

function getBangkokDateParts(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((p) => [p.type, p.value])
  );
  const year = Number(parts.year);
  const month = Number(parts.month);
  const day = Number(parts.day);
  const hour = parts.hour === '24' ? '00' : parts.hour;
  const minute = parts.minute;
  return {
    year,
    month,
    day,
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    timeStr: `${hour}:${minute}`,
    ym: `${parts.year}-${parts.month}`,
  };
}

function parseDateParts(dateStr) {
  const match = String(dateStr || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) {
    return getBangkokDateParts();
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return {
    year,
    month,
    day,
    dateStr: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    ym: `${year}-${String(month).padStart(2, '0')}`,
  };
}

function seedInitialDataIfEmpty() {
  const txCount = db.prepare('SELECT COUNT(*) as cnt FROM transactions').get().cnt;
  const billCount = db.prepare('SELECT COUNT(*) as cnt FROM recurring_bills').get().cnt;
  const now = getBangkokDateParts();
  const ym = now.ym;
  const y = now.year;
  const m = now.month;
  const today = now.day;

  const clampDay = (d) => Math.max(1, Math.min(d, new Date(y, m, 0).getDate()));
  const fmtDate = (yy, mm, dd) =>
    `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;

  if (txCount === 0) {
    const sampleTxs = [
      {
        type: 'income',
        amount: 45000,
        title: 'เงินเดือนประจำเดือน',
        category: 'เงินเดือน',
        bank_name: 'SCB',
        sender_name: 'บริษัท เทคโซลูชั่น จำกัด',
        receiver_name: 'บัญชีหลัก',
        slip_ref: 'SCB2026001',
        source: 'discord',
        tx_date: fmtDate(y, m, 1),
        tx_time: '09:05',
      },
      {
        type: 'income',
        amount: 8500,
        title: 'รับงาน Freelance ออกแบบเว็บ',
        category: 'รายได้เสริม',
        bank_name: 'KBank',
        sender_name: 'คุณธนากร',
        receiver_name: 'บัญชีหลัก',
        slip_ref: 'KB2026014',
        source: 'discord',
        tx_date: fmtDate(y, m, clampDay(Math.min(today, 6))),
        tx_time: '14:22',
      },
      {
        type: 'expense',
        amount: 9500,
        title: 'ค่าเช่าคอนโด',
        category: 'ที่อยู่อาศัย',
        bank_name: 'KBank',
        sender_name: 'บัญชีหลัก',
        receiver_name: 'นิติบุคคลคอนโด',
        slip_ref: 'KB2026002',
        source: 'discord',
        tx_date: fmtDate(y, m, clampDay(Math.min(today, 3))),
        tx_time: '10:15',
      },
      {
        type: 'expense',
        amount: 1450,
        title: 'ซื้อของเข้าบ้าน Lotus / Supermarket',
        category: 'อาหารและเครื่องดื่ม',
        bank_name: 'PromptPay',
        sender_name: 'บัญชีหลัก',
        receiver_name: 'Lotus Hypermarket',
        slip_ref: 'PP2026008',
        source: 'discord',
        tx_date: fmtDate(y, m, clampDay(Math.min(today, 5))),
        tx_time: '18:40',
      },
      {
        type: 'expense',
        amount: 649,
        title: 'ค่าอินเทอร์เน็ตบ้าน AIS Fibre',
        category: 'บิลและสาธารณูปโภค',
        bank_name: 'SCB',
        sender_name: 'บัญชีหลัก',
        receiver_name: 'AIS Fibre',
        slip_ref: 'SCB2026020',
        source: 'discord',
        tx_date: fmtDate(y, m, clampDay(Math.min(today, 10))),
        tx_time: '11:30',
      },
      {
        type: 'expense',
        amount: 890,
        title: 'เติมน้ำมัน PTT Station',
        category: 'เดินทาง',
        bank_name: 'TTB',
        sender_name: 'บัญชีหลัก',
        receiver_name: 'PTT Station',
        slip_ref: 'TTB2026033',
        source: 'discord',
        tx_date: fmtDate(y, m, clampDay(Math.min(today, 12))),
        tx_time: '08:15',
      },
      {
        type: 'expense',
        amount: 420,
        title: 'กาแฟและอาหารกลางวัน',
        category: 'อาหารและเครื่องดื่ม',
        bank_name: 'KBank',
        sender_name: 'บัญชีหลัก',
        receiver_name: 'Café Amazon & ร้านอาหาร',
        slip_ref: 'KB2026045',
        source: 'discord',
        tx_date: fmtDate(y, m, today),
        tx_time: '12:35',
      },
      {
        type: 'expense',
        amount: 1290,
        title: 'สั่งของออนไลน์ Shopee',
        category: 'ช้อปปิ้ง',
        bank_name: 'PromptPay',
        sender_name: 'บัญชีหลัก',
        receiver_name: 'ShopeePay',
        slip_ref: 'PP2026051',
        source: 'web',
        tx_date: fmtDate(y, m, today),
        tx_time: '16:10',
      },
    ];

    for (const tx of sampleTxs) {
      addTransaction(tx);
    }
  }

  if (billCount === 0) {
    const sampleBills = [
      {
        name: 'ค่าเช่าคอนโด / ที่พัก',
        amount: 9500,
        due_day: 5,
        category: 'ที่อยู่อาศัย',
        remind_days_before: 3,
        last_paid_month: ym,
        notes: 'โอนก่อนวันที่ 5 ของทุกเดือน',
      },
      {
        name: 'ค่าอินเทอร์เน็ตบ้าน AIS Fibre',
        amount: 649,
        due_day: 12,
        category: 'บิลและสาธารณูปโภค',
        remind_days_before: 3,
        last_paid_month: ym,
        notes: 'ชำระผ่านแอปธนาคาร',
      },
      {
        name: 'ค่าไฟฟ้า (กฟน./กฟภ.)',
        amount: 1850,
        due_day: Math.min(28, Math.max(today + 2, 20)),
        category: 'บิลและสาธารณูปโภค',
        remind_days_before: 5,
        last_paid_month: '',
        notes: 'เช็กยอดบิลก่อนโอน',
      },
      {
        name: 'ค่าโทรศัพท์รายเดือน',
        amount: 599,
        due_day: Math.min(28, Math.max(today + 5, 25)),
        category: 'บิลและสาธารณูปโภค',
        remind_days_before: 3,
        last_paid_month: '',
        notes: 'ตัดรอบทุกวันที่ 25',
      },
      {
        name: 'YouTube Premium & Netflix',
        amount: 578,
        due_day: 28,
        category: 'สมาชิก/บันเทิง',
        remind_days_before: 2,
        last_paid_month: '',
        notes: 'ตัดบัตรเดบิตอัตโนมัติ',
      },
    ];

    for (const bill of sampleBills) {
      addRecurringBill(bill);
    }
  }
}

function addTransaction(data) {
  const parts = parseDateParts(data.tx_date);
  const txType = data.type === 'income' ? 'income' : 'expense';
  const amount = Number(data.amount) || 0;
  let title = String(data.title || 'รายการจากสลิป').trim();
  let category = String(data.category || (txType === 'income' ? 'รายรับอื่นๆ' : 'อื่นๆ')).trim();
  let notes = String(data.notes || '').trim();

  const candidate = {
    type: txType,
    amount,
    title,
    receiver_name: data.receiver_name || '',
    bank_name: data.bank_name || '',
    notes,
  };
  let homeLoanMeta = null;
  if (isHomeLoanTransaction(candidate)) {
    const base = getHomeLoanBase();
    const extra = amount - base;
    category = 'ที่อยู่อาศัย';
    if (!/ค่าบ้าน/.test(title)) {
      title = `ค่าบ้าน ธอส — ${title}`;
    }
    const extraNote =
      extra >= 0
        ? `ค่างวด ฿${base.toLocaleString('th-TH')} + ยอดทบ ฿${extra.toLocaleString('th-TH')}`
        : `ค่างวด ฿${base.toLocaleString('th-TH')} (ขาด ฿${Math.abs(extra).toLocaleString('th-TH')})`;
    notes = notes ? `${notes} | ${extraNote}` : extraNote;
    const markedBill = autoMarkHomeLoanBillPaid(parts.dateStr);
    homeLoanMeta = { base, extra, markedBill };
  }

  const stmt = db.prepare(`
    INSERT INTO transactions (
      type, amount, title, category, bank_name, sender_name, receiver_name,
      slip_ref, slip_image_url, source, tx_date, tx_time, tx_year, tx_month, tx_day, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const res = stmt.run(
    txType,
    amount,
    title,
    category,
    String(data.bank_name || '').trim(),
    String(data.sender_name || '').trim(),
    String(data.receiver_name || '').trim(),
    String(data.slip_ref || '').trim(),
    String(data.slip_image_url || '').trim(),
    String(data.source || 'web').trim(),
    parts.dateStr,
    String(data.tx_time || getBangkokDateParts().timeStr).trim(),
    parts.year,
    parts.month,
    parts.day,
    notes
  );
  const saved = db.prepare('SELECT * FROM transactions WHERE id = ?').get(res.lastInsertRowid);
  if (homeLoanMeta) {
    saved.homeLoan = homeLoanMeta;
  }
  return saved;
}

function updateTransaction(id, data) {
  const existing = db.prepare('SELECT * FROM transactions WHERE id = ?').get(Number(id));
  if (!existing) return null;

  const parts = parseDateParts(data.tx_date || existing.tx_date);
  const txType = data.type === 'income' ? 'income' : data.type === 'expense' ? 'expense' : existing.type;
  const amount = data.amount !== undefined ? Number(data.amount) : existing.amount;

  db.prepare(`
    UPDATE transactions
    SET type = ?, amount = ?, title = ?, category = ?, bank_name = ?,
        slip_ref = ?, tx_date = ?, tx_time = ?, tx_year = ?, tx_month = ?, tx_day = ?, notes = ?
    WHERE id = ?
  `).run(
    txType,
    Number.isFinite(amount) ? amount : existing.amount,
    data.title !== undefined ? String(data.title).trim() : existing.title,
    data.category !== undefined ? String(data.category).trim() : existing.category,
    data.bank_name !== undefined ? String(data.bank_name).trim() : existing.bank_name,
    data.slip_ref !== undefined ? String(data.slip_ref).trim() : existing.slip_ref,
    parts.dateStr,
    data.tx_time !== undefined ? String(data.tx_time).trim() : existing.tx_time,
    parts.year,
    parts.month,
    parts.day,
    data.notes !== undefined ? String(data.notes).trim() : existing.notes,
    Number(id)
  );
  return db.prepare('SELECT * FROM transactions WHERE id = ?').get(Number(id));
}

function deleteTransaction(id) {
  const stmt = db.prepare('DELETE FROM transactions WHERE id = ?');
  return stmt.run(Number(id)).changes > 0;
}

function getTransactions({ year, month, day, startDate, endDate, exactDate, type, search } = {}) {
  const conditions = [];
  const params = [];

  if (exactDate) {
    conditions.push('tx_date = ?');
    params.push(exactDate);
  } else if (startDate && endDate) {
    conditions.push('tx_date >= ? AND tx_date <= ?');
    params.push(startDate, endDate);
  } else {
    if (year) {
      conditions.push('tx_year = ?');
      params.push(Number(year));
    }
    if (month) {
      conditions.push('tx_month = ?');
      params.push(Number(month));
    }
    if (day) {
      conditions.push('tx_day = ?');
      params.push(Number(day));
    }
  }
  if (type && (type === 'income' || type === 'expense')) {
    conditions.push('type = ?');
    params.push(type);
  }
  if (search && search.trim()) {
    conditions.push('(title LIKE ? OR category LIKE ? OR bank_name LIKE ? OR receiver_name LIKE ? OR sender_name LIKE ?)');
    const q = `%${search.trim()}%`;
    params.push(q, q, q, q, q);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM transactions ${where} ORDER BY tx_date DESC, tx_time DESC, id DESC`)
    .all(...params);
}

function getDailySummary(dateStr) {
  const parts = parseDateParts(dateStr);
  const rows = db
    .prepare('SELECT * FROM transactions WHERE tx_date = ? ORDER BY tx_time DESC, id DESC')
    .all(parts.dateStr);

  let income = 0;
  let expense = 0;
  for (const r of rows) {
    if (r.type === 'income') income += r.amount;
    else expense += r.amount;
  }
  return {
    date: parts.dateStr,
    income,
    expense,
    net: income - expense,
    count: rows.length,
    transactions: rows,
  };
}

function getMonthlySummary(year, month, cycleStartDay = getCycleStartDay()) {
  const y = Number(year);
  const m = Number(month);
  const { startDate, endDate } = getCycleRange(y, m, cycleStartDay);

  const rows = db
    .prepare('SELECT * FROM transactions WHERE tx_date >= ? AND tx_date <= ?')
    .all(startDate, endDate);

  let totalIncome = 0;
  let totalExpense = 0;
  const dailyMap = {};
  const categoryMap = {};

  // Build ordered date keys from startDate to endDate
  const cur = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  while (cur <= end) {
    const iso = cur.toISOString().slice(0, 10);
    const [, mmStr, ddStr] = iso.split('-');
    dailyMap[iso] = {
      date: iso,
      day: Number(ddStr),
      month: Number(mmStr),
      label: `${Number(ddStr)}/${Number(mmStr)}`,
      income: 0,
      expense: 0,
    };
    cur.setUTCDate(cur.getUTCDate() + 1);
  }

  for (const r of rows) {
    if (r.type === 'income') {
      totalIncome += r.amount;
      if (dailyMap[r.tx_date]) dailyMap[r.tx_date].income += r.amount;
    } else {
      totalExpense += r.amount;
      if (dailyMap[r.tx_date]) dailyMap[r.tx_date].expense += r.amount;
      categoryMap[r.category] = (categoryMap[r.category] || 0) + r.amount;
    }
  }

  const categories = Object.entries(categoryMap)
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total);

  return {
    year: y,
    month: m,
    cycleStartDay,
    startDate,
    endDate,
    totalIncome,
    totalExpense,
    netBalance: totalIncome - totalExpense,
    transactionCount: rows.length,
    daily: Object.values(dailyMap),
    categories,
  };
}

function getYearlySummary(year, cycleStartDay = getCycleStartDay()) {
  const y = Number(year);
  const months = Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    const { startDate, endDate } = getCycleRange(y, m, cycleStartDay);
    const rows = db
      .prepare('SELECT type, SUM(amount) as total FROM transactions WHERE tx_date >= ? AND tx_date <= ? GROUP BY type')
      .all(startDate, endDate);
    let income = 0;
    let expense = 0;
    for (const r of rows) {
      if (r.type === 'income') income = r.total || 0;
      else expense = r.total || 0;
    }
    return { month: m, startDate, endDate, income, expense, net: income - expense };
  });

  return { year: y, cycleStartDay, months };
}

function addRecurringBill(data) {
  const stmt = db.prepare(`
    INSERT INTO recurring_bills (name, amount, due_day, category, remind_days_before, is_active, last_paid_month, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const res = stmt.run(
    String(data.name || 'ค่าใช้จ่ายประจำเดือน').trim(),
    Number(data.amount) || 0,
    Math.max(1, Math.min(31, Number(data.due_day) || 1)),
    String(data.category || 'บิลรายเดือน').trim(),
    Math.max(0, Math.min(30, Number(data.remind_days_before ?? 3))),
    data.is_active === false || data.is_active === 0 ? 0 : 1,
    String(data.last_paid_month || '').trim(),
    String(data.notes || '').trim()
  );
  return db.prepare('SELECT * FROM recurring_bills WHERE id = ?').get(res.lastInsertRowid);
}

function updateRecurringBill(id, data) {
  const existing = db.prepare('SELECT * FROM recurring_bills WHERE id = ?').get(Number(id));
  if (!existing) return null;

  const stmt = db.prepare(`
    UPDATE recurring_bills
    SET name = ?, amount = ?, due_day = ?, category = ?, remind_days_before = ?, is_active = ?, last_paid_month = ?, notes = ?
    WHERE id = ?
  `);
  stmt.run(
    data.name !== undefined ? String(data.name).trim() : existing.name,
    data.amount !== undefined ? Number(data.amount) : existing.amount,
    data.due_day !== undefined ? Math.max(1, Math.min(31, Number(data.due_day))) : existing.due_day,
    data.category !== undefined ? String(data.category).trim() : existing.category,
    data.remind_days_before !== undefined ? Math.max(0, Math.min(30, Number(data.remind_days_before))) : existing.remind_days_before,
    data.is_active !== undefined ? (data.is_active ? 1 : 0) : existing.is_active,
    data.last_paid_month !== undefined ? String(data.last_paid_month).trim() : existing.last_paid_month,
    data.notes !== undefined ? String(data.notes).trim() : existing.notes,
    Number(id)
  );
  return db.prepare('SELECT * FROM recurring_bills WHERE id = ?').get(Number(id));
}

function deleteRecurringBill(id) {
  return db.prepare('DELETE FROM recurring_bills WHERE id = ?').run(Number(id)).changes > 0;
}

function getRecurringBills(year, month) {
  const now = getBangkokDateParts();
  const y = Number(year || now.year);
  const m = Number(month || now.month);
  const targetYm = `${y}-${String(m).padStart(2, '0')}`;
  const daysInMonth = new Date(y, m, 0).getDate();

  const bills = db
    .prepare('SELECT * FROM recurring_bills WHERE is_active = 1 ORDER BY due_day ASC, id ASC')
    .all();

  const todayMidnight = new Date(now.year, now.month - 1, now.day).getTime();

  return bills.map((b) => {
    const actualDueDay = Math.min(b.due_day, daysInMonth);
    const dueDate = new Date(y, m - 1, actualDueDay).getTime();
    const diffDays = Math.round((dueDate - todayMidnight) / (1000 * 60 * 60 * 24));
    const isPaid = b.last_paid_month === targetYm;

    let status = 'normal';
    if (isPaid) status = 'paid';
    else if (diffDays < 0) status = 'overdue';
    else if (diffDays === 0) status = 'due_today';
    else if (diffDays <= b.remind_days_before) status = 'upcoming';

    return {
      ...b,
      actual_due_day: actualDueDay,
      due_date_str: `${y}-${String(m).padStart(2, '0')}-${String(actualDueDay).padStart(2, '0')}`,
      days_until_due: diffDays,
      is_paid_this_month: isPaid,
      status,
    };
  });
}

function getUpcomingBillsForReminder() {
  const now = getBangkokDateParts();
  const bills = getRecurringBills(now.year, now.month);
  return bills.filter(
    (b) => !b.is_paid_this_month && (b.status === 'overdue' || b.status === 'due_today' || b.status === 'upcoming')
  );
}

// Auto-seeding disabled so cleared/production databases stay clean.
function clearAllData() {
  db.exec('DELETE FROM transactions; DELETE FROM recurring_bills;');
}

module.exports = {
  db,
  UPLOADS_DIR,
  getBangkokDateParts,
  addTransaction,
  updateTransaction,
  deleteTransaction,
  getTransactions,
  getDailySummary,
  getMonthlySummary,
  getYearlySummary,
  addRecurringBill,
  updateRecurringBill,
  deleteRecurringBill,
  getRecurringBills,
  getUpcomingBillsForReminder,
  clearAllData,
  getSetting,
  setSetting,
  getCycleStartDay,
  getCycleRange,
  getCurrentCyclePeriod,
  getHomeLoanBase,
  getHomeLoanContract,
  saveHomeLoanContract,
  isHomeLoanTransaction,
  getHomeLoanSummary,
  recordEmailSyncLog,
  getEmailSyncStats,
};
