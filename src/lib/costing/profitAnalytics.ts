/**
 * Profit & Cost Analytics Engine for ValleyCentia OMS (/admin/analytics)
 * All monetary values are in Bangladeshi Taka (BDT / ৳).
 *
 * Implements exact accounting formulas:
 * - Gross Sales = sellingPrice * unitsSold
 * - Net Sales = Gross Sales - discounts - refunds (delivered non-returned orders only)
 * - COGS = purchasePrice * unitsSold (never packaging, never unsold stock)
 * - Gross Profit = Net Sales - COGS
 * - Operating Costs = packaging + courier + return + extra expense + technical cost
 * - EBITDA = Gross Profit - Operating Costs
 * - Net Profit = EBITDA - VAT - tax
 * - Margin % = Net Profit / Net Sales * 100
 * - Return Cost % = Return Cost / Net Sales * 100
 * - Loss % = Loss Amount / Net Sales * 100 (when Net Profit < 0)
 */

export const DELIVERED_REVENUE_STATUSES = ['delivered'] as const;

export const UNPAID_RETURN_STATUSES = [
    'returned',
    'return_received',
    'return_missing',
    'returning',
    'partial_return',
    'refunded',
] as const;

export const PAID_RETURN_STATUS = 'paid_return' as const;

export interface AnalyticsDispatchPoint {
    id: string;
    name: string;
    dispatches: number; // integer >= 0
    returns: number; // integer >= 0 (<= dispatches ideally)
    returnCost: number; // BDT per returned parcel >= 0
}

export interface ProfitCalculatorInputs {
    purchasePrice: number; // BDT per unit
    sellingPrice: number; // BDT per unit
    packagingCost: number; // BDT per unit
    extraExpense: number; // BDT per unit
    technicalCost: number; // BDT per unit
    courierCost: number; // BDT per unit
    vatPercent: number; // % of Net Sales (0..100)
    taxPercent: number; // % of positive EBITDA (0..100)
    discountTotal?: number; // Total order discounts (BDT)
    refundTotal?: number; // Total refunds (BDT)
    dispatchPoints: AnalyticsDispatchPoint[];
}

export interface DispatchPointBreakdown {
    id: string;
    name: string;
    dispatches: number;
    returns: number;
    deliveredUnits: number;
    returnRatePercent: number | null;
    returnCostPerParcel: number;
    totalReturnCost: number;
    returnCostSharePercent: number | null;
}

export interface ProfitCalculatorResult {
    totalDispatches: number;
    totalReturns: number;
    unitsSold: number;
    grossSales: number;
    discounts: number;
    refunds: number;
    netSales: number;
    cogs: number;
    grossProfit: number;
    packagingTotal: number;
    courierTotal: number;
    returnCostTotal: number;
    extraExpenseTotal: number;
    technicalCostTotal: number;
    operatingCosts: number;
    ebitda: number;
    vatAmount: number;
    taxAmount: number;
    netProfit: number;
    lossAmount: number;
    marginPercent: number | null;
    returnCostPercent: number | null;
    lossPercent: number | null;
    perPoint: DispatchPointBreakdown[];
    warnings: string[];
    isValid: boolean;
    validationErrors: string[];
}

function sanitizeFiniteNonNeg(val: unknown): number {
    if (typeof val !== 'number' || !Number.isFinite(val)) return NaN;
    return val;
}

/**
 * Computes scenario Profit & Cost metrics with multi-dispatch return costs.
 */
export function calculateProfitAnalytics(inputs: ProfitCalculatorInputs): ProfitCalculatorResult {
    const validationErrors: string[] = [];
    const warnings: string[] = [];

    const scalarChecks: Array<[string, number]> = [
        ['Purchase price', sanitizeFiniteNonNeg(inputs.purchasePrice)],
        ['Selling price', sanitizeFiniteNonNeg(inputs.sellingPrice)],
        ['Packaging cost', sanitizeFiniteNonNeg(inputs.packagingCost)],
        ['Extra expense', sanitizeFiniteNonNeg(inputs.extraExpense)],
        ['Technical cost', sanitizeFiniteNonNeg(inputs.technicalCost)],
        ['Courier cost', sanitizeFiniteNonNeg(inputs.courierCost)],
        ['VAT %', sanitizeFiniteNonNeg(inputs.vatPercent)],
        ['Tax %', sanitizeFiniteNonNeg(inputs.taxPercent)],
    ];

    for (const [label, num] of scalarChecks) {
        if (!Number.isFinite(num) || num < 0) {
            validationErrors.push(`${label} must be a finite number >= 0.`);
        }
    }

    if (Number.isFinite(inputs.vatPercent) && inputs.vatPercent > 100) {
        validationErrors.push('VAT % cannot exceed 100%.');
    }
    if (Number.isFinite(inputs.taxPercent) && inputs.taxPercent > 100) {
        validationErrors.push('Tax % cannot exceed 100%.');
    }

    if (!Array.isArray(inputs.dispatchPoints) || inputs.dispatchPoints.length === 0) {
        validationErrors.push('At least one dispatch point is required.');
    }

    if (validationErrors.length > 0) {
        return {
            totalDispatches: 0,
            totalReturns: 0,
            unitsSold: 0,
            grossSales: 0,
            discounts: 0,
            refunds: 0,
            netSales: 0,
            cogs: 0,
            grossProfit: 0,
            packagingTotal: 0,
            courierTotal: 0,
            returnCostTotal: 0,
            extraExpenseTotal: 0,
            technicalCostTotal: 0,
            operatingCosts: 0,
            ebitda: 0,
            vatAmount: 0,
            taxAmount: 0,
            netProfit: 0,
            lossAmount: 0,
            marginPercent: null,
            returnCostPercent: null,
            lossPercent: null,
            perPoint: [],
            warnings: [],
            isValid: false,
            validationErrors,
        };
    }

    let totalDispatches = 0;
    let totalReturns = 0;
    let returnCostTotal = 0;

    const cleanPoints = inputs.dispatchPoints.map((pt, idx) => {
        const dispatches = Math.max(0, Math.floor(Number(pt.dispatches) || 0));
        const returns = Math.max(0, Math.floor(Number(pt.returns) || 0));
        const returnCost = Math.max(0, Number(pt.returnCost) || 0);
        const pointName = (pt.name || `Point ${idx + 1}`).trim();
        const deliveredUnits = Math.max(0, dispatches - returns);

        if (returns > dispatches) {
            warnings.push(`${pointName}: returns (${returns}) exceed dispatches (${dispatches}).`);
        }

        totalDispatches += dispatches;
        totalReturns += returns;
        const totalPointReturnCost = returns * returnCost;
        returnCostTotal += totalPointReturnCost;

        return {
            id: pt.id || `dp-${idx}`,
            name: pointName,
            dispatches,
            returns,
            deliveredUnits,
            returnRatePercent: dispatches > 0 ? (returns / dispatches) * 100 : null,
            returnCostPerParcel: returnCost,
            totalReturnCost: totalPointReturnCost,
        };
    });

    const unitsSold = cleanPoints.reduce((sum, pt) => sum + pt.deliveredUnits, 0);

    const perPoint: DispatchPointBreakdown[] = cleanPoints.map((pt) => ({
        ...pt,
        returnCostSharePercent:
            returnCostTotal > 0 ? (pt.totalReturnCost / returnCostTotal) * 100 : null,
    }));

    const grossSales = inputs.sellingPrice * unitsSold;
    const discounts = Math.max(0, Number(inputs.discountTotal) || 0);
    const refunds = Math.max(0, Number(inputs.refundTotal) || 0);
    const netSales = Math.max(0, grossSales - discounts - refunds);

    const cogs = inputs.purchasePrice * unitsSold;
    const grossProfit = netSales - cogs;

    const packagingTotal = inputs.packagingCost * unitsSold;
    const courierTotal = inputs.courierCost * unitsSold;
    const extraExpenseTotal = inputs.extraExpense * unitsSold;
    const technicalCostTotal = inputs.technicalCost * unitsSold;
    const operatingCosts =
        packagingTotal + courierTotal + returnCostTotal + extraExpenseTotal + technicalCostTotal;

    const ebitda = grossProfit - operatingCosts;
    const vatAmount = netSales * (inputs.vatPercent / 100);
    const taxAmount = Math.max(0, ebitda) * (inputs.taxPercent / 100);
    const netProfit = ebitda - vatAmount - taxAmount;
    const lossAmount = Math.max(0, -netProfit);

    const hasRevenue = netSales > 0;
    const marginPercent = hasRevenue ? (netProfit / netSales) * 100 : null;
    const returnCostPercent = hasRevenue ? (returnCostTotal / netSales) * 100 : null;
    const lossPercent = hasRevenue ? (lossAmount / netSales) * 100 : null;

    return {
        totalDispatches,
        totalReturns,
        unitsSold,
        grossSales,
        discounts,
        refunds,
        netSales,
        cogs,
        grossProfit,
        packagingTotal,
        courierTotal,
        returnCostTotal,
        extraExpenseTotal,
        technicalCostTotal,
        operatingCosts,
        ebitda,
        vatAmount,
        taxAmount,
        netProfit,
        lossAmount,
        marginPercent,
        returnCostPercent,
        lossPercent,
        perPoint,
        warnings,
        isValid: true,
        validationErrors: [],
    };
}

// ============================================================================
// REAL-ORDER PER-PRODUCT PROFITABILITY HELPERS
// ============================================================================

export interface UnpricedReturnEntry {
    dispatchPoint: string | null;
    share: number;
}

export interface ProductOrderAggregateRaw {
    productId: string;
    unitsSold: number;
    grossSales: number;
    discountTotal: number;
    actualCourierCost: number;
    missingCourierUnits: number;
    returnedUnits: number;
    paidReturnUnits: number;
    actualReturnCost: number;
    unpricedReturnEntries: UnpricedReturnEntry[];
}

export function formatVariantLabel(label?: string | null, mlValue?: string | null): string | null {
    const cleanLabel = typeof label === 'string' ? label.trim() : '';
    const cleanMl = typeof mlValue === 'string' ? mlValue.trim() : '';
    if (cleanLabel && cleanMl && cleanLabel.toLowerCase() !== cleanMl.toLowerCase()) {
        return `${cleanLabel} (${cleanMl})`;
    }
    return cleanLabel || cleanMl || null;
}

export interface ProductCostProfile {
    rowKey?: string;
    productId: string;
    sizeId?: string | null;
    sizeLabel?: string | null;
    productName: string;
    productImage: string | null;
    sku: string | null;
    sellingPrice: number;
    stockQuantity: number;
    purchasePrice: number | null;
    packagingCost: number;
    extraExpense: number;
    technicalCost: number;
    courierCost: number;
    vatPercent: number;
    taxPercent: number;
    returnCostOverride: number | null;
    dispatchPoints: AnalyticsDispatchPoint[];
}

export interface ProductProfitabilityRow {
    rowKey: string;
    productId: string;
    sizeId: string | null;
    sizeLabel: string | null;
    productName: string;
    productImage: string | null;
    sku: string | null;
    sellingPrice: number;
    stockQuantity: number;
    purchasePrice: number | null;
    costMissing: boolean;
    unitsSold: number;
    returnedUnits: number;
    paidReturnUnits: number;
    grossSales: number;
    discountTotal: number;
    netSales: number;
    cogs: number | null;
    grossProfit: number | null;
    packagingTotal: number;
    courierTotal: number;
    returnCostTotal: number;
    extraExpenseTotal: number;
    technicalCostTotal: number;
    operatingCosts: number;
    ebitda: number | null;
    vatAmount: number | null;
    taxAmount: number | null;
    netProfit: number | null;
    lossAmount: number | null;
    marginPercent: number | null;
    returnCostPercent: number | null;
    lossPercent: number | null;
}

export interface ProductProfitabilitySummary {
    totalProducts: number;
    costMissingCount: number;
    costedProductsCount: number;
    totalUnitsSold: number;
    totalReturnedUnits: number;
    totalPaidReturnUnits: number;
    totalNetSalesAll: number;
    costMissingNetSales: number;
    costedNetSales: number;
    totalCogs: number;
    totalGrossProfit: number;
    totalOperatingCosts: number;
    totalReturnCost: number;
    totalEbitda: number;
    totalVat: number;
    totalTax: number;
    totalNetProfit: number;
    totalLossAmount: number;
    overallMarginPercent: number | null;
    overallReturnCostPercent: number | null;
    overallLossPercent: number | null;
}

function resolveDispatchPointReturnRate(
    dispatchPointKey: string | null,
    dispatchPoints: AnalyticsDispatchPoint[],
    fallbackRate: number
): number {
    if (dispatchPointKey && dispatchPoints.length > 0) {
        const cleanKey = dispatchPointKey.trim().toLowerCase();
        const match = dispatchPoints.find(
            (pt) => pt.id.trim().toLowerCase() === cleanKey || pt.name.trim().toLowerCase() === cleanKey
        );
        if (match && Number.isFinite(match.returnCost) && match.returnCost >= 0) {
            return match.returnCost;
        }
    }
    return fallbackRate;
}

function computeDefaultReturnRate(profile: ProductCostProfile): number {
    if (
        profile.returnCostOverride !== null &&
        profile.returnCostOverride !== undefined &&
        Number.isFinite(profile.returnCostOverride) &&
        profile.returnCostOverride >= 0
    ) {
        return profile.returnCostOverride;
    }

    const points = profile.dispatchPoints || [];
    if (points.length === 0) return 0;

    const totalDispatches = points.reduce((sum, pt) => sum + Math.max(0, Number(pt.dispatches) || 0), 0);
    if (totalDispatches > 0) {
        return (
            points.reduce(
                (sum, pt) => sum + Math.max(0, Number(pt.dispatches) || 0) * Math.max(0, Number(pt.returnCost) || 0),
                0
            ) / totalDispatches
        );
    }

    return points.reduce((sum, pt) => sum + Math.max(0, Number(pt.returnCost) || 0), 0) / points.length;
}

/**
 * Computes real-order profitability for a single product.
 * Products with no purchase price are flagged `costMissing: true` with null profit metrics
 * and excluded from profit totals (never silently treated as 0 cost).
 */
export function computeProductProfitabilityRow(
    raw: ProductOrderAggregateRaw,
    profile: ProductCostProfile
): ProductProfitabilityRow {
    const unitsSold = Math.max(0, Number(raw.unitsSold) || 0);
    const grossSales = Math.max(0, Number(raw.grossSales) || 0);
    const discountTotal = Math.max(0, Number(raw.discountTotal) || 0);
    const netSales = Math.max(0, grossSales - discountTotal);

    const packagingTotal = profile.packagingCost * unitsSold;
    const courierTotal =
        Math.max(0, Number(raw.actualCourierCost) || 0) +
        profile.courierCost * Math.max(0, Number(raw.missingCourierUnits) || 0);

    const fallbackReturnRate = computeDefaultReturnRate(profile);
    let fallbackReturnCost = 0;
    for (const entry of raw.unpricedReturnEntries || []) {
        const share = Math.max(0, Number(entry.share) || 0);
        const rate = resolveDispatchPointReturnRate(entry.dispatchPoint, profile.dispatchPoints, fallbackReturnRate);
        fallbackReturnCost += rate * share;
    }

    const returnCostTotal = Math.max(0, Number(raw.actualReturnCost) || 0) + fallbackReturnCost;
    const extraExpenseTotal = profile.extraExpense * unitsSold;
    const technicalCostTotal = profile.technicalCost * unitsSold;
    const operatingCosts =
        packagingTotal + courierTotal + returnCostTotal + extraExpenseTotal + technicalCostTotal;

    const returnCostPercent = netSales > 0 ? (returnCostTotal / netSales) * 100 : null;

    const hasPurchasePrice =
        profile.purchasePrice !== null &&
        profile.purchasePrice !== undefined &&
        typeof profile.purchasePrice === 'number' &&
        Number.isFinite(profile.purchasePrice) &&
        profile.purchasePrice >= 0;

    const rowKey =
        profile.rowKey || (profile.sizeId ? `${profile.productId}:${profile.sizeId}` : profile.productId);
    const sizeId = profile.sizeId ?? null;
    const sizeLabel = profile.sizeLabel ?? null;

    if (!hasPurchasePrice) {
        return {
            rowKey,
            productId: profile.productId,
            sizeId,
            sizeLabel,
            productName: profile.productName,
            productImage: profile.productImage,
            sku: profile.sku,
            sellingPrice: profile.sellingPrice,
            stockQuantity: profile.stockQuantity,
            purchasePrice: null,
            costMissing: true,
            unitsSold,
            returnedUnits: Math.max(0, Number(raw.returnedUnits) || 0),
            paidReturnUnits: Math.max(0, Number(raw.paidReturnUnits) || 0),
            grossSales,
            discountTotal,
            netSales,
            cogs: null,
            grossProfit: null,
            packagingTotal,
            courierTotal,
            returnCostTotal,
            extraExpenseTotal,
            technicalCostTotal,
            operatingCosts,
            ebitda: null,
            vatAmount: null,
            taxAmount: null,
            netProfit: null,
            lossAmount: null,
            marginPercent: null,
            returnCostPercent,
            lossPercent: null,
        };
    }

    // COGS = purchase cost per unit * units actually SOLD (never unsold inventory)
    const cogs = (profile.purchasePrice as number) * unitsSold;
    const grossProfit = netSales - cogs;
    const ebitda = grossProfit - operatingCosts;
    const vatAmount = netSales * (profile.vatPercent / 100);
    const taxAmount = Math.max(0, ebitda) * (profile.taxPercent / 100);
    const netProfit = ebitda - vatAmount - taxAmount;
    const lossAmount = Math.max(0, -netProfit);

    const hasRevenue = netSales > 0;
    const marginPercent = hasRevenue ? (netProfit / netSales) * 100 : null;
    const lossPercent = hasRevenue ? (lossAmount / netSales) * 100 : null;

    return {
        rowKey,
        productId: profile.productId,
        sizeId,
        sizeLabel,
        productName: profile.productName,
        productImage: profile.productImage,
        sku: profile.sku,
        sellingPrice: profile.sellingPrice,
        stockQuantity: profile.stockQuantity,
        purchasePrice: profile.purchasePrice as number,
        costMissing: false,
        unitsSold,
        returnedUnits: Math.max(0, Number(raw.returnedUnits) || 0),
        paidReturnUnits: Math.max(0, Number(raw.paidReturnUnits) || 0),
        grossSales,
        discountTotal,
        netSales,
        cogs,
        grossProfit,
        packagingTotal,
        courierTotal,
        returnCostTotal,
        extraExpenseTotal,
        technicalCostTotal,
        operatingCosts,
        ebitda,
        vatAmount,
        taxAmount,
        netProfit,
        lossAmount,
        marginPercent,
        returnCostPercent,
        lossPercent,
    };
}

/**
 * Aggregates profitability totals across all products while strictly excluding
 * `costMissing` products from COGS, Gross Profit, EBITDA, VAT, Tax, and Net Profit totals.
 */
export function computeProfitabilitySummary(rows: ProductProfitabilityRow[]): ProductProfitabilitySummary {
    let costMissingCount = 0;
    let costedProductsCount = 0;
    let totalUnitsSold = 0;
    let totalReturnedUnits = 0;
    let totalPaidReturnUnits = 0;
    let totalNetSalesAll = 0;
    let costMissingNetSales = 0;
    let costedNetSales = 0;
    let totalCogs = 0;
    let totalGrossProfit = 0;
    let totalOperatingCosts = 0;
    let totalReturnCost = 0;
    let totalEbitda = 0;
    let totalVat = 0;
    let totalTax = 0;
    let totalNetProfit = 0;

    for (const row of rows) {
        totalUnitsSold += row.unitsSold;
        totalReturnedUnits += row.returnedUnits;
        totalPaidReturnUnits += row.paidReturnUnits;
        totalNetSalesAll += row.netSales;

        if (row.costMissing) {
            costMissingCount += 1;
            costMissingNetSales += row.netSales;
            continue;
        }

        costedProductsCount += 1;
        costedNetSales += row.netSales;
        totalCogs += row.cogs ?? 0;
        totalGrossProfit += row.grossProfit ?? 0;
        totalOperatingCosts += row.operatingCosts;
        totalReturnCost += row.returnCostTotal;
        totalEbitda += row.ebitda ?? 0;
        totalVat += row.vatAmount ?? 0;
        totalTax += row.taxAmount ?? 0;
        totalNetProfit += row.netProfit ?? 0;
    }

    const totalLossAmount = Math.max(0, -totalNetProfit);
    const hasCostedRevenue = costedNetSales > 0;

    return {
        totalProducts: rows.length,
        costMissingCount,
        costedProductsCount,
        totalUnitsSold,
        totalReturnedUnits,
        totalPaidReturnUnits,
        totalNetSalesAll,
        costMissingNetSales,
        costedNetSales,
        totalCogs,
        totalGrossProfit,
        totalOperatingCosts,
        totalReturnCost,
        totalEbitda,
        totalVat,
        totalTax,
        totalNetProfit,
        totalLossAmount,
        overallMarginPercent: hasCostedRevenue ? (totalNetProfit / costedNetSales) * 100 : null,
        overallReturnCostPercent: hasCostedRevenue ? (totalReturnCost / costedNetSales) * 100 : null,
        overallLossPercent: hasCostedRevenue ? (totalLossAmount / costedNetSales) * 100 : null,
    };
}

/**
 * Formats BDT monetary output or returns "—" when missing or non-finite.
 */
export function formatBdt(val: number | null | undefined): string {
    if (val === null || val === undefined || typeof val !== 'number' || !Number.isFinite(val)) {
        return '—';
    }
    const normalized = Math.abs(val) < 0.005 ? 0 : val;
    const formatted = Math.abs(normalized).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
    return normalized < 0 ? `-৳${formatted}` : `৳${formatted}`;
}

/**
 * Formats percentage output or returns "—" on divide-by-zero / null / non-finite.
 */
export function formatPct(val: number | null | undefined): string {
    if (val === null || val === undefined || typeof val !== 'number' || !Number.isFinite(val)) {
        return '—';
    }
    const normalized = Math.abs(val) < 0.005 ? 0 : val;
    return `${normalized.toFixed(2)}%`;
}

// ============================================================================
// DAILY ACTUAL SALES REGISTER (OFFLINE-STORE CASHBOOK STYLE)
// ============================================================================

export interface DailySaleInvoiceItem {
    orderId: string;
    orderNumber: string;
    customerName: string;
    paymentMethod: string;
    itemsCount: number;
    grossAmount: number;
    discountAmount: number;
    netAmount: number;
    deliveredAt: string;
}

export interface DailySalesRawBucket {
    dateKey: string; // YYYY-MM-DD (Asia/Dhaka)
    deliveredOrderCount: number;
    unitsSold: number;
    grossSales: number;
    discountTotal: number;
    codRevenue: number;
    onlineRevenue: number;
    actualCourierCost: number;
    missingCourierUnits: number;
    cogs: number | null;
    hasCostMissing: boolean;
    packagingTotal: number;
    extraExpenseTotal: number;
    technicalCostTotal: number;
    fallbackCourierTotal: number;
    returnedOrders: number;
    returnedUnits: number;
    paidReturnOrders: number;
    actualReturnCost: number;
    fallbackReturnCost: number;
    vatAmount: number | null;
    taxPercent: number;
    invoices: DailySaleInvoiceItem[];
}

export interface DailySalesRegisterRow {
    dateKey: string;
    deliveredOrderCount: number;
    unitsSold: number;
    grossSales: number;
    discountTotal: number;
    netSales: number;
    codRevenue: number;
    onlineRevenue: number;
    cogs: number | null;
    grossProfit: number | null;
    operatingCosts: number;
    returnCostTotal: number;
    ebitda: number | null;
    vatAmount: number | null;
    taxAmount: number | null;
    netProfit: number | null;
    marginPercent: number | null;
    returnCostPercent: number | null;
    returnedOrders: number;
    returnedUnits: number;
    paidReturnOrders: number;
    hasCostMissing: boolean;
    invoices: DailySaleInvoiceItem[];
}

/**
 * Computes a single day's realized sales ledger metrics from real delivered & returned orders.
 * Mirrors offline-store daily register closing math without estimates or projections.
 */
export function computeDailySalesRegisterRow(raw: DailySalesRawBucket): DailySalesRegisterRow {
    const netSales = Math.max(0, raw.grossSales - raw.discountTotal);
    const courierTotal = raw.actualCourierCost + raw.fallbackCourierTotal;
    const returnCostTotal = raw.actualReturnCost + raw.fallbackReturnCost;
    const operatingCosts =
        raw.packagingTotal +
        courierTotal +
        returnCostTotal +
        raw.extraExpenseTotal +
        raw.technicalCostTotal;

    const returnCostPercent = netSales > 0 ? (returnCostTotal / netSales) * 100 : null;

    if (raw.hasCostMissing || raw.cogs === null) {
        return {
            dateKey: raw.dateKey,
            deliveredOrderCount: raw.deliveredOrderCount,
            unitsSold: raw.unitsSold,
            grossSales: raw.grossSales,
            discountTotal: raw.discountTotal,
            netSales,
            codRevenue: raw.codRevenue,
            onlineRevenue: raw.onlineRevenue,
            cogs: null,
            grossProfit: null,
            operatingCosts,
            returnCostTotal,
            ebitda: null,
            vatAmount: null,
            taxAmount: null,
            netProfit: null,
            marginPercent: null,
            returnCostPercent,
            returnedOrders: raw.returnedOrders,
            returnedUnits: raw.returnedUnits,
            paidReturnOrders: raw.paidReturnOrders,
            hasCostMissing: true,
            invoices: raw.invoices,
        };
    }

    const grossProfit = netSales - raw.cogs;
    const ebitda = grossProfit - operatingCosts;
    const vatAmount = raw.vatAmount ?? 0;
    const taxAmount = Math.max(0, ebitda) * (raw.taxPercent / 100);
    const netProfit = ebitda - vatAmount - taxAmount;
    const marginPercent = netSales > 0 ? (netProfit / netSales) * 100 : null;

    return {
        dateKey: raw.dateKey,
        deliveredOrderCount: raw.deliveredOrderCount,
        unitsSold: raw.unitsSold,
        grossSales: raw.grossSales,
        discountTotal: raw.discountTotal,
        netSales,
        codRevenue: raw.codRevenue,
        onlineRevenue: raw.onlineRevenue,
        cogs: raw.cogs,
        grossProfit,
        operatingCosts,
        returnCostTotal,
        ebitda,
        vatAmount,
        taxAmount,
        netProfit,
        marginPercent,
        returnCostPercent,
        returnedOrders: raw.returnedOrders,
        returnedUnits: raw.returnedUnits,
        paidReturnOrders: raw.paidReturnOrders,
        hasCostMissing: false,
        invoices: raw.invoices,
    };
}

function escapeCsvCell(val: string | number): string {
    const str = String(val);
    if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

/**
 * Generates RFC-4180 CSV export for the Daily Actual Sales Register.
 */
export function buildDailySalesCsv(rows: DailySalesRegisterRow[]): string {
    const headers = [
        'Date',
        'Delivered Orders',
        'Units Sold',
        'Gross Sales (BDT)',
        'Discounts (BDT)',
        'Net Sales (BDT)',
        'COD Sales (BDT)',
        'Online Sales (BDT)',
        'COGS (BDT)',
        'Gross Profit (BDT)',
        'Operating Costs (BDT)',
        'Return Cost (BDT)',
        'EBITDA (BDT)',
        'VAT (BDT)',
        'Tax (BDT)',
        'Net Profit (BDT)',
        'Margin %',
        'Unpaid Returns',
        'Paid Returns',
    ];

    const fmtNum = (n: number | null) => (n === null || !Number.isFinite(n) ? '' : n.toFixed(2));

    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const r of rows) {
        lines.push(
            [
                r.dateKey,
                r.deliveredOrderCount,
                r.unitsSold,
                fmtNum(r.grossSales),
                fmtNum(r.discountTotal),
                fmtNum(r.netSales),
                fmtNum(r.codRevenue),
                fmtNum(r.onlineRevenue),
                fmtNum(r.cogs),
                fmtNum(r.grossProfit),
                fmtNum(r.operatingCosts),
                fmtNum(r.returnCostTotal),
                fmtNum(r.ebitda),
                fmtNum(r.vatAmount),
                fmtNum(r.taxAmount),
                fmtNum(r.netProfit),
                fmtNum(r.marginPercent),
                r.returnedOrders,
                r.paidReturnOrders,
            ]
                .map(escapeCsvCell)
                .join(',')
        );
    }

    return lines.join('\r\n');
}

export type DailyChartRange = 'all' | '15d' | '30d' | '60d';

export interface DailyChartPoint {
    isoDate: string;
    date: string;
    revenue: number;
    count: number;
}

/**
 * Formats a YYYY-MM-DD calendar date key into a short label (e.g. "Dec 7").
 */
export function formatShortDhakaDate(isoDate: string): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
        return isoDate;
    }
    const parsed = new Date(`${isoDate}T12:00:00Z`);
    if (Number.isNaN(parsed.getTime())) {
        return isoDate;
    }
    return parsed.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
    });
}

/**
 * Builds the series for the Daily Actual Sales bar chart from real delivered sales.
 * - 'all': chronological active sale days across all history.
 * - '15d' | '30d' | '60d': continuous calendar days ending on todayIsoDate (Asia/Dhaka).
 */
export function buildDailySalesChartSeries(
    allDailySales: DailyChartPoint[],
    range: DailyChartRange,
    todayIsoDate: string
): DailyChartPoint[] {
    const sorted = [...allDailySales]
        .map((pt) => ({
            isoDate: pt.isoDate,
            date: pt.date && pt.date.trim() ? pt.date : formatShortDhakaDate(pt.isoDate),
            revenue: Number(pt.revenue) || 0,
            count: Number(pt.count) || 0,
        }))
        .sort((a, b) => a.isoDate.localeCompare(b.isoDate));

    if (range === 'all') {
        return sorted;
    }

    const days = range === '60d' ? 60 : range === '30d' ? 30 : 15;
    const byIso = new Map<string, DailyChartPoint>();
    for (const pt of sorted) {
        byIso.set(pt.isoDate, pt);
    }

    let anchor = /^\d{4}-\d{2}-\d{2}$/.test(todayIsoDate)
        ? new Date(`${todayIsoDate}T12:00:00Z`)
        : new Date();
    if (Number.isNaN(anchor.getTime())) {
        anchor = new Date();
    }
    const anchorUtcNoon = Date.UTC(
        anchor.getUTCFullYear(),
        anchor.getUTCMonth(),
        anchor.getUTCDate(),
        12,
        0,
        0
    );

    const series: DailyChartPoint[] = [];
    for (let i = days - 1; i >= 0; i--) {
        const d = new Date(anchorUtcNoon - i * 86_400_000);
        const isoDate = d.toISOString().slice(0, 10);
        const existing = byIso.get(isoDate);
        series.push(
            existing ?? {
                isoDate,
                date: formatShortDhakaDate(isoDate),
                revenue: 0,
                count: 0,
            }
        );
    }
    return series;
}

export interface ProductSalesSliceInput {
    productId: string;
    productName: string;
    revenue: number;
    units: number;
    orderCount: number;
}

export interface ProductSalesPieSlice extends ProductSalesSliceInput {
    value: number;
    sharePercent: number;
    startAngle: number;
    endAngle: number;
    color: string;
    isOther?: boolean;
}

export const PRODUCT_PIE_PALETTE = [
    '#d4a017',
    '#3b82f6',
    '#22c55e',
    '#a855f7',
    '#f97316',
    '#06b6d4',
    '#ec4899',
    '#84cc16',
] as const;

/**
 * Builds normalized SVG donut/pie slices sorted by revenue or units sold.
 * Aggregates tail products beyond `maxSlices` into an "Other Products" slice.
 */
export function buildProductSalesPieSlices(
    items: ProductSalesSliceInput[],
    metric: 'revenue' | 'units',
    maxSlices = 7
): ProductSalesPieSlice[] {
    const safeMax = Math.max(2, Math.floor(maxSlices));
    const normalized = items
        .map((item) => {
            const revenue = Number.isFinite(Number(item.revenue)) ? Math.max(0, Number(item.revenue)) : 0;
            const units = Number.isFinite(Number(item.units)) ? Math.max(0, Number(item.units)) : 0;
            const orderCount = Number.isFinite(Number(item.orderCount)) ? Math.max(0, Number(item.orderCount)) : 0;
            return {
                productId: String(item.productId || item.productName || 'unknown'),
                productName: String(item.productName || 'Unnamed Product'),
                revenue,
                units,
                orderCount,
                value: metric === 'revenue' ? revenue : units,
                isOther: false,
            };
        })
        .filter((item) => item.value > 0)
        .sort((a, b) => b.value - a.value || a.productName.localeCompare(b.productName));

    if (normalized.length === 0) {
        return [];
    }

    const grouped =
        normalized.length > safeMax
            ? [
                  ...normalized.slice(0, safeMax - 1),
                  normalized.slice(safeMax - 1).reduce(
                      (acc, cur) => ({
                          productId: '__other__',
                          productName: 'Other Products',
                          revenue: acc.revenue + cur.revenue,
                          units: acc.units + cur.units,
                          orderCount: acc.orderCount + cur.orderCount,
                          value: acc.value + cur.value,
                          isOther: true,
                      }),
                      {
                          productId: '__other__',
                          productName: 'Other Products',
                          revenue: 0,
                          units: 0,
                          orderCount: 0,
                          value: 0,
                          isOther: true,
                      }
                  ),
              ]
            : normalized;

    const totalValue = grouped.reduce((sum, item) => sum + item.value, 0);
    if (totalValue <= 0) {
        return [];
    }

    let cursor = 0;
    return grouped.map((item, idx) => {
        const sharePercent = (item.value / totalValue) * 100;
        const sweep = (item.value / totalValue) * 360;
        const startAngle = cursor;
        const endAngle = idx === grouped.length - 1 ? 360 : cursor + sweep;
        cursor = endAngle;

        return {
            productId: item.productId,
            productName: item.productName,
            revenue: item.revenue,
            units: item.units,
            orderCount: item.orderCount,
            value: item.value,
            sharePercent,
            startAngle,
            endAngle,
            color: item.isOther ? '#94a3b8' : PRODUCT_PIE_PALETTE[idx % PRODUCT_PIE_PALETTE.length],
            ...(item.isOther ? { isOther: true } : {}),
        };
    });
}

function polarToCartesian(cx: number, cy: number, radius: number, angleDeg: number): { x: number; y: number } {
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    return {
        x: cx + radius * Math.cos(rad),
        y: cy + radius * Math.sin(rad),
    };
}

/**
 * Generates an SVG path for a donut/pie wedge (0° at 12 o'clock, clockwise).
 */
export function describePieArcPath(
    cx: number,
    cy: number,
    outerRadius: number,
    innerRadius: number,
    startAngleDeg: number,
    endAngleDeg: number
): string {
    const rOut = Math.max(0, outerRadius);
    const rIn = Math.max(0, Math.min(innerRadius, rOut));
    const span = Math.max(0, endAngleDeg - startAngleDeg);

    if (span >= 359.99) {
        const outerTop = polarToCartesian(cx, cy, rOut, 0);
        const outerBottom = polarToCartesian(cx, cy, rOut, 180);
        const outerRing = [
            `M ${outerTop.x.toFixed(3)} ${outerTop.y.toFixed(3)}`,
            `A ${rOut} ${rOut} 0 1 1 ${outerBottom.x.toFixed(3)} ${outerBottom.y.toFixed(3)}`,
            `A ${rOut} ${rOut} 0 1 1 ${outerTop.x.toFixed(3)} ${outerTop.y.toFixed(3)}`,
            'Z',
        ].join(' ');
        if (rIn <= 0) {
            return outerRing;
        }
        const innerTop = polarToCartesian(cx, cy, rIn, 0);
        const innerBottom = polarToCartesian(cx, cy, rIn, 180);
        const innerRing = [
            `M ${innerTop.x.toFixed(3)} ${innerTop.y.toFixed(3)}`,
            `A ${rIn} ${rIn} 0 1 0 ${innerBottom.x.toFixed(3)} ${innerBottom.y.toFixed(3)}`,
            `A ${rIn} ${rIn} 0 1 0 ${innerTop.x.toFixed(3)} ${innerTop.y.toFixed(3)}`,
            'Z',
        ].join(' ');
        return `${outerRing} ${innerRing}`;
    }

    const outerStart = polarToCartesian(cx, cy, rOut, startAngleDeg);
    const outerEnd = polarToCartesian(cx, cy, rOut, endAngleDeg);
    const largeArc = span > 180 ? 1 : 0;

    if (rIn <= 0) {
        return [
            `M ${cx.toFixed(3)} ${cy.toFixed(3)}`,
            `L ${outerStart.x.toFixed(3)} ${outerStart.y.toFixed(3)}`,
            `A ${rOut} ${rOut} 0 ${largeArc} 1 ${outerEnd.x.toFixed(3)} ${outerEnd.y.toFixed(3)}`,
            'Z',
        ].join(' ');
    }

    const innerStart = polarToCartesian(cx, cy, rIn, startAngleDeg);
    const innerEnd = polarToCartesian(cx, cy, rIn, endAngleDeg);

    return [
        `M ${outerStart.x.toFixed(3)} ${outerStart.y.toFixed(3)}`,
        `A ${rOut} ${rOut} 0 ${largeArc} 1 ${outerEnd.x.toFixed(3)} ${outerEnd.y.toFixed(3)}`,
        `L ${innerEnd.x.toFixed(3)} ${innerEnd.y.toFixed(3)}`,
        `A ${rIn} ${rIn} 0 ${largeArc} 0 ${innerStart.x.toFixed(3)} ${innerStart.y.toFixed(3)}`,
        'Z',
    ].join(' ');
}
