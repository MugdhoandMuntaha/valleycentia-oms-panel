'use client';

import React, { useState, useEffect, useRef } from 'react';

export interface NumericInputProps {
    value: number;
    onValueChange: (next: number) => void;
    max?: number;
    min?: number;
    allowNegative?: boolean;
    integer?: boolean;
    placeholder?: string;
    title?: string;
    disabled?: boolean;
    ariaLabel?: string;
    style?: React.CSSProperties;
}

/**
 * Blank-friendly numeric input that clears sticky leading zeros on focus/edit
 * and clamps committed values cleanly on blur.
 */
export function NumericInput({
    value,
    onValueChange,
    max,
    min,
    allowNegative = false,
    integer = false,
    placeholder = '0',
    title,
    disabled = false,
    ariaLabel,
    style,
}: NumericInputProps) {
    const [text, setText] = useState<string>(() => (value === 0 ? '' : String(value)));
    const isFocusedRef = useRef(false);

    useEffect(() => {
        if (!isFocusedRef.current) {
            setText(value === 0 ? '' : String(value));
        }
    }, [value]);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const raw = e.target.value;
        const pattern = allowNegative
            ? (integer ? /^-?\d*$/ : /^-?\d*\.?\d*$/)
            : (integer ? /^\d*$/ : /^\d*\.?\d*$/);
        if (!pattern.test(raw)) return;

        if (raw === '') {
            setText('');
            onValueChange(0);
            return;
        }

        if (allowNegative && (raw === '-' || raw === '-.')) {
            setText(raw);
            return;
        }

        const numeric = integer ? parseInt(raw, 10) : parseFloat(raw);
        if (max !== undefined && Number.isFinite(numeric) && numeric > max) {
            setText(String(max));
            onValueChange(max);
            return;
        }
        if (min !== undefined && Number.isFinite(numeric) && numeric < min) {
            setText(String(min));
            onValueChange(min);
            return;
        }

        setText(raw);
        if (Number.isFinite(numeric)) {
            onValueChange(numeric);
        }
    };

    const handleFocus = () => {
        isFocusedRef.current = true;
    };

    const handleBlur = () => {
        isFocusedRef.current = false;
        if (text === '' || text === '.' || text === '-' || text === '-.') {
            setText('');
            onValueChange(0);
            return;
        }
        let numeric = integer ? parseInt(text, 10) : parseFloat(text);
        if (!Number.isFinite(numeric)) {
            numeric = 0;
        } else if (!allowNegative && numeric < 0) {
            numeric = 0;
        }
        if (min !== undefined && numeric < min) numeric = min;
        if (max !== undefined && numeric > max) numeric = max;
        setText(numeric === 0 ? '' : String(numeric));
        onValueChange(numeric);
    };

    return (
        <input
            type="text"
            inputMode={integer ? 'numeric' : 'decimal'}
            value={text}
            onChange={handleChange}
            onFocus={handleFocus}
            onBlur={handleBlur}
            placeholder={placeholder}
            title={title}
            disabled={disabled}
            aria-label={ariaLabel || title}
            style={style}
        />
    );
}
