import mongoose, { Schema, Document, Model } from 'mongoose';
import { DispatchPointInput } from '../costing/calc';

export interface ICostDefaults extends Document {
    _id: mongoose.Types.ObjectId;
    key: string;
    packagingCost: number;
    adCost: number;
    extraExpense: number;
    technicalCost: number;
    courierCost: number;
    vatPercent: number;
    taxPercent: number;
    sellingPriceIncludesVat: boolean;
    dispatchPoints: DispatchPointInput[];
    returnCost?: number; // Legacy single return cost fallback
    updatedBy?: string | null;
    createdAt: Date;
    updatedAt: Date;
}

const DispatchPointSchema = new Schema<DispatchPointInput>(
    {
        id: { type: String, required: true },
        name: { type: String, required: true },
        dispatches: { type: Number, required: true, min: 0 },
        returns: { type: Number, default: 0, min: 0 },
        returnCost: { type: Number, required: true, min: 0 },
    },
    { _id: false }
);

const CostDefaultsSchema = new Schema<ICostDefaults>(
    {
        key: { type: String, required: true, unique: true, default: 'singleton' },
        packagingCost: { type: Number, default: 20, min: 0 },
        adCost: { type: Number, default: 0, min: 0 },
        extraExpense: { type: Number, default: 10, min: 0 },
        technicalCost: { type: Number, default: 5, min: 0 },
        courierCost: { type: Number, default: 80, min: 0 },
        vatPercent: { type: Number, default: 5, min: 0, max: 100 },
        taxPercent: { type: Number, default: 10, min: 0, max: 100 },
        sellingPriceIncludesVat: { type: Boolean, default: true },
        dispatchPoints: {
            type: [DispatchPointSchema],
            default: () => [
                { id: 'dp-main', name: 'Main Hub', dispatches: 60, returns: 0, returnCost: 30 },
                { id: 'dp-sec', name: 'Secondary Hub', dispatches: 40, returns: 0, returnCost: 50 },
            ],
        },
        returnCost: { type: Number, default: null }, // Legacy fallback
        updatedBy: { type: String, default: null },
    },
    { timestamps: true }
);

const CostDefaults: Model<ICostDefaults> =
    mongoose.models.CostDefaults || mongoose.model<ICostDefaults>('CostDefaults', CostDefaultsSchema);

export default CostDefaults;
