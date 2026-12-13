import connectToDatabase from '../mongodb';
import Order from '../models/Order';
import BlockedEntity, { IBlockedEntity, BlockAction } from '../models/BlockedEntity';
import SiteSetting from '../models/SiteSetting';
import { normalizeBdPhone } from './phone';

export interface OrderGuardConfig {
    maxOrdersPerPhonePerHour: number;
    maxOrdersPerPhonePerDay: number;
    maxOrdersPerIpPerHour: number;
    duplicateOrderCooldownSeconds: number;
    autoHoldScoreThreshold: number;
    blockScoreThreshold: number;
    enablePhoneOtpVerification: boolean;
    enableAbuseBlocking: boolean;
}

export const DEFAULT_GUARD_CONFIG: OrderGuardConfig = {
    maxOrdersPerPhonePerHour: 2,
    maxOrdersPerPhonePerDay: 4,
    maxOrdersPerIpPerHour: 5,
    duplicateOrderCooldownSeconds: 300, // 5 minutes
    autoHoldScoreThreshold: 60,
    blockScoreThreshold: 85,
    enablePhoneOtpVerification: true,
    enableAbuseBlocking: true,
};

const GUARD_CONFIG_KEY = 'order_guard_config';

/**
 * Retrieves the active Order Guard configuration, falling back to defaults.
 */
export async function getOrderGuardConfig(): Promise<OrderGuardConfig> {
    try {
        await connectToDatabase();
        const doc = await SiteSetting.findOne({ key: GUARD_CONFIG_KEY }).lean();
        if (doc && doc.value) {
            return {
                ...DEFAULT_GUARD_CONFIG,
                ...(doc.value as unknown as Partial<OrderGuardConfig>),
            };
        }
    } catch {
        // Fall back to default config if database unavailable
    }
    return { ...DEFAULT_GUARD_CONFIG };
}

/**
 * Updates the Order Guard configuration in SiteSetting.
 */
export async function updateOrderGuardConfig(updates: Partial<OrderGuardConfig>): Promise<OrderGuardConfig> {
    await connectToDatabase();
    const current = await getOrderGuardConfig();
    const merged = { ...current, ...updates };

    await SiteSetting.findOneAndUpdate(
        { key: GUARD_CONFIG_KEY },
        {
            key: GUARD_CONFIG_KEY,
            value: merged,
            description: 'Configuration for Order Guard, Velocity Limits, and Abuse Prevention',
            updatedAt: new Date(),
        },
        { upsert: true, new: true }
    );

    return merged;
}

export interface OrderGuardCheckInput {
    phone: string;
    ip?: string;
    deviceId?: string;
    orderTotal?: number;
    itemCount?: number;
}

export interface OrderGuardDecision {
    allowed: boolean;
    action: 'allow' | 'hold' | 'block' | 'otp_required';
    reasons: string[];
    matchedRule?: {
        type: string;
        value: string;
        action: BlockAction;
        reason: string;
    };
    cooldownActive?: boolean;
}

/**
 * Core Order Guard engine: Evaluates incoming order attempts against
 * active blocklists, velocity thresholds, and duplicate spam limits.
 */
export async function evaluateOrderGuard(input: OrderGuardCheckInput): Promise<OrderGuardDecision> {
    await connectToDatabase();
    const config = await getOrderGuardConfig();

    const reasons: string[] = [];
    const normPhone = normalizeBdPhone(input.phone) || input.phone.trim();
    const now = new Date();

    // 1. Check Blocked Entities (Phone, IP, Device)
    if (config.enableAbuseBlocking) {
        const queryConditions: Array<Record<string, unknown>> = [];

        if (normPhone) {
            queryConditions.push({ type: 'phone', value: normPhone });
        }
        if (input.ip && input.ip.trim()) {
            queryConditions.push({ type: 'ip', value: input.ip.trim() });
        }
        if (input.deviceId && input.deviceId.trim()) {
            queryConditions.push({ type: 'device', value: input.deviceId.trim() });
        }

        if (queryConditions.length > 0) {
            const matchedBlocks = await BlockedEntity.find({
                isActive: true,
                $or: queryConditions,
                $and: [
                    {
                        $or: [
                            { expiresAt: null },
                            { expiresAt: { $gt: now } },
                        ],
                    },
                ],
            });

            if (matchedBlocks.length > 0) {
                // Find highest priority block: 'block' > 'hold' > 'otp_required'
                const primaryBlock = matchedBlocks.find(b => b.action === 'block') ||
                    matchedBlocks.find(b => b.action === 'hold') ||
                    matchedBlocks[0];

                // Increment hit counter asynchronously
                BlockedEntity.findByIdAndUpdate(primaryBlock._id, {
                    $inc: { hitCount: 1 },
                    lastHitAt: now,
                }).exec().catch(() => {});

                if (primaryBlock.action === 'block') {
                    return {
                        allowed: false,
                        action: 'block',
                        reasons: [`Blocked entity match: ${primaryBlock.type.toUpperCase()} [${primaryBlock.value}] is blacklisted (${primaryBlock.reason})`],
                        matchedRule: {
                            type: primaryBlock.type,
                            value: primaryBlock.value,
                            action: primaryBlock.action,
                            reason: primaryBlock.reason,
                        },
                    };
                }

                if (primaryBlock.action === 'hold') {
                    return {
                        allowed: true,
                        action: 'hold',
                        reasons: [`Order Guard rule triggered: ${primaryBlock.type.toUpperCase()} flagged for auto-hold (${primaryBlock.reason})`],
                        matchedRule: {
                            type: primaryBlock.type,
                            value: primaryBlock.value,
                            action: primaryBlock.action,
                            reason: primaryBlock.reason,
                        },
                    };
                }

                if (primaryBlock.action === 'otp_required') {
                    return {
                        allowed: true,
                        action: 'otp_required',
                        reasons: [`Verification required: ${primaryBlock.type.toUpperCase()} flagged for mandatory OTP`],
                        matchedRule: {
                            type: primaryBlock.type,
                            value: primaryBlock.value,
                            action: primaryBlock.action,
                            reason: primaryBlock.reason,
                        },
                    };
                }
            }
        }
    }

    // 2. Velocity Checks for Phone Number
    if (normPhone) {
        const safePhone = normPhone.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
        const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

        const [ordersLastHour, ordersLastDay] = await Promise.all([
            Order.countDocuments({
                isDeleted: { $ne: true },
                createdAt: { $gte: oneHourAgo },
                $or: [
                    { shippingPhone: { $regex: safePhone, $options: 'i' } },
                    { 'customer.phone': { $regex: safePhone, $options: 'i' } },
                ],
            }),
            Order.countDocuments({
                isDeleted: { $ne: true },
                createdAt: { $gte: oneDayAgo },
                $or: [
                    { shippingPhone: { $regex: safePhone, $options: 'i' } },
                    { 'customer.phone': { $regex: safePhone, $options: 'i' } },
                ],
            }),
        ]);

        if (ordersLastHour >= config.maxOrdersPerPhonePerHour) {
            reasons.push(`Phone velocity limit exceeded: ${ordersLastHour} orders in the last 1 hour (max allowed: ${config.maxOrdersPerPhonePerHour})`);
            return {
                allowed: true,
                action: 'hold',
                reasons,
            };
        }

        if (ordersLastDay >= config.maxOrdersPerPhonePerDay) {
            reasons.push(`Daily phone velocity limit reached: ${ordersLastDay} orders in 24 hours (max allowed: ${config.maxOrdersPerPhonePerDay})`);
            return {
                allowed: true,
                action: 'hold',
                reasons,
            };
        }
    }

    // 3. Velocity Checks for IP Address
    if (input.ip && input.ip.trim()) {
        const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
        const ordersLastHourByIp = await Order.countDocuments({
            isDeleted: { $ne: true },
            createdAt: { $gte: oneHourAgo },
            'meta.ip': input.ip.trim(),
        });

        if (ordersLastHourByIp >= config.maxOrdersPerIpPerHour) {
            reasons.push(`IP velocity limit exceeded: ${ordersLastHourByIp} orders from IP ${input.ip} in 1 hour (max allowed: ${config.maxOrdersPerIpPerHour})`);
            return {
                allowed: true,
                action: 'hold',
                reasons,
            };
        }
    }

    // 4. Duplicate Order Cooldown Check
    if (normPhone && config.duplicateOrderCooldownSeconds > 0) {
        const safePhone = normPhone.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const cooldownThreshold = new Date(Date.now() - config.duplicateOrderCooldownSeconds * 1000);
        const recentDuplicate = await Order.findOne({
            isDeleted: { $ne: true },
            createdAt: { $gte: cooldownThreshold },
            $or: [
                { shippingPhone: { $regex: safePhone, $options: 'i' } },
                { 'customer.phone': { $regex: safePhone, $options: 'i' } },
            ],
        }).sort({ createdAt: -1 }).lean();

        if (recentDuplicate) {
            reasons.push(`Duplicate submission cooldown active: An order was placed ${Math.round((Date.now() - new Date(recentDuplicate.createdAt).getTime()) / 1000)}s ago with this phone.`);
            return {
                allowed: true,
                action: 'hold',
                reasons,
                cooldownActive: true,
            };
        }
    }

    return {
        allowed: true,
        action: 'allow',
        reasons: ['Passed all Order Guard velocity, abuse blacklist, and cooldown checks.'],
    };
}
