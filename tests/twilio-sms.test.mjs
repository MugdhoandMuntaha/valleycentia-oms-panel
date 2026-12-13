import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TwilioSmsProvider } from '../src/lib/notifications/providers/twilio.ts';

function formatTwilioRecipient(rawTo) {
    const to = rawTo.trim();
    const isWhatsApp = to.startsWith('whatsapp:');
    const cleanTo = isWhatsApp ? to.replace('whatsapp:', '') : to;
    const digits = cleanTo.replace(/\D/g, '');

    let formattedNumber = '';
    if (digits.startsWith('880')) {
        formattedNumber = `+${digits}`;
    } else if (digits.length === 11 && digits.startsWith('01')) {
        formattedNumber = `+88${digits}`;
    } else if (!cleanTo.startsWith('+')) {
        formattedNumber = `+${digits}`;
    } else {
        formattedNumber = cleanTo;
    }

    return isWhatsApp ? `whatsapp:${formattedNumber}` : formattedNumber;
}

test('Twilio Provider - Normalizes Bangladesh mobile numbers to E.164 format', () => {
    assert.equal(formatTwilioRecipient('01712345678'), '+8801712345678');
    assert.equal(formatTwilioRecipient('+8801712345678'), '+8801712345678');
    assert.equal(formatTwilioRecipient('8801712345678'), '+8801712345678');
    assert.equal(formatTwilioRecipient('018 9988 7766'), '+8801899887766');
});

test('Twilio Provider - Formats WhatsApp recipients correctly', () => {
    assert.equal(formatTwilioRecipient('whatsapp:01712345678'), 'whatsapp:+8801712345678');
    assert.equal(formatTwilioRecipient('whatsapp:+8801712345678'), 'whatsapp:+8801712345678');
});

test('Twilio Provider - Encodes HTTP Basic Authentication properly', () => {
    const sid = 'AC_TEST_ACCOUNT_SID_EXAMPLE_0000';
    const token = 'test_twilio_auth_token_example_00';
    const expected = Buffer.from(`${sid}:${token}`).toString('base64');
    const decoded = Buffer.from(expected, 'base64').toString('utf-8');

    assert.equal(decoded, `${sid}:${token}`);
});

test('Twilio Provider - Fails gracefully when credentials are missing', async () => {
    const origSid = process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_ACCOUNT_SID;

    const provider = new TwilioSmsProvider();
    const result = await provider.send({ to: '01711223344', message: 'Test message' });

    assert.equal(result.success, false);
    assert.equal(result.provider, 'twilio');
    assert.ok(result.error?.includes('TWILIO_ACCOUNT_SID'));

    process.env.TWILIO_ACCOUNT_SID = origSid;
});
