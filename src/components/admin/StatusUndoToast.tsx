'use client';

import React, { useEffect, useState } from 'react';
import { Loader2, RotateCcw, X } from 'lucide-react';
import { STATUS_UNDO_WINDOW_MS, type StatusUndoDescriptor } from '@/lib/constants/statusUndo';

interface StatusUndoToastProps {
    items: StatusUndoDescriptor[];
    undoing?: boolean;
    onUndo: () => Promise<void> | void;
    onDismiss: () => void;
}

function formatStatusLabel(status: string): string {
    return (status || '').replace(/_/g, ' ');
}

export function StatusUndoToast({
    items,
    undoing = false,
    onUndo,
    onDismiss,
}: StatusUndoToastProps) {
    const [nowMs, setNowMs] = useState<number>(() => Date.now());

    const minExpiresAtMs = items.reduce<number>((earliest, item) => {
        const exp = new Date(item.expiresAt).getTime();
        if (!Number.isFinite(exp)) return earliest;
        return Math.min(earliest, exp);
    }, Infinity);

    useEffect(() => {
        if (items.length === 0) return;
        setNowMs(Date.now());
        const timer = setInterval(() => {
            setNowMs(Date.now());
        }, 100);
        return () => clearInterval(timer);
    }, [items]);

    const remainingMs = Number.isFinite(minExpiresAtMs)
        ? Math.max(0, minExpiresAtMs - nowMs)
        : 0;

    useEffect(() => {
        if (items.length > 0 && !undoing && remainingMs <= 0) {
            onDismiss();
        }
    }, [items.length, undoing, remainingMs, onDismiss]);

    if (items.length === 0) return null;

    const secondsLeft = Math.max(0, Math.ceil(remainingMs / 1000));
    const progressPct = Math.min(100, Math.max(0, (remainingMs / STATUS_UNDO_WINDOW_MS) * 100));
    const single = items.length === 1 ? items[0] : null;
    const isDisabled = undoing || remainingMs <= 0;

    return (
        <div
            role="status"
            aria-live="polite"
            style={{
                position: 'fixed',
                bottom: 24,
                right: 24,
                zIndex: 10000,
                minWidth: 320,
                maxWidth: 440,
                background: 'var(--color-bg-card)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)',
                boxShadow: '0 14px 36px rgba(0,0,0,0.28)',
                overflow: 'hidden',
                backdropFilter: 'blur(10px)',
            }}
        >
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '12px 14px',
                }}
            >
                <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                        style={{
                            fontSize: 13,
                            fontWeight: 700,
                            color: 'var(--color-text-primary)',
                            lineHeight: 1.3,
                        }}
                    >
                        {single ? (
                            <>
                                Order #{single.orderNumber}:{' '}
                                <span style={{ textTransform: 'capitalize' }}>
                                    {formatStatusLabel(single.previousStatus)}
                                </span>{' '}
                                &rarr;{' '}
                                <span style={{ textTransform: 'capitalize' }}>
                                    {formatStatusLabel(single.newStatus)}
                                </span>
                            </>
                        ) : (
                            <>
                                {items.length} orders updated &rarr;{' '}
                                <span style={{ textTransform: 'capitalize' }}>
                                    {formatStatusLabel(items[0]?.newStatus || '')}
                                </span>
                            </>
                        )}
                    </div>
                    <div
                        style={{
                            fontSize: 11,
                            color: 'var(--color-text-secondary)',
                            marginTop: 2,
                        }}
                    >
                        {undoing
                            ? 'Reverting status change...'
                            : `Undo available for ${secondsLeft}s`}
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <button
                        type="button"
                        onClick={() => void onUndo()}
                        disabled={isDisabled}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '7px 12px',
                            borderRadius: 'var(--radius-sm)',
                            border: 'none',
                            background: isDisabled ? 'var(--color-bg-tertiary)' : 'var(--gradient-accent)',
                            color: isDisabled ? 'var(--color-text-muted)' : '#0a0a0b',
                            fontSize: 12,
                            fontWeight: 700,
                            cursor: isDisabled ? 'not-allowed' : 'pointer',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        {undoing ? (
                            <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} />
                        ) : (
                            <RotateCcw size={13} />
                        )}
                        Undo ({secondsLeft}s)
                    </button>
                    <button
                        type="button"
                        onClick={onDismiss}
                        aria-label="Dismiss undo prompt"
                        disabled={undoing}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            width: 28,
                            height: 28,
                            borderRadius: 'var(--radius-sm)',
                            border: '1px solid var(--color-border)',
                            background: 'transparent',
                            color: 'var(--color-text-secondary)',
                            cursor: undoing ? 'not-allowed' : 'pointer',
                        }}
                    >
                        <X size={14} />
                    </button>
                </div>
            </div>

            <div
                style={{
                    height: 3,
                    width: '100%',
                    background: 'var(--color-bg-tertiary)',
                }}
            >
                <div
                    style={{
                        height: '100%',
                        width: `${progressPct}%`,
                        background: 'var(--color-accent)',
                        transition: 'width 100ms linear',
                    }}
                />
            </div>
        </div>
    );
}
