import mongoose, { Schema, Document, Model } from 'mongoose';

export interface INotificationTemplate extends Document {
    key: string;
    channel: 'sms' | 'whatsapp';
    locale: 'bn' | 'en';
    body: string;
    enabled: boolean;
    updatedBy?: string | null;
    createdAt: Date;
    updatedAt: Date;
}

const NotificationTemplateSchema = new Schema<INotificationTemplate>(
    {
        key: {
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
        locale: {
            type: String,
            enum: ['bn', 'en'],
            required: true,
            default: 'bn',
        },
        body: {
            type: String,
            required: true,
            trim: true,
        },
        enabled: {
            type: Boolean,
            default: true,
            index: true,
        },
        updatedBy: {
            type: String,
            default: null,
        },
    },
    { timestamps: true }
);

// Compound unique index for template lookup
NotificationTemplateSchema.index({ key: 1, channel: 1, locale: 1 }, { unique: true });

const NotificationTemplate: Model<INotificationTemplate> =
    mongoose.models.NotificationTemplate ||
    mongoose.model<INotificationTemplate>('NotificationTemplate', NotificationTemplateSchema);

export default NotificationTemplate;
