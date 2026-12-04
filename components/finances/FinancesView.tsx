'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  CreditCard,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  X,
  Check,
  TrendingDown,
  AlertTriangle,
  Wallet,
  ArrowUp,
  ArrowDown,
  ChevronsUpDown,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import {
  CreditAccount,
  AccountDraft,
  BalanceSnapshot,
  PayoffProjection,
  monthlyInterest,
  parseDraft,
  projectPayoff,
  withLiveEdit,
  weightedAvgApr,
  aprNote,
  creditSummary,
  creditUtilization,
  hasCreditLimit,
  nextPaymentDue,
  nextPaymentSummary,
  daysUntil,
  toLocalDateKey,
} from '@/lib/finances/credit-cards';

/* --------------------------------- tooltips -------------------------------- */

/**
 * Asterisk with a styled tooltip when the account's APR is scheduled to change.
 * Hover on desktop, tap on touch screens. The bubble is portaled to <body> and
 * position:fixed from the asterisk's rect, so neither the table's overflow-x-auto
 * wrapper nor the card's overflow-hidden can clip it, and the page container's
 * fade-up transform (which would otherwise become the containing block for a
 * fixed element) can't offset it. The native `title` attribute is not used
 * because it doesn't render reliably in every webview.
 */
function AprNoteMark({ account }: { account: CreditAccount }) {
  const note = aprNote(account);
  const ref = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<{ top: number; left: number; right: number; fromLeft: boolean } | null>(null);

  const open = () => {
    const r = ref.current?.getBoundingClientRect();
    // Grow the bubble toward the side with more room so it can't run off-screen
    // (the card view puts the asterisk near the left edge, the table near the right).
    if (r) setAnchor({ top: r.top, left: r.left, right: r.right, fromLeft: r.left < window.innerWidth / 2 });
  };
  const close = () => setAnchor(null);

  useEffect(() => {
    if (!anchor) return;
    const onAway = (e: Event) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return;
      close();
    };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    document.addEventListener('pointerdown', onAway);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      document.removeEventListener('pointerdown', onAway);
    };
  }, [anchor]);

  if (!note) return null;
  return (
    <span
      ref={ref}
      className="relative ml-0.5 text-[#d29922] cursor-default select-none"
      tabIndex={0}
      aria-label={note}
      onMouseEnter={open}
      onMouseLeave={close}
      onFocus={open}
      onBlur={close}
      onClick={(e) => {
        e.stopPropagation();
        if (anchor) close();
        else open();
      }}
    >
      *
      {anchor &&
        createPortal(
          <span
            role="tooltip"
            className="pointer-events-none fixed z-50 w-max max-w-[calc(100vw-16px)] rounded-lg border border-[#30363d] bg-[#1c2128] px-3 py-2 text-[11px] font-normal leading-snug normal-case tracking-normal text-left text-[#c9d1d9] shadow-xl shadow-black/60 whitespace-normal"
            style={
              anchor.fromLeft
                ? { top: anchor.top - 6, left: anchor.left, transform: 'translateY(-100%)' }
                : { top: anchor.top - 6, left: anchor.right, transform: 'translate(-100%, -100%)' }
            }
          >
            {note}
          </span>,
          document.body,
        )}
    </span>
  );
}

/* -------------------------------- formatting ------------------------------- */

const usd = (n: number) =>
  n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const usd0 = (n: number) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

function formatMonths(months: number): string {
  if (months <= 0) return 'Paid off';
  const y = Math.floor(months / 12);
  const m = months % 12;
  if (y === 0) return `${m} mo`;
  if (m === 0) return `${y} yr`;
  return `${y}y ${m}m`;
}

function payoffDateLabel(months: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function dueDateLabel(date?: string | null): string | null {
  if (!date) return null;
  const parsed = new Date(`${date}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** "Today", "Tomorrow", "in 6d" — how far off a due date is. */
function dueInLabel(date: string, today: string): string {
  const days = daysUntil(date, today);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `in ${days}d`;
}

/** Due within 3 days — about to leave the bank account. */
const DUE_SOON_DAYS = 3;

/** "42%" for a utilization fraction; rounds to a whole percent. */
const pct = (fraction: number) => `${Math.round(fraction * 100)}%`;

/** Utilization bands: lenders start caring past 30%, and 90%+ is maxed out. */
const UTIL_WARN = 0.3;
const UTIL_HIGH = 0.9;

function utilizationColor(fraction: number): string {
  if (fraction >= UTIL_HIGH) return 'text-[#f85149]';
  if (fraction >= UTIL_WARN) return 'text-[#d29922]';
  return 'text-[#3fb950]';
}

function utilizationBarColor(fraction: number): string {
  if (fraction >= UTIL_HIGH) return 'bg-[#f85149]';
  if (fraction >= UTIL_WARN) return 'bg-[#d29922]';
  return 'bg-[#3fb950]';
}

/* --------------------------------- helpers -------------------------------- */

/** Raw form strings; parsed by `parseDraft` on save and for the live preview. */
type Draft = AccountDraft;

const EMPTY_DRAFT: Draft = {
  name: '',
  balance: '',
  apr: '',
  monthlyPayment: '',
  dueDay: '',
  paymentMethod: '',
  creditLimit: '',
};

function draftFrom(a: CreditAccount): Draft {
  return {
    name: a.name,
    balance: String(a.balance),
    apr: String(a.apr),
    monthlyPayment: a.monthlyPayment ? String(a.monthlyPayment) : '',
    dueDay: a.dueDay ? String(a.dueDay) : '',
    paymentMethod: a.paymentMethod ?? '',
    creditLimit: hasCreditLimit(a) ? String(a.creditLimit) : '',
  };
}

/* --------------------------------- sorting -------------------------------- */

type SortKey = 'name' | 'balance' | 'limit' | 'apr' | 'interest' | 'payment' | 'method' | 'due' | 'payoff';
type SortDir = 'asc' | 'desc';
interface SortState {
  key: SortKey;
  dir: SortDir;
}

/** First click on a column picks the direction people actually want. */
const DEFAULT_DIR: Record<SortKey, SortDir> = {
  name: 'asc',
  balance: 'desc',
  limit: 'desc',
  apr: 'desc',
  interest: 'desc',
  payment: 'desc',
  method: 'asc',
  due: 'asc',
  payoff: 'asc',
};

/** Months until payoff, with paid-off first and never-pays-off last. */
function payoffRank(a: CreditAccount): number {
  if (a.balance <= 0) return -1;
  const p = projectPayoff(a.balance, a.apr, a.monthlyPayment);
  return p.status === 'ok' ? p.months : Number.POSITIVE_INFINITY;
}

/** Days until the next due date, with "no date known" last. */
function dueRank(a: CreditAccount, today: string): number {
  const date = nextPaymentDue(a, today);
  return date ? daysUntil(date, today) : Number.POSITIVE_INFINITY;
}

function sortValue(a: CreditAccount, key: SortKey, today: string): number {
  switch (key) {
    case 'balance':
      return a.balance;
    case 'limit':
      // Lines without a limit sort after every line that has one, in either direction.
      return hasCreditLimit(a) ? a.creditLimit : Number.NaN;
    case 'apr':
      return a.apr;
    case 'interest':
      return monthlyInterest(a.balance, a.apr);
    case 'payment':
      return a.monthlyPayment;
    case 'due':
      return dueRank(a, today);
    case 'payoff':
      return payoffRank(a);
    default:
      return 0;
  }
}

function compareAccounts(a: CreditAccount, b: CreditAccount, key: SortKey, today: string): number {
  if (key === 'name') return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  if (key === 'method') {
    // Alphabetical, with "not set" always last regardless of direction.
    const ma = a.paymentMethod ?? '';
    const mb = b.paymentMethod ?? '';
    if (!ma || !mb) return ma === mb ? 0 : ma ? -1 : 1;
    return ma.localeCompare(mb, undefined, { sensitivity: 'base' });
  }
  const va = sortValue(a, key, today);
  const vb = sortValue(b, key, today);
  // NaN marks "not set" and is pinned last regardless of direction.
  const na = Number.isNaN(va);
  const nb = Number.isNaN(vb);
  if (na || nb) return na === nb ? 0 : na ? 1 : -1;
  // Comparison, not subtraction — Infinity - Infinity is NaN.
  return va === vb ? 0 : va < vb ? -1 : 1;
}

function ChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ value: number }>;
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-[#0d1117] border border-[#30363d] rounded-lg px-3 py-2 text-xs shadow-xl">
      <p className="text-[#8b949e] mb-0.5">{label}</p>
      <p className="text-white font-semibold">{usd(payload[0].value)}</p>
    </div>
  );
}

/** Clickable column header. `align` matches the cells underneath it. */
function SortHeader({
  label,
  sortKey,
  sort,
  onToggle,
  align = 'right',
}: {
  label: string;
  sortKey: SortKey;
  sort: SortState | null;
  onToggle: (key: SortKey) => void;
  align?: 'left' | 'right';
}) {
  const active = sort?.key === sortKey;
  const Icon = active ? (sort.dir === 'asc' ? ArrowUp : ArrowDown) : ChevronsUpDown;
  return (
    <th
      className={`${align === 'left' ? 'text-left px-4' : 'text-right px-3'} font-medium py-2.5 whitespace-nowrap`}
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        onClick={() => onToggle(sortKey)}
        className={`inline-flex items-center gap-1 uppercase tracking-wide transition-colors hover:text-white ${
          align === 'right' ? 'flex-row-reverse' : ''
        } ${active ? 'text-white' : ''}`}
        title={`Sort by ${label}`}
      >
        {label}
        <Icon className={`w-3 h-3 ${active ? 'text-[#F97316]' : 'opacity-40'}`} />
      </button>
    </th>
  );
}

/* ------------------------------- main view -------------------------------- */

export default function FinancesView() {
  const [accounts, setAccounts] = useState<CreditAccount[]>([]);
  const [history, setHistory] = useState<BalanceSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [formError, setFormError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  /** null = the order the server returned. */
  const [sort, setSort] = useState<SortState | null>(null);

  const applyPayload = useCallback((data: Record<string, unknown>) => {
    if (Array.isArray(data.accounts)) setAccounts(data.accounts as CreditAccount[]);
    if (Array.isArray(data.history)) setHistory(data.history as BalanceSnapshot[]);
  }, []);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/finances/credit-cards?_t=${Date.now()}`);
      const data = await res.json();
      if (data.success) applyPayload(data);
      else setLoadError(true);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [applyPayload]);

  useEffect(() => {
    load();
  }, [load]);

  async function mutate(
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    body?: object,
    query?: string,
  ) {
    setSaving(true);
    setFormError('');
    try {
      const res = await fetch(`/api/finances/credit-cards${query ?? ''}`, {
        method,
        ...(body
          ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
          : {}),
      });
      const data = await res.json();
      if (data.success) {
        applyPayload(data);
        setEditingId(null);
        setAdding(false);
        setDraft(EMPTY_DRAFT);
        setConfirmDeleteId(null);
      } else {
        setFormError(data.error || 'Something went wrong');
      }
    } catch {
      setFormError('Network error — try again');
    } finally {
      setSaving(false);
    }
  }

  function submitDraft() {
    // Same parser the live preview uses, so what you watched update is what gets stored.
    const body = parseDraft(draft);
    if (editingId) {
      mutate('PUT', { id: editingId, ...body });
    } else {
      mutate('POST', body);
    }
  }

  /* ------------------------------ derived data ----------------------------- */

  /**
   * The accounts as every number on the page should see them right now: the
   * stored rows, with the row being edited replaced by what its inputs hold.
   * Each keystroke in a Balance / APR / Payment field goes through setDraft,
   * so this — and everything derived from it: the Interest/mo and Payoff
   * cells, the summary cards, the totals row and the payoff outlook —
   * recalculates live instead of waiting for Save.
   */
  const liveAccounts = useMemo(() => withLiveEdit(accounts, editingId, draft), [accounts, editingId, draft]);
  /** True while a row's unsaved values are feeding the numbers above the table. */
  const previewing = liveAccounts !== accounts;

  const totalDebt = liveAccounts.reduce((s, a) => s + a.balance, 0);
  const totalMonthlyInterest = liveAccounts.reduce((s, a) => s + monthlyInterest(a.balance, a.apr), 0);
  const totalPayments = liveAccounts.reduce((s, a) => s + a.monthlyPayment, 0);
  const avgApr = weightedAvgApr(liveAccounts);
  const credit = creditSummary(liveAccounts);

  const avalancheId = liveAccounts.filter((a) => a.balance > 0).sort((a, b) => b.apr - a.apr)[0]?.id;

  // Only rendered after the client-side fetch resolves, so the viewer's local
  // date is safe to read here without a hydration mismatch.
  const today = toLocalDateKey(new Date());
  const nextPayment = nextPaymentSummary(liveAccounts, today);

  /**
   * What both the table and the mobile cards render. Ordered by the STORED
   * values so a row doesn't jump around the table while its balance is being
   * typed, but each row carries its live values. Stable — ties keep server order.
   */
  const sortedAccounts = useMemo(() => {
    const liveById = new Map(liveAccounts.map((a) => [a.id, a]));
    const ordered = !sort
      ? accounts
      : accounts
          .map((a, i) => ({ a, i }))
          .sort((x, y) => {
            const c = compareAccounts(x.a, y.a, sort.key, today);
            return c !== 0 ? c * (sort.dir === 'asc' ? 1 : -1) : x.i - y.i;
          })
          .map(({ a }) => a);
    return ordered.map((a) => liveById.get(a.id) ?? a);
  }, [accounts, liveAccounts, sort, today]);

  /** Click a header: sort by it, or flip the direction if it's already active. */
  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev?.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: DEFAULT_DIR[key] },
    );
  }

  const carried = liveAccounts.filter((a) => a.balance > 0);
  const projections = carried.map((a) => ({ a, p: projectPayoff(a.balance, a.apr, a.monthlyPayment) }));
  const missingPayment = projections.filter(({ p }) => p.status === 'no-payment');
  const tooLow = projections.filter(({ p }) => p.status === 'payment-too-low');
  const allProjected = carried.length > 0 && missingPayment.length === 0 && tooLow.length === 0;
  const debtFreeMonths = allProjected
    ? Math.max(...projections.map(({ p }) => (p.status === 'ok' ? p.months : 0)))
    : null;
  const projectedInterest = allProjected
    ? projections.reduce((s, { p }) => s + (p.status === 'ok' ? p.totalInterest : 0), 0)
    : null;

  // History is sorted ascending by date, so the first snapshot is the starting balance.
  const startingDebt = history.length > 0 ? history[0].total : null;
  const totalPaidDown = startingDebt !== null ? startingDebt - totalDebt : null;
  const startDateLabel =
    history.length > 0
      ? new Date(history[0].date + 'T12:00:00').toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
        })
      : null;

  const chartData = history.map((h) => ({
    label: new Date(h.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    total: Math.round(h.total * 100) / 100,
  }));

  const inputClass =
    'w-full bg-[#0d1117] border border-[#30363d] rounded-lg px-2.5 py-1.5 text-sm text-white placeholder-[#484f58] focus:outline-none focus:border-[#F97316] transition-colors';

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-[#8b949e]">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="bg-[#161b22] border border-[#30363d] rounded-xl px-4 py-8 text-center text-sm text-[#8b949e]">
        Couldn&apos;t load your accounts. Refresh to try again.
      </div>
    );
  }

  const stats = [
    { label: 'Total Debt', value: usd(totalDebt), accent: true },
    {
      label: 'Monthly Interest',
      value: usd0(totalMonthlyInterest),
      sub: `${usd0(totalMonthlyInterest * 12)}/yr`,
    },
    { label: 'Avg APR', value: `${avgApr.toFixed(2)}%`, sub: 'balance-weighted' },
    { label: 'Monthly Payments', value: usd0(totalPayments) },
    {
      label: 'Next Payment',
      value: nextPayment ? (dueDateLabel(nextPayment.date) ?? '—') : '—',
      sub: nextPayment
        ? [
            dueInLabel(nextPayment.date, today),
            nextPayment.amount > 0 ? usd(nextPayment.amount) : 'amount not set',
            nextPayment.accounts.map((a) => a.name).join(', '),
          ].join(' · ')
        : 'set a due day on an account',
      warn: nextPayment !== null && daysUntil(nextPayment.date, today) <= DUE_SOON_DAYS,
    },
    {
      label: 'Total Debt Paid Down',
      value: totalPaidDown !== null ? usd(totalPaidDown) : '—',
      sub:
        startingDebt !== null
          ? `from ${usd0(startingDebt)} on ${startDateLabel}`
          : 'builds as history accrues',
      positive: totalPaidDown !== null && totalPaidDown > 0,
    },
  ];

  /** Next due date for an account, rolled forward from its due day. Amber when it's within a few days. */
  function DueCell({ account, prefix = '' }: { account: CreditAccount; prefix?: string }) {
    const date = nextPaymentDue(account, today);
    if (!date || account.balance <= 0) {
      return (
        <span className="text-[#484f58]" title="Edit the account to set a due day">
          {account.balance <= 0 ? '—' : `${prefix}not set`}
        </span>
      );
    }
    const days = daysUntil(date, today);
    const soon = days <= DUE_SOON_DAYS;
    return (
      <span
        className={soon ? 'text-[#d29922]' : 'text-white'}
        title={`Day ${account.dueDay} each month${
          account.monthlyPayment > 0 ? ` · ${usd(account.monthlyPayment)} planned` : ''
        }`}
      >
        {prefix}
        {dueDateLabel(date)}
        <span className={`ml-1 text-[10px] ${soon ? 'text-[#d29922]' : 'text-[#8b949e]'}`}>
          {dueInLabel(date, today)}
        </span>
      </span>
    );
  }

  function BalanceCell({ account }: { account: CreditAccount }) {
    return <span className="font-medium text-white tabular-nums">{usd(account.balance)}</span>;
  }

  /** The line's credit limit with how much of it is in use; a dash when no limit is set. */
  function LimitCell({ account }: { account: CreditAccount }) {
    const util = creditUtilization(account);
    if (util === null) {
      return (
        <span className="text-[#484f58]" title="Edit the account to set its credit limit">
          —
        </span>
      );
    }
    return (
      <span className="tabular-nums whitespace-nowrap" title={`${usd(account.balance)} of ${usd(account.creditLimit!)} in use`}>
        <span className="text-white">{usd0(account.creditLimit!)}</span>
        <span className={`ml-1 text-[10px] ${utilizationColor(util)}`}>{pct(util)} used</span>
      </span>
    );
  }

  /** Table Payoff column — the same for a stored row and one being edited, so it updates as you type. */
  function PayoffCell({ account, proj }: { account: CreditAccount; proj: PayoffProjection }) {
    if (proj.status === 'ok' && account.balance > 0) {
      return (
        <span
          className="text-[#3fb950]"
          title={`Debt-free ${payoffDateLabel(proj.months)} · ${usd0(proj.totalInterest)} interest`}
        >
          {formatMonths(proj.months)} · {payoffDateLabel(proj.months)}
        </span>
      );
    }
    if (proj.status === 'payment-too-low') {
      return (
        <span
          className="inline-flex items-center gap-1 text-[#f85149]"
          title="Payment doesn't cover monthly interest — the balance will grow"
        >
          <AlertTriangle className="w-3 h-3" /> Too low
        </span>
      );
    }
    if (account.balance <= 0) return <span className="text-[#3fb950]">Paid off</span>;
    return <span className="text-[#484f58]">Set payment</span>;
  }

  /** Mobile-card payoff sentence; same inputs as PayoffCell. */
  function PayoffNote({ account, proj }: { account: CreditAccount; proj: PayoffProjection }) {
    if (proj.status === 'ok' && account.balance > 0) {
      return (
        <span className="text-[#3fb950]">
          Debt-free {payoffDateLabel(proj.months)} ({formatMonths(proj.months)})
        </span>
      );
    }
    if (proj.status === 'payment-too-low') return <span className="text-[#f85149]">Payment below monthly interest</span>;
    if (account.balance <= 0) return <span className="text-[#3fb950]">Paid off</span>;
    return <span className="text-[#484f58]">No payment set</span>;
  }

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Summary strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {stats.map((s) => (
          <div key={s.label} className="bg-[#161b22] border border-[#30363d] rounded-xl px-4 py-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-[#8b949e]">
              {s.label}
              {previewing && (
                <span
                  className="ml-1.5 inline-block w-1.5 h-1.5 rounded-full bg-[#d29922] align-middle animate-pulse"
                  role="img"
                  aria-label="Includes the row you're editing — save to keep it"
                />
              )}
            </p>
            <p
              className={`mt-1 text-lg md:text-xl font-semibold ${
                s.accent
                  ? 'text-[#FF8C38]'
                  : s.positive
                    ? 'text-[#3fb950]'
                    : s.warn
                      ? 'text-[#d29922]'
                      : 'text-white'
              }`}
            >
              {s.value}
            </p>
            {s.sub && <p className="text-[11px] text-[#8b949e] mt-0.5">{s.sub}</p>}
          </div>
        ))}
      </div>

      {/* Total credit available — limits minus balances across the lines that have a limit */}
      <div className="bg-[#161b22] border border-[#30363d] rounded-xl overflow-hidden">
        <div className="flex items-center gap-2 px-4 py-3 border-b border-[#30363d] bg-[#0d1117]/50">
          <Wallet className="w-4 h-4 text-[#F97316]" />
          <h2 className="text-sm font-semibold text-white">Total Credit Available</h2>
          {previewing && (
            <span
              className="inline-block w-1.5 h-1.5 rounded-full bg-[#d29922] animate-pulse"
              role="img"
              aria-label="Includes the row you're editing — save to keep it"
            />
          )}
        </div>
        {credit.limitedCount > 0 ? (
          <div className="px-4 py-4">
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
              <div>
                <p className="text-2xl md:text-3xl font-semibold text-[#3fb950] tabular-nums" aria-live="polite">
                  {usd(credit.available)}
                </p>
                <p className="text-xs text-[#8b949e] mt-0.5">
                  of {usd0(credit.totalLimit)} total limit across {credit.limitedCount}{' '}
                  {credit.limitedCount === 1 ? 'line' : 'lines'}
                  {credit.unlimitedCount > 0 && (
                    <span className="text-[#484f58]">
                      {' '}
                      · {credit.unlimitedCount} without a limit set
                    </span>
                  )}
                </p>
              </div>
              <div className="sm:text-right">
                <p className="text-[11px] font-medium uppercase tracking-wide text-[#8b949e]">Credit Usage</p>
                <p className={`text-lg md:text-xl font-semibold tabular-nums ${utilizationColor(credit.utilization)}`}>
                  {pct(credit.utilization)}
                </p>
                <p className="text-[11px] text-[#8b949e] tabular-nums">{usd(credit.used)} in use</p>
              </div>
            </div>
            <div
              className="mt-3 h-2 rounded-full bg-[#0d1117] border border-[#30363d] overflow-hidden"
              role="progressbar"
              aria-label="Credit usage"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.min(100, Math.round(credit.utilization * 100))}
            >
              <div
                className={`h-full rounded-full transition-all duration-300 ${utilizationBarColor(credit.utilization)}`}
                style={{ width: `${Math.min(100, credit.utilization * 100)}%` }}
              />
            </div>
            {credit.utilization > 1 && (
              <p className="mt-2 text-xs text-[#f85149]">
                Balances exceed the combined limit by {usd(credit.used - credit.totalLimit)}.
              </p>
            )}
          </div>
        ) : (
          <div className="px-4 py-8 text-center text-sm text-[#8b949e]">
            Set a credit limit on a line of credit below to see how much room you have left.
          </div>
        )}
      </div>

      {/* Balance history */}
      <div className="bg-[#161b22] border border-[#30363d] rounded-xl overflow-hidden">
        <div className="flex items-center gap-2 px-4 py-3 border-b border-[#30363d] bg-[#0d1117]/50">
          <TrendingDown className="w-4 h-4 text-[#F97316]" />
          <h2 className="text-sm font-semibold text-white">Balance Over Time</h2>
        </div>
        {chartData.length >= 2 ? (
          <div className="px-2 pt-4 pb-2">
            <ResponsiveContainer width="100%" height={220}>
              <AreaChart data={chartData} margin={{ top: 5, right: 16, left: 10, bottom: 5 }}>
                <defs>
                  <linearGradient id="debtGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#F97316" stopOpacity={0.25} />
                    <stop offset="100%" stopColor="#F97316" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
                <XAxis dataKey="label" tick={{ fill: '#8b949e', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis
                  tick={{ fill: '#8b949e', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={52}
                  tickFormatter={(v: number) => `$${(v / 1000).toFixed(0)}k`}
                  domain={['auto', 'auto']}
                />
                <Tooltip
                  content={<ChartTooltip />}
                  cursor={{ stroke: 'rgba(255,255,255,0.06)', strokeDasharray: '4 4' }}
                />
                <Area type="monotone" dataKey="total" stroke="#F97316" strokeWidth={2} fill="url(#debtGradient)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="px-4 py-8 text-center text-sm text-[#8b949e]">
            History builds as balances change — update a balance on a new day and the chart appears here.
          </div>
        )}
      </div>

      {/* Accounts */}
      <div className="bg-[#161b22] border border-[#30363d] rounded-xl overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#30363d] bg-[#0d1117]/50 flex-wrap">
          <div className="flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-[#F97316]" />
            <h2 className="text-sm font-semibold text-white">Lines of Credit</h2>
            <span className="text-xs text-[#8b949e]">{accounts.length}</span>
          </div>
          <div className="flex items-center gap-1.5">
            {!adding && (
              <button
                onClick={() => {
                  setAdding(true);
                  setEditingId(null);
                  setDraft(EMPTY_DRAFT);
                  setFormError('');
                }}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#FF8C38] bg-[rgba(255,107,0,0.12)] hover:bg-[rgba(255,107,0,0.2)] transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Account
              </button>
            )}
          </div>
        </div>

        {/* Add form */}
        {adding && (
          <div className="px-4 py-3 border-b border-[#30363d] bg-[#0d1117]/30">
            <div className="grid grid-cols-2 md:grid-cols-8 gap-2">
              <input
                className={inputClass + ' col-span-2 md:col-span-1'}
                placeholder="Name"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                autoFocus
              />
              <input
                className={inputClass}
                placeholder="Balance $"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={draft.balance}
                onChange={(e) => setDraft({ ...draft, balance: e.target.value })}
              />
              <input
                className={inputClass}
                placeholder="Credit limit $"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={draft.creditLimit}
                onChange={(e) => setDraft({ ...draft, creditLimit: e.target.value })}
                title="The line's credit limit"
              />
              <input
                className={inputClass}
                placeholder="APR %"
                type="number"
                min="0"
                max="100"
                step="0.01"
                inputMode="decimal"
                value={draft.apr}
                onChange={(e) => setDraft({ ...draft, apr: e.target.value })}
              />
              <input
                className={inputClass}
                placeholder="Payment $/mo"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={draft.monthlyPayment}
                onChange={(e) => setDraft({ ...draft, monthlyPayment: e.target.value })}
              />
              <input
                className={inputClass}
                placeholder="Due day (1–31)"
                type="number"
                min="1"
                max="31"
                step="1"
                inputMode="numeric"
                value={draft.dueDay}
                onChange={(e) => setDraft({ ...draft, dueDay: e.target.value })}
                title="Day of the month the payment is due"
              />
              <input
                className={inputClass}
                placeholder="Paid from (e.g. Chase)"
                maxLength={80}
                value={draft.paymentMethod}
                onChange={(e) => setDraft({ ...draft, paymentMethod: e.target.value })}
                title="Bank account the payment is charged to"
              />
              <div className="flex items-center gap-1.5">
                <button
                  onClick={submitDraft}
                  disabled={saving || !draft.name.trim()}
                  className="flex-1 flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-white bg-[#F97316] hover:bg-[#ea6a0a] disabled:opacity-40 transition-colors"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  Save
                </button>
                <button
                  onClick={() => {
                    setAdding(false);
                    setDraft(EMPTY_DRAFT);
                    setFormError('');
                  }}
                  className="p-1.5 rounded-lg text-[#8b949e] hover:text-white hover:bg-[#30363d] transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            {formError && <p className="mt-2 text-xs text-[#f85149]">{formError}</p>}
          </div>
        )}

        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[11px] uppercase tracking-wide text-[#8b949e] border-b border-[#30363d]">
                <SortHeader label="Account" sortKey="name" sort={sort} onToggle={toggleSort} align="left" />
                <SortHeader label="Balance" sortKey="balance" sort={sort} onToggle={toggleSort} />
                <SortHeader label="Credit Limit" sortKey="limit" sort={sort} onToggle={toggleSort} />
                <SortHeader label="APR" sortKey="apr" sort={sort} onToggle={toggleSort} />
                <SortHeader label="Interest/mo" sortKey="interest" sort={sort} onToggle={toggleSort} />
                <SortHeader label="Payment/mo" sortKey="payment" sort={sort} onToggle={toggleSort} />
                <SortHeader label="Payment Method" sortKey="method" sort={sort} onToggle={toggleSort} align="left" />
                <SortHeader label="Payment Due" sortKey="due" sort={sort} onToggle={toggleSort} />
                <SortHeader label="Payoff" sortKey="payoff" sort={sort} onToggle={toggleSort} />
                <th className="px-3 py-2.5 w-20" />
              </tr>
            </thead>
            <tbody>
              {sortedAccounts.map((a) => {
                const editing = editingId === a.id;
                const proj = projectPayoff(a.balance, a.apr, a.monthlyPayment);
                return (
                  <tr
                    key={a.id}
                    className="border-b border-[#30363d]/60 last:border-0 hover:bg-[#0d1117]/40 transition-colors"
                  >
                    {editing ? (
                      <>
                        <td className="px-4 py-2">
                          <input
                            className={inputClass}
                            value={draft.name}
                            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            className={inputClass + ' text-right'}
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            value={draft.balance}
                            onChange={(e) => setDraft({ ...draft, balance: e.target.value })}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            className={inputClass + ' text-right'}
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            value={draft.creditLimit}
                            onChange={(e) => setDraft({ ...draft, creditLimit: e.target.value })}
                            placeholder="Limit"
                            title="The line's credit limit"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            className={inputClass + ' text-right'}
                            type="number"
                            min="0"
                            max="100"
                            step="0.01"
                            inputMode="decimal"
                            value={draft.apr}
                            onChange={(e) => setDraft({ ...draft, apr: e.target.value })}
                          />
                        </td>
                        <td className="px-3 py-2 text-right text-[#8b949e] tabular-nums" aria-live="polite">
                          {usd(monthlyInterest(a.balance, a.apr))}
                        </td>
                        <td className="px-3 py-2">
                          <input
                            className={inputClass + ' text-right'}
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            value={draft.monthlyPayment}
                            onChange={(e) => setDraft({ ...draft, monthlyPayment: e.target.value })}
                            placeholder="0"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            className={inputClass}
                            maxLength={80}
                            value={draft.paymentMethod}
                            onChange={(e) => setDraft({ ...draft, paymentMethod: e.target.value })}
                            placeholder="Paid from"
                            title="Bank account the payment is charged to"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            className={inputClass + ' text-right'}
                            type="number"
                            min="1"
                            max="31"
                            step="1"
                            inputMode="numeric"
                            value={draft.dueDay}
                            onChange={(e) => setDraft({ ...draft, dueDay: e.target.value })}
                            placeholder="Day"
                            title="Day of the month the payment is due (1–31)"
                          />
                        </td>
                        <td className="px-3 py-2 text-right text-xs" aria-live="polite">
                          <PayoffCell account={a} proj={proj} />
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              onClick={submitDraft}
                              disabled={saving}
                              className="p-1.5 rounded-lg text-[#3fb950] hover:bg-[#30363d] transition-colors"
                              title="Save"
                            >
                              {saving ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              onClick={() => {
                                setEditingId(null);
                                setFormError('');
                              }}
                              className="p-1.5 rounded-lg text-[#8b949e] hover:text-white hover:bg-[#30363d] transition-colors"
                              title="Cancel"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium text-white">{a.name}</span>
                            {a.id === avalancheId && (
                              <span
                                className="text-[10px] font-semibold uppercase tracking-wide text-[#FF8C38] bg-[rgba(255,107,0,0.12)] rounded px-1.5 py-0.5"
                                title="Highest APR — put extra payments here first (avalanche method)"
                              >
                                Pay first
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <BalanceCell account={a} />
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <LimitCell account={a} />
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#8b949e] tabular-nums">
                          {a.apr.toFixed(2)}%
                          <AprNoteMark account={a} />
                        </td>
                        <td className="px-3 py-2.5 text-right text-[#8b949e] tabular-nums">
                          {usd(monthlyInterest(a.balance, a.apr))}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          {a.monthlyPayment > 0 ? (
                            <span className="text-white">{usd(a.monthlyPayment)}</span>
                          ) : (
                            <span className="text-[#484f58]">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-left">
                          {a.paymentMethod ? (
                            <span className="text-white">{a.paymentMethod}</span>
                          ) : (
                            <span className="text-[#484f58]">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          <DueCell account={a} />
                        </td>
                        <td className="px-3 py-2.5 text-right text-xs">
                          <PayoffCell account={a} proj={proj} />
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              onClick={() => {
                                setEditingId(a.id);
                                setAdding(false);
                                setDraft(draftFrom(a));
                                setFormError('');
                                setConfirmDeleteId(null);
                              }}
                              className="p-1.5 rounded-lg text-[#8b949e] hover:text-white hover:bg-[#30363d] transition-colors"
                              title="Edit"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            {confirmDeleteId === a.id ? (
                              <button
                                onClick={() => mutate('DELETE', undefined, `?id=${a.id}`)}
                                disabled={saving}
                                className="p-1.5 rounded-lg text-[#f85149] bg-[rgba(248,81,73,0.15)] transition-colors"
                                title="Confirm delete"
                              >
                                {saving ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Check className="w-3.5 h-3.5" />
                                )}
                              </button>
                            ) : (
                              <button
                                onClick={() => setConfirmDeleteId(a.id)}
                                className="p-1.5 rounded-lg text-[#8b949e] hover:text-[#f85149] hover:bg-[#30363d] transition-colors"
                                title="Delete"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-[#30363d] bg-[#0d1117]/50">
                <td className="px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-[#8b949e]">
                  Total Due
                </td>
                <td className="px-3 py-2.5 text-right font-semibold text-[#FF8C38] tabular-nums">{usd(totalDebt)}</td>
                <td className="px-3 py-2.5 text-right text-xs text-[#8b949e] tabular-nums">
                  {credit.limitedCount > 0 ? (
                    <>
                      {usd0(credit.totalLimit)}
                      <span className={`ml-1 text-[10px] ${utilizationColor(credit.utilization)}`}>
                        {pct(credit.utilization)} used
                      </span>
                    </>
                  ) : (
                    '—'
                  )}
                </td>
                <td className="px-3 py-2.5 text-right text-xs text-[#8b949e] tabular-nums">{avgApr.toFixed(2)}%</td>
                <td className="px-3 py-2.5 text-right text-xs text-[#8b949e] tabular-nums">
                  {usd(totalMonthlyInterest)}
                </td>
                <td className="px-3 py-2.5 text-right text-xs text-[#8b949e] tabular-nums">
                  {totalPayments > 0 ? usd(totalPayments) : '—'}
                </td>
                <td colSpan={4} />
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Mobile cards */}
        <div className="md:hidden divide-y divide-[#30363d]/60">
          {sortedAccounts.map((a) => {
            const editing = editingId === a.id;
            const proj = projectPayoff(a.balance, a.apr, a.monthlyPayment);
            return (
              <div key={a.id} className="px-4 py-3">
                {editing ? (
                  <div className="space-y-2">
                    <input
                      className={inputClass}
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      placeholder="Name"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={draft.balance}
                        onChange={(e) => setDraft({ ...draft, balance: e.target.value })}
                        placeholder="Balance"
                      />
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={draft.creditLimit}
                        onChange={(e) => setDraft({ ...draft, creditLimit: e.target.value })}
                        placeholder="Credit limit $"
                      />
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        inputMode="decimal"
                        value={draft.apr}
                        onChange={(e) => setDraft({ ...draft, apr: e.target.value })}
                        placeholder="APR %"
                      />
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={draft.monthlyPayment}
                        onChange={(e) => setDraft({ ...draft, monthlyPayment: e.target.value })}
                        placeholder="$/mo"
                      />
                      <input
                        className={inputClass}
                        type="number"
                        min="1"
                        max="31"
                        step="1"
                        inputMode="numeric"
                        value={draft.dueDay}
                        onChange={(e) => setDraft({ ...draft, dueDay: e.target.value })}
                        placeholder="Due day (1–31)"
                      />
                      <input
                        className={inputClass + ' col-span-2'}
                        maxLength={80}
                        value={draft.paymentMethod}
                        onChange={(e) => setDraft({ ...draft, paymentMethod: e.target.value })}
                        placeholder="Paid from (e.g. Chase)"
                      />
                    </div>
                    <p className="text-xs text-[#8b949e] tabular-nums" aria-live="polite">
                      {usd(monthlyInterest(a.balance, a.apr))}/mo interest · <PayoffNote account={a} proj={proj} />
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={submitDraft}
                        disabled={saving}
                        className="flex-1 flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-white bg-[#F97316] hover:bg-[#ea6a0a] disabled:opacity-40 transition-colors"
                      >
                        {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}{' '}
                        Save
                      </button>
                      <button
                        onClick={() => {
                          setEditingId(null);
                          setFormError('');
                        }}
                        className="px-2.5 py-1.5 rounded-lg text-xs text-[#8b949e] hover:text-white hover:bg-[#30363d] transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-white text-sm">{a.name}</span>
                        {a.id === avalancheId && (
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-[#FF8C38] bg-[rgba(255,107,0,0.12)] rounded px-1.5 py-0.5">
                            Pay first
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#8b949e] mt-1">
                        {a.apr.toFixed(2)}%
                        <AprNoteMark account={a} /> APR · {usd(monthlyInterest(a.balance, a.apr))}/mo interest
                        {a.monthlyPayment > 0 && ` · paying ${usd0(a.monthlyPayment)}/mo`}
                      </p>
                      {a.balance > 0 && (
                        <p className="text-xs mt-0.5">
                          <DueCell account={a} prefix="Due " />
                        </p>
                      )}
                      {a.paymentMethod && (
                        <p className="text-xs text-[#8b949e] mt-0.5">
                          Paid from <span className="text-white">{a.paymentMethod}</span>
                        </p>
                      )}
                      {hasCreditLimit(a) && (
                        <p className="text-xs text-[#8b949e] mt-0.5 tabular-nums">
                          Limit <span className="text-white">{usd0(a.creditLimit)}</span>
                          <span className={`ml-1 ${utilizationColor(creditUtilization(a)!)}`}>
                            {pct(creditUtilization(a)!)} used
                          </span>
                        </p>
                      )}
                      <p className="text-xs mt-0.5">
                        <PayoffNote account={a} proj={proj} />
                      </p>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <div className="font-semibold text-white tabular-nums">
                        <BalanceCell account={a} />
                      </div>
                      <div className="flex items-center justify-end gap-1 mt-1.5">
                        <button
                          onClick={() => {
                            setEditingId(a.id);
                            setAdding(false);
                            setDraft(draftFrom(a));
                            setFormError('');
                            setConfirmDeleteId(null);
                          }}
                          className="p-1.5 rounded-lg text-[#8b949e] hover:text-white hover:bg-[#30363d] transition-colors"
                          title="Edit"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeleteId === a.id ? (
                          <button
                            onClick={() => mutate('DELETE', undefined, `?id=${a.id}`)}
                            disabled={saving}
                            className="p-1.5 rounded-lg text-[#f85149] bg-[rgba(248,81,73,0.15)]"
                            title="Confirm delete"
                          >
                            {saving ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                          </button>
                        ) : (
                          <button
                            onClick={() => setConfirmDeleteId(a.id)}
                            className="p-1.5 rounded-lg text-[#8b949e] hover:text-[#f85149] hover:bg-[#30363d] transition-colors"
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          <div className="px-4 py-3 flex items-center justify-between bg-[#0d1117]/50">
            <span className="text-xs font-semibold uppercase tracking-wide text-[#8b949e]">Total Due</span>
            <span className="font-semibold text-[#FF8C38] tabular-nums">{usd(totalDebt)}</span>
          </div>
        </div>

        {formError && !adding && <p className="px-4 pb-3 text-xs text-[#f85149]">{formError}</p>}
      </div>

      {/* Payoff outlook */}
      <div className="bg-[#161b22] border border-[#30363d] rounded-xl px-4 py-3.5">
        {allProjected && debtFreeMonths !== null ? (
          <p className="text-sm text-[#8b949e]">
            At the current payments ({usd0(totalPayments)}/mo), you&apos;ll be debt-free by{' '}
            <span className="text-[#3fb950] font-semibold">{payoffDateLabel(debtFreeMonths)}</span> (
            {formatMonths(debtFreeMonths)}), paying{' '}
            <span className="text-white font-medium">{usd0(projectedInterest!)}</span> in interest along the way.
          </p>
        ) : tooLow.length > 0 ? (
          <p className="text-sm text-[#f85149]">
            {tooLow.map(({ a }) => a.name).join(', ')}: the monthly payment doesn&apos;t cover interest — those
            balances will grow. Raise the payment to see a payoff date.
          </p>
        ) : (
          <p className="text-sm text-[#8b949e]">
            Set a monthly payment on each card to project your debt-free date.
            {missingPayment.length > 0 && missingPayment.length < carried.length && (
              <span className="text-[#484f58]">
                {' '}
                Missing: {missingPayment.map(({ a }) => a.name).join(', ')}.
              </span>
            )}
          </p>
        )}
      </div>
    </div>
  );
}
