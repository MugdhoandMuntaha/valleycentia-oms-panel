import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IProductCost extends Document {
    _id: mongoose.Types.ObjectId;
    productId: mongoose.Types.ObjectId;
    purchasePrice?: number | null;
    packagingCost?: number | null;
    adCost?: number | null;
    extraExpense?: number | null;
    technicalCost?: number | null;
    courierCost?: number | null;
    vatPercent?: number | null;
    taxPercent?: number | null;
    sellingPriceIncludesVat?: boolean | null;
    returnCostOverride?: number | null;
    returnCost?: number | null; // Legacy field fallback
    updatedBy?: string | null;
    createdAt: Date;
    updatedAt: Date;
}

const ProductCostSchema = new Schema<IProductCost>(
    {
        productId: {
            type: Schema.Types.ObjectId,
            ref: 'Product',
            required: true,
            unique: true,
            index: true,
        },
        purchasePrice: { type: Number, default: null, min: 0 },
        packagingCost: { type: Number, default: null, min: 0 },
        adCost: { type: Number, default: null, min: 0 },
        extraExpense: { type: Number, default: null, min: 0 },
        technicalCost: { type: Number, default: null, min: 0 },
        courierCost: { type: Number, default: null, min: 0 },
        vatPercent: { type: Number, default: null, min: 0, max: 100 },
        taxPercent: { type: Number, default: null, min: 0, max: 100 },
        sellingPriceIncludesVat: { type: Boolean, default: null },
        returnCostOverride: { type: Number, default: null, min: 0 },
        returnCost: { type: Number, default: null, min: 0 }, // Legacy fallback
        updatedBy: { type: String, default: null },
    },
    { timestamps: true }
);

const ProductCost: Model<IProductCost> =
    mongoose.models.ProductCost || mongoose.model<IProductCost>('ProductCost', ProductCostSchema);

export default ProductCost;
