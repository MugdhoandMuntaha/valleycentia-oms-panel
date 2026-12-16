export interface ProfitProductOption {
    optionKey?: string;
    productId: string;
    sizeId?: string | null;
    sizeLabel?: string | null;
    productName: string;
    sku: string | null;
    categoryId?: string | null;
    categoryName?: string | null;
    sellingPrice: number;
    purchasePrice: number | null;
    packagingCost: number;
    adCost: number;
    extraExpense: number;
    technicalCost: number;
    returnCostOverride: number | null;
}

export interface ProfitCategoryOption {
    id: string;
    name: string;
}

export type MarketingCostBasis = 'per_unit' | 'per_order' | 'total';
export type FixedCostBasis = 'all_dispatched' | 'delivered_only';
export type OrderQuantityMode = 'target_units' | 'total_orders';

export interface ProfitCalculationPolicy {
    marketingCostBasis: MarketingCostBasis;
    fixedCostBasis: FixedCostBasis;
}

export interface OrderProfitInputs {
    productName: string;
    categoryName: string;
    costPricePerUnit: number;
    sellingPricePerUnit: number;
    marketingCost: number;
    fixedCostPerUnit: number;
    quantityMode: OrderQuantityMode;
    targetUnits: number;
    totalOrdersInput: number;
    callCancelPercent: number;
    returnPercent: number;
    netDeliveryIncomePerUnit: number;
    returnLossPerOrder: number;
    note?: string;
}

export interface OrderFunnelBreakdown {
    totalNeededOrders: number;
    callCancelledOrders: number;
    dispatchedOrders: number;
    returnedOrders: number;
    deliveredUnits: number;
    exactNeededOrders: number;
    confirmationRatePercent: number;
    deliverySuccessFromDispatchedPercent: number;
    endToEndSuccessRatePercent: number;
}

export type ProfitabilityStatus = 'profitable' | 'breakeven' | 'loss' | 'idle';

export interface OrderProfitResult {
    isValid: boolean;
    validationErrors: string[];
    policy: ProfitCalculationPolicy;
    funnel: OrderFunnelBreakdown;
    totalRevenue: number;
    totalProductCost: number;
    grossProductProfit: number;
    totalDeliveryChargeProfit: number;
    totalMarketingCost: number;
    totalFixedCost: number;
    totalReturnLoss: number;
    totalCost: number;
    netProfit: number;
    netProfitPerDeliveredUnit: number;
    profitMarginPercent: number;
    roiPercent: number;
    effectiveMarketingPerOrder: number;
    effectiveMarketingPerDeliveredUnit: number;
    effectiveFixedCostPerDeliveredUnit: number;
    effectiveReturnLossPerDeliveredUnit: number;
    breakEvenSellingPrice: number | null;
    breakEvenUnits: number | null;
    maxAffordableReturnPercent: number | null;
    profitabilityStatus: ProfitabilityStatus;
}
