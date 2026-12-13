import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IRiskFactor {
    factor: string;
    points: number;
    description: string;
}

export interface IRiskStats {
    totalOrders: number;
    deliveredCount: number;
    cancelledCount: number;
    returnedCount: number;
    returnMissingCount: number;
    distinctAddressesCount: number;
    recentOrders24hCount: number;
    maxCodValue: number;
}

export interface ICustomerRisk extends Document {
    _id: mongoose.Types.ObjectId;
    phone: string;
    score: number;
    band: 'low' | 'medium' | 'high';
    stats: IRiskStats;
    factors: IRiskFactor[];
    computedAt: Date;
    createdAt: Date;
    updatedAt: Date;
}

const CustomerRiskSchema = new Schema<ICustomerRisk>(
    {
        phone: { type: String, required: true, unique: true, index: true },
        score: { type: Number, required: true, min: 0, max: 100 },
        band: { type: String, required: true, enum: ['low', 'medium', 'high'] },
        stats: {
            totalOrders: { type: Number, default: 0 },
            deliveredCount: { type: Number, default: 0 },
            cancelledCount: { type: Number, default: 0 },
            returnedCount: { type: Number, default: 0 },
            returnMissingCount: { type: Number, default: 0 },
            distinctAddressesCount: { type: Number, default: 0 },
            recentOrders24hCount: { type: Number, default: 0 },
            maxCodValue: { type: Number, default: 0 },
        },
        factors: [
            {
                _id: false,
                factor: { type: String, required: true },
                points: { type: Number, required: true },
                description: { type: String, required: true },
            },
        ],
        computedAt: { type: Date, default: Date.now },
    },
    { timestamps: true }
);

// TTL index for automatic 24-hour cache invalidation
CustomerRiskSchema.index({ computedAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

const CustomerRisk: Model<ICustomerRisk> =
    mongoose.models.CustomerRisk || mongoose.model<ICustomerRisk>('CustomerRisk', CustomerRiskSchema);

export default CustomerRisk;
