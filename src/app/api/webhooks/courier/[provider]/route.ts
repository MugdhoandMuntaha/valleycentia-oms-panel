import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import CourierEvent from '@/lib/models/CourierEvent';
import { getCourierAdapter } from '@/lib/couriers';
import { CourierProvider } from '@/lib/couriers/types';
import { updateOrderStatusInternal } from '@/lib/db/omsInternal';
import { VALID_ORDER_TRANSITIONS } from '@/lib/constants/orderTransitions';
import { normalizeCourierStatus } from '@/lib/couriers/normalizers';
import { notifyStorefront } from '@/lib/sync';

export async function POST(
    req: NextRequest,
    context: { params: Promise<{ provider: string }> }
) {
    const { provider } = await context.params;
    const prov = provider.toLowerCase() as CourierProvider;

    if (!['steadfast', 'pathao', 'redx', 'carrybee'].includes(prov)) {
        return NextResponse.json({ error: 'Unsupported provider' }, { status: 400 });
    }

    let adapter;
    try {
        adapter = getCourierAdapter(prov);
    } catch {
        return NextResponse.json({ error: 'Provider adapter not found' }, { status: 400 });
    }

    // 1. Signature / Token verification
    const rawBody = await req.text();
    const headersObj: Record<string, string> = {};
    req.headers.forEach((val, key) => {
        headersObj[key.toLowerCase()] = val;
    });

    // Check that webhook secret is configured for the provider
    let configuredSecret = '';
    let tokenOrSig = '';

    if (prov === 'pathao') {
        configuredSecret = process.env.PATHAO_WEBHOOK_SECRET || '';
        tokenOrSig = headersObj['x-pathao-signature'] || headersObj['x-webhook-signature'] || '';
    } else if (prov === 'steadfast') {
        configuredSecret = process.env.STEADFAST_WEBHOOK_TOKEN || '';
        tokenOrSig =
            headersObj['x-steadfast-token'] ||
            headersObj['api-key'] ||
            headersObj['authorization']?.replace(/^Bearer\s+/i, '').trim() ||
            '';
    } else if (prov === 'redx') {
        configuredSecret = process.env.REDX_WEBHOOK_SECRET || '';
        tokenOrSig = headersObj['x-redx-secret'] || headersObj['x-webhook-secret'] || '';
    } else if (prov === 'carrybee') {
        configuredSecret = process.env.CARRYBEE_WEBHOOK_SECRET || '';
        tokenOrSig = headersObj['x-carrybee-secret'] || headersObj['x-webhook-secret'] || '';
    }

    if (!configuredSecret) {
        console.warn(`[Courier Webhook] Webhook secret not configured for provider: ${prov}`);
        return NextResponse.json({ error: 'Webhook secret is not configured' }, { status: 401 });
    }

    const isValidSignature = adapter.verifyWebhookSignature(rawBody, tokenOrSig);
    if (!isValidSignature) {
        console.warn(`[Courier Webhook] Invalid signature rejected for provider: ${prov}`);
        return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 });
    }

    // 2. Parse body
    let bodyJson: Record<string, unknown> = {};
    try {
        const parsedRaw: unknown = JSON.parse(rawBody);
        if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
            return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
        }
        bodyJson = parsedRaw as Record<string, unknown>;
    } catch {
        return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const responseHeaders: Record<string, string> = prov === 'pathao'
        ? {
            'X-Pathao-Merchant-Webhook-Integration-Secret':
                process.env.PATHAO_WEBHOOK_INTEGRATION_SECRET || 'f3992ecc-59da-4cbe-a049-a13da2018d51',
        }
        : {};

    // 2b. Handle webhook verification handshake / test ping events (e.g. Pathao webhook setup)
    if (
        bodyJson.event === 'test' ||
        bodyJson.type === 'verification' ||
        bodyJson.event_type === 'ping' ||
        bodyJson.event === 'webhook_verification' ||
        bodyJson.event === 'webhook_integration'
    ) {
        return NextResponse.json(
            { success: true, message: 'Webhook verified' },
            { status: prov === 'pathao' ? 202 : 200, headers: responseHeaders }
        );
    }

    const parsed = adapter.parseWebhookPayload(bodyJson, headersObj);
    if (!parsed.consignmentId && !parsed.orderNumber) {
        console.warn(`[Courier Webhook] Webhook payload missing consignmentId/orderNumber:`, bodyJson);
        return NextResponse.json({ success: true, warning: 'Missing identifier' }, { headers: responseHeaders });
    }

    await connectToDatabase();

    // 3. Find matching Order (consignmentId OR orderNumber)
    const matchClauses: Record<string, unknown>[] = [];
    if (parsed.consignmentId) {
        matchClauses.push({ 'courier.consignmentId': parsed.consignmentId });
    }
    if (parsed.orderNumber) {
        matchClauses.push({ orderNumber: parsed.orderNumber });
    }

    const order = await Order.findOne({
        isDeleted: { $ne: true },
        $or: matchClauses,
    });

    if (!order) {
        console.warn(`[Courier Webhook] Order not found for consignment: ${parsed.consignmentId} / invoice: ${parsed.orderNumber}`);
        // Return 200 to courier so they don't retry endlessly for missing orders
        return NextResponse.json({ success: true, warning: 'Order not found' }, { headers: responseHeaders });
    }

    // 4. Check duplicate payload before mutating state
    const existingEvent = await CourierEvent.findOne({ payloadHash: parsed.payloadHash }).lean();
    if (existingEvent) {
        return NextResponse.json({ success: true, message: 'Duplicate event ignored' }, { headers: responseHeaders });
    }

    // 5. Update courier status on order (preserving collectedAmount and numeric zeros via ??)
    const norm = normalizeCourierStatus(prov, parsed.rawStatus);
    const currentOrderStatus = order.status;
    const targetOrderStatus = norm.suggestedOrderStatus;

    order.courier = {
        provider: prov,
        environment: order.courier?.environment || 'live',
        consignmentId: parsed.consignmentId || order.courier?.consignmentId || null,
        status: norm.internalCourierStatus,
        rawStatus: parsed.rawStatus,
        needsReview: order.courier?.needsReview || false,
        bookedAt: order.courier?.bookedAt || new Date(),
        lastSyncedAt: new Date(),
        codAmount: order.courier?.codAmount ?? order.total,
        courierCharge: order.courier?.courierCharge ?? order.shippingCost,
        collectedAmount: order.courier?.collectedAmount ?? null,
    };

    // 6. Transition order status if valid; otherwise flag needsReview = true
    const isStillPendingPickup =
        currentOrderStatus === 'processing' &&
        norm.internalCourierStatus === 'pending' &&
        targetOrderStatus === 'shipped';

    const autoBridgeTargets = new Set([
        'in_transit',
        'delivered',
        'partial_delivered',
        'partial_return',
        'paid_return',
        'courier_hold',
        'returning',
    ]);

    if (currentOrderStatus !== targetOrderStatus && !isStillPendingPickup) {
        const allowedTransitions = VALID_ORDER_TRANSITIONS[currentOrderStatus] || [];

        if (currentOrderStatus === 'processing' && autoBridgeTargets.has(targetOrderStatus)) {
            await order.save();
            const shipRes = await updateOrderStatusInternal(
                String(order._id),
                'shipped',
                `Courier Webhook [${prov.toUpperCase()}]: Pickup confirmed (${parsed.rawStatus})`,
                { name: 'system:courier', isSystem: true },
                { skipNotification: true, skipHandledIncrement: true, skipStorefrontSync: true }
            );
            if (!shipRes.error) {
                await updateOrderStatusInternal(
                    String(order._id),
                    targetOrderStatus,
                    `Courier Webhook [${prov.toUpperCase()}]: ${parsed.rawStatus} -> ${targetOrderStatus}`,
                    { name: 'system:courier', isSystem: true }
                );
            } else {
                order.courier.needsReview = true;
                await order.save();
                await notifyStorefront(['orders']);
            }
        } else if (allowedTransitions.includes(targetOrderStatus)) {
            await order.save();
            await updateOrderStatusInternal(
                String(order._id),
                targetOrderStatus,
                `Courier Webhook [${prov.toUpperCase()}]: ${parsed.rawStatus} -> ${targetOrderStatus}`,
                { name: 'system:courier', isSystem: true }
            );
        } else {
            console.warn(`[Courier Webhook] Invalid transition from ${currentOrderStatus} to ${targetOrderStatus}. Flagging needsReview.`);
            order.courier.needsReview = true;
            await order.save();
            await notifyStorefront(['orders']);
        }
    } else {
        await order.save();
        await notifyStorefront(['orders']);
    }

    // 7. Record deduplication event after processing succeeds so transient DB errors can be retried
    try {
        await CourierEvent.create({
            orderId: order._id,
            provider: prov,
            environment: order.courier?.environment || 'live',
            consignmentId: parsed.consignmentId || order.courier?.consignmentId || 'unknown',
            rawStatus: parsed.rawStatus,
            normalizedStatus: adapter.normalizeStatus(parsed.rawStatus),
            suggestedOrderStatus: norm.suggestedOrderStatus,
            payloadHash: parsed.payloadHash,
            payload: parsed.raw,
            receivedAt: new Date(),
        });
    } catch (dupErr: unknown) {
        if (typeof dupErr === 'object' && dupErr !== null && (dupErr as { code?: number }).code === 11000) {
            return NextResponse.json({ success: true, message: 'Duplicate event ignored' }, { headers: responseHeaders });
        }
        console.error('[Courier Webhook] Error recording CourierEvent:', dupErr);
    }

    return NextResponse.json({ success: true }, { headers: responseHeaders });
}
