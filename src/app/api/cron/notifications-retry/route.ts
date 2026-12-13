import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import connectToDatabase from '@/lib/mongodb';
import NotificationLog from '@/lib/models/NotificationLog';
import NotificationTemplate from '@/lib/models/NotificationTemplate';
import Order from '@/lib/models/Order';
import { renderNotificationTemplate } from '@/lib/notifications/render';
import { getSmsProvider } from '@/lib/notifications/providers/registry';

export async function GET(req: NextRequest) {
    const authHeader = req.headers.get('authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    const expectedSecret = process.env.CRON_SECRET;

    if (!expectedSecret) {
        return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 500 });
    }

    const expectedBuf = Buffer.from(expectedSecret);
    const givenBuf = Buffer.from(token);

    if (expectedBuf.length !== givenBuf.length || !crypto.timingSafeEqual(expectedBuf, givenBuf)) {
        return NextResponse.json({ error: 'Unauthorized: Invalid cron secret' }, { status: 401 });
    }

    await connectToDatabase();

    // Find failed notifications eligible for retry (max 3 attempts, oldest first)
    const failedLogs = await NotificationLog.find({
        status: 'failed',
        channel: 'sms',
        attempts: { $lt: 3 },
    })
        .sort({ createdAt: 1 })
        .limit(20);

    const provider = getSmsProvider();
    const isDryRun = (process.env.NOTIFICATIONS_DRY_RUN || 'true').toLowerCase() === 'true';

    const results: { logId: string; phone: string; attempts: number; success: boolean; error?: string }[] = [];

    for (const log of failedLogs) {
        let incremented = false;
        try {
            const order = await Order.findById(log.orderId);
            if (!order || order.isDeleted) {
                log.status = 'skipped';
                log.skipReason = 'order_deleted_or_missing';
                await log.save();
                continue;
            }

            let template = await NotificationTemplate.findOne({
                key: log.templateKey,
                channel: 'sms',
                locale: 'bn',
            });
            if (!template) {
                template = await NotificationTemplate.findOne({
                    key: log.templateKey,
                    channel: 'sms',
                    locale: 'en',
                });
            }

            if (!template || !template.enabled) {
                log.status = 'skipped';
                log.skipReason = 'template_disabled';
                await log.save();
                continue;
            }

            const baseUrl = process.env.STOREFRONT_URL || process.env.NEXT_PUBLIC_BASE_URL || 'https://valleycentia.com';
            const message = renderNotificationTemplate(template.body, {
                name: order.shippingName,
                orderNumber: order.orderNumber,
                total: order.total,
                courier: order.courier?.provider || 'Courier',
                consignmentId: order.courier?.consignmentId,
                trackingUrl: order.trackingUrl || `${baseUrl}/track?order=${encodeURIComponent(order.orderNumber)}`,
            });

            log.attempts += 1;
            incremented = true;

            if (isDryRun) {
                log.status = 'sent';
                log.providerMessageId = `DRY-RUN-RETRY-${Date.now()}`;
                log.sentAt = new Date();
                await log.save();
                results.push({ logId: String(log._id), phone: log.phone, attempts: log.attempts, success: true });
                continue;
            }

            const res = await provider.send({
                to: log.phone,
                message,
                templateKey: log.templateKey,
            });

            if (res.success) {
                log.status = 'sent';
                log.providerMessageId = res.messageId || null;
                log.lastError = null;
                log.sentAt = new Date();
                await log.save();
                results.push({ logId: String(log._id), phone: log.phone, attempts: log.attempts, success: true });
            } else {
                log.lastError = res.error || 'Retry attempt failed';
                await log.save();
                results.push({ logId: String(log._id), phone: log.phone, attempts: log.attempts, success: false, error: log.lastError });
            }
        } catch (retryErr) {
            if (!incremented) {
                log.attempts += 1;
            }
            log.lastError = retryErr instanceof Error ? retryErr.message : 'Unknown retry exception';
            await log.save();
            results.push({ logId: String(log._id), phone: log.phone, attempts: log.attempts, success: false, error: log.lastError });
        }
    }

    return NextResponse.json({
        success: true,
        retriedCount: failedLogs.length,
        results,
    });
}
