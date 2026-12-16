'use client';

import React, { useState, useEffect, useRef, useTransition, useCallback } from 'react';
import Link from 'next/link';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import {
    Search, Plus, RotateCcw, Copy, Check, Printer, Edit3, Trash2,
    Clock, History, UserCheck, ShieldAlert, CheckCircle2, AlertCircle,
    ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight,
    X, Loader2, Sparkles, Truck, Package, MessageCircle,
    Calendar, RefreshCw, ExternalLink, AlertTriangle,
    Users, UserPlus, ToggleLeft, ToggleRight, MessageSquare,
    PhoneCall, CalendarClock, PhoneForwarded, QrCode, Zap
} from 'lucide-react';
import {
    AdminOrderListItem, GetOrdersListResult, bulkUpdateStatus, bulkAssign,
    bulkSoftDelete, getCourierAvailability, bulkBookCourier,
    syncCourierStatus, recomputeOrderFraudScore, resolvePathaoLocations,
    BulkBookingResult, getOmsAgents, addOmsAgent, toggleOmsAgentActive,
    assignOrders, unassignOrders, autoAssignOrders, getAdminUsersList,
    recordOrderActivity, OmsAgentDto,
    scheduleOrderFollowUp, completeOrderFollowUp, cancelOrderFollowUp,
    bulkScheduleFollowUp, FollowUpSummary,
    getMultiCourierReportAction, quickBlockOrderEntityAction,
    oneClickPathaoBookAction, updateOrderStatus,
    undoOrderStatus, bulkUndoOrderStatus
} from '@/lib/db/omsQueries';
import type { StatusUndoDescriptor } from '@/lib/constants/statusUndo';
import { StatusUndoToast } from '@/components/admin/StatusUndoToast';
import { VALID_ORDER_TRANSITIONS } from '@/lib/constants/orderTransitions';
import { MultiCourierReport } from '@/lib/fraud/multiCourier';
import { useSharedOrderEvents } from '@/lib/OrderEventsContext';

function formatStatusLabel(status: string): string {
    return (status || 'pending')
        .split('_')
        .map(w => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
}

// ============================================================================
// STATUS TABS CONFIGURATION (15 Tabs)
// ============================================================================

interface StatusTabDef {
    key: string;
    label: string;
    icon: React.ComponentType<{ size?: number; style?: React.CSSProperties }>;
    color: string;
}

const STATUS_TABS: StatusTabDef[] = [
    { key: 'all', label: 'All Order', icon: Package, color: 'var(--color-accent)' },
    { key: 'pending', label: 'Pending', icon: Clock, color: '#f59e0b' },
    { key: 'incomplete', label: 'Incomplete', icon: AlertCircle, color: '#10b981' },
    { key: 'on_hold', label: 'On Hold', icon: Clock, color: '#f97316' },
    { key: 'scheduled', label: 'Scheduled', icon: Calendar, color: '#06b6d4' },
    { key: 'confirmed', label: 'Confirmed', icon: CheckCircle2, color: '#3b82f6' },
    { key: 'cancelled', label: 'Cancelled', icon: ShieldAlert, color: '#ef4444' },
    { key: 'processing', label: 'Processing', icon: RefreshCw, color: '#14b8a6' },
    { key: 'shipped', label: 'Shipped', icon: Truck, color: '#6366f1' },
    { key: 'courier_hold', label: 'Courier Hold', icon: Truck, color: '#8b5cf6' },
    { key: 'delivered', label: 'Delivered', icon: CheckCircle2, color: '#22c55e' },
    { key: 'partial_delivered', label: 'Partial Delivered', icon: CheckCircle2, color: '#10b981' },
    { key: 'partial_return', label: 'Partial Return', icon: RotateCcw, color: '#e11d48' },
    { key: 'paid_return', label: 'Paid Return', icon: RotateCcw, color: '#db2777' },
    { key: 'returning', label: 'Returning', icon: RotateCcw, color: '#f43f5e' },
    { key: 'return_received', label: 'Return Received', icon: CheckCircle2, color: '#e11d48' },
    { key: 'return_missing', label: 'Return Missing', icon: AlertCircle, color: '#be123c' },
];

// Helper: Normalize Bangladesh WhatsApp number
function getWhatsAppUrl(phone: string | null | undefined): string | null {
    if (!phone) return null;
    let clean = phone.replace(/\D/g, '');
    if (clean.startsWith('880')) {
        // already has country code
    } else if (clean.startsWith('0')) {
        clean = '88' + clean;
    } else if (clean.length === 10) {
        clean = '880' + clean;
    }
    return `https://wa.me/${clean}`;
}

// ============================================================================
// COMPONENT PROPS
// ============================================================================

interface OrdersCommandCenterClientProps {
    initialData: GetOrdersListResult;
    initialCounts: Record<string, number>;
    productsList: { id: string; name: string; sku: string }[];
    staffList: { id: string; name: string; email: string }[];
    initialFollowUpSummary?: FollowUpSummary;
}

export default function OrdersCommandCenterClient({
    initialData,
    initialCounts,
    productsList,
    staffList,
    initialFollowUpSummary,
}: OrdersCommandCenterClientProps) {
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const [isPending, startTransition] = useTransition();

    // Data state initialized from server props (synced on router.refresh())
    const [orders, setOrders] = useState<AdminOrderListItem[]>(initialData.rows);
    const counts = initialCounts;
    const total = initialData.total;
    const totalPages = initialData.pages;

    useEffect(() => {
        setOrders(initialData.rows);
    }, [initialData.rows]);

    // Active URL parameters
    const activeStatus = searchParams.get('status') || 'all';
    const activeSearch = searchParams.get('search') || '';
    const activeProductId = searchParams.get('productId') || 'all';
    const activeSource = searchParams.get('source') || 'all';
    const activeCourierStatus = searchParams.get('courierStatus') || 'all';
    const activeAssignedTo = searchParams.get('assignedTo') || 'all';
    const activeDatePreset = searchParams.get('datePreset') || 'all';
    const activeSort = searchParams.get('sort') || 'date_desc';
    const activeFollowUpFilter = searchParams.get('followUpFilter') || 'all';
    const activePage = Number(searchParams.get('page')) || 1;
    const activeLimit = Number(searchParams.get('limit')) || 25;

    const [followUpSummary, setFollowUpSummary] = useState<FollowUpSummary>(
        initialFollowUpSummary || { overdue: 0, dueToday: 0, totalPending: 0, onHoldWithoutCallback: 0 }
    );

    useEffect(() => {
        if (initialFollowUpSummary) {
            setFollowUpSummary(initialFollowUpSummary);
        }
    }, [initialFollowUpSummary]);

    // Callback Reminder Modal state
    const [callbackModalOpen, setCallbackModalOpen] = useState(false);
    const [callbackOrder, setCallbackOrder] = useState<AdminOrderListItem | null>(null);
    const [isBulkCallback, setIsBulkCallback] = useState(false);
    const [callbackScheduledAt, setCallbackScheduledAt] = useState('');
    const [callbackNote, setCallbackNote] = useState('');
    const [callbackChangeStatus, setCallbackChangeStatus] = useState<'on_hold' | 'scheduled' | ''>('');
    const [callbackResolution, setCallbackResolution] = useState('');
    const [callbackLoading, setCallbackLoading] = useState(false);

    // Real-time events hook
    const { newOrdersCount, resetNewOrdersCount } = useSharedOrderEvents();

    // Staff Agent management state
    const [agents, setAgents] = useState<OmsAgentDto[]>([]);
    const [showAgentWorkload, setShowAgentWorkload] = useState(false);
    const [agentModalOpen, setAgentModalOpen] = useState(false);
    const [adminUsers, setAdminUsers] = useState<{ id: string; name: string; email: string }[]>([]);
    const [selectedAdminUserId, setSelectedAdminUserId] = useState('');
    const [agentCapacityInput, setAgentCapacityInput] = useState(50);
    const [autoAssigning, setAutoAssigning] = useState(false);

    const loadAgents = useCallback(async () => {
        try {
            const ags = await getOmsAgents();
            setAgents(ags);
        } catch (err) {
            console.error('Failed to load agents:', err);
        }
    }, []);

    useEffect(() => {
        loadAgents();
    }, [loadAgents]);

    const handleOpenAgentModal = async () => {
        setAgentModalOpen(true);
        try {
            const users = await getAdminUsersList();
            setAdminUsers(users);
            if (users.length > 0 && !selectedAdminUserId) {
                setSelectedAdminUserId(users[0].id);
            }
        } catch (err) {
            console.error('Failed to load admin users:', err);
        }
    };

    const handleAddAgent = async () => {
        if (!selectedAdminUserId) return;
        const targetUser = adminUsers.find(u => u.id === selectedAdminUserId);
        if (!targetUser) return;

        try {
            const res = await addOmsAgent(selectedAdminUserId, targetUser.name, targetUser.email, agentCapacityInput);
            if (res.success) {
                showToast('ok', `Agent ${targetUser.name} added successfully.`);
                await loadAgents();
            } else {
                showToast('err', res.error || 'Failed to add agent.');
            }
        } catch (err) {
            showToast('err', err instanceof Error ? err.message : 'Error adding agent');
        }
    };

    const handleToggleAgent = async (agentId: string, currentActive: boolean) => {
        try {
            const res = await toggleOmsAgentActive(agentId, !currentActive);
            if (res.success) {
                showToast('ok', `Agent status updated.`);
                await loadAgents();
            } else {
                showToast('err', res.error || 'Failed to toggle agent');
            }
        } catch (err) {
            showToast('err', err instanceof Error ? err.message : 'Error toggling agent');
        }
    };

    const handleAutoAssign = async () => {
        setAutoAssigning(true);
        try {
            const target = selectedIds.length > 0 ? selectedIds : 'all_unassigned';
            const res = await autoAssignOrders(target);
            if (res.success) {
                showToast('ok', `Auto-assigned ${res.count} order(s) successfully.`);
                setSelectedIds([]);
                router.refresh();
                await loadAgents();
            } else {
                showToast('err', res.error || 'Auto-assign failed.');
            }
        } catch (err) {
            showToast('err', err instanceof Error ? err.message : 'Error during auto-assign');
        } finally {
            setAutoAssigning(false);
        }
    };

    const handleUnassignSelected = async () => {
        if (selectedIds.length === 0) return;
        setActionLoading(true);
        try {
            const res = await unassignOrders(selectedIds);
            showToast('ok', `Unassigned ${res.count} order(s).`);
            setSelectedIds([]);
            router.refresh();
            await loadAgents();
        } catch (err) {
            showToast('err', err instanceof Error ? err.message : 'Error unassigning');
        } finally {
            setActionLoading(false);
        }
    };

    // Local filter state
    const [searchInput, setSearchInput] = useState(activeSearch);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);

    // Copy indicator state
    const [copiedKey, setCopiedKey] = useState<string | null>(null);

    // Modals & Drawers state
    const [historyOrder, setHistoryOrder] = useState<AdminOrderListItem | null>(null);
    const [fraudPopoverOrder, setFraudPopoverOrder] = useState<AdminOrderListItem | null>(null);
    const [multiCourierReport, setMultiCourierReport] = useState<MultiCourierReport | null>(null);
    const [loadingMultiCourier, setLoadingMultiCourier] = useState(false);
    const [quickBlockingPhone, setQuickBlockingPhone] = useState(false);
    const [moreProductsOrder, setMoreProductsOrder] = useState<AdminOrderListItem | null>(null);

    // Bulk action dialogs
    const [statusModalOpen, setStatusModalOpen] = useState(false);
    const [targetStatus, setTargetStatus] = useState('confirmed');
    const [targetStatusNote, setTargetStatusNote] = useState('');
    const [assignModalOpen, setAssignModalOpen] = useState(false);
    const [targetStaffId, setTargetStaffId] = useState('');
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
    const [singleDeleteId, setSingleDeleteId] = useState<string | null>(null);
    const [actionLoading, setActionLoading] = useState(false);

    // Courier booking & sync modal states
    const [courierModalOpen, setCourierModalOpen] = useState(false);
    const [courierModalProvider, setCourierModalProvider] = useState<'steadfast' | 'pathao' | 'redx' | 'carrybee'>('steadfast');
    const [courierTargetIds, setCourierTargetIds] = useState<string[]>([]);
    const [courierAvail, setCourierAvail] = useState<Record<string, { status?: string; environment?: string | null; isAvailable?: boolean }>>({
        steadfast: { status: 'mock', environment: 'mock', isAvailable: true },
        pathao: { status: 'mock', environment: 'mock', isAvailable: true },
        redx: { status: 'mock', environment: 'mock', isAvailable: true },
        carrybee: { status: 'mock', environment: 'mock', isAvailable: true },
    });
    const [pathaoLocations, setPathaoLocations] = useState<{
        cities: Array<{ city_id: number; city_name: string }>;
        zones: Record<number, Array<{ zone_id: number; zone_name: string; city_id: number }>>;
    } | null>(null);
    const [pathaoStoreId, setPathaoStoreId] = useState<string>('');
    const [pathaoCityId, setPathaoCityId] = useState<number>(1);
    const [pathaoZoneId, setPathaoZoneId] = useState<number>(101);
    const [courierSpecialNote, setCourierSpecialNote] = useState('');
    const [courierItemDesc, setCourierItemDesc] = useState('');
    const [bookingResults, setBookingResults] = useState<BulkBookingResult | null>(null);
    const [bookingInProgress, setBookingInProgress] = useState(false);
    const [syncInProgress, setSyncInProgress] = useState(false);
    const [oneClickBookingId, setOneClickBookingId] = useState<string | null>(null);
    const [recomputingFraudId, setRecomputingFraudId] = useState<string | null>(null);
    const [updatingRowId, setUpdatingRowId] = useState<string | null>(null);
    const [paidReturnSyncing, setPaidReturnSyncing] = useState(false);
    const [paidReturnSyncMeta, setPaidReturnSyncMeta] = useState<{
        syncedCount: number;
        updatedCount: number;
        paidReturnCount: number;
        pathaoConnected: boolean;
        environment: string;
        syncedAt: string;
    } | null>(null);
    const autoSyncedPaidReturnRef = useRef(false);

    // Toast flash
    const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
    const [undoItems, setUndoItems] = useState<StatusUndoDescriptor[]>([]);
    const [undoLoading, setUndoLoading] = useState(false);
    const showToast = (type: 'ok' | 'err', text: string) => {
        setToast({ type, text });
        setTimeout(() => setToast(null), 4000);
    };

    const handleUndoStatus = async () => {
        if (undoItems.length === 0 || undoLoading) return;
        setUndoLoading(true);
        try {
            if (undoItems.length === 1) {
                const item = undoItems[0];
                const res = await undoOrderStatus(
                    item.orderId,
                    item.newStatus,
                    item.previousStatus,
                    item.historyEntryId
                );
                if (res.error) {
                    showToast('err', res.error);
                } else {
                    setOrders(prev =>
                        prev.map(o => o.id === item.orderId ? { ...o, status: item.previousStatus } : o)
                    );
                    showToast('ok', `Order #${item.orderNumber} restored to ${formatStatusLabel(item.previousStatus)}.`);
                    router.refresh();
                }
            } else {
                const res = await bulkUndoOrderStatus(
                    undoItems.map(item => ({
                        orderId: item.orderId,
                        expectedNewStatus: item.newStatus,
                        previousStatus: item.previousStatus,
                        historyEntryId: item.historyEntryId,
                    }))
                );
                if (res.restored.length > 0) {
                    const prevByOrderId = new Map(undoItems.map(item => [item.orderId, item.previousStatus]));
                    setOrders(prev =>
                        prev.map(o => prevByOrderId.has(o.id) && res.restored.includes(o.id)
                            ? { ...o, status: prevByOrderId.get(o.id)! }
                            : o)
                    );
                    router.refresh();
                }
                if (res.failed.length > 0) {
                    showToast('err', `Restored ${res.restored.length}, failed on ${res.failed.length}: ${res.failed[0].error}`);
                } else {
                    showToast('ok', `Restored ${res.restored.length} orders to their previous status.`);
                }
            }
            setUndoItems([]);
        } catch (err: unknown) {
            showToast('err', err instanceof Error ? err.message : 'Failed to undo status change.');
            setUndoItems([]);
        } finally {
            setUndoLoading(false);
        }
    };

    const handleInlineStatusChange = async (order: AdminOrderListItem, nextStatus: string) => {
        if (!nextStatus || nextStatus === order.status) return;
        const originalOrders = [...orders];
        setUpdatingRowId(order.id);
        setOrders(prev => prev.map(o => o.id === order.id ? { ...o, status: nextStatus } : o));

        try {
            const res = await updateOrderStatus(order.id, nextStatus);
            if (res.error) {
                setOrders(originalOrders);
                showToast('err', res.error);
            } else {
                showToast('ok', `Order #${order.order_number} updated to ${formatStatusLabel(nextStatus)}.`);
                if (res.undo) {
                    setUndoItems([res.undo]);
                }
                router.refresh();
            }
        } catch (err: unknown) {
            setOrders(originalOrders);
            showToast('err', err instanceof Error ? err.message : 'Failed to update status.');
        } finally {
            setUpdatingRowId(null);
        }
    };

    // Load courier provider availability on mount
    useEffect(() => {
        getCourierAvailability()
            .then(avail => {
                if (avail) setCourierAvail(avail);
            })
            .catch(() => {});
    }, []);

    // Load Pathao locations dynamically when opening Pathao modal
    useEffect(() => {
        if (courierModalOpen && courierModalProvider === 'pathao' && !pathaoLocations) {
            resolvePathaoLocations()
                .then(locs => {
                    if (locs) setPathaoLocations(locs);
                })
                .catch(() => {});
        }
    }, [courierModalOpen, courierModalProvider, pathaoLocations]);

    const handleOpenBooking = (provider: 'steadfast' | 'pathao' | 'redx' | 'carrybee', orderIds?: string[]) => {
        const ids = orderIds || selectedIds;
        if (!ids.length) {
            showToast('err', 'Select at least 1 order to book courier.');
            return;
        }
        setCourierModalProvider(provider);
        setCourierTargetIds(ids);
        setBookingResults(null);
        setCourierModalOpen(true);
    };

    const handleExecuteBooking = async () => {
        if (!courierTargetIds.length) return;
        setBookingInProgress(true);
        try {
            const parsedStoreId = pathaoStoreId.trim() ? Number(pathaoStoreId.trim()) : undefined;
            const res = await bulkBookCourier(courierTargetIds, courierModalProvider, {
                ...(parsedStoreId && Number.isFinite(parsedStoreId) && parsedStoreId > 0 ? { storeId: parsedStoreId } : {}),
                recipientCity: pathaoCityId,
                recipientZone: pathaoZoneId,
                specialInstruction: courierSpecialNote,
                itemDescription: courierItemDesc,
            });
            setBookingResults(res);
            if (res.succeeded > 0) {
                showToast('ok', `Successfully booked ${res.succeeded} consignment(s) with ${courierModalProvider}!`);
                router.refresh();
            } else {
                showToast('err', `Booking failed for ${res.failed} order(s). Check details below.`);
            }
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Booking failed';
            showToast('err', message);
        } finally {
            setBookingInProgress(false);
        }
    };

    const handleOneClickPathao = async (order: AdminOrderListItem) => {
        setOneClickBookingId(order.id);
        try {
            const res = await oneClickPathaoBookAction(order.id);
            if (res.success && res.consignmentId) {
                showToast('ok', `Order #${order.order_number} booked with Pathao! Consignment: ${res.consignmentId}`);
                router.refresh();
            } else {
                showToast('err', res.error || 'Failed to book with Pathao Commerce');
            }
        } catch (err: unknown) {
            showToast('err', err instanceof Error ? err.message : 'Network error');
        } finally {
            setOneClickBookingId(null);
        }
    };

    const handleBulkOneClickPathao = async () => {
        if (!selectedIds.length) {
            showToast('err', 'Select at least 1 order to book with Pathao Commerce.');
            return;
        }
        setBookingInProgress(true);
        try {
            const res = await bulkBookCourier(selectedIds, 'pathao');
            setBookingResults(res);
            if (res.succeeded > 0) {
                showToast('ok', `Successfully booked ${res.succeeded} parcel(s) with Pathao Commerce!`);
                router.refresh();
            }
            if (res.failed > 0) {
                showToast('err', `${res.failed} booking(s) failed with Pathao.`);
            }
        } catch (err: unknown) {
            showToast('err', err instanceof Error ? err.message : 'Bulk booking failed');
        } finally {
            setBookingInProgress(false);
        }
    };

    const handleExecuteSync = async (orderIds?: string[]) => {
        const ids = orderIds || selectedIds;
        if (!ids.length) {
            showToast('err', 'Select at least 1 order to sync courier status.');
            return;
        }
        setSyncInProgress(true);
        try {
            const res = await syncCourierStatus(ids);
            if (res.updated > 0) {
                showToast('ok', `Synced ${res.synced} order(s). Updated ${res.updated} status(es).`);
            } else {
                showToast('ok', `Synced ${res.synced} order(s). All statuses are up to date.`);
            }
            if (res.errors.length > 0) {
                showToast('err', `${res.errors.length} sync warning(s): ${res.errors[0]}`);
            }
            router.refresh();
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Sync failed';
            showToast('err', message);
        } finally {
            setSyncInProgress(false);
        }
    };

    const handleSyncPaidReturns = useCallback(async (silent = false) => {
        setPaidReturnSyncing(true);
        try {
            const resp = await fetch('/api/admin/orders/paid-returns/sync', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({}),
            });
            const data = await resp.json();
            if (!resp.ok) {
                if (!silent) {
                    showToast('err', data?.error || 'Failed to sync paid returns from Pathao');
                }
                return;
            }
            setPaidReturnSyncMeta({
                syncedCount: Number(data.syncedCount) || 0,
                updatedCount: Number(data.updatedCount) || 0,
                paidReturnCount: Number(data.paidReturnCount) || 0,
                pathaoConnected: Boolean(data.pathaoConnected),
                environment: String(data.environment || 'live'),
                syncedAt: String(data.syncedAt || new Date().toISOString()),
            });
            if (!silent) {
                showToast(
                    'ok',
                    `Pathao Live Sync: checked ${data.syncedCount || 0} order(s), updated ${data.updatedCount || 0}, ${data.paidReturnCount || 0} Paid Return(s).`
                );
            }
            if ((Number(data.updatedCount) || 0) > 0 || !silent) {
                router.refresh();
            }
        } catch (err: unknown) {
            if (!silent) {
                showToast('err', err instanceof Error ? err.message : 'Pathao paid return sync failed');
            }
        } finally {
            setPaidReturnSyncing(false);
        }
    }, [router]);

    useEffect(() => {
        if (activeStatus === 'paid_return') {
            if (!autoSyncedPaidReturnRef.current) {
                autoSyncedPaidReturnRef.current = true;
                void handleSyncPaidReturns(true);
            }
        } else {
            autoSyncedPaidReturnRef.current = false;
        }
    }, [activeStatus, handleSyncPaidReturns]);

    const handleRecomputeFraud = async (orderId: string) => {
        setRecomputingFraudId(orderId);
        try {
            const res = await recomputeOrderFraudScore(orderId);
            if (res.success) {
                showToast('ok', `Fraud risk recomputed: ${res.score}% (${res.band?.toUpperCase()})`);
                if (fraudPopoverOrder && fraudPopoverOrder.id === orderId) {
                    setFraudPopoverOrder({
                        ...fraudPopoverOrder,
                        fraud_score: res.score,
                        fraud_meta: {
                            band: res.band,
                            factors: res.factors,
                            computedAt: new Date().toISOString(),
                        },
                    });
                }
                router.refresh();
            } else {
                showToast('err', res.error || 'Failed to recompute fraud score');
            }
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Fraud recompute failed';
            showToast('err', message);
        } finally {
            setRecomputingFraudId(null);
        }
    };

    // Load multi-courier history whenever a fraud popover opens
    useEffect(() => {
        if (fraudPopoverOrder && fraudPopoverOrder.shipping_phone) {
            setLoadingMultiCourier(true);
            setMultiCourierReport(null);
            getMultiCourierReportAction(fraudPopoverOrder.shipping_phone)
                .then(res => {
                    if (res.success && res.report) {
                        setMultiCourierReport(res.report);
                    }
                })
                .catch(() => {})
                .finally(() => setLoadingMultiCourier(false));
        } else {
            setMultiCourierReport(null);
        }
    }, [fraudPopoverOrder]);

    const handleQuickBlockPhone = async () => {
        if (!fraudPopoverOrder || !fraudPopoverOrder.shipping_phone) return;
        const confirmMsg = `Are you sure you want to blacklist ${fraudPopoverOrder.shipping_phone}? Future orders with this phone will be blocked and this order will be set to On Hold.`;
        if (!window.confirm(confirmMsg)) return;

        setQuickBlockingPhone(true);
        try {
            const res = await quickBlockOrderEntityAction({
                orderId: fraudPopoverOrder.id,
                blockType: 'phone',
                reason: `Blacklisted by staff via Multi-Courier Fraud modal (Score: ${fraudPopoverOrder.fraud_score}%)`,
            });
            if (res.success) {
                showToast('ok', `Phone ${fraudPopoverOrder.shipping_phone} added to Order Guard blacklist`);
                setFraudPopoverOrder(null);
                router.refresh();
            } else {
                showToast('err', res.error || 'Failed to blacklist phone');
            }
        } catch {
            showToast('err', 'Network error while blacklisting');
        } finally {
            setQuickBlockingPhone(false);
        }
    };

    // Global keyboard shortcut: Ctrl+K / Cmd+K focuses search
    const searchInputRef = useRef<HTMLInputElement>(null);
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                searchInputRef.current?.focus();
            } else if (e.key === 'Escape') {
                if (historyOrder) setHistoryOrder(null);
                else if (fraudPopoverOrder) setFraudPopoverOrder(null);
                else if (moreProductsOrder) setMoreProductsOrder(null);
                else if (callbackModalOpen) setCallbackModalOpen(false);
                else if (statusModalOpen) setStatusModalOpen(false);
                else if (assignModalOpen) setAssignModalOpen(false);
                else if (courierModalOpen && !bookingInProgress) setCourierModalOpen(false);
                else if (agentModalOpen) setAgentModalOpen(false);
                else if (deleteConfirmOpen) setDeleteConfirmOpen(false);
                else if (selectedIds.length > 0) setSelectedIds([]);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [historyOrder, fraudPopoverOrder, moreProductsOrder, callbackModalOpen, statusModalOpen, assignModalOpen, courierModalOpen, bookingInProgress, agentModalOpen, deleteConfirmOpen, selectedIds]);

    // URL updater helper
    const updateParams = useCallback((updates: Record<string, string | null>) => {
        const current = new URLSearchParams(searchParams.toString());
        for (const [key, val] of Object.entries(updates)) {
            if (val === null || val === '' || (key === 'status' && val === 'all') || (key === 'page' && val === '1')) {
                current.delete(key);
            } else {
                current.set(key, val);
            }
        }
        startTransition(() => {
            router.push(`${pathname}?${current.toString()}`);
        });
    }, [pathname, router, searchParams]);

    // Debounced search input
    useEffect(() => {
        const timer = setTimeout(() => {
            if (searchInput !== activeSearch) {
                updateParams({ search: searchInput.trim() || null, page: '1' });
            }
        }, 300);
        return () => clearTimeout(timer);
    }, [searchInput, activeSearch, updateParams]);

    // Date preset helper
    const handleDatePreset = (preset: string) => {
        const now = new Date();
        if (preset === 'all') {
            updateParams({ datePreset: 'all', dateFrom: null, dateTo: null, page: '1' });
        } else if (preset === 'today') {
            const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
            updateParams({ datePreset: 'today', dateFrom: start, dateTo: null, page: '1' });
        } else if (preset === 'yesterday') {
            const yStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
            const yEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59, 59, 999);
            updateParams({ datePreset: 'yesterday', dateFrom: yStart.toISOString(), dateTo: yEnd.toISOString(), page: '1' });
        } else if (preset === '7d') {
            const past7 = new Date(now.getTime() - 7 * 86400000).toISOString();
            updateParams({ datePreset: '7d', dateFrom: past7, dateTo: null, page: '1' });
        } else if (preset === '30d') {
            const past30 = new Date(now.getTime() - 30 * 86400000).toISOString();
            updateParams({ datePreset: '30d', dateFrom: past30, dateTo: null, page: '1' });
        }
    };

    // Reset all filters
    const handleResetFilters = () => {
        setSearchInput('');
        setSelectedIds([]);
        router.push(pathname);
    };

    // Selection helpers
    const toggleSelectAllPage = () => {
        if (selectedIds.length === orders.length && orders.length > 0) {
            setSelectedIds([]);
        } else {
            setSelectedIds(orders.map(o => o.id));
        }
    };

    const toggleRowSelect = (id: string) => {
        setSelectedIds(prev =>
            prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
        );
    };

    // Copy to clipboard with visual confirmation
    const copyToClipboard = (text: string, key: string) => {
        navigator.clipboard.writeText(text);
        setCopiedKey(key);
        setTimeout(() => setCopiedKey(null), 1800);
    };

    // ========================================================================
    // MUTATION HANDLERS (OPTIMISTIC UI WITH ROLLBACK)
    // ========================================================================

    const handleBulkStatusSubmit = async () => {
        if (selectedIds.length === 0) return;
        setActionLoading(true);
        const originalOrders = [...orders];

        // Optimistic update
        setOrders(prev =>
            prev.map(o => selectedIds.includes(o.id) ? { ...o, status: targetStatus } : o)
        );

        try {
            const res = await bulkUpdateStatus(selectedIds, targetStatus, targetStatusNote);
            if (res.failed.length > 0) {
                const failedSet = new Set(res.failed.map(f => f.id));
                setOrders(prev => prev.map(o => {
                    if (!failedSet.has(o.id)) return o;
                    const orig = originalOrders.find(origOrder => origOrder.id === o.id);
                    return orig || o;
                }));
                showToast('err', `Updated ${res.successful.length}, failed on ${res.failed.length} orders: ${res.failed[0].error}`);
            } else {
                showToast('ok', `Successfully updated status for ${res.successful.length} orders.`);
                setSelectedIds([]);
            }
            if (res.successful.length > 0) {
                if (res.undoItems && res.undoItems.length > 0) {
                    setUndoItems(res.undoItems);
                }
                router.refresh();
            }
        } catch (err) {
            setOrders(originalOrders);
            showToast('err', err instanceof Error ? err.message : 'Bulk status update failed.');
        } finally {
            setActionLoading(false);
            setStatusModalOpen(false);
            setTargetStatusNote('');
        }
    };

    const handleBulkAssignSubmit = async () => {
        if (selectedIds.length === 0) return;
        setActionLoading(true);
        const staff = staffList.find(s => s.id === targetStaffId);
        const staffName = staff ? staff.name : null;
        const originalOrders = [...orders];

        // Optimistic update
        setOrders(prev =>
            prev.map(o => selectedIds.includes(o.id) ? {
                ...o,
                assigned_to: staffName ? { userId: targetStaffId, name: staffName } : null,
                handled_count: o.handled_count + 1,
            } : o)
        );

        try {
            const res = await bulkAssign(selectedIds, targetStaffId || null, staffName);
            showToast('ok', `Assigned ${res.successful.length} orders to ${staffName || 'Unassigned'}.`);
            setSelectedIds([]);
            router.refresh();
            await loadAgents();
        } catch (err) {
            setOrders(originalOrders);
            showToast('err', err instanceof Error ? err.message : 'Assign failed.');
        } finally {
            setActionLoading(false);
            setAssignModalOpen(false);
        }
    };

    const getIsoLocalDefault = (hoursAhead: number = 1) => {
        const d = new Date(Date.now() + hoursAhead * 60 * 60 * 1000);
        const pad = (n: number) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };

    const setQuickPreset = (type: '1h' | '3h' | 'tomorrow_morning' | 'tomorrow_afternoon') => {
        const pad = (n: number) => String(n).padStart(2, '0');
        const d = new Date();
        if (type === '1h') {
            d.setHours(d.getHours() + 1);
        } else if (type === '3h') {
            d.setHours(d.getHours() + 3);
        } else if (type === 'tomorrow_morning') {
            d.setDate(d.getDate() + 1);
            d.setHours(10, 0, 0, 0);
        } else if (type === 'tomorrow_afternoon') {
            d.setDate(d.getDate() + 1);
            d.setHours(15, 0, 0, 0);
        }
        setCallbackScheduledAt(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`);
    };

    const handleOpenCallbackModal = (order?: AdminOrderListItem) => {
        if (order) {
            setIsBulkCallback(false);
            setCallbackOrder(order);
            if (order.follow_up?.scheduled_at) {
                const d = new Date(order.follow_up.scheduled_at);
                const pad = (n: number) => String(n).padStart(2, '0');
                setCallbackScheduledAt(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`);
            } else {
                setCallbackScheduledAt(getIsoLocalDefault(1));
            }
            setCallbackNote(order.follow_up?.note || '');
            setCallbackChangeStatus('');
            setCallbackResolution('');
        } else {
            setIsBulkCallback(true);
            setCallbackOrder(null);
            setCallbackScheduledAt(getIsoLocalDefault(1));
            setCallbackNote('');
            setCallbackChangeStatus('');
            setCallbackResolution('');
        }
        setCallbackModalOpen(true);
    };

    const handleScheduleCallbackSubmit = async () => {
        if (!callbackScheduledAt) {
            showToast('err', 'Please select a callback date and time.');
            return;
        }
        setCallbackLoading(true);
        try {
            const targetDate = new Date(callbackScheduledAt).toISOString();
            if (isBulkCallback) {
                const res = await bulkScheduleFollowUp({
                    orderIds: selectedIds,
                    scheduledAt: targetDate,
                    note: callbackNote,
                    changeStatusTo: callbackChangeStatus || null,
                });
                if (res.success) {
                    showToast('ok', `Scheduled callbacks for ${res.count} order(s).`);
                    setCallbackModalOpen(false);
                    setSelectedIds([]);
                    router.refresh();
                } else {
                    showToast('err', res.error || 'Failed to schedule callbacks.');
                }
            } else if (callbackOrder) {
                const res = await scheduleOrderFollowUp({
                    orderId: callbackOrder.id,
                    scheduledAt: targetDate,
                    note: callbackNote,
                    changeStatusTo: callbackChangeStatus || null,
                });
                if (res.success) {
                    showToast('ok', `Callback scheduled for #${callbackOrder.order_number}`);
                    setCallbackModalOpen(false);
                    router.refresh();
                } else {
                    showToast('err', res.error || 'Failed to schedule callback.');
                }
            }
        } catch (err: unknown) {
            showToast('err', err instanceof Error ? err.message : 'Error scheduling callback');
        } finally {
            setCallbackLoading(false);
        }
    };

    const handleCompleteCallbackSubmit = async () => {
        if (!callbackOrder) return;
        if (!callbackResolution.trim()) {
            showToast('err', 'Please enter a resolution note (e.g. Confirmed order).');
            return;
        }
        setCallbackLoading(true);
        try {
            const res = await completeOrderFollowUp({
                orderId: callbackOrder.id,
                resolution: callbackResolution,
                changeStatusTo: callbackChangeStatus || null,
            });
            if (res.success) {
                showToast('ok', `Callback marked completed for #${callbackOrder.order_number}`);
                setCallbackModalOpen(false);
                router.refresh();
            } else {
                showToast('err', res.error || 'Failed to complete callback');
            }
        } catch (err: unknown) {
            showToast('err', err instanceof Error ? err.message : 'Error completing callback');
        } finally {
            setCallbackLoading(false);
        }
    };

    const handleCancelCallbackSubmit = async () => {
        if (!callbackOrder) return;
        setCallbackLoading(true);
        try {
            const res = await cancelOrderFollowUp({
                orderId: callbackOrder.id,
                reason: callbackResolution || 'Cancelled by staff',
            });
            if (res.success) {
                showToast('ok', `Callback cancelled for #${callbackOrder.order_number}`);
                setCallbackModalOpen(false);
                router.refresh();
            } else {
                showToast('err', res.error || 'Failed to cancel callback');
            }
        } catch (err: unknown) {
            showToast('err', err instanceof Error ? err.message : 'Error cancelling callback');
        } finally {
            setCallbackLoading(false);
        }
    };

    const formatScheduledTime = (isoString?: string | null): string => {
        if (!isoString) return '';
        const d = new Date(isoString);
        if (isNaN(d.getTime())) return '';
        const now = new Date();
        const isToday = d.toDateString() === now.toDateString();
        const tomorrow = new Date(now);
        tomorrow.setDate(tomorrow.getDate() + 1);
        const isTomorrow = d.toDateString() === tomorrow.toDateString();

        const timeStr = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
        if (isToday) return `Today ${timeStr}`;
        if (isTomorrow) return `Tmrw ${timeStr}`;
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ` ${timeStr}`;
    };

    const formatOverdueMinutes = (mins: number): string => {
        if (mins < 60) return `${mins}m ago`;
        const hours = Math.floor(mins / 60);
        const remMins = mins % 60;
        if (hours < 24) return `${hours}h ${remMins > 0 ? remMins + 'm ' : ''}ago`;
        const days = Math.floor(hours / 24);
        return `${days}d ago`;
    };

    const handleSoftDeleteSubmit = async () => {
        const idsToDelete = singleDeleteId ? [singleDeleteId] : selectedIds;
        if (idsToDelete.length === 0) return;
        setActionLoading(true);
        const originalOrders = [...orders];

        // Optimistic delete
        setOrders(prev => prev.filter(o => !idsToDelete.includes(o.id)));

        try {
            const res = await bulkSoftDelete(idsToDelete);
            showToast('ok', `Soft deleted ${res.successful.length} order(s).`);
            setSelectedIds(prev => prev.filter(id => !idsToDelete.includes(id)));
            router.refresh();
        } catch (err) {
            setOrders(originalOrders);
            showToast('err', err instanceof Error ? err.message : 'Delete failed.');
        } finally {
            setActionLoading(false);
            setDeleteConfirmOpen(false);
            setSingleDeleteId(null);
        }
    };

    // ========================================================================
    // STYLING HELPERS
    // ========================================================================

    const getStatusBadgeStyle = (status: string) => {
        switch (status) {
            case 'delivered':
                return { bg: 'var(--color-success-bg)', color: 'var(--color-success-text)', border: 'rgba(34, 197, 94, 0.3)' };
            case 'shipped':
            case 'in_transit':
                return { bg: 'var(--color-purple-bg)', color: 'var(--color-purple-text)', border: 'rgba(99, 102, 241, 0.3)' };
            case 'confirmed':
                return { bg: 'var(--color-info-bg)', color: 'var(--color-info-text)', border: 'rgba(59, 130, 246, 0.3)' };
            case 'processing':
                return { bg: 'var(--color-cyan-bg)', color: 'var(--color-cyan-text)', border: 'rgba(20, 184, 166, 0.3)' };
            case 'on_hold':
            case 'courier_hold':
                return { bg: 'var(--color-warning-bg)', color: 'var(--color-warning-text)', border: 'rgba(249, 115, 22, 0.3)' };
            case 'scheduled':
                return { bg: 'var(--color-cyan-bg)', color: 'var(--color-cyan-text)', border: 'rgba(6, 182, 212, 0.3)' };
            case 'incomplete':
                return { bg: 'var(--color-success-bg)', color: 'var(--color-success-text)', border: 'rgba(16, 185, 129, 0.3)' };
            case 'cancelled':
            case 'returning':
            case 'return_missing':
                return { bg: 'var(--color-danger-bg)', color: 'var(--color-danger-text)', border: 'rgba(239, 68, 68, 0.3)' };
            case 'partial_return':
            case 'return_received':
                return { bg: 'var(--color-danger-bg)', color: 'var(--color-danger-text)', border: 'rgba(225, 29, 72, 0.3)' };
            case 'paid_return':
                return { bg: 'rgba(219, 39, 119, 0.14)', color: '#db2777', border: 'rgba(219, 39, 119, 0.35)' };
            case 'pending':
            default:
                return { bg: 'var(--color-warning-bg)', color: 'var(--color-warning-text)', border: 'rgba(245, 158, 11, 0.3)' };
        }
    };

    const getPaymentBadgeStyle = (status: string) => {
        switch (status) {
            case 'captured':
            case 'paid':
                return { bg: 'rgba(34, 197, 94, 0.1)', color: '#22c55e', label: 'Paid' };
            case 'failed':
                return { bg: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', label: 'Failed' };
            case 'refunded':
                return { bg: 'rgba(168, 85, 247, 0.1)', color: '#a855f7', label: 'Refunded' };
            case 'pending':
            default:
                return { bg: 'rgba(245, 158, 11, 0.1)', color: '#f59e0b', label: 'Pending' };
        }
    };

    const getFraudScoreStyle = (score: number | null) => {
        if (score === null || score === undefined) {
            return { color: 'var(--color-text-muted)', text: '-', bg: 'transparent' };
        }
        if (score <= 20) {
            return { color: '#22c55e', text: `${score}%`, bg: 'rgba(34, 197, 94, 0.1)' };
        }
        if (score <= 60) {
            return { color: '#f59e0b', text: `${score}%`, bg: 'rgba(245, 158, 11, 0.1)' };
        }
        return { color: '#ef4444', text: `${score}%`, bg: 'rgba(239, 68, 68, 0.1)' };
    };

    return (
        <div style={{ paddingBottom: 100, minHeight: '100vh' }}>
            {/* Flash Toast */}
            {toast && (
                <div style={{
                    position: 'fixed', top: 20, right: 24, zIndex: 9999,
                    padding: '12px 18px', borderRadius: 'var(--radius-md)', fontSize: 13, fontWeight: 600,
                    display: 'flex', alignItems: 'center', gap: 10,
                    background: toast.type === 'ok' ? 'rgba(34,197,94,0.95)' : 'rgba(239,68,68,0.95)',
                    color: '#ffffff', boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
                    backdropFilter: 'blur(8px)', animation: 'fadeIn 0.2s ease',
                }}>
                    {toast.type === 'ok' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                    <span>{toast.text}</span>
                </div>
            )}

            <StatusUndoToast
                items={undoItems}
                undoing={undoLoading}
                onUndo={handleUndoStatus}
                onDismiss={() => setUndoItems([])}
            />

            {/* Real-time Order Alert Banner */}
            {newOrdersCount > 0 && (
                <div
                    style={{
                        background: 'linear-gradient(90deg, rgba(245, 197, 24, 0.15), rgba(34, 197, 94, 0.15))',
                        border: '1px solid #f5c518',
                        borderRadius: 10,
                        padding: '10px 16px',
                        marginBottom: 16,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <Sparkles size={18} style={{ color: '#f5c518' }} />
                        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary, #ffffff)' }}>
                            {newOrdersCount} new order{newOrdersCount > 1 ? 's' : ''} arrived! Click to refresh without losing your place.
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                            resetNewOrdersCount();
                            router.refresh();
                        }}
                        style={{
                            padding: '6px 14px',
                            borderRadius: 6,
                            background: '#f5c518',
                            color: '#000000',
                            fontWeight: 700,
                            fontSize: 12,
                            border: 'none',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                        }}
                    >
                        <RefreshCw size={13} /> Refresh List
                    </button>
                </div>
            )}

            {/* 1. Page Header */}
            <div style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                flexWrap: 'wrap', gap: 16, marginBottom: 20
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <h1 style={{ fontSize: 26, fontWeight: 800, fontFamily: "'Outfit', sans-serif" }}>
                        Order Management
                    </h1>
                    {isPending && (
                        <Loader2 size={18} style={{ color: 'var(--color-accent)', animation: 'spin 1s linear infinite' }} />
                    )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    {/* My Orders Quick Toggle */}
                    <button
                        type="button"
                        onClick={() => updateParams({ assignedTo: activeAssignedTo === 'me' ? null : 'me', page: '1' })}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '8px 12px',
                            borderRadius: 'var(--radius-md)',
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: 'pointer',
                            border: activeAssignedTo === 'me' ? '1px solid #3b82f6' : '1px solid var(--color-border)',
                            background: activeAssignedTo === 'me' ? 'rgba(59, 130, 246, 0.15)' : 'var(--color-bg-secondary)',
                            color: activeAssignedTo === 'me' ? '#3b82f6' : 'var(--color-text-secondary)',
                        }}
                    >
                        <UserCheck size={14} /> My Orders
                    </button>

                    {/* Staff Workload Strip Toggle */}
                    <button
                        type="button"
                        onClick={() => setShowAgentWorkload(prev => !prev)}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '8px 12px',
                            borderRadius: 'var(--radius-md)',
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: 'pointer',
                            border: showAgentWorkload ? '1px solid #f5c518' : '1px solid var(--color-border)',
                            background: showAgentWorkload ? 'rgba(245, 197, 24, 0.15)' : 'var(--color-bg-secondary)',
                            color: showAgentWorkload ? '#f5c518' : 'var(--color-text-secondary)',
                        }}
                    >
                        <Users size={14} /> Staff Workload ({agents.filter(a => a.active).length})
                    </button>

                    {/* Global Quick Search Input (Ctrl+K) */}
                    <div style={{ position: 'relative', width: 220 }}>
                        <Search size={15} style={{
                            position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)',
                            color: 'var(--color-text-muted)'
                        }} />
                        <input
                            ref={searchInputRef}
                            type="text"
                            value={searchInput}
                            onChange={e => setSearchInput(e.target.value)}
                            placeholder="Search (Ctrl + K)"
                            style={{
                                width: '100%', padding: '9px 12px 9px 36px',
                                background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)',
                                borderRadius: 'var(--radius-md)', fontSize: 13, color: 'var(--color-text-primary)',
                                outline: 'none', transition: 'border-color var(--transition-fast)'
                            }}
                        />
                    </div>

                    <Link
                        href="/admin/orders/scan"
                        style={{
                            display: 'inline-flex', alignItems: 'center', gap: 6,
                            padding: '9px 16px', background: 'rgba(6, 182, 212, 0.15)',
                            color: '#06b6d4', borderRadius: 'var(--radius-md)',
                            border: '1px solid rgba(6, 182, 212, 0.3)',
                            fontSize: 13, fontWeight: 700, textDecoration: 'none',
                            transition: 'all var(--transition-fast)'
                        }}
                    >
                        <QrCode size={15} /> Scan & Handover
                    </Link>

                    <Link
                        href="/admin/orders/new"
                        style={{
                            display: 'inline-flex', alignItems: 'center', gap: 6,
                            padding: '9px 18px', background: 'var(--color-accent)',
                            color: '#0a0a0b', borderRadius: 'var(--radius-md)',
                            fontSize: 13, fontWeight: 700, textDecoration: 'none',
                            boxShadow: 'var(--shadow-sm)', transition: 'transform var(--transition-fast)'
                        }}
                    >
                        <Plus size={15} /> New Order
                    </Link>
                </div>
            </div>

            {/* Agent Workload Strip (Collapsible) */}
            {showAgentWorkload && (
                <div
                    style={{
                        padding: 16,
                        marginBottom: 16,
                        background: 'var(--color-bg-secondary)',
                        border: '1px solid var(--color-border)',
                        borderRadius: 'var(--radius-lg)',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <Users size={16} style={{ color: '#f5c518' }} />
                            <h3 style={{ fontSize: 14, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>
                                Active Staff Workload & Capacity
                            </h3>
                        </div>
                        <button
                            type="button"
                            onClick={handleOpenAgentModal}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                                padding: '5px 12px',
                                borderRadius: 6,
                                background: 'var(--color-subtle-bg)',
                                border: '1px solid var(--color-border)',
                                color: 'var(--color-text-primary)',
                                fontSize: 12,
                                fontWeight: 600,
                                cursor: 'pointer',
                            }}
                        >
                            <UserPlus size={13} /> Manage Agents
                        </button>
                    </div>

                    {agents.length === 0 ? (
                        <div style={{ fontSize: 12, color: 'var(--color-text-muted)', padding: '8px 0' }}>
                            No staff agents registered yet. Click &quot;Manage Agents&quot; to add admin users as order fulfillment agents.
                        </div>
                    ) : (
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
                            {agents.map(ag => {
                                const percent = Math.min(100, Math.round((ag.openOrdersCount / ag.capacity) * 100));
                                const barColor = percent >= 90 ? '#ef4444' : percent >= 60 ? '#f59e0b' : '#22c55e';
                                return (
                                    <div
                                        key={ag.id}
                                        style={{
                                            padding: '10px 12px',
                                            borderRadius: 8,
                                            background: 'var(--color-bg-tertiary)',
                                            border: '1px solid var(--color-border)',
                                            opacity: ag.active ? 1 : 0.5,
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                                            <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                                {ag.name}
                                            </span>
                                            <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 4, background: ag.active ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)', color: ag.active ? '#22c55e' : '#ef4444', fontWeight: 700 }}>
                                                {ag.active ? 'ACTIVE' : 'OFFLINE'}
                                            </span>
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--color-text-muted)', marginBottom: 6 }}>
                                            <span>Open: <strong style={{ color: 'var(--color-text-primary)' }}>{ag.openOrdersCount}</strong></span>
                                            <span>Cap: {ag.capacity}</span>
                                        </div>
                                        <div style={{ width: '100%', height: 4, borderRadius: 2, background: 'var(--color-subtle-border)', overflow: 'hidden' }}>
                                            <div style={{ width: `${percent}%`, height: '100%', background: barColor }} />
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {/* 2. Status Tab Chips with live counts (Wrapping across rows) */}
            <div style={{
                display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16,
                padding: '14px', background: 'var(--color-bg-secondary)',
                borderRadius: 'var(--radius-lg)', border: '1px solid var(--color-border)'
            }}>
                {STATUS_TABS.map(tab => {
                    const isFollowUpChipActive = activeFollowUpFilter !== 'all' || activeSort === 'follow_up';
                    const isActive = tab.key === 'all'
                        ? activeStatus === 'all' && !isFollowUpChipActive && activeAssignedTo !== 'unassigned'
                        : activeStatus === tab.key && !isFollowUpChipActive;
                    const Icon = tab.icon;
                    const count = counts[tab.key] || 0;

                    return (
                        <button
                            key={tab.key}
                            onClick={() => updateParams({
                                status: tab.key,
                                followUpFilter: null,
                                sort: activeSort === 'follow_up' ? null : activeSort,
                                ...(tab.key === 'all' && activeAssignedTo === 'unassigned' ? { assignedTo: null } : {}),
                                page: '1',
                            })}
                            style={{
                                display: 'inline-flex', alignItems: 'center', gap: 8,
                                padding: '6px 12px', borderRadius: 'var(--radius-md)',
                                fontSize: 12, fontWeight: isActive ? 700 : 500,
                                cursor: 'pointer', transition: 'all var(--transition-fast)',
                                border: isActive ? `1px solid ${tab.color}` : '1px solid var(--color-border)',
                                background: isActive ? 'var(--color-bg-elevated)' : 'var(--color-bg-tertiary)',
                                color: isActive ? 'var(--color-text-primary)' : 'var(--color-text-secondary)',
                                boxShadow: isActive ? `0 0 12px ${tab.color}22` : 'none',
                            }}
                        >
                            <span style={{ color: tab.color, display: 'flex', alignItems: 'center' }}>
                                <Icon size={14} />
                            </span>
                            <span>{tab.label}</span>
                            <span style={{
                                padding: '2px 6px', borderRadius: 'var(--radius-full)',
                                fontSize: 11, fontWeight: 700,
                                background: isActive ? `${tab.color}26` : 'var(--color-surface)',
                                color: isActive ? tab.color : 'var(--color-text-muted)',
                            }}>
                                {count}
                            </span>
                        </button>
                    );
                })}

                {/* Unassigned Quick Chip */}
                <button
                    onClick={() => updateParams({
                        assignedTo: activeAssignedTo === 'unassigned' ? null : 'unassigned',
                        ...(activeAssignedTo !== 'unassigned'
                            ? { status: 'all', followUpFilter: null, sort: activeSort === 'follow_up' ? null : activeSort }
                            : {}),
                        page: '1',
                    })}
                    style={{
                        display: 'inline-flex', alignItems: 'center', gap: 8,
                        padding: '6px 12px', borderRadius: 'var(--radius-md)',
                        fontSize: 12, fontWeight: activeAssignedTo === 'unassigned' ? 700 : 500,
                        cursor: 'pointer', transition: 'all var(--transition-fast)',
                        border: activeAssignedTo === 'unassigned' ? '1px solid #f59e0b' : '1px solid var(--color-border)',
                        background: activeAssignedTo === 'unassigned' ? 'var(--color-bg-elevated)' : 'var(--color-bg-tertiary)',
                        color: activeAssignedTo === 'unassigned' ? '#f59e0b' : 'var(--color-text-secondary)',
                        boxShadow: activeAssignedTo === 'unassigned' ? '0 0 12px rgba(245, 158, 11, 0.2)' : 'none',
                    }}
                >
                    <UserCheck size={14} style={{ color: '#f59e0b' }} />
                    <span>Unassigned</span>
                    <span style={{
                        padding: '2px 6px', borderRadius: 'var(--radius-full)',
                        fontSize: 11, fontWeight: 700,
                        background: activeAssignedTo === 'unassigned' ? 'rgba(245, 158, 11, 0.2)' : 'var(--color-surface)',
                        color: activeAssignedTo === 'unassigned' ? '#f59e0b' : 'var(--color-text-muted)',
                    }}>
                        {counts.unassigned || 0}
                    </span>
                </button>

                {/* Follow-up Queue Quick Chip */}
                <button
                    onClick={() => {
                        if (activeFollowUpFilter === 'queue' || activeSort === 'follow_up') {
                            updateParams({ followUpFilter: null, sort: null, page: '1' });
                        } else {
                            updateParams({
                                status: 'all',
                                followUpFilter: 'queue',
                                sort: 'follow_up',
                                ...(activeAssignedTo === 'unassigned' ? { assignedTo: null } : {}),
                                page: '1',
                            });
                        }
                    }}
                    style={{
                        display: 'inline-flex', alignItems: 'center', gap: 8,
                        padding: '6px 12px', borderRadius: 'var(--radius-md)',
                        fontSize: 12, fontWeight: (activeFollowUpFilter === 'queue' || activeSort === 'follow_up') ? 700 : 500,
                        cursor: 'pointer', transition: 'all var(--transition-fast)',
                        border: (activeFollowUpFilter === 'queue' || activeSort === 'follow_up') ? '1px solid #06b6d4' : '1px solid var(--color-border)',
                        background: (activeFollowUpFilter === 'queue' || activeSort === 'follow_up') ? 'var(--color-bg-elevated)' : 'var(--color-bg-tertiary)',
                        color: (activeFollowUpFilter === 'queue' || activeSort === 'follow_up') ? '#06b6d4' : 'var(--color-text-secondary)',
                        boxShadow: (activeFollowUpFilter === 'queue' || activeSort === 'follow_up') ? '0 0 12px rgba(6, 182, 212, 0.25)' : 'none',
                    }}
                >
                    <PhoneCall size={14} style={{ color: followUpSummary.overdue > 0 ? '#ef4444' : '#06b6d4' }} />
                    <span>Follow-ups</span>
                    {followUpSummary.overdue > 0 ? (
                        <span style={{
                            padding: '2px 6px', borderRadius: 'var(--radius-full)',
                            fontSize: 10, fontWeight: 800,
                            background: 'rgba(239, 68, 68, 0.2)',
                            color: '#ef4444',
                            border: '1px solid rgba(239, 68, 68, 0.4)',
                        }}>
                            🔴 Overdue: {followUpSummary.overdue}
                        </span>
                    ) : (
                        <span style={{
                            padding: '2px 6px', borderRadius: 'var(--radius-full)',
                            fontSize: 11, fontWeight: 700,
                            background: (activeFollowUpFilter === 'queue' || activeSort === 'follow_up') ? 'rgba(6, 182, 212, 0.2)' : 'var(--color-surface)',
                            color: (activeFollowUpFilter === 'queue' || activeSort === 'follow_up') ? '#06b6d4' : 'var(--color-text-muted)',
                        }}>
                            {followUpSummary.totalPending}
                        </span>
                    )}
                </button>
            </div>

            {/* 2b. Paid Return Live Pathao Banner */}
            {activeStatus === 'paid_return' && (
                <div style={{
                    display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
                    gap: 14, marginBottom: 16, padding: '14px 18px',
                    background: 'var(--color-bg-secondary)',
                    borderRadius: 'var(--radius-lg)',
                    border: '1px solid rgba(219, 39, 119, 0.35)',
                    boxShadow: '0 2px 10px rgba(219, 39, 119, 0.08)',
                }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flex: '1 1 320px' }}>
                        <div style={{
                            width: 36, height: 36, borderRadius: 'var(--radius-md)',
                            background: 'rgba(219, 39, 119, 0.14)', color: '#db2777',
                            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                        }}>
                            <RotateCcw size={18} />
                        </div>
                        <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span style={{ fontSize: 14, fontWeight: 800, color: 'var(--color-text-primary)' }}>
                                    Paid Return Orders — Live Pathao API
                                </span>
                                <span style={{
                                    fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 'var(--radius-full)',
                                    background: 'rgba(219, 39, 119, 0.14)', color: '#db2777', border: '1px solid rgba(219, 39, 119, 0.3)',
                                }}>
                                    {paidReturnSyncMeta ? paidReturnSyncMeta.environment.toUpperCase() : 'PATHAO SYNC'}
                                </span>
                            </div>
                            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.4 }}>
                                Orders returned by customers after paying the return charge, fetched live from Pathao Courier.
                                {paidReturnSyncMeta?.syncedAt && (
                                    <span style={{ color: 'var(--color-text-muted)', marginLeft: 6 }}>
                                        Last synced: {new Date(paidReturnSyncMeta.syncedAt).toLocaleTimeString()}
                                    </span>
                                )}
                            </p>
                        </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <div style={{
                            padding: '6px 12px', borderRadius: 'var(--radius-md)',
                            background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)',
                            fontSize: 12, color: 'var(--color-text-secondary)',
                        }}>
                            Paid Returns: <strong style={{ color: '#db2777' }}>{counts.paid_return ?? total}</strong>
                        </div>
                        <div style={{
                            padding: '6px 12px', borderRadius: 'var(--radius-md)',
                            background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)',
                            fontSize: 12, color: 'var(--color-text-secondary)',
                        }}>
                            Return Charges Collected:{' '}
                            <strong style={{ color: '#22c55e' }}>
                                ৳{orders.reduce((sum, o) => sum + (Number(o.courier?.collectedAmount) || 0), 0).toLocaleString()}
                            </strong>
                        </div>
                        <button
                            type="button"
                            onClick={() => handleSyncPaidReturns(false)}
                            disabled={paidReturnSyncing}
                            style={{
                                display: 'inline-flex', alignItems: 'center', gap: 7,
                                padding: '8px 14px', borderRadius: 'var(--radius-md)',
                                background: '#db2777', color: '#ffffff',
                                border: 'none', fontSize: 12, fontWeight: 700,
                                cursor: paidReturnSyncing ? 'wait' : 'pointer',
                                opacity: paidReturnSyncing ? 0.75 : 1,
                            }}
                        >
                            {paidReturnSyncing
                                ? <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} />
                                : <RefreshCw size={14} />}
                            {paidReturnSyncing ? 'Syncing Pathao...' : 'Sync Live from Pathao'}
                        </button>
                    </div>
                </div>
            )}

            {/* 3. Filter Bar */}
            <div style={{
                display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16,
                padding: '16px', background: 'var(--color-bg-secondary)',
                borderRadius: 'var(--radius-lg)', border: '1px solid var(--color-border)'
            }}>
                {/* Upper filter row: Product, Source, Assigned To, Follow-up Queue, Text Search */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, alignItems: 'center' }}>
                    {/* Product filter */}
                    <div>
                        <select
                            value={activeProductId}
                            onChange={e => updateParams({ productId: e.target.value, page: '1' })}
                            style={filterSelectStyle}
                        >
                            <option value="all">All Products</option>
                            {productsList.map(p => (
                                <option key={p.id} value={p.id}>{p.name}</option>
                            ))}
                        </select>
                    </div>

                    {/* Source filter */}
                    <div>
                        <select
                            value={activeSource}
                            onChange={e => updateParams({ source: e.target.value, page: '1' })}
                            style={filterSelectStyle}
                        >
                            <option value="all">All Sources</option>
                            <option value="direct">Direct</option>
                            <option value="storefront">Storefront</option>
                            <option value="landing">Landing</option>
                            <option value="manual">Manual</option>
                            <option value="chat">Chat</option>
                            <option value="instagram">Instagram</option>
                            <option value="messenger">Messenger</option>
                            <option value="whatsapp">WhatsApp</option>
                        </select>
                    </div>

                    {/* Assigned To Staff filter */}
                    <div>
                        <select
                            value={activeAssignedTo}
                            onChange={e => updateParams({ assignedTo: e.target.value === 'all' ? null : e.target.value, page: '1' })}
                            style={filterSelectStyle}
                        >
                            <option value="all">All Staff / Assignees</option>
                            <option value="unassigned">Unassigned Only</option>
                            <option value="me">Assigned to Me</option>
                            {agents.map(ag => (
                                <option key={ag.id} value={ag.userId}>
                                    {ag.name} ({ag.openOrdersCount} open)
                                </option>
                            ))}
                        </select>
                    </div>

                    {/* Follow-up / Callback filter */}
                    <div>
                        <select
                            value={activeFollowUpFilter}
                            onChange={e => {
                                const val = e.target.value;
                                if (val === 'all') {
                                    updateParams({ followUpFilter: null, sort: activeSort === 'follow_up' ? null : activeSort, page: '1' });
                                } else if (val === 'queue' || val === 'overdue') {
                                    updateParams({ followUpFilter: val, sort: 'follow_up', page: '1' });
                                } else {
                                    updateParams({ followUpFilter: val, page: '1' });
                                }
                            }}
                            style={{
                                ...filterSelectStyle,
                                borderColor: activeFollowUpFilter !== 'all' ? '#06b6d4' : undefined,
                                color: activeFollowUpFilter !== 'all' ? '#06b6d4' : undefined,
                            }}
                        >
                            <option value="all">All Callback Statuses</option>
                            <option value="queue">📞 Follow-up Queue (Overdue First)</option>
                            <option value="overdue">🔴 Overdue Callbacks ({followUpSummary.overdue})</option>
                            <option value="today">⏰ Due Today ({followUpSummary.dueToday})</option>
                            <option value="upcoming">📅 Upcoming Callbacks</option>
                            <option value="reorder">🔁 Refill / Reorder Reminders</option>
                            <option value="unassigned_on_hold">⏸️ On Hold Without Callback ({followUpSummary.onHoldWithoutCallback})</option>
                        </select>
                    </div>

                    {/* Text Search input (ID, Phone, Name...) */}
                    <div style={{ position: 'relative' }}>
                        <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)' }} />
                        <input
                            type="text"
                            value={searchInput}
                            onChange={e => setSearchInput(e.target.value)}
                            placeholder="ID, Phone, Name..."
                            style={{ ...filterSelectStyle, paddingLeft: 32 }}
                        />
                        {searchInput && (
                            <button
                                onClick={() => setSearchInput('')}
                                style={{
                                    position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)',
                                    background: 'none', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer'
                                }}
                            >
                                <X size={14} />
                            </button>
                        )}
                    </div>
                </div>

                {/* Lower filter row: Courier status, Date range, Show count, Result count, Reset */}
                <div style={{
                    display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center',
                    justifyContent: 'space-between', borderTop: '1px solid var(--color-border)', paddingTop: 12
                }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                        {/* Courier Status */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span style={filterLabelStyle}>COURIER STATUS</span>
                            <select
                                value={activeCourierStatus}
                                onChange={e => updateParams({ courierStatus: e.target.value, page: '1' })}
                                style={{ ...filterSelectStyle, minWidth: 160 }}
                            >
                                <option value="all">Any courier status</option>
                                <option value="pending">Pending</option>
                                <option value="in_transit">In Transit</option>
                                <option value="delivered">Delivered</option>
                                <option value="cancelled">Cancelled</option>
                                <option value="courier_hold">Courier Hold</option>
                                <option value="partial_return">Partial Return</option>
                                <option value="paid_return">Paid Return</option>
                                <option value="returning">Returning</option>
                                <option value="return_received">Return Received</option>
                            </select>
                        </div>

                        {/* Date Range Preset */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span style={filterLabelStyle}>DATE RANGE</span>
                            <select
                                value={activeDatePreset}
                                onChange={e => handleDatePreset(e.target.value)}
                                style={{ ...filterSelectStyle, minWidth: 140 }}
                            >
                                <option value="all">All dates</option>
                                <option value="today">Today</option>
                                <option value="yesterday">Yesterday</option>
                                <option value="7d">Last 7 Days</option>
                                <option value="30d">Last 30 Days</option>
                            </select>
                        </div>

                        {/* Show Page Size */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span style={filterLabelStyle}>SHOW</span>
                            <select
                                value={activeLimit}
                                onChange={e => updateParams({ limit: e.target.value, page: '1' })}
                                style={{ ...filterSelectStyle, minWidth: 80 }}
                            >
                                <option value="25">25</option>
                                <option value="50">50</option>
                                <option value="100">100</option>
                            </select>
                        </div>

                        {/* Sort Order */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span style={filterLabelStyle}>SORT BY</span>
                            <select
                                value={activeSort}
                                onChange={e => updateParams({ sort: e.target.value, page: '1' })}
                                style={{ ...filterSelectStyle, minWidth: 150 }}
                            >
                                <option value="date_desc">Newest First</option>
                                <option value="date_asc">Oldest First</option>
                                <option value="total_desc">Highest Amount</option>
                                <option value="total_asc">Lowest Amount</option>
                                <option value="follow_up">📞 Follow-up (Overdue First)</option>
                            </select>
                        </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        {/* Result Counter Box */}
                        <div style={{
                            padding: '6px 14px', borderRadius: 'var(--radius-md)',
                            background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)',
                            fontSize: 12, fontWeight: 700, color: 'var(--color-text-primary)',
                            display: 'flex', alignItems: 'center', gap: 6
                        }}>
                            <Package size={14} style={{ color: 'var(--color-accent)' }} />
                            <span>{total} orders</span>
                        </div>

                        {/* Reset Filters button */}
                        <button
                            onClick={handleResetFilters}
                            title="Reset all filters"
                            style={{
                                display: 'inline-flex', alignItems: 'center', gap: 6,
                                padding: '7px 12px', background: 'transparent',
                                border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)',
                                color: 'var(--color-text-secondary)', fontSize: 12, fontWeight: 600,
                                cursor: 'pointer', transition: 'all var(--transition-fast)'
                            }}
                        >
                            <RotateCcw size={12} /> Reset
                        </button>
                    </div>
                </div>
            </div>

            {/* Selection Banner */}
            {selectedIds.length === orders.length && total > orders.length && (
                <div style={{
                    padding: '10px 16px', borderRadius: 'var(--radius-md)', marginBottom: 12,
                    background: 'var(--color-accent-glow)', border: '1px solid var(--color-accent)',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13
                }}>
                    <span>
                        All <strong>{orders.length}</strong> orders on this page are selected ({total} total match current filter).
                    </span>
                </div>
            )}

            {/* 4. Desktop Orders Table View */}
            <div className="orders-table-wrapper" style={{
                background: 'var(--color-bg-secondary)', borderRadius: 'var(--radius-lg)',
                border: '1px solid var(--color-border)', overflow: 'hidden',
                boxShadow: 'var(--shadow-sm)'
            }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                    <thead>
                        <tr style={{
                            background: 'var(--color-bg-tertiary)', borderBottom: '1px solid var(--color-border)',
                            fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase',
                            letterSpacing: '0.5px'
                        }}>
                            <th style={{ width: 42, padding: '12px 10px', textAlign: 'center' }}>
                                <input
                                    type="checkbox"
                                    checked={selectedIds.length === orders.length && orders.length > 0}
                                    onChange={toggleSelectAllPage}
                                    style={{ cursor: 'pointer', accentColor: 'var(--color-accent)' }}
                                    aria-label="Select all orders on this page"
                                />
                            </th>
                            <th style={{ width: 36, padding: '12px 6px', textAlign: 'center' }}>SL</th>
                            <th style={{ width: 140, padding: '12px 8px' }}>ACTION</th>
                            <th style={{ width: 160, padding: '12px 8px' }}>INVOICE</th>
                            <th style={{ width: 220, padding: '12px 8px' }}>CUSTOMER</th>
                            <th style={{ padding: '12px 8px' }}>PRODUCT</th>
                            <th style={{ width: 140, padding: '12px 8px' }}>STATUS</th>
                            <th style={{ width: 80, padding: '12px 8px', textAlign: 'center' }}>FRAUD</th>
                            <th style={{ width: 150, padding: '12px 12px', textAlign: 'right' }}>AMOUNT</th>
                        </tr>
                    </thead>
                    <tbody>
                        {orders.length === 0 ? (
                            <tr>
                                <td colSpan={9} style={{ padding: '60px 20px', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                    <Package size={36} style={{ color: 'var(--color-border-hover)', marginBottom: 12, display: 'inline-block' }} />
                                    <h3 style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-text-primary)', marginBottom: 4 }}>
                                        No Orders Found
                                    </h3>
                                    <p style={{ fontSize: 13, marginBottom: 16 }}>
                                        No orders match your current filter and search criteria.
                                    </p>
                                    <button
                                        onClick={handleResetFilters}
                                        style={{
                                            padding: '8px 16px', background: 'var(--color-bg-elevated)',
                                            border: '1px solid var(--color-border)', borderRadius: 'var(--radius-md)',
                                            color: 'var(--color-accent)', fontSize: 12, fontWeight: 600, cursor: 'pointer'
                                        }}
                                    >
                                        Clear Filters
                                    </button>
                                </td>
                            </tr>
                        ) : (
                            orders.map((order, idx) => {
                                const isSelected = selectedIds.includes(order.id);
                                const statusStyle = getStatusBadgeStyle(order.status);
                                const paymentStyle = getPaymentBadgeStyle(order.payment_status);
                                const fraudStyle = getFraudScoreStyle(order.fraud_score);
                                const waUrl = getWhatsAppUrl(order.shipping_phone);
                                const slNumber = (activePage - 1) * activeLimit + (idx + 1);

                                return (
                                    <tr
                                        key={order.id}
                                        style={{
                                            borderBottom: '1px solid var(--color-border)',
                                            background: isSelected ? 'var(--color-accent-glow)' : 'transparent',
                                            transition: 'background var(--transition-fast)'
                                        }}
                                        className="order-table-row"
                                    >
                                        {/* 1. Checkbox */}
                                        <td style={{ padding: '10px', textAlign: 'center' }}>
                                            <input
                                                type="checkbox"
                                                checked={isSelected}
                                                onChange={() => toggleRowSelect(order.id)}
                                                style={{ cursor: 'pointer', accentColor: 'var(--color-accent)' }}
                                                aria-label={`Select order ${order.order_number}`}
                                            />
                                        </td>

                                        {/* 2. SL */}
                                        <td style={{ padding: '10px 6px', textAlign: 'center', fontSize: 12, color: 'var(--color-text-muted)' }}>
                                            {slNumber}
                                        </td>

                                        {/* 3. Action Cluster */}
                                        <td style={{ padding: '10px 8px' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                                {/* Edit -> /admin/orders/[id] */}
                                                <Link
                                                    href={`/admin/orders/${order.id}`}
                                                    title="Edit Order Details"
                                                    style={actionIconButtonStyle}
                                                >
                                                    <Edit3 size={13} />
                                                </Link>

                                                {/* Print Invoice */}
                                                <Link
                                                    href={`/admin/orders/${order.id}/invoice`}
                                                    title="Print Order Invoice"
                                                    style={actionIconButtonStyle}
                                                >
                                                    <Printer size={13} />
                                                </Link>

                                                {/* Assign Staff with handledCount badge */}
                                                <button
                                                    onClick={() => {
                                                        setSelectedIds([order.id]);
                                                        setTargetStaffId(order.assigned_to?.userId || '');
                                                        setAssignModalOpen(true);
                                                    }}
                                                    title={`Assigned to: ${order.assigned_to?.name || 'None'} (Handled ${order.handled_count} times)`}
                                                    style={{ ...actionIconButtonStyle, position: 'relative' }}
                                                >
                                                    <UserCheck size={13} />
                                                    {order.handled_count > 0 && (
                                                        <span style={{
                                                            position: 'absolute', top: -3, right: -3,
                                                            background: 'var(--color-accent)', color: '#0a0a0b',
                                                            borderRadius: '50%', width: 14, height: 14,
                                                            fontSize: 9, fontWeight: 800, display: 'flex',
                                                            alignItems: 'center', justifyContent: 'center'
                                                        }}>
                                                            {order.handled_count}
                                                        </span>
                                                    )}
                                                </button>

                                                {/* History Drawer */}
                                                <button
                                                    onClick={() => setHistoryOrder(order)}
                                                    title="View Status History Timeline"
                                                    style={actionIconButtonStyle}
                                                >
                                                    <History size={13} />
                                                </button>

                                                {/* Callback Reminder Action */}
                                                <button
                                                    onClick={() => handleOpenCallbackModal(order)}
                                                    title={order.follow_up?.is_overdue
                                                        ? `Overdue Callback (${formatOverdueMinutes(order.follow_up.overdue_minutes)}):\n${order.follow_up.note || 'No note'}\nClick to manage`
                                                        : order.follow_up?.scheduled_at
                                                            ? `Scheduled Callback (${formatScheduledTime(order.follow_up.scheduled_at)}):\n${order.follow_up.note || 'No note'}\nClick to manage`
                                                            : "Schedule customer callback reminder"
                                                    }
                                                    style={{
                                                        ...actionIconButtonStyle,
                                                        color: order.follow_up?.is_overdue ? '#ef4444' : order.follow_up?.scheduled_at ? '#06b6d4' : 'var(--color-text-secondary)',
                                                        background: order.follow_up?.is_overdue ? 'rgba(239, 68, 68, 0.15)' : 'none',
                                                    }}
                                                >
                                                    <PhoneCall size={13} />
                                                </button>

                                                {/* Courier Dispatch / Status Sync / Quick Confirm */}
                                                {order.courier?.consignmentId ? (
                                                    <button
                                                        onClick={() => handleExecuteSync([order.id])}
                                                        disabled={syncInProgress}
                                                        title={`Sync Courier Status (${order.courier.provider?.toUpperCase()} - ${order.courier.status || 'Booked'})`}
                                                        style={{ ...actionIconButtonStyle, color: 'var(--color-accent)' }}
                                                    >
                                                        {syncInProgress ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <RefreshCw size={13} />}
                                                    </button>
                                                ) : (order.status === 'confirmed' || order.status === 'processing') ? (
                                                    <>
                                                        <button
                                                            onClick={() => handleOneClickPathao(order)}
                                                            disabled={oneClickBookingId === order.id}
                                                            title="1-Click Pathao Express Booking (No popups)"
                                                            style={{
                                                                ...actionIconButtonStyle,
                                                                color: '#ef4444',
                                                                background: 'rgba(239, 68, 68, 0.12)',
                                                            }}
                                                        >
                                                            {oneClickBookingId === order.id ? (
                                                                <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} />
                                                            ) : (
                                                                <Zap size={13} />
                                                            )}
                                                        </button>
                                                        <button
                                                            onClick={() => handleOpenBooking('steadfast', [order.id])}
                                                            title="Book Courier Dispatch (Options)"
                                                            style={{ ...actionIconButtonStyle, color: '#22c55e' }}
                                                        >
                                                            <Truck size={13} />
                                                        </button>
                                                    </>
                                                ) : order.status === 'pending' ? (
                                                    <>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleInlineStatusChange(order, 'confirmed')}
                                                            disabled={updatingRowId === order.id}
                                                            title="Confirm Pending Order"
                                                            style={{
                                                                ...actionIconButtonStyle,
                                                                color: '#3b82f6',
                                                                background: 'rgba(59, 130, 246, 0.14)',
                                                            }}
                                                        >
                                                            {updatingRowId === order.id ? (
                                                                <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} />
                                                            ) : (
                                                                <CheckCircle2 size={13} />
                                                            )}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleInlineStatusChange(order, 'processing')}
                                                            disabled={updatingRowId === order.id}
                                                            title="Set Order Directly to Processing"
                                                            style={{
                                                                ...actionIconButtonStyle,
                                                                color: '#14b8a6',
                                                                background: 'rgba(20, 184, 166, 0.14)',
                                                            }}
                                                        >
                                                            {updatingRowId === order.id ? (
                                                                <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} />
                                                            ) : (
                                                                <RefreshCw size={13} />
                                                            )}
                                                        </button>
                                                    </>
                                                ) : null}

                                                {/* Delete Soft */}
                                                <button
                                                    onClick={() => {
                                                        setSingleDeleteId(order.id);
                                                        setDeleteConfirmOpen(true);
                                                    }}
                                                    title="Delete Order (Soft Delete)"
                                                    style={{ ...actionIconButtonStyle, color: 'var(--color-error)' }}
                                                >
                                                    <Trash2 size={13} />
                                                </button>
                                            </div>
                                        </td>

                                        {/* 4. Invoice */}
                                        <td style={{ padding: '10px 8px' }}>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                    <Link
                                                        href={`/admin/orders/${order.id}`}
                                                        style={{
                                                            fontSize: 13, fontWeight: 800, color: 'var(--color-text-primary)',
                                                            textDecoration: 'none', fontFamily: "'Inter', sans-serif"
                                                        }}
                                                    >
                                                        #{order.order_number}
                                                    </Link>
                                                    <button
                                                        onClick={() => copyToClipboard(order.order_number, `inv-${order.id}`)}
                                                        title="Copy Order Number"
                                                        style={copyButtonStyle}
                                                    >
                                                        {copiedKey === `inv-${order.id}` ? <Check size={11} style={{ color: 'var(--color-success)' }} /> : <Copy size={11} />}
                                                    </button>
                                                </div>

                                                <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                                    ID: {order.id.slice(-6)}
                                                </div>
                                                <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                                    {new Date(order.created_at).toLocaleDateString('en-US', {
                                                        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
                                                    })}
                                                </div>
                                                <div>
                                                    <span style={{
                                                        display: 'inline-block', padding: '1px 6px',
                                                        borderRadius: 'var(--radius-sm)', fontSize: 10,
                                                        fontWeight: 700, textTransform: 'capitalize',
                                                        background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)',
                                                        color: 'var(--color-text-secondary)'
                                                    }}>
                                                        {order.source}
                                                    </span>
                                                </div>
                                            </div>
                                        </td>

                                        {/* 5. Customer */}
                                        <td style={{ padding: '10px 8px' }}>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                                                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                                    {order.shipping_name || 'Anonymous Customer'}
                                                </div>

                                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                    <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', fontFamily: 'monospace' }}>
                                                        {order.shipping_phone || '-'}
                                                    </span>
                                                    {order.shipping_phone && (
                                                        <>
                                                            <button
                                                                onClick={() => copyToClipboard(order.shipping_phone || '', `ph-${order.id}`)}
                                                                title="Copy Phone Number"
                                                                style={copyButtonStyle}
                                                            >
                                                                {copiedKey === `ph-${order.id}` ? <Check size={11} style={{ color: 'var(--color-success)' }} /> : <Copy size={11} />}
                                                            </button>

                                                            {waUrl && (
                                                                <a
                                                                    href={waUrl}
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                    title="Open WhatsApp Chat"
                                                                    style={{
                                                                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                                                        width: 20, height: 20, borderRadius: 'var(--radius-sm)',
                                                                        background: '#25D366', color: '#ffffff', textDecoration: 'none'
                                                                    }}
                                                                >
                                                                    <MessageCircle size={12} />
                                                                </a>
                                                            )}
                                                        </>
                                                    )}
                                                </div>

                                                {/* Short Address / District */}
                                                <div style={{ fontSize: 11, color: 'var(--color-text-muted)', lineHeight: 1.3 }}>
                                                    {order.shipping_city || order.shipping_address_line_1 || 'No address specified'}
                                                </div>

                                                {/* Internal Note highlighted chip */}
                                                {order.internal_note && (
                                                    <div style={{
                                                        display: 'inline-block', padding: '2px 6px',
                                                        borderRadius: 'var(--radius-sm)', fontSize: 10,
                                                        fontWeight: 600, background: 'rgba(201, 169, 110, 0.15)',
                                                        border: '1px dashed var(--color-accent)', color: 'var(--color-accent)',
                                                        maxWidth: 200, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
                                                    }}>
                                                        📝 {order.internal_note}
                                                    </div>
                                                )}
                                            </div>
                                        </td>

                                        {/* 6. Product Chips (up to 2 items + "+N more") */}
                                        <td style={{ padding: '10px 8px' }}>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                                {order.order_items.slice(0, 2).map(item => (
                                                    <div
                                                        key={item.id}
                                                        style={{
                                                            display: 'flex', alignItems: 'center', gap: 8,
                                                            padding: '4px 8px', background: 'var(--color-bg-tertiary)',
                                                            borderRadius: 'var(--radius-sm)', border: '1px solid var(--color-border)',
                                                            maxWidth: 320
                                                        }}
                                                    >
                                                        <div style={{
                                                            width: 28, height: 28, borderRadius: 4, overflow: 'hidden',
                                                            background: '#000', flexShrink: 0
                                                        }}>
                                                            <img
                                                                src={item.product_image || '/no-image.svg'}
                                                                alt={item.product_name}
                                                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                                            />
                                                        </div>
                                                        <div style={{ minWidth: 0, flex: 1 }}>
                                                            <div style={{
                                                                fontSize: 12, fontWeight: 700, color: 'var(--color-text-primary)',
                                                                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
                                                            }}>
                                                                {item.product_name}
                                                            </div>
                                                            <div style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>
                                                                × {item.quantity} {item.size_label ? `| ${item.size_label}` : ''} {item.sku ? `| ${item.sku}` : ''}
                                                            </div>
                                                        </div>
                                                    </div>
                                                ))}

                                                {/* More items indicator */}
                                                {order.order_items.length > 2 && (
                                                    <button
                                                        onClick={() => setMoreProductsOrder(order)}
                                                        style={{
                                                            alignSelf: 'flex-start', background: 'none', border: 'none',
                                                            fontSize: 11, fontWeight: 700, color: 'var(--color-accent)',
                                                            cursor: 'pointer', padding: '2px 4px'
                                                        }}
                                                    >
                                                        +{order.order_items.length - 2} more items...
                                                    </button>
                                                )}
                                            </div>
                                        </td>

                                        {/* 7. Status & Assigned Staff */}
                                        <td style={{ padding: '10px 8px' }}>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                                {/* Inline Status Selector & Quick Confirm */}
                                                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                                                    <select
                                                        value={order.status}
                                                        disabled={updatingRowId === order.id}
                                                        onChange={(e) => handleInlineStatusChange(order, e.target.value)}
                                                        aria-label={`Change status for order ${order.order_number}`}
                                                        style={{
                                                            display: 'inline-flex', alignItems: 'center',
                                                            padding: '3px 8px', borderRadius: 'var(--radius-full)',
                                                            fontSize: 11, fontWeight: 700,
                                                            background: statusStyle.bg, color: statusStyle.color,
                                                            border: `1px solid ${statusStyle.border}`,
                                                            cursor: updatingRowId === order.id ? 'wait' : 'pointer',
                                                            outline: 'none',
                                                        }}
                                                    >
                                                        {Array.from(new Set([order.status, ...(VALID_ORDER_TRANSITIONS[order.status] || [])])).map(st => (
                                                            <option key={st} value={st} style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text-primary)' }}>
                                                                {formatStatusLabel(st)}
                                                            </option>
                                                        ))}
                                                    </select>
                                                    {order.status === 'pending' && (
                                                        <>
                                                            <button
                                                                type="button"
                                                                disabled={updatingRowId === order.id}
                                                                onClick={() => handleInlineStatusChange(order, 'confirmed')}
                                                                style={{
                                                                    padding: '2px 7px',
                                                                    borderRadius: 'var(--radius-full)',
                                                                    fontSize: 10,
                                                                    fontWeight: 700,
                                                                    background: 'rgba(59, 130, 246, 0.16)',
                                                                    color: '#3b82f6',
                                                                    border: '1px solid rgba(59, 130, 246, 0.35)',
                                                                    cursor: updatingRowId === order.id ? 'wait' : 'pointer',
                                                                }}
                                                            >
                                                                ✓ Confirm
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={updatingRowId === order.id}
                                                                onClick={() => handleInlineStatusChange(order, 'processing')}
                                                                title="Move directly from Pending to Processing"
                                                                style={{
                                                                    padding: '2px 7px',
                                                                    borderRadius: 'var(--radius-full)',
                                                                    fontSize: 10,
                                                                    fontWeight: 700,
                                                                    background: 'rgba(20, 184, 166, 0.16)',
                                                                    color: '#14b8a6',
                                                                    border: '1px solid rgba(20, 184, 166, 0.35)',
                                                                    cursor: updatingRowId === order.id ? 'wait' : 'pointer',
                                                                }}
                                                            >
                                                                ⚙ Process
                                                            </button>
                                                        </>
                                                    )}
                                                </div>

                                                {order.status === 'cancelled' && order.cancellation_reason && (
                                                    <div
                                                        style={{
                                                            marginTop: 2,
                                                            padding: '4px 7px',
                                                            borderRadius: 6,
                                                            background: 'var(--color-danger-bg)',
                                                            border: '1px solid rgba(239, 68, 68, 0.28)',
                                                            color: 'var(--color-danger-text)',
                                                            fontSize: 10,
                                                            fontWeight: 600,
                                                            overflow: 'hidden',
                                                            textOverflow: 'ellipsis',
                                                            whiteSpace: 'nowrap',
                                                            maxWidth: 185,
                                                        }}
                                                        title={order.cancellation_reason}
                                                    >
                                                        Reason: {order.cancellation_reason}
                                                    </div>
                                                )}

                                                <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                                    {order.assigned_to?.name ? (
                                                        <span>👤 {order.assigned_to.name}</span>
                                                    ) : (
                                                        <span style={{ fontStyle: 'italic' }}>Unassigned</span>
                                                    )}
                                                </div>

                                                {/* Follow-up / Callback Reminder Pill */}
                                                {order.follow_up?.is_overdue ? (
                                                    <button
                                                        onClick={() => handleOpenCallbackModal(order)}
                                                        style={{
                                                            display: 'inline-flex', alignItems: 'center', gap: 4,
                                                            padding: '2px 8px', borderRadius: 'var(--radius-sm)',
                                                            fontSize: 10, fontWeight: 800,
                                                            background: 'rgba(239, 68, 68, 0.18)', color: '#ef4444',
                                                            border: '1px solid rgba(239, 68, 68, 0.4)',
                                                            cursor: 'pointer', textAlign: 'left',
                                                            marginTop: 2,
                                                        }}
                                                        title={`${order.follow_up.kind === 'reorder' ? 'Refill / Reorder Due' : 'Overdue Callback'} (${formatOverdueMinutes(order.follow_up.overdue_minutes)}):\n${order.follow_up.note || 'No note'}\nClick to resolve or reschedule`}
                                                    >
                                                        <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#ef4444', flexShrink: 0 }} />
                                                        <span>
                                                            {order.follow_up.kind === 'reorder' ? 'Refill Due · ' : 'Overdue '}
                                                            {formatOverdueMinutes(order.follow_up.overdue_minutes)}
                                                        </span>
                                                    </button>
                                                ) : order.follow_up?.status === 'pending' && order.follow_up.scheduled_at ? (
                                                    <button
                                                        onClick={() => handleOpenCallbackModal(order)}
                                                        style={{
                                                            display: 'inline-flex', alignItems: 'center', gap: 4,
                                                            padding: '2px 8px', borderRadius: 'var(--radius-sm)',
                                                            fontSize: 10, fontWeight: 700,
                                                            background: order.follow_up.kind === 'reorder' ? 'rgba(168, 85, 247, 0.14)' : 'rgba(6, 182, 212, 0.14)',
                                                            color: order.follow_up.kind === 'reorder' ? '#a855f7' : '#06b6d4',
                                                            border: `1px solid ${order.follow_up.kind === 'reorder' ? 'rgba(168, 85, 247, 0.35)' : 'rgba(6, 182, 212, 0.3)'}`,
                                                            cursor: 'pointer', textAlign: 'left',
                                                            marginTop: 2,
                                                        }}
                                                        title={`${order.follow_up.kind === 'reorder' ? 'Reorder Reminder' : 'Scheduled Callback'} (${formatScheduledTime(order.follow_up.scheduled_at)}):\n${order.follow_up.note || 'No note'}\nClick to manage`}
                                                    >
                                                        <CalendarClock size={11} style={{ flexShrink: 0 }} />
                                                        <span>
                                                            {order.follow_up.kind === 'reorder' ? 'Refill · ' : ''}
                                                            {formatScheduledTime(order.follow_up.scheduled_at)}
                                                        </span>
                                                    </button>
                                                ) : (order.status === 'on_hold' || order.status === 'scheduled') ? (
                                                    <button
                                                        onClick={() => handleOpenCallbackModal(order)}
                                                        style={{
                                                            display: 'inline-flex', alignItems: 'center', gap: 4,
                                                            padding: '2px 6px', borderRadius: 'var(--radius-sm)',
                                                            fontSize: 10, fontWeight: 600,
                                                            background: 'transparent', color: '#f59e0b',
                                                            border: '1px dashed rgba(245, 158, 11, 0.5)',
                                                            cursor: 'pointer',
                                                            marginTop: 2,
                                                        }}
                                                        title="No callback scheduled for this order. Click to set a callback reminder."
                                                    >
                                                        <Clock size={10} /> + Callback
                                                    </button>
                                                ) : null}
                                            </div>
                                        </td>

                                        {/* 8. Fraud Risk */}
                                        <td style={{ padding: '10px 8px', textAlign: 'center' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                                                <span style={{
                                                    fontSize: 12, fontWeight: 700, color: fraudStyle.color,
                                                    padding: '2px 6px', borderRadius: 'var(--radius-sm)',
                                                    background: fraudStyle.bg
                                                }}>
                                                    {fraudStyle.text}
                                                </span>
                                                <button
                                                    onClick={() => setFraudPopoverOrder(order)}
                                                    title="View Fraud Risk Assessment"
                                                    style={{
                                                        background: 'none', border: 'none', color: 'var(--color-text-muted)',
                                                        cursor: 'pointer', padding: 2
                                                    }}
                                                >
                                                    <Search size={12} />
                                                </button>
                                            </div>
                                        </td>

                                        {/* 9. Amount & Courier */}
                                        <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-end' }}>
                                                <div style={{ fontSize: 14, fontWeight: 800, color: 'var(--color-text-primary)' }}>
                                                    ৳{order.total.toLocaleString()}
                                                </div>

                                                {/* Courier info */}
                                                <div style={{ fontSize: 10, color: 'var(--color-text-muted)', lineHeight: 1.3 }}>
                                                    {order.courier?.provider ? (
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, justifyContent: 'flex-end' }}>
                                                            <strong style={{ color: 'var(--color-text-primary)' }}>
                                                                {order.courier.provider.toUpperCase()}
                                                            </strong>
                                                            <span style={envBadgeMiniStyle(order.courier.environment || 'live')}>
                                                                {order.courier.environment?.toUpperCase() || 'LIVE'}
                                                            </span>
                                                        </div>
                                                    ) : (order.status === 'confirmed' || order.status === 'processing') ? (
                                                        <button
                                                            onClick={() => handleOneClickPathao(order)}
                                                            disabled={oneClickBookingId === order.id}
                                                            style={{
                                                                display: 'inline-flex', alignItems: 'center', gap: 3,
                                                                padding: '2px 6px', borderRadius: 'var(--radius-sm)',
                                                                fontSize: 10, fontWeight: 700,
                                                                background: 'rgba(239, 68, 68, 0.12)',
                                                                color: '#ef4444',
                                                                border: '1px solid rgba(239, 68, 68, 0.3)',
                                                                cursor: 'pointer',
                                                                margin: '2px 0',
                                                            }}
                                                            title="1-Click Pathao Express Booking"
                                                        >
                                                            {oneClickBookingId === order.id ? (
                                                                <Loader2 size={10} style={{ animation: 'spin 1s linear infinite' }} />
                                                            ) : (
                                                                <Zap size={10} />
                                                            )}
                                                            1-Click Pathao
                                                        </button>
                                                    ) : order.status === 'pending' ? (
                                                        <div style={{ color: '#f59e0b', fontWeight: 600 }}>Pending review</div>
                                                    ) : null}
                                                    {order.courier?.consignmentId && (
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 3, justifyContent: 'flex-end' }}>
                                                            <span style={{ fontFamily: 'monospace' }}>{order.courier.consignmentId}</span>
                                                            {order.tracking_url && (
                                                                <a
                                                                    href={order.tracking_url}
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                    title="Open Tracking Portal"
                                                                    style={{ color: 'var(--color-accent)', display: 'inline-flex' }}
                                                                >
                                                                    <ExternalLink size={10} />
                                                                </a>
                                                            )}
                                                        </div>
                                                    )}
                                                    {order.courier?.status && (
                                                        <div style={{ textTransform: 'capitalize', color: 'var(--color-text-secondary)', fontWeight: 600 }}>
                                                            {order.courier.status.replace(/_/g, ' ')}
                                                        </div>
                                                    )}
                                                    {order.courier?.needsReview && (
                                                        <div style={{ color: '#ef4444', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 2, justifyContent: 'flex-end' }}>
                                                            <AlertTriangle size={10} /> Needs Review
                                                        </div>
                                                    )}
                                                    {(order.status === 'paid_return' || order.courier?.status === 'paid_return') &&
                                                        typeof order.courier?.collectedAmount === 'number' &&
                                                        order.courier.collectedAmount > 0 && (
                                                        <div style={{ color: '#22c55e', fontWeight: 700 }}>
                                                            Return Paid: ৳{order.courier.collectedAmount.toLocaleString()}
                                                        </div>
                                                    )}
                                                    <div>{order.shipping_cost > 0 ? `Ship: ৳${order.shipping_cost}` : 'Free Ship'}</div>
                                                </div>

                                                {/* Payment Status badge */}
                                                <span style={{
                                                    display: 'inline-block', padding: '2px 6px',
                                                    borderRadius: 'var(--radius-sm)', fontSize: 10, fontWeight: 700,
                                                    background: paymentStyle.bg, color: paymentStyle.color
                                                }}>
                                                    {paymentStyle.label}
                                                </span>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>

            {/* Mobile Cards View (Below lg breakpoint) */}
            <div className="orders-mobile-card-list" style={{ display: 'none', flexDirection: 'column', gap: 12 }}>
                {orders.map(order => {
                    const isSelected = selectedIds.includes(order.id);
                    const statusStyle = getStatusBadgeStyle(order.status);
                    const paymentStyle = getPaymentBadgeStyle(order.payment_status);

                    return (
                        <div
                            key={order.id}
                            style={{
                                padding: 14, borderRadius: 'var(--radius-md)',
                                background: isSelected ? 'var(--color-accent-glow)' : 'var(--color-bg-secondary)',
                                border: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column', gap: 10
                            }}
                        >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                    <input
                                        type="checkbox"
                                        checked={isSelected}
                                        onChange={() => toggleRowSelect(order.id)}
                                        style={{ accentColor: 'var(--color-accent)' }}
                                    />
                                    <Link href={`/admin/orders/${order.id}`} style={{ fontWeight: 800, fontSize: 14 }}>
                                        #{order.order_number}
                                    </Link>
                                </div>
                                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                    <span style={{
                                        padding: '2px 8px', borderRadius: 'var(--radius-full)',
                                        fontSize: 10, fontWeight: 700, background: paymentStyle.bg, color: paymentStyle.color
                                    }}>
                                        {paymentStyle.label}
                                    </span>
                                    <select
                                        value={order.status}
                                        disabled={updatingRowId === order.id}
                                        onChange={(e) => handleInlineStatusChange(order, e.target.value)}
                                        aria-label={`Change status for order ${order.order_number}`}
                                        style={{
                                            padding: '2px 8px', borderRadius: 'var(--radius-full)',
                                            fontSize: 10, fontWeight: 700,
                                            background: statusStyle.bg, color: statusStyle.color,
                                            border: `1px solid ${statusStyle.border}`,
                                            cursor: updatingRowId === order.id ? 'wait' : 'pointer',
                                            outline: 'none',
                                        }}
                                    >
                                        {Array.from(new Set([order.status, ...(VALID_ORDER_TRANSITIONS[order.status] || [])])).map(st => (
                                            <option key={st} value={st} style={{ background: 'var(--color-bg-secondary)', color: 'var(--color-text-primary)' }}>
                                                {formatStatusLabel(st)}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </div>

                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--color-text-secondary)' }}>
                                <span>{order.shipping_name || 'Anonymous'}</span>
                                <span style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>৳{order.total}</span>
                            </div>

                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--color-border)', paddingTop: 8 }}>
                                <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                    {order.shipping_phone || '-'}
                                </span>
                                <div style={{ display: 'flex', gap: 6 }}>
                                    <Link href={`/admin/orders/${order.id}`} style={actionIconButtonStyle}>
                                        <Edit3 size={13} />
                                    </Link>
                                    <Link href={`/admin/orders/${order.id}/invoice`} style={actionIconButtonStyle}>
                                        <Printer size={13} />
                                    </Link>
                                    <button onClick={() => setHistoryOrder(order)} style={actionIconButtonStyle}>
                                        <History size={13} />
                                    </button>
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* 5. Pagination Bar */}
            <div style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                flexWrap: 'wrap', gap: 12, marginTop: 20, padding: '12px 16px',
                background: 'var(--color-bg-secondary)', borderRadius: 'var(--radius-md)',
                border: '1px solid var(--color-border)'
            }}>
                <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                    Showing <strong>{orders.length > 0 ? (activePage - 1) * activeLimit + 1 : 0}</strong> to{' '}
                    <strong>{Math.min(activePage * activeLimit, total)}</strong> of <strong>{total}</strong> orders
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                        disabled={activePage <= 1}
                        onClick={() => updateParams({ page: '1' })}
                        title="First Page"
                        style={paginationNavBtnStyle}
                    >
                        <ChevronsLeft size={14} />
                    </button>
                    <button
                        disabled={activePage <= 1}
                        onClick={() => updateParams({ page: String(activePage - 1) })}
                        title="Previous Page"
                        style={paginationNavBtnStyle}
                    >
                        <ChevronLeft size={14} />
                    </button>

                    <span style={{ fontSize: 12, padding: '0 8px', color: 'var(--color-text-secondary)' }}>
                        Page <strong>{activePage}</strong> of <strong>{totalPages}</strong>
                    </span>

                    <button
                        disabled={activePage >= totalPages}
                        onClick={() => updateParams({ page: String(activePage + 1) })}
                        title="Next Page"
                        style={paginationNavBtnStyle}
                    >
                        <ChevronRight size={14} />
                    </button>
                    <button
                        disabled={activePage >= totalPages}
                        onClick={() => updateParams({ page: String(totalPages) })}
                        title="Last Page"
                        style={paginationNavBtnStyle}
                    >
                        <ChevronsRight size={14} />
                    </button>
                </div>
            </div>

            {/* 6. Sticky Bottom Bulk Action Bar */}
            {selectedIds.length > 0 && (
                <div style={{
                    position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)',
                    zIndex: 900, background: 'var(--color-bg-secondary)',
                    border: '1px solid var(--color-accent)', borderRadius: 'var(--radius-lg)',
                    padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10,
                    boxShadow: '0 12px 32px rgba(0,0,0,0.6)', backdropFilter: 'blur(10px)',
                    maxWidth: '95vw', overflowX: 'auto'
                }}>
                    <div style={{
                        fontSize: 12, fontWeight: 700, color: 'var(--color-text-primary)',
                        paddingRight: 10, borderRight: '1px solid var(--color-border)', whiteSpace: 'nowrap'
                    }}>
                        {selectedIds.length} selected
                    </div>

                    {/* Working Phase 1 Actions */}
                    <button
                        onClick={() => setStatusModalOpen(true)}
                        style={bulkActionWorkingBtnStyle}
                    >
                        <RefreshCw size={13} /> Status
                    </button>

                    <button
                        onClick={() => setAssignModalOpen(true)}
                        style={bulkActionWorkingBtnStyle}
                    >
                        <UserCheck size={13} /> Assign
                    </button>

                    <button
                        onClick={() => handleOpenCallbackModal()}
                        style={{ ...bulkActionWorkingBtnStyle, color: '#06b6d4', borderColor: 'rgba(6, 182, 212, 0.3)' }}
                        title="Schedule callback reminder for selected orders"
                    >
                        <PhoneCall size={13} /> Callback
                    </button>

                    <button
                        onClick={handleAutoAssign}
                        disabled={autoAssigning}
                        style={{ ...bulkActionWorkingBtnStyle, background: 'var(--color-badge-gold-bg)', color: 'var(--color-badge-gold-text)', borderColor: 'var(--color-badge-gold-border)' }}
                        title="Auto-assign selected orders round-robin to active agents"
                    >
                        {autoAssigning ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <Sparkles size={13} />} Auto-Assign
                    </button>

                    <button
                        onClick={handleUnassignSelected}
                        disabled={actionLoading}
                        style={{ ...bulkActionWorkingBtnStyle, color: 'var(--color-text-secondary)' }}
                        title="Unassign selected orders"
                    >
                        <UserCheck size={13} /> Unassign
                    </button>

                    <button
                        onClick={() => setDeleteConfirmOpen(true)}
                        style={{ ...bulkActionWorkingBtnStyle, color: 'var(--color-error)' }}
                    >
                        <Trash2 size={13} /> Delete
                    </button>

                    <Link
                        href={`/admin/orders/print?ids=${selectedIds.join(',')}`}
                        target="_blank"
                        style={{ ...bulkActionWorkingBtnStyle, textDecoration: 'none' }}
                    >
                        <Printer size={13} /> Print ({selectedIds.length})
                    </Link>

                    {/* Disabled Phase 3 Buttons with tooltip */}
                    <button disabled title="Coming in Phase 3" style={bulkActionDisabledBtnStyle}>
                        <MessageCircle size={13} /> Chats
                    </button>
                    <button disabled title="Coming in Phase 3" style={bulkActionDisabledBtnStyle}>
                        <Sparkles size={13} /> AI Confirm
                    </button>

                    {/* Active Courier Booking Buttons */}
                    <button
                        onClick={() => handleOpenBooking('steadfast')}
                        style={{ ...bulkActionWorkingBtnStyle, background: 'rgba(34, 197, 94, 0.15)', color: '#22c55e', borderColor: 'rgba(34, 197, 94, 0.3)' }}
                        title={`Book with Steadfast (${courierAvail.steadfast?.status === 'mock' ? 'Mock' : (courierAvail.steadfast?.environment || 'LIVE').toUpperCase()})`}
                    >
                        <Truck size={13} /> Steadfast
                        <span style={envBadgeMiniStyle(courierAvail.steadfast?.status === 'mock' ? 'mock' : courierAvail.steadfast?.environment)}>
                            {courierAvail.steadfast?.status === 'mock' ? 'Mock' : (courierAvail.steadfast?.environment || 'LIVE').toUpperCase()}
                        </span>
                    </button>

                    <button
                        onClick={handleBulkOneClickPathao}
                        disabled={bookingInProgress}
                        style={{
                            ...bulkActionWorkingBtnStyle,
                            background: '#ef4444',
                            color: '#ffffff',
                            borderColor: '#ef4444',
                            fontWeight: 700,
                            boxShadow: '0 2px 8px rgba(239, 68, 68, 0.3)',
                        }}
                        title="1-Click Express Booking directly to Pathao Commerce for all selected orders (No modal)"
                    >
                        {bookingInProgress ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <Zap size={13} />}
                        1-Click Pathao
                    </button>

                    <button
                        onClick={() => handleOpenBooking('pathao')}
                        style={{ ...bulkActionWorkingBtnStyle, background: 'rgba(239, 68, 68, 0.15)', color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.3)' }}
                        title={`Book with Pathao (${courierAvail.pathao?.status === 'mock' ? 'Mock' : (courierAvail.pathao?.environment || 'LIVE').toUpperCase()})`}
                    >
                        <Truck size={13} /> Pathao
                        <span style={envBadgeMiniStyle(courierAvail.pathao?.status === 'mock' ? 'mock' : courierAvail.pathao?.environment)}>
                            {courierAvail.pathao?.status === 'mock' ? 'Mock' : (courierAvail.pathao?.environment || 'LIVE').toUpperCase()}
                        </span>
                    </button>

                    <button
                        onClick={() => handleOpenBooking('redx')}
                        style={{ ...bulkActionWorkingBtnStyle, background: 'rgba(234, 88, 12, 0.15)', color: '#ea580c', borderColor: 'rgba(234, 88, 12, 0.3)' }}
                        title={`Book with RedX (${courierAvail.redx?.status === 'mock' ? 'Mock' : 'Live'})`}
                    >
                        <Truck size={13} /> RedX
                        <span style={envBadgeMiniStyle(courierAvail.redx?.status === 'mock' ? 'mock' : 'live')}>
                            {courierAvail.redx?.status === 'mock' ? 'Mock' : 'Live'}
                        </span>
                    </button>

                    <button
                        onClick={() => handleOpenBooking('carrybee')}
                        style={{ ...bulkActionWorkingBtnStyle, background: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b', borderColor: 'rgba(245, 158, 11, 0.3)' }}
                        title={`Book with Carrybee (${courierAvail.carrybee?.status === 'mock' ? 'Mock' : 'Live'})`}
                    >
                        <Truck size={13} /> Carrybee
                        <span style={envBadgeMiniStyle(courierAvail.carrybee?.status === 'mock' ? 'mock' : 'live')}>
                            {courierAvail.carrybee?.status === 'mock' ? 'Mock' : 'Live'}
                        </span>
                    </button>

                    {/* Sync Courier Status */}
                    <button
                        onClick={() => handleExecuteSync()}
                        disabled={syncInProgress}
                        style={{ ...bulkActionWorkingBtnStyle, background: 'rgba(6, 182, 212, 0.15)', color: '#06b6d4', borderColor: 'rgba(6, 182, 212, 0.3)' }}
                        title="Sync Courier Status with active providers"
                    >
                        {syncInProgress ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <RefreshCw size={13} />} Sync Status
                    </button>

                    {/* Clear selection */}
                    <button
                        onClick={() => {
                            setSelectedIds([]);
                        }}
                        style={{
                            background: 'none', border: 'none', color: 'var(--color-text-muted)',
                            cursor: 'pointer', padding: 4, display: 'flex', alignItems: 'center'
                        }}
                        title="Clear Selection (Esc)"
                    >
                        <X size={15} />
                    </button>
                </div>
            )}

            {/* ================================================================ */}
            {/* 7. DRAWERS & MODALS                                             */}
            {/* ================================================================ */}

            {/* Status History Slide-over Drawer */}
            {historyOrder && (
                <div style={modalBackdropStyle} onClick={() => setHistoryOrder(null)}>
                    <div
                        style={{
                            position: 'fixed', right: 0, top: 0, bottom: 0, width: '100%', maxWidth: 440,
                            background: 'var(--color-bg-secondary)', borderLeft: '1px solid var(--color-border)',
                            padding: 24, zIndex: 1000, overflowY: 'auto', display: 'flex', flexDirection: 'column'
                        }}
                        onClick={e => e.stopPropagation()}
                    >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                            <div>
                                <h3 style={{ fontSize: 18, fontWeight: 700, fontFamily: "'Outfit', sans-serif" }}>
                                    Status Timeline
                                </h3>
                                <p style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                                    Order #{historyOrder.order_number}
                                </p>
                            </div>
                            <button onClick={() => setHistoryOrder(null)} style={iconCloseBtnStyle}>
                                <X size={18} />
                            </button>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, position: 'relative', paddingLeft: 12, flex: 1 }}>
                            <div style={{ position: 'absolute', left: 4, top: 8, bottom: 8, width: 2, background: 'var(--color-border)', zIndex: 1 }} />

                            {[
                                ...(historyOrder.status_history || []).map(h => ({
                                    id: h.id,
                                    isActivity: false,
                                    title: h.status.replace(/_/g, ' '),
                                    note: h.note,
                                    at: h.created_at,
                                })),
                                ...(historyOrder.activity || []).map((a, idx) => ({
                                    id: `act_${idx}_${a.at}`,
                                    isActivity: true,
                                    title: `${a.type.toUpperCase()}${a.by ? ` by ${a.by}` : ''}`,
                                    note: a.note,
                                    at: a.at,
                                })),
                            ]
                                .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
                                .map((item, i) => {
                                    const isLatest = i === 0;
                                    return (
                                        <div key={item.id} style={{ position: 'relative', zIndex: 2 }}>
                                            <div style={{
                                                position: 'absolute', left: -12, top: 4, width: 8, height: 8,
                                                borderRadius: '50%',
                                                background: item.isActivity ? '#06b6d4' : (isLatest ? 'var(--color-accent)' : 'var(--color-text-muted)'),
                                                border: `2px solid var(--color-bg-secondary)`
                                            }} />
                                            <div style={{ fontSize: 13, fontWeight: 700, color: isLatest ? 'var(--color-text-primary)' : 'var(--color-text-secondary)', textTransform: 'capitalize' }}>
                                                {item.title}
                                            </div>
                                            {item.note && (
                                                <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>
                                                    {item.note}
                                                </div>
                                            )}
                                            <div style={{ fontSize: 10, color: 'var(--color-text-muted)', marginTop: 4 }}>
                                                {new Date(item.at).toLocaleString('en-US', {
                                                    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
                                                })}
                                            </div>
                                        </div>
                                    );
                                })}
                        </div>
                    </div>
                </div>
            )}

            {/* Fraud Risk Popover Modal */}
            {fraudPopoverOrder && (
                <div style={modalBackdropStyle} onClick={() => setFraudPopoverOrder(null)}>
                    <div style={{ ...dialogBoxStyle, maxWidth: 640 }} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <ShieldAlert size={20} color={getFraudScoreStyle(fraudPopoverOrder.fraud_score).color} />
                                <h3 style={{ fontSize: 16, fontWeight: 700 }}>
                                    Multi-Courier History & Fraud Assessment
                                </h3>
                            </div>
                            <button onClick={() => setFraudPopoverOrder(null)} style={iconCloseBtnStyle}>
                                <X size={16} />
                            </button>
                        </div>

                        <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 14 }}>
                            {/* Order & Risk Score Header */}
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--color-bg-tertiary)', padding: '10px 14px', borderRadius: 'var(--radius-sm)', border: '1px solid var(--color-border)' }}>
                                <div>
                                    <div style={{ fontWeight: 800, color: 'var(--color-text-primary)' }}>Order #{fraudPopoverOrder.order_number}</div>
                                    <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Customer Phone: <strong style={{ color: 'var(--color-text-primary)' }}>{fraudPopoverOrder.shipping_phone || 'None'}</strong></div>
                                </div>
                                <div style={{ textAlign: 'right' }}>
                                    <span style={{
                                        fontSize: 14, fontWeight: 800,
                                        color: getFraudScoreStyle(fraudPopoverOrder.fraud_score).color,
                                        padding: '4px 10px', borderRadius: 'var(--radius-full)',
                                        background: getFraudScoreStyle(fraudPopoverOrder.fraud_score).bg,
                                        border: `1px solid ${getFraudScoreStyle(fraudPopoverOrder.fraud_score).color}40`,
                                        display: 'inline-block'
                                    }}>
                                        {fraudPopoverOrder.fraud_score !== null ? `${fraudPopoverOrder.fraud_score}% Risk` : 'Not computed'}
                                    </span>
                                </div>
                            </div>

                            {/* Multi-Courier 5-Carrier Breakdown */}
                            <div>
                                <span style={{ ...filterLabelStyle, display: 'block', marginBottom: 8 }}>
                                    5-COURIER CARRIER ECOSYSTEM (STEADFAST, PATHAO, REDX, CARRYBEE, PAPERFLY)
                                </span>

                                {loadingMultiCourier ? (
                                    <div style={{ padding: 16, textAlign: 'center', background: 'var(--color-bg-tertiary)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--color-border)' }}>
                                        <Loader2 size={18} style={{ animation: 'spin 1s linear infinite', margin: '0 auto 6px' }} />
                                        <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Querying 5 Bangladesh courier networks...</div>
                                    </div>
                                ) : multiCourierReport ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                        {/* Aggregate Success Banner */}
                                        <div style={{
                                            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                            padding: '8px 12px', borderRadius: 'var(--radius-sm)',
                                            background: multiCourierReport.overallSuccessRate >= 80 ? 'rgba(34, 197, 94, 0.12)' : multiCourierReport.overallSuccessRate >= 50 ? 'rgba(245, 158, 11, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                                            border: `1px solid ${multiCourierReport.overallSuccessRate >= 80 ? '#22c55e' : multiCourierReport.overallSuccessRate >= 50 ? '#f59e0b' : '#ef4444'}40`,
                                        }}>
                                            <div>
                                                <span style={{ fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                                    Overall Courier Delivery Success: {multiCourierReport.overallSuccessRate}%
                                                </span>
                                                <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                                    {multiCourierReport.totalDelivered} Delivered · {multiCourierReport.totalCancelled} Cancelled · {multiCourierReport.totalReturned} Returned ({multiCourierReport.totalParcels} total shipments)
                                                </div>
                                            </div>
                                            <span style={{
                                                fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 'var(--radius-full)',
                                                background: multiCourierReport.riskRating === 'safe' ? '#22c55e' : multiCourierReport.riskRating === 'caution' ? '#f59e0b' : '#ef4444',
                                                color: '#ffffff', textTransform: 'uppercase'
                                            }}>
                                                {multiCourierReport.riskRating === 'safe' ? 'Verified Low Risk' : multiCourierReport.riskRating === 'caution' ? 'Moderate Risk' : 'High Risk Profile'}
                                            </span>
                                        </div>

                                        {/* Individual Couriers Grid */}
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                                            {multiCourierReport.couriers.map((c, idx) => (
                                                <div key={idx} style={{
                                                    padding: '6px 8px', background: 'var(--color-bg-tertiary)',
                                                    borderRadius: 'var(--radius-sm)', border: '1px solid var(--color-border)',
                                                    fontSize: 11,
                                                }}>
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
                                                        <strong style={{ color: 'var(--color-text-primary)' }}>{c.courier.toUpperCase()}</strong>
                                                        <span style={{
                                                            fontWeight: 700,
                                                            color: c.successRate >= 80 ? '#22c55e' : c.successRate >= 50 ? '#f59e0b' : '#ef4444'
                                                        }}>
                                                            {c.successRate}%
                                                        </span>
                                                    </div>
                                                    <div style={{ color: 'var(--color-text-muted)' }}>
                                                        {c.deliveredCount} del · {c.returnedCount} ret · {c.cancelledCount} can
                                                    </div>
                                                </div>
                                            ))}

                                            {/* Shop History Card */}
                                            <div style={{
                                                padding: '6px 8px', background: 'var(--color-bg-tertiary)',
                                                borderRadius: 'var(--radius-sm)', border: '1px solid var(--color-border)',
                                                fontSize: 11,
                                            }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 2 }}>
                                                    <strong style={{ color: 'var(--color-accent)' }}>VALLEYCENTIA</strong>
                                                    <span style={{ fontWeight: 700, color: 'var(--color-accent)' }}>
                                                        {multiCourierReport.internalShopHistory.successRate}%
                                                    </span>
                                                </div>
                                                <div style={{ color: 'var(--color-text-muted)' }}>
                                                    {multiCourierReport.internalShopHistory.delivered} del · {multiCourierReport.internalShopHistory.returned} ret · {multiCourierReport.internalShopHistory.cancelled} can
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <div style={{ padding: 10, background: 'var(--color-bg-tertiary)', borderRadius: 'var(--radius-sm)', fontSize: 11, color: 'var(--color-text-muted)' }}>
                                        No external courier data available for this number.
                                    </div>
                                )}
                            </div>

                            {/* Risk Factors Breakdown */}
                            <div>
                                <span style={{ ...filterLabelStyle, display: 'block', marginBottom: 8 }}>EVALUATED RISK FACTORS</span>
                                {Array.isArray((fraudPopoverOrder.fraud_meta as any)?.factors) && ((fraudPopoverOrder.fraud_meta as any).factors.length > 0) ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 150, overflowY: 'auto' }}>
                                        {((fraudPopoverOrder.fraud_meta as any).factors as Array<{ factor: string; points: number; description: string }>).map((fac, idx) => (
                                            <div
                                                key={idx}
                                                style={{
                                                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                                    padding: '8px 12px', background: 'var(--color-bg-tertiary)',
                                                    borderRadius: 'var(--radius-sm)', border: '1px solid var(--color-border)', fontSize: 12
                                                }}
                                            >
                                                <div style={{ flex: 1, paddingRight: 10 }}>
                                                    <strong style={{ color: 'var(--color-text-primary)', display: 'block' }}>{fac.factor}</strong>
                                                    <span style={{ color: 'var(--color-text-muted)', fontSize: 11 }}>{fac.description}</span>
                                                </div>
                                                <span style={{
                                                    fontSize: 11, fontWeight: 800,
                                                    padding: '2px 8px', borderRadius: 'var(--radius-sm)',
                                                    background: fac.points > 0 ? 'rgba(239, 68, 68, 0.15)' : 'rgba(34, 197, 94, 0.15)',
                                                    color: fac.points > 0 ? '#ef4444' : '#22c55e',
                                                }}>
                                                    {fac.points > 0 ? `+${fac.points}` : fac.points}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div style={{
                                        padding: 12, background: 'var(--color-bg-tertiary)',
                                        borderRadius: 'var(--radius-sm)', border: '1px solid var(--color-border)', fontSize: 12,
                                        color: 'var(--color-text-muted)'
                                    }}>
                                        No negative risk signals detected. Valid BD mobile number and clean delivery record.
                                    </div>
                                )}
                            </div>

                            {/* Actions */}
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6, borderTop: '1px solid var(--color-border)', paddingTop: 12, flexWrap: 'wrap', gap: 8 }}>
                                <button
                                    onClick={handleQuickBlockPhone}
                                    disabled={quickBlockingPhone || !fraudPopoverOrder.shipping_phone}
                                    style={{
                                        ...bulkActionWorkingBtnStyle,
                                        background: 'rgba(239, 68, 68, 0.15)',
                                        color: '#ef4444',
                                        border: '1px solid rgba(239, 68, 68, 0.3)',
                                    }}
                                >
                                    {quickBlockingPhone ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <ShieldAlert size={13} />}
                                    Quick Blacklist Phone
                                </button>

                                <button
                                    onClick={() => handleRecomputeFraud(fraudPopoverOrder.id)}
                                    disabled={recomputingFraudId === fraudPopoverOrder.id}
                                    style={{
                                        ...bulkActionWorkingBtnStyle,
                                        background: 'var(--color-accent-glow)',
                                        color: 'var(--color-text-primary)',
                                        border: '1px solid var(--color-border)'
                                    }}
                                >
                                    {recomputingFraudId === fraudPopoverOrder.id ? (
                                        <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} />
                                    ) : (
                                        <RefreshCw size={13} />
                                    )}
                                    Re-evaluate Risk Score
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Courier Booking Modal */}
            {courierModalOpen && (
                <div style={modalBackdropStyle} onClick={() => !bookingInProgress && setCourierModalOpen(false)}>
                    <div style={{ ...dialogBoxStyle, maxWidth: 540 }} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <Truck size={20} color="var(--color-accent)" />
                                <div>
                                    <h3 style={{ fontSize: 16, fontWeight: 700 }}>
                                        Book with {courierModalProvider.toUpperCase()}
                                    </h3>
                                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                        Mode:{' '}
                                        <strong style={{ color: courierAvail[courierModalProvider]?.status === 'mock' ? '#c084fc' : '#22c55e' }}>
                                            {courierAvail[courierModalProvider]?.status === 'mock' ? 'Mock Simulation (Zero charges)' : (courierAvail[courierModalProvider]?.environment || 'LIVE').toUpperCase()}
                                        </strong>
                                    </span>
                                </div>
                            </div>
                            <button
                                disabled={bookingInProgress}
                                onClick={() => setCourierModalOpen(false)}
                                style={iconCloseBtnStyle}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        {bookingResults ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                                <div style={{
                                    padding: 12, borderRadius: 'var(--radius-sm)',
                                    background: bookingResults.failed === 0 ? 'rgba(34, 197, 94, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                                    border: `1px solid ${bookingResults.failed === 0 ? 'rgba(34, 197, 94, 0.3)' : 'rgba(239, 68, 68, 0.3)'}`,
                                    fontSize: 13, fontWeight: 600,
                                    color: bookingResults.failed === 0 ? '#22c55e' : '#ef4444'
                                }}>
                                    Completed: {bookingResults.succeeded} succeeded, {bookingResults.failed} failed out of {bookingResults.total} orders.
                                </div>

                                <div style={{ maxHeight: 240, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
                                    {bookingResults.results.map((res) => (
                                        <div
                                            key={res.orderId}
                                            style={{
                                                padding: '8px 12px', borderRadius: 'var(--radius-sm)',
                                                background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)',
                                                display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12
                                            }}
                                        >
                                            <div>
                                                <strong>#{res.orderNumber}</strong>
                                                {res.consignmentId && (
                                                    <span style={{ marginLeft: 8, fontFamily: 'monospace', color: 'var(--color-text-secondary)' }}>
                                                        CID: {res.consignmentId}
                                                    </span>
                                                )}
                                                {res.error && (
                                                    <p style={{ color: '#ef4444', margin: '2px 0 0 0', fontSize: 11 }}>{res.error}</p>
                                                )}
                                            </div>
                                            {res.success ? (
                                                <span style={{ color: '#22c55e', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
                                                    <Check size={14} /> Booked
                                                </span>
                                            ) : (
                                                <span style={{ color: '#ef4444', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
                                                    <AlertCircle size={14} /> Failed
                                                </span>
                                            )}
                                        </div>
                                    ))}
                                </div>

                                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
                                    <button
                                        onClick={() => {
                                            setCourierModalOpen(false);
                                            setSelectedIds([]);
                                            router.refresh();
                                        }}
                                        style={dialogPrimaryBtnStyle}
                                    >
                                        Done
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                                <div style={{
                                    padding: 10, borderRadius: 'var(--radius-sm)',
                                    background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)',
                                    fontSize: 12, color: 'var(--color-text-secondary)'
                                }}>
                                    Targeting <strong>{courierTargetIds.length}</strong> selected order(s).
                                    Parcels will be booked directly with <strong>{courierModalProvider.toUpperCase()}</strong>.
                                    Consignment IDs will be generated and status transitioned through the order pipeline.
                                </div>

                                {courierModalProvider === 'pathao' && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                                            <div>
                                                <label style={dialogLabelStyle}>Store ID (optional)</label>
                                                <input
                                                    type="number"
                                                    min={1}
                                                    placeholder="Default (ENV)"
                                                    value={pathaoStoreId}
                                                    onChange={e => setPathaoStoreId(e.target.value)}
                                                    style={dialogInputStyle}
                                                />
                                            </div>
                                            <div>
                                                <label style={dialogLabelStyle}>City</label>
                                                <select
                                                    value={pathaoCityId}
                                                    onChange={e => {
                                                        const cId = Number(e.target.value);
                                                        setPathaoCityId(cId);
                                                        const firstZone = pathaoLocations?.zones[cId]?.[0]?.zone_id || 101;
                                                        setPathaoZoneId(firstZone);
                                                    }}
                                                    style={dialogInputStyle}
                                                >
                                                    {(pathaoLocations?.cities || [
                                                        { city_id: 1, city_name: 'Dhaka' },
                                                        { city_id: 2, city_name: 'Chittagong' },
                                                        { city_id: 3, city_name: 'Sylhet' },
                                                    ]).map(c => (
                                                        <option key={c.city_id} value={c.city_id}>{c.city_name}</option>
                                                    ))}
                                                </select>
                                            </div>
                                        </div>

                                        <div>
                                            <label style={dialogLabelStyle}>Zone</label>
                                            <select
                                                value={pathaoZoneId}
                                                onChange={e => setPathaoZoneId(Number(e.target.value))}
                                                style={dialogInputStyle}
                                            >
                                                {(pathaoLocations?.zones[pathaoCityId] || [
                                                    { zone_id: 101, zone_name: 'Gulshan', city_id: 1 },
                                                    { zone_id: 102, zone_name: 'Dhanmondi', city_id: 1 },
                                                    { zone_id: 103, zone_name: 'Uttara', city_id: 1 },
                                                ]).map(z => (
                                                    <option key={z.zone_id} value={z.zone_id}>{z.zone_name}</option>
                                                ))}
                                            </select>
                                        </div>
                                    </div>
                                )}

                                <div>
                                    <label style={dialogLabelStyle}>Special Delivery Instruction (Optional)</label>
                                    <input
                                        type="text"
                                        value={courierSpecialNote}
                                        onChange={e => setCourierSpecialNote(e.target.value)}
                                        placeholder="e.g. Call before delivery, deliver on weekday"
                                        style={dialogInputStyle}
                                    />
                                </div>

                                <div>
                                    <label style={dialogLabelStyle}>Item Description</label>
                                    <input
                                        type="text"
                                        value={courierItemDesc}
                                        onChange={e => setCourierItemDesc(e.target.value)}
                                        placeholder="Cosmetics / Skincare parcel"
                                        style={dialogInputStyle}
                                    />
                                </div>

                                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
                                    <button
                                        disabled={bookingInProgress}
                                        onClick={() => setCourierModalOpen(false)}
                                        style={dialogCancelBtnStyle}
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        disabled={bookingInProgress}
                                        onClick={handleExecuteBooking}
                                        style={dialogPrimaryBtnStyle}
                                    >
                                        {bookingInProgress ? (
                                            <>
                                                <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} />
                                                Booking {courierTargetIds.length} Parcel(s)...
                                            </>
                                        ) : (
                                            <>
                                                <Truck size={13} /> Confirm & Dispatch
                                            </>
                                        )}
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* More Products Popover Modal */}
            {moreProductsOrder && (
                <div style={modalBackdropStyle} onClick={() => setMoreProductsOrder(null)}>
                    <div style={dialogBoxStyle} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                            <h3 style={{ fontSize: 16, fontWeight: 700 }}>
                                Items in Order #{moreProductsOrder.order_number}
                            </h3>
                            <button onClick={() => setMoreProductsOrder(null)} style={iconCloseBtnStyle}>
                                <X size={16} />
                            </button>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 360, overflowY: 'auto' }}>
                            {moreProductsOrder.order_items.map(item => (
                                <div
                                    key={item.id}
                                    style={{
                                        display: 'flex', alignItems: 'center', gap: 10,
                                        padding: 8, background: 'var(--color-bg-tertiary)',
                                        borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)'
                                    }}
                                >
                                    <div style={{ width: 36, height: 36, borderRadius: 4, overflow: 'hidden', background: '#000', flexShrink: 0 }}>
                                        <img src={item.product_image || '/no-image.svg'} alt={item.product_name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                    </div>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>{item.product_name}</div>
                                        <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                            Qty: <strong>{item.quantity}</strong> {item.size_label ? `| Size: ${item.size_label}` : ''} | ৳{item.unit_price} each
                                        </div>
                                    </div>
                                    <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--color-accent)' }}>
                                        ৳{item.total_price}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {/* Bulk Status Update Dialog */}
            {statusModalOpen && (
                <div style={modalBackdropStyle} onClick={() => setStatusModalOpen(false)}>
                    <div style={dialogBoxStyle} onClick={e => e.stopPropagation()}>
                        <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 12 }}>
                            Update Status for {selectedIds.length} Order(s)
                        </h3>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                            <div>
                                <label style={filterLabelStyle}>Target Status</label>
                                <select
                                    value={targetStatus}
                                    onChange={e => setTargetStatus(e.target.value)}
                                    style={filterSelectStyle}
                                >
                                    <option value="confirmed">Confirmed</option>
                                    <option value="processing">Processing</option>
                                    <option value="shipped">Shipped</option>
                                    <option value="in_transit">In Transit</option>
                                    <option value="delivered">Delivered</option>
                                    <option value="on_hold">On Hold</option>
                                    <option value="scheduled">Scheduled</option>
                                    <option value="courier_hold">Courier Hold</option>
                                    <option value="partial_delivered">Partial Delivered</option>
                                    <option value="partial_return">Partial Return</option>
                                    <option value="paid_return">Paid Return</option>
                                    <option value="returning">Returning</option>
                                    <option value="return_received">Return Received</option>
                                    <option value="cancelled">Cancelled</option>
                                </select>
                            </div>
                            <div>
                                <label style={filterLabelStyle}>Optional Staff Note</label>
                                <textarea
                                    value={targetStatusNote}
                                    onChange={e => setTargetStatusNote(e.target.value)}
                                    placeholder="Add reason or note for status history..."
                                    rows={2}
                                    style={{ ...filterSelectStyle, resize: 'none' }}
                                />
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 10 }}>
                                <button
                                    onClick={() => setStatusModalOpen(false)}
                                    style={dialogCancelBtnStyle}
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={handleBulkStatusSubmit}
                                    disabled={actionLoading}
                                    style={dialogPrimaryBtnStyle}
                                >
                                    {actionLoading ? <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> : 'Apply Status'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Bulk Assign Staff Dialog */}
            {assignModalOpen && (
                <div style={modalBackdropStyle} onClick={() => setAssignModalOpen(false)}>
                    <div style={dialogBoxStyle} onClick={e => e.stopPropagation()}>
                        <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 12 }}>
                            Assign {selectedIds.length} Order(s) to Staff
                        </h3>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                            <div>
                                <label style={filterLabelStyle}>Select Staff Member</label>
                                <select
                                    value={targetStaffId}
                                    onChange={e => setTargetStaffId(e.target.value)}
                                    style={filterSelectStyle}
                                >
                                    <option value="">-- Unassigned --</option>
                                    {staffList.map(s => (
                                        <option key={s.id} value={s.id}>{s.name} ({s.email})</option>
                                    ))}
                                </select>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 10 }}>
                                <button onClick={() => setAssignModalOpen(false)} style={dialogCancelBtnStyle}>
                                    Cancel
                                </button>
                                <button onClick={handleBulkAssignSubmit} disabled={actionLoading} style={dialogPrimaryBtnStyle}>
                                    {actionLoading ? <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> : 'Confirm Assignment'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Delete Confirmation Dialog */}
            {deleteConfirmOpen && (
                <div style={modalBackdropStyle} onClick={() => setDeleteConfirmOpen(false)}>
                    <div style={dialogBoxStyle} onClick={e => e.stopPropagation()}>
                        <h3 style={{ fontSize: 16, fontWeight: 700, color: 'var(--color-error)', marginBottom: 8 }}>
                            Confirm Soft Delete
                        </h3>
                        <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginBottom: 16 }}>
                            Are you sure you want to soft delete {singleDeleteId ? 'this order' : `${selectedIds.length} selected orders`}?
                            Deleted orders will be hidden from the active list but can be recovered from database archives.
                        </p>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                            <button onClick={() => setDeleteConfirmOpen(false)} style={dialogCancelBtnStyle}>
                                Cancel
                            </button>
                            <button
                                onClick={handleSoftDeleteSubmit}
                                disabled={actionLoading}
                                style={{ ...dialogPrimaryBtnStyle, background: 'var(--color-error)', color: '#fff' }}
                            >
                                {actionLoading ? <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} /> : 'Delete Orders'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Callback Reminder & Scheduler Dialog */}
            {callbackModalOpen && (
                <div style={modalBackdropStyle} onClick={() => setCallbackModalOpen(false)}>
                    <div style={{ ...dialogBoxStyle, maxWidth: 520 }} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <div style={{
                                    width: 32, height: 32, borderRadius: 8,
                                    background: 'rgba(6, 182, 212, 0.15)', color: '#06b6d4',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center'
                                }}>
                                    <PhoneCall size={16} />
                                </div>
                                <div>
                                    <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>
                                        {isBulkCallback ? `Schedule Callback for ${selectedIds.length} Orders` : `Callback Reminder — #${callbackOrder?.order_number}`}
                                    </h3>
                                    {callbackOrder && (
                                        <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                                            {callbackOrder.shipping_name || 'Customer'} &bull; {callbackOrder.shipping_phone || 'No phone'}
                                        </span>
                                    )}
                                </div>
                            </div>
                            <button
                                onClick={() => setCallbackModalOpen(false)}
                                style={{ background: 'none', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer', padding: 4 }}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        {/* If order already has an active follow-up */}
                        {callbackOrder?.follow_up?.status === 'pending' && callbackOrder.follow_up.scheduled_at && (
                            <div style={{
                                padding: '10px 14px', borderRadius: 8, marginBottom: 16,
                                background: callbackOrder.follow_up.is_overdue ? 'rgba(239, 68, 68, 0.12)' : 'rgba(6, 182, 212, 0.1)',
                                border: `1px solid ${callbackOrder.follow_up.is_overdue ? 'rgba(239, 68, 68, 0.3)' : 'rgba(6, 182, 212, 0.25)'}`,
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                                    <span style={{
                                        fontSize: 11, fontWeight: 800, textTransform: 'uppercase',
                                        color: callbackOrder.follow_up.is_overdue ? '#ef4444' : callbackOrder.follow_up.kind === 'reorder' ? '#a855f7' : '#06b6d4'
                                    }}>
                                        {callbackOrder.follow_up.kind === 'reorder'
                                            ? (callbackOrder.follow_up.is_overdue
                                                ? `REFILL DUE — OVERDUE BY ${formatOverdueMinutes(callbackOrder.follow_up.overdue_minutes)}`
                                                : 'PRODUCT REORDER REMINDER')
                                            : (callbackOrder.follow_up.is_overdue
                                                ? `OVERDUE BY ${formatOverdueMinutes(callbackOrder.follow_up.overdue_minutes)}`
                                                : 'ACTIVE SCHEDULED CALLBACK')}
                                    </span>
                                    <span style={{ fontSize: 11, color: 'var(--color-text-secondary)', fontWeight: 600 }}>
                                        {formatScheduledTime(callbackOrder.follow_up.scheduled_at)}
                                    </span>
                                </div>
                                {callbackOrder.follow_up.kind === 'reorder' && (callbackOrder.follow_up.reorder_products?.length || 0) > 0 && (
                                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--color-text-primary)', marginBottom: 4 }}>
                                        Finishing item(s): {callbackOrder.follow_up.reorder_products!.join(', ')}
                                    </div>
                                )}
                                {callbackOrder.follow_up.note && (
                                    <p style={{ margin: 0, fontSize: 12, color: 'var(--color-text-primary)', fontStyle: 'italic' }}>
                                        &ldquo;{callbackOrder.follow_up.note}&rdquo;
                                    </p>
                                )}
                                {callbackOrder.follow_up.kind === 'reorder' && (
                                    <div style={{ marginTop: 8 }}>
                                        <Link
                                            href="/admin/orders/new"
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: 5,
                                                padding: '5px 10px',
                                                borderRadius: 6,
                                                background: 'var(--color-accent-glow)',
                                                border: '1px solid var(--color-accent)',
                                                color: 'var(--color-accent)',
                                                fontSize: 11.5,
                                                fontWeight: 700,
                                                textDecoration: 'none',
                                            }}
                                        >
                                            + Create Reorder
                                        </Link>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Quick Presets */}
                        <div style={{ marginBottom: 14 }}>
                            <label style={{ ...filterLabelStyle, display: 'block', marginBottom: 6 }}>QUICK TIME PRESETS</label>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                <button
                                    type="button"
                                    onClick={() => setQuickPreset('1h')}
                                    style={presetBtnStyle}
                                >
                                    ⚡ +1 Hour
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setQuickPreset('3h')}
                                    style={presetBtnStyle}
                                >
                                    ⚡ +3 Hours
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setQuickPreset('tomorrow_morning')}
                                    style={presetBtnStyle}
                                >
                                    🌅 Tomorrow 10:00 AM
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setQuickPreset('tomorrow_afternoon')}
                                    style={presetBtnStyle}
                                >
                                    🌇 Tomorrow 3:00 PM
                                </button>
                            </div>
                        </div>

                        {/* DateTime Input */}
                        <div style={{ marginBottom: 14 }}>
                            <label style={{ ...filterLabelStyle, display: 'block', marginBottom: 6 }}>SCHEDULED CALLBACK DATE & TIME</label>
                            <input
                                type="datetime-local"
                                value={callbackScheduledAt}
                                onChange={e => setCallbackScheduledAt(e.target.value)}
                                style={{
                                    ...filterSelectStyle,
                                    width: '100%',
                                    colorScheme: 'dark'
                                }}
                            />
                        </div>

                        {/* Note Input */}
                        <div style={{ marginBottom: 14 }}>
                            <label style={{ ...filterLabelStyle, display: 'block', marginBottom: 6 }}>CALLBACK INSTRUCTIONS / REASON</label>
                            <textarea
                                value={callbackNote}
                                onChange={e => setCallbackNote(e.target.value)}
                                placeholder="e.g. Customer asked to confirm address, verify size, or call back after 6 PM..."
                                rows={2}
                                style={{
                                    ...filterSelectStyle,
                                    width: '100%',
                                    resize: 'vertical',
                                    padding: '8px 12px',
                                    lineHeight: 1.4
                                }}
                            />
                        </div>

                        {/* Optional Status Sync */}
                        <div style={{ marginBottom: 18 }}>
                            <label style={{ ...filterLabelStyle, display: 'block', marginBottom: 6 }}>ORDER STATUS UPDATE (OPTIONAL)</label>
                            <select
                                value={callbackChangeStatus}
                                onChange={e => setCallbackChangeStatus(e.target.value as 'on_hold' | 'scheduled' | '')}
                                style={{ ...filterSelectStyle, width: '100%' }}
                            >
                                <option value="">Keep current status</option>
                                <option value="on_hold">Move to On Hold</option>
                                <option value="scheduled">Move to Scheduled</option>
                            </select>
                        </div>

                        {/* If existing callback, show resolution / complete option */}
                        {callbackOrder?.follow_up?.status === 'pending' && (
                            <div style={{
                                padding: '12px', borderRadius: 8, marginBottom: 18,
                                background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)'
                            }}>
                                <label style={{ ...filterLabelStyle, display: 'block', marginBottom: 6, color: '#22c55e' }}>
                                    MARK CALLBACK AS COMPLETED
                                </label>
                                <div style={{ display: 'flex', gap: 8 }}>
                                    <input
                                        type="text"
                                        value={callbackResolution}
                                        onChange={e => setCallbackResolution(e.target.value)}
                                        placeholder="Resolution (e.g. Confirmed order, No answer, Address updated)..."
                                        style={{ ...filterSelectStyle, flex: 1 }}
                                    />
                                    <button
                                        type="button"
                                        onClick={handleCompleteCallbackSubmit}
                                        disabled={callbackLoading}
                                        style={{
                                            ...dialogPrimaryBtnStyle,
                                            background: '#16a34a', color: '#fff',
                                            padding: '6px 14px', fontSize: 12
                                        }}
                                    >
                                        {callbackLoading ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : 'Mark Done'}
                                    </button>
                                </div>
                            </div>
                        )}

                        {/* Modal Actions */}
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid var(--color-border)', paddingTop: 14 }}>
                            <div>
                                {callbackOrder?.follow_up?.status === 'pending' && (
                                    <button
                                        type="button"
                                        onClick={handleCancelCallbackSubmit}
                                        disabled={callbackLoading}
                                        style={{
                                            background: 'none', border: 'none', color: 'var(--color-error)',
                                            fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: '6px 8px'
                                        }}
                                    >
                                        Cancel Reminder
                                    </button>
                                )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <button
                                    type="button"
                                    onClick={() => setCallbackModalOpen(false)}
                                    style={dialogCancelBtnStyle}
                                >
                                    Close
                                </button>
                                <button
                                    type="button"
                                    onClick={handleScheduleCallbackSubmit}
                                    disabled={callbackLoading}
                                    style={{ ...dialogPrimaryBtnStyle, background: 'var(--color-accent)', color: '#0a0a0b' }}
                                >
                                    {callbackLoading ? (
                                        <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} />
                                    ) : callbackOrder?.follow_up?.scheduled_at ? (
                                        'Reschedule Callback'
                                    ) : (
                                        'Schedule Callback'
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Agent Management Modal */}
            {agentModalOpen && (
                <div style={modalBackdropStyle} onClick={() => setAgentModalOpen(false)}>
                    <div style={{ ...dialogBoxStyle, maxWidth: 540 }} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <Users size={18} style={{ color: '#f5c518' }} />
                                <h3 style={{ fontSize: 16, fontWeight: 700 }}>Staff Fulfillment Agents</h3>
                            </div>
                            <button onClick={() => setAgentModalOpen(false)} style={iconCloseBtnStyle}>
                                <X size={18} />
                            </button>
                        </div>

                        {/* Add Agent Section */}
                        <div style={{ padding: 12, borderRadius: 8, background: 'var(--color-bg-tertiary)', border: '1px solid var(--color-border)', marginBottom: 16 }}>
                            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8, color: 'var(--color-text-primary)' }}>
                                Add Existing Admin as Fulfillment Agent
                            </div>
                            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                                <select
                                    value={selectedAdminUserId}
                                    onChange={e => setSelectedAdminUserId(e.target.value)}
                                    style={{ ...filterSelectStyle, flex: 1, minWidth: 180 }}
                                >
                                    {adminUsers.map(u => (
                                        <option key={u.id} value={u.id}>
                                            {u.name} ({u.email})
                                        </option>
                                    ))}
                                </select>
                                <input
                                    type="number"
                                    min="1"
                                    max="200"
                                    value={agentCapacityInput}
                                    onChange={e => setAgentCapacityInput(Number(e.target.value) || 50)}
                                    title="Max Capacity"
                                    style={{ ...filterSelectStyle, width: 90 }}
                                />
                                <button
                                    type="button"
                                    onClick={handleAddAgent}
                                    style={dialogPrimaryBtnStyle}
                                >
                                    <UserPlus size={13} /> Add
                                </button>
                            </div>
                        </div>

                        {/* Existing Agents List */}
                        <div style={{ maxHeight: 300, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {agents.length === 0 ? (
                                <div style={{ fontSize: 12, color: 'var(--color-text-muted)', textAlign: 'center', padding: '12px 0' }}>
                                    No agents registered yet.
                                </div>
                            ) : (
                                agents.map(ag => (
                                    <div
                                        key={ag.id}
                                        style={{
                                            padding: '10px 12px',
                                            borderRadius: 6,
                                            background: 'var(--color-bg-tertiary)',
                                            border: '1px solid var(--color-border)',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                        }}
                                    >
                                        <div>
                                            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                                                {ag.name}
                                            </div>
                                            <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                                {ag.email} &bull; Open: <strong>{ag.openOrdersCount}</strong> / {ag.capacity}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => handleToggleAgent(ag.id, ag.active)}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: 4,
                                                padding: '4px 10px',
                                                borderRadius: 4,
                                                fontSize: 11,
                                                fontWeight: 700,
                                                cursor: 'pointer',
                                                border: 'none',
                                                background: ag.active ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                                                color: ag.active ? '#22c55e' : '#ef4444',
                                            }}
                                        >
                                            {ag.active ? <ToggleRight size={16} /> : <ToggleLeft size={16} />}
                                            {ag.active ? 'ACTIVE' : 'OFFLINE'}
                                        </button>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Responsive Media Query Styles */}
            <style>{`
                @media (max-width: 1024px) {
                    .orders-table-wrapper {
                        display: none !important;
                    }
                    .orders-mobile-card-list {
                        display: flex !important;
                    }
                }
                .order-table-row:hover {
                    background: var(--color-surface-hover) !important;
                }
                @keyframes fadeIn {
                    from { opacity: 0; transform: translateY(-8px); }
                    to { opacity: 1; transform: translateY(0); }
                }
                @keyframes spin {
                    from { transform: rotate(0deg); }
                    to { transform: rotate(360deg); }
                }
            `}</style>
        </div>
    );
}

// ============================================================================
// STYLES OBJECTS
// ============================================================================

const filterSelectStyle: React.CSSProperties = {
    width: '100%',
    padding: '8px 12px',
    borderRadius: 'var(--radius-md)',
    background: 'var(--color-bg-tertiary)',
    border: '1px solid var(--color-border)',
    color: 'var(--color-text-primary)',
    fontSize: 12,
    outline: 'none',
};

const filterLabelStyle: React.CSSProperties = {
    fontSize: 10,
    fontWeight: 700,
    color: 'var(--color-text-muted)',
    letterSpacing: '0.5px',
};

const presetBtnStyle: React.CSSProperties = {
    padding: '5px 10px',
    borderRadius: 'var(--radius-sm)',
    background: 'var(--color-bg-tertiary)',
    border: '1px solid var(--color-border)',
    color: 'var(--color-text-secondary)',
    fontSize: 11,
    fontWeight: 600,
    cursor: 'pointer',
    transition: 'all 0.15s ease',
};

const actionIconButtonStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 26,
    height: 26,
    borderRadius: 'var(--radius-sm)',
    background: 'var(--color-bg-tertiary)',
    border: '1px solid var(--color-border)',
    color: 'var(--color-text-secondary)',
    cursor: 'pointer',
    transition: 'all var(--transition-fast)',
    textDecoration: 'none',
};

const copyButtonStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'none',
    border: 'none',
    color: 'var(--color-text-muted)',
    cursor: 'pointer',
    padding: 2,
};

const paginationNavBtnStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
    borderRadius: 'var(--radius-sm)',
    background: 'var(--color-bg-tertiary)',
    border: '1px solid var(--color-border)',
    color: 'var(--color-text-primary)',
    cursor: 'pointer',
};

const bulkActionWorkingBtnStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 12px',
    borderRadius: 'var(--radius-md)',
    background: 'var(--color-bg-elevated)',
    border: '1px solid var(--color-border)',
    color: 'var(--color-text-primary)',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
};

const bulkActionDisabledBtnStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 10px',
    borderRadius: 'var(--radius-md)',
    background: 'var(--color-bg-tertiary)',
    border: '1px solid var(--color-border)',
    color: 'var(--color-text-muted)',
    fontSize: 11,
    fontWeight: 500,
    cursor: 'not-allowed',
    opacity: 0.5,
    whiteSpace: 'nowrap',
};

const modalBackdropStyle: React.CSSProperties = {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0, 0, 0, 0.7)',
    zIndex: 999,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    backdropFilter: 'blur(4px)',
};

const dialogBoxStyle: React.CSSProperties = {
    background: 'var(--color-bg-secondary)',
    border: '1px solid var(--color-border)',
    borderRadius: 'var(--radius-lg)',
    padding: 24,
    width: '90%',
    maxWidth: 480,
    boxShadow: 'var(--shadow-xl)',
};

const iconCloseBtnStyle: React.CSSProperties = {
    background: 'none',
    border: 'none',
    color: 'var(--color-text-muted)',
    cursor: 'pointer',
    padding: 4,
};

const dialogCancelBtnStyle: React.CSSProperties = {
    padding: '8px 16px',
    borderRadius: 'var(--radius-md)',
    border: '1px solid var(--color-border)',
    background: 'transparent',
    color: 'var(--color-text-secondary)',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
};

const dialogPrimaryBtnStyle: React.CSSProperties = {
    padding: '8px 18px',
    borderRadius: 'var(--radius-md)',
    border: 'none',
    background: 'var(--color-accent)',
    color: '#0a0a0b',
    fontSize: 13,
    fontWeight: 700,
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
};

const envBadgeMiniStyle = (env?: string | null): React.CSSProperties => {
    const isMock = env === 'mock';
    const isSandbox = env === 'sandbox';
    return {
        fontSize: 9,
        fontWeight: 800,
        textTransform: 'uppercase',
        letterSpacing: 0.5,
        padding: '1px 5px',
        borderRadius: 3,
        marginLeft: 4,
        display: 'inline-block',
        background: isMock ? 'rgba(168, 85, 247, 0.2)' : isSandbox ? 'rgba(245, 158, 11, 0.2)' : 'rgba(34, 197, 94, 0.2)',
        color: isMock ? '#c084fc' : isSandbox ? '#f59e0b' : '#22c55e',
    };
};

const dialogInputStyle: React.CSSProperties = {
    width: '100%',
    padding: '8px 12px',
    borderRadius: 'var(--radius-md)',
    background: 'var(--color-bg-tertiary)',
    border: '1px solid var(--color-border)',
    color: 'var(--color-text-primary)',
    fontSize: 13,
    outline: 'none',
};

const dialogLabelStyle: React.CSSProperties = {
    fontSize: 11,
    fontWeight: 700,
    color: 'var(--color-text-muted)',
    display: 'block',
    marginBottom: 4,
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
};
