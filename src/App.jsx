import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const STORAGE_KEY = 'money_records_v1';
const GAS_URL_KEY = 'money_gas_url_v1';
const DEFAULT_GAS_URL =
  typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_GAS_URL
    ? String(import.meta.env.VITE_GAS_URL).trim()
    : '';

const CATEGORIES = [
  '分期 / 貸款', '家庭支出', '個人', '寵物 - 鼻鼻', '寵物 - 鵝鴨','飲食',
  '卡比', '灼墨', '轎車', '其他','集運中轉'
];
const CHANNELS = [
  '',
  '蝦皮',
  '拼多多',
  '淘寶',
  '酷澎',
  'momo',
  '超商',
  '全聯',
  'Uber Eats',
  'foodpanda',
  '實體門市',
  '其他',
];

const PAYMENTS = ['國泰', '中信', '台新', '富邦', '玉山', '現金', 'LINE Pay', '街口', '其他'];

function getCurrentMonthStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function getTodayStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeMonth(value, fallback = '') {
  const s = String(value || '').trim();
  const m = s.match(/^(\d{4})[-/](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
  return fallback;
}

function toNum(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function landedCost(row) {
  return toNum(row.amount) + toNum(row.fee) + toNum(row.shipping);
}

function formatMonthLabel(ym) {
  if (!ym) return '全部';
  const m = String(ym).match(/^(\d{4})-(\d{2})$/);
  return m ? `${m[1]}/${m[2]}` : ym;
}

function normalizeRecord(raw = {}) {
  const month = normalizeMonth(raw.month, getCurrentMonthStr());
  const billingMonth = normalizeMonth(
    raw.billingMonth ?? raw.billing_month,
    month
  );
  const expenseItem = String(
    raw['Expense Items'] ?? raw.expenseItems ?? raw.expense_items ?? raw.item ?? ''
  ).trim();
  const id =
    String(raw.id || '').trim() ||
    `TX-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  return {
    id,
    date: String(raw.date || '').trim() || getTodayStr(),
    month,
    billingMonth,
    'Expense Items': expenseItem,
    item: expenseItem,
    channel: String(raw.channel || '').trim(),
    payment: String(raw.payment || '國泰').trim() || '國泰',
    category: String(raw.category || '未分類').trim() || '未分類',
    subcategory: String(raw.subcategory || '').trim(),
    tracking: String(raw.tracking || '').trim(),
    weight: toNum(raw.weight, 0),
    amount: toNum(raw.amount, 0),
    fee: toNum(raw.fee, 0),
    shipping: toNum(raw.shipping, 0),
    note: String(raw.note ?? '').trim(),
  };
}

function toCloudPayloadRecord(row) {
  const norm = normalizeRecord(row);
  return {
    id: norm.id,
    date: norm.date,
    month: norm.month,
    billingMonth: norm.billingMonth,
    'Expense Items': norm['Expense Items'],
    item: norm['Expense Items'],
    channel: norm.channel,
    payment: norm.payment,
    category: norm.category,
    subcategory: norm.subcategory,
    tracking: norm.tracking,
    weight: norm.weight,
    amount: norm.amount,
    fee: norm.fee,
    shipping: norm.shipping,
    note: norm.note,
  };
}

function createEmptyForm(activeMonth) {
  const baseMonth = normalizeMonth(activeMonth, getCurrentMonthStr());
  return {
    id: '',
    date: getTodayStr(),
    month: baseMonth,
    billingMonth: baseMonth,
    item: '',
    channel: '',
    payment: '國泰',
    category: '飲食',
    subcategory: '',
    tracking: '',
    weight: '0',
    amount: '0',
    fee: '0',
    shipping: '0',
    note: '',
  };
}

function loadLocalRecords() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeRecord);
  } catch {
    return [];
  }
}

export default function App() {
  const [records, setRecords] = useState(() => loadLocalRecords());
  const [gasUrl, setGasUrl] = useState(() => {
    try {
      return localStorage.getItem(GAS_URL_KEY) || DEFAULT_GAS_URL;
    } catch {
      return DEFAULT_GAS_URL;
    }
  });

  const [activePage, setActivePage] = useState('all'); // 'all' | 'billing' | 'settings'
  const [activeMonth, setActiveMonth] = useState(() => getCurrentMonthStr());
  const [selectedCategory, setSelectedCategory] = useState('');
  const [searchText, setSearchText] = useState('');
  const [expandedIds, setExpandedIds] = useState(() => new Set());

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(() => createEmptyForm(getCurrentMonthStr()));
  const [syncStatus, setSyncStatus] = useState('就緒');
  const [isSyncing, setIsSyncing] = useState(false);

  const recordsRef = useRef(records);
  recordsRef.current = records;
  const deletedIdsRef = useRef(new Set());
  const pendingPushRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
    } catch {
      // ignore quota errors
    }
  }, [records]);

  const pushToCloud = useCallback(
    async (rowsToPush, { silent = false } = {}) => {
      const targetUrl = String(gasUrl || '').trim();
      if (!targetUrl) {
        if (!silent) setSyncStatus('未設定 GAS 網址（僅存本機）');
        return;
      }

      setIsSyncing(true);
      pendingPushRef.current = true;
      if (!silent) setSyncStatus('同步上傳中...');

      try {
        const cleanRows = rowsToPush
          .filter((r) => !deletedIdsRef.current.has(r.id))
          .map(toCloudPayloadRecord);

        await fetch(targetUrl, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ records: cleanRows }),
        });

        if (!silent) setSyncStatus(`已推送 ${cleanRows.length} 筆`);
      } catch (err) {
        if (!silent) setSyncStatus(`上傳失敗：${err?.message || '網路錯誤'}`);
      } finally {
        pendingPushRef.current = false;
        setIsSyncing(false);
      }
    },
    [gasUrl]
  );

  const pullFromCloud = useCallback(
    async ({ silent = false } = {}) => {
      const targetUrl = String(gasUrl || '').trim();
      if (!targetUrl) {
        if (!silent) setSyncStatus('未設定 GAS 網址');
        return;
      }
      if (pendingPushRef.current) return;

      setIsSyncing(true);
      if (!silent) setSyncStatus('雲端拉取中...');

      try {
        const res = await fetch(`${targetUrl}?t=${Date.now()}`, { cache: 'no-store' });
        const data = await res.json();
        if (!data || data.ok === false || !Array.isArray(data.records)) {
          throw new Error(data?.error || '回傳格式不正確');
        }

        const cloudIds = new Set(data.records.map((r) => String(r?.id || '').trim()));
        deletedIdsRef.current.forEach((id) => {
          if (!cloudIds.has(id)) {
            deletedIdsRef.current.delete(id);
          }
        });

        const normalized = data.records
          .map(normalizeRecord)
          .filter((r) => !deletedIdsRef.current.has(r.id));

        setRecords(normalized);
        if (!silent) setSyncStatus(`已同步 ${normalized.length} 筆`);
      } catch (err) {
        if (!silent) setSyncStatus(`拉取失敗：${err?.message || '網路錯誤'}`);
      } finally {
        setIsSyncing(false);
      }
    },
    [gasUrl]
  );

  useEffect(() => {
    if (gasUrl) {
      pullFromCloud({ silent: true });
    }
  }, [gasUrl, pullFromCloud]);

  const monthOptions = useMemo(() => {
    const set = new Set([getCurrentMonthStr()]);
    records.forEach((r) => {
      const m = activePage === 'billing' ? r.billingMonth : r.month;
      if (m) set.add(m);
    });
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [records, activePage]);

  const pageRows = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return records.filter((r) => {
      const m = activePage === 'billing' ? r.billingMonth : r.month;
      if (activeMonth && m !== activeMonth) return false;
      if (selectedCategory && r.category !== selectedCategory) return false;
      if (q) {
        const hay = [
          r['Expense Items'],
          r.item,
          r.category,
          r.subcategory,
          r.channel,
          r.payment,
          r.tracking,
          r.note,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [records, activePage, activeMonth, selectedCategory, searchText]);

  const categoryTotals = useMemo(() => {
    const map = new Map();
    CATEGORIES.forEach((cat) => map.set(cat, 0));
    records.forEach((r) => {
      const m = activePage === 'billing' ? r.billingMonth : r.month;
      if (activeMonth && m !== activeMonth) return;
      const cat = CATEGORIES.includes(r.category) ? r.category : '未分類';
      map.set(cat, (map.get(cat) || 0) + landedCost(r));
    });
    return CATEGORIES.map((cat) => ({ category: cat, total: map.get(cat) || 0 }));
  }, [records, activePage, activeMonth]);

  const paymentTotals = useMemo(() => {
    const map = new Map();
    pageRows.forEach((r) => {
      const key = r.payment || '其他';
      map.set(key, (map.get(key) || 0) + landedCost(r));
    });
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [pageRows]);

  const subcategoryByCategory = useMemo(() => {
    const catMap = new Map();
    CATEGORIES.forEach((cat) => catMap.set(cat, new Map()));

    pageRows.forEach((r) => {
      const cat = CATEGORIES.includes(r.category) ? r.category : '未分類';
      if (!catMap.has(cat)) catMap.set(cat, new Map());
      const subMap = catMap.get(cat);
      const label = String(r.subcategory || '').trim() || '未填小類';
      subMap.set(label, (subMap.get(label) || 0) + landedCost(r));
    });

    return [...catMap.entries()]
      .map(([cat, subMap]) => ({
        category: cat,
        total: [...subMap.values()].reduce((s, v) => s + v, 0),
        items: [...subMap.entries()].sort((a, b) => {
          const lenDiff = b[0].length - a[0].length;
          if (lenDiff !== 0) return lenDiff;
          if (b[1] !== a[1]) return b[1] - a[1];
          return a[0].localeCompare(b[0], 'zh-Hant');
        }),
      }))
      .filter((group) => group.items.length > 0);
  }, [pageRows]);

  const totalSpent = useMemo(
    () => pageRows.reduce((sum, r) => sum + landedCost(r), 0),
    [pageRows]
  );

  const openAddModal = () => {
    setForm(createEmptyForm(activeMonth));
    setModalOpen(true);
  };

  const openEditModal = (row) => {
    setForm({
      id: row.id,
      date: row.date || getTodayStr(),
      month: row.month || activeMonth || getCurrentMonthStr(),
      billingMonth: row.billingMonth || row.month || activeMonth || getCurrentMonthStr(),
      item: row['Expense Items'] || row.item || '',
      channel: row.channel || '',
      payment: row.payment || '國泰',
      category: row.category || '未分類',
      subcategory: row.subcategory || '',
      tracking: row.tracking || '',
      weight: String(row.weight ?? 0),
      amount: String(row.amount ?? 0),
      fee: String(row.fee ?? 0),
      shipping: String(row.shipping ?? 0),
      note: row.note ?? '',
    });
    setModalOpen(true);
  };

  const handleSaveTx = async (e) => {
    e.preventDefault();
    const cleanItem = String(form.item || '').trim();
    if (!cleanItem) return;

    const month = normalizeMonth(form.month, getCurrentMonthStr());
    const billingMonth = normalizeMonth(form.billingMonth, month);
    const id =
      String(form.id || '').trim() ||
      `TX-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    deletedIdsRef.current.delete(id);

    const nextRow = normalizeRecord({
      id,
      date: form.date,
      month,
      billingMonth,
      'Expense Items': cleanItem,
      item: cleanItem,
      channel: form.channel,
      payment: form.payment,
      category: form.category,
      subcategory: form.subcategory,
      tracking: form.tracking,
      weight: toNum(form.weight, 0),
      amount: toNum(form.amount, 0),
      fee: toNum(form.fee, 0),
      shipping: toNum(form.shipping, 0),
      note: form.note,
    });

    const current = recordsRef.current;
    const exists = current.some((r) => r.id === id);
    const nextList = exists
      ? current.map((r) => (r.id === id ? nextRow : r))
      : [nextRow, ...current];

    setRecords(nextList);
    setModalOpen(false);
    await pushToCloud(nextList);
  };

  const handleDeleteTx = async (id) => {
    const targetId = String(id || '').trim();
    if (!targetId) return;

    deletedIdsRef.current.add(targetId);
    const nextList = recordsRef.current.filter((r) => r.id !== targetId);
    setRecords(nextList);
    await pushToCloud(nextList);
  };

  const toggleExpand = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSaveGasUrl = () => {
    const clean = String(gasUrl || '').trim();
    try {
      localStorage.setItem(GAS_URL_KEY, clean);
    } catch {
      // ignore
    }
    setSyncStatus(clean ? '已儲存 GAS 網址' : '已清除 GAS 網址');
  };

  const maxPayment = Math.max(1, ...paymentTotals.map(([, v]) => v));

  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <h1>記帳管理系統</h1>
          <p>
            {syncStatus}
            {isSyncing ? '（處理中）' : ''}
          </p>
        </div>

        <div className="controls">
          <select
            value={activeMonth}
            onChange={(e) => setActiveMonth(e.target.value)}
            aria-label="選擇月份"
          >
            <option value="">全部月份</option>
            {monthOptions.map((m) => (
              <option key={m} value={m}>
                {formatMonthLabel(m)}
              </option>
            ))}
          </select>

          <input
            type="search"
            placeholder="搜尋品項／通路／備註"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />

          <button className="soft" onClick={() => pullFromCloud()}>
            重新同步
          </button>
          <button className="primary" onClick={openAddModal}>
            + 新增消費
          </button>
        </div>
      </header>

      <nav className="tabs">
        <button
          className={`tab ${activePage === 'all' ? 'active' : ''}`}
          onClick={() => setActivePage('all')}
        >
          全消費（歸屬月）
        </button>
        <button
          className={`tab ${activePage === 'billing' ? 'active' : ''}`}
          onClick={() => setActivePage('billing')}
        >
          信用卡對帳（billingMonth）
        </button>
        <button
          className={`tab ${activePage === 'settings' ? 'active' : ''}`}
          onClick={() => setActivePage('settings')}
        >
          同步設定
        </button>
        <button className="tab tab-action" onClick={openAddModal}>
          + 新增消費
        </button>
      </nav>

      <main className="container">
        {activePage === 'settings' ? (
          <section className="card">
            <h3>Google Apps Script 連線設定</h3>
            <div className="form-grid">
              <label style={{ gridColumn: '1 / -1' }}>
                Web App URL
                <input
                  type="url"
                  placeholder="https://script.google.com/macros/s/.../exec"
                  value={gasUrl}
                  onChange={(e) => setGasUrl(e.target.value)}
                />
              </label>
            </div>
            <div className="modal-actions">
              <button className="soft" onClick={() => pullFromCloud()}>
                立即拉取
              </button>
              <button className="primary" onClick={handleSaveGasUrl}>
                儲存網址
              </button>
            </div>
          </section>
        ) : (
          <>
            <section className="kpi-grid">
              <div className="card">
                <div className="kpi-label">
                  {activePage === 'billing' ? '對帳月總支出' : '歸屬月總支出'}
                </div>
                <div className="kpi-value">${totalSpent.toLocaleString()}</div>
                <div className="kpi-note">
                  {formatMonthLabel(activeMonth)}・筆數：{pageRows.length}
                </div>
              </div>
              <div className="card">
                <div className="kpi-label">篩選類別</div>
                <div className="kpi-value">{selectedCategory || '全部'}</div>
                <div className="kpi-note">點擊下方類別方塊可切換篩選</div>
              </div>
            </section>

            <section className="card">
              <div className="cat-grid">
                {categoryTotals.map(({ category, total }) => (
                  <button
                    key={category}
                    className={`cat-tile ${selectedCategory === category ? 'active' : ''}`}
                    onClick={() =>
                      setSelectedCategory((prev) => (prev === category ? '' : category))
                    }
                  >
                    <div className="cat-name">{category}</div>
                    <div className="cat-amt">${total.toLocaleString()}</div>
                  </button>
                ))}
              </div>
            </section>

            <section className="charts">
              <div className="card">
                <h4 style={{ margin: '0 0 12px' }}>支出方式分佈</h4>
                {paymentTotals.length === 0 ? (
                  <div className="kpi-note">尚無資料</div>
                ) : (
                  paymentTotals.map(([payment, sum]) => (
                    <div key={payment} className="bar-item">
                      <div className="bar-head">
                        <span>{payment}</span>
                        <span>${sum.toLocaleString()}</span>
                      </div>
                      <div className="bar-track">
                        <div
                          className="bar-fill"
                          style={{ width: `${Math.round((sum / maxPayment) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            {subcategoryByCategory.length > 0 && (
              <section className="card" style={{ marginTop: 12 }}>
                <h4 style={{ margin: '0 0 12px' }}>
                  小類統計（{formatMonthLabel(activeMonth)}）
                </h4>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                    gap: 12,
                    alignItems: 'start',
                  }}
                >
                  {subcategoryByCategory.map((group) => (
                    <div
                      key={group.category}
                      style={{
                        border: '1px solid var(--line)',
                        borderRadius: 14,
                        padding: '14px 16px',
                        background: 'var(--surface)',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'baseline',
                          gap: 12,
                          paddingBottom: 10,
                          marginBottom: 8,
                          borderBottom: '1px solid var(--line)',
                        }}
                      >
                        <strong style={{ fontSize: '0.98rem' }}>{group.category}</strong>
                        <span
                          style={{
                            fontWeight: 700,
                            fontVariantNumeric: 'tabular-nums',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          ${group.total.toLocaleString()}
                        </span>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        {group.items.map(([sub, sum], idx) => (
                          <div
                            key={sub}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'flex-start',
                              gap: 12,
                              padding: '6px 8px',
                              borderRadius: 8,
                              fontSize: '0.86rem',
                              background:
                                idx % 2 === 1 ? 'rgba(0, 0, 0, 0.025)' : 'transparent',
                            }}
                          >
                            <span style={{ wordBreak: 'break-word', lineHeight: 1.35 }}>
                              {sub}
                            </span>
                            <strong
                              style={{
                                fontVariantNumeric: 'tabular-nums',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              ${sum.toLocaleString()}
                            </strong>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section className="card">
              <h4 style={{ margin: '0 0 12px' }}>消費明細（{pageRows.length} 筆）</h4>

              <div className="tx-card-list">
                {pageRows.length === 0 ? (
                  <div className="kpi-note">目前條件下沒有消費紀錄</div>
                ) : (
                  pageRows.map((row) => {
                    const isOpen = expandedIds.has(row.id);
                    const title = row['Expense Items'] || row.item || '未命名項目';
                    return (
                      <article
                        key={row.id}
                        className={`tx-card ${isOpen ? 'is-open' : ''}`}
                        onClick={() => toggleExpand(row.id)}
                      >
                        <div className="tx-card-top">
                          <span className="tx-date">{row.date}</span>
                          <span className="tx-amount">
                            ${landedCost(row).toLocaleString()}
                          </span>
                        </div>

                        <div className="tx-title">{title}</div>

                        <div className="tx-meta">
                          <span className="tx-badge">{row.category}</span>
                          {row.subcategory && (
                            <span className="sub-tag">{row.subcategory}</span>
                          )}
                          <span>{row.payment}</span>
                          {row.channel && <span>・{row.channel}</span>}
                          <span className="tx-expand-hint">
                            {isOpen ? '收合' : '展開'}
                          </span>
                        </div>

                        {isOpen && (
                          <div
                            className="tx-card-detail"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="tx-detail-row">
                              <span>歸屬月 / 對帳月</span>
                              <strong>
                                {row.month} / {row.billingMonth}
                              </strong>
                            </div>
                            <div className="tx-detail-row">
                              <span>帳單 / 手續費 / 運費</span>
                              <strong>
                                ${toNum(row.amount).toLocaleString()} / $
                                {toNum(row.fee).toLocaleString()} / $
                                {toNum(row.shipping).toLocaleString()}
                              </strong>
                            </div>
                            {row.tracking && (
                              <div className="tx-detail-row">
                                <span>追蹤單號</span>
                                <strong>{row.tracking}</strong>
                              </div>
                            )}
                            {toNum(row.weight) > 0 && (
                              <div className="tx-detail-row">
                                <span>重量</span>
                                <strong>{row.weight} kg</strong>
                              </div>
                            )}
                            {row.note && (
                              <div className="tx-detail-row">
                                <span>備註</span>
                                <strong>{row.note}</strong>
                              </div>
                            )}

                            <div className="tx-card-bottom">
                              <span className="tx-sub">{row.id}</span>
                              <div style={{ display: 'flex', gap: 8 }}>
                                <button
                                  type="button"
                                  className="soft"
                                  onClick={() => openEditModal(row)}
                                >
                                  編輯
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteTx(row.id)}
                                >
                                  刪除
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          </>
        )}
      </main>

      {modalOpen && (
        <div
          className="modal-backdrop"
          onClick={() => setModalOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>{form.id ? '編輯消費' : '新增消費'}</h3>
            <form onSubmit={handleSaveTx}>
              <div className="form-grid">
                <label>
                  日期
                  <input
                    type="date"
                    value={form.date}
                    onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                    required
                  />
                </label>

                <label>
                  歸屬月
                  <input
                    type="month"
                    value={form.month}
                    onChange={(e) => setForm((f) => ({ ...f, month: e.target.value }))}
                    required
                  />
                </label>

                <label>
                  信用卡月份（對帳用）
                  <input
                    type="month"
                    value={form.billingMonth}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, billingMonth: e.target.value }))
                    }
                    required
                  />
                </label>

                <label>
                  通路
                  <select
                    value={form.channel}
                    onChange={(e) => setForm((f) => ({ ...f, channel: e.target.value }))}
                  >
                    {CHANNELS.map((c) => (
                      <option key={c || 'none'} value={c}>
                        {c || '無 / 未填'}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  支出方式
                  <select
                    value={form.payment}
                    onChange={(e) => setForm((f) => ({ ...f, payment: e.target.value }))}
                  >
                    {PAYMENTS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  消費類別
                  <select
                    value={form.category}
                    onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  細節小類
                  <input
                    type="text"
                    value={form.subcategory}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, subcategory: e.target.value }))
                    }
                  />
                </label>

                <label>
                  支出項目（Expense Items）
                  <input
                    type="text"
                    value={form.item}
                    onChange={(e) => setForm((f) => ({ ...f, item: e.target.value }))}
                    required
                  />
                </label>

                <label>
                  帳單金額
                  <input
                    type="number"
                    step="any"
                    value={form.amount}
                    onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                  />
                </label>

                <label>
                  運費
                  <input
                    type="number"
                    step="any"
                    value={form.shipping}
                    onChange={(e) => setForm((f) => ({ ...f, shipping: e.target.value }))}
                  />
                </label>

                <label>
                  手續費
                  <input
                    type="number"
                    step="any"
                    value={form.fee}
                    onChange={(e) => setForm((f) => ({ ...f, fee: e.target.value }))}
                  />
                </label>

                <label>
                  重量
                  <input
                    type="number"
                    step="any"
                    value={form.weight}
                    onChange={(e) => setForm((f) => ({ ...f, weight: e.target.value }))}
                  />
                </label>

                <label style={{ gridColumn: '1 / -1' }}>
                  追蹤單號
                  <input
                    type="text"
                    value={form.tracking}
                    onChange={(e) => setForm((f) => ({ ...f, tracking: e.target.value }))}
                  />
                </label>

                <label style={{ gridColumn: '1 / -1' }}>
                  備註 / 小計明細
                  <textarea
                    rows={3}
                    value={form.note}
                    onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                  />
                </label>
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="soft"
                  onClick={() => setModalOpen(false)}
                >
                  取消
                </button>
                <button type="submit" className="primary">
                  儲存
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}