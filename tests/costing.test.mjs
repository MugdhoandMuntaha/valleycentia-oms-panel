import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    calculateCosting,
    perUnit,
    validateCalculatorInputs,
    filterProductCostRows,
    sortProductCostRows,
    formatMoney,
    formatPercent,
    COSTING_ASSUMPTIONS,
} from '../src/lib/costing/calc.ts';
import { planCostDefaultsMigration, planProductCostMigration } from '../src/lib/costing/migrate.ts';

describe('ValleyCentia OMS - Costing Calculation Engine', () => {

    test('Acceptance Example A: Two dispatch points, VAT included, profitable', () => {
        const inputs = {
            purchasePrice: 500,
            sellingPrice: 1050, // 5% VAT included -> netUnitPrice = 1000
            packagingCost: 20,
            extraExpense: 10,
            technicalCost: 5,
            courierCost: 80,
            vatPercent: 5,
            taxPercent: 10,
            sellingPriceIncludesVat: true,
            dispatchPoints: [
                { id: 'pt-a', name: 'Point A', dispatches: 60, returnCost: 30 },
                { id: 'pt-b', name: 'Point B', dispatches: 40, returnCost: 50 },
            ],
        };

        const res = calculateCosting(inputs);

        assert.equal(res.isValid, true);
        assert.equal(res.units, 100);
        assert.equal(res.netUnitPrice, 1000);
        assert.equal(res.revenue, 100000);
        assert.equal(res.cogs, 52000);
        assert.equal(res.grossProfit, 48000);
        assert.equal(res.returnCostTotal, 3800);
        assert.equal(res.blendedReturnCostPerUnit, 38);
        assert.equal(res.operatingExpenses, 13300);
        assert.equal(res.ebitda, 34700);
        assert.equal(res.tax, 3470);
        assert.equal(res.netProfit, 31230);
        assert.equal(res.lossAmount, 0);

        // Margins
        assert.equal(Number(res.grossMarginPercent?.toFixed(2)), 48);
        assert.equal(Number(res.ebitdaMarginPercent?.toFixed(2)), 34.7);
        assert.equal(Number(res.netMarginPercent?.toFixed(2)), 31.23);
        assert.equal(Number(res.returnCostPercent?.toFixed(2)), 3.8);

        // Per Point Breakdowns
        assert.equal(res.perPoint.length, 2);

        const ptA = res.perPoint[0];
        assert.equal(ptA.dispatches, 60);
        assert.equal(ptA.sharePercent, 60);
        assert.equal(ptA.returnCostTotal, 1800);
        assert.equal(Number(ptA.returnCostSharePercent.toFixed(2)), 47.37);
        assert.equal(ptA.ebitdaContribution, 21300);

        const ptB = res.perPoint[1];
        assert.equal(ptB.dispatches, 40);
        assert.equal(ptB.sharePercent, 40);
        assert.equal(ptB.returnCostTotal, 2000);
        assert.equal(Number(ptB.returnCostSharePercent.toFixed(2)), 52.63);
        assert.equal(ptB.ebitdaContribution, 13400);

        // Core Invariant: sum of ebitdaContribution === ebitda
        assert.equal(ptA.ebitdaContribution + ptB.ebitdaContribution, res.ebitda);
    });

    test('Acceptance Example B: Single dispatch point, 1 unit', () => {
        const inputs = {
            purchasePrice: 500,
            sellingPrice: 1050,
            packagingCost: 20,
            extraExpense: 10,
            technicalCost: 5,
            courierCost: 80,
            vatPercent: 5,
            taxPercent: 10,
            sellingPriceIncludesVat: true,
            dispatchPoints: [
                { id: 'pt-single', name: 'Main', dispatches: 1, returnCost: 30 },
            ],
        };

        const res = calculateCosting(inputs);

        assert.equal(res.isValid, true);
        assert.equal(res.units, 1);
        assert.equal(res.revenue, 1000);
        assert.equal(res.grossProfit, 480);
        assert.equal(res.ebitda, 355);
        assert.equal(res.tax, 35.5);
        assert.equal(res.netProfit, 319.5);
        assert.equal(res.returnCostPercent, 3);
        assert.equal(res.perPoint[0].ebitdaContribution, 355);
    });

    test('Acceptance Example C: Loss-making scenario (no tax on loss)', () => {
        const inputs = {
            purchasePrice: 500,
            sellingPrice: 630, // 5% VAT included -> netUnitPrice = 600
            packagingCost: 20,
            extraExpense: 10,
            technicalCost: 5,
            courierCost: 80,
            vatPercent: 5,
            taxPercent: 10,
            sellingPriceIncludesVat: true,
            dispatchPoints: [
                { id: 'pt-single', name: 'Main', dispatches: 1, returnCost: 30 },
            ],
        };

        const res = calculateCosting(inputs);

        assert.equal(res.isValid, true);
        assert.equal(res.units, 1);
        assert.equal(res.revenue, 600);
        assert.equal(res.grossProfit, 80);
        assert.equal(res.ebitda, -45);
        assert.equal(res.tax, 0); // No tax on loss!
        assert.equal(res.netProfit, -45);
        assert.equal(res.lossAmount, 45);
        assert.equal(res.lossPercent, 7.5);
        assert.equal(res.returnCostPercent, 5);
        assert.equal(res.isLoss, true);
    });

    test('perUnit conversion: divides money totals by units, preserves percentages', () => {
        const inputs = {
            purchasePrice: 500,
            sellingPrice: 1050,
            packagingCost: 20,
            extraExpense: 10,
            technicalCost: 5,
            courierCost: 80,
            vatPercent: 5,
            taxPercent: 10,
            sellingPriceIncludesVat: true,
            dispatchPoints: [
                { id: 'pt-a', name: 'A', dispatches: 60, returnCost: 30 },
                { id: 'pt-b', name: 'B', dispatches: 40, returnCost: 50 },
            ],
        };

        const totalRes = calculateCosting(inputs);
        const unitRes = perUnit(totalRes);

        assert.equal(unitRes.revenue, 1000);
        assert.equal(unitRes.cogs, 520);
        assert.equal(unitRes.grossProfit, 480);
        assert.equal(unitRes.returnCost, 38);
        assert.equal(unitRes.operatingExpenses, 133);
        assert.equal(unitRes.ebitda, 347);
        assert.equal(unitRes.tax, 34.7);
        assert.equal(unitRes.netProfit, 312.3);
        assert.equal(unitRes.lossAmount, 0);

        // Percentages match totalRes
        assert.equal(unitRes.grossMarginPercent, totalRes.grossMarginPercent);
        assert.equal(unitRes.ebitdaMarginPercent, totalRes.ebitdaMarginPercent);
        assert.equal(unitRes.netMarginPercent, totalRes.netMarginPercent);
        assert.equal(unitRes.returnCostPercent, totalRes.returnCostPercent);
    });

    test('Zero-dispatch points handling: allowed, contributes 0, handles all zeros safely', () => {
        // Point A has 50 dispatches, Point B has 0 dispatches
        const inputsWithZeroPoint = {
            purchasePrice: 500,
            sellingPrice: 1050,
            packagingCost: 20,
            extraExpense: 10,
            technicalCost: 5,
            courierCost: 80,
            vatPercent: 5,
            taxPercent: 10,
            sellingPriceIncludesVat: true,
            dispatchPoints: [
                { id: 'pt-active', name: 'Active', dispatches: 50, returnCost: 30 },
                { id: 'pt-inactive', name: 'Zero Point', dispatches: 0, returnCost: 50 },
            ],
        };

        const res1 = calculateCosting(inputsWithZeroPoint);
        assert.equal(res1.units, 50);
        assert.equal(res1.perPoint[1].dispatches, 0);
        assert.equal(res1.perPoint[1].returnCostTotal, 0);
        assert.equal(res1.perPoint[1].ebitdaContribution, 0);

        // All points zero: units = 0 -> no divide by zero
        const inputsAllZero = {
            ...inputsWithZeroPoint,
            dispatchPoints: [
                { id: 'pt-1', name: 'P1', dispatches: 0, returnCost: 30 },
                { id: 'pt-2', name: 'P2', dispatches: 0, returnCost: 50 },
            ],
        };

        const res2 = calculateCosting(inputsAllZero);
        assert.equal(res2.units, 0);
        assert.equal(res2.isZeroUnits, true);
        assert.equal(res2.revenue, 0);
        assert.equal(res2.grossMarginPercent, null);
        assert.equal(res2.netMarginPercent, null);
        assert.equal(res2.blendedReturnCostPerUnit, null);

        const unitRes = perUnit(res2);
        assert.equal(unitRes.revenue, null);
        assert.equal(unitRes.netProfit, null);
    });

    test('VAT excluded scenario: selling price does not include VAT', () => {
        const inputs = {
            purchasePrice: 500,
            sellingPrice: 1000,
            packagingCost: 20,
            extraExpense: 10,
            technicalCost: 5,
            courierCost: 80,
            vatPercent: 5,
            taxPercent: 10,
            sellingPriceIncludesVat: false, // VAT is on top
            dispatchPoints: [
                { id: 'pt-1', name: 'P1', dispatches: 10, returnCost: 30 },
            ],
        };

        const res = calculateCosting(inputs);
        assert.equal(res.netUnitPrice, 1000);
        assert.equal(res.revenue, 10000);
        assert.equal(res.vatAmount, 500); // 1000 * 5% * 10
    });

    test('Input validation: rejects negative numbers, NaN, non-integer dispatches, 0 or >10 points', () => {
        const baseInputs = {
            purchasePrice: 500,
            sellingPrice: 1000,
            packagingCost: 20,
            extraExpense: 10,
            technicalCost: 5,
            courierCost: 80,
            vatPercent: 5,
            taxPercent: 10,
            sellingPriceIncludesVat: true,
            dispatchPoints: [{ id: 'p1', name: 'P1', dispatches: 1, returnCost: 30 }],
        };

        assert.equal(validateCalculatorInputs({ ...baseInputs, purchasePrice: -10 }).isValid, false);
        assert.equal(validateCalculatorInputs({ ...baseInputs, vatPercent: 150 }).isValid, false);
        assert.equal(validateCalculatorInputs({ ...baseInputs, taxPercent: -5 }).isValid, false);

        // Fractional dispatches
        assert.equal(
            validateCalculatorInputs({
                ...baseInputs,
                dispatchPoints: [{ id: 'p1', name: 'P1', dispatches: 1.5, returnCost: 30 }],
            }).isValid,
            false
        );

        // Zero points
        assert.equal(validateCalculatorInputs({ ...baseInputs, dispatchPoints: [] }).isValid, false);

        // 11 points (exceeds max 10)
        const elevenPoints = Array.from({ length: 11 }, (_, i) => ({
            id: `pt-${i}`,
            name: `Point ${i}`,
            dispatches: 1,
            returnCost: 10,
        }));
        assert.equal(validateCalculatorInputs({ ...baseInputs, dispatchPoints: elevenPoints }).isValid, false);

        // Duplicate IDs
        assert.equal(
            validateCalculatorInputs({
                ...baseInputs,
                dispatchPoints: [
                    { id: 'p1', name: 'P1', dispatches: 1, returnCost: 30 },
                    { id: 'p1', name: 'P2', dispatches: 1, returnCost: 30 },
                ],
            }).isValid,
            false
        );
    });

    test('Pure filter & sort helpers for product table', () => {
        const sampleRows = [
            {
                productId: 'p-1',
                productName: 'Gentle Cleanser',
                sku: 'CLN-001',
                productImage: null,
                variantsDiffer: false,
                sellingPrice: 1000,
                purchasePrice: 500,
                packagingCost: 20,
                extraExpense: 10,
                technicalCost: 5,
                courierCost: 80,
                vatPercent: 5,
                taxPercent: 10,
                sellingPriceIncludesVat: true,
                returnCostOverride: null,
                hasReturnOverride: false,
                blendedReturnCost: 38,
                status: 'profitable',
                outputs: {
                    revenue: 952.38,
                    cogs: 520,
                    grossProfit: 432.38,
                    returnCost: 38,
                    operatingExpenses: 133,
                    ebitda: 299.38,
                    tax: 29.94,
                    netProfit: 269.44,
                    lossAmount: 0,
                    grossMarginPercent: 45.4,
                    ebitdaMarginPercent: 31.43,
                    netMarginPercent: 28.29,
                    returnCostPercent: 3.99,
                    lossPercent: 0,
                },
            },
            {
                productId: 'p-2',
                productName: 'Hydrating Toner',
                sku: 'TNR-002',
                productImage: null,
                variantsDiffer: false,
                sellingPrice: 400,
                purchasePrice: 450,
                packagingCost: 20,
                extraExpense: 10,
                technicalCost: 5,
                courierCost: 80,
                vatPercent: 5,
                taxPercent: 10,
                sellingPriceIncludesVat: true,
                returnCostOverride: null,
                hasReturnOverride: false,
                blendedReturnCost: 38,
                status: 'loss',
                outputs: {
                    revenue: 380.95,
                    cogs: 470,
                    grossProfit: -89.05,
                    returnCost: 38,
                    operatingExpenses: 133,
                    ebitda: -222.05,
                    tax: 0,
                    netProfit: -222.05,
                    lossAmount: 222.05,
                    grossMarginPercent: -23.38,
                    ebitdaMarginPercent: -58.29,
                    netMarginPercent: -58.29,
                    returnCostPercent: 9.98,
                    lossPercent: 58.29,
                },
            },
            {
                productId: 'p-3',
                productName: 'Mystery Serum',
                sku: 'SRM-003',
                productImage: null,
                variantsDiffer: false,
                sellingPrice: 1200,
                purchasePrice: null,
                packagingCost: 20,
                extraExpense: 10,
                technicalCost: 5,
                courierCost: 80,
                vatPercent: 5,
                taxPercent: 10,
                sellingPriceIncludesVat: true,
                returnCostOverride: 45,
                hasReturnOverride: true,
                blendedReturnCost: 45,
                status: 'cost_missing',
                outputs: {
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
                },
            },
        ];

        // Search filter
        const searchRes = filterProductCostRows(sampleRows, 'toner', 'all');
        assert.equal(searchRes.length, 1);
        assert.equal(searchRes[0].productId, 'p-2');

        // Status filter
        const lossRes = filterProductCostRows(sampleRows, undefined, 'loss');
        assert.equal(lossRes.length, 1);
        assert.equal(lossRes[0].productId, 'p-2');

        const costMissingRes = filterProductCostRows(sampleRows, undefined, 'cost_missing');
        assert.equal(costMissingRes.length, 1);
        assert.equal(costMissingRes[0].productId, 'p-3');

        // Sort by netProfit descending
        const sortedDesc = sortProductCostRows(sampleRows, 'netProfit', 'desc');
        assert.equal(sortedDesc[0].productId, 'p-1'); // netProfit 269.44
        assert.equal(sortedDesc[1].productId, 'p-2'); // netProfit -222.05
    });

    test('Migration helpers: planCostDefaultsMigration and planProductCostMigration', () => {
        // CostDefaults with old returnCost = 45 and no dispatchPoints
        const oldDefaults = { returnCost: 45 };
        const defaultsPlan = planCostDefaultsMigration(oldDefaults);
        assert.equal(defaultsPlan.needed, true);
        assert.equal(defaultsPlan.updatedPoints?.[0]?.name, 'Main');
        assert.equal(defaultsPlan.updatedPoints?.[0]?.returnCost, 45);
        assert.equal(defaultsPlan.updatedPoints?.[0]?.dispatches, 1);

        // Already migrated CostDefaults
        const newDefaults = {
            dispatchPoints: [{ id: 'p1', name: 'Main', dispatches: 10, returnCost: 35 }],
        };
        assert.equal(planCostDefaultsMigration(newDefaults).needed, false);

        // ProductCost with legacy returnCost = 40 and no override
        const oldProdCost = { returnCost: 40 };
        const prodPlan = planProductCostMigration(oldProdCost);
        assert.equal(prodPlan.needed, true);
        assert.equal(prodPlan.newOverride, 40);

        // ProductCost already migrated
        const newProdCost = { returnCostOverride: 40 };
        assert.equal(planProductCostMigration(newProdCost).needed, false);

        // ProductCost with BOTH returnCostOverride and legacy returnCost preserves existing override
        const bothPresent = { returnCostOverride: 40, returnCost: 99 };
        assert.equal(planProductCostMigration(bothPresent).needed, false);
    });

    test('Regression: rejects Infinity/-Infinity/blank IDs, formats near-zero safely, and sorts nulls bottom', () => {
        const baseInputs = {
            purchasePrice: 500,
            sellingPrice: 1000,
            packagingCost: 20,
            extraExpense: 10,
            technicalCost: 5,
            courierCost: 80,
            vatPercent: 5,
            taxPercent: 10,
            sellingPriceIncludesVat: true,
            dispatchPoints: [{ id: 'p1', name: 'P1', dispatches: 1, returnCost: 30 }],
        };

        assert.equal(validateCalculatorInputs({ ...baseInputs, sellingPrice: Infinity }).isValid, false);
        assert.equal(validateCalculatorInputs({ ...baseInputs, packagingCost: -Infinity }).isValid, false);
        assert.equal(
            validateCalculatorInputs({
                ...baseInputs,
                dispatchPoints: [{ id: '   ', name: 'Blank', dispatches: 1, returnCost: 30 }],
            }).isValid,
            false
        );

        assert.equal(formatMoney(Infinity), '-');
        assert.equal(formatMoney(-0.0001), '৳0.00');
        assert.equal(formatPercent(-0.0001), '0.00%');
        assert.equal(formatPercent(Infinity), '-');

        const makeRow = (id, name, purchasePrice, netProfit) => ({
            productId: id,
            productName: name,
            sku: null,
            productImage: null,
            variantsDiffer: false,
            sellingPrice: 1000,
            purchasePrice,
            packagingCost: 20,
            extraExpense: 10,
            technicalCost: 5,
            courierCost: 80,
            vatPercent: 5,
            taxPercent: 10,
            sellingPriceIncludesVat: true,
            returnCostOverride: null,
            hasReturnOverride: false,
            blendedReturnCost: 30,
            status: purchasePrice === null ? 'cost_missing' : (netProfit < 0 ? 'loss' : 'profitable'),
            outputs: {
                revenue: netProfit === null ? null : 950,
                cogs: netProfit === null ? null : 520,
                grossProfit: netProfit === null ? null : 430,
                returnCost: 30,
                operatingExpenses: netProfit === null ? null : 125,
                ebitda: netProfit === null ? null : netProfit,
                tax: 0,
                netProfit,
                lossAmount: netProfit !== null && netProfit < 0 ? Math.abs(netProfit) : (netProfit === null ? null : 0),
                grossMarginPercent: null,
                ebitdaMarginPercent: null,
                netMarginPercent: null,
                returnCostPercent: null,
                lossPercent: null,
            },
        });

        const extremeLoss = makeRow('p-loss', 'Extreme Loss', 2000000, -2000000);
        const missingCost = makeRow('p-missing', 'Missing Cost', null, null);
        const smallProfit = makeRow('p-win', 'Small Profit', 400, 150);

        const asc = sortProductCostRows([missingCost, smallProfit, extremeLoss], 'netProfit', 'asc');
        assert.deepEqual(asc.map((r) => r.productId), ['p-loss', 'p-win', 'p-missing']);

        const desc = sortProductCostRows([missingCost, extremeLoss, smallProfit], 'netProfit', 'desc');
        assert.deepEqual(desc.map((r) => r.productId), ['p-win', 'p-loss', 'p-missing']);
    });

    test('Regression: omsQueries and CostCalculatorClient enforce cost sync, clamping, and drawer completeness', () => {
        const queriesSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/db/omsQueries.ts'), 'utf8');
        const clientSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/admin/cost-calculator/CostCalculatorClient.tsx'), 'utf8');
        const numericInputSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/admin/NumericInput.tsx'), 'utf8');

        // omsQueries checks: costPrice fallback, purchasePrice null sync, clamped page, non-empty bulk fields
        assert.ok(queriesSrc.includes('p.costPrice !== undefined && p.costPrice !== null'));
        assert.ok(queriesSrc.includes('if (cleanData.purchasePrice !== undefined)'));
        assert.ok(queriesSrc.includes('const page = Math.min(Math.max(1, Math.floor(Number(params.page) || 1)), pages);'));
        assert.ok(queriesSrc.includes('Please select at least one cost field to apply.'));

        // CostCalculatorClient checks: sellingPriceIncludesVatMode in edit drawer, defaults toggle, dispatchPointsMatchDefaults
        assert.ok(clientSrc.includes('sellingPriceIncludesVatMode'));
        assert.ok(clientSrc.includes('Default: Selling Price Includes VAT'));
        assert.ok(clientSrc.includes('dispatchPointsMatchDefaults'));
        assert.ok(clientSrc.includes('isSavingProduct') && clientSrc.includes('isSavingDefaults') && clientSrc.includes('isBulkApplying'));
        assert.ok(clientSrc.includes('delete next[editingProduct.productId]'));
        assert.ok(clientSrc.includes('setLocalProductOverrides({})'));

        // Simplified 2-tab & progressive-disclosure Cost Calculator UI checks
        assert.ok(clientSrc.includes('activeTab'));
        assert.ok(clientSrc.includes('resultViewMode'));
        assert.ok(clientSrc.includes('showCostsSection'));
        assert.ok(clientSrc.includes('showDispatchSection'));
        assert.ok(clientSrc.includes('showBreakdownSection'));
        assert.ok(clientSrc.includes('loadProductById'));
        assert.ok(clientSrc.includes("from '@/components/admin/NumericInput'"));
        assert.ok(numericInputSrc.includes('function NumericInput'));
        assert.ok(numericInputSrc.includes('inputMode='));
        assert.ok(clientSrc.includes('calcAdCost'));
        assert.ok(clientSrc.includes('Ad Cost (৳/u)'));
        assert.ok(clientSrc.includes('Return Cost (৳/u'));
    });

    test('Ad Cost reduces EBITDA, tax, net profit, margin %, and per-point EBITDA contribution', () => {
        const inputs = {
            purchasePrice: 500,
            sellingPrice: 1050, // netUnitPrice = 1000 after 5% VAT
            packagingCost: 20,
            adCost: 50,
            extraExpense: 10,
            technicalCost: 5,
            courierCost: 80,
            vatPercent: 5,
            taxPercent: 10,
            sellingPriceIncludesVat: true,
            dispatchPoints: [
                { id: 'pt-a', name: 'Point A', dispatches: 60, returnCost: 30 },
                { id: 'pt-b', name: 'Point B', dispatches: 40, returnCost: 50 },
            ],
        };

        const res = calculateCosting(inputs);
        assert.equal(res.isValid, true);
        // Operating Expenses = (80 + 50 + 10 + 5) * 100 + 3800 = 18,300
        assert.equal(res.operatingExpenses, 18300);
        // Gross Profit = 48,000; EBITDA = 48,000 - 18,300 = 29,700
        assert.equal(res.ebitda, 29700);
        // Tax = 2,970; Net Profit = 26,730
        assert.equal(res.tax, 2970);
        assert.equal(res.netProfit, 26730);
        assert.equal(Number(res.netMarginPercent?.toFixed(2)), 26.73);
        const pointSum = res.perPoint.reduce((acc, p) => acc + p.ebitdaContribution, 0);
        assert.equal(pointSum, res.ebitda);

        assert.equal(validateCalculatorInputs({ ...inputs, adCost: -5 }).isValid, false);
    });

    test('Cost Calculator expands product sizes separately in dropdowns, catalog rows, and saveProductCost', () => {
        const queriesSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/db/omsQueries.ts'), 'utf8');
        const clientSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/admin/cost-calculator/CostCalculatorClient.tsx'), 'utf8');
        const profitPanelSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/admin/cost-calculator/ProfitCalculatorPanel.tsx'), 'utf8');
        const productModelSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/models/Product.ts'), 'utf8');

        assert.ok(productModelSrc.includes('costPrice?: number | null;'));
        assert.ok(queriesSrc.includes('sizes.$.costPrice'));
        assert.ok(queriesSrc.includes('sizes.$.price'));
        assert.ok(queriesSrc.includes('sz.costPrice !== undefined && sz.costPrice !== null'));
        assert.ok(clientSrc.includes('prod.sizeLabel ? ` [${prod.sizeLabel}]`'));
        assert.ok(clientSrc.includes('key={row.rowKey || row.productId}'));
        assert.ok(profitPanelSrc.includes('p.sizeLabel ? ` [${p.sizeLabel}]`'));
        assert.ok(queriesSrc.includes('notifyAdminPanel(['));
        assert.ok(queriesSrc.includes('product:${slug}'));
        assert.ok(queriesSrc.includes('matchedSize?.isDefault || activeSizes.length === 1'));

        const sizeSRow = {
            rowKey: 'p-1:s',
            productId: 'p-1',
            sizeId: 's',
            sizeLabel: 's (50 ml)',
            productName: 'Beauty Serum',
            sku: null,
            productImage: null,
            variantsDiffer: true,
            sellingPrice: 999,
            purchasePrice: 500,
            packagingCost: 20,
            extraExpense: 10,
            technicalCost: 5,
            courierCost: 80,
            vatPercent: 5,
            taxPercent: 10,
            sellingPriceIncludesVat: true,
            returnCostOverride: null,
            hasReturnOverride: false,
            blendedReturnCost: 38,
            status: 'profitable',
            outputs: { revenue: 951, cogs: 520, grossProfit: 431, returnCost: 38, operatingExpenses: 133, ebitda: 298, tax: 29.8, netProfit: 268.2, lossAmount: 0, grossMarginPercent: 45, ebitdaMarginPercent: 31, netMarginPercent: 28, returnCostPercent: 4, lossPercent: 0 },
        };
        const sizeMRow = { ...sizeSRow, rowKey: 'p-1:m', sizeId: 'm', sizeLabel: 'm (100 ml)', sellingPrice: 2000 };
        const filtered = filterProductCostRows([sizeSRow, sizeMRow], '50 ml', 'all');
        assert.equal(filtered.length, 1);
        assert.equal(filtered[0].sizeLabel, 's (50 ml)');
    });
});
