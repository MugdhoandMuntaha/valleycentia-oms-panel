import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import { authenticateMobileRequest } from '@/lib/mobileAuth';
import { mobileJson, mobileOptionsResponse } from '@/lib/mobileCors';
import { extractParcelScanCandidates } from '@/lib/couriers/scanCodeParser';
import {
    advanceOrderToShipped,
    buildMobileOrderLookupClauses,
    serializeMobileOrder,
} from '@/lib/mobileScannerHelpers';
import { updateOrderStatusInternal } from '@/lib/db/omsInternal';
import { sanitizeNoSql } from '@/lib/sanitize';

type ScanMode = 'handover' | 'lookup' | 'return';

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
                code?: string;
                mode?: ScanMode;
                courierProvider?: string;
                conditionNote?: string;
            }
        );

        const rawCode = typeof input.code === 'string' ? input.code.trim() : '';
        const mode: ScanMode =
            input.mode === 'lookup' || input.mode === 'return' ? input.mode : 'handover';
        const courierProvider =
            typeof input.courierProvider === 'string' && input.courierProvider.trim()
                ? input.courierProvider.trim().toLowerCase()
                : 'pathao';

        const candidates = extractParcelScanCandidates(rawCode);
        if (candidates.length === 0) {
            return mobileJson(
                { success: false, found: false, error: 'Empty scan code.' },
                { status: 400 }
            );
        }

        await connectToDatabase();
        const order = await Order.findOne({
            isDeleted: { $ne: true },
            $or: buildMobileOrderLookupClauses(candidates),
        });

        if (!order) {
            return mobileJson({
                success: false,
                found: false,
                extractedCode: candidates[0],
                candidates,
                error: `No ValleyCentia or Pathao order found matching "${candidates[0]}".`,
            });
        }

        const orderId = String(order._id);
        const matchedCode = candidates[0];

        if (mode === 'lookup') {
            return mobileJson({
                success: true,
                found: true,
                matchedCode,
                order: serializeMobileOrder(order.toObject()),
            });
        }

        const internalActor = { userId: actor.userId, name: actor.name, isSystem: false };

        if (mode === 'return') {
            const note =
                typeof input.conditionNote === 'string' && input.conditionNote.trim()
                    ? input.conditionNote.trim()
                    : 'Good condition / Intact package';

            if (order.status === 'courier_hold' || order.status === 'return_requested') {
                const prepRes = await updateOrderStatusInternal(
                    orderId,
                    'returning',
                    `Moved to returning prior to mobile return scan by ${actor.name}`,
                    internalActor,
                    { skipNotification: true, skipHandledIncrement: true, skipStorefrontSync: true }
                );
                if (prepRes.error) {
                    return mobileJson({
                        success: false,
                        found: true,
                        matchedCode,
                        order: serializeMobileOrder(order.toObject()),
                        error: prepRes.error,
                    });
                }
            }

            const returnRes = await updateOrderStatusInternal(
                orderId,
                'return_received',
                `Return intake mobile scan by ${actor.name}. Package condition: ${note}`,
                internalActor
            );

            if (returnRes.error) {
                return mobileJson({
                    success: false,
                    found: true,
                    matchedCode,
                    order: serializeMobileOrder(order.toObject()),
                    error: returnRes.error,
                });
            }

            const fresh = await Order.findById(orderId).lean();
            return mobileJson({
                success: true,
                found: true,
                matchedCode,
                order: serializeMobileOrder((fresh || order.toObject()) as Record<string, any>),
            });
        }

        // Default mode: 'handover'
        if (order.status === 'shipped' || order.status === 'in_transit') {
            return mobileJson({
                success: true,
                found: true,
                alreadyShipped: true,
                matchedCode,
                order: serializeMobileOrder(order.toObject()),
            });
        }

        const validInitialStatuses = ['confirmed', 'processing', 'pending', 'on_hold', 'scheduled'];
        if (!validInitialStatuses.includes(order.status)) {
            return mobileJson({
                success: false,
                found: true,
                matchedCode,
                order: serializeMobileOrder(order.toObject()),
                error: `Order #${order.orderNumber} is in "${order.status}" status and cannot be handed over.`,
            });
        }

        let courierDirty = false;
        if (!order.courier) {
            order.courier = {
                provider: courierProvider as 'steadfast' | 'pathao' | 'redx' | 'carrybee',
                consignmentId: null,
                status: 'picked',
                rawStatus: 'Picked Up (Mobile Scan)',
                environment: 'live',
                needsReview: false,
                bookedAt: new Date(),
                lastSyncedAt: new Date(),
                codAmount: order.total,
                courierCharge: null,
            };
            courierDirty = true;
        } else {
            if (!order.courier.provider) {
                order.courier.provider = courierProvider as 'steadfast' | 'pathao' | 'redx' | 'carrybee';
                courierDirty = true;
            }
            if (!order.courier.status || ['booked', 'pending', 'accepted'].includes(order.courier.status)) {
                order.courier.status = 'picked';
                order.courier.rawStatus = 'Picked Up (Mobile Scan)';
                order.courier.lastSyncedAt = new Date();
                courierDirty = true;
            }
        }
        if (courierDirty) {
            await order.save();
        }

        const resolvedProvider = order.courier?.provider || courierProvider;
        const shipRes = await advanceOrderToShipped(
            orderId,
            order.status,
            internalActor,
            `Courier Handover Mobile Scan by ${actor.name} (${resolvedProvider})`
        );

        if (shipRes.error) {
            return mobileJson({
                success: false,
                found: true,
                matchedCode,
                error: shipRes.error,
            });
        }

        const fresh = await Order.findById(orderId).lean();
        return mobileJson({
            success: true,
            found: true,
            alreadyShipped: false,
            matchedCode,
            order: serializeMobileOrder((fresh || order.toObject()) as Record<string, any>),
        });
    } catch (err) {
        console.error('[Mobile Scanner Scan Error]:', err);
        return mobileJson(
            { success: false, error: 'Failed to process parcel scan.' },
            { status: 500 }
        );
    }
}
