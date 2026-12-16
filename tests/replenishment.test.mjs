import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    normalizeEstimatedFinishDays,
    normalizeRemindEarlyDays,
    computeReorderFollowUpPlan,
} from '../src/lib/orders/replenishment.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, 'src', rel), 'utf8');

describe('Product Replenishment / Estimated Finish Time Engine', () => {
    test('normalizeEstimatedFinishDays validates positive integers and caps at 3650', () => {
        assert.equal(normalizeEstimatedFinishDays(null), null);
        assert.equal(normalizeEstimatedFinishDays(undefined), null);
        assert.equal(normalizeEstimatedFinishDays(''), null);
        assert.equal(normalizeEstimatedFinishDays(0), null);
        assert.equal(normalizeEstimatedFinishDays(-5), null);
        assert.equal(normalizeEstimatedFinishDays(Number.NaN), null);
        assert.equal(normalizeEstimatedFinishDays(30), 30);
        assert.equal(normalizeEstimatedFinishDays('45.8'), 45);
        assert.equal(normalizeEstimatedFinishDays(5000), 3650);
    });

    test('normalizeRemindEarlyDays clamps lead days safely below finish days', () => {
        assert.equal(normalizeRemindEarlyDays(3, null), 0);
        assert.equal(normalizeRemindEarlyDays(3, 1), 0);
        assert.equal(normalizeRemindEarlyDays(0, 30), 0);
        assert.equal(normalizeRemindEarlyDays(-2, 30), 0);
        assert.equal(normalizeRemindEarlyDays(5, 30), 5);
        assert.equal(normalizeRemindEarlyDays(40, 30), 29);
    });

    test('computeReorderFollowUpPlan computes single-item reminder with remindEarlyDays', () => {
        const deliveredAt = new Date('2026-05-01T10:00:00.000Z');
        const plan = computeReorderFollowUpPlan({
            deliveredAt,
            items: [
                {
                    productName: 'Centella Sunscreen SPF50',
                    sizeLabel: '50ml',
                    quantity: 1,
                    estimatedFinishDays: 30,
                    remindEarlyDays: 3,
                },
            ],
        });

        assert.ok(plan);
        assert.equal(plan.finishDays, 30);
        assert.equal(plan.remindInDays, 27);
        assert.equal(plan.scheduledAt.toISOString(), '2026-05-28T10:00:00.000Z');
        assert.deepEqual(plan.products, ['Centella Sunscreen SPF50 (50ml)']);
        assert.match(plan.note, /estimated to finish \(~30d/i);
    });

    test('computeReorderFollowUpPlan scales finish days by quantity', () => {
        const deliveredAt = new Date('2026-05-01T00:00:00.000Z');
        const plan = computeReorderFollowUpPlan({
            deliveredAt,
            items: [
                {
                    productName: 'Hydrating Toner',
                    quantity: 2,
                    estimatedFinishDays: 30,
                    remindEarlyDays: 5,
                },
            ],
        });

        assert.ok(plan);
        assert.equal(plan.finishDays, 60);
        assert.equal(plan.remindInDays, 55);
        assert.equal(plan.scheduledAt.toISOString(), '2026-06-25T00:00:00.000Z');
    });

    test('computeReorderFollowUpPlan picks earliest finishing item across multi-item order', () => {
        const deliveredAt = new Date('2026-05-01T00:00:00.000Z');
        const plan = computeReorderFollowUpPlan({
            deliveredAt,
            items: [
                {
                    productName: 'Night Cream',
                    quantity: 1,
                    estimatedFinishDays: 60,
                    remindEarlyDays: 5,
                },
                {
                    productName: 'Sunscreen A',
                    quantity: 1,
                    estimatedFinishDays: 20,
                    remindEarlyDays: 2,
                },
                {
                    productName: 'Sunscreen B',
                    quantity: 1,
                    estimatedFinishDays: 20,
                    remindEarlyDays: 2,
                },
            ],
        });

        assert.ok(plan);
        assert.equal(plan.remindInDays, 18);
        assert.equal(plan.finishDays, 20);
        assert.deepEqual(plan.products, ['Sunscreen A', 'Sunscreen B']);
    });

    test('computeReorderFollowUpPlan returns null when no items configure estimatedFinishDays', () => {
        const plan = computeReorderFollowUpPlan({
            deliveredAt: new Date('2026-05-01T00:00:00.000Z'),
            items: [
                { productName: 'Gift Box', quantity: 1, estimatedFinishDays: null },
                { productName: 'Accessory', quantity: 2, estimatedFinishDays: 0 },
            ],
        });

        assert.equal(plan, null);
    });
});

describe('OMS Delivery & Follow-up Wiring Contracts', () => {
    test('omsInternal schedules reorder reminders on delivered and cancels pending reorder on revert/return', () => {
        const internalSrc = readSrc('lib/db/omsInternal.ts');
        assert.ok(internalSrc.includes('computeReorderFollowUpPlan'));
        assert.ok(internalSrc.includes('hasActiveManualCallback'));
        assert.ok(internalSrc.includes("kind: 'reorder'"));
        assert.ok(internalSrc.includes("setPayload['followUp.status'] = 'cancelled'"));
    });

    test('Order schema defines followUp.kind and followUp.reorderProducts', () => {
        const orderModelSrc = readSrc('lib/models/Order.ts');
        assert.ok(orderModelSrc.includes("enum: ['callback', 'reorder']"));
        assert.ok(orderModelSrc.includes('reorderProducts'));
    });

    test('omsQueries and OrdersCommandCenterClient expose Refill / Reorder Reminders filter', () => {
        const queriesSrc = readSrc('lib/db/omsQueries.ts');
        const uiSrc = readSrc('app/admin/orders/OrdersCommandCenterClient.tsx');
        assert.ok(queriesSrc.includes("followUpFilter === 'reorder'"));
        assert.ok(queriesSrc.includes('reorder_products'));
        assert.ok(uiSrc.includes('value="reorder"'));
    });
});
