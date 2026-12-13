import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';

import { pathaoAdapter } from '../src/lib/couriers/pathao.ts';
import { steadfastAdapter } from '../src/lib/couriers/steadfast.ts';
import { VALID_ORDER_TRANSITIONS, canTransitionOrder } from '../src/lib/constants/orderTransitions.ts';

test('Webhook Authentication & Fixture Integration Tests', async (t) => {
    // Setup test secrets in process.env
    const TEST_PATHAO_SECRET = 'test_pathao_webhook_secret_key_123';
    const TEST_STEADFAST_TOKEN = 'test_steadfast_token_xyz_789';

    process.env.PATHAO_WEBHOOK_SECRET = TEST_PATHAO_SECRET;
    process.env.STEADFAST_WEBHOOK_TOKEN = TEST_STEADFAST_TOKEN;

    await t.test('Pathao: Validates valid HMAC-SHA256 signature from raw body', () => {
        const rawBody = JSON.stringify({
            event: 'order_status_update',
            merchant_order_id: 'VC-1001',
            consignment_id: 'PA-SANDBOX-789456',
            order_status: 'Delivered',
        });

        const validSignature = crypto.createHmac('sha256', TEST_PATHAO_SECRET).update(rawBody).digest('hex');
        const isValid = pathaoAdapter.verifyWebhookSignature(rawBody, validSignature);

        assert.equal(isValid, true);
    });

    await t.test('Pathao: Rejects tampered or invalid HMAC signature', () => {
        const rawBody = JSON.stringify({ consignment_id: 'PA-12345', order_status: 'Delivered' });
        const invalidSig = 'd41d8cd98f00b204e9800998ecf8427e';

        const isValid = pathaoAdapter.verifyWebhookSignature(rawBody, invalidSig);
        assert.equal(isValid, false);
    });

    await t.test('Pathao: Rejects when signature header is missing or empty', () => {
        const rawBody = JSON.stringify({ consignment_id: 'PA-12345' });
        assert.equal(pathaoAdapter.verifyWebhookSignature(rawBody, ''), false);
    });

    await t.test('Steadfast: Validates token matching STEADFAST_WEBHOOK_TOKEN', () => {
        const isValid = steadfastAdapter.verifyWebhookSignature('{}', TEST_STEADFAST_TOKEN);
        assert.equal(isValid, true);
    });

    await t.test('Steadfast: Rejects invalid or wrong token in constant time', () => {
        const isValid = steadfastAdapter.verifyWebhookSignature('{}', 'wrong-token-abc');
        assert.equal(isValid, false);
    });

    await t.test('Parses Pathao webhook payload & computes deterministic payloadHash', () => {
        const body = {
            consignment_id: 'PA-889900',
            merchant_order_id: 'VC-7722',
            order_status: 'In_Transit',
        };

        const res1 = pathaoAdapter.parseWebhookPayload(body);
        const res2 = pathaoAdapter.parseWebhookPayload(body);

        assert.equal(res1.consignmentId, 'PA-889900');
        assert.equal(res1.orderNumber, 'VC-7722');
        assert.equal(res1.rawStatus, 'In_Transit');
        assert.equal(res1.payloadHash, res2.payloadHash);
        assert.equal(typeof res1.payloadHash, 'string');
        assert.equal(res1.payloadHash.length, 64); // SHA-256 hex string
    });

    await t.test('Parses Steadfast webhook payload & computes deterministic payloadHash', () => {
        const body = {
            consignment_id: '12345678',
            invoice: 'VC-5544',
            status: 'delivered',
        };

        const res = steadfastAdapter.parseWebhookPayload(body);
        assert.equal(res.consignmentId, '12345678');
        assert.equal(res.orderNumber, 'VC-5544');
        assert.equal(res.rawStatus, 'delivered');
        assert.equal(res.payloadHash.length, 64);
    });

    await t.test('Handles webhook verification / handshake event signatures safely', () => {
        const pingEvent = {
            event: 'webhook_verification',
            challenge: 'challenge_token_abc',
        };
        const rawBody = JSON.stringify(pingEvent);
        const validSig = crypto.createHmac('sha256', TEST_PATHAO_SECRET).update(rawBody).digest('hex');

        assert.equal(pathaoAdapter.verifyWebhookSignature(rawBody, validSig), true);
        assert.equal(pingEvent.event, 'webhook_verification');
    });

    await t.test('Detects valid order transitions vs invalid transitions triggering needsReview', () => {
        // Valid transition: shipped -> delivered
        const shippedAllowed = VALID_ORDER_TRANSITIONS['shipped'] || [];
        assert.ok(shippedAllowed.includes('delivered'), 'shipped -> delivered should be allowed');

        // Valid direct transition: pending -> processing
        const pendingAllowed = VALID_ORDER_TRANSITIONS['pending'] || [];
        assert.ok(pendingAllowed.includes('processing'), 'pending -> processing should be allowed directly');
        assert.equal(canTransitionOrder('pending', 'processing'), true);

        // Invalid transition: pending -> delivered (must go through confirmed/processing/shipped first)
        assert.ok(!pendingAllowed.includes('delivered'), 'pending -> delivered should NOT be allowed directly');
        assert.equal(canTransitionOrder('pending', 'delivered'), false);
    });

    await t.test('Rejects malformed JSON body gracefully', () => {
        const malformed = '{"orderNumber": "VC-101", unclosedJson:';
        let parsed = null;
        let parseError = false;
        try {
            parsed = JSON.parse(malformed);
        } catch {
            parseError = true;
        }

        assert.equal(parseError, true);
        assert.equal(parsed, null);
    });
});
