'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import {
    QrCode, ScanLine, Truck, RotateCcw, AlertTriangle, CheckCircle2,
    X, Printer, Loader2, ArrowLeft, RefreshCw, Volume2, VolumeX, ShieldAlert, Search
} from 'lucide-react';
import {
    scanParcelLookup, handoverParcelScan, linkAndHandoverParcelScan, returnIntakeScan,
    flagMissingReturns, getProcessingOrdersForScan, AdminOrderListItem, ExpectedReturnItem
} from '@/lib/db/omsQueries';
import {
    ProcessingScanOrderItem,
    computeProcessingScanProgress,
    markProcessingOrderScanned,
    mergeRefreshedProcessingOrders,
    filterProcessingQueue,
    LiveScannedHandoverOrder,
    reconcileLiveProcessingQueue,
    reconcileLiveHandoverBatch,
} from '@/lib/couriers/scanQueue';

interface ParcelScanClientProps {
    initialExpectedReturns: ExpectedReturnItem[];
    initialProcessingOrders?: ProcessingScanOrderItem[];
}

type ScannedBatchOrder = {
    id: string;
    order_number: string;
    status: string;
    total: number;
    shipping_name?: string | null;
    shipping_phone?: string | null;
    shipping_city?: string | null;
    shipping_address_line_1?: string | null;
    tracking_number?: string | null;
    courier?: {
        provider?: string | null;
        consignmentId?: string | null;
    } | null;
};

interface ScannedHandoverItem {
    order: ScannedBatchOrder;
    scannedAt: string;
    courier: string;
    alreadyShipped?: boolean;
    source?: 'mobile' | 'web';
}

export default function ParcelScanClient({
    initialExpectedReturns,
    initialProcessingOrders = [],
}: ParcelScanClientProps) {
    const [mode, setMode] = useState<'handover' | 'return'>('handover');
    const [courierProvider, setCourierProvider] = useState<string>('pathao');

    // Scan input state
    const [scanInput, setScanInput] = useState('');
    const [loading, setLoading] = useState(false);
    const [soundEnabled, setSoundEnabled] = useState(true);
    const [lastScanMessage, setLastScanMessage] = useState<{ type: 'success' | 'warning' | 'error'; text: string } | null>(null);
    const [unmatchedConsignmentCode, setUnmatchedConsignmentCode] = useState<string | null>(null);
    const [linkOrderNumberInput, setLinkOrderNumberInput] = useState('');

    // Processing queue & Handover batch
    const [processingOrders, setProcessingOrders] = useState<ProcessingScanOrderItem[]>(initialProcessingOrders);
    const [queueFilter, setQueueFilter] = useState<'all' | 'left' | 'scanned'>('left');
    const [queueSearch, setQueueSearch] = useState('');
    const [refreshingQueue, setRefreshingQueue] = useState(false);
    const [handoverBatch, setHandoverBatch] = useState<ScannedHandoverItem[]>([]);
    const [liveSyncActive, setLiveSyncActive] = useState(true);
    const [lastLiveSyncAt, setLastLiveSyncAt] = useState<string | null>(null);

    const handoverBatchRef = useRef<ScannedHandoverItem[]>([]);
    const dismissedBatchIdsRef = useRef<Set<string>>(new Set());
    const liveSyncInFlightRef = useRef(false);
    const hasHydratedLiveRef = useRef(false);

    // Returns intake state
    const [expectedReturns, setExpectedReturns] = useState<ExpectedReturnItem[]>(initialExpectedReturns);
    const [returnIntakeHistory, setReturnIntakeHistory] = useState<{ order: AdminOrderListItem; scannedAt: string; condition: string }[]>([]);
    const [returnCondition, setReturnCondition] = useState<string>('Intact / Good condition');
    const [missingActionLoading, setMissingActionLoading] = useState(false);

    const inputRef = useRef<HTMLInputElement>(null);
    const audioCtxRef = useRef<AudioContext | null>(null);

    // Audio chime synthesis via WebAudio
    const playChime = useCallback((type: 'success' | 'error' | 'warning') => {
        if (!soundEnabled || typeof window === 'undefined') return;
        try {
            const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            if (!AudioCtx) return;
            if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
                audioCtxRef.current = new AudioCtx();
            }
            const ctx = audioCtxRef.current;
            if (ctx.state === 'suspended') {
                ctx.resume().catch(() => {});
            }
            if (type === 'success') {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.setValueAtTime(659.25, ctx.currentTime); // E5
                osc.frequency.setValueAtTime(880, ctx.currentTime + 0.08); // A5
                gain.gain.setValueAtTime(0.12, ctx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start();
                osc.stop(ctx.currentTime + 0.25);
            } else if (type === 'warning') {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(440, ctx.currentTime);
                gain.gain.setValueAtTime(0.15, ctx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start();
                osc.stop(ctx.currentTime + 0.2);
            } else {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sawtooth';
                osc.frequency.setValueAtTime(220, ctx.currentTime); // Low A3
                osc.frequency.setValueAtTime(180, ctx.currentTime + 0.1);
                gain.gain.setValueAtTime(0.18, ctx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start();
                osc.stop(ctx.currentTime + 0.3);
            }
        } catch {
            // Audio context blocked or unsupported
        }
    }, [soundEnabled]);

    useEffect(() => {
        handoverBatchRef.current = handoverBatch;
    }, [handoverBatch]);

    const syncLiveScannerState = useCallback(async () => {
        if (liveSyncInFlightRef.current) return;
        liveSyncInFlightRef.current = true;
        try {
            const res = await fetch('/api/admin/orders/scan/live', {
                cache: 'no-store',
            });
            if (!res.ok) {
                setLiveSyncActive(false);
                return;
            }
            const data = await res.json();
            if (!data?.success) return;

            const freshProcessing: ProcessingScanOrderItem[] = Array.isArray(data.processingOrders)
                ? data.processingOrders
                : [];
            const liveScanned: LiveScannedHandoverOrder[] = Array.isArray(data.scannedOrders)
                ? data.scannedOrders
                : [];

            setProcessingOrders(prev =>
                reconcileLiveProcessingQueue(
                    prev,
                    freshProcessing,
                    liveScanned,
                    (iso) => new Date(iso).toLocaleTimeString()
                )
            );

            const { batch: nextBatch, newlyAdded } = reconcileLiveHandoverBatch(
                handoverBatchRef.current,
                liveScanned,
                dismissedBatchIdsRef.current,
                (entry) => ({
                    order: entry.order,
                    scannedAt: new Date(entry.scannedAtIso).toLocaleTimeString(),
                    courier: entry.courier || 'pathao',
                    source: entry.source,
                })
            );

            if (newlyAdded.length > 0) {
                handoverBatchRef.current = nextBatch;
                setHandoverBatch(nextBatch);
                if (hasHydratedLiveRef.current) {
                    const first = newlyAdded[0];
                    playChime('success');
                    setLastScanMessage({
                        type: 'success',
                        text:
                            newlyAdded.length === 1
                                ? `✓ Live ${first.source === 'mobile' ? 'Mobile ' : ''}Scan: Order #${first.order.order_number} marked Shipped (${first.courier.toUpperCase()})`
                                : `✓ Live Sync: ${newlyAdded.length} new orders marked Shipped (latest #${first.order.order_number})`,
                    });
                }
            }

            hasHydratedLiveRef.current = true;
            setLiveSyncActive(true);
            setLastLiveSyncAt(new Date().toLocaleTimeString());
        } catch {
            setLiveSyncActive(false);
        } finally {
            liveSyncInFlightRef.current = false;
        }
    }, [playChime]);

    // Poll every 2 seconds while in Handover mode so Flutter mobile scans reflect in real time
    useEffect(() => {
        if (mode !== 'handover') return;

        void syncLiveScannerState();
        const interval = setInterval(() => {
            if (typeof document === 'undefined' || !document.hidden) {
                void syncLiveScannerState();
            }
        }, 2000);

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                void syncLiveScannerState();
            }
        };
        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            clearInterval(interval);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [mode, syncLiveScannerState]);

    // Keep input focused at all times for handheld barcode scanners
    useEffect(() => {
        inputRef.current?.focus();
    }, [mode]);

    const handleContainerClick = (e: React.MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (target && target.closest('input, select, textarea, button, a, option')) {
            return;
        }
        inputRef.current?.focus();
    };

    // Scan process handler
    const handleProcessScan = async (codeToProcess?: string) => {
        const raw = (codeToProcess || scanInput).trim();
        if (!raw || loading) return;

        setLoading(true);
        setLastScanMessage(null);
        setUnmatchedConsignmentCode(null);

        try {
            // 1. Lookup order by scanned barcode/QR
            const lookup = await scanParcelLookup(raw);
            if (!lookup.found || !lookup.order) {
                playChime('error');
                if (mode === 'handover') {
                    setUnmatchedConsignmentCode(lookup.extractedCode || raw);
                    setLinkOrderNumberInput('');
                }
                setLastScanMessage({
                    type: 'error',
                    text: lookup.error || `Barcode / QR "${raw}" not recognized.`
                });
                setScanInput('');
                setLoading(false);
                inputRef.current?.focus();
                return;
            }

            const foundOrder = lookup.order;

            if (mode === 'handover') {
                // Handover mode
                const handoverRes = await handoverParcelScan({
                    orderId: foundOrder.id,
                    courierProvider,
                });

                const effectiveCourier = (handoverRes.order || foundOrder).courier?.provider || courierProvider;

                if (!handoverRes.success) {
                    playChime('error');
                    setLastScanMessage({
                        type: 'error',
                        text: handoverRes.error || `Failed to handover order #${foundOrder.order_number}`
                    });
                } else if (handoverRes.alreadyShipped) {
                    const scannedAt = new Date().toLocaleTimeString();
                    const resolvedOrder = handoverRes.order || foundOrder;
                    dismissedBatchIdsRef.current.delete(resolvedOrder.id);
                    playChime('warning');
                    setLastScanMessage({
                        type: 'warning',
                        text: `⚠️ Order #${foundOrder.order_number} was ALREADY handed over/shipped earlier.`
                    });
                    setProcessingOrders(prev => markProcessingOrderScanned(prev, resolvedOrder, scannedAt));
                    // Still add to batch if not already present
                    if (!handoverBatch.some(item => item.order.id === foundOrder.id)) {
                        setHandoverBatch(prev => [{
                            order: resolvedOrder,
                            scannedAt,
                            courier: effectiveCourier,
                            alreadyShipped: true,
                            source: 'web',
                        }, ...prev]);
                    }
                } else {
                    const scannedAt = new Date().toLocaleTimeString();
                    const resolvedOrder = handoverRes.order || foundOrder;
                    dismissedBatchIdsRef.current.delete(resolvedOrder.id);
                    playChime('success');
                    setLastScanMessage({
                        type: 'success',
                        text: `✓ Handed over order #${foundOrder.order_number} to ${effectiveCourier.toUpperCase()}`
                    });
                    setProcessingOrders(prev => markProcessingOrderScanned(prev, resolvedOrder, scannedAt));
                    setHandoverBatch(prev => [{
                        order: resolvedOrder,
                        scannedAt,
                        courier: effectiveCourier,
                        source: 'web',
                    }, ...prev.filter(i => i.order.id !== foundOrder.id)]);
                }
            } else {
                // Return Intake mode
                const returnRes = await returnIntakeScan({
                    orderId: foundOrder.id,
                    conditionNote: returnCondition,
                });

                if (!returnRes.success) {
                    playChime('error');
                    setLastScanMessage({
                        type: 'error',
                        text: returnRes.error || `Failed to process return intake for #${foundOrder.order_number}`
                    });
                } else {
                    playChime('success');
                    setLastScanMessage({
                        type: 'success',
                        text: `✓ Return received for order #${foundOrder.order_number} (${returnCondition})`
                    });
                    setReturnIntakeHistory(prev => [{
                        order: returnRes.order || foundOrder,
                        scannedAt: new Date().toLocaleTimeString(),
                        condition: returnCondition
                    }, ...prev]);
                    // Remove from expected returns list
                    setExpectedReturns(prev => prev.filter(r => r.id !== foundOrder.id));
                }
            }
        } catch (err: unknown) {
            playChime('error');
            setLastScanMessage({
                type: 'error',
                text: err instanceof Error ? err.message : 'Scan processing error'
            });
        } finally {
            setScanInput('');
            setLoading(false);
            inputRef.current?.focus();
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleProcessScan();
        }
    };

    const handleFlagMissingReturn = async (orderId: string) => {
        if (!confirm('Are you sure you want to flag this parcel as Return Missing? It will be logged for courier claim.')) {
            return;
        }
        setMissingActionLoading(true);
        try {
            const res = await flagMissingReturns({ orderIds: [orderId], reason: 'Courier return transit exceeded SLA' });
            if (res.success && res.count > 0) {
                setExpectedReturns(prev => prev.filter(r => r.id !== orderId));
                setLastScanMessage({ type: 'warning', text: 'Flagged return as missing.' });
            } else {
                setLastScanMessage({ type: 'error', text: res.error || 'Failed to flag return as missing.' });
            }
        } catch (err) {
            setLastScanMessage({ type: 'error', text: err instanceof Error ? err.message : 'Failed to flag return as missing.' });
        } finally {
            setMissingActionLoading(false);
        }
    };

    const handleRefreshProcessingQueue = async () => {
        if (refreshingQueue) return;
        setRefreshingQueue(true);
        try {
            const fresh = await getProcessingOrdersForScan();
            setProcessingOrders(prev => mergeRefreshedProcessingOrders(prev, fresh));
        } catch (err: unknown) {
            setLastScanMessage({
                type: 'error',
                text: err instanceof Error ? err.message : 'Failed to refresh processing orders.',
            });
        } finally {
            setRefreshingQueue(false);
        }
    };

    // Calculate Processing Queue & Handover Batch Totals
    const progress = computeProcessingScanProgress(processingOrders);
    const filteredProcessingOrders = filterProcessingQueue(processingOrders, queueFilter, queueSearch);
    const totalHandoverCod = handoverBatch.reduce((sum, item) => sum + (item.order.total || 0), 0);
    const uniqueBatchIds = Array.from(new Set(handoverBatch.map(item => item.order.id)));

    return (
        <div style={{ padding: '24px 32px', maxWidth: 1400, margin: '0 auto' }} onClick={handleContainerClick}>
            {/* Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <Link
                        href="/admin/orders"
                        style={{
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            width: 32, height: 32, borderRadius: 8,
                            background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)',
                            color: 'var(--color-text-secondary)', textDecoration: 'none'
                        }}
                    >
                        <ArrowLeft size={16} />
                    </Link>
                    <div>
                        <h1 style={{ fontSize: 20, fontWeight: 800, color: 'var(--color-text-primary)', margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                            <ScanLine size={22} style={{ color: 'var(--color-accent)' }} />
                            Parcel QR & Barcode Scanner
                        </h1>
                        <p style={{ fontSize: 13, color: 'var(--color-text-muted)', margin: '2px 0 0' }}>
                            Fast handheld laser scanner and mobile camera intake for courier handover and returns
                        </p>
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '6px 12px',
                            borderRadius: 'var(--radius-md)',
                            background: liveSyncActive ? 'rgba(34, 197, 94, 0.12)' : 'var(--color-bg-secondary)',
                            border: `1px solid ${liveSyncActive ? 'rgba(34, 197, 94, 0.35)' : 'var(--color-border)'}`,
                            color: liveSyncActive ? '#22c55e' : 'var(--color-text-muted)',
                            fontSize: 12,
                            fontWeight: 700,
                        }}
                        title={lastLiveSyncAt ? `Last synced at ${lastLiveSyncAt}` : 'Syncing every 2s'}
                    >
                        <span
                            style={{
                                width: 8,
                                height: 8,
                                borderRadius: '50%',
                                background: liveSyncActive ? '#22c55e' : '#9ca3af',
                                display: 'inline-block',
                            }}
                        />
                        <span>Live Mobile Sync</span>
                    </div>
                    <button
                        onClick={() => setSoundEnabled(v => !v)}
                        style={{
                            display: 'inline-flex', alignItems: 'center', gap: 6,
                            padding: '6px 12px', borderRadius: 'var(--radius-md)',
                            background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)',
                            color: soundEnabled ? 'var(--color-accent)' : 'var(--color-text-muted)',
                            fontSize: 12, fontWeight: 600, cursor: 'pointer'
                        }}
                        title={soundEnabled ? 'Mute audio beeps' : 'Enable audio feedback'}
                    >
                        {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
                        <span>{soundEnabled ? 'Sound On' : 'Muted'}</span>
                    </button>
                </div>
            </div>

            {/* Mode Switcher Tabs */}
            <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
                <button
                    onClick={() => { setMode('handover'); setLastScanMessage(null); }}
                    style={{
                        display: 'inline-flex', alignItems: 'center', gap: 8,
                        padding: '10px 18px', borderRadius: 'var(--radius-md)',
                        fontSize: 13, fontWeight: mode === 'handover' ? 800 : 500,
                        background: mode === 'handover' ? 'var(--color-bg-elevated)' : 'var(--color-bg-secondary)',
                        border: mode === 'handover' ? '1px solid var(--color-accent)' : '1px solid var(--color-border)',
                        color: mode === 'handover' ? 'var(--color-accent)' : 'var(--color-text-secondary)',
                        cursor: 'pointer', transition: 'all 0.15s ease'
                    }}
                >
                    <Truck size={16} />
                    <span>Courier Handover (Outbound Dispatch)</span>
                    {progress.total > 0 && (
                        <span style={{
                            padding: '2px 8px', borderRadius: 'var(--radius-full)',
                            fontSize: 11, fontWeight: 800,
                            background: progress.left > 0 ? 'rgba(245, 158, 11, 0.2)' : 'rgba(34, 197, 94, 0.2)',
                            color: progress.left > 0 ? '#f59e0b' : '#22c55e'
                        }}>
                            {progress.left} left
                        </span>
                    )}
                    {handoverBatch.length > 0 && (
                        <span style={{
                            padding: '2px 8px', borderRadius: 'var(--radius-full)',
                            fontSize: 11, fontWeight: 800,
                            background: 'var(--color-accent)', color: '#0a0a0b'
                        }}>
                            {handoverBatch.length} scanned
                        </span>
                    )}
                </button>

                <button
                    onClick={() => { setMode('return'); setLastScanMessage(null); }}
                    style={{
                        display: 'inline-flex', alignItems: 'center', gap: 8,
                        padding: '10px 18px', borderRadius: 'var(--radius-md)',
                        fontSize: 13, fontWeight: mode === 'return' ? 800 : 500,
                        background: mode === 'return' ? 'var(--color-bg-elevated)' : 'var(--color-bg-secondary)',
                        border: mode === 'return' ? '1px solid #f97316' : '1px solid var(--color-border)',
                        color: mode === 'return' ? '#f97316' : 'var(--color-text-secondary)',
                        cursor: 'pointer', transition: 'all 0.15s ease'
                    }}
                >
                    <RotateCcw size={16} />
                    <span>Return Intake & Missing Returns</span>
                    {expectedReturns.length > 0 && (
                        <span style={{
                            padding: '2px 8px', borderRadius: 'var(--radius-full)',
                            fontSize: 11, fontWeight: 800,
                            background: 'rgba(249, 115, 22, 0.2)', color: '#f97316'
                        }}>
                            {expectedReturns.length} expected
                        </span>
                    )}
                </button>
            </div>

            {/* Scan Control Deck */}
            <div style={{
                padding: '20px', borderRadius: 'var(--radius-lg)',
                background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)',
                marginBottom: 24, boxShadow: '0 4px 20px rgba(0,0,0,0.15)'
            }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto', gap: 14, alignItems: 'center' }}>
                    {/* Courier Selector for Handover */}
                    {mode === 'handover' ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <label style={{ fontSize: 10, fontWeight: 700, color: 'var(--color-text-muted)' }}>COURIER PARTNER</label>
                            <select
                                value={courierProvider}
                                onChange={e => setCourierProvider(e.target.value)}
                                style={{
                                    padding: '10px 14px', borderRadius: 'var(--radius-md)',
                                    background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)',
                                    color: 'var(--color-text-primary)', fontSize: 13, fontWeight: 700, outline: 'none'
                                }}
                            >
                                <option value="steadfast">Steadfast Courier</option>
                                <option value="pathao">Pathao Courier</option>
                                <option value="redx">RedX Delivery</option>
                                <option value="carrybee">Carrybee</option>
                            </select>
                        </div>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <label style={{ fontSize: 10, fontWeight: 700, color: 'var(--color-text-muted)' }}>PACKAGE CONDITION</label>
                            <select
                                value={returnCondition}
                                onChange={e => setReturnCondition(e.target.value)}
                                style={{
                                    padding: '10px 14px', borderRadius: 'var(--radius-md)',
                                    background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)',
                                    color: 'var(--color-text-primary)', fontSize: 13, fontWeight: 700, outline: 'none'
                                }}
                            >
                                <option value="Intact / Good condition">Intact / Good Condition</option>
                                <option value="Opened / Tape Intact">Opened / Tape Intact</option>
                                <option value="Damaged / Box Crushed">Damaged / Box Crushed</option>
                                <option value="Missing Item Inside">Missing Item Inside</option>
                            </select>
                        </div>
                    )}

                    {/* Scan Input (Handheld scanner target) */}
                    <div style={{ position: 'relative' }}>
                        <ScanLine
                            size={18}
                            style={{
                                position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)',
                                color: mode === 'handover' ? 'var(--color-accent)' : '#f97316'
                            }}
                        />
                        <input
                            ref={inputRef}
                            type="text"
                            value={scanInput}
                            onChange={e => setScanInput(e.target.value)}
                            onKeyDown={handleKeyDown}
                            placeholder={mode === 'handover'
                                ? "Scan parcel barcode, QR, tracking #, or type order number and press Enter..."
                                : "Scan returned parcel barcode / tracking number..."
                            }
                            autoFocus
                            style={{
                                width: '100%', padding: '12px 16px 12px 44px',
                                borderRadius: 'var(--radius-md)',
                                background: 'var(--color-bg-tertiary)',
                                border: mode === 'handover' ? '2px solid rgba(201, 169, 110, 0.4)' : '2px solid rgba(249, 115, 22, 0.4)',
                                color: 'var(--color-text-primary)', fontSize: 14, fontWeight: 600,
                                outline: 'none',
                                boxShadow: mode === 'handover' ? '0 0 16px rgba(201, 169, 110, 0.1)' : '0 0 16px rgba(249, 115, 22, 0.1)'
                            }}
                        />
                        {loading && (
                            <Loader2
                                size={18}
                                style={{
                                    position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)',
                                    animation: 'spin 1s linear infinite', color: 'var(--color-accent)'
                                }}
                            />
                        )}
                    </div>

                    {/* Submit Button */}
                    <button
                        onClick={() => handleProcessScan()}
                        disabled={loading || !scanInput.trim()}
                        style={{
                            display: 'inline-flex', alignItems: 'center', gap: 6,
                            padding: '12px 20px', borderRadius: 'var(--radius-md)',
                            background: mode === 'handover' ? 'var(--color-accent)' : '#f97316',
                            border: 'none', color: '#0a0a0b',
                            fontSize: 13, fontWeight: 800, cursor: 'pointer',
                            opacity: (loading || !scanInput.trim()) ? 0.5 : 1
                        }}
                    >
                        Scan / Enter
                    </button>
                </div>

                {/* Scan Feedback Banner */}
                {lastScanMessage && (
                    <div style={{
                        marginTop: 14, padding: '10px 16px', borderRadius: 'var(--radius-md)',
                        fontSize: 13, fontWeight: 700,
                        display: 'flex', alignItems: 'center', gap: 8,
                        background: lastScanMessage.type === 'success' ? 'rgba(34, 197, 94, 0.15)' : lastScanMessage.type === 'warning' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                        border: `1px solid ${lastScanMessage.type === 'success' ? 'rgba(34, 197, 94, 0.3)' : lastScanMessage.type === 'warning' ? 'rgba(245, 158, 11, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
                        color: lastScanMessage.type === 'success' ? '#22c55e' : lastScanMessage.type === 'warning' ? '#f59e0b' : '#ef4444'
                    }}>
                        {lastScanMessage.type === 'success' ? <CheckCircle2 size={16} /> : lastScanMessage.type === 'warning' ? <AlertTriangle size={16} /> : <X size={16} />}
                        <span>{lastScanMessage.text}</span>
                    </div>
                )}

                {/* Link Unmatched POS / Courier Consignment Code */}
                {mode === 'handover' && unmatchedConsignmentCode && (
                    <form
                        onSubmit={async (e) => {
                            e.preventDefault();
                            if (!linkOrderNumberInput.trim() || loading) return;
                            setLoading(true);
                            try {
                                const res = await linkAndHandoverParcelScan({
                                    consignmentCode: unmatchedConsignmentCode,
                                    orderNumberOrId: linkOrderNumberInput.trim(),
                                    courierProvider,
                                });
                                if (!res.success || !res.order) {
                                    playChime('error');
                                    setLastScanMessage({
                                        type: 'error',
                                        text: res.error || 'Failed to link consignment code.',
                                    });
                                } else {
                                    const updatedOrder = res.order;
                                    const effectiveCourier = updatedOrder.courier?.provider || courierProvider;
                                    const scannedAt = new Date().toLocaleTimeString();
                                    playChime(res.alreadyShipped ? 'warning' : 'success');
                                    setLastScanMessage({
                                        type: res.alreadyShipped ? 'warning' : 'success',
                                        text: res.alreadyShipped
                                            ? `⚠️ Linked ${unmatchedConsignmentCode} to Order #${updatedOrder.order_number} (already shipped).`
                                            : `✓ Linked POS/Consignment ${unmatchedConsignmentCode} & marked Order #${updatedOrder.order_number} as Shipped (${effectiveCourier.toUpperCase()}).`,
                                    });
                                    dismissedBatchIdsRef.current.delete(updatedOrder.id);
                                    setProcessingOrders(prev => markProcessingOrderScanned(prev, updatedOrder, scannedAt));
                                    setHandoverBatch(prev => [{
                                        order: updatedOrder,
                                        scannedAt,
                                        courier: effectiveCourier,
                                        alreadyShipped: res.alreadyShipped,
                                        source: 'web',
                                    }, ...prev.filter(i => i.order.id !== updatedOrder.id)]);
                                    setUnmatchedConsignmentCode(null);
                                    setLinkOrderNumberInput('');
                                    inputRef.current?.focus();
                                }
                            } catch (err: unknown) {
                                playChime('error');
                                setLastScanMessage({
                                    type: 'error',
                                    text: err instanceof Error ? err.message : 'Unexpected link error',
                                });
                            } finally {
                                setLoading(false);
                            }
                        }}
                        style={{
                            marginTop: 12,
                            padding: '12px 16px',
                            borderRadius: 'var(--radius-md)',
                            background: 'rgba(201, 169, 110, 0.08)',
                            border: '1px solid rgba(201, 169, 110, 0.35)',
                            display: 'flex',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            gap: 10,
                        }}
                    >
                        <div style={{ flex: '1 1 220px', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                            <strong style={{ color: 'var(--color-text-primary)', display: 'block', marginBottom: 2 }}>
                                Unmapped POS / Consignment Barcode: <code>{unmatchedConsignmentCode}</code>
                            </strong>
                            Enter the ValleyCentia Invoice / Order # (e.g. VC-2911-713859) to link it and mark Shipped.
                        </div>
                        <input
                            type="text"
                            value={linkOrderNumberInput}
                            onChange={(e) => setLinkOrderNumberInput(e.target.value)}
                            placeholder="Order # (e.g. VC-2911-713859)"
                            style={{
                                flex: '0 1 220px',
                                padding: '8px 12px',
                                borderRadius: 'var(--radius-md)',
                                background: 'var(--color-bg-tertiary)',
                                border: '1px solid var(--color-border)',
                                color: 'var(--color-text-primary)',
                                fontSize: 13,
                                fontWeight: 600,
                            }}
                        />
                        <button
                            type="submit"
                            disabled={loading || !linkOrderNumberInput.trim()}
                            style={{
                                padding: '8px 14px',
                                borderRadius: 'var(--radius-md)',
                                background: 'var(--color-accent)',
                                border: 'none',
                                color: '#0a0a0b',
                                fontSize: 12,
                                fontWeight: 800,
                                cursor: 'pointer',
                                opacity: loading || !linkOrderNumberInput.trim() ? 0.5 : 1,
                            }}
                        >
                            Link &amp; Mark Shipped
                        </button>
                        <button
                            type="button"
                            onClick={() => setUnmatchedConsignmentCode(null)}
                            style={{
                                padding: '8px 10px',
                                borderRadius: 'var(--radius-md)',
                                background: 'transparent',
                                border: '1px solid var(--color-border)',
                                color: 'var(--color-text-muted)',
                                fontSize: 12,
                                fontWeight: 600,
                                cursor: 'pointer',
                            }}
                        >
                            Dismiss
                        </button>
                    </form>
                )}
            </div>

            {/* MODE 1: COURIER HANDOVER CONTENT */}
            {mode === 'handover' && (
                <div>
                    {/* Batch & Processing Progress Summary Strip */}
                    <div style={{
                        padding: '14px 18px', borderRadius: 'var(--radius-lg)',
                        background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)',
                        marginBottom: 16
                    }}>
                        <div style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            flexWrap: 'wrap', gap: 16
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 20 }}>
                                <div>
                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block' }}>PROCESSING ORDERS</span>
                                    <strong style={{ fontSize: 18, color: 'var(--color-text-primary)' }}>{progress.total}</strong>
                                </div>
                                <div style={{ borderLeft: '1px solid var(--color-border)', paddingLeft: 20 }}>
                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block' }}>SCANNED</span>
                                    <strong style={{ fontSize: 18, color: '#22c55e' }}>{progress.scanned}</strong>
                                </div>
                                <div style={{ borderLeft: '1px solid var(--color-border)', paddingLeft: 20 }}>
                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block' }}>LEFT TO SCAN</span>
                                    <strong style={{ fontSize: 18, color: progress.left > 0 ? '#f59e0b' : '#22c55e' }}>{progress.left}</strong>
                                </div>
                                <div style={{ borderLeft: '1px solid var(--color-border)', paddingLeft: 20 }}>
                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block' }}>BATCH PARCELS</span>
                                    <strong style={{ fontSize: 18, color: 'var(--color-text-primary)' }}>{handoverBatch.length}</strong>
                                </div>
                                <div style={{ borderLeft: '1px solid var(--color-border)', paddingLeft: 20 }}>
                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block' }}>TOTAL COD TO COLLECT</span>
                                    <strong style={{ fontSize: 18, color: 'var(--color-accent)' }}>৳{totalHandoverCod.toLocaleString()}</strong>
                                </div>
                                <div style={{ borderLeft: '1px solid var(--color-border)', paddingLeft: 20 }}>
                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block' }}>COURIER DISPATCH</span>
                                    <strong style={{ fontSize: 14, color: 'var(--color-text-primary)', textTransform: 'uppercase' }}>{courierProvider}</strong>
                                </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                {handoverBatch.length > 0 && (
                                    <>
                                        <button
                                            onClick={() => {
                                                handoverBatch.forEach(item => dismissedBatchIdsRef.current.add(item.order.id));
                                                setHandoverBatch([]);
                                            }}
                                            style={{
                                                padding: '8px 14px', borderRadius: 'var(--radius-md)',
                                                background: 'transparent', border: '1px solid var(--color-border)',
                                                color: 'var(--color-text-muted)', fontSize: 12, fontWeight: 600, cursor: 'pointer'
                                            }}
                                        >
                                            Clear Batch
                                        </button>
                                        <Link
                                            href={`/admin/orders/handover/print?ids=${uniqueBatchIds.join(',')}&courier=${courierProvider}`}
                                            target="_blank"
                                            style={{
                                                display: 'inline-flex', alignItems: 'center', gap: 6,
                                                padding: '8px 18px', borderRadius: 'var(--radius-md)',
                                                background: 'var(--color-accent)', color: '#0a0a0b',
                                                fontSize: 12, fontWeight: 800, textDecoration: 'none'
                                            }}
                                        >
                                            <Printer size={14} /> Print Handover Manifest ({handoverBatch.length})
                                        </Link>
                                    </>
                                )}
                            </div>
                        </div>

                        {progress.total > 0 && (
                            <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--color-border)' }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, marginBottom: 6 }}>
                                    <span style={{ fontWeight: 700, color: 'var(--color-text-secondary)' }}>
                                        Dispatch Scan Progress
                                    </span>
                                    <span style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                        {progress.scanned} of {progress.total} scanned ({progress.percent}%) • {progress.left} left
                                    </span>
                                </div>
                                <div style={{
                                    width: '100%', height: 6, borderRadius: 999,
                                    background: 'var(--color-bg-tertiary)', overflow: 'hidden'
                                }}>
                                    <div style={{
                                        width: `${progress.percent}%`, height: '100%',
                                        background: progress.left === 0 ? '#22c55e' : 'var(--color-accent)',
                                        transition: 'width 0.25s ease'
                                    }} />
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Side-by-Side Processing Orders Queue & Scanned Handover Batch */}
                    <div style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(460px, 1fr))',
                        gap: 20,
                        alignItems: 'start'
                    }}>
                        {/* Left Column: Processing Orders Queue */}
                        <div style={{
                            minWidth: 0,
                            background: 'var(--color-bg-secondary)', borderRadius: 'var(--radius-lg)',
                            border: '1px solid var(--color-border)', overflow: 'hidden'
                        }}>
                            <div style={{
                                padding: '12px 16px',
                                borderBottom: '1px solid var(--color-border)',
                                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                                flexWrap: 'wrap', gap: 10
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                                    <h3 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: 'var(--color-text-primary)' }}>
                                        Processing Orders Queue
                                    </h3>
                                    <span style={{
                                        padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700,
                                        background: 'var(--color-bg-tertiary)', color: 'var(--color-text-secondary)',
                                        border: '1px solid var(--color-border)'
                                    }}>
                                        Total {progress.total}
                                    </span>
                                    <span style={{
                                        padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700,
                                        background: 'rgba(34, 197, 94, 0.15)', color: '#22c55e'
                                    }}>
                                        {progress.scanned} Scanned
                                    </span>
                                    <span style={{
                                        padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700,
                                        background: progress.left > 0 ? 'rgba(245, 158, 11, 0.15)' : 'rgba(34, 197, 94, 0.15)',
                                        color: progress.left > 0 ? '#f59e0b' : '#22c55e'
                                    }}>
                                        {progress.left} Left
                                    </span>
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                                    {(['all', 'left', 'scanned'] as const).map(f => {
                                        const active = queueFilter === f;
                                        const label = f === 'all'
                                            ? `All (${progress.total})`
                                            : f === 'left'
                                                ? `Left (${progress.left})`
                                                : `Scanned (${progress.scanned})`;
                                        return (
                                            <button
                                                key={f}
                                                type="button"
                                                onClick={() => setQueueFilter(f)}
                                                style={{
                                                    padding: '5px 9px', borderRadius: 'var(--radius-md)',
                                                    fontSize: 11, fontWeight: active ? 800 : 600, cursor: 'pointer',
                                                    background: active ? 'var(--color-accent)' : 'var(--color-bg-tertiary)',
                                                    border: active ? '1px solid var(--color-accent)' : '1px solid var(--color-border)',
                                                    color: active ? '#0a0a0b' : 'var(--color-text-secondary)',
                                                }}
                                            >
                                                {label}
                                            </button>
                                        );
                                    })}

                                    <div style={{ position: 'relative' }}>
                                        <Search
                                            size={13}
                                            style={{
                                                position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)',
                                                color: 'var(--color-text-muted)'
                                            }}
                                        />
                                        <input
                                            type="text"
                                            value={queueSearch}
                                            onChange={e => setQueueSearch(e.target.value)}
                                            placeholder="Filter order #, ID..."
                                            style={{
                                                padding: '5px 10px 5px 26px',
                                                borderRadius: 'var(--radius-md)',
                                                background: 'var(--color-bg-tertiary)',
                                                border: '1px solid var(--color-border)',
                                                color: 'var(--color-text-primary)',
                                                fontSize: 12,
                                                width: 150,
                                                outline: 'none'
                                            }}
                                        />
                                    </div>

                                    <button
                                        type="button"
                                        onClick={handleRefreshProcessingQueue}
                                        disabled={refreshingQueue}
                                        style={{
                                            display: 'inline-flex', alignItems: 'center', gap: 4,
                                            padding: '5px 9px', borderRadius: 'var(--radius-md)',
                                            background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)',
                                            color: 'var(--color-text-secondary)', fontSize: 11, fontWeight: 700,
                                            cursor: 'pointer', opacity: refreshingQueue ? 0.6 : 1
                                        }}
                                    >
                                        <RefreshCw size={12} /> Refresh
                                    </button>
                                </div>
                            </div>

                            <div style={{ maxHeight: 520, overflowY: 'auto', overflowX: 'auto' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, textAlign: 'left' }}>
                                    <thead>
                                        <tr style={{ borderBottom: '1px solid var(--color-border)', background: 'var(--color-bg-tertiary)' }}>
                                            <th style={{ padding: '9px 10px', color: 'var(--color-text-muted)' }}>ORDER #</th>
                                            <th style={{ padding: '9px 10px', color: 'var(--color-text-muted)' }}>CUSTOMER</th>
                                            <th style={{ padding: '9px 10px', color: 'var(--color-text-muted)' }}>COURIER / ID</th>
                                            <th style={{ padding: '9px 10px', color: 'var(--color-text-muted)', textAlign: 'right' }}>COD</th>
                                            <th style={{ padding: '9px 10px', color: 'var(--color-text-muted)', textAlign: 'center' }}>STATUS</th>
                                            <th style={{ padding: '9px 10px', color: 'var(--color-text-muted)', textAlign: 'right' }}>ACTION</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredProcessingOrders.length === 0 ? (
                                            <tr>
                                                <td colSpan={6} style={{ padding: '36px 16px', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                                    {processingOrders.length === 0
                                                        ? 'No processing orders waiting for handover right now.'
                                                        : queueFilter === 'left' && progress.total > 0 && progress.left === 0 && !queueSearch.trim()
                                                            ? 'All processing orders have been scanned!'
                                                            : 'No processing orders match the selected filter.'}
                                                </td>
                                            </tr>
                                        ) : (
                                            filteredProcessingOrders.map((item) => (
                                                <tr key={item.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                                                    <td style={{ padding: '9px 10px' }}>
                                                        <Link
                                                            href={`/admin/orders/${item.id}`}
                                                            style={{ fontWeight: 800, color: 'var(--color-text-primary)', textDecoration: 'none' }}
                                                        >
                                                            #{item.orderNumber}
                                                        </Link>
                                                        <div style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>
                                                            {item.itemCount} item{item.itemCount !== 1 ? 's' : ''}
                                                        </div>
                                                    </td>
                                                    <td style={{ padding: '9px 10px' }}>
                                                        <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{item.customerName}</div>
                                                        <div style={{ fontSize: 11, color: 'var(--color-text-muted)', fontFamily: 'monospace' }}>
                                                            {item.customerPhone}{item.destination ? ` • ${item.destination}` : ''}
                                                        </div>
                                                    </td>
                                                    <td style={{ padding: '9px 10px' }}>
                                                        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--color-text-secondary)' }}>
                                                            {item.courierProvider || 'Not booked'}
                                                        </div>
                                                        <div style={{ fontSize: 11, fontFamily: 'monospace', color: 'var(--color-accent)' }}>
                                                            {item.consignmentId || item.trackingNumber || '-'}
                                                        </div>
                                                    </td>
                                                    <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 800, color: 'var(--color-text-primary)', whiteSpace: 'nowrap' }}>
                                                        ৳{item.totalAmount.toLocaleString()}
                                                    </td>
                                                    <td style={{ padding: '9px 10px', textAlign: 'center' }}>
                                                        {item.scanned ? (
                                                            <span style={{
                                                                display: 'inline-flex', alignItems: 'center', gap: 4,
                                                                padding: '2px 8px', borderRadius: 999,
                                                                fontSize: 10, fontWeight: 800,
                                                                background: 'rgba(34, 197, 94, 0.15)', color: '#22c55e',
                                                                whiteSpace: 'nowrap'
                                                            }}>
                                                                <CheckCircle2 size={11} /> Scanned
                                                            </span>
                                                        ) : (
                                                            <span style={{
                                                                display: 'inline-flex', alignItems: 'center', gap: 4,
                                                                padding: '2px 8px', borderRadius: 999,
                                                                fontSize: 10, fontWeight: 800,
                                                                background: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b'
                                                            }}>
                                                                Left
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td style={{ padding: '9px 10px', textAlign: 'right' }}>
                                                        {item.scanned ? (
                                                            <span style={{ fontSize: 11, fontWeight: 700, color: '#22c55e' }}>
                                                                Done
                                                            </span>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                disabled={loading}
                                                                onClick={() => handleProcessScan(item.consignmentId || item.orderNumber)}
                                                                style={{
                                                                    padding: '5px 9px', borderRadius: 'var(--radius-md)',
                                                                    background: 'var(--color-accent)', border: 'none',
                                                                    color: '#0a0a0b', fontSize: 11, fontWeight: 800,
                                                                    cursor: 'pointer', opacity: loading ? 0.5 : 1,
                                                                    whiteSpace: 'nowrap'
                                                                }}
                                                            >
                                                                Mark Shipped
                                                            </button>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Right Column: Scanned Handover Batch */}
                        <div style={{
                            minWidth: 0,
                            background: 'var(--color-bg-secondary)', borderRadius: 'var(--radius-lg)',
                            border: '1px solid var(--color-border)', overflow: 'hidden'
                        }}>
                            <div style={{
                                padding: '12px 16px',
                                borderBottom: '1px solid var(--color-border)',
                                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                                flexWrap: 'wrap', gap: 10
                            }}>
                                <h3 style={{ margin: 0, fontSize: 14, fontWeight: 800, color: 'var(--color-text-primary)' }}>
                                    Scanned Handover Batch ({handoverBatch.length})
                                </h3>
                                <span style={{
                                    padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 800,
                                    background: 'rgba(201, 169, 110, 0.15)', color: 'var(--color-accent)'
                                }}>
                                    ৳{totalHandoverCod.toLocaleString()} COD
                                </span>
                            </div>

                            <div style={{ maxHeight: 520, overflowY: 'auto', overflowX: 'auto' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, textAlign: 'left' }}>
                                    <thead>
                                        <tr style={{ borderBottom: '1px solid var(--color-border)', background: 'var(--color-bg-tertiary)' }}>
                                            <th style={{ padding: '9px 10px', color: 'var(--color-text-muted)' }}>ORDER #</th>
                                            <th style={{ padding: '9px 10px', color: 'var(--color-text-muted)' }}>CUSTOMER</th>
                                            <th style={{ padding: '9px 10px', color: 'var(--color-text-muted)' }}>CONSIGNMENT</th>
                                            <th style={{ padding: '9px 10px', color: 'var(--color-text-muted)', textAlign: 'right' }}>COD</th>
                                            <th style={{ padding: '9px 10px', color: 'var(--color-text-muted)', textAlign: 'center' }}>TIME</th>
                                            <th style={{ padding: '9px 10px', color: 'var(--color-text-muted)', textAlign: 'center' }}>ACTION</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {handoverBatch.length === 0 ? (
                                            <tr>
                                                <td colSpan={6} style={{ padding: '50px 20px', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                                    <QrCode size={36} style={{ color: 'var(--color-border)', marginBottom: 8, display: 'inline-block' }} />
                                                    <p style={{ margin: 0, fontWeight: 600 }}>No parcels scanned in this handover batch yet.</p>
                                                    <span style={{ fontSize: 11 }}>Point your handheld barcode scanner at the parcel label to begin dispatching.</span>
                                                </td>
                                            </tr>
                                        ) : (
                                            handoverBatch.map((item, idx) => (
                                                <tr key={`${item.order.id}-${idx}`} style={{ borderBottom: '1px solid var(--color-border)' }}>
                                                    <td style={{ padding: '9px 10px' }}>
                                                        <Link href={`/admin/orders/${item.order.id}`} style={{ fontWeight: 800, color: 'var(--color-text-primary)', textDecoration: 'none' }}>
                                                            #{item.order.order_number}
                                                        </Link>
                                                        {item.source === 'mobile' && (
                                                            <span style={{ display: 'inline-block', marginLeft: 6, fontSize: 9, padding: '1px 5px', borderRadius: 4, background: 'rgba(34, 197, 94, 0.16)', color: '#22c55e', fontWeight: 800 }}>
                                                                MOBILE
                                                            </span>
                                                        )}
                                                        {item.alreadyShipped && (
                                                            <span style={{ display: 'block', marginTop: 2, width: 'fit-content', fontSize: 9, padding: '1px 5px', borderRadius: 4, background: 'rgba(245, 158, 11, 0.2)', color: '#f59e0b', fontWeight: 700 }}>
                                                                PRIOR SCAN
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td style={{ padding: '9px 10px' }}>
                                                        <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>{item.order.shipping_name || 'Customer'}</div>
                                                        <div style={{ fontSize: 11, color: 'var(--color-text-muted)', fontFamily: 'monospace' }}>
                                                            {item.order.shipping_phone}{(item.order.shipping_city || item.order.shipping_address_line_1) ? ` • ${item.order.shipping_city || item.order.shipping_address_line_1}` : ''}
                                                        </div>
                                                    </td>
                                                    <td style={{ padding: '9px 10px', fontFamily: 'monospace', color: 'var(--color-accent)' }}>
                                                        {item.order.courier?.consignmentId || item.order.tracking_number || '-'}
                                                    </td>
                                                    <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 800, color: 'var(--color-text-primary)', whiteSpace: 'nowrap' }}>
                                                        ৳{item.order.total.toLocaleString()}
                                                    </td>
                                                    <td style={{ padding: '9px 10px', textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 11, whiteSpace: 'nowrap' }}>
                                                        {item.scannedAt}
                                                    </td>
                                                    <td style={{ padding: '9px 10px', textAlign: 'center' }}>
                                                        <button
                                                            onClick={() => {
                                                                dismissedBatchIdsRef.current.add(item.order.id);
                                                                setHandoverBatch(prev => prev.filter((_, i) => i !== idx));
                                                            }}
                                                            style={{ background: 'none', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer', padding: 4 }}
                                                            title="Remove from batch"
                                                        >
                                                            <X size={14} />
                                                        </button>
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* MODE 2: RETURN INTAKE & MISSING RETURNS CONTENT */}
            {mode === 'return' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
                    {/* Left Column: Recent Return Intake Scan History */}
                    <div>
                        <h3 style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)', marginBottom: 12 }}>
                            Scanned Returns in This Session ({returnIntakeHistory.length})
                        </h3>
                        <div style={{
                            background: 'var(--color-bg-secondary)', borderRadius: 'var(--radius-lg)',
                            border: '1px solid var(--color-border)', overflow: 'hidden'
                        }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                                <thead>
                                    <tr style={{ borderBottom: '1px solid var(--color-border)', background: 'var(--color-bg-tertiary)' }}>
                                        <th style={{ padding: '8px 12px', color: 'var(--color-text-muted)' }}>ORDER</th>
                                        <th style={{ padding: '8px 12px', color: 'var(--color-text-muted)' }}>CONDITION</th>
                                        <th style={{ padding: '8px 12px', color: 'var(--color-text-muted)', textAlign: 'right' }}>AMOUNT</th>
                                        <th style={{ padding: '8px 12px', color: 'var(--color-text-muted)', textAlign: 'center' }}>TIME</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {returnIntakeHistory.length === 0 ? (
                                        <tr>
                                            <td colSpan={4} style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                                No returns scanned in this session yet.
                                            </td>
                                        </tr>
                                    ) : (
                                        returnIntakeHistory.map((h, i) => (
                                            <tr key={i} style={{ borderBottom: '1px solid var(--color-border)' }}>
                                                <td style={{ padding: '8px 12px' }}>
                                                    <strong style={{ color: 'var(--color-text-primary)' }}>#{h.order.order_number}</strong>
                                                    <div style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>{h.order.shipping_name}</div>
                                                </td>
                                                <td style={{ padding: '8px 12px', color: '#22c55e', fontWeight: 600 }}>
                                                    {h.condition}
                                                </td>
                                                <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 700 }}>
                                                    ৳{h.order.total.toLocaleString()}
                                                </td>
                                                <td style={{ padding: '8px 12px', textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 11 }}>
                                                    {h.scannedAt}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {/* Right Column: Expected Returns & Flag Missing Returns */}
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                            <h3 style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)', margin: 0 }}>
                                Pending Expected Returns ({expectedReturns.length})
                            </h3>
                            <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                Overdue (&gt;7 days) flagged in red
                            </span>
                        </div>

                        <div style={{
                            background: 'var(--color-bg-secondary)', borderRadius: 'var(--radius-lg)',
                            border: '1px solid var(--color-border)', overflow: 'hidden', maxHeight: 460, overflowY: 'auto'
                        }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                                <thead>
                                    <tr style={{ borderBottom: '1px solid var(--color-border)', background: 'var(--color-bg-tertiary)' }}>
                                        <th style={{ padding: '8px 12px', color: 'var(--color-text-muted)' }}>ORDER</th>
                                        <th style={{ padding: '8px 12px', color: 'var(--color-text-muted)' }}>DAYS IN RETURN</th>
                                        <th style={{ padding: '8px 12px', color: 'var(--color-text-muted)' }}>COURIER</th>
                                        <th style={{ padding: '8px 12px', color: 'var(--color-text-muted)', textAlign: 'right' }}>ACTION</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {expectedReturns.length === 0 ? (
                                        <tr>
                                            <td colSpan={4} style={{ padding: '40px 16px', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                                All returning parcels have been received! No pending returns.
                                            </td>
                                        </tr>
                                    ) : (
                                        expectedReturns.map(r => {
                                            const isOverdue = r.daysInReturn >= 7;
                                            return (
                                                <tr key={r.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                                                    <td style={{ padding: '8px 12px' }}>
                                                        <strong style={{ color: 'var(--color-text-primary)' }}>#{r.orderNumber}</strong>
                                                        <div style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>{r.customerName} ({r.customerPhone})</div>
                                                    </td>
                                                    <td style={{ padding: '8px 12px' }}>
                                                        <span style={{
                                                            padding: '2px 6px', borderRadius: 4,
                                                            fontSize: 10, fontWeight: 800,
                                                            background: isOverdue ? 'rgba(239, 68, 68, 0.2)' : 'rgba(245, 158, 11, 0.15)',
                                                            color: isOverdue ? '#ef4444' : '#f59e0b',
                                                        }}>
                                                            {r.daysInReturn} day{r.daysInReturn !== 1 ? 's' : ''} {isOverdue ? '(OVERDUE)' : ''}
                                                        </span>
                                                    </td>
                                                    <td style={{ padding: '8px 12px', textTransform: 'capitalize', color: 'var(--color-text-secondary)' }}>
                                                        {r.courierProvider || 'Courier'}
                                                    </td>
                                                    <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                                                        <button
                                                            onClick={() => handleFlagMissingReturn(r.id)}
                                                            disabled={missingActionLoading}
                                                            style={{
                                                                display: 'inline-flex', alignItems: 'center', gap: 4,
                                                                padding: '4px 8px', borderRadius: 4,
                                                                background: 'rgba(239, 68, 68, 0.15)', border: '1px solid rgba(239, 68, 68, 0.3)',
                                                                color: '#ef4444', fontSize: 11, fontWeight: 700, cursor: 'pointer'
                                                            }}
                                                            title="Flag this parcel as Return Missing for courier investigation & compensation"
                                                        >
                                                            <ShieldAlert size={12} /> Missing
                                                        </button>
                                                    </td>
                                                </tr>
                                            );
                                        })
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
