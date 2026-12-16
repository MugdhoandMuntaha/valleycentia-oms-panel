'use client';

import React, { useEffect, useState } from 'react';
import {
    Calendar, MapPin, PieChart, Loader2, RefreshCw
} from 'lucide-react';
import { getAdminSalesAnalytics, SalesAnalyticsReport } from '@/lib/db/omsQueries';
import {
    buildDailySalesChartSeries,
    buildProductSalesPieSlices,
    DailyChartRange,
    describePieArcPath,
} from '@/lib/costing/profitAnalytics';
import ProfitCostAnalyticsSection from '@/components/admin/ProfitCostAnalyticsSection';

function formatCompactBdtLabel(val: number): string {
    if (val >= 1000) {
        const k = val / 1000;
        return `৳${Number.isInteger(k) ? k : k.toFixed(1)}k`;
    }
    return `৳${Math.round(val).toLocaleString()}`;
}

export default function SalesAnalyticsPage() {
    const [report, setReport] = useState<SalesAnalyticsReport | null>(null);
    const [loading, setLoading] = useState(true);
    const [dailyMetric, setDailyMetric] = useState<'revenue' | 'count'>('revenue');
    const [dailyRange, setDailyRange] = useState<DailyChartRange>('all');
    const [productPieMetric, setProductPieMetric] = useState<'revenue' | 'units'>('revenue');
    const [hoveredSliceId, setHoveredSliceId] = useState<string | null>(null);
    const [hoveredBar, setHoveredBar] = useState<{ type: string; index: number; text: string } | null>(null);

    const loadData = async () => {
        setLoading(true);
        try {
            const data = await getAdminSalesAnalytics();
            setReport(data);
        } catch (err) {
            console.error('Error loading sales reports:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        const timer = window.setTimeout(() => {
            void loadData();
        }, 0);
        return () => window.clearTimeout(timer);
    }, []);

    if (loading || !report) {
        return (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
                <Loader2 size={32} style={{ color: 'var(--color-accent)', animation: 'spin 1s linear infinite' }} />
                <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
            </div>
        );
    }

    const { dailySales, districtSales } = report;
    const productSales = report.productSales || [];

    const fallbackAllDaily = (report.allDailySales && report.allDailySales.length > 0)
        ? report.allDailySales
        : dailySales
            .filter(d => d.revenue > 0 || d.count > 0)
            .map((d, idx) => ({
                isoDate: d.isoDate || `day-${idx}`,
                date: d.date,
                revenue: d.revenue,
                count: d.count,
            }));
    const todayIsoDate = report.todayIsoDate || new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Dhaka',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(new Date());
    const chartDailySales = buildDailySalesChartSeries(fallbackAllDaily, dailyRange, todayIsoDate);

    // Calculate dynamic values for daily histogram scaling
    const maxDailyRevenue = Math.max(...chartDailySales.map(d => d.revenue), 1);
    const maxDailyCount = Math.max(...chartDailySales.map(d => d.count), 1);
    const maxDailyVal = dailyMetric === 'revenue' ? maxDailyRevenue : maxDailyCount;
    const periodRevenue = chartDailySales.reduce((sum, d) => sum + d.revenue, 0);
    const periodOrders = chartDailySales.reduce((sum, d) => sum + d.count, 0);
    const activeDaysCount = chartDailySales.filter(d => d.count > 0).length;
    const rangeLabelMap: Record<DailyChartRange, string> = {
        all: 'All Active Days',
        '15d': 'Last 15 Days',
        '30d': 'Last 30 Days',
        '60d': 'Last 60 Days',
    };
    const labelStep = chartDailySales.length > 15 ? Math.ceil(chartDailySales.length / 10) : 1;

    // Calculate dynamic values for district histogram scaling
    const maxDistrictRevenue = Math.max(...districtSales.map(d => d.revenue), 1);

    // Build per-product delivered pie slices
    const pieSlices = buildProductSalesPieSlices(productSales, productPieMetric, 7);
    const totalProductRevenue = productSales.reduce((sum, p) => sum + p.revenue, 0);
    const totalProductUnits = productSales.reduce((sum, p) => sum + p.units, 0);
    const hoveredSlice = pieSlices.find((s) => s.productId === hoveredSliceId) || null;

    return (
        <div style={{ paddingBottom: 60 }}>
            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 28, flexWrap: 'wrap', gap: 12 }}>
                <div>
                    <h1 style={{ fontSize: 28, fontWeight: 800, fontFamily: "'Outfit', sans-serif", marginBottom: 4 }}>Actual Sales Report</h1>
                    <p style={{ color: 'var(--color-text-muted)', fontSize: 14 }}>Realized sales, daily sales register, and product profitability from delivered orders only</p>
                </div>
                <button onClick={loadData} style={refreshButtonStyle}>
                    <RefreshCw size={14} /> Refresh Reports
                </button>
            </div>

            <ProfitCostAnalyticsSection />

            {/* Grid Layout for Charts */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
                
                {/* 1. Date Daily Histogram Card */}
                <div style={chartCardStyle}>
                    <div style={chartHeaderStyle}>
                        <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <Calendar size={18} style={{ color: 'var(--color-accent)' }} />
                                <h2 style={chartTitleStyle}>Daily Actual Sales ({rangeLabelMap[dailyRange]})</h2>
                            </div>
                            <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '4px 0 0 26px' }}>
                                ৳{periodRevenue.toLocaleString()} across {periodOrders} delivered order{periodOrders === 1 ? '' : 's'} ({activeDaysCount} active day{activeDaysCount === 1 ? '' : 's'})
                            </p>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                            <div style={metricToggleGroupStyle}>
                                {([
                                    { id: 'all', label: 'All' },
                                    { id: '15d', label: '15D' },
                                    { id: '30d', label: '30D' },
                                    { id: '60d', label: '60D' },
                                ] as Array<{ id: DailyChartRange; label: string }>).map((opt) => (
                                    <button
                                        key={opt.id}
                                        onClick={() => setDailyRange(opt.id)}
                                        style={{ ...metricToggleButtonStyle, ...(dailyRange === opt.id ? metricActiveStyle : {}) }}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                            <div style={metricToggleGroupStyle}>
                                <button
                                    onClick={() => setDailyMetric('revenue')}
                                    style={{ ...metricToggleButtonStyle, ...(dailyMetric === 'revenue' ? metricActiveStyle : {}) }}
                                >
                                    Revenue (৳)
                                </button>
                                <button
                                    onClick={() => setDailyMetric('count')}
                                    style={{ ...metricToggleButtonStyle, ...(dailyMetric === 'count' ? metricActiveStyle : {}) }}
                                >
                                    Orders
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* SVG Histogram */}
                    <div style={{ position: 'relative', width: '100%', height: 260, marginTop: 20 }}>
                        {/* Hover Tooltip */}
                        {hoveredBar && hoveredBar.type === 'daily' && (
                            <div style={{
                                position: 'absolute',
                                top: 10,
                                left: '50%',
                                transform: 'translateX(-50%)',
                                background: 'var(--color-bg-secondary)',
                                border: '1px solid var(--color-border-hover)',
                                borderRadius: 8,
                                padding: '6px 12px',
                                fontSize: 12,
                                color: 'var(--color-text-primary)',
                                pointerEvents: 'none',
                                zIndex: 10,
                                boxShadow: 'var(--shadow-md)',
                                whiteSpace: 'nowrap',
                            }}>
                                {hoveredBar.text}
                            </div>
                        )}

                        <svg viewBox="0 0 800 240" style={{ width: '100%', height: '100%' }}>
                            {/* Grid Lines */}
                            {[0, 0.25, 0.5, 0.75, 1].map((ratio, idx) => {
                                const y = 200 - ratio * 160;
                                return (
                                    <g key={idx}>
                                        <line x1="60" y1={y} x2="780" y2={y} stroke="var(--color-chart-grid)" strokeWidth="1" strokeDasharray="4,4" />
                                        <text x="50" y={y + 4} fill="var(--color-text-muted)" fontSize="10" textAnchor="end">
                                            {dailyMetric === 'revenue' ? `৳${Math.round(ratio * maxDailyVal).toLocaleString()}` : Math.round(ratio * maxDailyVal)}
                                        </text>
                                    </g>
                                );
                            })}

                            {/* Histogram Bars */}
                            {chartDailySales.length === 0 ? (
                                <text x="400" y="120" fill="var(--color-text-muted)" fontSize="13" textAnchor="middle">
                                    No delivered orders found in this period
                                </text>
                            ) : chartDailySales.map((item, idx) => {
                                const slotWidth = 720 / chartDailySales.length;
                                const barWidth = Math.max(Math.min(slotWidth * 0.68, 44), 4);
                                const x = 60 + idx * slotWidth + (slotWidth - barWidth) / 2;
                                const currentVal = dailyMetric === 'revenue' ? item.revenue : item.count;
                                const barHeight = currentVal > 0 ? Math.max((currentVal / maxDailyVal) * 160, 4) : 0;
                                const y = 200 - barHeight;
                                const showXLabel = idx === 0 || idx === chartDailySales.length - 1 || idx % labelStep === 0;
                                const tooltipText = `${item.date} — ৳${item.revenue.toLocaleString()} (${item.count} delivered order${item.count === 1 ? '' : 's'})`;

                                return (
                                    <g key={item.isoDate || idx}>
                                        {/* Full-height transparent hover target so zero-sale days are also inspectable */}
                                        <rect
                                            x={60 + idx * slotWidth}
                                            y={40}
                                            width={slotWidth}
                                            height={162}
                                            fill="transparent"
                                            style={{ cursor: 'pointer' }}
                                            onMouseEnter={() => setHoveredBar({
                                                type: 'daily',
                                                index: idx,
                                                text: tooltipText,
                                            })}
                                            onMouseLeave={() => setHoveredBar(null)}
                                        />

                                        {currentVal > 0 ? (
                                            <>
                                                <rect
                                                    x={x}
                                                    y={y}
                                                    width={barWidth}
                                                    height={barHeight}
                                                    fill={dailyMetric === 'revenue' ? 'url(#goldenGradient)' : 'url(#blueGradient)'}
                                                    rx="4"
                                                    style={{ pointerEvents: 'none', transition: 'all 0.2s' }}
                                                />
                                                {chartDailySales.length <= 15 && (
                                                    <text
                                                        x={x + barWidth / 2}
                                                        y={Math.max(y - 6, 16)}
                                                        fill="var(--color-text-secondary)"
                                                        fontSize="10"
                                                        fontWeight="700"
                                                        textAnchor="middle"
                                                        style={{ pointerEvents: 'none' }}
                                                    >
                                                        {dailyMetric === 'revenue' ? formatCompactBdtLabel(currentVal) : currentVal}
                                                    </text>
                                                )}
                                            </>
                                        ) : (
                                            <rect
                                                x={x}
                                                y={198}
                                                width={barWidth}
                                                height={2}
                                                fill="var(--color-border)"
                                                opacity={0.6}
                                                rx="1"
                                                style={{ pointerEvents: 'none' }}
                                            />
                                        )}

                                        {/* X-axis Labels */}
                                        {showXLabel && (
                                            <text
                                                x={x + barWidth / 2}
                                                y="220"
                                                fill="var(--color-text-muted)"
                                                fontSize="9.5"
                                                textAnchor="middle"
                                            >
                                                {item.date}
                                            </text>
                                        )}
                                    </g>
                                );
                            })}

                            {/* Gradients */}
                            <defs>
                                <linearGradient id="goldenGradient" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#f5c518" />
                                    <stop offset="100%" stopColor="rgba(245,197,24,0.2)" />
                                </linearGradient>
                                <linearGradient id="blueGradient" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#3b82f6" />
                                    <stop offset="100%" stopColor="rgba(59,130,246,0.2)" />
                                </linearGradient>
                            </defs>
                        </svg>
                    </div>
                </div>

                {/* Bottom Breakdown Grid: Product Sales Pie + District Sales */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 24 }}>
                    {/* 2. Product Sales Pie Chart Card */}
                    <div style={chartCardStyle}>
                        <div style={{ ...chartHeaderStyle, marginBottom: 20 }}>
                            <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <PieChart size={18} style={{ color: 'var(--color-accent)' }} />
                                    <h2 style={chartTitleStyle}>Product Sales Breakdown (Delivered)</h2>
                                </div>
                                <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '4px 0 0 26px' }}>
                                    ৳{totalProductRevenue.toLocaleString()} · {totalProductUnits.toLocaleString()} units across {productSales.length} product{productSales.length === 1 ? '' : 's'}
                                </p>
                            </div>
                            <div style={metricToggleGroupStyle}>
                                <button
                                    onClick={() => setProductPieMetric('revenue')}
                                    style={{ ...metricToggleButtonStyle, ...(productPieMetric === 'revenue' ? metricActiveStyle : {}) }}
                                >
                                    Revenue (৳)
                                </button>
                                <button
                                    onClick={() => setProductPieMetric('units')}
                                    style={{ ...metricToggleButtonStyle, ...(productPieMetric === 'units' ? metricActiveStyle : {}) }}
                                >
                                    Units
                                </button>
                            </div>
                        </div>

                        {pieSlices.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '48px 0', color: 'var(--color-text-muted)' }}>
                                No delivered product sales found.
                            </div>
                        ) : (
                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 24 }}>
                                {/* Interactive SVG Donut Chart */}
                                <div style={{ width: 210, height: 210, flexShrink: 0, margin: '0 auto' }}>
                                    <svg viewBox="0 0 220 220" style={{ width: '100%', height: '100%' }}>
                                        {pieSlices.map((slice) => {
                                            const isHovered = hoveredSliceId === slice.productId;
                                            const path = describePieArcPath(
                                                110,
                                                110,
                                                isHovered ? 96 : 90,
                                                54,
                                                slice.startAngle,
                                                slice.endAngle
                                            );
                                            return (
                                                <path
                                                    key={slice.productId}
                                                    d={path}
                                                    fill={slice.color}
                                                    fillRule="evenodd"
                                                    stroke="var(--color-bg-secondary)"
                                                    strokeWidth={2}
                                                    opacity={hoveredSliceId && !isHovered ? 0.5 : 1}
                                                    style={{ cursor: 'pointer', transition: 'all 0.18s ease' }}
                                                    onMouseEnter={() => setHoveredSliceId(slice.productId)}
                                                    onMouseLeave={() => setHoveredSliceId(null)}
                                                />
                                            );
                                        })}

                                        {/* Center Readout */}
                                        {hoveredSlice ? (
                                            <g style={{ pointerEvents: 'none' }}>
                                                <text x="110" y="99" textAnchor="middle" fill="var(--color-text-primary)" fontSize="16" fontWeight="800">
                                                    {hoveredSlice.sharePercent.toFixed(1)}%
                                                </text>
                                                <text x="110" y="117" textAnchor="middle" fill="var(--color-accent)" fontSize="12" fontWeight="700">
                                                    {productPieMetric === 'revenue'
                                                        ? formatCompactBdtLabel(hoveredSlice.revenue)
                                                        : `${hoveredSlice.units} units`}
                                                </text>
                                                <text x="110" y="133" textAnchor="middle" fill="var(--color-text-muted)" fontSize="10">
                                                    {hoveredSlice.productName.length > 16
                                                        ? `${hoveredSlice.productName.slice(0, 15)}…`
                                                        : hoveredSlice.productName}
                                                </text>
                                            </g>
                                        ) : (
                                            <g style={{ pointerEvents: 'none' }}>
                                                <text x="110" y="106" textAnchor="middle" fill="var(--color-text-primary)" fontSize="16" fontWeight="800">
                                                    {productPieMetric === 'revenue'
                                                        ? formatCompactBdtLabel(totalProductRevenue)
                                                        : totalProductUnits.toLocaleString()}
                                                </text>
                                                <text x="110" y="124" textAnchor="middle" fill="var(--color-text-muted)" fontSize="10.5" fontWeight="600">
                                                    {productPieMetric === 'revenue' ? 'Total Revenue' : 'Units Sold'}
                                                </text>
                                            </g>
                                        )}
                                    </svg>
                                </div>

                                {/* Interactive Legend */}
                                <div style={{ flex: '1 1 200px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                                    {pieSlices.map((slice) => {
                                        const isHovered = hoveredSliceId === slice.productId;
                                        return (
                                            <div
                                                key={slice.productId}
                                                onMouseEnter={() => setHoveredSliceId(slice.productId)}
                                                onMouseLeave={() => setHoveredSliceId(null)}
                                                style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'space-between',
                                                    gap: 10,
                                                    padding: '8px 10px',
                                                    borderRadius: 8,
                                                    border: `1px solid ${isHovered ? 'var(--color-border-hover)' : 'transparent'}`,
                                                    background: isHovered ? 'var(--color-bg-tertiary)' : 'transparent',
                                                    cursor: 'pointer',
                                                    transition: 'all 0.15s ease',
                                                }}
                                            >
                                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                                                    <span
                                                        style={{
                                                            width: 10,
                                                            height: 10,
                                                            borderRadius: 3,
                                                            background: slice.color,
                                                            flexShrink: 0,
                                                        }}
                                                    />
                                                    <div style={{ minWidth: 0 }}>
                                                        <div
                                                            title={slice.productName}
                                                            style={{
                                                                fontSize: 12.5,
                                                                fontWeight: 700,
                                                                color: 'var(--color-text-primary)',
                                                                whiteSpace: 'nowrap',
                                                                overflow: 'hidden',
                                                                textOverflow: 'ellipsis',
                                                            }}
                                                        >
                                                            {slice.productName}
                                                        </div>
                                                        <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                                            {slice.units} units · {slice.orderCount} order{slice.orderCount === 1 ? '' : 's'}
                                                        </div>
                                                    </div>
                                                </div>
                                                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                                    <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                                        {slice.sharePercent.toFixed(1)}%
                                                    </div>
                                                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                                        ৳{slice.revenue.toLocaleString()}
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* 3. District Sales Report Card */}
                    <div style={chartCardStyle}>
                        <div style={{ ...chartHeaderStyle, marginBottom: 20 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <MapPin size={18} style={{ color: '#a855f7' }} />
                                <h2 style={chartTitleStyle}>Actual Sales by District (Delivered)</h2>
                            </div>
                        </div>

                        {/* District horizontal histogram lines */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                            {districtSales.length > 0 ? (
                                districtSales.map((item, idx) => {
                                    const pctWidth = (item.revenue / maxDistrictRevenue) * 100;
                                    return (
                                        <div key={item.district} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                                                <span style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                                    {idx + 1}. {item.district}
                                                </span>
                                                <span style={{ color: 'var(--color-text-secondary)', fontWeight: 600 }}>
                                                    ৳{item.revenue.toLocaleString()} <span style={{ color: 'var(--color-text-muted)', fontSize: 11 }}>({item.count} orders)</span>
                                                </span>
                                            </div>
                                            {/* Histogram progress bar track */}
                                            <div style={{
                                                width: '100%',
                                                height: 8,
                                                background: 'var(--color-bg-tertiary)',
                                                borderRadius: 999,
                                                overflow: 'hidden'
                                            }}>
                                                <div style={{
                                                    width: `${Math.max(pctWidth, 2)}%`,
                                                    height: '100%',
                                                    background: 'linear-gradient(90deg, #a855f7, #c084fc)',
                                                    borderRadius: 999,
                                                    transition: 'width 0.8s cubic-bezier(0.4, 0, 0.2, 1)'
                                                }} />
                                            </div>
                                        </div>
                                    );
                                })
                            ) : (
                                <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--color-text-muted)' }}>
                                    No district sales records found.
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}

// Styling elements
const chartCardStyle: React.CSSProperties = {
    background: 'var(--color-bg-secondary)',
    border: '1px solid var(--color-border)',
    borderRadius: 'var(--radius-lg)',
    padding: '24px 28px',
};

const chartHeaderStyle: React.CSSProperties = {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
};

const chartTitleStyle: React.CSSProperties = {
    fontSize: 16,
    fontWeight: 700,
    fontFamily: "'Outfit', sans-serif",
    margin: 0,
    color: 'var(--color-text-primary)',
};

const metricToggleGroupStyle: React.CSSProperties = {
    display: 'flex',
    background: 'var(--color-bg-tertiary)',
    padding: 3,
    borderRadius: 8,
    border: '1px solid var(--color-border)',
};

const metricToggleButtonStyle: React.CSSProperties = {
    padding: '6px 12px',
    border: 'none',
    background: 'transparent',
    color: 'var(--color-text-muted)',
    fontSize: 11,
    fontWeight: 700,
    cursor: 'pointer',
    borderRadius: 6,
    transition: 'all var(--transition-fast)',
};

const metricActiveStyle: React.CSSProperties = {
    background: 'var(--color-bg-secondary)',
    color: 'var(--color-accent)',
    boxShadow: '0 2px 6px rgba(0,0,0,0.1)'
};

const refreshButtonStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '8px 14px',
    background: 'var(--gradient-accent)',
    border: 'none',
    borderRadius: 'var(--radius-md)',
    color: '#0a0a0b',
    fontSize: 12,
    fontWeight: 700,
    cursor: 'pointer',
};
