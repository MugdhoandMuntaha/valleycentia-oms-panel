/**
 * Pure template placeholder renderer for SMS & WhatsApp messages.
 * Supported tokens: {name}, {orderNumber}, {total}, {courier}, {consignmentId}, {trackingUrl}
 */

export interface RenderTemplateContext {
    name?: string | null;
    orderNumber?: string | null;
    total?: number | string | null;
    courier?: string | null;
    consignmentId?: string | null;
    trackingUrl?: string | null;
}

export const ALLOWED_PLACEHOLDERS = [
    'name',
    'orderNumber',
    'total',
    'courier',
    'consignmentId',
    'trackingUrl',
] as const;

export type AllowedPlaceholder = typeof ALLOWED_PLACEHOLDERS[number];

/**
 * Strips ASCII control characters (except standard newlines and tabs)
 */
export function sanitizeMessageBody(raw: string): string {
    // Strip control characters \x00-\x08, \x0B, \x0C, \x0E-\x1F, \x7F
    return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

/**
 * Validates whether all placeholders in the template are allowed.
 * Returns array of invalid placeholder tokens if any.
 */
export function findInvalidPlaceholders(template: string): string[] {
    const matches = template.match(/\{([^}]+)\}/g) || [];
    const invalid: string[] = [];

    for (const match of matches) {
        const token = match.slice(1, -1).trim();
        if (!ALLOWED_PLACEHOLDERS.includes(token as AllowedPlaceholder)) {
            invalid.push(match);
        }
    }

    return invalid;
}

/**
 * Pure rendering function. Replaces allowed placeholders and strips control characters.
 * Throws an Error if template contains unknown placeholders.
 */
export function renderNotificationTemplate(
    template: string,
    context: RenderTemplateContext
): string {
    const cleanTemplate = sanitizeMessageBody(template);
    const invalid = findInvalidPlaceholders(cleanTemplate);
    if (invalid.length > 0) {
        throw new Error(`Template contains invalid placeholder(s): ${invalid.join(', ')}. Allowed: ${ALLOWED_PLACEHOLDERS.map(p => `{${p}}`).join(', ')}`);
    }

    return cleanTemplate.replace(/\{([^}]+)\}/g, (_match, tokenRaw) => {
        const token = tokenRaw.trim() as AllowedPlaceholder;
        switch (token) {
            case 'name':
                return context.name?.trim() || 'Valued Customer';
            case 'orderNumber':
                return context.orderNumber?.trim() || '';
            case 'total':
                return context.total !== undefined && context.total !== null ? String(context.total) : '0';
            case 'courier':
                return context.courier?.trim() || 'Courier';
            case 'consignmentId':
                return context.consignmentId?.trim() || '';
            case 'trackingUrl':
                return context.trackingUrl?.trim() || '';
            default:
                return '';
        }
    });
}
