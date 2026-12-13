import type { ISmsProvider, SmsSendPayload, SmsSendResult } from './types';

const GREENWEB_ERROR_CODES: Record<string, string> = {
    '1000': 'Invalid credentials',
    '1001': 'Invalid phone number format',
    '1002': 'Empty message body',
    '1003': 'Insufficient balance or SMS limit exceeded',
    '1004': 'Account inactive or suspended',
    '1005': 'Invalid schedule time',
    '1006': 'Invalid campaign',
    '1008': 'Invalid API token',
    '1009': 'IP address not whitelisted',
    '1011': 'Sender ID / Masking error',
};

export class GreenwebSmsProvider implements ISmsProvider {
    readonly name = 'greenweb';

    async send(payload: SmsSendPayload): Promise<SmsSendResult> {
        const apiKey = process.env.SMS_API_KEY;
        if (!apiKey) {
            return {
                success: false,
                provider: 'greenweb',
                error: 'Greenweb SMS_API_KEY is not configured in environment.',
            };
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);

        try {
            // Ensure recipient phone is normalized
            let recipient = payload.to.replace(/\D/g, '');
            if (recipient.startsWith('880')) {
                recipient = recipient.slice(2);
            }

            const bodyParams = new URLSearchParams();
            bodyParams.append('token', apiKey);
            bodyParams.append('to', recipient);
            bodyParams.append('message', payload.message);
            bodyParams.append('json', '1');

            const res = await fetch('http://api.greenweb.com.bd/api.php', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: bodyParams.toString(),
                signal: controller.signal,
            });

            const rawText = await res.text();
            let parsedData: unknown = null;
            try {
                parsedData = JSON.parse(rawText);
            } catch {
                parsedData = rawText;
            }

            if (!res.ok) {
                return {
                    success: false,
                    provider: 'greenweb',
                    error: `Greenweb HTTP ${res.status}: ${rawText}`,
                    rawResponse: parsedData,
                };
            }

            // Greenweb typically returns an array like [{"status":"ok","messageid":"123","statusmsg":"Success"}]
            if (Array.isArray(parsedData) && parsedData.length > 0) {
                const first = parsedData[0] as Record<string, unknown>;
                const status = String(first.status || '').toLowerCase();
                const statusMsg = String(first.statusmsg || '');

                if (status === 'ok' || statusMsg.toLowerCase().includes('success')) {
                    return {
                        success: true,
                        provider: 'greenweb',
                        messageId: String(first.messageid || first.message_id || 'GW-OK'),
                        rawResponse: parsedData,
                    };
                }

                // Error code mapping
                const mappedError = GREENWEB_ERROR_CODES[statusMsg] || statusMsg || 'Greenweb SMS dispatch failed';
                return {
                    success: false,
                    provider: 'greenweb',
                    error: mappedError,
                    rawResponse: parsedData,
                };
            }

            // Fallback string matching if text output
            if (typeof parsedData === 'string' && parsedData.toLowerCase().includes('ok')) {
                return {
                    success: true,
                    provider: 'greenweb',
                    messageId: 'GW-OK-TXT',
                    rawResponse: parsedData,
                };
            }

            return {
                success: false,
                provider: 'greenweb',
                error: `Greenweb unexpected response: ${rawText}`,
                rawResponse: parsedData,
            };
        } catch (err) {
            const isAbort = err instanceof Error && err.name === 'AbortError';
            return {
                success: false,
                provider: 'greenweb',
                error: isAbort ? 'Greenweb SMS timeout after 10s' : (err instanceof Error ? err.message : 'Network error'),
            };
        } finally {
            clearTimeout(timeout);
        }
    }
}

export const greenwebSmsProvider = new GreenwebSmsProvider();
