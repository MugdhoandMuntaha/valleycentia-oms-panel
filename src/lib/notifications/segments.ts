/**
 * Pure SMS Segment Calculator
 * Follows 3GPP TS 23.038 GSM-7 and UCS-2 / UTF-16 (Unicode) specifications.
 * GSM-7: 160 chars single, 153 chars/segment for multi-part
 * Unicode: 70 chars single, 67 chars/segment for multi-part
 */

// GSM 7-bit default alphabet characters
const GSM7_BASIC = new Set(
    '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞ\x1BÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ`abcdefghijklmnopqrstuvwxyzäöñüà'
);

// GSM 7-bit extended alphabet (each counts as 2 chars in GSM-7 encoding)
const GSM7_EXTENDED = new Set('|^{}\\[~]|€');

export interface SmsSegmentCalculation {
    encoding: 'gsm7' | 'unicode';
    charCount: number;
    segmentCount: number;
    charsPerSegment: number;
    charsRemainingInSegment: number;
    maxSingleCharLimit: number;
}

/**
 * Calculates SMS segment count, encoding type, and character usage.
 */
export function calculateSmsSegments(text: string): SmsSegmentCalculation {
    if (!text || text.length === 0) {
        return {
            encoding: 'gsm7',
            charCount: 0,
            segmentCount: 0,
            charsPerSegment: 160,
            charsRemainingInSegment: 160,
            maxSingleCharLimit: 160,
        };
    }

    let isGsm7 = true;
    let gsm7Length = 0;

    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (GSM7_BASIC.has(char)) {
            gsm7Length += 1;
        } else if (GSM7_EXTENDED.has(char)) {
            gsm7Length += 2; // Extended chars require escape sequence, counting as 2
        } else {
            isGsm7 = false;
            break;
        }
    }

    if (isGsm7) {
        const charCount = gsm7Length;
        const maxSingle = 160;
        const multiSegmentLimit = 153;

        if (charCount <= maxSingle) {
            return {
                encoding: 'gsm7',
                charCount,
                segmentCount: 1,
                charsPerSegment: maxSingle,
                charsRemainingInSegment: maxSingle - charCount,
                maxSingleCharLimit: maxSingle,
            };
        }

        const segmentCount = Math.ceil(charCount / multiSegmentLimit);
        const charsRemaining = (segmentCount * multiSegmentLimit) - charCount;

        return {
            encoding: 'gsm7',
            charCount,
            segmentCount,
            charsPerSegment: multiSegmentLimit,
            charsRemainingInSegment: charsRemaining,
            maxSingleCharLimit: maxSingle,
        };
    }

    // Unicode (UCS-2 / UTF-16) - used for Bangla, Emoji, or other non-GSM characters
    // Length in code units
    const charCount = Array.from(text).length;
    const maxSingle = 70;
    const multiSegmentLimit = 67;

    if (charCount <= maxSingle) {
        return {
            encoding: 'unicode',
            charCount,
            segmentCount: 1,
            charsPerSegment: maxSingle,
            charsRemainingInSegment: maxSingle - charCount,
            maxSingleCharLimit: maxSingle,
        };
    }

    const segmentCount = Math.ceil(charCount / multiSegmentLimit);
    const charsRemaining = (segmentCount * multiSegmentLimit) - charCount;

    return {
        encoding: 'unicode',
        charCount,
        segmentCount,
        charsPerSegment: multiSegmentLimit,
        charsRemainingInSegment: charsRemaining,
        maxSingleCharLimit: maxSingle,
    };
}
