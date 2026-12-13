'use client';

import { useEffect, useRef, useState, useCallback } from 'react';

export interface OrderEventItem {
    id: string;
    type: 'new_order' | 'status_changed';
    orderNumber: string;
    customerName?: string;
    total?: number;
    status?: string;
    timestamp: string;
    read: boolean;
}

let sharedAudioCtx: AudioContext | null = null;

function getSharedAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
        sharedAudioCtx = new AudioCtx();
    }
    return sharedAudioCtx;
}

// Gentle 2-tone web audio chime synthesis (no audio files needed)
function playGentleChime() {
    try {
        const ctx = getSharedAudioContext();
        if (!ctx) return;

        if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
        }

        const now = ctx.currentTime;

        // First pleasant harmonic tone (587.33 Hz - D5)
        const osc1 = ctx.createOscillator();
        const gain1 = ctx.createGain();
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(587.33, now);
        gain1.gain.setValueAtTime(0.12, now);
        gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

        osc1.connect(gain1);
        gain1.connect(ctx.destination);
        osc1.start(now);
        osc1.stop(now + 0.35);

        // Second ascending harmonic tone (880 Hz - A5)
        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(880, now + 0.12);
        gain2.gain.setValueAtTime(0.15, now + 0.12);
        gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

        osc2.connect(gain2);
        gain2.connect(ctx.destination);
        osc2.start(now + 0.12);
        osc2.stop(now + 0.55);
    } catch {
        // Silently catch audio context errors (e.g. strict autoplay policy)
    }
}

export function useOrderEvents() {
    const [events, setEvents] = useState<OrderEventItem[]>([]);
    const [unreadCount, setUnreadCount] = useState<number>(0);
    const [newOrdersCount, setNewOrdersCount] = useState<number>(0);
    const [muted, setMuted] = useState<boolean>(() => {
        if (typeof window !== 'undefined') {
            return localStorage.getItem('oms_audio_muted') === 'true';
        }
        return false;
    });

    const cursorRef = useRef<string>(new Date().toISOString());
    const isHiddenRef = useRef<boolean>(false);
    const eventSourceRef = useRef<EventSource | null>(null);
    const pollIntervalRef = useRef<NodeJS.Timeout | null>(null);
    const mutedRef = useRef<boolean>(muted);
    const seenIdsRef = useRef<Set<string>>(new Set());
    const seqRef = useRef<number>(0);

    useEffect(() => {
        mutedRef.current = muted;
    }, [muted]);

    const toggleMute = useCallback(() => {
        setMuted(prev => {
            const next = !prev;
            if (typeof window !== 'undefined') {
                localStorage.setItem('oms_audio_muted', String(next));
            }
            return next;
        });
    }, []);

    const markAllRead = useCallback(() => {
        setEvents(prev => prev.map(e => ({ ...e, read: true })));
        setUnreadCount(0);
    }, []);

    const clearEvents = useCallback(() => {
        setEvents([]);
        setUnreadCount(0);
        seenIdsRef.current.clear();
    }, []);

    const resetNewOrdersCount = useCallback(() => {
        setNewOrdersCount(0);
    }, []);

    const handleIncomingEvent = useCallback(
        (data: { type: 'new_order' | 'status_changed'; orderNumber: string; customerName?: string; total?: number; status?: string; createdAt?: string }) => {
            const ts = data.createdAt || new Date().toISOString();
            const fingerprint = `${data.type}_${data.orderNumber}_${data.status || ''}_${ts}`;
            if (seenIdsRef.current.has(fingerprint)) return;
            seenIdsRef.current.add(fingerprint);
            if (seenIdsRef.current.size > 200) {
                const firstKey = seenIdsRef.current.values().next().value;
                if (firstKey) seenIdsRef.current.delete(firstKey);
            }

            if (data.createdAt && data.createdAt > cursorRef.current) {
                cursorRef.current = data.createdAt;
            }

            seqRef.current += 1;
            const item: OrderEventItem = {
                id: `${data.orderNumber}_${data.type}_${Date.now()}_${seqRef.current}`,
                type: data.type,
                orderNumber: data.orderNumber,
                customerName: data.customerName,
                total: data.total,
                status: data.status,
                timestamp: ts,
                read: false,
            };

            setEvents(prev => [item, ...prev].slice(0, 50));
            setUnreadCount(prev => prev + 1);

            if (data.type === 'new_order') {
                setNewOrdersCount(prev => prev + 1);
                if (!mutedRef.current) {
                    playGentleChime();
                }
            }
        },
        []
    );

    // Polling fallback / Catch-up fetch
    const pollCatchup = useCallback(async () => {
        try {
            const res = await fetch(`/api/admin/orders/poll?since=${encodeURIComponent(cursorRef.current)}`);
            if (!res.ok) return;
            const data = await res.json();
            if (data.cursor) {
                cursorRef.current = data.cursor;
            }
            if (Array.isArray(data.events)) {
                for (const ev of data.events) {
                    handleIncomingEvent(ev);
                }
            }
        } catch {
            // Catch network errors silently during polling
        }
    }, [handleIncomingEvent]);

    useEffect(() => {
        // Tab Visibility Change Handler: Pause stream when tab hidden; catch up when restored
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'hidden') {
                isHiddenRef.current = true;
                if (eventSourceRef.current) {
                    eventSourceRef.current.close();
                    eventSourceRef.current = null;
                }
                if (pollIntervalRef.current) {
                    clearInterval(pollIntervalRef.current);
                    pollIntervalRef.current = null;
                }
            } else {
                isHiddenRef.current = false;
                pollCatchup();
                setupConnection();
            }
        };

        const setupConnection = () => {
            if (typeof window === 'undefined') return;

            // Connect SSE
            try {
                const es = new EventSource('/api/admin/orders/stream');
                eventSourceRef.current = es;

                es.onmessage = (event) => {
                    try {
                        const parsed = JSON.parse(event.data);
                        if (parsed.type) {
                            cursorRef.current = parsed.createdAt || new Date().toISOString();
                            handleIncomingEvent(parsed);
                        }
                    } catch {
                        // Ignore parse error
                    }
                };

                es.onerror = () => {
                    // Fallback to polling if SSE encounters persistent error
                    es.close();
                    eventSourceRef.current = null;
                    if (!pollIntervalRef.current && !isHiddenRef.current) {
                        pollIntervalRef.current = setInterval(pollCatchup, 10000);
                    }
                };
            } catch {
                // SSE not supported, start polling
                if (!pollIntervalRef.current) {
                    pollIntervalRef.current = setInterval(pollCatchup, 10000);
                }
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        setupConnection();

        return () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            if (eventSourceRef.current) {
                eventSourceRef.current.close();
                eventSourceRef.current = null;
            }
            if (pollIntervalRef.current) {
                clearInterval(pollIntervalRef.current);
                pollIntervalRef.current = null;
            }
        };
    }, [handleIncomingEvent, pollCatchup]);

    // Update document title with unread count
    useEffect(() => {
        if (typeof document !== 'undefined') {
            const baseTitle = 'Order Management | ValleyCentia OMS';
            if (unreadCount > 0) {
                document.title = `(${unreadCount}) ${baseTitle}`;
            } else {
                document.title = baseTitle;
            }
        }
    }, [unreadCount]);

    return {
        events,
        unreadCount,
        markAllRead,
        clearEvents,
        newOrdersCount,
        resetNewOrdersCount,
        muted,
        toggleMute,
    };
}
