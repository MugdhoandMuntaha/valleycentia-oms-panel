import { NextRequest, NextResponse } from 'next/server';
import { getAuthorizedAdminOrNull } from '@/lib/serverAuth';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';

export async function GET(req: NextRequest) {
    const admin = await getAuthorizedAdminOrNull();
    if (!admin) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const sinceParam = req.nextUrl.searchParams.get('since');
    const parsedSince = sinceParam ? new Date(sinceParam) : null;
    const sinceDate = parsedSince && !isNaN(parsedSince.getTime()) ? parsedSince : new Date(Date.now() - 60000);

    await connectToDatabase();

    const newOrders = await Order.find({
        isDeleted: { $ne: true },
        status: { $nin: ['incomplete', 'cancelled'] },
        createdAt: { $gt: sinceDate },
    })
        .sort({ createdAt: -1 })
        .limit(20)
        .select('orderNumber shippingName total createdAt')
        .lean();

    const statusChangedOrders = await Order.find({
        isDeleted: { $ne: true },
        updatedAt: { $gt: sinceDate },
        createdAt: { $lte: sinceDate },
    })
        .sort({ updatedAt: -1 })
        .limit(20)
        .select('orderNumber status updatedAt')
        .lean();

    const events: Array<
        | { type: 'new_order'; orderNumber: string; customerName: string; total: number; createdAt: string }
        | { type: 'status_changed'; orderId: string; status: string; orderNumber: string }
    > = [];

    for (const ord of newOrders) {
        events.push({
            type: 'new_order',
            orderNumber: ord.orderNumber,
            customerName: ord.shippingName || 'Customer',
            total: ord.total || 0,
            createdAt: ord.createdAt ? new Date(ord.createdAt).toISOString() : new Date().toISOString(),
        });
    }

    for (const ord of statusChangedOrders) {
        events.push({
            type: 'status_changed',
            orderId: String(ord._id),
            orderNumber: ord.orderNumber,
            status: ord.status,
        });
    }

    return NextResponse.json({
        cursor: new Date().toISOString(),
        events,
    });
}
