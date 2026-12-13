import mongoose, { Schema, Document, Model } from 'mongoose';

export type StockMovementReason =
    | 'order_placed'
    | 'order_cancelled'
    | 'payment_failed'
    | 'admin_adjustment'
    | 'refund'
    | 'restock';

export interface IStockMovement extends Document {
    productId: mongoose.Types.ObjectId;
    variantId: mongoose.Types.ObjectId | null;
    orderId: mongoose.Types.ObjectId | null;
    change: number;
    stockAfter: number;
    reason: StockMovementReason;
    reference: string | null;
    createdBy: mongoose.Types.ObjectId | string | null;
    createdAt: Date;
    updatedAt: Date;
}

const StockMovementSchema = new Schema<IStockMovement>(
    {
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
        variantId: { type: Schema.Types.ObjectId, default: null, index: true },
        orderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null, index: true },
        change: { type: Number, required: true },
        stockAfter: { type: Number, required: true },
        reason: {
            type: String,
            required: true,
            enum: ['order_placed', 'order_cancelled', 'payment_failed', 'admin_adjustment', 'refund', 'restock'],
            index: true,
        },
        reference: { type: String, default: null },
        createdBy: { type: Schema.Types.Mixed, default: null },
    },
    {
        timestamps: true,
    }
);

StockMovementSchema.index({ productId: 1, variantId: 1, createdAt: -1 });

const StockMovement: Model<IStockMovement> =
    mongoose.models.StockMovement || mongoose.model<IStockMovement>('StockMovement', StockMovementSchema);

export default StockMovement;

