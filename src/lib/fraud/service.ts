import connectToDatabase from '../mongodb';
import Order from '../models/Order';
import CustomerRisk, { ICustomerRisk, IRiskStats } from '../models/CustomerRisk';
import { normalizeBdPhone } from './phone';
import { computeFraudScore, AUTO_HOLD_HIGH_RISK } from './score';
import { steadfastAdapter } from '../couriers/steadfast';
import { updateOrderStatusInternal } from '../db/omsInternal';

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function getCustomerRiskProfile(rawPhone: string, forceRefresh = false): Promise<ICustomerRisk> {
    await connectToDatabase();
    const phone = normalizeBdPhone(rawPhone);

    if (!phone) {
        // Return blank default low risk
        return {
            phone: 'unknown',
            score: 0,
            band: 'low',
            stats: {
                totalOrders: 0,
                deliveredCount: 0,
                cancelledCount: 0,
                returnedCount: 0,
                returnMissingCount: 0,
                distinctAddressesCount: 0,
                recentOrders24hCount: 0,
                maxCodValue: 0,
            },
            factors: [],
            computedAt: new Date(),
        } as unknown as ICustomerRisk;
    }

    // Check 24-hour cache unless forceRefresh is requested
    if (!forceRefresh) {
        const cached = await CustomerRisk.findOne({ phone }).lean();
        if (cached) {
            const isFresh = Date.now() - new Date(cached.computedAt).getTime() < 24 * 60 * 60 * 1000;
            if (isFresh) {
                return cached as unknown as ICustomerRisk;
            }
        }
    }

    // Query order history
    const safePhone = escapeRegex(phone);
    const pastOrders = await Order.find({
        isDeleted: { $ne: true },
        $or: [
            { shippingPhone: { $regex: safePhone, $options: 'i' } },
            { 'customer.phone': { $regex: safePhone, $options: 'i' } },
        ],
    })
        .select({
            status: 1,
            shippingAddressLine1: 1,
            shippingCity: 1,
            paymentMethod: 1,
            total: 1,
            createdAt: 1,
        })
        .lean();

    const stats: IRiskStats = {
        totalOrders: pastOrders.length,
        deliveredCount: 0,
        cancelledCount: 0,
        returnedCount: 0,
        returnMissingCount: 0,
        distinctAddressesCount: 0,
        recentOrders24hCount: 0,
        maxCodValue: 0,
    };

    const addresses = new Set<string>();
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;

    interface PastOrderSummary {
        status?: string;
        shippingAddressLine1?: string;
        shippingCity?: string;
        paymentMethod?: string;
        total?: number;
        createdAt?: Date;
    }

    for (const ord of (pastOrders as unknown as PastOrderSummary[])) {
        const st = (ord.status || '').toLowerCase();
        if (st === 'delivered') stats.deliveredCount++;
        else if (st === 'cancelled') stats.cancelledCount++;
        else if (st === 'returning' || st === 'return_received' || st === 'partial_return' || st === 'paid_return') stats.returnedCount++;
        else if (st === 'return_missing') stats.returnMissingCount++;

        if (ord.shippingAddressLine1) {
            addresses.add(`${ord.shippingAddressLine1}_${ord.shippingCity || ''}`.toLowerCase());
        }

        if (ord.createdAt && new Date(ord.createdAt).getTime() > oneDayAgo) {
            stats.recentOrders24hCount++;
        }

        if (ord.paymentMethod === 'cod' && (ord.total || 0) > stats.maxCodValue) {
            stats.maxCodValue = ord.total || 0;
        }
    }
    stats.distinctAddressesCount = addresses.size;

    // Optional secondary courier check
    let courierSignal: number | null = null;
    try {
        const courierData = await steadfastAdapter.checkDeliverySuccess(phone);
        if (courierData) {
            courierSignal = courierData.returnRatePercent;
        }
    } catch {
        // Silently skip if unavailable
    }

    const calculated = computeFraudScore({
        phone,
        stats,
        courierDeliveryRatePercent: courierSignal,
    });

    const doc = await CustomerRisk.findOneAndUpdate(
        { phone },
        {
            score: calculated.score,
            band: calculated.band,
            stats,
            factors: calculated.factors,
            computedAt: new Date(),
        },
        { upsert: true, new: true }
    );

    return doc;
}

export async function evaluateOrderRisk(orderId: string, forceRefresh = false): Promise<ICustomerRisk | null> {
    await connectToDatabase();
    const order = await Order.findById(orderId);
    if (!order) return null;

    const phone = order.shippingPhone;
    if (!phone) return null;

    const profile = await getCustomerRiskProfile(phone, forceRefresh);

    order.fraudScore = profile.score;
    order.fraudMeta = {
        band: profile.band,
        factors: profile.factors,
        stats: profile.stats,
        computedAt: profile.computedAt,
    };
    await order.save();

    // Auto-hold behavior trigger if enabled
    if (AUTO_HOLD_HIGH_RISK && profile.band === 'high') {
        const currentStatus = order.status;
        if (currentStatus === 'pending' || currentStatus === 'confirmed') {
            await updateOrderStatusInternal(
                String(order._id),
                'on_hold',
                `Automated Fraud Guard: Placed on hold due to high risk score (${profile.score}%)`,
                { name: 'system:fraud_guard', isSystem: true }
            );
        }
    }

    return profile;
}
