import { test } from 'node:test';
import assert from 'node:assert/strict';

// Standalone test suite for Order Guard rule matching, velocity limits, and multi-courier success rate aggregation

function evaluateMockGuardCheck({
    phone,
    ip,
    deviceId,
    activeBlocks,
    recentOrdersWithPhone1h,
    recentOrdersWithPhone24h,
    recentOrdersWithIp1h,
    secondsSinceLastOrder,
    config,
}) {
    const reasons = [];
    const now = new Date();

    if (config.enableAbuseBlocking) {
        for (const block of activeBlocks) {
            if (!block.isActive) continue;
            if (block.expiresAt && new Date(block.expiresAt) <= now) continue;

            const matchPhone = block.type === 'phone' && phone && block.value === phone;
            const matchIp = block.type === 'ip' && ip && block.value === ip;
            const matchDevice = block.type === 'device' && deviceId && block.value === deviceId;

            if (matchPhone || matchIp || matchDevice) {
                if (block.action === 'block') {
                    return {
                        allowed: false,
                        action: 'block',
                        reasons: [`Blocked entity match: ${block.type} is blacklisted (${block.reason})`],
                        matchedRule: block,
                    };
                }
                if (block.action === 'hold') {
                    return {
                        allowed: true,
                        action: 'hold',
                        reasons: [`Flagged for auto-hold: ${block.reason}`],
                        matchedRule: block,
                    };
                }
                if (block.action === 'otp_required') {
                    return {
                        allowed: true,
                        action: 'otp_required',
                        reasons: [`Flagged for OTP verification: ${block.reason}`],
                        matchedRule: block,
                    };
                }
            }
        }
    }

    if (phone) {
        if (recentOrdersWithPhone1h >= config.maxOrdersPerPhonePerHour) {
            reasons.push(`Phone velocity limit exceeded: ${recentOrdersWithPhone1h} orders in 1h`);
            return { allowed: true, action: 'hold', reasons };
        }
        if (recentOrdersWithPhone24h >= config.maxOrdersPerPhonePerDay) {
            reasons.push(`Daily phone velocity limit exceeded: ${recentOrdersWithPhone24h} orders in 24h`);
            return { allowed: true, action: 'hold', reasons };
        }
    }

    if (ip && recentOrdersWithIp1h >= config.maxOrdersPerIpPerHour) {
        reasons.push(`IP velocity limit exceeded: ${recentOrdersWithIp1h} orders from IP in 1h`);
        return { allowed: true, action: 'hold', reasons };
    }

    if (typeof secondsSinceLastOrder === 'number' && secondsSinceLastOrder < config.duplicateOrderCooldownSeconds) {
        reasons.push(`Duplicate submission cooldown active: ${secondsSinceLastOrder}s ago`);
        return { allowed: true, action: 'hold', reasons, cooldownActive: true };
    }

    return { allowed: true, action: 'allow', reasons: ['All guard checks passed'] };
}

function aggregateMultiCourierStats(couriers, internalShop) {
    let totalParcels = internalShop.totalOrders;
    let totalDelivered = internalShop.delivered;
    let totalCancelled = internalShop.cancelled;
    let totalReturned = internalShop.returned;

    for (const c of couriers) {
        totalParcels += c.totalOrders;
        totalDelivered += c.deliveredCount;
        totalCancelled += c.cancelledCount;
        totalReturned += c.returnedCount;
    }

    const overallSuccessRate = totalParcels > 0
        ? Math.round((totalDelivered / totalParcels) * 100)
        : 100;

    let riskRating = 'safe';
    if (overallSuccessRate < 50 || (totalReturned >= 2 && overallSuccessRate < 65)) {
        riskRating = 'high_risk';
    } else if (overallSuccessRate < 80 || totalCancelled >= 2) {
        riskRating = 'caution';
    }

    return {
        overallSuccessRate,
        totalParcels,
        totalDelivered,
        totalCancelled,
        totalReturned,
        riskRating,
    };
}

test('Order Guard - Blacklisted phone rejects order immediately', () => {
    const config = {
        maxOrdersPerPhonePerHour: 2,
        maxOrdersPerPhonePerDay: 4,
        maxOrdersPerIpPerHour: 5,
        duplicateOrderCooldownSeconds: 300,
        enableAbuseBlocking: true,
    };

    const activeBlocks = [
        {
            type: 'phone',
            value: '01711223344',
            action: 'block',
            reason: 'Excessive COD returns',
            isActive: true,
            expiresAt: null,
        },
    ];

    const decision = evaluateMockGuardCheck({
        phone: '01711223344',
        ip: '103.205.71.12',
        activeBlocks,
        recentOrdersWithPhone1h: 0,
        recentOrdersWithPhone24h: 0,
        recentOrdersWithIp1h: 0,
        config,
    });

    assert.equal(decision.allowed, false);
    assert.equal(decision.action, 'block');
    assert.ok(decision.reasons[0].includes('Excessive COD returns'));
});

test('Order Guard - Blacklisted IP flags order for auto-hold', () => {
    const config = {
        maxOrdersPerPhonePerHour: 2,
        maxOrdersPerPhonePerDay: 4,
        maxOrdersPerIpPerHour: 5,
        duplicateOrderCooldownSeconds: 300,
        enableAbuseBlocking: true,
    };

    const activeBlocks = [
        {
            type: 'ip',
            value: '103.205.71.12',
            action: 'hold',
            reason: 'Suspicious proxy address',
            isActive: true,
            expiresAt: null,
        },
    ];

    const decision = evaluateMockGuardCheck({
        phone: '01812345678',
        ip: '103.205.71.12',
        activeBlocks,
        recentOrdersWithPhone1h: 0,
        recentOrdersWithPhone24h: 0,
        recentOrdersWithIp1h: 0,
        config,
    });

    assert.equal(decision.allowed, true);
    assert.equal(decision.action, 'hold');
    assert.ok(decision.reasons[0].includes('Suspicious proxy address'));
});

test('Order Guard - Ignores expired blacklists', () => {
    const config = {
        maxOrdersPerPhonePerHour: 2,
        maxOrdersPerPhonePerDay: 4,
        maxOrdersPerIpPerHour: 5,
        duplicateOrderCooldownSeconds: 300,
        enableAbuseBlocking: true,
    };

    const activeBlocks = [
        {
            type: 'phone',
            value: '01711223344',
            action: 'block',
            reason: 'Temporary ban',
            isActive: true,
            expiresAt: new Date(Date.now() - 3600 * 1000).toISOString(), // expired 1h ago
        },
    ];

    const decision = evaluateMockGuardCheck({
        phone: '01711223344',
        ip: '103.205.71.12',
        activeBlocks,
        recentOrdersWithPhone1h: 0,
        recentOrdersWithPhone24h: 0,
        recentOrdersWithIp1h: 0,
        config,
    });

    assert.equal(decision.allowed, true);
    assert.equal(decision.action, 'allow');
});

test('Order Guard - Phone velocity limit triggers auto-hold', () => {
    const config = {
        maxOrdersPerPhonePerHour: 2,
        maxOrdersPerPhonePerDay: 4,
        maxOrdersPerIpPerHour: 5,
        duplicateOrderCooldownSeconds: 300,
        enableAbuseBlocking: true,
    };

    const decision = evaluateMockGuardCheck({
        phone: '01712345678',
        ip: '103.205.71.12',
        activeBlocks: [],
        recentOrdersWithPhone1h: 2, // At threshold
        recentOrdersWithPhone24h: 2,
        recentOrdersWithIp1h: 0,
        config,
    });

    assert.equal(decision.allowed, true);
    assert.equal(decision.action, 'hold');
    assert.ok(decision.reasons[0].includes('Phone velocity limit exceeded'));
});

test('Order Guard - Duplicate cooldown triggers hold within cooldown window', () => {
    const config = {
        maxOrdersPerPhonePerHour: 5,
        maxOrdersPerPhonePerDay: 10,
        maxOrdersPerIpPerHour: 10,
        duplicateOrderCooldownSeconds: 300,
        enableAbuseBlocking: true,
    };

    const decision = evaluateMockGuardCheck({
        phone: '01712345678',
        ip: '103.205.71.12',
        activeBlocks: [],
        recentOrdersWithPhone1h: 0,
        recentOrdersWithPhone24h: 0,
        recentOrdersWithIp1h: 0,
        secondsSinceLastOrder: 45, // 45 seconds ago (< 300s)
        config,
    });

    assert.equal(decision.action, 'hold');
    assert.equal(decision.cooldownActive, true);
});

test('Multi-Courier Aggregator - Computes correct success rate across 5 couriers and shop', () => {
    const couriers = [
        { courier: 'steadfast', totalOrders: 5, deliveredCount: 4, cancelledCount: 1, returnedCount: 0 },
        { courier: 'pathao', totalOrders: 3, deliveredCount: 3, cancelledCount: 0, returnedCount: 0 },
        { courier: 'redx', totalOrders: 2, deliveredCount: 2, cancelledCount: 0, returnedCount: 0 },
        { courier: 'carrybee', totalOrders: 1, deliveredCount: 1, cancelledCount: 0, returnedCount: 0 },
        { courier: 'paperfly', totalOrders: 2, deliveredCount: 1, cancelledCount: 0, returnedCount: 1 },
    ];

    const internalShop = {
        totalOrders: 3,
        delivered: 3,
        cancelled: 0,
        returned: 0,
    };

    // Total parcels: 5 + 3 + 2 + 1 + 2 + 3 = 16
    // Total delivered: 4 + 3 + 2 + 1 + 1 + 3 = 14
    // Success rate: Math.round((14 / 16) * 100) = 88%
    const res = aggregateMultiCourierStats(couriers, internalShop);

    assert.equal(res.totalParcels, 16);
    assert.equal(res.totalDelivered, 14);
    assert.equal(res.overallSuccessRate, 88);
    assert.equal(res.riskRating, 'safe');
});

test('Multi-Courier Aggregator - Flags high-risk when delivery rate is below 50%', () => {
    const couriers = [
        { courier: 'steadfast', totalOrders: 4, deliveredCount: 1, cancelledCount: 1, returnedCount: 2 },
        { courier: 'pathao', totalOrders: 2, deliveredCount: 0, cancelledCount: 1, returnedCount: 1 },
        { courier: 'redx', totalOrders: 0, deliveredCount: 0, cancelledCount: 0, returnedCount: 0 },
        { courier: 'carrybee', totalOrders: 0, deliveredCount: 0, cancelledCount: 0, returnedCount: 0 },
        { courier: 'paperfly', totalOrders: 1, deliveredCount: 0, cancelledCount: 0, returnedCount: 1 },
    ];

    const internalShop = {
        totalOrders: 1,
        delivered: 0,
        cancelled: 1,
        returned: 0,
    };

    // Total parcels: 4 + 2 + 0 + 0 + 1 + 1 = 8
    // Total delivered: 1
    // Success rate: 13%
    const res = aggregateMultiCourierStats(couriers, internalShop);

    assert.equal(res.overallSuccessRate, 13);
    assert.equal(res.riskRating, 'high_risk');
});
