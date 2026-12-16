import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
    verifyMetaSignature,
    verifyMetaVerifyToken,
    verifyTwilioSignature,
    parseMetaWebhookPayload,
    parseTwilioWhatsAppPayload,
} from '../src/lib/social/webhooks.ts';
import {
    extractOrderHeuristically,
    normalizeBengaliDigits,
    resolveSocialLlmProvider,
    shouldAutoCreateSocialOrder,
} from '../src/lib/social/extractor.ts';

const SAMPLE_CATALOG = [
    {
        productId: '65f000000000000000000001',
        name: 'Bare Anatomy Anti Dandruff Shampoo',
        sku: 'BA-SHAMP-250',
        basePrice: 850,
        stockQuantity: 25,
        sizes: [
            { sizeId: '65f100000000000000000001', label: '250ml', mlValue: '250ml', price: 850, stockQuantity: 25 },
        ],
    },
    {
        productId: '65f000000000000000000002',
        name: 'Chemist at Play Niacinamide Serum',
        sku: 'CP-SERUM-30',
        basePrice: 720,
        stockQuantity: 18,
        sizes: [
            { sizeId: '65f100000000000000000002', label: '30ml', mlValue: '30ml', price: 720, stockQuantity: 18 },
        ],
    },
];

test('Social Webhook Signature & Verification', async t => {
    await t.test('verifies valid Meta X-Hub-Signature-256 and fails closed on tampered/missing signatures', () => {
        const secret = 'meta-test-secret-123';
        const body = JSON.stringify({ object: 'instagram', entry: [] });
        const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex');

        assert.equal(verifyMetaSignature(body, sig, secret), true);
        assert.equal(verifyMetaSignature(body + ' ', sig, secret), false);
        assert.equal(verifyMetaSignature(body, 'sha256=deadbeef', secret), false);
        assert.equal(verifyMetaSignature(body, sig, ''), false);
        assert.equal(verifyMetaVerifyToken('my-verify-token', 'my-verify-token'), true);
        assert.equal(verifyMetaVerifyToken('wrong', 'my-verify-token'), false);
        assert.equal(verifyMetaVerifyToken('', ''), false);
    });

    await t.test('verifies Twilio WhatsApp X-Twilio-Signature cleanly', () => {
        const authToken = 'twilio-auth-secret';
        const url = 'https://oms.valleycentia.com/api/webhooks/social/twilio';
        const params = {
            Body: 'I want 1 Bare Anatomy shampoo',
            From: 'whatsapp:+8801712345678',
            MessageSid: 'SM12345',
        };
        const sortedPayload = url + 'Body' + params.Body + 'From' + params.From + 'MessageSid' + params.MessageSid;
        const expectedSig = crypto.createHmac('sha1', authToken).update(sortedPayload, 'utf8').digest('base64');

        assert.equal(verifyTwilioSignature(url, params, expectedSig, authToken), true);
        assert.equal(verifyTwilioSignature(url, params, 'invalid-sig', authToken), false);
        assert.equal(verifyTwilioSignature(url, params, expectedSig, ''), false);
    });
});

test('Social Webhook Normalization (Instagram, Messenger, WhatsApp)', async t => {
    await t.test('normalizes Instagram DM events and skips merchant echo messages', () => {
        const payload = {
            object: 'instagram',
            entry: [
                {
                    id: 'ig_page_1',
                    messaging: [
                        {
                            sender: { id: 'ig_user_99', username: 'ayesha_skin' },
                            timestamp: 1730000000000,
                            message: { mid: 'mid.ig.1', text: 'Send 1 Niacinamide Serum to 01712345678' },
                        },
                        {
                            sender: { id: 'ig_page_1' },
                            timestamp: 1730000001000,
                            message: { mid: 'mid.ig.echo', is_echo: true, text: 'Noted!' },
                        },
                    ],
                },
            ],
        };

        const msgs = parseMetaWebhookPayload(payload);
        assert.equal(msgs.length, 1);
        assert.equal(msgs[0].channel, 'instagram');
        assert.equal(msgs[0].senderHandle, 'ayesha_skin');
        assert.equal(msgs[0].externalMessageId, 'mid.ig.1');
    });

    await t.test('normalizes Facebook Messenger and Meta WhatsApp Cloud API messages', () => {
        const messengerMsgs = parseMetaWebhookPayload({
            object: 'page',
            entry: [
                {
                    id: 'fb_page_1',
                    messaging: [
                        {
                            sender: { id: 'psid_55', name: 'Nadia Islam' },
                            timestamp: 1730000000000,
                            message: { mid: 'mid.fb.1', text: 'Order Bare Anatomy shampoo 2ta' },
                        },
                    ],
                },
            ],
        });
        assert.equal(messengerMsgs.length, 1);
        assert.equal(messengerMsgs[0].channel, 'messenger');
        assert.equal(messengerMsgs[0].senderName, 'Nadia Islam');

        const waMsgs = parseMetaWebhookPayload({
            object: 'whatsapp_business_account',
            entry: [
                {
                    changes: [
                        {
                            value: {
                                contacts: [{ wa_id: '8801812345678', profile: { name: 'Karim' } }],
                                messages: [
                                    {
                                        from: '8801812345678',
                                        id: 'wamid.1',
                                        timestamp: '1730000000',
                                        type: 'text',
                                        text: { body: 'Confirm 1 Bare Anatomy shampoo, Mirpur 10, Dhaka' },
                                    },
                                ],
                            },
                        },
                    ],
                },
            ],
        });
        assert.equal(waMsgs.length, 1);
        assert.equal(waMsgs[0].channel, 'whatsapp');
        assert.equal(waMsgs[0].senderPhone, '01812345678');
        assert.equal(waMsgs[0].senderName, 'Karim');
    });

    await t.test('normalizes Meta Dashboard webhook test sample envelopes', () => {
        const bareSample = {
            field: 'messages',
            value: {
                messaging_product: 'whatsapp',
                contacts: [{ profile: { name: 'test user name' }, wa_id: '16315551181' }],
                messages: [
                    {
                        from: '16315551181',
                        id: 'ABGGFlA5Fpa',
                        timestamp: '1504902988',
                        type: 'text',
                        text: { body: 'this is a text message' },
                    },
                ],
            },
        };
        const wrappedSample = { sample: bareSample };

        for (const payload of [bareSample, wrappedSample]) {
            const parsed = parseMetaWebhookPayload(payload);
            assert.equal(parsed.length, 1);
            assert.equal(parsed[0].channel, 'whatsapp');
            assert.equal(parsed[0].externalMessageId, 'ABGGFlA5Fpa');
            assert.equal(parsed[0].text, 'this is a text message');
        }

        const audioParsed = parseMetaWebhookPayload({
            object: 'whatsapp_business_account',
            entry: [{
                changes: [{
                    field: 'messages',
                    value: {
                        messaging_product: 'whatsapp',
                        messages: [{ from: '8801712345678', id: 'wamid.aud.1', timestamp: '1730000000', type: 'audio', audio: { id: 'aud_99' } }],
                    },
                }],
            }],
        });
        assert.equal(audioParsed.length, 1);
        assert.equal(audioParsed[0].mediaUrls[0], 'whatsapp-media:aud_99');
    });

    await t.test('normalizes Twilio WhatsApp payload and rejects non-WhatsApp SMS payloads', () => {
        const waMsg = parseTwilioWhatsAppPayload({
            From: 'whatsapp:+8801911223344',
            ProfileName: 'Rafi',
            Body: 'Niacinamide Serum lagbe',
            MessageSid: 'SM999',
            NumMedia: '0',
        });
        assert.ok(waMsg);
        assert.equal(waMsg.channel, 'whatsapp');
        assert.equal(waMsg.senderPhone, '01911223344');

        assert.equal(
            parseTwilioWhatsAppPayload({ From: '+8801911223344', Body: 'Hi', MessageSid: 'SM1' }),
            null
        );
    });
});

test('Social AI Multilingual Extraction & Auto-Create Gates', async t => {
    await t.test('extracts Banglish & Bengali-numeral multi-message order into structured catalog items and address', () => {
        assert.equal(normalizeBengaliDigits('০১৭১২৩৪৫৬৭৮'), '01712345678');

        const extraction = extractOrderHeuristically(
            [
                { role: 'customer', text: 'Vai 2ta Bare Anatomy Anti Dandruff Shampoo lagbe' },
                { role: 'customer', text: 'Phone: ০১৭১২৩৪৫৬৭৮\nHouse 14, Road 5, Dhanmondi, Dhaka' },
            ],
            SAMPLE_CATALOG,
            { senderName: 'Tanvir Hasan' }
        );

        assert.equal(extraction.isOrderIntent, true);
        assert.equal(extraction.customerName, 'Tanvir Hasan');
        assert.equal(extraction.customerPhone, '01712345678');
        assert.equal(extraction.city, 'Dhaka');
        assert.ok(extraction.addressLine1?.includes('Dhanmondi'));
        assert.equal(extraction.items.length, 1);
        assert.equal(extraction.items[0].productId, '65f000000000000000000001');
        assert.equal(extraction.items[0].quantity, 2);
        assert.equal(extraction.items[0].unitPrice, 850);
        assert.deepEqual(extraction.missingFields, []);
        assert.ok(extraction.confidence >= 0.85);
    });

    await t.test('does not misclassify simple price inquiries as confirmed orders', () => {
        const inquiry = extractOrderHeuristically(
            [{ role: 'customer', text: 'Bare Anatomy Anti Dandruff Shampoo price koto? Available?' }],
            SAMPLE_CATALOG
        );
        assert.equal(inquiry.isOrderIntent, false);
        assert.ok(inquiry.missingFields.includes('customerPhone'));
        assert.ok(inquiry.missingFields.includes('addressLine1'));
    });

    await t.test('evaluates LLM provider resolution and auto-create safety threshold', () => {
        assert.equal(resolveSocialLlmProvider({}), null);
        assert.equal(resolveSocialLlmProvider({ GEMINI_API_KEY: 'gk-test' })?.type, 'gemini');
        assert.equal(resolveSocialLlmProvider({ AI_API_KEY: 'sk-test' })?.type, 'openai_compatible');

        const completeExtraction = {
            provider: 'heuristic',
            isOrderIntent: true,
            confidence: 0.9,
            customerName: 'A',
            customerPhone: '01712345678',
            addressLine1: 'Mirpur 10',
            city: 'Dhaka',
            notes: null,
            items: [{
                productId: 'p1',
                productName: 'Serum',
                sizeId: null,
                sizeLabel: null,
                unitPrice: 720,
                quantity: 1,
                matchScore: 0.9,
                rawMention: 'Serum',
            }],
            missingFields: [],
            summary: 'ok',
            extractedAt: new Date().toISOString(),
        };

        assert.equal(shouldAutoCreateSocialOrder(completeExtraction, {}), false);
        assert.equal(
            shouldAutoCreateSocialOrder(completeExtraction, { SOCIAL_AI_AUTO_CREATE: 'true', SOCIAL_AI_MIN_CONFIDENCE: '0.8' }),
            true
        );
        assert.equal(
            shouldAutoCreateSocialOrder(
                { ...completeExtraction, missingFields: ['addressLine1'] },
                { SOCIAL_AI_AUTO_CREATE: 'true' }
            ),
            false
        );
    });

    await t.test('verifies Social AI OMS UI, actions, and fail-closed webhook route guards', () => {
        const metaSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/api/webhooks/social/meta/route.ts'), 'utf8');
        const twilioSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/api/webhooks/social/twilio/route.ts'), 'utf8');
        const actionsSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/social/actions.ts'), 'utf8');
        const layoutSrc = fs.readFileSync(path.join(process.cwd(), 'src/app/admin/layout.tsx'), 'utf8');

        assert.ok(metaSrc.includes('verifyMetaSignature'));
        assert.ok(metaSrc.includes('verifyMetaVerifyToken'));
        assert.ok(twilioSrc.includes('verifyTwilioSignature'));
        assert.ok(actionsSrc.includes("verifyAdminSession('oms:social_orders')"));
        assert.ok(layoutSrc.includes('/admin/social-orders'));
    });
});
