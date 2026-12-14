import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    buildPathaoTrackingUrl,
    extractParcelScanCandidates,
} from '../src/lib/couriers/scanCodeParser.ts';
import {
    computeProcessingScanProgress,
    markProcessingOrderScanned,
    mergeRefreshedProcessingOrders,
    filterProcessingQueue,
    reconcileLiveProcessingQueue,
    reconcileLiveHandoverBatch,
} from '../src/lib/couriers/scanQueue.ts';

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

        // Processing orders queue wiring in scan page, server actions, and client UI
        const scanPage = fs.readFileSync(
            path.join(process.cwd(), 'src/app/admin/orders/scan/page.tsx'),
            'utf8'
        );
        assert.match(omsQueries, /export async function getProcessingOrdersForScan/);
        assert.match(scanPage, /getProcessingOrdersForScan/);
        assert.match(scanPage, /initialProcessingOrders=\{processingOrders\}/);
        assert.match(scanClient, /Processing Orders Queue/);
        assert.match(scanClient, /LEFT TO SCAN/);
        assert.match(scanClient, /markProcessingOrderScanned/);
    });

    await t.test('Processing queue helpers track scanned vs left counts, refreshes, and filtering', () => {
        const sampleQueue = [
            {
                id: 'o1',
                orderNumber: 'VC-2911-713859',
                customerName: 'Nafis Hasan',
                customerPhone: '01711000001',
                destination: 'Dhaka',
                courierProvider: 'pathao',
                consignmentId: '3BKJOMI5',
                trackingNumber: null,
                totalAmount: 1999,
                itemCount: 2,
                updatedAt: '2026-12-14T10:00:00.000Z',
                scanned: false,
            },
            {
                id: 'o2',
                orderNumber: 'VC-2911-713860',
                customerName: 'Muntaha Rahman',
                customerPhone: '01811000002',
                destination: 'Chattogram',
                courierProvider: 'pathao',
                consignmentId: '1VHUWDBK',
                trackingNumber: null,
                totalAmount: 1450,
                itemCount: 1,
                updatedAt: '2026-12-14T10:05:00.000Z',
                scanned: false,
            },
        ];

        assert.deepEqual(computeProcessingScanProgress([]), {
            total: 0,
            scanned: 0,
            left: 0,
            percent: 0,
        });

        assert.deepEqual(computeProcessingScanProgress(sampleQueue), {
            total: 2,
            scanned: 0,
            left: 2,
            percent: 0,
        });

        // Mark first processing order as scanned
        const afterOneScan = markProcessingOrderScanned(
            sampleQueue,
            {
                id: 'o1',
                order_number: 'VC-2911-713859',
                courier: { provider: 'pathao', consignmentId: '3BKJOMI5' },
            },
            '11:30:00 PM'
        );
        assert.deepEqual(computeProcessingScanProgress(afterOneScan), {
            total: 2,
            scanned: 1,
            left: 1,
            percent: 50,
        });
        assert.equal(afterOneScan[0].scanned, true);
        assert.equal(afterOneScan[0].scannedAt, '11:30:00 PM');

        // Unscanned orders sort before scanned orders under 'all' filter
        const allOrdered = filterProcessingQueue(afterOneScan, 'all');
        assert.deepEqual(
            allOrdered.map((i) => i.id),
            ['o2', 'o1']
        );
        assert.deepEqual(
            filterProcessingQueue(afterOneScan, 'left').map((i) => i.id),
            ['o2']
        );
        assert.deepEqual(
            filterProcessingQueue(afterOneScan, 'scanned').map((i) => i.id),
            ['o1']
        );
        assert.deepEqual(
            filterProcessingQueue(afterOneScan, 'all', '1VHUWDBK').map((i) => i.id),
            ['o2']
        );

        // Prepend an out-of-queue order scanned directly
        const withExtraScan = markProcessingOrderScanned(
            afterOneScan,
            {
                id: 'o3',
                order_number: 'VC-2911-713861',
                shipping_name: 'Mugdho',
                shipping_phone: '01911000003',
                shipping_city: 'Sylhet',
                total: 890,
                items: [{ quantity: 3 }],
                courier: { provider: 'pathao', consignmentId: 'CZIQKSDT' },
            },
            '11:31:00 PM'
        );
        assert.deepEqual(computeProcessingScanProgress(withExtraScan), {
            total: 3,
            scanned: 2,
            left: 1,
            percent: 67,
        });

        // Refresh from DB keeps scanned session items and introduces newly arrived processing orders
        const refreshed = mergeRefreshedProcessingOrders(withExtraScan, [
            sampleQueue[1],
            {
                id: 'o4',
                orderNumber: 'VC-2911-713862',
                customerName: 'Ayesha',
                customerPhone: '01611000004',
                destination: 'Rajshahi',
                courierProvider: null,
                consignmentId: null,
                trackingNumber: null,
                totalAmount: 2100,
                itemCount: 2,
                updatedAt: '2026-12-14T10:10:00.000Z',
                scanned: false,
            },
        ]);
        assert.deepEqual(computeProcessingScanProgress(refreshed), {
            total: 4,
            scanned: 2,
            left: 2,
            percent: 50,
        });
    });

    await t.test('Printable OMS invoices render Code 128 barcodes for order number and courier consignment', () => {
        const barcodeComponent = fs.readFileSync(
            path.join(process.cwd(), 'src/components/admin/InvoiceBarcode.tsx'),
            'utf8'
        );
        const sharedInvoiceComponent = fs.readFileSync(
            path.join(process.cwd(), 'src/components/admin/OmsOrderInvoice.tsx'),
            'utf8'
        );
        const singleInvoicePage = fs.readFileSync(
            path.join(process.cwd(), 'src/app/admin/orders/[id]/invoice/page.tsx'),
            'utf8'
        );
        const orderDetailPage = fs.readFileSync(
            path.join(process.cwd(), 'src/app/admin/orders/[id]/page.tsx'),
            'utf8'
        );
        const batchPrintPage = fs.readFileSync(
            path.join(process.cwd(), 'src/app/admin/orders/print/page.tsx'),
            'utf8'
        );

        assert.match(barcodeComponent, /from 'jsbarcode'/);
        assert.match(barcodeComponent, /format:\s*'CODE128'/);
        assert.match(barcodeComponent, /\.replace\(\/\^#\/,\s*''\)/);

        for (const pageSrc of [sharedInvoiceComponent, batchPrintPage]) {
            assert.match(pageSrc, /InvoiceBarcode/);
            assert.match(pageSrc, /value=\{order\.order_number\}/);
            assert.match(pageSrc, /value=\{order\.courier\.consignmentId\}/);
        }

        assert.match(singleInvoicePage, /OmsOrderInvoice/);
        assert.match(singleInvoicePage, /mode="standalone"/);

        assert.match(orderDetailPage, /OmsOrderInvoice/);
        assert.match(orderDetailPage, /<OmsOrderInvoice order=\{order\} mode="embedded" \/>/);
        assert.equal(orderDetailPage.includes('Order Items ('), false);
        assert.equal(orderDetailPage.includes('Shipping Details'), false);
        assert.equal(orderDetailPage.includes('Billing Details'), false);
        assert.match(orderDetailPage, /Additional Information/);
        assert.match(orderDetailPage, /Courier Logistics/);
        assert.match(orderDetailPage, /openSections/);
        assert.match(orderDetailPage, /toggleSection/);
        assert.match(orderDetailPage, /aria-expanded=\{openSections\.orderActions\}/);
        assert.match(orderDetailPage, /aria-expanded=\{openSections\.statusSection\}/);
        assert.match(orderDetailPage, /aria-expanded=\{openSections\.paymentSection\}/);
        assert.match(orderDetailPage, /aria-expanded=\{openSections\.trackingSection\}/);
        assert.match(orderDetailPage, /Order Actions/);
        assert.match(orderDetailPage, /Order Status/);
        assert.match(orderDetailPage, /Payment Status/);
        assert.match(orderDetailPage, /Delivery \/ Courier Info/);
    });

    await t.test('Live mobile sync reconciles processing queue and handover batch in real time', () => {
        const liveApiRoute = fs.readFileSync(
            path.join(process.cwd(), 'src/app/api/admin/orders/scan/live/route.ts'),
            'utf8'
        );
        const scanClient = fs.readFileSync(
            path.join(process.cwd(), 'src/app/admin/orders/scan/ParcelScanClient.tsx'),
            'utf8'
        );

        assert.match(liveApiRoute, /getAuthorizedAdminOrNull/);
        assert.match(liveApiRoute, /scannedOrders/);
        assert.match(scanClient, /\/api\/admin\/orders\/scan\/live/);
        assert.match(scanClient, /Live Mobile Sync/);
        assert.match(scanClient, /useState<'all' \| 'left' \| 'scanned'>\('left'\)/);

        const processingDbBefore = [
            {
                id: 'o1',
                orderNumber: 'VC-2911-713859',
                customerName: 'Nafis',
                customerPhone: '01711000001',
                destination: 'Dhaka',
                courierProvider: 'pathao',
                consignmentId: '3BKJOMI5',
                trackingNumber: null,
                totalAmount: 1999,
                itemCount: 2,
                updatedAt: '2026-12-14T10:00:00.000Z',
                scanned: false,
            },
            {
                id: 'o2',
                orderNumber: 'VC-2911-713860',
                customerName: 'Muntaha',
                customerPhone: '01811000002',
                destination: 'Sylhet',
                courierProvider: 'pathao',
                consignmentId: '1VHUWDBK',
                trackingNumber: null,
                totalAmount: 1450,
                itemCount: 1,
                updatedAt: '2026-12-14T10:05:00.000Z',
                scanned: false,
            },
        ];

        // Mobile app scans o1 -> moved to shipped in DB; processingDbAfter only contains o2
        const liveScanned = [
            {
                order: {
                    id: 'o1',
                    order_number: 'VC-2911-713859',
                    status: 'shipped',
                    total: 1999,
                    items_count: 2,
                    shipping_name: 'Nafis',
                    shipping_phone: '01711000001',
                    shipping_city: 'Dhaka',
                    courier: { provider: 'pathao', consignmentId: '3BKJOMI5' },
                },
                scannedAtIso: '2026-12-14T19:10:00.000Z',
                courier: 'pathao',
                source: 'mobile',
            },
        ];

        const reconciledQueue = reconcileLiveProcessingQueue(
            processingDbBefore,
            [processingDbBefore[1]],
            liveScanned,
            () => '01:10:00 AM'
        );
        assert.deepEqual(computeProcessingScanProgress(reconciledQueue), {
            total: 2,
            scanned: 1,
            left: 1,
            percent: 50,
        });
        assert.equal(reconciledQueue.find((i) => i.id === 'o1')?.scanned, true);
        assert.equal(reconciledQueue.find((i) => i.id === 'o2')?.scanned, false);

        const dismissed = new Set();
        const firstSync = reconcileLiveHandoverBatch(
            [],
            liveScanned,
            dismissed,
            (entry) => ({
                order: entry.order,
                scannedAt: '01:10:00 AM',
                courier: entry.courier,
                source: entry.source,
            })
        );
        assert.equal(firstSync.batch.length, 1);
        assert.equal(firstSync.newlyAdded.length, 1);
        assert.equal(firstSync.batch[0].source, 'mobile');

        // Polling again does not duplicate or re-trigger newlyAdded
        const secondSync = reconcileLiveHandoverBatch(
            firstSync.batch,
            liveScanned,
            dismissed,
            (entry) => ({
                order: entry.order,
                scannedAt: '01:10:00 AM',
                courier: entry.courier,
                source: entry.source,
            })
        );
        assert.equal(secondSync.batch.length, 1);
        assert.equal(secondSync.newlyAdded.length, 0);

        // Dismissed ID stays dismissed on subsequent polls
        dismissed.add('o1');
        const afterClear = reconcileLiveHandoverBatch(
            [],
            liveScanned,
            dismissed,
            (entry) => ({
                order: entry.order,
                scannedAt: '01:10:00 AM',
                courier: entry.courier,
                source: entry.source,
            })
        );
        assert.equal(afterClear.batch.length, 0);
    });
});
