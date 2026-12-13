import { NextRequest } from 'next/server';
import { getAuthorizedAdminOrNull } from '@/lib/serverAuth';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
    const admin = await getAuthorizedAdminOrNull();
    if (!admin) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    await connectToDatabase();

    let lastChecked = new Date();
    let isClosed = false;
    let isPolling = false;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let checkTimer: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
        isClosed = true;
        if (heartbeatTimer) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
        }
        if (checkTimer) {
            clearInterval(checkTimer);
            checkTimer = null;
        }
    };

    const stream = new ReadableStream({
        start(controller) {
            const encoder = new TextEncoder();

            // Send initial connection event
            controller.enqueue(
                encoder.encode(`event: connected\ndata: ${JSON.stringify({ timestamp: lastChecked.toISOString() })}\n\n`)
            );

            // Heartbeat every 15s
            heartbeatTimer = setInterval(() => {
                if (isClosed || req.signal.aborted) {
                    cleanup();
                    return;
                }
                try {
                    controller.enqueue(encoder.encode(': heartbeat\n\n'));
                } catch {
                    cleanup();
                }
            }, 15000);

            // Polling interval for new orders & status changes (every 5 seconds)
            checkTimer = setInterval(async () => {
                if (isClosed || req.signal.aborted) {
                    cleanup();
                    return;
                }
                if (isPolling) return;
                isPolling = true;

                try {
                    const now = new Date();
                    const newOrders = await Order.find({
                        isDeleted: { $ne: true },
                        status: { $nin: ['incomplete', 'cancelled'] },
                        createdAt: { $gt: lastChecked },
                    })
                        .select('orderNumber shippingName total createdAt')
                        .lean();

                    const statusChanged = await Order.find({
                        isDeleted: { $ne: true },
                        updatedAt: { $gt: lastChecked },
                        createdAt: { $lte: lastChecked },
                    })
                        .select('orderNumber status')
                        .lean();

                    lastChecked = now;

                    for (const ord of newOrders) {
                        if (isClosed) break;
                        const payload = {
                            type: 'new_order',
                            orderNumber: ord.orderNumber,
                            customerName: ord.shippingName || 'Customer',
                            total: ord.total || 0,
                            createdAt: ord.createdAt ? new Date(ord.createdAt).toISOString() : new Date().toISOString(),
                        };
                        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
                    }

                    for (const ord of statusChanged) {
                        if (isClosed) break;
                        const payload = {
                            type: 'status_changed',
                            orderId: String(ord._id),
                            orderNumber: ord.orderNumber,
                            status: ord.status,
                        };
                        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
                    }
                } catch (pollErr) {
                    console.warn('[SSE Stream] Internal poll error:', pollErr);
                } finally {
                    isPolling = false;
                }
            }, 5000);

            req.signal.addEventListener('abort', () => {
                cleanup();
                try {
                    controller.close();
                } catch {
                    // Ignore close on aborted
                }
            });
        },
        cancel() {
            cleanup();
        },
    });

    return new Response(stream, {
        headers: {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no',
        },
    });
}
