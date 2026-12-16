import { NextRequest, NextResponse } from 'next/server';
import { getAuthorizedAdminOrNull } from '@/lib/serverAuth';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import type { LiveScannedHandoverOrder, ProcessingScanOrderItem } from '@/lib/couriers/scanQueue';

export const dynamic = 'force-dynamic';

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

export async function GET(req: NextRequest) {
    const admin = await getAuthorizedAdminOrNull('oms:parcel_scan');
    if (!admin) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    try {
        await connectToDatabase();

        const sinceParam = req.nextUrl.searchParams.get('since');
        const parsedSince = sinceParam ? new Date(sinceParam) : null;
        const sinceDate =
            parsedSince && !Number.isNaN(parsedSince.getTime())
                ? parsedSince
                : getDhakaStartOfDay();

        const [processingDocs, scannedDocs] = await Promise.all([
            Order.find({
                isDeleted: { $ne: true },
                status: 'processing',
            })
                .sort({ updatedAt: -1 })
                .limit(500)
                .lean(),
            Order.find({
                isDeleted: { $ne: true },
                status: { $in: ['shipped', 'in_transit'] },
                updatedAt: { $gte: sinceDate },
                $or: [
                    { 'courier.rawStatus': /Scan/i },
                    { 'statusHistory.note': /Handover.*scan/i },
                ],
            })
                .sort({ updatedAt: -1 })
                .limit(200)
                .lean(),
        ]);

        const processingOrders: ProcessingScanOrderItem[] = (
            processingDocs as unknown as Record<string, any>[]
        ).map((o) => {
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
        });

        const scannedOrders: LiveScannedHandoverOrder[] = (
            scannedDocs as unknown as Record<string, any>[]
        ).map((o) => {
            const rawItems = Array.isArray(o.orderItems) ? o.orderItems : [];
            const itemCount = rawItems.reduce(
                (sum: number, item: Record<string, any>) => sum + (Number(item?.quantity) || 1),
                0
            );

            const history = Array.isArray(o.statusHistory) ? o.statusHistory : [];
            const handoverHist = [...history]
                .reverse()
                .find((h: Record<string, any>) => /Handover.*scan/i.test(String(h?.note || '')));

            const scannedAtSource =
                handoverHist?.createdAt || o.courier?.lastSyncedAt || o.updatedAt || new Date();
            const isMobileSource =
                /Mobile Scan/i.test(String(o.courier?.rawStatus || '')) ||
                /Mobile Scan/i.test(String(handoverHist?.note || ''));

            return {
                order: {
                    id: String(o._id),
                    order_number: String(o.orderNumber || ''),
                    status: String(o.status || 'shipped'),
                    total: Number(o.total) || 0,
                    items_count: itemCount,
                    shipping_name: o.shippingName ? String(o.shippingName) : 'Customer',
                    shipping_phone: o.shippingPhone ? String(o.shippingPhone) : '',
                    shipping_city: o.shippingCity ? String(o.shippingCity) : null,
                    shipping_address_line_1: o.shippingAddressLine1
                        ? String(o.shippingAddressLine1)
                        : null,
                    courier: o.courier?.provider
                        ? {
                              provider: String(o.courier.provider),
                              consignmentId: o.courier.consignmentId
                                  ? String(o.courier.consignmentId)
                                  : null,
                          }
                        : null,
                    tracking_number: o.trackingNumber ? String(o.trackingNumber) : null,
                },
                scannedAtIso: new Date(scannedAtSource).toISOString(),
                courier: String(o.courier?.provider || 'pathao'),
                source: isMobileSource ? 'mobile' : 'web',
            };
        });

        return NextResponse.json({
            success: true,
            serverTime: new Date().toISOString(),
            processingOrders,
            scannedOrders,
        });
    } catch (err) {
        console.error('[Live Scanner Sync Error]:', err);
        return NextResponse.json(
            { success: false, error: 'Failed to load live scanner state.' },
            { status: 500 }
        );
    }
}
