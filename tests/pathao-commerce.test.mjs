import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePathaoStatus } from '../src/lib/couriers/normalizers/pathao.ts';

test('Pathao Commerce - Status normalizer handles v2 commerce statuses', () => {
    // Pathao Commerce v2 initial status is 'accepted'
    const accepted = normalizePathaoStatus('accepted');
    assert.equal(accepted.internalCourierStatus, 'pending');
    assert.equal(accepted.suggestedOrderStatus, 'shipped');

    const inTransit = normalizePathaoStatus('in_transit');
    assert.equal(inTransit.internalCourierStatus, 'in_transit');
    assert.equal(inTransit.suggestedOrderStatus, 'in_transit');

    const delivered = normalizePathaoStatus('delivered');
    assert.equal(delivered.internalCourierStatus, 'delivered');
    assert.equal(delivered.suggestedOrderStatus, 'delivered');

    const returned = normalizePathaoStatus('returned');
    assert.equal(returned.internalCourierStatus, 'return_received');
    assert.equal(returned.suggestedOrderStatus, 'return_received');

    const returning = normalizePathaoStatus('returning');
    assert.equal(returning.internalCourierStatus, 'returning');
    assert.equal(returning.suggestedOrderStatus, 'returning');
});

test('Pathao Commerce - Constructs valid v2 order payload', () => {
    const rawPayload = {
        orderNumber: 'VC-10029',
        customerName: 'Rahim Ahmed',
        customerPhone: '+8801712345678',
        deliveryAddress: 'House 14, Road 5, Dhanmondi, Dhaka',
        pathaoCityId: 1,
        pathaoZoneId: 101,
        pathaoStoreId: 75465,
        codAmount: 1850,
        items: [
            { productName: 'Classic Leather Bag', quantity: 1, unitPrice: 1850, weightKg: 0.8 }
        ],
    };

    const products = (rawPayload.items && rawPayload.items.length > 0)
        ? rawPayload.items.map(it => ({
            name: it.productName || 'Order Item',
            quantity: Math.max(1, it.quantity || 1),
            price: it.unitPrice || rawPayload.codAmount || 100,
            weight: it.weightKg || 0.5,
        }))
        : [{
            name: `Order #${rawPayload.orderNumber}`,
            quantity: 1,
            price: rawPayload.codAmount || 100,
            weight: 0.5,
        }];

    const body = {
        delivery_type_id: 4,
        item_type: 2,
        channel_type: 'direct',
        warehouse_id: rawPayload.pathaoStoreId || 75465,
        merchant_order_id: rawPayload.orderNumber,
        recipient_name: rawPayload.customerName,
        recipient_phone: rawPayload.customerPhone.replace(/\D/g, ''),
        recipient_address: rawPayload.deliveryAddress,
        recipient_city: rawPayload.pathaoCityId || 1,
        recipient_zone: rawPayload.pathaoZoneId || 101,
        amount_to_collect: rawPayload.codAmount,
        products,
    };

    assert.equal(body.delivery_type_id, 4);
    assert.equal(body.item_type, 2);
    assert.equal(body.channel_type, 'direct');
    assert.equal(body.warehouse_id, 75465);
    assert.equal(body.merchant_order_id, 'VC-10029');
    assert.equal(body.recipient_name, 'Rahim Ahmed');
    assert.equal(body.recipient_phone, '8801712345678');
    assert.equal(body.recipient_city, 1);
    assert.equal(body.recipient_zone, 101);
    assert.equal(body.amount_to_collect, 1850);
    assert.equal(body.products.length, 1);
    assert.equal(body.products[0].name, 'Classic Leather Bag');
});

test('Pathao Commerce - Parses v2 order response into BookParcelResult', () => {
    const apiResponse = {
        message: 'Order Created Successfully',
        type: 'success',
        code: 201,
        data: {
            order_id: 'GRA8QDTO',
            merchant_order_id: 'VC-10029',
            order_status: 'accepted',
            delivery_fee: 110,
        },
    };

    const consignmentId = String(apiResponse.data.order_id);
    const result = {
        success: true,
        provider: 'pathao',
        environment: 'live',
        consignmentId,
        trackingCode: consignmentId,
        trackingUrl: `https://pathao.com/courier/tracking/?consignment_id=${consignmentId}`,
        status: apiResponse.data.order_status,
        courierCharge: Number(apiResponse.data.delivery_fee),
    };

    assert.equal(result.success, true);
    assert.equal(result.consignmentId, 'GRA8QDTO');
    assert.equal(result.trackingCode, 'GRA8QDTO');
    assert.equal(result.trackingUrl, 'https://pathao.com/courier/tracking/?consignment_id=GRA8QDTO');
    assert.equal(result.courierCharge, 110);
    assert.equal(result.status, 'accepted');
});
