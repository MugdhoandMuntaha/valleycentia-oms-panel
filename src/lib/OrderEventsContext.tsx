'use client';

import React, { createContext, useContext } from 'react';
import { useOrderEvents } from '@/lib/hooks/useOrderEvents';

type OrderEventsContextValue = ReturnType<typeof useOrderEvents>;

const OrderEventsContext = createContext<OrderEventsContextValue | null>(null);

export function OrderEventsProvider({ children }: { children: React.ReactNode }) {
    const value = useOrderEvents();
    return (
        <OrderEventsContext.Provider value={value}>
            {children}
        </OrderEventsContext.Provider>
    );
}

/**
 * Consumes the shared SSE order event stream managed by AdminLayout.
 * Falls back to standalone empty handlers if rendered outside AdminLayout.
 */
export function useSharedOrderEvents(): OrderEventsContextValue {
    const ctx = useContext(OrderEventsContext);
    if (!ctx) {
        return {
            events: [],
            unreadCount: 0,
            markAllRead: () => {},
            clearEvents: () => {},
            newOrdersCount: 0,
            resetNewOrdersCount: () => {},
            muted: false,
            toggleMute: () => {},
        };
    }
    return ctx;
}
