const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];
const THAI_MONTHS_SHORT = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.',
];
const CATEGORY_COLORS = [
  '#6366f1', '#10b981', '#f43f5e', '#f59e0b',
  '#06b6d4', '#a855f7', '#ec4899', '#84cc16',
];
const PAGE_SIZE = 20;

const state = {
  year: null,
  month: null,
  date: '',
  cycleStartDay: 24,
  typeFilter: '',
  search: '',
  chartMode: 'daily',
  activeTab: 'overview',
  visibleTxCount: PAGE_SIZE,
  privacyMasked: localStorage.getItem('sp_privacy') === '1',
  data: null,
  cashflowChart: null,
  categoryChart: null,
  amortizationChart: null,
};

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

function fmtTHB(num) {
  return (
    '฿' +
    Number(num || 0).toLocaleString('th-TH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

function fmtTHBCompact(num) {
  const n = Number(num || 0);
  if (Math.abs(n) >= 1_000_000) return `฿${(n / 1_000_000).toFixed(2)}M`;
  return '฿' + Math.round(n).toLocaleString('th-TH');
}

function fmtThaiShortDate(iso) {
  if (!iso) return '-';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${THAI_MONTHS_SHORT[m - 1]} ${y}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  const colors = {
    success: 'border-emerald-500/40 bg-emerald-950/95 text-emerald-200',
    error: 'border-rose-500/40 bg-rose-950/95 text-rose-200',
    info: 'border-indigo-500/40 bg-slate-900/95 text-slate-100',
  };
  el.className = `rounded-xl border px-4 py-3 text-xs font-medium shadow-xl backdrop-blur-md transition-all sm:text-sm ${colors[type] || colors.info}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  }, 3400);
}

function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('hidden');
  el.classList.add('flex');
  refreshIcons();
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('hidden');
  el.classList.remove('flex');
}

function closeAllModals() {
  document.querySelectorAll('.modal-backdrop').forEach((m) => {
    m.classList.add('hidden');
    m.classList.remove('flex');
  });
}

function applyPrivacyMode() {
  document.body.classList.toggle('privacy-masked', state.privacyMasked);
  const btn = document.getElementById('btn-privacy-toggle');
  if (btn) {
    btn.innerHTML = `<i data-lucide="${state.privacyMasked ? 'eye-off' : 'eye'}" class="h-4 w-4"></i>`;
    btn.classList.toggle('text-indigo-400', state.privacyMasked);
    btn.classList.toggle('border-indigo-500/40', state.privacyMasked);
    refreshIcons();
  }
}

function switchPageTab(tab) {
  state.activeTab = tab;
  const viewOverview = document.getElementById('view-overview');
  const viewHomeLoan = document.getElementById('view-homeloan');
  const navOverview = document.getElementById('nav-tab-overview');
  const navHomeLoan = document.getElementById('nav-tab-homeloan');
  const mobOverview = document.getElementById('mob-nav-overview');
  const mobHomeLoan = document.getElementById('mob-nav-homeloan');

  const isHome = tab === 'homeloan';
  viewOverview.classList.toggle('hidden', isHome);
  viewHomeLoan.classList.toggle('hidden', !isHome);

  if (isHome) {
    navHomeLoan.className = 'inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-1.5 text-xs font-medium text-white shadow-sm transition';
    navOverview.className = 'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-slate-400 transition hover:bg-slate-800/80 hover:text-white';
    mobHomeLoan.className = 'flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] font-medium text-cyan-400';
    mobOverview.className = 'flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] font-medium text-slate-400';
    // Re-render amortization chart after becoming visible
    setTimeout(updateMortgageSimulator, 40);
  } else {
    navOverview.className = 'inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white shadow-sm transition';
    navHomeLoan.className = 'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium text-slate-400 transition hover:bg-slate-800/80 hover:text-white';
    mobOverview.className = 'flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] font-medium text-indigo-400';
    mobHomeLoan.className = 'flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[10px] font-medium text-slate-400';
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function populatePeriodControls(data) {
  const label = document.getElementById('period-display-label');
  const cycleSel = document.getElementById('filter-cycle');
  const daySel = document.getElementById('filter-day');

  if (cycleSel && data?.cycleStartDay) {
    cycleSel.value = String(data.cycleStartDay);
  }
  if (label && state.month && state.year) {
    label.textContent = `${THAI_MONTHS_SHORT[state.month - 1]} ${state.year}`;
  }

  const dailyList = data?.monthly?.daily || [];
  const prevDate = state.date;
  daySel.innerHTML = '<option value="">ทุกวันในรอบ</option>';
  for (const d of dailyList) {
    const opt = document.createElement('option');
    opt.value = d.date;
    opt.textContent = fmtThaiShortDate(d.date);
    daySel.appendChild(opt);
  }
  daySel.value = dailyList.some((d) => d.date === prevDate) ? prevDate : '';

  const rangeLabel = document.getElementById('cycle-range-label');
  if (rangeLabel && data?.monthly) {
    const span = rangeLabel.querySelector('span');
    if (span) {
      span.textContent = `ช่วงคำนวณ: ${fmtThaiShortDate(data.monthly.startDate)} – ${fmtThaiShortDate(data.monthly.endDate)} (${data.monthly.transactionCount} รายการ)`;
    }
  }
}

function renderTrendBadge(elId, current, previous, invertColor = false) {
  const el = document.getElementById(elId);
  if (!el) return;
  if (!previous || previous <= 0) {
    el.textContent = 'ไม่มีข้อมูลรอบก่อน';
    el.className = 'font-num text-[11px] text-slate-500';
    return;
  }
  const pct = ((current - previous) / previous) * 100;
  const rounded = Math.abs(pct).toFixed(1);
  const isUp = pct > 0;
  const isGood = invertColor ? !isUp : isUp;
  const arrow = isUp ? '▲' : '▼';
  el.textContent = `${arrow} ${isUp ? '+' : '-'}${rounded}% จากรอบก่อน`;
  el.className = `font-num text-[11px] font-medium ${isGood ? 'text-emerald-400' : 'text-rose-400'}`;
}

async function fetchStatus() {
  try {
    const res = await fetch('/api/status');
    if (res.status === 401) return showLockScreen();
    const json = await res.json();
    if (!json.ok) return;

    const { bot, now } = json;
    const botBadge = document.getElementById('badge-bot');
    const geminiBadge = document.getElementById('badge-gemini');

    if (botBadge) {
      botBadge.innerHTML = bot.connected
        ? `<span class="h-1.5 w-1.5 rounded-full bg-emerald-400"></span> ${escapeHtml(bot.username)}`
        : `<span class="h-1.5 w-1.5 rounded-full bg-amber-400"></span> Telegram: Standby`;
    }
    if (geminiBadge) {
      geminiBadge.innerHTML = bot.geminiConfigured
        ? `<span class="h-1.5 w-1.5 rounded-full bg-emerald-400"></span> Gemini AI`
        : `<span class="h-1.5 w-1.5 rounded-full bg-sky-400"></span> Gemini Demo`;
    }

    const txDateInput = document.getElementById('tx-date');
    if (txDateInput && !txDateInput.value) txDateInput.value = now.dateStr;
  } catch (err) {
    console.error('Status fetch failed:', err);
  }
}

async function loadDashboard(resetPagination = true) {
  if (resetPagination) state.visibleTxCount = PAGE_SIZE;

  const params = new URLSearchParams();
  if (state.year) params.set('year', state.year);
  if (state.month) params.set('month', state.month);
  if (state.date) params.set('date', state.date);
  if (state.typeFilter) params.set('type', state.typeFilter);
  if (state.search.trim()) params.set('search', state.search.trim());

  const res = await fetch(`/api/dashboard?${params.toString()}`);
  if (res.status === 401) return showLockScreen();
  const json = await res.json();
  if (!json.ok) return;

  state.data = json;
  state.year = json.selected.year;
  state.month = json.selected.month;
  state.cycleStartDay = json.cycleStartDay;

  populatePeriodControls(json);
  renderKPIs(json);
  renderHomeStripAndPage(json.homeLoan);
  renderCashflowChart(json);
  renderCategoryChart(json);
  renderBills(json.bills);
  renderTransactions(json.transactions, json.now?.dateStr);
  renderNotifyPreview(json);
  refreshIcons();
}

function renderKPIs(data) {
  const { monthly, prevMonthly, todaySummary, bills } = data;
  document.getElementById('today-date-label').textContent = fmtThaiShortDate(todaySummary.date);
  document.getElementById('today-income').textContent = fmtTHB(todaySummary.income);
  document.getElementById('today-expense').textContent = fmtTHB(todaySummary.expense);

  document.getElementById('kpi-income').textContent = fmtTHB(monthly.totalIncome);
  document.getElementById('kpi-expense').textContent = fmtTHB(monthly.totalExpense);
  document.getElementById('kpi-expense-sub').textContent = `${monthly.transactionCount} รายการ`;

  renderTrendBadge('kpi-income-trend', monthly.totalIncome, prevMonthly?.totalIncome, false);
  renderTrendBadge('kpi-expense-trend', monthly.totalExpense, prevMonthly?.totalExpense, true);

  const netEl = document.getElementById('kpi-net');
  netEl.textContent = (monthly.netBalance >= 0 ? '+' : '-') + fmtTHB(Math.abs(monthly.netBalance));
  netEl.className = `money-val font-num mt-2.5 truncate text-lg font-bold tracking-tight sm:mt-3 sm:text-2xl xl:text-[28px] ${
    monthly.netBalance >= 0 ? 'text-white' : 'text-rose-400'
  }`;

  const savingsRate =
    monthly.totalIncome > 0
      ? Math.round(((monthly.totalIncome - monthly.totalExpense) / monthly.totalIncome) * 100)
      : 0;
  document.getElementById('kpi-savings-rate').textContent =
    monthly.totalIncome > 0 ? `อัตราคงเหลือ ${savingsRate}% ของรายรับ` : 'ยังไม่มีรายรับในรอบนี้';

  const unpaidBills = bills.filter((b) => !b.is_paid_this_month);
  const unpaidTotal = unpaidBills.reduce((acc, b) => acc + b.amount, 0);
  const paidCount = bills.length - unpaidBills.length;
  document.getElementById('kpi-bills-due').textContent = fmtTHB(unpaidTotal);
  document.getElementById('kpi-bills-sub').textContent = `จ่ายแล้ว ${paidCount} / ${bills.length} รายการ`;
}

function renderHomeStripAndPage(h) {
  if (!h) return;
  const c = h.contract || {};

  // Compact strip on Overview page
  const statusEl = document.getElementById('home-strip-status');
  if (h.cyclePaidDone) {
    statusEl.textContent = `โอนแล้ว ${fmtTHB(h.cyclePaid)} (ทบ ${h.cycleExtra >= 0 ? '+' : ''}${fmtTHB(h.cycleExtra)})`;
    statusEl.className = 'rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300';
  } else {
    statusEl.textContent = `ยังไม่โอน • ครบกำหนด ${fmtThaiShortDate(h.dueDateStr)}`;
    statusEl.className = 'rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-medium text-amber-300';
  }
  document.getElementById('home-strip-extra').textContent =
    (h.totalExtraAll >= 0 ? '+' : '-') + fmtTHB(Math.abs(h.totalExtraAll));
  document.getElementById('home-strip-balance').textContent =
    c.current_balance > 0 ? fmtTHB(c.current_balance) : 'รอระบุ';

  // Full Home Loan Page
  document.getElementById('hl-bank-name').textContent = c.bank || 'ธนาคารอาคารสงเคราะห์ (ธอส)';
  document.getElementById('hl-contract-sub').textContent = c.contract_no
    ? `เลขที่บัญชีเงินกู้: ${c.contract_no}${c.start_date ? ` • เริ่มสัญญา ${fmtThaiShortDate(c.start_date)}` : ''}`
    : 'ติดตามยอดหนี้คงเหลือ ความคืบหน้าการผ่อน ยอดโปะสะสม และจำลองลดดอกเบี้ย';

  const orig = Number(c.original_principal || 0);
  const bal = Number(c.current_balance || 0);
  const paidPrincipal = orig > 0 ? Math.max(0, orig - bal) : 0;
  const pct = orig > 0 ? Math.min(100, Math.round((paidPrincipal / orig) * 1000) / 10) : 0;

  document.getElementById('hl-progress-pct').textContent = `${pct}%`;
  document.getElementById('hl-progress-bar').style.width = `${pct}%`;
  document.getElementById('hl-paid-principal').textContent = fmtTHB(paidPrincipal);
  document.getElementById('hl-original-principal').textContent = fmtTHB(orig);

  document.getElementById('hl-current-balance').textContent = bal > 0 ? fmtTHB(bal) : 'รอระบุยอดหนี้';
  document.getElementById('hl-term-info').textContent = `สัญญากู้ ${c.term_years || 40} ปี`;
  document.getElementById('hl-monthly-base').textContent = fmtTHB(h.base);
  document.getElementById('hl-rate-info').textContent = c.interest_rate > 0 ? `ดอกเบี้ย ${c.interest_rate}% ต่อปี` : 'ดอกเบี้ย: รอระบุ';
  document.getElementById('hl-extra-total').textContent = (h.totalExtraAll >= 0 ? '+' : '-') + fmtTHB(Math.abs(h.totalExtraAll));
  document.getElementById('hl-extra-count').textContent = `สะสมจาก ${h.paymentCount} งวดที่โอน ธอส`;
  document.getElementById('hl-refinance-date').textContent = c.refinance_date ? fmtThaiShortDate(c.refinance_date) : 'ยังไม่ระบุ';

  document.getElementById('hl-history-total').textContent = `รวม ${fmtTHB(h.totalPaidAll)} (${h.paymentCount} งวด)`;
  const tbody = document.getElementById('hl-history-tbody');
  if (!h.history || !h.history.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="py-6 text-center text-slate-500">ยังไม่มีรายการโอน ธอส</td></tr>';
  } else {
    tbody.innerHTML = h.history
      .map(
        (item) => `
          <tr class="hover:bg-slate-800/30">
            <td class="py-2.5 text-slate-200">${escapeHtml(fmtThaiShortDate(item.tx_date))}</td>
            <td class="money-val py-2.5 text-right font-medium text-white">${fmtTHB(item.amount)}</td>
            <td class="money-val py-2.5 text-right text-slate-400">${fmtTHB(item.base)}</td>
            <td class="money-val py-2.5 text-right font-semibold ${item.extra >= 0 ? 'text-cyan-400' : 'text-rose-400'}">
              ${item.extra >= 0 ? '+' : ''}${fmtTHB(item.extra)}
            </td>
          </tr>
        `
      )
      .join('');
  }

  updateMortgageSimulator();
}

function simulateMortgageCurve(balance, annualRatePct, monthlyPayment) {
  if (balance <= 0 || monthlyPayment <= 0) return null;
  const r = annualRatePct / 100 / 12;
  let bal = balance;
  let months = 0;
  let totalInterest = 0;
  const yearlyPoints = [Math.round(bal)];
  while (bal > 0.01 && months < 600) {
    const interest = bal * r;
    const principal = monthlyPayment - interest;
    if (principal <= 0) return { infinite: true };
    bal = Math.max(0, bal - principal);
    totalInterest += interest;
    months += 1;
    if (months % 12 === 0) yearlyPoints.push(Math.round(bal));
  }
  if (months % 12 !== 0) yearlyPoints.push(0);
  return { months, totalInterest, yearlyPoints };
}

function updateMortgageSimulator() {
  const h = state.data?.homeLoan;
  const slider = document.getElementById('sim-extra-slider');
  const extra = Number(slider?.value || 0);
  const label = document.getElementById('sim-extra-label');
  if (label) label.textContent = `+฿${extra.toLocaleString('th-TH')}`;
  const box = document.getElementById('sim-result-box');
  if (!box || !h) return;

  const c = h.contract || {};
  const balance = Number(c.current_balance || 0);
  const rate = Number(c.interest_rate || 0);
  const base = Number(h.base || 9700);

  if (balance <= 0 || rate <= 0) {
    box.innerHTML = `<p class="text-slate-400">กรุณาระบุ <strong>ยอดหนี้คงเหลือ</strong> และ <strong>อัตราดอกเบี้ย</strong> ในปุ่มตั้งค่าสัญญาเงินกู้เพื่อเริ่มคำนวณ</p>`;
    return;
  }

  const normal = simulateMortgageCurve(balance, rate, base);
  const boosted = simulateMortgageCurve(balance, rate, base + extra);
  if (!normal || normal.infinite || !boosted || boosted.infinite) {
    box.innerHTML = `<p class="text-rose-400">ค่างวดต่ำกว่าดอกเบี้ยต่อเดือน ไม่สามารถปิดยอดได้</p>`;
    return;
  }

  const savedMonths = Math.max(0, normal.months - boosted.months);
  const savedInterest = Math.max(0, normal.totalInterest - boosted.totalInterest);
  const fmtYm = (m) => `${Math.floor(m / 12)} ปี ${m % 12} เดือน`;

  box.innerHTML = `
    <div class="flex justify-between"><span class="text-slate-400">จ่ายปกติ (${fmtTHB(base)}/ด.):</span><strong class="font-num text-slate-200">${fmtYm(normal.months)}</strong></div>
    <div class="flex justify-between"><span class="text-cyan-300">จ่ายพร้อมโปะ (${fmtTHB(base + extra)}/ด.):</span><strong class="font-num text-cyan-400">${fmtYm(boosted.months)}</strong></div>
    <div class="flex justify-between border-t border-slate-800 pt-2"><span class="text-emerald-300">ปิดหนี้เร็วขึ้น:</span><strong class="font-num text-emerald-400">${fmtYm(savedMonths)}</strong></div>
    <div class="flex justify-between"><span class="text-emerald-300">ประหยัดดอกเบี้ย:</span><strong class="money-val font-num text-emerald-400">${fmtTHB(savedInterest)}</strong></div>
  `;

  renderAmortizationChart(normal, boosted);
}

function renderAmortizationChart(normal, boosted) {
  const canvas = document.getElementById('amortizationChart');
  if (!canvas || !window.Chart) return;
  const ctx = canvas.getContext('2d');
  const maxYears = Math.max(normal.yearlyPoints.length, boosted.yearlyPoints.length);
  const labels = Array.from({ length: maxYears }, (_, i) => `ปีที่ ${i}`);

  const pad = (arr) => Array.from({ length: maxYears }, (_, i) => (i < arr.length ? arr[i] : 0));

  if (state.amortizationChart) state.amortizationChart.destroy();
  state.amortizationChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'จ่ายปกติ',
          data: pad(normal.yearlyPoints),
          borderColor: 'rgba(148, 163, 184, 0.7)',
          backgroundColor: 'rgba(148, 163, 184, 0.06)',
          borderDash: [5, 5],
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.3,
          fill: false,
        },
        {
          label: 'จ่ายพร้อมโปะเพิ่ม',
          data: pad(boosted.yearlyPoints),
          borderColor: '#06b6d4',
          backgroundColor: 'rgba(6, 182, 212, 0.14)',
          borderWidth: 2.5,
          pointRadius: 0,
          tension: 0.3,
          fill: true,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top',
          align: 'end',
          labels: { color: '#cbd5e1', boxWidth: 10, usePointStyle: true, font: { size: 11 } },
        },
        tooltip: {
          backgroundColor: '#0c1220',
          borderColor: 'rgba(148,163,184,0.2)',
          borderWidth: 1,
          callbacks: {
            label: (c) => ` ${c.dataset.label}: ${fmtTHB(c.raw)}`,
          },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#94a3b8', maxTicksLimit: 8, font: { size: 10 } } },
        y: {
          beginAtZero: true,
          grid: { color: 'rgba(148, 163, 184, 0.08)' },
          ticks: {
            color: '#94a3b8',
            font: { size: 10 },
            callback: (v) => (v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : `${Math.round(v / 1000)}k`),
          },
        },
      },
    },
  });
}

function renderCashflowChart(data) {
  const canvas = document.getElementById('cashflowChart');
  if (!canvas || !window.Chart) return;
  const ctx = canvas.getContext('2d');
  const subtitle = document.getElementById('chart-subtitle');

  let labels = [];
  let incomeSeries = [];
  let expenseSeries = [];

  if (state.chartMode === 'daily') {
    subtitle.textContent = `รายรับ-รายจ่ายรายวัน • ${fmtThaiShortDate(data.monthly.startDate)} ถึง ${fmtThaiShortDate(data.monthly.endDate)}`;
    labels = data.monthly.daily.map((d) => d.label || `${d.day}`);
    incomeSeries = data.monthly.daily.map((d) => d.income);
    expenseSeries = data.monthly.daily.map((d) => d.expense);
  } else {
    const cycleDesc = data.cycleStartDay > 1 ? `ตัดรอบวันที่ ${data.cycleStartDay}` : 'ตามปฏิทิน';
    subtitle.textContent = `ภาพรวม 12 รอบเดือน • ปี ${data.yearly.year} (${cycleDesc})`;
    labels = THAI_MONTHS_SHORT;
    incomeSeries = data.yearly.months.map((m) => m.income);
    expenseSeries = data.yearly.months.map((m) => m.expense);
  }

  const gradInc = ctx.createLinearGradient(0, 0, 0, 260);
  gradInc.addColorStop(0, 'rgba(16, 185, 129, 0.95)');
  gradInc.addColorStop(1, 'rgba(16, 185, 129, 0.25)');

  const gradExp = ctx.createLinearGradient(0, 0, 0, 260);
  gradExp.addColorStop(0, 'rgba(244, 63, 94, 0.95)');
  gradExp.addColorStop(1, 'rgba(244, 63, 94, 0.25)');

  if (state.cashflowChart) state.cashflowChart.destroy();
  state.cashflowChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'รายรับ',
          data: incomeSeries,
          backgroundColor: gradInc,
          hoverBackgroundColor: '#10b981',
          borderRadius: 6,
          maxBarThickness: 20,
        },
        {
          label: 'รายจ่าย',
          data: expenseSeries,
          backgroundColor: gradExp,
          hoverBackgroundColor: '#f43f5e',
          borderRadius: 6,
          maxBarThickness: 20,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top',
          align: 'end',
          labels: { color: '#cbd5e1', boxWidth: 8, boxHeight: 8, usePointStyle: true, font: { size: 11 } },
        },
        tooltip: {
          backgroundColor: '#0c1220',
          borderColor: 'rgba(148,163,184,0.2)',
          borderWidth: 1,
          padding: 10,
          callbacks: { label: (c) => ` ${c.dataset.label}: ${fmtTHB(c.raw)}` },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#94a3b8', font: { size: 10 } } },
        y: {
          beginAtZero: true,
          grid: { color: 'rgba(148, 163, 184, 0.08)' },
          ticks: {
            color: '#94a3b8',
            font: { size: 10 },
            callback: (v) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v),
          },
        },
      },
    },
  });
}

function renderCategoryChart(data) {
  const canvas = document.getElementById('categoryChart');
  if (!canvas || !window.Chart) return;
  const ctx = canvas.getContext('2d');
  const legendEl = document.getElementById('category-legend');
  const cats = data.monthly.categories;
  const totalExp = data.monthly.totalExpense;

  document.getElementById('doughnut-center-total').textContent = fmtTHBCompact(totalExp);

  if (state.categoryChart) state.categoryChart.destroy();
  if (!cats.length) {
    state.categoryChart = new Chart(ctx, {
      type: 'doughnut',
      data: { labels: ['ไม่มีรายจ่าย'], datasets: [{ data: [1], backgroundColor: ['#1e293b'], borderWidth: 0 }] },
      options: { cutout: '74%', plugins: { legend: { display: false }, tooltip: { enabled: false } } },
    });
    legendEl.innerHTML = '<p class="py-4 text-center text-slate-500">ยังไม่มีรายจ่ายในรอบนี้</p>';
    return;
  }

  state.categoryChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: cats.map((c) => c.category),
      datasets: [
        {
          data: cats.map((c) => c.total),
          backgroundColor: cats.map((_, i) => CATEGORY_COLORS[i % CATEGORY_COLORS.length]),
          borderColor: '#0c1220',
          borderWidth: 2.5,
          hoverOffset: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '74%',
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#0c1220',
          callbacks: { label: (c) => ` ${c.label}: ${fmtTHB(c.raw)}` },
        },
      },
    },
  });

  legendEl.innerHTML = cats
    .map((c, i) => {
      const pct = totalExp > 0 ? Math.round((c.total / totalExp) * 100) : 0;
      const color = CATEGORY_COLORS[i % CATEGORY_COLORS.length];
      return `
        <div class="surface-nested flex items-center justify-between rounded-lg px-2.5 py-1.5">
          <div class="flex items-center gap-2 truncate">
            <span class="h-2 w-2 shrink-0 rounded-full" style="background:${color}"></span>
            <span class="truncate text-slate-200">${escapeHtml(c.category)}</span>
          </div>
          <div class="shrink-0 pl-2 text-right font-num">
            <span class="money-val font-medium text-white">${fmtTHB(c.total)}</span>
            <span class="ml-1 text-[10px] text-slate-400">${pct}%</span>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderBills(bills) {
  const grid = document.getElementById('bills-grid');
  if (!bills.length) {
    grid.innerHTML = `<div class="col-span-full rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">ยังไม่มีรายการค่าใช้จ่ายประจำเดือน — กด "+ เพิ่มบิลประจำเดือน" เพื่อตั้งค่าแจ้งเตือนได้เลย</div>`;
    return;
  }

  grid.innerHTML = bills
    .map((b) => {
      let badgeHtml = '';
      let borderCls = 'border-slate-800/80';
      if (b.status === 'paid') {
        badgeHtml = `<span class="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-medium text-emerald-400">จ่ายแล้วเดือนนี้</span>`;
        borderCls = 'border-emerald-500/20 opacity-80';
      } else if (b.status === 'overdue') {
        badgeHtml = `<span class="rounded-full bg-rose-500/20 px-2.5 py-0.5 text-[10px] font-medium text-rose-300">เกินกำหนด ${Math.abs(b.days_until_due)} วัน</span>`;
        borderCls = 'border-rose-500/40 bg-rose-950/15';
      } else if (b.status === 'due_today') {
        badgeHtml = `<span class="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-medium text-amber-300">ครบกำหนดวันนี้</span>`;
        borderCls = 'border-amber-500/40 bg-amber-950/15';
      } else if (b.status === 'upcoming') {
        badgeHtml = `<span class="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-medium text-amber-300">อีก ${b.days_until_due} วัน</span>`;
        borderCls = 'border-amber-500/30';
      } else {
        badgeHtml = `<span class="rounded-full bg-slate-800 px-2.5 py-0.5 text-[10px] text-slate-300">อีก ${b.days_until_due} วัน</span>`;
      }

      const dueText =
        b.due_day >= 31
          ? `ไม่เกิน<strong class="text-slate-200">สิ้นเดือน (วันที่ ${b.actual_due_day})</strong>`
          : `ก่อนวันที่ <strong class="text-slate-200">${b.actual_due_day}</strong>`;

      return `
        <div class="flex flex-col justify-between rounded-xl border ${borderCls} bg-slate-950/60 p-4 transition hover:border-slate-700">
          <div>
            <div class="flex items-start justify-between gap-2">
              <div>
                <h3 class="text-sm font-medium text-white">${escapeHtml(b.name)}</h3>
                <p class="mt-0.5 text-[11px] text-slate-400">${escapeHtml(b.category)} • ${dueText}</p>
              </div>
              ${badgeHtml}
            </div>
            <p class="money-val font-num mt-3 text-xl font-bold text-slate-100">${fmtTHB(b.amount)}</p>
            ${b.notes ? `<p class="mt-1 text-[11px] text-slate-500">${escapeHtml(b.notes)}</p>` : ''}
          </div>
          <div class="mt-4 flex items-center justify-between border-t border-slate-800/80 pt-3 text-xs">
            <button onclick="toggleBillPaid(${b.id})" class="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium transition ${
              b.is_paid_this_month
                ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                : 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
            }">
              <i data-lucide="${b.is_paid_this_month ? 'rotate-ccw' : 'check'}" class="h-3.5 w-3.5"></i>
              ${b.is_paid_this_month ? 'ยกเลิกจ่ายแล้ว' : 'ทำเครื่องหมายจ่ายแล้ว'}
            </button>
            <div class="flex items-center gap-1">
              <button onclick="editBill(${b.id})" class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white" title="แก้ไข">
                <i data-lucide="pencil" class="h-3.5 w-3.5"></i>
              </button>
              <button onclick="deleteBill(${b.id})" class="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400" title="ลบ">
                <i data-lucide="trash-2" class="h-3.5 w-3.5"></i>
              </button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

function getDateGroupLabel(isoDate, todayIso) {
  if (isoDate === todayIso) return `วันนี้ • ${fmtThaiShortDate(isoDate)}`;
  if (todayIso) {
    const t = new Date(`${todayIso}T00:00:00Z`);
    const d = new Date(`${isoDate}T00:00:00Z`);
    const diff = Math.round((t - d) / (1000 * 60 * 60 * 24));
    if (diff === 1) return `เมื่อวาน • ${fmtThaiShortDate(isoDate)}`;
  }
  return fmtThaiShortDate(isoDate);
}

function renderTransactions(txs, todayIso) {
  const container = document.getElementById('tx-grouped-list');
  const loadMoreWrap = document.getElementById('tx-load-more-wrap');
  const loadMoreText = document.getElementById('btn-tx-load-more-text');

  const sliced = txs.slice(0, state.visibleTxCount);
  document.getElementById('tx-count-label').textContent = `แสดง ${sliced.length} จาก ${txs.length} รายการ`;

  if (!txs.length) {
    container.innerHTML = `<div class="rounded-xl border border-dashed border-slate-800 py-10 text-center text-xs text-slate-500">ไม่พบรายการในช่วงเวลาหรือเงื่อนไขที่เลือก</div>`;
    loadMoreWrap.classList.add('hidden');
    return;
  }

  // Group by tx_date preserving sort order
  const groups = [];
  const map = new Map();
  for (const tx of sliced) {
    if (!map.has(tx.tx_date)) {
      const g = { date: tx.tx_date, items: [], dayIncome: 0, dayExpense: 0 };
      map.set(tx.tx_date, g);
      groups.push(g);
    }
    const g = map.get(tx.tx_date);
    g.items.push(tx);
    if (tx.type === 'income') g.dayIncome += tx.amount;
    else g.dayExpense += tx.amount;
  }

  container.innerHTML = groups
    .map((g) => {
      const dayNetParts = [];
      if (g.dayIncome > 0) dayNetParts.push(`<span class="money-val text-emerald-400">+${fmtTHB(g.dayIncome)}</span>`);
      if (g.dayExpense > 0) dayNetParts.push(`<span class="money-val text-rose-400">-${fmtTHB(g.dayExpense)}</span>`);

      const rowsHtml = g.items
        .map((tx) => {
          const isIncome = tx.type === 'income';
          const sourceBadge =
            tx.source === 'telegram'
              ? `<span class="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-300">Telegram</span>`
              : tx.source === 'statement'
              ? `<span class="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">Statement</span>`
              : `<span class="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">${escapeHtml(tx.source || 'Web')}</span>`;

          return `
            <div class="group flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 transition hover:bg-slate-800/40">
              <div class="flex min-w-0 flex-1 items-center gap-3">
                <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  isIncome ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/12 text-rose-400'
                }">
                  <i data-lucide="${isIncome ? 'arrow-down-left' : 'arrow-up-right'}" class="h-4 w-4"></i>
                </div>
                <div class="min-w-0 flex-1">
                  <div class="truncate text-xs font-medium text-white sm:text-sm">${escapeHtml(tx.title)}</div>
                  <div class="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                    <span class="font-num">${escapeHtml(tx.tx_time || '00:00')}</span>
                    <span>•</span>
                    <span class="rounded-md bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-slate-300">${escapeHtml(tx.category)}</span>
                    ${tx.bank_name ? `<span class="hidden sm:inline">• ${escapeHtml(tx.bank_name)}</span>` : ''}
                    ${sourceBadge}
                    ${tx.slip_image_url ? `<button onclick="viewSlip('${escapeHtml(tx.slip_image_url)}')" class="text-[10px] font-medium text-indigo-300 hover:underline">ดูสลิป</button>` : ''}
                  </div>
                </div>
              </div>

              <div class="flex shrink-0 items-center gap-2 sm:gap-3">
                <span class="money-val font-num text-xs font-semibold sm:text-sm ${isIncome ? 'text-emerald-400' : 'text-rose-400'}">
                  ${isIncome ? '+' : '-'}${fmtTHB(tx.amount)}
                </span>
                <div class="flex items-center gap-0.5 opacity-80 transition group-hover:opacity-100">
                  <button onclick="editTx(${tx.id})" class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white" title="แก้ไข">
                    <i data-lucide="pencil" class="h-3.5 w-3.5"></i>
                  </button>
                  <button onclick="deleteTx(${tx.id})" class="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400" title="ลบ">
                    <i data-lucide="trash-2" class="h-3.5 w-3.5"></i>
                  </button>
                </div>
              </div>
            </div>
          `;
        })
        .join('');

      return `
        <div class="surface-nested overflow-hidden rounded-xl">
          <div class="flex items-center justify-between border-b border-slate-800/70 bg-slate-900/50 px-3.5 py-2 text-[11px]">
            <span class="font-medium text-slate-300">${escapeHtml(getDateGroupLabel(g.date, todayIso))}</span>
            <div class="flex items-center gap-2.5 font-num">${dayNetParts.join(' ')}</div>
          </div>
          <div class="divide-y divide-slate-800/50 p-1.5">
            ${rowsHtml}
          </div>
        </div>
      `;
    })
    .join('');

  const remaining = txs.length - sliced.length;
  if (remaining > 0) {
    loadMoreWrap.classList.remove('hidden');
    loadMoreText.textContent = `แสดงเพิ่มอีก ${Math.min(PAGE_SIZE, remaining)} รายการ (เหลือ ${remaining})`;
  } else {
    loadMoreWrap.classList.add('hidden');
  }
}

function renderNotifyPreview(data) {
  const { todaySummary, bills } = data;
  document.getElementById('preview-date').textContent = todaySummary.date;
  document.getElementById('preview-income').textContent = fmtTHB(todaySummary.income);
  document.getElementById('preview-expense').textContent = fmtTHB(todaySummary.expense);
  document.getElementById('preview-net').textContent =
    (todaySummary.net >= 0 ? '+' : '-') + fmtTHB(Math.abs(todaySummary.net));

  const upcoming = bills.filter(
    (b) => !b.is_paid_this_month && ['overdue', 'due_today', 'upcoming'].includes(b.status)
  );
  const box = document.getElementById('preview-bills-box');
  if (upcoming.length === 0) {
    box.innerHTML = `<span class="text-slate-400">ไม่มีบิลใกล้ครบกำหนดในขณะนี้</span>`;
  } else {
    box.innerHTML =
      `<p class="mb-1 font-medium text-amber-300">แจ้งเตือนบิลที่ต้องจ่าย:</p>` +
      upcoming
        .map((b) => `<div class="text-slate-300">• ${escapeHtml(b.name)} — ${fmtTHB(b.amount)} (ก่อนวันที่ ${b.actual_due_day})</div>`)
        .join('');
  }
}

// --- Global Window Handlers ---
window.viewSlip = (url) => {
  document.getElementById('lightbox-img').src = url;
  openModal('modal-slip-view');
};

window.editTx = (id) => {
  const tx = state.data?.transactions?.find((t) => t.id === id);
  if (!tx) return;
  document.getElementById('modal-tx-title').textContent = 'แก้ไขรายการธุรกรรม';
  document.getElementById('btn-tx-submit').textContent = 'บันทึกการแก้ไข';
  document.getElementById('slip-dropzone-wrap').classList.add('hidden');
  document.getElementById('tx-id').value = tx.id;
  document.getElementById('tx-slip-url').value = tx.slip_image_url || '';
  document.getElementById('tx-type').value = tx.type;
  document.getElementById('tx-amount').value = tx.amount;
  document.getElementById('tx-title').value = tx.title;
  document.getElementById('tx-category').value = tx.category;
  document.getElementById('tx-bank').value = tx.bank_name || '';
  document.getElementById('tx-date').value = tx.tx_date;
  document.getElementById('tx-time').value = tx.tx_time || '00:00';
  document.getElementById('tx-ref').value = tx.slip_ref || '';
  openModal('modal-tx');
};

window.deleteTx = async (id) => {
  if (!confirm('ต้องการลบรายการนี้ใช่หรือไม่?')) return;
  const res = await fetch(`/api/transactions/${id}`, { method: 'DELETE' });
  const json = await res.json();
  if (json.ok) {
    showToast('ลบรายการเรียบร้อยแล้ว', 'success');
    loadDashboard(false);
  }
};

window.toggleBillPaid = async (id) => {
  const res = await fetch(`/api/bills/${id}/toggle-paid`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ year: state.year, month: state.month }),
  });
  const json = await res.json();
  if (json.ok) {
    showToast(json.is_paid_this_month ? 'บันทึกว่าจ่ายบิลเดือนนี้แล้ว' : 'ยกเลิกสถานะจ่ายแล้ว', 'success');
    loadDashboard(false);
  }
};

window.editBill = (id) => {
  const bill = state.data?.bills?.find((b) => b.id === id);
  if (!bill) return;
  document.getElementById('modal-bill-title').textContent = 'แก้ไขค่าใช้จ่ายประจำเดือน';
  document.getElementById('bill-id').value = bill.id;
  document.getElementById('bill-name').value = bill.name;
  document.getElementById('bill-amount').value = bill.amount;
  document.getElementById('bill-due-day').value = bill.due_day;
  document.getElementById('bill-category').value = bill.category;
  document.getElementById('bill-remind-days').value = bill.remind_days_before;
  document.getElementById('bill-notes').value = bill.notes || '';
  openModal('modal-bill');
};

window.deleteBill = async (id) => {
  if (!confirm('ต้องการลบค่าใช้จ่ายประจำเดือนนี้ใช่หรือไม่?')) return;
  const res = await fetch(`/api/bills/${id}`, { method: 'DELETE' });
  const json = await res.json();
  if (json.ok) {
    showToast('ลบบิลประจำเดือนแล้ว', 'success');
    loadDashboard(false);
  }
};

function openNewTxModal() {
  document.getElementById('modal-tx-title').textContent = 'อัปโหลดสลิป / บันทึกรายการ';
  document.getElementById('btn-tx-submit').textContent = 'บันทึกรายการ';
  document.getElementById('slip-dropzone-wrap').classList.remove('hidden');
  document.getElementById('form-tx').reset();
  document.getElementById('tx-id').value = '';
  document.getElementById('tx-slip-url').value = '';
  document.getElementById('slip-parse-status').textContent = 'รองรับสลิปทุกธนาคาร (JPG, PNG, WEBP) หรือกรอกข้อมูลด้านล่าง';
  if (state.data?.now) {
    document.getElementById('tx-date').value = state.data.now.dateStr;
    document.getElementById('tx-time').value = state.data.now.timeStr;
  }
  openModal('modal-tx');
}

async function triggerDailyNotify() {
  const res = await fetch('/api/notify/test-daily', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const json = await res.json();
  showToast(json.sent ? 'ส่งสรุปรายวันไปยัง Telegram เรียบร้อยแล้ว!' : json.reason || 'ส่งไม่สำเร็จ', json.sent ? 'success' : 'error');
}

async function triggerBillsNotify() {
  const res = await fetch('/api/notify/test-bills', { method: 'POST' });
  const json = await res.json();
  showToast(json.sent ? 'ส่งแจ้งเตือนบิลประจำเดือนไปยัง Telegram แล้ว!' : json.reason || 'ส่งไม่สำเร็จ', json.sent ? 'success' : 'error');
}

let countdownStarted = false;
function startMidnightCountdown() {
  const el = document.getElementById('midnight-countdown');
  function tick() {
    const now = new Date();
    const bkk = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Bangkok' }));
    const nextMidnight = new Date(bkk);
    nextMidnight.setHours(24, 0, 0, 0);
    const diffSec = Math.max(0, Math.floor((nextMidnight - bkk) / 1000));
    const hh = String(Math.floor(diffSec / 3600)).padStart(2, '0');
    const mm = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
    const ss = String(diffSec % 60).padStart(2, '0');
    el.textContent = `${hh}:${mm}:${ss}`;
  }
  tick();
  setInterval(tick, 1000);
}

function showLockScreen() {
  document.getElementById('lock-screen').classList.remove('hidden');
  document.getElementById('app-shell').classList.add('hidden');
  const input = document.getElementById('login-password');
  if (input) {
    input.value = '';
    setTimeout(() => input.focus(), 50);
  }
  refreshIcons();
}

function unlockDashboard() {
  document.getElementById('lock-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  document.getElementById('login-error').classList.add('hidden');
  applyPrivacyMode();
  fetchStatus();
  loadDashboard();
  if (!countdownStarted) {
    countdownStarted = true;
    startMidnightCountdown();
  }
}

async function checkAuthOnLoad() {
  try {
    const res = await fetch('/api/auth/me');
    const json = await res.json();
    if (json.ok && json.authenticated) unlockDashboard();
    else showLockScreen();
  } catch {
    showLockScreen();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  refreshIcons();

  // Auth
  document.getElementById('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('login-error');
    const btn = document.getElementById('btn-login-submit');
    const password = document.getElementById('login-password').value;
    errEl.classList.add('hidden');
    btn.disabled = true;
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        errEl.textContent = json.error || 'รหัสผ่านไม่ถูกต้อง';
        errEl.classList.remove('hidden');
        document.getElementById('login-password').select();
      } else {
        unlockDashboard();
      }
    } catch {
      errEl.textContent = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้';
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('btn-logout').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    showLockScreen();
    showToast('ล็อกหน้าจอเรียบร้อยแล้ว', 'info');
  });

  // Privacy Toggle
  document.getElementById('btn-privacy-toggle').addEventListener('click', () => {
    state.privacyMasked = !state.privacyMasked;
    localStorage.setItem('sp_privacy', state.privacyMasked ? '1' : '0');
    applyPrivacyMode();
  });

  // Navigation Tabs (Desktop + Mobile Bottom Bar + Quick Strip)
  document.getElementById('nav-tab-overview').addEventListener('click', () => switchPageTab('overview'));
  document.getElementById('nav-tab-homeloan').addEventListener('click', () => switchPageTab('homeloan'));
  document.getElementById('mob-nav-overview').addEventListener('click', () => switchPageTab('overview'));
  document.getElementById('mob-nav-homeloan').addEventListener('click', () => switchPageTab('homeloan'));
  document.getElementById('btn-goto-homeloan').addEventListener('click', () => switchPageTab('homeloan'));
  document.getElementById('mob-nav-add').addEventListener('click', openNewTxModal);
  document.getElementById('mob-nav-bot').addEventListener('click', () => openModal('modal-bot'));

  // Period Prev / Next / Reset / Cycle / Day
  document.getElementById('btn-prev-month').addEventListener('click', () => {
    if (!state.month || !state.year) return;
    state.month -= 1;
    if (state.month < 1) {
      state.month = 12;
      state.year -= 1;
    }
    state.date = '';
    loadDashboard();
  });
  document.getElementById('btn-next-month').addEventListener('click', () => {
    if (!state.month || !state.year) return;
    state.month += 1;
    if (state.month > 12) {
      state.month = 1;
      state.year += 1;
    }
    state.date = '';
    loadDashboard();
  });
  document.getElementById('btn-reset-today').addEventListener('click', () => {
    const curr = state.data?.currentCycle;
    state.year = curr ? curr.year : null;
    state.month = curr ? curr.month : null;
    state.date = '';
    loadDashboard();
  });
  document.getElementById('filter-cycle').addEventListener('change', async (e) => {
    const cycleStartDay = Number(e.target.value);
    const res = await fetch('/api/settings/cycle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cycleStartDay }),
    });
    const json = await res.json();
    if (json.ok) {
      state.cycleStartDay = json.cycleStartDay;
      state.year = json.currentCycle.year;
      state.month = json.currentCycle.month;
      state.date = '';
      showToast(cycleStartDay > 1 ? `เปลี่ยนเป็นรอบเงินเดือน (เริ่มวันที่ ${cycleStartDay}) แล้ว` : 'เปลี่ยนเป็นรอบตามปฏิทินแล้ว', 'success');
      loadDashboard();
    }
  });
  document.getElementById('filter-day').addEventListener('change', (e) => {
    state.date = e.target.value;
    loadDashboard();
  });

  // Chart Mode Toggle
  const btnDaily = document.getElementById('btn-chart-daily');
  const btnYearly = document.getElementById('btn-chart-yearly');
  btnDaily.addEventListener('click', () => {
    state.chartMode = 'daily';
    btnDaily.className = 'rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white transition';
    btnYearly.className = 'rounded-lg px-3 py-1.5 font-medium text-slate-400 transition hover:text-white';
    if (state.data) renderCashflowChart(state.data);
  });
  btnYearly.addEventListener('click', () => {
    state.chartMode = 'yearly';
    btnYearly.className = 'rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white transition';
    btnDaily.className = 'rounded-lg px-3 py-1.5 font-medium text-slate-400 transition hover:text-white';
    if (state.data) renderCashflowChart(state.data);
  });

  // Transactions Filter, Search, Pagination
  document.querySelectorAll('.tx-type-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.typeFilter = btn.dataset.type;
      document.querySelectorAll('.tx-type-btn').forEach((b) => {
        b.className = 'tx-type-btn rounded-lg px-3 py-1.5 font-medium text-slate-400 hover:text-white';
      });
      btn.className = 'tx-type-btn rounded-lg bg-slate-800 px-3 py-1.5 font-medium text-white';
      loadDashboard();
    });
  });

  let searchTimer;
  document.getElementById('tx-search').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = e.target.value;
      loadDashboard();
    }, 250);
  });

  document.getElementById('btn-tx-load-more').addEventListener('click', () => {
    state.visibleTxCount += PAGE_SIZE;
    if (state.data) {
      renderTransactions(state.data.transactions, state.data.now?.dateStr);
      refreshIcons();
    }
  });

  // Modals Open/Close (Buttons, Backdrop click, ESC key)
  document.getElementById('btn-open-tx-modal').addEventListener('click', openNewTxModal);
  document.getElementById('btn-open-bill-modal').addEventListener('click', () => {
    document.getElementById('modal-bill-title').textContent = 'เพิ่มค่าใช้จ่ายประจำเดือน';
    document.getElementById('form-bill').reset();
    document.getElementById('bill-id').value = '';
    openModal('modal-bill');
  });
  document.getElementById('btn-open-bot-modal').addEventListener('click', () => openModal('modal-bot'));
  document.getElementById('btn-trigger-daily-notify').addEventListener('click', triggerDailyNotify);
  document.getElementById('btn-trigger-bills-notify').addEventListener('click', triggerBillsNotify);
  document.getElementById('btn-test-bill-notify').addEventListener('click', triggerBillsNotify);

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop.id);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllModals();
  });

  // Home Loan Simulator & Contract Modal
  document.getElementById('sim-extra-slider').addEventListener('input', updateMortgageSimulator);
  document.getElementById('btn-open-hl-modal').addEventListener('click', () => {
    const h = state.data?.homeLoan || {};
    const c = h.contract || {};
    document.getElementById('hl-in-bank').value = c.bank || 'ธนาคารอาคารสงเคราะห์ (ธอส)';
    document.getElementById('hl-in-contract').value = c.contract_no || '';
    document.getElementById('hl-in-original').value = c.original_principal || '';
    document.getElementById('hl-in-balance').value = c.current_balance || '';
    document.getElementById('hl-in-base').value = h.base || 9700;
    document.getElementById('hl-in-rate').value = c.interest_rate || '';
    document.getElementById('hl-in-term').value = c.term_years || 40;
    document.getElementById('hl-in-start').value = c.start_date || '';
    document.getElementById('hl-in-refinance').value = c.refinance_date || '';
    openModal('modal-homeloan');
  });
  document.getElementById('form-homeloan').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      bank: document.getElementById('hl-in-bank').value,
      contract_no: document.getElementById('hl-in-contract').value,
      original_principal: Number(document.getElementById('hl-in-original').value || 0),
      current_balance: Number(document.getElementById('hl-in-balance').value || 0),
      monthly_installment: Number(document.getElementById('hl-in-base').value || 9700),
      interest_rate: Number(document.getElementById('hl-in-rate').value || 0),
      term_years: Number(document.getElementById('hl-in-term').value || 40),
      start_date: document.getElementById('hl-in-start').value,
      refinance_date: document.getElementById('hl-in-refinance').value,
    };
    const res = await fetch('/api/settings/home-loan-contract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (json.ok) {
      closeModal('modal-homeloan');
      showToast('บันทึกข้อมูลสัญญาเงินกู้บ้านเรียบร้อยแล้ว', 'success');
      loadDashboard(false);
    } else {
      showToast(json.error || 'บันทึกไม่สำเร็จ', 'error');
    }
  });

  // Slip Upload OCR
  document.getElementById('slip-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const statusEl = document.getElementById('slip-parse-status');
    statusEl.textContent = 'กำลังวิเคราะห์รูปสลิปด้วย Gemini AI...';
    const fd = new FormData();
    fd.append('slip', file);
    try {
      const res = await fetch('/api/slips/parse', { method: 'POST', body: fd });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || 'อ่านสลิปไม่สำเร็จ');
      const p = json.parsed;
      document.getElementById('tx-slip-url').value = json.slip_image_url || '';
      document.getElementById('tx-type').value = p.type || 'expense';
      document.getElementById('tx-amount').value = p.amount || '';
      document.getElementById('tx-title').value = p.title || '';
      document.getElementById('tx-category').value = p.category || 'อื่นๆ';
      document.getElementById('tx-bank').value = p.bank_name || '';
      document.getElementById('tx-date').value = p.tx_date || '';
      document.getElementById('tx-time').value = p.tx_time || '';
      document.getElementById('tx-ref').value = p.slip_ref || '';
      statusEl.textContent = 'อ่านสลิปสำเร็จ! ตรวจสอบความถูกต้องแล้วกดบันทึกได้เลย';
      showToast('อ่านข้อมูลจากสลิปเรียบร้อย', 'success');
    } catch (err) {
      statusEl.textContent = err.message;
      showToast(err.message, 'error');
    }
  });

  // Add / Edit Transaction Submit
  document.getElementById('form-tx').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('tx-id').value;
    const payload = {
      type: document.getElementById('tx-type').value,
      amount: Number(document.getElementById('tx-amount').value),
      title: document.getElementById('tx-title').value,
      category: document.getElementById('tx-category').value,
      bank_name: document.getElementById('tx-bank').value,
      tx_date: document.getElementById('tx-date').value,
      tx_time: document.getElementById('tx-time').value || '00:00',
      slip_ref: document.getElementById('tx-ref').value,
      slip_image_url: document.getElementById('tx-slip-url').value,
      source: 'web',
    };
    const url = id ? `/api/transactions/${id}` : '/api/transactions';
    const method = id ? 'PUT' : 'POST';
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (json.ok) {
      closeModal('modal-tx');
      showToast(id ? 'แก้ไขรายการเรียบร้อยแล้ว' : 'บันทึกรายการเรียบร้อยแล้ว', 'success');
      loadDashboard(false);
    } else {
      showToast(json.error || 'บันทึกไม่สำเร็จ', 'error');
    }
  });

  // Add / Edit Bill Submit
  document.getElementById('form-bill').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('bill-id').value;
    const payload = {
      name: document.getElementById('bill-name').value,
      amount: Number(document.getElementById('bill-amount').value),
      due_day: Number(document.getElementById('bill-due-day').value),
      category: document.getElementById('bill-category').value,
      remind_days_before: Number(document.getElementById('bill-remind-days').value),
      notes: document.getElementById('bill-notes').value,
    };
    const url = id ? `/api/bills/${id}` : '/api/bills';
    const method = id ? 'PUT' : 'POST';
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (json.ok) {
      closeModal('modal-bill');
      showToast(id ? 'อัปเดตบิลประจำเดือนแล้ว' : 'เพิ่มบิลประจำเดือนแล้ว', 'success');
      loadDashboard(false);
    } else {
      showToast(json.error || 'บันทึกไม่สำเร็จ', 'error');
    }
  });

  // Backup Import JSON
  document.getElementById('backup-import-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!confirm('นำเข้าไฟล์ Backup นี้ (แทนที่รายการเดิมทั้งหมด) ใช่หรือไม่?')) {
      e.target.value = '';
      return;
    }
    try {
      const payload = JSON.parse(await file.text());
      const res = await fetch('/api/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, replace: true }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || 'นำเข้าไม่สำเร็จ');
      showToast(`นำเข้าสำเร็จ ${json.importedTransactions} รายการ และ ${json.importedBills} บิล`, 'success');
      closeModal('modal-bot');
      loadDashboard();
    } catch (err) {
      showToast(`นำเข้าล้มเหลว: ${err.message}`, 'error');
    } finally {
      e.target.value = '';
    }
  });

  checkAuthOnLoad();
});
