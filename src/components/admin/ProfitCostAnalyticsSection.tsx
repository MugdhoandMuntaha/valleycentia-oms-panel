'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
    AlertTriangle,
    ArrowDown,
    ArrowUp,
    BookOpen,
    Calculator,
    Calendar,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Download,
    ExternalLink,
    Loader2,
    Package,
    Plus,
    Printer,
    RefreshCw,
    RotateCcw,
    Save,
    Search,
    Settings,
    Trash2,
} from 'lucide-react';
import { NumericInput } from '@/components/admin/NumericInput';
import {
    AnalyticsDispatchPoint,
    buildDailySalesCsv,
    DailySalesRegisterRow,
    formatBdt,
    formatPct,
} from '@/lib/costing/profitAnalytics';
import {
    CostDefaultsData,
    getProductProfitabilityReport,
    ProductProfitabilityReport,
    ProfitabilitySortField,
    saveCostDefaults,
} from '@/lib/db/omsQueries';

function toAnalyticsPoints(points: CostDefaultsData['dispatchPoints'] | undefined): AnalyticsDispatchPoint[] {
    if (!Array.isArray(points) || points.length === 0) {
        return [
            { id: 'dp-main', name: 'Main Hub', dispatches: 60, returns: 0, returnCost: 30 },
            { id: 'dp-sec', name: 'Secondary Hub', dispatches: 40, returns: 0, returnCost: 50 },
        ];
    }
    return points.map((pt, idx) => ({
        id: String(pt.id || `dp-${idx + 1}`),
        name: String(pt.name || `Point ${idx + 1}`),
        dispatches: Number(pt.dispatches) || 0,
        returns: Number(pt.returns) || 0,
        returnCost: Number(pt.returnCost) || 0,
    }));
}

function getDhakaTodayIso(): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Dhaka',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(new Date());
}

function shiftIsoDate(baseIso: string, deltaDays: number): string {
    const [y, m, d] = baseIso.split('-').map(Number);
    const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
    dt.setUTCDate(dt.getUTCDate() + deltaDays);
    return dt.toISOString().slice(0, 10);
}

function formatReadableDate(dateKey: string): string {
    const [y, m, d] = dateKey.split('-').map(Number);
    if (!y || !m || !d) return dateKey;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.toLocaleDateString('en-US', {
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
    });
}

export default function ProfitCostAnalyticsSection() {
    // Collapsible Cost & Return Rate Settings (persists to CostDefaults for fallback calculations)
    const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
    const [packagingCost, setPackagingCost] = useState<number>(20);
    const [extraExpense, setExtraExpense] = useState<number>(10);
    const [technicalCost, setTechnicalCost] = useState<number>(5);
    const [courierCost, setCourierCost] = useState<number>(80);
    const [vatPercent, setVatPercent] = useState<number>(5);
    const [taxPercent, setTaxPercent] = useState<number>(10);
    const [dispatchPoints, setDispatchPoints] = useState<AnalyticsDispatchPoint[]>(() =>
        toAnalyticsPoints(undefined)
    );
    const defaultsHydratedRef = useRef(false);
    const [savingDefaults, setSavingDefaults] = useState(false);
    const [saveFeedback, setSaveFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    // Realized Actual Sales & Product Profitability Report State
    const [report, setReport] = useState<ProductProfitabilityReport | null>(null);
    const [tableLoading, setTableLoading] = useState<boolean>(true);
    const [tableError, setTableError] = useState<string | null>(null);

    // Filters & Pagination
    const [searchInput, setSearchInput] = useState<string>('');
    const [debouncedSearch, setDebouncedSearch] = useState<string>('');
    const [costFilter, setCostFilter] = useState<'all' | 'profitable' | 'loss' | 'cost_missing'>('all');
    const [sortField, setSortField] = useState<ProfitabilitySortField>('netSales');
    const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
    const [dateFrom, setDateFrom] = useState<string>('');
    const [dateTo, setDateTo] = useState<string>('');
    const [page, setPage] = useState<number>(1);
    const [limit, setLimit] = useState<number>(10);

    // Expandable daily invoice ledger rows
    const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});

    useEffect(() => {
        const timer = window.setTimeout(() => {
            setDebouncedSearch(searchInput.trim());
            setPage(1);
        }, 280);
        return () => window.clearTimeout(timer);
    }, [searchInput]);

    const fetchProfitabilityReport = useCallback(async () => {
        setTableLoading(true);
        setTableError(null);
        try {
            const data = await getProductProfitabilityReport({
                search: debouncedSearch || undefined,
                costFilter,
                sort: sortField,
                order: sortOrder,
                dateFrom: dateFrom || undefined,
                dateTo: dateTo || undefined,
                page,
                limit,
            });
            setReport(data);
            if (!defaultsHydratedRef.current && data.defaults) {
                defaultsHydratedRef.current = true;
                setPackagingCost(data.defaults.packagingCost);
                setExtraExpense(data.defaults.extraExpense);
                setTechnicalCost(data.defaults.technicalCost);
                setCourierCost(data.defaults.courierCost);
                setVatPercent(data.defaults.vatPercent);
                setTaxPercent(data.defaults.taxPercent);
                setDispatchPoints(toAnalyticsPoints(data.defaults.dispatchPoints));
            }
        } catch (err) {
            console.error('Failed to load actual sales & profitability report:', err);
            setTableError(err instanceof Error ? err.message : 'Failed to load actual sales report');
        } finally {
            setTableLoading(false);
        }
    }, [debouncedSearch, costFilter, sortField, sortOrder, dateFrom, dateTo, page, limit]);

    useEffect(() => {
        let active = true;
        const timer = window.setTimeout(() => {
            if (active) {
                void fetchProfitabilityReport();
            }
        }, 0);
        return () => {
            active = false;
            window.clearTimeout(timer);
        };
    }, [fetchProfitabilityReport]);

    const handlePointChange = (
        id: string,
        field: 'name' | 'returnCost',
        val: string | number
    ) => {
        setDispatchPoints((prev) =>
            prev.map((pt) => {
                if (pt.id !== id) return pt;
                if (field === 'name') return { ...pt, name: String(val) };
                return { ...pt, [field]: Number(val) || 0 };
            })
        );
    };

    const handleAddDispatchPoint = () => {
        setDispatchPoints((prev) => [
            ...prev,
            {
                id: `dp-${Date.now()}`,
                name: `Point ${String.fromCharCode(65 + prev.length)}`,
                dispatches: 1,
                returns: 0,
                returnCost: 40,
            },
        ]);
    };

    const handleRemoveDispatchPoint = (id: string) => {
        if (dispatchPoints.length <= 1) return;
        setDispatchPoints((prev) => prev.filter((pt) => pt.id !== id));
    };

    const handleSaveDefaults = async () => {
        setSavingDefaults(true);
        setSaveFeedback(null);
        try {
            const res = await saveCostDefaults({
                packagingCost,
                extraExpense,
                technicalCost,
                courierCost,
                vatPercent,
                taxPercent,
                dispatchPoints: dispatchPoints.map((pt) => ({
                    id: pt.id,
                    name: pt.name.trim() || 'Hub',
                    dispatches: Math.max(0, Math.floor(pt.dispatches)),
                    returns: Math.max(0, Math.floor(pt.returns)),
                    returnCost: Math.max(0, pt.returnCost),
                })),
            });
            if (!res.success) {
                setSaveFeedback({ type: 'error', text: res.error || 'Could not save cost rate settings' });
            } else {
                setSaveFeedback({
                    type: 'success',
                    text: 'Cost & return rate fallbacks saved. Actual sales report recalculated.',
                });
                await fetchProfitabilityReport();
            }
        } catch (err) {
            setSaveFeedback({
                type: 'error',
                text: err instanceof Error ? err.message : 'Failed to save cost rate settings',
            });
        } finally {
            setSavingDefaults(false);
        }
    };

    const handleSort = (field: ProfitabilitySortField) => {
        if (sortField === field) {
            setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'));
        } else {
            setSortField(field);
            setSortOrder(field === 'name' ? 'asc' : 'desc');
        }
        setPage(1);
    };

    const applyDatePreset = (preset: 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'all') => {
        const todayIso = getDhakaTodayIso();
        if (preset === 'all') {
            setDateFrom('');
            setDateTo('');
        } else if (preset === 'today') {
            setDateFrom(todayIso);
            setDateTo(todayIso);
        } else if (preset === 'yesterday') {
            const yIso = shiftIsoDate(todayIso, -1);
            setDateFrom(yIso);
            setDateTo(yIso);
        } else if (preset === '7d') {
            setDateFrom(shiftIsoDate(todayIso, -6));
            setDateTo(todayIso);
        } else if (preset === '30d') {
            setDateFrom(shiftIsoDate(todayIso, -29));
            setDateTo(todayIso);
        } else if (preset === 'month') {
            setDateFrom(`${todayIso.slice(0, 7)}-01`);
            setDateTo(todayIso);
        }
        setPage(1);
    };

    const toggleDayExpanded = (dateKey: string) => {
        setExpandedDays((prev) => ({ ...prev, [dateKey]: !prev[dateKey] }));
    };

    const handleExportDailyCsv = () => {
        if (!report || report.dailyLedger.length === 0) return;
        const csv = buildDailySalesCsv(report.dailyLedger);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        const rangeSuffix = dateFrom || dateTo ? `${dateFrom || 'start'}_to_${dateTo || 'today'}` : 'all-time';
        link.href = url;
        link.download = `valleycentia-actual-sales-${rangeSuffix}.csv`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    const summary = report?.summary;
    const dailyLedger = useMemo(() => report?.dailyLedger ?? [], [report?.dailyLedger]);

    const ledgerTotals = useMemo(() => {
        let orders = 0;
        let units = 0;
        let grossSales = 0;
        let discounts = 0;
        let netSales = 0;
        let cod = 0;
        let online = 0;
        let operatingCosts = 0;
        let returnCost = 0;
        let returnedOrders = 0;
        let paidReturnOrders = 0;
        let cogsSum = 0;
        let netProfitSum = 0;
        let anyCostMissing = false;

        for (const r of dailyLedger) {
            orders += r.deliveredOrderCount;
            units += r.unitsSold;
            grossSales += r.grossSales;
            discounts += r.discountTotal;
            netSales += r.netSales;
            cod += r.codRevenue;
            online += r.onlineRevenue;
            operatingCosts += r.operatingCosts;
            returnCost += r.returnCostTotal;
            returnedOrders += r.returnedOrders;
            paidReturnOrders += r.paidReturnOrders;
            if (r.hasCostMissing || r.cogs === null || r.netProfit === null) {
                anyCostMissing = true;
            } else {
                cogsSum += r.cogs;
                netProfitSum += r.netProfit;
            }
        }

        const marginPct = !anyCostMissing && netSales > 0 ? (netProfitSum / netSales) * 100 : null;
        return {
            orders,
            units,
            grossSales,
            discounts,
            netSales,
            cod,
            online,
            operatingCosts,
            returnCost,
            returnedOrders,
            paidReturnOrders,
            cogs: anyCostMissing ? null : cogsSum,
            netProfit: anyCostMissing ? null : netProfitSum,
            marginPercent: marginPct,
        };
    }, [dailyLedger]);

    const todayIso = getDhakaTodayIso();
    const yesterdayIso = shiftIsoDate(todayIso, -1);

    const renderSortIcon = (field: ProfitabilitySortField) => {
        if (sortField !== field) return null;
        return sortOrder === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />;
    };

    return (
        <section style={{ marginTop: 0, marginBottom: 32, display: 'flex', flexDirection: 'column', gap: 24 }}>
            {/* Top Bar: Actual Sales Report Controls */}
            <div style={cardStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 14 }}>
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <BookOpen size={18} style={{ color: 'var(--color-accent)' }} />
                            <h2 style={{ fontSize: 20, fontWeight: 800, fontFamily: "'Outfit', sans-serif", color: 'var(--color-text-primary)', margin: 0 }}>
                                Actual Sales Ledger &amp; Profit Report
                            </h2>
                        </div>
                        <p style={{ color: 'var(--color-text-muted)', fontSize: 13, marginTop: 4 }}>
                            100% realized sales from delivered orders (like an offline daily cashbook). Pending, in-transit, cancelled, and sandbox test orders are excluded from revenue.
                        </p>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }} className="no-print">
                        <Link href="/admin/cost-calculator" style={{ ...secondaryButtonStyle, textDecoration: 'none' }}>
                            <Calculator size={13} /> What-If Calculator
                        </Link>
                        <button
                            type="button"
                            onClick={() => setSettingsOpen((prev) => !prev)}
                            style={secondaryButtonStyle}
                        >
                            <Settings size={13} /> {settingsOpen ? 'Hide Cost Rates' : 'Fallback Cost Rates'}
                        </button>
                        <button
                            type="button"
                            onClick={handleExportDailyCsv}
                            disabled={dailyLedger.length === 0}
                            style={{
                                ...secondaryButtonStyle,
                                opacity: dailyLedger.length === 0 ? 0.5 : 1,
                                cursor: dailyLedger.length === 0 ? 'not-allowed' : 'pointer',
                            }}
                        >
                            <Download size={13} /> Export Daily CSV
                        </button>
                        <button
                            type="button"
                            onClick={() => window.print()}
                            style={secondaryButtonStyle}
                        >
                            <Printer size={13} /> Print Report
                        </button>
                        <button
                            type="button"
                            onClick={fetchProfitabilityReport}
                            disabled={tableLoading}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                                padding: '8px 14px',
                                background: 'var(--gradient-accent)',
                                border: 'none',
                                borderRadius: 8,
                                color: 'var(--color-accent-contrast)',
                                fontSize: 12,
                                fontWeight: 700,
                                cursor: 'pointer',
                            }}
                        >
                            {tableLoading ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <RefreshCw size={13} />}
                            Refresh
                        </button>
                    </div>
                </div>

                {/* Date Period Controls */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', marginTop: 18, paddingTop: 16, borderTop: '1px solid var(--color-border)' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)', marginRight: 4 }}>Period:</span>
                        <PeriodButton label="Today" active={dateFrom === todayIso && dateTo === todayIso} onClick={() => applyDatePreset('today')} />
                        <PeriodButton label="Yesterday" active={dateFrom === yesterdayIso && dateTo === yesterdayIso} onClick={() => applyDatePreset('yesterday')} />
                        <PeriodButton label="Last 7 Days" active={dateFrom === shiftIsoDate(todayIso, -6) && dateTo === todayIso} onClick={() => applyDatePreset('7d')} />
                        <PeriodButton label="Last 30 Days" active={dateFrom === shiftIsoDate(todayIso, -29) && dateTo === todayIso} onClick={() => applyDatePreset('30d')} />
                        <PeriodButton label="This Month" active={dateFrom === `${todayIso.slice(0, 7)}-01` && dateTo === todayIso} onClick={() => applyDatePreset('month')} />
                        <PeriodButton label="All Time" active={!dateFrom && !dateTo} onClick={() => applyDatePreset('all')} />
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                        <Calendar size={14} style={{ color: 'var(--color-text-muted)' }} />
                        <input
                            type="date"
                            value={dateFrom}
                            onChange={(e) => {
                                setDateFrom(e.target.value);
                                setPage(1);
                            }}
                            aria-label="Date from"
                            style={{ ...inputStyle, width: 'auto' }}
                        />
                        <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>to</span>
                        <input
                            type="date"
                            value={dateTo}
                            onChange={(e) => {
                                setDateTo(e.target.value);
                                setPage(1);
                            }}
                            aria-label="Date to"
                            style={{ ...inputStyle, width: 'auto' }}
                        />
                        {(dateFrom || dateTo) && (
                            <button type="button" onClick={() => applyDatePreset('all')} style={presetBtnStyle} title="Clear date filter">
                                <RotateCcw size={11} /> Clear
                            </button>
                        )}
                    </div>
                </div>

                {/* Collapsible Fallback Cost & Return Rate Settings */}
                {settingsOpen && (
                    <div style={{ marginTop: 18, paddingTop: 18, borderTop: '1px solid var(--color-border)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
                            <div>
                                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                    Saved Cost &amp; Dispatch Point Return Rates (Used Only When Order Charges Are Missing)
                                </div>
                                <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                                    When an order has actual `courierCharge` or `returnCharge` recorded, those real order values are always used first.
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={handleSaveDefaults}
                                disabled={savingDefaults}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 6,
                                    padding: '7px 14px',
                                    background: 'var(--gradient-accent)',
                                    border: 'none',
                                    borderRadius: 8,
                                    color: 'var(--color-accent-contrast)',
                                    fontSize: 12,
                                    fontWeight: 700,
                                    cursor: savingDefaults ? 'not-allowed' : 'pointer',
                                }}
                            >
                                {savingDefaults ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <Save size={13} />}
                                Save &amp; Recalculate
                            </button>
                        </div>

                        {saveFeedback && (
                            <div
                                style={{
                                    marginBottom: 12,
                                    padding: '8px 12px',
                                    borderRadius: 8,
                                    fontSize: 12.5,
                                    fontWeight: 600,
                                    background: saveFeedback.type === 'success' ? 'var(--color-success-bg)' : 'var(--color-danger-bg)',
                                    color: saveFeedback.type === 'success' ? 'var(--color-success-text)' : 'var(--color-danger-text)',
                                }}
                            >
                                {saveFeedback.text}
                            </div>
                        )}

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginBottom: 14 }}>
                            <CalcField label="Packaging Fallback (৳/u)">
                                <NumericInput value={packagingCost} onValueChange={setPackagingCost} style={inputStyle} />
                            </CalcField>
                            <CalcField label="Courier Fallback (৳/u)">
                                <NumericInput value={courierCost} onValueChange={setCourierCost} style={inputStyle} />
                            </CalcField>
                            <CalcField label="Extra Expense (৳/u)">
                                <NumericInput value={extraExpense} onValueChange={setExtraExpense} style={inputStyle} />
                            </CalcField>
                            <CalcField label="Technical Cost (৳/u)">
                                <NumericInput value={technicalCost} onValueChange={setTechnicalCost} style={inputStyle} />
                            </CalcField>
                            <CalcField label="VAT (%)">
                                <NumericInput value={vatPercent} onValueChange={setVatPercent} max={100} style={inputStyle} />
                            </CalcField>
                            <CalcField label="Tax (%)">
                                <NumericInput value={taxPercent} onValueChange={setTaxPercent} max={100} style={inputStyle} />
                            </CalcField>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-secondary)' }}>Dispatch Point Return Rates</span>
                            <button type="button" onClick={handleAddDispatchPoint} style={presetBtnStyle}>
                                <Plus size={11} /> Add Point
                            </button>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
                            {dispatchPoints.map((pt, idx) => (
                                <div key={pt.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 10, borderRadius: 8, background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)' }}>
                                    <input
                                        type="text"
                                        value={pt.name}
                                        onChange={(e) => handlePointChange(pt.id, 'name', e.target.value)}
                                        aria-label={`Point ${idx + 1} name`}
                                        style={{ ...inputStyle, flex: 1 }}
                                    />
                                    <NumericInput
                                        value={pt.returnCost}
                                        onValueChange={(val) => handlePointChange(pt.id, 'returnCost', val)}
                                        ariaLabel={`${pt.name} return rate`}
                                        style={{ ...inputStyle, width: 90 }}
                                    />
                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>৳</span>
                                    <button
                                        type="button"
                                        onClick={() => handleRemoveDispatchPoint(pt.id)}
                                        disabled={dispatchPoints.length <= 1}
                                        style={{ background: 'transparent', border: 'none', color: 'var(--color-danger-text)', cursor: dispatchPoints.length <= 1 ? 'not-allowed' : 'pointer', opacity: dispatchPoints.length <= 1 ? 0.35 : 1 }}
                                    >
                                        <Trash2 size={14} />
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Realized Financial Summary KPIs */}
                {summary && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: 12, marginTop: 18 }}>
                        <KpiTile
                            label="Actual Net Sales"
                            value={formatBdt(summary.totalNetSalesAll)}
                            sub={`${ledgerTotals.orders.toLocaleString()} orders · ${summary.totalUnitsSold.toLocaleString()} units sold`}
                        />
                        <KpiTile
                            label="COD vs Online Sales"
                            value={formatBdt(ledgerTotals.cod)}
                            sub={`Online / Card: ${formatBdt(ledgerTotals.online)}`}
                        />
                        <KpiTile
                            label="Actual COGS (Sold)"
                            value={formatBdt(summary.totalCogs)}
                            sub={summary.costMissingCount > 0 ? `${summary.costMissingCount} cost-missing excluded` : 'All sold units costed'}
                        />
                        <KpiTile
                            label="Actual Gross Profit"
                            value={formatBdt(summary.totalGrossProfit)}
                            sub={`Costed sales: ${formatBdt(summary.costedNetSales)}`}
                            tone={summary.totalGrossProfit >= 0 ? 'positive' : 'negative'}
                        />
                        <KpiTile
                            label="Operating &amp; Return Costs"
                            value={formatBdt(summary.totalOperatingCosts)}
                            sub={`Returns: ${formatBdt(summary.totalReturnCost)} (${formatPct(summary.overallReturnCostPercent)})`}
                            tone="warning"
                        />
                        <KpiTile
                            label="Actual EBITDA"
                            value={formatBdt(summary.totalEbitda)}
                            sub={`VAT ${formatBdt(summary.totalVat)} · Tax ${formatBdt(summary.totalTax)}`}
                            tone={summary.totalEbitda >= 0 ? 'positive' : 'negative'}
                        />
                        <KpiTile
                            label="Actual Net Profit"
                            value={formatBdt(summary.totalNetProfit)}
                            sub={`Margin ${formatPct(summary.overallMarginPercent)}`}
                            tone={summary.totalNetProfit >= 0 ? 'positive' : 'negative'}
                        />
                        <KpiTile
                            label="Loss %"
                            value={formatPct(summary.overallLossPercent)}
                            sub={summary.totalLossAmount > 0 ? `Net loss ${formatBdt(summary.totalLossAmount)}` : `${summary.totalReturnedUnits} unpaid · ${summary.totalPaidReturnUnits} paid ret`}
                            tone={summary.totalLossAmount > 0 ? 'negative' : 'neutral'}
                        />
                    </div>
                )}
            </div>

            {tableError && (
                <div style={{
                    padding: '12px 14px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--color-danger-bg)',
                    color: 'var(--color-danger-text)',
                    fontSize: 13,
                }}>
                    {tableError}
                </div>
            )}

            {/* 1. Daily Actual Sales Register (Cashbook Style) */}
            <div style={cardStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
                    <div>
                        <h3 style={subTitleStyle}>Daily Actual Sales Register</h3>
                        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 3 }}>
                            Day-by-day realized sales &amp; profit ledger (Bangladesh Standard Time). Click any day to inspect the actual delivered invoices for that date.
                        </p>
                    </div>
                    <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-secondary)' }}>
                        {dailyLedger.length} {dailyLedger.length === 1 ? 'active day' : 'active days'}
                    </span>
                </div>

                {tableLoading && !report ? (
                    <div style={{ padding: 36, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>
                        Loading daily sales register...
                    </div>
                ) : dailyLedger.length === 0 ? (
                    <div style={{ padding: '32px 16px', textAlign: 'center', background: 'var(--color-bg-tertiary)', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)' }}>
                        <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                            No delivered sales recorded in this date range
                        </div>
                        <p style={{ fontSize: 12.5, color: 'var(--color-text-muted)', marginTop: 4 }}>
                            Only orders marked Delivered appear in the actual sales register.
                        </p>
                        {(dateFrom || dateTo) && (
                            <button
                                type="button"
                                onClick={() => applyDatePreset('all')}
                                style={{ ...secondaryButtonStyle, marginTop: 10 }}
                            >
                                Show All Time Sales
                            </button>
                        )}
                    </div>
                ) : (
                    <div style={{ overflowX: 'auto' }}>
                        <table style={tableStyle}>
                            <thead>
                                <tr>
                                    <th style={thStyle}>Sale Date</th>
                                    <th style={{ ...thStyle, textAlign: 'right' }}>Orders</th>
                                    <th style={{ ...thStyle, textAlign: 'right' }}>Units Sold</th>
                                    <th style={{ ...thStyle, textAlign: 'right' }}>Gross Sales</th>
                                    <th style={{ ...thStyle, textAlign: 'right' }}>Discounts</th>
                                    <th style={{ ...thStyle, textAlign: 'right' }}>Net Sales</th>
                                    <th style={{ ...thStyle, textAlign: 'right' }}>COD / Online</th>
                                    <th style={{ ...thStyle, textAlign: 'right' }}>COGS</th>
                                    <th style={{ ...thStyle, textAlign: 'right' }}>OpEx</th>
                                    <th style={{ ...thStyle, textAlign: 'right' }}>Net Profit</th>
                                    <th style={{ ...thStyle, textAlign: 'right' }}>Margin %</th>
                                    <th style={{ ...thStyle, textAlign: 'right' }}>Returns</th>
                                </tr>
                            </thead>
                            <tbody>
                                {dailyLedger.map((dayRow: DailySalesRegisterRow) => {
                                    const isExpanded = Boolean(expandedDays[dayRow.dateKey]);
                                    const hasInvoices = dayRow.invoices.length > 0;
                                    return (
                                        <React.Fragment key={dayRow.dateKey}>
                                            <tr
                                                onClick={() => hasInvoices && toggleDayExpanded(dayRow.dateKey)}
                                                style={{ cursor: hasInvoices ? 'pointer' : 'default' }}
                                            >
                                                <td style={tdStyle}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                        {hasInvoices && (
                                                            isExpanded ? <ChevronDown size={14} style={{ color: 'var(--color-accent)' }} /> : <ChevronRight size={14} style={{ color: 'var(--color-text-muted)' }} />
                                                        )}
                                                        <div>
                                                            <div style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                                                {formatReadableDate(dayRow.dateKey)}
                                                            </div>
                                                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                                                {dayRow.dateKey}{dayRow.hasCostMissing ? ' · Cost missing on item(s)' : ''}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                                    {dayRow.deliveredOrderCount}
                                                </td>
                                                <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 600, color: 'var(--color-text-primary)' }}>
                                                    {dayRow.unitsSold}
                                                </td>
                                                <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-secondary)' }}>
                                                    {formatBdt(dayRow.grossSales)}
                                                </td>
                                                <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-secondary)' }}>
                                                    {formatBdt(dayRow.discountTotal)}
                                                </td>
                                                <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                                    {formatBdt(dayRow.netSales)}
                                                </td>
                                                <td style={{ ...tdStyle, textAlign: 'right', fontSize: 11.5, color: 'var(--color-text-secondary)' }}>
                                                    <div>COD {formatBdt(dayRow.codRevenue)}</div>
                                                    {dayRow.onlineRevenue > 0 && (
                                                        <div style={{ color: 'var(--color-info-text)' }}>Online {formatBdt(dayRow.onlineRevenue)}</div>
                                                    )}
                                                </td>
                                                <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-secondary)' }}>
                                                    {formatBdt(dayRow.cogs)}
                                                </td>
                                                <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-secondary)' }}>
                                                    <div>{formatBdt(dayRow.operatingCosts)}</div>
                                                    {dayRow.returnCostTotal > 0 && (
                                                        <div style={{ fontSize: 10.5, color: 'var(--color-warning-text)' }}>
                                                            Ret {formatBdt(dayRow.returnCostTotal)}
                                                        </div>
                                                    )}
                                                </td>
                                                <td style={{
                                                    ...tdStyle,
                                                    textAlign: 'right',
                                                    fontWeight: 800,
                                                    color: dayRow.netProfit === null
                                                        ? 'var(--color-text-muted)'
                                                        : dayRow.netProfit >= 0
                                                            ? 'var(--color-success-text)'
                                                            : 'var(--color-danger-text)',
                                                }}>
                                                    {formatBdt(dayRow.netProfit)}
                                                </td>
                                                <td style={{
                                                    ...tdStyle,
                                                    textAlign: 'right',
                                                    fontWeight: 700,
                                                    color: dayRow.marginPercent === null
                                                        ? 'var(--color-text-muted)'
                                                        : dayRow.marginPercent >= 0
                                                            ? 'var(--color-success-text)'
                                                            : 'var(--color-danger-text)',
                                                }}>
                                                    {formatPct(dayRow.marginPercent)}
                                                </td>
                                                <td style={{ ...tdStyle, textAlign: 'right', fontSize: 11.5, color: 'var(--color-text-muted)' }}>
                                                    {dayRow.returnedOrders > 0 ? `${dayRow.returnedOrders} unpaid` : '0'}
                                                    {dayRow.paidReturnOrders > 0 ? ` · ${dayRow.paidReturnOrders} paid` : ''}
                                                </td>
                                            </tr>
                                            {isExpanded && hasInvoices && (
                                                <tr>
                                                    <td colSpan={12} style={{ background: 'var(--color-bg-tertiary)', padding: '12px 18px', borderBottom: '1px solid var(--color-border)' }}>
                                                        <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--color-text-secondary)', marginBottom: 8 }}>
                                                            Delivered Invoices on {dayRow.dateKey} ({dayRow.invoices.length})
                                                        </div>
                                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8 }}>
                                                            {dayRow.invoices.map((inv) => (
                                                                <Link
                                                                    key={inv.orderId}
                                                                    href={`/admin/orders/${inv.orderId}/invoice`}
                                                                    style={{
                                                                        display: 'flex',
                                                                        justifyContent: 'space-between',
                                                                        alignItems: 'center',
                                                                        padding: '8px 10px',
                                                                        borderRadius: 8,
                                                                        background: 'var(--color-bg-secondary)',
                                                                        border: '1px solid var(--color-border)',
                                                                        textDecoration: 'none',
                                                                        color: 'inherit',
                                                                        fontSize: 12,
                                                                    }}
                                                                >
                                                                    <div>
                                                                        <div style={{ fontWeight: 700, color: 'var(--color-text-primary)', display: 'flex', alignItems: 'center', gap: 5 }}>
                                                                            #{inv.orderNumber}
                                                                            <ExternalLink size={11} style={{ color: 'var(--color-accent)' }} />
                                                                        </div>
                                                                        <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                                                            {inv.customerName} · {inv.itemsCount} item(s) · {inv.paymentMethod.toUpperCase()}
                                                                        </div>
                                                                    </div>
                                                                    <div style={{ fontWeight: 800, color: 'var(--color-success-text)' }}>
                                                                        {formatBdt(inv.netAmount)}
                                                                    </div>
                                                                </Link>
                                                            ))}
                                                        </div>
                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    );
                                })}
                            </tbody>
                            <tfoot>
                                <tr style={{ background: 'var(--color-bg-tertiary)', fontWeight: 800 }}>
                                    <td style={{ ...tdStyle, color: 'var(--color-text-primary)' }}>Period Total</td>
                                    <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-primary)' }}>{ledgerTotals.orders}</td>
                                    <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-primary)' }}>{ledgerTotals.units}</td>
                                    <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-secondary)' }}>{formatBdt(ledgerTotals.grossSales)}</td>
                                    <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-secondary)' }}>{formatBdt(ledgerTotals.discounts)}</td>
                                    <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-primary)' }}>{formatBdt(ledgerTotals.netSales)}</td>
                                    <td style={{ ...tdStyle, textAlign: 'right', fontSize: 11.5, color: 'var(--color-text-secondary)' }}>
                                        COD {formatBdt(ledgerTotals.cod)}
                                    </td>
                                    <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-secondary)' }}>{formatBdt(ledgerTotals.cogs)}</td>
                                    <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-secondary)' }}>{formatBdt(ledgerTotals.operatingCosts)}</td>
                                    <td style={{
                                        ...tdStyle,
                                        textAlign: 'right',
                                        color: ledgerTotals.netProfit === null
                                            ? 'var(--color-text-muted)'
                                            : ledgerTotals.netProfit >= 0
                                                ? 'var(--color-success-text)'
                                                : 'var(--color-danger-text)',
                                    }}>
                                        {formatBdt(ledgerTotals.netProfit)}
                                    </td>
                                    <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-primary)' }}>{formatPct(ledgerTotals.marginPercent)}</td>
                                    <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-muted)' }}>{ledgerTotals.returnedOrders}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                )}
            </div>

            {/* 2. Per-Product Actual Sales & Profitability Table */}
            <div style={cardStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 14, marginBottom: 16 }}>
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <Package size={18} style={{ color: 'var(--color-accent)' }} />
                            <h3 style={subTitleStyle}>Product-by-Product Actual Sales &amp; Profitability</h3>
                        </div>
                        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 4 }}>
                            Actual units sold, COGS (sold units only), operating costs, and net profit per product &amp; size/variant for the selected period.
                        </p>
                    </div>
                </div>

                {summary && summary.costMissingCount > 0 && (
                    <div style={{
                        marginBottom: 16,
                        padding: '10px 14px',
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--color-warning-bg)',
                        color: 'var(--color-warning-text)',
                        fontSize: 12.5,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: 8,
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <AlertTriangle size={15} />
                            <span>
                                <strong>{summary.costMissingCount}</strong> product(s) are missing a purchase price and are flagged &quot;Cost Missing&quot; &amp; excluded from profit totals.
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                setCostFilter((prev) => (prev === 'cost_missing' ? 'all' : 'cost_missing'));
                                setPage(1);
                            }}
                            style={{
                                padding: '5px 10px',
                                borderRadius: 6,
                                border: '1px solid currentColor',
                                background: 'transparent',
                                color: 'inherit',
                                fontSize: 11,
                                fontWeight: 700,
                                cursor: 'pointer',
                            }}
                        >
                            {costFilter === 'cost_missing' ? 'Show All Products' : 'View Cost Missing Only'}
                        </button>
                    </div>
                )}

                {/* Search & Filter Chips */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', flex: 1, minWidth: 260 }}>
                        <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: 320 }}>
                            <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
                            <input
                                type="text"
                                value={searchInput}
                                onChange={(e) => setSearchInput(e.target.value)}
                                placeholder="Search product name or SKU..."
                                aria-label="Search products"
                                style={{ ...inputStyle, paddingLeft: 32, width: '100%' }}
                            />
                        </div>

                        <div style={{ display: 'flex', gap: 4, background: 'var(--color-bg-tertiary)', padding: 3, borderRadius: 8, border: '1px solid var(--color-border)' }}>
                            {(
                                [
                                    { key: 'all', label: 'All' },
                                    { key: 'profitable', label: 'Profitable' },
                                    { key: 'loss', label: 'Loss' },
                                    { key: 'cost_missing', label: 'Cost Missing' },
                                ] as const
                            ).map((chip) => {
                                const active = costFilter === chip.key;
                                return (
                                    <button
                                        key={chip.key}
                                        type="button"
                                        onClick={() => {
                                            setCostFilter(chip.key);
                                            setPage(1);
                                        }}
                                        style={{
                                            padding: '6px 10px',
                                            borderRadius: 6,
                                            border: 'none',
                                            fontSize: 11.5,
                                            fontWeight: 700,
                                            cursor: 'pointer',
                                            background: active ? 'var(--color-bg-secondary)' : 'transparent',
                                            color: active ? 'var(--color-accent)' : 'var(--color-text-muted)',
                                        }}
                                    >
                                        {chip.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>

                {/* Product Table */}
                <div style={{ overflowX: 'auto' }}>
                    <table style={tableStyle}>
                        <thead>
                            <tr>
                                <SortableTh label="Product" field="name" currentField={sortField} onSort={handleSort} icon={renderSortIcon('name')} />
                                <SortableTh label="Units Sold" field="unitsSold" currentField={sortField} onSort={handleSort} icon={renderSortIcon('unitsSold')} align="right" />
                                <SortableTh label="Net Sales" field="netSales" currentField={sortField} onSort={handleSort} icon={renderSortIcon('netSales')} align="right" />
                                <SortableTh label="COGS" field="cogs" currentField={sortField} onSort={handleSort} icon={renderSortIcon('cogs')} align="right" />
                                <SortableTh label="Gross Profit" field="grossProfit" currentField={sortField} onSort={handleSort} icon={renderSortIcon('grossProfit')} align="right" />
                                <SortableTh label="Operating Costs" field="operatingCosts" currentField={sortField} onSort={handleSort} icon={renderSortIcon('operatingCosts')} align="right" />
                                <SortableTh label="EBITDA" field="ebitda" currentField={sortField} onSort={handleSort} icon={renderSortIcon('ebitda')} align="right" />
                                <SortableTh label="Net Profit" field="netProfit" currentField={sortField} onSort={handleSort} icon={renderSortIcon('netProfit')} align="right" />
                                <SortableTh label="Margin %" field="marginPercent" currentField={sortField} onSort={handleSort} icon={renderSortIcon('marginPercent')} align="right" />
                            </tr>
                        </thead>
                        <tbody>
                            {tableLoading && !report ? (
                                <tr>
                                    <td colSpan={9} style={{ ...tdStyle, textAlign: 'center', padding: 36, color: 'var(--color-text-muted)' }}>
                                        Loading product profitability...
                                    </td>
                                </tr>
                            ) : !report || report.rows.length === 0 ? (
                                <tr>
                                    <td colSpan={9} style={{ ...tdStyle, textAlign: 'center', padding: 36, color: 'var(--color-text-muted)' }}>
                                        No matching products found.
                                    </td>
                                </tr>
                            ) : (
                                report.rows.map((row) => {
                                    const opTitle = `Packaging: ${formatBdt(row.packagingTotal)} | Courier: ${formatBdt(row.courierTotal)} | Return: ${formatBdt(row.returnCostTotal)} | Extra: ${formatBdt(row.extraExpenseTotal)} | Tech: ${formatBdt(row.technicalCostTotal)}`;
                                    return (
                                        <tr key={row.rowKey} style={{ opacity: tableLoading ? 0.6 : 1 }}>
                                            <td style={tdStyle}>
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                                        <span style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>{row.productName}</span>
                                                        {row.sizeLabel && (
                                                            <span style={{
                                                                fontSize: 10.5,
                                                                fontWeight: 700,
                                                                padding: '2px 7px',
                                                                borderRadius: 999,
                                                                background: 'var(--color-info-bg)',
                                                                color: 'var(--color-info-text)',
                                                            }}>
                                                                {row.sizeLabel}
                                                            </span>
                                                        )}
                                                        {row.costMissing && (
                                                            <span style={{
                                                                fontSize: 10.5,
                                                                fontWeight: 700,
                                                                padding: '2px 7px',
                                                                borderRadius: 999,
                                                                background: 'var(--color-warning-bg)',
                                                                color: 'var(--color-warning-text)',
                                                            }}>
                                                                Cost Missing
                                                            </span>
                                                        )}
                                                    </div>
                                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                                        {row.sku ? `SKU: ${row.sku} · ` : ''}Price: {formatBdt(row.sellingPrice)} · Stock: {row.stockQuantity}
                                                    </span>
                                                </div>
                                            </td>
                                            <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                                <div>{row.unitsSold.toLocaleString()}</div>
                                                {(row.returnedUnits > 0 || row.paidReturnUnits > 0) && (
                                                    <div style={{ fontSize: 10.5, color: 'var(--color-text-muted)', fontWeight: 500 }}>
                                                        {row.returnedUnits > 0 ? `${row.returnedUnits} ret` : ''}
                                                        {row.returnedUnits > 0 && row.paidReturnUnits > 0 ? ' · ' : ''}
                                                        {row.paidReturnUnits > 0 ? `${row.paidReturnUnits} paid ret` : ''}
                                                    </div>
                                                )}
                                            </td>
                                            <td style={{ ...tdStyle, textAlign: 'right', fontWeight: 600, color: 'var(--color-text-primary)' }}>
                                                {formatBdt(row.netSales)}
                                            </td>
                                            <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-secondary)' }}>
                                                {row.costMissing ? '—' : formatBdt(row.cogs)}
                                            </td>
                                            <td style={{
                                                ...tdStyle,
                                                textAlign: 'right',
                                                fontWeight: 600,
                                                color: row.costMissing
                                                    ? 'var(--color-text-muted)'
                                                    : (row.grossProfit ?? 0) >= 0
                                                        ? 'var(--color-success-text)'
                                                        : 'var(--color-danger-text)',
                                            }}>
                                                {formatBdt(row.grossProfit)}
                                            </td>
                                            <td style={{ ...tdStyle, textAlign: 'right', color: 'var(--color-text-secondary)' }} title={opTitle}>
                                                <div>{formatBdt(row.operatingCosts)}</div>
                                                {row.returnCostTotal > 0 && (
                                                    <div style={{ fontSize: 10.5, color: 'var(--color-warning-text)' }}>
                                                        Ret: {formatBdt(row.returnCostTotal)}
                                                    </div>
                                                )}
                                            </td>
                                            <td style={{
                                                ...tdStyle,
                                                textAlign: 'right',
                                                fontWeight: 600,
                                                color: row.costMissing
                                                    ? 'var(--color-text-muted)'
                                                    : (row.ebitda ?? 0) >= 0
                                                        ? 'var(--color-success-text)'
                                                        : 'var(--color-danger-text)',
                                            }}>
                                                {formatBdt(row.ebitda)}
                                            </td>
                                            <td style={{
                                                ...tdStyle,
                                                textAlign: 'right',
                                                fontWeight: 800,
                                                color: row.costMissing
                                                    ? 'var(--color-text-muted)'
                                                    : (row.netProfit ?? 0) >= 0
                                                        ? 'var(--color-success-text)'
                                                        : 'var(--color-danger-text)',
                                            }}>
                                                {formatBdt(row.netProfit)}
                                            </td>
                                            <td style={{
                                                ...tdStyle,
                                                textAlign: 'right',
                                                fontWeight: 700,
                                                color: row.marginPercent === null
                                                    ? 'var(--color-text-muted)'
                                                    : row.marginPercent >= 0
                                                        ? 'var(--color-success-text)'
                                                        : 'var(--color-danger-text)',
                                            }}>
                                                {formatPct(row.marginPercent)}
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>

                {/* Pagination */}
                {report && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--color-border)' }}>
                        <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                            Showing page <strong>{report.page}</strong> of <strong>{report.pages}</strong> ({report.total} products)
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <select
                                value={limit}
                                onChange={(e) => {
                                    setLimit(Number(e.target.value));
                                    setPage(1);
                                }}
                                aria-label="Rows per page"
                                style={{ ...inputStyle, width: 'auto' }}
                            >
                                <option value={10}>10 / page</option>
                                <option value={25}>25 / page</option>
                                <option value={50}>50 / page</option>
                            </select>
                            <button
                                type="button"
                                onClick={() => setPage((p) => Math.max(1, p - 1))}
                                disabled={report.page <= 1 || tableLoading}
                                style={secondaryButtonStyle}
                            >
                                <ChevronLeft size={14} /> Prev
                            </button>
                            <button
                                type="button"
                                onClick={() => setPage((p) => Math.min(report.pages, p + 1))}
                                disabled={report.page >= report.pages || tableLoading}
                                style={secondaryButtonStyle}
                            >
                                Next <ChevronRight size={14} />
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </section>
    );
}

function PeriodButton({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            style={{
                padding: '6px 11px',
                borderRadius: 7,
                border: active ? '1px solid var(--color-accent)' : '1px solid var(--color-border)',
                background: active ? 'var(--color-accent-glow)' : 'var(--color-bg-tertiary)',
                color: active ? 'var(--color-text-accent)' : 'var(--color-text-secondary)',
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
            }}
        >
            {label}
        </button>
    );
}

function CalcField({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--color-text-secondary)' }}>{label}</span>
            {children}
        </label>
    );
}

function KpiTile({
    label,
    value,
    sub,
    tone = 'neutral',
}: {
    label: string;
    value: string;
    sub?: string;
    tone?: 'neutral' | 'positive' | 'negative' | 'warning';
}) {
    const color =
        tone === 'positive'
            ? 'var(--color-success-text)'
            : tone === 'negative'
                ? 'var(--color-danger-text)'
                : tone === 'warning'
                    ? 'var(--color-warning-text)'
                    : 'var(--color-text-primary)';

    return (
        <div
            style={{
                background: 'var(--color-bg-tertiary)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)',
                padding: '14px 16px',
            }}
        >
            <div style={{ fontSize: 11.5, color: 'var(--color-text-muted)', fontWeight: 600 }}>{label}</div>
            <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "'Outfit', sans-serif", color, marginTop: 4 }}>{value}</div>
            {sub && <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 3 }}>{sub}</div>}
        </div>
    );
}

function SortableTh({
    label,
    field,
    currentField,
    onSort,
    icon,
    align = 'left',
}: {
    label: string;
    field: ProfitabilitySortField;
    currentField: ProfitabilitySortField;
    onSort: (field: ProfitabilitySortField) => void;
    icon: React.ReactNode;
    align?: 'left' | 'right';
}) {
    const active = currentField === field;
    return (
        <th style={{ ...thStyle, textAlign: align }}>
            <button
                type="button"
                onClick={() => onSort(field)}
                style={{
                    background: 'transparent',
                    border: 'none',
                    padding: 0,
                    font: 'inherit',
                    color: active ? 'var(--color-accent)' : 'var(--color-text-muted)',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                }}
            >
                {label}
                {icon}
            </button>
        </th>
    );
}

const cardStyle: React.CSSProperties = {
    background: 'var(--color-bg-secondary)',
    border: '1px solid var(--color-border)',
    borderRadius: 'var(--radius-lg)',
    padding: '24px 26px',
};

const subTitleStyle: React.CSSProperties = {
    fontSize: 16,
    fontWeight: 700,
    fontFamily: "'Outfit', sans-serif",
    margin: 0,
    color: 'var(--color-text-primary)',
};

const inputStyle: React.CSSProperties = {
    width: '100%',
    height: 36,
    padding: '0 10px',
    borderRadius: 8,
    border: '1px solid var(--color-border)',
    background: 'var(--color-bg)',
    color: 'var(--color-text-primary)',
    fontSize: 13,
    boxSizing: 'border-box',
};

const secondaryButtonStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    padding: '7px 12px',
    borderRadius: 8,
    border: '1px solid var(--color-border)',
    background: 'var(--color-bg-tertiary)',
    color: 'var(--color-text-primary)',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
};

const presetBtnStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    padding: '6px 9px',
    borderRadius: 7,
    border: '1px solid var(--color-border)',
    background: 'var(--color-bg-tertiary)',
    color: 'var(--color-text-secondary)',
    fontSize: 11,
    fontWeight: 700,
    cursor: 'pointer',
};

const tableStyle: React.CSSProperties = {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: 13,
};

const thStyle: React.CSSProperties = {
    padding: '10px 10px',
    borderBottom: '1px solid var(--color-border)',
    fontSize: 11,
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    color: 'var(--color-text-muted)',
    textAlign: 'left',
    whiteSpace: 'nowrap',
};

const tdStyle: React.CSSProperties = {
    padding: '12px 10px',
    borderBottom: '1px solid var(--color-subtle-border)',
    verticalAlign: 'middle',
};
