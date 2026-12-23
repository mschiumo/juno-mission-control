'use client';

import { useState, useCallback, useEffect, Suspense } from 'react';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import HabitCard from "@/components/HabitCard";
import GapScannerCard from "@/components/GapScannerCard";
import DailyJournalCard from "@/components/DailyJournalCard";
import CountdownCard from "@/components/CountdownCard";
import DaysSinceCard from "@/components/DaysSinceCard";
import ScoreboardCard from "@/components/ScoreboardCard";
import FitnessCard from "@/components/FitnessCard";
import GoalsCard from "@/components/GoalsCard";
import LiveClock from "@/components/LiveClock";
import MotivationalBanner from "@/components/MotivationalBanner";
import EveningCheckinReminder from "@/components/EveningCheckinReminder";
import TradingView from "@/components/TradingView";
import FinancesView from "@/components/finances/FinancesView";
import ContentView from "@/components/content/ContentView";
import PortfolioView from "@/components/portfolio/PortfolioView";
import AnalyticsView from "@/components/admin/AnalyticsView";
import LandingPage from "@/components/landing/LandingPage";
import UserAvatar from "@/components/UserAvatar";
import VerifyEmailBanner from "@/components/VerifyEmailBanner";
import Link from 'next/link';
import { LayoutDashboard, Target, TrendingUp, Wallet, BarChart3, Menu, X, LogOut, PieChart, Clapperboard } from 'lucide-react';
import { signOut, useSession } from 'next-auth/react';
import { isOwnerEmail } from '@/lib/owner';
import { useEntitlements } from '@/lib/use-entitlements';

type TabId = 'dashboard' | 'finances' | 'content' | 'portfolio' | 'trading' | 'goals' | 'analytics';

/**
 * Content tab (creator hub) — hidden for now. The scaffolding (PR #642) and
 * the Instagram integration branch are kept intact; flip this to true to put
 * the tab back in the nav and make ?tab=content resolve again. Hidden rather
 * than removed because the platform integrations resume once the Meta app
 * and Vercel env vars are in place.
 */
const CONTENT_TAB_ENABLED = false;

// Inner component that uses searchParams
function DashboardContent() {
  const { data: session } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const isOwner = isOwnerEmail(session?.user?.email);
  const { entitlements, loading: entitlementsLoading } = useEntitlements();
  // Portfolio is a Platinum feature; the owner always has it.
  const canPortfolio = isOwner || entitlements.features.portfolio;

  // Get tab from URL query param; non-owners land on trading, not dashboard
  const getTabFromUrl = useCallback((): TabId => {
    const tab = searchParams.get('tab');
    if (tab === 'trading') return 'trading';
    if (tab === 'finances' && isOwner) return 'finances';
    if (tab === 'content' && isOwner && CONTENT_TAB_ENABLED) return 'content';
    if (tab === 'portfolio' && canPortfolio) return 'portfolio';
    if (tab === 'goals' && isOwner) return 'goals';
    // 'accounts' is the tab's old name; keep bookmarks working.
    if ((tab === 'analytics' || tab === 'accounts') && isOwner) return 'analytics';
    if (isOwner) return 'dashboard';
    return 'trading';
  }, [searchParams, isOwner, canPortfolio]);

  const [activeTab, setActiveTabState] = useState<TabId>(getTabFromUrl);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Redirect non-owners away from tabs their plan doesn't include. Waits for
  // entitlements to load so a ?tab=portfolio deep link isn't bounced before
  // the plan is known (features default to free while loading).
  useEffect(() => {
    if (entitlementsLoading) return;
    if (!isOwner && activeTab !== 'trading' && !(activeTab === 'portfolio' && canPortfolio)) {
      setActiveTab('trading');
    }
  }, [isOwner, activeTab, entitlementsLoading, canPortfolio]);

  // The initial tab state is computed before entitlements arrive, so a
  // Platinum deep link to ?tab=portfolio starts on 'trading' — re-read the
  // URL once the plan is known.
  useEffect(() => {
    if (!entitlementsLoading) setActiveTabState(getTabFromUrl());
  }, [entitlementsLoading, getTabFromUrl]);

  // Update URL when tab changes (using replace to avoid bloating history)
  const setActiveTab = (tab: TabId) => {
    setActiveTabState(tab);
    const params = new URLSearchParams(searchParams);
    if (tab === 'dashboard') {
      params.delete('tab');
    } else {
      params.set('tab', tab);
    }
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const tabs = isOwner
    ? [
        { id: 'dashboard' as const, label: 'Dashboard', icon: LayoutDashboard },
        { id: 'finances' as const, label: 'Finances', icon: Wallet },
        ...(CONTENT_TAB_ENABLED ? [{ id: 'content' as const, label: 'Content', icon: Clapperboard }] : []),
        { id: 'portfolio' as const, label: 'Portfolio', icon: PieChart },
        { id: 'trading' as const, label: 'Trading', icon: TrendingUp },
        { id: 'goals' as const, label: 'Goals', icon: Target },
        { id: 'analytics' as const, label: 'Analytics', icon: BarChart3 },
      ]
    : canPortfolio && !entitlementsLoading
      ? [
          { id: 'portfolio' as const, label: 'Portfolio', icon: PieChart },
          { id: 'trading' as const, label: 'Trading', icon: TrendingUp },
        ]
      : [];

  return (
    <div className="min-h-screen text-[var(--text-primary)]" style={{ background: 'var(--bg-base)' }}>
      {/* Header */}
      <header className="sticky top-0 z-40" style={{ borderBottom: '1px solid var(--border-subtle)', background: 'rgba(5,7,9,0.88)', backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)' }}>
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-2.5 md:py-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              {/* Logo mark */}
              <div className="w-8 h-8 md:w-9 md:h-9 rounded-lg flex items-center justify-center flex-shrink-0" style={{ background: 'linear-gradient(135deg, #FF6B00 0%, #cc4e00 100%)', boxShadow: '0 2px 12px rgba(255,107,0,0.3)' }}>
                <svg viewBox="0 0 48 48" fill="none" className="w-4.5 h-4.5 md:w-5 md:h-5">
                  <line x1="7" y1="13" x2="24" y2="24" stroke="white" strokeWidth="3" strokeLinecap="round"/>
                  <line x1="7" y1="35" x2="24" y2="24" stroke="white" strokeWidth="3" strokeLinecap="round"/>
                  <line x1="24" y1="24" x2="41" y2="24" stroke="white" strokeWidth="3" strokeLinecap="round"/>
                  <circle cx="24" cy="24" r="2.5" fill="white"/>
                </svg>
              </div>
              <div>
                <h1 className="text-sm md:text-[15px] font-semibold tracking-tight" style={{ color: 'var(--text-primary)', letterSpacing: '-0.01em' }}>Confluence</h1>
                <p className="hidden sm:block text-[10px] font-medium" style={{ color: 'var(--text-tertiary)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>Trading Terminal</p>
              </div>
            </div>

            <div className="flex items-center gap-2 md:gap-3 min-w-0">
              {/* Desktop Tab Navigation — underline style. min-w-0 + overflow-x-auto
                  let the row shrink and scroll at narrow desktop widths instead of
                  widening the page (seven owner tabs no longer fit at ~1024px). */}
              {tabs.length > 0 && (
                <nav className="hidden md:flex items-end gap-0 h-full min-w-0 overflow-x-auto" style={{ borderBottom: '1px solid var(--border-subtle)', marginBottom: '-1px', scrollbarWidth: 'none' }}>
                  {tabs.map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      className={`flex items-center gap-2 px-3 xl:px-4 py-2.5 transition-all duration-200 text-sm font-medium border-b-2 whitespace-nowrap flex-shrink-0 ${
                        activeTab === tab.id
                          ? 'border-[#FF6B00] text-[#FF8C38]'
                          : 'border-transparent hover:border-white/20'
                      }`}
                      style={{ color: activeTab === tab.id ? 'var(--accent-light)' : 'var(--text-secondary)', marginBottom: '-1px' }}
                    >
                      <tab.icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  ))}
                </nav>
              )}

              {/* Desktop Widgets */}
              <div className="hidden md:flex items-center gap-2">
                <LiveClock />
                <div className="flex items-center gap-1" style={{ borderLeft: '1px solid var(--border-subtle)', paddingLeft: '10px' }}>
                  <Link href="/profile" title="Profile & Settings" className="transition-all duration-200">
                    <UserAvatar name={session?.user?.name} size={28} />
                  </Link>
                  <button
                    onClick={() => signOut({ callbackUrl: '/login' })}
                    title="Sign out"
                    className="p-1.5 rounded-lg transition-all duration-200"
                    style={{ color: 'var(--text-tertiary)' }}
                    onMouseEnter={e => (e.currentTarget.style.color = 'var(--text-primary)', e.currentTarget.style.background = 'var(--border-subtle)')}
                    onMouseLeave={e => (e.currentTarget.style.color = 'var(--text-tertiary)', e.currentTarget.style.background = 'transparent')}
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Mobile Menu Button */}
              {tabs.length > 0 && <button
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                className="md:hidden p-2 rounded-lg transition-colors"
                style={{ color: 'var(--text-secondary)' }}
              >
                {mobileMenuOpen ? (
                  <X className="w-5 h-5" />
                ) : (
                  <Menu className="w-5 h-5" />
                )}
              </button>}
            </div>
          </div>

          {/* Mobile Menu */}
          {mobileMenuOpen && (
            <div className="md:hidden mt-2 pt-2" style={{ borderTop: '1px solid var(--border-subtle)' }}>
              <div className="flex flex-col gap-0.5 pb-2">
                {tabs.map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setMobileMenuOpen(false);
                    }}
                    className="flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all duration-200 text-left"
                    style={{
                      background: activeTab === tab.id ? 'var(--accent-dim)' : 'transparent',
                      color: activeTab === tab.id ? 'var(--accent-light)' : 'var(--text-secondary)',
                    }}
                  >
                    <tab.icon className="w-4 h-4" />
                    <span className="text-sm font-medium">{tab.label}</span>
                  </button>
                ))}
              </div>
              <div className="pt-2 flex items-center justify-between" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                <LiveClock />
                <div className="flex items-center gap-1">
                  <Link href="/profile" onClick={() => setMobileMenuOpen(false)}>
                    <UserAvatar name={session?.user?.name} size={28} />
                  </Link>
                  <button
                    onClick={() => signOut({ callbackUrl: '/login' })}
                    title="Sign out"
                    className="p-1.5 rounded-lg transition-all duration-200"
                    style={{ color: 'var(--text-tertiary)' }}
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-5 md:py-7">
        <VerifyEmailBanner />
        {activeTab === 'dashboard' ? (
          /* Dashboard Grid */
          <div className="space-y-5 animate-fade-up">
            <MotivationalBanner compact variant="orange" />
            <EveningCheckinReminder />
            <FitnessCard />
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 md:gap-6">
              <div>
                <HabitCard />
              </div>
              <div className="flex flex-col gap-5">
                <DailyJournalCard />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                  <CountdownCard />
                  <DaysSinceCard />
                </div>
                {/* Stretches so the column's bottom edge lines up with HabitCard */}
                <div className="xl:flex-1 xl:min-h-0">
                  <ScoreboardCard />
                </div>
              </div>
            </div>
          </div>
        ) : activeTab === 'finances' ? (
          /* Finances View */
          <div className="max-w-[1600px] mx-auto">
            <FinancesView />
          </div>
        ) : activeTab === 'content' ? (
          /* Owner-only creator hub (wireframe scaffolding) */
          <div className="max-w-[1600px] mx-auto">
            <ContentView />
          </div>
        ) : activeTab === 'portfolio' ? (
          /* Long-term Portfolio View */
          <div className="max-w-[1600px] mx-auto">
            <PortfolioView />
          </div>
        ) : activeTab === 'trading' ? (
          /* Trading View */
          <div className="max-w-[1600px] mx-auto">
            <TradingView />
          </div>
        ) : activeTab === 'goals' ? (
          /* Goals View */
          <div className="max-w-[1600px] mx-auto">
            <Suspense fallback={<div className="p-8 text-center" style={{ color: 'var(--text-tertiary)' }}>Loading goals...</div>}>
              <GoalsCard />
            </Suspense>
          </div>
        ) : activeTab === 'analytics' ? (
          /* Owner-only analytics: ConfluenceTrading vs MJSWrites, one site at a time */
          <div className="max-w-[1600px] mx-auto">
            <AnalyticsView />
          </div>
        ) : null}
      </main>

      {/* Footer */}
      <footer className="mt-10 md:mt-14" style={{ borderTop: '1px solid var(--border-subtle)' }}>
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-3">
          <div className="flex flex-col md:flex-row items-center justify-between gap-2">
            <p className="text-center md:text-left text-[11px]" style={{ color: 'var(--text-tertiary)' }}>
              Confluence Trading © {new Date().getFullYear()}
            </p>
            <div className="flex items-center gap-4">
              <a
                href="https://github.com/mschiumo/juno-mission-control"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] transition-colors"
                style={{ color: 'var(--text-tertiary)' }}
                onMouseEnter={e => (e.currentTarget.style.color = 'var(--accent)')}
                onMouseLeave={e => (e.currentTarget.style.color = 'var(--text-tertiary)')}
              >
                GitHub
              </a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

// Session-aware router — landing for guests, dashboard for auth'd users
function HomeRouter() {
  const { status } = useSession();

  if (status === 'loading') {
    return (
      <div className="min-h-screen bg-[#09090b] flex items-center justify-center">
        <div className="text-[#71717a]">Loading…</div>
      </div>
    );
  }

  if (status === 'unauthenticated') {
    return <LandingPage />;
  }

  return <DashboardContent />;
}

// Main component with Suspense boundary (required for useSearchParams inside DashboardContent)
export default function Home() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#09090b] flex items-center justify-center"><div className="text-[#71717a]">Loading…</div></div>}>
      <HomeRouter />
    </Suspense>
  );
}
