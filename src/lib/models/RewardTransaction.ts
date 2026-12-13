import mongoose, { Schema, Document, Model } from 'mongoose';

export type RewardTransactionType = 'earn' | 'reverse' | 'redeem' | 'expire' | 'adjust';

export interface IRewardTransaction extends Document {
    userId: string;
    points: number;
    type: RewardTransactionType;
    orderId: string | null;
    eligibleAmount: number;
    description: string;
    expiresAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
}

const RewardTransactionSchema = new Schema<IRewardTransaction>(
    {
        userId: { type: String, required: true, index: true },
        points: { type: Number, required: true },
        type: {
            type: String,
            required: true,
            enum: ['earn', 'reverse', 'redeem', 'expire', 'adjust'],
            index: true,
        },
        orderId: { type: String, default: null, index: true },
        eligibleAmount: { type: Number, default: 0 },
        description: { type: String, required: true },
        expiresAt: { type: Date, default: null, index: true },
    },
    {
        timestamps: true,
    }
);

RewardTransactionSchema.index({ userId: 1, createdAt: -1 });
RewardTransactionSchema.index({ orderId: 1, type: 1 }, { unique: true, sparse: true });

const RewardTransaction: Model<IRewardTransaction> =
    mongoose.models.RewardTransaction || mongoose.model<IRewardTransaction>('RewardTransaction', RewardTransactionSchema);

export default RewardTransaction;
