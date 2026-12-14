import crypto from 'crypto';
import mongoose from 'mongoose';
import { revalidatePath } from 'next/cache';
import connectToDatabase from '@/lib/mongodb';
import Product from '@/lib/models/Product';
import Order from '@/lib/models/Order';
import StockMovement from '@/lib/models/StockMovement';
import SiteSetting from '@/lib/models/SiteSetting';
import SocialConversation, {
    type ISocialConversation,
    type ISocialExtractedItem,
} from '@/lib/models/SocialConversation';
import { isValidBdPhone, normalizeBdPhone } from '@/lib/fraud/phone';
import { evaluateOrderGuard } from '@/lib/fraud/orderGuard';
import { evaluateOrderRisk } from '@/lib/fraud/service';
import { notifyStorefront } from '@/lib/sync';
import { sanitizeNoSql } from '@/lib/sanitize';
import {
    extractOrderFromConversation,
    resolveSocialLlmProvider,
    shouldAutoCreateSocialOrder,
} from './extractor';
import { getMetaChannelCredentials, META_GRAPH_API_VERSION } from './metaGraph';
import type {
    CatalogProductCandidate,
    NormalizedInboundMessage,
    SocialChannel,
    SocialConversationDto,
    SocialConversationStatus,
    SocialIntegrationStatus,
    SocialMessageDto,
    SocialOrderOverrides,
} from './types';

const CONVERSATION_WINDOW_MS = 48 * 60 * 60 * 1000; // 48 hours

export function getSocialIntegrationStatus(): SocialIntegrationStatus {
    const provider = resolveSocialLlmProvider(process.env);
    const minConfidenceRaw = Number(process.env.SOCIAL_AI_MIN_CONFIDENCE || '0.78');
    const omsOrigin = (
        process.env.NEXT_PUBLIC_OMS_URL ||
        process.env.NEXTAUTH_URL ||
        'https://oms-valleycentia.vercel.app'
    )
        .trim()
        .replace(/\/admin\/?$/, '')
        .replace(/\/+$/, '');

    return {
        metaAppSecretConfigured: Boolean(process.env.META_APP_SECRET?.trim()),
        metaVerifyTokenConfigured: Boolean(process.env.META_WEBHOOK_VERIFY_TOKEN?.trim()),
        twilioAuthTokenConfigured: Boolean(process.env.TWILIO_AUTH_TOKEN?.trim()),
        whatsappOutboundConfigured: getMetaChannelCredentials('whatsapp').configured,
        messengerOutboundConfigured: getMetaChannelCredentials('messenger').configured,
        instagramOutboundConfigured: getMetaChannelCredentials('instagram').configured,
        metaGraphVersion: META_GRAPH_API_VERSION,
        publicWebhookUrl: `${omsOrigin}/api/webhooks/social/meta`,
        llmProvider: provider ? `${provider.type} (${provider.model})` : null,
        autoCreateEnabled: (process.env.SOCIAL_AI_AUTO_CREATE || '').toLowerCase() === 'true',
        minConfidence: Number.isFinite(minConfidenceRaw) ? minConfidenceRaw : 0.78,
    };
}

export async function loadActiveCatalogCandidates(): Promise<CatalogProductCandidate[]> {
    await connectToDatabase();
    const docs = await Product.find({
        isActive: true,
        isDeleted: { $ne: true },
    })
        .select('_id name sku basePrice stockQuantity sizes images')
        .sort({ isFeatured: -1, createdAt: -1 })
        .limit(120)
        .lean();

    return docs.map(p => {
        const imgs = Array.isArray((p as { images?: Array<{ url?: string; isPrimary?: boolean }> }).images)
            ? (p as { images: Array<{ url?: string; isPrimary?: boolean }> }).images
            : [];
        const primaryImg = imgs.find(i => i?.isPrimary)?.url || imgs[0]?.url || null;
        return {
            productId: String(p._id),
            name: p.name,
            sku: p.sku || null,
            basePrice: Number(p.basePrice) || 0,
            stockQuantity: Math.max(0, Number(p.stockQuantity) || 0),
            imageUrl: primaryImg,
            sizes: (p.sizes || [])
                .filter(s => s && s.isActive !== false)
                .map(s => ({
                    sizeId: String(s._id),
                    label: s.label || s.mlValue || 'Standard',
                    mlValue: s.mlValue || null,
                    price: Number(s.price ?? p.basePrice) || 0,
                    stockQuantity: Math.max(0, Number(s.stockQuantity) || 0),
                })),
        };
    });
}

async function resolveShippingCostFromSettings(subtotal: number, city: string): Promise<number> {
    let dhakaFee = 80;
    let outsideFee = 150;
    let freeThreshold = 999;

    try {
        const [feeDoc, threshDoc] = await Promise.all([
            SiteSetting.findOne({ key: 'shipping_fee' }).lean(),
            SiteSetting.findOne({ key: 'free_shipping_threshold' }).lean(),
        ]);

        const threshVal = threshDoc?.value as unknown;
        if (typeof threshVal === 'number' && Number.isFinite(threshVal) && threshVal >= 0) {
            freeThreshold = threshVal;
        } else if (threshVal && typeof threshVal === 'object') {
            const amt = Number((threshVal as { amount?: unknown }).amount);
            if (Number.isFinite(amt) && amt >= 0) freeThreshold = amt;
        }

        const feeVal = feeDoc?.value as unknown;
        if (typeof feeVal === 'number' && Number.isFinite(feeVal) && feeVal >= 0) {
            dhakaFee = feeVal;
            outsideFee = feeVal;
        } else if (feeVal && typeof feeVal === 'object') {
            const obj = feeVal as { dhaka?: unknown; outside_dhaka?: unknown; amount?: unknown };
            if (typeof obj.dhaka === 'number' && Number.isFinite(obj.dhaka) && obj.dhaka >= 0) {
                dhakaFee = obj.dhaka;
            }
            if (typeof obj.outside_dhaka === 'number' && Number.isFinite(obj.outside_dhaka) && obj.outside_dhaka >= 0) {
                outsideFee = obj.outside_dhaka;
            }
            if (typeof obj.dhaka !== 'number' && typeof obj.amount === 'number' && Number.isFinite(obj.amount) && obj.amount >= 0) {
                dhakaFee = obj.amount;
                outsideFee = obj.amount;
            }
        }
    } catch {
        // Fallback to storefront defaults
    }

    if (subtotal >= freeThreshold) return 0;
    return city.toLowerCase().includes('dhaka') ? dhakaFee : outsideFee;
}

export function mapSocialConversationToDto(doc: ISocialConversation | Record<string, unknown>): SocialConversationDto {
    const d = doc as unknown as {
        _id: unknown;
        channel: SocialChannel;
        threadId: string;
        sessionKey: string;
        senderId: string;
        senderName?: string | null;
        senderHandle?: string | null;
        senderPhone?: string | null;
        status: SocialConversationStatus;
        messages?: Array<{
            externalMessageId: string;
            role: 'customer' | 'merchant';
            text: string;
            mediaUrls?: string[];
            timestamp?: Date | string;
        }>;
        extraction?: {
            provider?: 'gemini' | 'openai_compatible' | 'anthropic' | 'heuristic';
            isOrderIntent?: boolean;
            confidence?: number;
            customerName?: string | null;
            customerPhone?: string | null;
            addressLine1?: string | null;
            city?: string | null;
            notes?: string | null;
            items?: ISocialExtractedItem[];
            missingFields?: string[];
            summary?: string | null;
            extractedAt?: Date | string | null;
        };
        orderId?: unknown;
        orderNumber?: string | null;
        autoCreated?: boolean;
        lastMessageAt?: Date | string;
        createdAt?: Date | string;
    };

    return {
        id: String(d._id),
        channel: d.channel,
        threadId: d.threadId,
        sessionKey: d.sessionKey,
        senderId: d.senderId,
        senderName: d.senderName || null,
        senderHandle: d.senderHandle || null,
        senderPhone: d.senderPhone || null,
        status: d.status,
        messages: (d.messages || []).map(m => ({
            externalMessageId: m.externalMessageId,
            role: m.role,
            text: m.text || '',
            mediaUrls: Array.isArray(m.mediaUrls) ? m.mediaUrls : [],
            timestamp: m.timestamp ? new Date(m.timestamp).toISOString() : new Date().toISOString(),
        })),
        extraction: {
            provider: d.extraction?.provider || 'heuristic',
            isOrderIntent: Boolean(d.extraction?.isOrderIntent),
            confidence: Number(d.extraction?.confidence || 0),
            customerName: d.extraction?.customerName || null,
            customerPhone: d.extraction?.customerPhone || null,
            addressLine1: d.extraction?.addressLine1 || null,
            city: d.extraction?.city || null,
            notes: d.extraction?.notes || null,
            items: (d.extraction?.items || []).map(it => ({
                productId: it.productId ? String(it.productId) : null,
                productName: it.productName,
                sizeId: it.sizeId ? String(it.sizeId) : null,
                sizeLabel: it.sizeLabel || null,
                unitPrice: Number(it.unitPrice || 0),
                quantity: Math.max(1, Number(it.quantity || 1)),
                matchScore: Number(it.matchScore || 0),
                rawMention: it.rawMention || '',
            })),
            missingFields: Array.isArray(d.extraction?.missingFields) ? d.extraction!.missingFields! : [],
            summary: d.extraction?.summary || null,
            extractedAt: d.extraction?.extractedAt ? new Date(d.extraction.extractedAt).toISOString() : null,
        },
        orderId: d.orderId ? String(d.orderId) : null,
        orderNumber: d.orderNumber || null,
        autoCreated: Boolean(d.autoCreated),
        lastMessageAt: d.lastMessageAt ? new Date(d.lastMessageAt).toISOString() : new Date().toISOString(),
        createdAt: d.createdAt ? new Date(d.createdAt).toISOString() : new Date().toISOString(),
    };
}

export async function createOrderFromSocialConversation(
    conversationId: string,
    actor: { userId?: string | null; name: string; autoCreated?: boolean },
    overrides?: SocialOrderOverrides
): Promise<{ success: boolean; orderId?: string; orderNumber?: string; error?: string }> {
    await connectToDatabase();
    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return { success: false, error: 'Invalid conversation ID' };
    }

    // Atomically claim the conversation so concurrent webhooks/clicks cannot create duplicate orders
    const conv = await SocialConversation.findOneAndUpdate(
        {
            _id: conversationId,
            status: { $ne: 'order_created' },
            orderId: null,
        },
        { $set: { status: 'order_created' } },
        { new: false }
    );

    if (!conv) {
        return { success: false, error: 'Conversation already converted into an order or not found' };
    }

    const restoreStatus = conv.status;
    const rollbackClaim = async () => {
        await SocialConversation.updateOne(
            { _id: conv._id, orderId: null },
            { $set: { status: restoreStatus } }
        ).catch(() => {});
    };

    try {
        const cleanOverrides = overrides ? sanitizeNoSql(overrides) : undefined;
        const customerName =
            cleanOverrides?.customerName?.trim() ||
            conv.extraction?.customerName?.trim() ||
            conv.senderName?.trim() ||
            conv.senderHandle?.trim() ||
            '';
        const rawPhone =
            cleanOverrides?.customerPhone?.trim() ||
            conv.extraction?.customerPhone?.trim() ||
            conv.senderPhone?.trim() ||
            '';
        const normPhone = normalizeBdPhone(rawPhone);
        const addressLine1 =
            cleanOverrides?.addressLine1?.trim() ||
            conv.extraction?.addressLine1?.trim() ||
            '';
        const city =
            cleanOverrides?.city?.trim() ||
            conv.extraction?.city?.trim() ||
            'Dhaka';

        if (!customerName) {
            await rollbackClaim();
            return { success: false, error: 'Customer name is required before creating an order' };
        }
        if (!isValidBdPhone(normPhone)) {
            await rollbackClaim();
            return { success: false, error: 'A valid 11-digit Bangladesh mobile number (01XXXXXXXXX) is required' };
        }
        if (!addressLine1) {
            await rollbackClaim();
            return { success: false, error: 'Delivery address is required before creating an order' };
        }

        const requestedItems =
            cleanOverrides?.items && cleanOverrides.items.length > 0
                ? cleanOverrides.items
                : (conv.extraction?.items || [])
                      .filter(i => i.productId && mongoose.Types.ObjectId.isValid(i.productId))
                      .map(i => ({
                          productId: String(i.productId),
                          sizeId: i.sizeId,
                          quantity: i.quantity,
                      }));

        if (requestedItems.length === 0) {
            await rollbackClaim();
            return { success: false, error: 'At least one matched catalog product is required' };
        }

        const validProductIds = Array.from(
            new Set(
                requestedItems
                    .map(i => i.productId)
                    .filter(id => mongoose.Types.ObjectId.isValid(id))
                    .map(id => new mongoose.Types.ObjectId(id))
            )
        );
        const dbProducts = await Product.find({
            _id: { $in: validProductIds },
            isActive: true,
            isDeleted: { $ne: true },
        }).lean();
        const productById = new Map(dbProducts.map(p => [String(p._id), p]));

        const resolvedOrderItems: Array<{
            productId: mongoose.Types.ObjectId;
            productName: string;
            productImage: string | null;
            productSlug: string | null;
            sizeId: mongoose.Types.ObjectId | null;
            sizeLabel: string | null;
            unitPrice: number;
            quantity: number;
            totalPrice: number;
        }> = [];

        for (const reqItem of requestedItems) {
            const dbProd = productById.get(String(reqItem.productId));
            if (!dbProd) continue;

            const activeSizes = (dbProd.sizes || []).filter(s => s && s.isActive !== false);
            const matchedSize = reqItem.sizeId
                ? activeSizes.find(s => String(s._id) === String(reqItem.sizeId)) || activeSizes[0]
                : activeSizes[0];

            const unitPrice = Math.ceil(Number(matchedSize ? matchedSize.price : dbProd.basePrice) || 0);
            const qty = Math.max(1, Math.min(20, Math.floor(Number(reqItem.quantity) || 1)));
            const primaryImg = (dbProd.images || []).find(i => i.isPrimary)?.url || dbProd.images?.[0]?.url || null;

            resolvedOrderItems.push({
                productId: new mongoose.Types.ObjectId(dbProd._id),
                productName: dbProd.name,
                productImage: primaryImg,
                productSlug: dbProd.slug || null,
                sizeId: matchedSize?._id ? new mongoose.Types.ObjectId(matchedSize._id) : null,
                sizeLabel: matchedSize ? matchedSize.label || matchedSize.mlValue || null : null,
                unitPrice,
                quantity: qty,
                totalPrice: unitPrice * qty,
            });
        }

        if (resolvedOrderItems.length === 0) {
            await rollbackClaim();
            return { success: false, error: 'Selected products were not found or are inactive' };
        }

        const subtotal = resolvedOrderItems.reduce((sum, i) => sum + i.totalPrice, 0);
        const shippingCost = await resolveShippingCostFromSettings(subtotal, city);
        const total = subtotal + shippingCost;
        const orderNumber = `VC-${Date.now().toString(36).toUpperCase().slice(-5)}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

        const guardDecision = await evaluateOrderGuard({
            phone: normPhone,
            orderTotal: total,
            itemCount: resolvedOrderItems.reduce((sum, i) => sum + i.quantity, 0),
        });

        const initialStatus = guardDecision.action === 'allow' ? 'pending' : 'on_hold';
        const recentTranscript = (conv.messages || [])
            .slice(-6)
            .map(m => `${m.role === 'customer' ? 'Customer' : 'Merchant'}: ${m.text}`)
            .join(' | ')
            .slice(0, 600);

        const internalNoteParts = [
            `[AI ${conv.channel.toUpperCase()} Order · Confidence ${Math.round((conv.extraction?.confidence || 0) * 100)}%]`,
            conv.senderHandle ? `Handle: @${conv.senderHandle}` : null,
            cleanOverrides?.notes?.trim() || conv.extraction?.notes || null,
            guardDecision.reasons.length > 0 ? `Order Guard Hold: ${guardDecision.reasons.join('; ')}` : null,
            recentTranscript ? `Chat: ${recentTranscript}` : null,
        ].filter(Boolean);

        const validCreatorId =
            actor.userId && mongoose.Types.ObjectId.isValid(actor.userId)
                ? new mongoose.Types.ObjectId(actor.userId)
                : null;

        const order = await Order.create({
            orderNumber,
            status: initialStatus,
            paymentStatus: 'pending',
            paymentMethod: 'cod',
            subtotal,
            discountAmount: 0,
            shippingCost,
            tax: 0,
            total,
            currency: 'BDT',
            shippingName: customerName,
            shippingPhone: normPhone,
            shippingAddressLine1: addressLine1,
            shippingCity: city,
            shippingCountry: 'Bangladesh',
            internalNote: internalNoteParts.join(' | '),
            source: conv.channel,
            stockDeducted: false,
            assignedTo: validCreatorId ? { userId: validCreatorId, name: actor.name } : undefined,
            handledCount: validCreatorId ? 1 : 0,
            orderItems: resolvedOrderItems,
            statusHistory: [
                {
                    status: initialStatus,
                    note: `${actor.autoCreated ? 'Auto-detected' : 'Approved'} from ${conv.channel.toUpperCase()} chat by ${actor.name}${guardDecision.reasons.length > 0 ? ` (Guard: ${guardDecision.reasons[0]})` : ''}`,
                    changedBy: validCreatorId,
                    createdAt: new Date(),
                },
            ],
        });

        // Atomic per-item stock deduction
        let anyStockDeducted = false;
        const createdByActor = validCreatorId || actor.name;
        for (const item of resolvedOrderItems) {
            const qty = item.quantity;
            let didDeduct = false;
            let stockAfter = 0;

            if (item.sizeId) {
                const updatedProd = await Product.findOneAndUpdate(
                    {
                        _id: item.productId,
                        sizes: { $elemMatch: { _id: item.sizeId, stockQuantity: { $gte: qty } } },
                    },
                    { $inc: { 'sizes.$.stockQuantity': -qty } },
                    { new: true }
                ).lean();

                if (updatedProd) {
                    didDeduct = true;
                    const activeSz = (updatedProd.sizes || []).filter(s => s && s.isActive !== false);
                    const totalVariantStock = activeSz.reduce(
                        (sum, s) => sum + Math.max(0, Number(s.stockQuantity) || 0),
                        0
                    );
                    await Product.updateOne(
                        { _id: item.productId },
                        { $set: { stockQuantity: totalVariantStock, inStock: totalVariantStock > 0 } }
                    );
                    const matchedSz = updatedProd.sizes?.find(s => String(s._id) === String(item.sizeId));
                    stockAfter = Math.max(0, Number(matchedSz?.stockQuantity) || 0);
                }
            } else {
                const updatedProd = await Product.findOneAndUpdate(
                    { _id: item.productId, stockQuantity: { $gte: qty } },
                    { $inc: { stockQuantity: -qty } },
                    { new: true }
                ).lean();

                if (updatedProd) {
                    didDeduct = true;
                    stockAfter = Math.max(0, Number(updatedProd.stockQuantity) || 0);
                    if (stockAfter <= 0) {
                        await Product.updateOne(
                            { _id: item.productId },
                            { $set: { inStock: false, stockQuantity: 0 } }
                        );
                    }
                }
            }

            if (didDeduct) {
                anyStockDeducted = true;
                await StockMovement.create({
                    productId: item.productId,
                    variantId: item.sizeId,
                    orderId: order._id,
                    change: -qty,
                    stockAfter,
                    reason: 'order_placed',
                    reference: order.orderNumber,
                    createdBy: createdByActor,
                }).catch(() => {});
            }
        }

        if (anyStockDeducted) {
            await Order.updateOne({ _id: order._id }, { $set: { stockDeducted: true } });
        }

        await SocialConversation.updateOne(
            { _id: conv._id },
            {
                $set: {
                    status: 'order_created',
                    orderId: order._id,
                    orderNumber: order.orderNumber,
                    autoCreated: Boolean(actor.autoCreated),
                    'extraction.customerName': customerName,
                    'extraction.customerPhone': normPhone,
                    'extraction.addressLine1': addressLine1,
                    'extraction.city': city,
                    'extraction.missingFields': [],
                },
            }
        );

        await evaluateOrderRisk(String(order._id), true).catch(() => {});
        revalidatePath('/admin/orders');
        revalidatePath('/admin/social-orders');
        revalidatePath('/admin');
        await notifyStorefront(['orders', 'products', 'sections']).catch(() => {});

        return {
            success: true,
            orderId: String(order._id),
            orderNumber: order.orderNumber,
        };
    } catch (err) {
        await rollbackClaim();
        console.error('[Social AI Order] Failed creating order:', err);
        return {
            success: false,
            error: err instanceof Error ? err.message : 'Failed to create order',
        };
    }
}

export async function ingestSocialMessages(
    messages: NormalizedInboundMessage[],
    options: { forceAutoCreate?: boolean } = {}
): Promise<{
    processed: number;
    skippedDuplicates: number;
    ordersCreated: number;
    conversationIds: string[];
}> {
    await connectToDatabase();
    const catalog = await loadActiveCatalogCandidates();

    let processed = 0;
    let skippedDuplicates = 0;
    let ordersCreated = 0;
    const touchedIds = new Set<string>();

    for (const msg of messages) {
        // Webhook replay deduplication across all sessions of this thread
        const alreadyProcessed = await SocialConversation.exists({
            channel: msg.channel,
            threadId: msg.threadId,
            processedMessageIds: msg.externalMessageId,
        });
        if (alreadyProcessed) {
            skippedDuplicates += 1;
            continue;
        }

        const cutoff = new Date(Date.now() - CONVERSATION_WINDOW_MS);
        let conv = await SocialConversation.findOne({
            channel: msg.channel,
            threadId: msg.threadId,
            status: { $in: ['collecting', 'ready_for_review'] },
            lastMessageAt: { $gte: cutoff },
        }).sort({ lastMessageAt: -1 });

        if (!conv) {
            const sessionCount = await SocialConversation.countDocuments({
                channel: msg.channel,
                threadId: msg.threadId,
            });
            const sessionKey = `${msg.channel}:${msg.threadId}:${sessionCount + 1}:${crypto.randomBytes(2).toString('hex')}`;
            conv = await SocialConversation.create({
                channel: msg.channel,
                threadId: msg.threadId,
                sessionKey,
                senderId: msg.senderId,
                senderName: msg.senderName,
                senderHandle: msg.senderHandle,
                senderPhone: msg.senderPhone,
                messages: [],
                processedMessageIds: [],
                status: 'collecting',
                lastMessageAt: msg.timestamp,
            });
        } else {
            if (!conv.senderName && msg.senderName) conv.senderName = msg.senderName;
            if (!conv.senderHandle && msg.senderHandle) conv.senderHandle = msg.senderHandle;
            if (!conv.senderPhone && msg.senderPhone) conv.senderPhone = msg.senderPhone;
        }

        conv.messages.push({
            externalMessageId: msg.externalMessageId,
            role: msg.role,
            text: msg.text,
            mediaUrls: msg.mediaUrls,
            timestamp: msg.timestamp,
        });
        conv.processedMessageIds.push(msg.externalMessageId);
        conv.lastMessageAt = msg.timestamp;

        const extraction = await extractOrderFromConversation({
            channel: msg.channel,
            messages: conv.messages.map(m => ({ role: m.role, text: m.text })),
            catalog,
            senderName: conv.senderName,
            senderPhone: conv.senderPhone,
        });

        conv.extraction = {
            provider: extraction.provider,
            isOrderIntent: extraction.isOrderIntent,
            confidence: extraction.confidence,
            customerName: extraction.customerName,
            customerPhone: extraction.customerPhone,
            addressLine1: extraction.addressLine1,
            city: extraction.city,
            notes: extraction.notes,
            items: extraction.items,
            missingFields: extraction.missingFields,
            summary: extraction.summary,
            extractedAt: new Date(),
        };

        conv.status =
            extraction.isOrderIntent && (extraction.items.length > 0 || extraction.missingFields.length <= 1)
                ? 'ready_for_review'
                : 'collecting';

        await conv.save();
        processed += 1;
        touchedIds.add(String(conv._id));

        const canAutoCreate =
            (shouldAutoCreateSocialOrder(extraction) ||
                (options.forceAutoCreate &&
                    extraction.isOrderIntent &&
                    extraction.items.length > 0 &&
                    extraction.missingFields.length === 0));

        if (canAutoCreate) {
            const orderRes = await createOrderFromSocialConversation(String(conv._id), {
                name: 'Centia Social AI',
                autoCreated: true,
            });
            if (orderRes.success) {
                ordersCreated += 1;
            }
        }
    }

    if (processed > 0) {
        revalidatePath('/admin/social-orders');
    }

    return {
        processed,
        skippedDuplicates,
        ordersCreated,
        conversationIds: Array.from(touchedIds),
    };
}

export async function appendMerchantReplyToConversation(
    conversationId: string,
    entry: {
        externalMessageId: string;
        text: string;
        mediaUrls: string[];
        timestamp?: Date;
    }
): Promise<{ message: SocialMessageDto; conversation: SocialConversationDto } | null> {
    await connectToDatabase();
    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return null;
    }

    const msgTimestamp = entry.timestamp || new Date();
    const updated = await SocialConversation.findByIdAndUpdate(
        conversationId,
        {
            $push: {
                messages: {
                    externalMessageId: entry.externalMessageId,
                    role: 'merchant',
                    text: entry.text,
                    mediaUrls: entry.mediaUrls,
                    timestamp: msgTimestamp,
                },
            },
            $addToSet: {
                processedMessageIds: entry.externalMessageId,
            },
            $set: {
                lastMessageAt: msgTimestamp,
            },
        },
        { new: true }
    ).lean();

    if (!updated) return null;

    revalidatePath('/admin/social-orders');
    return {
        message: {
            externalMessageId: entry.externalMessageId,
            role: 'merchant',
            text: entry.text,
            mediaUrls: entry.mediaUrls,
            timestamp: msgTimestamp.toISOString(),
        },
        conversation: mapSocialConversationToDto(updated),
    };
}
