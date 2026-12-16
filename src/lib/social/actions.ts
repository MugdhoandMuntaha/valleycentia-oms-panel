"use server";

import crypto from 'crypto';
import mongoose from 'mongoose';
import { revalidatePath } from 'next/cache';
import connectToDatabase from '@/lib/mongodb';
import SocialConversation from '@/lib/models/SocialConversation';
import { verifyAdminSession } from '@/lib/serverAuth';
import { sanitizeNoSql } from '@/lib/sanitize';
import { extractOrderFromConversation } from './extractor';
import { fetchMetaInboxMessages } from './metaGraph';
import {
    createOrderFromSocialConversation,
    getSocialIntegrationStatus,
    ingestSocialMessages,
    loadActiveCatalogCandidates,
    mapSocialConversationToDto,
} from './service';
import type {
    CatalogProductCandidate,
    SocialChannel,
    SocialConversationDto,
    SocialIntegrationStatus,
    SocialOrderOverrides,
} from './types';

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface SocialOrdersDashboardData {
    conversations: SocialConversationDto[];
    stats: {
        total: number;
        collecting: number;
        readyForReview: number;
        orderCreated: number;
        dismissed: number;
        instagram: number;
        messenger: number;
        whatsapp: number;
    };
    catalog: CatalogProductCandidate[];
    integrationStatus: SocialIntegrationStatus;
}

export async function getSocialOrdersDashboardAction(filters?: {
    channel?: string;
    status?: string;
    search?: string;
}): Promise<SocialOrdersDashboardData> {
    await verifyAdminSession('oms:social_orders');
    await connectToDatabase();

    const cleanFilters = sanitizeNoSql(filters || {});
    const query: Record<string, unknown> = {};

    if (cleanFilters.channel && ['instagram', 'messenger', 'whatsapp'].includes(cleanFilters.channel)) {
        query.channel = cleanFilters.channel;
    }
    if (
        cleanFilters.status &&
        ['collecting', 'ready_for_review', 'order_created', 'dismissed'].includes(cleanFilters.status)
    ) {
        query.status = cleanFilters.status;
    }
    if (cleanFilters.search && cleanFilters.search.trim()) {
        const rx = new RegExp(escapeRegex(cleanFilters.search.trim()), 'i');
        query.$or = [
            { senderName: rx },
            { senderHandle: rx },
            { senderPhone: rx },
            { orderNumber: rx },
            { 'extraction.customerName': rx },
            { 'extraction.customerPhone': rx },
            { 'extraction.addressLine1': rx },
        ];
    }

    const [docs, allStatsDocs, catalog] = await Promise.all([
        SocialConversation.find(query).sort({ lastMessageAt: -1 }).limit(100).lean(),
        SocialConversation.find({}).select('status channel').lean(),
        loadActiveCatalogCandidates(),
    ]);

    const stats = {
        total: allStatsDocs.length,
        collecting: 0,
        readyForReview: 0,
        orderCreated: 0,
        dismissed: 0,
        instagram: 0,
        messenger: 0,
        whatsapp: 0,
    };
    for (const d of allStatsDocs) {
        if (d.status === 'collecting') stats.collecting++;
        else if (d.status === 'ready_for_review') stats.readyForReview++;
        else if (d.status === 'order_created') stats.orderCreated++;
        else if (d.status === 'dismissed') stats.dismissed++;

        if (d.channel === 'instagram') stats.instagram++;
        else if (d.channel === 'messenger') stats.messenger++;
        else if (d.channel === 'whatsapp') stats.whatsapp++;
    }

    return {
        conversations: docs.map(d => mapSocialConversationToDto(d)),
        stats,
        catalog,
        integrationStatus: getSocialIntegrationStatus(),
    };
}

export async function approveSocialConversationAction(
    conversationId: string,
    overrides?: SocialOrderOverrides
): Promise<{ success: boolean; orderId?: string; orderNumber?: string; error?: string }> {
    const admin = await verifyAdminSession('oms:social_orders');
    return createOrderFromSocialConversation(
        conversationId,
        { userId: admin.userId, name: admin.name, autoCreated: false },
        overrides
    );
}

export async function reExtractSocialConversationAction(
    conversationId: string
): Promise<{ success: boolean; conversation?: SocialConversationDto; error?: string }> {
    await verifyAdminSession('oms:social_orders');
    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return { success: false, error: 'Invalid conversation ID' };
    }

    const conv = await SocialConversation.findById(conversationId);
    if (!conv) {
        return { success: false, error: 'Conversation not found' };
    }

    const catalog = await loadActiveCatalogCandidates();
    const extraction = await extractOrderFromConversation({
        channel: conv.channel,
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

    if (conv.status !== 'order_created' && conv.status !== 'dismissed') {
        conv.status =
            extraction.isOrderIntent && (extraction.items.length > 0 || extraction.missingFields.length <= 1)
                ? 'ready_for_review'
                : 'collecting';
    }

    await conv.save();
    revalidatePath('/admin/social-orders');
    return { success: true, conversation: mapSocialConversationToDto(conv) };
}

export async function dismissSocialConversationAction(
    conversationId: string
): Promise<{ success: boolean; error?: string }> {
    await verifyAdminSession('oms:social_orders');
    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        return { success: false, error: 'Invalid conversation ID' };
    }

    const updated = await SocialConversation.findOneAndUpdate(
        { _id: conversationId, status: { $ne: 'order_created' } },
        { $set: { status: 'dismissed' } },
        { new: true }
    );
    if (!updated) {
        return { success: false, error: 'Conversation not found or already converted into an order' };
    }

    revalidatePath('/admin/social-orders');
    return { success: true };
}

export async function simulateSocialChatAction(rawInput: {
    channel: SocialChannel;
    senderName: string;
    senderHandle?: string;
    senderPhone?: string;
    messageText: string;
    threadId?: string;
    autoCreate?: boolean;
}): Promise<{
    success: boolean;
    processed: number;
    ordersCreated: number;
    conversationId?: string;
    error?: string;
}> {
    await verifyAdminSession('oms:social_orders');
    const input = sanitizeNoSql(rawInput);

    if (!['instagram', 'messenger', 'whatsapp'].includes(input.channel)) {
        return { success: false, processed: 0, ordersCreated: 0, error: 'Invalid channel' };
    }
    const text = (input.messageText || '').trim();
    if (!text) {
        return { success: false, processed: 0, ordersCreated: 0, error: 'Message text is required' };
    }

    const threadId =
        (input.threadId || '').trim() ||
        `sim_${input.channel}_${crypto.randomBytes(4).toString('hex')}`;

    const res = await ingestSocialMessages(
        [
            {
                channel: input.channel,
                externalMessageId: `sim_msg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
                threadId,
                senderId: threadId,
                senderName: (input.senderName || '').trim() || 'Social Customer',
                senderHandle: (input.senderHandle || '').trim().replace(/^@/, '') || null,
                senderPhone: (input.senderPhone || '').trim() || null,
                role: 'customer',
                text,
                mediaUrls: [],
                timestamp: new Date(),
            },
        ],
        { forceAutoCreate: Boolean(input.autoCreate) }
    );

    return {
        success: true,
        processed: res.processed,
        ordersCreated: res.ordersCreated,
        conversationId: res.conversationIds[0],
    };
}

export async function syncMetaInboxAction(): Promise<{
    success: boolean;
    processed: number;
    skippedDuplicates: number;
    syncedChannels: SocialChannel[];
    errors: string[];
}> {
    await verifyAdminSession('oms:social_orders');

    const syncRes = await fetchMetaInboxMessages();
    if (syncRes.syncedChannels.length === 0 && syncRes.errors.length === 0) {
        return {
            success: false,
            processed: 0,
            skippedDuplicates: 0,
            syncedChannels: [],
            errors: [
                'Set META_PAGE_ACCESS_TOKEN + META_PAGE_ID (or META_INSTAGRAM_ACCESS_TOKEN) in OMS env to sync Messenger/Instagram inbox threads.',
            ],
        };
    }

    if (syncRes.messages.length === 0) {
        return {
            success: syncRes.errors.length === 0,
            processed: 0,
            skippedDuplicates: 0,
            syncedChannels: syncRes.syncedChannels,
            errors: syncRes.errors,
        };
    }

    const ingestRes = await ingestSocialMessages(syncRes.messages);
    return {
        success: syncRes.errors.length === 0,
        processed: ingestRes.processed,
        skippedDuplicates: ingestRes.skippedDuplicates,
        syncedChannels: syncRes.syncedChannels,
        errors: syncRes.errors,
    };
}
