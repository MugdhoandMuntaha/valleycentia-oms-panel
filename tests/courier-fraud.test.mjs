import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeBdPhone, isValidBdPhone } from '../src/lib/fraud/phone.ts';
import { computeFraudScore, HIGH_RISK_THRESHOLD, MEDIUM_RISK_THRESHOLD } from '../src/lib/fraud/score.ts';
import { normalizeSteadfastStatus } from '../src/lib/couriers/normalizers/steadfast.ts';
import { normalizePathaoStatus } from '../src/lib/couriers/normalizers/pathao.ts';
import { normalizeRedxStatus } from '../src/lib/couriers/normalizers/redx.ts';
import { normalizeCarrybeeStatus } from '../src/lib/couriers/normalizers/carrybee.ts';

test('Bangladesh Phone Normalizer & Validator', async (t) => {
    await t.test('normalizes 11-digit mobile number with or without +88 / 88 / spaces', () => {
        assert.equal(normalizeBdPhone('01712345678'), '01712345678');
        assert.equal(normalizeBdPhone('+8801712345678'), '01712345678');
        assert.equal(normalizeBdPhone('8801712345678'), '01712345678');
        assert.equal(normalizeBdPhone('017 12-345 678'), '01712345678');
        assert.equal(normalizeBdPhone('+880 1819 123 456'), '01819123456');
    });

    await t.test('detects valid operator prefixes (013, 014, 015, 016, 017, 018, 019)', () => {
        assert.equal(isValidBdPhone('01712345678'), true);
        assert.equal(isValidBdPhone('01812345678'), true);
        assert.equal(isValidBdPhone('01912345678'), true);
        assert.equal(isValidBdPhone('01512345678'), true);
        assert.equal(isValidBdPhone('01612345678'), true);
        assert.equal(isValidBdPhone('01312345678'), true);
        assert.equal(isValidBdPhone('01412345678'), true);
    });

    await t.test('rejects invalid phones (short, long, bad operator, dummy strings)', () => {
        assert.equal(isValidBdPhone('01212345678'), false); // 012 is not assigned
        assert.equal(isValidBdPhone('017123456'), false);    // too short
        assert.equal(isValidBdPhone('0171234567899'), false); // too long
        assert.equal(isValidBdPhone('abcdefghijk'), false);
        assert.equal(normalizeBdPhone(''), '');
    });
});

test('Steadfast Status Normalizer', async (t) => {
    await t.test('maps in_review, pending to internal pending / shipped', () => {
        const res1 = normalizeSteadfastStatus('pending');
        assert.equal(res1.internalCourierStatus, 'pending');
        assert.equal(res1.suggestedOrderStatus, 'shipped');

        const res2 = normalizeSteadfastStatus('in_review');
        assert.equal(res2.internalCourierStatus, 'pending');
        assert.equal(res2.suggestedOrderStatus, 'shipped');
    });

    await t.test('maps delivered, partial_delivered to delivered / partial_delivered', () => {
        const del = normalizeSteadfastStatus('delivered');
        assert.equal(del.internalCourierStatus, 'delivered');
        assert.equal(del.suggestedOrderStatus, 'delivered');

        const part = normalizeSteadfastStatus('partial_delivered');
        assert.equal(part.internalCourierStatus, 'partial_delivered');
        assert.equal(part.suggestedOrderStatus, 'partial_delivered');

        const partRet = normalizeSteadfastStatus('partial_return');
        assert.equal(partRet.internalCourierStatus, 'partial_return');
        assert.equal(partRet.suggestedOrderStatus, 'partial_return');

        const paidRet = normalizeSteadfastStatus('paid_return');
        assert.equal(paidRet.internalCourierStatus, 'paid_return');
        assert.equal(paidRet.suggestedOrderStatus, 'paid_return');
    });

    await t.test('maps cancelled, cancelled_by_merchant to cancelled', () => {
        const c1 = normalizeSteadfastStatus('cancelled');
        assert.equal(c1.internalCourierStatus, 'cancelled');
        assert.equal(c1.suggestedOrderStatus, 'cancelled');
    });

    await t.test('maps return statuses to returning', () => {
        const r1 = normalizeSteadfastStatus('return');
        assert.equal(r1.internalCourierStatus, 'returning');
        assert.equal(r1.suggestedOrderStatus, 'returning');
    });
});

test('Pathao Status Normalizer', async (t) => {
    await t.test('maps Pickup_Requested to internal pending', () => {
        const res = normalizePathaoStatus('Pickup_Requested');
        assert.equal(res.internalCourierStatus, 'pending');
        assert.equal(res.suggestedOrderStatus, 'shipped');
    });

    await t.test('maps In_Transit to in_transit', () => {
        const res = normalizePathaoStatus('In_Transit');
        assert.equal(res.internalCourierStatus, 'in_transit');
        assert.equal(res.suggestedOrderStatus, 'in_transit');
    });

    await t.test('maps Delivered and Partial_Delivery', () => {
        const d = normalizePathaoStatus('Delivered');
        assert.equal(d.internalCourierStatus, 'delivered');
        assert.equal(d.suggestedOrderStatus, 'delivered');

        const pd = normalizePathaoStatus('Partial_Delivery');
        assert.equal(pd.internalCourierStatus, 'partial_delivered');
        assert.equal(pd.suggestedOrderStatus, 'partial_delivered');

        const pr = normalizePathaoStatus('Partial_Return');
        assert.equal(pr.internalCourierStatus, 'partial_return');
        assert.equal(pr.suggestedOrderStatus, 'partial_return');

        const paidRet = normalizePathaoStatus('Paid_Return');
        assert.equal(paidRet.internalCourierStatus, 'paid_return');
        assert.equal(paidRet.suggestedOrderStatus, 'paid_return');
    });

    await t.test('maps Return and Payment_Invoice', () => {
        const ret = normalizePathaoStatus('Return');
        assert.equal(ret.internalCourierStatus, 'returning');
        assert.equal(ret.suggestedOrderStatus, 'returning');

        const settled = normalizePathaoStatus('Payment_Invoice');
        assert.equal(settled.internalCourierStatus, 'delivered');
        assert.equal(settled.suggestedOrderStatus, 'delivered');
    });
});

test('RedX & Carrybee Status Normalizers', async (t) => {
    await t.test('normalizes RedX pickup and delivery statuses', () => {
        assert.equal(normalizeRedxStatus('pickup-pending').suggestedOrderStatus, 'shipped');
        assert.equal(normalizeRedxStatus('in-transit').suggestedOrderStatus, 'in_transit');
        assert.equal(normalizeRedxStatus('delivered').suggestedOrderStatus, 'delivered');
        assert.equal(normalizeRedxStatus('partial_return').suggestedOrderStatus, 'partial_return');
        assert.equal(normalizeRedxStatus('paid_return').suggestedOrderStatus, 'paid_return');
        assert.equal(normalizeRedxStatus('returned').suggestedOrderStatus, 'return_received');
    });

    await t.test('normalizes Carrybee dispatched, out for delivery and delivered', () => {
        assert.equal(normalizeCarrybeeStatus('dispatched').suggestedOrderStatus, 'in_transit');
        assert.equal(normalizeCarrybeeStatus('out_for_delivery').suggestedOrderStatus, 'in_transit');
        assert.equal(normalizeCarrybeeStatus('partial_return').suggestedOrderStatus, 'partial_return');
        assert.equal(normalizeCarrybeeStatus('paid_return').suggestedOrderStatus, 'paid_return');
        assert.equal(normalizeCarrybeeStatus('delivered').suggestedOrderStatus, 'delivered');
    });
});

test('Fraud Risk Calculation Engine', async (t) => {
    const blankStats = {
        totalOrders: 0,
        deliveredCount: 0,
        cancelledCount: 0,
        returnedCount: 0,
        returnMissingCount: 0,
        distinctAddressesCount: 0,
        recentOrders24hCount: 0,
        maxCodValue: 0,
    };

    await t.test('scores valid new customer as Low Risk (0 points)', () => {
        const res = computeFraudScore({
            phone: '01712345678',
            stats: { ...blankStats, totalOrders: 1 },
        });
        assert.equal(res.score, 0);
        assert.equal(res.band, 'low');
        assert.equal(res.factors.length, 0);
    });

    await t.test('flags invalid phone number as +45 points (Medium Risk)', () => {
        const res = computeFraudScore({
            phone: '01212345678', // invalid operator
            stats: blankStats,
        });
        assert.equal(res.score >= 45, true);
        assert.equal(res.factors.some((f) => f.factor === 'PHONE_INVALID'), true);
        assert.equal(res.band, 'medium');
    });

    await t.test('scores customer with returns as High Risk (>= 61 points)', () => {
        const res = computeFraudScore({
            phone: '01712345678',
            stats: {
                ...blankStats,
                totalOrders: 3,
                returnedCount: 2,
                returnMissingCount: 1,
            },
        });
        assert.equal(res.score >= HIGH_RISK_THRESHOLD, true);
        assert.equal(res.band, 'high');
        assert.equal(res.factors.some((f) => f.factor === 'HIGH_RETURN_COUNT'), true);
    });

    await t.test('applies Loyal Customer Bonus (-20 points)', () => {
        const res = computeFraudScore({
            phone: '01712345678',
            stats: {
                ...blankStats,
                totalOrders: 5,
                deliveredCount: 5,
                cancelledCount: 0,
                returnedCount: 0,
            },
        });
        assert.equal(res.score, 0); // clamped to 0 minimum
        assert.equal(res.band, 'low');
        assert.equal(res.factors.some((f) => f.factor === 'LOYAL_CUSTOMER_BONUS'), true);
    });

    await t.test('penalizes rapid orders in 24h and multiple addresses', () => {
        const res = computeFraudScore({
            phone: '01712345678',
            stats: {
                ...blankStats,
                totalOrders: 4,
                recentOrders24hCount: 3,
                distinctAddressesCount: 3,
            },
        });
        assert.equal(res.score >= 45, true);
        assert.equal(res.factors.some((f) => f.factor === 'ORDER_VELOCITY_24H'), true);
        assert.equal(res.factors.some((f) => f.factor === 'ADDRESS_HOPPING'), true);
    });

    await t.test('incorporates external courier signal when returns exceed 40%', () => {
        const res = computeFraudScore({
            phone: '01712345678',
            stats: blankStats,
            courierDeliveryRatePercent: 45, // 45% return rate from Steadfast
        });
        assert.equal(res.factors.some((f) => f.factor === 'COURIER_HISTORY_FLAG'), true);
    });
});
