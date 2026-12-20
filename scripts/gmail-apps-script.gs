/**
 * SlipPulse Gmail Auto-Sync v2 (Google Apps Script)
 * สำหรับบัญชี: chaiyasongkhram@gmail.com
 * แก้ปัญหา Gmail รวมอีเมล Krungsri หัวข้อซ้ำไว้ใน Thread เดียวกัน โดยจำสถานะแยกตาม Message ID แทน Label!
 */

const WEBHOOK_URL = 'https://slippulse-dashboard-production.up.railway.app/api/webhook/email-notify';
const WEBHOOK_SECRET = 'sp-wh-20012016';
const PROP_KEY = 'SYNCED_MSG_IDS_V2';

// ค้นหาอีเมลช่วง 2 วันล่าสุด (ไม่ใช้ -label เพราะ Gmail ชอบรวมเมลหัวข้อซ้ำเข้า Thread เดิม)
const SEARCH_QUERY =
  'newer_than:2d (krungsri OR "ธนาคารกรุงศรี" OR KMA OR payslip OR "pay slip" OR "สลิปเงินเดือน" OR "เงินเดือน" OR salary)';

function getSyncedIdSet() {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty(PROP_KEY) || '[]';
  try {
    return new Set(JSON.parse(raw));
  } catch (e) {
    return new Set();
  }
}

function saveSyncedIdSet(idSet) {
  // เก็บเฉพาะ 300 messageId ล่าสุดเพื่อไม่ให้เกินขนาด Properties
  const arr = Array.from(idSet).slice(-300);
  PropertiesService.getScriptProperties().setProperty(PROP_KEY, JSON.stringify(arr));
}

function syncBankEmailsToSlipPulse() {
  const syncedIds = getSyncedIdSet();
  const threads = GmailApp.search(SEARCH_QUERY, 0, 20);
  let changed = false;

  for (const thread of threads) {
    const messages = thread.getMessages();
    for (const msg of messages) {
      const msgId = msg.getId();
      if (syncedIds.has(msgId)) continue;

      try {
        const payload = {
          messageId: msgId,
          from: msg.getFrom(),
          subject: msg.getSubject(),
          date: msg.getDate().toISOString(),
          body: msg.getPlainBody() || msg.getBody().replace(/<[^>]+>/g, ' '),
        };

        // รองรับไฟล์แนบ PDF (เช่น สลิปเงินเดือนติดรหัสผ่าน) และรูปภาพสลิป
        const attachments = msg.getAttachments();
        for (const att of attachments) {
          const ct = (att.getContentType() || '').toLowerCase();
          const name = att.getName() || '';
          const isPdf = ct.indexOf('pdf') !== -1 || /\.pdf$/i.test(name);
          const isImg = ct.indexOf('image/') === 0;
          if (isPdf || isImg) {
            const bytes = att.getBytes();
            if (bytes.length <= 6 * 1024 * 1024) {
              payload.attachmentBase64 = Utilities.base64Encode(bytes);
              payload.attachmentMime = isPdf ? 'application/pdf' : ct;
              payload.attachmentName = name;
              break;
            }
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
        Logger.log('Email [%s] (%s) -> HTTP %s: %s', payload.subject, msgId, code, res.getContentText());

        if (code < 500) {
          syncedIds.add(msgId);
          changed = true;
        }
      } catch (err) {
        Logger.log('Error syncing email %s: %s', msgId, err.message);
      }
    }
  }

  if (changed) {
    saveSyncedIdSet(syncedIds);
  }
}
