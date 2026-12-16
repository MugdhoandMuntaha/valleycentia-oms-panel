import crypto from 'crypto';
import mongoose from 'mongoose';
import { revalidatePath } from 'next/cache';
import connectToDatabase from '@/lib/mongodb';
import Order from '@/lib/models/Order';
import Product from '@/lib/models/Product';
import RewardTransaction from '@/lib/models/RewardTransaction';
import StockMovement from '@/lib/models/StockMovement';
import SiteSetting from '@/lib/models/SiteSetting';
import CourierEvent from '@/lib/models/CourierEvent';
import OmsAgent from '@/lib/models/OmsAgent';
import { VALID_ORDER_TRANSITIONS, PARTIAL_DELIVERY_POINTS_MODE } from '@/lib/constants/orderTransitions';
import {
    STATUS_UNDO_WINDOW_MS,
    StatusUndoDescriptor,
    validateStatusUndoEligibility,
} from '@/lib/constants/statusUndo';
import { notifyStorefront } from '@/lib/sync';
import { getCourierAdapter } from '@/lib/couriers';
import { CourierProvider } from '@/lib/couriers/types';
import { enqueueOrderNotification } from '@/lib/notifications/service';
import {
    buildOrderItemsDiffNote,
    canEditOrderItems,
    computeEditedOrderTotals,
    computeOrderItemStockDeltas,
    normalizeRequestedOrderItems,
    OrderItemSnapshot,
    RequestedOrderItemInput,
} from '@/lib/orders/orderItemEditor';
import { computeReorderFollowUpPlan } from '@/lib/orders/replenishment';

export interface InternalActor {
    userId?: string | null;
    name: string;
    isSystem?: boolean;
}

export interface InternalCourierSyncItem {
    orderId: string;
    orderNumber: string;
    status: string;
    courierStatus: string | null;
    changed: boolean;
    needsReview?: boolean;
    error?: string;
}

export interface InternalCourierSyncResult {
    synced: number;
    updated: number;
    errors: string[];
    results: InternalCourierSyncItem[];
}

async function getPointsPer100BDT(): Promise<number> {
    try {
        const setting = await SiteSetting.findOne({ key: 'rewards_settings' }).lean();
        const val = setting?.value as Record<string, unknown> | undefined;
        const rate = Number(val?.pointsPer100BDT);
        if (Number.isFinite(rate) && rate >= 0) return rate;
    } catch {
        // fallback to default 1 point per 100 BDT (matches rewardsConfig & storefront)
    }
    return 1;
}

/**
 * Atomically restores product/variant stock for an order once and logs real stockAfter values.
 */
async function restoreOrderStockAtomically(
    ord: {
        _id: mongoose.Types.ObjectId;
        orderNumber: string;
        orderItems?: Array<{
            productId?: mongoose.Types.ObjectId;
            sizeId?: mongoose.Types.ObjectId | null;
            quantity?: number;
        }>;
    },
    reason: 'order_cancelled' | 'restock',
    reference: string,
    createdBy: mongoose.Types.ObjectId | string | null
): Promise<void> {
    const claimed = await Order.findOneAndUpdate(
        {
            _id: ord._id,
            stockDeducted: true,
            stockRestored: { $ne: true },
        },
        { $set: { stockRestored: true } },
        { new: false }
    );

    if (!claimed) return;

    for (const item of ord.orderItems || []) {
        if (!item.productId) continue;
        const qty = Math.max(1, Number(item.quantity) || 1);
        let stockAfter = 0;

        if (item.sizeId) {
            const updatedProd = await Product.findOneAndUpdate(
                { _id: item.productId, 'sizes._id': item.sizeId },
                {
                    $inc: {
                        'sizes.$.stockQuantity': qty,
                    },
                    $set: { inStock: true },
                },
                { new: true }
            ).lean();

            if (updatedProd) {
                const variantSum = Array.isArray(updatedProd.sizes)
                    ? updatedProd.sizes.reduce((sum: number, s: { stockQuantity?: number }) => sum + (Number(s.stockQuantity) || 0), 0)
                    : 0;
                const matchedVariant = Array.isArray(updatedProd.sizes)
                    ? updatedProd.sizes.find((s: { _id?: unknown }) => String(s._id) === String(item.sizeId))
                    : undefined;
                stockAfter = Number((matchedVariant as { stockQuantity?: number } | undefined)?.stockQuantity) || variantSum;

                await Product.updateOne(
                    { _id: item.productId },
                    { $set: { stockQuantity: variantSum, inStock: variantSum > 0 } }
                );
            }
        } else {
            const updatedProd = await Product.findOneAndUpdate(
                { _id: item.productId },
                {
                    $inc: { stockQuantity: qty },
                    $set: { inStock: true },
                },
                { new: true }
            ).lean();

            if (updatedProd) {
                stockAfter = Number(updatedProd.stockQuantity) || 0;
            }
        }

        await StockMovement.create({
            productId: item.productId,
            variantId: item.sizeId || null,
            orderId: ord._id,
            change: qty,
            stockAfter,
            reason,
            reference,
            createdBy,
        });
    }
}

/**
 * Reverses earned reward points idempotently if not already reversed for the given order.
 */
async function reverseOrderRewardsIdempotently(
    orderIdStr: string,
    userId: string,
    orderNumber: string,
    reasonLabel: string
): Promise<void> {
    const earnTx = await RewardTransaction.findOne({ orderId: orderIdStr, type: 'earn' });
    if (!earnTx) return;

    const existingRev = await RewardTransaction.findOne({ orderId: orderIdStr, type: 'reverse' });
    if (existingRev) return;

    try {
        await RewardTransaction.create({
            userId,
            points: -Math.abs(earnTx.points),
            type: 'reverse',
            orderId: orderIdStr,
            eligibleAmount: earnTx.eligibleAmount,
            description: `Order #${orderNumber} ${reasonLabel} reversal`,
        });
    } catch (err: unknown) {
        if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
            return;
        }
        throw err;
    }
}

/**
 * Internal status update implementation shared by Server Actions, webhooks, cron jobs, and fraud guard.
 * NOT exposed as a Next.js Server Action.
 */
export async function updateOrderStatusInternal(
    id: string,
    status: string,
    note?: string,
    actor: InternalActor = { userId: null, name: 'system', isSystem: true },
    options?: {
        skipNotification?: boolean;
        skipHandledIncrement?: boolean;
        skipStorefrontSync?: boolean;
    }
): Promise<{ error: string | null; undo?: StatusUndoDescriptor }> {
    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(id)) {
        return { error: 'Invalid order ID' };
    }

    try {
        const ord = await Order.findOne({ _id: id, isDeleted: { $ne: true } });
        if (!ord) {
            return { error: 'Order not found' };
        }

        const currentStatus = ord.status || 'pending';
        const targetStatus = status.toLowerCase();

        if (currentStatus !== targetStatus) {
            const allowed = VALID_ORDER_TRANSITIONS[currentStatus];
            if (allowed && !allowed.includes(targetStatus)) {
                return {
                    error: `Invalid transition: cannot change order status from "${currentStatus}" to "${targetStatus}".`,
                };
            }
        }

        const validUserObjectId =
            actor.userId && mongoose.Types.ObjectId.isValid(actor.userId)
                ? new mongoose.Types.ObjectId(actor.userId)
                : null;

        const isSystemActor = Boolean(actor.isSystem);
        const changedAt = new Date();
        const noteText =
            note ||
            (isSystemActor
                ? `[${actor.name}] Status updated to ${targetStatus}`
                : `Status updated from ${currentStatus} to ${targetStatus}${actor.name ? ` by ${actor.name}` : ''}`);

        const pushPayload: Record<string, unknown> = {
            statusHistory: {
                status: targetStatus,
                note: noteText,
                changedBy: validUserObjectId,
                createdAt: changedAt,
            },
        };

        const setPayload: Record<string, unknown> = {
            status: targetStatus,
        };

        if (targetStatus === 'delivered') {
            setPayload.deliveredAt = changedAt;
        }
        if (targetStatus === 'cancelled') {
            setPayload.cancelledAt = changedAt;
            if (note) setPayload.cancellationReason = note;
        }

        const updateDoc: Record<string, unknown> = {
            $set: setPayload,
            $push: pushPayload,
        };

        if (!isSystemActor && !options?.skipHandledIncrement && currentStatus !== targetStatus) {
            updateDoc.$inc = { handledCount: 1 };
            if (!ord.assignedTo?.userId && !ord.assignedTo?.name && actor.name) {
                setPayload.assignedTo = {
                    userId: validUserObjectId,
                    name: actor.name,
                };
                pushPayload.activity = {
                    type: 'assigned',
                    by: actor.name,
                    note: `Claimed order while updating status to ${targetStatus}`,
                    at: new Date(),
                };
            }
        }

        // Persist status change atomically guarded by expected currentStatus so concurrent writers cannot both proceed
        const updatedOrd = await Order.findOneAndUpdate(
            { _id: id, status: currentStatus, isDeleted: { $ne: true } },
            updateDoc,
            { new: true }
        );

        if (!updatedOrd) {
            return { error: 'Order status was concurrently modified. Please refresh and try again.' };
        }

        const lastHist =
            Array.isArray(updatedOrd.statusHistory) && updatedOrd.statusHistory.length > 0
                ? updatedOrd.statusHistory[updatedOrd.statusHistory.length - 1]
                : null;

        const undoDescriptor: StatusUndoDescriptor | undefined =
            !isSystemActor && currentStatus !== targetStatus
                ? {
                      orderId: String(updatedOrd._id),
                      orderNumber: updatedOrd.orderNumber,
                      previousStatus: currentStatus,
                      newStatus: targetStatus,
                      changedAt: changedAt.toISOString(),
                      expiresAt: new Date(changedAt.getTime() + STATUS_UNDO_WINDOW_MS).toISOString(),
                      historyEntryId: lastHist?._id ? String(lastHist._id) : undefined,
                  }
                : undefined;

        // Post-commit side effects: Rewards & Atomic Stock Restoration
        if (targetStatus === 'delivered' && updatedOrd.userId) {
            try {
                const existingTx = await RewardTransaction.findOne({ orderId: String(updatedOrd._id), type: 'earn' });
                if (!existingTx) {
                    const rate = await getPointsPer100BDT();
                    const subtotal = Number(updatedOrd.subtotal || updatedOrd.total || 0);
                    const discount = Number(updatedOrd.discountAmount || 0);
                    const eligible = Math.max(0, subtotal - discount);
                    const points = Math.floor((eligible / 100) * rate);
                    if (points > 0) {
                        await RewardTransaction.create({
                            userId: String(updatedOrd.userId),
                            points,
                            type: 'earn',
                            orderId: String(updatedOrd._id),
                            eligibleAmount: eligible,
                            description: `Delivered order #${updatedOrd.orderNumber} reward`,
                        });
                    }
                }
            } catch (rErr) {
                console.error('[OMS Rewards] Error awarding points on delivery:', rErr);
            }
        }

        if (targetStatus === 'partial_delivered' && updatedOrd.userId && PARTIAL_DELIVERY_POINTS_MODE === 'pro_rata') {
            try {
                const existingTx = await RewardTransaction.findOne({ orderId: String(updatedOrd._id), type: 'earn' });
                if (!existingTx) {
                    const rate = await getPointsPer100BDT();
                    const subtotal = Number(updatedOrd.subtotal || updatedOrd.total || 0);
                    const discount = Number(updatedOrd.discountAmount || 0);
                    const fullEligible = Math.max(0, subtotal - discount);
                    const rawCollected = updatedOrd.courier?.collectedAmount;
                    const hasExplicitCollected =
                        rawCollected !== undefined && rawCollected !== null && Number.isFinite(Number(rawCollected));
                    const collected = hasExplicitCollected
                        ? Number(rawCollected)
                        : (updatedOrd.total ? updatedOrd.total * 0.5 : 0);
                    const ratio =
                        updatedOrd.total && updatedOrd.total > 0
                            ? Math.min(1, Math.max(0, collected / updatedOrd.total))
                            : 0.5;
                    const eligible = Math.round(fullEligible * ratio);
                    const points = Math.floor((eligible / 100) * rate);
                    if (points > 0) {
                        await RewardTransaction.create({
                            userId: String(updatedOrd.userId),
                            points,
                            type: 'earn',
                            orderId: String(updatedOrd._id),
                            eligibleAmount: eligible,
                            description: `Partial delivered order #${updatedOrd.orderNumber} pro-rata reward`,
                        });
                    }
                }
            } catch (rErr) {
                console.error('[OMS Rewards] Error awarding pro-rata points on partial_delivered:', rErr);
            }
        }

        if (targetStatus === 'cancelled' || targetStatus === 'partial_return' || targetStatus === 'paid_return' || targetStatus === 'return_received' || targetStatus === 'refunded') {
            if (updatedOrd.userId) {
                try {
                    await reverseOrderRewardsIdempotently(
                        String(updatedOrd._id),
                        String(updatedOrd.userId),
                        updatedOrd.orderNumber,
                        targetStatus.replace(/_/g, ' ')
                    );
                } catch (rErr) {
                    console.error(`[OMS Rewards] Error reversing points on ${targetStatus}:`, rErr);
                }
            }
        }

        if (targetStatus === 'cancelled' || targetStatus === 'return_received') {
            try {
                await restoreOrderStockAtomically(
                    updatedOrd,
                    targetStatus === 'cancelled' ? 'order_cancelled' : 'restock',
                    `Order #${updatedOrd.orderNumber} ${targetStatus === 'cancelled' ? 'cancelled' : 'return received'}`,
                    validUserObjectId || actor.name || null
                );
            } catch (stockErr) {
                console.error(`[OMS Stock] Error restoring stock on ${targetStatus}:`, stockErr);
            }
        }

        // Auto-schedule reorder follow-up on delivery when products define estimatedFinishDays
        if (targetStatus === 'delivered') {
            try {
                const hasActiveManualCallback =
                    updatedOrd.followUp?.status === 'pending' &&
                    Boolean(updatedOrd.followUp?.scheduledAt) &&
                    updatedOrd.followUp?.kind !== 'reorder';

                const orderItemsArr = Array.isArray(updatedOrd.orderItems) ? updatedOrd.orderItems : [];
                if (!hasActiveManualCallback && orderItemsArr.length > 0) {
                    const productIds = Array.from(
                        new Set(
                            orderItemsArr
                                .map((it: { productId?: unknown }) => (it?.productId ? String(it.productId) : ''))
                                .filter((pid: string) => mongoose.Types.ObjectId.isValid(pid))
                        )
                    ).map((pid) => new mongoose.Types.ObjectId(pid));

                    const prodDocs = productIds.length > 0
                        ? await Product.find({ _id: { $in: productIds } })
                              .select('_id name estimatedFinishDays reorderRemindEarlyDays sizes._id sizes.estimatedFinishDays')
                              .lean()
                        : [];

                    interface LeanReorderProductDoc {
                        _id: mongoose.Types.ObjectId;
                        name?: string;
                        estimatedFinishDays?: number | null;
                        reorderRemindEarlyDays?: number;
                        sizes?: Array<{ _id?: mongoose.Types.ObjectId; estimatedFinishDays?: number | null }>;
                    }

                    const prodMap = new Map<string, LeanReorderProductDoc>();
                    for (const p of prodDocs as unknown as LeanReorderProductDoc[]) {
                        prodMap.set(String(p._id), p);
                    }

                    const plan = computeReorderFollowUpPlan({
                        deliveredAt: changedAt,
                        items: orderItemsArr.map((it: {
                            productId?: unknown;
                            sizeId?: unknown;
                            productName?: string;
                            sizeLabel?: string | null;
                            quantity?: number;
                        }) => {
                            const prod = it.productId ? prodMap.get(String(it.productId)) : undefined;
                            const sizeObj =
                                it.sizeId && prod && Array.isArray(prod.sizes)
                                    ? prod.sizes.find((s) => s._id && String(s._id) === String(it.sizeId))
                                    : undefined;
                            const effectiveFinishDays =
                                sizeObj?.estimatedFinishDays !== undefined && sizeObj?.estimatedFinishDays !== null
                                    ? sizeObj.estimatedFinishDays
                                    : prod?.estimatedFinishDays ?? null;
                            return {
                                productName: String(it.productName || prod?.name || 'Product'),
                                sizeLabel: it.sizeLabel || null,
                                quantity: Number(it.quantity) || 1,
                                estimatedFinishDays: effectiveFinishDays,
                                remindEarlyDays: prod?.reorderRemindEarlyDays ?? 0,
                            };
                        }),
                    });

                    if (plan) {
                        const dateLabel = plan.scheduledAt.toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                        });
                        await Order.updateOne(
                            { _id: updatedOrd._id },
                            {
                                $set: {
                                    followUp: {
                                        scheduledAt: plan.scheduledAt,
                                        note: plan.note,
                                        status: 'pending',
                                        kind: 'reorder',
                                        reorderProducts: plan.products,
                                        completedAt: null,
                                        completedBy: null,
                                        resolution: null,
                                    },
                                },
                                $push: {
                                    activity: {
                                        type: 'note',
                                        by: 'system',
                                        note: `Auto-scheduled reorder follow-up for ${dateLabel} (${plan.products.join(', ')})`,
                                        at: new Date(),
                                    },
                                },
                            }
                        );
                    }
                }
            } catch (reorderErr) {
                console.error('[OMS Replenishment] Failed to auto-schedule reorder follow-up:', reorderErr);
            }
        } else if (
            ['cancelled', 'returned', 'return_received', 'return_missing', 'returning', 'partial_return', 'paid_return', 'refunded'].includes(targetStatus) &&
            updatedOrd.followUp?.kind === 'reorder' &&
            updatedOrd.followUp?.status === 'pending'
        ) {
            await Order.updateOne(
                { _id: updatedOrd._id, 'followUp.kind': 'reorder', 'followUp.status': 'pending' },
                {
                    $set: {
                        'followUp.status': 'cancelled',
                        'followUp.resolution': `Cancelled after status changed to ${targetStatus}`,
                    },
                }
            ).catch(() => {});
        }

        revalidatePath('/admin/orders');
        revalidatePath(`/admin/orders/${id}`);
        revalidatePath('/admin');
        if (!options?.skipStorefrontSync) {
            await notifyStorefront(['orders', 'products', 'sections']);
        }

        if (!options?.skipNotification && ['confirmed', 'shipped', 'delivered', 'cancelled'].includes(targetStatus)) {
            enqueueOrderNotification(
                {
                    _id: updatedOrd._id,
                    orderNumber: updatedOrd.orderNumber,
                    shippingName: updatedOrd.shippingName,
                    shippingPhone: updatedOrd.shippingPhone,
                    total: updatedOrd.total,
                    source: updatedOrd.source,
                    notes: updatedOrd.notes,
                    courier: updatedOrd.courier,
                    trackingUrl: updatedOrd.trackingUrl,
                },
                targetStatus as 'confirmed' | 'shipped' | 'delivered' | 'cancelled'
            ).catch(nErr => {
                console.error('[OMS Notification Dispatch Hook] Failed to enqueue order notification:', nErr);
            });
        }

        return { error: null, undo: undoDescriptor };
    } catch (err) {
        console.error('Error updating order status:', err);
        return { error: err instanceof Error ? err.message : 'Failed to update order status' };
    }
}

interface DeductedStockRecord {
    productId: mongoose.Types.ObjectId;
    sizeId?: mongoose.Types.ObjectId | null;
    qty: number;
    stockAfter: number;
}

async function reDeductOrderStockOnUndo(ord: {
    _id: mongoose.Types.ObjectId;
    orderItems?: Array<{
        productId?: mongoose.Types.ObjectId;
        sizeId?: mongoose.Types.ObjectId | null;
        quantity?: number;
    }>;
}): Promise<{
    ok: boolean;
    error?: string;
    records: DeductedStockRecord[];
    rollback: () => Promise<void>;
}> {
    const records: DeductedStockRecord[] = [];

    const rollback = async () => {
        for (const rec of records) {
            try {
                if (rec.sizeId) {
                    const reverted = await Product.findOneAndUpdate(
                        { _id: rec.productId, 'sizes._id': rec.sizeId },
                        { $inc: { 'sizes.$.stockQuantity': rec.qty }, $set: { inStock: true } },
                        { new: true }
                    ).lean();
                    if (reverted) {
                        const variantSum = Array.isArray(reverted.sizes)
                            ? reverted.sizes.reduce((sum: number, s: { stockQuantity?: number }) => sum + (Number(s.stockQuantity) || 0), 0)
                            : 0;
                        await Product.updateOne(
                            { _id: rec.productId },
                            { $set: { stockQuantity: variantSum, inStock: variantSum > 0 } }
                        );
                    }
                } else {
                    await Product.updateOne(
                        { _id: rec.productId },
                        { $inc: { stockQuantity: rec.qty }, $set: { inStock: true } }
                    );
                }
            } catch (rbErr) {
                console.error('[OMS Undo Stock] Rollback failed for product', String(rec.productId), rbErr);
            }
        }
    };

    for (const item of ord.orderItems || []) {
        if (!item.productId) continue;
        const qty = Math.max(1, Number(item.quantity) || 1);

        if (item.sizeId) {
            const updatedProd = await Product.findOneAndUpdate(
                {
                    _id: item.productId,
                    sizes: { $elemMatch: { _id: item.sizeId, stockQuantity: { $gte: qty } } },
                },
                { $inc: { 'sizes.$.stockQuantity': -qty } },
                { new: true }
            ).lean();

            if (!updatedProd) {
                await rollback();
                return {
                    ok: false,
                    error: 'Cannot undo cancellation: insufficient stock remaining for one or more items.',
                    records: [],
                    rollback,
                };
            }

            const variantSum = Array.isArray(updatedProd.sizes)
                ? updatedProd.sizes.reduce((sum: number, s: { stockQuantity?: number }) => sum + (Number(s.stockQuantity) || 0), 0)
                : 0;
            const matchedVariant = Array.isArray(updatedProd.sizes)
                ? updatedProd.sizes.find((s: { _id?: unknown }) => String(s._id) === String(item.sizeId))
                : undefined;
            const stockAfter = Number((matchedVariant as { stockQuantity?: number } | undefined)?.stockQuantity) || 0;

            await Product.updateOne(
                { _id: item.productId },
                { $set: { stockQuantity: variantSum, inStock: variantSum > 0 } }
            );

            records.push({ productId: item.productId, sizeId: item.sizeId, qty, stockAfter });
        } else {
            const updatedProd = await Product.findOneAndUpdate(
                { _id: item.productId, stockQuantity: { $gte: qty } },
                { $inc: { stockQuantity: -qty } },
                { new: true }
            ).lean();

            if (!updatedProd) {
                await rollback();
                return {
                    ok: false,
                    error: 'Cannot undo cancellation: insufficient stock remaining for one or more items.',
                    records: [],
                    rollback,
                };
            }

            const stockAfter = Number(updatedProd.stockQuantity) || 0;
            await Product.updateOne(
                { _id: item.productId },
                { $set: { inStock: stockAfter > 0 } }
            );

            records.push({ productId: item.productId, sizeId: null, qty, stockAfter });
        }
    }

    return { ok: true, records, rollback };
}

/**
 * Reverts the immediately preceding staff order status change if within the 10-second undo window.
 */
export async function undoOrderStatusInternal(
    orderId: string,
    expectedNewStatus: string,
    previousStatus: string,
    actor: InternalActor = { userId: null, name: 'system', isSystem: true },
    historyEntryId?: string
): Promise<{ error: string | null; restoredStatus?: string }> {
    await connectToDatabase();

    if (!mongoose.Types.ObjectId.isValid(orderId)) {
        return { error: 'Invalid order ID' };
    }

    try {
        const ord = await Order.findOne({ _id: orderId, isDeleted: { $ne: true } });
        if (!ord) {
            return { error: 'Order not found' };
        }

        const currentStatus = (ord.status || 'pending').toLowerCase();
        const expectedNew = (expectedNewStatus || '').toLowerCase();
        const targetPrev = (previousStatus || '').toLowerCase();

        const lastHist =
            Array.isArray(ord.statusHistory) && ord.statusHistory.length > 0
                ? ord.statusHistory[ord.statusHistory.length - 1]
                : null;
        const lastHistCreatedMs = lastHist?.createdAt ? new Date(lastHist.createdAt).getTime() : NaN;

        const validation = validateStatusUndoEligibility({
            currentStatus,
            expectedNewStatus: expectedNew,
            targetPreviousStatus: targetPrev,
            latestHistoryEntry: lastHist
                ? {
                      id: lastHist._id ? String(lastHist._id) : undefined,
                      note: lastHist.note ?? null,
                      createdAtMs: Number.isFinite(lastHistCreatedMs) ? lastHistCreatedMs : undefined,
                  }
                : null,
            expectedHistoryEntryId: historyEntryId,
            nowMs: Date.now(),
        });

        if (!validation.eligible) {
            return { error: validation.error };
        }

        const needsStockReDeduct =
            (expectedNew === 'cancelled' || expectedNew === 'return_received') &&
            targetPrev !== 'cancelled' &&
            targetPrev !== 'return_received' &&
            Boolean(ord.stockDeducted) &&
            Boolean(ord.stockRestored);

        let stockRes: Awaited<ReturnType<typeof reDeductOrderStockOnUndo>> | null = null;
        if (needsStockReDeduct) {
            stockRes = await reDeductOrderStockOnUndo(ord);
            if (!stockRes.ok) {
                return { error: stockRes.error || 'Failed to restore inventory while undoing cancellation.' };
            }
        }

        const validUserObjectId =
            actor.userId && mongoose.Types.ObjectId.isValid(actor.userId)
                ? new mongoose.Types.ObjectId(actor.userId)
                : null;

        const setPayload: Record<string, unknown> = { status: targetPrev };
        if (expectedNew === 'cancelled' && targetPrev !== 'cancelled') {
            setPayload.cancelledAt = null;
            setPayload.cancellationReason = null;
        }
        if (expectedNew === 'delivered' && targetPrev !== 'delivered') {
            setPayload.deliveredAt = null;
            if (ord.followUp?.kind === 'reorder' && ord.followUp?.status === 'pending') {
                setPayload['followUp.status'] = 'cancelled';
                setPayload['followUp.scheduledAt'] = null;
                setPayload['followUp.resolution'] = 'Delivery reverted via undo';
            }
        }
        if (needsStockReDeduct) {
            setPayload.stockRestored = false;
        }

        const undoAt = new Date();
        const undoNote = `[UNDO] Reverted status from ${expectedNew} back to ${targetPrev}${actor.name ? ` by ${actor.name}` : ''}`;

        const updatedOrd = await Order.findOneAndUpdate(
            { _id: orderId, status: expectedNew, isDeleted: { $ne: true } },
            {
                $set: setPayload,
                $push: {
                    statusHistory: {
                        status: targetPrev,
                        note: undoNote,
                        changedBy: validUserObjectId,
                        createdAt: undoAt,
                    },
                },
            },
            { new: true }
        );

        if (!updatedOrd) {
            if (needsStockReDeduct && stockRes?.rollback) {
                await stockRes.rollback();
            }
            return { error: 'Order status was concurrently modified. Undo aborted.' };
        }

        if (needsStockReDeduct && stockRes && stockRes.records.length > 0) {
            const movementCreatedBy = validUserObjectId || actor.name || null;
            for (const rec of stockRes.records) {
                await StockMovement.create({
                    productId: rec.productId,
                    variantId: rec.sizeId || null,
                    orderId: updatedOrd._id,
                    change: -rec.qty,
                    stockAfter: rec.stockAfter,
                    reason: 'admin_adjustment',
                    reference: `Undo status ${expectedNew} -> ${targetPrev} for Order #${updatedOrd.orderNumber}`,
                    createdBy: movementCreatedBy,
                });
            }
        }

        if (updatedOrd.userId && Number.isFinite(lastHistCreatedMs)) {
            const windowStart = new Date(lastHistCreatedMs - 5000);
            const windowEnd = new Date(Date.now() + 1000);

            if (expectedNew === 'delivered' || expectedNew === 'partial_delivered') {
                await RewardTransaction.deleteMany({
                    orderId: String(updatedOrd._id),
                    type: 'earn',
                    createdAt: { $gte: windowStart, $lte: windowEnd },
                }).catch(rErr => console.error('[OMS Undo Rewards] Failed to remove earned points:', rErr));
            }

            if (expectedNew === 'cancelled' || expectedNew === 'partial_return' || expectedNew === 'paid_return' || expectedNew === 'return_received' || expectedNew === 'refunded') {
                await RewardTransaction.deleteMany({
                    orderId: String(updatedOrd._id),
                    type: 'reverse',
                    createdAt: { $gte: windowStart, $lte: windowEnd },
                }).catch(rErr => console.error('[OMS Undo Rewards] Failed to restore reversed points:', rErr));
            }
        }

        revalidatePath('/admin/orders');
        revalidatePath(`/admin/orders/${orderId}`);
        revalidatePath('/admin');
        await notifyStorefront(['orders', 'products', 'sections']);

        return { error: null, restoredStatus: targetPrev };
    } catch (err) {
        console.error('Error undoing order status:', err);
        return { error: err instanceof Error ? err.message : 'Failed to undo order status' };
    }
}

/**
 * Internal courier sync implementation shared by Server Action and cron route.
 */
export async function syncCourierStatusInternal(orderIds: string[]): Promise<InternalCourierSyncResult> {
    await connectToDatabase();

    const results: InternalCourierSyncItem[] = [];
    let updatedCount = 0;
    const errors: string[] = [];

    for (const orderId of orderIds) {
        if (!mongoose.Types.ObjectId.isValid(orderId)) continue;
        const order = await Order.findOne({ _id: orderId, isDeleted: { $ne: true } });
        if (!order) continue;

        if (!order.courier?.provider || !order.courier?.consignmentId) {
            results.push({
                orderId: String(order._id),
                orderNumber: order.orderNumber,
                status: order.status,
                courierStatus: null,
                changed: false,
                error: 'No active courier booking found',
            });
            continue;
        }

        try {
            const adapter = getCourierAdapter(order.courier.provider as CourierProvider);
            const statusRes = await adapter.getStatus(order.courier.consignmentId);

            const prevCourierStatus = order.courier.status;
            order.courier.lastSyncedAt = new Date();
            order.courier.status = statusRes.normalizedStatus;
            order.courier.rawStatus = statusRes.status;
            if (statusRes.deliveryFee !== undefined && statusRes.deliveryFee > 0) {
                order.courier.courierCharge = statusRes.deliveryFee;
            }
            if (statusRes.collectedAmount !== undefined) {
                order.courier.collectedAmount = statusRes.collectedAmount;
            }

            const payloadHash = crypto
                .createHash('sha256')
                .update(JSON.stringify(statusRes.rawResponse || {}))
                .digest('hex');

            try {
                await CourierEvent.create({
                    orderId: order._id,
                    provider: order.courier.provider,
                    environment: (order.courier.environment as 'live' | 'sandbox' | 'mock') || 'live',
                    consignmentId: order.courier.consignmentId,
                    rawStatus: statusRes.status,
                    normalizedStatus: statusRes.normalizedStatus,
                    suggestedOrderStatus: statusRes.suggestedOrderStatus || 'shipped',
                    payloadHash,
                    payload: statusRes.rawResponse || {},
                    receivedAt: new Date(),
                });
            } catch {
                // Ignore duplicate event hashes silently
            }

            let statusChanged = false;
            let needsReview = false;
            const targetStatus = statusRes.suggestedOrderStatus;

            // Keep newly booked courier orders in 'processing' while courier status is still pending pickup.
            const isStillPendingPickup =
                order.status === 'processing' &&
                statusRes.normalizedStatus === 'pending' &&
                targetStatus === 'shipped';

            const autoBridgeTargets = new Set([
                'in_transit',
                'delivered',
                'partial_delivered',
                'partial_return',
                'paid_return',
                'courier_hold',
                'returning',
            ]);

            if (targetStatus && targetStatus !== order.status && !isStillPendingPickup) {
                const allowedTransitions = VALID_ORDER_TRANSITIONS[order.status] || [];
                if (order.status === 'processing' && autoBridgeTargets.has(targetStatus)) {
                    await order.save();
                    const shipRes = await updateOrderStatusInternal(
                        String(order._id),
                        'shipped',
                        `Courier pickup confirmed (${order.courier.provider}): ${statusRes.status}`,
                        { userId: null, name: 'system:courier', isSystem: true },
                        { skipNotification: true, skipHandledIncrement: true, skipStorefrontSync: true }
                    );
                    if (!shipRes.error) {
                        const transRes = await updateOrderStatusInternal(
                            String(order._id),
                            targetStatus,
                            `Courier sync (${order.courier.provider}): status updated to ${statusRes.status}`,
                            { userId: null, name: 'system:courier', isSystem: true }
                        );
                        if (!transRes.error) {
                            statusChanged = true;
                            updatedCount++;
                        }
                    } else {
                        needsReview = true;
                        order.courier.needsReview = true;
                        await order.save();
                    }
                } else if (allowedTransitions.includes(targetStatus)) {
                    await order.save();
                    const transRes = await updateOrderStatusInternal(
                        String(order._id),
                        targetStatus,
                        `Courier sync (${order.courier.provider}): status updated to ${statusRes.status}`,
                        { userId: null, name: 'system:courier', isSystem: true }
                    );
                    if (!transRes.error) {
                        statusChanged = true;
                        updatedCount++;
                    }
                } else {
                    needsReview = true;
                    order.courier.needsReview = true;
                    await order.save();
                }
            } else {
                await order.save();
                if (prevCourierStatus !== statusRes.normalizedStatus) {
                    await notifyStorefront(['orders']);
                }
            }

            results.push({
                orderId: String(order._id),
                orderNumber: order.orderNumber,
                status: statusChanged ? (targetStatus || order.status) : order.status,
                courierStatus: statusRes.status,
                changed: statusChanged || prevCourierStatus !== statusRes.normalizedStatus,
                needsReview,
            });
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Unknown error';
            results.push({
                orderId: String(order._id),
                orderNumber: order.orderNumber,
                status: order.status,
                courierStatus: order.courier?.status || null,
                changed: false,
                error: message,
            });
            errors.push(`Order #${order.orderNumber}: ${message}`);
        }
    }

    revalidatePath('/admin/orders');
    return {
        synced: results.length,
        updated: updatedCount,
        errors,
        results,
    };
}

/**
 * Internal round-robin auto-assignment implementation shared by Server Action and cron route.
 */
export async function autoAssignOrdersInternal(
    orderIds: string[] | 'all_unassigned',
    actorName?: string
): Promise<{ success: boolean; count: number; error?: string }> {
    await connectToDatabase();

    const activeAgents = await OmsAgent.find({ active: true }).lean();
    if (activeAgents.length === 0) {
        return { success: false, count: 0, error: 'No active staff agents found. Please add or activate agents first.' };
    }

    const openStatuses = ['pending', 'incomplete', 'on_hold', 'scheduled', 'confirmed', 'processing'];

    const query: Record<string, unknown> = {
        isDeleted: { $ne: true },
        'assignedTo.userId': null,
    };

    if (Array.isArray(orderIds)) {
        const validIds = orderIds
            .filter(id => mongoose.Types.ObjectId.isValid(id))
            .map(id => new mongoose.Types.ObjectId(id));
        if (validIds.length === 0) return { success: true, count: 0 };
        query._id = { $in: validIds };
    } else {
        query.status = { $in: openStatuses };
    }

    const unassignedOrders = await Order.find(query).sort({ createdAt: 1 }).limit(100);
    if (unassignedOrders.length === 0) {
        return { success: true, count: 0 };
    }

    const agentWorkloads = await Promise.all(
        activeAgents.map(async (ag) => {
            const count = await Order.countDocuments({
                isDeleted: { $ne: true },
                'assignedTo.userId': ag.userId,
                status: { $in: openStatuses },
            });
            return {
                agentId: ag._id,
                userId: ag.userId,
                name: ag.name,
                capacity: ag.capacity || 50,
                openLoad: count,
                lastAssignedAt: ag.lastAssignedAt ? new Date(ag.lastAssignedAt).getTime() : 0,
            };
        })
    );

    let assignedCount = 0;

    for (const order of unassignedOrders) {
        const eligible = agentWorkloads.filter(a => a.openLoad < a.capacity);
        if (eligible.length === 0) {
            break;
        }

        eligible.sort((a, b) => {
            if (a.openLoad !== b.openLoad) return a.openLoad - b.openLoad;
            return a.lastAssignedAt - b.lastAssignedAt;
        });

        const chosen = eligible[0];

        const updated = await Order.findOneAndUpdate(
            { _id: order._id, $or: [{ assignedTo: null }, { 'assignedTo.userId': null }] },
            {
                assignedTo: {
                    userId: chosen.userId,
                    name: chosen.name,
                },
                $inc: { handledCount: 1 },
                $push: {
                    activity: {
                        type: 'assigned',
                        by: actorName ? `auto:${actorName}` : 'cron:auto-assign',
                        note: `Auto-assigned to ${chosen.name}`,
                        at: new Date(),
                    },
                },
            },
            { new: true }
        );

        if (updated) {
            assignedCount++;
            chosen.openLoad += 1;
            chosen.lastAssignedAt = Date.now();
            await OmsAgent.updateOne({ _id: chosen.agentId }, { lastAssignedAt: new Date() });
        }
    }

    revalidatePath('/admin/orders');
    return { success: true, count: assignedCount };
}

export async function updateOrderItemsInternal(
    orderId: string,
    rawItems: RequestedOrderItemInput[],
    actor: InternalActor,
    scopeQuery: Record<string, unknown> = {}
): Promise<{ success: boolean; error?: string; subtotal?: number; total?: number; note?: string }> {
    if (!mongoose.Types.ObjectId.isValid(orderId)) {
        return { success: false, error: 'Invalid order ID' };
    }

    const normalized = normalizeRequestedOrderItems(rawItems);
    if (!normalized.ok) {
        return { success: false, error: normalized.error };
    }

    for (const item of normalized.items) {
        if (!mongoose.Types.ObjectId.isValid(item.productId)) {
            return { success: false, error: 'Invalid product ID in order items' };
        }
        if (item.sizeId && !mongoose.Types.ObjectId.isValid(item.sizeId)) {
            return { success: false, error: 'Invalid product variant ID in order items' };
        }
    }

    await connectToDatabase();

    const ord = await Order.findOne({
        _id: new mongoose.Types.ObjectId(orderId),
        isDeleted: { $ne: true },
        ...scopeQuery,
    });
    if (!ord) {
        return { success: false, error: 'Order not found or not accessible to your account' };
    }

    const editCheck = canEditOrderItems({ status: ord.status, courier: ord.courier });
    if (!editCheck.editable) {
        return { success: false, error: editCheck.reason || 'Order items cannot be edited in the current state' };
    }

    interface ExistingOrderItemLike {
        _id?: mongoose.Types.ObjectId;
        productId: mongoose.Types.ObjectId;
        productName: string;
        productImage?: string | null;
        productSlug?: string | null;
        sizeLabel?: string | null;
        sizeId?: mongoose.Types.ObjectId | null;
        unitPrice: number;
        originalPrice?: number | null;
        quantity: number;
        totalPrice: number;
    }

    const prevItems = (Array.isArray(ord.orderItems) ? ord.orderItems : []) as unknown as ExistingOrderItemLike[];
    const existingMap = new Map<string, ExistingOrderItemLike>();
    for (const it of prevItems) {
        const key = `${String(it.productId)}::${it.sizeId ? String(it.sizeId) : 'base'}`;
        existingMap.set(key, it);
    }

    const uniqueProdIds = Array.from(new Set(normalized.items.map((i) => i.productId))).map(
        (id) => new mongoose.Types.ObjectId(id)
    );
    const prodDocs = await Product.find({
        _id: { $in: uniqueProdIds },
        isDeleted: { $ne: true },
    })
        .select('_id name slug basePrice compareAtPrice stockQuantity isActive images sizes')
        .lean();

    interface LeanProductForEdit {
        _id: mongoose.Types.ObjectId;
        name: string;
        slug?: string | null;
        basePrice?: number;
        compareAtPrice?: number | null;
        stockQuantity?: number;
        isActive?: boolean;
        images?: Array<{ url?: string; isPrimary?: boolean }>;
        sizes?: Array<{
            _id: mongoose.Types.ObjectId;
            label?: string;
            mlValue?: string | null;
            price?: number;
            stockQuantity?: number;
            isDefault?: boolean;
            isActive?: boolean;
        }>;
    }

    const prodMap = new Map<string, LeanProductForEdit>();
    for (const p of prodDocs as unknown as LeanProductForEdit[]) {
        prodMap.set(String(p._id), p);
    }

    interface ResolvedNextItem {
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

    const mergedNext = new Map<string, ResolvedNextItem>();

    for (const reqItem of normalized.items) {
        const prod = prodMap.get(reqItem.productId);
        const existingDirect = existingMap.get(`${reqItem.productId}::${reqItem.sizeId || 'base'}`);

        let resolvedSizeId = reqItem.sizeId;
        let matchedSize: NonNullable<LeanProductForEdit['sizes']>[number] | undefined;

        if (prod && Array.isArray(prod.sizes)) {
            const activeSizes = prod.sizes.filter((s) => s && s.isActive !== false);
            if (resolvedSizeId) {
                matchedSize = prod.sizes.find((s) => String(s._id) === resolvedSizeId);
                if (!matchedSize) {
                    return { success: false, error: `Selected variant not found for ${prod.name}` };
                }
            } else if (activeSizes.length > 0 && !existingDirect) {
                matchedSize = activeSizes.find((s) => s.isDefault) || activeSizes[0];
                resolvedSizeId = String(matchedSize._id);
            }
        }

        const key = `${reqItem.productId}::${resolvedSizeId || 'base'}`;
        const existing = existingMap.get(key);
        if (!prod && !existing) {
            return { success: false, error: 'One or more selected products could not be found.' };
        }
        if (!existing && prod && prod.isActive === false) {
            return { success: false, error: `${prod.name} is inactive and cannot be added.` };
        }

        const unitPrice = existing
            ? Number(existing.unitPrice) || 0
            : matchedSize
                ? Number(matchedSize.price) || Number(prod?.basePrice) || 0
                : Number(prod?.basePrice) || 0;
        const originalPrice = existing
            ? existing.originalPrice !== undefined && existing.originalPrice !== null
                ? Number(existing.originalPrice)
                : null
            : prod?.compareAtPrice !== undefined && prod?.compareAtPrice !== null
                ? Number(prod.compareAtPrice)
                : null;
        const productName = existing
            ? String(existing.productName)
            : String(prod?.name || 'Product');
        const primaryImg = prod?.images?.find((img) => img?.isPrimary)?.url || prod?.images?.[0]?.url || null;
        const productImage = existing ? existing.productImage || null : primaryImg;
        const productSlug = existing ? existing.productSlug || null : prod?.slug || null;
        const sizeLabel = existing
            ? existing.sizeLabel || null
            : matchedSize
                ? matchedSize.mlValue
                    ? `${matchedSize.label} (${matchedSize.mlValue})`
                    : String(matchedSize.label || '')
                : null;

        const prevEntry = mergedNext.get(key);
        if (prevEntry) {
            prevEntry.quantity = Math.min(999, prevEntry.quantity + reqItem.quantity);
            prevEntry.totalPrice = prevEntry.unitPrice * prevEntry.quantity;
        } else {
            mergedNext.set(key, {
                productId: new mongoose.Types.ObjectId(reqItem.productId),
                productName,
                productImage,
                productSlug,
                sizeLabel,
                sizeId: resolvedSizeId ? new mongoose.Types.ObjectId(resolvedSizeId) : null,
                unitPrice,
                originalPrice,
                quantity: reqItem.quantity,
                totalPrice: unitPrice * reqItem.quantity,
            });
        }
    }

    const nextOrderItems = Array.from(mergedNext.values());
    const deltas = computeOrderItemStockDeltas(prevItems, nextOrderItems);
    const createdBy =
        actor.userId && mongoose.Types.ObjectId.isValid(actor.userId)
            ? new mongoose.Types.ObjectId(actor.userId)
            : actor.name;

    if (Boolean(ord.stockDeducted) && !Boolean(ord.stockRestored) && deltas.length > 0) {
        const appliedDeductions: Array<{ productId: string; sizeId: string | null; delta: number; name: string }> = [];
        const stockMovementsToLog: Array<{
            productId: mongoose.Types.ObjectId;
            variantId: mongoose.Types.ObjectId | null;
            change: number;
            stockAfter: number;
            reason: 'admin_adjustment' | 'restock';
        }> = [];

        const syncVariantProductTotals = async (prodDoc: LeanProductForEdit, targetSizeId: string | null) => {
            const sizesArr = Array.isArray(prodDoc.sizes) ? prodDoc.sizes : [];
            const variantSum = sizesArr.reduce((sum, s) => sum + (Number(s.stockQuantity) || 0), 0);
            const matched = targetSizeId ? sizesArr.find((s) => String(s._id) === targetSizeId) : undefined;
            const stockAfter = matched ? Number(matched.stockQuantity) || 0 : variantSum;
            await Product.updateOne(
                { _id: prodDoc._id },
                { $set: { stockQuantity: variantSum, inStock: variantSum > 0 } }
            );
            return stockAfter;
        };

        for (const d of deltas.filter((x) => x.delta > 0)) {
            const prodObjId = new mongoose.Types.ObjectId(d.productId);
            const prodName = prodMap.get(d.productId)?.name || 'Product';
            let updatedProd: LeanProductForEdit | null = null;
            let stockAfter = 0;

            if (d.sizeId) {
                const sizeObjId = new mongoose.Types.ObjectId(d.sizeId);
                updatedProd = (await Product.findOneAndUpdate(
                    {
                        _id: prodObjId,
                        sizes: { $elemMatch: { _id: sizeObjId, stockQuantity: { $gte: d.delta } } },
                    },
                    { $inc: { 'sizes.$.stockQuantity': -d.delta } },
                    { new: true }
                ).lean()) as unknown as LeanProductForEdit | null;
                if (updatedProd) {
                    stockAfter = await syncVariantProductTotals(updatedProd, d.sizeId);
                }
            } else {
                updatedProd = (await Product.findOneAndUpdate(
                    { _id: prodObjId, stockQuantity: { $gte: d.delta } },
                    { $inc: { stockQuantity: -d.delta } },
                    { new: true }
                ).lean()) as unknown as LeanProductForEdit | null;
                if (updatedProd) {
                    stockAfter = Math.max(0, Number(updatedProd.stockQuantity) || 0);
                    await Product.updateOne({ _id: prodObjId }, { $set: { inStock: stockAfter > 0 } });
                }
            }

            if (!updatedProd) {
                // Roll back previously deducted items in this batch
                for (const prev of appliedDeductions) {
                    const rProdId = new mongoose.Types.ObjectId(prev.productId);
                    if (prev.sizeId) {
                        const restored = (await Product.findOneAndUpdate(
                            { _id: rProdId, 'sizes._id': new mongoose.Types.ObjectId(prev.sizeId) },
                            { $inc: { 'sizes.$.stockQuantity': prev.delta } },
                            { new: true }
                        ).lean()) as unknown as LeanProductForEdit | null;
                        if (restored) await syncVariantProductTotals(restored, prev.sizeId);
                    } else {
                        const restored = (await Product.findOneAndUpdate(
                            { _id: rProdId },
                            { $inc: { stockQuantity: prev.delta }, $set: { inStock: true } },
                            { new: true }
                        ).lean()) as unknown as LeanProductForEdit | null;
                        void restored;
                    }
                }
                return { success: false, error: `Insufficient stock for ${prodName}` };
            }

            appliedDeductions.push({ productId: d.productId, sizeId: d.sizeId, delta: d.delta, name: prodName });
            stockMovementsToLog.push({
                productId: prodObjId,
                variantId: d.sizeId ? new mongoose.Types.ObjectId(d.sizeId) : null,
                change: -d.delta,
                stockAfter,
                reason: 'admin_adjustment',
            });
        }

        for (const d of deltas.filter((x) => x.delta < 0)) {
            const restoreQty = Math.abs(d.delta);
            const prodObjId = new mongoose.Types.ObjectId(d.productId);
            let stockAfter = 0;

            if (d.sizeId) {
                const updatedProd = (await Product.findOneAndUpdate(
                    { _id: prodObjId, 'sizes._id': new mongoose.Types.ObjectId(d.sizeId) },
                    { $inc: { 'sizes.$.stockQuantity': restoreQty }, $set: { inStock: true } },
                    { new: true }
                ).lean()) as unknown as LeanProductForEdit | null;
                if (updatedProd) {
                    stockAfter = await syncVariantProductTotals(updatedProd, d.sizeId);
                }
            } else {
                const updatedProd = (await Product.findOneAndUpdate(
                    { _id: prodObjId },
                    { $inc: { stockQuantity: restoreQty }, $set: { inStock: true } },
                    { new: true }
                ).lean()) as unknown as LeanProductForEdit | null;
                if (updatedProd) {
                    stockAfter = Number(updatedProd.stockQuantity) || 0;
                }
            }

            stockMovementsToLog.push({
                productId: prodObjId,
                variantId: d.sizeId ? new mongoose.Types.ObjectId(d.sizeId) : null,
                change: restoreQty,
                stockAfter,
                reason: 'restock',
            });
        }

        for (const mv of stockMovementsToLog) {
            await StockMovement.create({
                productId: mv.productId,
                variantId: mv.variantId,
                orderId: ord._id,
                change: mv.change,
                stockAfter: mv.stockAfter,
                reason: mv.reason,
                reference: `Order #${ord.orderNumber} items edited`,
                createdBy,
            });
        }
    }

    const oldTotal = Number(ord.total) || 0;
    const { subtotal, total } = computeEditedOrderTotals({
        items: nextOrderItems,
        discountAmount: ord.discountAmount,
        shippingCost: ord.shippingCost,
        tax: ord.tax,
    });

    const toSnapshots = (list: Array<{ productId: unknown; sizeId?: unknown; productName: string; sizeLabel?: string | null; unitPrice: number; quantity: number }>): OrderItemSnapshot[] =>
        list.map((it) => ({
            productId: String(it.productId),
            sizeId: it.sizeId ? String(it.sizeId) : null,
            productName: String(it.productName),
            sizeLabel: it.sizeLabel || null,
            unitPrice: Number(it.unitPrice) || 0,
            quantity: Number(it.quantity) || 1,
        }));

    const note = buildOrderItemsDiffNote(
        toSnapshots(prevItems),
        toSnapshots(nextOrderItems),
        oldTotal,
        total
    );

    ord.set('orderItems', nextOrderItems);
    ord.subtotal = subtotal;
    ord.total = total;
    if (!Array.isArray(ord.activity)) ord.activity = [];
    ord.activity.push({
        type: 'note',
        by: actor.name,
        note: `Edited items: ${note}`,
        at: new Date(),
    });
    await ord.save();

    await notifyStorefront(['orders', 'products', 'sections']).catch(() => {});
    revalidatePath('/admin/orders');
    revalidatePath(`/admin/orders/${orderId}`);
    revalidatePath('/staff/orders');
    revalidatePath(`/staff/orders/${orderId}`);
    revalidatePath('/staff');

    return { success: true, subtotal, total, note };
}
