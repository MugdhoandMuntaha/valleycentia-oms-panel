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

    // Extract explicit ValleyCentia invoice IDs (e.g. VC-2911-713859) from barcodes, URLs, or noisy OCR text
    const vcInvoiceRegex = /\b(VC-\d{3,6}-[A-Z0-9]{4,10})\b/gi;
    let vcMatch: RegExpExecArray | null;
    while ((vcMatch = vcInvoiceRegex.exec(trimmed)) !== null) {
        pushCandidate(candidates, seen, vcMatch[1].toUpperCase());
    }

    // Handle key=value or "Consignment ID: XYZ" / "CN: XYZ" plain text barcode/label/OCR formats
    const kvRegex = /\b(?:consignment(?:[\s_-]?id)?|cn|tracking(?:[\s_-]?(?:id|no|number))?|merchant[\s_-]?order[\s_-]?id|order(?:[\s_-]?(?:id|no|number))?|invoice(?:[\s_-]?(?:id|no|number))?)\b\s*[:=#-]\s*#?([A-Za-z0-9_-]{4,})/gi;
    let match: RegExpExecArray | null;
    while ((match = kvRegex.exec(trimmed)) !== null) {
        const trailing = trimmed.slice(match.index + match[0].length);
        // Skip false captures where another key=value immediately follows (e.g. "CN: consignment_id=XXX")
        if (/^\s*[:=]/.test(trailing)) {
            kvRegex.lastIndex = match.index + match[0].length - match[1].length;
            continue;
        }
        pushCandidate(candidates, seen, match[1]);
    }

    // Include single-line raw trimmed string (minus leading #) if it's not a full JSON blob or noisy multi-line OCR dump
    if (!trimmed.startsWith('{') && (!trimmed.includes('\n') || candidates.length === 0)) {
        pushCandidate(candidates, seen, trimmed);
    }

    return candidates;
}
