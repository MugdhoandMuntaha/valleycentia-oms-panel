import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import { authenticateMobileRequest } from '@/lib/mobileAuth';
import { mobileJson, mobileOptionsResponse } from '@/lib/mobileCors';
import type { ProcessingScanOrderItem } from '@/lib/couriers/scanQueue';

export const dynamic = 'force-dynamic';

export function OPTIONS() {
    return mobileOptionsResponse();
}

function getDhakaStartOfDay(): Date {
    const offsetMs = 6 * 60 * 60 * 1000;
    const nowShifted = new Date(Date.now() + offsetMs);
    const utcMidnightShifted = Date.UTC(
        nowShifted.getUTCFullYear(),
        nowShifted.getUTCMonth(),
        nowShifted.getUTCDate()
    );
    return new Date(utcMidnightShifted - offsetMs);
}

export async function GET(req: Request) {
    const actor = await authenticateMobileRequest(req);
    if (!actor) {
        return mobileJson(
            { success: false, error: 'Unauthorized: valid mobile bearer token required.' },
            { status: 401 }
        );
    }

    try {
        await connectToDatabase();
        const startOfDay = getDhakaStartOfDay();

        const [processingDocs, shippedTodayCount, expectedReturnsCount] = await Promise.all([
            Order.find({
                isDeleted: { $ne: true },
                status: 'processing',
            })
                .sort({ updatedAt: -1 })
                .limit(500)
                .lean(),
            Order.countDocuments({
                isDeleted: { $ne: true },
                status: 'shipped',
                updatedAt: { $gte: startOfDay },
            }),
            Order.countDocuments({
                isDeleted: { $ne: true },
                status: { $in: ['returning', 'partial_return', 'paid_return', 'courier_hold', 'return_requested'] },
            }),
        ]);

        const processingOrders: ProcessingScanOrderItem[] = (processingDocs as unknown as Record<string, any>[]).map(
            (o) => {
                const rawItems = Array.isArray(o.orderItems) ? o.orderItems : [];
                const itemCount = rawItems.reduce(
                    (sum: number, item: Record<string, any>) => sum + (Number(item?.quantity) || 1),
                    0
                );
                const updatedAtSource = o.updatedAt || o.createdAt || new Date();

                return {
                    id: String(o._id),
                    orderNumber: String(o.orderNumber || ''),
                    customerName: String(o.shippingName || 'Customer'),
                    customerPhone: String(o.shippingPhone || ''),
                    destination: String(o.shippingCity || o.shippingAddressLine1 || 'Dhaka'),
                    courierProvider: o.courier?.provider ? String(o.courier.provider) : null,
                    consignmentId: o.courier?.consignmentId ? String(o.courier.consignmentId) : null,
                    trackingNumber: o.trackingNumber ? String(o.trackingNumber) : null,
                    totalAmount: Number(o.total) || 0,
                    itemCount,
                    updatedAt: new Date(updatedAtSource).toISOString(),
                    scanned: false,
                };
            }
        );

        return mobileJson({
            success: true,
            processingOrders,
            summary: {
                processingCount: processingOrders.length,
                shippedTodayCount,
                expectedReturnsCount,
            },
        });
    } catch (err) {
        console.error('[Mobile Scanner Queue Error]:', err);
        return mobileJson(
            { success: false, error: 'Failed to load processing orders queue.' },
            { status: 500 }
        );
    }
}
