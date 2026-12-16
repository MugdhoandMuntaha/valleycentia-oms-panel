/**
 * Pure, dependency-free Cost & Profit Calculation Engine for ValleyCentia OMS
 * All monetary values are in Bangladeshi Taka (BDT).
 * Costs other than return are PER UNIT.
 */

// ============================================================================
// CONSTANTS & ASSUMPTIONS
// ============================================================================

export const COSTING_ASSUMPTIONS = {
    CURRENCY: 'BDT',
    MIN_DISPATCH_POINTS: 1,
    MAX_DISPATCH_POINTS: 10,
    DEFAULT_VAT_PERCENT: 5,
    DEFAULT_TAX_PERCENT: 10,
    DEFAULT_SELLING_PRICE_INCLUDES_VAT: true,
    MAX_PERCENT: 100,
    MIN_PERCENT: 0,
} as const;

// ============================================================================
// TYPES & INTERFACES
// ============================================================================

export interface DispatchPointInput {
    id: string;
    name: string;
    dispatches: number; // Non-negative integer
    returns?: number; // Non-negative integer (returned parcels)
    returnCost: number; // Non-negative number (BDT per unit)
}

export interface CalculatorInputs {
    purchasePrice: number;
    sellingPrice: number;
    packagingCost: number;
    adCost?: number;
    extraExpense: number;
    technicalCost: number;
    courierCost: number;
    vatPercent: number;
    taxPercent: number;
    sellingPriceIncludesVat: boolean;
    dispatchPoints: DispatchPointInput[];
}

export interface DispatchPointOutput {
    id: string;
    name: string;
    dispatches: number;
    sharePercent: number; // % of total dispatches
    returnCost: number; // BDT per unit
    returnCostTotal: number; // dispatches * returnCost
    returnCostSharePercent: number; // % of returnCostTotal
    ebitdaContribution: number; // dispatches * (netUnitPrice - purchase - packaging - courier - extra - tech - returnCost)
}

export interface CalculationResult {
    // Volume & Unit Price
    units: number;
    netUnitPrice: number;
    sellingPriceIncludesVat: boolean;

    // Monetary Totals
    revenue: number;
    vatAmount: number; // Pass-through information only
    cogs: number;
    grossProfit: number;
    returnCostTotal: number;
    blendedReturnCostPerUnit: number | null;
    operatingExpenses: number;
    ebitda: number;
    tax: number;
    netProfit: number;
    lossAmount: number;

    // Margin & Ratio Percentages (null when revenue <= 0 or units === 0)
    grossMarginPercent: number | null;
    ebitdaMarginPercent: number | null;
    netMarginPercent: number | null; // Headline Margin %
    returnCostPercent: number | null;
    lossPercent: number | null;

    // Per-Point Breakdowns
    perPoint: DispatchPointOutput[];

    // Validation / State flags
    isValid: boolean;
    isLoss: boolean;
    isZeroUnits: boolean;
    validationErrors?: string[];
}

export interface PerUnitCalculationResult {
    revenue: number | null;
    cogs: number | null;
    grossProfit: number | null;
    returnCost: number | null; // blended return cost per unit
    operatingExpenses: number | null;
    ebitda: number | null;
    tax: number | null;
    netProfit: number | null;
    lossAmount: number | null;

    // Percentages are unchanged from parent
    grossMarginPercent: number | null;
    ebitdaMarginPercent: number | null;
    netMarginPercent: number | null;
    returnCostPercent: number | null;
    lossPercent: number | null;
}

// ============================================================================
// VALIDATION HELPER
// ============================================================================

export function validateCalculatorInputs(inputs: CalculatorInputs): { isValid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (typeof inputs.purchasePrice !== 'number' || !Number.isFinite(inputs.purchasePrice) || inputs.purchasePrice < 0) {
        errors.push('Purchase price must be a non-negative finite number.');
    }
    if (typeof inputs.sellingPrice !== 'number' || !Number.isFinite(inputs.sellingPrice) || inputs.sellingPrice < 0) {
        errors.push('Selling price must be a non-negative finite number.');
    }
    if (typeof inputs.packagingCost !== 'number' || !Number.isFinite(inputs.packagingCost) || inputs.packagingCost < 0) {
        errors.push('Packaging cost must be a non-negative finite number.');
    }
    if (typeof inputs.extraExpense !== 'number' || !Number.isFinite(inputs.extraExpense) || inputs.extraExpense < 0) {
        errors.push('Extra expense must be a non-negative finite number.');
    }
    if (typeof inputs.technicalCost !== 'number' || !Number.isFinite(inputs.technicalCost) || inputs.technicalCost < 0) {
        errors.push('Technical cost must be a non-negative finite number.');
    }
    if (typeof inputs.courierCost !== 'number' || !Number.isFinite(inputs.courierCost) || inputs.courierCost < 0) {
        errors.push('Courier cost must be a non-negative finite number.');
    }
    if (inputs.adCost !== undefined && (typeof inputs.adCost !== 'number' || !Number.isFinite(inputs.adCost) || inputs.adCost < 0)) {
        errors.push('Ad cost must be a non-negative finite number.');
    }
    if (typeof inputs.vatPercent !== 'number' || !Number.isFinite(inputs.vatPercent) || inputs.vatPercent < 0 || inputs.vatPercent > 100) {
        errors.push('VAT percent must be between 0 and 100.');
    }
    if (typeof inputs.taxPercent !== 'number' || !Number.isFinite(inputs.taxPercent) || inputs.taxPercent < 0 || inputs.taxPercent > 100) {
        errors.push('Tax percent must be between 0 and 100.');
    }

    if (!Array.isArray(inputs.dispatchPoints) || inputs.dispatchPoints.length < COSTING_ASSUMPTIONS.MIN_DISPATCH_POINTS) {
        errors.push(`At least ${COSTING_ASSUMPTIONS.MIN_DISPATCH_POINTS} dispatch point is required.`);
    } else if (inputs.dispatchPoints.length > COSTING_ASSUMPTIONS.MAX_DISPATCH_POINTS) {
        errors.push(`Maximum of ${COSTING_ASSUMPTIONS.MAX_DISPATCH_POINTS} dispatch points allowed.`);
    } else {
        const seenIds = new Set<string>();
        for (let i = 0; i < inputs.dispatchPoints.length; i++) {
            const pt = inputs.dispatchPoints[i];
            const cleanId = typeof pt.id === 'string' ? pt.id.trim() : '';
            if (!cleanId) {
                errors.push(`Dispatch point at index ${i} is missing an id.`);
            } else if (seenIds.has(cleanId)) {
                errors.push(`Duplicate dispatch point id: ${cleanId}.`);
            } else {
                seenIds.add(cleanId);
            }

            if (typeof pt.dispatches !== 'number' || !Number.isFinite(pt.dispatches) || !Number.isInteger(pt.dispatches) || pt.dispatches < 0) {
                errors.push(`Point "${pt.name || cleanId || i}" dispatches must be a non-negative integer.`);
            }
            if (typeof pt.returnCost !== 'number' || !Number.isFinite(pt.returnCost) || pt.returnCost < 0) {
                errors.push(`Point "${pt.name || cleanId || i}" return cost must be a non-negative finite number.`);
            }
        }
    }

    return { isValid: errors.length === 0, errors };
}

// ============================================================================
// CORE CALCULATION ENGINE
// ============================================================================

/**
 * Calculates complete Cost & Profit metrics from provided inputs.
 * Pure, deterministic, zero-dependency.
 */
export function calculateCosting(inputs: CalculatorInputs): CalculationResult {
    const validation = validateCalculatorInputs(inputs);
    if (!validation.isValid) {
        return createInvalidResult(validation.errors);
    }

    const {
        purchasePrice,
        sellingPrice,
        packagingCost,
        adCost = 0,
        extraExpense,
        technicalCost,
        courierCost,
        vatPercent,
        taxPercent,
        sellingPriceIncludesVat,
        dispatchPoints,
    } = inputs;

    // 1. Total units = sum of all dispatch points' dispatches
    let units = 0;
    for (const pt of dispatchPoints) {
        units += pt.dispatches;
    }

    // 2. Net unit selling price (VAT is pass-through, never a cost)
    // Formula: netUnitPrice = sellingPriceIncludesVat ? sellingPrice / (1 + vat/100) : sellingPrice
    const netUnitPrice = sellingPriceIncludesVat
        ? (vatPercent > 0 ? sellingPrice / (1 + vatPercent / 100) : sellingPrice)
        : sellingPrice;

    // 3. Revenue = netUnitPrice * units
    const revenue = netUnitPrice * units;

    // 4. VAT Amount (pass-through info only)
    // Formula: (sellingPriceIncludesVat ? sellingPrice - netUnitPrice : sellingPrice * vat/100) * units
    const vatAmount = (sellingPriceIncludesVat
        ? (sellingPrice - netUnitPrice)
        : (sellingPrice * vatPercent / 100)) * units;

    // 5. Cost of Goods Sold (COGS) = (purchasePrice + packagingCost) * units
    const cogs = (purchasePrice + packagingCost) * units;

    // 6. Gross Profit = revenue - cogs
    const grossProfit = revenue - cogs;

    // 7. Return Costs across dispatch points
    let returnCostTotal = 0;
    for (const pt of dispatchPoints) {
        returnCostTotal += pt.dispatches * pt.returnCost;
    }

    const blendedReturnCostPerUnit = units > 0 ? returnCostTotal / units : null;

    // 8. Operating Expenses = (courierCost + adCost + extraExpense + technicalCost) * units + returnCostTotal
    const operatingExpenses = (courierCost + adCost + extraExpense + technicalCost) * units + returnCostTotal;

    // 9. EBITDA = grossProfit - operatingExpenses
    const ebitda = grossProfit - operatingExpenses;

    // 10. Tax = max(0, ebitda) * taxPercent/100 (No tax on a loss)
    const tax = Math.max(0, ebitda) * (taxPercent / 100);

    // 11. Net Profit = ebitda - tax
    const netProfit = ebitda - tax;

    // 12. Loss Amount = max(0, -netProfit)
    const lossAmount = Math.max(0, -netProfit);

    // 13. Percentage Metrics (null if revenue <= 0 or units === 0)
    const hasRevenue = revenue > 0 && units > 0;
    const grossMarginPercent = hasRevenue ? (grossProfit / revenue) * 100 : null;
    const ebitdaMarginPercent = hasRevenue ? (ebitda / revenue) * 100 : null;
    const netMarginPercent = hasRevenue ? (netProfit / revenue) * 100 : null;
    const returnCostPercent = hasRevenue ? (returnCostTotal / revenue) * 100 : null;
    const lossPercent = hasRevenue ? (lossAmount / revenue) * 100 : null;

    // 14. Per-Point Breakdown
    // ebitdaContribution = dispatches * (netUnitPrice - purchasePrice - packagingCost - courierCost - adCost - extraExpense - technicalCost - point.returnCost)
    // The sum of ebitdaContribution must equal ebitda.
    const unitMarginBeforeReturn = netUnitPrice - purchasePrice - packagingCost - courierCost - adCost - extraExpense - technicalCost;

    const perPoint: DispatchPointOutput[] = dispatchPoints.map((pt) => {
        const pointReturnTotal = pt.dispatches * pt.returnCost;
        const sharePercent = units > 0 ? (pt.dispatches / units) * 100 : 0;
        const returnCostSharePercent = returnCostTotal > 0 ? (pointReturnTotal / returnCostTotal) * 100 : 0;
        const ebitdaContribution = pt.dispatches * (unitMarginBeforeReturn - pt.returnCost);

        return {
            id: pt.id,
            name: pt.name,
            dispatches: pt.dispatches,
            sharePercent,
            returnCost: pt.returnCost,
            returnCostTotal: pointReturnTotal,
            returnCostSharePercent,
            ebitdaContribution,
        };
    });

    return {
        units,
        netUnitPrice,
        sellingPriceIncludesVat,
        revenue,
        vatAmount,
        cogs,
        grossProfit,
        returnCostTotal,
        blendedReturnCostPerUnit,
        operatingExpenses,
        ebitda,
        tax,
        netProfit,
        lossAmount,
        grossMarginPercent,
        ebitdaMarginPercent,
        netMarginPercent,
        returnCostPercent,
        lossPercent,
        perPoint,
        isValid: true,
        isLoss: netProfit < 0,
        isZeroUnits: units === 0,
    };
}

/**
 * Converts a total CalculationResult into a Per-Unit result (used by the product table).
 * Percentages remain unchanged.
 */
export function perUnit(result: CalculationResult): PerUnitCalculationResult {
    if (!result.isValid || result.units === 0) {
        return {
            revenue: null,
            cogs: null,
            grossProfit: null,
            returnCost: null,
            operatingExpenses: null,
            ebitda: null,
            tax: null,
            netProfit: null,
            lossAmount: null,
            grossMarginPercent: null,
            ebitdaMarginPercent: null,
            netMarginPercent: null,
            returnCostPercent: null,
            lossPercent: null,
        };
    }

    const u = result.units;
    return {
        revenue: result.revenue / u,
        cogs: result.cogs / u,
        grossProfit: result.grossProfit / u,
        returnCost: result.blendedReturnCostPerUnit,
        operatingExpenses: result.operatingExpenses / u,
        ebitda: result.ebitda / u,
        tax: result.tax / u,
        netProfit: result.netProfit / u,
        lossAmount: result.lossAmount / u,
        grossMarginPercent: result.grossMarginPercent,
        ebitdaMarginPercent: result.ebitdaMarginPercent,
        netMarginPercent: result.netMarginPercent,
        returnCostPercent: result.returnCostPercent,
        lossPercent: result.lossPercent,
    };
}

/**
 * Creates a zero-units or invalid result shell
 */
function createInvalidResult(errors: string[]): CalculationResult {
    return {
        units: 0,
        netUnitPrice: 0,
        sellingPriceIncludesVat: true,
        revenue: 0,
        vatAmount: 0,
        cogs: 0,
        grossProfit: 0,
        returnCostTotal: 0,
        blendedReturnCostPerUnit: null,
        operatingExpenses: 0,
        ebitda: 0,
        tax: 0,
        netProfit: 0,
        lossAmount: 0,
        grossMarginPercent: null,
        ebitdaMarginPercent: null,
        netMarginPercent: null,
        returnCostPercent: null,
        lossPercent: null,
        perPoint: [],
        isValid: false,
        isLoss: false,
        isZeroUnits: true,
        validationErrors: errors,
    };
}

// ============================================================================
// PRODUCT ROW INTERFACE & PURE FILTER/SORT HELPERS
// ============================================================================

export interface ProductCostRow {
    rowKey?: string;
    productId: string;
    sizeId?: string | null;
    sizeLabel?: string | null;
    productName: string;
    productImage: string | null;
    sku: string | null;
    variantsDiffer: boolean;
    sellingPrice: number;
    purchasePrice: number | null;
    packagingCost: number;
    adCost?: number;
    extraExpense: number;
    technicalCost: number;
    courierCost: number;
    vatPercent: number;
    taxPercent: number;
    sellingPriceIncludesVat: boolean;
    returnCostOverride: number | null;
    hasReturnOverride: boolean;
    blendedReturnCost: number | null;
    status: 'profitable' | 'loss' | 'cost_missing' | 'price_missing';
    outputs: PerUnitCalculationResult;
    updatedAt?: string | null;
    updatedBy?: string | null;
}

/**
 * Pure filter function for product cost rows
 */
export function filterProductCostRows(
    rows: ProductCostRow[],
    search?: string,
    filter: 'all' | 'profitable' | 'loss' | 'cost_missing' | 'price_missing' = 'all'
): ProductCostRow[] {
    let result = rows;

    if (filter && filter !== 'all') {
        result = result.filter((r) => r.status === filter);
    }

    if (search && search.trim()) {
        const query = search.trim().toLowerCase();
        result = result.filter(
            (r) =>
                r.productName.toLowerCase().includes(query) ||
                (r.sizeLabel && r.sizeLabel.toLowerCase().includes(query)) ||
                (r.sku && r.sku.toLowerCase().includes(query))
        );
    }

    return result;
}

/**
 * Pure sort function for product cost rows
 */
function extractNumericSortValue(row: ProductCostRow, sortField: string): number | null {
    switch (sortField) {
        case 'sellingPrice':
            return row.sellingPrice;
        case 'purchasePrice':
            return row.purchasePrice ?? null;
        case 'revenue':
            return row.outputs.revenue ?? null;
        case 'grossProfit':
            return row.outputs.grossProfit ?? null;
        case 'ebitda':
            return row.outputs.ebitda ?? null;
        case 'netProfit':
            return row.outputs.netProfit ?? null;
        case 'returnCost':
            return row.outputs.returnCost ?? row.blendedReturnCost ?? null;
        case 'returnCostPercent':
            return row.outputs.returnCostPercent ?? null;
        case 'marginPercent':
            return row.outputs.netMarginPercent ?? null;
        case 'lossAmount':
            return row.outputs.lossAmount ?? null;
        default:
            return null;
    }
}

export function sortProductCostRows(
    rows: ProductCostRow[],
    sortField = 'name',
    order: 'asc' | 'desc' = 'asc'
): ProductCostRow[] {
    const sorted = [...rows];
    const modifier = order === 'desc' ? -1 : 1;

    const numericFields = new Set([
        'sellingPrice',
        'purchasePrice',
        'revenue',
        'grossProfit',
        'ebitda',
        'netProfit',
        'returnCost',
        'returnCostPercent',
        'marginPercent',
        'lossAmount',
    ]);

    sorted.sort((a, b) => {
        const cmpNameAndSize = (x: ProductCostRow, y: ProductCostRow) => {
            const cmp = x.productName.localeCompare(y.productName);
            if (cmp !== 0) return cmp;
            return (x.sizeLabel || '').localeCompare(y.sizeLabel || '');
        };

        if (!numericFields.has(sortField)) {
            return modifier * cmpNameAndSize(a, b);
        }

        const valA = extractNumericSortValue(a, sortField);
        const valB = extractNumericSortValue(b, sortField);

        // Always keep missing (null) numeric values at the bottom in both asc & desc
        if (valA === null && valB === null) return cmpNameAndSize(a, b);
        if (valA === null) return 1;
        if (valB === null) return -1;

        if (valA < valB) return -1 * modifier;
        if (valA > valB) return 1 * modifier;
        return cmpNameAndSize(a, b);
    });

    return sorted;
}

// ============================================================================
// FORMATTING HELPERS
// ============================================================================

/**
 * Formats a currency number with 2 decimals (half-up) and comma separators, or "-" if null/undefined/non-finite.
 */
export function formatMoney(val: number | null | undefined, prefix = '৳'): string {
    if (val === null || val === undefined || typeof val !== 'number' || !Number.isFinite(val)) {
        return '-';
    }
    const normalized = Math.abs(val) < 0.005 ? 0 : val;
    const formatted = Math.abs(normalized).toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
    if (normalized < 0) {
        return `-${prefix}${formatted}`;
    }
    return `${prefix}${formatted}`;
}

/**
 * Formats a percentage number with 2 decimals, or "-" if null/undefined/non-finite.
 */
export function formatPercent(val: number | null | undefined): string {
    if (val === null || val === undefined || typeof val !== 'number' || !Number.isFinite(val)) {
        return '-';
    }
    const normalized = Math.abs(val) < 0.005 ? 0 : val;
    return `${normalized.toFixed(2)}%`;
}
