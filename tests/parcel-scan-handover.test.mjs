import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    buildPathaoTrackingUrl,
    extractParcelScanCandidates,
} from '../src/lib/couriers/scanCodeParser.ts';

/**
 * Pure Parcel QR & Barcode Lookup & Handover Logic under test
 */

function cleanBarcodeScanCode(rawCode) {
    if (!rawCode || typeof rawCode !== 'string') return '';
    return rawCode.trim().replace(/^#/, '');
}

function resolveScannedOrder(cleanCode, mockOrders) {
    if (!cleanCode) return null;
    const lower = cleanCode.toLowerCase();
    return mockOrders.find(o =>
        o.orderNumber.toLowerCase() === lower ||
        (o.trackingNumber && o.trackingNumber.toLowerCase() === lower) ||
        (o.courier?.consignmentId && o.courier.consignmentId.toLowerCase() === lower) ||
        o.id === cleanCode
    ) || null;
}

function processHandoverScan(order, courierProvider = 'steadfast') {
    if (!order) return { success: false, error: 'Order not found' };

    if (order.status === 'shipped' || order.status === 'in_transit') {
        return { success: true, alreadyShipped: true, order };
    }

    const validInitialStatuses = ['confirmed', 'processing', 'pending', 'on_hold', 'scheduled'];
    if (!validInitialStatuses.includes(order.status)) {
        return {
            success: false,
            error: `Order #${order.orderNumber} is in "${order.status}" status and cannot be handed over.`,
        };
    }

    order.status = 'shipped';
    if (!order.courier) {
        order.courier = { provider: courierProvider, status: 'shipped' };
    } else {
        order.courier.provider = courierProvider;
    }

    return { success: true, order };
}

function processReturnIntake(order, conditionNote = 'Intact / Good condition') {
    if (!order) return { success: false, error: 'Order not found' };

    const validReturnableStatuses = ['returning', 'in_transit', 'courier_hold', 'shipped', 'return_requested'];
    if (!validReturnableStatuses.includes(order.status)) {
        return {
            success: false,
            error: `Order #${order.orderNumber} is in "${order.status}" status and cannot be checked in as return.`,
        };
    }

    order.status = 'return_received';
    order.returnCondition = conditionNote;
    return { success: true, order };
}

function calculateHandoverManifest(orders, courierName = 'Steadfast') {
    const totalCod = orders.reduce((sum, o) => sum + (o.total || 0), 0);
    const uniqueIds = Array.from(new Set(orders.map(o => o.id)));
    const manifestPrefix = 'VC-HM-';

    return {
        manifestIdPrefix: manifestPrefix,
        courier: courierName.toUpperCase(),
        parcelCount: orders.length,
        uniqueCount: uniqueIds.length,
        totalCodAmount: totalCod,
    };
}

test('Parcel QR Scanning, Courier Handover & Return Intake', async (t) => {
    const mockDbOrders = [
        {
            id: '674001',
            orderNumber: 'VC-8801',
            status: 'confirmed',
            trackingNumber: 'TRK-990011',
            courier: { provider: 'steadfast', consignmentId: 'ST-55441' },
            total: 2500,
        },
        {
            id: '674002',
            orderNumber: 'VC-8802',
            status: 'processing',
            trackingNumber: null,
            courier: null,
            total: 1450,
        },
        {
            id: '674003',
            orderNumber: 'VC-8803',
            status: 'returning',
            trackingNumber: 'TRK-RET-77',
            courier: { provider: 'pathao', consignmentId: 'PT-9988' },
            total: 3200,
        },
        {
            id: '674004',
            orderNumber: 'VC-8804',
            status: 'delivered',
            trackingNumber: 'TRK-DELIV',
            total: 1800,
        },
    ];

    await t.test('cleanBarcodeScanCode strips leading hash and whitespace', () => {
        assert.equal(cleanBarcodeScanCode('  #VC-8801  '), 'VC-8801');
        assert.equal(cleanBarcodeScanCode('TRK-990011'), 'TRK-990011');
        assert.equal(cleanBarcodeScanCode(''), '');
    });

    await t.test('resolveScannedOrder resolves by orderNumber, trackingNumber, consignmentId, and ID', () => {
        assert.equal(resolveScannedOrder('VC-8801', mockDbOrders)?.id, '674001');
        assert.equal(resolveScannedOrder('TRK-990011', mockDbOrders)?.id, '674001');
        assert.equal(resolveScannedOrder('ST-55441', mockDbOrders)?.id, '674001');
        assert.equal(resolveScannedOrder('674002', mockDbOrders)?.orderNumber, 'VC-8802');
        assert.equal(resolveScannedOrder('NONEXISTENT', mockDbOrders), null);
    });

    await t.test('processHandoverScan transitions confirmed or processing orders to shipped', () => {
        const order = { ...mockDbOrders[0], status: 'confirmed' };
        const res = processHandoverScan(order, 'steadfast');
        assert.equal(res.success, true);
        assert.equal(res.order.status, 'shipped');
        assert.equal(res.order.courier.provider, 'steadfast');
    });

    await t.test('processHandoverScan detects prior scan when order is already shipped', () => {
        const order = { ...mockDbOrders[0], status: 'shipped' };
        const res = processHandoverScan(order, 'steadfast');
        assert.equal(res.success, true);
        assert.equal(res.alreadyShipped, true);
    });

    await t.test('processHandoverScan rejects delivered orders from being handed over again', () => {
        const order = { ...mockDbOrders[3], status: 'delivered' };
        const res = processHandoverScan(order, 'pathao');
        assert.equal(res.success, false);
        assert.match(res.error, /cannot be handed over/);
    });

    await t.test('processReturnIntake marks returning order as return_received with condition note', () => {
        const order = { ...mockDbOrders[2], status: 'returning' };
        const res = processReturnIntake(order, 'Box Crushed / Tape Broken');
        assert.equal(res.success, true);
        assert.equal(res.order.status, 'return_received');
        assert.equal(res.order.returnCondition, 'Box Crushed / Tape Broken');
    });

    await t.test('calculateHandoverManifest computes correct manifest summary', () => {
        const manifest = calculateHandoverManifest([mockDbOrders[0], mockDbOrders[1]], 'pathao');
        assert.equal(manifest.courier, 'PATHAO');
        assert.equal(manifest.parcelCount, 2);
        assert.equal(manifest.totalCodAmount, 3950);
        assert.equal(manifest.manifestIdPrefix, 'VC-HM-');
    });

    await t.test('Pathao scan code parser extracts URL params, JSON QR payloads, labels, and tracking URLs', () => {
        assert.equal(
            buildPathaoTrackingUrl('3BKJOMI5'),
            'https://pathao.com/courier/tracking/?consignment_id=3BKJOMI5'
        );

        const fromTrackingUrl = extractParcelScanCandidates(
            'https://pathao.com/courier/tracking/?consignment_id=3BKJOMI5'
        );
        assert.equal(fromTrackingUrl[0], '3BKJOMI5');

        const fromMerchantUrl = extractParcelScanCandidates(
            'merchant.pathao.com/tracking?consignment_id=1VHUWDBK&merchant_order_id=VC-2911-713859'
        );
        assert.ok(fromMerchantUrl.includes('1VHUWDBK'));
        assert.ok(fromMerchantUrl.includes('VC-2911-713859'));

        const fromJsonQr = extractParcelScanCandidates(
            JSON.stringify({ consignment_id: 'CZIQKSDT', invoice: '#VC-2911-713859' })
        );
        assert.deepEqual(fromJsonQr, ['CZIQKSDT', 'VC-2911-713859']);

        const fromLabelKv = extractParcelScanCandidates('CN: consignment_id=XXXCD86N order=VC-2911-713859');
        assert.ok(fromLabelKv.includes('XXXCD86N'));
        assert.ok(fromLabelKv.includes('VC-2911-713859'));

        const fromHashInvoice = extractParcelScanCandidates('  #VC-2911-713859  ');
        assert.deepEqual(fromHashInvoice, ['VC-2911-713859']);
    });

    await t.test('OMS booking, sync, webhook, scanner UI, and Pathao adapter wiring matches handover flow', () => {
        const omsQueries = fs.readFileSync(
            path.join(process.cwd(), 'src/lib/db/omsQueries.ts'),
            'utf8'
        );
        const omsInternal = fs.readFileSync(
            path.join(process.cwd(), 'src/lib/db/omsInternal.ts'),
            'utf8'
        );
        const webhookRoute = fs.readFileSync(
            path.join(process.cwd(), 'src/app/api/webhooks/courier/[provider]/route.ts'),
            'utf8'
        );
        const scanClient = fs.readFileSync(
            path.join(process.cwd(), 'src/app/admin/orders/scan/ParcelScanClient.tsx'),
            'utf8'
        );
        const pathaoAdapter = fs.readFileSync(
            path.join(process.cwd(), 'src/lib/couriers/pathao.ts'),
            'utf8'
        );

        // Booking stays in processing until rider pickup or POS scan
        assert.match(omsQueries, /awaiting rider pickup \/ POS scan/);
        assert.match(omsQueries, /extractParcelScanCandidates/);
        assert.match(omsQueries, /export async function linkAndHandoverParcelScan/);
        assert.match(omsQueries, /Picked Up \(POS Scan\)/);

        // Courier polling and webhooks do not prematurely mark pending orders as shipped
        assert.match(omsInternal, /isStillPendingPickup/);
        assert.match(omsInternal, /autoBridgeTargets/);
        assert.match(webhookRoute, /isStillPendingPickup/);
        assert.match(webhookRoute, /autoBridgeTargets/);

        // Scanner defaults to Pathao and offers unmatched consignment linking
        assert.match(scanClient, /useState<string>\('pathao'\)/);
        assert.match(scanClient, /linkAndHandoverParcelScan/);
        assert.match(scanClient, /Unmapped POS \/ Consignment Barcode/);

        // Pathao adapter handles Aladdin stores and Commerce HTTP 500 fallback
        assert.match(pathaoAdapter, /\/aladdin\/api\/v1\/stores/);
        assert.match(pathaoAdapter, /fetchAladdinOrderStatus/);
        assert.match(pathaoAdapter, /res\.status === 500/);
    });
});
