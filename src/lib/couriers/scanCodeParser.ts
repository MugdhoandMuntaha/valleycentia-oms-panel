export function buildPathaoTrackingUrl(consignmentId: string): string {
    const clean = consignmentId.trim();
    if (!clean) return '';
    return `https://pathao.com/courier/tracking/?consignment_id=${encodeURIComponent(clean)}`;
}

const CODE_FIELD_KEYS = [
    'consignment_id',
    'consignmentId',
    'tracking_id',
    'trackingId',
    'tracking_code',
    'trackingCode',
    'tracking_number',
    'trackingNumber',
    'merchant_order_id',
    'merchantOrderId',
    'order_id',
    'orderId',
    'order_number',
    'orderNumber',
    'invoice',
    'invoice_id',
    'invoiceId',
    'invoice_no',
    'invoiceNo',
    'code',
    'id',
] as const;

function pushCandidate(candidates: string[], seen: Set<string>, value: unknown) {
    if (typeof value !== 'string' && typeof value !== 'number') return;
    const cleaned = String(value).trim().replace(/^#/, '').trim();
    if (!cleaned) return;
    const dedupeKey = cleaned.toUpperCase();
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    candidates.push(cleaned);
}

function tryExtractFromUrl(raw: string, candidates: string[], seen: Set<string>) {
    const looksLikeUrl =
        /^https?:\/\//i.test(raw) ||
        /pathao\.com/i.test(raw) ||
        /[?&](consignment_id|consignmentId|tracking_id|trackingId|order_id|merchant_order_id|code)=/i.test(raw);
    if (!looksLikeUrl) return;

    const normalized = /^https?:\/\//i.test(raw)
        ? raw
        : raw.startsWith('?')
            ? `https://pathao.com/courier/tracking/${raw}`
            : `https://${raw.replace(/^\/+/, '')}`;

    try {
        const parsed = new URL(normalized);
        for (const key of CODE_FIELD_KEYS) {
            const val = parsed.searchParams.get(key);
            if (val) pushCandidate(candidates, seen, val);
        }

        const segments = parsed.pathname
            .split('/')
            .map((s) => decodeURIComponent(s).trim())
            .filter(Boolean);
        if (segments.length > 0) {
            const last = segments[segments.length - 1];
            const genericSegments = new Set(['tracking', 'track', 'courier', 'order', 'orders', 'parcel', 'shipments', 'v1', 'v2']);
            if (!genericSegments.has(last.toLowerCase())) {
                pushCandidate(candidates, seen, last);
            }
        }
    } catch {
        // Ignore invalid URL syntax; regex / raw fallbacks still apply
    }
}

function tryExtractFromJson(raw: string, candidates: string[], seen: Set<string>) {
    if (!raw.startsWith('{') || !raw.endsWith('}')) return;
    try {
        const obj = JSON.parse(raw) as Record<string, unknown>;
        if (!obj || typeof obj !== 'object') return;
        for (const key of CODE_FIELD_KEYS) {
            if (key in obj) {
                pushCandidate(candidates, seen, obj[key]);
            }
        }
    } catch {
        // Ignore malformed JSON QR payloads
    }
}

export function extractParcelScanCandidates(rawCode: string): string[] {
    if (!rawCode || typeof rawCode !== 'string') return [];
    const trimmed = rawCode.trim();
    if (!trimmed) return [];

    const candidates: string[] = [];
    const seen = new Set<string>();

    tryExtractFromJson(trimmed, candidates, seen);
    tryExtractFromUrl(trimmed, candidates, seen);

    // Handle key=value or "consignment_id: XYZ" plain text barcode/label formats
    const kvRegex = /(?:consignment_id|consignmentId|tracking_id|merchant_order_id|order_id|invoice|order)\s*[:=]\s*([A-Za-z0-9_-]{3,})/gi;
    let match: RegExpExecArray | null;
    while ((match = kvRegex.exec(trimmed)) !== null) {
        pushCandidate(candidates, seen, match[1]);
    }

    // Finally include raw trimmed string (minus leading #) if it's not a full JSON blob
    if (!trimmed.startsWith('{')) {
        pushCandidate(candidates, seen, trimmed);
    }

    return candidates;
}
