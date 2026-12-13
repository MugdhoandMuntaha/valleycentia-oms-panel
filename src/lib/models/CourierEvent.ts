import mongoose, { Schema, Document, Model } from 'mongoose';
import { CourierProvider } from '../couriers/types';

export interface ICourierEvent extends Document {
    _id: mongoose.Types.ObjectId;
    orderId: mongoose.Types.ObjectId;
    provider: CourierProvider;
    environment: 'live' | 'sandbox' | 'mock';
    consignmentId: string;
    rawStatus: string;
    normalizedStatus: string;
    suggestedOrderStatus: string;
    payloadHash: string;
    payload: Record<string, unknown>;
    receivedAt: Date;
    createdAt: Date;
    updatedAt: Date;
}

const CourierEventSchema = new Schema<ICourierEvent>(
    {
        orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
        provider: {
            type: String,
            required: true,
            enum: ['steadfast', 'pathao', 'redx', 'carrybee'],
        },
        environment: {
            type: String,
            required: true,
            enum: ['live', 'sandbox', 'mock'],
            default: 'live',
        },
        consignmentId: { type: String, required: true, index: true },
        rawStatus: { type: String, required: true },
        normalizedStatus: { type: String, required: true },
        suggestedOrderStatus: { type: String, required: true },
        payloadHash: { type: String, required: true },
        payload: { type: Schema.Types.Mixed, default: {} },
        receivedAt: { type: Date, default: Date.now },
    },
    { timestamps: true }
);

// Unique deduplication index
CourierEventSchema.index({ provider: 1, consignmentId: 1, payloadHash: 1 }, { unique: true });

// TTL index for automatic 90-day cleanup
CourierEventSchema.index({ receivedAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

const CourierEvent: Model<ICourierEvent> =
    mongoose.models.CourierEvent || mongoose.model<ICourierEvent>('CourierEvent', CourierEventSchema);

export default CourierEvent;
