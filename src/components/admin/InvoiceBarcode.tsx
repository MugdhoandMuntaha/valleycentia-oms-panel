'use client';

import React, { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';

export interface InvoiceBarcodeProps {
    value: string;
    label?: string;
    height?: number;
    width?: number;
}

export default function InvoiceBarcode({
    value,
    label,
    height = 38,
    width = 1.5,
}: InvoiceBarcodeProps) {
    const svgRef = useRef<SVGSVGElement | null>(null);
    const cleanValue = typeof value === 'string' ? value.trim().replace(/^#/, '') : '';

    useEffect(() => {
        if (!cleanValue || !svgRef.current) return;
        try {
            JsBarcode(svgRef.current, cleanValue, {
                format: 'CODE128',
                lineColor: '#111827',
                background: '#ffffff',
                width,
                height,
                displayValue: true,
                font: 'monospace',
                fontOptions: 'bold',
                fontSize: 11,
                textMargin: 3,
                margin: 6,
            });
        } catch (err) {
            console.warn('[InvoiceBarcode] Failed to render Code 128 barcode:', err);
        }
    }, [cleanValue, height, width]);

    if (!cleanValue) return null;

    return (
        <div
            style={{
                display: 'inline-flex',
                flexDirection: 'column',
                alignItems: 'center',
                background: '#ffffff',
                border: '1px solid #e5e7eb',
                borderRadius: '8px',
                padding: '6px 10px',
            }}
        >
            {label && (
                <span
                    style={{
                        fontSize: '9px',
                        fontWeight: 700,
                        textTransform: 'uppercase',
                        letterSpacing: '0.6px',
                        color: '#6b7280',
                        marginBottom: '2px',
                    }}
                >
                    {label}
                </span>
            )}
            <svg
                ref={svgRef}
                aria-label={label ? `${label}: ${cleanValue}` : `Barcode ${cleanValue}`}
                style={{ display: 'block', maxWidth: '100%', height: 'auto' }}
            />
        </div>
    );
}
