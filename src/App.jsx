import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

function formatMonthLabel(raw) {
  if (!raw) return '';
  const str = String(raw).trim();
  const ymMatch = str.match(/^(\d{4})[-/](\d{1,2})/);
  if (ymMatch) {
    return `${ymMatch[1]}/${ymMatch[2].padStart(2, '0')}`;
  }
  const d = raw instanceof Date ? raw : new Date(str);
  if (!Number.isNaN(d.getTime())) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(d);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    if (year && month) return `${year}/${month}`;
  }
  return str;
}

function formatDateLabel(raw) {
  if (!raw) return '';
  const str = String(raw).trim();
  const ymdMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymdMatch) {
    return `${ymdMatch[2].padStart(2, '0')}/${ymdMatch[3].padStart(2, '0')}`;
  }
  const d = raw instanceof Date ? raw : new Date(str);
  if (!Number.isNaN(d.getTime())) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Taipei',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(d);
    const month = parts.find((p) => p.type === 'month')?.value;
    const day = parts.find((p) => p.type === 'day')?.value;
    if (month && day) return `${month}/${day}`;
  }
  return str;
}

function normalizeYearMonth(raw) {
  const str = String(raw || '').trim();
  const m = str.match(/^(\d{4})[-/](\d{1,2})$/);
  if (!m) return '';
  const monthNum = Number(m[2]);
  if (monthNum < 1 || monthNum > 12) return '';
  return `${m[1]}-${String(monthNum).padStart(2, '0')}`;
}

const DEFAULT_SYNC_URL =
  'https://script.google.com/macros/s/AKfycbwIgy9cqaskybYOKzxpAY6fvaHpL05wPXwSPrV79ZDGVsIrD2eEeRxfxqhsByXHX4Q/exec';

const PAGES = [
  '首頁', '全消費', '現金', '國泰', '中信', '富邦', '永豐',
  '拚多多', '蝦皮', '淘寶', '1688', '集運'
];
const CHANNELS = ['拚多多', '蝦皮', '1688', '淘寶', '酷澎', '超商', '外送平台', '實體門市', '其他'];
const PAYMENT_METHODS = ['國泰', '中信', '富邦', '永豐', '現金'];
const CARD_PAGES = ['國泰', '中信', '富邦', '永豐'];
const ALL_SCOPES = [...CHANNELS, ...PAYMENT_METHODS];

const CATEGORIES = [
  '分期 / 貸款', '家庭支出', '個人', '寵物 - 鼻鼻', '寵物 - 鵝鴨', '飲食',
  '卡比', '灼墨', '轎車', '其他', '集運中轉'
];

const STORAGE_RECORDS = 'ledger_react_records_v1';
const STORAGE_URL = 'ledger_react_sync_url_v1';
const BATCH_CHECKED_STORAGE_KEY = 'ledger_react_batch_checked_v1';
const EMPTY_FORM = {
  date: '2026-12-01',
  month: '2026-12',
  billingMonth: '2026-12',
  channel: '蝦皮',
  payment: '國泰',
  category: '個人',
  subcategory: '',
  note: '',
  item: '',
  tracking: '',
  weight: 0,
  amount: 0,
  fee: 0,
  shipping: 0
};

function normalizeRecord(row = {}) {
  const { level: _removedLevel, ...rest } = row;
  const rawChannel = String(rest.channel || '').trim();
  const rawPayment = String(rest.payment || '').trim();
  const month = normalizeYearMonth(rest.month) || String(rest.month || '').trim();
  const billingMonth =
    normalizeYearMonth(rest.billingMonth ?? rest.billing_month) ||
    String(rest.billingMonth ?? rest.billing_month ?? month).trim();
  const expenseItem = String(
    rest['Expense Items'] ?? rest.expenseItems ?? rest.expense_items ?? rest.item ?? ''
  ).trim();

  let channel = rawChannel;
  let payment = rawPayment;

  if (PAYMENT_METHODS.includes(rawChannel) && !payment) {
    payment = rawChannel;
    channel = '一般消費';
  }
  if (!payment && PAYMENT_METHODS.includes(rawPayment)) {
    payment = rawPayment;
  }

  return {
    ...rest,
    id: String(rest.id ?? ''),
    month,
    billingMonth,
    'Expense Items': expenseItem,
    item: expenseItem,
    channel,
    payment,
    note: String(rest.note ?? rest.memo ?? '').trim()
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
    weight: Number(norm.weight || 0),
    amount: Number(norm.amount || 0),
    fee: Number(norm.fee || 0),
    shipping: Number(norm.shipping || 0),
    note: norm.note,
  };
}

function matchesPage(row, activePage) {
  if (activePage === '首頁' || activePage === '全消費') return true;
  if (activePage === '集運') {
    return (
      row.category === '集運中轉' ||
      row.channel === '集運' ||
      Boolean(String(row.tracking || '').trim())
    );
  }
  return row.channel === activePage || row.payment === activePage;
}

function normalizeTracking(raw) {
  return String(raw ?? '').trim().toUpperCase();
}

function landedCost(row) {
  if (row.category === '集運中轉') return 0;
  return Number(row.amount || 0) + Number(row.fee || 0) + Number(row.shipping || 0);
}

function calcLargestRemainder(totalFee, totalWeight, rowsText) {
  const safeWeight = Number(totalWeight) > 0 ? Number(totalWeight) : 1;
  const lines = rowsText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const items = lines.map((line, idx) => {
    const [tracking = '', weightStr = '0'] = line.split(',').map((s) => s.trim());
    const weight = Number(weightStr || 0);
    const exact = Number(totalFee || 0) * (weight / safeWeight);
    const base = Math.floor(exact);
    return {
      idx,
      tracking,
      weight,
      base,
      rem: exact - base + (idx + 1) * 1e-7,
      fee: base
    };
  });

  const diff = Number(totalFee || 0) - items.reduce((sum, x) => sum + x.base, 0);
  [...items]
    .sort((a, b) => b.rem - a.rem)
    .slice(0, Math.max(0, diff))
    .forEach((item) => {
      item.fee += 1;
    });

  return items;
}

export default function App() {
  const [records, setRecords] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_RECORDS);
      return saved ? JSON.parse(saved).map(normalizeRecord) : [];
    } catch {
      return [];
    }
  });
  const [syncUrl] = useState(() => localStorage.getItem(STORAGE_URL) || DEFAULT_SYNC_URL);
  const [status, setStatus] = useState('自動同步中...');
  const [activePage, setActivePage] = useState('首頁');
  const [selectedMonth, setSelectedMonth] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [expandedIds, setExpandedIds] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [checkedTrackingMap, setCheckedTrackingMap] = useState(() => {
    try {
      const raw = localStorage.getItem(BATCH_CHECKED_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const [batchQueue, setBatchQueue] = useState(() => {
    try {
      const raw = localStorage.getItem('ledger_react_batch_queue_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [showTxModal, setShowTxModal] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const [batchFee, setBatchFee] = useState(657);
  const [batchWeight, setBatchWeight] = useState(12);
  const [batchText, setBatchText] = useState('YT0725082837845,0.34');

  const hasPulledRef = useRef(false);
  const isSyncingRef = useRef(false);
  const deletedIdsRef = useRef(new Set());

  useEffect(() => {
    localStorage.setItem(STORAGE_RECORDS, JSON.stringify(records));
  }, [records]);

  useEffect(() => {
    localStorage.setItem(STORAGE_URL, syncUrl);
  }, [syncUrl]);

  useEffect(() => {
    try {
      localStorage.setItem(BATCH_CHECKED_STORAGE_KEY, JSON.stringify(checkedTrackingMap));
    } catch {
      // 忽略儲存空間限制
    }
  }, [checkedTrackingMap]);

  useEffect(() => {
    try {
      localStorage.setItem('ledger_react_batch_queue_v1', JSON.stringify(batchQueue));
    } catch {
      // 忽略儲存空間限制
    }
  }, [batchQueue]);

  const months = useMemo(
    () =>
      [
        ...new Set(
          records
            .flatMap((r) => [r.month, r.billingMonth])
            .map(normalizeYearMonth)
            .filter(Boolean)
        )
      ]
        .sort()
        .reverse(),
    [records]
  );

  const activeMonth = useMemo(() => {
    if (selectedMonth && months.includes(selectedMonth)) return selectedMonth;
    return months[0] || new Date().toISOString().slice(0, 7);
  }, [selectedMonth, months]);

  const pageRows = useMemo(() => {
    const isCardPage = CARD_PAGES.includes(activePage);
    return records.filter((r) => {
      const targetMonth = isCardPage ? (r.billingMonth || r.month) : r.month;
      return targetMonth === activeMonth && matchesPage(r, activePage);
    });
  }, [records, activeMonth, activePage]);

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
        items: [...subMap.entries()].sort((a, b) => b[1] - a[1]),
      }))
      .filter((group) => group.items.length > 0);
  }, [pageRows]);

  const categoryTotals = useMemo(() => {
    const map = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
    pageRows.forEach((r) => {
      map[r.category] = (map[r.category] || 0) + landedCost(r);
    });
    return map;
  }, [pageRows]);

  const visibleRows = useMemo(() => {
    const base = selectedCategory
      ? pageRows.filter((r) => r.category === selectedCategory)
      : pageRows;

    const toSortDate = (raw) =>
      String(raw || '')
        .trim()
        .replaceAll('-', '/')
        .replace(/(\d{4})\/(\d{1,2})\/(\d{1,2})/, (_, y, m, d) =>
          `${y}/${m.padStart(2, '0')}/${d.padStart(2, '0')}`
        );

    return [...base].sort((a, b) => {
      if (activePage === '全消費') {
        const aIsLoan = a.category === '分期 / 貸款' ? 0 : 1;
        const bIsLoan = b.category === '分期 / 貸款' ? 0 : 1;
        if (aIsLoan !== bIsLoan) return aIsLoan - bIsLoan;
      }

      const dateDiff = toSortDate(a.date).localeCompare(toSortDate(b.date));
      if (dateDiff !== 0) return dateDiff;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
  }, [pageRows, selectedCategory, activePage]);

  const totalExpense = pageRows.reduce((s, r) => s + landedCost(r), 0);
  const totalCard = pageRows.reduce((s, r) => s + Number(r.amount || 0), 0);
  const totalShipping = pageRows.reduce((s, r) => s + Number(r.shipping || 0), 0);

  const batchPreview = useMemo(
    () => calcLargestRemainder(batchFee, batchWeight, batchText),
    [batchFee, batchWeight, batchText]
  );

  const recordsRef = useRef(records);
  useEffect(() => {
    recordsRef.current = records;
  }, [records]);

  const pullFromCloud = useCallback(async (silent = false) => {
    if (!syncUrl || isSyncingRef.current) return;
    isSyncingRef.current = true;
    if (!silent) setStatus('自動同步中...');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const sep = syncUrl.includes('?') ? '&' : '?';
      const res = await fetch(`${syncUrl}${sep}_t=${Date.now()}`, {
        cache: 'no-store',
        signal: controller.signal
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '讀取失敗');

      const cloudIds = new Set(
        (data.records || []).map((r) => String(r?.id ?? '').trim())
      );
      deletedIdsRef.current.forEach((id) => {
        if (!cloudIds.has(id)) {
          deletedIdsRef.current.delete(id);
        }
      });

      const prevRecords = recordsRef.current;
      const nextRecords = (data.records || [])
        .filter((remoteRow) => !deletedIdsRef.current.has(String(remoteRow?.id ?? '').trim()))
        .map((remoteRow) => {
          const normalized = normalizeRecord(remoteRow);
          if (!normalized.note) {
            const cached = prevRecords.find((c) => c.id === normalized.id);
            if (cached?.note) return { ...normalized, note: cached.note };
          }
          return normalized;
        });

      setRecords(nextRecords);
      hasPulledRef.current = true;
      setStatus(`已同步最新資料（${nextRecords.length} 筆）`);
    } catch (err) {
      setStatus(
        err?.name === 'AbortError'
          ? '同步逾時，先使用本機資料'
          : `同步失敗：${err.message}`
      );
    } finally {
      clearTimeout(timer);
      isSyncingRef.current = false;
    }
  }, [syncUrl]);

  const [batchMonthFilter, setBatchMonthFilter] = useState('ALL');

  const pushToCloud = useCallback(async (nextRecords) => {
    if (!syncUrl) return;
    if (!hasPulledRef.current && nextRecords.length === 0) return;
    setStatus('自動儲存中...');
    try {
      const payloadRows = nextRecords
        .filter((r) => !deletedIdsRef.current.has(String(r.id ?? '').trim()))
        .map(toCloudPayloadRecord);

      await fetch(syncUrl, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ records: payloadRows })
      });
      setStatus(`已同步至試算表（${new Date().toLocaleTimeString()}）`);
    } catch (err) {
      setStatus(`儲存失敗：${err.message}`);
    }
  }, [syncUrl]);

  const groupedBatchEntries = useMemo(() => {
    const map = new Map();
    for (const item of batchQueue) {
      const m = item.month || activeMonth;
      if (batchMonthFilter !== 'ALL' && m !== batchMonthFilter) continue;
      const bId = item.batchId || `legacy-${m}`;
      if (!map.has(bId)) map.set(bId, []);
      map.get(bId).push(item);
    }
    return Array.from(map.entries());
  }, [batchQueue, batchMonthFilter, activeMonth]);

  useEffect(() => {
    pullFromCloud(false);
  }, [pullFromCloud]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        pullFromCloud(true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [pullFromCloud]);

  function toggleExpand(id) {
    setExpandedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function openAddModal() {
    const isShippingPage = activePage === '集運';
    const defaultChannel = isShippingPage
      ? '集運'
      : CHANNELS.includes(activePage)
      ? activePage
      : '蝦皮';
    const defaultPayment = PAYMENT_METHODS.includes(activePage) ? activePage : '國泰';
    setEditingId(null);
    setForm({
      ...EMPTY_FORM,
      date: `${activeMonth}-01`,
      month: activeMonth,
      billingMonth: activeMonth,
      channel: defaultChannel,
      payment: defaultPayment,
      category: isShippingPage ? '集運中轉' : '個人'
    });
    setShowTxModal(true);
  }

  function openEditModal(row) {
    setEditingId(row.id);
    const expenseItem = row['Expense Items'] || row.item || '';
    setForm({
      date: row.date || `${activeMonth}-01`,
      month: row.month || activeMonth,
      billingMonth: row.billingMonth || row.month || activeMonth,
      channel: row.channel || '蝦皮',
      payment: row.payment || '國泰',
      category: row.category || '個人',
      subcategory: row.subcategory || '',
      note: row.note || '',
      item: expenseItem,
      tracking: row.tracking || '',
      weight: Number(row.weight || 0),
      amount: Number(row.amount || 0),
      fee: Number(row.fee || 0),
      shipping: Number(row.shipping || 0),
    });
    setShowTxModal(true);
  }

  async function handleSaveTx(e) {
    e.preventDefault();
    const isEdit = Boolean(editingId);
    const id = isEdit ? String(editingId) : String(Date.now());
    const trimmedNote = form.note.trim();
    const trimmedItem = form.item.trim();
    deletedIdsRef.current.delete(id);

    const updatedRow = normalizeRecord({
      id,
      ...form,
      subcategory: form.subcategory.trim(),
      note: trimmedNote,
      'Expense Items': trimmedItem,
      item: trimmedItem,
      tracking: form.tracking.trim(),
      weight: Number(form.weight || 0),
      amount: Number(form.amount || 0),
      fee: Number(form.fee || 0),
      shipping: Number(form.shipping || 0)
    });

    const next = isEdit
      ? records.map((r) => (r.id === editingId ? updatedRow : r))
      : [updatedRow, ...records];

    setRecords(next);
    if (!isEdit) {
      setExpandedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    }
    setEditingId(null);
    setShowTxModal(false);
    await pushToCloud(next);
  }

  async function handleDelete(id) {
    const targetId = String(id ?? '');
    deletedIdsRef.current.add(targetId);
    const next = records.filter((r) => String(r.id) !== targetId);
    setRecords(next);
    setExpandedIds((prev) => prev.filter((item) => String(item) !== targetId));
    await pushToCloud(next);
  }

  async function handleApplyBatch() {
    const selectedItems = (batchQueue || []).filter((item) => {
      const key = normalizeTracking(item.tracking);
      if (!key) return false;
      if (typeof item.checked === 'boolean') return item.checked;
      return Boolean(checkedTrackingMap[key]);
    });

    if (!selectedItems.length) return;

    const map = new Map(
      selectedItems.map((x) => [normalizeTracking(x.tracking), x])
    );

    const matchedKeys = new Set();
    const updatedRecords = records.map((r) => {
      const key = normalizeTracking(r.tracking);
      if (!map.has(key)) return r;
      matchedKeys.add(key);
      const hit = map.get(key);
      return normalizeRecord({
        ...r,
        weight: Number(hit.weight ?? r.weight ?? 0),
        shipping: Number(hit.fee ?? r.shipping ?? 0),
      });
    });

    const newTransitRows = selectedItems
      .filter((item) => !matchedKeys.has(normalizeTracking(item.tracking)))
      .map((item, idx) => {
        const rawTracking = String(item.tracking || '').trim();
        const month = item.month || activeMonth;
        const label = `集運分攤 ${rawTracking}`;
        return normalizeRecord({
          id: `${Date.now()}-${idx}`,
          date: `${month}-01`,
          month,
          billingMonth: month,
          channel: '集運',
          payment: '',
          category: '集運中轉',
          subcategory: '批次分攤',
          note: '',
          'Expense Items': label,
          item: label,
          tracking: rawTracking,
          weight: Number(item.weight || 0),
          amount: 0,
          fee: 0,
          shipping: Number(item.fee || 0),
        });
      });

    const next = [...newTransitRows, ...updatedRecords];

    setCheckedTrackingMap((prev) => {
      const updated = { ...prev };
      for (const item of selectedItems) {
        updated[normalizeTracking(item.tracking)] = true;
      }
      return updated;
    });

    setRecords(next);
    await pushToCloud(next);
  }

  const maxCat = Math.max(1, ...Object.values(categoryTotals));
  const scopeTotals = Object.fromEntries(
    ALL_SCOPES.map((sc) => [
      sc,
      pageRows.filter((r) => r.channel === sc || r.payment === sc).reduce((s, r) => s + landedCost(r), 0)
    ])
  );
  const maxScope = Math.max(1, ...Object.values(scopeTotals));

  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <h1>記帳總覽系統</h1>
          <p>{status}</p>
        </div>
        <div className="controls">
          <select
            value={selectedMonth}
            onChange={(e) => {
              setSelectedMonth(e.target.value);
              setSelectedCategory('');
            }}
          >
            <option value="">月份（{formatMonthLabel(activeMonth)}）</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {formatMonthLabel(m)}
              </option>
            ))}
          </select>
          <button className="primary" onClick={openAddModal}>+ 新增消費</button>
        </div>
      </header>

      <nav className="tabs">
        {PAGES.map((page) => (
          <button
            key={page}
            className={`tab ${activePage === page ? 'active' : ''}`}
            onClick={() => {
              setActivePage(page);
              setSelectedCategory('');
            }}
          >
            {page}
          </button>
        ))}
      </nav>

      <main className="container">
        <section className="kpi-grid">
          <div className="card">
            <div className="kpi-label">{activePage}・當月支出（落地成本）</div>
            <div className="kpi-value">${totalExpense.toLocaleString()}</div>
            <div className="kpi-note">{formatMonthLabel(activeMonth)}·全部紀錄合計</div>
          </div>
          <div className="card">
            <div className="kpi-label">帳單金額合計（對卡費）</div>
            <div className="kpi-value">${totalCard.toLocaleString()}</div>
            <div className="kpi-note">當月帳單總額</div>
          </div>
          <div className="card">
            <div className="kpi-label">分攤運費合計</div>
            <div className="kpi-value">${totalShipping.toLocaleString()}</div>
            <div className="kpi-note">筆數：{pageRows.length}</div>
          </div>
        </section>

        <section className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>{activePage}・消費類別 ({formatMonthLabel(activeMonth)})</h3>
            {selectedCategory && (
              <button className="soft" onClick={() => setSelectedCategory('')}>
                清除篩選：{selectedCategory}
              </button>
            )}
          </div>
          <div className="cat-grid">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                className={`cat-tile ${selectedCategory === cat ? 'active' : ''}`}
                onClick={() => setSelectedCategory((prev) => (prev === cat ? '' : cat))}
              >
                <div className="cat-name">{cat}</div>
                <div className="cat-amt">${(categoryTotals[cat] || 0).toLocaleString()}</div>
              </button>
            ))}
          </div>
        </section>

        {activePage === '集運' && (
          <section className="card" style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <h3 style={{ margin: 0 }}>集運批次整數分攤（最大餘數法）</h3>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.9rem' }}>
                批次月份
                <select
                  value={batchMonthFilter}
                  onChange={(e) => setBatchMonthFilter(e.target.value)}
                >
                  <option value="ALL">全部月份</option>
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {formatMonthLabel(m)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="form-grid" style={{ marginTop: 12, marginBottom: 12 }}>
              <label>
                總運費
                <input type="number" value={batchFee} onChange={(e) => setBatchFee(e.target.value)} />
              </label>
              <label>
                計費總重 (kg)
                <input type="number" step="0.01" value={batchWeight} onChange={(e) => setBatchWeight(e.target.value)} />
              </label>
            </div>

            <textarea
              rows={4}
              style={{ width: '100%' }}
              placeholder={'YT0725082837845,0.34'}
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
            />

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, marginBottom: 12 }}>
              <button
                type="button"
                className="soft"
                onClick={() => {
                  const existingSet = new Set(
                    records.map((r) => String(r.tracking || '').trim()).filter(Boolean)
                  );
                  setBatchQueue((prev) =>
                    prev.map((item) => {
                      const inScope =
                        batchMonthFilter === 'ALL' ||
                        (item.month || activeMonth) === batchMonthFilter;
                      if (!inScope) return item;
                      const key = String(item.tracking || '').trim();
                      return { ...item, checked: existingSet.has(key) };
                    })
                  );
                }}
              >
                只勾已建單
              </button>
              <button type="button" className="soft" onClick={() => setBatchText('')}>
                清除草稿
              </button>
              <button
                type="button"
                className="soft"
                onClick={() => {
                  if (!batchPreview.length) return;
                  const targetMonth = batchMonthFilter === 'ALL' ? activeMonth : batchMonthFilter;
                  const batchId = `batch-${Date.now()}`;
                  const existingSet = new Set(
                    records.map((r) => String(r.tracking || '').trim()).filter(Boolean)
                  );
                  const newRows = batchPreview
                    .filter((item) => String(item.tracking || '').trim())
                    .map((item, idx) => {
                      const key = String(item.tracking || '').trim();
                      return {
                        uid: `${batchId}-${idx}-${key}`,
                        batchId,
                        month: targetMonth,
                        tracking: key,
                        weight: Number(item.weight || 0),
                        fee: Number(item.fee || 0),
                        checked: existingSet.has(key)
                      };
                    });
                  if (!newRows.length) return;
                  setBatchQueue((prev) => [...newRows, ...prev]);
                  setBatchText('');
                }}
              >
                加入清單（另開一單）
              </button>
              <button
                type="button"
                className="soft"
                onClick={() =>
                  setBatchQueue((prev) =>
                    batchMonthFilter === 'ALL'
                      ? []
                      : prev.filter((item) => (item.month || activeMonth) !== batchMonthFilter)
                  )
                }
              >
                {batchMonthFilter === 'ALL'
                  ? '清空全部批次'
                  : `清空 ${formatMonthLabel(batchMonthFilter)} 批次`}
              </button>
              <button type="button" className="primary" onClick={handleApplyBatch}>
                寫入並同步
              </button>
            </div>

            <div style={{ display: 'grid', gap: 10 }}>
              {groupedBatchEntries.length ? (
                groupedBatchEntries.map(([batchId, rows]) => {
                  const batchMonth = rows[0]?.month || activeMonth;
                  const batchTotalFee = rows.reduce((s, r) => s + Number(r.fee || 0), 0);
                  return (
                    <div
                      key={batchId}
                      style={{ border: '1px solid var(--border, #ddd)', borderRadius: 10, padding: 10, display: 'grid', gap: 6 }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <strong style={{ fontSize: '0.9rem' }}>
                          {formatMonthLabel(batchMonth)}・單號群組（{rows.length} 筆 / 合計 ${batchTotalFee}）
                        </strong>
                        <button
                          type="button"
                          className="soft"
                          onClick={() => setBatchQueue((prev) => prev.filter((row) => row.batchId !== batchId))}
                        >
                          刪整單
                        </button>
                      </div>
                      {rows.map((item) => {
                        const key = String(item.tracking || '').trim();
                        const isMatched = records.some((r) => String(r.tracking || '').trim() === key);
                        return (
                          <div
                            key={item.uid}
                            style={{
                              display: 'grid',
                              gridTemplateColumns: 'auto 1fr 84px 84px auto auto',
                              alignItems: 'center',
                              gap: 6,
                              fontSize: '0.86rem'
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(item.checked)}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setBatchQueue((prev) =>
                                  prev.map((row) => (row.uid === item.uid ? { ...row, checked } : row))
                                );
                              }}
                            />
                            <span>{key} <small>({isMatched ? '已建單' : '未建單'})</small></span>
                            <input
                              type="number"
                              step="0.01"
                              value={item.weight ?? 0}
                              onChange={(e) => {
                                const weight = Number(e.target.value || 0);
                                setBatchQueue((prev) =>
                                  prev.map((row) => (row.uid === item.uid ? { ...row, weight } : row))
                                );
                              }}
                            />
                            <input
                              type="number"
                              value={item.fee ?? 0}
                              onChange={(e) => {
                                const fee = Number(e.target.value || 0);
                                setBatchQueue((prev) =>
                                  prev.map((row) => (row.uid === item.uid ? { ...row, fee } : row))
                                );
                              }}
                            />
                            <select
                              value={item.month || activeMonth}
                              onChange={(e) => {
                                const month = e.target.value;
                                setBatchQueue((prev) =>
                                  prev.map((row) => (row.uid === item.uid ? { ...row, month } : row))
                                );
                              }}
                            >
                              {months.map((m) => (
                                <option key={m} value={m}>{formatMonthLabel(m)}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="soft"
                              onClick={() => setBatchQueue((prev) => prev.filter((row) => row.uid !== item.uid))}
                            >
                              移除
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  );
                })
              ) : (
                <div style={{ color: 'var(--muted)', fontSize: '0.9rem' }}>
                  此月份尚無集運批次，貼上單號後按「加入清單（另開一單）」。
                </div>
              )}
            </div>
          </section>
        )}

        {activePage === '首頁' ? (
          <section className="charts">
            <div className="card">
              <h3>各通路／支出方式當月支出</h3>
              {ALL_SCOPES.map((sc) => (
                <div className="bar-item" key={sc}>
                  <div className="bar-head">
                    <span>{sc}</span>
                    <strong>${(scopeTotals[sc] || 0).toLocaleString()}</strong>
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{ width: `${((scopeTotals[sc] || 0) / maxScope) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
            <div className="card">
              <h3>消費類別分布</h3>
              {CATEGORIES.map((cat) => (
                <div className="bar-item" key={cat}>
                  <div className="bar-head">
                    <span>{cat}</span>
                    <strong>${(categoryTotals[cat] || 0).toLocaleString()}</strong>
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{
                        width: `${((categoryTotals[cat] || 0) / maxCat) * 100}%`,
                        background: 'var(--sage)'
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        ) : (
          <section className="card">
            <div className="tx-card-list">
              {visibleRows.length ? (
                visibleRows.map((r) => {
                  const isOpen = expandedIds.includes(r.id);
                  const title = r['Expense Items'] || r.item || '未命名項目';
                  return (
                    <article
                      key={r.id}
                      className={`tx-card ${isOpen ? 'is-open' : ''}`}
                      onClick={() => toggleExpand(r.id)}
                    >
                      <div className="tx-card-top">
                        <span className="tx-date">{formatDateLabel(r.date)}</span>
                        <span className="tx-amount">${landedCost(r).toLocaleString()}</span>
                      </div>
                      <div className="tx-title">{title}</div>
                      <div className="tx-meta">
                        <span className="tx-badge">{r.category}</span>
                        {r.subcategory && <span className="sub-tag">{r.subcategory}</span>}
                        <span>{r.payment || '未填'}</span>
                        {r.channel && <span>・{r.channel}</span>}
                        <span className="tx-expand-hint">{isOpen ? '收合' : '展開'}</span>
                      </div>
                      {isOpen && (
                        <div className="tx-card-detail" onClick={(e) => e.stopPropagation()}>
                          <div className="tx-detail-row">
                            <span>歸屬月 / 對帳月</span>
                            <strong>{r.month} / {r.billingMonth}</strong>
                          </div>
                          <div className="tx-detail-row">
                            <span>帳單 / 手續費 / 運費</span>
                            <strong>
                              ${Number(r.amount || 0).toLocaleString()} / $
                              {Number(r.fee || 0).toLocaleString()} / $
                              {Number(r.shipping || 0).toLocaleString()}
                            </strong>
                          </div>
                          {r.tracking && (
                            <div className="tx-detail-row">
                              <span>追蹤單號</span>
                              <strong>{r.tracking}</strong>
                            </div>
                          )}
                          {Number(r.weight || 0) > 0 && (
                            <div className="tx-detail-row">
                              <span>重量</span>
                              <strong>{r.weight} kg</strong>
                            </div>
                          )}
                          {r.note && (
                            <div className="tx-detail-row">
                              <span>備註</span>
                              <strong>{r.note}</strong>
                            </div>
                          )}
                          <div className="tx-card-bottom">
                            <span className="tx-sub">{r.id}</span>
                            <div style={{ display: 'flex', gap: 8 }}>
                              <button type="button" className="soft" onClick={() => openEditModal(r)}>
                                編輯
                              </button>
                              <button type="button" onClick={() => handleDelete(r.id)}>
                                刪除
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })
              ) : (
                <div style={{ color: 'var(--muted)', fontSize: '0.9rem' }}>
                  目前條件下沒有消費紀錄
                </div>
              )}
            </div>
          </section>
        )}

        {subcategoryByCategory.length > 0 && (
          <section className="card" style={{ marginTop: 16 }}>
            <h3 style={{ margin: '0 0 12px' }}>小類統計（{formatMonthLabel(activeMonth)}）</h3>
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
                    border: '1px solid var(--border, #ddd)',
                    borderRadius: 12,
                    padding: 12,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                    <strong>{group.category}</strong>
                    <strong>${group.total.toLocaleString()}</strong>
                  </div>
                  {group.items.map(([sub, sum]) => (
                    <div
                      key={sub}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 8,
                        fontSize: '0.88rem',
                        padding: '3px 0',
                      }}
                    >
                      <span>{sub}</span>
                      <span>${sum.toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      {showTxModal && (
        <div
          className="modal-backdrop"
          onClick={() => setShowTxModal(false)}
          role="dialog"
          aria-modal="true"
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>{editingId ? '編輯消費' : '新增消費'}</h3>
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
                  信用卡對帳月
                  <input
                    type="month"
                    value={form.billingMonth}
                    onChange={(e) => setForm((f) => ({ ...f, billingMonth: e.target.value }))}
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
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label>
                  支出方式
                  <select
                    value={form.payment}
                    onChange={(e) => setForm((f) => ({ ...f, payment: e.target.value }))}
                  >
                    {PAYMENT_METHODS.map((p) => (
                      <option key={p} value={p}>{p}</option>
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
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </label>
                <label>
                  細節小類
                  <input
                    type="text"
                    value={form.subcategory}
                    onChange={(e) => setForm((f) => ({ ...f, subcategory: e.target.value }))}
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
                <button type="button" className="soft" onClick={() => setShowTxModal(false)}>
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