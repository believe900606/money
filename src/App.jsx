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

const DEFAULT_SYNC_URL =
  'https://script.google.com/macros/s/AKfycbwIgy9cqaskybYOKzxpAY6fvaHpL05wPXwSPrV79ZDGVsIrD2eEeRxfxqhsByXHX4Q/exec';

const PAGES = [
  '首頁', '全消費', '現金', '國泰', '中信', '富邦', '永豐',
  '拚多多', '蝦皮', '淘寶', '1688'
];
const CHANNELS = ['拚多多', '蝦皮', '1688', '淘寶'];
const PAYMENT_METHODS = ['國泰', '中信', '富邦', '永豐', '現金'];
const ALL_SCOPES = [...CHANNELS, ...PAYMENT_METHODS];

const CATEGORIES = [
  '分期 / 貸款', '家庭支出', '個人', '寵物', '飲食',
  '卡比', '灼墨', '轎車', '送回禮 / 紅包', '回饋 / 點數'
];

const STORAGE_RECORDS = 'ledger_react_records_v1';
const STORAGE_URL = 'ledger_react_sync_url_v1';
const BATCH_CHECKED_STORAGE_KEY = 'ledger_react_batch_checked_v1';
const EMPTY_FORM = {
  date: '2026-12-01',
  month: '2026-12',
  channel: '蝦皮',
  payment: '國泰',
  level: '單筆',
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

function normalizeRecord(row) {
  const rawChannel = String(row.channel || '').trim();
  const rawPayment = String(row.payment || '').trim();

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
    ...row,
    id: String(row.id ?? ''),
    channel,
    payment,
    note: String(row.note ?? row.memo ?? '').trim()
  };
}

function matchesPage(row, activePage) {
  if (activePage === '首頁' || activePage === '全消費') return true;
  return row.channel === activePage || row.payment === activePage;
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
  const [draftNotes, setDraftNotes] = useState({});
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

  const [showBatchModal, setShowBatchModal] = useState(false);
  const [batchFee, setBatchFee] = useState(657);
  const [batchWeight, setBatchWeight] = useState(12);
  const [batchText, setBatchText] = useState('YT0725082837845,0.34');

  const hasPulledRef = useRef(false);
  const isSyncingRef = useRef(false);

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
    () => [...new Set(records.map((r) => r.month).filter(Boolean))].sort().reverse(),
    [records]
  );

  const activeMonth = useMemo(() => {
    if (selectedMonth && months.includes(selectedMonth)) return selectedMonth;
    return months[0] || new Date().toISOString().slice(0, 7);
  }, [selectedMonth, months]);

  const pageRows = useMemo(
    () =>
      records.filter(
        (r) => r.month === activeMonth && matchesPage(r, activePage)
      ),
    [records, activeMonth, activePage]
  );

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

    const prevRecords = recordsRef.current;
    const nextRecords = (data.records || []).map((remoteRow) => {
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
      await fetch(syncUrl, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ records: nextRecords })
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
    const defaultChannel = CHANNELS.includes(activePage) ? activePage : '蝦皮';
    const defaultPayment = PAYMENT_METHODS.includes(activePage) ? activePage : '國泰';
    setForm({
      ...EMPTY_FORM,
      date: `${activeMonth}-01`,
      month: activeMonth,
      channel: defaultChannel,
      payment: defaultPayment
    });
    setShowTxModal(true);
  }

  async function handleSaveTx(e) {
    e.preventDefault();
    const id = String(Date.now());
    const trimmedNote = form.note.trim();
    const newRow = normalizeRecord({
      id,
      ...form,
      level: '單筆',
      subcategory: form.subcategory.trim(),
      note: trimmedNote,
      item: form.item.trim(),
      tracking: form.tracking.trim(),
      weight: Number(form.weight || 0),
      amount: Number(form.amount || 0),
      fee: Number(form.fee || 0),
      shipping: Number(form.shipping || 0)
    });

    const next = [newRow, ...records];
    setRecords(next);
    setDraftNotes((prev) => ({ ...prev, [id]: trimmedNote }));
    setExpandedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setShowTxModal(false);
    await pushToCloud(next);
  }

  async function handleSaveNote(id, nextNote) {
    const trimmed = String(nextNote ?? '').trim();
    const next = records.map((r) => (r.id === id ? { ...r, note: trimmed } : r));
    setRecords(next);
    setDraftNotes((prev) => ({ ...prev, [id]: trimmed }));
    await pushToCloud(next);
  }

  async function handleDelete(id) {
    const next = records.filter((r) => r.id !== id);
    setRecords(next);
    setExpandedIds((prev) => prev.filter((item) => item !== id));
    await pushToCloud(next);
  }

async function handleApplyBatch() {
    const existingSet = new Set(
      (records || []).map((r) => String(r.tracking || '').trim()).filter(Boolean)
    );
    const selectedItems = (batchQueue || []).filter((item) => {
      const key = String(item.tracking || '').trim();
      if (!key) return false;
      if (typeof item.checked === 'boolean') return item.checked;
      const saved = checkedTrackingMap[key];
      return typeof saved === 'boolean' ? saved : existingSet.has(key);
    });

    if (!selectedItems.length) return;

    const map = new Map(
      selectedItems.map((x) => [String(x.tracking || '').trim(), x])
    );

    const next = records.map((r) => {
      const key = String(r.tracking || '').trim();
      if (!map.has(key)) return r;
      const hit = map.get(key);
      return {
        ...r,
        weight: hit.weight,
        shipping: hit.fee,
      };
    });

    setCheckedTrackingMap((prev) => {
      const updated = { ...prev };
      for (const item of selectedItems) {
        updated[String(item.tracking || '').trim()] = true;
      }
      return updated;
    });

    setRecords(next);
    setShowBatchModal(false);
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
        <button
          type="button"
          className="tab tab-action"
          onClick={() => setShowBatchModal(true)}
        >
          集運分攤
        </button>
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
                  return (
                    <article
                      className={`tx-card ${isOpen ? 'is-open' : ''}`}
                      key={r.id}
                      onClick={() => toggleExpand(r.id)}
                    >
                      <div className="tx-card-top">
                        <span className="tx-date">{formatDateLabel(r.date)}</span>
                        <span className="tx-amount">${landedCost(r).toLocaleString()}</span>
                      </div>
                      <div className="tx-title">{r.item}</div>
                      <div className="tx-meta">
                        <span className="tx-badge">{r.channel || '—'}</span>
                        {r.payment && <span className="tx-badge">{r.payment}</span>}
                        <span className="tx-badge">{r.category || '未分類'}</span>
                        <span className="tx-expand-hint">{isOpen ? '收合 ▲' : '明細 ▼'}</span>
                      </div>

                      {isOpen && (
                        <div className="tx-card-detail" onClick={(e) => e.stopPropagation()}>
                          <div className="tx-detail-row">
                            <span>通路 / 支出方式</span>
                            <strong>{r.channel || '—'} / {r.payment || '—'}</strong>
                          </div>
                          <div className="tx-detail-row">
                            <span>細節小類</span>
                            <strong>{r.subcategory || '—'}</strong>
                          </div>
                       <div className="tx-detail-row" style={{ alignItems: 'flex-start', gap: 12 }}>
  <span style={{ flexShrink: 0 }}>小計明細</span>
  <strong style={{ whiteSpace: 'pre-line', textAlign: 'right', wordBreak: 'break-word' }}>
    {r.note || '—'}
  </strong>
</div>
                          <div className="tx-detail-row">
                            <span>帳單金額 / 運費</span>
                            <strong>
                              ${Number(r.amount || 0).toLocaleString()} / ${Number(r.shipping || 0).toLocaleString()}
                            </strong>
                          </div>
                          <div className="tx-detail-row">
                            <span>手續費</span>
                            <strong>${Number(r.fee || 0).toLocaleString()}</strong>
                          </div>
                          {r.tracking && (
                            <div className="tx-detail-row">
                              <span>物流編號</span>
                              <strong>{r.tracking}</strong>
                            </div>
                          )}
                      <div className="tx-detail-row" style={{ marginTop: 4, alignItems: 'flex-start', gap: 8 }}>
  <textarea
    rows={2}
    placeholder={'牙套清潔錠$177\n牙線$80'}
    value={draftNotes[r.id] ?? r.note ?? ''}
    onChange={(e) =>
      setDraftNotes((prev) => ({ ...prev, [r.id]: e.target.value }))
    }
    style={{
      flex: 1,
      minWidth: 0,
      padding: '6px 10px',
      fontSize: '0.84rem',
      lineHeight: 1.45,
      resize: 'vertical'
    }}
  />
  <button
    type="button"
    className="soft"
    style={{ flexShrink: 0 }}
    onClick={() => handleSaveNote(r.id, draftNotes[r.id] ?? r.note ?? '')}
  >
    存明細
  </button>
</div>
                          <div className="tx-card-bottom">
                            <span className="tx-sub">歸屬月：{formatMonthLabel(r.month)}</span>
                            <button className="soft" onClick={() => handleDelete(r.id)}>刪除</button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })
              ) : (
                <div style={{ color: 'var(--muted)' }}>此分頁該月份沒有紀錄</div>
              )}
            </div>

            <div className="tx-table-wrap table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>通路</th>
                    <th>支出方式</th>
                    <th>大類</th>
                    <th>細節小類</th>
                    <th>小計明細</th>
                    <th>商品</th>
                    <th>物流編號</th>
                    <th className="num">帳單金額</th>
                    <th className="num">運費</th>
                    <th className="num">落地成本</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.length ? (
                    visibleRows.map((r) => (
                      <tr key={r.id}>
                        <td>{formatDateLabel(r.date)}</td>
                        <td>{r.channel || '—'}</td>
                        <td>{r.payment || '—'}</td>
                        <td>{r.category}</td>
                        <td>{r.subcategory ? <span className="sub-tag">{r.subcategory}</span> : '—'}</td>
                        <td>{r.note || '—'}</td>
                        <td>{r.item}</td>
                        <td>{r.tracking || '—'}</td>
                        <td className="num">{Number(r.amount || 0).toLocaleString()}</td>
                        <td className="num">{Number(r.shipping || 0).toLocaleString()}</td>
                        <td className="num"><strong>{landedCost(r).toLocaleString()}</strong></td>
                        <td><button className="soft" onClick={() => handleDelete(r.id)}>刪除</button></td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={12} style={{ color: 'var(--muted)' }}>
                        此分頁該月份沒有紀錄
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>

      {showTxModal && (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={handleSaveTx}>
            <h3>新增消費</h3>
            <div className="form-grid">
              <label>
                交易日
                <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
              </label>
              <label>
                歸屬月
                <input type="month" value={form.month} onChange={(e) => setForm({ ...form, month: e.target.value })} required />
              </label>
              <label>
                通路
                <select value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>
                  {CHANNELS.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label>
                支出方式
                <select value={form.payment} onChange={(e) => setForm({ ...form, payment: e.target.value })}>
                  {PAYMENT_METHODS.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </label>
              <label>
                消費類別（大類）
                <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label>
                細節小類（展開後顯示）
                <input
                  type="text"
                  placeholder="例如：貓砂、早餐、分期第2期"
                  value={form.subcategory}
                  onChange={(e) => setForm({ ...form, subcategory: e.target.value })}
                />
              </label>
              <label>
                小計明細／備註
                <input
                  type="text"
                  placeholder="例如：牙套清潔錠$177+牙線$80=$257"
                  value={form.note}
                  onChange={(e) => setForm({ ...form, note: e.target.value })}
                />
              </label>
              <label>
                商品名稱
                <input
                  type="text"
                  placeholder="例如：蝦皮-牙套類"
                  value={form.item}
                  onChange={(e) => setForm({ ...form, item: e.target.value })}
                  required
                />
              </label>
              <label>
                物流編號
                <input value={form.tracking} onChange={(e) => setForm({ ...form, tracking: e.target.value })} />
              </label>
              <label>
                重量 (kg)
                <input type="number" step="0.01" value={form.weight} onChange={(e) => setForm({ ...form, weight: e.target.value })} />
              </label>
              <label>
                帳單金額（對卡費）
                <input type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
              </label>
              <label>
                手續費
                <input type="number" value={form.fee} onChange={(e) => setForm({ ...form, fee: e.target.value })} />
              </label>
              <label>
                運費分攤
                <input type="number" value={form.shipping} onChange={(e) => setForm({ ...form, shipping: e.target.value })} />
              </label>
            </div>
 <div className="modal-actions">
              <button type="button" className="soft" onClick={() => setShowTxModal(false)}>取消</button>
              <button type="submit" className="primary">儲存並同步</button>
            </div>
          </form>
        </div>
      )}

      {showBatchModal && (
        <div className="modal-backdrop">
          <div className="modal" style={{ maxWidth: 680, width: '94vw', maxHeight: '88vh', overflowY: 'auto' }}>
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
              rows={5}
              style={{ width: '100%' }}
              placeholder={'YT0725082837845,0.34'}
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
            />

            <div
              style={{
                display: 'flex',
                gap: 8,
                flexWrap: 'wrap',
                marginTop: 10,
                marginBottom: 12,
                position: 'sticky',
                top: 0,
                zIndex: 2,
                background: 'var(--card, #fff)',
                padding: '6px 0'
              }}
            >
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
                  const targetMonth =
                    batchMonthFilter === 'ALL' ? activeMonth : batchMonthFilter;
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
                onClick={() => {
                  setBatchQueue((prev) =>
                    batchMonthFilter === 'ALL'
                      ? []
                      : prev.filter((item) => (item.month || activeMonth) !== batchMonthFilter)
                  );
                }}
              >
                {batchMonthFilter === 'ALL'
                  ? '清空全部批次'
                  : `清空 ${formatMonthLabel(batchMonthFilter)} 批次`}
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
                      style={{
                        border: '1px solid var(--border, #ddd)',
                        borderRadius: 10,
                        padding: 10,
                        display: 'grid',
                        gap: 6
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <strong style={{ fontSize: '0.9rem' }}>
                          {formatMonthLabel(batchMonth)}・單號群組（{rows.length} 筆 / 合計 ${batchTotalFee}）
                        </strong>
                        <button
                          type="button"
                          className="soft"
                          onClick={() =>
                            setBatchQueue((prev) => prev.filter((row) => row.batchId !== batchId))
                          }
                        >
                          刪整單
                        </button>
                      </div>

                      {rows.map((item) => {
                        const key = String(item.tracking || '').trim();
                        const isMatched = records.some(
                          (r) => String(r.tracking || '').trim() === key
                        );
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
                                  prev.map((row) =>
                                    row.uid === item.uid ? { ...row, checked } : row
                                  )
                                );
                              }}
                            />
                            <span>
                              {key} <small>({isMatched ? '已建單' : '未建單'})</small>
                            </span>
                            <input
                              type="number"
                              step="0.01"
                              value={item.weight ?? 0}
                              title="重量 (kg)"
                              onChange={(e) => {
                                const weight = Number(e.target.value || 0);
                                setBatchQueue((prev) =>
                                  prev.map((row) =>
                                    row.uid === item.uid ? { ...row, weight } : row
                                  )
                                );
                              }}
                            />
                            <input
                              type="number"
                              value={item.fee ?? 0}
                              title="分攤運費"
                              onChange={(e) => {
                                const fee = Number(e.target.value || 0);
                                setBatchQueue((prev) =>
                                  prev.map((row) =>
                                    row.uid === item.uid ? { ...row, fee } : row
                                  )
                                );
                              }}
                            />
                            <select
                              value={item.month || activeMonth}
                              onChange={(e) => {
                                const month = e.target.value;
                                setBatchQueue((prev) =>
                                  prev.map((row) =>
                                    row.uid === item.uid ? { ...row, month } : row
                                  )
                                );
                              }}
                            >
                              {months.map((m) => (
                                <option key={m} value={m}>
                                  {formatMonthLabel(m)}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="soft"
                              onClick={() =>
                                setBatchQueue((prev) => prev.filter((row) => row.uid !== item.uid))
                              }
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

            <div className="modal-actions" style={{ marginTop: 14 }}>
              <button type="button" className="soft" onClick={() => setShowBatchModal(false)}>
                關閉
              </button>
              <button type="button" className="primary" onClick={handleApplyBatch}>
                寫入並同步
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}