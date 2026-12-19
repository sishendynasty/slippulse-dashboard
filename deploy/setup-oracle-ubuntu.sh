#!/usr/bin/env bash
set -euo pipefail

echo "🚀 เริ่มติดตั้ง SlipPulse บน Oracle Cloud Ubuntu..."

# 1. ตั้งเวลาเครื่องเป็น Asia/Bangkok
sudo timedatectl set-timezone Asia/Bangkok

# 2. อัปเดตแพ็กเกจพื้นฐาน
sudo apt-get update -y
sudo apt-get install -y curl ca-certificates gnupg

# 3. ติดตั้ง Node.js 24 LTS (รองรับ built-in node:sqlite)
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
echo "✅ Node.js version: $(node -v)"

# 4. ติดตั้ง PM2 สำหรับรัน 24 ชม. และรีสตาร์ทอัตโนมัติ
sudo npm install -g pm2

# 5. ติดตั้งแพ็กเกจของโปรเจกต์
APP_DIR="${1:-$HOME/slip-finance-dashboard}"
cd "$APP_DIR"
npm install --omit=dev

# 6. เปิดรัน SlipPulse ด้วย PM2
pm2 delete slippulse 2>/dev/null || true
pm2 start server.js --name slippulse --time
pm2 save
sudo env PATH=$PATH:/usr/bin pm2 startup systemd -u "$USER" --hp "$HOME" || true

# 7. ติดตั้ง cloudflared สำหรับเปิดลิงก์ HTTPS (ไม่ต้องเปิด Port Firewall)
if ! command -v cloudflared >/dev/null 2>&1; then
  ARCH=$(dpkg --print-architecture)
  curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${ARCH}.deb" -o /tmp/cloudflared.deb
  sudo dpkg -i /tmp/cloudflared.deb
  rm -f /tmp/cloudflared.deb
fi

echo ""
echo "🎉 ติดตั้ง SlipPulse เสร็จเรียบร้อย! กำลังรัน 24 ชม. ด้วย PM2"
echo "เช็กสถานะ: pm2 status"
echo "ดู Log บอท: pm2 logs slippulse"
