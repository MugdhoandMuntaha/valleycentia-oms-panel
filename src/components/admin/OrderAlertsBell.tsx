'use client';

import React, { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { Bell, Volume2, VolumeX, ShoppingBag, RefreshCw, CheckCheck, Trash2 } from 'lucide-react';
import { useSharedOrderEvents } from '@/lib/OrderEventsContext';
import {
    ORDER_ALERT_LOOP_COUNT,
    playOrderAlertTone,
    stopOrderAlertTone,
} from '@/lib/orderAlertAudio';

export default function OrderAlertsBell() {
    const {
        events,
        unreadCount,
        markAllRead,
        clearEvents,
        muted,
        toggleMute,
    } = useSharedOrderEvents();

    const [open, setOpen] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);

    // Close on outside click or Escape
    useEffect(() => {
        function handleClickOutside(e: MouseEvent) {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
                setOpen(false);
            }
        }
        function handleKeyDown(e: KeyboardEvent) {
            if (e.key === 'Escape') {
                setOpen(false);
            }
        }

        if (open) {
            document.addEventListener('mousedown', handleClickOutside);
            document.addEventListener('keydown', handleKeyDown);
        }
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [open]);

    return (
        <div style={{ position: 'relative' }} ref={dropdownRef}>
            {/* Bell Trigger Button */}
            <button
                type="button"
                onClick={() => {
                    stopOrderAlertTone();
                    setOpen(prev => !prev);
                }}
                aria-label={`Order alerts (${unreadCount} unread)`}
                aria-expanded={open}
                style={{
                    position: 'relative',
                    background: open ? 'var(--color-bg-tertiary, #1f1f23)' : 'transparent',
                    border: '1px solid var(--color-border, #27272a)',
                    borderRadius: 'var(--radius-md, 8px)',
                    color: unreadCount > 0 ? 'var(--color-badge-gold-text)' : 'var(--color-text-secondary, #a1a1aa)',
                    width: 36,
                    height: 36,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                }}
            >
                <Bell size={18} />
                {unreadCount > 0 && (
                    <span
                        style={{
                            position: 'absolute',
                            top: -4,
                            right: -4,
                            background: '#ef4444',
                            color: '#ffffff',
                            fontSize: 10,
                            fontWeight: 800,
                            borderRadius: 10,
                            minWidth: 18,
                            height: 18,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '0 4px',
                            boxShadow: '0 0 8px rgba(239, 68, 68, 0.6)',
                        }}
                    >
                        {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                )}
            </button>

            {/* Dropdown Menu */}
            {open && (
                <div
                    role="dialog"
                    aria-label="Recent order notifications"
                    style={{
                        position: 'absolute',
                        right: 0,
                        top: 44,
                        width: 340,
                        maxWidth: '90vw',
                        background: 'var(--color-bg-secondary, #121214)',
                        border: '1px solid var(--color-border, #27272a)',
                        borderRadius: 'var(--radius-lg, 12px)',
                        boxShadow: '0 12px 30px rgba(0, 0, 0, 0.5)',
                        zIndex: 100,
                        overflow: 'hidden',
                        display: 'flex',
                        flexDirection: 'column',
                    }}
                >
                    {/* Header */}
                    <div
                        style={{
                            padding: '12px 14px',
                            borderBottom: '1px solid var(--color-border, #27272a)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            background: 'var(--color-bg-tertiary, #18181b)',
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary, #ffffff)' }}>
                                Order Alerts
                            </span>
                            {unreadCount > 0 && (
                                <span
                                    style={{
                                        fontSize: 11,
                                        background: 'rgba(245, 197, 24, 0.15)',
                                        color: '#f5c518',
                                        padding: '1px 6px',
                                        borderRadius: 10,
                                        fontWeight: 600,
                                    }}
                                >
                                    {unreadCount} new
                                </span>
                            )}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <button
                                type="button"
                                onClick={() => {
                                    if (muted) toggleMute();
                                    playOrderAlertTone(ORDER_ALERT_LOOP_COUNT);
                                }}
                                title="Preview 3x order alert tone"
                                style={{
                                    background: 'var(--color-bg-secondary)',
                                    border: '1px solid var(--color-border)',
                                    borderRadius: 6,
                                    color: 'var(--color-text-secondary)',
                                    fontSize: 10.5,
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    padding: '2px 7px',
                                }}
                            >
                                Test 3x
                            </button>

                            {/* Sound Mute Toggle */}
                            <button
                                type="button"
                                onClick={toggleMute}
                                title={muted ? 'Unmute order alerts' : 'Mute order alerts'}
                                style={{
                                    background: 'none',
                                    border: 'none',
                                    color: muted ? '#ef4444' : 'var(--color-text-muted, #71717a)',
                                    cursor: 'pointer',
                                    padding: 4,
                                    display: 'flex',
                                    alignItems: 'center',
                                }}
                            >
                                {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                            </button>

                            {/* Mark All Read */}
                            {unreadCount > 0 && (
                                <button
                                    type="button"
                                    onClick={markAllRead}
                                    title="Mark all as read"
                                    style={{
                                        background: 'none',
                                        border: 'none',
                                        color: 'var(--color-text-muted, #71717a)',
                                        cursor: 'pointer',
                                        padding: 4,
                                        display: 'flex',
                                        alignItems: 'center',
                                    }}
                                >
                                    <CheckCheck size={15} />
                                </button>
                            )}

                            {/* Clear All */}
                            {events.length > 0 && (
                                <button
                                    type="button"
                                    onClick={clearEvents}
                                    title="Clear alert list"
                                    style={{
                                        background: 'none',
                                        border: 'none',
                                        color: 'var(--color-text-muted, #71717a)',
                                        cursor: 'pointer',
                                        padding: 4,
                                        display: 'flex',
                                        alignItems: 'center',
                                    }}
                                >
                                    <Trash2 size={14} />
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Event List */}
                    <div style={{ maxHeight: 320, overflowY: 'auto' }}>
                        {events.length === 0 ? (
                            <div style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--color-text-muted, #71717a)', fontSize: 13 }}>
                                No recent order alerts
                            </div>
                        ) : (
                            events.map(ev => {
                                const isNew = ev.type === 'new_order';
                                return (
                                    <Link
                                        key={ev.id}
                                        href={`/admin/orders?search=${encodeURIComponent(ev.orderNumber)}`}
                                        onClick={() => setOpen(false)}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'flex-start',
                                            gap: 10,
                                            padding: '10px 14px',
                                            borderBottom: '1px solid var(--color-subtle-border)',
                                            textDecoration: 'none',
                                            background: ev.read ? 'transparent' : 'var(--color-badge-gold-bg)',
                                            transition: 'background 0.15s ease',
                                        }}
                                    >
                                        <div
                                            style={{
                                                width: 28,
                                                height: 28,
                                                borderRadius: '50%',
                                                background: isNew ? 'rgba(34, 197, 94, 0.15)' : 'rgba(6, 182, 212, 0.15)',
                                                color: isNew ? '#22c55e' : '#06b6d4',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                flexShrink: 0,
                                                marginTop: 2,
                                            }}
                                        >
                                            {isNew ? <ShoppingBag size={14} /> : <RefreshCw size={14} />}
                                        </div>

                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                                                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-primary, #ffffff)' }}>
                                                    #{ev.orderNumber}
                                                </span>
                                                <span style={{ fontSize: 10, color: 'var(--color-text-muted, #71717a)' }}>
                                                    {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                </span>
                                            </div>

                                            <div style={{ fontSize: 11, color: 'var(--color-text-secondary, #d4d4d8)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {isNew ? (
                                                    <>
                                                        New order from <strong style={{ color: 'var(--color-text-primary)' }}>{ev.customerName}</strong> ({ev.total ? `৳${ev.total.toLocaleString()}` : ''})
                                                    </>
                                                ) : (
                                                    <>
                                                        Status changed to <strong style={{ color: '#06b6d4' }}>{ev.status}</strong>
                                                    </>
                                                )}
                                            </div>
                                        </div>
                                    </Link>
                                );
                            })
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
