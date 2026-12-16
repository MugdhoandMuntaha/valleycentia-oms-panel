import mongoose, { Schema, Document, Model } from 'mongoose';

// ── Sub-schemas ──────────────────────────────────────────────────────────

const OrderItemSchema = new Schema(
    {
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        productName: { type: String, required: true },
        productImage: { type: String, default: null },
        productSlug: { type: String, default: null },
        sizeLabel: { type: String, default: null },
        sizeId: { type: Schema.Types.ObjectId, default: null },
        unitPrice: { type: Number, required: true, min: 0 },
        originalPrice: { type: Number, default: null },
        quantity: { type: Number, required: true, min: 1 },
        totalPrice: { type: Number, required: true, min: 0 },
    },
    { _id: true, timestamps: false }
);

const StatusHistorySchema = new Schema(
    {
        status: { type: String, required: true },
        note: { type: String, default: null },
        changedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
        createdAt: { type: Date, default: Date.now },
    },
    { _id: true }
);

export interface IOrderItem {
    _id: mongoose.Types.ObjectId;
    productId: mongoose.Types.ObjectId;
    productName: string;
    productImage: string | null;
    productSlug: string | null;
    sizeLabel: string | null;
    sizeId: mongoose.Types.ObjectId | null;
    unitPrice: number;
    originalPrice: number | null;
    quantity: number;
    totalPrice: number;
}

export interface IStatusHistory {
    _id: mongoose.Types.ObjectId;
    status: string;
    note: string | null;
    changedBy: mongoose.Types.ObjectId | null;
    createdAt: Date;
}

export interface IOrderActivity {
    _id?: mongoose.Types.ObjectId;
    type: 'assigned' | 'unassigned' | 'note' | 'notification' | 'whatsapp_click';
    by?: string | null;
    note?: string | null;
    at: Date;
}

export interface ICourierDetails {
    provider: 'steadfast' | 'pathao' | 'redx' | 'carrybee' | null;
    environment?: 'live' | 'sandbox' | 'mock' | null;
    consignmentId: string | null;
    status: string | null;
    rawStatus?: string | null;
    needsReview?: boolean;
    bookedAt: Date | null;
    lastSyncedAt: Date | null;
    codAmount: number | null;
    collectedAmount?: number | null;
    courierCharge: number | null;
}

export interface IFollowUp {
    scheduledAt: Date | null;
    note?: string | null;
    status: 'pending' | 'completed' | 'cancelled';
    kind?: 'callback' | 'reorder';
    reorderProducts?: string[];
    completedAt?: Date | null;
    completedBy?: string | null;
    resolution?: string | null;
}

export interface IAssignedTo {
    userId: mongoose.Types.ObjectId | null;
    name: string | null;
}

export interface IOrder extends Document {
    _id: mongoose.Types.ObjectId;
    orderNumber: string;
    userId: string | null;
    status: string;
    paymentStatus: string;
    paymentMethod: string | null;
    subtotal: number;
    discountAmount: number;
    shippingCost: number;
    tax: number;
    total: number;
    couponId: mongoose.Types.ObjectId | null;
    couponCode: string | null;
    currency: string;
    checkoutMode?: 'cart' | 'selected' | 'buy_now';
    // Shipping address snapshot
    shippingName: string | null;
    shippingPhone: string | null;
    shippingAddressLine1: string | null;
    shippingAddressLine2: string | null;
    shippingCity: string | null;
    shippingState: string | null;
    shippingPostalCode: string | null;
    shippingCountry: string;
    // Billing address snapshot
    billingName: string | null;
    billingPhone: string | null;
    billingAddressLine1: string | null;
    billingAddressLine2: string | null;
    billingCity: string | null;
    billingState: string | null;
    billingPostalCode: string | null;
    billingCountry: string;

    notes: string | null;
    internalNote?: string | null;
    source: string;
    assignedTo?: IAssignedTo | null;
    handledCount?: number;
    fraudScore?: number | null;
    fraudMeta?: Record<string, unknown> | null;
    courier?: ICourierDetails | null;
    dispatchPoint?: string | null;
    returnCharge?: number | null;
    scheduledFor?: Date | null;
    followUp?: IFollowUp | null;

    trackingNumber: string | null;
    trackingUrl: string | null;
    estimatedDelivery: Date | null;
    deliveredAt: Date | null;
    cancelledAt: Date | null;
    cancellationReason: string | null;
    transactionId: string | null;
    sslSessionKey: string | null;
    sslValId: string | null;
    gatewayUrl?: string | null;
    idempotencyKey?: string | null;
    stockDeducted?: boolean;
    stockRestored?: boolean;
    isDeleted?: boolean;
    deletedAt?: Date | null;

    orderItems: IOrderItem[];
    statusHistory: IStatusHistory[];
    activity?: IOrderActivity[];

    createdAt: Date;
    updatedAt: Date;
}

const OrderSchema = new Schema<IOrder>(
    {
        orderNumber: { type: String, required: true, unique: true },
        userId: { type: String, required: false, default: null },
        status: {
            type: String,
            enum: [
                'pending',
                'confirmed',
                'processing',
                'shipped',
                'in_transit',
                'delivered',
                'cancelled',
                'refunded',
                'return_requested',
                'returned',
                'failed',
                // Additive statuses for Phase 1
                'incomplete',
                'on_hold',
                'scheduled',
                'courier_hold',
                'partial_delivered',
                'partial_return',
                'paid_return',
                'returning',
                'return_received',
                'return_missing',
            ],
            default: 'pending',
        },
        paymentStatus: {
            type: String,
            enum: ['pending', 'authorized', 'captured', 'failed', 'cancelled', 'refunded', 'partially_refunded'],
            default: 'pending',
        },
        paymentMethod: {
            type: String,
            enum: ['credit_card', 'debit_card', 'upi', 'net_banking', 'wallet', 'cod', 'emi', null],
            default: null,
        },
        subtotal: { type: Number, required: true, default: 0, min: 0 },
        discountAmount: { type: Number, default: 0, min: 0 },
        shippingCost: { type: Number, default: 0, min: 0 },
        tax: { type: Number, default: 0, min: 0 },
        total: { type: Number, required: true, default: 0, min: 0 },
        couponId: { type: Schema.Types.ObjectId, ref: 'Coupon', default: null },
        couponCode: { type: String, default: null },
        currency: { type: String, default: 'BDT' },
        checkoutMode: {
            type: String,
            enum: ['cart', 'selected', 'buy_now'],
            default: 'cart',
        },

        shippingName: { type: String, default: null },
        shippingPhone: { type: String, default: null },
        shippingAddressLine1: { type: String, default: null },
        shippingAddressLine2: { type: String, default: null },
        shippingCity: { type: String, default: null },
        shippingState: { type: String, default: null },
        shippingPostalCode: { type: String, default: null },
        shippingCountry: { type: String, default: 'Bangladesh' },

        billingName: { type: String, default: null },
        billingPhone: { type: String, default: null },
        billingAddressLine1: { type: String, default: null },
        billingAddressLine2: { type: String, default: null },
        billingCity: { type: String, default: null },
        billingState: { type: String, default: null },
        billingPostalCode: { type: String, default: null },
        billingCountry: { type: String, default: 'Bangladesh' },

        notes: { type: String, default: null },
        internalNote: { type: String, default: null },
        source: { type: String, default: 'direct' },
        assignedTo: {
            userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
            name: { type: String, default: null },
        },
        handledCount: { type: Number, default: 0 },
        fraudScore: { type: Number, default: null, min: 0, max: 100 },
        fraudMeta: { type: Schema.Types.Mixed, default: null },
        courier: {
            provider: {
                type: String,
                enum: ['steadfast', 'pathao', 'redx', 'carrybee', null],
                default: null,
            },
            environment: {
                type: String,
                enum: ['live', 'sandbox', 'mock', null],
                default: null,
            },
            consignmentId: { type: String, default: null, index: true },
            status: { type: String, default: null },
            rawStatus: { type: String, default: null },
            needsReview: { type: Boolean, default: false },
            bookedAt: { type: Date, default: null },
            lastSyncedAt: { type: Date, default: null },
            codAmount: { type: Number, default: null },
            collectedAmount: { type: Number, default: null },
            courierCharge: { type: Number, default: null },
        },
        dispatchPoint: { type: String, default: null },
        returnCharge: { type: Number, default: null, min: 0 },
        scheduledFor: { type: Date, default: null },
        followUp: {
            scheduledAt: { type: Date, default: null },
            note: { type: String, default: null },
            status: {
                type: String,
                enum: ['pending', 'completed', 'cancelled'],
                default: 'pending',
            },
            kind: {
                type: String,
                enum: ['callback', 'reorder'],
                default: 'callback',
            },
            reorderProducts: { type: [String], default: [] },
            completedAt: { type: Date, default: null },
            completedBy: { type: String, default: null },
            resolution: { type: String, default: null },
        },

        trackingNumber: { type: String, default: null },
        trackingUrl: { type: String, default: null },
        estimatedDelivery: { type: Date, default: null },
        deliveredAt: { type: Date, default: null },
        cancelledAt: { type: Date, default: null },
        cancellationReason: { type: String, default: null },
        transactionId: { type: String, default: null },
        sslSessionKey: { type: String, default: null },
        sslValId: { type: String, default: null },
        gatewayUrl: { type: String, default: null },
        idempotencyKey: { type: String, default: null, sparse: true, index: true },
        stockDeducted: { type: Boolean, default: false },
        stockRestored: { type: Boolean, default: false },
        isDeleted: { type: Boolean, default: false, index: true },
        deletedAt: { type: Date, default: null },

        orderItems: [OrderItemSchema],
        statusHistory: [StatusHistorySchema],
        activity: [
            {
                type: {
                    type: String,
                    enum: ['assigned', 'unassigned', 'note', 'notification', 'whatsapp_click'],
                    required: true,
                },
                by: { type: String, default: null },
                note: { type: String, default: null },
                at: { type: Date, default: Date.now },
            },
        ],
    },
    { timestamps: true }
);

// Compound & Query Optimization Indexes
OrderSchema.index({ status: 1, createdAt: -1 });
OrderSchema.index({ isDeleted: 1, status: 1, createdAt: -1 });
OrderSchema.index({ shippingPhone: 1 });
OrderSchema.index({ 'customer.phone': 1 });
OrderSchema.index({ source: 1 });
OrderSchema.index({ 'courier.provider': 1, 'courier.status': 1 });
OrderSchema.index({ 'assignedTo.userId': 1 });
OrderSchema.index({ 'assignedTo.userId': 1, status: 1 });
OrderSchema.index({ 'followUp.status': 1, 'followUp.scheduledAt': 1 });
OrderSchema.index({ 'followUp.scheduledAt': 1 });
OrderSchema.index({ userId: 1 });
OrderSchema.index({ userId: 1, createdAt: -1 });
OrderSchema.index({ createdAt: -1 });
OrderSchema.index({ transactionId: 1 });

const Order: Model<IOrder> = mongoose.models.Order || mongoose.model<IOrder>('Order', OrderSchema);
export default Order;
