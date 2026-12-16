'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
    ShoppingBag,
    BadgeCent,
    Clock,
    CheckCircle2,
    ArrowRight,
    BarChart3,
    Truck,
    QrCode,
    MessageSquareText,
    Calculator,
    Shield,
    ShoppingCart,
    Bell,
    RefreshCw,
    AlertTriangle,
    Loader2,
} from 'lucide-react';
import { getOmsDashboardOverview } from '@/lib/db/omsQueries';
import type { OmsDashboardOverview } from '@/lib/dashboard/omsOverview';

const STATUS_BADGE_MAP: Record<string, { label: string; color: string; bg: string }> = {
    pending: { label: 'Pending', color: 'var(--color-warning-text)', bg: 'var(--color-warning-bg)' },
    confirmed: { label: 'Confirmed', color: 'var(--color-info-text)', bg: 'var(--color-info-bg)' },
    processing: { label: 'Processing', color: 'var(--color-cyan-text)', bg: 'var(--color-cyan-bg)' },
    shipped: { label: 'Shipped', color: 'var(--color-purple-text)', bg: 'var(--color-purple-bg)' },
    in_transit: { label: 'In Transit', color: 'var(--color-purple-text)', bg: 'var(--color-purple-bg)' },
    delivered: { label: 'Delivered', color: 'var(--color-success-text)', bg: 'var(--color-success-bg)' },
    returned: { label: 'Returned', color: 'var(--color-danger-text)', bg: 'var(--color-danger-bg)' },
    paid_return: { label: 'Paid Return', color: 'var(--color-warning-text)', bg: 'var(--color-warning-bg)' },
    return_received: { label: 'Return Received', color: 'var(--color-danger-text)', bg: 'var(--color-danger-bg)' },
    cancelled: { label: 'Cancelled', color: 'var(--color-danger-text)', bg: 'var(--color-danger-bg)' },
    on_hold: { label: 'On Hold', color: 'var(--color-warning-text)', bg: 'var(--color-warning-bg)' },
};

function formatBdt(amount: number): string {
    return `৳${Math.round(amount).toLocaleString()}`;
}

export default function OmsDashboard() {
    const [overview, setOverview] = useState<OmsDashboardOverview | null>(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);

    const loadOverview = async (isManual = false) => {
        if (isManual) setRefreshing(true);
        else setLoading(true);
        try {
            const data = await getOmsDashboardOverview();
            setOverview(data);
        } catch (err) {
            console.error('Error loading OMS dashboard overview:', err);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    };

    useEffect(() => {
        const timer = window.setTimeout(() => {
            void loadOverview(false);
        }, 0);
        return () => window.clearTimeout(timer);
    }, []);

    if (loading && !overview) {
        return (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
                <Loader2 size={32} style={{ color: 'var(--color-accent)', animation: 'spin 1s linear infinite' }} />
                <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
            </div>
        );
    }

    if (!overview) {
        return (
            <div style={{ padding: 32, textAlign: 'center', color: 'var(--color-text-muted)' }}>
                Unable to load OMS summary right now.{' '}
                <button
                    onClick={() => void loadOverview(true)}
                    style={{ color: 'var(--color-text-accent)', background: 'none', border: 'none', cursor: 'pointer', fontWeight: 700 }}
                >
                    Retry
                </button>
            </div>
        );
    }

    const {
        kpis,
        orders,
        salesReports,
        couriers,
        parcelScan,
        socialOrders,
        costCalculator,
        orderGuard,
        incompleteCarts,
        notifications,
        recentOrders,
        alerts,
    } = overview;

    const kpiCards = [
        {
            label: 'Actual Delivered Sales',
            value: formatBdt(kpis.actualDeliveredSales),
            sub: `${kpis.deliveredOrders} delivered · Today: ${formatBdt(kpis.todayDeliveredSales)}`,
            href: '/admin/analytics',
            icon: BadgeCent,
            color: 'var(--color-success-text)',
            bg: 'var(--color-success-bg)',
        },
        {
            label: 'Active Pipeline Value',
            value: formatBdt(kpis.pipelineValue),
            sub: `${orders.pending} pending · ${orders.confirmed} confirmed · ${orders.shipped} shipped`,
            href: '/admin/orders',
            icon: Clock,
            color: 'var(--color-warning-text)',
            bg: 'var(--color-warning-bg)',
        },
        {
            label: 'Total Orders Placed',
            value: kpis.totalOrders.toLocaleString(),
            sub: `${orders.unassigned} unassigned · ${kpis.returnedOrders} returned`,
            href: '/admin/orders',
            icon: ShoppingBag,
            color: 'var(--color-text-accent)',
            bg: 'var(--color-accent-glow)',
        },
        {
            label: 'Delivery Success Rate',
            value: kpis.deliveryRate !== null ? `${kpis.deliveryRate.toFixed(1)}%` : '—',
            sub: `${kpis.deliveredOrders} delivered vs ${kpis.returnedOrders} returned`,
            href: '/admin/couriers',
            icon: CheckCircle2,
            color: 'var(--color-info-text)',
            bg: 'var(--color-info-bg)',
        },
    ];

    const sectionCards = [
        {
            title: 'Orders',
            href: '/admin/orders',
            icon: ShoppingBag,
            iconColor: 'var(--color-text-accent)',
            iconBg: 'var(--color-accent-glow)',
            headline: `${orders.total} Orders`,
            rows: [
                { label: 'Pending / Confirmed', value: `${orders.pending} / ${orders.confirmed}` },
                { label: 'Processing / Shipped', value: `${orders.processing} / ${orders.shipped}` },
                { label: 'Delivered / Cancelled', value: `${orders.delivered} / ${orders.cancelled}` },
                { label: 'Unassigned / Overdue', value: `${orders.unassigned} / ${orders.overdueFollowUps}` },
            ],
        },
        {
            title: 'Sales Reports',
            href: '/admin/analytics',
            icon: BarChart3,
            iconColor: 'var(--color-success-text)',
            iconBg: 'var(--color-success-bg)',
            headline: formatBdt(salesReports.deliveredSales),
            rows: [
                { label: 'Delivered Orders', value: `${salesReports.deliveredOrders} (${salesReports.unitsSold} units)` },
                { label: 'Today Delivered', value: `${formatBdt(salesReports.todayDeliveredSales)} (${salesReports.todayDeliveredOrders})` },
                {
                    label: 'Top Product',
                    value: salesReports.topProductName
                        ? `${salesReports.topProductName} (${formatBdt(salesReports.topProductRevenue)})`
                        : '—',
                },
                {
                    label: 'Top District',
                    value: salesReports.topDistrictName
                        ? `${salesReports.topDistrictName} (${formatBdt(salesReports.topDistrictRevenue)})`
                        : '—',
                },
            ],
        },
        {
            title: 'Courier Shipments',
            href: '/admin/couriers',
            icon: Truck,
            iconColor: 'var(--color-purple-text)',
            iconBg: 'var(--color-purple-bg)',
            headline: `${couriers.totalBooked} Booked`,
            rows: [
                { label: 'In Transit', value: `${couriers.inTransit}` },
                { label: 'Pathao / Steadfast', value: `${couriers.pathaoCount} / ${couriers.steadfastCount}` },
                { label: 'Paid / Unpaid Returns', value: `${couriers.paidReturnsCount} / ${couriers.unpaidReturnsCount}` },
                { label: 'Needs Review', value: `${couriers.needsReviewCount}` },
            ],
        },
        {
            title: 'Parcel Scan & QR',
            href: '/admin/orders/scan',
            icon: QrCode,
            iconColor: 'var(--color-cyan-text)',
            iconBg: 'var(--color-cyan-bg)',
            headline: `${parcelScan.processingLeftToScan} To Scan`,
            rows: [
                { label: 'Processing Queue', value: `${parcelScan.processingLeftToScan} orders` },
                { label: 'Scanned Handover Today', value: `${parcelScan.scannedToday} orders` },
                { label: 'Status Scope', value: 'Dhaka Today (Live)' },
            ],
        },
        {
            title: 'Social AI Orders',
            href: '/admin/social-orders',
            icon: MessageSquareText,
            iconColor: 'var(--color-pink-text)',
            iconBg: 'var(--color-pink-bg)',
            headline: `${socialOrders.totalConversations} Threads`,
            rows: [
                { label: 'Ready for Review', value: `${socialOrders.readyForReview}` },
                { label: 'Collecting / Created', value: `${socialOrders.collecting} / ${socialOrders.ordersCreated}` },
                {
                    label: 'WA / FB / IG',
                    value: `${socialOrders.whatsappCount} / ${socialOrders.messengerCount} / ${socialOrders.instagramCount}`,
                },
            ],
        },
        {
            title: 'Cost Calculator',
            href: '/admin/cost-calculator',
            icon: Calculator,
            iconColor: 'var(--color-text-accent)',
            iconBg: 'var(--color-accent-glow)',
            headline: `${costCalculator.costedVariants}/${costCalculator.totalVariants} Costed`,
            rows: [
                { label: 'Active Products', value: `${costCalculator.totalProducts} (${costCalculator.totalVariants} variants)` },
                { label: 'Missing Cost Variants', value: `${costCalculator.missingCostVariants}` },
                { label: 'Dispatch Points', value: `${costCalculator.dispatchPointsCount}` },
                { label: 'Default VAT / Tax', value: `${costCalculator.defaultVatPercent}% / ${costCalculator.defaultTaxPercent}%` },
            ],
        },
        {
            title: 'Order Guard',
            href: '/admin/guard',
            icon: Shield,
            iconColor: 'var(--color-danger-text)',
            iconBg: 'var(--color-danger-bg)',
            headline: `${orderGuard.activeBlockedCount} Blocked`,
            rows: [
                { label: 'Blocked Hits', value: `${orderGuard.totalBlockHits}` },
                { label: 'High-Risk Profiles', value: `${orderGuard.highRiskCustomers}` },
                { label: 'Medium-Risk Profiles', value: `${orderGuard.mediumRiskCustomers}` },
                { label: 'On-Hold Orders', value: `${orderGuard.onHoldOrders}` },
            ],
        },
        {
            title: 'Incomplete Carts',
            href: '/admin/incomplete',
            icon: ShoppingCart,
            iconColor: 'var(--color-warning-text)',
            iconBg: 'var(--color-warning-bg)',
            headline: `${incompleteCarts.abandonedCartsCount} Carts`,
            rows: [
                { label: 'Items Waiting', value: `${incompleteCarts.totalItemsInCarts}` },
                { label: 'Potential Value', value: formatBdt(incompleteCarts.potentialRevenue) },
                { label: 'Action', value: 'Follow-up recovery' },
            ],
        },
        {
            title: 'Notifications',
            href: '/admin/settings/notifications',
            icon: Bell,
            iconColor: 'var(--color-info-text)',
            iconBg: 'var(--color-info-bg)',
            headline: `${notifications.activeTemplates}/${notifications.totalTemplates} Active`,
            rows: [
                { label: 'Templates Disabled', value: `${notifications.disabledTemplates}` },
                { label: 'Sent Logs', value: `${notifications.sentCount}` },
                { label: 'Failed / Queued', value: `${notifications.failedCount} / ${notifications.queuedCount}` },
            ],
        },
    ];

    return (
        <div style={{ paddingBottom: 48 }}>
            {/* Header */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 24,
                flexWrap: 'wrap',
                gap: 12,
            }}>
                <div>
                    <h1 style={{
                        fontSize: 28,
                        fontWeight: 800,
                        fontFamily: "'Outfit', sans-serif",
                        marginBottom: 4,
                        color: 'var(--color-text-primary)',
                    }}>
                        OMS Dashboard
                    </h1>
                    <p style={{ color: 'var(--color-text-muted)', fontSize: 14 }}>
                        Live operational summary across all OMS sections · Updated{' '}
                        {new Date(overview.generatedAt).toLocaleTimeString('en-US', {
                            hour: '2-digit',
                            minute: '2-digit',
                            timeZone: 'Asia/Dhaka',
                        })}
                    </p>
                </div>
                <button
                    type="button"
                    onClick={() => void loadOverview(true)}
                    disabled={refreshing}
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '9px 15px',
                        borderRadius: 'var(--radius-md)',
                        border: 'none',
                        background: 'var(--gradient-accent)',
                        color: '#0a0a0b',
                        fontSize: 12.5,
                        fontWeight: 700,
                        cursor: refreshing ? 'wait' : 'pointer',
                    }}
                >
                    <RefreshCw size={14} style={refreshing ? { animation: 'spin 1s linear infinite' } : undefined} />
                    {refreshing ? 'Refreshing…' : 'Refresh Summary'}
                </button>
            </div>

            {/* Top Executive KPI Cards */}
            <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
                gap: 18,
                marginBottom: 22,
            }}>
                {kpiCards.map((stat) => {
                    const Icon = stat.icon;
                    return (
                        <Link
                            key={stat.label}
                            href={stat.href}
                            style={{
                                background: 'var(--color-bg-secondary)',
                                border: '1px solid var(--color-border)',
                                borderRadius: 'var(--radius-lg)',
                                padding: 20,
                                display: 'flex',
                                alignItems: 'center',
                                gap: 14,
                                textDecoration: 'none',
                            }}
                        >
                            <div style={{
                                width: 46,
                                height: 46,
                                borderRadius: 'var(--radius-md)',
                                background: stat.bg,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                            }}>
                                <Icon size={21} style={{ color: stat.color }} />
                            </div>
                            <div style={{ minWidth: 0 }}>
                                <div style={{
                                    fontSize: 25,
                                    fontWeight: 800,
                                    fontFamily: "'Outfit', sans-serif",
                                    lineHeight: 1.1,
                                    color: 'var(--color-text-primary)',
                                }}>
                                    {stat.value}
                                </div>
                                <div style={{
                                    fontSize: 12.5,
                                    color: 'var(--color-text-secondary)',
                                    marginTop: 4,
                                    fontWeight: 600,
                                }}>
                                    {stat.label}
                                </div>
                                <div style={{
                                    fontSize: 11,
                                    color: 'var(--color-text-muted)',
                                    marginTop: 2,
                                }}>
                                    {stat.sub}
                                </div>
                            </div>
                        </Link>
                    );
                })}
            </div>

            {/* Actionable Attention Strip */}
            {alerts.length > 0 && (
                <div style={{
                    background: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 'var(--radius-lg)',
                    padding: '14px 18px',
                    marginBottom: 26,
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 10,
                }}>
                    <span style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        fontSize: 12,
                        fontWeight: 700,
                        color: 'var(--color-text-secondary)',
                        marginRight: 4,
                    }}>
                        <AlertTriangle size={14} style={{ color: 'var(--color-warning-text)' }} />
                        Needs Attention:
                    </span>
                    {alerts.map((alert) => {
                        const color =
                            alert.severity === 'danger'
                                ? 'var(--color-danger-text)'
                                : alert.severity === 'warning'
                                    ? 'var(--color-warning-text)'
                                    : 'var(--color-info-text)';
                        const bg =
                            alert.severity === 'danger'
                                ? 'var(--color-danger-bg)'
                                : alert.severity === 'warning'
                                    ? 'var(--color-warning-bg)'
                                    : 'var(--color-info-bg)';
                        return (
                            <Link
                                key={alert.id}
                                href={alert.href}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 6,
                                    padding: '5px 11px',
                                    borderRadius: 999,
                                    background: bg,
                                    color,
                                    fontSize: 12,
                                    fontWeight: 700,
                                    textDecoration: 'none',
                                    border: '1px solid var(--color-border)',
                                }}
                            >
                                {alert.label}
                                <ArrowRight size={12} />
                            </Link>
                        );
                    })}
                </div>
            )}

            {/* All OMS Sections Grid */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 14,
            }}>
                <h2 style={{
                    fontSize: 18,
                    fontWeight: 700,
                    fontFamily: "'Outfit', sans-serif",
                    color: 'var(--color-text-primary)',
                    margin: 0,
                }}>
                    All OMS Sections Summary
                </h2>
                <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                    9 live modules
                </span>
            </div>

            <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))',
                gap: 18,
                marginBottom: 32,
            }}>
                {sectionCards.map((card) => {
                    const Icon = card.icon;
                    return (
                        <Link
                            key={card.title}
                            href={card.href}
                            style={{
                                background: 'var(--color-bg-secondary)',
                                border: '1px solid var(--color-border)',
                                borderRadius: 'var(--radius-lg)',
                                padding: 20,
                                textDecoration: 'none',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 14,
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                                    <div style={{
                                        width: 36,
                                        height: 36,
                                        borderRadius: 'var(--radius-md)',
                                        background: card.iconBg,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        flexShrink: 0,
                                    }}>
                                        <Icon size={18} style={{ color: card.iconColor }} />
                                    </div>
                                    <div>
                                        <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                            {card.title}
                                        </div>
                                        <div style={{ fontSize: 17, fontWeight: 800, color: 'var(--color-text-accent)', fontFamily: "'Outfit', sans-serif" }}>
                                            {card.headline}
                                        </div>
                                    </div>
                                </div>
                                <span style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    fontSize: 11.5,
                                    fontWeight: 700,
                                    color: 'var(--color-text-muted)',
                                    flexShrink: 0,
                                }}>
                                    Open <ArrowRight size={13} />
                                </span>
                            </div>

                            <div style={{
                                borderTop: '1px solid var(--color-border)',
                                paddingTop: 12,
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 7,
                            }}>
                                {card.rows.map((row) => (
                                    <div
                                        key={row.label}
                                        style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            gap: 10,
                                            fontSize: 12.5,
                                        }}
                                    >
                                        <span style={{ color: 'var(--color-text-muted)' }}>{row.label}</span>
                                        <span
                                            style={{
                                                color: 'var(--color-text-primary)',
                                                fontWeight: 600,
                                                textAlign: 'right',
                                                overflow: 'hidden',
                                                textOverflow: 'ellipsis',
                                                whiteSpace: 'nowrap',
                                                maxWidth: '60%',
                                            }}
                                        >
                                            {row.value}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </Link>
                    );
                })}
            </div>

            {/* Recent Orders */}
            <div style={{
                background: 'var(--color-bg-secondary)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-lg)',
                padding: 22,
            }}>
                <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 16,
                    flexWrap: 'wrap',
                    gap: 10,
                }}>
                    <h2 style={{
                        fontSize: 16,
                        fontWeight: 700,
                        fontFamily: "'Outfit', sans-serif",
                        color: 'var(--color-text-primary)',
                        margin: 0,
                    }}>
                        Recent Orders
                    </h2>
                    <Link
                        href="/admin/orders"
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            fontSize: 12.5,
                            fontWeight: 700,
                            color: 'var(--color-text-accent)',
                            textDecoration: 'none',
                        }}
                    >
                        View All Orders <ArrowRight size={13} />
                    </Link>
                </div>

                {recentOrders.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '24px 0', color: 'var(--color-text-muted)', fontSize: 13 }}>
                        No orders placed yet.
                    </div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {recentOrders.map((ord) => {
                            const badge = STATUS_BADGE_MAP[ord.status.toLowerCase()] || {
                                label: ord.status,
                                color: 'var(--color-text-secondary)',
                                bg: 'var(--color-bg-tertiary)',
                            };
                            return (
                                <Link
                                    key={ord.id}
                                    href={`/admin/orders/${ord.id}`}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: 12,
                                        padding: '12px 14px',
                                        borderRadius: 'var(--radius-md)',
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        textDecoration: 'none',
                                        flexWrap: 'wrap',
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                                        <span style={{ fontWeight: 800, fontSize: 13, color: 'var(--color-text-primary)' }}>
                                            #{ord.orderNumber}
                                        </span>
                                        <span style={{ fontSize: 13, color: 'var(--color-text-secondary)', fontWeight: 600 }}>
                                            {ord.customerName}
                                        </span>
                                        <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                                            {ord.city}
                                        </span>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                                        <span style={{
                                            fontSize: 11,
                                            fontWeight: 700,
                                            padding: '3px 9px',
                                            borderRadius: 999,
                                            background: badge.bg,
                                            color: badge.color,
                                        }}>
                                            {badge.label}
                                        </span>
                                        <span style={{ fontSize: 13.5, fontWeight: 800, color: 'var(--color-text-primary)' }}>
                                            {formatBdt(ord.total)}
                                        </span>
                                        <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>
                                            {new Date(ord.createdAt).toLocaleDateString('en-US', {
                                                month: 'short',
                                                day: 'numeric',
                                                timeZone: 'Asia/Dhaka',
                                            })}
                                        </span>
                                    </div>
                                </Link>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
