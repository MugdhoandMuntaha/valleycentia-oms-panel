import { isValidBdPhone, normalizeBdPhone } from '../fraud/phone';
import type {
    CatalogProductCandidate,
    ExtractedOrderItem,
    SocialChannel,
    SocialLlmProviderType,
    SocialOrderExtraction,
} from './types';

export interface SocialLlmProviderConfig {
    type: Exclude<SocialLlmProviderType, 'heuristic'>;
    apiKey: string;
    baseUrl: string;
    model: string;
}

export function resolveSocialLlmProvider(
    env: Record<string, string | undefined> = process.env
): SocialLlmProviderConfig | null {
    const aiKey = env.AI_API_KEY?.trim();
    if (aiKey) {
        return {
            type: 'openai_compatible',
            apiKey: aiKey,
            baseUrl: (env.AI_API_BASE_URL || 'https://api.siliconflow.cn/v1').replace(/\/+$/, ''),
            model: env.AI_MODEL_NAME || 'Qwen/Qwen2.5-7B-Instruct',
        };
    }

    const geminiKey = (env.GEMINI_API_KEY || env.GOOGLE_API_KEY)?.trim();
    if (geminiKey) {
        return {
            type: 'gemini',
            apiKey: geminiKey,
            baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
            model: env.GEMINI_MODEL_NAME || 'gemini-3.5-flash',
        };
    }

    const anthropicKey = env.ANTHROPIC_API_KEY?.trim();
    if (anthropicKey) {
        return {
            type: 'anthropic',
            apiKey: anthropicKey,
            baseUrl: 'https://api.anthropic.com/v1',
            model: env.ANTHROPIC_MODEL_NAME || 'claude-3-5-haiku-latest',
        };
    }

    return null;
}

const BENGALI_DIGITS: Record<string, string> = {
    '০': '0',
    '১': '1',
    '২': '2',
    '৩': '3',
    '৪': '4',
    '৫': '5',
    '৬': '6',
    '৭': '7',
    '৮': '8',
    '৯': '9',
};

export function normalizeBengaliDigits(text: string): string {
    return text.replace(/[০-৯]/g, ch => BENGALI_DIGITS[ch] ?? ch);
}

function normalizeTokenText(raw: string): string {
    return normalizeBengaliDigits(raw)
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

const STOPWORDS = new Set([
    'i', 'want', 'need', 'please', 'order', 'confirm', 'confirmed', 'take', 'buy', 'send',
    'give', 'the', 'and', 'for', 'with', 'this', 'that', 'one', 'pcs', 'pc', 'piece', 'pieces',
    'bhai', 'vai', 'apu', 'lagbe', 'nibo', 'dao', 'din', 'pathan', 'korbo', 'korte', 'chai',
    'name', 'phone', 'address', 'city', 'location', 'cod', 'cash', 'on', 'delivery', 'home',
]);

function extractQuantityNear(segment: string): number {
    const clean = normalizeBengaliDigits(segment);
    const patterns = [
        /(?:^|\s)(\d{1,2})\s*(?:x|ta|ti|pcs?|pieces?|bottles?|packs?|jars?|tubes?)\b/i,
        /\bx\s*(\d{1,2})\b/i,
        /\bqty\s*[:=]?\s*(\d{1,2})\b/i,
        /\bquantity\s*[:=]?\s*(\d{1,2})\b/i,
    ];
    for (const re of patterns) {
        const m = re.exec(clean);
        if (m) {
            const qty = parseInt(m[1], 10);
            if (qty >= 1 && qty <= 20) return qty;
        }
    }
    return 1;
}

function pickBestSize(mentionText: string, product: CatalogProductCandidate) {
    if (!product.sizes || product.sizes.length === 0) return null;
    const norm = normalizeTokenText(mentionText);
    for (const sz of product.sizes) {
        const label = normalizeTokenText(sz.label || '');
        const ml = normalizeTokenText(sz.mlValue || '');
        if ((label && norm.includes(label)) || (ml && norm.includes(ml))) {
            return sz;
        }
    }
    return product.sizes[0];
}

export function matchCatalogItems(
    mentions: Array<{ query: string; quantity?: number; sizeHint?: string | null; productIdHint?: string | null }>,
    catalog: CatalogProductCandidate[]
): ExtractedOrderItem[] {
    const matched: ExtractedOrderItem[] = [];
    const seenKeys = new Set<string>();

    for (const mention of mentions) {
        const rawQuery = (mention.query || '').trim();
        if (!rawQuery && !mention.productIdHint) continue;

        let bestProduct: CatalogProductCandidate | null = null;
        let bestScore = 0;

        if (mention.productIdHint) {
            const byId = catalog.find(p => p.productId === mention.productIdHint);
            if (byId) {
                bestProduct = byId;
                bestScore = 1;
            }
        }

        const normMention = normalizeTokenText(rawQuery);
        const mentionTokens = normMention
            .split(' ')
            .filter(t => t.length >= 2 && !STOPWORDS.has(t));

        if (!bestProduct && normMention) {
            for (const prod of catalog) {
                const normName = normalizeTokenText(prod.name);
                const normSku = normalizeTokenText(prod.sku || '');
                let score = 0;

                if (normSku && normMention.includes(normSku)) {
                    score = 0.98;
                } else if (normName && (normMention.includes(normName) || normName.includes(normMention))) {
                    score = 0.92;
                } else if (mentionTokens.length > 0) {
                    const nameTokens = normName.split(' ').filter(t => t.length >= 2 && !STOPWORDS.has(t));
                    if (nameTokens.length > 0) {
                        const overlap = nameTokens.filter(t => mentionTokens.includes(t)).length;
                        const coverageOfProduct = overlap / nameTokens.length;
                        const coverageOfMention = overlap / mentionTokens.length;
                        score = Math.max(coverageOfProduct * 0.85, coverageOfMention * 0.7);
                        if (overlap === 0) score = 0;
                    }
                }

                if (score > bestScore) {
                    bestScore = score;
                    bestProduct = prod;
                }
            }
        }

        if (bestProduct && bestScore >= 0.45) {
            const sizeCandidate = pickBestSize(`${rawQuery} ${mention.sizeHint || ''}`, bestProduct);
            const unitPrice = sizeCandidate ? Number(sizeCandidate.price) : Number(bestProduct.basePrice);
            const qty = Math.max(1, Math.min(20, Math.floor(Number(mention.quantity) || 1)));
            const dedupeKey = `${bestProduct.productId}::${sizeCandidate?.sizeId || 'base'}`;

            if (!seenKeys.has(dedupeKey)) {
                seenKeys.add(dedupeKey);
                matched.push({
                    productId: bestProduct.productId,
                    productName: bestProduct.name,
                    sizeId: sizeCandidate?.sizeId || null,
                    sizeLabel: sizeCandidate?.label || sizeCandidate?.mlValue || null,
                    unitPrice: Math.ceil(unitPrice || 0),
                    quantity: qty,
                    matchScore: Math.round(bestScore * 100) / 100,
                    rawMention: rawQuery || bestProduct.name,
                });
            }
        }
    }

    return matched;
}

const DHAKA_AREAS = [
    'dhaka', 'dhanmondi', 'uttara', 'mirpur', 'gulshan', 'banani', 'mohammadpur',
    'badda', 'rampura', 'bashundhara', 'motijheel', 'khilgaon', 'moghbazar',
    'farmgate', 'lalmatia', 'wari', 'jatrabari', 'savar', 'keraniganj',
];

const OTHER_DISTRICTS: Array<[RegExp, string]> = [
    [/\b(?:chattogram|chittagong|ctg)\b/i, 'Chattogram'],
    [/\bsylhet\b/i, 'Sylhet'],
    [/\brajshahi\b/i, 'Rajshahi'],
    [/\bkhulna\b/i, 'Khulna'],
    [/\bbarishal|barisal\b/i, 'Barishal'],
    [/\brangpur\b/i, 'Rangpur'],
    [/\bmymensingh\b/i, 'Mymensingh'],
    [/\bgazipur|tongi\b/i, 'Gazipur'],
    [/\bnarayanganj\b/i, 'Narayanganj'],
    [/\bcumilla|comilla\b/i, 'Cumilla'],
    [/\bcox'?s?\s*bazar\b/i, "Cox's Bazar"],
    [/\bbogura|bogra\b/i, 'Bogura'],
    [/\bjashore|jessore\b/i, 'Jashore'],
    [/\bfeni\b/i, 'Feni'],
    [/\bnoakhali\b/i, 'Noakhali'],
    [/\btangail\b/i, 'Tangail'],
    [/\bpabna\b/i, 'Pabna'],
    [/\bdinajpur\b/i, 'Dinajpur'],
];

export function extractCityFromText(text: string): string | null {
    const clean = normalizeBengaliDigits(text);
    for (const area of DHAKA_AREAS) {
        if (new RegExp(`\\b${area}\\b`, 'i').test(clean)) {
            return 'Dhaka';
        }
    }
    for (const [re, canonical] of OTHER_DISTRICTS) {
        if (re.test(clean)) return canonical;
    }
    const cityLabel = /(?:city|district|jela|জেলা)\s*[:=-]\s*([^\n,;]+)/i.exec(clean);
    if (cityLabel && cityLabel[1]) {
        return cityLabel[1].trim().slice(0, 60);
    }
    return null;
}

export function extractPhoneFromText(text: string, fallbackPhone?: string | null): string | null {
    const clean = normalizeBengaliDigits(text);
    const re = /(?:\+?880|880|0)?1[3-9](?:[\s-]?\d){8}/g;
    const matches = clean.match(re) || [];
    for (const rawMatch of matches) {
        const norm = normalizeBdPhone(rawMatch);
        if (isValidBdPhone(norm)) {
            return norm;
        }
    }
    if (fallbackPhone) {
        const normFallback = normalizeBdPhone(normalizeBengaliDigits(fallbackPhone));
        if (isValidBdPhone(normFallback)) return normFallback;
    }
    return null;
}

function extractLabeledField(lines: string[], labels: string[]): string | null {
    const pattern = new RegExp(`^(?:${labels.join('|')})\\s*[:=-]\\s*(.+)$`, 'i');
    for (const line of lines) {
        const m = pattern.exec(line.trim());
        if (m && m[1]?.trim()) {
            return m[1].trim();
        }
    }
    return null;
}

function extractAddressLine(lines: string[], rawText: string, matchedPhone: string | null): string | null {
    const labeled = extractLabeledField(lines, ['address', 'delivery address', 'location', 'ঠিকানা']);
    if (labeled) return labeled.slice(0, 240);

    const addressCueRe = /\b(?:house|road|rd|sector|sec|block|lane|avenue|ave|flat|floor|bazar|para|village|thana|upazila|mirpur|uttara|dhanmondi|gulshan|banani|mohammadpur|bashundhara|khilgaon|motijheel|savar|chattogram|chittagong|sylhet|rajshahi|khulna|gazipur|narayanganj|cumilla)\b|বাড়ি|রোড|বাসা/i;
    for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.length < 6) continue;
        if (addressCueRe.test(trimmed)) {
            const withoutPhone = matchedPhone
                ? trimmed.replace(new RegExp(matchedPhone.replace(/^0/, '(?:\\+?88)?0?'), 'g'), '').trim()
                : trimmed;
            if (withoutPhone.length >= 6) {
                return withoutPhone.replace(/^[,;\s-]+|[,;\s-]+$/g, '').slice(0, 240);
            }
        }
    }

    // Check comma-separated single-line messages
    if (rawText.includes(',')) {
        const parts = rawText.split(',').map(p => p.trim()).filter(Boolean);
        const addrPart = parts.find(p => addressCueRe.test(p) && p.length >= 6);
        if (addrPart) return addrPart.slice(0, 240);
    }

    return null;
}

function computeMissingFields(params: {
    customerPhone: string | null;
    addressLine1: string | null;
    items: ExtractedOrderItem[];
}): string[] {
    const missing: string[] = [];
    if (params.items.length === 0) missing.push('items');
    if (!params.customerPhone) missing.push('customerPhone');
    if (!params.addressLine1) missing.push('addressLine1');
    return missing;
}

/**
 * Deterministic multilingual (English, Bangla, Banglish) order extractor.
 * Used both standalone when no LLM key is configured and as a safe fallback.
 */
export function extractOrderHeuristically(
    messages: Array<{ role: 'customer' | 'merchant'; text: string }>,
    catalog: CatalogProductCandidate[],
    fallback: { senderName?: string | null; senderPhone?: string | null } = {}
): SocialOrderExtraction {
    const customerTexts = messages
        .filter(m => m.role === 'customer' && m.text.trim())
        .map(m => m.text.trim());
    const combinedText = customerTexts.join('\n');
    const normalizedText = normalizeBengaliDigits(combinedText);
    const lines = normalizedText
        .split(/\r?\n/)
        .map(l => l.trim())
        .filter(Boolean);

    const customerPhone = extractPhoneFromText(combinedText, fallback.senderPhone);
    const city = extractCityFromText(combinedText);
    const addressLine1 = extractAddressLine(lines, normalizedText, customerPhone);
    const explicitName = extractLabeledField(lines, ['name', 'customer', 'নাম']);
    const customerName = explicitName || (fallback.senderName?.trim() || null);

    // Match products across individual lines and segments so each item keeps its own quantity
    const candidateSegments = lines
        .flatMap(l => l.split(/[,;&+]+/))
        .map(s => s.trim())
        .filter(Boolean);

    const mentions: Array<{ query: string; quantity: number }> = [];
    for (const seg of candidateSegments) {
        mentions.push({ query: seg, quantity: extractQuantityNear(seg) });
    }
    const items = matchCatalogItems(mentions, catalog);

    // Determine order intent vs pure question
    const inquiryOnlyRe = /\b(?:price\s*koto|koto\s*taka|how\s*much|available\s*\?|stock\s*ache|delivery\s*charge\s*koto|review)\b|\?/i;
    const confirmCueRe = /\b(?:order|confirm|confirmed|lagbe|nibo|pathan|dao|din|send|address|phone|cod|book|korte\s*chai|অর্ডার|লাগবে|নিব|পাঠান|কনফার্ম)\b/i;

    const hasOrderCue = confirmCueRe.test(normalizedText);
    const looksInquiryOnly = inquiryOnlyRe.test(normalizedText) && !hasOrderCue && !customerPhone && !addressLine1;

    const isOrderIntent = !looksInquiryOnly && (
        hasOrderCue ||
        (items.length > 0 && Boolean(customerPhone || addressLine1)) ||
        (Boolean(customerPhone) && Boolean(addressLine1))
    );

    const missingFields = computeMissingFields({ customerPhone, addressLine1, items });

    let confidence = 0.25;
    if (isOrderIntent) {
        confidence = 0.45;
        if (items.length > 0) confidence += 0.22;
        if (customerPhone) confidence += 0.18;
        if (addressLine1) confidence += 0.12;
        if (customerName) confidence += 0.03;
    }
    confidence = Math.min(0.98, Math.round(confidence * 100) / 100);

    const summaryParts: string[] = [];
    if (items.length > 0) {
        summaryParts.push(items.map(i => `${i.quantity}x ${i.productName}`).join(', '));
    }
    if (city) summaryParts.push(city);
    if (customerPhone) summaryParts.push(customerPhone);

    return {
        provider: 'heuristic',
        isOrderIntent,
        confidence,
        customerName,
        customerPhone,
        addressLine1,
        city: city || (addressLine1 ? 'Dhaka' : null),
        notes: null,
        items,
        missingFields,
        summary: summaryParts.length > 0 ? summaryParts.join(' · ') : 'Awaiting complete order details',
        extractedAt: new Date().toISOString(),
    };
}

function buildLlmExtractionPrompt(
    channel: SocialChannel,
    messages: Array<{ role: 'customer' | 'merchant'; text: string }>,
    catalog: CatalogProductCandidate[],
    fallback: { senderName?: string | null; senderPhone?: string | null }
): string {
    const catalogLines = catalog.slice(0, 60).map(p => {
        const sizeList = p.sizes.length
            ? p.sizes.map(s => `${s.label || s.mlValue || 'Default'} (${s.price} BDT)`).join(', ')
            : `Standard (${p.basePrice} BDT)`;
        return `- [${p.productId}] ${p.name}${p.sku ? ` (SKU: ${p.sku})` : ''} — Variants: ${sizeList}`;
    });

    const chatLines = messages.map(m => `[${m.role.toUpperCase()}]: ${m.text}`).join('\n');

    return [
        `You are an ecommerce order extraction AI for ValleyCentia (Bangladesh skincare/haircare store) reading a ${channel.toUpperCase()} DM conversation.`,
        `Customers may write in English, Bangla, or Banglish (e.g. "vai 2ta nibo", "017...", "Uttara sector 7").`,
        `Analyze the conversation and return ONLY valid JSON matching this exact shape (no markdown fences):`,
        `{`,
        `  "isOrderIntent": boolean,`,
        `  "confidence": number (0 to 1),`,
        `  "customerName": string | null,`,
        `  "customerPhone": string | null (11-digit BD mobile like "017XXXXXXXX" if present),`,
        `  "addressLine1": string | null,`,
        `  "city": string | null (e.g. "Dhaka", "Chattogram", "Sylhet"),`,
        `  "notes": string | null,`,
        `  "items": [{ "productId": string | null, "productName": string, "sizeHint": string | null, "quantity": number }],`,
        `  "summary": string`,
        `}`,
        ``,
        `Rules:`,
        `- If the customer is ONLY asking for price/availability/delivery fee without confirming or sharing order/address/phone details, set "isOrderIntent": false.`,
        `- Match items strictly to the Catalog list below when possible using exact "productId".`,
        `- Known sender profile: name="${fallback.senderName || ''}", phone="${fallback.senderPhone || ''}".`,
        ``,
        `CATALOG:`,
        ...catalogLines,
        ``,
        `CONVERSATION:`,
        chatLines,
    ].join('\n');
}

function parseJsonObjectFromText(raw: string): Record<string, unknown> | null {
    const cleaned = raw
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace === -1 || lastBrace <= firstBrace) return null;
    try {
        const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : null;
    } catch {
        return null;
    }
}

async function callConfiguredLlmJson(
    provider: SocialLlmProviderConfig,
    prompt: string
): Promise<Record<string, unknown> | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);

    try {
        if (provider.type === 'openai_compatible') {
            const res = await fetch(`${provider.baseUrl}/chat/completions`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${provider.apiKey}`,
                },
                body: JSON.stringify({
                    model: provider.model,
                    temperature: 0.1,
                    max_tokens: 1024,
                    messages: [
                        { role: 'system', content: 'Output valid JSON only.' },
                        { role: 'user', content: prompt },
                    ],
                }),
                signal: controller.signal,
            });
            if (!res.ok) return null;
            const json = await res.json().catch(() => null);
            const text = json?.choices?.[0]?.message?.content;
            return typeof text === 'string' ? parseJsonObjectFromText(text) : null;
        }

        if (provider.type === 'gemini') {
            const url = `${provider.baseUrl}/models/${encodeURIComponent(provider.model)}:generateContent?key=${encodeURIComponent(provider.apiKey)}`;
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{ role: 'user', parts: [{ text: prompt }] }],
                    generationConfig: {
                        temperature: 0.1,
                        maxOutputTokens: 2048,
                        responseMimeType: 'application/json',
                    },
                }),
                signal: controller.signal,
            });
            if (!res.ok) return null;
            const json = await res.json().catch(() => null);
            const parts = json?.candidates?.[0]?.content?.parts as Array<{ text?: unknown; thought?: boolean }> | undefined;
            const nonThoughtPart = Array.isArray(parts)
                ? parts.find((p) => !p?.thought && typeof p?.text === 'string')
                : undefined;
            const text = nonThoughtPart?.text ?? parts?.[0]?.text;
            return typeof text === 'string' ? parseJsonObjectFromText(text) : null;
        }

        if (provider.type === 'anthropic') {
            const res = await fetch(`${provider.baseUrl}/messages`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-api-key': provider.apiKey,
                    'anthropic-version': '2023-06-01',
                },
                body: JSON.stringify({
                    model: provider.model,
                    max_tokens: 1024,
                    temperature: 0.1,
                    messages: [{ role: 'user', content: prompt }],
                }),
                signal: controller.signal,
            });
            if (!res.ok) return null;
            const json = await res.json().catch(() => null);
            const text = json?.content?.[0]?.text;
            return typeof text === 'string' ? parseJsonObjectFromText(text) : null;
        }

        return null;
    } catch {
        return null;
    } finally {
        clearTimeout(timeout);
    }
}

export async function extractOrderFromConversation(params: {
    channel: SocialChannel;
    messages: Array<{ role: 'customer' | 'merchant'; text: string }>;
    catalog: CatalogProductCandidate[];
    senderName?: string | null;
    senderPhone?: string | null;
    env?: Record<string, string | undefined>;
}): Promise<SocialOrderExtraction> {
    const heuristic = extractOrderHeuristically(params.messages, params.catalog, {
        senderName: params.senderName,
        senderPhone: params.senderPhone,
    });

    const provider = resolveSocialLlmProvider(params.env || process.env);
    if (!provider || params.messages.length === 0) {
        return heuristic;
    }

    const prompt = buildLlmExtractionPrompt(params.channel, params.messages, params.catalog, {
        senderName: params.senderName,
        senderPhone: params.senderPhone,
    });
    const llmRaw = await callConfiguredLlmJson(provider, prompt);
    if (!llmRaw) {
        return heuristic;
    }

    const rawItems = Array.isArray(llmRaw.items) ? llmRaw.items : [];
    const mappedItems = matchCatalogItems(
        rawItems
            .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
            .map(x => ({
                query: String(x.productName || ''),
                productIdHint: typeof x.productId === 'string' ? x.productId : null,
                sizeHint: typeof x.sizeHint === 'string' ? x.sizeHint : null,
                quantity: Number(x.quantity) || 1,
            })),
        params.catalog
    );

    const finalItems = mappedItems.length > 0 ? mappedItems : heuristic.items;
    const llmPhoneRaw = typeof llmRaw.customerPhone === 'string' ? normalizeBengaliDigits(llmRaw.customerPhone) : '';
    const normLlmPhone = llmPhoneRaw ? normalizeBdPhone(llmPhoneRaw) : '';
    const finalPhone = isValidBdPhone(normLlmPhone) ? normLlmPhone : heuristic.customerPhone;

    const finalAddress =
        typeof llmRaw.addressLine1 === 'string' && llmRaw.addressLine1.trim()
            ? llmRaw.addressLine1.trim().slice(0, 240)
            : heuristic.addressLine1;
    const finalCity =
        typeof llmRaw.city === 'string' && llmRaw.city.trim()
            ? llmRaw.city.trim().slice(0, 60)
            : heuristic.city;
    const finalName =
        typeof llmRaw.customerName === 'string' && llmRaw.customerName.trim()
            ? llmRaw.customerName.trim().slice(0, 80)
            : heuristic.customerName;
    const finalNotes =
        typeof llmRaw.notes === 'string' && llmRaw.notes.trim()
            ? llmRaw.notes.trim().slice(0, 300)
            : heuristic.notes;

    const isOrderIntent = typeof llmRaw.isOrderIntent === 'boolean' ? llmRaw.isOrderIntent : heuristic.isOrderIntent;
    const missingFields = computeMissingFields({
        customerPhone: finalPhone,
        addressLine1: finalAddress,
        items: finalItems,
    });
    const rawConf = Number(llmRaw.confidence);
    const confidence = Number.isFinite(rawConf)
        ? Math.min(1, Math.max(0, Math.round(rawConf * 100) / 100))
        : heuristic.confidence;

    return {
        provider: provider.type,
        isOrderIntent,
        confidence,
        customerName: finalName,
        customerPhone: finalPhone,
        addressLine1: finalAddress,
        city: finalCity,
        notes: finalNotes,
        items: finalItems,
        missingFields,
        summary:
            typeof llmRaw.summary === 'string' && llmRaw.summary.trim()
                ? llmRaw.summary.trim().slice(0, 240)
                : heuristic.summary,
        extractedAt: new Date().toISOString(),
    };
}

export function shouldAutoCreateSocialOrder(
    extraction: SocialOrderExtraction,
    env: Record<string, string | undefined> = process.env
): boolean {
    if ((env.SOCIAL_AI_AUTO_CREATE || '').toLowerCase() !== 'true') {
        return false;
    }
    const minConfidence = Number(env.SOCIAL_AI_MIN_CONFIDENCE || '0.78');
    const threshold = Number.isFinite(minConfidence) ? Math.min(1, Math.max(0.5, minConfidence)) : 0.78;
    return (
        extraction.isOrderIntent &&
        extraction.items.length > 0 &&
        extraction.missingFields.length === 0 &&
        extraction.confidence >= threshold
    );
}
