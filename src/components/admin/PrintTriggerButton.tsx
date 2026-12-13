'use client';

import React from 'react';
import { Printer } from 'lucide-react';

export default function PrintTriggerButton({ label = 'Print Manifest (A4)' }: { label?: string }) {
    return (
        <button
            type="button"
            onClick={() => window.print()}
            style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '8px 18px',
                background: '#0a0a0b',
                color: '#fff',
                border: 'none',
                borderRadius: 6,
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer'
            }}
        >
            <Printer size={15} /> {label}
        </button>
    );
}
