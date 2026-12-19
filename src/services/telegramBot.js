const {
  getDailySummary,
  getUpcomingBillsForReminder,
  getSetting,
} = require('../db');

let notifierStatus = {
  connected: false,
  mode: 'one_way_midnight',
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
      lines.push(
        `• <b>${escapeHtml(b.name)}</b> — ฿${formatTHB(b.amount)} (ยังไม่จ่าย • ก่อนวันที่ ${b.actual_due_day} • ${badge})`
      );
    }
  }

  return { text: lines.join('\n'), summary, upcomingBills };
}

async function sendDailySummaryToTelegram(dateStr) {
  const payload = buildDailySummaryText(dateStr);
  const chatId = getChatId();

  if (!getToken() || !chatId) {
    return {
      sent: false,
      reason: !getToken()
        ? 'ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN'
        : 'ยังไม่ได้ตั้งค่า TELEGRAM_CHAT_ID',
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

  await tgApi('sendMessage', {
    chat_id: chatId,
    text: payload.text,
    parse_mode: 'HTML',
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

/**
 * One-way Telegram Notifier init (NO polling, NO interactive commands).
 */
async function initTelegramNotifier() {
  const token = getToken();
  notifierStatus.chatId = getChatId();

  if (!token) {
    console.log('[Telegram] ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN — ข้ามการแจ้งเตือน');
    return;
  }

  try {
    const me = await tgApi('getMe');
    notifierStatus.connected = true;
    notifierStatus.username = `@${me.username}`;
    notifierStatus.error = null;
    // Clear bot slash command menu so chat stays clean (one-way notification only)
    await tgApi('deleteMyCommands', {}).catch(() => {});
    console.log(`[Telegram] โหมดแจ้งเตือนทางเดียวพร้อมใช้งาน (@${me.username} -> Chat ID: ${notifierStatus.chatId || 'ยังไม่ระบุ'})`);
  } catch (err) {
    notifierStatus.connected = false;
    notifierStatus.error = err.message;
    console.error('[Telegram] ตรวจสอบ Token ไม่สำเร็จ:', err.message);
  }
}

function getNotifierStatus() {
  return {
    ...notifierStatus,
    chatId: getChatId(),
    geminiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
    dailyCron: process.env.DAILY_SUMMARY_CRON || '0 0 * * *',
  };
}

module.exports = {
  initTelegramNotifier,
  getNotifierStatus,
  sendDailySummaryToTelegram,
};
