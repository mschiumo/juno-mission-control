'use client';

import { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { 
  ChevronLeft, 
  ChevronRight, 
  TrendingUp,
  BookOpen, 
  BarChart3,
  X,
  Calendar,
  Clock,
  Save,
  CheckCircle,
  Edit2,
  Trash2,
  AlertTriangle,
  Plus,
  Filter,
  ArrowUpDown,
  RefreshCw,
  Info,
  Download,
  CheckSquare,
  Square,
  FileText,
  MessageSquare,
  Upload
} from 'lucide-react';
import BrokerageSyncBar from './BrokerageSyncBar';
import {
  classifyPendingSync,
  getEtClock,
  NO_TRADE_DAY_EVENT,
  type EtClock,
} from '@/lib/trading/pending-sync';
import { tradingJournalTrades } from '@/lib/account-classification';
import type { AccountSettingsMap } from '@/lib/db/account-settings';
import { tradeTimeLabel } from '@/lib/trading/trade-time';

// ============================================================================
// Types
// ============================================================================

interface DayData {
  date: string;
  pnl: number;
  trades: number;
  hasJournal: boolean;
  winRate?: number;
}

interface JournalPrompt {
  id: string;
  question: string;
  answer: string;
}

interface JournalEntry {
  id: string;
  date: string;
  prompts: JournalPrompt[];
  createdAt: string;
  updatedAt: string;
}

interface Trade {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  shares: number;
  entryPrice: number;
  entryDate: string;
  exitPrice?: number;
  exitDate?: string;
  netPnL?: number;
  status: 'OPEN' | 'CLOSED';
  entryNotes?: string;
  exitNotes?: string;
  followedPlan?: boolean;
  /** SnapTrade account this trade came from; absent on manual/imported trades. */
  brokerAccountId?: string;
}

type SortField = 'date' | 'symbol' | 'entryPrice' | 'shares' | 'pnl';
type SortDirection = 'asc' | 'desc';

const DEFAULT_PROMPTS = [
  { id: 'went-well', question: 'What went well today?', answer: '' },
  { id: 'improve', question: 'What could you improve?', answer: '' },
  { id: 'followed-plan', question: 'Did you follow your trading plan?', answer: '' },
  { id: 'other', question: 'Other', answer: '' }
];

const mergePromptsWithDefaults = (savedPrompts: JournalPrompt[]): JournalPrompt[] => {
  return DEFAULT_PROMPTS.map(defaultPrompt => {
    const saved = savedPrompts.find(p => p.id === defaultPrompt.id);
    return saved ?? { ...defaultPrompt };
  });
};

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// ============================================================================
// Helper Functions
// ============================================================================

// Parse "YYYY-MM-DD" as the calendar date itself (i.e. day-of-week is the
// real-world day-of-week for that date, in any viewer's timezone). We use the
// local-time Date constructor instead of `new Date("YYYY-MM-DDT00:00:00-05:00")`
// so getDay() can't drift across midnight in timezones far enough east of ET.
const parseDateAsEST = (dateStr: string): Date => {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};

// Format in the viewer's local zone: parseDateAsEST built local midnight of
// the calendar date, so an ET override would re-shift it — local midnight in
// any timezone east of ET is still the previous evening in New York, which
// rendered day headers one day early (e.g. "Sunday, August 2" for 2026-08-03).
const formatDateEST = (dateStr: string): string => {
  return parseDateAsEST(dateStr).toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
};

const formatTimeEST = (isoString: string): string => {
  return new Date(isoString).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/New_York'
  });
};

const formatCurrency = (value: number) => {
  const absValue = Math.abs(value);
  if (absValue >= 1000) return `$${(value / 1000).toFixed(1)}k`;
  return `$${value.toFixed(0)}`;
};

// Check if date is a weekday (Mon-Fri = 1-5, Sat-Sun = 0,6)
const isWeekday = (dateStr: string): boolean => {
  const date = parseDateAsEST(dateStr);
  const day = date.getDay();
  return day >= 1 && day <= 5; // Monday (1) to Friday (5)
};

// ============================================================================
// Main Component
// ============================================================================

export default function CombinedCalendarView({ onImportSuccess }: { onImportSuccess?: () => void }) {
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [dailyStats, setDailyStats] = useState<DayData[]>([]);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [allTrades, setAllTrades] = useState<Trade[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Modal states
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [showTradeModal, setShowTradeModal] = useState(false);
  const [showJournalModal, setShowJournalModal] = useState(false);
  const [selectedDateTrades, setSelectedDateTrades] = useState<Trade[]>([]);
  const [selectedDateJournal, setSelectedDateJournal] = useState<JournalEntry | null>(null);

  // Trades list state (below calendar)
  const [sortField, setSortField] = useState<SortField>('date');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [filterSymbol, setFilterSymbol] = useState('');
  const [selectedTrades, setSelectedTrades] = useState<Set<string>>(new Set());
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  // Edit trade state
  const [editingTrade, setEditingTrade] = useState<Trade | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // View notes modal state
  const [viewingNotesTrade, setViewingNotesTrade] = useState<Trade | null>(null);
  const [editingNotesTrade, setEditingNotesTrade] = useState<Trade | null>(null);
  const [editNotesEntry, setEditNotesEntry] = useState('');
  const [editNotesExit, setEditNotesExit] = useState('');
  const [isSavingNotes, setIsSavingNotes] = useState(false);

  // Import modal state
  const [showImportModal, setShowImportModal] = useState(false);
  // A linked brokerage is the sole source of the Journal, so manual import is
  // hidden while one is connected (the API rejects it too). Reported by
  // BrokerageSyncBar, which already knows the connection status.
  const [brokerConnected, setBrokerConnected] = useState(false);
  // Last day (YYYY-MM-DD) SnapTrade had fully synced at our last trade pull.
  // Days after it may show partial fills — rendered as a non-clickable
  // "still syncing" icon. Null → no broker linked, everything renders normally.
  const [lastCompleteTradeDay, setLastCompleteTradeDay] = useState<string | null>(null);
  // Days the user declared "not trading" via the Trading Rules modal. They
  // stay grey instead of being flagged as still syncing (unless fills arrive).
  const [noTradeDays, setNoTradeDays] = useState<ReadonlySet<string>>(() => new Set());
  // ET wall clock, refreshed every minute so today flips from "session in
  // progress" to "syncing" at the close, and empty days age out of the
  // syncing state, without a reload.
  const [etClock, setEtClock] = useState<EtClock>(() => getEtClock());
  useEffect(() => {
    const tick = () => setEtClock(getEtClock());
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, []);

  // The Trading Rules modal lives elsewhere on the Trading tab; pick up its
  // "Not trading today" click without a refetch.
  useEffect(() => {
    const onNoTradeDay = (e: Event) => {
      const day = (e as CustomEvent<string>).detail;
      if (typeof day !== 'string') return;
      setNoTradeDays(prev => (prev.has(day) ? prev : new Set([...prev, day])));
    };
    window.addEventListener(NO_TRADE_DAY_EVENT, onNoTradeDay);
    return () => window.removeEventListener(NO_TRADE_DAY_EVENT, onNoTradeDay);
  }, []);
  // Which pending-sync day's tooltip is open. Driven by hover on desktop and
  // tap on touch devices (native title tooltips never show on touch). The
  // bubble is rendered through a portal to <body> with position:fixed, so it
  // floats above the calendar grid (overflow-hidden) and the sticky page
  // header instead of being clipped by them — hence the anchor rect.
  const [syncTooltip, setSyncTooltip] = useState<{
    date: string;
    isSessionOpen: boolean;
    hasTrades: boolean;
    anchor: { top: number; bottom: number; centerX: number };
  } | null>(null);
  const syncTooltipDate = syncTooltip?.date ?? null;
  const openSyncTooltip = (
    el: HTMLElement,
    date: string,
    isSessionOpen: boolean,
    hasTrades: boolean,
  ) => {
    const r = el.getBoundingClientRect();
    setSyncTooltip({
      date,
      isSessionOpen,
      hasTrades,
      anchor: { top: r.top, bottom: r.bottom, centerX: r.left + r.width / 2 },
    });
  };

  // Close the tooltip when tapping anywhere else, and on scroll/resize since a
  // fixed-position bubble would otherwise drift away from its icon.
  useEffect(() => {
    if (!syncTooltip) return;
    const close = () => setSyncTooltip(null);
    document.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [syncTooltip]);

  // Fetch data on mount
  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setIsLoading(true);
    try {
      const [statsRes, journalRes, tradesRes, settingsData] = await Promise.all([
        fetch(`/api/trades/daily-stats?_t=${Date.now()}`),
        fetch(`/api/daily-journal?_t=${Date.now()}`),
        fetch('/api/trades?userId=default&perPage=1000'),
        fetch('/api/user/account-settings').then(r => r.json()).catch(() => ({}))
      ]);

      const [statsData, journalData, tradesData] = await Promise.all([
        statsRes.json(),
        journalRes.json(),
        tradesRes.json()
      ]);

      if (statsData.success) {
        setDailyStats(statsData.dailyStats || []);
        setLastCompleteTradeDay(statsData.lastCompleteTradeDay ?? null);
        setNoTradeDays(new Set<string>(Array.isArray(statsData.noTradeDays) ? statsData.noTradeDays : []));
      }
      if (journalData.success) setJournalEntries(journalData.entries || []);
      if (tradesData.success && tradesData.data) {
        // Keep deactivated accounts out of the trading journal.
        const settings: AccountSettingsMap = settingsData?.settings ?? {};
        setAllTrades(tradingJournalTrades<Trade>(tradesData.data.trades || [], settings));
      }
    } catch (error) {
      console.error('Error fetching calendar data:', error);
    } finally {
      setIsLoading(false);
    }
  };

  // Create a map of date -> data for quick lookup
  const dateDataMap = useMemo(() => {
    const map: Record<string, { trades: DayData | undefined; journal: JournalEntry | undefined }> = {};
    
    // Initialize with daily stats (trades)
    dailyStats.forEach(day => {
      map[day.date] = { trades: day, journal: undefined };
    });
    
    // Add journal entries
    journalEntries.forEach(entry => {
      if (!map[entry.date]) {
        map[entry.date] = { trades: undefined, journal: undefined };
      }
      map[entry.date].journal = entry;
    });
    
    return map;
  }, [dailyStats, journalEntries]);

  // Generate calendar days
  const calendarDays = useMemo(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    
    // Use the local-time Date constructor here so getDay() is the real
    // calendar day-of-week for "the 1st of this month" — independent of the
    // viewer's timezone. The previous "T12:00:00-05:00" form crossed midnight
    // in UTC+8+ timezones (Asia/Pacific) and shifted the whole grid left by
    // one column, which is why East-Asia users saw e.g. May 14 in the Friday
    // column instead of May 15.
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const startPadding = firstDay.getDay();
    
    const days: ({
      date: string;
      dayNumber: number;
      isCurrentMonth: boolean;
      isWeekday: boolean;
      trades?: DayData;
      journal?: JournalEntry;
    } | null)[] = [];
    
    // Padding days
    for (let i = 0; i < startPadding; i++) {
      days.push(null);
    }
    
    // Actual days
    for (let day = 1; day <= lastDay.getDate(); day++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const data = dateDataMap[dateStr];
      
      days.push({
        date: dateStr,
        dayNumber: day,
        isCurrentMonth: true,
        isWeekday: isWeekday(dateStr),
        trades: data?.trades,
        journal: data?.journal
      });
    }
    
    return days;
  }, [currentMonth, dateDataMap]);

  // Calculate month stats
  const monthStats = useMemo(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    
    // Match on the "YYYY-MM-" prefix of the date-only string. new Date("YYYY-MM-DD")
    // parses as UTC midnight, which is still the previous day for viewers west of
    // UTC — so the 1st of every month fell out of the monthly totals in US timezones.
    const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}-`;
    const monthDays = dailyStats.filter(d => d.date.startsWith(monthPrefix) && d.trades > 0);

    const totalPnl = monthDays.reduce((sum, d) => sum + d.pnl, 0);
    const totalTrades = monthDays.reduce((sum, d) => sum + d.trades, 0);
    const winDays = monthDays.filter(d => d.pnl > 0).length;
    const lossDays = monthDays.filter(d => d.pnl < 0).length;
    const journalDays = journalEntries.filter(e => e.date.startsWith(monthPrefix)).length;
    
    return { totalPnl, totalTrades, winDays, lossDays, journalDays };
  }, [currentMonth, dailyStats, journalEntries]);

  const navigateMonth = (direction: 'prev' | 'next') => {
    setCurrentMonth(prev => {
      const newDate = new Date(prev);
      if (direction === 'prev') newDate.setMonth(newDate.getMonth() - 1);
      else newDate.setMonth(newDate.getMonth() + 1);
      return newDate;
    });
  };

  const handleTradeIconClick = async (date: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedDate(date);
    
    // Fetch trades for this date
    try {
      const res = await fetch(`/api/trades?userId=default&startDate=${date}&endDate=${date}&perPage=100`);
      const data = await res.json();
      setSelectedDateTrades(data.success && data.data ? data.data.trades : []);
      setShowTradeModal(true);
    } catch (error) {
      console.error('Error fetching trades:', error);
    }
  };

  const handleJournalIconClick = async (date: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedDate(date);
    
    // Find journal entry for this date
    const entry = journalEntries.find(e => e.date === date);
    setSelectedDateJournal(entry || null);
    setShowJournalModal(true);
  };

  // Today's calendar date in ET (the market's clock, not the viewer's).
  const todayET = etClock.ymd;
  const isToday = (dateStr: string) => dateStr === todayET;

  // Trades list helpers
  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  const filteredTrades = allTrades.filter(trade => {
    return !filterSymbol || trade.symbol.toLowerCase().includes(filterSymbol.toLowerCase());
  });

  const sortedTrades = [...filteredTrades].sort((a, b) => {
    let comparison = 0;
    switch (sortField) {
      case 'date':
        comparison = new Date(a.entryDate).getTime() - new Date(b.entryDate).getTime();
        break;
      case 'symbol':
        comparison = a.symbol.localeCompare(b.symbol);
        break;
      case 'entryPrice':
        comparison = a.entryPrice - b.entryPrice;
        break;
      case 'shares':
        comparison = a.shares - b.shares;
        break;
      case 'pnl':
        comparison = (a.netPnL || 0) - (b.netPnL || 0);
        break;
    }
    return sortDirection === 'asc' ? comparison : -comparison;
  });

  const toggleSelection = (tradeId: string) => {
    const newSelected = new Set(selectedTrades);
    if (newSelected.has(tradeId)) {
      newSelected.delete(tradeId);
    } else {
      newSelected.add(tradeId);
    }
    setSelectedTrades(newSelected);
  };

  const toggleSelectAll = () => {
    if (selectedTrades.size === sortedTrades.length) {
      setSelectedTrades(new Set());
    } else {
      setSelectedTrades(new Set(sortedTrades.map(t => t.id)));
    }
  };

  const deleteSelectedTrades = async () => {
    setIsDeleting(true);
    const idsToDelete = Array.from(selectedTrades);
    
    try {
      for (const tradeId of idsToDelete) {
        await fetch(`/api/trades/${tradeId}?userId=default`, {
          method: 'DELETE'
        });
      }
      await fetchData();
      setShowDeleteModal(false);
    } catch (error) {
      console.error('Error deleting trades:', error);
      alert('Failed to delete some trades');
    } finally {
      setIsDeleting(false);
    }
  };

  const exportToCSV = () => {
    const headers = ['Date', 'Symbol', 'Side', 'Shares', 'Entry Price', 'Exit Price', 'PnL', 'Status'];
    const rows = sortedTrades.map(t => [
      // Drop a padded time so the export doesn't assert an execution time the
      // broker never reported.
      tradeTimeLabel(t.entryDate) ? t.entryDate : t.entryDate?.split('T')[0],
      t.symbol,
      t.side,
      t.shares,
      t.entryPrice.toFixed(2),
      t.exitPrice?.toFixed(2) || '',
      t.netPnL?.toFixed(2) || '',
      t.status
    ]);
    
    const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trades_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
  };

  // ===== EDIT TRADE =====
  const handleSaveTrade = async (updatedTrade: Trade) => {
    setIsSaving(true);
    try {
      const response = await fetch(`/api/trades/${updatedTrade.id}?userId=default`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedTrade),
      });

      if (!response.ok) throw new Error('Failed to update trade');

      await fetchData();
      setShowEditModal(false);
      setEditingTrade(null);
    } catch (error) {
      console.error('Error updating trade:', error);
      alert('Failed to update trade');
    } finally {
      setIsSaving(false);
    }
  };

  // ===== IMPORT HANDLER =====
  const handleImportSuccess = () => {
    fetchData();
    onImportSuccess?.();
  };

  if (isLoading) {
    return (
      <div className="space-y-4 animate-pulse">
        {/* Header skeleton */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="w-8 h-8 bg-[#30363d] rounded-lg" />
            <div className="h-6 w-40 bg-[#30363d] rounded-lg" />
            <div className="w-8 h-8 bg-[#30363d] rounded-lg" />
          </div>
          <div className="flex gap-2">
            <div className="h-8 w-24 bg-[#30363d] rounded-lg" />
            <div className="h-8 w-24 bg-[#30363d] rounded-lg" />
          </div>
        </div>
        {/* Stats row skeleton */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="bg-[#161b22] border border-[#30363d] rounded-xl p-4 space-y-2">
              <div className="h-3 w-16 bg-[#30363d] rounded" />
              <div className="h-6 w-20 bg-[#30363d] rounded" />
            </div>
          ))}
        </div>
        {/* Calendar grid skeleton */}
        <div className="bg-[#161b22] border border-[#30363d] rounded-xl overflow-hidden">
          {/* Day-of-week headers */}
          <div className="grid grid-cols-7 border-b border-[#30363d]">
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="py-2 flex justify-center">
                <div className="h-3 w-6 bg-[#30363d] rounded" />
              </div>
            ))}
          </div>
          {/* Day cells */}
          <div className="grid grid-cols-7">
            {Array.from({ length: 35 }).map((_, i) => (
              <div key={i} className="min-h-[88px] sm:min-h-0 sm:aspect-square border-r border-b border-[#30363d] p-1.5 last:border-r-0">
                <div className="h-3 w-5 bg-[#30363d] rounded mb-1" />
                <div className="h-2 w-full bg-[#30363d]/50 rounded" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 sm:gap-4 flex-wrap">
          <button
            onClick={() => navigateMonth('prev')}
            className="p-2 hover:bg-[#262626] rounded-lg transition-colors"
          >
            <ChevronLeft className="w-5 h-5 text-[#8b949e]" />
          </button>
          <h2 className="text-lg sm:text-xl font-bold text-white min-w-[140px] sm:min-w-[180px] text-center">
            {currentMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
          </h2>
          <button
            onClick={() => navigateMonth('next')}
            className="p-2 hover:bg-[#262626] rounded-lg transition-colors"
          >
            <ChevronRight className="w-5 h-5 text-[#8b949e]" />
          </button>
          {/* Month Stats - inline with title */}
          <div className="hidden sm:flex items-center gap-3 text-sm bg-[#161b22] border border-[#30363d] rounded-lg px-3 py-2">
            <div className="flex flex-col items-center">
              <span className="text-[10px] text-[#8b949e] uppercase tracking-wide">Monthly PnL</span>
              <span className={`font-semibold ${monthStats.totalPnl >= 0 ? 'text-[#3fb950]' : 'text-[#f85149]'}`}>
                {monthStats.totalPnl >= 0 ? '+' : ''}{formatCurrency(monthStats.totalPnl)}
              </span>
            </div>
            <div className="w-px h-6 bg-[#30363d]" />
            <div className="flex flex-col items-center">
              <span className="text-[10px] text-[#8b949e] uppercase tracking-wide">Trading Days</span>
              <span className="text-white font-semibold">{monthStats.winDays + monthStats.lossDays}</span>
            </div>
            <div className="w-px h-6 bg-[#30363d]" />
            <div className="flex flex-col items-center">
              <span className="text-[10px] text-[#8b949e] uppercase tracking-wide">Win/Loss</span>
              <div className="flex items-center gap-1 text-xs">
                <span className="text-[#3fb950] font-semibold">{monthStats.winDays}W</span>
                <span className="text-[#8b949e]">/</span>
                <span className="text-[#f85149] font-semibold">{monthStats.lossDays}L</span>
              </div>
            </div>
            <div className="w-px h-6 bg-[#30363d]" />
            <div className="flex flex-col items-center">
              <span className="text-[10px] text-[#8b949e] uppercase tracking-wide">Journal</span>
              <span className="text-[#58a6ff] font-semibold">{monthStats.journalDays}</span>
            </div>
          </div>

          {/* Import Button — hidden once a brokerage feeds the Journal. */}
          {!brokerConnected && (
            <button
              data-tour="trading-import"
              onClick={() => setShowImportModal(true)}
              className="hidden sm:flex items-center gap-2 px-3 py-2 bg-[#238636] hover:bg-[#2ea043] text-white rounded-lg transition-colors font-medium text-sm"
              title="Import trades from CSV"
            >
              <Upload className="w-4 h-4" />
              <span>Import</span>
            </button>
          )}

          <button
            onClick={fetchData}
            disabled={isLoading}
            className="hidden sm:flex p-2 bg-[#30363d] hover:bg-[#3d444d] text-white rounded-lg transition-colors disabled:opacity-50"
            title="Refresh data"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Brokerage status pill — the one place connection state lives. */}
        <BrokerageSyncBar
          onSynced={fetchData}
          onOpenImport={() => setShowImportModal(true)}
          onConnectedChange={setBrokerConnected}
        />
      </div>

      {/* Mobile Month Stats */}
      <div className="sm:hidden bg-[#161b22] border border-[#30363d] rounded-xl p-3">
        <div className="flex items-center justify-center gap-3 pt-1">
          <div className="flex flex-col items-center">
            <span className="text-[10px] text-[#8b949e] uppercase tracking-wide">Monthly PnL</span>
            <span className={`font-semibold ${monthStats.totalPnl >= 0 ? 'text-[#3fb950]' : 'text-[#f85149]'}`}>
              {monthStats.totalPnl >= 0 ? '+' : ''}{formatCurrency(monthStats.totalPnl)}
            </span>
          </div>
          <div className="w-px h-8 bg-[#30363d]" />
          <div className="flex flex-col items-center">
            <span className="text-[10px] text-[#8b949e] uppercase tracking-wide">Days</span>
            <span className="text-white font-semibold">{monthStats.winDays + monthStats.lossDays}</span>
          </div>
          <div className="w-px h-8 bg-[#30363d]" />
          <div className="flex flex-col items-center">
            <span className="text-[10px] text-[#8b949e] uppercase tracking-wide">Win/Loss</span>
            <div className="flex items-center gap-1 text-sm">
              <span className="text-[#3fb950] font-semibold">{monthStats.winDays}W</span>
              <span className="text-[#8b949e]">/</span>
              <span className="text-[#f85149] font-semibold">{monthStats.lossDays}L</span>
            </div>
          </div>
          <div className="w-px h-8 bg-[#30363d]" />
          <div className="flex flex-col items-center">
            <span className="text-[10px] text-[#8b949e] uppercase tracking-wide">Journal</span>
            <span className="text-[#58a6ff] font-semibold">{monthStats.journalDays}</span>
          </div>
        </div>
      </div>

      {/* Two-column layout on desktop (Calendar 2/3 | All Trades 1/3);
          stacks to a single column on phones/tablets (<lg). */}
      <div className="relative">

      {/* Left column: Calendar + Legend (2/3 width on desktop) — drives outer container height */}
      <div className="w-full lg:w-[calc(66.667%_-_0.5rem)]">

      {/* Calendar Grid */}
      <div data-tour="trading-calendar" className="bg-[#161b22] border border-[#30363d] rounded-xl overflow-hidden">
        {/* Day Headers */}
        <div className="grid grid-cols-7 border-b border-[#30363d]">
          {DAY_NAMES.map(day => (
            <div key={day} className="p-2 text-center text-[10px] font-medium text-[#8b949e] bg-[#0d1117]">
              {day}
            </div>
          ))}
        </div>
        
        {/* Calendar Days */}
        <div className="grid grid-cols-7">
          {calendarDays.map((dayData, index) => {
            if (!dayData) {
              return (
                <div
                  key={`empty-${index}`}
                  className="min-h-[88px] sm:min-h-0 sm:aspect-square border-r border-b border-[#21262d] bg-[#0d1117]/30"
                />
              );
            }

            const hasTrades = dayData.trades && dayData.trades.trades > 0;
            const hasJournal = !!dayData.journal;
            const isProfitable = hasTrades && (dayData.trades?.pnl || 0) > 0;
            const isLoss = hasTrades && (dayData.trades?.pnl || 0) < 0;
            const today = isToday(dayData.date);
            // Broker data for this day wasn't complete at the last sync, so
            // P&L/counts can't be trusted yet. 'in-progress' = today's session
            // is still open (own colour, nothing is late); 'syncing' = the day
            // is over and fills haven't fully arrived. See
            // lib/trading/pending-sync.ts for the full rule set (no-trade days,
            // the 36h grace period, non-trading days).
            const pendingSync = classifyPendingSync({
              date: dayData.date,
              hasTrades: !!hasTrades,
              lastCompleteTradeDay,
              noTradeDays,
              now: etClock,
            });
            const isPendingSync = pendingSync !== 'none';
            const isSessionOpen = pendingSync === 'in-progress';

            return (
              <div
                key={dayData.date}
                className={`
                  min-h-[88px] sm:min-h-0 sm:aspect-square border-r border-b border-[#21262d] p-1 sm:p-2
                  relative flex flex-col
                  ${hasTrades ? 'bg-[#21262d]' : 'bg-[#161b22]'}
                  ${today ? 'ring-2 ring-inset ring-[#F97316]' : ''}
                  transition-all hover:bg-[#1f242b]
                `}
              >
                {/* Day Number - Top Left, P&L - Top Right */}
                <div className="flex flex-wrap justify-between items-start gap-x-1 shrink-0">
                  <span className={`text-xs sm:text-sm font-medium ${today ? 'text-[#F97316]' : 'text-white'}`}>
                    {dayData.dayNumber}
                  </span>
                  {/* Hide P&L while the day's broker data is still partial — a
                      number built from an incomplete fill feed is misleading. */}
                  {hasTrades && !isPendingSync && (
                    <span className={`text-[9px] sm:text-xs font-bold ${isProfitable ? 'text-[#3fb950]' : isLoss ? 'text-[#f85149]' : 'text-[#8b949e]'}`}>
                      {dayData.trades?.pnl && dayData.trades.pnl > 0 ? '+' : ''}{formatCurrency(dayData.trades?.pnl || 0)}
                    </span>
                  )}
                </div>

                {/* Icons - Perfectly Centered */}
                <div className="flex-1 flex flex-col items-center justify-center gap-1 sm:gap-2 min-h-0">
                  {/* Trade Icon */}
                  {isPendingSync && (
                    /* Broker hasn't finished syncing this day — show an inert
                       icon instead of the clickable P&L-colored one: violet
                       while today's session is still open, orange once the day
                       is over and fills are late. Hover or tap explains why via
                       a styled tooltip; it never opens the trade modal. */
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (syncTooltipDate === dayData.date) setSyncTooltip(null);
                        else openSyncTooltip(e.currentTarget, dayData.date, isSessionOpen, !!hasTrades);
                      }}
                      onMouseEnter={(e) => openSyncTooltip(e.currentTarget, dayData.date, isSessionOpen, !!hasTrades)}
                      onMouseLeave={() => setSyncTooltip(t => (t?.date === dayData.date ? null : t))}
                      aria-label={isSessionOpen
                        ? "Today's market session is still open; trades sync after the close"
                        : 'Trades for this day are still syncing from your brokerage'}
                      className={`
                        relative flex items-center justify-center shrink-0
                        w-7 h-7 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl cursor-help
                        ${isSessionOpen
                          ? 'bg-gradient-to-br from-[#a371f7]/30 to-[#a371f7]/15 text-[#a371f7] ring-1 ring-[#a371f7]/50 shadow-[0_2px_8px_-2px_rgba(163,113,247,0.3)]'
                          : 'bg-gradient-to-br from-[#F97316]/30 to-[#F97316]/15 text-[#F97316] ring-1 ring-[#F97316]/50 shadow-[0_2px_8px_-2px_rgba(249,115,22,0.3)]'}
                      `}
                    >
                      <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={2} />
                      {dayData.trades && dayData.trades.trades > 1 && (
                        <span className={`
                          absolute -top-1 -right-1
                          w-4 h-4 sm:w-4.5 sm:h-4.5
                          flex items-center justify-center
                          text-[8px] font-bold
                          rounded-full border-2 border-[#161b22]
                          ${isSessionOpen ? 'bg-[#a371f7]' : 'bg-[#F97316]'} text-[#0d1117]
                        `}>
                          {dayData.trades.trades}
                        </span>
                      )}
                    </button>
                  )}
                  {hasTrades && !isPendingSync && (
                    <button
                      onClick={(e) => handleTradeIconClick(dayData.date, e)}
                      className={`
                        relative flex items-center justify-center shrink-0
                        w-7 h-7 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl transition-all duration-200
                        hover:scale-110 hover:shadow-xl
                        ${isProfitable
                          ? 'bg-gradient-to-br from-[#3fb950]/30 to-[#238636]/20 text-[#3fb950] hover:from-[#3fb950]/40 hover:to-[#238636]/30 ring-1 ring-[#3fb950]/50 shadow-[0_2px_8px_-2px_rgba(63,185,80,0.3)]'
                          : isLoss
                            ? 'bg-gradient-to-br from-[#f85149]/30 to-[#da3633]/20 text-[#f85149] hover:from-[#f85149]/40 hover:to-[#da3633]/30 ring-1 ring-[#f85149]/50 shadow-[0_2px_8px_-2px_rgba(248,81,73,0.3)]'
                            : 'bg-[#30363d] text-[#8b949e] hover:bg-[#3d444d] ring-1 ring-[#8b949e]/20'
                        }
                      `}
                      title={`${dayData.trades?.trades} trade(s) - Click to view`}
                    >
                      <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={2} />
                      {/* Trade count badge */}
                      {dayData.trades && dayData.trades.trades > 1 && (
                        <span className={`
                          absolute -top-1 -right-1
                          w-4 h-4 sm:w-4.5 sm:h-4.5
                          flex items-center justify-center
                          text-[8px] font-bold
                          rounded-full border-2 border-[#161b22]
                          ${isProfitable
                            ? 'bg-[#3fb950] text-[#0d1117]'
                            : isLoss
                              ? 'bg-[#f85149] text-[#0d1117]'
                              : 'bg-[#8b949e] text-[#0d1117]'
                          }
                        `}>
                          {dayData.trades.trades}
                        </span>
                      )}
                    </button>
                  )}

                  {/* Journal Icon - Available on all days */}
                  <button
                    onClick={(e) => handleJournalIconClick(dayData.date, e)}
                    className={`
                      relative flex items-center justify-center shrink-0
                      w-7 h-7 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl
                      transition-all duration-200
                      hover:scale-110 hover:shadow-xl
                      ${hasJournal
                        ? 'bg-gradient-to-br from-[#58a6ff]/30 to-[#1f6feb]/20 text-[#58a6ff] hover:from-[#58a6ff]/40 hover:to-[#1f6feb]/30 ring-1 ring-[#58a6ff]/50 shadow-[0_2px_8px_-2px_rgba(88,166,255,0.3)]'
                        : 'bg-[#21262d] text-[#6e7681] hover:text-[#8b949e] hover:bg-[#30363d] ring-1 ring-[#6e7681]/30 border border-dashed border-[#6e7681]/50'
                      }
                    `}
                    title={hasJournal ? 'Journal entry - Click to view/edit' : 'Add journal entry'}
                  >
                    <BookOpen className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={hasJournal ? 2 : 1.5} />
                    {hasJournal && (
                      <span className="absolute -top-1 -right-1 w-4 h-4 flex items-center justify-center bg-[#58a6ff] text-[#0d1117] rounded-full border-2 border-[#161b22]">
                        <CheckCircle className="w-2.5 h-2.5" strokeWidth={3} />
                      </span>
                    )}
                  </button>
                </div>

                {/* Bottom spacer for visual balance */}
                <div className="h-2 shrink-0" />
              </div>
            );
          })}
        </div>
      </div>

      {/* Legend - below calendar */}
      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <div className="flex items-center gap-1.5">
          <div className="flex items-center justify-center w-5 h-5 bg-[#238636]/25 text-[#3fb950] rounded-md ring-1 ring-[#3fb950]/30">
            <BarChart3 className="w-3 h-3" strokeWidth={2.5} />
          </div>
          <span className="text-[10px] text-[#8b949e]">Profitable</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="flex items-center justify-center w-5 h-5 bg-[#da3633]/25 text-[#f85149] rounded-md ring-1 ring-[#f85149]/30">
            <BarChart3 className="w-3 h-3" strokeWidth={2.5} />
          </div>
          <span className="text-[10px] text-[#8b949e]">Loss</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="flex items-center justify-center w-5 h-5 bg-[#F97316]/25 text-[#F97316] rounded-md ring-1 ring-[#F97316]/30">
            <BarChart3 className="w-3 h-3" strokeWidth={2.5} />
          </div>
          <span className="text-[10px] text-[#8b949e]">Syncing</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="relative flex items-center justify-center w-5 h-5 bg-gradient-to-br from-[#58a6ff]/30 to-[#1f6feb]/20 text-[#58a6ff] rounded-md ring-1 ring-[#58a6ff]/50">
            <BookOpen className="w-3 h-3" strokeWidth={2.5} />
            <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 flex items-center justify-center bg-[#58a6ff] text-[#0d1117] rounded-full">
              <CheckCircle className="w-1.5 h-1.5" strokeWidth={3} />
            </span>
          </div>
          <span className="text-[10px] text-[#8b949e]">Journal</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="flex items-center justify-center w-5 h-5 bg-[#21262d] text-[#6e7681] rounded-md ring-1 ring-[#6e7681]/30 border border-dashed border-[#6e7681]/50">
            <BookOpen className="w-3 h-3" strokeWidth={1.5} />
          </div>
          <span className="text-[10px] text-[#8b949e]">No Entry</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-5 h-5 ring-2 ring-[#F97316] rounded-md" />
          <span className="text-[10px] text-[#8b949e]">Today</span>
        </div>
      </div>

      </div>{/* end left column */}

      {/* Right column: All Trades. On desktop (lg+) absolutely positioned at 1/3 width to
          match the calendar's height; on phones/tablets it stacks below in normal flow. */}
      <div className="flex flex-col w-full mt-4 lg:mt-0 lg:absolute lg:top-0 lg:right-0 lg:bottom-0 lg:w-[calc(33.333%_-_0.5rem)]">
        {isLoading ? (
          <div className="flex-1 bg-[#161b22] border border-[#30363d] rounded-xl overflow-hidden">
            <div className="flex items-center gap-3 px-6 py-4 border-b border-[#30363d] bg-[#0d1117]/50">
              <BarChart3 className="w-5 h-5 text-[#F97316]" />
              <h3 className="text-lg font-semibold text-white">All Trades</h3>
            </div>
            <div className="p-8 text-center">
              <div className="w-8 h-8 border-2 border-[#F97316]/30 border-t-[#F97316] rounded-full animate-spin mx-auto mb-4" />
              <p className="text-[#8b949e]">Loading trades...</p>
            </div>
          </div>
        ) : allTrades.length === 0 ? (
          <div className="flex-1 bg-[#161b22] border border-[#30363d] rounded-xl overflow-hidden">
            <div className="flex items-center gap-3 px-6 py-4 border-b border-[#30363d] bg-[#0d1117]/50">
              <BarChart3 className="w-5 h-5 text-[#F97316]" />
              <h3 className="text-lg font-semibold text-white">All Trades</h3>
            </div>
            <div className="p-8 text-center">
              <TrendingUp className="w-12 h-12 text-[#8b949e] mx-auto mb-4" />
              <h3 className="text-lg font-semibold text-white mb-2">No Trades Yet</h3>
              <p className="text-[#8b949e] mb-4">
                {brokerConnected
                  ? 'Your brokerage hasn’t sent any trades yet — history can take a while to backfill after linking. Use “Refresh data” above to check again.'
                  : 'Import your trades from ThinkOrSwim to see them here.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col bg-[#161b22] border border-[#30363d] rounded-xl overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-[#30363d] bg-[#0d1117]/50 flex-wrap gap-4">
              <div className="flex items-center gap-3">
                <BarChart3 className="w-5 h-5 text-[#F97316]" />
                <h3 className="text-lg font-semibold text-white">All Trades</h3>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:gap-4">
                <div className="flex items-center gap-2">
                  <Filter className="w-4 h-4 text-[#8b949e]" />
                  <input
                    type="text"
                    placeholder="Filter by symbol..."
                    value={filterSymbol}
                    onChange={(e) => setFilterSymbol(e.target.value)}
                    className="w-36 sm:w-auto px-3 py-1.5 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm focus:outline-none focus:border-[#F97316]"
                  />
                </div>

                <button
                  onClick={fetchData}
                  disabled={isLoading}
                  className="p-2 bg-[#30363d] hover:bg-[#3d444d] text-white rounded-lg transition-colors disabled:opacity-50"
                  title="Refresh"
                >
                  <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
              
              <div className="flex flex-wrap items-center gap-2">
                {selectedTrades.size > 0 && (
                  <button
                    onClick={() => setShowDeleteModal(true)}
                    className="flex items-center gap-2 px-3 py-1.5 bg-[#da3633]/20 hover:bg-[#da3633]/30 text-[#f85149] rounded-lg text-sm transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                    Delete ({selectedTrades.size})
                  </button>
                )}

                {!brokerConnected && (
                  <button
                    onClick={() => setShowImportModal(true)}
                    className="flex items-center gap-2 px-3 py-1.5 bg-[#238636]/20 hover:bg-[#238636]/30 text-[#3fb950] rounded-lg text-sm transition-colors"
                  >
                    <Upload className="w-4 h-4" />
                    Import CSV
                  </button>
                )}
                
                <button
                  onClick={exportToCSV}
                  className="flex items-center gap-2 px-3 py-1.5 bg-[#238636] hover:bg-[#2ea043] text-white rounded-lg text-sm transition-colors"
                >
                  <Download className="w-4 h-4" />
                  Export CSV
                </button>
              </div>
            </div>

            {/* Table */}
            <div className="overflow-x-auto overflow-y-auto flex-1 min-h-0">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-[#30363d] bg-[#0d1117]">
                    <th
                      className="text-left py-3 px-4 text-[#8b949e] font-medium cursor-pointer hover:text-white"
                      onClick={() => handleSort('date')}
                    >
                      <div className="flex items-center gap-1">
                        Date/Time
                        {sortField === 'date' && (
                          <ArrowUpDown className={`w-3 h-3 ${sortDirection === 'desc' ? 'rotate-180' : ''}`} />
                        )}
                      </div>
                    </th>
                    <th
                      className="text-left py-3 px-4 text-[#8b949e] font-medium cursor-pointer hover:text-white"
                      onClick={() => handleSort('symbol')}
                    >
                      <div className="flex items-center gap-1">
                        Symbol
                        {sortField === 'symbol' && (
                          <ArrowUpDown className={`w-3 h-3 ${sortDirection === 'desc' ? 'rotate-180' : ''}`} />
                        )}
                      </div>
                    </th>
                    <th
                      className="text-right py-3 px-4 text-[#8b949e] font-medium cursor-pointer hover:text-white"
                      onClick={() => handleSort('pnl')}
                    >
                      <div className="flex items-center justify-end gap-1">
                        PnL
                        {sortField === 'pnl' && (
                          <ArrowUpDown className={`w-3 h-3 ${sortDirection === 'desc' ? 'rotate-180' : ''}`} />
                        )}
                      </div>
                    </th>
                    <th className="text-left py-3 px-4 text-[#8b949e] font-medium">Status</th>
                    <th className="text-center py-3 px-4 text-[#8b949e] font-medium">
                      <button
                        onClick={toggleSelectAll}
                        className="text-[#8b949e] hover:text-white transition-colors"
                        title={selectedTrades.size === sortedTrades.length ? "Deselect all" : "Select all"}
                      >
                        {selectedTrades.size === sortedTrades.length && sortedTrades.length > 0 ? (
                          <CheckSquare className="w-4 h-4" />
                        ) : selectedTrades.size > 0 ? (
                          <div className="relative">
                            <Square className="w-4 h-4" />
                            <div className="absolute inset-0 flex items-center justify-center">
                              <div className="w-1.5 h-1.5 bg-[#F97316] rounded-sm" />
                            </div>
                          </div>
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sortedTrades.map((trade) => (
                    <tr
                      key={trade.id}
                      className={`border-b border-[#21262d] hover:bg-[#21262d]/50 ${selectedTrades.has(trade.id) ? 'bg-[#F97316]/10' : ''}`}
                    >
                      <td className="py-3 px-4 text-white">
                        <div className="text-xs text-[#8b949e]">{trade.entryDate?.split('T')[0]}</div>
                        {/* Broker feeds that report day granularity only carry no
                            execution time — show nothing rather than a placeholder. */}
                        {tradeTimeLabel(trade.entryDate) && <div>{tradeTimeLabel(trade.entryDate)}</div>}
                      </td>
                      <td className="py-3 px-4 font-medium text-white">{trade.symbol}</td>
                      <td className={`py-3 px-4 text-right ${trade.netPnL && trade.netPnL >= 0 ? 'text-[#3fb950]' : trade.netPnL && trade.netPnL < 0 ? 'text-[#f85149]' : 'text-[#8b949e]'}`}>
                        {trade.netPnL ? `${trade.netPnL >= 0 ? '+' : ''}$${trade.netPnL.toFixed(2)}` : '-'}
                      </td>
                      <td className="py-3 px-4">
                        <span className={`text-xs px-2 py-1 rounded-full ${trade.status === 'CLOSED' ? 'bg-[#238636]/20 text-[#3fb950]' : 'bg-[#d29922]/20 text-[#d29922]'}`}>
                          {trade.status}
                        </span>
                      </td>
                      <td className="py-3 px-2 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            onClick={() => {
                              setEditingTrade(trade);
                              setShowEditModal(true);
                            }}
                            className="p-1.5 text-[#8b949e] hover:text-blue-400 hover:bg-blue-400/10 rounded transition-colors"
                            title="Edit trade"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => {
                              setSelectedTrades(new Set([trade.id]));
                              setShowDeleteModal(true);
                            }}
                            className="p-1.5 text-[#8b949e] hover:text-[#f85149] hover:bg-[#f85149]/10 rounded transition-colors"
                            title="Delete trade"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            
            {/* Footer */}
            <div className="p-4 border-t border-[#30363d] text-sm text-[#8b949e] flex items-center justify-between">
              <span>Showing {sortedTrades.length} of {allTrades.length} trades</span>
              {selectedTrades.size > 0 && (
                <span className="text-[#F97316]">{selectedTrades.size} selected</span>
              )}
            </div>
          </div>
        )}
      </div>

      </div>{/* end outer flex container */}

      {/* Pending-sync tooltip. Portaled to <body> and fixed-positioned so it
          floats above the calendar grid's overflow-hidden box and the sticky
          page header (z-40) rather than being clipped by them. Opens above the
          icon, flipping below when there isn't room; clamped to the viewport. */}
      {syncTooltip && typeof document !== 'undefined' && (() => {
        const { isSessionOpen, hasTrades, anchor } = syncTooltip;
        const vw = window.innerWidth;
        const width = Math.min(vw >= 640 ? 224 : 208, vw - 16);
        const left = Math.min(Math.max(anchor.centerX - width / 2, 8), vw - width - 8);
        const arrowLeft = Math.min(Math.max(anchor.centerX - left, 12), width - 12);
        const flipBelow = anchor.top < 120;
        const accent = isSessionOpen ? 'border-[#a371f7]/40' : 'border-[#F97316]/40';
        return createPortal(
          <span
            role="tooltip"
            className={`fixed z-[70] rounded-lg border ${accent} bg-[#1c2128] p-2.5 text-left shadow-xl shadow-black/40 pointer-events-none normal-case`}
            style={{
              left,
              width,
              ...(flipBelow
                ? { top: anchor.bottom + 8 }
                : { top: anchor.top - 8, transform: 'translateY(-100%)' }),
            }}
          >
            {isSessionOpen ? (
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#a371f7]">
                <Clock className="w-3 h-3" strokeWidth={2.5} />
                Session in progress
              </span>
            ) : (
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#F97316]">
                <RefreshCw className="w-3 h-3" strokeWidth={2.5} />
                Trades still syncing
              </span>
            )}
            <span className="mt-1 block text-[11px] font-normal leading-relaxed text-[#8b949e]">
              {isSessionOpen
                ? (hasTrades
                    ? "Today's session hasn't closed yet, so these fills are a partial picture. Totals unlock once the full day syncs from your brokerage."
                    : "Today's session hasn't closed yet. Any trades you make will sync from your brokerage after the close.")
                : (hasTrades
                    ? "This day's trades haven't fully synced from your brokerage yet, so totals may be incomplete. It unlocks once the full day is in."
                    : "Your brokerage hasn't delivered this day's activity yet. Any trades you made will appear once the full day is in.")}
            </span>
            <span
              className={`absolute h-2 w-2 rotate-45 bg-[#1c2128] ${accent} ${
                flipBelow ? 'bottom-full translate-y-1 border-t border-l' : 'top-full -translate-y-1 border-b border-r'
              }`}
              style={{ left: arrowLeft, marginLeft: -4 }}
            />
          </span>,
          document.body,
        );
      })()}

      {/* Trade Modal */}
      {showTradeModal && selectedDate && (
        <TradeModal
          date={selectedDate}
          trades={selectedDateTrades}
          onClose={() => {
            setShowTradeModal(false);
            setSelectedDate(null);
          }}
        />
      )}

      {/* Journal Modal */}
      {showJournalModal && selectedDate && (
        <JournalModal
          date={selectedDate}
          entry={selectedDateJournal}
          onClose={() => {
            setShowJournalModal(false);
            setSelectedDate(null);
            setSelectedDateJournal(null);
          }}
          onSave={fetchData}
        />
      )}

      {/* Delete Confirmation Modal */}
      {showDeleteModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-[#161b22] border border-[#30363d] rounded-xl w-full max-w-md p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-white">Delete Trades</h3>
              <button
                onClick={() => setShowDeleteModal(false)}
                className="p-2 hover:bg-[#30363d] rounded-lg transition-colors"
              >
                <X className="w-5 h-5 text-[#8b949e]" />
              </button>
            </div>
            
            <div className="mb-6">
              <div className="flex items-center gap-3 mb-4">
                <div className="p-3 bg-[#da3633]/20 rounded-full">
                  <Trash2 className="w-6 h-6 text-[#f85149]" />
                </div>
                <div>
                  <p className="text-white font-medium">
                    Delete {selectedTrades.size} trade{selectedTrades.size !== 1 ? 's' : ''}?
                  </p>
                  <p className="text-sm text-[#8b949e]">
                    This action cannot be undone.
                  </p>
                </div>
              </div>
            </div>
            
            <div className="flex gap-3">
              <button
                onClick={() => setShowDeleteModal(false)}
                className="flex-1 px-4 py-3 bg-[#30363d] hover:bg-[#3d444d] text-white rounded-lg transition-colors font-medium"
              >
                Cancel
              </button>
              <button
                onClick={deleteSelectedTrades}
                disabled={isDeleting}
                className="flex-1 px-4 py-3 bg-[#da3633] hover:bg-[#f85149] text-white rounded-lg transition-colors font-medium disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {isDeleting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    Delete
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Trade Modal */}
      {showEditModal && editingTrade && (
        <EditTradeModal
          trade={editingTrade}
          onClose={() => {
            setShowEditModal(false);
            setEditingTrade(null);
          }}
          onSave={handleSaveTrade}
          isSaving={isSaving}
        />
      )}

      {/* View Notes Modal */}
      {viewingNotesTrade && (
        <NotesViewModal
          trade={viewingNotesTrade}
          onClose={() => setViewingNotesTrade(null)}
          onEdit={(trade) => {
            setViewingNotesTrade(null);
            setEditingNotesTrade(trade);
            setEditNotesEntry(trade.entryNotes || '');
            setEditNotesExit(trade.exitNotes || '');
          }}
        />
      )}

      {/* Edit Notes Modal */}
      {editingNotesTrade && (
        <NotesEditModal
          trade={editingNotesTrade}
          entryNotes={editNotesEntry}
          exitNotes={editNotesExit}
          onClose={() => {
            setEditingNotesTrade(null);
            setEditNotesEntry('');
            setEditNotesExit('');
          }}
          onSave={async (entryNotes, exitNotes) => {
            setIsSavingNotes(true);
            try {
              const response = await fetch(`/api/trades/${editingNotesTrade.id}?userId=default`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  ...editingNotesTrade,
                  entryNotes: entryNotes.trim() || null,
                  exitNotes: exitNotes.trim() || null,
                }),
              });

              if (!response.ok) throw new Error('Failed to update notes');

              await fetchData();
              setEditingNotesTrade(null);
              setEditNotesEntry('');
              setEditNotesExit('');
            } catch (error) {
              console.error('Error updating notes:', error);
              alert('Failed to update notes');
            } finally {
              setIsSavingNotes(false);
            }
          }}
          onEntryChange={setEditNotesEntry}
          onExitChange={setEditNotesExit}
          isSaving={isSavingNotes}
        />
      )}
      {/* Import Modal */}
      {showImportModal && (
        <ImportModal onClose={() => setShowImportModal(false)} onSuccess={handleImportSuccess} />
      )}
    </div>
  );
}

// ============================================================================
// Import Modal Component
// ============================================================================

interface ImportModalProps {
  onClose: () => void;
  onSuccess?: () => void;
}

interface UploadResult {
  success: boolean;
  message: string;
  count?: number;
  warnings?: string[];
  hints?: string[];
  rowErrors?: { row: number; message: string }[];
}

// Vercel rejects request bodies over ~4.5 MB before they reach the API,
// so catch oversized files client-side with a clear message.
const MAX_UPLOAD_BYTES = 4.5 * 1024 * 1024;

function ImportModal({ onClose, onSuccess }: ImportModalProps) {
  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<UploadResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileSelect = (selectedFile: File) => {
    const name = selectedFile.name.toLowerCase();
    if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
      setFile(null);
      setUploadResult({
        success: false,
        message: 'Excel files can\'t be imported — the importer only reads plain-text CSV files.',
        hints: [
          'In thinkorswim, export the Account Statement as CSV: Monitor → Account Statement → export/print icon → CSV.',
          'If you only have the Excel file, open it and use File → Save As → "CSV (Comma delimited)".',
        ],
      });
      return;
    }
    if (!name.endsWith('.csv') && !name.endsWith('.txt')) {
      setFile(null);
      setUploadResult({
        success: false,
        message: `"${selectedFile.name}" doesn't look like a CSV file.`,
        hints: [
          'Select the .csv file exported from your broker (thinkorswim: Monitor → Account Statement → export to CSV).',
        ],
      });
      return;
    }
    if (selectedFile.size === 0) {
      setFile(null);
      setUploadResult({
        success: false,
        message: 'This file is empty (0 KB).',
        hints: [
          'The export may have failed, or the selected date range had no activity. Re-export from your broker and try again.',
        ],
      });
      return;
    }
    if (selectedFile.size > MAX_UPLOAD_BYTES) {
      setFile(null);
      setUploadResult({
        success: false,
        message: `This file is too large to upload (${(selectedFile.size / (1024 * 1024)).toFixed(1)} MB — the limit is about 4.5 MB).`,
        hints: [
          'Export a shorter date range from your broker and import it in smaller chunks.',
        ],
      });
      return;
    }
    setFile(selectedFile);
    setUploadResult(null);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileSelect(e.dataTransfer.files[0]);
    }
  };

  const handleUpload = async () => {
    if (!file) return;

    setIsUploading(true);

    try {
      const formData = new FormData();
      formData.append('file', file);

      const response = await fetch('/api/trades/import', {
        method: 'POST',
        body: formData,
      });

      let result: {
        success?: boolean;
        count?: number;
        error?: string;
        hints?: string[];
        warning?: string;
        warnings?: string[];
        rowErrors?: { row: number; message: string }[];
      } | null = null;
      try {
        result = await response.json();
      } catch {
        // Non-JSON response — the request never reached the import handler
        // (proxy/body-size/timeout errors return plain-text or HTML pages).
      }

      if (result?.success) {
        const warnings = result.warnings || (result.warning ? [result.warning] : undefined);
        setUploadResult({
          success: true,
          message: `Successfully imported ${result.count || 0} trades`,
          count: result.count,
          warnings,
          rowErrors: result.rowErrors,
        });
        // Give the user longer to read warnings before the modal auto-closes.
        setTimeout(() => {
          onClose();
          if (onSuccess) {
            onSuccess();
          } else {
            window.location.reload();
          }
        }, warnings && warnings.length > 0 ? 8000 : 1500);
      } else if (result) {
        setUploadResult({
          success: false,
          message: result.error ||
            (response.status === 401
              ? 'Your session has expired — please sign in again, then retry the import.'
              : 'Import failed for an unknown reason. Please try again.'),
          hints: result.hints,
          rowErrors: result.rowErrors,
        });
      } else {
        setUploadResult({
          success: false,
          message: response.status === 413
            ? 'The file is too large to upload (the server limit is about 4.5 MB).'
            : `The server returned an unexpected response (HTTP ${response.status}).`,
          hints: response.status === 413
            ? ['Export a shorter date range from your broker and import it in smaller chunks.']
            : ['Try the import again in a moment.', 'If it keeps failing, check that you\'re still signed in.'],
        });
      }
    } catch (error) {
      setUploadResult({
        success: false,
        message: 'The upload never reached the server.',
        hints: [
          'Check your internet connection and try again.',
          'If you\'re on a VPN or firewall, it may be blocking the request.',
        ],
      });
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-[#161b22] border border-[#30363d] rounded-xl w-full max-w-xl p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-bold text-white">Import Trades</h3>
          <button onClick={onClose} className="text-[#8b949e] hover:text-white">✕</button>
        </div>
        
        <div 
          className={`border-2 border-dashed rounded-xl p-8 text-center mb-4 transition-colors ${
            isDragging ? 'border-[#F97316] bg-[#F97316]/10' : 'border-[#30363d]'
          }`}
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
        >
          <input
            type="file"
            ref={fileInputRef}
            accept=".csv,.txt"
            onChange={(e) => e.target.files?.[0] && handleFileSelect(e.target.files[0])}
            className="hidden"
          />

          <Upload className="w-12 h-12 text-[#8b949e] mx-auto mb-4" />

          {file ? (
            <div className="space-y-2">
              <p className="text-[#3fb950] font-medium">{file.name}</p>
              <p className="text-sm text-[#8b949e]">{(file.size / 1024).toFixed(1)} KB</p>
            </div>
          ) : (
            <>
              <p className="text-white font-medium mb-2">Drop your CSV file here</p>
              <p className="text-sm text-[#8b949e] mb-4">In thinkorswim: <span className="text-white">Monitor → Account Statement → export to CSV</span>. Generic trade CSVs work too.</p>
            </>
          )}
          
          <button 
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
            className="px-4 py-2 bg-[#30363d] hover:bg-[#3d444d] text-white rounded-lg transition-colors disabled:opacity-50"
          >
            {file ? 'Change File' : 'Select File'}
          </button>
        </div>
        
        {uploadResult && (
          <div className={`p-3 rounded-lg mb-4 ${uploadResult.success ? 'bg-[#238636]/20 text-[#3fb950]' : 'bg-[#da3633]/20 text-[#f85149]'}`}>
            <p className={uploadResult.hints?.length || uploadResult.rowErrors?.length ? 'font-medium' : undefined}>
              {uploadResult.message}
            </p>
            {!uploadResult.success && uploadResult.hints && uploadResult.hints.length > 0 && (
              <div className="mt-2 text-sm text-[#f0a8a4]">
                <p className="font-medium mb-1">How to fix it:</p>
                <ul className="list-disc pl-5 space-y-1">
                  {uploadResult.hints.map((hint, i) => (
                    <li key={i}>{hint}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {uploadResult?.warnings && uploadResult.warnings.length > 0 && (
          <div className="p-3 rounded-lg mb-4 bg-[#9e6a03]/20 text-[#e3b341] space-y-1">
            {uploadResult.warnings.map((warning, i) => (
              <p key={i}>{warning}</p>
            ))}
          </div>
        )}

        {uploadResult?.rowErrors && uploadResult.rowErrors.length > 0 && (
          <div className="p-3 rounded-lg mb-4 bg-[#161b22] border border-[#30363d] text-sm text-[#8b949e] max-h-40 overflow-y-auto">
            <p className="font-medium text-white mb-1">Rows that failed:</p>
            <ul className="space-y-1">
              {uploadResult.rowErrors.slice(0, 5).map((rowError, i) => (
                <li key={i}>
                  <span className="text-[#f85149]">Row {rowError.row}:</span> {rowError.message}
                </li>
              ))}
            </ul>
            {uploadResult.rowErrors.length > 5 && (
              <p className="mt-1 italic">…and {uploadResult.rowErrors.length - 5} more row{uploadResult.rowErrors.length - 5 === 1 ? '' : 's'}</p>
            )}
          </div>
        )}

        <div className="flex items-center gap-2 text-sm text-[#8b949e] mb-6">
          <span>Need a template?</span>
          <a href="/templates/trades_import_template.csv" download className="text-[#F97316] hover:underline">
            Download CSV
          </a>
        </div>
        
        <div className="flex justify-end gap-3">
          <button 
            onClick={onClose} 
            disabled={isUploading}
            className="px-4 py-2 text-[#8b949e] hover:text-white disabled:opacity-50"
          >
            Cancel
          </button>
          <button 
            onClick={handleUpload}
            disabled={!file || isUploading}
            className="px-4 py-2 bg-[#238636] hover:bg-[#2ea043] text-white rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
          >
            {isUploading ? (
              <>
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                Importing...
              </>
            ) : (
              'Import Trades'
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Trade Modal Component
// ============================================================================

function TradeModal({ date, trades, onClose }: { date: string; trades: Trade[]; onClose: () => void }) {
  const [sortField, setSortField] = useState<SortField>('date');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [filterSymbol, setFilterSymbol] = useState('');

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  const filteredTrades = trades.filter(trade => {
    return !filterSymbol || trade.symbol.toLowerCase().includes(filterSymbol.toLowerCase());
  });

  const sortedTrades = [...filteredTrades].sort((a, b) => {
    let comparison = 0;
    switch (sortField) {
      case 'date':
        comparison = new Date(a.entryDate).getTime() - new Date(b.entryDate).getTime();
        break;
      case 'symbol':
        comparison = a.symbol.localeCompare(b.symbol);
        break;
      case 'entryPrice':
        comparison = a.entryPrice - b.entryPrice;
        break;
      case 'shares':
        comparison = a.shares - b.shares;
        break;
      case 'pnl':
        comparison = (a.netPnL || 0) - (b.netPnL || 0);
        break;
    }
    return sortDirection === 'asc' ? comparison : -comparison;
  });

  const totalPnL = trades.reduce((sum, t) => sum + (t.netPnL || 0), 0);

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-[#161b22] border border-[#30363d] rounded-xl w-full max-w-4xl max-h-[90vh] overflow-hidden shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-[#30363d] bg-[#0d1117]">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-[#F97316]/10 rounded-lg">
              <BarChart3 className="w-5 h-5 text-[#F97316]" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-white">Trades for {formatDateEST(date)}</h3>
              <p className="text-sm text-[#8b949e]">{trades.length} trade(s) • Total P&L: 
                <span className={totalPnL >= 0 ? 'text-[#3fb950]' : 'text-[#f85149]'}>
                  {totalPnL >= 0 ? '+' : ''}{formatCurrency(totalPnL)}
                </span>
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-[#30363d] rounded-lg transition-colors">
            <X className="w-5 h-5 text-[#8b949e]" />
          </button>
        </div>

        {/* Filters */}
        <div className="p-4 border-b border-[#30363d] flex flex-col sm:flex-row gap-3">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-[#8b949e]" />
            <input
              type="text"
              placeholder="Filter by symbol..."
              value={filterSymbol}
              onChange={(e) => setFilterSymbol(e.target.value)}
              className="px-3 py-1.5 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm focus:outline-none focus:border-[#F97316]"
            />
          </div>
        </div>

        {/* Trades Table */}
        <div className="flex-1 overflow-auto">
          {sortedTrades.length === 0 ? (
            <div className="p-8 text-center text-[#8b949e]">
              <BarChart3 className="w-12 h-12 mx-auto mb-3 text-[#30363d]" />
              <p>No trades found for this date</p>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-[#0d1117] sticky top-0">
                <tr className="border-b border-[#30363d]">
                  <th 
                    className="text-left py-3 px-4 text-[#8b949e] font-medium cursor-pointer hover:text-white"
                    onClick={() => handleSort('symbol')}
                  >
                    <div className="flex items-center gap-1">
                      Symbol
                      {sortField === 'symbol' && <ArrowUpDown className={`w-3 h-3 ${sortDirection === 'desc' ? 'rotate-180' : ''}`} />}
                    </div>
                  </th>
                  <th className="text-right py-3 px-4 text-[#8b949e] font-medium">Shares</th>
                  <th className="text-right py-3 px-4 text-[#8b949e] font-medium">Entry</th>
                  <th className="text-right py-3 px-4 text-[#8b949e] font-medium">Exit</th>
                  <th className="text-right py-3 px-4 text-[#8b949e] font-medium">P&L</th>
                  <th className="text-center py-3 px-4 text-[#8b949e] font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {sortedTrades.map((trade) => (
                  <tr key={trade.id} className="border-b border-[#21262d] hover:bg-[#21262d]/50">
                    <td className="py-3 px-4 font-medium text-white">{trade.symbol}</td>
                    <td className="py-3 px-4 text-right text-white">{trade.shares}</td>
                    <td className="py-3 px-4 text-right text-white">${trade.entryPrice.toFixed(2)}</td>
                    <td className="py-3 px-4 text-right text-white">
                      {trade.exitPrice ? `$${trade.exitPrice.toFixed(2)}` : '-'}
                    </td>
                    <td className={`py-3 px-4 text-right ${trade.netPnL && trade.netPnL >= 0 ? 'text-[#3fb950]' : trade.netPnL && trade.netPnL < 0 ? 'text-[#f85149]' : 'text-[#8b949e]'}`}>
                      {trade.netPnL ? `${trade.netPnL >= 0 ? '+' : ''}$${trade.netPnL.toFixed(2)}` : '-'}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <span className={`text-xs px-2 py-1 rounded-full ${trade.status === 'CLOSED' ? 'bg-[#238636]/20 text-[#3fb950]' : 'bg-[#d29922]/20 text-[#d29922]'}`}>
                        {trade.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-[#30363d] bg-[#0d1117]">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-[#30363d] hover:bg-[#3d444d] text-white rounded-lg transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Journal Modal Component
// ============================================================================

function JournalModal({ 
  date, 
  entry, 
  onClose, 
  onSave 
}: { 
  date: string; 
  entry: JournalEntry | null; 
  onClose: () => void;
  onSave: () => void;
}) {
  const [prompts, setPrompts] = useState<JournalPrompt[]>(
    mergePromptsWithDefaults(entry?.prompts?.length ? entry.prompts : DEFAULT_PROMPTS.map(p => ({ ...p })))
  );
  const [isEditing, setIsEditing] = useState(!entry);
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const updatePromptAnswer = (id: string, answer: string) => {
    setPrompts(prev => prev.map(p => p.id === id ? { ...p, answer } : p));
  };

  const handleSave = async () => {
    setSaveStatus('idle');
    
    // Validate
    const errors: Record<string, string> = {};
    prompts.forEach((prompt) => {
      if (prompt.id !== 'other' && (!prompt.answer || prompt.answer.trim() === '')) {
        errors[prompt.id] = 'This field is required';
      }
    });
    
    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      return;
    }
    
    setValidationErrors({});
    setIsSaving(true);
    
    try {
      const response = await fetch('/api/daily-journal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, prompts })
      });
      
      const result = await response.json();
      
      if (result.success) {
        setSaveStatus('success');
        // Saving credits the Trade / Trade Journal habits server-side — nudge
        // any mounted habit surface to refetch.
        window.dispatchEvent(new CustomEvent('ct:habits-updated'));
        setTimeout(() => {
          onSave();
          onClose();
        }, 1000);
      } else {
        setSaveStatus('error');
      }
    } catch (error) {
      console.error('Error saving journal:', error);
      setSaveStatus('error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      const response = await fetch(`/api/daily-journal?date=${date}`, { method: 'DELETE' });
      const result = await response.json();
      
      if (result.success) {
        window.dispatchEvent(new CustomEvent('ct:habits-updated'));
        onSave();
        onClose();
      }
    } catch (error) {
      console.error('Error deleting journal:', error);
    } finally {
      setIsDeleting(false);
    }
  };

  const hasExistingEntry = !!entry;

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-[#161b22] border border-[#30363d] rounded-xl w-full max-w-3xl max-h-[90vh] overflow-hidden shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-[#30363d] bg-[#0d1117]">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-[#1f6feb]/10 rounded-lg">
              <BookOpen className="w-5 h-5 text-[#58a6ff]" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-white">
                {!hasExistingEntry ? 'New Journal Entry' : isEditing ? 'Edit Journal Entry' : 'Journal Entry'}
              </h3>
              <p className="text-sm text-[#8b949e]">{formatDateEST(date)}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {hasExistingEntry && !isEditing && (
              <button
                onClick={() => setIsEditing(true)}
                className="p-2 hover:bg-[#30363d] text-[#8b949e] hover:text-[#F97316] rounded-lg transition-colors"
                title="Edit entry"
              >
                <Edit2 className="w-5 h-5" />
              </button>
            )}
            {hasExistingEntry && isEditing && (
              <button
                onClick={() => setShowDeleteConfirm(true)}
                className="p-2 hover:bg-[#da3633]/20 text-[#f85149] rounded-lg transition-colors"
                title="Delete entry"
              >
                <Trash2 className="w-5 h-5" />
              </button>
            )}
            <button onClick={onClose} className="p-2 hover:bg-[#30363d] rounded-lg transition-colors">
              <X className="w-5 h-5 text-[#8b949e]" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-auto p-4 space-y-4">
          {prompts.map((prompt) => (
            <div key={prompt.id}>
              <p className="text-sm font-medium text-[#F97316] mb-2">
                {prompt.question}
                {prompt.id === 'other' && (
                  <span className="text-[#8b949e] font-normal ml-1">(optional)</span>
                )}
              </p>
              {isEditing ? (
                <>
                  <textarea
                    value={prompt.answer}
                    onChange={(e) => updatePromptAnswer(prompt.id, e.target.value)}
                    placeholder={prompt.id === 'other' ? 'Any other details about your trading today...' : 'Type your answer here...'}
                    className={`w-full h-40 px-3 py-2 bg-[#0d1117] border rounded-lg text-white placeholder-[#8b949e] resize-none focus:outline-none focus:border-[#F97316] ${
                      validationErrors[prompt.id] ? 'border-[#f85149]' : 'border-[#30363d]'
                    }`}
                  />
                  {validationErrors[prompt.id] && (
                    <p className="text-xs text-[#f85149] mt-1">{validationErrors[prompt.id]}</p>
                  )}
                </>
              ) : (
                <div className="pl-4 border-l-2 border-[#F97316]/40 py-1">
                  {prompt.answer ? (
                    <p className="text-[#c9d1d9] whitespace-pre-wrap leading-relaxed">{prompt.answer}</p>
                  ) : (
                    <p className="text-[#8b949e] italic">No response</p>
                  )}
                </div>
              )}
            </div>
          ))}

          {saveStatus === 'success' && (
            <div className="flex items-center gap-2 text-[#3fb950]">
              <CheckCircle className="w-5 h-5" />
              <span>Journal saved successfully!</span>
            </div>
          )}

          {saveStatus === 'error' && (
            <div className="text-[#f85149]">Failed to save journal. Please try again.</div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-[#30363d] bg-[#0d1117] flex justify-between">
          {isEditing ? (
            <>
              <button
                onClick={() => hasExistingEntry ? setIsEditing(false) : onClose()}
                className="px-4 py-2 text-[#8b949e] hover:text-white transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleSave}
                disabled={isSaving}
                className="flex items-center gap-2 px-4 py-2 bg-[#F97316] hover:bg-[#ea580c] text-white rounded-lg transition-colors disabled:opacity-50"
              >
                {isSaving ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    {hasExistingEntry ? 'Update Entry' : 'Save Entry'}
                  </>
                )}
              </button>
            </>
          ) : (
            <button
              onClick={onClose}
              className="ml-auto px-4 py-2 text-[#8b949e] hover:text-white transition-colors"
            >
              Close
            </button>
          )}
        </div>
      </div>

      {/* Delete Confirmation */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[60] p-4">
          <div className="bg-[#161b22] border border-[#30363d] rounded-xl w-full max-w-md p-6">
            <div className="flex items-center gap-3 mb-4">
              <AlertTriangle className="w-8 h-8 text-[#f85149]" />
              <h3 className="text-lg font-bold text-white">Delete Journal Entry?</h3>
            </div>
            <p className="text-[#8b949e] mb-6">
              Are you sure you want to delete the journal entry for{' '}
              <span className="text-white font-medium">{formatDateEST(date)}</span>
              ? This action cannot be undone.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setShowDeleteConfirm(false)}
                disabled={isDeleting}
                className="px-4 py-2 text-[#8b949e] hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={isDeleting}
                className="flex items-center gap-2 px-4 py-2 bg-[#f85149] hover:bg-[#da3633] text-white rounded-lg disabled:opacity-50"
              >
                {isDeleting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    Delete Entry
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Edit Trade Modal Component
// ============================================================================

interface EditTradeModalProps {
  trade: Trade;
  onClose: () => void;
  onSave: (trade: Trade) => void;
  isSaving: boolean;
}

function EditTradeModal({ trade, onClose, onSave, isSaving }: EditTradeModalProps) {
  const [formData, setFormData] = useState({
    symbol: trade.symbol,
    side: trade.side,
    shares: trade.shares.toString(),
    entryPrice: trade.entryPrice.toString(),
    entryDate: trade.entryDate,
    exitPrice: trade.exitPrice?.toString() || '',
    exitDate: trade.exitDate || '',
    status: trade.status,
    entryNotes: trade.entryNotes || '',
    exitNotes: trade.exitNotes || '',
    followedPlan: trade.followedPlan === true ? 'yes' : trade.followedPlan === false ? 'no' : '',
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      ...trade,
      symbol: formData.symbol.toUpperCase(),
      side: formData.side as 'LONG' | 'SHORT',
      shares: parseInt(formData.shares) || 0,
      entryPrice: parseFloat(formData.entryPrice) || 0,
      entryDate: formData.entryDate,
      exitPrice: formData.exitPrice ? parseFloat(formData.exitPrice) : undefined,
      exitDate: formData.exitDate || undefined,
      status: formData.status as 'OPEN' | 'CLOSED',
      entryNotes: formData.entryNotes.trim() || undefined,
      exitNotes: formData.exitNotes.trim() || undefined,
      followedPlan: formData.followedPlan === 'yes' ? true : formData.followedPlan === 'no' ? false : undefined,
    } as Trade);
  };

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-[#161b22] border border-[#30363d] rounded-xl w-full max-w-2xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-lg font-semibold text-white">Edit Trade</h3>
          <button onClick={onClose} className="p-2 hover:bg-[#30363d] rounded-lg">
            <X className="w-5 h-5 text-[#8b949e]" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Row 1: Symbol & Side */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#8b949e] mb-1">Symbol</label>
              <input
                type="text"
                value={formData.symbol}
                onChange={(e) => setFormData({ ...formData, symbol: e.target.value })}
                className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#8b949e] mb-1">Side</label>
              <select
                value={formData.side}
                onChange={(e) => setFormData({ ...formData, side: e.target.value as 'LONG' | 'SHORT' })}
                className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm"
              >
                <option value="LONG">LONG</option>
                <option value="SHORT">SHORT</option>
              </select>
            </div>
          </div>

          {/* Row 2: Shares & Entry Price */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#8b949e] mb-1">Shares</label>
              <input
                type="number"
                value={formData.shares}
                onChange={(e) => setFormData({ ...formData, shares: e.target.value })}
                className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#8b949e] mb-1">Entry Price</label>
              <input
                type="number"
                step="0.01"
                value={formData.entryPrice}
                onChange={(e) => setFormData({ ...formData, entryPrice: e.target.value })}
                className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm"
              />
            </div>
          </div>

          {/* Row 3: Entry Date (full width) */}
          <div>
            <label className="block text-xs text-[#8b949e] mb-1">Entry Date</label>
            <input
              type="datetime-local"
              value={formData.entryDate.slice(0, 16)}
              onChange={(e) => setFormData({ ...formData, entryDate: e.target.value })}
              className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm"
            />
          </div>

          {/* Row 4: Exit Price & Status */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#8b949e] mb-1">Exit Price (optional)</label>
              <input
                type="number"
                step="0.01"
                value={formData.exitPrice}
                onChange={(e) => setFormData({ ...formData, exitPrice: e.target.value })}
                className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#8b949e] mb-1">Status</label>
              <select
                value={formData.status}
                onChange={(e) => setFormData({ ...formData, status: e.target.value as 'OPEN' | 'CLOSED' })}
                className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm"
              >
                <option value="OPEN">OPEN</option>
                <option value="CLOSED">CLOSED</option>
              </select>
            </div>
          </div>

          {/* Notes Section */}
          <div className="border-t border-[#30363d] pt-4 space-y-3">
            <div>
              <label className="block text-xs text-[#8b949e] mb-1">Entry Notes (optional)</label>
              <textarea
                value={formData.entryNotes}
                onChange={(e) => setFormData({ ...formData, entryNotes: e.target.value })}
                rows={4}
                className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm resize-none"
                placeholder="Add entry notes..."
              />
            </div>
            <div>
              <label className="block text-xs text-[#8b949e] mb-1">Exit Notes (optional)</label>
              <textarea
                value={formData.exitNotes}
                onChange={(e) => setFormData({ ...formData, exitNotes: e.target.value })}
                rows={4}
                className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm resize-none"
                placeholder="Add exit notes..."
              />
            </div>
            <div>
              <label className="block text-xs text-[#8b949e] mb-1">Followed my plan?</label>
              <select
                value={formData.followedPlan}
                onChange={(e) => setFormData({ ...formData, followedPlan: e.target.value })}
                className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm"
              >
                <option value="">— Not set —</option>
                <option value="yes">Yes — followed my plan</option>
                <option value="no">No — deviated</option>
              </select>
            </div>
          </div>

          <div className="flex gap-3 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="flex-1 px-4 py-2 bg-[#30363d] hover:bg-[#3d444d] text-white rounded-lg transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="flex-1 px-4 py-2 bg-[#F97316] hover:bg-[#ea580c] text-white rounded-lg transition-colors disabled:opacity-50"
            >
              {isSaving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ============================================================================
// Notes View Modal Component
// ============================================================================

interface NotesViewModalProps {
  trade: Trade;
  onClose: () => void;
  onEdit: (trade: Trade) => void;
}

function NotesViewModal({ trade, onClose, onEdit }: NotesViewModalProps) {
  // Check for transfer/import source badges
  const entryNotes = trade.entryNotes || '';
  const exitNotes = trade.exitNotes || '';
  const allNotes = entryNotes + ' ' + exitNotes;
  
  const isTransferredFromClosed = entryNotes.includes('Transferred from Closed Positions') || 
                                   exitNotes.includes('Closed position transferred from watchlist');
  
  const isUploadedViaSpreadsheet = allNotes.includes('[Source: csv-import]') || 
                                   allNotes.includes('Imported from CSV') ||
                                   allNotes.includes('Imported from spreadsheet');

  const isTOSImport = entryNotes.includes('Imported from TOS Position Statement') ||
                      exitNotes.includes('Imported from TOS Position Statement');

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-[#161b22] border border-[#30363d] rounded-xl w-full max-w-2xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-[#58a6ff]/10 rounded-lg">
              <FileText className="w-5 h-5 text-[#58a6ff]" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-white">Trade Notes</h3>
              <p className="text-sm text-[#8b949e]">{trade.symbol}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onEdit(trade)}
              className="flex items-center gap-2 px-3 py-2 bg-[#30363d] hover:bg-[#3d444d] text-white rounded-lg transition-colors text-sm"
            >
              <Edit2 className="w-4 h-4" />
              Edit
            </button>
            <button
              onClick={onClose}
              className="p-2 hover:bg-[#30363d] rounded-lg transition-colors"
            >
              <X className="w-5 h-5 text-[#8b949e]" />
            </button>
          </div>
        </div>

        {/* Source Badge */}
        {isTransferredFromClosed && (
          <div className="mb-4">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-purple-500/10 border border-purple-500/20 rounded-full text-xs font-medium text-purple-400">
              <span className="w-1.5 h-1.5 bg-purple-400 rounded-full"></span>
              Transferred from Closed Positions
            </span>
          </div>
        )}

        {isTOSImport && !isTransferredFromClosed && (
          <div className="mb-4">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-green-500/10 border border-green-500/20 rounded-full text-xs font-medium text-green-400">
              <span className="w-1.5 h-1.5 bg-green-400 rounded-full"></span>
              Imported from TOS Position Statement
            </span>
          </div>
        )}

        {isUploadedViaSpreadsheet && !isTOSImport && !isTransferredFromClosed && (
          <div className="mb-4">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-500/10 border border-blue-500/20 rounded-full text-xs font-medium text-blue-400">
              <span className="w-1.5 h-1.5 bg-blue-400 rounded-full"></span>
              Uploaded via Spreadsheet
            </span>
          </div>
        )}

        {/* Notes Content */}
        <div className="space-y-4">
          {trade.entryNotes && (
            <div className="p-4 bg-[#0d1117] rounded-lg border border-[#30363d]">
              <h4 className="text-sm font-medium text-[#8b949e] mb-2">Entry Notes</h4>
              <p className="text-sm text-white whitespace-pre-wrap">
                {trade.entryNotes
                  .replace(/^Transferred from Closed Positions\.\s*/, '')
                  .replace(/^Imported from TOS Position Statement\s*-\s*CLOSED\.?\s*/i, '')
                  .replace(/\s*\[Source: [^\]]+\]\s*$/, '')
                  .replace(/\s*\[Source: [^\]]+\]\s*/g, ' ')
                  .trim()}
              </p>
            </div>
          )}

          {trade.exitNotes && (
            <div className="p-4 bg-[#0d1117] rounded-lg border border-[#30363d]">
              <h4 className="text-sm font-medium text-[#8b949e] mb-2">Exit Notes</h4>
              <p className="text-sm text-white whitespace-pre-wrap">
                {trade.exitNotes
                  .replace(/^Closed position transferred from watchlist\.\s*/, '')
                  .replace(/^Imported from TOS Position Statement\s*-\s*CLOSED\.?\s*/i, '')
                  .replace(/\s*\[Source: [^\]]+\]\s*$/, '')
                  .replace(/\s*\[Source: [^\]]+\]\s*/g, ' ')
                  .trim()}
              </p>
            </div>
          )}

          {!trade.entryNotes && !trade.exitNotes && (
            <div className="text-center py-8 text-[#8b949e]">
              <FileText className="w-12 h-12 mx-auto mb-3 text-[#30363d]" />
              <p>No notes for this trade</p>
              <button
                onClick={() => onEdit(trade)}
                className="mt-4 px-4 py-2 bg-[#F97316] hover:bg-[#ea580c] text-white rounded-lg transition-colors"
              >
                Add Notes
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="mt-6 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-[#30363d] hover:bg-[#3d444d] text-white rounded-lg transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Notes Edit Modal Component
// ============================================================================

interface NotesEditModalProps {
  trade: Trade;
  entryNotes: string;
  exitNotes: string;
  onClose: () => void;
  onSave: (entryNotes: string, exitNotes: string) => Promise<void>;
  onEntryChange: (value: string) => void;
  onExitChange: (value: string) => void;
  isSaving: boolean;
}

function NotesEditModal({ 
  trade, 
  entryNotes, 
  exitNotes, 
  onClose, 
  onSave, 
  onEntryChange, 
  onExitChange, 
  isSaving 
}: NotesEditModalProps) {
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSave(entryNotes, exitNotes);
  };

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-[#161b22] border border-[#30363d] rounded-xl w-full max-w-2xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-[#F97316]/10 rounded-lg">
              <Edit2 className="w-5 h-5 text-[#F97316]" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-white">Edit Notes</h3>
              <p className="text-sm text-[#8b949e]">{trade.symbol}</p>
            </div>
          </div>
          <button 
            onClick={onClose} 
            className="p-2 hover:bg-[#30363d] rounded-lg transition-colors"
          >
            <X className="w-5 h-5 text-[#8b949e]" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Entry Notes */}
          <div>
            <label className="block text-sm font-medium text-[#8b949e] mb-2">
              Entry Notes
            </label>
            <textarea
              value={entryNotes}
              onChange={(e) => onEntryChange(e.target.value)}
              rows={6}
              className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm resize-none focus:outline-none focus:border-[#F97316]"
              placeholder="Add entry notes..."
            />
          </div>

          {/* Exit Notes */}
          <div>
            <label className="block text-sm font-medium text-[#8b949e] mb-2">
              Exit Notes
            </label>
            <textarea
              value={exitNotes}
              onChange={(e) => onExitChange(e.target.value)}
              rows={6}
              className="w-full px-3 py-2 bg-[#0d1117] border border-[#30363d] rounded-lg text-white text-sm resize-none focus:outline-none focus:border-[#F97316]"
              placeholder="Add exit notes..."
            />
          </div>

          {/* Footer */}
          <div className="flex gap-3 pt-4 border-t border-[#30363d]">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="flex-1 px-4 py-2 bg-[#30363d] hover:bg-[#3d444d] text-white rounded-lg transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="flex-1 px-4 py-2 bg-[#F97316] hover:bg-[#ea580c] text-white rounded-lg transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {isSaving ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  Save Notes
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
