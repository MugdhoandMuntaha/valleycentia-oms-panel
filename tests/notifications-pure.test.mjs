import test from 'node:test';
import assert from 'node:assert/strict';

import {
    renderNotificationTemplate,
    sanitizeMessageBody,
    findInvalidPlaceholders,
    ALLOWED_PLACEHOLDERS,
} from '../src/lib/notifications/render.ts';
import { calculateSmsSegments } from '../src/lib/notifications/segments.ts';

test('Notification Template Rendering & Placeholder Validation', async (t) => {
    await t.test('correctly renders allowed placeholders', () => {
        const template = 'Dear {name}, order #{orderNumber} for Tk {total} is with {courier} (CID: {consignmentId}). Track: {trackingUrl}';
        const rendered = renderNotificationTemplate(template, {
            name: 'Nafis Hasan',
            orderNumber: 'VC-10293',
            total: 3500,
            courier: 'Pathao',
            consignmentId: 'PA-998877',
            trackingUrl: 'https://pathao.com/track/PA-998877',
        });

        assert.equal(
            rendered,
            'Dear Nafis Hasan, order #VC-10293 for Tk 3500 is with Pathao (CID: PA-998877). Track: https://pathao.com/track/PA-998877'
        );
    });

    await t.test('renders Bangla Unicode templates with placeholders', () => {
        const template = 'প্রিয় {name}, আপনার অর্ডার #{orderNumber} (৳{total}) নিশ্চিত হয়েছে।';
        const rendered = renderNotificationTemplate(template, {
            name: 'আহমেদ',
            orderNumber: 'VC-8841',
            total: 1250,
        });

        assert.equal(
            rendered,
            'প্রিয় আহমেদ, আপনার অর্ডার #VC-8841 (৳1250) নিশ্চিত হয়েছে।'
        );
    });

    await t.test('strips invisible ASCII control characters', () => {
        const dirty = 'Hello\x00\x07World\x1F! Valid newlines \n and tabs \t remain.';
        const clean = sanitizeMessageBody(dirty);
        assert.equal(clean, 'HelloWorld! Valid newlines \n and tabs \t remain.');
    });

    await t.test('detects and rejects invalid or unknown placeholders', () => {
        const template = 'Hello {name}, your discount is {discountCode} and secret is {secretToken}.';
        const invalid = findInvalidPlaceholders(template);
        assert.deepEqual(invalid, ['{discountCode}', '{secretToken}']);

        assert.throws(() => {
            renderNotificationTemplate(template, { name: 'Rahim' });
        }, /Template contains invalid placeholder/);
    });

    await t.test('handles missing or null context values gracefully', () => {
        const template = 'Dear {name}, order #{orderNumber} total: {total}';
        const rendered = renderNotificationTemplate(template, {});
        assert.equal(rendered, 'Dear Valued Customer, order # total: 0');
    });
});

test('SMS Segment Calculator (GSM-7 vs Unicode)', async (t) => {
    await t.test('calculates single-part GSM-7 message', () => {
        const msg = 'Your order #VC-1234 has been confirmed by ValleyCentia. Thank you for shopping with us!';
        const calc = calculateSmsSegments(msg);
        assert.equal(calc.encoding, 'gsm7');
        assert.equal(calc.segmentCount, 1);
        assert.equal(calc.charCount, msg.length);
        assert.equal(calc.charsRemainingInSegment, 160 - msg.length);
    });

    await t.test('calculates multi-part GSM-7 message (>160 chars, 153 chars/segment)', () => {
        const longMsg = 'A'.repeat(170);
        const calc = calculateSmsSegments(longMsg);
        assert.equal(calc.encoding, 'gsm7');
        assert.equal(calc.segmentCount, 2);
        assert.equal(calc.charsPerSegment, 153);
        assert.equal(calc.charsRemainingInSegment, 153 * 2 - 170); // 306 - 170 = 136
    });

    await t.test('handles GSM-7 extended characters (| ^ { } €) as 2 characters', () => {
        const msg = 'Euro: € and curly {braces}';
        // € counts as 2, { counts as 2, } counts as 2
        const calc = calculateSmsSegments(msg);
        assert.equal(calc.encoding, 'gsm7');
        assert.equal(calc.charCount, msg.length + 3); // 3 extended chars = +3 extra units
        assert.equal(calc.segmentCount, 1);
    });

    await t.test('detects Unicode encoding for Bangla text and limits to 70 single / 67 multi', () => {
        const banglaShort = 'প্রিয় গ্রাহক, আপনার অর্ডার নিশ্চিত হয়েছে।';
        const calcShort = calculateSmsSegments(banglaShort);
        assert.equal(calcShort.encoding, 'unicode');
        assert.equal(calcShort.segmentCount, 1);
        assert.equal(calcShort.charsPerSegment, 70);

        const banglaLong = 'ভ্যালি সেন্টিয়ার পক্ষ থেকে আপনাকে স্বাগতম। '.repeat(4);
        const calcLong = calculateSmsSegments(banglaLong);
        assert.equal(calcLong.encoding, 'unicode');
        assert.equal(calcLong.charsPerSegment, 67);
        assert.ok(calcLong.segmentCount >= 2);
    });

    await t.test('handles empty text edge case', () => {
        const calc = calculateSmsSegments('');
        assert.equal(calc.charCount, 0);
        assert.equal(calc.segmentCount, 0);
        assert.equal(calc.charsRemainingInSegment, 160);
    });
});
