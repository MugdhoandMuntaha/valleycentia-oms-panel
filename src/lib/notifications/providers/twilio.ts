import type { ISmsProvider, SmsSendPayload, SmsSendResult } from './types';

export class TwilioSmsProvider implements ISmsProvider {
    readonly name = 'twilio';

    async send(payload: SmsSendPayload): Promise<SmsSendResult> {
        const accountSid = process.env.TWILIO_ACCOUNT_SID;
        const authToken = process.env.TWILIO_AUTH_TOKEN;
        const fromNumber = process.env.TWILIO_FROM_NUMBER;
        const messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;

        if (!accountSid || !authToken) {
            return {
                success: false,
                provider: 'twilio',
                error: 'Twilio TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN is not configured in environment.',
            };
        }

        if (!fromNumber && !messagingServiceSid) {
            return {
                success: false,
                provider: 'twilio',
                error: 'Twilio sender number (TWILIO_FROM_NUMBER) or TWILIO_MESSAGING_SERVICE_SID is required.',
            };
        }

        // Format recipient to E.164 (e.g. +88017XXXXXXXX)
        const to = payload.to.trim();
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

        const finalTo = isWhatsApp ? `whatsapp:${formattedNumber}` : formattedNumber;

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);

        try {
            const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
            const url = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;

            const params = new URLSearchParams();
            params.append('To', finalTo);

            if (messagingServiceSid) {
                params.append('MessagingServiceSid', messagingServiceSid);
            } else if (fromNumber) {
                const finalFrom = isWhatsApp && !fromNumber.startsWith('whatsapp:') ? `whatsapp:${fromNumber}` : fromNumber;
                params.append('From', finalFrom);
            }

            params.append('Body', payload.message);

            const res = await fetch(url, {
                method: 'POST',
                headers: {
                    'Authorization': `Basic ${auth}`,
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Accept': 'application/json',
                },
                body: params.toString(),
                signal: controller.signal,
            });

            const data = await res.json();

            if (!res.ok || data.error_code) {
                const errMsg = data.message || `Twilio error ${data.error_code || res.status}`;
                return {
                    success: false,
                    provider: 'twilio',
                    error: errMsg,
                    rawResponse: data,
                };
            }

            return {
                success: true,
                provider: 'twilio',
                messageId: data.sid,
                rawResponse: data,
            };
        } catch (err: unknown) {
            const isAbort = err instanceof Error && err.name === 'AbortError';
            return {
                success: false,
                provider: 'twilio',
                error: isAbort ? 'Twilio request timed out after 12s.' : (err instanceof Error ? err.message : 'Network error'),
            };
        } finally {
            clearTimeout(timeout);
        }
    }
}

export const twilioSmsProvider = new TwilioSmsProvider();
