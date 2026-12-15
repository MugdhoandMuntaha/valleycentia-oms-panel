import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    calculateOrderProfit,
    computeOrderFunnel,
    validateOrderProfitInputs,
    formatProfitSummaryText,
    DEFAULT_PROFIT_POLICY,
} from '@/lib/costing/profitCalculator';

function makeBaseInputs(overrides = {}) {
    return {
        productName: 'Centella Cleansing Oil',
        categoryName: 'Cleansers',
        costPricePerUnit: 500,
        sellingPricePerUnit: 1000,
        marketingCost: 100,
        fixedCostPerUnit: 30,
        quantityMode: 'target_units',
        targetUnits: 100,
        totalOrdersInput: 100,
        callCancelPercent: 20,
        returnPercent: 10,
        netDeliveryIncomePerUnit: 40,
        returnLossPerOrder: 110,
        note: 'Meta CAPI campaign estimate',
        ...overrides,
    };
}

describe('ValleyCentia OMS - Order Profit Calculator Engine', () => {
    test('Test 1: Standard profitable scenario matches exact funnel and P&L outputs', () => {
        const res = calculateOrderProfit(makeBaseInputs());

        assert.equal(res.isValid, true);
        assert.deepEqual(res.validationErrors, []);
        assert.deepEqual(res.policy, DEFAULT_PROFIT_POLICY);

        // Funnel checks (Target Units = 100, Call Cancel = 20%, Return = 10%)
        assert.equal(res.funnel.totalNeededOrders, 139);
        assert.equal(res.funnel.callCancelledOrders, 28);
        assert.equal(res.funnel.dispatchedOrders, 111);
        assert.equal(res.funnel.returnedOrders, 11);
        assert.equal(res.funnel.deliveredUnits, 100);
        assert.equal(
            res.funnel.callCancelledOrders + res.funnel.returnedOrders + res.funnel.deliveredUnits,
            res.funnel.totalNeededOrders
        );
        assert.equal(res.funnel.confirmationRatePercent, 80);
        assert.equal(res.funnel.deliverySuccessFromDispatchedPercent, 90);
        assert.equal(res.funnel.endToEndSuccessRatePercent, 72);

        // Core requested outputs
        assert.equal(res.totalRevenue, 100000);
        assert.equal(res.totalProductCost, 50000);
        assert.equal(res.grossProductProfit, 50000);
        assert.equal(res.totalDeliveryChargeProfit, 4000);
        assert.equal(res.totalMarketingCost, 10000); // 100 delivered * 100 per unit
        assert.equal(res.totalFixedCost, 3330);      // 111 dispatched * 30 fixed cost
        assert.equal(res.totalReturnLoss, 1210);     // 11 returned * 110 return loss
        assert.equal(res.totalCost, 64540);
        assert.equal(res.netProfit, 39460);
        assert.equal(res.netProfitPerDeliveredUnit, 394.6);
        assert.equal(res.profitMarginPercent, 39.46);
        assert.equal(res.breakEvenSellingPrice, 605.4);
        assert.equal(res.profitabilityStatus, 'profitable');
    });

    test('Test 2: Loss-making scenario with high returns and marketing spend flags loss correctly', () => {
        const res = calculateOrderProfit(
            makeBaseInputs({
                costPricePerUnit: 750,
                sellingPricePerUnit: 950,
                marketingCost: 220,
                fixedCostPerUnit: 40,
                targetUnits: 50,
                callCancelPercent: 15,
                returnPercent: 30,
                netDeliveryIncomePerUnit: 20,
                returnLossPerOrder: 130,
            })
        );

        assert.equal(res.isValid, true);
        assert.equal(res.profitabilityStatus, 'loss');
        assert.equal(res.netProfit < 0, true);
        assert.equal(res.profitMarginPercent < 0, true);
        assert.ok(res.breakEvenSellingPrice !== null && res.breakEvenSellingPrice > 950);
    });

    test('Test 3: Zero cancel/return and zero target units edge boundaries stay safe', () => {
        const cleanRun = calculateOrderProfit(
            makeBaseInputs({
                callCancelPercent: 0,
                returnPercent: 0,
                targetUnits: 40,
                netDeliveryIncomePerUnit: 0,
                returnLossPerOrder: 110,
            })
        );
        assert.equal(cleanRun.funnel.totalNeededOrders, 40);
        assert.equal(cleanRun.funnel.dispatchedOrders, 40);
        assert.equal(cleanRun.funnel.returnedOrders, 0);
        assert.equal(cleanRun.totalReturnLoss, 0);
        assert.equal(cleanRun.totalFixedCost, 40 * 30);

        const zeroUnits = calculateOrderProfit(makeBaseInputs({ targetUnits: 0 }));
        assert.equal(zeroUnits.isValid, true);
        assert.equal(zeroUnits.profitabilityStatus, 'idle');
        assert.equal(zeroUnits.funnel.totalNeededOrders, 0);
        assert.equal(zeroUnits.netProfit, 0);
        assert.equal(zeroUnits.profitMarginPercent, 0);
        assert.equal(zeroUnits.breakEvenSellingPrice, null);
    });

    test('Test 4: Manual total_orders mode and OCP strategy policy variants compute distinctly', () => {
        const manualFunnel = computeOrderFunnel({
            quantityMode: 'total_orders',
            targetUnits: 0,
            totalOrdersInput: 200,
            callCancelPercent: 25,
            returnPercent: 20,
        });
        assert.equal(manualFunnel.totalNeededOrders, 200);
        assert.equal(manualFunnel.callCancelledOrders, 50);
        assert.equal(manualFunnel.dispatchedOrders, 150);
        assert.equal(manualFunnel.returnedOrders, 30);
        assert.equal(manualFunnel.deliveredUnits, 120);

        const perOrderRes = calculateOrderProfit(makeBaseInputs(), {
            marketingCostBasis: 'per_order',
        });
        assert.equal(perOrderRes.totalMarketingCost, 139 * 100);

        const totalSpendRes = calculateOrderProfit(
            makeBaseInputs({ marketingCost: 25000 }),
            { marketingCostBasis: 'total' }
        );
        assert.equal(totalSpendRes.totalMarketingCost, 25000);
        assert.equal(totalSpendRes.effectiveMarketingPerDeliveredUnit, 250);

        const deliveredFixedRes = calculateOrderProfit(makeBaseInputs(), {
            fixedCostBasis: 'delivered_only',
        });
        assert.equal(deliveredFixedRes.totalFixedCost, 100 * 30);
    });

    test('Test 5: Validation rejects negative costs, NaN/Infinity, and >= 100% cancel or return rates', () => {
        assert.ok(
            validateOrderProfitInputs(makeBaseInputs({ callCancelPercent: 100 })).length > 0
        );
        assert.ok(
            validateOrderProfitInputs(makeBaseInputs({ returnPercent: 100 })).length > 0
        );
        assert.ok(
            validateOrderProfitInputs(makeBaseInputs({ costPricePerUnit: -5 })).length > 0
        );
        assert.ok(
            validateOrderProfitInputs(makeBaseInputs({ sellingPricePerUnit: Number.NaN })).length > 0
        );
        assert.ok(
            validateOrderProfitInputs(makeBaseInputs({ marketingCost: Number.POSITIVE_INFINITY })).length > 0
        );

        const invalidRes = calculateOrderProfit(makeBaseInputs({ callCancelPercent: 100 }));
        assert.equal(invalidRes.isValid, false);
        assert.equal(invalidRes.netProfit, 0);
    });

    test('Test 6: Summary formatter & UI/query wiring for product/category dropdowns and outputs', () => {
        const inputs = makeBaseInputs();
        const res = calculateOrderProfit(inputs);
        const summary = formatProfitSummaryText(inputs, res);

        assert.match(summary, /Centella Cleansing Oil \(Cleansers\)/);
        assert.match(summary, /Needed Orders: 139/);
        assert.match(summary, /Net Profit: ৳39,460/);
        assert.match(summary, /Delivery Charge Profit: ৳4,000/);
        assert.match(summary, /Total Return Loss: ৳1,210/);
        assert.match(summary, /Profit Percentage: 39\.46%/);
        assert.match(summary, /Note: Meta CAPI campaign estimate/);

        const panelSrc = fs.readFileSync(
            path.join(process.cwd(), 'src/app/admin/cost-calculator/ProfitCalculatorPanel.tsx'),
            'utf8'
        );
        const clientSrc = fs.readFileSync(
            path.join(process.cwd(), 'src/app/admin/cost-calculator/CostCalculatorClient.tsx'),
            'utf8'
        );
        const queriesSrc = fs.readFileSync(
            path.join(process.cwd(), 'src/lib/db/omsQueries.ts'),
            'utf8'
        );

        assert.match(panelSrc, /Add New Product/);
        assert.match(panelSrc, /Add New Category/);
        assert.match(panelSrc, /Cost and Pricing/);
        assert.match(panelSrc, /Order and Return/);
        assert.match(panelSrc, /Note \(Optional\)/);
        assert.match(panelSrc, /Net Delivery Income \/ Delivered Unit/);
        assert.match(panelSrc, /Total Needed Orders/);
        assert.match(panelSrc, /Delivery Charge Profit/);
        assert.match(panelSrc, /Profit Percentage/);

        assert.match(clientSrc, /ProfitCalculatorPanel/);
        assert.match(clientSrc, /setActiveTab\('profit'\)/);
        assert.match(queriesSrc, /import Category from '@\/lib\/models\/Category'/);
        assert.match(queriesSrc, /categoryName:/);
    });
});
