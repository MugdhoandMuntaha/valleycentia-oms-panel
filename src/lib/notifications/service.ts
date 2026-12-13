import connectToDatabase from '@/lib/mongodb';
import NotificationTemplate from '@/lib/models/NotificationTemplate';
import NotificationLog from '@/lib/models/NotificationLog';
import { normalizeBdPhone, isValidBdPhone } from '@/lib/fraud/phone';
import { renderNotificationTemplate } from './render';
import { getSmsProvider } from './providers/registry';

// Default system templates (Bangla and English)
export const DEFAULT_TEMPLATES = [
    {
        key: 'confirmed',
        channel: 'sms' as const,
        locale: 'bn' as const,
        body: 'প্রিয় {name}, আপনার অর্ডার #{orderNumber} (মোট ৳{total}) নিশ্চিত হয়েছে। ভ্যালি সেন্টিয়ার সাথে থাকার জন্য ধন্যবাদ।',
        enabled: true,
    },
    {
        key: 'confirmed',
        channel: 'sms' as const,
        locale: 'en' as const,
        body: 'Dear {name}, your order #{orderNumber} for Tk {total} has been confirmed. Thank you for shopping with ValleyCentia!',
        enabled: true,
    },
    {
        key: 'confirmed',
        channel: 'whatsapp' as const,
        locale: 'bn' as const,
        body: 'প্রিয় {name}, আপনার অর্ডার #{orderNumber} (৳{total}) সফলভাবে নিশ্চিত করা হয়েছে। বিস্তারিত জানতে ইনবক্স করুন।',
        enabled: true,
    },
    {
        key: 'confirmed',
        channel: 'whatsapp' as const,
        locale: 'en' as const,
        body: 'Dear {name}, your order #{orderNumber} (Tk {total}) is confirmed! Thank you for ordering from ValleyCentia.',
        enabled: true,
    },
    {
        key: 'shipped',
        channel: 'sms' as const,
        locale: 'bn' as const,
        body: 'প্রিয় {name}, আপনার অর্ডার #{orderNumber} {courier} কুরিয়ারে হস্তান্তর করা হয়েছে। ট্র্যাকিং: {trackingUrl}',
        enabled: true,
    },
    {
        key: 'shipped',
        channel: 'sms' as const,
        locale: 'en' as const,
        body: 'Dear {name}, your order #{orderNumber} has been handed over to {courier}. Consignment: {consignmentId}. Track at {trackingUrl}',
        enabled: true,
    },
    {
        key: 'shipped',
        channel: 'whatsapp' as const,
        locale: 'bn' as const,
        body: 'প্রিয় {name}, আপনার অর্ডার #{orderNumber} {courier} এর মাধ্যমে পাঠানো হয়েছে। ট্র্যাকিং আইডি: {consignmentId}। লিংক: {trackingUrl}',
        enabled: true,
    },
    {
        key: 'shipped',
        channel: 'whatsapp' as const,
        locale: 'en' as const,
        body: 'Dear {name}, your order #{orderNumber} has shipped via {courier} (Tracking: {consignmentId}). Track here: {trackingUrl}',
        enabled: true,
    },
    {
        key: 'delivered',
        channel: 'sms' as const,
        locale: 'bn' as const,
        body: 'প্রিয় {name}, আপনার অর্ডার #{orderNumber} সফলভাবে ডেলিভারি হয়েছে। আমাদের পণ্য পছন্দ হবে আশা করি!',
        enabled: true,
    },
    {
        key: 'delivered',
        channel: 'sms' as const,
        locale: 'en' as const,
        body: 'Dear {name}, your order #{orderNumber} has been delivered. We hope you love your products!',
        enabled: true,
    },
    {
        key: 'delivered',
        channel: 'whatsapp' as const,
        locale: 'bn' as const,
        body: 'প্রিয় {name}, আপনার অর্ডার #{orderNumber} ডেলিভারি সম্পন্ন হয়েছে। পণ্য কেমন লাগলো জানাতে আমাদের মেসেজ দিন!',
        enabled: true,
    },
    {
        key: 'delivered',
        channel: 'whatsapp' as const,
        locale: 'en' as const,
        body: 'Dear {name}, your order #{orderNumber} was delivered successfully. Share your feedback with us!',
        enabled: true,
    },
    {
        key: 'cancelled',
        channel: 'sms' as const,
        locale: 'bn' as const,
        body: 'প্রিয় {name}, আপনার অর্ডার #{orderNumber} বাতিল করা হয়েছে। প্রয়োজনে আমাদের সাথে যোগাযোগ করুন।',
        enabled: false,
    },
    {
        key: 'cancelled',
        channel: 'sms' as const,
        locale: 'en' as const,
        body: 'Dear {name}, your order #{orderNumber} has been cancelled. If this was a mistake, please contact us.',
        enabled: false,
    },
    {
        key: 'cancelled',
        channel: 'whatsapp' as const,
        locale: 'bn' as const,
        body: 'প্রিয় {name}, আপনার অর্ডার #{orderNumber} বাতিল হয়েছে। পুনরায় অর্ডার করতে আমাদের পেজে ভিজিট করুন।',
        enabled: false,
    },
    {
        key: 'cancelled',
        channel: 'whatsapp' as const,
        locale: 'en' as const,
        body: 'Dear {name}, your order #{orderNumber} was cancelled. Contact us if you need any assistance.',
        enabled: false,
    },
];

/**
 * Seed default templates idempotently if not already present
 */
export async function seedNotificationTemplates(): Promise<void> {
    await connectToDatabase();
    for (const tpl of DEFAULT_TEMPLATES) {
        const exists = await NotificationTemplate.findOne({
            key: tpl.key,
            channel: tpl.channel,
            locale: tpl.locale,
        });

        if (!exists) {
            await NotificationTemplate.create({
                ...tpl,
                updatedBy: 'system:seed',
            });
        }
    }
}

export interface OrderNotificationContext {
    _id: unknown;
    orderNumber: string;
    shippingName?: string | null;
    shippingPhone?: string | null;
    total?: number;
    source?: string;
    notes?: string | null;
    courier?: {
        provider?: string | null;
        consignmentId?: string | null;
        environment?: string | null;
    } | null;
    trackingUrl?: string | null;
}

/**
 * Non-blocking order notification dispatcher
 */
export async function enqueueOrderNotification(
    order: OrderNotificationContext,
    event: 'confirmed' | 'shipped' | 'delivered' | 'cancelled'
): Promise<void> {
    try {
        await connectToDatabase();

        const channel = 'sms';
        const rawPhone = order.shippingPhone || '';
        const normalizedPhone = normalizeBdPhone(rawPhone);
        const orderIdStr = String(order._id);
        const dedupeKey = `${orderIdStr}_${event}_${channel}`;

        // 1. Deduplication check
        const existingLog = await NotificationLog.findOne({ dedupeKey });
        if (existingLog) {
            console.log(`[Notification Engine] Dedupe matched for ${dedupeKey}. Skipping.`);
            return;
        }

        // 2. Skip condition evaluations
        let skipReason: string | null = null;

        const masterEnabled = (process.env.NOTIFICATIONS_ENABLED || '').toLowerCase() === 'true';
        const isDryRun = (process.env.NOTIFICATIONS_DRY_RUN || 'true').toLowerCase() === 'true';
        const courierEnv = order.courier?.environment || 'live';

        if (!masterEnabled) {
            skipReason = 'master_switch_disabled';
        } else if (!isValidBdPhone(normalizedPhone)) {
            skipReason = 'invalid_phone';
        } else if (courierEnv === 'sandbox' || courierEnv === 'mock') {
            skipReason = 'courier_sandbox_or_mock';
        } else if (order.source === 'test' || (order.notes && order.notes.includes('do-not-notify'))) {
            skipReason = 'test_order';
        }

        // 3. Find template (default to bn, fallback to en)
        let templateDoc = await NotificationTemplate.findOne({
            key: event,
            channel: 'sms',
            locale: 'bn',
        });

        if (!templateDoc) {
            // Lazy seed if database has not been seeded yet
            await seedNotificationTemplates();
            templateDoc = await NotificationTemplate.findOne({
                key: event,
                channel: 'sms',
                locale: 'bn',
            });
        }

        if (!templateDoc) {
            templateDoc = await NotificationTemplate.findOne({
                key: event,
                channel: 'sms',
                locale: 'en',
            });
        }

        if (!skipReason && (!templateDoc || !templateDoc.enabled)) {
            skipReason = 'template_disabled';
        }

        // 4. If skipped, create skipped log and return
        if (skipReason) {
            await NotificationLog.create({
                orderId: order._id,
                phone: normalizedPhone || rawPhone || 'unknown',
                channel: 'sms',
                templateKey: event,
                provider: process.env.SMS_PROVIDER || 'mock',
                environment: courierEnv as 'live' | 'sandbox' | 'mock',
                status: 'skipped',
                skipReason,
                attempts: 0,
                dedupeKey,
                createdAt: new Date(),
            });
            console.log(`[Notification Engine] Skipped notification for order #${order.orderNumber} (${event}): ${skipReason}`);
            return;
        }

        // 5. Render message
        const renderedMessage = renderNotificationTemplate(templateDoc!.body, {
            name: order.shippingName,
            orderNumber: order.orderNumber,
            total: order.total,
            courier: order.courier?.provider || 'Courier',
            consignmentId: order.courier?.consignmentId,
            trackingUrl: order.trackingUrl || `${process.env.STOREFRONT_URL || process.env.NEXT_PUBLIC_BASE_URL || 'https://valleycentia.com'}/track?order=${encodeURIComponent(order.orderNumber)}`,
        });

        // 6. Handle Dry-Run Mode
        if (isDryRun) {
            await NotificationLog.create({
                orderId: order._id,
                phone: normalizedPhone,
                channel: 'sms',
                templateKey: event,
                provider: 'dry-run',
                environment: courierEnv as 'live' | 'sandbox' | 'mock',
                status: 'sent',
                skipReason: null,
                attempts: 1,
                providerMessageId: `DRY-RUN-${Date.now()}`,
                lastError: `[Dry Run] Message: "${renderedMessage}"`,
                dedupeKey,
                createdAt: new Date(),
                sentAt: new Date(),
            });
            console.log(`[Notification Engine] [DRY RUN] Sent SMS to ${normalizedPhone}: "${renderedMessage}"`);
            return;
        }

        // 7. Dispatch via configured SMS Provider
        const provider = getSmsProvider();
        const sendResult = await provider.send({
            to: normalizedPhone,
            message: renderedMessage,
            templateKey: event,
        });

        await NotificationLog.create({
            orderId: order._id,
            phone: normalizedPhone,
            channel: 'sms',
            templateKey: event,
            provider: provider.name,
            environment: courierEnv as 'live' | 'sandbox' | 'mock',
            status: sendResult.success ? 'sent' : 'failed',
            skipReason: null,
            attempts: 1,
            lastError: sendResult.error ? sendResult.error.slice(0, 500) : null,
            providerMessageId: sendResult.messageId || null,
            dedupeKey,
            createdAt: new Date(),
            sentAt: sendResult.success ? new Date() : null,
        });

        console.log(`[Notification Engine] SMS dispatch ${sendResult.success ? 'SUCCESS' : 'FAILED'} to ${normalizedPhone} (${event})`);
    } catch (err) {
        // Notification errors must NEVER fail the parent order transaction
        console.error('[Notification Engine] Uncaught error during enqueueOrderNotification:', err);
    }
}
