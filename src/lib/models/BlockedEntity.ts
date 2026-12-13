import mongoose, { Schema, Document, Model } from 'mongoose';

export type BlockedEntityType = 'phone' | 'ip' | 'device' | 'postal_code';
export type BlockAction = 'block' | 'hold' | 'otp_required';

export interface IBlockedEntity extends Document {
    _id: mongoose.Types.ObjectId;
    type: BlockedEntityType;
    value: string; // phone number, IP address, device ID, etc.
    action: BlockAction; // 'block' (reject), 'hold' (auto-hold), 'otp_required'
    reason: string;
    notes?: string;
    addedBy: string; // admin user or 'system:order_guard'
    hitCount: number;
    lastHitAt?: Date;
    expiresAt?: Date | null; // null = permanent
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
}

const BlockedEntitySchema = new Schema<IBlockedEntity>(
    {
        type: {
            type: String,
            required: true,
            enum: ['phone', 'ip', 'device', 'postal_code'],
            index: true,
        },
        value: {
            type: String,
            required: true,
            trim: true,
            index: true,
        },
        action: {
            type: String,
            required: true,
            enum: ['block', 'hold', 'otp_required'],
            default: 'block',
        },
        reason: {
            type: String,
            required: true,
            trim: true,
        },
        notes: {
            type: String,
            trim: true,
            default: '',
        },
        addedBy: {
            type: String,
            required: true,
            default: 'admin',
        },
        hitCount: {
            type: Number,
            default: 0,
            min: 0,
        },
        lastHitAt: {
            type: Date,
        },
        expiresAt: {
            type: Date,
            default: null,
        },
        isActive: {
            type: Boolean,
            default: true,
            index: true,
        },
    },
    { timestamps: true }
);

// Compound index for fast lookup of active blocks
BlockedEntitySchema.index({ type: 1, value: 1, isActive: 1 });

const BlockedEntity: Model<IBlockedEntity> =
    mongoose.models.BlockedEntity || mongoose.model<IBlockedEntity>('BlockedEntity', BlockedEntitySchema);

export default BlockedEntity;
