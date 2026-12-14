import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import { authenticateMobileRequest } from '@/lib/mobileAuth';
import { mobileJson, mobileOptionsResponse } from '@/lib/mobileCors';
import { buildPathaoTrackingUrl, extractParcelScanCandidates } from '@/lib/couriers/scanCodeParser';
import {
    advanceOrderToShipped,
    buildMobileOrderLookupClauses,
    escapeMobileRegex,
    serializeMobileOrder,
} from '@/lib/mobileScannerHelpers';
import { sanitizeNoSql } from '@/lib/sanitize';

export function OPTIONS() {
    return mobileOptionsResponse();
}

export async function POST(req: Request) {
    const actor = await authenticateMobileRequest(req);
    if (!actor) {
        return mobileJson(
            { success: false, error: 'Unauthorized: valid mobile bearer token required.' },
            { status: 401 }
        );
    }

    try {
        const rawBody = await req.json().catch(() => null);
        if (!rawBody || typeof rawBody !== 'object') {
            return mobileJson(
                { success: false, error: 'Invalid JSON request body.' },
                { status: 400 }
            );
        }

        const input = sanitizeNoSql(
            rawBody as {
                consignmentCode?: string;
                orderNumberOrId?: string;
                courierProvider?: string;
            }
        );

        const consignmentCandidates = extractParcelScanCandidates(input.consignmentCode || '');
        const consignmentId = consignmentCandidates[0];
        if (!consignmentId) {
            return mobileJson(
                { success: false, error: 'Missing scanned consignment code.' },
                { status: 400 }
            );
        }

        const targetCandidates = extractParcelScanCandidates(input.orderNumberOrId || '');
        if (targetCandidates.length === 0) {
            return mobileJson(
                { success: false, error: 'Please enter a ValleyCentia order number (e.g. VC-2911-713859).' },
                { status: 400 }
            );
        }

        await connectToDatabase();

        const order = await Order.findOne({
            isDeleted: { $ne: true },
            $or: buildMobileOrderLookupClauses(targetCandidates),
        });

        if (!order) {
            return mobileJson(
                {
                    success: false,
                    error: `No ValleyCentia order found matching "${targetCandidates[0]}".`,
                },
                { status: 404 }
            );
        }

        const eligibleStatuses = ['confirmed', 'processing', 'pending', 'on_hold', 'scheduled', 'shipped', 'in_transit'];
        if (!eligibleStatuses.includes(order.status)) {
            return mobileJson(
                {
                    success: false,
                    error: `Order #${order.orderNumber} is in "${order.status}" status and cannot be linked for dispatch.`,
                },
                { status: 400 }
            );
        }

        const conflicting = await Order.findOne({
            _id: { $ne: order._id },
            isDeleted: { $ne: true },
            'courier.consignmentId': { $regex: `^${escapeMobileRegex(consignmentId)}$`, $options: 'i' },
        })
            .select('orderNumber')
            .lean();

        if (conflicting) {
            return mobileJson(
                {
                    success: false,
                    error: `Consignment "${consignmentId}" is already linked to Order #${conflicting.orderNumber}.`,
                },
                { status: 409 }
            );
        }

        const resolvedProvider = (input.courierProvider || order.courier?.provider || 'pathao') as
            | 'steadfast'
            | 'pathao'
            | 'redx'
            | 'carrybee';

        order.courier = {
            provider: resolvedProvider,
            consignmentId,
            status: 'picked',
            rawStatus: 'Picked Up (Mobile Scan)',
            environment: order.courier?.environment || 'live',
            needsReview: false,
            bookedAt: order.courier?.bookedAt || new Date(),
            lastSyncedAt: new Date(),
            codAmount: order.courier?.codAmount ?? order.total,
            courierCharge: order.courier?.courierCharge ?? null,
        };

        if (resolvedProvider === 'pathao' && !order.trackingUrl) {
            order.trackingUrl = buildPathaoTrackingUrl(consignmentId);
        }

        order.activity = order.activity || [];
        order.activity.push({
            type: 'note',
            by: actor.name,
            note: `Linked POS/Consignment barcode ${consignmentId} (${resolvedProvider}) via Mobile Scanner.`,
            at: new Date(),
        });

        await order.save();

        if (order.status === 'shipped' || order.status === 'in_transit') {
            const freshAlready = await Order.findById(order._id).lean();
            return mobileJson({
                success: true,
                alreadyShipped: true,
                order: serializeMobileOrder((freshAlready || order.toObject()) as Record<string, any>),
            });
        }

        const orderId = String(order._id);
        const internalActor = { userId: actor.userId, name: actor.name, isSystem: false };
        const shipRes = await advanceOrderToShipped(
            orderId,
            order.status,
            internalActor,
            `Courier Handover Mobile Scan by ${actor.name} (${resolvedProvider})`
        );

        if (shipRes.error) {
            return mobileJson({ success: false, error: shipRes.error }, { status: 400 });
        }

        const fresh = await Order.findById(orderId).lean();
        return mobileJson({
            success: true,
            alreadyShipped: false,
            order: serializeMobileOrder((fresh || order.toObject()) as Record<string, any>),
        });
    } catch (err) {
        console.error('[Mobile Scanner Link Error]:', err);
        return mobileJson(
            { success: false, error: 'Failed to link consignment barcode.' },
            { status: 500 }
        );
    }
}
