const cron = require('node-cron');
const { getBangkokDateParts } = require('../db');
const { sendDailySummaryToTelegram, sendBillReminderToTelegram } = require('./telegramBot');

function getYesterdayBangkokDateStr() {
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return getBangkokDateParts(yesterday).dateStr;
}

function startScheduler() {
  const dailyCron = process.env.DAILY_SUMMARY_CRON || '0 0 * * *';
  const billCron = process.env.BILL_REMINDER_CRON || '0 9 * * *';

  // Midnight (00:00) daily summary of the day that just finished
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
    console.log(`[Scheduler] ตั้งเวลาแจ้งเตือนสรุปรายวันอัตโนมัติ: "${dailyCron}" (Asia/Bangkok)`);
  }

  // Morning (09:00) recurring bill reminder if any bills are due soon / overdue
  if (cron.validate(billCron)) {
    cron.schedule(
      billCron,
      async () => {
        console.log('[Scheduler] กำลังตรวจสอบค่าใช้จ่ายประจำเดือนที่ใกล้ครบกำหนด...');
        try {
          const result = await sendBillReminderToTelegram();
          console.log('[Scheduler] ผลลัพธ์แจ้งเตือนบิล:', result.sent ? 'ส่งแจ้งเตือนแล้ว' : result.reason);
        } catch (err) {
          console.error('[Scheduler] แจ้งเตือนบิลผิดพลาด:', err.message);
        }
      },
      { timezone: 'Asia/Bangkok' }
    );
    console.log(`[Scheduler] ตั้งเวลาแจ้งเตือนบิลประจำเดือน: "${billCron}" (Asia/Bangkok)`);
  }
}

module.exports = { startScheduler };
