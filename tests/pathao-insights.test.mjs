import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    PATHAO_INSIGHT_BUCKETS,
    classifyPathaoOrderBucket,
    aggregatePathaoOrdersInsight,
    resolveInsightDateCutoff,
} from '@/lib/couriers/pathaoInsights';

const OMS_ROOT = process.cwd();

test('classifyPathaoOrderBucket maps all 8 Pathao order insight categories accurately', () => {
    assert.equal(classifyPathaoOrderBucket({ rawStatus: 'Delivered', orderStatus: 'delivered' }), 'delivered');
    assert.equal(classifyPathaoOrderBucket({ rawStatus: 'Payment_Invoice', orderStatus: 'delivered' }), 'delivered');
    assert.equal(classifyPathaoOrderBucket({ rawStatus: 'In_Transit', orderStatus: 'in_transit' }), 'active_deliveries');
    assert.equal(classifyPathaoOrderBucket({ rawStatus: 'Pickup_Requested', orderStatus: 'shipped' }), 'active_deliveries');
    assert.equal(classifyPathaoOrderBucket({ rawStatus: 'Delivery_Failed', orderStatus: 'courier_hold' }), 'on_hold');
    assert.equal(classifyPathaoOrderBucket({ rawStatus: 'On_Hold', orderStatus: 'courier_hold' }), 'on_hold');
    assert.equal(classifyPathaoOrderBucket({ rawStatus: 'Return', orderStatus: 'returning' }), 'regular_return');
    assert.equal(classifyPathaoOrderBucket({ rawStatus: 'Returned', orderStatus: 'return_received' }), 'regular_return');
    assert.equal(classifyPathaoOrderBucket({ rawStatus: 'Paid_Return', orderStatus: 'returning' }), 'paid_return');
    assert.equal(classifyPathaoOrderBucket({ rawStatus: 'Partial_Return', orderStatus: 'partial_return' }), 'partial_return');
    assert.equal(classifyPathaoOrderBucket({ rawStatus: 'Partial_Delivery', orderStatus: 'partial_delivered' }), 'partial_return');
    assert.equal(classifyPathaoOrderBucket({ rawStatus: 'Exchange', orderStatus: 'in_transit' }), 'exchange');
    assert.equal(classifyPathaoOrderBucket({ rawStatus: 'Cancelled', orderStatus: 'cancelled' }), 'others');
});

test('aggregatePathaoOrdersInsight computes accurate totals for empty and mixed Pathao orders', () => {
    const empty = aggregatePathaoOrdersInsight([], {
        range: '30d',
        pathaoConnected: true,
        environment: 'live',
    });
    assert.equal(empty.totalOrders, 0);
    assert.equal(empty.totalAmount, 0);
    assert.equal(empty.buckets.length, PATHAO_INSIGHT_BUCKETS.length);
    for (const b of empty.buckets) {
        assert.equal(b.count, 0);
        assert.equal(b.pct, 0);
        assert.equal(b.amount, 0);
    }

    const mixed = aggregatePathaoOrdersInsight(
        [
            {
                status: 'delivered',
                total: 1500,
                shippingCost: 60,
                courier: { rawStatus: 'Delivered', status: 'delivered', codAmount: 1500, collectedAmount: 1500, courierCharge: 60 },
            },
            {
                status: 'in_transit',
                total: 2000,
                shippingCost: 110,
                courier: { rawStatus: 'In_Transit', status: 'in_transit', codAmount: 2000, courierCharge: 110 },
            },
            {
                status: 'courier_hold',
                total: 1000,
                shippingCost: 60,
                courier: { rawStatus: 'Delivery_Failed', status: 'courier_hold', codAmount: 1000, courierCharge: 60 },
            },
            {
                status: 'returning',
                total: 500,
                shippingCost: 60,
                courier: { rawStatus: 'Return', status: 'returning', codAmount: 500, courierCharge: 60 },
            },
            {
                status: 'partial_return',
                total: 1200,
                shippingCost: 70,
                courier: { rawStatus: 'Partial_Return', status: 'partial_return', codAmount: 1200, collectedAmount: 0, courierCharge: 70 },
            },
        ],
        {
            range: '30d',
            syncedOrdersCount: 3,
            updatedOrdersCount: 1,
            warehouseName: 'VALLEY CENTIA',
            warehouseId: 75465,
            pathaoConnected: true,
            environment: 'live',
        }
    );

    assert.equal(mixed.totalOrders, 5);
    assert.equal(mixed.totalAmount, 6200);
    assert.equal(mixed.summary.deliveryRatePct, 20);
    assert.equal(mixed.summary.returnRatePct, 40);
    assert.equal(mixed.summary.deliveredValue, 1500);
    assert.equal(mixed.summary.activeValue, 2000);
    // Partial Return & Regular Return: ৳0 collected (unreceived & return charge unpaid)
    assert.equal(mixed.summary.collectedAmount, 1500);
    assert.equal(mixed.summary.totalDeliveryFee, 360);
    assert.equal(mixed.summary.unpaidReturnFee, 130);
});

test('resolveInsightDateCutoff handles all ranges properly', () => {
    const fixedNow = Date.UTC(2026, 11, 14, 15, 0, 0);
    assert.equal(resolveInsightDateCutoff('all', fixedNow), null);
    assert.ok(resolveInsightDateCutoff('today', fixedNow) instanceof Date);
    assert.equal(resolveInsightDateCutoff('7d', fixedNow).getTime(), fixedNow - 7 * 86_400_000);
    assert.equal(resolveInsightDateCutoff('30d', fixedNow).getTime(), fixedNow - 30 * 86_400_000);
    assert.equal(resolveInsightDateCutoff('90d', fixedNow).getTime(), fixedNow - 90 * 86_400_000);
});

test('Courier Shipments page mounts PathaoOrdersInsightCard without removing existing features', () => {
    const routeSrc = fs.readFileSync(
        path.join(OMS_ROOT, 'src/app/api/admin/couriers/pathao-insights/route.ts'),
        'utf8'
    );
    const clientSrc = fs.readFileSync(
        path.join(OMS_ROOT, 'src/app/admin/couriers/CourierShipmentsClient.tsx'),
        'utf8'
    );

    assert.match(routeSrc, /getAuthorizedAdminOrNull/);
    assert.match(routeSrc, /syncCourierStatusInternal/);
    assert.match(routeSrc, /aggregatePathaoOrdersInsight/);

    // New widget mounted cleanly alongside existing metrics, diagnostic console, and table
    assert.match(clientSrc, /PathaoOrdersInsightCard/);
    assert.match(clientSrc, /API Diagnostic Console/);
    assert.match(clientSrc, /METRICS CARDS/);
    assert.match(clientSrc, /handleBulkSync/);
});

test('Paid Return tab, live Pathao sync endpoint, and collectedAmount parser are wired', () => {
    const syncRouteSrc = fs.readFileSync(
        path.join(OMS_ROOT, 'src/app/api/admin/orders/paid-returns/sync/route.ts'),
        'utf8'
    );
    const ordersClientSrc = fs.readFileSync(
        path.join(OMS_ROOT, 'src/app/admin/orders/OrdersCommandCenterClient.tsx'),
        'utf8'
    );
    const pathaoAdapterSrc = fs.readFileSync(
        path.join(OMS_ROOT, 'src/lib/couriers/pathao.ts'),
        'utf8'
    );

    assert.match(syncRouteSrc, /getAuthorizedAdminOrNull/);
    assert.match(syncRouteSrc, /syncCourierStatusInternal/);
    assert.match(syncRouteSrc, /paid_return/);

    assert.match(ordersClientSrc, /key:\s*'paid_return'/);
    assert.match(ordersClientSrc, /\/api\/admin\/orders\/paid-returns\/sync/);
    assert.match(ordersClientSrc, /Sync Live from Pathao/);

    assert.match(pathaoAdapterSrc, /collected_amount/);
    assert.match(pathaoAdapterSrc, /collectedAmount:/);
});
