require('dotenv').config();
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const {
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
  getCycleStartDay,
  setSetting,
  getCurrentCyclePeriod,
  getHomeLoanBase,
  saveHomeLoanContract,
  getHomeLoanSummary,
  recordEmailSyncLog,
  getEmailSyncStats,
} = require('./src/db');
const {
  parseSlipImage,
  extractTextFromPdfBuffer,
  parseEmailNotification,
} = require('./src/services/slipParser');
const {
  initTelegramNotifier,
  getNotifierStatus,
  sendDailySummaryToTelegram,
} = require('./src/services/telegramBot');
const { startScheduler } = require('./src/services/scheduler');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const DASHBOARD_PASSWORD = String(process.env.DASHBOARD_PASSWORD || '20012016');
const SESSION_COOKIE_NAME = 'sp_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// In-memory session store & simple login rate limiter
const activeSessions = new Map();
const loginAttempts = new Map();

function parseCookies(cookieHeader = '') {
  const cookies = {};
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function safeCompare(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getSessionFromReq(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;
  const session = activeSessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    activeSessions.delete(token);
    return null;
  }
  return { token, ...session };
}

function requireAuth(req, res, next) {
  if (!getSessionFromReq(req)) {
    return res.status(401).json({ ok: false, error: 'กรุณาใส่รหัสผ่านก่อนเข้าใช้งาน' });
  }
  next();
}

app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// --- Auth Endpoints ---
app.get('/api/auth/me', (req, res) => {
  res.json({ ok: true, authenticated: Boolean(getSessionFromReq(req)) });
});

app.post('/api/auth/login', (req, res) => {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  const attempt = loginAttempts.get(ip) || { count: 0, resetAt: now + 15 * 60 * 1000 };
  if (now > attempt.resetAt) {
    attempt.count = 0;
    attempt.resetAt = now + 15 * 60 * 1000;
  }
  if (attempt.count >= 10) {
    return res.status(429).json({ ok: false, error: 'ใส่รหัสผิดเกินกำหนด กรุณารอสักครู่แล้วลองใหม่' });
  }

  const password = String(req.body?.password || '');
  if (!safeCompare(password, DASHBOARD_PASSWORD)) {
    attempt.count += 1;
    loginAttempts.set(ip, attempt);
    return res.status(401).json({ ok: false, error: 'รหัสผ่านไม่ถูกต้อง' });
  }

  loginAttempts.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  activeSessions.set(token, { createdAt: now, expiresAt: now + SESSION_TTL_MS });

  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${isHttps ? '; Secure' : ''}`
  );
  res.json({ ok: true });
});

app.post('/api/auth/logout', (req, res) => {
  const session = getSessionFromReq(req);
  if (session) activeSessions.delete(session.token);
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  res.json({ ok: true });
});

// --- Real-Time Email Auto-Sync Webhook (Google Apps Script -> Railway) ---
const WEBHOOK_SECRET = String(process.env.WEBHOOK_SECRET || `sp-wh-${DASHBOARD_PASSWORD}`);

app.post('/api/webhook/email-notify', async (req, res) => {
  const {
    messageId = '',
    subject = '',
    from = '',
    body = '',
    date = '',
    attachmentBase64 = '',
    attachmentMime = '',
    attachmentName = '',
  } = req.body || {};

  try {
    const provided = String(req.headers['x-webhook-secret'] || '');
    if (!safeCompare(provided, WEBHOOK_SECRET)) {
      return res.status(401).json({ ok: false, error: 'Invalid webhook secret' });
    }

    const dedupRef = messageId ? `GMAIL-${String(messageId).slice(0, 64)}` : '';
    if (dedupRef) {
      const exists = db.prepare('SELECT id FROM transactions WHERE slip_ref = ?').get(dedupRef);
      if (exists) {
        return res.json({ ok: true, skipped: true, reason: 'duplicate_email', id: exists.id });
      }
    }

    let parsed;
    const isPdf =
      String(attachmentMime).toLowerCase().includes('pdf') ||
      /\.pdf$/i.test(String(attachmentName || ''));
    const isImg = String(attachmentMime).toLowerCase().startsWith('image/');

    if (attachmentBase64 && isPdf) {
      const pdfBuf = Buffer.from(attachmentBase64, 'base64');
      const pdfText = await extractTextFromPdfBuffer(pdfBuf);
      const emailRes = await parseEmailNotification({ subject, from, body, date, pdfText });
      if (!emailRes.is_transaction) {
        recordEmailSyncLog({ message_id: messageId, subject, sender: from, status: 'skipped', reason: 'pdf_not_transaction' });
        return res.json({ ok: true, skipped: true, reason: 'not_a_transaction' });
      }
      parsed = emailRes.parsed;
    } else if (attachmentBase64 && isImg) {
      const buf = Buffer.from(attachmentBase64, 'base64');
      const imgRes = await parseSlipImage(buf, attachmentMime, `${subject} ${body.slice(0, 200)}`);
      if (!imgRes.is_slip || !imgRes.parsed.amount) {
        recordEmailSyncLog({ message_id: messageId, subject, sender: from, status: 'skipped', reason: 'not_a_slip' });
        return res.json({ ok: true, skipped: true, reason: 'not_a_slip' });
      }
      parsed = imgRes.parsed;
    } else {
      const emailRes = await parseEmailNotification({ subject, from, body, date });
      if (!emailRes.is_transaction) {
        recordEmailSyncLog({ message_id: messageId, subject, sender: from, status: 'skipped', reason: 'not_a_transaction' });
        return res.json({ ok: true, skipped: true, reason: 'not_a_transaction' });
      }
      parsed = emailRes.parsed;
    }

    // Smart content-based duplicate check (prevents double-recording statement vs email overlaps)
    const contentDup = db
      .prepare(
        'SELECT id FROM transactions WHERE type = ? AND ABS(amount - ?) < 0.01 AND tx_date = ? AND tx_time = ? LIMIT 1'
      )
      .get(parsed.type, Number(parsed.amount), parsed.tx_date, parsed.tx_time);
    if (contentDup) {
      recordEmailSyncLog({
        message_id: messageId,
        subject,
        sender: from,
        status: 'skipped',
        reason: `duplicate_tx:#${contentDup.id}`,
        tx_id: contentDup.id,
      });
      return res.json({ ok: true, skipped: true, reason: 'duplicate_transaction', id: contentDup.id });
    }

    const saved = addTransaction({
      ...parsed,
      slip_ref: dedupRef || parsed.slip_ref,
      source: 'email',
    });

    recordEmailSyncLog({
      message_id: messageId,
      subject,
      sender: from,
      status: 'synced',
      reason: `${saved.type}:${saved.amount}`,
      tx_id: saved.id,
    });

    res.status(201).json({ ok: true, transaction: saved });
  } catch (err) {
    console.error('[Email Webhook Error]', err);
    recordEmailSyncLog({
      message_id: messageId,
      subject,
      sender: from,
      status: 'error',
      reason: err.message,
    });
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Protect all slip images and API routes below
app.use('/uploads', requireAuth, express.static(UPLOADS_DIR));
app.use('/api', requireAuth);

// --- Status & Dashboard Overview ---
app.get('/api/status', (_req, res) => {
  res.json({
    ok: true,
    now: getBangkokDateParts(),
    cycleStartDay: getCycleStartDay(),
    currentCycle: getCurrentCyclePeriod(),
    bot: getNotifierStatus(),
    emailSync: getEmailSyncStats(),
  });
});

app.post('/api/settings/cycle', (req, res) => {
  const day = Number(req.body?.cycleStartDay);
  if (!Number.isFinite(day) || day < 1 || day > 28) {
    return res.status(400).json({ ok: false, error: 'กรุณาระบุวันตัดรอบระหว่าง 1 ถึง 28' });
  }
  setSetting('cycle_start_day', String(Math.floor(day)));
  res.json({ ok: true, cycleStartDay: getCycleStartDay(), currentCycle: getCurrentCyclePeriod() });
});

app.post('/api/settings/home-loan', (req, res) => {
  const base = Number(req.body?.base);
  if (!Number.isFinite(base) || base <= 0) {
    return res.status(400).json({ ok: false, error: 'กรุณาระบุค่างวดบ้านปกติที่มากกว่า 0' });
  }
  setSetting('home_loan_base', String(base));
  res.json({ ok: true, base: getHomeLoanBase() });
});

app.post('/api/settings/home-loan-contract', (req, res) => {
  try {
    const contract = saveHomeLoanContract(req.body || {});
    res.json({ ok: true, contract });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.get('/api/dashboard', (req, res) => {
  const now = getBangkokDateParts();
  const cycleStartDay = req.query.cycleStartDay
    ? Math.max(1, Math.min(28, Number(req.query.cycleStartDay)))
    : getCycleStartDay();
  const currentCycle = getCurrentCyclePeriod(new Date(), cycleStartDay);
  const year = Number(req.query.year || currentCycle.year);
  const month = Number(req.query.month || currentCycle.month);
  const exactDate = req.query.date ? String(req.query.date) : '';
  const type = req.query.type || '';
  const search = req.query.search || '';

  const monthly = getMonthlySummary(year, month, cycleStartDay);
  let prevM = month - 1;
  let prevY = year;
  if (prevM < 1) {
    prevM = 12;
    prevY -= 1;
  }
  const prevMonthlyRaw = getMonthlySummary(prevY, prevM, cycleStartDay);
  const prevMonthly = {
    year: prevY,
    month: prevM,
    totalIncome: prevMonthlyRaw.totalIncome,
    totalExpense: prevMonthlyRaw.totalExpense,
    netBalance: prevMonthlyRaw.netBalance,
  };
  const yearly = getYearlySummary(year, cycleStartDay);
  const todaySummary = getDailySummary(now.dateStr);
  const transactions = getTransactions({
    startDate: monthly.startDate,
    endDate: monthly.endDate,
    exactDate: exactDate || undefined,
    type,
    search,
  });
  const bills = getRecurringBills(year, month);
  const homeLoan = getHomeLoanSummary(year, month, cycleStartDay);

  res.json({
    ok: true,
    now,
    cycleStartDay,
    currentCycle,
    selected: { year, month, date: exactDate },
    monthly,
    prevMonthly,
    yearly,
    todaySummary,
    transactions,
    bills,
    homeLoan,
  });
});

// --- Transactions (Edit & Delete only; new items auto-sync from Email) ---
app.put('/api/transactions/:id', (req, res) => {
  try {
    const tx = updateTransaction(req.params.id, req.body || {});
    if (!tx) return res.status(404).json({ ok: false, error: 'ไม่พบรายการที่ต้องการแก้ไข' });
    res.json({ ok: true, transaction: tx });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.delete('/api/transactions/:id', (req, res) => {
  const deleted = deleteTransaction(req.params.id);
  if (!deleted) return res.status(404).json({ ok: false, error: 'ไม่พบรายการที่ต้องการลบ' });
  res.json({ ok: true });
});

// --- Recurring Monthly Bills ---
app.get('/api/bills', (req, res) => {
  const now = getBangkokDateParts();
  const year = Number(req.query.year || now.year);
  const month = Number(req.query.month || now.month);
  res.json({ ok: true, bills: getRecurringBills(year, month) });
});

app.post('/api/bills', (req, res) => {
  try {
    const bill = addRecurringBill(req.body);
    res.status(201).json({ ok: true, bill });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.put('/api/bills/:id', (req, res) => {
  try {
    const bill = updateRecurringBill(req.params.id, req.body);
    if (!bill) return res.status(404).json({ ok: false, error: 'ไม่พบบิลที่ต้องการแก้ไข' });
    res.json({ ok: true, bill });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

app.post('/api/bills/:id/toggle-paid', (req, res) => {
  const now = getBangkokDateParts();
  const year = Number(req.body.year || now.year);
  const month = Number(req.body.month || now.month);
  const targetYm = `${year}-${String(month).padStart(2, '0')}`;

  const bills = getRecurringBills(year, month);
  const target = bills.find((b) => b.id === Number(req.params.id));
  if (!target) return res.status(404).json({ ok: false, error: 'ไม่พบบิลที่ต้องการ' });

  const nextPaidMonth = target.is_paid_this_month ? '' : targetYm;
  const updated = updateRecurringBill(target.id, { last_paid_month: nextPaidMonth });
  res.json({ ok: true, bill: updated, is_paid_this_month: nextPaidMonth === targetYm });
});

app.delete('/api/bills/:id', (req, res) => {
  const deleted = deleteRecurringBill(req.params.id);
  if (!deleted) return res.status(404).json({ ok: false, error: 'ไม่พบบิลที่ต้องการลบ' });
  res.json({ ok: true });
});

// --- Backup Export / Import (JSON) ---
app.get('/api/backup/export', (_req, res) => {
  const transactions = db.prepare('SELECT * FROM transactions ORDER BY id ASC').all();
  const recurring_bills = db.prepare('SELECT * FROM recurring_bills ORDER BY id ASC').all();
  const settings = db.prepare('SELECT * FROM settings').all();
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    transactions,
    recurring_bills,
    settings,
  };
  res.setHeader('Content-Disposition', 'attachment; filename="slippulse-backup.json"');
  res.json(payload);
});

app.post('/api/backup/import', (req, res) => {
  try {
    const body = req.body || {};
    const txs = Array.isArray(body.transactions) ? body.transactions : [];
    const bills = Array.isArray(body.recurring_bills) ? body.recurring_bills : [];
    const settings = Array.isArray(body.settings) ? body.settings : [];
    const replace = body.replace !== false;

    const insertTx = db.prepare(`
      INSERT INTO transactions (
        type, amount, title, category, bank_name, sender_name, receiver_name,
        slip_ref, slip_image_url, source, tx_date, tx_time, tx_year, tx_month, tx_day, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertBill = db.prepare(`
      INSERT INTO recurring_bills (name, amount, due_day, category, remind_days_before, is_active, last_paid_month, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const upsertSetting = db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );

    db.exec('BEGIN');
    try {
      if (replace) {
        db.exec('DELETE FROM transactions; DELETE FROM recurring_bills;');
      }
      for (const tx of txs) {
        insertTx.run(
          tx.type === 'income' ? 'income' : 'expense',
          Number(tx.amount) || 0,
          String(tx.title || ''),
          String(tx.category || 'อื่นๆ'),
          String(tx.bank_name || ''),
          String(tx.sender_name || ''),
          String(tx.receiver_name || ''),
          String(tx.slip_ref || ''),
          String(tx.slip_image_url || ''),
          String(tx.source || 'import'),
          String(tx.tx_date || ''),
          String(tx.tx_time || '00:00'),
          Number(tx.tx_year) || 2026,
          Number(tx.tx_month) || 1,
          Number(tx.tx_day) || 1,
          String(tx.notes || '')
        );
      }
      for (const b of bills) {
        insertBill.run(
          String(b.name || ''),
          Number(b.amount) || 0,
          Number(b.due_day) || 1,
          String(b.category || 'บิลรายเดือน'),
          Number(b.remind_days_before ?? 3),
          b.is_active ? 1 : 0,
          String(b.last_paid_month || ''),
          String(b.notes || '')
        );
      }
      for (const s of settings) {
        if (s.key) upsertSetting.run(String(s.key), String(s.value ?? ''));
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    res.json({ ok: true, importedTransactions: txs.length, importedBills: bills.length });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// --- Telegram One-Way Midnight Digest Trigger (Manual Test) ---
app.post('/api/notify/test-daily', async (req, res) => {
  try {
    const now = getBangkokDateParts();
    const dateStr = req.body?.date || now.dateStr;
    const result = await sendDailySummaryToTelegram(dateStr);
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`\n🚀 SlipPulse Dashboard ทำงานแล้วที่: http://localhost:${PORT}\n`);
  initTelegramNotifier();
  startScheduler();
});
