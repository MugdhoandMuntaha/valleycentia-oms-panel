import type {
    FixedCostBasis,
    MarketingCostBasis,
    OrderFunnelBreakdown,
    OrderProfitInputs,
    OrderProfitResult,
    OrderQuantityMode,
    ProfitCalculationPolicy,
    ProfitabilityStatus,
} from './profitCalculator.types';

export const DEFAULT_PROFIT_POLICY: ProfitCalculationPolicy = {
    marketingCostBasis: 'per_unit',
    fixedCostBasis: 'all_dispatched',
};

type MarketingCostStrategy = (marketingCost: number, funnel: OrderFunnelBreakdown) => number;
type FixedCostStrategy = (fixedCostPerUnit: number, funnel: OrderFunnelBreakdown) => number;

const MARKETING_COST_STRATEGIES: Record<MarketingCostBasis, MarketingCostStrategy> = {
    per_unit: (marketingCost, funnel) => funnel.deliveredUnits * marketingCost,
    per_order: (marketingCost, funnel) => funnel.totalNeededOrders * marketingCost,
    total: (marketingCost) => marketingCost,
};

const FIXED_COST_STRATEGIES: Record<FixedCostBasis, FixedCostStrategy> = {
    all_dispatched: (fixedCostPerUnit, funnel) => funnel.dispatchedOrders * fixedCostPerUnit,
    delivered_only: (fixedCostPerUnit, funnel) => funnel.deliveredUnits * fixedCostPerUnit,
};

function roundCurrency(val: number): number {
    return Math.round((val + Number.EPSILON) * 100) / 100;
}

/**
 * Validates all numeric inputs for the Order Profit Calculator.
 */
export function validateOrderProfitInputs(inputs: OrderProfitInputs): string[] {
    const errors: string[] = [];

    const nonNegativeChecks: Array<[string, number]> = [
        ['Cost Price/unit', inputs.costPricePerUnit],
        ['Selling Price/unit', inputs.sellingPricePerUnit],
        ['Marketing Cost', inputs.marketingCost],
        ['Fixed Cost/unit', inputs.fixedCostPerUnit],
        ['Target Units', inputs.targetUnits],
        ['Total Orders', inputs.totalOrdersInput],
        ['Call Cancel (%)', inputs.callCancelPercent],
        ['Return (%)', inputs.returnPercent],
        ['Return Loss', inputs.returnLossPerOrder],
    ];

    for (const [label, val] of nonNegativeChecks) {
        if (typeof val !== 'number' || !Number.isFinite(val)) {
            errors.push(`${label} must be a valid finite number.`);
        } else if (val < 0) {
            errors.push(`${label} cannot be negative.`);
        }
    }

    if (typeof inputs.netDeliveryIncomePerUnit !== 'number' || !Number.isFinite(inputs.netDeliveryIncomePerUnit)) {
        errors.push('Net Delivery Income / Delivered unit must be a valid finite number.');
    }

    if (Number.isFinite(inputs.callCancelPercent) && inputs.callCancelPercent >= 100) {
        errors.push('Call Cancel (%) must be less than 100% so orders can be confirmed.');
    }

    if (Number.isFinite(inputs.returnPercent) && inputs.returnPercent >= 100) {
        errors.push('Return (%) must be less than 100% so parcels can be delivered.');
    }

    return errors;
}

function deriveFunnelCounts(totalOrders: number, cancelRate: number, returnRate: number) {
    const cleanOrders = Math.max(0, Math.round(totalOrders));
    const callCancelledOrders = Math.min(cleanOrders, Math.round(cleanOrders * cancelRate));
    const dispatchedOrders = Math.max(0, cleanOrders - callCancelledOrders);
    const returnedOrders = Math.min(dispatchedOrders, Math.round(dispatchedOrders * returnRate));
    const deliveredUnits = Math.max(0, dispatchedOrders - returnedOrders);

    return {
        totalNeededOrders: cleanOrders,
        callCancelledOrders,
        dispatchedOrders,
        returnedOrders,
        deliveredUnits,
    };
}

/**
 * Computes sequential e-commerce order funnel:
 * Incoming Orders -> (-Call Cancel %) -> Dispatched Orders -> (-Return %) -> Delivered Units.
 * Always preserves: callCancelledOrders + returnedOrders + deliveredUnits === totalNeededOrders.
 */
export function computeOrderFunnel(params: {
    quantityMode: OrderQuantityMode;
    targetUnits: number;
    totalOrdersInput: number;
    callCancelPercent: number;
    returnPercent: number;
}): OrderFunnelBreakdown {
    const cancelPct = Math.max(0, Math.min(99.9, params.callCancelPercent || 0));
    const returnPct = Math.max(0, Math.min(99.9, params.returnPercent || 0));
    const cancelRate = cancelPct / 100;
    const returnRate = returnPct / 100;

    const confirmationRatePercent = roundCurrency(100 - cancelPct);
    const deliverySuccessFromDispatchedPercent = roundCurrency(100 - returnPct);
    const endToEndRate = (1 - cancelRate) * (1 - returnRate);
    const endToEndSuccessRatePercent = roundCurrency(endToEndRate * 100);

    if (params.quantityMode === 'total_orders') {
        const counts = deriveFunnelCounts(params.totalOrdersInput, cancelRate, returnRate);
        return {
            ...counts,
            exactNeededOrders: counts.totalNeededOrders,
            confirmationRatePercent,
            deliverySuccessFromDispatchedPercent,
            endToEndSuccessRatePercent,
        };
    }

    const cleanTarget = Math.max(0, Math.round(params.targetUnits || 0));
    if (cleanTarget === 0) {
        return {
            totalNeededOrders: 0,
            callCancelledOrders: 0,
            dispatchedOrders: 0,
            returnedOrders: 0,
            deliveredUnits: 0,
            exactNeededOrders: 0,
            confirmationRatePercent,
            deliverySuccessFromDispatchedPercent,
            endToEndSuccessRatePercent,
        };
    }

    const exactNeededOrders = roundCurrency(cleanTarget / endToEndRate);
    let candidateOrders = Math.max(cleanTarget, Math.ceil(cleanTarget / endToEndRate));
    let counts = deriveFunnelCounts(candidateOrders, cancelRate, returnRate);

    // Ensure rounding never delivers fewer units than the user's target
    let guard = 0;
    while (counts.deliveredUnits < cleanTarget && guard < 100) {
        candidateOrders += 1;
        counts = deriveFunnelCounts(candidateOrders, cancelRate, returnRate);
        guard += 1;
    }

    return {
        ...counts,
        exactNeededOrders,
        confirmationRatePercent,
        deliverySuccessFromDispatchedPercent,
        endToEndSuccessRatePercent,
    };
}

function resolveMaxAffordableReturnPercent(
    inputs: OrderProfitInputs,
    policy: ProfitCalculationPolicy,
    deliveredUnits: number
): number | null {
    const cancelRate = Math.max(0, Math.min(99.9, inputs.callCancelPercent)) / 100;
    const fixedCampaignPerDelivered =
        policy.marketingCostBasis === 'total' && deliveredUnits > 0
            ? inputs.marketingCost / deliveredUnits
            : 0;
    const perUnitMarketing =
        policy.marketingCostBasis === 'per_unit' ? inputs.marketingCost : 0;
    const perOrderMarketingFactor =
        policy.marketingCostBasis === 'per_order' ? inputs.marketingCost / (1 - cancelRate) : 0;
    const fixedDeliveredOnly =
        policy.fixedCostBasis === 'delivered_only' ? inputs.fixedCostPerUnit : 0;
    const fixedDispatched =
        policy.fixedCostBasis === 'all_dispatched' ? inputs.fixedCostPerUnit : 0;

    // Net profit per delivered unit as a function of return rate r: A - B / (1 - r)
    const constantTermA =
        inputs.sellingPricePerUnit -
        inputs.costPricePerUnit +
        inputs.netDeliveryIncomePerUnit -
        perUnitMarketing -
        fixedCampaignPerDelivered -
        fixedDeliveredOnly +
        inputs.returnLossPerOrder;
    const scalingTermB =
        fixedDispatched + inputs.returnLossPerOrder + perOrderMarketingFactor;

    if (constantTermA <= 0) return 0;
    if (scalingTermB <= 0) return 99.9;
    if (constantTermA <= scalingTermB) return 0;

    const thresholdPct = (1 - scalingTermB / constantTermA) * 100;
    return roundCurrency(Math.max(0, Math.min(99.9, thresholdPct)));
}

/**
 * Pure SOLID calculation engine for the OMS Order Profit Calculator.
 */
export function calculateOrderProfit(
    inputs: OrderProfitInputs,
    policyOverrides?: Partial<ProfitCalculationPolicy>
): OrderProfitResult {
    const policy: ProfitCalculationPolicy = {
        ...DEFAULT_PROFIT_POLICY,
        ...policyOverrides,
    };

    const validationErrors = validateOrderProfitInputs(inputs);
    if (validationErrors.length > 0) {
        return {
            isValid: false,
            validationErrors,
            policy,
            funnel: {
                totalNeededOrders: 0,
                callCancelledOrders: 0,
                dispatchedOrders: 0,
                returnedOrders: 0,
                deliveredUnits: 0,
                exactNeededOrders: 0,
                confirmationRatePercent: 0,
                deliverySuccessFromDispatchedPercent: 0,
                endToEndSuccessRatePercent: 0,
            },
            totalRevenue: 0,
            totalProductCost: 0,
            grossProductProfit: 0,
            totalDeliveryChargeProfit: 0,
            totalMarketingCost: 0,
            totalFixedCost: 0,
            totalReturnLoss: 0,
            totalCost: 0,
            netProfit: 0,
            netProfitPerDeliveredUnit: 0,
            profitMarginPercent: 0,
            roiPercent: 0,
            effectiveMarketingPerOrder: 0,
            effectiveMarketingPerDeliveredUnit: 0,
            effectiveFixedCostPerDeliveredUnit: 0,
            effectiveReturnLossPerDeliveredUnit: 0,
            breakEvenSellingPrice: null,
            breakEvenUnits: null,
            maxAffordableReturnPercent: null,
            profitabilityStatus: 'idle',
        };
    }

    const funnel = computeOrderFunnel({
        quantityMode: inputs.quantityMode,
        targetUnits: inputs.targetUnits,
        totalOrdersInput: inputs.totalOrdersInput,
        callCancelPercent: inputs.callCancelPercent,
        returnPercent: inputs.returnPercent,
    });

    const totalRevenue = roundCurrency(funnel.deliveredUnits * inputs.sellingPricePerUnit);
    const totalProductCost = roundCurrency(funnel.deliveredUnits * inputs.costPricePerUnit);
    const grossProductProfit = roundCurrency(totalRevenue - totalProductCost);
    const totalDeliveryChargeProfit = roundCurrency(
        funnel.deliveredUnits * inputs.netDeliveryIncomePerUnit
    );
    const totalMarketingCost = roundCurrency(
        MARKETING_COST_STRATEGIES[policy.marketingCostBasis](inputs.marketingCost, funnel)
    );
    const totalFixedCost = roundCurrency(
        FIXED_COST_STRATEGIES[policy.fixedCostBasis](inputs.fixedCostPerUnit, funnel)
    );
    const totalReturnLoss = roundCurrency(funnel.returnedOrders * inputs.returnLossPerOrder);
    const totalCost = roundCurrency(
        totalProductCost + totalMarketingCost + totalFixedCost + totalReturnLoss
    );
    const netProfit = roundCurrency(
        grossProductProfit +
            totalDeliveryChargeProfit -
            totalMarketingCost -
            totalFixedCost -
            totalReturnLoss
    );

    const hasDelivered = funnel.deliveredUnits > 0;
    const netProfitPerDeliveredUnit = hasDelivered
        ? roundCurrency(netProfit / funnel.deliveredUnits)
        : 0;
    const profitMarginPercent = totalRevenue > 0
        ? roundCurrency((netProfit / totalRevenue) * 100)
        : 0;
    const roiPercent = totalCost > 0
        ? roundCurrency((netProfit / totalCost) * 100)
        : 0;

    const effectiveMarketingPerOrder = funnel.totalNeededOrders > 0
        ? roundCurrency(totalMarketingCost / funnel.totalNeededOrders)
        : 0;
    const effectiveMarketingPerDeliveredUnit = hasDelivered
        ? roundCurrency(totalMarketingCost / funnel.deliveredUnits)
        : 0;
    const effectiveFixedCostPerDeliveredUnit = hasDelivered
        ? roundCurrency(totalFixedCost / funnel.deliveredUnits)
        : 0;
    const effectiveReturnLossPerDeliveredUnit = hasDelivered
        ? roundCurrency(totalReturnLoss / funnel.deliveredUnits)
        : 0;

    const breakEvenSellingPrice = hasDelivered
        ? roundCurrency(Math.max(0, (totalCost - totalDeliveryChargeProfit) / funnel.deliveredUnits))
        : null;

    let breakEvenUnits: number | null = null;
    if (hasDelivered) {
        if (policy.marketingCostBasis === 'total') {
            const variableCostsExcludingCampaign =
                totalProductCost + totalFixedCost + totalReturnLoss;
            const contributionPerDelivered =
                (totalRevenue + totalDeliveryChargeProfit - variableCostsExcludingCampaign) /
                funnel.deliveredUnits;
            breakEvenUnits =
                contributionPerDelivered > 0
                    ? Math.ceil(inputs.marketingCost / contributionPerDelivered)
                    : null;
        } else {
            breakEvenUnits = netProfit > 0 ? 1 : null;
        }
    }

    const maxAffordableReturnPercent = resolveMaxAffordableReturnPercent(
        inputs,
        policy,
        funnel.deliveredUnits
    );

    let profitabilityStatus: ProfitabilityStatus = 'idle';
    if (hasDelivered) {
        if (Math.abs(netProfit) < 0.005) {
            profitabilityStatus = 'breakeven';
        } else if (netProfit > 0) {
            profitabilityStatus = 'profitable';
        } else {
            profitabilityStatus = 'loss';
        }
    }

    return {
        isValid: true,
        validationErrors: [],
        policy,
        funnel,
        totalRevenue,
        totalProductCost,
        grossProductProfit,
        totalDeliveryChargeProfit,
        totalMarketingCost,
        totalFixedCost,
        totalReturnLoss,
        totalCost,
        netProfit,
        netProfitPerDeliveredUnit,
        profitMarginPercent,
        roiPercent,
        effectiveMarketingPerOrder,
        effectiveMarketingPerDeliveredUnit,
        effectiveFixedCostPerDeliveredUnit,
        effectiveReturnLossPerDeliveredUnit,
        breakEvenSellingPrice,
        breakEvenUnits,
        maxAffordableReturnPercent,
        profitabilityStatus,
    };
}

/**
 * Formats a clean clipboard summary for sharing or attaching to internal records.
 */
export function formatProfitSummaryText(
    inputs: OrderProfitInputs,
    result: OrderProfitResult
): string {
    const productLabel = inputs.productName.trim() || 'Unspecified Product';
    const categoryLabel = inputs.categoryName.trim() || 'Uncategorized';
    const lines = [
        `ValleyCentia Order Profit Estimate`,
        `Product: ${productLabel} (${categoryLabel})`,
        `Target Units: ${result.funnel.deliveredUnits} | Needed Orders: ${result.funnel.totalNeededOrders}`,
        `Funnel: ${result.funnel.totalNeededOrders} Incoming -> -${result.funnel.callCancelledOrders} Call Cancel (${inputs.callCancelPercent}%) -> ${result.funnel.dispatchedOrders} Dispatched -> -${result.funnel.returnedOrders} Returned (${inputs.returnPercent}%) -> ${result.funnel.deliveredUnits} Delivered`,
        `Total Revenue: ৳${result.totalRevenue.toLocaleString()}`,
        `Net Profit: ৳${result.netProfit.toLocaleString()} (৳${result.netProfitPerDeliveredUnit.toLocaleString()}/unit)`,
        `Profit Percentage: ${result.profitMarginPercent.toFixed(2)}% | ROI: ${result.roiPercent.toFixed(2)}%`,
        `Delivery Charge Profit: ৳${result.totalDeliveryChargeProfit.toLocaleString()}`,
        `Total Marketing Cost (${result.policy.marketingCostBasis}): ৳${result.totalMarketingCost.toLocaleString()}`,
        `Total Fixed Cost (${result.policy.fixedCostBasis}): ৳${result.totalFixedCost.toLocaleString()}`,
        `Total Return Loss: ৳${result.totalReturnLoss.toLocaleString()}`,
    ];

    if (inputs.note && inputs.note.trim()) {
        lines.push(`Note: ${inputs.note.trim()}`);
    }

    return lines.join('\n');
}
