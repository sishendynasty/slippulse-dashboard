/**
 * SlipPulse Gmail Auto-Sync (Google Apps Script)
 * สำหรับบัญชี: chaiyasongkhram@gmail.com
 * ดักจับอีเมลแจ้งเตือนจาก Krungsri (KMA) และอีเมลสลิปเงินเดือน -> ส่งเข้า Railway อัตโนมัติทุก 1 นาที
 */

const WEBHOOK_URL = 'https://slippulse-dashboard-production.up.railway.app/api/webhook/email-notify';
const WEBHOOK_SECRET = 'sp-wh-20012016';
const PROCESSED_LABEL_NAME = 'SlipPulse-Synced';

// เงื่อนไขค้นหาอีเมล (Krungsri + สลิปเงินเดือน) ที่ยังไม่เคยซิงก์และอยู่ในช่วง 2 วันล่าสุด
const SEARCH_QUERY =
  'newer_than:2d -label:' +
  PROCESSED_LABEL_NAME +
  ' (krungsri OR "ธนาคารกรุงศรี" OR KMA OR payslip OR "pay slip" OR "สลิปเงินเดือน" OR "เงินเดือน" OR salary)';

function syncBankEmailsToSlipPulse() {
  let label = GmailApp.getUserLabelByName(PROCESSED_LABEL_NAME);
  if (!label) {
    label = GmailApp.createLabel(PROCESSED_LABEL_NAME);
  }

  const threads = GmailApp.search(SEARCH_QUERY, 0, 15);
  for (const thread of threads) {
    const messages = thread.getMessages();
    let allHandled = true;

    for (const msg of messages) {
      try {
        const payload = {
          messageId: msg.getId(),
          from: msg.getFrom(),
          subject: msg.getSubject(),
          date: msg.getDate().toISOString(),
          body: msg.getPlainBody() || msg.getBody().replace(/<[^>]+>/g, ' '),
        };

        // หากมีรูปสลิปแนบมาในอีเมล ส่งไปด้วยให้ Gemini Vision อ่าน
        const attachments = msg.getAttachments();
        for (const att of attachments) {
          const ct = att.getContentType() || '';
          if (ct.startsWith('image/')) {
            payload.attachmentBase64 = Utilities.base64Encode(att.getBytes());
            payload.attachmentMime = ct;
            break;
          }
        }

        const res = UrlFetchApp.fetch(WEBHOOK_URL, {
          method: 'post',
          contentType: 'application/json',
          headers: { 'x-webhook-secret': WEBHOOK_SECRET },
          payload: JSON.stringify(payload),
          muteHttpExceptions: true,
        });

        const code = res.getResponseCode();
        Logger.log('Email [%s] -> HTTP %s: %s', payload.subject, code, res.getContentText());
        if (code >= 500) allHandled = false;
      } catch (err) {
        Logger.log('Error syncing email: %s', err.message);
        allHandled = false;
      }
    }

    if (allHandled) {
      thread.addLabel(label);
    }
  }
}
