import mongoose, { Schema, Document, Model } from 'mongoose';

export type SocialChannelType = 'instagram' | 'messenger' | 'whatsapp';
export type SocialConversationStatusType = 'collecting' | 'ready_for_review' | 'order_created' | 'dismissed';

export interface ISocialMessageEntry {
    externalMessageId: string;
    role: 'customer' | 'merchant';
    text: string;
    mediaUrls: string[];
    timestamp: Date;
}

export interface ISocialExtractedItem {
    productId: string | null;
    productName: string;
    sizeId: string | null;
    sizeLabel: string | null;
    unitPrice: number;
    quantity: number;
    matchScore: number;
    rawMention: string;
}

export interface ISocialExtraction {
    provider: 'gemini' | 'openai_compatible' | 'anthropic' | 'heuristic';
    isOrderIntent: boolean;
    confidence: number;
    customerName: string | null;
    customerPhone: string | null;
    addressLine1: string | null;
    city: string | null;
    notes: string | null;
    items: ISocialExtractedItem[];
    missingFields: string[];
    summary: string | null;
    extractedAt: Date | null;
}

export interface ISocialConversation extends Document {
    _id: mongoose.Types.ObjectId;
    channel: SocialChannelType;
    threadId: string;
    sessionKey: string;
    senderId: string;
    senderName: string | null;
    senderHandle: string | null;
    senderPhone: string | null;
    messages: ISocialMessageEntry[];
    processedMessageIds: string[];
    status: SocialConversationStatusType;
    extraction: ISocialExtraction;
    orderId: mongoose.Types.ObjectId | null;
    orderNumber: string | null;
    autoCreated: boolean;
    lastMessageAt: Date;
    createdAt: Date;
    updatedAt: Date;
}

const SocialMessageEntrySchema = new Schema<ISocialMessageEntry>(
    {
        externalMessageId: { type: String, required: true },
        role: { type: String, enum: ['customer', 'merchant'], default: 'customer' },
        text: { type: String, default: '' },
        mediaUrls: [{ type: String }],
        timestamp: { type: Date, default: Date.now },
    },
    { _id: false }
);

const SocialExtractedItemSchema = new Schema<ISocialExtractedItem>(
    {
        productId: { type: String, default: null },
        productName: { type: String, required: true },
        sizeId: { type: String, default: null },
        sizeLabel: { type: String, default: null },
        unitPrice: { type: Number, required: true, min: 0 },
        quantity: { type: Number, required: true, min: 1 },
        matchScore: { type: Number, default: 0 },
        rawMention: { type: String, default: '' },
    },
    { _id: false }
);

const SocialExtractionSchema = new Schema<ISocialExtraction>(
    {
        provider: {
            type: String,
            enum: ['gemini', 'openai_compatible', 'anthropic', 'heuristic'],
            default: 'heuristic',
        },
        isOrderIntent: { type: Boolean, default: false },
        confidence: { type: Number, default: 0, min: 0, max: 1 },
        customerName: { type: String, default: null },
        customerPhone: { type: String, default: null },
        addressLine1: { type: String, default: null },
        city: { type: String, default: null },
        notes: { type: String, default: null },
        items: [SocialExtractedItemSchema],
        missingFields: [{ type: String }],
        summary: { type: String, default: null },
        extractedAt: { type: Date, default: null },
    },
    { _id: false }
);

const SocialConversationSchema = new Schema<ISocialConversation>(
    {
        channel: {
            type: String,
            enum: ['instagram', 'messenger', 'whatsapp'],
            required: true,
            index: true,
        },
        threadId: { type: String, required: true, index: true },
        sessionKey: { type: String, required: true, unique: true },
        senderId: { type: String, required: true },
        senderName: { type: String, default: null },
        senderHandle: { type: String, default: null },
        senderPhone: { type: String, default: null },
        messages: [SocialMessageEntrySchema],
        processedMessageIds: [{ type: String, index: true }],
        status: {
            type: String,
            enum: ['collecting', 'ready_for_review', 'order_created', 'dismissed'],
            default: 'collecting',
            index: true,
        },
        extraction: {
            type: SocialExtractionSchema,
            default: () => ({
                provider: 'heuristic',
                isOrderIntent: false,
                confidence: 0,
                customerName: null,
                customerPhone: null,
                addressLine1: null,
                city: null,
                notes: null,
                items: [],
                missingFields: ['customerPhone', 'addressLine1', 'items'],
                summary: null,
                extractedAt: null,
            }),
        },
        orderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
        orderNumber: { type: String, default: null },
        autoCreated: { type: Boolean, default: false },
        lastMessageAt: { type: Date, default: Date.now, index: true },
    },
    {
        timestamps: true,
    }
);

SocialConversationSchema.index({ channel: 1, threadId: 1, status: 1 });
SocialConversationSchema.index({ status: 1, lastMessageAt: -1 });

const SocialConversation: Model<ISocialConversation> =
    mongoose.models.SocialConversation ||
    mongoose.model<ISocialConversation>('SocialConversation', SocialConversationSchema);

export default SocialConversation;
