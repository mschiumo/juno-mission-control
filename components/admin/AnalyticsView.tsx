'use client';

/**
 * Analytics — the owner-only top-level tab for ConfluenceTrading itself:
 * account metrics (users, tiers, brokerages) followed by the app's usage
 * analytics and merged activity feed.
 *
 * mjswrites.com still reports into the same pipeline under its own key
 * space (see lib/db/usage-analytics.ts), but its numbers are shown on the
 * Content tab, where the blog sits next to the other publishing platforms.
 */

import AccountMetricsView from '@/components/admin/AccountMetricsView';
import UsageAnalyticsView from '@/components/admin/UsageAnalyticsView';

export default function AnalyticsView() {
  return (
    <div className="space-y-10">
      <AccountMetricsView />
      <UsageAnalyticsView site="app" />
    </div>
  );
}
