const cron = require('node-cron');
const { getBangkokDateParts } = require('../db');
const { sendDailySummaryToTelegram } = require('./telegramBot');

function getYesterdayBangkokDateStr() {
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return getBangkokDateParts(yesterday).dateStr;
}

function startScheduler() {
  const dailyCron = process.env.DAILY_SUMMARY_CRON || '0 0 * * *';

  // Midnight (00:00) daily digest only (includes upcoming/overdue monthly bills)
  if (cron.validate(dailyCron)) {
    cron.schedule(
      dailyCron,
      async () => {
        const targetDate = getYesterdayBangkokDateStr();
        console.log(`[Scheduler] กำลังส่งสรุปรายวัน (${targetDate}) เวลา 00:00 น. ไปยัง Telegram...`);
        try {
          const result = await sendDailySummaryToTelegram(targetDate);
          console.log('[Scheduler] ผลลัพธ์การส่งสรุปรายวัน:', result.sent ? 'สำเร็จ' : result.reason);
        } catch (err) {
          console.error('[Scheduler] ส่งสรุปรายวันผิดพลาด:', err.message);
        }
      },
      { timezone: 'Asia/Bangkok' }
    );
    console.log(`[Scheduler] ตั้งเวลาแจ้งเตือนสรุปรายวันทางเดียวเวลา 00:00 น.: "${dailyCron}" (Asia/Bangkok)`);
  }
}

module.exports = { startScheduler };
