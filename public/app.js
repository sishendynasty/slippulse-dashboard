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

const state = {
  year: null,
  month: null,
  date: '',
  cycleStartDay: 24,
  typeFilter: '',
  search: '',
  chartMode: 'daily', // 'daily' | 'yearly'
  data: null,
  cashflowChart: null,
  categoryChart: null,
};

function fmtThaiShortDate(iso) {
  if (!iso) return '-';
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${THAI_MONTHS_SHORT[m - 1]} ${y}`;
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
    success: 'border-emerald-500/40 bg-emerald-950/90 text-emerald-200',
    error: 'border-rose-500/40 bg-rose-950/90 text-rose-200',
    info: 'border-indigo-500/40 bg-slate-900/95 text-slate-100',
  };
  el.className = `rounded-xl border px-4 py-3 text-xs font-medium shadow-xl backdrop-blur-md transition-all sm:text-sm ${colors[type] || colors.info}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 300);
  }, 3600);
}

function openModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('hidden');
  el.classList.add('flex');
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('hidden');
  el.classList.remove('flex');
}

function populatePeriodSelectors(data) {
  const monthSel = document.getElementById('filter-month');
  const yearSel = document.getElementById('filter-year');
  const daySel = document.getElementById('filter-day');
  const cycleSel = document.getElementById('filter-cycle');

  if (cycleSel && data?.cycleStartDay) {
    cycleSel.value = String(data.cycleStartDay);
  }

  if (!monthSel.options.length) {
    THAI_MONTHS.forEach((name, idx) => {
      const opt = document.createElement('option');
      opt.value = idx + 1;
      opt.textContent = `รอบเดือน${name}`;
      monthSel.appendChild(opt);
    });
  }

  if (!yearSel.options.length) {
    const baseYear = data?.now ? data.now.year : new Date().getFullYear();
    for (let y = baseYear - 3; y <= baseYear + 1; y++) {
      const opt = document.createElement('option');
      opt.value = y;
      opt.textContent = `${y} (พ.ศ. ${y + 543})`;
      yearSel.appendChild(opt);
    }
  }

  monthSel.value = state.month;
  yearSel.value = state.year;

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
    rangeLabel.textContent = `ช่วงคำนวณ: ${fmtThaiShortDate(data.monthly.startDate)} – ${fmtThaiShortDate(data.monthly.endDate)} (${data.monthly.transactionCount} รายการ)`;
  }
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

    if (bot.connected) {
      botBadge.innerHTML = `<span class="h-2 w-2 rounded-full bg-emerald-400"></span> Telegram: ${escapeHtml(bot.username)}`;
    } else {
      botBadge.innerHTML = `<span class="h-2 w-2 rounded-full bg-amber-400"></span> Telegram: รอตั้งค่า Token`;
    }

    if (bot.geminiConfigured) {
      geminiBadge.innerHTML = `<span class="h-2 w-2 rounded-full bg-emerald-400"></span> Gemini AI: พร้อมใช้งาน`;
    } else {
      geminiBadge.innerHTML = `<span class="h-2 w-2 rounded-full bg-sky-400"></span> Gemini AI: โหมดทดสอบ`;
    }

    // Default tx date input to Bangkok today
    const txDateInput = document.getElementById('tx-date');
    if (txDateInput && !txDateInput.value) txDateInput.value = now.dateStr;
  } catch (err) {
    console.error('Status fetch failed:', err);
  }
}

async function loadDashboard() {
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
  populatePeriodSelectors(json);
  renderKPIs(json);
  renderCashflowChart(json);
  renderCategoryChart(json);
  renderHomeLoan(json.homeLoan);
  renderBills(json.bills);
  renderTransactions(json.transactions);
  renderNotifyPreview(json);
}

function renderHomeLoan(h) {
  if (!h) return;
  document.getElementById('home-base-label').textContent = fmtTHB(h.base);
  const cyclePaidEl = document.getElementById('home-cycle-paid');
  const cycleExtraEl = document.getElementById('home-cycle-extra');

  if (h.cyclePaidDone) {
    cyclePaidEl.textContent = fmtTHB(h.cyclePaid);
    cyclePaidEl.className = 'mt-1.5 text-lg font-bold text-emerald-400 tabular-nums sm:text-xl';
    cycleExtraEl.textContent = `✅ โอนแล้ว • ทบ ${h.cycleExtra >= 0 ? '+' : ''}${fmtTHB(h.cycleExtra)}`;
    cycleExtraEl.className = 'mt-0.5 text-[11px] text-emerald-300';
  } else {
    cyclePaidEl.textContent = 'ยังไม่โอน';
    cyclePaidEl.className = 'mt-1.5 text-lg font-bold text-amber-400 sm:text-xl';
    cycleExtraEl.textContent = `⏳ ครบกำหนดไม่เกิน ${fmtThaiShortDate(h.dueDateStr)}`;
    cycleExtraEl.className = 'mt-0.5 text-[11px] text-amber-300/90';
  }

  document.getElementById('home-total-extra').textContent =
    (h.totalExtraAll >= 0 ? '+' : '-') + fmtTHB(Math.abs(h.totalExtraAll));
  document.getElementById('home-payment-count').textContent = `สะสมจาก ${h.paymentCount} งวดที่โอน ธอส`;
  document.getElementById('home-total-paid').textContent = fmtTHB(h.totalPaidAll);

  const recentEl = document.getElementById('home-recent-list');
  if (!h.history || !h.history.length) {
    recentEl.innerHTML = '<span class="text-slate-500">ยังไม่มีรายการโอน ธอส</span>';
  } else {
    recentEl.innerHTML = h.history
      .slice(0, 3)
      .map(
        (item) =>
          `<div class="flex items-center justify-between gap-2">
            <span class="text-slate-400">${escapeHtml(item.tx_date)}</span>
            <span>${fmtTHB(item.amount)} <span class="text-cyan-400">(${item.extra >= 0 ? '+' : ''}${Number(item.extra).toLocaleString('th-TH')})</span></span>
          </div>`
      )
      .join('');
  }

  renderHomeLoanPage(h);
}

function simulateMortgage(balance, annualRatePct, monthlyPayment) {
  if (balance <= 0 || monthlyPayment <= 0) return null;
  const r = (annualRatePct / 100) / 12;
  let bal = balance;
  let months = 0;
  let totalInterest = 0;
  while (bal > 0.01 && months < 600) {
    const interest = bal * r;
    const principal = monthlyPayment - interest;
    if (principal <= 0) return { infinite: true };
    bal = Math.max(0, bal - principal);
    totalInterest += interest;
    months += 1;
  }
  return { months, years: months / 12, totalInterest };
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
    box.innerHTML = `<p class="text-slate-400">กรุณาระบุ <strong>ยอดหนี้คงเหลือ</strong> และ <strong>อัตราดอกเบี้ย</strong> ในปุ่ม "⚙️ ตั้งค่าสัญญาเงินกู้" (หรือส่งไฟล์ PDF สัญญาให้ช่วยนำเข้า) เพื่อคำนวณจำลองการโปะครับ</p>`;
    return;
  }

  const normal = simulateMortgage(balance, rate, base);
  const boosted = simulateMortgage(balance, rate, base + extra);
  if (!normal || normal.infinite || !boosted || boosted.infinite) {
    box.innerHTML = `<p class="text-rose-400">ค่างวดต่ำกว่าดอกเบี้ยต่อเดือน ไม่สามารถปิดยอดได้</p>`;
    return;
  }

  const savedMonths = Math.max(0, normal.months - boosted.months);
  const savedInterest = Math.max(0, normal.totalInterest - boosted.totalInterest);
  const fmtYm = (m) => `${Math.floor(m / 12)} ปี ${m % 12} เดือน`;

  box.innerHTML = `
    <div class="flex justify-between"><span class="text-slate-400">จ่ายปกติ (${fmtTHB(base)}/ด.):</span><strong class="text-slate-200">${fmtYm(normal.months)}</strong></div>
    <div class="flex justify-between"><span class="text-cyan-300">จ่ายพร้อมโปะ (${fmtTHB(base + extra)}/ด.):</span><strong class="text-cyan-400">${fmtYm(boosted.months)}</strong></div>
    <div class="border-t border-slate-800 pt-2 flex justify-between"><span class="text-emerald-300">🎉 ปิดหนี้เร็วขึ้น:</span><strong class="text-emerald-400">${fmtYm(savedMonths)}</strong></div>
    <div class="flex justify-between"><span class="text-emerald-300">💰 ประหยัดดอกเบี้ยได้:</span><strong class="text-emerald-400">${fmtTHB(savedInterest)}</strong></div>
  `;
}

function renderHomeLoanPage(h) {
  const c = h.contract || {};
  document.getElementById('hl-bank-name').textContent = c.bank || 'ธนาคารอาคารสงเคราะห์ (ธอส)';
  document.getElementById('hl-contract-sub').textContent = c.contract_no
    ? `เลขที่สัญญา: ${c.contract_no}${c.start_date ? ` • เริ่มสัญญา ${fmtThaiShortDate(c.start_date)}` : ''}`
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
  document.getElementById('hl-term-info').textContent = `สัญญากู้ ${c.term_years || 30} ปี`;
  document.getElementById('hl-monthly-base').textContent = fmtTHB(h.base);
  document.getElementById('hl-rate-info').textContent = c.interest_rate > 0 ? `ดอกเบี้ย ${c.interest_rate}% ต่อปี` : 'ดอกเบี้ย: รอระบุจากสัญญา';
  document.getElementById('hl-extra-total').textContent = (h.totalExtraAll >= 0 ? '+' : '-') + fmtTHB(Math.abs(h.totalExtraAll));
  document.getElementById('hl-extra-count').textContent = `จาก ${h.paymentCount} งวดที่โอน ธอส`;
  document.getElementById('hl-refinance-date').textContent = c.refinance_date ? fmtThaiShortDate(c.refinance_date) : 'ยังไม่ระบุ';

  document.getElementById('hl-history-total').textContent = `รวม ${fmtTHB(h.totalPaidAll)} (${h.paymentCount} งวด)`;
  const tbody = document.getElementById('hl-history-tbody');
  if (!h.history || !h.history.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="py-6 text-center text-slate-500">ยังไม่มีรายการโอน ธอส</td></tr>';
  } else {
    tbody.innerHTML = h.history
      .map(
        (item) => `
          <tr>
            <td class="py-2.5 text-slate-200">${escapeHtml(item.tx_date)}</td>
            <td class="py-2.5 text-right font-medium text-white">${fmtTHB(item.amount)}</td>
            <td class="py-2.5 text-right text-slate-400">${fmtTHB(item.base)}</td>
            <td class="py-2.5 text-right font-semibold ${item.extra >= 0 ? 'text-cyan-400' : 'text-rose-400'}">
              ${item.extra >= 0 ? '+' : ''}${fmtTHB(item.extra)}
            </td>
          </tr>
        `
      )
      .join('');
  }

  updateMortgageSimulator();
}

function renderKPIs(data) {
  const { monthly, todaySummary, bills } = data;
  document.getElementById('today-date-label').textContent = todaySummary.date;
  document.getElementById('today-income').textContent = fmtTHB(todaySummary.income);
  document.getElementById('today-expense').textContent = fmtTHB(todaySummary.expense);

  document.getElementById('kpi-income').textContent = fmtTHB(monthly.totalIncome);
  document.getElementById('kpi-expense').textContent = fmtTHB(monthly.totalExpense);
  document.getElementById('kpi-expense-sub').textContent = `${monthly.transactionCount} รายการในเดือน${THAI_MONTHS[monthly.month - 1]}`;

  const netEl = document.getElementById('kpi-net');
  netEl.textContent = (monthly.netBalance >= 0 ? '+' : '-') + fmtTHB(Math.abs(monthly.netBalance));
  netEl.className = `mt-2.5 truncate text-lg font-bold tracking-tight tabular-nums sm:mt-3 sm:text-2xl xl:text-3xl ${
    monthly.netBalance >= 0 ? 'text-white' : 'text-rose-400'
  }`;

  const savingsRate =
    monthly.totalIncome > 0
      ? Math.round(((monthly.totalIncome - monthly.totalExpense) / monthly.totalIncome) * 100)
      : 0;
  document.getElementById('kpi-savings-rate').textContent =
    monthly.totalIncome > 0 ? `อัตราคงเหลือ ${savingsRate}% ของรายรับ` : 'ยังไม่มีรายรับในเดือนนี้';

  const unpaidBills = bills.filter((b) => !b.is_paid_this_month);
  const unpaidTotal = unpaidBills.reduce((acc, b) => acc + b.amount, 0);
  const paidCount = bills.length - unpaidBills.length;
  document.getElementById('kpi-bills-due').textContent = fmtTHB(unpaidTotal);
  document.getElementById('kpi-bills-sub').textContent = `จ่ายแล้ว ${paidCount} / ${bills.length} รายการ (ค้าง ${unpaidBills.length})`;
}

function renderCashflowChart(data) {
  const ctx = document.getElementById('cashflowChart').getContext('2d');
  const subtitle = document.getElementById('chart-subtitle');

  let labels = [];
  let incomeSeries = [];
  let expenseSeries = [];

  if (state.chartMode === 'daily') {
    subtitle.textContent = `เปรียบเทียบรายรับ-รายจ่ายรายวัน — ${fmtThaiShortDate(data.monthly.startDate)} ถึง ${fmtThaiShortDate(data.monthly.endDate)}`;
    labels = data.monthly.daily.map((d) => d.label || `${d.day}`);
    incomeSeries = data.monthly.daily.map((d) => d.income);
    expenseSeries = data.monthly.daily.map((d) => d.expense);
  } else {
    const cycleDesc = data.cycleStartDay > 1 ? `(ตัดรอบวันที่ ${data.cycleStartDay})` : '(ตามปฏิทิน)';
    subtitle.textContent = `ภาพรวมรายรับ-รายจ่ายทั้ง 12 รอบเดือน — ปี ${data.yearly.year} ${cycleDesc}`;
    labels = THAI_MONTHS_SHORT;
    incomeSeries = data.yearly.months.map((m) => m.income);
    expenseSeries = data.yearly.months.map((m) => m.expense);
  }

  if (state.cashflowChart) state.cashflowChart.destroy();

  state.cashflowChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'รายรับ',
          data: incomeSeries,
          backgroundColor: 'rgba(16, 185, 129, 0.8)',
          hoverBackgroundColor: '#10b981',
          borderRadius: 6,
          maxBarThickness: 22,
        },
        {
          label: 'รายจ่าย',
          data: expenseSeries,
          backgroundColor: 'rgba(244, 63, 94, 0.8)',
          hoverBackgroundColor: '#f43f5e',
          borderRadius: 6,
          maxBarThickness: 22,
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
          labels: { color: '#cbd5e1', boxWidth: 10, boxHeight: 10, usePointStyle: true },
        },
        tooltip: {
          backgroundColor: '#0f172a',
          borderColor: 'rgba(148,163,184,0.2)',
          borderWidth: 1,
          titleColor: '#f8fafc',
          bodyColor: '#cbd5e1',
          padding: 10,
          callbacks: {
            label: (c) => ` ${c.dataset.label}: ${fmtTHB(c.raw)}`,
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: '#94a3b8', font: { size: 11 } },
        },
        y: {
          beginAtZero: true,
          grid: { color: 'rgba(148, 163, 184, 0.08)' },
          ticks: {
            color: '#94a3b8',
            font: { size: 11 },
            callback: (v) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v),
          },
        },
      },
    },
  });
}

function renderCategoryChart(data) {
  const ctx = document.getElementById('categoryChart').getContext('2d');
  const legendEl = document.getElementById('category-legend');
  const cats = data.monthly.categories;
  const totalExp = data.monthly.totalExpense;

  if (state.categoryChart) state.categoryChart.destroy();

  if (!cats.length) {
    state.categoryChart = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['ไม่มีรายจ่าย'],
        datasets: [{ data: [1], backgroundColor: ['#1e293b'], borderWidth: 0 }],
      },
      options: { cutout: '72%', plugins: { legend: { display: false }, tooltip: { enabled: false } } },
    });
    legendEl.innerHTML = '<p class="text-center text-slate-500 py-4">ยังไม่มีรายจ่ายในเดือนนี้</p>';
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
          borderColor: '#0f172a',
          borderWidth: 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '70%',
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#0f172a',
          callbacks: {
            label: (c) => ` ${c.label}: ${fmtTHB(c.raw)}`,
          },
        },
      },
    },
  });

  legendEl.innerHTML = cats
    .map((c, i) => {
      const pct = totalExp > 0 ? Math.round((c.total / totalExp) * 100) : 0;
      const color = CATEGORY_COLORS[i % CATEGORY_COLORS.length];
      return `
        <div class="flex items-center justify-between rounded-lg bg-slate-900/60 px-2.5 py-1.5">
          <div class="flex items-center gap-2 truncate">
            <span class="h-2.5 w-2.5 shrink-0 rounded-full" style="background:${color}"></span>
            <span class="truncate text-slate-200">${escapeHtml(c.category)}</span>
          </div>
          <div class="shrink-0 pl-2 text-right tabular-nums">
            <span class="font-medium text-white">${fmtTHB(c.total)}</span>
            <span class="ml-1 text-slate-400">(${pct}%)</span>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderBills(bills) {
  const grid = document.getElementById('bills-grid');
  if (!bills.length) {
    grid.innerHTML = `
      <div class="col-span-full rounded-xl border border-dashed border-slate-800 py-8 text-center text-sm text-slate-500">
        ยังไม่มีรายการค่าใช้จ่ายประจำเดือน — กด "+ เพิ่มบิลประจำเดือน" เพื่อตั้งค่าแจ้งเตือนได้เลย
      </div>
    `;
    return;
  }

  grid.innerHTML = bills
    .map((b) => {
      let badgeHtml = '';
      let borderCls = 'border-slate-800/80';

      if (b.status === 'paid') {
        badgeHtml = `<span class="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-400">✓ จ่ายแล้วเดือนนี้</span>`;
        borderCls = 'border-emerald-500/20 opacity-80';
      } else if (b.status === 'overdue') {
        badgeHtml = `<span class="rounded-full bg-rose-500/20 px-2.5 py-0.5 text-[11px] font-medium text-rose-300">🚨 เกินกำหนด ${Math.abs(b.days_until_due)} วัน</span>`;
        borderCls = 'border-rose-500/40 bg-rose-950/15';
      } else if (b.status === 'due_today') {
        badgeHtml = `<span class="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">🔴 ครบกำหนดวันนี้!</span>`;
        borderCls = 'border-amber-500/40 bg-amber-950/15';
      } else if (b.status === 'upcoming') {
        badgeHtml = `<span class="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">⏰ อีก ${b.days_until_due} วัน</span>`;
        borderCls = 'border-amber-500/30';
      } else {
        badgeHtml = `<span class="rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] text-slate-300">อีก ${b.days_until_due} วัน</span>`;
      }

      return `
        <div class="flex flex-col justify-between rounded-xl border ${borderCls} bg-slate-900/70 p-4 transition hover:border-slate-700">
          <div>
            <div class="flex items-start justify-between gap-2">
              <div>
                <h3 class="font-medium text-white">${escapeHtml(b.name)}</h3>
                <p class="mt-0.5 text-xs text-slate-400">${escapeHtml(b.category)} • ${
                  b.due_day >= 31
                    ? `จ่ายไม่เกิน<strong class="text-slate-200">สิ้นเดือน (วันที่ ${b.actual_due_day})</strong>`
                    : `จ่ายก่อนวันที่ <strong class="text-slate-200">${b.actual_due_day}</strong>`
                }</p>
              </div>
              ${badgeHtml}
            </div>
            <p class="mt-3 text-xl font-bold text-slate-100 tabular-nums">${fmtTHB(b.amount)}</p>
            ${b.notes ? `<p class="mt-1 text-xs text-slate-500">${escapeHtml(b.notes)}</p>` : ''}
          </div>
          <div class="mt-4 flex items-center justify-between border-t border-slate-800/80 pt-3 text-xs">
            <button onclick="toggleBillPaid(${b.id})" class="rounded-lg px-2.5 py-1.5 font-medium transition ${
              b.is_paid_this_month
                ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                : 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
            }">
              ${b.is_paid_this_month ? 'ยกเลิกสถานะจ่ายแล้ว' : '✓ ทำเครื่องหมายว่าจ่ายแล้ว'}
            </button>
            <div class="flex items-center gap-1">
              <button onclick="editBill(${b.id})" class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white" title="แก้ไข">✏️</button>
              <button onclick="deleteBill(${b.id})" class="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400" title="ลบ">🗑️</button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderTransactions(txs) {
  const tbody = document.getElementById('tx-tbody');
  const mobileList = document.getElementById('tx-mobile-list');
  document.getElementById('tx-count-label').textContent = `แสดง ${txs.length} รายการ`;

  if (!txs.length) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" class="py-10 text-center text-sm text-slate-500">
          ไม่พบรายการในช่วงเวลาหรือเงื่อนไขที่เลือก
        </td>
      </tr>
    `;
    if (mobileList) {
      mobileList.innerHTML = `
        <div class="rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">
          ไม่พบรายการในช่วงเวลาหรือเงื่อนไขที่เลือก
        </div>
      `;
    }
    return;
  }

  if (mobileList) {
    mobileList.innerHTML = txs
      .map((tx) => {
        const isIncome = tx.type === 'income';
        return `
          <div class="rounded-xl border border-slate-800/80 bg-slate-900/70 p-3.5">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0 flex-1">
                <div class="truncate text-sm font-medium text-white">${escapeHtml(tx.title)}</div>
                <div class="mt-0.5 text-[11px] text-slate-400">
                  ${escapeHtml(tx.tx_date)} ${escapeHtml(tx.tx_time || '00:00')} น. • ${escapeHtml(tx.bank_name || 'ไม่ระบุ')}
                </div>
              </div>
              <div class="shrink-0 text-right font-semibold tabular-nums ${isIncome ? 'text-emerald-400' : 'text-rose-400'}">
                ${isIncome ? '+' : '-'}${fmtTHB(tx.amount)}
              </div>
            </div>
            <div class="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-800/70 pt-2 text-[11px]">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="rounded-full bg-slate-800 px-2 py-0.5 text-slate-300">${escapeHtml(tx.category)}</span>
                <span class="rounded-full ${tx.source === 'telegram' ? 'bg-sky-500/15 text-sky-300' : 'bg-slate-800 text-slate-400'} px-2 py-0.5">${escapeHtml(tx.source)}</span>
              </div>
              <div class="flex items-center gap-2">
                ${tx.slip_image_url ? `<button onclick="viewSlip('${escapeHtml(tx.slip_image_url)}')" class="text-indigo-300 hover:underline">ดูสลิป</button>` : ''}
                <button onclick="deleteTx(${tx.id})" class="text-slate-500 hover:text-rose-400">ลบ</button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  tbody.innerHTML = txs
    .map((tx) => {
      const isIncome = tx.type === 'income';
      const sourceBadge =
        tx.source === 'telegram'
          ? `<span class="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs font-medium text-sky-300">Telegram</span>`
          : tx.source === 'statement'
          ? `<span class="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300">Statement</span>`
          : `<span class="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300">${escapeHtml(tx.source || 'Web')}</span>`;

      const slipCell = tx.slip_image_url
        ? `<button onclick="viewSlip('${escapeHtml(tx.slip_image_url)}')" class="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-indigo-300 hover:border-indigo-500">ดูสลิป</button>`
        : `<span class="text-xs text-slate-600">-</span>`;

      return `
        <tr class="transition hover:bg-slate-800/35">
          <td class="py-3 pl-2 text-xs text-slate-300 tabular-nums">
            <div class="font-medium text-slate-200">${escapeHtml(tx.tx_date)}</div>
            <div class="text-slate-500">${escapeHtml(tx.tx_time || '00:00')} น.</div>
          </td>
          <td class="py-3">
            <div class="font-medium text-white">${escapeHtml(tx.title)}</div>
            <div class="text-xs text-slate-400">
              ${escapeHtml(tx.bank_name || 'ไม่ระบุธนาคาร')}
              ${tx.slip_ref ? `• Ref: ${escapeHtml(tx.slip_ref)}` : ''}
            </div>
          </td>
          <td class="py-3">
            <span class="rounded-full bg-slate-800/90 px-2.5 py-1 text-xs text-slate-300">${escapeHtml(tx.category)}</span>
          </td>
          <td class="py-3">${sourceBadge}</td>
          <td class="py-3 text-center">${slipCell}</td>
          <td class="py-3 text-right font-semibold tabular-nums ${isIncome ? 'text-emerald-400' : 'text-rose-400'}">
            ${isIncome ? '+' : '-'}${fmtTHB(tx.amount)}
          </td>
          <td class="py-3 pr-2 text-right">
            <button onclick="deleteTx(${tx.id})" class="rounded-lg p-1.5 text-xs text-slate-500 transition hover:bg-rose-500/15 hover:text-rose-400" title="ลบรายการ">ลบ</button>
          </td>
        </tr>
      `;
    })
    .join('');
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
    box.innerHTML = `<span class="text-slate-400">✅ ไม่มีบิลใกล้ครบกำหนดในขณะนี้</span>`;
  } else {
    box.innerHTML =
      `<p class="mb-1 font-medium text-amber-300">⏰ แจ้งเตือนบิลที่ต้องจ่าย:</p>` +
      upcoming
        .map(
          (b) =>
            `<div class="text-slate-300">• ${escapeHtml(b.name)} — ${fmtTHB(b.amount)} (ก่อนวันที่ ${b.actual_due_day})</div>`
        )
        .join('');
  }
}

// --- Interactive Actions ---
window.viewSlip = (url) => {
  document.getElementById('lightbox-img').src = url;
  openModal('modal-slip-view');
};

window.deleteTx = async (id) => {
  if (!confirm('ต้องการลบรายการนี้ใช่หรือไม่?')) return;
  const res = await fetch(`/api/transactions/${id}`, { method: 'DELETE' });
  const json = await res.json();
  if (json.ok) {
    showToast('ลบรายการเรียบร้อยแล้ว', 'success');
    loadDashboard();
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
    showToast(json.is_paid_this_month ? 'บันทึกว่าจ่ายบิลเดือนนี้แล้ว ✓' : 'ยกเลิกสถานะจ่ายแล้ว', 'success');
    loadDashboard();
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
    loadDashboard();
  }
};

async function triggerDailyNotify() {
  const res = await fetch('/api/notify/test-daily', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const json = await res.json();
  if (json.sent) {
    showToast('ส่งสรุปรายวันไปยัง Telegram เรียบร้อยแล้ว!', 'success');
  } else {
    showToast(json.reason || 'ไม่สามารถส่งไปยัง Telegram ได้', 'error');
  }
}

async function triggerBillsNotify() {
  const res = await fetch('/api/notify/test-bills', { method: 'POST' });
  const json = await res.json();
  if (json.sent) {
    showToast('ส่งแจ้งเตือนบิลประจำเดือนไปยัง Telegram แล้ว!', 'success');
  } else {
    showToast(json.reason || 'ไม่สามารถส่งแจ้งเตือนบิลได้', 'error');
  }
}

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

let countdownStarted = false;

function showLockScreen() {
  document.getElementById('lock-screen').classList.remove('hidden');
  document.getElementById('app-shell').classList.add('hidden');
  const input = document.getElementById('login-password');
  if (input) {
    input.value = '';
    setTimeout(() => input.focus(), 50);
  }
}

function unlockDashboard() {
  document.getElementById('lock-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
  document.getElementById('login-error').classList.add('hidden');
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
    if (json.ok && json.authenticated) {
      unlockDashboard();
    } else {
      showLockScreen();
    }
  } catch {
    showLockScreen();
  }
}

// --- Event Listeners ---
document.addEventListener('DOMContentLoaded', () => {
  // Login & Logout handlers
  document.getElementById('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('login-error');
    const btn = document.getElementById('btn-login-submit');
    const password = document.getElementById('login-password').value;

    errEl.classList.add('hidden');
    btn.disabled = true;
    btn.textContent = 'กำลังตรวจสอบ...';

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
      btn.textContent = 'ปลดล็อกเข้าใช้งาน';
    }
  });

  document.getElementById('btn-logout').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    showLockScreen();
    showToast('ล็อกหน้าจอเรียบร้อยแล้ว', 'info');
  });
  // Period & Cycle filters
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
      showToast(
        cycleStartDay > 1
          ? `เปลี่ยนเป็นรอบเงินเดือน (เริ่มวันที่ ${cycleStartDay}) แล้ว`
          : 'เปลี่ยนเป็นรอบตามปฏิทิน (วันที่ 1–สิ้นเดือน) แล้ว',
        'success'
      );
      loadDashboard();
    }
  });
  document.getElementById('filter-month').addEventListener('change', (e) => {
    state.month = Number(e.target.value);
    state.date = '';
    loadDashboard();
  });
  document.getElementById('filter-year').addEventListener('change', (e) => {
    state.year = Number(e.target.value);
    state.date = '';
    loadDashboard();
  });
  document.getElementById('filter-day').addEventListener('change', (e) => {
    state.date = e.target.value;
    loadDashboard();
  });
  document.getElementById('btn-reset-today').addEventListener('click', () => {
    const curr = state.data?.currentCycle;
    state.year = curr ? curr.year : null;
    state.month = curr ? curr.month : null;
    state.date = '';
    loadDashboard();
  });

  // Chart mode toggle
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

  // Transaction type filter & search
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

  // Modals open/close
  document.getElementById('btn-open-tx-modal').addEventListener('click', () => {
    document.getElementById('form-tx').reset();
    document.getElementById('tx-slip-url').value = '';
    document.getElementById('slip-parse-status').textContent = 'รองรับสลิปทุกธนาคาร (JPG, PNG, WEBP) หรือกรอกข้อมูลด้านล่างเองได้';
    if (state.data?.now) {
      document.getElementById('tx-date').value = state.data.now.dateStr;
      document.getElementById('tx-time').value = state.data.now.timeStr;
    }
    openModal('modal-tx');
  });

  document.getElementById('btn-open-bill-modal').addEventListener('click', () => {
    document.getElementById('modal-bill-title').textContent = 'เพิ่มค่าใช้จ่ายประจำเดือน';
    document.getElementById('form-bill').reset();
    document.getElementById('bill-id').value = '';
    openModal('modal-bill');
  });

  document.getElementById('btn-open-bot-modal').addEventListener('click', () => openModal('modal-bot'));

  // Page tab switcher (Overview vs Home Loan Debt)
  const navOverview = document.getElementById('nav-tab-overview');
  const navHomeLoan = document.getElementById('nav-tab-homeloan');
  const viewOverview = document.getElementById('view-overview');
  const viewHomeLoan = document.getElementById('view-homeloan');

  function switchPageTab(tab) {
    if (tab === 'homeloan') {
      viewOverview.classList.add('hidden');
      viewHomeLoan.classList.remove('hidden');
      navHomeLoan.className = 'inline-flex items-center gap-1.5 rounded-xl bg-cyan-600/90 px-3.5 py-1.5 text-xs font-medium text-white shadow-sm transition sm:text-sm';
      navOverview.className = 'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium text-slate-400 transition hover:bg-slate-800/80 hover:text-white sm:text-sm';
    } else {
      viewHomeLoan.classList.add('hidden');
      viewOverview.classList.remove('hidden');
      navOverview.className = 'inline-flex items-center gap-1.5 rounded-xl bg-indigo-600/90 px-3.5 py-1.5 text-xs font-medium text-white shadow-sm transition sm:text-sm';
      navHomeLoan.className = 'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-medium text-slate-400 transition hover:bg-slate-800/80 hover:text-white sm:text-sm';
    }
  }
  navOverview.addEventListener('click', () => switchPageTab('overview'));
  navHomeLoan.addEventListener('click', () => switchPageTab('homeloan'));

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
    document.getElementById('hl-in-term').value = c.term_years || 30;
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
      term_years: Number(document.getElementById('hl-in-term').value || 30),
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
      showToast('บันทึกข้อมูลสัญญาเงินกู้บ้านเรียบร้อยแล้ว!', 'success');
      loadDashboard();
    } else {
      showToast(json.error || 'บันทึกไม่สำเร็จ', 'error');
    }
  });
  document.getElementById('btn-edit-home-base').addEventListener('click', async () => {
    const current = state.data?.homeLoan?.base || 9700;
    const input = prompt('กำหนดค่างวดบ้านปกติ (บาท/เดือน) สำหรับคำนวณยอดทบ:', String(current));
    if (input === null) return;
    const base = Number(input);
    if (!Number.isFinite(base) || base <= 0) {
      showToast('กรุณากรอกตัวเลขที่ถูกต้อง', 'error');
      return;
    }
    const res = await fetch('/api/settings/home-loan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ base }),
    });
    const json = await res.json();
    if (json.ok) {
      showToast(`อัปเดตค่างวดบ้านปกติเป็น ${fmtTHB(json.base)} แล้ว`, 'success');
      loadDashboard();
    }
  });
  document.getElementById('btn-trigger-daily-notify').addEventListener('click', triggerDailyNotify);
  document.getElementById('btn-trigger-bills-notify').addEventListener('click', triggerBillsNotify);
  document.getElementById('btn-test-bill-notify').addEventListener('click', triggerBillsNotify);

  document.getElementById('backup-import-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!confirm('นำเข้าไฟล์ Backup นี้ (แทนที่รายการเดิมทั้งหมด) ใช่หรือไม่?')) {
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      const res = await fetch('/api/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, replace: true }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error || 'นำเข้าไม่สำเร็จ');
      showToast(`นำเข้าสำเร็จ ${json.importedTransactions} รายการ และ ${json.importedBills} บิล!`, 'success');
      closeModal('modal-bot');
      loadDashboard();
    } catch (err) {
      showToast(`นำเข้าล้มเหลว: ${err.message}`, 'error');
    } finally {
      e.target.value = '';
    }
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });

  // Slip Upload -> Gemini Vision Parse
  document.getElementById('slip-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const statusEl = document.getElementById('slip-parse-status');
    statusEl.textContent = '⏳ กำลังวิเคราะห์รูปสลิปด้วย AI...';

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

      statusEl.textContent =
        json.mode === 'gemini'
          ? '✅ อ่านสลิปด้วย Gemini AI สำเร็จ! ตรวจสอบความถูกต้องแล้วกดบันทึกได้เลย'
          : '✅ จำลองข้อมูลสลิปแล้ว (โหมดทดสอบ — ใส่ GEMINI_API_KEY ใน .env เพื่ออ่านสลิปจริง)';
      showToast('อ่านข้อมูลจากสลิปเรียบร้อย', 'success');
    } catch (err) {
      statusEl.textContent = `❌ ${err.message}`;
      showToast(err.message, 'error');
    }
  });

  // Submit Transaction Form
  document.getElementById('form-tx').addEventListener('submit', async (e) => {
    e.preventDefault();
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
    const res = await fetch('/api/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (json.ok) {
      closeModal('modal-tx');
      showToast('บันทึกรายการเรียบร้อยแล้ว!', 'success');
      loadDashboard();
    } else {
      showToast(json.error || 'บันทึกไม่สำเร็จ', 'error');
    }
  });

  // Submit Bill Form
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
      showToast(id ? 'อัปเดตบิลประจำเดือนแล้ว' : 'เพิ่มบิลประจำเดือนแล้ว!', 'success');
      loadDashboard();
    } else {
      showToast(json.error || 'บันทึกไม่สำเร็จ', 'error');
    }
  });

  checkAuthOnLoad();
});
