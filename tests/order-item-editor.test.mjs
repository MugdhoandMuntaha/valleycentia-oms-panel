import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildOrderItemsDiffNote,
    canEditOrderItems,
    computeEditedOrderTotals,
    computeOrderItemStockDeltas,
    EDITABLE_ORDER_ITEM_STATUSES,
    normalizeRequestedOrderItems,
} from '../src/lib/orders/orderItemEditor.ts';

describe('Order Item Editor Engine', () => {
    it('allows item editing only for pre-dispatch unbooked orders', () => {
        for (const status of EDITABLE_ORDER_ITEM_STATUSES) {
            assert.equal(canEditOrderItems({ status, courier: null }).editable, true, `${status} should be editable`);
        }

        for (const blocked of ['shipped', 'in_transit', 'delivered', 'cancelled', 'returned', 'paid_return', 'refunded']) {
            assert.equal(canEditOrderItems({ status: blocked, courier: null }).editable, false, `${blocked} must be locked`);
        }

        const courierBooked = canEditOrderItems({
            status: 'processing',
            courier: { consignmentId: 'PTH-998877' },
        });
        assert.equal(courierBooked.editable, false);
        assert.match(courierBooked.reason || '', /courier parcel/i);
    });

    it('normalizes requested items, rejects invalid/empty inputs, and merges duplicate product+size rows', () => {
        assert.equal(normalizeRequestedOrderItems([]).ok, false);
        assert.equal(normalizeRequestedOrderItems([{ productId: 'p1', quantity: 0 }]).ok, false);
        assert.equal(normalizeRequestedOrderItems([{ productId: '', quantity: 2 }]).ok, false);

        const merged = normalizeRequestedOrderItems([
            { productId: 'p1', sizeId: 's1', quantity: 2 },
            { productId: 'p1', sizeId: 's1', quantity: 3 },
            { productId: 'p1', sizeId: 's2', quantity: 1 },
            { productId: 'p2', sizeId: null, quantity: 4 },
        ]);
        assert.equal(merged.ok, true);
        if (merged.ok) {
            assert.equal(merged.items.length, 3);
            assert.equal(merged.items[0].quantity, 5);
            assert.equal(merged.items[1].quantity, 1);
            assert.equal(merged.items[2].quantity, 4);
        }
    });

    it('computes accurate stock deltas for added, removed, increased, decreased, and unchanged items', () => {
        const prev = [
            { productId: 'p1', sizeId: 's1', quantity: 2 },
            { productId: 'p2', sizeId: null, quantity: 3 },
            { productId: 'p3', sizeId: 's9', quantity: 1 },
        ];
        const next = [
            { productId: 'p1', sizeId: 's1', quantity: 4 }, // +2 (deduct)
            { productId: 'p3', sizeId: 's9', quantity: 1 }, // 0 (unchanged -> omitted)
            { productId: 'p4', sizeId: 's2', quantity: 2 }, // +2 (new item -> deduct)
        ];

        const deltas = computeOrderItemStockDeltas(prev, next);
        const byKey = new Map(deltas.map((d) => [d.key, d.delta]));

        assert.equal(byKey.get('p1::s1'), 2);
        assert.equal(byKey.get('p2::base'), -3);
        assert.equal(byKey.get('p4::s2'), 2);
        assert.equal(byKey.has('p3::s9'), false);
    });

    it('recalculates subtotal and grand total with discount, shipping, tax, and zero floor', () => {
        const res = computeEditedOrderTotals({
            items: [
                { unitPrice: 1200, quantity: 2 },
                { unitPrice: 550, quantity: 1 },
            ],
            discountAmount: 150,
            shippingCost: 60,
            tax: 40,
        });
        assert.equal(res.subtotal, 2950);
        assert.equal(res.total, 2900);

        const floored = computeEditedOrderTotals({
            items: [{ unitPrice: 100, quantity: 1 }],
            discountAmount: 500,
            shippingCost: 0,
            tax: 0,
        });
        assert.equal(floored.subtotal, 100);
        assert.equal(floored.total, 0);
    });

    it('builds a clear diff audit note for added, removed, and modified quantities', () => {
        const note = buildOrderItemsDiffNote(
            [
                { productId: 'p1', sizeId: 's1', productName: 'Serum', sizeLabel: '30ml', unitPrice: 1000, quantity: 1 },
                { productId: 'p2', sizeId: null, productName: 'Cleanser', unitPrice: 500, quantity: 1 },
            ],
            [
                { productId: 'p1', sizeId: 's1', productName: 'Serum', sizeLabel: '30ml', unitPrice: 1000, quantity: 2 },
                { productId: 'p3', sizeId: null, productName: 'Sunscreen', unitPrice: 800, quantity: 1 },
            ],
            1500,
            2800
        );

        assert.match(note, /Updated Serum \(30ml\) \(1 → 2\)/);
        assert.match(note, /Removed 1x Cleanser/);
        assert.match(note, /Added 1x Sunscreen/);
        assert.match(note, /Total ৳1,500 → ৳2,800/);
    });
});
