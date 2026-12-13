import mongoose, { Schema, Document, Model } from 'mongoose';

export interface INotificationLog extends Document {
    orderId: mongoose.Types.ObjectId;
    phone: string;
    channel: 'sms' | 'whatsapp';
    templateKey: string;
    provider: string;
    environment: 'live' | 'sandbox' | 'mock';
    status: 'queued' | 'sent' | 'failed' | 'skipped';
    skipReason?: string | null;
    attempts: number;
    lastError?: string | null;
    providerMessageId?: string | null;
    dedupeKey: string;
    createdAt: Date;
    sentAt?: Date | null;
}

const NotificationLogSchema = new Schema<INotificationLog>(
    {
        orderId: {
            type: Schema.Types.ObjectId,
            ref: 'Order',
            required: true,
            index: true,
        },
        phone: {
            type: String,
            required: true,
            trim: true,
            index: true,
        },
        channel: {
            type: String,
            enum: ['sms', 'whatsapp'],
            required: true,
            default: 'sms',
        },
        templateKey: {
            type: String,
            required: true,
            trim: true,
            index: true,
        },
        provider: {
            type: String,
            required: true,
            default: 'mock',
        },
        environment: {
            type: String,
            enum: ['live', 'sandbox', 'mock'],
            default: 'live',
        },
        status: {
            type: String,
            enum: ['queued', 'sent', 'failed', 'skipped'],
            default: 'queued',
            index: true,
        },
        skipReason: {
            type: String,
            default: null,
        },
        attempts: {
            type: Number,
            default: 0,
        },
        lastError: {
            type: String,
            default: null,
        },
        providerMessageId: {
            type: String,
            default: null,
        },
        dedupeKey: {
            type: String,
            required: true,
            unique: true,
            index: true,
        },
        createdAt: {
            type: Date,
            default: Date.now,
            // 180-day TTL index (180 * 24 * 60 * 60 = 15,552,000 seconds)
            expires: 15552000,
        },
        sentAt: {
            type: Date,
            default: null,
        },
    },
    { timestamps: { createdAt: true, updatedAt: false } }
);

NotificationLogSchema.index({ orderId: 1, createdAt: -1 });
NotificationLogSchema.index({ status: 1, attempts: 1 });

const NotificationLog: Model<INotificationLog> =
    mongoose.models.NotificationLog ||
    mongoose.model<INotificationLog>('NotificationLog', NotificationLogSchema);

export default NotificationLog;
