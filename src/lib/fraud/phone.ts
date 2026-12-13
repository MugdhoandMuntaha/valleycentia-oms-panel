/**
 * Normalizes a Bangladeshi phone number to standard 11-digit local format: 01XXXXXXXXX
 * Strips whitespace, dashes, parentheticals, and "+88" or "88" country prefixes.
 */
export function normalizeBdPhone(rawPhone: string | null | undefined): string {
    if (!rawPhone) return '';
    let digits = rawPhone.replace(/\D/g, '');

    // Strip leading 88 or +88
    if (digits.startsWith('880')) {
        digits = digits.slice(2);
    } else if (digits.startsWith('88') && digits.length === 13) {
        digits = digits.slice(2);
    }

    // Must be 11 digits starting with 01
    if (digits.length === 11 && digits.startsWith('01')) {
        return digits;
    }

    // 10 digits missing leading 0
    if (digits.length === 10 && digits.startsWith('1')) {
        return '0' + digits;
    }

    return digits;
}

export function isValidBdPhone(phone: string): boolean {
    const norm = normalizeBdPhone(phone);
    // Must be 11 digits and start with 01[3-9]
    return /^01[3-9]\d{8}$/.test(norm);
}
