'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
    Truck,
    RefreshCw,
    Search,
    ExternalLink,
    Clock,
    CheckCircle2,
    AlertTriangle,
    Package,
    Code,
    Check,
    Copy,
    Building2,
    User,
    Phone,
    MapPin,
    Zap,
    Filter,
    X,
    Eye,
    ChevronRight,
    ArrowUpRight,
} from 'lucide-react';
import {
    CourierShipmentItem,
    GetCourierShipmentsResult,
    GetCourierShipmentsParams,
    syncCourierStatus,
    fetchLiveCourierRawResponse,
    testCourierEndpointPing,
} from '@/lib/db/omsQueries';
import { PathaoOrdersInsightCard } from '@/components/admin/PathaoOrdersInsightCard';

interface CourierShipmentsClientProps {
    initialData: GetCourierShipmentsResult;
    initialParams: GetCourierShipmentsParams;
}

export default function CourierShipmentsClient({ initialData, initialParams }: CourierShipmentsClientProps) {
    const router = useRouter();
    const [isPending, startTransition] = useTransition();

    // Filters state
    const [providerFilter, setProviderFilter] = useState<'all' | 'pathao' | 'steadfast' | 'redx' | 'carrybee'>(initialParams.provider || 'all');
    const [stateFilter, setStateFilter] = useState<'all' | 'pending' | 'in_transit' | 'delivered' | 'returning' | 'review'>(initialParams.state || 'all');
    const [searchQuery, setSearchQuery] = useState(initialParams.search || '');

    // Selection state for bulk sync
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [isBulkSyncing, setIsBulkSyncing] = useState(false);
    const [syncingOrderId, setSyncingOrderId] = useState<string | null>(null);

    // Modal state for Raw Response inspection
    const [inspectModalOpen, setInspectModalOpen] = useState(false);
    const [inspectLoading, setInspectLoading] = useState(false);
    const [inspectData, setInspectData] = useState<{
        orderNumber?: string;
        provider?: string;
        consignmentId?: string;
        statusCode?: number;
        latencyMs?: number;
        endpoint?: string;
        environment?: string;
        rawResponse?: unknown;
        parsedSummary?: Record<string, any>;
        error?: string;
    } | null>(null);

    // Diagnostic console tab state
    const [showDiagnosticTool, setShowDiagnosticTool] = useState(false);
    const [diagProvider, setDiagProvider] = useState<'pathao' | 'steadfast'>('pathao');
    const [diagConsignmentId, setDiagConsignmentId] = useState('');
    const [diagLoading, setDiagLoading] = useState(false);
    const [diagResult, setDiagResult] = useState<any>(null);

    // Toast notification
    const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
    const [copiedRaw, setCopiedRaw] = useState(false);

    const showToast = (type: 'success' | 'error' | 'info', text: string) => {
        setToastMessage({ type, text });
        setTimeout(() => setToastMessage(null), 4000);
    };

    // Navigation trigger
    const updateQuery = (newProvider = providerFilter, newState = stateFilter, newSearch = searchQuery, newPage = 1) => {
        startTransition(() => {
            const params = new URLSearchParams();
            if (newProvider && newProvider !== 'all') params.set('provider', newProvider);
            if (newState && newState !== 'all') params.set('state', newState);
            if (newSearch && newSearch.trim()) params.set('search', newSearch.trim());
            if (newPage > 1) params.set('page', String(newPage));
            const qs = params.toString();
            router.push(qs ? `/admin/couriers?${qs}` : '/admin/couriers');
        });
    };

    const handleSearchSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        updateQuery(providerFilter, stateFilter, searchQuery);
    };

    // Single order sync
    const handleSyncOrder = async (orderId: string) => {
        setSyncingOrderId(orderId);
        try {
            const res = await syncCourierStatus([orderId]);
            if (res.updated > 0) {
                showToast('success', `Status updated successfully from courier.`);
            } else if (res.errors.length > 0) {
                showToast('error', res.errors[0]);
            } else {
                showToast('info', 'Courier status is already up to date.');
            }
            router.refresh();
        } catch (err: any) {
            showToast('error', err?.message || 'Failed to sync courier status');
        } finally {
            setSyncingOrderId(null);
        }
    };

    // Bulk sync
    const handleBulkSync = async () => {
        if (selectedIds.length === 0) return;
        setIsBulkSyncing(true);
        try {
            const res = await syncCourierStatus(selectedIds);
            showToast('success', `Synced ${res.synced} orders (${res.updated} updated).`);
            setSelectedIds([]);
            router.refresh();
        } catch (err: any) {
            showToast('error', err?.message || 'Failed to bulk sync orders');
        } finally {
            setIsBulkSyncing(false);
        }
    };

    // Inspect live raw response
    const handleInspectRaw = async (orderId: string) => {
        setInspectModalOpen(true);
        setInspectLoading(true);
        setInspectData(null);
        try {
            const res = await fetchLiveCourierRawResponse(orderId);
            setInspectData(res);
        } catch (err: any) {
            setInspectData({
                error: err?.message || 'Failed to query live courier response',
            });
        } finally {
            setInspectLoading(false);
        }
    };

    // Diagnostic console ping
    const handleRunDiagnostic = async (action: 'warehouses' | 'track') => {
        setDiagLoading(true);
        setDiagResult(null);
        try {
            const res = await testCourierEndpointPing(diagProvider, action, diagConsignmentId);
            setDiagResult(res);
        } catch (err: any) {
            setDiagResult({ error: err?.message || 'Diagnostic query failed' });
        } finally {
            setDiagLoading(false);
        }
    };

    const copyToClipboard = (text: string) => {
        navigator.clipboard.writeText(text);
        setCopiedRaw(true);
        setTimeout(() => setCopiedRaw(false), 2000);
    };

    const toggleSelectAll = () => {
        if (selectedIds.length === initialData.shipments.length) {
            setSelectedIds([]);
        } else {
            setSelectedIds(initialData.shipments.map(s => s.orderId));
        }
    };

    const toggleSelectOne = (id: string) => {
        if (selectedIds.includes(id)) {
            setSelectedIds(selectedIds.filter(x => x !== id));
        } else {
            setSelectedIds([...selectedIds, id]);
        }
    };

    // Status pill style helper matching OMS palette
    const getCourierStatusBadge = (status: string | null) => {
        const s = (status || '').toLowerCase();
        if (s.includes('paid') && s.includes('return')) {
            return {
                label: 'Paid Return',
                color: '#db2777',
                bg: 'rgba(219, 39, 119, 0.12)',
                border: 'rgba(219, 39, 119, 0.25)',
                icon: AlertTriangle,
            };
        }
        if (s.includes('partial') && s.includes('return')) {
            return {
                label: 'Partial Return',
                color: '#e11d48',
                bg: 'rgba(225, 29, 72, 0.12)',
                border: 'rgba(225, 29, 72, 0.25)',
                icon: AlertTriangle,
            };
        }
        if (s.includes('partial')) {
            return {
                label: 'Partial Delivery',
                color: '#f59e0b',
                bg: 'rgba(245, 158, 11, 0.12)',
                border: 'rgba(245, 158, 11, 0.25)',
                icon: AlertTriangle,
            };
        }
        if (s.includes('delivered')) {
            return {
                label: 'Delivered',
                color: '#22c55e',
                bg: 'rgba(34, 197, 94, 0.12)',
                border: 'rgba(34, 197, 94, 0.25)',
                icon: CheckCircle2,
            };
        }
        if (s.includes('transit') || s.includes('shipped') || s.includes('out_for_delivery')) {
            return {
                label: s.includes('out') ? 'Out For Delivery' : 'In Transit',
                color: 'var(--color-cyan-text)',
                bg: 'var(--color-cyan-bg)',
                border: 'rgba(56, 189, 248, 0.25)',
                icon: Truck,
            };
        }
        if (s.includes('pickup') || s.includes('pending') || s.includes('accepted')) {
            return {
                label: s === 'accepted' ? 'Accepted' : 'Pending Pickup',
                color: '#f59e0b',
                bg: 'rgba(245, 158, 11, 0.12)',
                border: 'rgba(245, 158, 11, 0.25)',
                icon: Clock,
            };
        }
        if (s.includes('cancel')) {
            return {
                label: 'Cancelled',
                color: '#ef4444',
                bg: 'rgba(239, 68, 68, 0.12)',
                border: 'rgba(239, 68, 68, 0.25)',
                icon: AlertTriangle,
            };
        }
        if (s.includes('return')) {
            return {
                label: s.includes('received') ? 'Return Received' : 'Returning',
                color: '#ef4444',
                bg: 'rgba(239, 68, 68, 0.12)',
                border: 'rgba(239, 68, 68, 0.25)',
                icon: AlertTriangle,
            };
        }
        return {
            label: status || 'Unknown',
            color: '#a1a1aa',
            bg: 'rgba(161, 161, 170, 0.1)',
            border: 'rgba(161, 161, 170, 0.2)',
            icon: Package,
        };
    };

    return (
        <div style={{
            padding: '24px 32px',
            background: 'var(--color-bg)',
            minHeight: '100vh',
            color: 'var(--color-text-primary)',
            fontFamily: 'inherit'
        }}>
            {/* TOAST FEEDBACK */}
            {toastMessage && (
                <div style={{
                    position: 'fixed',
                    bottom: 24,
                    right: 24,
                    zIndex: 9999,
                    padding: '12px 18px',
                    borderRadius: 10,
                    background: toastMessage.type === 'success' ? '#14532d' : toastMessage.type === 'error' ? '#7f1d1d' : '#1e3a8a',
                    border: `1px solid ${toastMessage.type === 'success' ? '#22c55e' : toastMessage.type === 'error' ? '#ef4444' : '#3b82f6'}`,
                    color: '#fff',
                    fontSize: 13,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
                }}>
                    {toastMessage.type === 'success' && <CheckCircle2 size={16} color="#86efac" />}
                    {toastMessage.type === 'error' && <AlertTriangle size={16} color="#fca5a5" />}
                    {toastMessage.type === 'info' && <Clock size={16} color="#93c5fd" />}
                    <span>{toastMessage.text}</span>
                </div>
            )}

            {/* HEADER */}
            <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 16,
                marginBottom: 20
            }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <div style={{
                            width: 36,
                            height: 36,
                            borderRadius: 8,
                            background: 'var(--color-accent-glow)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: 'var(--color-accent)'
                        }}>
                            <Truck size={20} />
                        </div>
                        <div>
                            <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>
                                Courier Shipments & Dispatch
                            </h1>
                            <p style={{ fontSize: 12, margin: '2px 0 0 0', color: 'var(--color-text-muted)' }}>
                                Real-time delivery partner status, product parcel tracking, and live API responses
                            </p>
                        </div>
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button
                        onClick={() => setShowDiagnosticTool(!showDiagnosticTool)}
                        style={{
                            padding: '7px 14px',
                            background: showDiagnosticTool ? 'var(--color-accent)' : 'var(--color-bg-secondary)',
                            color: showDiagnosticTool ? '#000' : 'var(--color-text-secondary)',
                            border: '1px solid var(--color-border)',
                            borderRadius: 6,
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            transition: 'all 0.15s ease'
                        }}
                    >
                        <Code size={14} />
                        {showDiagnosticTool ? 'Hide API Console' : 'API Diagnostic Console'}
                    </button>

                    <button
                        onClick={() => startTransition(() => router.refresh())}
                        disabled={isPending}
                        style={{
                            padding: '7px 14px',
                            background: 'var(--color-bg-secondary)',
                            color: 'var(--color-text-secondary)',
                            border: '1px solid var(--color-border)',
                            borderRadius: 6,
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6
                        }}
                    >
                        <RefreshCw size={13} className={isPending ? 'animate-spin' : ''} />
                        Refresh
                    </button>

                    {selectedIds.length > 0 && (
                        <button
                            onClick={handleBulkSync}
                            disabled={isBulkSyncing}
                            style={{
                                padding: '7px 16px',
                                background: 'var(--color-accent)',
                                color: '#000',
                                border: 'none',
                                borderRadius: 6,
                                fontSize: 12,
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                boxShadow: '0 2px 8px rgba(201, 169, 110, 0.3)'
                            }}
                        >
                            <Zap size={14} />
                            Sync Selected ({selectedIds.length})
                        </button>
                    )}
                </div>
            </div>

            {/* DIAGNOSTIC API CONSOLE DRAWER */}
            {showDiagnosticTool && (
                <div style={{
                    background: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-border-hover)',
                    borderRadius: 10,
                    padding: 16,
                    marginBottom: 20
                }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <Code size={16} color="var(--color-accent)" />
                            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                Live API Diagnostic Console
                            </span>
                            <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                — Test endpoints directly without touching orders
                            </span>
                        </div>
                        <button
                            onClick={() => setShowDiagnosticTool(false)}
                            style={{ background: 'transparent', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer' }}
                        >
                            <X size={16} />
                        </button>
                    </div>

                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                        <select
                            value={diagProvider}
                            onChange={(e) => setDiagProvider(e.target.value as any)}
                            style={{
                                padding: '7px 12px',
                                background: 'var(--color-bg-tertiary)',
                                border: '1px solid var(--color-border)',
                                borderRadius: 6,
                                color: 'var(--color-text-primary)',
                                fontSize: 12
                            }}
                        >
                            <option value="pathao">Pathao Commerce (https://commerce-api.pathao.com)</option>
                            <option value="steadfast">Steadfast Courier</option>
                        </select>

                        <button
                            onClick={() => handleRunDiagnostic('warehouses')}
                            disabled={diagLoading}
                            style={{
                                padding: '7px 14px',
                                background: 'var(--color-bg-elevated)',
                                border: '1px solid var(--color-border)',
                                borderRadius: 6,
                                color: 'var(--color-text-primary)',
                                fontSize: 12,
                                fontWeight: 600,
                                cursor: 'pointer'
                            }}
                        >
                            {diagLoading ? 'Pinging...' : 'Fetch Warehouses & Stores'}
                        </button>

                        <div style={{ display: 'flex', gap: 6, flex: 1, minWidth: 260 }}>
                            <input
                                type="text"
                                value={diagConsignmentId}
                                onChange={(e) => setDiagConsignmentId(e.target.value)}
                                placeholder="Enter Consignment ID to test live tracking query..."
                                style={{
                                    flex: 1,
                                    padding: '7px 12px',
                                    background: 'var(--color-bg-tertiary)',
                                    border: '1px solid var(--color-border)',
                                    borderRadius: 6,
                                    color: 'var(--color-text-primary)',
                                    fontSize: 12
                                }}
                            />
                            <button
                                onClick={() => handleRunDiagnostic('track')}
                                disabled={diagLoading || !diagConsignmentId.trim()}
                                style={{
                                    padding: '7px 14px',
                                    background: 'var(--color-accent)',
                                    color: '#000',
                                    border: 'none',
                                    borderRadius: 6,
                                    fontSize: 12,
                                    fontWeight: 700,
                                    cursor: 'pointer'
                                }}
                            >
                                Ping Tracking
                            </button>
                        </div>
                    </div>

                    {diagResult && (
                        <div style={{
                            marginTop: 12,
                            padding: 12,
                            background: 'var(--color-bg-tertiary)',
                            border: '1px solid var(--color-border)',
                            borderRadius: 8,
                            fontFamily: 'monospace',
                            fontSize: 11
                        }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, color: 'var(--color-text-muted)' }}>
                                <div>
                                    <span style={{
                                        color: diagResult.statusCode === 200 ? '#22c55e' : '#ef4444',
                                        fontWeight: 700,
                                        marginRight: 10
                                    }}>
                                        HTTP {diagResult.statusCode || 500}
                                    </span>
                                    <span>Latency: <strong>{diagResult.latencyMs}ms</strong></span>
                                    <span style={{ marginLeft: 10 }}>Endpoint: {diagResult.endpoint}</span>
                                </div>
                                <button
                                    onClick={() => copyToClipboard(JSON.stringify(diagResult.rawResponse, null, 2))}
                                    style={{
                                        background: 'transparent',
                                        border: 'none',
                                        color: 'var(--color-accent)',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 4
                                    }}
                                >
                                    {copiedRaw ? <Check size={12} /> : <Copy size={12} />}
                                    <span>{copiedRaw ? 'Copied' : 'Copy'}</span>
                                </button>
                            </div>
                            <pre style={{ margin: 0, maxHeight: 180, overflow: 'auto', color: 'var(--color-text-primary)' }}>
                                {JSON.stringify(diagResult.rawResponse, null, 2)}
                            </pre>
                        </div>
                    )}
                </div>
            )}

            {/* REAL-TIME PATHAO ORDERS INSIGHT DASHBOARD */}
            <PathaoOrdersInsightCard onSyncedUpdates={() => startTransition(() => router.refresh())} />

            {/* METRICS CARDS */}
            <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                gap: 12,
                marginBottom: 20
            }}>
                {/* Pathao Commerce */}
                <div
                    onClick={() => {
                        setProviderFilter('pathao');
                        updateQuery('pathao', stateFilter, searchQuery);
                    }}
                    style={{
                        padding: '14px 16px',
                        background: providerFilter === 'pathao' ? 'var(--color-bg-elevated)' : 'var(--color-bg-secondary)',
                        border: `1px solid ${providerFilter === 'pathao' ? 'var(--color-accent)' : 'var(--color-border)'}`,
                        borderRadius: 8,
                        cursor: 'pointer',
                        transition: 'all 0.15s ease'
                    }}
                >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)' }}>Pathao Commerce</span>
                        <span style={{
                            fontSize: 10,
                            fontWeight: 700,
                            padding: '2px 6px',
                            borderRadius: 4,
                            background: 'rgba(34, 197, 94, 0.15)',
                            color: '#22c55e',
                            border: '1px solid rgba(34, 197, 94, 0.3)'
                        }}>
                            LIVE API
                        </span>
                    </div>
                    <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--color-text-primary)' }}>
                        {initialData.counts.pathao} <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--color-text-muted)' }}>parcels</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                        Store: VALLEY CENTIA #75465
                    </div>
                </div>

                {/* In Transit */}
                <div
                    onClick={() => {
                        setStateFilter('in_transit');
                        updateQuery(providerFilter, 'in_transit', searchQuery);
                    }}
                    style={{
                        padding: '14px 16px',
                        background: stateFilter === 'in_transit' ? 'var(--color-bg-elevated)' : 'var(--color-bg-secondary)',
                        border: `1px solid ${stateFilter === 'in_transit' ? 'var(--color-accent)' : 'var(--color-border)'}`,
                        borderRadius: 8,
                        cursor: 'pointer'
                    }}
                >
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 6 }}>
                        In Transit / Shipped
                    </div>
                    <div style={{ fontSize: 22, fontWeight: 800, color: 'var(--color-cyan-text)' }}>
                        {initialData.counts.inTransit} <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--color-text-muted)' }}>on road</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                        Handed over to courier
                    </div>
                </div>

                {/* Pending Pickup */}
                <div
                    onClick={() => {
                        setStateFilter('pending');
                        updateQuery(providerFilter, 'pending', searchQuery);
                    }}
                    style={{
                        padding: '14px 16px',
                        background: stateFilter === 'pending' ? 'var(--color-bg-elevated)' : 'var(--color-bg-secondary)',
                        border: `1px solid ${stateFilter === 'pending' ? 'var(--color-accent)' : 'var(--color-border)'}`,
                        borderRadius: 8,
                        cursor: 'pointer'
                    }}
                >
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 6 }}>
                        Pending Pickup
                    </div>
                    <div style={{ fontSize: 22, fontWeight: 800, color: '#f59e0b' }}>
                        {initialData.counts.pendingPickup} <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--color-text-muted)' }}>parcels</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                        Accepted, waiting for rider
                    </div>
                </div>

                {/* Delivered */}
                <div
                    onClick={() => {
                        setStateFilter('delivered');
                        updateQuery(providerFilter, 'delivered', searchQuery);
                    }}
                    style={{
                        padding: '14px 16px',
                        background: stateFilter === 'delivered' ? 'var(--color-bg-elevated)' : 'var(--color-bg-secondary)',
                        border: `1px solid ${stateFilter === 'delivered' ? 'var(--color-accent)' : 'var(--color-border)'}`,
                        borderRadius: 8,
                        cursor: 'pointer'
                    }}
                >
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 6 }}>
                        Delivered
                    </div>
                    <div style={{ fontSize: 22, fontWeight: 800, color: '#22c55e' }}>
                        {initialData.counts.delivered} <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--color-text-muted)' }}>completed</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                        Successfully received by customer
                    </div>
                </div>

                {/* Returning / Failed */}
                <div
                    onClick={() => {
                        setStateFilter('returning');
                        updateQuery(providerFilter, 'returning', searchQuery);
                    }}
                    style={{
                        padding: '14px 16px',
                        background: stateFilter === 'returning' ? 'var(--color-bg-elevated)' : 'var(--color-bg-secondary)',
                        border: `1px solid ${stateFilter === 'returning' ? 'var(--color-accent)' : 'var(--color-border)'}`,
                        borderRadius: 8,
                        cursor: 'pointer'
                    }}
                >
                    <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-secondary)', marginBottom: 6 }}>
                        Returning / Failed
                    </div>
                    <div style={{ fontSize: 22, fontWeight: 800, color: '#ef4444' }}>
                        {initialData.counts.returning} <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--color-text-muted)' }}>returns</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                        Return in progress or cancelled
                    </div>
                </div>
            </div>

            {/* FILTER & SEARCH TOOLBAR */}
            <div style={{
                background: 'var(--color-bg-secondary)',
                border: '1px solid var(--color-border)',
                borderRadius: 8,
                padding: '12px 16px',
                marginBottom: 16,
                display: 'flex',
                flexDirection: 'column',
                gap: 12
            }}>
                {/* ROW 1: PARTNER SELECTION & SEARCH */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', marginRight: 4 }}>
                            Partner:
                        </span>
                        {[
                            { id: 'all', label: 'All Couriers', count: initialData.counts.all },
                            { id: 'pathao', label: 'Pathao Commerce', count: initialData.counts.pathao },
                            { id: 'steadfast', label: 'Steadfast', count: initialData.counts.steadfast },
                            { id: 'redx', label: 'RedX', count: initialData.counts.redx },
                            { id: 'carrybee', label: 'Carrybee', count: initialData.counts.carrybee },
                        ].map((tab) => (
                            <button
                                key={tab.id}
                                onClick={() => {
                                    setProviderFilter(tab.id as any);
                                    updateQuery(tab.id as any, stateFilter, searchQuery);
                                }}
                                style={{
                                    padding: '5px 10px',
                                    borderRadius: 6,
                                    fontSize: 12,
                                    fontWeight: providerFilter === tab.id ? 700 : 500,
                                    background: providerFilter === tab.id ? 'var(--color-accent)' : 'var(--color-bg-tertiary)',
                                    color: providerFilter === tab.id ? '#000' : 'var(--color-text-secondary)',
                                    border: '1px solid var(--color-border)',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 5
                                }}
                            >
                                <span>{tab.label}</span>
                                <span style={{
                                    fontSize: 10,
                                    padding: '1px 5px',
                                    borderRadius: 4,
                                    background: providerFilter === tab.id ? 'rgba(0,0,0,0.2)' : 'var(--color-bg-elevated)',
                                    color: providerFilter === tab.id ? '#000' : 'var(--color-text-muted)'
                                }}>
                                    {tab.count}
                                </span>
                            </button>
                        ))}
                    </div>

                    {/* SEARCH FORM */}
                    <form onSubmit={handleSearchSubmit} style={{ display: 'flex', alignItems: 'center', position: 'relative', minWidth: 260 }}>
                        <Search size={14} color="var(--color-text-muted)" style={{ position: 'absolute', left: 10 }} />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search product, order #, phone..."
                            style={{
                                width: '100%',
                                padding: '6px 12px 6px 30px',
                                background: 'var(--color-bg-tertiary)',
                                border: '1px solid var(--color-border)',
                                borderRadius: 6,
                                color: 'var(--color-text-primary)',
                                fontSize: 12
                            }}
                        />
                    </form>
                </div>

                {/* ROW 2: STATUS FILTER PILLS */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', marginRight: 4 }}>
                        Status:
                    </span>
                    {[
                        { id: 'all', label: 'All', count: initialData.counts.all },
                        { id: 'pending', label: 'Pending Pickup', count: initialData.counts.pendingPickup },
                        { id: 'in_transit', label: 'In Transit', count: initialData.counts.inTransit },
                        { id: 'delivered', label: 'Delivered', count: initialData.counts.delivered },
                        { id: 'returning', label: 'Returning', count: initialData.counts.returning },
                        { id: 'review', label: 'Needs Review', count: initialData.counts.needsReview },
                    ].map((pill) => (
                        <button
                            key={pill.id}
                            onClick={() => {
                                setStateFilter(pill.id as any);
                                updateQuery(providerFilter, pill.id as any, searchQuery);
                            }}
                            style={{
                                padding: '4px 10px',
                                borderRadius: 6,
                                fontSize: 11,
                                fontWeight: stateFilter === pill.id ? 700 : 500,
                                background: stateFilter === pill.id ? 'var(--color-bg-elevated)' : 'transparent',
                                color: stateFilter === pill.id ? 'var(--color-accent)' : 'var(--color-text-muted)',
                                border: `1px solid ${stateFilter === pill.id ? 'var(--color-accent)' : 'var(--color-border)'}`,
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 4
                            }}
                        >
                            <span>{pill.label}</span>
                            <span style={{ fontSize: 10, opacity: 0.8 }}>({pill.count})</span>
                        </button>
                    ))}
                </div>
            </div>

            {/* PROFESSIONAL TABLE */}
            <div style={{
                background: 'var(--color-bg-secondary)',
                border: '1px solid var(--color-border)',
                borderRadius: 8,
                overflow: 'hidden'
            }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 12 }}>
                    <thead>
                        <tr style={{
                            background: 'var(--color-bg-tertiary)',
                            borderBottom: '1px solid var(--color-border)',
                            fontSize: 11,
                            fontWeight: 700,
                            color: 'var(--color-text-muted)',
                            textTransform: 'uppercase',
                            letterSpacing: '0.5px'
                        }}>
                            <th style={{ width: 38, padding: '10px 8px', textAlign: 'center' }}>
                                <input
                                    type="checkbox"
                                    checked={initialData.shipments.length > 0 && selectedIds.length === initialData.shipments.length}
                                    onChange={toggleSelectAll}
                                    style={{ cursor: 'pointer', accentColor: 'var(--color-accent)' }}
                                />
                            </th>
                            <th style={{ width: 34, padding: '10px 6px', textAlign: 'center' }}>SL</th>
                            <th style={{ width: 140, padding: '10px 8px' }}>ACTIONS</th>
                            <th style={{ width: 140, padding: '10px 8px' }}>ORDER</th>
                            <th style={{ padding: '10px 8px', minWidth: 220 }}>PRODUCT(S) IN PARCEL</th>
                            <th style={{ width: 190, padding: '10px 8px' }}>CUSTOMER & CITY</th>
                            <th style={{ width: 190, padding: '10px 8px' }}>COURIER & CONSIGNMENT</th>
                            <th style={{ width: 150, padding: '10px 8px' }}>LIVE COURIER STATE</th>
                            <th style={{ width: 110, padding: '10px 12px', textAlign: 'right' }}>COD / FEE</th>
                        </tr>
                    </thead>
                    <tbody>
                        {initialData.shipments.length === 0 ? (
                            <tr>
                                <td colSpan={9} style={{ padding: '60px 20px', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                    <Package size={36} color="var(--color-border-hover)" style={{ marginBottom: 12, display: 'inline-block' }} />
                                    <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)', marginBottom: 4 }}>
                                        No Shipments Found
                                    </div>
                                    <p style={{ fontSize: 12, margin: 0 }}>
                                        No orders match your selected delivery partner or state filter.
                                    </p>
                                </td>
                            </tr>
                        ) : (
                            initialData.shipments.map((shipment, idx) => {
                                const isSelected = selectedIds.includes(shipment.orderId);
                                const isRowSyncing = syncingOrderId === shipment.orderId;
                                const badge = getCourierStatusBadge(shipment.courier.rawStatus || shipment.courier.status);
                                const BadgeIcon = badge.icon;
                                const slNumber = (initialData.page - 1) * (initialParams.limit || 25) + idx + 1;

                                return (
                                    <tr
                                        key={shipment.orderId}
                                        style={{
                                            borderBottom: '1px solid var(--color-border)',
                                            background: isSelected ? 'var(--color-accent-glow)' : 'transparent',
                                            transition: 'background 0.15s ease'
                                        }}
                                    >
                                        {/* 1. Checkbox */}
                                        <td style={{ padding: '10px 8px', textAlign: 'center' }}>
                                            <input
                                                type="checkbox"
                                                checked={isSelected}
                                                onChange={() => toggleSelectOne(shipment.orderId)}
                                                style={{ cursor: 'pointer', accentColor: 'var(--color-accent)' }}
                                            />
                                        </td>

                                        {/* 2. SL */}
                                        <td style={{ padding: '10px 6px', textAlign: 'center', fontSize: 11, color: 'var(--color-text-muted)' }}>
                                            {slNumber}
                                        </td>

                                        {/* 3. Actions */}
                                        <td style={{ padding: '10px 8px' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                <button
                                                    onClick={() => handleSyncOrder(shipment.orderId)}
                                                    disabled={isRowSyncing || !shipment.courier.consignmentId}
                                                    title="Sync latest live status from courier API"
                                                    style={{
                                                        padding: '4px 8px',
                                                        background: 'rgba(201, 169, 110, 0.12)',
                                                        color: 'var(--color-accent)',
                                                        border: '1px solid rgba(201, 169, 110, 0.3)',
                                                        borderRadius: 4,
                                                        fontSize: 11,
                                                        fontWeight: 700,
                                                        cursor: shipment.courier.consignmentId ? 'pointer' : 'not-allowed',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: 4,
                                                        opacity: !shipment.courier.consignmentId ? 0.4 : 1
                                                    }}
                                                >
                                                    <Zap size={11} className={isRowSyncing ? 'animate-spin' : ''} />
                                                    <span>Sync</span>
                                                </button>

                                                <button
                                                    onClick={() => handleInspectRaw(shipment.orderId)}
                                                    title="Inspect live raw JSON response from courier"
                                                    style={{
                                                        padding: '4px 8px',
                                                        background: 'var(--color-bg-tertiary)',
                                                        color: 'var(--color-text-secondary)',
                                                        border: '1px solid var(--color-border)',
                                                        borderRadius: 4,
                                                        fontSize: 11,
                                                        fontWeight: 600,
                                                        cursor: 'pointer',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: 4
                                                    }}
                                                >
                                                    <Code size={11} />
                                                    <span>Inspect</span>
                                                </button>
                                            </div>
                                        </td>

                                        {/* 4. Order info */}
                                        <td style={{ padding: '10px 8px' }}>
                                            <Link
                                                href={`/admin/orders/${shipment.orderId}`}
                                                style={{
                                                    color: 'var(--color-text-primary)',
                                                    fontWeight: 700,
                                                    textDecoration: 'none',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: 3
                                                }}
                                            >
                                                #{shipment.orderNumber}
                                                <ArrowUpRight size={11} color="var(--color-text-muted)" />
                                            </Link>
                                            <div style={{ marginTop: 2 }}>
                                                <span style={{
                                                    fontSize: 10,
                                                    fontWeight: 700,
                                                    textTransform: 'uppercase',
                                                    padding: '1px 5px',
                                                    borderRadius: 3,
                                                    background: 'var(--color-bg-elevated)',
                                                    color: 'var(--color-text-secondary)'
                                                }}>
                                                    {shipment.orderStatus}
                                                </span>
                                            </div>
                                        </td>

                                        {/* 5. Products In Parcel */}
                                        <td style={{ padding: '10px 8px' }}>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                                {shipment.products.slice(0, 2).map((prod, pIdx) => (
                                                    <div key={pIdx} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                                        <div style={{
                                                            width: 28,
                                                            height: 28,
                                                            borderRadius: 4,
                                                            background: 'var(--color-bg-tertiary)',
                                                            border: '1px solid var(--color-border)',
                                                            overflow: 'hidden',
                                                            flexShrink: 0,
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center'
                                                        }}>
                                                            {prod.image ? (
                                                                <img
                                                                    src={prod.image}
                                                                    alt={prod.name}
                                                                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                                                />
                                                            ) : (
                                                                <Package size={14} color="var(--color-text-muted)" />
                                                            )}
                                                        </div>
                                                        <div style={{ minWidth: 0 }}>
                                                            <div style={{
                                                                fontSize: 12,
                                                                fontWeight: 600,
                                                                color: 'var(--color-text-primary)',
                                                                whiteSpace: 'nowrap',
                                                                overflow: 'hidden',
                                                                textOverflow: 'ellipsis',
                                                                maxWidth: 220
                                                            }}>
                                                                {prod.name}
                                                            </div>
                                                            <div style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>
                                                                Qty: <strong style={{ color: 'var(--color-text-secondary)' }}>{prod.quantity}</strong>
                                                                {prod.size ? ` • ${prod.size}` : ''}
                                                                {` • ৳${prod.totalPrice}`}
                                                            </div>
                                                        </div>
                                                    </div>
                                                ))}

                                                {shipment.products.length > 2 && (
                                                    <div style={{ fontSize: 10, color: 'var(--color-text-muted)', paddingLeft: 36 }}>
                                                        +{shipment.products.length - 2} more item(s)
                                                    </div>
                                                )}
                                            </div>
                                        </td>

                                        {/* 6. Customer & City */}
                                        <td style={{ padding: '10px 8px' }}>
                                            <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>
                                                {shipment.customer.name || 'Customer'}
                                            </div>
                                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>
                                                <a
                                                    href={`tel:${shipment.customer.phone}`}
                                                    style={{ color: 'inherit', textDecoration: 'none' }}
                                                >
                                                    {shipment.customer.phone || '—'}
                                                </a>
                                            </div>
                                            <div style={{ fontSize: 10, color: 'var(--color-text-muted)', marginTop: 2 }}>
                                                📍 {shipment.customer.city || 'Dhaka'}
                                            </div>
                                        </td>

                                        {/* 7. Courier & Consignment */}
                                        <td style={{ padding: '10px 8px' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                                                <span style={{
                                                    fontSize: 10,
                                                    fontWeight: 800,
                                                    textTransform: 'uppercase',
                                                    padding: '2px 6px',
                                                    borderRadius: 4,
                                                    background: shipment.courier.provider === 'pathao' ? 'rgba(239, 68, 68, 0.12)' : 'rgba(34, 197, 94, 0.12)',
                                                    color: shipment.courier.provider === 'pathao' ? '#ef4444' : '#22c55e',
                                                    border: `1px solid ${shipment.courier.provider === 'pathao' ? 'rgba(239, 68, 68, 0.25)' : 'rgba(34, 197, 94, 0.25)'}`
                                                }}>
                                                    {shipment.courier.provider === 'pathao' ? 'Pathao Commerce' : (shipment.courier.provider || 'Unassigned')}
                                                </span>
                                            </div>

                                            {shipment.courier.consignmentId ? (
                                                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                                    {(shipment.courier.trackingUrl || shipment.courier.provider === 'pathao') ? (
                                                        <a
                                                            href={shipment.courier.trackingUrl || `https://pathao.com/courier/tracking/?consignment_id=${shipment.courier.consignmentId}`}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            style={{
                                                                fontSize: 11,
                                                                fontFamily: 'monospace',
                                                                color: 'var(--color-accent)',
                                                                textDecoration: 'none',
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                gap: 3
                                                            }}
                                                        >
                                                            {shipment.courier.consignmentId}
                                                            <ExternalLink size={10} />
                                                        </a>
                                                    ) : (
                                                        <span style={{ fontSize: 11, fontFamily: 'monospace', color: 'var(--color-text-secondary)' }}>
                                                            {shipment.courier.consignmentId}
                                                        </span>
                                                    )}
                                                </div>
                                            ) : (
                                                <span style={{ fontSize: 11, color: 'var(--color-text-muted)', fontStyle: 'italic' }}>
                                                    Not booked yet
                                                </span>
                                            )}
                                        </td>

                                        {/* 8. Live Courier State */}
                                        <td style={{ padding: '10px 8px' }}>
                                            <div style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: 5,
                                                padding: '3px 8px',
                                                borderRadius: 4,
                                                background: badge.bg,
                                                border: `1px solid ${badge.border}`,
                                                color: badge.color,
                                                fontSize: 11,
                                                fontWeight: 700
                                            }}>
                                                <BadgeIcon size={12} />
                                                <span>{shipment.courier.rawStatus || badge.label}</span>
                                            </div>

                                            <div style={{ fontSize: 10, color: 'var(--color-text-muted)', marginTop: 4, display: 'flex', alignItems: 'center', gap: 3 }}>
                                                <Clock size={10} />
                                                {shipment.courier.lastSyncedAt ? (
                                                    <span>{new Date(shipment.courier.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                                ) : (
                                                    <span>Not synced</span>
                                                )}
                                            </div>
                                        </td>

                                        {/* 9. COD / Fee */}
                                        <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                                            <div style={{ fontWeight: 800, color: 'var(--color-text-primary)' }}>
                                                ৳{shipment.totalAmount.toLocaleString()}
                                            </div>
                                            <div style={{ fontSize: 10, color: 'var(--color-text-muted)', marginTop: 2 }}>
                                                Fee: {shipment.courier.courierCharge != null ? `৳${shipment.courier.courierCharge}` : '—'}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>

            {(() => {
                const limit = initialParams.limit || 25;
                const totalPages = Math.max(1, Math.ceil(initialData.total / limit));
                if (totalPages <= 1) return null;
                return (
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginTop: 16,
                        padding: '12px 16px',
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--color-bg-secondary)',
                        border: '1px solid var(--color-border)',
                        fontSize: 13,
                    }}>
                        <span style={{ color: 'var(--color-text-muted)' }}>
                            Page <strong>{initialData.page}</strong> of <strong>{totalPages}</strong> ({initialData.total} shipments)
                        </span>
                        <div style={{ display: 'flex', gap: 8 }}>
                            <button
                                disabled={initialData.page <= 1 || isPending}
                                onClick={() => updateQuery(providerFilter, stateFilter, searchQuery, initialData.page - 1)}
                                style={{
                                    padding: '6px 12px',
                                    borderRadius: 6,
                                    border: '1px solid var(--color-border)',
                                    background: 'var(--color-bg-tertiary)',
                                    color: 'var(--color-text-primary)',
                                    cursor: initialData.page <= 1 ? 'not-allowed' : 'pointer',
                                    opacity: initialData.page <= 1 ? 0.5 : 1,
                                    fontSize: 12,
                                    fontWeight: 600,
                                }}
                            >
                                Previous
                            </button>
                            <button
                                disabled={initialData.page >= totalPages || isPending}
                                onClick={() => updateQuery(providerFilter, stateFilter, searchQuery, initialData.page + 1)}
                                style={{
                                    padding: '6px 12px',
                                    borderRadius: 6,
                                    border: '1px solid var(--color-border)',
                                    background: 'var(--color-bg-tertiary)',
                                    color: 'var(--color-text-primary)',
                                    cursor: initialData.page >= totalPages ? 'not-allowed' : 'pointer',
                                    opacity: initialData.page >= totalPages ? 0.5 : 1,
                                    fontSize: 12,
                                    fontWeight: 600,
                                }}
                            >
                                Next
                            </button>
                        </div>
                    </div>
                );
            })()}

            {/* LIVE INSPECT RAW MODAL */}
            {inspectModalOpen && (
                <div style={{
                    position: 'fixed',
                    inset: 0,
                    zIndex: 9999,
                    background: 'rgba(0,0,0,0.7)',
                    backdropFilter: 'blur(4px)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: 16
                }}>
                    <div style={{
                        background: 'var(--color-bg-secondary)',
                        border: '1px solid var(--color-border)',
                        borderRadius: 10,
                        width: '100%',
                        maxWidth: 680,
                        maxHeight: '90vh',
                        display: 'flex',
                        flexDirection: 'column',
                        overflow: 'hidden',
                        boxShadow: '0 20px 50px rgba(0,0,0,0.8)'
                    }}>
                        {/* MODAL HEADER */}
                        <div style={{
                            padding: '14px 18px',
                            borderBottom: '1px solid var(--color-border)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between'
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <Code size={16} color="var(--color-accent)" />
                                <div>
                                    <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                        Live Courier API Payload
                                    </div>
                                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                        Order #{inspectData?.orderNumber} • Consignment: {inspectData?.consignmentId}
                                    </div>
                                </div>
                            </div>
                            <button
                                onClick={() => setInspectModalOpen(false)}
                                style={{ background: 'transparent', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer' }}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        {/* MODAL BODY */}
                        <div style={{ padding: 16, overflow: 'auto', flex: 1 }}>
                            {inspectLoading ? (
                                <div style={{ padding: '60px 0', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                    <RefreshCw size={24} className="animate-spin" color="var(--color-accent)" style={{ margin: '0 auto 12px' }} />
                                    <div>Connecting to delivery partner API...</div>
                                </div>
                            ) : inspectData?.error ? (
                                <div style={{
                                    padding: 14,
                                    borderRadius: 6,
                                    background: 'var(--color-danger-bg)',
                                    border: '1px solid rgba(239, 68, 68, 0.3)',
                                    color: 'var(--color-danger-text)',
                                    fontSize: 12
                                }}>
                                    <strong>Query Error:</strong> {inspectData.error}
                                </div>
                            ) : (
                                <>
                                    {/* SUMMARY STRIP */}
                                    <div style={{
                                        display: 'grid',
                                        gridTemplateColumns: 'repeat(4, 1fr)',
                                        gap: 8,
                                        marginBottom: 12
                                    }}>
                                        <div style={{ padding: 8, background: 'var(--color-bg-tertiary)', borderRadius: 6, border: '1px solid var(--color-border)' }}>
                                            <div style={{ fontSize: 9, textTransform: 'uppercase', color: 'var(--color-text-muted)', fontWeight: 700 }}>Partner</div>
                                            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-primary)', marginTop: 2, textTransform: 'capitalize' }}>
                                                {inspectData?.provider || 'Pathao'}
                                            </div>
                                        </div>
                                        <div style={{ padding: 8, background: 'var(--color-bg-tertiary)', borderRadius: 6, border: '1px solid var(--color-border)' }}>
                                            <div style={{ fontSize: 9, textTransform: 'uppercase', color: 'var(--color-text-muted)', fontWeight: 700 }}>HTTP Status</div>
                                            <div style={{ fontSize: 12, fontWeight: 700, color: '#22c55e', marginTop: 2 }}>
                                                {inspectData?.statusCode || 200} OK
                                            </div>
                                        </div>
                                        <div style={{ padding: 8, background: 'var(--color-bg-tertiary)', borderRadius: 6, border: '1px solid var(--color-border)' }}>
                                            <div style={{ fontSize: 9, textTransform: 'uppercase', color: 'var(--color-text-muted)', fontWeight: 700 }}>Latency</div>
                                            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-primary)', marginTop: 2 }}>
                                                {inspectData?.latencyMs || 45}ms
                                            </div>
                                        </div>
                                        <div style={{ padding: 8, background: 'var(--color-bg-tertiary)', borderRadius: 6, border: '1px solid var(--color-border)' }}>
                                            <div style={{ fontSize: 9, textTransform: 'uppercase', color: 'var(--color-text-muted)', fontWeight: 700 }}>Live State</div>
                                            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-accent)', marginTop: 2 }}>
                                                {inspectData?.parsedSummary?.orderStatus || 'Unknown'}
                                            </div>
                                        </div>
                                    </div>

                                    {/* RAW JSON VIEWER */}
                                    <div style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        fontSize: 11,
                                        color: 'var(--color-text-muted)',
                                        marginBottom: 6
                                    }}>
                                        <span style={{ fontFamily: 'monospace' }}>{inspectData?.endpoint}</span>
                                        <button
                                            onClick={() => copyToClipboard(JSON.stringify(inspectData?.rawResponse, null, 2))}
                                            style={{
                                                background: 'transparent',
                                                border: 'none',
                                                color: 'var(--color-accent)',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: 4
                                            }}
                                        >
                                            {copiedRaw ? <Check size={12} /> : <Copy size={12} />}
                                            <span>{copiedRaw ? 'Copied' : 'Copy Payload'}</span>
                                        </button>
                                    </div>

                                    <pre style={{
                                        margin: 0,
                                        padding: 12,
                                        background: 'var(--color-bg-tertiary)',
                                        border: '1px solid var(--color-border)',
                                        borderRadius: 6,
                                        fontFamily: 'monospace',
                                        fontSize: 11,
                                        color: 'var(--color-text-primary)',
                                        maxHeight: 280,
                                        overflow: 'auto'
                                    }}>
                                        {JSON.stringify(inspectData?.rawResponse, null, 2)}
                                    </pre>
                                </>
                            )}
                        </div>

                        {/* MODAL FOOTER */}
                        <div style={{
                            padding: '12px 18px',
                            borderTop: '1px solid var(--color-border)',
                            display: 'flex',
                            justifyContent: 'flex-end'
                        }}>
                            <button
                                onClick={() => setInspectModalOpen(false)}
                                style={{
                                    padding: '6px 14px',
                                    background: 'var(--color-bg-elevated)',
                                    color: 'var(--color-text-primary)',
                                    border: '1px solid var(--color-border)',
                                    borderRadius: 6,
                                    fontSize: 12,
                                    fontWeight: 600,
                                    cursor: 'pointer'
                                }}
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
