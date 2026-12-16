import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    buildDailySalesChartSeries,
    buildDailySalesCsv,
    buildProductSalesPieSlices,
    calculateProfitAnalytics,
    computeDailySalesRegisterRow,
    computeProductProfitabilityRow,
    computeProfitabilitySummary,
    DELIVERED_REVENUE_STATUSES,
    describePieArcPath,
    formatBdt,
    formatPct,
    formatVariantLabel,
    PAID_RETURN_STATUS,
    UNPAID_RETURN_STATUSES,
} from '../src/lib/costing/profitAnalytics.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, 'src', rel), 'utf8');

function approx(actual, expected, eps = 0.01) {
    assert.ok(
        Math.abs(actual - expected) <= eps,
        `Expected ${actual} to be within ${eps} of ${expected}`
    );
}

describe('OMS Sales Report — Profit & Cost Analytics Engine', () => {
    it('computes exact accounting formulas and two-point return costs', () => {
        // Point A: 60 dispatches, 5 returns @ 30 = 150
        // Point B: 40 dispatches, 5 returns @ 50 = 250
        // Delivered units sold = 90
        // Gross Sales = 90 * 1000 = 90000; Net Sales = 90000 - 2000 discount - 1000 refund = 87000
        // COGS = 90 * 400 = 36000 (packaging is in OpEx, NOT COGS)
        // Gross Profit = 87000 - 36000 = 51000
        // Operating Costs = (20+80+10+5)*90 + (150+250) = 10350 + 400 = 10750
        // EBITDA = 51000 - 10750 = 40250
        // VAT (5% of 87000) = 4350; Tax (10% of 40250) = 4025
        // Net Profit = 40250 - 4350 - 4025 = 31875
        const res = calculateProfitAnalytics({
            purchasePrice: 400,
            sellingPrice: 1000,
            packagingCost: 20,
            courierCost: 80,
            extraExpense: 10,
            technicalCost: 5,
            vatPercent: 5,
            taxPercent: 10,
            discountTotal: 2000,
            refundTotal: 1000,
            dispatchPoints: [
                { id: 'dp-a', name: 'Point A', dispatches: 60, returns: 5, returnCost: 30 },
                { id: 'dp-b', name: 'Point B', dispatches: 40, returns: 5, returnCost: 50 },
            ],
        });

        assert.equal(res.isValid, true);
        assert.equal(res.totalDispatches, 100);
        assert.equal(res.totalReturns, 10);
        assert.equal(res.unitsSold, 90);
        approx(res.grossSales, 90000);
        approx(res.netSales, 87000);
        approx(res.cogs, 36000);
        approx(res.grossProfit, 51000);
        approx(res.returnCostTotal, 400);
        approx(res.operatingCosts, 10750);
        approx(res.ebitda, 40250);
        approx(res.vatAmount, 4350);
        approx(res.taxAmount, 4025);
        approx(res.netProfit, 31875);
        assert.equal(res.lossAmount, 0);
        approx(res.marginPercent, (31875 / 87000) * 100);
        approx(res.returnCostPercent, (400 / 87000) * 100);
        assert.equal(res.lossPercent, 0);

        assert.equal(res.perPoint.length, 2);
        assert.equal(res.perPoint[0].deliveredUnits, 55);
        approx(res.perPoint[0].totalReturnCost, 150);
        approx(res.perPoint[0].returnCostSharePercent, 37.5);
        assert.equal(res.perPoint[1].deliveredUnits, 35);
        approx(res.perPoint[1].totalReturnCost, 250);
        approx(res.perPoint[1].returnCostSharePercent, 62.5);
    });

    it('guards divide-by-zero cleanly and formats non-finite values as "—"', () => {
        const zeroRes = calculateProfitAnalytics({
            purchasePrice: 300,
            sellingPrice: 800,
            packagingCost: 20,
            courierCost: 70,
            extraExpense: 10,
            technicalCost: 5,
            vatPercent: 5,
            taxPercent: 10,
            dispatchPoints: [
                { id: 'dp-a', name: 'Point A', dispatches: 0, returns: 0, returnCost: 30 },
                { id: 'dp-b', name: 'Point B', dispatches: 0, returns: 0, returnCost: 50 },
            ],
        });

        assert.equal(zeroRes.isValid, true);
        assert.equal(zeroRes.netSales, 0);
        assert.equal(zeroRes.marginPercent, null);
        assert.equal(zeroRes.returnCostPercent, null);
        assert.equal(zeroRes.lossPercent, null);
        assert.equal(formatPct(zeroRes.marginPercent), '—');
        assert.equal(formatPct(zeroRes.returnCostPercent), '—');
        assert.equal(formatPct(zeroRes.lossPercent), '—');
        assert.equal(formatBdt(NaN), '—');
        assert.equal(formatBdt(Infinity), '—');
        assert.equal(formatBdt(null), '—');
    });

    it('computes loss amount and loss % correctly when Net Profit < 0 (no tax on negative EBITDA)', () => {
        // 10 dispatches, 4 returns @ 100 = 400 return cost; 6 sold @ 500 = 3000 net sales
        // COGS = 6 * 400 = 2400 -> Gross Profit = 600
        // OpEx = (30+80+20+10)*6 + 400 = 840 + 400 = 1240
        // EBITDA = 600 - 1240 = -640 -> Tax = 0
        // VAT = 3000 * 5% = 150 -> Net Profit = -640 - 150 - 0 = -790
        const lossRes = calculateProfitAnalytics({
            purchasePrice: 400,
            sellingPrice: 500,
            packagingCost: 30,
            courierCost: 80,
            extraExpense: 20,
            technicalCost: 10,
            vatPercent: 5,
            taxPercent: 10,
            dispatchPoints: [
                { id: 'dp-a', name: 'Point A', dispatches: 10, returns: 4, returnCost: 100 },
            ],
        });

        assert.equal(lossRes.taxAmount, 0);
        approx(lossRes.ebitda, -640);
        approx(lossRes.netProfit, -790);
        approx(lossRes.lossAmount, 790);
        approx(lossRes.lossPercent, (790 / 3000) * 100);
        approx(lossRes.marginPercent, (-790 / 3000) * 100);
    });

    it('excludes unsold inventory from COGS and excludes paid_return from unpaid return costs', () => {
        assert.deepEqual([...DELIVERED_REVENUE_STATUSES], ['delivered']);
        assert.equal(UNPAID_RETURN_STATUSES.includes(PAID_RETURN_STATUS), false);

        // 500 unsold units in stock must NOT enter COGS — only 4 delivered units count
        const row = computeProductProfitabilityRow(
            {
                productId: 'prod-1',
                unitsSold: 4,
                grossSales: 4000,
                discountTotal: 200,
                actualCourierCost: 240,
                missingCourierUnits: 0,
                returnedUnits: 2,
                paidReturnUnits: 3, // informational only — excluded from returnCostTotal
                actualReturnCost: 0,
                unpricedReturnEntries: [
                    { dispatchPoint: 'dp-main', share: 1 },
                    { dispatchPoint: 'dp-sec', share: 1 },
                ],
            },
            {
                productId: 'prod-1',
                productName: 'Centella Serum',
                productImage: null,
                sku: 'CS-01',
                sellingPrice: 1000,
                stockQuantity: 500, // Large unsold stock
                purchasePrice: 350,
                packagingCost: 20,
                extraExpense: 10,
                technicalCost: 5,
                courierCost: 80,
                vatPercent: 5,
                taxPercent: 10,
                returnCostOverride: null,
                dispatchPoints: [
                    { id: 'dp-main', name: 'Main Hub', dispatches: 60, returns: 2, returnCost: 30 },
                    { id: 'dp-sec', name: 'Secondary Hub', dispatches: 40, returns: 2, returnCost: 50 },
                ],
            }
        );

        // COGS must be 4 * 350 = 1400 (NOT 500 * 350)
        assert.equal(row.costMissing, false);
        approx(row.netSales, 3800);
        approx(row.cogs, 1400);
        approx(row.grossProfit, 2400);
        // Return cost = 1*30 + 1*50 = 80; packaging=80, courier=240 (actual), extra=40, tech=20 => OpEx=460
        approx(row.returnCostTotal, 80);
        approx(row.operatingCosts, 460);
        approx(row.ebitda, 1940);
        approx(row.vatAmount, 190);
        approx(row.taxAmount, 194);
        approx(row.netProfit, 1556);
    });

    it('flags missing purchase price as costMissing and excludes it from summary profit totals', () => {
        const missingRow = computeProductProfitabilityRow(
            {
                productId: 'prod-missing',
                unitsSold: 10,
                grossSales: 10000,
                discountTotal: 0,
                actualCourierCost: 600,
                missingCourierUnits: 0,
                returnedUnits: 0,
                paidReturnUnits: 0,
                actualReturnCost: 0,
                unpricedReturnEntries: [],
            },
            {
                productId: 'prod-missing',
                productName: 'Unpriced Cleanser',
                productImage: null,
                sku: 'UC-99',
                sellingPrice: 1000,
                stockQuantity: 50,
                purchasePrice: null,
                packagingCost: 20,
                extraExpense: 10,
                technicalCost: 5,
                courierCost: 80,
                vatPercent: 5,
                taxPercent: 10,
                returnCostOverride: null,
                dispatchPoints: [{ id: 'dp-main', name: 'Main Hub', dispatches: 10, returns: 0, returnCost: 30 }],
            }
        );

        assert.equal(missingRow.costMissing, true);
        assert.equal(missingRow.cogs, null);
        assert.equal(missingRow.grossProfit, null);
        assert.equal(missingRow.ebitda, null);
        assert.equal(missingRow.netProfit, null);
        assert.equal(missingRow.marginPercent, null);

        const costedRow = computeProductProfitabilityRow(
            {
                productId: 'prod-ok',
                unitsSold: 5,
                grossSales: 5000,
                discountTotal: 0,
                actualCourierCost: 300,
                missingCourierUnits: 0,
                returnedUnits: 0,
                paidReturnUnits: 0,
                actualReturnCost: 0,
                unpricedReturnEntries: [],
            },
            {
                productId: 'prod-ok',
                productName: 'Toner',
                productImage: null,
                sku: 'TN-01',
                sellingPrice: 1000,
                stockQuantity: 20,
                purchasePrice: 400,
                packagingCost: 20,
                extraExpense: 10,
                technicalCost: 5,
                courierCost: 80,
                vatPercent: 5,
                taxPercent: 10,
                returnCostOverride: null,
                dispatchPoints: [{ id: 'dp-main', name: 'Main Hub', dispatches: 10, returns: 0, returnCost: 30 }],
            }
        );

        const summary = computeProfitabilitySummary([missingRow, costedRow]);
        assert.equal(summary.totalProducts, 2);
        assert.equal(summary.costMissingCount, 1);
        assert.equal(summary.costedProductsCount, 1);
        approx(summary.totalNetSalesAll, 15000);
        approx(summary.costMissingNetSales, 10000);
        approx(summary.costedNetSales, 5000);
        approx(summary.totalCogs, 2000);
        approx(summary.totalNetProfit, costedRow.netProfit);
    });

    it('computes Daily Actual Sales Register row & CSV export without projections or estimates', () => {
        const dayRow = computeDailySalesRegisterRow({
            dateKey: '2026-12-15',
            deliveredOrderCount: 3,
            unitsSold: 5,
            grossSales: 5000,
            discountTotal: 250,
            codRevenue: 3750,
            onlineRevenue: 1000,
            actualCourierCost: 180,
            missingCourierUnits: 0,
            cogs: 2000,
            hasCostMissing: false,
            packagingTotal: 100,
            extraExpenseTotal: 50,
            technicalCostTotal: 25,
            fallbackCourierTotal: 0,
            returnedOrders: 1,
            returnedUnits: 1,
            paidReturnOrders: 0,
            actualReturnCost: 0,
            fallbackReturnCost: 30,
            vatAmount: 237.5,
            taxPercent: 10,
            invoices: [
                {
                    orderId: 'ord-1',
                    orderNumber: 'VC-1512-001',
                    customerName: 'Nafis Hasan',
                    paymentMethod: 'cod',
                    itemsCount: 2,
                    grossAmount: 2000,
                    discountAmount: 0,
                    netAmount: 2000,
                    deliveredAt: '2026-12-15T10:00:00.000Z',
                },
            ],
        });

        approx(dayRow.netSales, 4750);
        approx(dayRow.cogs, 2000);
        approx(dayRow.grossProfit, 2750);
        approx(dayRow.operatingCosts, 385); // 100 + 180 + 30 + 50 + 25
        approx(dayRow.ebitda, 2365);
        approx(dayRow.vatAmount, 237.5);
        approx(dayRow.taxAmount, 236.5);
        approx(dayRow.netProfit, 1891);
        approx(dayRow.marginPercent, (1891 / 4750) * 100);

        const missingCostDay = computeDailySalesRegisterRow({
            dateKey: '2026-12-14',
            deliveredOrderCount: 1,
            unitsSold: 2,
            grossSales: 1000,
            discountTotal: 0,
            codRevenue: 1000,
            onlineRevenue: 0,
            actualCourierCost: 60,
            missingCourierUnits: 0,
            cogs: null,
            hasCostMissing: true,
            packagingTotal: 40,
            extraExpenseTotal: 20,
            technicalCostTotal: 10,
            fallbackCourierTotal: 0,
            returnedOrders: 0,
            returnedUnits: 0,
            paidReturnOrders: 0,
            actualReturnCost: 0,
            fallbackReturnCost: 0,
            vatAmount: null,
            taxPercent: 10,
            invoices: [],
        });
        assert.equal(missingCostDay.hasCostMissing, true);
        assert.equal(missingCostDay.cogs, null);
        assert.equal(missingCostDay.netProfit, null);
        assert.equal(formatBdt(missingCostDay.netProfit), '—');

        const csv = buildDailySalesCsv([dayRow, missingCostDay]);
        const csvLines = csv.split('\r\n');
        assert.equal(csvLines.length, 3);
        assert.ok(csvLines[0].startsWith('Date,Delivered Orders,Units Sold,Gross Sales (BDT)'));
        assert.ok(csvLines[1].includes('2026-12-15,3,5,5000.00,250.00,4750.00'));
    });

    it('enforces actual realized delivered sales (zero projected/hypothetical calculator) on /admin/analytics', () => {
        const orderSrc = readSrc('lib/models/Order.ts');
        const costDefaultsSrc = readSrc('lib/models/CostDefaults.ts');
        const queriesSrc = readSrc('lib/db/omsQueries.ts');
        const analyticsSrc = readSrc('app/admin/analytics/page.tsx');
        const sectionSrc = readSrc('components/admin/ProfitCostAnalyticsSection.tsx');

        assert.ok(orderSrc.includes('dispatchPoint:'));
        assert.ok(orderSrc.includes('returnCharge:'));
        assert.ok(costDefaultsSrc.includes('returns:'));
        assert.ok(queriesSrc.includes('export async function getProductProfitabilityReport'));
        assert.ok(queriesSrc.includes('Order.aggregate('));
        assert.ok(queriesSrc.includes('dailyLedger'));
        assert.ok(queriesSrc.includes("const isActualDeliveredSale = status === 'delivered';"));
        assert.ok(analyticsSrc.includes('<ProfitCostAnalyticsSection />'));
        assert.ok(!analyticsSrc.includes('Total Projected Sales'));
        assert.ok(sectionSrc.includes('Daily Actual Sales Register'));
        assert.ok(sectionSrc.includes('key={row.rowKey}'));
        assert.ok(queriesSrc.includes("sizeId: { $ifNull: ['$orderItems.sizeId', null] }"));
        assert.ok(!sectionSrc.includes('useState<number>(400)'));
        assert.ok(!sectionSrc.includes('useState<number>(1000)'));
    });

    it('separates product size/variant rows cleanly and computes per-variant profitability', () => {
        assert.equal(formatVariantLabel('s', '50 ml'), 's (50 ml)');
        assert.equal(formatVariantLabel('', '100 ml'), '100 ml');
        assert.equal(formatVariantLabel('100 ml', '100 ml'), '100 ml');
        assert.equal(formatVariantLabel(null, null), null);

        const sizeS = computeProductProfitabilityRow(
            {
                productId: 'prod-b5',
                unitsSold: 20,
                grossSales: 19980,
                discountTotal: 0,
                actualCourierCost: 0,
                missingCourierUnits: 20,
                returnedUnits: 1,
                paidReturnUnits: 0,
                actualReturnCost: 0,
                unpricedReturnEntries: [{ dispatchPoint: null, share: 1 }],
            },
            {
                rowKey: 'prod-b5:size-s',
                productId: 'prod-b5',
                sizeId: 'size-s',
                sizeLabel: 's (50 ml)',
                productName: 'Beauty of joeson B5',
                productImage: null,
                sku: null,
                sellingPrice: 999,
                stockQuantity: 1,
                purchasePrice: 1000,
                packagingCost: 20,
                extraExpense: 10,
                technicalCost: 10,
                courierCost: 0,
                vatPercent: 0,
                taxPercent: 0,
                returnCostOverride: 100,
                dispatchPoints: [{ id: 'dp-main', name: 'Main Hub', dispatches: 60, returns: 1, returnCost: 30 }],
            }
        );

        const sizeM = computeProductProfitabilityRow(
            {
                productId: 'prod-b5',
                unitsSold: 20,
                grossSales: 40000,
                discountTotal: 0,
                actualCourierCost: 0,
                missingCourierUnits: 20,
                returnedUnits: 0,
                paidReturnUnits: 0,
                actualReturnCost: 0,
                unpricedReturnEntries: [],
            },
            {
                rowKey: 'prod-b5:size-m',
                productId: 'prod-b5',
                sizeId: 'size-m',
                sizeLabel: 'm (100 ml)',
                productName: 'Beauty of joeson B5',
                productImage: null,
                sku: null,
                sellingPrice: 2000,
                stockQuantity: 96,
                purchasePrice: 1000,
                packagingCost: 20,
                extraExpense: 10,
                technicalCost: 10,
                courierCost: 0,
                vatPercent: 0,
                taxPercent: 0,
                returnCostOverride: 100,
                dispatchPoints: [{ id: 'dp-main', name: 'Main Hub', dispatches: 60, returns: 0, returnCost: 30 }],
            }
        );

        assert.equal(sizeS.rowKey, 'prod-b5:size-s');
        assert.equal(sizeS.sizeLabel, 's (50 ml)');
        approx(sizeS.netSales, 19980);
        approx(sizeS.cogs, 20000);
        approx(sizeS.operatingCosts, 900); // 20*(20+10+10) + 100 return = 900
        approx(sizeS.netProfit, -920); // -20 gross profit - 900 opex

        assert.equal(sizeM.rowKey, 'prod-b5:size-m');
        assert.equal(sizeM.sizeLabel, 'm (100 ml)');
        approx(sizeM.netSales, 40000);
        approx(sizeM.cogs, 20000);
        approx(sizeM.operatingCosts, 800); // 20*(20+10+10)
        approx(sizeM.netProfit, 19200);

        const summary = computeProfitabilitySummary([sizeS, sizeM]);
        assert.equal(summary.totalUnitsSold, 40);
        approx(summary.totalNetSalesAll, 59980);
        approx(summary.totalNetProfit, 18280);
    });

    it('builds Daily Actual Sales chart series across All Active Days, 15D, 30D, and 60D in Asia/Dhaka', () => {
        const allDaily = [
            { isoDate: '2026-11-09', date: 'Nov 9', revenue: 261180, count: 6 },
            { isoDate: '2026-12-07', date: 'Dec 7', revenue: 1000, count: 1 },
            { isoDate: '2026-11-15', date: 'Nov 15', revenue: 300000, count: 3 },
        ];

        const allSeries = buildDailySalesChartSeries(allDaily, 'all', '2026-12-16');
        assert.deepEqual(
            allSeries.map((p) => p.isoDate),
            ['2026-11-09', '2026-11-15', '2026-12-07']
        );
        assert.equal(allSeries[0].revenue, 261180);
        assert.equal(allSeries[1].count, 3);

        const last15 = buildDailySalesChartSeries(allDaily, '15d', '2026-12-16');
        assert.equal(last15.length, 15);
        assert.equal(last15[0].isoDate, '2026-12-02');
        assert.equal(last15[14].isoDate, '2026-12-16');
        assert.equal(last15.find((p) => p.isoDate === '2026-12-07')?.revenue, 1000);
        assert.equal(last15.find((p) => p.isoDate === '2026-12-16')?.revenue, 0);

        const last30 = buildDailySalesChartSeries(allDaily, '30d', '2026-12-16');
        assert.equal(last30.length, 30);
        assert.equal(last30[0].isoDate, '2026-11-17');

        const last60 = buildDailySalesChartSeries(allDaily, '60d', '2026-12-16');
        assert.equal(last60.length, 60);
        assert.equal(last60.find((p) => p.isoDate === '2026-11-09')?.revenue, 261180);
        assert.equal(last60.find((p) => p.isoDate === '2026-11-15')?.revenue, 300000);
    });

    it('builds Product Sales Breakdown pie slices by revenue and units and renders full/partial SVG arcs', () => {
        const products = [
            { productId: 'p1', productName: 'Product A', revenue: 500000, units: 5, orderCount: 4 },
            { productId: 'p2', productName: 'Product B', revenue: 59980, units: 40, orderCount: 4 },
            { productId: 'p3', productName: 'Product C', revenue: 1200, units: 4, orderCount: 1 },
            { productId: 'p4', productName: 'Product D', revenue: 1000, units: 1, orderCount: 1 },
            { productId: 'p5', productName: 'Product E', revenue: 0, units: 0, orderCount: 0 },
        ];

        const byRevenue = buildProductSalesPieSlices(products, 'revenue', 3);
        assert.equal(byRevenue.length, 3);
        assert.equal(byRevenue[0].productId, 'p1');
        assert.equal(byRevenue[1].productId, 'p2');
        assert.equal(byRevenue[2].productId, '__other__');
        assert.equal(byRevenue[2].productName, 'Other Products');
        approx(byRevenue[2].revenue, 2200);
        approx(byRevenue.reduce((s, x) => s + x.sharePercent, 0), 100);
        assert.equal(byRevenue[2].endAngle, 360);

        const byUnits = buildProductSalesPieSlices(products, 'units', 7);
        assert.equal(byUnits.length, 4);
        assert.equal(byUnits[0].productId, 'p2');
        assert.equal(byUnits[0].units, 40);

        const fullDonutPath = describePieArcPath(110, 110, 90, 54, 0, 360);
        assert.ok(fullDonutPath.length > 20 && !fullDonutPath.includes('NaN'));
        const wedgePath = describePieArcPath(110, 110, 90, 54, 0, 90);
        assert.ok(wedgePath.includes('A 90 90') && !wedgePath.includes('NaN'));

        assert.deepEqual(buildProductSalesPieSlices([], 'revenue'), []);
        assert.deepEqual(
            buildProductSalesPieSlices([{ productId: 'z', productName: 'Zero', revenue: 0, units: 0, orderCount: 0 }], 'revenue'),
            []
        );
    });
});
