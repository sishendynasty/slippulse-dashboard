const fs = require('node:fs');
const path = require('node:path');
const {
  UPLOADS_DIR,
  getBangkokDateParts,
  addTransaction,
  deleteTransaction,
  getTransactions,
  getDailySummary,
  getMonthlySummary,
  getRecurringBills,
  getUpcomingBillsForReminder,
  updateRecurringBill,
  getCurrentCyclePeriod,
  getHomeLoanSummary,
  getSetting,
  setSetting,
} = require('../db');
const { parseSlipImage } = require('./slipParser');

let pollingActive = false;
let lastUpdateId = 0;
let botStatus = {
  connected: false,
  username: null,
  chatId: '',
  error: null,
};

function getToken() {
  return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

function getChatId() {
  const fromEnv = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (fromEnv) return fromEnv;
  return getSetting('telegram_chat_id', '');
}

function formatTHB(num) {
  return Number(num || 0).toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function tgApi(method, body = {}) {
  const token = getToken();
  if (!token) throw new Error('ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN');
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!json.ok) {
    throw new Error(json.description || `Telegram API error (${method})`);
  }
  return json.result;
}

async function sendMessage(chatId, text, extra = {}) {
  return tgApi('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    ...extra,
  });
}

function guessCategoryFromText(type, title = '') {
  const t = String(title).toLowerCase();
  if (type === 'income') {
    if (t.includes('เงินเดือน') || t.includes('salary')) return 'เงินเดือน';
    if (t.includes('โบนัส') || t.includes('ฟรีแลนซ์') || t.includes('freelance') || t.includes('เสริม')) return 'รายได้เสริม';
    return 'รายรับอื่นๆ';
  }
  if (t.includes('ข้าว') || t.includes('อาหาร') || t.includes('กาแฟ') || t.includes('ชา') || t.includes('กิน') || t.includes('น้ำ')) return 'อาหารและเครื่องดื่ม';
  if (t.includes('น้ำมัน') || t.includes('รถ') || t.includes('grab') || t.includes('เดินทาง') || t.includes('ทางด่วน') || t.includes('bts') || t.includes('mrt')) return 'เดินทาง';
  if (t.includes('เช่า') || t.includes('คอนโด') || t.includes('ห้อง') || t.includes('บ้าน')) return 'ที่อยู่อาศัย';
  if (t.includes('ไฟ') || t.includes('ประปา') || t.includes('เน็ต') || t.includes('โทร') || t.includes('บิล')) return 'บิลและสาธารณูปโภค';
  if (t.includes('ช้อป') || t.includes('shopee') || t.includes('lazada') || t.includes('ซื้อ')) return 'ช้อปปิ้ง';
  if (t.includes('ยา') || t.includes('หมอ') || t.includes('โรงพยาบาล')) return 'สุขภาพ';
  if (t.includes('netflix') || t.includes('youtube') || t.includes('spotify') || t.includes('หนัง') || t.includes('เกม')) return 'สมาชิก/บันเทิง';
  return 'อื่นๆ';
}

function parseQuickCommand(content) {
  const incomeMatch = content.match(/^(?:\/in|!รับ|รับ|\+)\s*([\d,]+(?:\.\d{1,2})?)(?:\s+(.*))?$/i);
  if (incomeMatch) {
    const amount = Number(incomeMatch[1].replace(/,/g, ''));
    if (amount > 0) {
      const title = (incomeMatch[2] || '').trim() || 'รายรับ (บันทึกผ่าน Telegram)';
      return { type: 'income', amount, title };
    }
  }
  const expenseMatch = content.match(/^(?:\/out|!จ่าย|จ่าย|-)\s*([\d,]+(?:\.\d{1,2})?)(?:\s+(.*))?$/i);
  if (expenseMatch) {
    const amount = Number(expenseMatch[1].replace(/,/g, ''));
    if (amount > 0) {
      const title = (expenseMatch[2] || '').trim() || 'รายจ่าย (บันทึกผ่าน Telegram)';
      return { type: 'expense', amount, title };
    }
  }
  return null;
}

function buildDailySummaryText(dateStr) {
  const summary = getDailySummary(dateStr);
  const upcomingBills = getUpcomingBillsForReminder();

  const lines = [
    `📊 <b>สรุปรายรับ-รายจ่ายประจำวัน (${summary.date})</b>`,
    ``,
    `🟢 รายรับวันนี้: <b>฿${formatTHB(summary.income)}</b>`,
    `🔴 รายจ่ายวันนี้: <b>฿${formatTHB(summary.expense)}</b>`,
    `💰 สุทธิวันนี้: <b>${summary.net >= 0 ? '+' : ''}฿${formatTHB(summary.net)}</b>`,
    `🧾 จำนวนรายการ: ${summary.count} รายการ`,
  ];

  if (upcomingBills.length > 0) {
    lines.push(``, `⏰ <b>บิลประจำเดือนที่ต้องจ่าย:</b>`);
    for (const b of upcomingBills) {
      let badge = `อีก ${b.days_until_due} วัน`;
      if (b.status === 'overdue') badge = `เกินกำหนด ${Math.abs(b.days_until_due)} วัน!`;
      else if (b.status === 'due_today') badge = 'ครบกำหนดวันนี้!';
      lines.push(`• <b>${escapeHtml(b.name)}</b> — ฿${formatTHB(b.amount)} (ก่อนวันที่ ${b.actual_due_day} • ${badge})`);
    }
  }

  return { text: lines.join('\n'), summary, upcomingBills };
}

function buildMonthlySummaryText() {
  const cycle = getCurrentCyclePeriod();
  const m = getMonthlySummary(cycle.year, cycle.month);
  return [
    `📅 <b>สรุปรอบเดือน ${m.month}/${m.year}</b>`,
    `<i>(${m.startDate} ถึง ${m.endDate})</i>`,
    ``,
    `🟢 รายรับรวม: <b>฿${formatTHB(m.totalIncome)}</b>`,
    `🔴 รายจ่ายรวม: <b>฿${formatTHB(m.totalExpense)}</b>`,
    `💰 คงเหลือสุทธิ: <b>${m.netBalance >= 0 ? '+' : ''}฿${formatTHB(m.netBalance)}</b>`,
    `🧾 ทั้งหมด: ${m.transactionCount} รายการ`,
  ].join('\n');
}

function buildHomeLoanText() {
  const now = getBangkokDateParts();
  const h = getHomeLoanSummary(now.year, now.month);
  const lines = [
    `🏠 <b>สรุปค่าบ้าน ธอส (GHB)</b>`,
    `• ค่างวดปกติ: <b>฿${formatTHB(h.base)}</b> / เดือน (ไม่เกินวันสุดท้ายของเดือน)`,
    `• งวดเดือนนี้ (${now.month}/${now.year}): ${
      h.cyclePaidDone
        ? `✅ โอนแล้ว <b>฿${formatTHB(h.cyclePaid)}</b> (ทบ <b>${h.cycleExtra >= 0 ? '+' : ''}฿${formatTHB(h.cycleExtra)}</b>)`
        : `⏳ ยังไม่ได้โอน (ครบกำหนดไม่เกิน ${h.dueDateStr})`
    }`,
    ``,
    `💰 <b>ยอดทบสะสมทั้งหมด:</b> <b>${h.totalExtraAll >= 0 ? '+' : ''}฿${formatTHB(h.totalExtraAll)}</b>`,
    `📊 จ่ายค่าบ้านสะสมทั้งหมด: ฿${formatTHB(h.totalPaidAll)} (${h.paymentCount} งวด)`,
  ];
  if (h.history.length > 0) {
    lines.push('', '<b>ประวัติล่าสุด:</b>');
    for (const item of h.history.slice(0, 6)) {
      lines.push(
        `• ${item.tx_date} — ฿${formatTHB(item.amount)} (ทบ ${item.extra >= 0 ? '+' : ''}฿${formatTHB(item.extra)})`
      );
    }
  }
  return lines.join('\n');
}

function buildBillsMessage() {
  const cycle = getCurrentCyclePeriod();
  const bills = getRecurringBills(cycle.year, cycle.month);
  if (bills.length === 0) {
    return { text: '📋 ยังไม่มีรายการค่าใช้จ่ายประจำเดือนครับ (เพิ่มได้ในหน้า Dashboard)', reply_markup: undefined };
  }

  const lines = [`📋 <b>ค่าใช้จ่ายประจำเดือน ${cycle.month}/${cycle.year}</b>`, ''];
  const buttons = [];

  for (const b of bills) {
    const icon = b.is_paid_this_month ? '✅' : b.status === 'overdue' ? '🚨' : b.status === 'due_today' ? '🔴' : '⏳';
    const label = b.is_paid_this_month ? '<b>จ่ายแล้ว</b>' : `<b>ยังไม่จ่าย</b> • ก่อนวันที่ ${b.actual_due_day}`;
    lines.push(`${icon} <b>${escapeHtml(b.name)}</b> — ฿${formatTHB(b.amount)} (${label})`);
    if (!b.is_paid_this_month) {
      buttons.push([{ text: `👆 กดเมื่อจ่ายแล้ว: ${b.name} (฿${formatTHB(b.amount)})`, callback_data: `pay_bill:${b.id}` }]);
    }
  }

  return {
    text: lines.join('\n'),
    reply_markup: buttons.length ? { inline_keyboard: buttons } : undefined,
  };
}

async function sendDailySummaryToTelegram(dateStr) {
  const payload = buildDailySummaryText(dateStr);
  const chatId = getChatId();

  if (!botStatus.connected || !chatId) {
    return {
      sent: false,
      reason: !botStatus.connected
        ? 'Telegram Bot ยังไม่ได้เชื่อมต่อ (กรุณาใส่ TELEGRAM_BOT_TOKEN ใน .env)'
        : 'ยังไม่มี Chat ID (กรุณาทัก /start ไปหาบอทใน Telegram 1 ครั้ง)',
      preview: {
        date: payload.summary.date,
        income: payload.summary.income,
        expense: payload.summary.expense,
        net: payload.summary.net,
        count: payload.summary.count,
        upcomingBills: payload.upcomingBills,
      },
    };
  }

  await sendMessage(chatId, payload.text, {
    reply_markup: {
      inline_keyboard: [[{ text: '📅 ดูสรุปรอบเดือนนี้', callback_data: 'cmd_month' }, { text: '📋 ดูบิลประจำเดือน', callback_data: 'cmd_bills' }]],
    },
  });

  return {
    sent: true,
    preview: {
      date: payload.summary.date,
      income: payload.summary.income,
      expense: payload.summary.expense,
      net: payload.summary.net,
      count: payload.summary.count,
      upcomingBills: payload.upcomingBills,
    },
  };
}

async function sendBillReminderToTelegram() {
  const upcomingBills = getUpcomingBillsForReminder();
  if (upcomingBills.length === 0) {
    return { sent: false, reason: 'ไม่มีบิลที่ใกล้ครบกำหนดหรือค้างชำระในขณะนี้' };
  }

  const chatId = getChatId();
  if (!botStatus.connected || !chatId) {
    return { sent: false, reason: 'Telegram Bot ยังไม่ได้เชื่อมต่อหรือยังไม่ได้ทัก /start หาบอท' };
  }

  const lines = ['🔔 <b>แจ้งเตือนค่าใช้จ่ายประจำเดือนที่ใกล้ครบกำหนด</b>', ''];
  const buttons = [];
  let totalDue = 0;

  for (const b of upcomingBills) {
    totalDue += b.amount;
    let icon = '🟡';
    let statusText = `อีก ${b.days_until_due} วัน`;
    if (b.status === 'overdue') {
      icon = '🚨';
      statusText = `เกินกำหนด ${Math.abs(b.days_until_due)} วัน`;
    } else if (b.status === 'due_today') {
      icon = '🔴';
      statusText = 'ครบกำหนดวันนี้!';
    }
    lines.push(`${icon} <b>${escapeHtml(b.name)}</b> — <b>฿${formatTHB(b.amount)}</b>\n   └ จ่ายก่อนวันที่ ${b.actual_due_day} (${statusText})`);
    buttons.push([{ text: `✅ กดยืนยันว่าจ่ายแล้ว: ${b.name}`, callback_data: `pay_bill:${b.id}` }]);
  }

  lines.push('', `💰 ยอดรวมที่ต้องชำระ: <b>฿${formatTHB(totalDue)}</b> (${upcomingBills.length} รายการ)`);

  await sendMessage(chatId, lines.join('\n'), {
    reply_markup: { inline_keyboard: buttons },
  });

  return { sent: true, upcomingBills };
}

async function handleSlipPhoto(msg) {
  const chatId = msg.chat.id;
  const photos = msg.photo || [];
  const largest = photos[photos.length - 1];
  const fileId = largest ? largest.file_id : msg.document?.file_id;
  if (!fileId) return;

  const waitMsg = await sendMessage(chatId, '⏳ กำลังอ่านข้อมูลจากสลิปด้วย Gemini AI...');

  try {
    const fileInfo = await tgApi('getFile', { file_id: fileId });
    const fileUrl = `https://api.telegram.org/file/bot${getToken()}/${fileInfo.file_path}`;
    const res = await fetch(fileUrl);
    if (!res.ok) throw new Error('ดาวน์โหลดรูปสลิปจาก Telegram ไม่สำเร็จ');

    const buffer = Buffer.from(await res.arrayBuffer());
    const ext = path.extname(fileInfo.file_path || '.jpg') || '.jpg';
    const filename = `tg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}${ext}`;
    fs.writeFileSync(path.join(UPLOADS_DIR, filename), buffer);

    const mimeType = ext.toLowerCase().includes('png') ? 'image/png' : 'image/jpeg';
    const parsedResult = await parseSlipImage(buffer, mimeType, msg.caption || '');

    const saved = addTransaction({
      ...parsedResult.parsed,
      slip_image_url: `/uploads/${filename}`,
      source: 'telegram',
    });

    const todaySummary = getDailySummary(saved.tx_date);
    const isIncome = saved.type === 'income';
    const homeLines = [];
    if (saved.homeLoan) {
      const cycle = getCurrentCyclePeriod();
      const h = getHomeLoanSummary(cycle.year, cycle.month);
      homeLines.push(
        ``,
        `🏠 <b>หักค่าบ้าน ธอส อัตโนมัติแล้ว!</b>`,
        `• ค่างวดปกติ: ฿${formatTHB(saved.homeLoan.base)}`,
        `• ยอดทบรอบนี้: <b>${saved.homeLoan.extra >= 0 ? '+' : ''}฿${formatTHB(saved.homeLoan.extra)}</b>`,
        `• ยอดทบสะสมทั้งหมด: <b>${h.totalExtraAll >= 0 ? '+' : ''}฿${formatTHB(h.totalExtraAll)}</b> (${h.paymentCount} งวด)`
      );
      if (saved.homeLoan.markedBill) {
        homeLines.push(`• ติ๊กจ่ายบิล "${escapeHtml(saved.homeLoan.markedBill)}" ให้แล้ว ✅`);
      }
    }

    const replyText = [
      isIncome ? '🟢 <b>บันทึกรายรับจากสลิปเรียบร้อย</b>' : '🔴 <b>บันทึกรายจ่ายจากสลิปเรียบร้อย</b>',
      ``,
      `📌 รายการ: <b>${escapeHtml(saved.title)}</b>`,
      `💵 จำนวนเงิน: <b>${isIncome ? '+' : '-'}฿${formatTHB(saved.amount)}</b>`,
      `🏷️ หมวดหมู่: ${escapeHtml(saved.category)}`,
      `🏦 ธนาคาร: ${escapeHtml(saved.bank_name || '-')}`,
      `🕒 วัน/เวลา: ${saved.tx_date} ${saved.tx_time} น.`,
      ...homeLines,
      ``,
      `📊 <b>สรุปวันที่ ${saved.tx_date}</b>`,
      `รับ ฿${formatTHB(todaySummary.income)} | จ่าย ฿${formatTHB(todaySummary.expense)} | สุทธิ <b>${todaySummary.net >= 0 ? '+' : ''}฿${formatTHB(todaySummary.net)}</b>`,
    ].join('\n');

    await tgApi('editMessageText', {
      chat_id: chatId,
      message_id: waitMsg.message_id,
      text: replyText,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '🗑️ ลบรายการนี้', callback_data: `del_tx:${saved.id}` },
            { text: '📅 สรุปรอบเดือนนี้', callback_data: 'cmd_month' },
          ],
        ],
      },
    });
  } catch (err) {
    console.error('[Telegram Slip Error]', err);
    await tgApi('editMessageText', {
      chat_id: chatId,
      message_id: waitMsg.message_id,
      text: `❌ อ่านสลิปไม่สำเร็จ: ${escapeHtml(err.message)}`,
    });
  }
}

async function handleCallbackQuery(cb) {
  const chatId = cb.message?.chat?.id;
  const data = cb.data || '';
  if (!chatId) return;

  try {
    if (data.startsWith('del_tx:')) {
      const txId = Number(data.split(':')[1]);
      const ok = deleteTransaction(txId);
      await tgApi('answerCallbackQuery', {
        callback_query_id: cb.id,
        text: ok ? 'ลบรายการเรียบร้อยแล้ว 🗑️' : 'ไม่พบรายการ (อาจถูกลบไปแล้ว)',
      });
      if (ok) {
        await sendMessage(chatId, `🗑️ ลบรายการเรียบร้อยแล้วครับ`);
      }
    } else if (data.startsWith('pay_bill:')) {
      const billId = Number(data.split(':')[1]);
      const cycle = getCurrentCyclePeriod();
      const targetYm = `${cycle.year}-${String(cycle.month).padStart(2, '0')}`;
      const updated = updateRecurringBill(billId, { last_paid_month: targetYm });
      await tgApi('answerCallbackQuery', {
        callback_query_id: cb.id,
        text: updated ? `บันทึกว่าจ่าย ${updated.name} แล้ว ✅` : 'ไม่พบบิล',
      });
      if (updated) {
        await sendMessage(chatId, `✅ บันทึกว่าจ่าย <b>${escapeHtml(updated.name)}</b> (฿${formatTHB(updated.amount)}) รอบเดือน ${targetYm} แล้วครับ!`);
      }
    } else if (data === 'cmd_today') {
      await tgApi('answerCallbackQuery', { callback_query_id: cb.id });
      const { text } = buildDailySummaryText(getBangkokDateParts().dateStr);
      await sendMessage(chatId, text);
    } else if (data === 'cmd_month') {
      await tgApi('answerCallbackQuery', { callback_query_id: cb.id });
      await sendMessage(chatId, buildMonthlySummaryText());
    } else if (data === 'cmd_bills') {
      await tgApi('answerCallbackQuery', { callback_query_id: cb.id });
      const b = buildBillsMessage();
      await sendMessage(chatId, b.text, { reply_markup: b.reply_markup });
    }
  } catch (err) {
    console.error('[Telegram Callback Error]', err.message);
  }
}

async function handleMessage(msg) {
  const chatId = String(msg.chat.id);
  const allowedChatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (allowedChatId && chatId !== allowedChatId) return;

  // Auto-save chat ID on first interaction so 00:00 cron knows where to send!
  if (!getChatId()) {
    setSetting('telegram_chat_id', chatId);
    botStatus.chatId = chatId;
    console.log(`[Telegram] บันทึก Chat ID อัตโนมัติ: ${chatId}`);
  }

  // 1. Photo or image document (payment slip)
  if ((msg.photo && msg.photo.length > 0) || (msg.document && (msg.document.mime_type || '').startsWith('image/'))) {
    await handleSlipPhoto(msg);
    return;
  }

  const content = (msg.text || '').trim();
  if (!content) return;
  const now = getBangkokDateParts();

  // 2. Quick income/expense command
  const quickTx = parseQuickCommand(content);
  if (quickTx) {
    const category = guessCategoryFromText(quickTx.type, quickTx.title);
    const saved = addTransaction({
      type: quickTx.type,
      amount: quickTx.amount,
      title: quickTx.title,
      category,
      bank_name: 'Telegram',
      source: 'telegram',
      tx_date: now.dateStr,
      tx_time: now.timeStr,
    });

    const todaySummary = getDailySummary(saved.tx_date);
    const isIncome = saved.type === 'income';
    const text = [
      isIncome ? '🟢 <b>บันทึกรายรับเรียบร้อย</b>' : '🔴 <b>บันทึกรายจ่ายเรียบร้อย</b>',
      ``,
      `📌 รายการ: <b>${escapeHtml(saved.title)}</b>`,
      `💵 จำนวนเงิน: <b>${isIncome ? '+' : '-'}฿${formatTHB(saved.amount)}</b>`,
      `🏷️ หมวดหมู่: ${escapeHtml(saved.category)}`,
      `🕒 วัน/เวลา: ${saved.tx_date} ${saved.tx_time} น.`,
      ``,
      `📊 <b>สรุปวันนี้ (${saved.tx_date})</b>`,
      `รับ ฿${formatTHB(todaySummary.income)} | จ่าย ฿${formatTHB(todaySummary.expense)} | สุทธิ <b>${todaySummary.net >= 0 ? '+' : ''}฿${formatTHB(todaySummary.net)}</b>`,
    ].join('\n');

    await sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: '🗑️ ลบรายการนี้', callback_data: `del_tx:${saved.id}` },
            { text: '📅 สรุปรอบเดือนนี้', callback_data: 'cmd_month' },
          ],
        ],
      },
    });
    return;
  }

  // 3. Standard commands
  if (content === '/start' || content === '/help' || content === '!ช่วย') {
    const helpText = [
      `👋 <b>ยินดีต้อนรับสู่ SlipPulse Bot!</b>`,
      `เชื่อมต่อ Chat ID: <code>${chatId}</code> เรียบร้อยแล้ว ✅`,
      ``,
      `📌 <b>วิธีใช้งาน:</b>`,
      `• <b>ส่งรูปสลิป</b> เข้าแชทนี้ บอทจะอ่านยอดเงินและวันที่ให้อัตโนมัติ (ใส่แคปชั่น <code>รายรับ</code> หากเป็นเงินเข้า)`,
      `• <b>บันทึกรายรับด่วน:</b> <code>+50000 เงินเดือน</code> หรือ <code>!รับ 50000 เงินเดือน</code>`,
      `• <b>บันทึกรายจ่ายด่วน:</b> <code>-65 กาแฟ</code> หรือ <code>!จ่าย 65 กาแฟ</code>`,
      `• <code>/today</code> — สรุปรายรับ-รายจ่ายวันนี้`,
      `• <code>/month</code> — สรุปรอบเงินเดือนปัจจุบัน (24–23)`,
      `• <code>/bills</code> — ดูบิลประจำเดือนและกดติ๊กจ่ายแล้ว`,
      `• <code>/undo</code> — ลบรายการล่าสุด`,
      ``,
      `⏰ ระบบจะส่งสรุปยอดอัตโนมัติทุกคืนเวลา <b>00:00 น.</b>`,
    ].join('\n');

    await sendMessage(chatId, helpText, {
      reply_markup: {
        inline_keyboard: [
          [
            { text: '📊 สรุปวันนี้', callback_data: 'cmd_today' },
            { text: '📅 สรุปรอบเดือนนี้', callback_data: 'cmd_month' },
          ],
          [{ text: '📋 บิลประจำเดือน', callback_data: 'cmd_bills' }],
        ],
      },
    });
  } else if (content === '/today' || content === '!สรุป') {
    const { text } = buildDailySummaryText(now.dateStr);
    await sendMessage(chatId, text);
  } else if (content === '/month' || content === '!เดือนนี้') {
    await sendMessage(chatId, buildMonthlySummaryText());
  } else if (content === '/bills' || content === '!บิล') {
    const b = buildBillsMessage();
    await sendMessage(chatId, b.text, { reply_markup: b.reply_markup });
  } else if (content === '/home' || content === '!บ้าน') {
    await sendMessage(chatId, buildHomeLoanText());
  } else if (content === '/undo' || content === '!ลบ') {
    const latest = getTransactions()[0];
    if (!latest) {
      await sendMessage(chatId, 'ไม่มีรายการให้ลบครับ');
      return;
    }
    deleteTransaction(latest.id);
    await sendMessage(
      chatId,
      `🗑️ ลบรายการล่าสุดแล้ว: <b>${escapeHtml(latest.title)}</b> (${latest.type === 'income' ? '+' : '-'}฿${formatTHB(latest.amount)})`
    );
  } else if (content === '/id') {
    await sendMessage(chatId, `🆔 Chat ID ของคุณคือ: <code>${chatId}</code>`);
  }
}

async function pollLoop() {
  while (pollingActive) {
    try {
      const updates = await tgApi('getUpdates', {
        offset: lastUpdateId + 1,
        timeout: 25,
        allowed_updates: ['message', 'callback_query'],
      });

      for (const u of updates) {
        lastUpdateId = u.update_id;
        if (u.message) {
          handleMessage(u.message).catch((e) => console.error('[Telegram Msg Err]', e.message));
        } else if (u.callback_query) {
          handleCallbackQuery(u.callback_query).catch((e) => console.error('[Telegram CB Err]', e.message));
        }
      }
    } catch (err) {
      if (pollingActive) {
        console.error('[Telegram Polling Error]', err.message);
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
  }
}

async function startTelegramBot() {
  const token = getToken();
  botStatus.chatId = getChatId();

  if (!token) {
    console.log('[Telegram] ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN — ข้ามการเชื่อมต่อบอท (ใช้งาน Web Dashboard ได้ตามปกติ)');
    return;
  }

  try {
    const me = await tgApi('getMe');
    botStatus.connected = true;
    botStatus.username = `@${me.username}`;
    botStatus.error = null;
    console.log(`[Telegram] เชื่อมต่อบอทสำเร็จในชื่อ @${me.username}`);

    // Register slash commands menu in Telegram
    await tgApi('setMyCommands', {
      commands: [
        { command: 'today', description: 'สรุปรายรับ-รายจ่ายวันนี้' },
        { command: 'month', description: 'สรุปรอบเงินเดือนปัจจุบัน (24-23)' },
        { command: 'home', description: 'สรุปค่าบ้าน ธอส และยอดทบสะสม' },
        { command: 'bills', description: 'ดูบิลประจำเดือนและกดจ่ายแล้ว' },
        { command: 'undo', description: 'ลบรายการล่าสุด' },
        { command: 'help', description: 'วิธีใช้งานและคำสั่งทั้งหมด' },
      ],
    }).catch(() => {});

    pollingActive = true;
    pollLoop();
  } catch (err) {
    botStatus.connected = false;
    botStatus.error = err.message;
    console.error('[Telegram] เชื่อมต่อไม่สำเร็จ:', err.message);
  }
}

function getBotStatus() {
  return {
    ...botStatus,
    chatId: getChatId(),
    geminiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    dailyCron: process.env.DAILY_SUMMARY_CRON || '0 0 * * *',
    billCron: process.env.BILL_REMINDER_CRON || '0 9 * * *',
  };
}

async function notifyAutoRecordedTransaction(saved, sourceLabel = 'Email Auto-Sync') {
  const chatId = getChatId();
  if (!botStatus.connected || !chatId) return false;

  const todaySummary = getDailySummary(saved.tx_date);
  const isIncome = saved.type === 'income';
  const homeLines = [];
  if (saved.homeLoan) {
    const now = getBangkokDateParts();
    const h = getHomeLoanSummary(now.year, now.month);
    homeLines.push(
      ``,
      `🏠 <b>หักค่าบ้าน ธอส อัตโนมัติแล้ว!</b>`,
      `• ค่างวดปกติ: ฿${formatTHB(saved.homeLoan.base)}`,
      `• ยอดทบรอบนี้: <b>${saved.homeLoan.extra >= 0 ? '+' : ''}฿${formatTHB(saved.homeLoan.extra)}</b>`,
      `• ยอดทบสะสมทั้งหมด: <b>${h.totalExtraAll >= 0 ? '+' : ''}฿${formatTHB(h.totalExtraAll)}</b> (${h.paymentCount} งวด)`
    );
  }

  const text = [
    isIncome
      ? `🟢 <b>บันทึกรายรับอัตโนมัติ (${escapeHtml(sourceLabel)})</b>`
      : `🔴 <b>บันทึกรายจ่ายอัตโนมัติ (${escapeHtml(sourceLabel)})</b>`,
    ``,
    `📌 รายการ: <b>${escapeHtml(saved.title)}</b>`,
    `💵 จำนวนเงิน: <b>${isIncome ? '+' : '-'}฿${formatTHB(saved.amount)}</b>`,
    `🏷️ หมวดหมู่: ${escapeHtml(saved.category)}`,
    `🏦 ช่องทาง: ${escapeHtml(saved.bank_name || '-')}`,
    `🕒 วัน/เวลา: ${saved.tx_date} ${saved.tx_time} น.`,
    ...homeLines,
    ``,
    `📊 <b>สรุปวันนี้ (${saved.tx_date})</b>`,
    `รับ ฿${formatTHB(todaySummary.income)} | จ่าย ฿${formatTHB(todaySummary.expense)} | สุทธิ <b>${todaySummary.net >= 0 ? '+' : ''}฿${formatTHB(todaySummary.net)}</b>`,
  ].join('\n');

  await sendMessage(chatId, text, {
    reply_markup: {
      inline_keyboard: [
        [
          { text: '🗑️ ลบรายการนี้', callback_data: `del_tx:${saved.id}` },
          { text: '📅 สรุปรอบเดือนนี้', callback_data: 'cmd_month' },
        ],
      ],
    },
  });
  return true;
}

module.exports = {
  startTelegramBot,
  getBotStatus,
  sendDailySummaryToTelegram,
  sendBillReminderToTelegram,
  notifyAutoRecordedTransaction,
};
