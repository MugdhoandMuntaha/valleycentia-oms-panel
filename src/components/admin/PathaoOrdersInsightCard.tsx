'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Calendar, Check, Loader2, RefreshCw } from 'lucide-react';
import type {
    PathaoInsightBucketStat,
    PathaoInsightRange,
    PathaoOrdersInsightData,
} from '@/lib/couriers/pathaoInsights';

interface PathaoOrdersInsightCardProps {
    onSyncedUpdates?: () => void;
}

const RANGE_OPTIONS: Array<{ value: PathaoInsightRange; label: string }> = [
    { value: 'today', label: 'Today' },
    { value: '7d', label: 'Last 7 days' },
    { value: '30d', label: 'Last 30 days' },
    { value: '90d', label: 'Last 90 days' },
    { value: 'all', label: 'All time' },
];

function formatUpdateClock(iso: string | null | undefined): string {
    if (!iso) return '--:--';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '--:--';
    return d.toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
    });
}

function OrdersDonut({
    totalOrders,
    totalAmount,
    buckets,
}: {
    totalOrders: number;
    totalAmount: number;
    buckets: PathaoInsightBucketStat[];
}) {
    const size = 168;
    const stroke = 20;
    const radius = (size - stroke) / 2;
    const circumference = 2 * Math.PI * radius;

    let offset = 0;
    const activeSegments =
        totalOrders > 0
            ? buckets
                  .filter(b => b.count > 0)
                  .map(b => {
                      const dash = (b.count / totalOrders) * circumference;
                      const seg = {
                          key: b.key,
                          color: b.color,
                          dash,
                          offset,
                      };
                      offset += dash;
                      return seg;
                  })
            : [];

    return (
        <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-label="Pathao Orders Breakdown Chart">
                <circle
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="none"
                    stroke="var(--color-border)"
                    strokeWidth={stroke}
                />
                {activeSegments.map(seg => (
                    <circle
                        key={seg.key}
                        cx={size / 2}
                        cy={size / 2}
                        r={radius}
                        fill="none"
                        stroke={seg.color}
                        strokeWidth={stroke}
                        strokeDasharray={`${seg.dash} ${circumference - seg.dash}`}
                        strokeDashoffset={-seg.offset}
                        transform={`rotate(-90 ${size / 2} ${size / 2})`}
                        style={{ transition: 'stroke-dasharray 0.35s ease' }}
                    />
                ))}
            </svg>
            <div
                style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textAlign: 'center',
                    pointerEvents: 'none',
                    padding: 16,
                }}
            >
                <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--color-text-secondary)' }}>
                    Total Orders
                </span>
                <span style={{ fontSize: 28, fontWeight: 800, lineHeight: 1.15, color: 'var(--color-text-primary)', marginTop: 2 }}>
                    {totalOrders.toLocaleString()}
                </span>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginTop: 2 }}>
                    ৳ {totalAmount.toLocaleString()}
                </span>
            </div>
        </div>
    );
}

export function PathaoOrdersInsightCard({ onSyncedUpdates }: PathaoOrdersInsightCardProps) {
    const [range, setRange] = useState<PathaoInsightRange>('30d');
    const [viewMode, setViewMode] = useState<'insight' | 'summary'>('insight');
    const [insight, setInsight] = useState<PathaoOrdersInsightData | null>(null);
    const [loading, setLoading] = useState(true);
    const [syncing, setSyncing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const onSyncedRef = useRef(onSyncedUpdates);
    onSyncedRef.current = onSyncedUpdates;

    const loadInsight = useCallback(async (selectedRange: PathaoInsightRange, isManual = false) => {
        if (isManual) setSyncing(true);
        try {
            const res = await fetch(
                `/api/admin/couriers/pathao-insights?range=${encodeURIComponent(selectedRange)}&sync=1`,
                { cache: 'no-store' }
            );
            const json = (await res.json().catch(() => ({}))) as {
                ok?: boolean;
                insight?: PathaoOrdersInsightData;
                error?: string;
            };

            if (!res.ok || !json.ok || !json.insight) {
                setError(json.error || `Failed to load Pathao insights (HTTP ${res.status})`);
                return;
            }

            setInsight(json.insight);
            setError(null);
            if (json.insight.summary.updatedOrdersCount > 0) {
                onSyncedRef.current?.();
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to reach Pathao insight API');
        } finally {
            setLoading(false);
            setSyncing(false);
        }
    }, []);

    useEffect(() => {
        setLoading(true);
        void loadInsight(range, false);
    }, [range, loadInsight]);

    useEffect(() => {
        const timer = setInterval(() => {
            if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
            void loadInsight(range, false);
        }, 30_000);
        return () => clearInterval(timer);
    }, [range, loadInsight]);

    const buckets = insight?.buckets || [];
    const totalOrders = insight?.totalOrders ?? 0;
    const totalAmount = insight?.totalAmount ?? 0;
    const summary = insight?.summary;

    return (
        <section
            aria-label="Pathao Orders Live Insight"
            style={{
                background: 'var(--color-bg-card)',
                border: '1px solid var(--color-border)',
                borderRadius: 12,
                marginBottom: 20,
                overflow: 'hidden',
            }}
        >
            {/* Card Header */}
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 12,
                    padding: '16px 20px',
                    borderBottom: '1px solid var(--color-border)',
                }}
            >
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>
                            Orders
                        </h2>
                        <span
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                                fontSize: 11,
                                fontWeight: 700,
                                padding: '2px 8px',
                                borderRadius: 999,
                                background: summary?.pathaoConnected ? 'var(--color-success-bg)' : 'var(--color-bg-tertiary)',
                                color: summary?.pathaoConnected ? 'var(--color-success-text)' : 'var(--color-text-secondary)',
                                border: '1px solid var(--color-border)',
                            }}
                        >
                            <span
                                style={{
                                    width: 6,
                                    height: 6,
                                    borderRadius: '50%',
                                    background: summary?.pathaoConnected ? '#10b981' : 'var(--color-text-muted)',
                                }}
                            />
                            Pathao {summary?.environment ? `(${summary.environment})` : 'Live'}
                        </span>
                    </div>
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            marginTop: 3,
                            fontSize: 12,
                            color: 'var(--color-text-muted)',
                        }}
                    >
                        <span>
                            Last update: {formatUpdateClock(insight?.lastUpdatedAt)}, syncs live every 30s.
                        </span>
                        <button
                            type="button"
                            onClick={() => void loadInsight(range, true)}
                            disabled={syncing}
                            title="Sync live with Pathao Courier API now"
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                padding: '2px 8px',
                                borderRadius: 6,
                                border: '1px solid var(--color-border)',
                                background: 'var(--color-bg-tertiary)',
                                color: 'var(--color-text-secondary)',
                                fontSize: 11,
                                fontWeight: 600,
                                cursor: syncing ? 'not-allowed' : 'pointer',
                            }}
                        >
                            {syncing ? (
                                <Loader2 size={11} style={{ animation: 'spin 1s linear infinite' }} />
                            ) : (
                                <RefreshCw size={11} />
                            )}
                            {syncing ? 'Syncing...' : 'Sync Now'}
                        </button>
                    </div>
                </div>

                {/* Controls Right: Order created date filter + Order Insight / Summary segmented tabs */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', fontWeight: 500 }}>
                            Order created:
                        </span>
                        <div
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                                padding: '5px 10px',
                                borderRadius: 8,
                                border: '1px solid var(--color-border)',
                                background: 'var(--color-bg-tertiary)',
                            }}
                        >
                            <Calendar size={14} style={{ color: '#e11d48', flexShrink: 0 }} />
                            <select
                                aria-label="Pathao Order created date range"
                                value={range}
                                onChange={e => setRange(e.target.value as PathaoInsightRange)}
                                style={{
                                    border: 'none',
                                    background: 'var(--color-bg-tertiary)',
                                    color: 'var(--color-text-primary)',
                                    fontSize: 12,
                                    fontWeight: 600,
                                    outline: 'none',
                                    cursor: 'pointer',
                                }}
                            >
                                {RANGE_OPTIONS.map(opt => (
                                    <option
                                        key={opt.value}
                                        value={opt.value}
                                        style={{
                                            background: 'var(--color-bg-secondary)',
                                            color: 'var(--color-text-primary)',
                                        }}
                                    >
                                        {opt.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div style={{ width: 1, height: 22, background: 'var(--color-border)' }} />

                    <div
                        role="tablist"
                        aria-label="Orders Insight view toggle"
                        style={{
                            display: 'inline-flex',
                            padding: 3,
                            borderRadius: 8,
                            background: 'var(--color-bg-tertiary)',
                            border: '1px solid var(--color-border)',
                        }}
                    >
                        <button
                            type="button"
                            role="tab"
                            aria-selected={viewMode === 'insight'}
                            onClick={() => setViewMode('insight')}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                                padding: '5px 12px',
                                borderRadius: 6,
                                border: 'none',
                                background: viewMode === 'insight' ? 'var(--color-bg-card)' : 'transparent',
                                color: viewMode === 'insight' ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
                                fontSize: 12,
                                fontWeight: 700,
                                cursor: 'pointer',
                                boxShadow: viewMode === 'insight' ? '0 1px 3px rgba(0,0,0,0.12)' : 'none',
                            }}
                        >
                            {viewMode === 'insight' && <Check size={13} />}
                            Order Insight
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={viewMode === 'summary'}
                            onClick={() => setViewMode('summary')}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                                padding: '5px 12px',
                                borderRadius: 6,
                                border: 'none',
                                background: viewMode === 'summary' ? 'var(--color-bg-card)' : 'transparent',
                                color: viewMode === 'summary' ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
                                fontSize: 12,
                                fontWeight: 700,
                                cursor: 'pointer',
                                boxShadow: viewMode === 'summary' ? '0 1px 3px rgba(0,0,0,0.12)' : 'none',
                            }}
                        >
                            {viewMode === 'summary' && <Check size={13} />}
                            Summary
                        </button>
                    </div>
                </div>
            </div>

            {/* Body */}
            <div style={{ padding: '20px 24px' }}>
                {error && (
                    <div
                        style={{
                            marginBottom: 14,
                            padding: '8px 12px',
                            borderRadius: 8,
                            background: 'var(--color-warning-bg)',
                            border: '1px solid rgba(245, 158, 11, 0.35)',
                            color: 'var(--color-warning-text)',
                            fontSize: 12,
                        }}
                    >
                        {error}
                    </div>
                )}

                {loading && !insight ? (
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 10,
                            minHeight: 170,
                            color: 'var(--color-text-muted)',
                            fontSize: 13,
                        }}
                    >
                        <Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} />
                        Syncing live Pathao order insights...
                    </div>
                ) : viewMode === 'insight' ? (
                    <div
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 32,
                        }}
                    >
                        <OrdersDonut totalOrders={totalOrders} totalAmount={totalAmount} buckets={buckets} />

                        <div
                            style={{
                                flex: 1,
                                minWidth: 280,
                                maxWidth: 680,
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))',
                                gap: '20px 24px',
                            }}
                        >
                            {buckets.map(b => (
                                <div key={b.key}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 6 }}>
                                        <span
                                            style={{
                                                width: 10,
                                                height: 10,
                                                borderRadius: 3,
                                                background: b.color,
                                                flexShrink: 0,
                                            }}
                                        />
                                        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                                            {b.label}
                                        </span>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <span style={{ fontSize: 22, fontWeight: 800, color: 'var(--color-text-primary)', lineHeight: 1.1 }}>
                                            {b.count.toLocaleString()}
                                        </span>
                                        <span
                                            style={{
                                                fontSize: 11,
                                                fontWeight: 600,
                                                padding: '2px 7px',
                                                borderRadius: 6,
                                                background: 'var(--color-bg-tertiary)',
                                                color: 'var(--color-text-secondary)',
                                                border: '1px solid var(--color-border)',
                                            }}
                                        >
                                            {b.pct}%
                                        </span>
                                    </div>
                                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                        ৳ {b.amount.toLocaleString()}
                                        {b.key === 'partial_return' && (
                                            <span style={{ display: 'block', fontSize: 10, color: '#e11d48', fontWeight: 600, marginTop: 2 }}>
                                                Unreceived • ৳0 paid
                                            </span>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                ) : (
                    <div
                        style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                            gap: 14,
                        }}
                    >
                        {[
                            {
                                label: 'Delivery Success Rate',
                                value: `${summary?.deliveryRatePct ?? 0}%`,
                                sub: `${buckets.find(b => b.key === 'delivered')?.count ?? 0} of ${totalOrders} orders`,
                            },
                            {
                                label: 'Return Rate',
                                value: `${summary?.returnRatePct ?? 0}%`,
                                sub: 'Partial Return = unreceived & unpaid return fee',
                            },
                            {
                                label: 'Delivered Value',
                                value: `৳ ${(summary?.deliveredValue ?? 0).toLocaleString()}`,
                                sub: `Collected COD: ৳ ${(summary?.collectedAmount ?? 0).toLocaleString()}`,
                            },
                            {
                                label: 'Active Deliveries Value',
                                value: `৳ ${(summary?.activeValue ?? 0).toLocaleString()}`,
                                sub: `In-transit Pathao COD pipeline`,
                            },
                            {
                                label: 'Pathao Delivery Fees',
                                value: `৳ ${(summary?.totalDeliveryFee ?? 0).toLocaleString()}`,
                                sub: `Absorbed unpaid returns: ৳ ${(summary?.unpaidReturnFee ?? 0).toLocaleString()}`,
                            },
                            {
                                label: 'Pathao Store / Hub',
                                value: summary?.warehouseName || 'VALLEY CENTIA',
                                sub: summary?.warehouseId ? `Store ID #${summary.warehouseId}` : 'Live Courier API',
                            },
                        ].map(item => (
                            <div
                                key={item.label}
                                style={{
                                    padding: '12px 14px',
                                    borderRadius: 10,
                                    background: 'var(--color-bg-secondary)',
                                    border: '1px solid var(--color-border)',
                                }}
                            >
                                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>
                                    {item.label}
                                </div>
                                <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--color-text-primary)', marginTop: 4 }}>
                                    {item.value}
                                </div>
                                <div style={{ fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 2 }}>
                                    {item.sub}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </section>
    );
}
