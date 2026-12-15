"use server";

import crypto from 'crypto';
import mongoose from 'mongoose';
import { revalidatePath } from 'next/cache';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import Product from '@/lib/models/Product';
import Category from '@/lib/models/Category';
import StockMovement from '@/lib/models/StockMovement';
import User from '@/lib/models/User';
import CartItem from '@/lib/models/CartItem';
import RewardTransaction from '@/lib/models/RewardTransaction';
import CourierEvent from '@/lib/models/CourierEvent';
import CustomerRisk from '@/lib/models/CustomerRisk';
import NotificationTemplate from '@/lib/models/NotificationTemplate';
import NotificationLog from '@/lib/models/NotificationLog';
import OmsAgent from '@/lib/models/OmsAgent';
import BlockedEntity from '@/lib/models/BlockedEntity';
import ProductCost from '@/lib/models/ProductCost';
import CostDefaults from '@/lib/models/CostDefaults';
import SiteSetting from '@/lib/models/SiteSetting';
import {
    calculateCosting,
    perUnit,
    CalculatorInputs,
    DispatchPointInput,
    PerUnitCalculationResult,
    ProductCostRow,
} from '@/lib/costing/calc';
import { planCostDefaultsMigration } from '@/lib/costing/migrate';
import { getMultiCourierHistory, MultiCourierReport } from '@/lib/fraud/multiCourier';
import {
    getOrderGuardConfig,
    updateOrderGuardConfig,
    OrderGuardConfig,
} from '@/lib/fraud/orderGuard';
import { notifyStorefront } from '@/lib/sync';
import { sanitizeNoSql } from '@/lib/sanitize';
import { verifyAdminSession } from '@/lib/serverAuth';
import { getCourierAdapter } from '@/lib/couriers';
import { getAllCouriersAvailability, getPathaoConfig, getProviderStatus, ProviderAvailability } from '@/lib/couriers/config';
import { pathaoAdapter } from '@/lib/couriers/pathao';
import { CourierProvider, BookParcelPayload } from '@/lib/couriers/types';
import { buildPathaoTrackingUrl, extractParcelScanCandidates } from '@/lib/couriers/scanCodeParser';
import type { ProcessingScanOrderItem } from '@/lib/couriers/scanQueue';
import { evaluateOrderRisk } from '@/lib/fraud/service';
import { normalizeBdPhone } from '@/lib/fraud/phone';
import { VALID_ORDER_TRANSITIONS } from '@/lib/constants/orderTransitions';
import {
    updateOrderStatusInternal,
    undoOrderStatusInternal,
    syncCourierStatusInternal,
    autoAssignOrdersInternal,
} from '@/lib/db/omsInternal';
import type { StatusUndoDescriptor } from '@/lib/constants/statusUndo';

// Prevent tree-shaking from removing these models so they register in Mongoose populate
const _mongooseModelRegistryGuard = [
    Order,
    Product,
    User,
    CartItem,
    RewardTransaction,
    CourierEvent,
    CustomerRisk,
    NotificationTemplate,
    NotificationLog,
    OmsAgent,
    BlockedEntity,
    ProductCost,
    CostDefaults,
];

// ============================================================================
// AUTH GUARD HELPER FOR SERVER ACTIONS
// ============================================================================

async function verifyAdminAuth(): Promise<{ userId: string | null; name: string }> {
    const admin = await verifyAdminSession();
    return { userId: admin.userId, name: admin.name };
}

// ============================================================================
// TYPES
// ============================================================================

export interface AdminOrderItem {
    id: string;
    product_id: string;
    product_name: string;
    product_image: string | null;
    product_slug: string | null;
    size_label: string | null;
    sku?: string | null;
    unit_price: number;
    original_price: number | null;
    quantity: number;
    total_price: number;
}

export interface AdminStatusHistory {
    id: string;
    status: string;
    note: string | null;
    changed_by: string | null;
    created_at: string;
}

export interface AdminOrderActivity {
    type: string;
    by: string | null;
    note: string | null;
    at: string;
}

export interface AdminOrderListItem {
    id: string;
    order_number: string;
    status: string;
    payment_status: string;
    payment_method: string | null;
    subtotal: number;
    discount_amount: number;
    shipping_cost: number;
    tax: number;
    total: number;
    coupon_code: string | null;
    currency: string;
    shipping_name: string | null;
    shipping_phone: string | null;
    shipping_city: string | null;
    shipping_address_line_1: string | null;
    internal_note: string | null;
    source: string;
    assigned_to: { userId: string | null; name: string | null } | null;
    handled_count: number;
    fraud_score: number | null;
    fraud_meta: Record<string, unknown> | null;
    courier: {
        provider: 'steadfast' | 'pathao' | 'redx' | 'carrybee' | null;
        consignmentId: string | null;
        status: string | null;
        rawStatus: string | null;
        environment: 'live' | 'sandbox' | 'mock' | null;
        needsReview: boolean;
        bookedAt: string | null;
        lastSyncedAt: string | null;
        codAmount: number | null;
        courierCharge: number | null;
        collectedAmount: number | null;
    } | null;
    scheduled_for: string | null;
    follow_up?: {
        scheduled_at: string | null;
        note: string | null;
        status: 'pending' | 'completed' | 'cancelled';
        completed_at?: string | null;
        completed_by?: string | null;
        resolution?: string | null;
        is_overdue: boolean;
        overdue_minutes: number;
    } | null;
    tracking_number: string | null;
    tracking_url: string | null;
    cancelled_at: string | null;
    cancellation_reason: string | null;
    items_count: number;
    order_items: AdminOrderItem[];
    status_history: AdminStatusHistory[];
    activity: AdminOrderActivity[];
    created_at: string;
}

export interface AdminOrderDetail extends AdminOrderListItem {
    shipping_address_line_2: string | null;
    shipping_state: string | null;
    shipping_postal_code: string | null;
    shipping_country: string;
    billing_name: string | null;
    billing_phone: string | null;
    billing_address_line_1: string | null;
    billing_address_line_2: string | null;
    billing_city: string | null;
    billing_state: string | null;
    billing_postal_code: string | null;
    billing_country: string;
    notes: string | null;
    estimated_delivery: string | null;
    delivered_at: string | null;
    cancelled_at: string | null;
    cancellation_reason: string | null;
    transaction_id: string | null;
}

export type AdminOrder = AdminOrderListItem;

export interface AdminOrderStats {
    totalRevenue: number;
    totalOrders: number;
    pendingOrders: number;
    deliveredOrders: number;
}

export interface GetOrdersListParams {
    status?: string;
    search?: string;
    productId?: string;
    source?: string;
    courierStatus?: string;
    assignedTo?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    limit?: number;
    sort?: 'date_desc' | 'date_asc' | 'total_desc' | 'total_asc' | 'follow_up';
    followUpFilter?: 'all' | 'queue' | 'overdue' | 'today' | 'upcoming' | 'unassigned_on_hold';
}

export interface GetOrdersListResult {
    rows: AdminOrderListItem[];
    total: number;
    page: number;
    pages: number;
}

// Internal Mongoose raw document interfaces
interface RawOrderItem {
    _id: mongoose.Types.ObjectId;
    productId: mongoose.Types.ObjectId;
    productName: string;
    productImage?: string | null;
    productSlug?: string | null;
    sizeLabel?: string | null;
    sizeId?: mongoose.Types.ObjectId | null;
    skuSuffix?: string | null;
    unitPrice: number;
    originalPrice?: number | null;
    quantity: number;
    totalPrice: number;
}

interface RawStatusHistory {
    _id: mongoose.Types.ObjectId;
    status: string;
    note?: string | null;
    changedBy?: mongoose.Types.ObjectId | null;
    createdAt?: Date;
}

interface RawOrderDoc {
    _id: mongoose.Types.ObjectId;
    orderNumber: string;
    userId?: string | null;
    status: string;
    paymentStatus: string;
    paymentMethod?: string | null;
    subtotal?: number;
    discountAmount?: number;
    shippingCost?: number;
    tax?: number;
    total?: number;
    couponCode?: string | null;
    currency?: string;
    shippingName?: string | null;
    shippingPhone?: string | null;
    shippingCity?: string | null;
    shippingAddressLine1?: string | null;
    shippingAddressLine2?: string | null;
    shippingState?: string | null;
    shippingPostalCode?: string | null;
    shippingCountry?: string;
    billingName?: string | null;
    billingPhone?: string | null;
    billingAddressLine1?: string | null;
    billingAddressLine2?: string | null;
    billingCity?: string | null;
    billingState?: string | null;
    billingPostalCode?: string | null;
    billingCountry?: string;
    notes?: string | null;
    internalNote?: string | null;
    source?: string;
    assignedTo?: { userId?: mongoose.Types.ObjectId | null; name?: string | null } | null;
    handledCount?: number;
    fraudScore?: number | null;
    fraudMeta?: Record<string, unknown> | null;
    courier?: {
        provider?: 'steadfast' | 'pathao' | 'redx' | 'carrybee' | null;
        consignmentId?: string | null;
        status?: string | null;
        rawStatus?: string | null;
        environment?: 'live' | 'sandbox' | 'mock' | null;
        needsReview?: boolean;
        bookedAt?: Date | null;
        lastSyncedAt?: Date | null;
        codAmount?: number | null;
        collectedAmount?: number | null;
        courierCharge?: number | null;
    } | null;
    scheduledFor?: Date | null;
    followUp?: {
        scheduledAt?: Date | null;
        note?: string | null;
        status?: 'pending' | 'completed' | 'cancelled';
        completedAt?: Date | null;
        completedBy?: string | null;
        resolution?: string | null;
    } | null;
    trackingNumber?: string | null;
    trackingUrl?: string | null;
    estimatedDelivery?: Date | null;
    deliveredAt?: Date | null;
    cancelledAt?: Date | null;
    cancellationReason?: string | null;
    transactionId?: string | null;
    stockDeducted?: boolean;
    stockRestored?: boolean;
    orderItems?: RawOrderItem[];
    statusHistory?: RawStatusHistory[];
    activity?: { type: string; by?: string | null; note?: string | null; at: Date }[];
    createdAt?: Date;
    updatedAt?: Date;
}

import { filterProductCostRows, sortProductCostRows } from '@/lib/costing/calc';

// ============================================================================
// STATE MACHINE ALLOWED TRANSITIONS (Reference import)
// ============================================================================

// ============================================================================
// ORDERS CRUD, SEARCH & PAGINATION
// ============================================================================

function escapeRegex(text: string): string {
    return text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
}

function mapRawOrderToListItem(o: RawOrderDoc): AdminOrderListItem {
    return {
        id: String(o._id),
        order_number: o.orderNumber,
        status: o.status,
        payment_status: o.paymentStatus,
        payment_method: o.paymentMethod || null,
        subtotal: o.subtotal || 0,
        discount_amount: o.discountAmount || 0,
        shipping_cost: o.shippingCost || 0,
        tax: o.tax || 0,
        total: o.total || 0,
        coupon_code: o.couponCode || null,
        currency: o.currency || 'BDT',
        shipping_name: o.shippingName || null,
        shipping_phone: o.shippingPhone || null,
        shipping_city: o.shippingCity || null,
        shipping_address_line_1: o.shippingAddressLine1 || null,
        internal_note: o.internalNote || null,
        source: o.source || 'direct',
        assigned_to: o.assignedTo?.name
            ? { userId: o.assignedTo.userId ? String(o.assignedTo.userId) : null, name: o.assignedTo.name }
            : null,
        handled_count: Number(o.handledCount) || 0,
        fraud_score: typeof o.fraudScore === 'number' ? o.fraudScore : null,
        fraud_meta: o.fraudMeta ? JSON.parse(JSON.stringify(o.fraudMeta)) : null,
        courier: o.courier?.provider
            ? {
                provider: o.courier.provider,
                consignmentId: o.courier.consignmentId || null,
                status: o.courier.status || null,
                rawStatus: o.courier.rawStatus || null,
                environment: (o.courier.environment as 'live' | 'sandbox' | 'mock' | null) || null,
                needsReview: Boolean(o.courier.needsReview),
                bookedAt: o.courier.bookedAt ? new Date(o.courier.bookedAt).toISOString() : null,
                lastSyncedAt: o.courier.lastSyncedAt ? new Date(o.courier.lastSyncedAt).toISOString() : null,
                codAmount: o.courier.codAmount || null,
                courierCharge: o.courier.courierCharge || null,
                collectedAmount: typeof o.courier.collectedAmount === 'number' ? o.courier.collectedAmount : null,
            }
            : null,
        scheduled_for: o.scheduledFor ? new Date(o.scheduledFor).toISOString() : null,
        follow_up: (() => {
            const effectiveSchedAt = o.followUp?.scheduledAt || o.scheduledFor || null;
            if (!effectiveSchedAt && !o.followUp?.status) return null;
            const schedDate = effectiveSchedAt ? new Date(effectiveSchedAt) : null;
            const st = (o.followUp?.status || 'pending') as 'pending' | 'completed' | 'cancelled';
            const isPending = st === 'pending';
            const nowMs = Date.now();
            const schedMs = schedDate && !isNaN(schedDate.getTime()) ? schedDate.getTime() : null;
            const isOverdue = Boolean(isPending && schedMs && schedMs < nowMs);
            const overdueMinutes = (isOverdue && schedMs) ? Math.max(0, Math.floor((nowMs - schedMs) / 60000)) : 0;

            return {
                scheduled_at: schedDate && !isNaN(schedDate.getTime()) ? schedDate.toISOString() : null,
                note: o.followUp?.note || null,
                status: st,
                completed_at: o.followUp?.completedAt ? new Date(o.followUp.completedAt).toISOString() : null,
                completed_by: o.followUp?.completedBy || null,
                resolution: o.followUp?.resolution || null,
                is_overdue: isOverdue,
                overdue_minutes: overdueMinutes,
            };
        })(),
        tracking_number: o.trackingNumber || null,
        tracking_url: o.trackingUrl || null,
        cancelled_at: o.cancelledAt ? new Date(o.cancelledAt).toISOString() : null,
        cancellation_reason: o.cancellationReason || null,
        items_count: (o.orderItems || []).reduce((acc: number, item: RawOrderItem) => acc + (item.quantity || 1), 0),
        order_items: (o.orderItems || []).map((item: RawOrderItem) => ({
            id: String(item._id),
            product_id: String(item.productId),
            product_name: item.productName,
            product_image: item.productImage || null,
            product_slug: item.productSlug || null,
            size_label: item.sizeLabel || null,
            sku: item.skuSuffix || null,
            unit_price: item.unitPrice,
            original_price: item.originalPrice || null,
            quantity: item.quantity,
            total_price: item.totalPrice,
        })),
        status_history: (o.statusHistory || []).map((h: RawStatusHistory) => ({
            id: String(h._id),
            status: h.status,
            note: h.note || null,
            changed_by: h.changedBy ? String(h.changedBy) : null,
            created_at: h.createdAt ? new Date(h.createdAt).toISOString() : new Date().toISOString(),
        })).sort((a: AdminStatusHistory, b: AdminStatusHistory) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
        activity: (o.activity || []).map(a => ({
            type: a.type,
            by: a.by || null,
            note: a.note || null,
            at: a.at ? new Date(a.at).toISOString() : new Date().toISOString(),
        })).sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()),
        created_at: o.createdAt ? new Date(o.createdAt).toISOString() : new Date().toISOString(),
    };
}

export async function getOrdersList(rawParams: GetOrdersListParams = {}): Promise<GetOrdersListResult> {
    await verifyAdminAuth();
    await connectToDatabase();
    const params = sanitizeNoSql(rawParams);

    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(10, Number(params.limit) || 25));
    const skip = (page - 1) * limit;

    const query: Record<string, unknown> = {
        isDeleted: { $ne: true },
    };
    const andGroups: Record<string, unknown>[] = [];

    if (params.status && params.status !== 'all') {
        if (params.status === 'paid_return') {
            andGroups.push({
                $or: [
                    { status: 'paid_return' },
                    { 'courier.status': 'paid_return' },
                    { 'courier.rawStatus': { $regex: /paid[\s_-]*return/i } },
                ],
            });
        } else {
            query.status = params.status;
        }
    }

    if (params.search && params.search.trim()) {
        const term = params.search.trim();
        const escaped = escapeRegex(term);
        const digits = term.replace(/\D/g, '');

        const orConditions: Record<string, unknown>[] = [
            { orderNumber: { $regex: escaped, $options: 'i' } },
            { shippingName: { $regex: escaped, $options: 'i' } },
            { billingName: { $regex: escaped, $options: 'i' } },
            { 'customer.name': { $regex: escaped, $options: 'i' } },
        ];

        if (digits.length >= 3) {
            orConditions.push(
                { shippingPhone: { $regex: digits, $options: 'i' } },
                { billingPhone: { $regex: digits, $options: 'i' } },
                { 'customer.phone': { $regex: digits, $options: 'i' } }
            );
        } else {
            orConditions.push({ shippingPhone: { $regex: escaped, $options: 'i' } });
        }

        andGroups.push({ $or: orConditions });
    }

    if (params.productId && params.productId !== 'all') {
        if (mongoose.Types.ObjectId.isValid(params.productId)) {
            query['orderItems.productId'] = new mongoose.Types.ObjectId(params.productId);
        }
    }

    if (params.source && params.source !== 'all') {
        query.source = { $regex: `^${escapeRegex(params.source)}$`, $options: 'i' };
    }

    if (params.courierStatus && params.courierStatus !== 'all') {
        query['courier.status'] = { $regex: `^${escapeRegex(params.courierStatus)}$`, $options: 'i' };
    }

    if (params.assignedTo && params.assignedTo !== 'all') {
        if (params.assignedTo === 'unassigned') {
            query['assignedTo.userId'] = null;
        } else if (params.assignedTo === 'me') {
            const admin = await verifyAdminAuth();
            if (admin.userId && mongoose.Types.ObjectId.isValid(admin.userId)) {
                query['assignedTo.userId'] = new mongoose.Types.ObjectId(admin.userId);
            }
        } else if (mongoose.Types.ObjectId.isValid(params.assignedTo)) {
            query['assignedTo.userId'] = new mongoose.Types.ObjectId(params.assignedTo);
        }
    }

    if (params.dateFrom || params.dateTo) {
        const dateCondition: Record<string, Date> = {};
        if (params.dateFrom) {
            const df = new Date(params.dateFrom);
            if (!isNaN(df.getTime())) dateCondition.$gte = df;
        }
        if (params.dateTo) {
            const dt = new Date(params.dateTo);
            if (!isNaN(dt.getTime())) dateCondition.$lte = dt;
        }
        if (Object.keys(dateCondition).length > 0) {
            query.createdAt = dateCondition;
        }
    }

    if (params.followUpFilter && params.followUpFilter !== 'all') {
        const now = new Date();
        if (params.followUpFilter === 'overdue') {
            andGroups.push({
                $or: [
                    { 'followUp.status': 'pending', 'followUp.scheduledAt': { $ne: null, $lt: now } },
                    { status: { $in: ['on_hold', 'scheduled'] }, scheduledFor: { $ne: null, $lt: now } },
                ],
            });
        } else if (params.followUpFilter === 'today') {
            const startOfToday = new Date();
            startOfToday.setHours(0, 0, 0, 0);
            const endOfToday = new Date();
            endOfToday.setHours(23, 59, 59, 999);
            andGroups.push({
                $or: [
                    { 'followUp.status': 'pending', 'followUp.scheduledAt': { $gte: startOfToday, $lte: endOfToday } },
                    { status: { $in: ['on_hold', 'scheduled'] }, scheduledFor: { $gte: startOfToday, $lte: endOfToday } },
                ],
            });
        } else if (params.followUpFilter === 'upcoming') {
            andGroups.push({
                $or: [
                    { 'followUp.status': 'pending', 'followUp.scheduledAt': { $gte: now } },
                    { status: { $in: ['on_hold', 'scheduled'] }, scheduledFor: { $gte: now } },
                ],
            });
        } else if (params.followUpFilter === 'queue') {
            andGroups.push({
                $or: [
                    { 'followUp.status': 'pending', 'followUp.scheduledAt': { $ne: null } },
                    { status: { $in: ['on_hold', 'scheduled'] } },
                ],
            });
        } else if (params.followUpFilter === 'unassigned_on_hold') {
            query.status = 'on_hold';
            query['followUp.scheduledAt'] = null;
            query.scheduledFor = null;
        }
    }

    if (andGroups.length > 0) {
        query.$and = andGroups;
    }

    let sortObj: Record<string, 1 | -1> = { createdAt: -1 };
    if (params.sort === 'date_asc') sortObj = { createdAt: 1 };
    else if (params.sort === 'total_desc') sortObj = { total: -1 };
    else if (params.sort === 'total_asc') sortObj = { total: 1 };

    let orders: RawOrderDoc[];
    let total: number;

    if (params.sort === 'follow_up') {
        const now = new Date();
        const pipeline: mongoose.PipelineStage[] = [
            { $match: query },
            {
                $addFields: {
                    effSchedAt: { $ifNull: ['$followUp.scheduledAt', '$scheduledFor'] },
                    isPendingCallback: {
                        $cond: [
                            {
                                $or: [
                                    { $eq: ['$followUp.status', 'pending'] },
                                    { $in: ['$status', ['on_hold', 'scheduled']] }
                                ]
                            },
                            1,
                            0
                        ]
                    }
                }
            },
            {
                $addFields: {
                    sortPriority: {
                        $cond: [
                            {
                                $and: [
                                    { $eq: ['$isPendingCallback', 1] },
                                    { $ne: ['$effSchedAt', null] },
                                    { $lt: ['$effSchedAt', now] }
                                ]
                            },
                            1, // 1 = Overdue to the very top!
                            {
                                $cond: [
                                    {
                                        $and: [
                                            { $eq: ['$isPendingCallback', 1] },
                                            { $ne: ['$effSchedAt', null] },
                                            { $gte: ['$effSchedAt', now] }
                                        ]
                                    },
                                    2, // 2 = Upcoming / Due today
                                    3  // 3 = Other
                                ]
                            }
                        ]
                    }
                }
            },
            {
                $sort: {
                    sortPriority: 1,
                    effSchedAt: 1,
                    createdAt: -1
                }
            },
            { $skip: skip },
            { $limit: limit },
        ];

        const [aggOrders, totalCount] = await Promise.all([
            Order.aggregate(pipeline).exec(),
            Order.countDocuments(query),
        ]);
        orders = aggOrders as RawOrderDoc[];
        total = totalCount;
    } else {
        const [foundOrders, totalCount] = await Promise.all([
            Order.find(query)
                .sort(sortObj)
                .skip(skip)
                .limit(limit)
                .select({
                    orderNumber: 1,
                    status: 1,
                    paymentStatus: 1,
                    paymentMethod: 1,
                    subtotal: 1,
                    discountAmount: 1,
                    shippingCost: 1,
                    tax: 1,
                    total: 1,
                    couponCode: 1,
                    currency: 1,
                    shippingName: 1,
                    shippingPhone: 1,
                    shippingCity: 1,
                    shippingAddressLine1: 1,
                    internalNote: 1,
                    source: 1,
                    assignedTo: 1,
                    handledCount: 1,
                    fraudScore: 1,
                    fraudMeta: 1,
                    courier: 1,
                    scheduledFor: 1,
                    followUp: 1,
                    cancelledAt: 1,
                    cancellationReason: 1,
                    trackingNumber: 1,
                    trackingUrl: 1,
                    orderItems: 1,
                    statusHistory: 1,
                    activity: 1,
                    createdAt: 1,
                })
                .lean(),
            Order.countDocuments(query),
        ]);
        orders = foundOrders as unknown as RawOrderDoc[];
        total = totalCount;
    }

    const rows: AdminOrderListItem[] = (orders as unknown as RawOrderDoc[]).map(mapRawOrderToListItem);

    return {
        rows,
        total,
        page,
        pages: Math.ceil(total / limit) || 1,
    };
}

export async function getAdminOrders(): Promise<AdminOrderListItem[]> {
    await verifyAdminAuth();
    const res = await getOrdersList({ limit: 100 });
    return res.rows;
}

export async function getOrderStatusCounts(
    rawFiltersWithoutStatus: Omit<GetOrdersListParams, 'status' | 'page' | 'limit' | 'sort'> = {}
): Promise<Record<string, number>> {
    await verifyAdminAuth();
    await connectToDatabase();
    const params = sanitizeNoSql(rawFiltersWithoutStatus);

    const query: Record<string, unknown> = {
        isDeleted: { $ne: true },
    };
    const andGroups: Record<string, unknown>[] = [];

    if (params.search && params.search.trim()) {
        const term = params.search.trim();
        const escaped = escapeRegex(term);
        const digits = term.replace(/\D/g, '');

        const orConditions: Record<string, unknown>[] = [
            { orderNumber: { $regex: escaped, $options: 'i' } },
            { shippingName: { $regex: escaped, $options: 'i' } },
            { billingName: { $regex: escaped, $options: 'i' } },
            { 'customer.name': { $regex: escaped, $options: 'i' } },
        ];

        if (digits.length >= 3) {
            orConditions.push(
                { shippingPhone: { $regex: digits, $options: 'i' } },
                { billingPhone: { $regex: digits, $options: 'i' } },
                { 'customer.phone': { $regex: digits, $options: 'i' } }
            );
        } else {
            orConditions.push({ shippingPhone: { $regex: escaped, $options: 'i' } });
        }

        andGroups.push({ $or: orConditions });
    }

    if (params.productId && params.productId !== 'all') {
        if (mongoose.Types.ObjectId.isValid(params.productId)) {
            query['orderItems.productId'] = new mongoose.Types.ObjectId(params.productId);
        }
    }

    if (params.source && params.source !== 'all') {
        query.source = { $regex: `^${escapeRegex(params.source)}$`, $options: 'i' };
    }

    if (params.courierStatus && params.courierStatus !== 'all') {
        query['courier.status'] = { $regex: `^${escapeRegex(params.courierStatus)}$`, $options: 'i' };
    }

    if (params.assignedTo && params.assignedTo !== 'all') {
        if (params.assignedTo === 'unassigned') {
            query['assignedTo.userId'] = null;
        } else if (params.assignedTo === 'me') {
            const admin = await verifyAdminAuth();
            if (admin.userId && mongoose.Types.ObjectId.isValid(admin.userId)) {
                query['assignedTo.userId'] = new mongoose.Types.ObjectId(admin.userId);
            }
        } else if (mongoose.Types.ObjectId.isValid(params.assignedTo)) {
            query['assignedTo.userId'] = new mongoose.Types.ObjectId(params.assignedTo);
        }
    }

    if (params.dateFrom || params.dateTo) {
        const dateCondition: Record<string, Date> = {};
        if (params.dateFrom) {
            const df = new Date(params.dateFrom);
            if (!isNaN(df.getTime())) dateCondition.$gte = df;
        }
        if (params.dateTo) {
            const dt = new Date(params.dateTo);
            if (!isNaN(dt.getTime())) dateCondition.$lte = dt;
        }
        if (Object.keys(dateCondition).length > 0) {
            query.createdAt = dateCondition;
        }
    }

    if (params.followUpFilter && params.followUpFilter !== 'all') {
        const now = new Date();
        if (params.followUpFilter === 'overdue') {
            andGroups.push({
                $or: [
                    { 'followUp.status': 'pending', 'followUp.scheduledAt': { $ne: null, $lt: now } },
                    { status: { $in: ['on_hold', 'scheduled'] }, scheduledFor: { $ne: null, $lt: now } },
                ],
            });
        } else if (params.followUpFilter === 'today') {
            const startOfToday = new Date();
            startOfToday.setHours(0, 0, 0, 0);
            const endOfToday = new Date();
            endOfToday.setHours(23, 59, 59, 999);
            andGroups.push({
                $or: [
                    { 'followUp.status': 'pending', 'followUp.scheduledAt': { $gte: startOfToday, $lte: endOfToday } },
                    { status: { $in: ['on_hold', 'scheduled'] }, scheduledFor: { $gte: startOfToday, $lte: endOfToday } },
                ],
            });
        } else if (params.followUpFilter === 'upcoming') {
            andGroups.push({
                $or: [
                    { 'followUp.status': 'pending', 'followUp.scheduledAt': { $gte: now } },
                    { status: { $in: ['on_hold', 'scheduled'] }, scheduledFor: { $gte: now } },
                ],
            });
        } else if (params.followUpFilter === 'queue') {
            andGroups.push({
                $or: [
                    { 'followUp.status': 'pending', 'followUp.scheduledAt': { $ne: null } },
                    { status: { $in: ['on_hold', 'scheduled'] } },
                ],
            });
        } else if (params.followUpFilter === 'unassigned_on_hold') {
            query.status = 'on_hold';
            query['followUp.scheduledAt'] = null;
            query.scheduledFor = null;
        }
    }

    if (andGroups.length > 0) {
        query.$and = andGroups;
    }

    const counts: Record<string, number> = {
        all: 0,
        pending: 0,
        incomplete: 0,
        on_hold: 0,
        scheduled: 0,
        confirmed: 0,
        cancelled: 0,
        processing: 0,
        shipped: 0,
        courier_hold: 0,
        delivered: 0,
        partial_delivered: 0,
        partial_return: 0,
        paid_return: 0,
        returning: 0,
        return_received: 0,
        return_missing: 0,
        unassigned: 0,
    };

    const aggResults = await Order.aggregate([
        { $match: query },
        { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);

    let totalAll = 0;
    for (const group of aggResults) {
        const st = String(group._id || '').toLowerCase();
        counts[st] = Number(group.count) || 0;
        totalAll += Number(group.count) || 0;
    }
    counts.all = totalAll;

    try {
        const unassignedQuery = { ...query };
        delete unassignedQuery.status;
        counts.unassigned = await Order.countDocuments({
            ...unassignedQuery,
            'assignedTo.userId': null,
        });
    } catch {
        counts.unassigned = 0;
    }

    try {
        const paidReturnBase: Record<string, unknown> = { ...query };
        delete paidReturnBase.status;
        const paidReturnMatch = {
            $or: [
                { status: 'paid_return' },
                { 'courier.status': 'paid_return' },
                { 'courier.rawStatus': { $regex: /paid[\s_-]*return/i } },
            ],
        };
        if (Array.isArray(paidReturnBase.$and)) {
            paidReturnBase.$and = [...paidReturnBase.$and, paidReturnMatch];
        } else {
            paidReturnBase.$and = [paidReturnMatch];
        }
        counts.paid_return = await Order.countDocuments(paidReturnBase);
    } catch {
        // Retain status-only aggregate count on fallback
    }

    return counts;
}

export async function getAdminOrderById(id: string): Promise<AdminOrderDetail | null> {
    await verifyAdminAuth();
    await connectToDatabase();
    if (!mongoose.Types.ObjectId.isValid(id)) return null;

    const raw = await Order.findOne({ _id: id, isDeleted: { $ne: true } }).lean();
    if (!raw) return null;
    const o = raw as unknown as RawOrderDoc;

    const base = mapRawOrderToListItem(o);

    return {
        ...base,
        shipping_address_line_2: o.shippingAddressLine2 || null,
        shipping_state: o.shippingState || null,
        shipping_postal_code: o.shippingPostalCode || null,
        shipping_country: o.shippingCountry || 'Bangladesh',
        billing_name: o.billingName || null,
        billing_phone: o.billingPhone || null,
        billing_address_line_1: o.billingAddressLine1 || null,
        billing_address_line_2: o.billingAddressLine2 || null,
        billing_city: o.billingCity || null,
        billing_state: o.billingState || null,
        billing_postal_code: o.billingPostalCode || null,
        billing_country: o.billingCountry || 'Bangladesh',
        notes: o.notes || null,
        estimated_delivery: o.estimatedDelivery ? new Date(o.estimatedDelivery).toISOString() : null,
        delivered_at: o.deliveredAt ? new Date(o.deliveredAt).toISOString() : null,
        cancelled_at: o.cancelledAt ? new Date(o.cancelledAt).toISOString() : null,
        cancellation_reason: o.cancellationReason || null,
        transaction_id: o.transactionId || null,
    };
}

// ============================================================================
// STATUS UPDATES, SIDE EFFECTS & STATE MACHINE
// ============================================================================

export async function updateOrderStatus(
    id: string,
    status: string,
    note?: string,
    customChangedBy?: string
): Promise<{ error: string | null; undo?: StatusUndoDescriptor }> {
    const adminInfo = await verifyAdminAuth();
    await connectToDatabase();

    const changedById =
        customChangedBy && mongoose.Types.ObjectId.isValid(customChangedBy)
            ? customChangedBy
            : adminInfo.userId;

    return updateOrderStatusInternal(id, status, note, {
        userId: changedById,
        name: adminInfo.name,
        isSystem: false,
    });
}

export async function undoOrderStatus(
    orderId: string,
    expectedNewStatus: string,
    previousStatus: string,
    historyEntryId?: string
): Promise<{ error: string | null; restoredStatus?: string }> {
    const adminInfo = await verifyAdminAuth();
    await connectToDatabase();

    return undoOrderStatusInternal(
        orderId,
        expectedNewStatus,
        previousStatus,
        {
            userId: adminInfo.userId,
            name: adminInfo.name,
            isSystem: false,
        },
        historyEntryId
    );
}

export async function updateOrderPaymentStatus(id: string, paymentStatus: string): Promise<{ error: string | null }> {
    await verifyAdminAuth();
    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(id)) {
        return { error: 'Invalid order ID' };
    }

    const allowedPaymentStatuses = ['pending', 'authorized', 'captured', 'paid', 'failed', 'cancelled', 'refunded', 'partially_refunded'];
    if (!allowedPaymentStatuses.includes(paymentStatus)) {
        return { error: 'Invalid payment status' };
    }

    try {
        const ord = await Order.findOneAndUpdate(
            { _id: id, isDeleted: { $ne: true } },
            {
                paymentStatus,
                $push: {
                    statusHistory: {
                        status: 'payment_status_update',
                        note: `Payment status updated to ${paymentStatus}`,
                        createdAt: new Date(),
                    },
                },
            },
            { new: true }
        );
        if (!ord) {
            return { error: 'Order not found' };
        }

        if (paymentStatus === 'refunded' && ord.userId) {
            try {
                const earnTx = await RewardTransaction.findOne({ orderId: String(ord._id), type: 'earn' });
                if (earnTx) {
                    const existingRev = await RewardTransaction.findOne({ orderId: String(ord._id), type: 'reverse' });
                    if (!existingRev) {
                        await RewardTransaction.create({
                            userId: String(ord.userId),
                            points: -Math.abs(earnTx.points),
                            type: 'reverse',
                            orderId: String(ord._id),
                            eligibleAmount: earnTx.eligibleAmount,
                            description: `Order #${ord.orderNumber} payment refunded reversal`,
                        });
                    }
                }
            } catch (rErr) {
                console.error('[OMS Rewards] Error reversing points on payment refund:', rErr);
            }
        }

        revalidatePath('/admin/orders');
        revalidatePath(`/admin/orders/${id}`);
        revalidatePath('/admin');
        await notifyStorefront(['orders']);
        return { error: null };
    } catch (err) {
        console.error('Error updating payment status:', err);
        return { error: err instanceof Error ? err.message : 'Failed to update payment status' };
    }
}

export async function updateOrderTracking(
    id: string,
    data: { trackingNumber: string; trackingUrl?: string; estimatedDelivery?: string }
): Promise<{ error: string | null }> {
    await verifyAdminAuth();
    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(id)) {
        return { error: 'Invalid order ID' };
    }

    try {
        const cleanData = sanitizeNoSql(data);
        const updates: Record<string, unknown> = {
            trackingNumber: cleanData.trackingNumber || null,
            trackingUrl: cleanData.trackingUrl || null,
        };

        if (cleanData.estimatedDelivery) {
            const parsedDate = new Date(cleanData.estimatedDelivery);
            if (isNaN(parsedDate.getTime())) {
                return { error: 'Invalid estimated delivery date' };
            }
            updates.estimatedDelivery = parsedDate;
        }

        const updated = await Order.findOneAndUpdate(
            { _id: id, isDeleted: { $ne: true } },
            {
                ...updates,
                $push: {
                    statusHistory: {
                        status: 'tracking_update',
                        note: `Tracking info updated. Number: ${cleanData.trackingNumber}`,
                        createdAt: new Date(),
                    },
                },
            }
        );
        if (!updated) {
            return { error: 'Order not found' };
        }
        revalidatePath('/admin/orders');
        revalidatePath(`/admin/orders/${id}`);
        await notifyStorefront(['orders']);
        return { error: null };
    } catch (err) {
        console.error('Error updating order tracking:', err);
        return { error: err instanceof Error ? err.message : 'Failed to update tracking info' };
    }
}

// ============================================================================
// BULK OPERATIONS
// ============================================================================

export interface BulkOperationResult {
    successful: string[];
    failed: { id: string; error: string }[];
    undoItems?: StatusUndoDescriptor[];
}

export async function bulkUpdateStatus(
    ids: string[],
    status: string,
    note?: string
): Promise<BulkOperationResult> {
    const admin = await verifyAdminAuth();
    const result: BulkOperationResult = { successful: [], failed: [], undoItems: [] };

    for (const id of ids) {
        try {
            const res = await updateOrderStatus(id, status, note, admin.userId || undefined);
            if (res.error) {
                result.failed.push({ id, error: res.error });
            } else {
                result.successful.push(id);
                if (res.undo) {
                    result.undoItems?.push(res.undo);
                }
            }
        } catch (err) {
            result.failed.push({ id, error: err instanceof Error ? err.message : 'Failed update' });
        }
    }

    revalidatePath('/admin/orders');
    return result;
}

export async function bulkUndoOrderStatus(
    items: Array<{
        orderId: string;
        expectedNewStatus: string;
        previousStatus: string;
        historyEntryId?: string;
    }>
): Promise<{ restored: string[]; failed: { id: string; error: string }[] }> {
    const admin = await verifyAdminAuth();
    await connectToDatabase();

    const restored: string[] = [];
    const failed: { id: string; error: string }[] = [];

    for (const item of items) {
        try {
            const res = await undoOrderStatusInternal(
                item.orderId,
                item.expectedNewStatus,
                item.previousStatus,
                {
                    userId: admin.userId,
                    name: admin.name,
                    isSystem: false,
                },
                item.historyEntryId
            );
            if (res.error) {
                failed.push({ id: item.orderId, error: res.error });
            } else {
                restored.push(item.orderId);
            }
        } catch (err) {
            failed.push({
                id: item.orderId,
                error: err instanceof Error ? err.message : 'Failed undo',
            });
        }
    }

    revalidatePath('/admin/orders');
    return { restored, failed };
}

export async function bulkAssign(
    ids: string[],
    staffId: string | null,
    staffName: string | null
): Promise<BulkOperationResult> {
    await connectToDatabase();
    const admin = await verifyAdminAuth();
    const result: BulkOperationResult = { successful: [], failed: [] };

    for (const id of ids) {
        try {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                result.failed.push({ id, error: 'Invalid order ID' });
                continue;
            }

            const assignedObj = staffName
                ? {
                    userId: staffId && mongoose.Types.ObjectId.isValid(staffId) ? new mongoose.Types.ObjectId(staffId) : null,
                    name: staffName,
                }
                : null;

            await Order.findByIdAndUpdate(id, {
                assignedTo: assignedObj,
                $inc: { handledCount: 1 },
                $push: {
                    statusHistory: {
                        status: 'assigned',
                        note: staffName ? `Assigned to ${staffName}` : 'Unassigned',
                        changedBy: admin.userId ? new mongoose.Types.ObjectId(admin.userId) : null,
                        createdAt: new Date(),
                    },
                },
            });

            result.successful.push(id);
        } catch (err) {
            result.failed.push({ id, error: err instanceof Error ? err.message : 'Failed assign' });
        }
    }

    revalidatePath('/admin/orders');
    return result;
}

export async function bulkSoftDelete(ids: string[]): Promise<BulkOperationResult> {
    await connectToDatabase();
    const admin = await verifyAdminAuth();
    const result: BulkOperationResult = { successful: [], failed: [] };

    for (const id of ids) {
        try {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                result.failed.push({ id, error: 'Invalid order ID' });
                continue;
            }

            await Order.findByIdAndUpdate(id, {
                isDeleted: true,
                deletedAt: new Date(),
                $push: {
                    statusHistory: {
                        status: 'soft_deleted',
                        note: 'Order soft deleted by admin',
                        changedBy: admin.userId ? new mongoose.Types.ObjectId(admin.userId) : null,
                        createdAt: new Date(),
                    },
                },
            });

            result.successful.push(id);
        } catch (err) {
            result.failed.push({ id, error: err instanceof Error ? err.message : 'Failed soft delete' });
        }
    }

    revalidatePath('/admin/orders');
    return result;
}

export async function getOrdersForPrint(ids: string[]): Promise<AdminOrderDetail[]> {
    await verifyAdminAuth();
    await connectToDatabase();
    const validIds = ids.filter(id => mongoose.Types.ObjectId.isValid(id));
    if (validIds.length === 0) return [];

    const orders = await Order.find({ _id: { $in: validIds }, isDeleted: { $ne: true } }).lean();
    const rawList = orders as unknown as RawOrderDoc[];
    const results: AdminOrderDetail[] = [];

    for (const o of rawList) {
        const base = mapRawOrderToListItem(o);
        results.push({
            ...base,
            shipping_address_line_2: o.shippingAddressLine2 || null,
            shipping_state: o.shippingState || null,
            shipping_postal_code: o.shippingPostalCode || null,
            shipping_country: o.shippingCountry || 'Bangladesh',
            billing_name: o.billingName || null,
            billing_phone: o.billingPhone || null,
            billing_address_line_1: o.billingAddressLine1 || null,
            billing_address_line_2: o.billingAddressLine2 || null,
            billing_city: o.billingCity || null,
            billing_state: o.billingState || null,
            billing_postal_code: o.billingPostalCode || null,
            billing_country: o.billingCountry || 'Bangladesh',
            notes: o.notes || null,
            estimated_delivery: o.estimatedDelivery ? new Date(o.estimatedDelivery).toISOString() : null,
            delivered_at: o.deliveredAt ? new Date(o.deliveredAt).toISOString() : null,
            cancelled_at: o.cancelledAt ? new Date(o.cancelledAt).toISOString() : null,
            cancellation_reason: o.cancellationReason || null,
            transaction_id: o.transactionId || null,
        });
    }

    return results;
}

interface RawUserDoc {
    _id: mongoose.Types.ObjectId;
    fullName?: string | null;
    displayName?: string | null;
    email: string;
}

export async function getAdminStaffList(): Promise<{ id: string; name: string; email: string }[]> {
    await verifyAdminAuth();
    await connectToDatabase();
    try {
        const users = await User.find({ role: { $in: ['admin', 'superadmin'] }, status: { $ne: 'suspended' } })
            .select('_id fullName displayName email')
            .lean();
        const rawUsers = users as unknown as RawUserDoc[];
        return rawUsers.map(u => ({
            id: String(u._id),
            name: u.fullName || u.displayName || u.email.split('@')[0],
            email: u.email,
        }));
    } catch (err) {
        console.error('Error fetching admin staff list:', err);
        return [];
    }
}

interface RawProductDoc {
    _id: mongoose.Types.ObjectId;
    name: string;
    sku?: string | null;
    basePrice?: number;
    images?: { url: string; isPrimary?: boolean }[];
    sizes?: { _id: mongoose.Types.ObjectId; label: string; price: number; mlValue?: string | null }[];
}

export async function getAllProductsSummary(): Promise<{ id: string; name: string; sku: string; price: number }[]> {
    await verifyAdminAuth();
    await connectToDatabase();
    try {
        const products = await Product.find({ isActive: true, isDeleted: { $ne: true } })
            .select('_id name sku basePrice')
            .sort({ name: 1 })
            .limit(150)
            .lean();

        const rawProducts = products as unknown as RawProductDoc[];
        return rawProducts.map(p => ({
            id: String(p._id),
            name: p.name,
            sku: p.sku || '',
            price: Number(p.basePrice) || 0,
        }));
    } catch (err) {
        console.error('Error fetching products summary:', err);
        return [];
    }
}

export async function createManualOrder(payload: {
    customerName: string;
    customerPhone: string;
    customerEmail?: string;
    addressLine1: string;
    city: string;
    shippingCost?: number;
    internalNote?: string;
    source?: string;
    courierProvider?: 'steadfast' | 'pathao' | 'redx' | 'carrybee' | null;
    items: {
        productId: string;
        productName: string;
        sizeLabel?: string;
        unitPrice: number;
        quantity: number;
    }[];
}): Promise<{ orderId?: string; error?: string }> {
    const admin = await verifyAdminAuth();
    await connectToDatabase();

    try {
        const cleanPayload = sanitizeNoSql(payload);
        const items = cleanPayload.items || [];
        if (items.length === 0) {
            return { error: 'Order must contain at least one item' };
        }

        for (const item of items) {
            if (!item.productId || !mongoose.Types.ObjectId.isValid(item.productId)) {
                return { error: `Invalid product selected for "${item.productName || 'item'}"` };
            }
            const price = Number(item.unitPrice);
            const qty = Number(item.quantity);
            if (!Number.isFinite(price) || price < 0) {
                return { error: `Unit price must be >= 0 for "${item.productName}"` };
            }
            if (!Number.isInteger(qty) || qty < 1) {
                return { error: `Quantity must be a positive integer for "${item.productName}"` };
            }
        }

        const subtotal = items.reduce((sum, item) => sum + Number(item.unitPrice) * Number(item.quantity), 0);
        const defaultShip = (cleanPayload.city || '').toLowerCase().includes('dhaka') ? 60 : 120;
        const shippingCost =
            typeof cleanPayload.shippingCost === 'number' && Number.isFinite(cleanPayload.shippingCost) && cleanPayload.shippingCost >= 0
                ? cleanPayload.shippingCost
                : defaultShip;
        const total = subtotal + shippingCost;
        const orderNumber = `VC-${Date.now().toString(36).toUpperCase().slice(-5)}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

        const noteParts: string[] = [];
        if (cleanPayload.internalNote?.trim()) noteParts.push(cleanPayload.internalNote.trim());
        if (cleanPayload.customerEmail?.trim()) noteParts.push(`Customer Email: ${cleanPayload.customerEmail.trim()}`);
        const combinedInternalNote = noteParts.length > 0 ? noteParts.join(' | ') : null;

        const productIds = Array.from(new Set(items.map(i => new mongoose.Types.ObjectId(i.productId))));
        const dbProducts = await Product.find({ _id: { $in: productIds } }).lean();
        const productById = new Map(dbProducts.map(p => [String(p._id), p]));

        const resolvedOrderItems = items.map(item => {
            const dbProd = productById.get(String(item.productId));
            let matchedSizeId: mongoose.Types.ObjectId | null = null;
            let finalSizeLabel = item.sizeLabel || null;

            if (item.sizeLabel && dbProd?.sizes?.length) {
                const rawLabel = item.sizeLabel.trim().toLowerCase();
                const matchedSize = dbProd.sizes.find(sz => {
                    const sLabel = (sz.label || '').trim().toLowerCase();
                    const sMl = (sz.mlValue || '').trim().toLowerCase();
                    const combined = sMl ? `${sLabel} (${sMl})` : sLabel;
                    return (
                        String(sz._id) === item.sizeLabel!.trim() ||
                        (sLabel && sLabel === rawLabel) ||
                        (sMl && sMl === rawLabel) ||
                        combined === rawLabel
                    );
                });
                if (matchedSize) {
                    matchedSizeId = matchedSize._id as mongoose.Types.ObjectId;
                    finalSizeLabel = matchedSize.label || matchedSize.mlValue || item.sizeLabel;
                }
            }

            return {
                productId: new mongoose.Types.ObjectId(item.productId),
                productName: item.productName,
                sizeId: matchedSizeId,
                sizeLabel: finalSizeLabel,
                unitPrice: Number(item.unitPrice),
                quantity: Number(item.quantity),
                totalPrice: Number(item.unitPrice) * Number(item.quantity),
            };
        });

        const order = await Order.create({
            orderNumber,
            status: 'pending',
            paymentStatus: 'pending',
            paymentMethod: 'cod',
            subtotal,
            discountAmount: 0,
            shippingCost,
            tax: 0,
            total,
            currency: 'BDT',
            shippingName: cleanPayload.customerName,
            shippingPhone: cleanPayload.customerPhone,
            shippingAddressLine1: cleanPayload.addressLine1,
            shippingCity: cleanPayload.city,
            shippingCountry: 'Bangladesh',
            internalNote: combinedInternalNote,
            source: cleanPayload.source || 'manual',
            stockDeducted: false,
            assignedTo: {
                userId: admin.userId && mongoose.Types.ObjectId.isValid(admin.userId)
                    ? new mongoose.Types.ObjectId(admin.userId)
                    : null,
                name: admin.name,
            },
            handledCount: 1,
            courier: cleanPayload.courierProvider ? {
                provider: cleanPayload.courierProvider,
                consignmentId: null,
                status: 'pending',
                bookedAt: null,
                lastSyncedAt: null,
                codAmount: total,
                courierCharge: shippingCost,
            } : null,
            orderItems: resolvedOrderItems,
            statusHistory: [
                {
                    status: 'pending',
                    note: `Manual order created by ${admin.name}`,
                    changedBy: admin.userId && mongoose.Types.ObjectId.isValid(admin.userId)
                        ? new mongoose.Types.ObjectId(admin.userId)
                        : null,
                    createdAt: new Date(),
                },
            ],
        });

        // Deduct product/variant stock atomically and log StockMovement only when actually deducted
        const validCreator = admin.userId && mongoose.Types.ObjectId.isValid(admin.userId)
            ? new mongoose.Types.ObjectId(admin.userId)
            : admin.name;
        let anyStockDeducted = false;
        for (const item of resolvedOrderItems) {
            const qty = Number(item.quantity);
            let stockAfter = 0;
            let didDeduct = false;

            if (item.sizeId) {
                const updatedProd = await Product.findOneAndUpdate(
                    {
                        _id: item.productId,
                        sizes: { $elemMatch: { _id: item.sizeId, stockQuantity: { $gte: qty } } },
                    },
                    { $inc: { 'sizes.$.stockQuantity': -qty } },
                    { new: true }
                ).lean();

                if (updatedProd) {
                    didDeduct = true;
                    const activeSizes = (updatedProd.sizes || []).filter(s => s && s.isActive !== false);
                    const totalVariantStock = activeSizes.reduce(
                        (sum, s) => sum + Math.max(0, Number(s.stockQuantity) || 0),
                        0
                    );
                    await Product.updateOne(
                        { _id: item.productId },
                        { $set: { stockQuantity: totalVariantStock, inStock: totalVariantStock > 0 } }
                    );
                    const matchedSz = updatedProd.sizes?.find(s => String(s._id) === String(item.sizeId));
                    stockAfter = Math.max(0, Number(matchedSz?.stockQuantity) || 0);
                }
            } else {
                const updatedProd = await Product.findOneAndUpdate(
                    { _id: item.productId, stockQuantity: { $gte: qty } },
                    { $inc: { stockQuantity: -qty } },
                    { new: true }
                ).lean();

                if (updatedProd) {
                    didDeduct = true;
                    stockAfter = Math.max(0, Number(updatedProd.stockQuantity) || 0);
                    if (stockAfter <= 0) {
                        await Product.updateOne(
                            { _id: item.productId },
                            { $set: { inStock: false, stockQuantity: 0 } }
                        );
                    }
                }
            }

            if (didDeduct) {
                anyStockDeducted = true;
                await StockMovement.create({
                    productId: item.productId,
                    variantId: item.sizeId || null,
                    orderId: order._id,
                    change: -qty,
                    stockAfter,
                    reason: 'order_placed',
                    reference: order.orderNumber,
                    createdBy: validCreator,
                }).catch(() => {});
            }
        }

        if (anyStockDeducted) {
            await Order.updateOne({ _id: order._id }, { $set: { stockDeducted: true } });
        }

        revalidatePath('/admin/orders');
        revalidatePath('/admin');
        await notifyStorefront(['orders', 'products', 'sections']);

        return { orderId: String(order._id) };
    } catch (err) {
        console.error('Error creating manual order:', err);
        return { error: err instanceof Error ? err.message : 'Failed to create manual order' };
    }
}

// ============================================================================
// STATS & SALES ANALYTICS
// ============================================================================

export async function getAdminOrderStats(): Promise<AdminOrderStats> {
    await verifyAdminAuth();
    await connectToDatabase();
    try {
        const allOrders = await Order.find({ isDeleted: { $ne: true } }).lean();
        const rawOrders = allOrders as unknown as RawOrderDoc[];

        const nonRevenueStatuses = new Set(['cancelled', 'failed', 'incomplete', 'refunded', 'returned', 'return_received', 'return_missing', 'returning', 'partial_return', 'paid_return']);
        const totalRevenue = rawOrders
            .filter(o =>
                !nonRevenueStatuses.has((o.status || '').toLowerCase()) &&
                o.courier?.environment !== 'sandbox' &&
                o.courier?.environment !== 'mock'
            )
            .reduce((sum, o) => sum + (o.total || 0), 0);

        const totalOrders = rawOrders.length;
        const pendingOrders = rawOrders.filter(o => o.status === 'pending').length;
        const deliveredOrders = rawOrders.filter(o => 
            o.status === 'delivered' &&
            o.courier?.environment !== 'sandbox' &&
            o.courier?.environment !== 'mock'
        ).length;

        return {
            totalRevenue,
            totalOrders,
            pendingOrders,
            deliveredOrders,
        };
    } catch (err) {
        console.error('Error getting admin order stats:', err);
        return {
            totalRevenue: 0,
            totalOrders: 0,
            pendingOrders: 0,
            deliveredOrders: 0,
        };
    }
}

export interface IncompleteCartItem {
    id: string;
    product_name: string;
    product_image: string | null;
    size_label: string | null;
    unit_price: number;
    quantity: number;
    total_price: number;
}

export interface IncompleteCart {
    user_id: string;
    user_name: string;
    user_email: string;
    user_phone: string | null;
    user_avatar: string | null;
    items: IncompleteCartItem[];
    total_items: number;
    total_value: number;
    updated_at: string;
}

interface RawCartItemDoc {
    _id: mongoose.Types.ObjectId;
    userId?: string | null;
    productId?: RawProductDoc | null;
    sizeId?: mongoose.Types.ObjectId | null;
    quantity: number;
    updatedAt?: Date;
}

interface RawCartUserDoc {
    _id: mongoose.Types.ObjectId;
    clerkId?: string | null;
    fullName?: string | null;
    displayName?: string | null;
    email?: string | null;
    phone?: string | null;
    avatarUrl?: string | null;
}

export async function getIncompleteCarts(): Promise<IncompleteCart[]> {
    await verifyAdminAuth();
    await connectToDatabase();
    try {
        // CartItem.userId is stored as a string (Clerk ID or ObjectId string), not an ObjectId ref
        const cartItems = await CartItem.find()
            .populate('productId')
            .sort({ updatedAt: -1 })
            .lean();

        const rawCartItems = cartItems as unknown as RawCartItemDoc[];
        const rawUserKeys = Array.from(
            new Set(rawCartItems.map(item => (item.userId ? String(item.userId) : '')).filter(Boolean))
        );

        const validObjectIds = rawUserKeys
            .filter(id => mongoose.Types.ObjectId.isValid(id))
            .map(id => new mongoose.Types.ObjectId(id));

        const matchedUsers = rawUserKeys.length > 0
            ? ((await User.find({
                $or: [
                    { clerkId: { $in: rawUserKeys } },
                    ...(validObjectIds.length > 0 ? [{ _id: { $in: validObjectIds } }] : []),
                ],
            })
                .select('_id clerkId fullName displayName email phone avatarUrl')
                .lean()) as unknown as RawCartUserDoc[])
            : [];

        const usersByKey = new Map<string, RawCartUserDoc>();
        for (const u of matchedUsers) {
            usersByKey.set(String(u._id), u);
            if (u.clerkId) usersByKey.set(u.clerkId, u);
        }

        const userMap: Record<string, IncompleteCart> = {};

        for (const item of rawCartItems) {
            if (!item.userId || !item.productId) continue;

            const userKey = String(item.userId);
            const userObj = usersByKey.get(userKey);
            const prodObj = item.productId;

            let unitPrice = prodObj.basePrice || 0;
            let sizeLabel = null;
            if (item.sizeId && prodObj.sizes) {
                const sizeObj = prodObj.sizes.find(s => String(s._id) === String(item.sizeId));
                if (sizeObj) {
                    unitPrice = sizeObj.price;
                    sizeLabel = sizeObj.label + (sizeObj.mlValue ? ` (${sizeObj.mlValue})` : '');
                }
            }

            let primaryImg = null;
            if (prodObj.images && prodObj.images.length > 0) {
                const primary = prodObj.images.find(img => img.isPrimary) || prodObj.images[0];
                primaryImg = primary.url;
            }

            const cartItemVal: IncompleteCartItem = {
                id: String(item._id),
                product_name: prodObj.name,
                product_image: primaryImg,
                size_label: sizeLabel,
                unit_price: unitPrice,
                quantity: item.quantity,
                total_price: unitPrice * item.quantity,
            };

            if (!userMap[userKey]) {
                userMap[userKey] = {
                    user_id: userObj ? String(userObj._id) : userKey,
                    user_name: userObj?.fullName || userObj?.displayName || 'Customer',
                    user_email: userObj?.email || 'No email on file',
                    user_phone: userObj?.phone || null,
                    user_avatar: userObj?.avatarUrl || null,
                    items: [],
                    total_items: 0,
                    total_value: 0,
                    updated_at: item.updatedAt ? new Date(item.updatedAt).toISOString() : new Date().toISOString(),
                };
            }

            userMap[userKey].items.push(cartItemVal);
            userMap[userKey].total_items += item.quantity;
            userMap[userKey].total_value += cartItemVal.total_price;

            if (item.updatedAt) {
                const currentLatest = new Date(userMap[userKey].updated_at);
                const itemTime = new Date(item.updatedAt);
                if (itemTime > currentLatest) {
                    userMap[userKey].updated_at = itemTime.toISOString();
                }
            }
        }

        return Object.values(userMap).sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
    } catch (err) {
        console.error('Error fetching incomplete carts:', err);
        throw err instanceof Error ? err : new Error('Failed to load incomplete carts');
    }
}

export interface DailySalesData {
    date: string;
    revenue: number;
    count: number;
}

export interface DistrictSalesData {
    district: string;
    revenue: number;
    count: number;
}

export interface StatusReportData {
    status: string;
    revenue: number;
    count: number;
}

export interface SalesAnalyticsReport {
    dailySales: DailySalesData[];
    districtSales: DistrictSalesData[];
    statusReport: StatusReportData[];
}

export async function getAdminSalesAnalytics(): Promise<SalesAnalyticsReport> {
    await verifyAdminAuth();
    await connectToDatabase();
    try {
        const allOrders = await Order.find({ isDeleted: { $ne: true } }).lean();
        const rawOrders = allOrders as unknown as RawOrderDoc[];

        const nonRevenueStatuses = new Set([
            'cancelled',
            'incomplete',
            'refunded',
            'returned',
            'return_received',
            'return_missing',
            'returning',
            'partial_return',
            'paid_return',
            'failed',
        ]);
        const toIsoDateKey = (dt: Date) =>
            `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

        const dailyMap: Record<string, { label: string; revenue: number; count: number }> = {};
        const today = new Date();
        for (let i = 14; i >= 0; i--) {
            const d = new Date(today);
            d.setDate(today.getDate() - i);
            const isoKey = toIsoDateKey(d);
            const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
            dailyMap[isoKey] = { label, revenue: 0, count: 0 };
        }

        const districtMap: Record<string, { revenue: number; count: number }> = {};

        const statusMap: Record<string, { revenue: number; count: number }> = {
            'confirmed': { revenue: 0, count: 0 },
            'cancelled': { revenue: 0, count: 0 },
            'returned': { revenue: 0, count: 0 },
            'pending': { revenue: 0, count: 0 },
            'other': { revenue: 0, count: 0 },
        };

        for (const o of rawOrders) {
            const isMockOrSandboxCourier = o.courier?.environment === 'sandbox' || o.courier?.environment === 'mock';
            const revenue = o.total || 0;
            const status = (o.status || 'pending').toLowerCase();
            const isRealRevenue = !nonRevenueStatuses.has(status) && !isMockOrSandboxCourier;
            const date = o.createdAt ? new Date(o.createdAt) : null;

            if (date && !Number.isNaN(date.getTime())) {
                const isoKey = toIsoDateKey(date);
                // Exclude non-revenue statuses and mock/sandbox shipments from real revenue metrics
                if (dailyMap[isoKey] !== undefined && isRealRevenue) {
                    dailyMap[isoKey].revenue += revenue;
                    dailyMap[isoKey].count += 1;
                }
            }

            if (isRealRevenue) {
                const district = o.shippingCity ? o.shippingCity.trim() : 'Unknown';
                const capitalizedDistrict = district.charAt(0).toUpperCase() + district.slice(1).toLowerCase();
                if (!districtMap[capitalizedDistrict]) {
                    districtMap[capitalizedDistrict] = { revenue: 0, count: 0 };
                }
                districtMap[capitalizedDistrict].revenue += revenue;
                districtMap[capitalizedDistrict].count += 1;
            }

            if (isMockOrSandboxCourier) {
                // Do not count mock/sandbox shipments as fulfilled
                statusMap['other'].revenue += revenue;
                statusMap['other'].count += 1;
            } else if (status === 'confirmed' || status === 'delivered' || status === 'processing' || status === 'shipped' || status === 'in_transit') {
                statusMap['confirmed'].revenue += revenue;
                statusMap['confirmed'].count += 1;
            } else if (status === 'cancelled') {
                statusMap['cancelled'].revenue += revenue;
                statusMap['cancelled'].count += 1;
            } else if (status === 'partial_return' || status === 'paid_return' || status === 'returning' || status === 'returned' || status === 'return_received' || status === 'return_missing' || status === 'refunded') {
                statusMap['returned'].revenue += revenue;
                statusMap['returned'].count += 1;
            } else if (status === 'pending') {
                statusMap['pending'].revenue += revenue;
                statusMap['pending'].count += 1;
            } else {
                statusMap['other'].revenue += revenue;
                statusMap['other'].count += 1;
            }
        }

        const dailySales = Object.keys(dailyMap).map(isoKey => ({
            date: dailyMap[isoKey].label,
            revenue: dailyMap[isoKey].revenue,
            count: dailyMap[isoKey].count,
        }));

        const districtSales = Object.keys(districtMap).map(district => ({
            district,
            revenue: districtMap[district].revenue,
            count: districtMap[district].count,
        })).sort((a, b) => b.revenue - a.revenue).slice(0, 8);

        const statusReport = Object.keys(statusMap).map(status => {
            let label = 'Other';
            if (status === 'confirmed') label = 'Confirmed / Fulfilled';
            else if (status === 'cancelled') label = 'Cancelled';
            else if (status === 'returned') label = 'Returned / Partial Return';
            else if (status === 'pending') label = 'Pending Approval';

            return {
                status: label,
                revenue: statusMap[status].revenue,
                count: statusMap[status].count,
            };
        });

        return {
            dailySales,
            districtSales,
            statusReport,
        };
    } catch (err) {
        console.error('Error calculating sales analytics:', err);
        return {
            dailySales: [],
            districtSales: [],
            statusReport: [],
        };
    }
}

// ============================================================================
// PHASE 2: REAL COURIER INTEGRATION, SYNC & FRAUD SCORING ACTIONS
// ============================================================================

export interface CourierBookingOptions {
    storeId?: number;
    recipientCity?: number;
    recipientZone?: number;
    recipientArea?: number;
    itemDescription?: string;
    specialInstruction?: string;
}

export interface BulkBookingResultItem {
    orderId: string;
    orderNumber: string;
    success: boolean;
    consignmentId?: string;
    trackingUrl?: string | null;
    error?: string;
}

export interface BulkBookingResult {
    total: number;
    succeeded: number;
    failed: number;
    results: BulkBookingResultItem[];
}

export interface CourierSyncResultItem {
    orderId: string;
    orderNumber: string;
    status: string;
    courierStatus: string | null;
    changed: boolean;
    needsReview?: boolean;
    error?: string;
}

export interface CourierSyncResult {
    synced: number;
    updated: number;
    errors: string[];
    results: CourierSyncResultItem[];
}

export interface AdminCourierEventItem {
    id: string;
    provider: string;
    environment: string;
    consignmentId: string;
    rawStatus: string;
    normalizedStatus: string;
    suggestedOrderStatus: string;
    payload: Record<string, unknown>;
    receivedAt: string;
}

/**
 * Returns configuration & mock state for all 4 courier providers
 */
export async function getCourierAvailability(): Promise<
    Record<CourierProvider, ProviderAvailability>
> {
    await verifyAdminAuth();
    return getAllCouriersAvailability();
}

/**
 * Retrieves Pathao location hierarchy (cities and zones) for UI dropdowns
 */
export async function resolvePathaoLocations(): Promise<{
    cities: Array<{ city_id: number; city_name: string }>;
    zones: Record<number, Array<{ zone_id: number; zone_name: string; city_id: number }>>;
}> {
    await verifyAdminAuth();
    const config = getPathaoConfig();
    return await pathaoAdapter.getCitiesAndZones(config);
}

/**
 * Books an individual parcel with the specified courier provider.
 * Enforces double-booking prevention and updates order status through state machine.
 */
export async function bookCourier(
    orderId: string,
    provider: CourierProvider,
    options?: CourierBookingOptions
): Promise<{ success: boolean; consignmentId?: string; trackingUrl?: string | null; error?: string }> {
    await connectToDatabase();
    const admin = await verifyAdminAuth();
    const sanitizedId = sanitizeNoSql(orderId);

    if (!mongoose.Types.ObjectId.isValid(sanitizedId)) {
        return { success: false, error: 'Invalid order ID' };
    }

    const providerStatus = getProviderStatus(provider);
    if (!providerStatus.isAvailable) {
        if (providerStatus.status === 'mock' && process.env.NODE_ENV === 'production') {
            return {
                success: false,
                error: 'Mock bookings are prohibited in production unless ALLOW_MOCK_IN_PRODUCTION=true',
            };
        }
        return {
            success: false,
            error: `Courier provider "${provider}" is not configured or not available.`,
        };
    }

    const existingOrder = await Order.findOne({ _id: sanitizedId, isDeleted: { $ne: true } }).lean();
    if (!existingOrder) {
        return { success: false, error: 'Order not found' };
    }

    const prevCourier = existingOrder.courier ? JSON.parse(JSON.stringify(existingOrder.courier)) : null;

    // Atomically claim the booking lock before contacting external courier API
    const staleThreshold = new Date(Date.now() - 60 * 1000);
    const order = await Order.findOneAndUpdate(
        {
            _id: sanitizedId,
            isDeleted: { $ne: true },
            status: { $in: ['confirmed', 'processing'] },
            $or: [
                { courier: null },
                {
                    'courier.consignmentId': { $in: [null, ''] },
                    $or: [
                        { 'courier.status': { $ne: 'booking_in_progress' } },
                        { 'courier.bookedAt': { $lt: staleThreshold } },
                    ],
                },
            ],
        },
        {
            $set: {
                courier: {
                    provider,
                    environment: prevCourier?.environment || null,
                    consignmentId: null,
                    status: 'booking_in_progress',
                    rawStatus: prevCourier?.rawStatus || null,
                    needsReview: Boolean(prevCourier?.needsReview),
                    bookedAt: new Date(),
                    lastSyncedAt: prevCourier?.lastSyncedAt || null,
                    codAmount: prevCourier?.codAmount || null,
                    collectedAmount: prevCourier?.collectedAmount || null,
                    courierCharge: prevCourier?.courierCharge || null,
                },
            },
        },
        { new: true }
    );

    if (!order) {
        if (existingOrder.courier?.consignmentId) {
            return {
                success: false,
                error: `Order #${existingOrder.orderNumber} is already booked with ${existingOrder.courier.provider || 'a courier'} (Consignment ID: ${existingOrder.courier.consignmentId}).`,
            };
        }
        if (existingOrder.courier?.status === 'booking_in_progress') {
            return {
                success: false,
                error: `Courier booking is already in progress for Order #${existingOrder.orderNumber}. Please wait a moment.`,
            };
        }
        return {
            success: false,
            error: `Order #${existingOrder.orderNumber} is currently "${existingOrder.status}". Please confirm the order first before booking courier dispatch.`,
        };
    }

    const totalCod = order.paymentStatus === 'captured' || order.paymentStatus === 'paid' ? 0 : (order.total || 0);
    const itemCount = (order.orderItems || []).reduce((acc: number, it: { quantity?: number }) => acc + (it.quantity || 1), 0);
    const address = [
        order.shippingAddressLine1,
        order.shippingAddressLine2,
        order.shippingCity,
        order.shippingState,
        order.shippingPostalCode,
    ]
        .filter(Boolean)
        .join(', ') || 'Bangladesh';

    const payload: BookParcelPayload = {
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        customerName: order.shippingName || 'Customer',
        customerPhone: order.shippingPhone || '',
        deliveryAddress: address,
        city: order.shippingCity || 'Dhaka',
        codAmount: totalCod,
        itemCount,
        weightKg: 0.5,
        internalNote: options?.specialInstruction || order.notes || undefined,
        itemDescription: options?.itemDescription || undefined,
        items: (order.orderItems || []).map(it => ({
            productId: it.productId ? String(it.productId) : undefined,
            productName: it.productName,
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            weightKg: 0.5,
        })),
        pathaoStoreId: options?.storeId,
        pathaoCityId: options?.recipientCity,
        pathaoZoneId: options?.recipientZone,
        pathaoAreaId: options?.recipientArea,
    };

    let bookRes;
    try {
        const adapter = getCourierAdapter(provider);
        bookRes = await adapter.bookParcel(payload);
    } catch (err) {
        await Order.updateOne({ _id: sanitizedId }, { $set: { courier: prevCourier } }).catch(() => {});
        return {
            success: false,
            error: err instanceof Error ? err.message : `Courier booking failed with ${provider}`,
        };
    }

    if (!bookRes.success) {
        await Order.updateOne({ _id: sanitizedId }, { $set: { courier: prevCourier } }).catch(() => {});
        return {
            success: false,
            error: bookRes.error || `Courier booking failed with ${provider}`,
        };
    }

    // Persist courier consignment to Order
    order.courier = {
        provider,
        consignmentId: bookRes.consignmentId,
        status: bookRes.status || 'booked',
        rawStatus: bookRes.rawStatus || bookRes.status || 'booked',
        environment: bookRes.environment,
        needsReview: false,
        bookedAt: new Date(),
        lastSyncedAt: new Date(),
        codAmount: totalCod,
        courierCharge: bookRes.courierCharge || 0,
    };

    if (bookRes.trackingCode) {
        order.trackingNumber = bookRes.trackingCode;
    }
    const resolvedTrackingUrl =
        bookRes.trackingUrl || (provider === 'pathao' ? buildPathaoTrackingUrl(bookRes.consignmentId) : undefined);
    if (resolvedTrackingUrl) {
        order.trackingUrl = resolvedTrackingUrl;
    }
    await order.save();

    // Log CourierEvent
    try {
        const payloadHash = crypto
            .createHash('sha256')
            .update(JSON.stringify(bookRes.rawResponse || {}))
            .digest('hex');

        await CourierEvent.create({
            orderId: order._id,
            provider,
            environment: bookRes.environment || 'live',
            consignmentId: bookRes.consignmentId,
            rawStatus: bookRes.rawStatus || bookRes.status || 'booked',
            normalizedStatus: 'pending',
            suggestedOrderStatus: 'processing',
            payloadHash,
            payload: bookRes.rawResponse || {},
            receivedAt: new Date(),
        });
    } catch (evtErr) {
        console.warn('[Courier Booking Event Log Error]:', evtErr);
    }

    // Keep newly booked courier orders in 'processing' until the delivery rider picks up
    // the parcel or staff scans the POS/parcel label in Parcel Scan & QR.
    const actor = { userId: admin.userId, name: admin.name, isSystem: false };
    const bookingNote = `Consignment booked with ${provider} (${bookRes.consignmentId}) — awaiting rider pickup / POS scan`;
    if (order.status === 'confirmed') {
        await updateOrderStatusInternal(
            sanitizedId,
            'processing',
            bookingNote,
            actor
        );
    } else {
        await Order.updateOne(
            { _id: sanitizedId },
            {
                $push: {
                    activity: {
                        type: 'note',
                        by: admin.name,
                        note: bookingNote,
                        at: new Date(),
                    },
                },
            }
        );
        revalidatePath('/admin/orders');
        revalidatePath(`/admin/orders/${sanitizedId}`);
        await notifyStorefront(['orders']);
    }

    return {
        success: true,
        consignmentId: bookRes.consignmentId,
        trackingUrl: resolvedTrackingUrl,
    };
}

/**
 * Bulk books multiple parcels with concurrency limit (3 concurrent requests)
 */
export async function bulkBookCourier(
    orderIds: string[],
    provider: CourierProvider,
    options?: CourierBookingOptions
): Promise<BulkBookingResult> {
    await verifyAdminAuth();
    await connectToDatabase();

    const results: BulkBookingResultItem[] = [];
    const concurrency = 3;

    for (let i = 0; i < orderIds.length; i += concurrency) {
        const chunk = orderIds.slice(i, i + concurrency);
        const chunkPromises = chunk.map(async (id) => {
            if (!mongoose.Types.ObjectId.isValid(id)) {
                return {
                    orderId: id,
                    orderNumber: id,
                    success: false,
                    error: 'Invalid order ID',
                };
            }
            const raw = await Order.findById(id).select({ orderNumber: 1 }).lean();
            const orderNum = (raw as { orderNumber?: string } | null)?.orderNumber || id;
            try {
                const res = await bookCourier(id, provider, options);
                return {
                    orderId: id,
                    orderNumber: orderNum,
                    success: res.success,
                    consignmentId: res.consignmentId,
                    trackingUrl: res.trackingUrl,
                    error: res.error,
                };
            } catch (err: unknown) {
                const message = err instanceof Error ? err.message : 'Booking failed unexpectedly';
                return {
                    orderId: id,
                    orderNumber: orderNum,
                    success: false,
                    error: message,
                };
            }
        });

        const chunkResults = await Promise.all(chunkPromises);
        results.push(...chunkResults);
    }

    revalidatePath('/admin/orders');
    return {
        total: results.length,
        succeeded: results.filter((r) => r.success).length,
        failed: results.filter((r) => !r.success).length,
        results,
    };
}

/**
 * 1-Click Pathao Commerce Booking Action:
 * Instantly books an order to Pathao Commerce with zero popups,
 * updating status through the transition graph, recording consignment ID,
 * and populating live tracking details.
 */
export async function oneClickPathaoBookAction(orderId: string): Promise<{
    success: boolean;
    consignmentId?: string;
    trackingUrl?: string | null;
    error?: string;
}> {
    await verifyAdminAuth();
    return bookCourier(orderId, 'pathao');
}

/**
 * Synchronizes courier status for a given set of orders with external APIs
 */
export async function syncCourierStatus(orderIds: string[]): Promise<CourierSyncResult> {
    await verifyAdminAuth();
    return syncCourierStatusInternal(orderIds);
}

/**
 * Recomputes the fraud risk score and updates the order with cached/fresh profile
 */
export async function recomputeOrderFraudScore(orderId: string): Promise<{
    success: boolean;
    score: number | null;
    band: string | null;
    factors: Array<{ factor: string; points: number; description: string }>;
    error?: string;
}> {
    await verifyAdminAuth();
    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(orderId)) {
        return { success: false, score: null, band: null, factors: [], error: 'Invalid order ID' };
    }

    try {
        const profile = await evaluateOrderRisk(orderId, true);
        if (!profile) {
            return { success: false, score: null, band: null, factors: [], error: 'Could not compute risk for this order' };
        }

        revalidatePath('/admin/orders');
        revalidatePath(`/admin/orders/${orderId}`);
        return {
            success: true,
            score: profile.score,
            band: profile.band,
            factors: profile.factors || [],
        };
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Unknown error';
        return { success: false, score: null, band: null, factors: [], error: message };
    }
}

/**
 * Bulk recomputes fraud scores for selected orders
 */
export async function bulkRecomputeFraudScores(orderIds: string[]): Promise<{ count: number }> {
    await verifyAdminAuth();
    await connectToDatabase();

    let count = 0;
    for (const id of orderIds) {
        try {
            await evaluateOrderRisk(id, true);
            count++;
        } catch {
            // continue with next
        }
    }

    revalidatePath('/admin/orders');
    return { count };
}

/**
 * Retrieves courier event timeline for order details page
 */
export async function getCourierEventsForOrder(orderId: string): Promise<AdminCourierEventItem[]> {
    await verifyAdminAuth();
    await connectToDatabase();
    if (!mongoose.Types.ObjectId.isValid(orderId)) return [];

    const events = await CourierEvent.find({ orderId: new mongoose.Types.ObjectId(orderId) })
        .sort({ receivedAt: -1 })
        .limit(50)
        .lean();

    return events.map((e) => {
        const item = e as unknown as {
            _id: mongoose.Types.ObjectId;
            provider: string;
            environment: string;
            consignmentId: string;
            rawStatus: string;
            normalizedStatus: string;
            suggestedOrderStatus: string;
            payload?: Record<string, unknown>;
            receivedAt?: Date;
        };
        return {
            id: String(item._id),
            provider: item.provider,
            environment: item.environment,
            consignmentId: item.consignmentId,
            rawStatus: item.rawStatus,
            normalizedStatus: item.normalizedStatus,
            suggestedOrderStatus: item.suggestedOrderStatus,
            payload: item.payload || {},
            receivedAt: item.receivedAt ? new Date(item.receivedAt).toISOString() : new Date().toISOString(),
        };
    });
}

// ============================================================================
// STAFF AGENTS & WORKLOAD ASSIGNMENT
// ============================================================================

export interface OmsAgentDto {
    id: string;
    userId: string;
    name: string;
    email: string;
    active: boolean;
    capacity: number;
    openOrdersCount: number;
    lastAssignedAt: string;
}

export async function getOmsAgents(): Promise<OmsAgentDto[]> {
    await connectToDatabase();
    await verifyAdminAuth();

    const agents = await OmsAgent.find().sort({ name: 1 }).lean();
    const openStatuses = ['pending', 'incomplete', 'on_hold', 'scheduled', 'confirmed', 'processing'];

    const list: OmsAgentDto[] = [];
    for (const ag of agents) {
        const openOrdersCount = await Order.countDocuments({
            isDeleted: { $ne: true },
            'assignedTo.userId': ag.userId,
            status: { $in: openStatuses },
        });

        list.push({
            id: String(ag._id),
            userId: String(ag.userId),
            name: ag.name,
            email: ag.email,
            active: ag.active,
            capacity: ag.capacity || 50,
            openOrdersCount,
            lastAssignedAt: ag.lastAssignedAt ? new Date(ag.lastAssignedAt).toISOString() : new Date().toISOString(),
        });
    }

    return list;
}

export async function getAdminUsersList(): Promise<{ id: string; name: string; email: string }[]> {
    await connectToDatabase();
    await verifyAdminAuth();

    const users = await User.find({ role: 'admin' }).select('_id fullName displayName email').lean();
    return users.map(u => ({
        id: String(u._id),
        name: (u as unknown as { fullName?: string; displayName?: string }).fullName ||
              (u as unknown as { fullName?: string; displayName?: string }).displayName ||
              (u as unknown as { email: string }).email,
        email: (u as unknown as { email: string }).email,
    }));
}

export async function addOmsAgent(
    userId: string,
    name: string,
    email: string,
    capacity?: number
): Promise<{ success: boolean; error?: string }> {
    await connectToDatabase();
    await verifyAdminAuth();

    if (!mongoose.Types.ObjectId.isValid(userId)) {
        return { success: false, error: 'Invalid User ID' };
    }

    const existing = await OmsAgent.findOne({ userId: new mongoose.Types.ObjectId(userId) });
    if (existing) {
        return { success: false, error: 'This user is already an active or registered agent' };
    }

    await OmsAgent.create({
        userId: new mongoose.Types.ObjectId(userId),
        name: name.trim(),
        email: email.trim().toLowerCase(),
        active: true,
        capacity: capacity && capacity > 0 ? capacity : 50,
        lastAssignedAt: new Date(),
    });

    revalidatePath('/admin/orders');
    return { success: true };
}

export async function toggleOmsAgentActive(
    agentId: string,
    active: boolean
): Promise<{ success: boolean; error?: string }> {
    await connectToDatabase();
    await verifyAdminAuth();

    if (!mongoose.Types.ObjectId.isValid(agentId)) {
        return { success: false, error: 'Invalid Agent ID' };
    }

    await OmsAgent.findByIdAndUpdate(agentId, { active });
    revalidatePath('/admin/orders');
    return { success: true };
}

export async function assignOrders(
    orderIds: string[],
    agentUserId: string
): Promise<{ success: boolean; count: number; error?: string }> {
    await connectToDatabase();
    const admin = await verifyAdminAuth();

    if (!orderIds || orderIds.length === 0) {
        return { success: false, count: 0, error: 'No orders selected' };
    }
    if (!mongoose.Types.ObjectId.isValid(agentUserId)) {
        return { success: false, count: 0, error: 'Invalid Agent User ID' };
    }

    const agent = await OmsAgent.findOne({ userId: new mongoose.Types.ObjectId(agentUserId) });
    const agentName = agent ? agent.name : 'Staff Agent';

    let count = 0;
    for (const id of orderIds) {
        if (!mongoose.Types.ObjectId.isValid(id)) continue;
        const res = await Order.findByIdAndUpdate(id, {
            assignedTo: {
                userId: new mongoose.Types.ObjectId(agentUserId),
                name: agentName,
            },
            $inc: { handledCount: 1 },
            $push: {
                activity: {
                    type: 'assigned',
                    by: admin.name,
                    note: `Assigned to ${agentName}`,
                    at: new Date(),
                },
            },
        });
        if (res) count++;
    }

    if (agent) {
        await OmsAgent.updateOne({ _id: agent._id }, { lastAssignedAt: new Date() });
    }

    revalidatePath('/admin/orders');
    return { success: true, count };
}

export async function unassignOrders(
    orderIds: string[]
): Promise<{ success: boolean; count: number }> {
    await connectToDatabase();
    const admin = await verifyAdminAuth();

    if (!orderIds || orderIds.length === 0) {
        return { success: true, count: 0 };
    }

    let count = 0;
    for (const id of orderIds) {
        if (!mongoose.Types.ObjectId.isValid(id)) continue;
        const res = await Order.findByIdAndUpdate(id, {
            assignedTo: null,
            $push: {
                activity: {
                    type: 'unassigned',
                    by: admin.name,
                    note: 'Unassigned order',
                    at: new Date(),
                },
            },
        });
        if (res) count++;
    }

    revalidatePath('/admin/orders');
    return { success: true, count };
}

export async function autoAssignOrders(
    orderIds: string[] | 'all_unassigned'
): Promise<{ success: boolean; count: number; error?: string }> {
    const admin = await verifyAdminAuth();
    return autoAssignOrdersInternal(orderIds, admin.name);
}

export async function recordOrderActivity(
    orderId: string,
    type: 'assigned' | 'unassigned' | 'note' | 'notification' | 'whatsapp_click',
    note?: string
): Promise<{ success: boolean; error?: string }> {
    await connectToDatabase();
    const admin = await verifyAdminAuth();
    if (!mongoose.Types.ObjectId.isValid(orderId)) return { success: false, error: 'Invalid order ID' };

    await Order.findByIdAndUpdate(orderId, {
        $push: {
            activity: {
                type,
                by: admin.name,
                note: note || null,
                at: new Date(),
            },
        },
    });

    revalidatePath(`/admin/orders/${orderId}`);
    return { success: true };
}

// ============================================================================
// NOTIFICATION TEMPLATES & LOGS
// ============================================================================

export interface NotificationTemplateDto {
    id: string;
    key: string;
    channel: 'sms' | 'whatsapp';
    locale: 'bn' | 'en';
    body: string;
    enabled: boolean;
    updatedBy?: string | null;
    updatedAt: string;
}

export interface NotificationLogDto {
    id: string;
    orderId: string;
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
    createdAt: string;
    sentAt?: string | null;
}

export async function getAdminNotificationTemplates(): Promise<NotificationTemplateDto[]> {
    await connectToDatabase();
    await verifyAdminAuth();

    let templates = await NotificationTemplate.find().sort({ key: 1, channel: 1, locale: 1 }).lean();
    if (templates.length === 0) {
        const { seedNotificationTemplates } = await import('@/lib/notifications/service');
        await seedNotificationTemplates();
        templates = await NotificationTemplate.find().sort({ key: 1, channel: 1, locale: 1 }).lean();
    }

    return templates.map(t => ({
        id: String(t._id),
        key: t.key,
        channel: t.channel,
        locale: t.locale,
        body: t.body,
        enabled: t.enabled,
        updatedBy: t.updatedBy || null,
        updatedAt: t.updatedAt ? new Date(t.updatedAt).toISOString() : new Date().toISOString(),
    }));
}

export async function updateNotificationTemplate(
    templateId: string,
    body: string,
    enabled: boolean
): Promise<{ success: boolean; error?: string }> {
    await connectToDatabase();
    const admin = await verifyAdminAuth();

    if (!mongoose.Types.ObjectId.isValid(templateId)) {
        return { success: false, error: 'Invalid Template ID' };
    }

    const { findInvalidPlaceholders } = await import('@/lib/notifications/render');
    const invalid = findInvalidPlaceholders(body);
    if (invalid.length > 0) {
        return {
            success: false,
            error: `Invalid placeholders found: ${invalid.join(', ')}. Allowed: {name}, {orderNumber}, {total}, {courier}, {consignmentId}, {trackingUrl}`,
        };
    }

    await NotificationTemplate.findByIdAndUpdate(templateId, {
        body: body.trim(),
        enabled,
        updatedBy: admin.name,
    });

    revalidatePath('/admin/settings/notifications');
    return { success: true };
}

export async function getOrderNotificationLogs(orderId: string): Promise<NotificationLogDto[]> {
    await verifyAdminAuth();
    await connectToDatabase();
    if (!mongoose.Types.ObjectId.isValid(orderId)) return [];

    const logs = await NotificationLog.find({ orderId: new mongoose.Types.ObjectId(orderId) })
        .sort({ createdAt: -1 })
        .limit(30)
        .lean();

    return logs.map(l => ({
        id: String(l._id),
        orderId: String(l.orderId),
        phone: l.phone,
        channel: l.channel,
        templateKey: l.templateKey,
        provider: l.provider,
        environment: l.environment,
        status: l.status,
        skipReason: l.skipReason || null,
        attempts: l.attempts,
        lastError: l.lastError || null,
        providerMessageId: l.providerMessageId || null,
        createdAt: l.createdAt ? new Date(l.createdAt).toISOString() : new Date().toISOString(),
        sentAt: l.sentAt ? new Date(l.sentAt).toISOString() : null,
    }));
}

export async function resendOrderNotification(
    logId: string
): Promise<{ success: boolean; error?: string }> {
    await connectToDatabase();
    const admin = await verifyAdminAuth();

    if (!mongoose.Types.ObjectId.isValid(logId)) {
        return { success: false, error: 'Invalid Log ID' };
    }

    const log = await NotificationLog.findById(logId);
    if (!log) {
        return { success: false, error: 'Notification log not found' };
    }

    const order = await Order.findById(log.orderId);
    if (!order || order.isDeleted) {
        return { success: false, error: 'Order not found or has been deleted' };
    }

    // Still skip sandbox/mock orders on manual resend
    if (order.courier?.environment === 'sandbox' || order.courier?.environment === 'mock') {
        return { success: false, error: 'Cannot send live notifications for sandbox or mock courier orders.' };
    }

    let template = await NotificationTemplate.findOne({
        key: log.templateKey,
        channel: log.channel,
        locale: 'bn',
    });
    if (!template || !template.enabled) {
        const enFallback = await NotificationTemplate.findOne({
            key: log.templateKey,
            channel: log.channel,
            locale: 'en',
        });
        if (enFallback && (enFallback.enabled || !template)) {
            template = enFallback;
        }
    }

    if (!template) {
        return { success: false, error: `Template for "${log.templateKey}" not found.` };
    }

    const storefrontBaseUrl = (process.env.STOREFRONT_URL || process.env.NEXT_PUBLIC_BASE_URL || 'https://valleycentia.com').replace(/\/$/, '');
    const { renderNotificationTemplate } = await import('@/lib/notifications/render');
    const message = renderNotificationTemplate(template.body, {
        name: order.shippingName,
        orderNumber: order.orderNumber,
        total: order.total,
        courier: order.courier?.provider || 'Courier',
        consignmentId: order.courier?.consignmentId,
        trackingUrl: order.trackingUrl || `${storefrontBaseUrl}/track?order=${encodeURIComponent(order.orderNumber)}`,
    });

    const isDryRun = (process.env.NOTIFICATIONS_DRY_RUN || 'true').toLowerCase() === 'true';
    if (isDryRun) {
        await NotificationLog.create({
            orderId: order._id,
            phone: log.phone,
            channel: log.channel,
            templateKey: log.templateKey,
            provider: 'dry-run',
            environment: 'live',
            status: 'sent',
            attempts: 1,
            providerMessageId: `DRY-RUN-RESEND-${Date.now()}`,
            lastError: `[Dry Run Resend by ${admin.name}] "${message}"`,
            dedupeKey: `resend_${log._id}_${Date.now()}`,
            createdAt: new Date(),
            sentAt: new Date(),
        });

        await Order.findByIdAndUpdate(order._id, {
            $push: {
                activity: {
                    type: 'notification',
                    by: admin.name,
                    note: `Resent SMS (${log.templateKey}) [Dry Run]`,
                    at: new Date(),
                },
            },
        });

        revalidatePath(`/admin/orders/${order._id}`);
        return { success: true };
    }

    const { getSmsProvider } = await import('@/lib/notifications/providers/registry');
    const provider = getSmsProvider();
    const sendRes = await provider.send({
        to: log.phone,
        message,
        templateKey: log.templateKey,
    });

    await NotificationLog.create({
        orderId: order._id,
        phone: log.phone,
        channel: log.channel,
        templateKey: log.templateKey,
        provider: provider.name,
        environment: 'live',
        status: sendRes.success ? 'sent' : 'failed',
        attempts: 1,
        providerMessageId: sendRes.messageId || null,
        lastError: sendRes.error || null,
        dedupeKey: `resend_${log._id}_${Date.now()}`,
        createdAt: new Date(),
        sentAt: sendRes.success ? new Date() : null,
    });

    await Order.findByIdAndUpdate(order._id, {
        $push: {
            activity: {
                type: 'notification',
                by: admin.name,
                note: `Resent SMS (${log.templateKey}) ${sendRes.success ? 'Success' : 'Failed'}`,
                at: new Date(),
            },
        },
    });

    revalidatePath(`/admin/orders/${order._id}`);
    return { success: sendRes.success, error: sendRes.error };
}

export async function sendTestSms(
    phone: string,
    message: string
): Promise<{ success: boolean; error?: string }> {
    await connectToDatabase();
    const admin = await verifyAdminAuth();

    const { normalizeBdPhone, isValidBdPhone } = await import('@/lib/fraud/phone');
    const normalizedPhone = normalizeBdPhone(phone);
    if (!isValidBdPhone(normalizedPhone)) {
        return { success: false, error: 'Invalid Bangladesh mobile number format (must be 01XXXXXXXXX)' };
    }

    // Rate-limit: max 3 test sends per hour per admin user
    const adminTag = (admin.userId || admin.name || 'admin').replace(/[^a-zA-Z0-9_-]/g, '_');
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const recentSends = await NotificationLog.countDocuments({
        templateKey: 'test_sms',
        dedupeKey: { $regex: `^test_${escapeRegex(adminTag)}_` },
        createdAt: { $gte: oneHourAgo },
    });

    if (recentSends >= 3) {
        return {
            success: false,
            error: 'Test SMS rate limit exceeded (maximum 3 test messages per hour). Please try again later.',
        };
    }

    const testOrderObjectId = new mongoose.Types.ObjectId();
    const isDryRun = (process.env.NOTIFICATIONS_DRY_RUN || 'true').toLowerCase() === 'true';
    if (isDryRun) {
        // Record test log
        await NotificationLog.create({
            orderId: testOrderObjectId,
            phone: normalizedPhone,
            channel: 'sms',
            templateKey: 'test_sms',
            provider: 'dry-run',
            environment: 'live',
            status: 'sent',
            attempts: 1,
            providerMessageId: `DRY-RUN-TEST-${Date.now()}`,
            lastError: `[Test Send by ${admin.name}] "${message}"`,
            dedupeKey: `test_${adminTag}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            createdAt: new Date(),
            sentAt: new Date(),
        });
        return { success: true };
    }

    const { getSmsProvider } = await import('@/lib/notifications/providers/registry');
    const provider = getSmsProvider();
    const sendRes = await provider.send({
        to: normalizedPhone,
        message,
        templateKey: 'test_sms',
    });

    await NotificationLog.create({
        orderId: testOrderObjectId,
        phone: normalizedPhone,
        channel: 'sms',
        templateKey: 'test_sms',
        provider: provider.name,
        environment: 'live',
        status: sendRes.success ? 'sent' : 'failed',
        attempts: 1,
        providerMessageId: sendRes.messageId || null,
        lastError: sendRes.error || null,
        dedupeKey: `test_${adminTag}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        createdAt: new Date(),
        sentAt: sendRes.success ? new Date() : null,
    });

    return { success: sendRes.success, error: sendRes.error };
}

// ============================================================================
// FOLLOW-UP & CALLBACK REMINDER ACTIONS
// ============================================================================

export interface FollowUpSummary {
    overdue: number;
    dueToday: number;
    totalPending: number;
    onHoldWithoutCallback: number;
}

export async function getFollowUpSummary(): Promise<FollowUpSummary> {
    await verifyAdminAuth();
    await connectToDatabase();
    const now = new Date();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);

    const [overdue, dueToday, totalPending, onHoldWithoutCallback] = await Promise.all([
        Order.countDocuments({
            isDeleted: { $ne: true },
            $or: [
                { 'followUp.status': 'pending', 'followUp.scheduledAt': { $ne: null, $lt: now } },
                { status: { $in: ['on_hold', 'scheduled'] }, scheduledFor: { $ne: null, $lt: now } },
            ],
        }),
        Order.countDocuments({
            isDeleted: { $ne: true },
            $or: [
                { 'followUp.status': 'pending', 'followUp.scheduledAt': { $gte: startOfToday, $lte: endOfToday } },
                { status: { $in: ['on_hold', 'scheduled'] }, scheduledFor: { $gte: startOfToday, $lte: endOfToday } },
            ],
        }),
        Order.countDocuments({
            isDeleted: { $ne: true },
            $or: [
                { 'followUp.status': 'pending', 'followUp.scheduledAt': { $ne: null } },
                { status: { $in: ['on_hold', 'scheduled'] }, scheduledFor: { $ne: null } },
            ],
        }),
        Order.countDocuments({
            isDeleted: { $ne: true },
            status: 'on_hold',
            'followUp.scheduledAt': null,
            scheduledFor: null,
        }),
    ]);

    return { overdue, dueToday, totalPending, onHoldWithoutCallback };
}

export async function scheduleOrderFollowUp(rawInput: {
    orderId: string;
    scheduledAt: string;
    note?: string;
    changeStatusTo?: 'on_hold' | 'scheduled' | null;
}): Promise<{ success: boolean; error?: string }> {
    const admin = await verifyAdminAuth();
    const input = sanitizeNoSql(rawInput);

    if (!mongoose.Types.ObjectId.isValid(input.orderId)) {
        return { success: false, error: 'Invalid order ID' };
    }

    const scheduledDate = new Date(input.scheduledAt);
    if (isNaN(scheduledDate.getTime())) {
        return { success: false, error: 'Invalid scheduled date and time' };
    }

    await connectToDatabase();
    const order = await Order.findById(input.orderId);
    if (!order) {
        return { success: false, error: 'Order not found' };
    }

    const formattedTime = scheduledDate.toLocaleString('en-US', {
        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
    });

    const noteText = input.note?.trim() || null;

    order.followUp = {
        scheduledAt: scheduledDate,
        note: noteText,
        status: 'pending',
        completedAt: null,
        completedBy: null,
        resolution: null,
    };
    order.scheduledFor = scheduledDate;

    if (!order.activity) order.activity = [];
    order.activity.push({
        type: 'note',
        by: admin.name,
        note: `Callback scheduled for ${formattedTime}${noteText ? ': ' + noteText : ''}`,
        at: new Date(),
    });

    await order.save();

    if (input.changeStatusTo && input.changeStatusTo !== order.status) {
        await updateOrderStatusInternal(
            input.orderId,
            input.changeStatusTo,
            `Status set to ${input.changeStatusTo.replace(/_/g, ' ')} upon scheduling callback`,
            { userId: admin.userId, name: admin.name, isSystem: false }
        );
    }

    revalidatePath('/admin/orders');
    await notifyStorefront(['orders']);
    return { success: true };
}

export async function completeOrderFollowUp(rawInput: {
    orderId: string;
    resolution: string;
    changeStatusTo?: string | null;
}): Promise<{ success: boolean; error?: string }> {
    const admin = await verifyAdminAuth();
    const input = sanitizeNoSql(rawInput);

    if (!mongoose.Types.ObjectId.isValid(input.orderId)) {
        return { success: false, error: 'Invalid order ID' };
    }

    const resolution = input.resolution?.trim() || 'Callback completed';

    await connectToDatabase();
    const order = await Order.findById(input.orderId);
    if (!order) {
        return { success: false, error: 'Order not found' };
    }

    if (!order.followUp) {
        order.followUp = {
            scheduledAt: order.scheduledFor || new Date(),
            note: null,
            status: 'completed',
            completedAt: new Date(),
            completedBy: admin.name,
            resolution,
        };
    } else {
        order.followUp.status = 'completed';
        order.followUp.completedAt = new Date();
        order.followUp.completedBy = admin.name;
        order.followUp.resolution = resolution;
    }

    if (!order.activity) order.activity = [];
    order.activity.push({
        type: 'note',
        by: admin.name,
        note: `Callback marked completed: ${resolution}`,
        at: new Date(),
    });

    await order.save();

    if (input.changeStatusTo && input.changeStatusTo !== order.status) {
        await updateOrderStatusInternal(
            input.orderId,
            input.changeStatusTo,
            `Status updated to ${input.changeStatusTo.replace(/_/g, ' ')} following callback: ${resolution}`,
            { userId: admin.userId, name: admin.name, isSystem: false }
        );
    }

    revalidatePath('/admin/orders');
    await notifyStorefront(['orders']);
    return { success: true };
}

export async function cancelOrderFollowUp(rawInput: {
    orderId: string;
    reason?: string;
}): Promise<{ success: boolean; error?: string }> {
    const admin = await verifyAdminAuth();
    const input = sanitizeNoSql(rawInput);

    if (!mongoose.Types.ObjectId.isValid(input.orderId)) {
        return { success: false, error: 'Invalid order ID' };
    }

    const reason = input.reason?.trim() || 'Callback reminder cancelled';

    await connectToDatabase();
    const order = await Order.findById(input.orderId);
    if (!order) {
        return { success: false, error: 'Order not found' };
    }

    if (order.followUp) {
        order.followUp.status = 'cancelled';
        order.followUp.resolution = reason;
    }

    if (!order.activity) order.activity = [];
    order.activity.push({
        type: 'note',
        by: admin.name,
        note: `Callback cancelled: ${reason}`,
        at: new Date(),
    });

    await order.save();
    revalidatePath('/admin/orders');
    await notifyStorefront(['orders']);
    return { success: true };
}

export async function bulkScheduleFollowUp(rawInput: {
    orderIds: string[];
    scheduledAt: string;
    note?: string;
    changeStatusTo?: 'on_hold' | 'scheduled' | null;
}): Promise<{ success: boolean; count: number; error?: string }> {
    const admin = await verifyAdminAuth();
    const input = sanitizeNoSql(rawInput);

    if (!Array.isArray(input.orderIds) || input.orderIds.length === 0) {
        return { success: false, count: 0, error: 'No orders selected' };
    }

    const scheduledDate = new Date(input.scheduledAt);
    if (isNaN(scheduledDate.getTime())) {
        return { success: false, count: 0, error: 'Invalid scheduled date and time' };
    }

    await connectToDatabase();
    let updatedCount = 0;

    for (const id of input.orderIds) {
        if (!mongoose.Types.ObjectId.isValid(id)) continue;
        const res = await scheduleOrderFollowUp({
            orderId: id,
            scheduledAt: input.scheduledAt,
            note: input.note,
            changeStatusTo: input.changeStatusTo,
        });
        if (res.success) updatedCount++;
    }

    return { success: true, count: updatedCount };
}

// ============================================================================
// PARCEL QR SCANNING, COURIER HANDOVER & RETURN INTAKE
// ============================================================================

export interface ScannedParcelResult {
    found: boolean;
    order?: AdminOrderListItem;
    matchedCode?: string;
    extractedCode?: string;
    error?: string;
}

export async function scanParcelLookup(rawCode: string): Promise<ScannedParcelResult> {
    await verifyAdminAuth();
    if (!rawCode || typeof rawCode !== 'string') {
        return { found: false, error: 'Empty scan code' };
    }

    const candidates = extractParcelScanCandidates(rawCode);
    if (candidates.length === 0) return { found: false, error: 'Empty code' };

    await connectToDatabase();

    const orClauses: Record<string, unknown>[] = [];
    for (const candidate of candidates) {
        const ciRegex = { $regex: `^${escapeRegex(candidate)}$`, $options: 'i' };
        orClauses.push(
            { orderNumber: candidate },
            { orderNumber: ciRegex },
            { trackingNumber: candidate },
            { trackingNumber: ciRegex },
            { 'courier.consignmentId': candidate },
            { 'courier.consignmentId': ciRegex }
        );
        if (mongoose.Types.ObjectId.isValid(candidate)) {
            orClauses.push({ _id: new mongoose.Types.ObjectId(candidate) });
        }
    }

    const orderDoc = await Order.findOne({
        isDeleted: { $ne: true },
        $or: orClauses,
    }).lean();

    if (!orderDoc) {
        return {
            found: false,
            extractedCode: candidates[0],
            error: `No order found matching code: "${candidates[0]}"`,
        };
    }

    return {
        found: true,
        matchedCode: candidates[0],
        order: mapRawOrderToListItem(orderDoc as unknown as RawOrderDoc),
    };
}

export async function handoverParcelScan(rawInput: {
    orderId: string;
    courierProvider?: string;
}): Promise<{ success: boolean; error?: string; order?: AdminOrderListItem; alreadyShipped?: boolean }> {
    const admin = await verifyAdminAuth();
    const input = sanitizeNoSql(rawInput);

    if (!mongoose.Types.ObjectId.isValid(input.orderId)) {
        return { success: false, error: 'Invalid order ID' };
    }

    await connectToDatabase();
    const order = await Order.findById(input.orderId);
    if (!order) {
        return { success: false, error: 'Order not found' };
    }

    if (order.status === 'shipped' || order.status === 'in_transit') {
        return {
            success: true,
            alreadyShipped: true,
            order: mapRawOrderToListItem(order as unknown as RawOrderDoc),
        };
    }

    const validInitialStatuses = ['confirmed', 'processing', 'pending', 'on_hold', 'scheduled'];
    if (!validInitialStatuses.includes(order.status)) {
        return {
            success: false,
            error: `Order #${order.orderNumber} is in "${order.status}" status and cannot be handed over. Only confirmed or processing orders can be dispatched.`,
        };
    }

    let courierDirty = false;
    if (!order.courier && input.courierProvider) {
        order.courier = {
            provider: input.courierProvider as 'steadfast' | 'pathao' | 'redx' | 'carrybee',
            consignmentId: null,
            status: 'picked',
            rawStatus: 'Picked Up (POS Scan)',
            environment: 'live',
            needsReview: false,
            bookedAt: new Date(),
            lastSyncedAt: new Date(),
            codAmount: order.total,
            courierCharge: null,
        };
        courierDirty = true;
    } else if (order.courier) {
        if (input.courierProvider && !order.courier.provider) {
            order.courier.provider = input.courierProvider as 'steadfast' | 'pathao' | 'redx' | 'carrybee';
            courierDirty = true;
        }
        if (!order.courier.status || ['booked', 'pending', 'accepted'].includes(order.courier.status)) {
            order.courier.status = 'picked';
            order.courier.rawStatus = 'Picked Up (POS Scan)';
            order.courier.lastSyncedAt = new Date();
            courierDirty = true;
        }
    }
    if (courierDirty) {
        await order.save();
    }

    const resolvedProvider = order.courier?.provider || input.courierProvider || 'Courier';
    const actor = { userId: admin.userId, name: admin.name, isSystem: false };
    const handoffNote = `Courier Handover QR scan by ${admin.name} (${resolvedProvider})`;

    // Step cleanly through intermediate state machine transitions so pending/on_hold/scheduled/confirmed orders succeed
    if (['pending', 'on_hold', 'scheduled'].includes(order.status)) {
        const resConfirm = await updateOrderStatusInternal(
            input.orderId,
            'confirmed',
            `Auto-confirmed during handover QR scan by ${admin.name}`,
            actor,
            { skipNotification: true, skipHandledIncrement: true, skipStorefrontSync: true }
        );
        if (resConfirm.error) return { success: false, error: resConfirm.error };

        const resProc = await updateOrderStatusInternal(
            input.orderId,
            'processing',
            `Moved to processing during handover QR scan by ${admin.name}`,
            actor,
            { skipNotification: true, skipHandledIncrement: true, skipStorefrontSync: true }
        );
        if (resProc.error) return { success: false, error: resProc.error };
    } else if (order.status === 'confirmed') {
        const resProc = await updateOrderStatusInternal(
            input.orderId,
            'processing',
            `Moved to processing during handover QR scan by ${admin.name}`,
            actor,
            { skipNotification: true, skipHandledIncrement: true, skipStorefrontSync: true }
        );
        if (resProc.error) return { success: false, error: resProc.error };
    }

    const updateRes = await updateOrderStatusInternal(
        input.orderId,
        'shipped',
        handoffNote,
        actor
    );

    if (updateRes.error) {
        return { success: false, error: updateRes.error };
    }

    const fresh = await Order.findById(input.orderId).lean();
    return {
        success: true,
        order: mapRawOrderToListItem(fresh as unknown as RawOrderDoc),
    };
}

export async function linkAndHandoverParcelScan(rawInput: {
    consignmentCode: string;
    orderNumberOrId: string;
    courierProvider?: string;
}): Promise<{ success: boolean; error?: string; order?: AdminOrderListItem; alreadyShipped?: boolean }> {
    const admin = await verifyAdminAuth();
    const input = sanitizeNoSql(rawInput);

    const consignmentCandidates = extractParcelScanCandidates(input.consignmentCode);
    const consignmentId = consignmentCandidates[0];
    if (!consignmentId) {
        return { success: false, error: 'Missing scanned consignment code.' };
    }

    const targetCandidates = extractParcelScanCandidates(input.orderNumberOrId);
    if (targetCandidates.length === 0) {
        return { success: false, error: 'Please enter a ValleyCentia order number (e.g. VC-2911-713859).' };
    }

    await connectToDatabase();

    const orClauses: Record<string, unknown>[] = [];
    for (const candidate of targetCandidates) {
        const ciRegex = { $regex: `^${escapeRegex(candidate)}$`, $options: 'i' };
        orClauses.push(
            { orderNumber: candidate },
            { orderNumber: ciRegex },
            { trackingNumber: candidate },
            { trackingNumber: ciRegex }
        );
        if (mongoose.Types.ObjectId.isValid(candidate)) {
            orClauses.push({ _id: new mongoose.Types.ObjectId(candidate) });
        }
    }

    const order = await Order.findOne({
        isDeleted: { $ne: true },
        $or: orClauses,
    });

    if (!order) {
        return { success: false, error: `No ValleyCentia order found matching "${targetCandidates[0]}".` };
    }

    const eligibleStatuses = ['confirmed', 'processing', 'pending', 'on_hold', 'scheduled', 'shipped', 'in_transit'];
    if (!eligibleStatuses.includes(order.status)) {
        return {
            success: false,
            error: `Order #${order.orderNumber} is in "${order.status}" status and cannot be linked for dispatch.`,
        };
    }

    // Prevent overwriting or duplicating a consignment ID that belongs to a different active order
    const conflicting = await Order.findOne({
        _id: { $ne: order._id },
        isDeleted: { $ne: true },
        'courier.consignmentId': { $regex: `^${escapeRegex(consignmentId)}$`, $options: 'i' },
    })
        .select('orderNumber')
        .lean();

    if (conflicting) {
        return {
            success: false,
            error: `Consignment "${consignmentId}" is already linked to Order #${conflicting.orderNumber}.`,
        };
    }

    const resolvedProvider = (input.courierProvider || order.courier?.provider || 'pathao') as
        | 'steadfast'
        | 'pathao'
        | 'redx'
        | 'carrybee';

    order.courier = {
        provider: resolvedProvider,
        consignmentId,
        status: 'picked',
        rawStatus: 'Picked Up (POS Scan)',
        environment: order.courier?.environment || 'live',
        needsReview: false,
        bookedAt: order.courier?.bookedAt || new Date(),
        lastSyncedAt: new Date(),
        codAmount: order.courier?.codAmount ?? order.total,
        courierCharge: order.courier?.courierCharge ?? null,
    };

    if (resolvedProvider === 'pathao' && !order.trackingUrl) {
        order.trackingUrl = buildPathaoTrackingUrl(consignmentId);
    }

    order.activity = order.activity || [];
    order.activity.push({
        type: 'note',
        by: admin.name,
        note: `Linked POS/Consignment barcode ${consignmentId} (${resolvedProvider}) during parcel handover scan.`,
        at: new Date(),
    });

    await order.save();

    return handoverParcelScan({
        orderId: String(order._id),
        courierProvider: resolvedProvider,
    });
}

export async function returnIntakeScan(rawInput: {
    orderId: string;
    conditionNote?: string;
}): Promise<{ success: boolean; error?: string; order?: AdminOrderListItem }> {
    const admin = await verifyAdminAuth();
    const input = sanitizeNoSql(rawInput);

    if (!mongoose.Types.ObjectId.isValid(input.orderId)) {
        return { success: false, error: 'Invalid order ID' };
    }

    await connectToDatabase();
    const order = await Order.findOne({ _id: input.orderId, isDeleted: { $ne: true } });
    if (!order) {
        return { success: false, error: 'Order not found' };
    }

    const note = input.conditionNote?.trim() || 'Good condition / Intact package';
    if (order.status === 'courier_hold' || order.status === 'return_requested') {
        const prepRes = await updateOrderStatusInternal(
            input.orderId,
            'returning',
            `Moved to returning prior to return intake scan by ${admin.name}`,
            { userId: admin.userId, name: admin.name, isSystem: false }
        );
        if (prepRes.error) {
            return { success: false, error: prepRes.error };
        }
    }

    const updateRes = await updateOrderStatusInternal(
        input.orderId,
        'return_received',
        `Return intake QR scan by ${admin.name}. Package condition: ${note}`,
        { userId: admin.userId, name: admin.name, isSystem: false }
    );

    if (updateRes.error) {
        return { success: false, error: updateRes.error };
    }

    const fresh = await Order.findById(input.orderId).lean();
    return {
        success: true,
        order: mapRawOrderToListItem(fresh as unknown as RawOrderDoc),
    };
}

export async function flagMissingReturns(rawInput: {
    orderIds: string[];
    reason?: string;
}): Promise<{ success: boolean; count: number; error?: string }> {
    const admin = await verifyAdminAuth();
    const input = sanitizeNoSql(rawInput);

    if (!Array.isArray(input.orderIds) || input.orderIds.length === 0) {
        return { success: false, count: 0, error: 'No orders selected' };
    }

    await connectToDatabase();
    let count = 0;
    let lastError: string | undefined;
    const reasonText = input.reason?.trim() || 'Courier did not return parcel within standard return SLA';

    for (const id of input.orderIds) {
        if (!mongoose.Types.ObjectId.isValid(id)) continue;
        const ord = await Order.findOne({ _id: id, isDeleted: { $ne: true } }).select('status').lean();
        if (ord && (ord.status === 'courier_hold' || ord.status === 'return_requested')) {
            const prepRes = await updateOrderStatusInternal(
                id,
                'returning',
                `Moved to returning before flagging missing return by ${admin.name}`,
                { userId: admin.userId, name: admin.name, isSystem: false }
            );
            if (prepRes.error) {
                lastError = prepRes.error;
                continue;
            }
        }
        const res = await updateOrderStatusInternal(
            id,
            'return_missing',
            `Flagged as Missing Return by ${admin.name}: ${reasonText}`,
            { userId: admin.userId, name: admin.name, isSystem: false }
        );
        if (!res.error) {
            count++;
        } else {
            lastError = res.error;
        }
    }

    if (count === 0) {
        return { success: false, count: 0, error: lastError || 'Could not flag selected return(s) as missing' };
    }
    return { success: true, count };
}

export interface ExpectedReturnItem {
    id: string;
    orderNumber: string;
    customerName: string;
    customerPhone: string;
    courierProvider: string | null;
    consignmentId: string | null;
    trackingNumber: string | null;
    totalAmount: number;
    status: string;
    daysInReturn: number;
    returnedAt: string;
}

export async function getExpectedReturns(): Promise<ExpectedReturnItem[]> {
    await verifyAdminAuth();
    await connectToDatabase();

    const orders = await Order.find({
        isDeleted: { $ne: true },
        status: { $in: ['returning', 'courier_hold', 'return_requested'] },
    })
        .sort({ updatedAt: 1 })
        .limit(100)
        .lean();

    const now = Date.now();
    return (orders as unknown as RawOrderDoc[]).map(o => {
        const lastUpdated = o.updatedAt ? new Date(o.updatedAt).getTime() : (o.createdAt ? new Date(o.createdAt).getTime() : now);
        const daysInReturn = Math.max(0, Math.floor((now - lastUpdated) / (1000 * 60 * 60 * 24)));

        return {
            id: String(o._id),
            orderNumber: o.orderNumber,
            customerName: o.shippingName || 'Customer',
            customerPhone: o.shippingPhone || '',
            courierProvider: o.courier?.provider || null,
            consignmentId: o.courier?.consignmentId || null,
            trackingNumber: o.trackingNumber || null,
            totalAmount: o.total || 0,
            status: o.status,
            daysInReturn,
            returnedAt: new Date(lastUpdated).toISOString(),
        };
    });
}

export async function getProcessingOrdersForScan(): Promise<ProcessingScanOrderItem[]> {
    await verifyAdminAuth();
    await connectToDatabase();

    const orders = await Order.find({
        isDeleted: { $ne: true },
        status: 'processing',
    })
        .sort({ updatedAt: -1 })
        .limit(500)
        .lean();

    return (orders as unknown as RawOrderDoc[]).map((o) => {
        const itemCount = Array.isArray(o.orderItems)
            ? o.orderItems.reduce((sum: number, item) => sum + (Number(item?.quantity) || 1), 0)
            : 0;
        const updatedAtSource = o.updatedAt || o.createdAt || new Date();

        return {
            id: String(o._id),
            orderNumber: o.orderNumber,
            customerName: o.shippingName || 'Customer',
            customerPhone: o.shippingPhone || '',
            destination: o.shippingCity || o.shippingAddressLine1 || 'Dhaka',
            courierProvider: o.courier?.provider || null,
            consignmentId: o.courier?.consignmentId || null,
            trackingNumber: o.trackingNumber || null,
            totalAmount: Number(o.total) || 0,
            itemCount,
            updatedAt: new Date(updatedAtSource).toISOString(),
            scanned: false,
        };
    });
}

// ============================================================================
// MULTI-COURIER HISTORY & FRAUD GUARD ACTIONS
// ============================================================================

export async function getMultiCourierReportAction(phone: string): Promise<{ success: boolean; report?: MultiCourierReport; error?: string }> {
    await verifyAdminAuth();
    if (!phone || !phone.trim()) {
        return { success: false, error: 'Phone number is required' };
    }
    try {
        const report = await getMultiCourierHistory(phone);
        return { success: true, report };
    } catch (err) {
        console.error('Failed to get multi-courier history:', err);
        return { success: false, error: err instanceof Error ? err.message : 'Failed to query courier history' };
    }
}

// ============================================================================
// ORDER GUARD & ABUSE BLOCKLIST ACTIONS
// ============================================================================

export interface BlockedEntityItem {
    id: string;
    type: string;
    value: string;
    action: string;
    reason: string;
    notes?: string;
    addedBy: string;
    hitCount: number;
    lastHitAt?: string | null;
    expiresAt?: string | null;
    isActive: boolean;
    createdAt: string;
}

export async function getBlockedEntitiesList(params: {
    search?: string;
    type?: string;
    activeOnly?: boolean;
    limit?: number;
}): Promise<BlockedEntityItem[]> {
    await verifyAdminAuth();
    await connectToDatabase();

    const query: Record<string, unknown> = {};

    if (params.activeOnly) {
        query.isActive = true;
    }

    if (params.type && params.type !== 'all') {
        query.type = sanitizeNoSql(params.type);
    }

    if (params.search && params.search.trim()) {
        const s = escapeRegex(String(sanitizeNoSql(params.search.trim())));
        query.$or = [
            { value: { $regex: s, $options: 'i' } },
            { reason: { $regex: s, $options: 'i' } },
            { notes: { $regex: s, $options: 'i' } },
        ];
    }

    const docs = await BlockedEntity.find(query)
        .sort({ createdAt: -1 })
        .limit(params.limit || 100)
        .lean();

    return docs.map(d => ({
        id: String(d._id),
        type: d.type,
        value: d.value,
        action: d.action,
        reason: d.reason,
        notes: d.notes,
        addedBy: d.addedBy,
        hitCount: d.hitCount || 0,
        lastHitAt: d.lastHitAt ? new Date(d.lastHitAt).toISOString() : null,
        expiresAt: d.expiresAt ? new Date(d.expiresAt).toISOString() : null,
        isActive: d.isActive !== false,
        createdAt: new Date(d.createdAt).toISOString(),
    }));
}

export async function addBlockedEntityAction(payload: {
    type: 'phone' | 'ip' | 'device' | 'postal_code';
    value: string;
    action: 'block' | 'hold' | 'otp_required';
    reason: string;
    notes?: string;
    expiresDays?: number | null;
}): Promise<{ success: boolean; id?: string; error?: string }> {
    const admin = await verifyAdminAuth();
    await connectToDatabase();

    let cleanVal = sanitizeNoSql(payload.value?.trim() || '');
    if (!cleanVal) {
        return { success: false, error: 'Target value is required' };
    }
    if (payload.type === 'phone') {
        cleanVal = normalizeBdPhone(cleanVal) || cleanVal;
    }

    let expiresAt: Date | null = null;
    if (typeof payload.expiresDays === 'number' && payload.expiresDays > 0) {
        expiresAt = new Date(Date.now() + payload.expiresDays * 24 * 60 * 60 * 1000);
    }

    try {
        const doc = await BlockedEntity.findOneAndUpdate(
            { type: payload.type, value: cleanVal },
            {
                type: payload.type,
                value: cleanVal,
                action: payload.action,
                reason: sanitizeNoSql(payload.reason?.trim() || 'Manual admin block'),
                notes: sanitizeNoSql(payload.notes?.trim() || ''),
                addedBy: admin.name || 'Admin',
                isActive: true,
                expiresAt,
            },
            { upsert: true, new: true }
        );

        revalidatePath('/admin/guard');
        return { success: true, id: String(doc._id) };
    } catch (err) {
        console.error('Failed to add blocked entity:', err);
        return { success: false, error: err instanceof Error ? err.message : 'Database error' };
    }
}

export async function toggleBlockedEntityAction(id: string, isActive: boolean): Promise<{ success: boolean; error?: string }> {
    await verifyAdminAuth();
    if (!mongoose.Types.ObjectId.isValid(id)) {
        return { success: false, error: 'Invalid block rule ID' };
    }
    await connectToDatabase();

    try {
        await BlockedEntity.findByIdAndUpdate(id, { isActive: Boolean(isActive) });
        revalidatePath('/admin/guard');
        return { success: true };
    } catch {
        return { success: false, error: 'Failed to toggle status' };
    }
}

export async function deleteBlockedEntityAction(id: string): Promise<{ success: boolean; error?: string }> {
    await verifyAdminAuth();
    if (!mongoose.Types.ObjectId.isValid(id)) {
        return { success: false, error: 'Invalid block rule ID' };
    }
    await connectToDatabase();

    try {
        await BlockedEntity.findByIdAndDelete(id);
        revalidatePath('/admin/guard');
        return { success: true };
    } catch {
        return { success: false, error: 'Failed to delete block rule' };
    }
}

export async function quickBlockOrderEntityAction(payload: {
    orderId: string;
    blockType: 'phone' | 'ip';
    reason: string;
}): Promise<{ success: boolean; error?: string }> {
    const admin = await verifyAdminAuth();
    const cleanPayload = sanitizeNoSql(payload);
    if (!cleanPayload.orderId || !mongoose.Types.ObjectId.isValid(cleanPayload.orderId)) {
        return { success: false, error: 'Invalid order ID' };
    }
    await connectToDatabase();

    const order = await Order.findById(cleanPayload.orderId).lean();
    if (!order) {
        return { success: false, error: 'Order not found' };
    }

    let targetValue = '';
    if (cleanPayload.blockType === 'phone') {
        targetValue = order.shippingPhone || '';
    } else if (cleanPayload.blockType === 'ip') {
        targetValue = (order as unknown as { meta?: { ip?: string }; fraudMeta?: { ip?: string } }).meta?.ip
            || (order as unknown as { fraudMeta?: { ip?: string } }).fraudMeta?.ip
            || '';
    }

    if (!targetValue) {
        return { success: false, error: `Order has no recorded ${cleanPayload.blockType}` };
    }

    const res = await addBlockedEntityAction({
        type: cleanPayload.blockType,
        value: targetValue,
        action: 'block',
        reason: cleanPayload.reason || `Blacklisted from order #${order.orderNumber}`,
        notes: `Blocked by ${admin.name} via Order Command Center`,
    });

    if (res.success) {
        // Also place the current order on hold if currently pending/confirmed
        if (order.status === 'pending' || order.status === 'confirmed') {
            await updateOrderStatusInternal(
                cleanPayload.orderId,
                'on_hold',
                `Auto-held: ${cleanPayload.blockType.toUpperCase()} ${targetValue} added to blocklist`,
                { userId: admin.userId, name: admin.name, isSystem: false }
            );
        }
    }

    return res;
}

export interface OrderGuardOverviewStats {
    activeBlockedPhones: number;
    activeBlockedIps: number;
    totalBlockedEntities: number;
    totalInterceptedAttempts: number;
    heldOrdersCount: number;
}

export async function getOrderGuardOverviewStats(): Promise<OrderGuardOverviewStats> {
    await verifyAdminAuth();
    await connectToDatabase();

    const [phoneCount, ipCount, totalEntities, totalIntercepted, heldOrders] = await Promise.all([
        BlockedEntity.countDocuments({ type: 'phone', isActive: true }),
        BlockedEntity.countDocuments({ type: 'ip', isActive: true }),
        BlockedEntity.countDocuments({ isActive: true }),
        BlockedEntity.aggregate([{ $group: { _id: null, total: { $sum: '$hitCount' } } }]),
        Order.countDocuments({ isDeleted: { $ne: true }, status: 'on_hold' }),
    ]);

    return {
        activeBlockedPhones: phoneCount,
        activeBlockedIps: ipCount,
        totalBlockedEntities: totalEntities,
        totalInterceptedAttempts: totalIntercepted[0]?.total || 0,
        heldOrdersCount: heldOrders,
    };
}

export async function getOrderGuardSettingsAction(): Promise<OrderGuardConfig> {
    await verifyAdminAuth();
    return getOrderGuardConfig();
}

export async function updateOrderGuardSettingsAction(updates: Partial<OrderGuardConfig>): Promise<{ success: boolean; config?: OrderGuardConfig; error?: string }> {
    await verifyAdminAuth();
    try {
        const updated = await updateOrderGuardConfig(updates);
        revalidatePath('/admin/guard');
        return { success: true, config: updated };
    } catch (err) {
        return { success: false, error: 'Failed to update settings' };
    }
}

// ============================================================================
// COURIER SHIPMENTS TRACKING & LIVE PRODUCT STATUS ACTIONS
// ============================================================================

export interface CourierShipmentProduct {
    id: string;
    name: string;
    image: string | null;
    size: string | null;
    sku: string | null;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
}

export interface CourierShipmentItem {
    orderId: string;
    orderNumber: string;
    orderStatus: string;
    customer: {
        name: string | null;
        phone: string | null;
        city: string | null;
        address: string | null;
    };
    products: CourierShipmentProduct[];
    itemsCount: number;
    totalAmount: number;
    courier: {
        provider: 'pathao' | 'steadfast' | 'redx' | 'carrybee' | null;
        consignmentId: string | null;
        status: string | null;
        rawStatus: string | null;
        environment: 'live' | 'sandbox' | 'mock' | null;
        needsReview: boolean;
        bookedAt: string | null;
        lastSyncedAt: string | null;
        codAmount: number | null;
        courierCharge: number | null;
        trackingCode: string | null;
        trackingUrl: string | null;
    };
    latestEvent?: {
        rawStatus: string;
        normalizedStatus: string;
        suggestedOrderStatus: string;
        receivedAt: string;
    } | null;
}

export interface GetCourierShipmentsParams {
    provider?: 'all' | 'pathao' | 'steadfast' | 'redx' | 'carrybee';
    state?: 'all' | 'pending' | 'in_transit' | 'delivered' | 'returning' | 'review';
    search?: string;
    page?: number;
    limit?: number;
}

export interface GetCourierShipmentsResult {
    shipments: CourierShipmentItem[];
    total: number;
    page: number;
    pages: number;
    counts: {
        all: number;
        pathao: number;
        steadfast: number;
        redx: number;
        carrybee: number;
        pendingPickup: number;
        inTransit: number;
        delivered: number;
        returning: number;
        needsReview: number;
    };
    providerConfigs: {
        pathao: {
            configured: boolean;
            isCommerce: boolean;
            env: string;
            storeId?: number;
            baseUrl: string;
        };
        steadfast: {
            configured: boolean;
            isMock: boolean;
        };
        redx: {
            configured: boolean;
            isMock: boolean;
        };
        carrybee: {
            configured: boolean;
            isMock: boolean;
        };
    };
}

export async function getCourierShipments(rawParams: GetCourierShipmentsParams = {}): Promise<GetCourierShipmentsResult> {
    await verifyAdminAuth();
    await connectToDatabase();
    const params = sanitizeNoSql(rawParams);

    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(100, Math.max(10, Number(params.limit) || 25));
    const skip = (page - 1) * limit;

    const query: Record<string, unknown> = {
        isDeleted: { $ne: true },
    };
    const andGroups: Record<string, unknown>[] = [
        {
            $or: [
                { 'courier.consignmentId': { $ne: null, $exists: true } },
                { 'courier.provider': { $ne: null, $exists: true } },
                { status: { $in: ['confirmed', 'processing', 'shipped', 'delivered', 'partial_delivered', 'partial_return', 'paid_return', 'returning', 'return_received'] } },
            ],
        },
    ];

    if (params.provider && params.provider !== 'all') {
        query['courier.provider'] = params.provider;
    }

    if (params.state && params.state !== 'all') {
        switch (params.state) {
            case 'pending':
                andGroups.push({
                    $or: [
                        { 'courier.status': { $in: ['pending', 'pickup_requested', 'accepted'] } },
                        { status: { $in: ['confirmed', 'processing'] } },
                    ],
                });
                break;
            case 'in_transit':
                andGroups.push({
                    $or: [
                        { 'courier.status': { $in: ['in_transit', 'shipped'] } },
                        { status: 'shipped' },
                    ],
                });
                break;
            case 'delivered':
                andGroups.push({
                    $or: [
                        { 'courier.status': { $in: ['delivered', 'partial_delivered'] } },
                        { status: { $in: ['delivered', 'partial_delivered'] } },
                    ],
                });
                break;
            case 'returning':
                andGroups.push({
                    $or: [
                        { 'courier.status': { $in: ['returning', 'return_received', 'partial_return', 'paid_return', 'cancelled'] } },
                        { status: { $in: ['returning', 'return_received', 'partial_return', 'paid_return'] } },
                    ],
                });
                break;
            case 'review':
                query['courier.needsReview'] = true;
                break;
        }
    }

    if (params.search && params.search.trim()) {
        const term = params.search.trim();
        const escaped = escapeRegex(term);
        const digits = term.replace(/\D/g, '');

        const orSearch: Record<string, unknown>[] = [
            { orderNumber: { $regex: escaped, $options: 'i' } },
            { shippingName: { $regex: escaped, $options: 'i' } },
            { 'courier.consignmentId': { $regex: escaped, $options: 'i' } },
            { trackingNumber: { $regex: escaped, $options: 'i' } },
            { 'orderItems.productName': { $regex: escaped, $options: 'i' } },
        ];
        if (digits.length >= 3) {
            orSearch.push({ shippingPhone: { $regex: digits, $options: 'i' } });
        }
        andGroups.push({ $or: orSearch });
    }

    query.$and = andGroups;

    const [orders, total, allBookedCount, pathaoCount, steadfastCount, redxCount, carrybeeCount, pendingCount, inTransitCount, deliveredCount, returningCount, reviewCount] = await Promise.all([
        Order.find(query)
            .sort({ 'courier.lastSyncedAt': -1, updatedAt: -1, createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .select({
                orderNumber: 1,
                status: 1,
                total: 1,
                shippingName: 1,
                shippingPhone: 1,
                shippingCity: 1,
                shippingAddressLine1: 1,
                courier: 1,
                trackingNumber: 1,
                trackingUrl: 1,
                orderItems: 1,
                createdAt: 1,
                updatedAt: 1,
            })
            .lean(),
        Order.countDocuments(query),
        Order.countDocuments({ isDeleted: { $ne: true }, 'courier.consignmentId': { $ne: null } }),
        Order.countDocuments({ isDeleted: { $ne: true }, 'courier.provider': 'pathao' }),
        Order.countDocuments({ isDeleted: { $ne: true }, 'courier.provider': 'steadfast' }),
        Order.countDocuments({ isDeleted: { $ne: true }, 'courier.provider': 'redx' }),
        Order.countDocuments({ isDeleted: { $ne: true }, 'courier.provider': 'carrybee' }),
        Order.countDocuments({
            isDeleted: { $ne: true },
            $or: [
                { 'courier.status': { $in: ['pending', 'pickup_requested', 'accepted'] } },
                { status: { $in: ['confirmed', 'processing'] } },
            ],
        }),
        Order.countDocuments({
            isDeleted: { $ne: true },
            $or: [
                { 'courier.status': { $in: ['in_transit', 'shipped'] } },
                { status: 'shipped' },
            ],
        }),
        Order.countDocuments({
            isDeleted: { $ne: true },
            $or: [
                { 'courier.status': { $in: ['delivered', 'partial_delivered'] } },
                { status: { $in: ['delivered', 'partial_delivered'] } },
            ],
        }),
        Order.countDocuments({
            isDeleted: { $ne: true },
            $or: [
                { 'courier.status': { $in: ['returning', 'return_received', 'partial_return', 'paid_return', 'cancelled'] } },
                { status: { $in: ['returning', 'return_received', 'partial_return', 'paid_return'] } },
            ],
        }),
        Order.countDocuments({ isDeleted: { $ne: true }, 'courier.needsReview': true }),
    ]);

    // Fetch latest CourierEvents for these orders in one batch
    const orderIds = orders.map((o: any) => o._id);
    const latestEvents = await CourierEvent.aggregate([
        { $match: { orderId: { $in: orderIds } } },
        { $sort: { receivedAt: -1 } },
        {
            $group: {
                _id: '$orderId',
                rawStatus: { $first: '$rawStatus' },
                normalizedStatus: { $first: '$normalizedStatus' },
                suggestedOrderStatus: { $first: '$suggestedOrderStatus' },
                receivedAt: { $first: '$receivedAt' },
            },
        },
    ]);
    const eventMap = new Map(latestEvents.map((e: any) => [String(e._id), e]));

    const pathaoConfig = getPathaoConfig();
    const steadfastStatus = getProviderStatus('steadfast');
    const redxStatus = getProviderStatus('redx');
    const carrybeeStatus = getProviderStatus('carrybee');

    const shipments: CourierShipmentItem[] = orders.map((o: any) => {
        const ev = eventMap.get(String(o._id));
        const courierData = o.courier || {};

        return {
            orderId: String(o._id),
            orderNumber: o.orderNumber,
            orderStatus: o.status,
            customer: {
                name: o.shippingName || null,
                phone: o.shippingPhone || null,
                city: o.shippingCity || null,
                address: o.shippingAddressLine1 || null,
            },
            products: (o.orderItems || []).map((item: any) => ({
                id: String(item._id || item.productId || ''),
                name: item.productName || 'Unknown Product',
                image: item.productImage || null,
                size: item.sizeLabel || null,
                sku: item.skuSuffix || null,
                quantity: item.quantity || 1,
                unitPrice: item.unitPrice || 0,
                totalPrice: item.totalPrice || 0,
            })),
            itemsCount: (o.orderItems || []).reduce((acc: number, cur: any) => acc + (cur.quantity || 1), 0),
            totalAmount: o.total || 0,
            courier: {
                provider: courierData.provider || null,
                consignmentId: courierData.consignmentId || null,
                status: courierData.status || null,
                rawStatus: courierData.rawStatus || null,
                environment: courierData.environment || null,
                needsReview: Boolean(courierData.needsReview),
                bookedAt: courierData.bookedAt ? new Date(courierData.bookedAt).toISOString() : null,
                lastSyncedAt: courierData.lastSyncedAt ? new Date(courierData.lastSyncedAt).toISOString() : null,
                codAmount: courierData.codAmount || null,
                courierCharge: courierData.courierCharge || null,
                trackingCode: o.trackingNumber || courierData.consignmentId || null,
                trackingUrl: o.trackingUrl || (courierData.provider === 'pathao' && courierData.consignmentId ? `https://pathao.com/courier/tracking/?consignment_id=${courierData.consignmentId}` : null),
            },
            latestEvent: ev ? {
                rawStatus: ev.rawStatus,
                normalizedStatus: ev.normalizedStatus,
                suggestedOrderStatus: ev.suggestedOrderStatus,
                receivedAt: ev.receivedAt ? new Date(ev.receivedAt).toISOString() : '',
            } : null,
        };
    });

    return {
        shipments,
        total,
        page,
        pages: Math.ceil(total / limit) || 1,
        counts: {
            all: allBookedCount,
            pathao: pathaoCount,
            steadfast: steadfastCount,
            redx: redxCount,
            carrybee: carrybeeCount,
            pendingPickup: pendingCount,
            inTransit: inTransitCount,
            delivered: deliveredCount,
            returning: returningCount,
            needsReview: reviewCount,
        },
        providerConfigs: {
            pathao: {
                configured: Boolean(pathaoConfig.accessToken || (pathaoConfig.clientId && pathaoConfig.clientSecret)),
                isCommerce: pathaoConfig.baseUrl.includes('commerce-api.pathao.com') || Boolean(pathaoConfig.accessToken),
                env: pathaoConfig.env,
                storeId: pathaoConfig.storeId,
                baseUrl: pathaoConfig.baseUrl,
            },
            steadfast: {
                configured: steadfastStatus.isAvailable,
                isMock: steadfastStatus.environment === 'mock',
            },
            redx: {
                configured: redxStatus.isAvailable,
                isMock: redxStatus.environment === 'mock',
            },
            carrybee: {
                configured: carrybeeStatus.isAvailable,
                isMock: carrybeeStatus.environment === 'mock',
            },
        },
    };
}

/**
 * Live Inspect Action: Queries the courier's live API endpoint directly on demand,
 * measures roundtrip latency, and returns the full raw response body for admin diagnostics.
 */
export async function fetchLiveCourierRawResponse(orderId: string): Promise<{
    success: boolean;
    error?: string;
    provider?: string;
    consignmentId?: string;
    orderNumber?: string;
    statusCode?: number;
    latencyMs?: number;
    endpoint?: string;
    method?: string;
    environment?: string;
    rawResponse?: unknown;
    parsedSummary?: {
        orderStatus: string;
        deliveryFee?: number;
        amountToCollect?: number;
        recipientName?: string;
        recipientPhone?: string;
        recipientAddress?: string;
        updatedAt?: string;
        reason?: string;
    };
}> {
    await verifyAdminAuth();
    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(orderId)) {
        return { success: false, error: 'Invalid order ID format' };
    }

    const order = await Order.findById(orderId).lean();
    if (!order) {
        return { success: false, error: 'Order not found' };
    }

    const courier = (order as any).courier;
    if (!courier?.provider || !courier?.consignmentId) {
        return {
            success: false,
            error: 'This order does not have an active courier consignment booked yet.',
            orderNumber: (order as any).orderNumber,
        };
    }

    const provider = courier.provider;
    const consignmentId = String(courier.consignmentId);
    const orderNumber = (order as any).orderNumber;

    if (provider === 'pathao') {
        const config = getPathaoConfig();
        const activeEnv = config.isMock ? 'mock' : (config.env === 'production' ? 'live' : 'sandbox');

        if (config.isMock) {
            return {
                success: true,
                provider: 'pathao',
                consignmentId,
                orderNumber,
                statusCode: 200,
                latencyMs: 42,
                endpoint: `${config.baseUrl}/api/v2/orders/${consignmentId}`,
                method: 'GET',
                environment: 'mock',
                rawResponse: {
                    type: 'success',
                    code: 200,
                    message: 'Mock Pathao Order Info',
                    data: {
                        consignment_id: consignmentId,
                        order_status: courier.status || 'In_Transit',
                        delivery_fee: courier.courierCharge || 110,
                        amount_to_collect: courier.codAmount || (order as any).total,
                        recipient_name: (order as any).shippingName,
                        recipient_phone: (order as any).shippingPhone,
                        recipient_address: (order as any).shippingAddressLine1,
                        updated_at: new Date().toISOString(),
                    },
                },
                parsedSummary: {
                    orderStatus: courier.status || 'In_Transit',
                    deliveryFee: courier.courierCharge || 110,
                    amountToCollect: courier.codAmount || (order as any).total,
                    recipientName: (order as any).shippingName,
                    recipientPhone: (order as any).shippingPhone,
                    recipientAddress: (order as any).shippingAddressLine1,
                    updatedAt: new Date().toISOString(),
                },
            };
        }

        try {
            const token = await (pathaoAdapter as any).getAccessToken(config);
            const endpoint = `${config.baseUrl}/api/v2/orders/${encodeURIComponent(consignmentId)}`;
            const startMs = Date.now();

            const res = await fetch(endpoint, {
                method: 'GET',
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'application/json',
                },
                cache: 'no-store',
            });

            const latencyMs = Date.now() - startMs;
            let data: any = {};
            try {
                data = await res.json();
            } catch {
                data = { rawText: 'Non-JSON response received' };
            }

            const rawData = data.data || data;
            const orderStatus = rawData?.order_status || rawData?.order_status_slug || data.order_status || (res.ok ? 'accepted' : 'unknown');

            return {
                success: res.ok,
                provider: 'pathao',
                consignmentId,
                orderNumber,
                statusCode: res.status,
                latencyMs,
                endpoint,
                method: 'GET',
                environment: activeEnv,
                rawResponse: data,
                parsedSummary: {
                    orderStatus,
                    deliveryFee: Number(rawData?.delivery_fee || rawData?.delivery_charge) || 110,
                    amountToCollect: Number(rawData?.amount_to_collect || rawData?.price) || 0,
                    recipientName: rawData?.recipient_name || (order as any).shippingName,
                    recipientPhone: rawData?.recipient_phone || (order as any).shippingPhone,
                    recipientAddress: rawData?.recipient_address || (order as any).shippingAddressLine1,
                    updatedAt: rawData?.updated_at || rawData?.created_at || new Date().toISOString(),
                    reason: rawData?.reason || data.message || undefined,
                },
            };
        } catch (fetchErr: any) {
            return {
                success: false,
                provider: 'pathao',
                consignmentId,
                orderNumber,
                statusCode: 500,
                latencyMs: 0,
                endpoint: `${config.baseUrl}/api/v2/orders/${encodeURIComponent(consignmentId)}`,
                method: 'GET',
                environment: activeEnv,
                error: `Network error connecting to Pathao Commerce: ${fetchErr?.message || String(fetchErr)}`,
            };
        }
    }

    // Fallback for other providers: Steadfast, RedX, Carrybee
    try {
        const adapter = getCourierAdapter(provider);
        const startMs = Date.now();
        const statusRes = await adapter.getStatus(consignmentId);
        const latencyMs = Date.now() - startMs;

        return {
            success: true,
            provider,
            consignmentId,
            orderNumber,
            statusCode: 200,
            latencyMs,
            endpoint: `https://${provider}-gateway/check-status`,
            method: 'GET',
            environment: statusRes.environment,
            rawResponse: statusRes.rawResponse || statusRes,
            parsedSummary: {
                orderStatus: statusRes.status,
                deliveryFee: statusRes.deliveryFee,
                amountToCollect: statusRes.collectedAmount,
                updatedAt: statusRes.lastUpdated ? new Date(statusRes.lastUpdated).toISOString() : new Date().toISOString(),
            },
        };
    } catch (err: any) {
        return {
            success: false,
            provider,
            consignmentId,
            orderNumber,
            statusCode: 500,
            error: err?.message || String(err),
        };
    }
}

/**
 * Diagnostic Console Ping: Tests live connectivity against any courier endpoint
 * without needing an existing order.
 */
export async function testCourierEndpointPing(provider: string, targetAction: 'warehouses' | 'balance' | 'track', queryParam?: string): Promise<{
    success: boolean;
    provider: string;
    action: string;
    statusCode: number;
    latencyMs: number;
    endpoint: string;
    environment: string;
    rawResponse: unknown;
    error?: string;
}> {
    await verifyAdminAuth();

    if (provider === 'pathao') {
        const config = getPathaoConfig();
        const activeEnv = config.isMock ? 'mock' : (config.env === 'production' ? 'live' : 'sandbox');

        try {
            const token = await (pathaoAdapter as any).getAccessToken(config);
            let endpoint = `${config.baseUrl}/api/v2/warehouses`;
            if (targetAction === 'track' && queryParam) {
                endpoint = `${config.baseUrl}/api/v2/orders/${encodeURIComponent(queryParam.trim())}`;
            }

            const start = Date.now();
            const res = await fetch(endpoint, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'application/json',
                },
                cache: 'no-store',
            });
            const latencyMs = Date.now() - start;
            let data: any = {};
            try {
                data = await res.json();
            } catch {
                data = { rawText: 'Non-JSON response' };
            }

            return {
                success: res.ok,
                provider: 'pathao',
                action: targetAction,
                statusCode: res.status,
                latencyMs,
                endpoint,
                environment: activeEnv,
                rawResponse: data,
                error: !res.ok ? (data.message || `HTTP ${res.status}`) : undefined,
            };
        } catch (err: any) {
            return {
                success: false,
                provider: 'pathao',
                action: targetAction,
                statusCode: 500,
                latencyMs: 0,
                endpoint: `${config.baseUrl}/api/v2/warehouses`,
                environment: activeEnv,
                rawResponse: { error: err?.message },
                error: err?.message || 'Connection failed',
            };
        }
    }

    // Default mock response for non-pathao
    return {
        success: true,
        provider,
        action: targetAction,
        statusCode: 200,
        latencyMs: 25,
        endpoint: `https://${provider}.api/health`,
        environment: 'mock',
        rawResponse: { provider, status: 'operational', timestamp: new Date().toISOString() },
    };
}

// ============================================================================
// COST CALCULATOR & PRODUCT COSTING ACTIONS
// ============================================================================

export interface CostDefaultsData {
    packagingCost: number;
    adCost: number;
    extraExpense: number;
    technicalCost: number;
    courierCost: number;
    vatPercent: number;
    taxPercent: number;
    sellingPriceIncludesVat: boolean;
    dispatchPoints: DispatchPointInput[];
    updatedAt?: string;
}

export interface GetProductCostRowsParams {
    search?: string;
    sort?: string;
    order?: 'asc' | 'desc';
    filter?: 'all' | 'profitable' | 'loss' | 'cost_missing' | 'price_missing';
    page?: number;
    limit?: number;
}

export interface ProductSummaryItem {
    productId: string;
    productName: string;
    sku: string | null;
    categoryId?: string | null;
    categoryName?: string | null;
    sellingPrice: number;
    purchasePrice: number | null;
    packagingCost: number;
    adCost: number;
    extraExpense: number;
    technicalCost: number;
    courierCost: number;
    vatPercent: number;
    taxPercent: number;
    sellingPriceIncludesVat: boolean;
    returnCostOverride: number | null;
    hasReturnOverride: boolean;
}

export interface GetProductCostRowsResult {
    rows: ProductCostRow[];
    total: number;
    page: number;
    pages: number;
    counts: {
        all: number;
        profitable: number;
        loss: number;
        costMissing: number;
        priceMissing: number;
    };
    defaults: CostDefaultsData;
    allProducts: ProductSummaryItem[];
    categories?: Array<{ id: string; name: string }>;
}

/**
 * Retrieves the global CostDefaults singleton document, initializing or migrating if necessary.
 */
export async function getCostDefaults(): Promise<CostDefaultsData> {
    await verifyAdminAuth();
    await connectToDatabase();

    let doc: any = await CostDefaults.findOne({ key: 'singleton' }).lean();

    if (!doc) {
        const initialPoints: DispatchPointInput[] = [
            { id: 'dp-main', name: 'Main Hub', dispatches: 60, returnCost: 30 },
            { id: 'dp-sec', name: 'Secondary Hub', dispatches: 40, returnCost: 50 },
        ];
        const created = await CostDefaults.create({
            key: 'singleton',
            packagingCost: 20,
            adCost: 0,
            extraExpense: 10,
            technicalCost: 5,
            courierCost: 80,
            vatPercent: 5,
            taxPercent: 10,
            sellingPriceIncludesVat: true,
            dispatchPoints: initialPoints,
        });
        doc = created.toObject();
    } else {
        // Idempotent migration check for legacy single returnCost field
        const migrationPlan = planCostDefaultsMigration(doc as any);
        if (migrationPlan.needed && migrationPlan.updatedPoints) {
            await CostDefaults.updateOne(
                { _id: (doc as any)._id },
                {
                    $set: { dispatchPoints: migrationPlan.updatedPoints },
                    $unset: { returnCost: '' },
                }
            );
            doc.dispatchPoints = migrationPlan.updatedPoints;
        }
    }

    return {
        packagingCost: doc.packagingCost ?? 20,
        adCost: doc.adCost ?? 0,
        extraExpense: doc.extraExpense ?? 10,
        technicalCost: doc.technicalCost ?? 5,
        courierCost: doc.courierCost ?? 80,
        vatPercent: doc.vatPercent ?? 5,
        taxPercent: doc.taxPercent ?? 10,
        sellingPriceIncludesVat: doc.sellingPriceIncludesVat ?? true,
        dispatchPoints: doc.dispatchPoints && doc.dispatchPoints.length > 0
            ? doc.dispatchPoints.map((p: any) => ({
                id: String(p.id),
                name: String(p.name || 'Hub'),
                dispatches: Number(p.dispatches) || 0,
                returnCost: Number(p.returnCost) || 0,
            }))
            : [
                { id: 'dp-main', name: 'Main Hub', dispatches: 60, returnCost: 30 },
                { id: 'dp-sec', name: 'Secondary Hub', dispatches: 40, returnCost: 50 },
            ],
        updatedAt: (doc as any).updatedAt ? new Date((doc as any).updatedAt).toISOString() : undefined,
    };
}

/**
 * Saves/updates the global CostDefaults singleton document with strict validation.
 */
export async function saveCostDefaults(
    data: Partial<CostDefaultsData>
): Promise<{ success: boolean; defaults?: CostDefaultsData; error?: string }> {
    const admin = await verifyAdminAuth();
    await connectToDatabase();
    const cleanData = sanitizeNoSql(data);

    // Validation
    if (cleanData.packagingCost !== undefined && (typeof cleanData.packagingCost !== 'number' || !Number.isFinite(cleanData.packagingCost) || cleanData.packagingCost < 0)) {
        return { success: false, error: 'Packaging cost must be a non-negative finite number.' };
    }
    if (cleanData.adCost !== undefined && (typeof cleanData.adCost !== 'number' || !Number.isFinite(cleanData.adCost) || cleanData.adCost < 0)) {
        return { success: false, error: 'Ad cost must be a non-negative finite number.' };
    }
    if (cleanData.extraExpense !== undefined && (typeof cleanData.extraExpense !== 'number' || !Number.isFinite(cleanData.extraExpense) || cleanData.extraExpense < 0)) {
        return { success: false, error: 'Extra expense must be a non-negative finite number.' };
    }
    if (cleanData.technicalCost !== undefined && (typeof cleanData.technicalCost !== 'number' || !Number.isFinite(cleanData.technicalCost) || cleanData.technicalCost < 0)) {
        return { success: false, error: 'Technical cost must be a non-negative finite number.' };
    }
    if (cleanData.courierCost !== undefined && (typeof cleanData.courierCost !== 'number' || !Number.isFinite(cleanData.courierCost) || cleanData.courierCost < 0)) {
        return { success: false, error: 'Courier cost must be a non-negative finite number.' };
    }
    if (cleanData.vatPercent !== undefined && (typeof cleanData.vatPercent !== 'number' || !Number.isFinite(cleanData.vatPercent) || cleanData.vatPercent < 0 || cleanData.vatPercent > 100)) {
        return { success: false, error: 'VAT percent must be between 0 and 100.' };
    }
    if (cleanData.taxPercent !== undefined && (typeof cleanData.taxPercent !== 'number' || !Number.isFinite(cleanData.taxPercent) || cleanData.taxPercent < 0 || cleanData.taxPercent > 100)) {
        return { success: false, error: 'Tax percent must be between 0 and 100.' };
    }

    if (cleanData.dispatchPoints !== undefined) {
        if (!Array.isArray(cleanData.dispatchPoints) || cleanData.dispatchPoints.length < 1 || cleanData.dispatchPoints.length > 10) {
            return { success: false, error: 'Dispatch points must contain between 1 and 10 points.' };
        }

        const ids = new Set<string>();
        let totalDispatches = 0;
        for (const pt of cleanData.dispatchPoints) {
            const cleanId = typeof pt.id === 'string' ? pt.id.trim() : '';
            if (!cleanId || ids.has(cleanId)) {
                return { success: false, error: 'Each dispatch point must have a unique identifier.' };
            }
            ids.add(cleanId);

            if (typeof pt.dispatches !== 'number' || !Number.isFinite(pt.dispatches) || !Number.isInteger(pt.dispatches) || pt.dispatches < 0) {
                return { success: false, error: `Point "${pt.name || cleanId}" dispatches must be an integer >= 0.` };
            }
            if (typeof pt.returnCost !== 'number' || !Number.isFinite(pt.returnCost) || pt.returnCost < 0) {
                return { success: false, error: `Point "${pt.name || cleanId}" return cost must be a finite number >= 0.` };
            }
            totalDispatches += pt.dispatches;
        }

        if (totalDispatches <= 0) {
            return { success: false, error: 'At least one dispatch point must have dispatches > 0.' };
        }
    }

    const setPayload: Record<string, unknown> = {
        updatedBy: admin.name || 'admin',
        updatedAt: new Date(),
    };
    if (cleanData.packagingCost !== undefined) setPayload.packagingCost = Number(cleanData.packagingCost);
    if (cleanData.adCost !== undefined) setPayload.adCost = Number(cleanData.adCost);
    if (cleanData.extraExpense !== undefined) setPayload.extraExpense = Number(cleanData.extraExpense);
    if (cleanData.technicalCost !== undefined) setPayload.technicalCost = Number(cleanData.technicalCost);
    if (cleanData.courierCost !== undefined) setPayload.courierCost = Number(cleanData.courierCost);
    if (cleanData.vatPercent !== undefined) setPayload.vatPercent = Number(cleanData.vatPercent);
    if (cleanData.taxPercent !== undefined) setPayload.taxPercent = Number(cleanData.taxPercent);
    if (cleanData.sellingPriceIncludesVat !== undefined) setPayload.sellingPriceIncludesVat = Boolean(cleanData.sellingPriceIncludesVat);
    if (cleanData.dispatchPoints !== undefined) {
        setPayload.dispatchPoints = cleanData.dispatchPoints.map(pt => ({
            id: String(pt.id),
            name: String(pt.name || 'Hub').slice(0, 80),
            dispatches: Number(pt.dispatches),
            returnCost: Number(pt.returnCost),
        }));
    }

    await CostDefaults.findOneAndUpdate(
        { key: 'singleton' },
        { $set: setPayload },
        { upsert: true, new: true }
    ).lean();

    revalidatePath('/admin/cost-calculator');
    return {
        success: true,
        defaults: await getCostDefaults(),
    };
}

/**
 * Fetches all products and their associated costing records, computes per-unit outputs,
 * and handles server-side filtering, sorting, and pagination.
 *
 * NOTE: Assumes catalog size < a few thousand products. Fetches lean projections without heavy details.
 */
export async function getProductCostRows(
    rawParams: GetProductCostRowsParams = {}
): Promise<GetProductCostRowsResult> {
    await verifyAdminAuth();
    await connectToDatabase();
    const params = sanitizeNoSql(rawParams);

    const defaults = await getCostDefaults();
    const totalDefaultUnits = defaults.dispatchPoints.reduce((acc, p) => acc + p.dispatches, 0);
    const defaultBlendedReturn = totalDefaultUnits > 0
        ? defaults.dispatchPoints.reduce((acc, p) => acc + p.dispatches * p.returnCost, 0) / totalDefaultUnits
        : 0;

    // Fetch lean products: active and not deleted
    const products = await Product.find({
        isDeleted: { $ne: true },
        isActive: { $ne: false },
    })
        .select({
            name: 1,
            categoryId: 1,
            images: 1,
            sku: 1,
            basePrice: 1,
            costPrice: 1,
            sizes: 1,
            isActive: 1,
        })
        .lean();

    const productIds = products.map((p) => p._id);
    const [costDocs, categoryDocs] = await Promise.all([
        ProductCost.find({ productId: { $in: productIds } }).lean(),
        Category.find({ isActive: { $ne: false } })
            .sort({ sortOrder: 1, name: 1 })
            .select({ name: 1 })
            .lean(),
    ]);
    const costMap = new Map(costDocs.map((c) => [String(c.productId), c]));
    const categories = categoryDocs.map((c: any) => ({
        id: String(c._id),
        name: String(c.name || '').trim(),
    })).filter((c) => c.name.length > 0);
    const categoryNameMap = new Map(categories.map((c) => [c.id, c.name]));
    const productCategoryMap = new Map(
        products.map((p: any) => {
            const catId = p.categoryId ? String(p.categoryId) : null;
            return [String(p._id), { categoryId: catId, categoryName: catId ? (categoryNameMap.get(catId) || null) : null }];
        })
    );

    const allRows: ProductCostRow[] = products.map((p: any) => {
        const pc = costMap.get(String(p._id));

        // Determine selling price and variants difference
        const activeSizes = (p.sizes || []).filter((s: any) => s && s.isActive !== false);
        const sizePrices = activeSizes.map((s: any) => Number(s.price) || 0);
        const positiveSizePrices = sizePrices.filter((pr: number) => pr > 0);
        const defaultSize = activeSizes.find((s: any) => s.isDefault);
        const variantsDiffer = positiveSizePrices.length > 1 && positiveSizePrices.some((pr: number) => pr !== positiveSizePrices[0]);

        // Prefer explicit basePrice (> 0), else default variant price (> 0), else lowest positive variant price
        const basePr = Number(p.basePrice) || 0;
        const defaultVariantPr = defaultSize ? (Number(defaultSize.price) || 0) : 0;
        const sellingPrice = basePr > 0
            ? basePr
            : (defaultVariantPr > 0
                ? defaultVariantPr
                : (positiveSizePrices.length > 0 ? Math.min(...positiveSizePrices) : 0));

        // Product primary image
        const primaryImg = (p.images || []).find((img: any) => img.isPrimary) || (p.images || [])[0];
        const productImage = primaryImg?.url || null;

        // Purchase price: ProductCost.purchasePrice takes precedence, with fallback to Product.costPrice
        const purchasePrice = pc?.purchasePrice !== undefined && pc?.purchasePrice !== null
            ? Number(pc.purchasePrice)
            : (p.costPrice !== undefined && p.costPrice !== null ? Number(p.costPrice) : null);

        // Overrides & Defaults inheritance
        const packagingCost = pc?.packagingCost !== undefined && pc?.packagingCost !== null ? Number(pc.packagingCost) : defaults.packagingCost;
        const adCost = pc?.adCost !== undefined && pc?.adCost !== null ? Number(pc.adCost) : defaults.adCost;
        const extraExpense = pc?.extraExpense !== undefined && pc?.extraExpense !== null ? Number(pc.extraExpense) : defaults.extraExpense;
        const technicalCost = pc?.technicalCost !== undefined && pc?.technicalCost !== null ? Number(pc.technicalCost) : defaults.technicalCost;
        const courierCost = pc?.courierCost !== undefined && pc?.courierCost !== null ? Number(pc.courierCost) : defaults.courierCost;
        const vatPercent = pc?.vatPercent !== undefined && pc?.vatPercent !== null ? Number(pc.vatPercent) : defaults.vatPercent;
        const taxPercent = pc?.taxPercent !== undefined && pc?.taxPercent !== null ? Number(pc.taxPercent) : defaults.taxPercent;
        const sellingPriceIncludesVat = pc?.sellingPriceIncludesVat !== undefined && pc?.sellingPriceIncludesVat !== null ? Boolean(pc.sellingPriceIncludesVat) : defaults.sellingPriceIncludesVat;

        // Return cost override (supporting legacy returnCost fallback when unmigrated) or default dispatch mix
        const resolvedReturnOverride = pc?.returnCostOverride !== undefined && pc?.returnCostOverride !== null
            ? Number(pc.returnCostOverride)
            : (typeof (pc as any)?.returnCost === 'number' && Number.isFinite((pc as any).returnCost)
                ? Number((pc as any).returnCost)
                : null);
        const hasReturnOverride = resolvedReturnOverride !== null;
        const returnCostOverride = resolvedReturnOverride;
        const blendedReturnCost = hasReturnOverride ? returnCostOverride : defaultBlendedReturn;

        let status: 'profitable' | 'loss' | 'cost_missing' | 'price_missing' = 'cost_missing';
        let outputs: PerUnitCalculationResult;

        if (sellingPrice <= 0) {
            status = 'price_missing';
            outputs = perUnit({ isValid: false, units: 0 } as any);
        } else if (purchasePrice === null) {
            status = 'cost_missing';
            outputs = perUnit({ isValid: false, units: 0 } as any);
        } else {
            // Compute using calc.ts
            const pointsToUse: DispatchPointInput[] = hasReturnOverride && returnCostOverride !== null
                ? [{ id: 'override', name: 'Override', dispatches: totalDefaultUnits || 1, returnCost: returnCostOverride }]
                : defaults.dispatchPoints;

            const calcInputs: CalculatorInputs = {
                purchasePrice,
                sellingPrice,
                packagingCost,
                adCost,
                extraExpense,
                technicalCost,
                courierCost,
                vatPercent,
                taxPercent,
                sellingPriceIncludesVat,
                dispatchPoints: pointsToUse,
            };

            const fullCalc = calculateCosting(calcInputs);
            outputs = perUnit(fullCalc);
            status = fullCalc.isLoss ? 'loss' : 'profitable';
        }

        return {
            productId: String(p._id),
            productName: p.name || 'Untitled Product',
            productImage,
            sku: p.sku || null,
            variantsDiffer,
            sellingPrice,
            purchasePrice,
            packagingCost,
            adCost,
            extraExpense,
            technicalCost,
            courierCost,
            vatPercent,
            taxPercent,
            sellingPriceIncludesVat,
            returnCostOverride,
            hasReturnOverride,
            blendedReturnCost,
            status,
            outputs,
            updatedAt: pc?.updatedAt ? new Date(pc.updatedAt).toISOString() : null,
            updatedBy: pc?.updatedBy || null,
        };
    });

    // Counts across all products before filter/search
    const counts = {
        all: allRows.length,
        profitable: allRows.filter((r) => r.status === 'profitable').length,
        loss: allRows.filter((r) => r.status === 'loss').length,
        costMissing: allRows.filter((r) => r.status === 'cost_missing').length,
        priceMissing: allRows.filter((r) => r.status === 'price_missing').length,
    };

    // Filter and Sort using pure helpers
    const filteredRows = filterProductCostRows(allRows, params.search, params.filter || 'all');
    const sortedRows = sortProductCostRows(filteredRows, params.sort || 'name', params.order || 'asc');

    // Paginate (clamp requested page to available filtered pages)
    const limit = Math.min(100, Math.max(10, Number(params.limit) || 25));
    const pages = Math.max(1, Math.ceil(filteredRows.length / limit));
    const page = Math.min(Math.max(1, Math.floor(Number(params.page) || 1)), pages);
    const skip = (page - 1) * limit;
    const paginatedRows = sortedRows.slice(skip, skip + limit);

    // Summary of all products for top dropdown quick-loader
    const allProducts: ProductSummaryItem[] = allRows.map((r) => {
        const catMeta = productCategoryMap.get(r.productId);
        return {
            productId: r.productId,
            productName: r.productName,
            sku: r.sku,
            categoryId: catMeta?.categoryId ?? null,
            categoryName: catMeta?.categoryName ?? null,
            sellingPrice: r.sellingPrice,
            purchasePrice: r.purchasePrice,
            packagingCost: r.packagingCost,
            adCost: r.adCost ?? defaults.adCost,
            extraExpense: r.extraExpense,
            technicalCost: r.technicalCost,
            courierCost: r.courierCost,
            vatPercent: r.vatPercent,
            taxPercent: r.taxPercent,
            sellingPriceIncludesVat: r.sellingPriceIncludesVat,
            returnCostOverride: r.returnCostOverride,
            hasReturnOverride: r.hasReturnOverride,
        };
    });

    return {
        rows: paginatedRows,
        total: filteredRows.length,
        page,
        pages,
        counts,
        defaults,
        allProducts,
        categories,
    };
}

/**
 * Saves/updates individual product cost overrides in the ProductCost collection,
 * and synchronizes sellingPrice (basePrice) and costPrice directly to the Product model.
 */
export async function saveProductCost(
    productId: string,
    data: {
        sellingPrice?: number | null;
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
    }
): Promise<{ success: boolean; error?: string }> {
    const admin = await verifyAdminAuth();
    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(productId)) {
        return { success: false, error: 'Invalid product ID' };
    }

    const cleanData = sanitizeNoSql(data);

    const nonNegativeKeys = [
        'sellingPrice',
        'purchasePrice',
        'packagingCost',
        'adCost',
        'extraExpense',
        'technicalCost',
        'courierCost',
        'returnCostOverride',
    ] as const;

    for (const key of nonNegativeKeys) {
        const val = cleanData[key];
        if (val !== undefined && val !== null) {
            if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
                return { success: false, error: `${key} must be a non-negative finite number.` };
            }
        }
    }

    if (cleanData.sellingPrice !== undefined && cleanData.sellingPrice !== null && cleanData.sellingPrice <= 0) {
        return { success: false, error: 'Selling price must be greater than 0.' };
    }

    if (cleanData.vatPercent !== undefined && cleanData.vatPercent !== null) {
        if (typeof cleanData.vatPercent !== 'number' || !Number.isFinite(cleanData.vatPercent) || cleanData.vatPercent < 0 || cleanData.vatPercent > 100) {
            return { success: false, error: 'VAT percent must be between 0 and 100.' };
        }
    }

    if (cleanData.taxPercent !== undefined && cleanData.taxPercent !== null) {
        if (typeof cleanData.taxPercent !== 'number' || !Number.isFinite(cleanData.taxPercent) || cleanData.taxPercent < 0 || cleanData.taxPercent > 100) {
            return { success: false, error: 'Tax percent must be between 0 and 100.' };
        }
    }

    // Verify target product exists and is not deleted
    const existingProd = await Product.findOne({ _id: productId, isDeleted: { $ne: true } }).select('_id').lean();
    if (!existingProd) {
        return { success: false, error: 'Product not found' };
    }

    // Sync sellingPrice (basePrice) and purchasePrice (costPrice) to Product collection
    const productUpdate: Record<string, unknown> = {};
    if (typeof cleanData.sellingPrice === 'number') {
        productUpdate.basePrice = cleanData.sellingPrice;
    }
    if (cleanData.purchasePrice !== undefined) {
        productUpdate.costPrice = cleanData.purchasePrice;
    }

    if (Object.keys(productUpdate).length > 0) {
        await Product.findByIdAndUpdate(productId, { $set: productUpdate });
    }

    const costSetPayload: Record<string, unknown> = {
        updatedBy: admin.name || 'admin',
        updatedAt: new Date(),
    };
    const allowedCostFields = [
        'purchasePrice',
        'packagingCost',
        'adCost',
        'extraExpense',
        'technicalCost',
        'courierCost',
        'vatPercent',
        'taxPercent',
        'sellingPriceIncludesVat',
        'returnCostOverride',
    ] as const;
    for (const field of allowedCostFields) {
        if (cleanData[field] !== undefined) {
            costSetPayload[field] = cleanData[field];
        }
    }

    const costUpdateDoc: Record<string, unknown> = { $set: costSetPayload };
    if (cleanData.returnCostOverride !== undefined) {
        costUpdateDoc.$unset = { returnCost: '' };
    }

    await ProductCost.findOneAndUpdate(
        { productId: new mongoose.Types.ObjectId(productId) },
        costUpdateDoc,
        { upsert: true, new: true }
    );

    revalidatePath('/admin/cost-calculator');
    if (Object.keys(productUpdate).length > 0) {
        await notifyStorefront(['products', 'sections']);
    }
    return { success: true };
}

/**
 * Bulk applies default cost settings to selected products.
 */
export async function bulkApplyCostDefaults(
    productIds: string[],
    fields: string[] = ['packagingCost', 'adCost', 'extraExpense', 'technicalCost', 'courierCost', 'vatPercent', 'taxPercent', 'sellingPriceIncludesVat']
): Promise<{ success: boolean; updatedCount: number; error?: string }> {
    const admin = await verifyAdminAuth();
    await connectToDatabase();

    if (!Array.isArray(productIds) || productIds.length === 0) {
        return { success: false, updatedCount: 0, error: 'No products selected.' };
    }

    const allowedBulkFields = new Set([
        'packagingCost',
        'adCost',
        'extraExpense',
        'technicalCost',
        'courierCost',
        'vatPercent',
        'taxPercent',
        'sellingPriceIncludesVat',
        'returnCostOverride',
    ]);
    const validFields = Array.isArray(fields) ? fields.filter((f) => allowedBulkFields.has(f)) : [];
    if (validFields.length === 0) {
        return { success: false, updatedCount: 0, error: 'Please select at least one cost field to apply.' };
    }

    const validIds = productIds
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
        .map((id) => new mongoose.Types.ObjectId(id));

    if (validIds.length === 0) {
        return { success: false, updatedCount: 0, error: 'No valid product IDs provided.' };
    }

    const defaults = await getCostDefaults();
    const updatePayload: Record<string, any> = {
        updatedBy: admin.name || 'admin',
        updatedAt: new Date(),
    };

    if (validFields.includes('packagingCost')) updatePayload.packagingCost = defaults.packagingCost;
    if (validFields.includes('adCost')) updatePayload.adCost = defaults.adCost;
    if (validFields.includes('extraExpense')) updatePayload.extraExpense = defaults.extraExpense;
    if (validFields.includes('technicalCost')) updatePayload.technicalCost = defaults.technicalCost;
    if (validFields.includes('courierCost')) updatePayload.courierCost = defaults.courierCost;
    if (validFields.includes('vatPercent')) updatePayload.vatPercent = defaults.vatPercent;
    if (validFields.includes('taxPercent')) updatePayload.taxPercent = defaults.taxPercent;
    if (validFields.includes('sellingPriceIncludesVat')) updatePayload.sellingPriceIncludesVat = defaults.sellingPriceIncludesVat;
    if (validFields.includes('returnCostOverride')) updatePayload.returnCostOverride = null;

    const bulkUpdateDoc: Record<string, any> = { $set: updatePayload };
    if (validFields.includes('returnCostOverride')) {
        bulkUpdateDoc.$unset = { returnCost: '' };
    }

    const ops = validIds.map((pid) => ({
        updateOne: {
            filter: { productId: pid },
            update: bulkUpdateDoc,
            upsert: true,
        },
    }));

    const result = await ProductCost.bulkWrite(ops);

    revalidatePath('/admin/cost-calculator');
    return {
        success: true,
        updatedCount: (result.matchedCount || 0) + (result.upsertedCount || 0),
    };
}



