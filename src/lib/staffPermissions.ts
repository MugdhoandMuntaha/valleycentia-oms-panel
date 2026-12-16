import crypto from 'crypto';

export type StaffPermissionGroup =
    | 'staff_oms'
    | 'staff_order_tabs'
    | 'main_oms'
    | 'admin_catalog'
    | 'admin_cms'
    | 'admin_system';

export type StaffPermission =
    // Staff OMS (11)
    | 'orders:view'
    | 'orders:view_all_store'
    | 'orders:create'
    | 'orders:update_status'
    | 'orders:edit_details'
    | 'orders:edit_items'
    | 'orders:print_invoice'
    | 'courier:book'
    | 'parcel:scan'
    | 'orders:cancel'
    | 'orders:delete'
    // Staff OMS — Order Status Tabs & Queues (19)
    | 'orders:tab_all'
    | 'orders:tab_pending'
    | 'orders:tab_incomplete'
    | 'orders:tab_on_hold'
    | 'orders:tab_scheduled'
    | 'orders:tab_confirmed'
    | 'orders:tab_cancelled'
    | 'orders:tab_processing'
    | 'orders:tab_shipped'
    | 'orders:tab_courier_hold'
    | 'orders:tab_delivered'
    | 'orders:tab_partial_delivered'
    | 'orders:tab_partial_return'
    | 'orders:tab_paid_return'
    | 'orders:tab_returning'
    | 'orders:tab_return_received'
    | 'orders:tab_return_missing'
    | 'orders:tab_unassigned'
    | 'orders:tab_follow_ups'
    // Main OMS Panel (10)
    | 'oms:dashboard'
    | 'oms:all_orders'
    | 'oms:assign_orders'
    | 'oms:social_orders'
    | 'oms:couriers'
    | 'oms:cost_calculator'
    | 'oms:guard'
    | 'oms:incomplete_carts'
    | 'oms:sales_reports'
    | 'oms:notifications'
    | 'oms:parcel_scan'
    // Admin Panel — Catalog & Coupons (6)
    | 'admin:dashboard'
    | 'admin:products_view'
    | 'admin:products_manage'
    | 'admin:products_delete'
    | 'admin:brands'
    | 'admin:coupons'
    // Admin Panel — Storefront & CMS (6)
    | 'admin:hero_slides'
    | 'admin:promo_banners'
    | 'admin:sections'
    | 'admin:visible_changes'
    | 'admin:navigation'
    | 'admin:about'
    // Admin Panel — System & Team (4)
    | 'admin:users_view'
    | 'admin:users_manage'
    | 'admin:employees_manage'
    | 'admin:settings';

export interface StaffPermissionGroupMeta {
    key: StaffPermissionGroup;
    label: string;
    panelLabel: string;
    description: string;
    defaultExpanded: boolean;
}

export const STAFF_PERMISSION_GROUPS: StaffPermissionGroupMeta[] = [
    {
        key: 'staff_oms',
        label: 'Staff OMS (Assigned Orders)',
        panelLabel: 'Staff OMS',
        description: 'Day-to-day fulfillment permissions on orders assigned to this employee in Staff OMS.',
        defaultExpanded: true,
    },
    {
        key: 'staff_order_tabs',
        label: 'Staff OMS — Order Status Tabs & Queues',
        panelLabel: 'Staff Order Tabs',
        description: 'Control exactly which order status tabs and queues appear in this employee’s Staff OMS Orders screen.',
        defaultExpanded: true,
    },
    {
        key: 'main_oms',
        label: 'Main OMS Panel (All Orders & Analytics)',
        panelLabel: 'Main OMS',
        description: 'Full-store order queue, staff assignment, courier integration, guard, reports, and cost calculator.',
        defaultExpanded: false,
    },
    {
        key: 'admin_catalog',
        label: 'Admin Panel — Catalog & Coupons',
        panelLabel: 'Admin Catalog',
        description: 'Admin overview, product inventory/pricing, brands, and discount coupons.',
        defaultExpanded: false,
    },
    {
        key: 'admin_cms',
        label: 'Admin Panel — Storefront & CMS',
        panelLabel: 'Admin CMS',
        description: 'Hero slides, promo banners, homepage sections, visible changes, navigation, and About page.',
        defaultExpanded: false,
    },
    {
        key: 'admin_system',
        label: 'Admin Panel — System & Team',
        panelLabel: 'Admin System',
        description: 'Customer management, employee role assignment, and core store settings.',
        defaultExpanded: false,
    },
];

export interface StaffPermissionDefinition {
    key: StaffPermission;
    group: StaffPermissionGroup;
    label: string;
    description: string;
    defaultEnabled: boolean;
    sensitive?: boolean;
    superControl?: boolean;
}

export const STAFF_PERMISSION_CATALOG: StaffPermissionDefinition[] = [
    // ── Group 1: Staff OMS (9) ─────────────────────────────────────────────
    {
        key: 'orders:view',
        group: 'staff_oms',
        label: 'View Assigned Orders',
        description: 'View orders assigned to this employee and open order details.',
        defaultEnabled: true,
    },
    {
        key: 'orders:view_all_store',
        group: 'staff_oms',
        label: 'Show All Store Orders (Not Just Assigned)',
        description: 'OFF = employee sees only orders assigned to them in Staff OMS. ON = employee sees all store orders with My Orders & Assignee filters.',
        defaultEnabled: false,
        sensitive: true,
    },
    {
        key: 'orders:create',
        group: 'staff_oms',
        label: 'Create Manual Orders',
        description: 'Create new manual orders on behalf of customers (auto-assigned to creator).',
        defaultEnabled: false,
    },
    {
        key: 'orders:update_status',
        group: 'staff_oms',
        label: 'Update Order Status',
        description: 'Advance assigned orders across fulfillment stages (confirm, process, ship, deliver).',
        defaultEnabled: false,
    },
    {
        key: 'orders:edit_details',
        group: 'staff_oms',
        label: 'Edit Customer & Delivery Details',
        description: 'Modify shipping address, phone number, and internal notes on assigned orders.',
        defaultEnabled: false,
    },
    {
        key: 'orders:edit_items',
        group: 'staff_oms',
        label: 'Edit Order Items (Add / Remove)',
        description: 'Add products, remove items, or adjust quantities on pre-dispatch orders with automatic stock and invoice sync.',
        defaultEnabled: false,
    },
    {
        key: 'orders:print_invoice',
        group: 'staff_oms',
        label: 'Print Invoices & Labels',
        description: 'Print order invoices and barcodes for packing and handover.',
        defaultEnabled: false,
    },
    {
        key: 'courier:book',
        group: 'staff_oms',
        label: 'Book Courier Parcels',
        description: 'Send assigned orders to Pathao Courier for pickup.',
        defaultEnabled: false,
    },
    {
        key: 'parcel:scan',
        group: 'staff_oms',
        label: 'Parcel Scan & QR',
        description: 'Scan assigned parcel barcodes/QR codes in Staff OMS and OMS.',
        defaultEnabled: false,
    },
    {
        key: 'orders:cancel',
        group: 'staff_oms',
        label: 'Cancel Assigned Orders',
        description: 'Cancel assigned orders (sensitive — may affect inventory and customer notifications).',
        defaultEnabled: false,
        sensitive: true,
    },
    {
        key: 'orders:delete',
        group: 'staff_oms',
        label: 'Delete Orders',
        description: 'Soft-delete orders (Super-Control — keep off unless specifically required).',
        defaultEnabled: false,
        sensitive: true,
        superControl: true,
    },

    // ── Group 2: Staff OMS — Order Status Tabs & Queues (19) ────────────────
    {
        key: 'orders:tab_all',
        group: 'staff_order_tabs',
        label: 'All Assigned',
        description: 'View the "All Assigned" overview tab across granted statuses.',
        defaultEnabled: true,
    },
    {
        key: 'orders:tab_pending',
        group: 'staff_order_tabs',
        label: 'Pending',
        description: 'View assigned orders in Pending status.',
        defaultEnabled: true,
    },
    {
        key: 'orders:tab_incomplete',
        group: 'staff_order_tabs',
        label: 'Incomplete',
        description: 'View assigned Incomplete checkout/lead orders.',
        defaultEnabled: false,
    },
    {
        key: 'orders:tab_on_hold',
        group: 'staff_order_tabs',
        label: 'On Hold',
        description: 'View assigned orders currently placed On Hold.',
        defaultEnabled: true,
    },
    {
        key: 'orders:tab_scheduled',
        group: 'staff_order_tabs',
        label: 'Scheduled',
        description: 'View assigned orders scheduled for future confirmation or dispatch.',
        defaultEnabled: false,
    },
    {
        key: 'orders:tab_confirmed',
        group: 'staff_order_tabs',
        label: 'Confirmed',
        description: 'View assigned orders that are Confirmed.',
        defaultEnabled: true,
    },
    {
        key: 'orders:tab_cancelled',
        group: 'staff_order_tabs',
        label: 'Cancelled',
        description: 'View assigned Cancelled / Failed orders.',
        defaultEnabled: false,
    },
    {
        key: 'orders:tab_processing',
        group: 'staff_order_tabs',
        label: 'Processing',
        description: 'View assigned orders currently in Processing / packing.',
        defaultEnabled: true,
    },
    {
        key: 'orders:tab_shipped',
        group: 'staff_order_tabs',
        label: 'Shipped',
        description: 'View assigned orders Shipped or In Transit.',
        defaultEnabled: true,
    },
    {
        key: 'orders:tab_courier_hold',
        group: 'staff_order_tabs',
        label: 'Courier Hold',
        description: 'View assigned parcels held at courier hub.',
        defaultEnabled: false,
    },
    {
        key: 'orders:tab_delivered',
        group: 'staff_order_tabs',
        label: 'Delivered',
        description: 'View assigned orders marked Delivered.',
        defaultEnabled: true,
    },
    {
        key: 'orders:tab_partial_delivered',
        group: 'staff_order_tabs',
        label: 'Partial Delivered',
        description: 'View assigned orders that were Partially Delivered.',
        defaultEnabled: false,
    },
    {
        key: 'orders:tab_partial_return',
        group: 'staff_order_tabs',
        label: 'Partial Return',
        description: 'View assigned orders with Partial Return.',
        defaultEnabled: false,
    },
    {
        key: 'orders:tab_paid_return',
        group: 'staff_order_tabs',
        label: 'Paid Return',
        description: 'View assigned Paid Return orders (return charge covered).',
        defaultEnabled: false,
    },
    {
        key: 'orders:tab_returning',
        group: 'staff_order_tabs',
        label: 'Returning',
        description: 'View assigned parcels currently Returning from courier.',
        defaultEnabled: false,
    },
    {
        key: 'orders:tab_return_received',
        group: 'staff_order_tabs',
        label: 'Return Received',
        description: 'View assigned orders received back at warehouse.',
        defaultEnabled: false,
    },
    {
        key: 'orders:tab_return_missing',
        group: 'staff_order_tabs',
        label: 'Return Missing',
        description: 'View assigned orders flagged as Return Missing.',
        defaultEnabled: false,
    },
    {
        key: 'orders:tab_unassigned',
        group: 'staff_order_tabs',
        label: 'Unassigned Orders',
        description: 'Allow viewing the shared Unassigned queue and claiming unassigned orders.',
        defaultEnabled: false,
        sensitive: true,
    },
    {
        key: 'orders:tab_follow_ups',
        group: 'staff_order_tabs',
        label: 'Follow-ups Queue',
        description: 'View the Follow-ups callback queue and overdue reminder counter.',
        defaultEnabled: true,
    },

    // ── Group 2: Main OMS Panel (10) ───────────────────────────────────────
    {
        key: 'oms:dashboard',
        group: 'main_oms',
        label: 'OMS Dashboard',
        description: 'View Main OMS summary KPIs, pending shipment metrics, and quick actions.',
        defaultEnabled: false,
    },
    {
        key: 'oms:all_orders',
        group: 'main_oms',
        label: 'All Store Orders',
        description: 'View and operate on all store orders in Main OMS (not limited to self-assigned).',
        defaultEnabled: false,
    },
    {
        key: 'oms:assign_orders',
        group: 'main_oms',
        label: 'Assign Orders to Staff',
        description: 'Assign or unassign store orders to any Staff OMS employee.',
        defaultEnabled: false,
    },
    {
        key: 'oms:social_orders',
        group: 'main_oms',
        label: 'Social AI Orders',
        description: 'Access Meta inbox, Facebook/Instagram/WhatsApp conversations, and social order capture.',
        defaultEnabled: false,
    },
    {
        key: 'oms:couriers',
        group: 'main_oms',
        label: 'Courier Shipments',
        description: 'Monitor live Pathao shipments, dispatch queues, and paid-return tracking.',
        defaultEnabled: false,
    },
    {
        key: 'oms:cost_calculator',
        group: 'main_oms',
        label: 'Cost Calculator & Margin',
        description: 'Configure unit costs, operating defaults, return losses, and sync product pricing.',
        defaultEnabled: false,
    },
    {
        key: 'oms:guard',
        group: 'main_oms',
        label: 'Order Guard & Fraud',
        description: 'Inspect fraud scores, risk checks, and courier success history per customer.',
        defaultEnabled: false,
    },
    {
        key: 'oms:incomplete_carts',
        group: 'main_oms',
        label: 'Incomplete Carts',
        description: 'Review abandoned checkout carts and convert them into recovery orders.',
        defaultEnabled: false,
    },
    {
        key: 'oms:sales_reports',
        group: 'main_oms',
        label: 'Sales Reports & Ledger',
        description: 'View Actual Sales Ledger, daily sales charts, district breakdown, and product profitability.',
        defaultEnabled: false,
    },
    {
        key: 'oms:notifications',
        group: 'main_oms',
        label: 'Notification Templates',
        description: 'Toggle and edit automated SMS and WhatsApp notification templates.',
        defaultEnabled: false,
    },
    {
        key: 'oms:parcel_scan',
        group: 'main_oms',
        label: 'Parcel Scan & QR (Main OMS)',
        description: 'Access Main OMS Parcel Scan & Handover queue across all store orders.',
        defaultEnabled: false,
    },

    // ── Group 3: Admin Panel — Catalog & Coupons (6) ──────────────────────
    {
        key: 'admin:dashboard',
        group: 'admin_catalog',
        label: 'Admin Dashboard',
        description: 'View Admin Panel executive overview, store revenue metrics, and system activity.',
        defaultEnabled: false,
    },
    {
        key: 'admin:products_view',
        group: 'admin_catalog',
        label: 'View Products & Stock',
        description: 'Browse catalog products, variant inventory, and pricing in Admin Panel.',
        defaultEnabled: false,
    },
    {
        key: 'admin:products_manage',
        group: 'admin_catalog',
        label: 'Add & Edit Products',
        description: 'Create new products, upload images, and edit prices, stock, and specifications.',
        defaultEnabled: false,
    },
    {
        key: 'admin:products_delete',
        group: 'admin_catalog',
        label: 'Delete Products',
        description: 'Delete catalog products from the store (sensitive).',
        defaultEnabled: false,
        sensitive: true,
    },
    {
        key: 'admin:brands',
        group: 'admin_catalog',
        label: 'Manage Brands',
        description: 'Create, edit, reorder, and delete storefront brands.',
        defaultEnabled: false,
    },
    {
        key: 'admin:coupons',
        group: 'admin_catalog',
        label: 'Manage Coupons',
        description: 'Create, activate/deactivate, and delete promo discount coupons.',
        defaultEnabled: false,
    },

    // ── Group 4: Admin Panel — Storefront & CMS (6) ────────────────────────
    {
        key: 'admin:hero_slides',
        group: 'admin_cms',
        label: 'Hero Slides',
        description: 'Manage homepage hero carousel banners and links.',
        defaultEnabled: false,
    },
    {
        key: 'admin:promo_banners',
        group: 'admin_cms',
        label: 'Promo Banners',
        description: 'Manage promotional banner strips across the storefront.',
        defaultEnabled: false,
    },
    {
        key: 'admin:sections',
        group: 'admin_cms',
        label: 'Page Sections',
        description: 'Configure homepage section layouts, curated grids, and ordering.',
        defaultEnabled: false,
    },
    {
        key: 'admin:visible_changes',
        group: 'admin_cms',
        label: 'Visible Changes',
        description: 'Manage showcase comparison visuals and storefront announcements.',
        defaultEnabled: false,
    },
    {
        key: 'admin:navigation',
        group: 'admin_cms',
        label: 'Store Navigation',
        description: 'Edit storefront header menus, category links, and footer navigation.',
        defaultEnabled: false,
    },
    {
        key: 'admin:about',
        group: 'admin_cms',
        label: 'About Page',
        description: 'Edit About Us editorial content and story blocks.',
        defaultEnabled: false,
    },

    // ── Group 5: Admin Panel — System & Team (4) ───────────────────────────
    {
        key: 'admin:users_view',
        group: 'admin_system',
        label: 'View Customers & Users',
        description: 'Browse storefront customers and user account records.',
        defaultEnabled: false,
    },
    {
        key: 'admin:users_manage',
        group: 'admin_system',
        label: 'Manage User Roles & Status',
        description: 'Suspend/reactivate customers or change customer roles (sensitive).',
        defaultEnabled: false,
        sensitive: true,
    },
    {
        key: 'admin:employees_manage',
        group: 'admin_system',
        label: 'Manage Employees & Authorizations',
        description: 'Create staff accounts, edit permissions, and reset staff passwords (Super-Control).',
        defaultEnabled: false,
        sensitive: true,
        superControl: true,
    },
    {
        key: 'admin:settings',
        group: 'admin_system',
        label: 'Store & Platform Settings',
        description: 'Modify global store settings, payment gateways, and site keys (Super-Control).',
        defaultEnabled: false,
        sensitive: true,
        superControl: true,
    },
];

export interface EmployeePostPreset {
    post: string;
    department: string;
    description: string;
    permissions: StaffPermission[];
}

export const EMPLOYEE_POST_PRESETS: EmployeePostPreset[] = [
    {
        post: 'Call Confirmation Executive',
        department: 'Order Confirmation',
        description: 'Handles phone confirmation, manual orders, customer details, and callbacks in Staff OMS.',
        permissions: [
            'orders:view',
            'orders:create',
            'orders:update_status',
            'orders:edit_details',
            'orders:edit_items',
            'orders:tab_all',
            'orders:tab_pending',
            'orders:tab_incomplete',
            'orders:tab_on_hold',
            'orders:tab_scheduled',
            'orders:tab_confirmed',
            'orders:tab_cancelled',
            'orders:tab_follow_ups',
        ],
    },
    {
        post: 'Packing & Dispatch Operator',
        department: 'Fulfillment & Warehouse',
        description: 'Prints invoices, books courier parcels, and scans QR codes at handover.',
        permissions: [
            'orders:view',
            'orders:print_invoice',
            'courier:book',
            'parcel:scan',
            'orders:tab_all',
            'orders:tab_confirmed',
            'orders:tab_processing',
            'orders:tab_shipped',
            'orders:tab_courier_hold',
        ],
    },
    {
        post: 'Full Fulfillment Executive',
        department: 'Operations',
        description: 'End-to-end Staff OMS fulfillment permissions except order deletion and unassigned claiming.',
        permissions: [
            'orders:view',
            'orders:create',
            'orders:update_status',
            'orders:edit_details',
            'orders:edit_items',
            'orders:print_invoice',
            'courier:book',
            'parcel:scan',
            'orders:cancel',
            'orders:tab_all',
            'orders:tab_pending',
            'orders:tab_incomplete',
            'orders:tab_on_hold',
            'orders:tab_scheduled',
            'orders:tab_confirmed',
            'orders:tab_cancelled',
            'orders:tab_processing',
            'orders:tab_shipped',
            'orders:tab_courier_hold',
            'orders:tab_delivered',
            'orders:tab_partial_delivered',
            'orders:tab_partial_return',
            'orders:tab_paid_return',
            'orders:tab_returning',
            'orders:tab_return_received',
            'orders:tab_return_missing',
            'orders:tab_follow_ups',
        ],
    },
    {
        post: 'OMS Shift Supervisor',
        department: 'Operations Management',
        description: 'Oversees all Main OMS orders, assigns orders to staff, handles social AI & courier operations.',
        permissions: [
            'orders:view',
            'orders:view_all_store',
            'orders:create',
            'orders:update_status',
            'orders:edit_details',
            'orders:edit_items',
            'orders:print_invoice',
            'courier:book',
            'parcel:scan',
            'orders:cancel',
            'orders:tab_all',
            'orders:tab_pending',
            'orders:tab_incomplete',
            'orders:tab_on_hold',
            'orders:tab_scheduled',
            'orders:tab_confirmed',
            'orders:tab_cancelled',
            'orders:tab_processing',
            'orders:tab_shipped',
            'orders:tab_courier_hold',
            'orders:tab_delivered',
            'orders:tab_partial_delivered',
            'orders:tab_partial_return',
            'orders:tab_paid_return',
            'orders:tab_returning',
            'orders:tab_return_received',
            'orders:tab_return_missing',
            'orders:tab_unassigned',
            'orders:tab_follow_ups',
            'oms:dashboard',
            'oms:all_orders',
            'oms:assign_orders',
            'oms:social_orders',
            'oms:couriers',
            'oms:parcel_scan',
            'oms:guard',
            'oms:incomplete_carts',
            'oms:notifications',
        ],
    },
    {
        post: 'Catalog & Storefront Merchandiser',
        department: 'Merchandising & Content',
        description: 'Manages products, stock, brands, coupons, banners, sections, and storefront CMS pages.',
        permissions: [
            'admin:dashboard',
            'admin:products_view',
            'admin:products_manage',
            'admin:brands',
            'admin:coupons',
            'admin:hero_slides',
            'admin:promo_banners',
            'admin:sections',
            'admin:visible_changes',
            'admin:navigation',
            'admin:about',
        ],
    },
    {
        post: 'Operations & Admin Manager',
        department: 'Executive Management',
        description: 'Cross-panel authority across Staff OMS, Main OMS, and Admin Panel (super-controls remain off by default).',
        permissions: STAFF_PERMISSION_CATALOG.filter((p) => !p.superControl).map((p) => p.key),
    },
];

const VALID_PERMISSIONS = new Set<string>(STAFF_PERMISSION_CATALOG.map((p) => p.key));
const STAFF_OMS_SET = new Set<StaffPermission>(
    STAFF_PERMISSION_CATALOG.filter(
        (p) => p.group === 'staff_oms' || p.group === 'staff_order_tabs'
    ).map((p) => p.key)
);

export type StaffOrderTabKey =
    | 'all'
    | 'pending'
    | 'incomplete'
    | 'on_hold'
    | 'scheduled'
    | 'confirmed'
    | 'cancelled'
    | 'processing'
    | 'shipped'
    | 'courier_hold'
    | 'delivered'
    | 'partial_delivered'
    | 'partial_return'
    | 'paid_return'
    | 'returning'
    | 'return_received'
    | 'return_missing'
    | 'unassigned'
    | 'follow_ups';

export const STAFF_ORDER_TAB_ORDER: StaffOrderTabKey[] = [
    'all',
    'pending',
    'incomplete',
    'on_hold',
    'scheduled',
    'confirmed',
    'cancelled',
    'processing',
    'shipped',
    'courier_hold',
    'delivered',
    'partial_delivered',
    'partial_return',
    'paid_return',
    'returning',
    'return_received',
    'return_missing',
    'unassigned',
    'follow_ups',
];

export const STAFF_ORDER_TAB_PERMISSION_MAP: Record<StaffOrderTabKey, StaffPermission> = {
    all: 'orders:tab_all',
    pending: 'orders:tab_pending',
    incomplete: 'orders:tab_incomplete',
    on_hold: 'orders:tab_on_hold',
    scheduled: 'orders:tab_scheduled',
    confirmed: 'orders:tab_confirmed',
    cancelled: 'orders:tab_cancelled',
    processing: 'orders:tab_processing',
    shipped: 'orders:tab_shipped',
    courier_hold: 'orders:tab_courier_hold',
    delivered: 'orders:tab_delivered',
    partial_delivered: 'orders:tab_partial_delivered',
    partial_return: 'orders:tab_partial_return',
    paid_return: 'orders:tab_paid_return',
    returning: 'orders:tab_returning',
    return_received: 'orders:tab_return_received',
    return_missing: 'orders:tab_return_missing',
    unassigned: 'orders:tab_unassigned',
    follow_ups: 'orders:tab_follow_ups',
};

export const DEFAULT_STAFF_ORDER_TABS: StaffOrderTabKey[] = STAFF_ORDER_TAB_ORDER.filter(
    (tab) => tab !== 'unassigned'
);

export const DEFAULT_STAFF_ORDER_TAB_PERMISSIONS: StaffPermission[] = DEFAULT_STAFF_ORDER_TABS.map(
    (tab) => STAFF_ORDER_TAB_PERMISSION_MAP[tab]
);

export function getPermittedStaffOrderTabs(
    permissions: string[] | undefined | null,
    role?: string | null
): StaffOrderTabKey[] {
    const normalizedRole = (role || '').toLowerCase();
    if (normalizedRole === 'admin' || normalizedRole === 'superadmin') {
        return [...STAFF_ORDER_TAB_ORDER];
    }
    if (!Array.isArray(permissions)) {
        return [];
    }
    const explicitTabs = STAFF_ORDER_TAB_ORDER.filter((tab) =>
        permissions.includes(STAFF_ORDER_TAB_PERMISSION_MAP[tab])
    );
    if (explicitTabs.length > 0) {
        return explicitTabs;
    }
    if (permissions.includes('orders:view') || permissions.includes('orders:view_all_store')) {
        return [...DEFAULT_STAFF_ORDER_TABS];
    }
    return [];
}
const MAIN_OMS_SET = new Set<StaffPermission>(
    STAFF_PERMISSION_CATALOG.filter((p) => p.group === 'main_oms').map((p) => p.key)
);
const ADMIN_PANEL_SET = new Set<StaffPermission>(
    STAFF_PERMISSION_CATALOG.filter(
        (p) => p.group === 'admin_catalog' || p.group === 'admin_cms' || p.group === 'admin_system'
    ).map((p) => p.key)
);

/**
 * Filters raw permissions to valid catalog entries and auto-enables base read
 * permissions ('orders:view', 'admin:products_view', 'admin:users_view')
 * whenever dependent write/action permissions in the same module are granted.
 */
export function sanitizeStaffPermissions(raw: unknown): StaffPermission[] {
    if (!Array.isArray(raw)) {
        return ['orders:view'];
    }
    const clean = new Set<StaffPermission>();
    for (const item of raw) {
        if (typeof item === 'string' && VALID_PERMISSIONS.has(item)) {
            clean.add(item as StaffPermission);
        }
    }
    if (clean.size === 0) {
        return ['orders:view'];
    }
    for (const p of clean) {
        if (STAFF_OMS_SET.has(p)) {
            clean.add('orders:view');
            break;
        }
    }
    if (clean.has('admin:products_manage') || clean.has('admin:products_delete')) {
        clean.add('admin:products_view');
    }
    if (clean.has('admin:users_manage')) {
        clean.add('admin:users_view');
    }
    return STAFF_PERMISSION_CATALOG.map((p) => p.key).filter((k) => clean.has(k));
}

export function hasStaffPermission(
    permissions: string[] | undefined | null,
    required: StaffPermission
): boolean {
    if (!Array.isArray(permissions)) {
        return false;
    }
    return permissions.includes(required);
}

export function hasAnyStaffPermission(
    permissions: string[] | undefined | null,
    required: StaffPermission[]
): boolean {
    if (!Array.isArray(permissions)) {
        return false;
    }
    return required.some((perm) => permissions.includes(perm));
}

export function hasStaffOmsAccess(permissions: string[] | undefined | null): boolean {
    if (!Array.isArray(permissions)) return false;
    return permissions.some((p) => STAFF_OMS_SET.has(p as StaffPermission));
}

export function hasMainOmsAccess(permissions: string[] | undefined | null): boolean {
    if (!Array.isArray(permissions)) return false;
    return permissions.some((p) => MAIN_OMS_SET.has(p as StaffPermission));
}

export function hasAdminPanelAccess(permissions: string[] | undefined | null): boolean {
    if (!Array.isArray(permissions)) return false;
    return permissions.some((p) => ADMIN_PANEL_SET.has(p as StaffPermission));
}

export interface RoutePermissionEntry {
    href: string;
    permission: StaffPermission;
}

export const ADMIN_ROUTE_PERMISSIONS: RoutePermissionEntry[] = [
    { href: '/admin', permission: 'admin:dashboard' },
    { href: '/admin/users', permission: 'admin:users_view' },
    { href: '/admin/employees', permission: 'admin:employees_manage' },
    { href: '/admin/products', permission: 'admin:products_view' },
    { href: '/admin/brands', permission: 'admin:brands' },
    { href: '/admin/visible-changes', permission: 'admin:visible_changes' },
    { href: '/admin/hero-slides', permission: 'admin:hero_slides' },
    { href: '/admin/promo-banners', permission: 'admin:promo_banners' },
    { href: '/admin/sections', permission: 'admin:sections' },
    { href: '/admin/navigation', permission: 'admin:navigation' },
    { href: '/admin/about', permission: 'admin:about' },
    { href: '/admin/coupons', permission: 'admin:coupons' },
    { href: '/admin/settings', permission: 'admin:settings' },
];

export const OMS_ROUTE_PERMISSIONS: RoutePermissionEntry[] = [
    { href: '/admin', permission: 'oms:dashboard' },
    { href: '/admin/orders/scan', permission: 'oms:parcel_scan' },
    { href: '/admin/orders', permission: 'oms:all_orders' },
    { href: '/admin/social-orders', permission: 'oms:social_orders' },
    { href: '/admin/couriers', permission: 'oms:couriers' },
    { href: '/admin/cost-calculator', permission: 'oms:cost_calculator' },
    { href: '/admin/guard', permission: 'oms:guard' },
    { href: '/admin/incomplete', permission: 'oms:incomplete_carts' },
    { href: '/admin/analytics', permission: 'oms:sales_reports' },
    { href: '/admin/settings/notifications', permission: 'oms:notifications' },
];

export function canAccessAdminRoute(
    permissions: string[] | undefined | null,
    pathname: string
): boolean {
    if (!Array.isArray(permissions)) return false;
    if (pathname === '/admin') {
        return permissions.includes('admin:dashboard');
    }
    if (pathname === '/admin/products/new') {
        return permissions.includes('admin:products_manage');
    }
    for (const entry of ADMIN_ROUTE_PERMISSIONS) {
        if (entry.href === '/admin') continue;
        if (pathname === entry.href || pathname.startsWith(`${entry.href}/`)) {
            if (entry.href === '/admin/users') {
                return permissions.includes('admin:users_view') || permissions.includes('admin:users_manage');
            }
            if (entry.href === '/admin/products') {
                return permissions.includes('admin:products_view') || permissions.includes('admin:products_manage');
            }
            return permissions.includes(entry.permission);
        }
    }
    return false;
}

export function canAccessOmsRoute(
    permissions: string[] | undefined | null,
    pathname: string
): boolean {
    if (!Array.isArray(permissions)) return false;
    if (pathname === '/admin') {
        return permissions.includes('oms:dashboard');
    }
    if (pathname === '/admin/orders/scan' || pathname.startsWith('/admin/orders/scan/')) {
        return permissions.includes('oms:parcel_scan');
    }
    for (const entry of OMS_ROUTE_PERMISSIONS) {
        if (entry.href === '/admin' || entry.href === '/admin/orders/scan') continue;
        if (pathname === entry.href || pathname.startsWith(`${entry.href}/`)) {
            return permissions.includes(entry.permission);
        }
    }
    return false;
}

export function getFirstPermittedAdminRoute(
    permissions: string[] | undefined | null
): string | null {
    if (!Array.isArray(permissions)) return null;
    for (const entry of ADMIN_ROUTE_PERMISSIONS) {
        if (canAccessAdminRoute(permissions, entry.href)) {
            return entry.href;
        }
    }
    return null;
}

const OMS_SIDEBAR_ORDER: string[] = [
    '/admin',
    '/admin/orders',
    '/admin/social-orders',
    '/admin/couriers',
    '/admin/cost-calculator',
    '/admin/orders/scan',
    '/admin/guard',
    '/admin/incomplete',
    '/admin/analytics',
    '/admin/settings/notifications',
];

export function getFirstPermittedOmsRoute(
    permissions: string[] | undefined | null
): string | null {
    if (!Array.isArray(permissions)) return null;
    for (const href of OMS_SIDEBAR_ORDER) {
        if (canAccessOmsRoute(permissions, href)) {
            return href;
        }
    }
    return null;
}

/**
 * Builds a clean, lowercase, dot-separated username from an employee's full name.
 * Example: "Rahim Uddin" -> "rahim.uddin"
 */
export function generateBaseUsername(fullName: string): string {
    const ascii = fullName
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    const collapsed = ascii
        .replace(/[^a-z0-9]+/g, '.')
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 24)
        .replace(/\.+$/g, '');
    return collapsed || 'staff';
}

/**
 * Resolves a collision-free username against existing usernames (case-insensitive).
 */
export function resolveUniqueUsername(base: string, existingUsernames: Iterable<string>): string {
    const cleanBase = generateBaseUsername(base);
    const taken = new Set<string>();
    for (const u of existingUsernames) {
        if (typeof u === 'string' && u.trim()) {
            taken.add(u.trim().toLowerCase());
        }
    }
    if (!taken.has(cleanBase)) {
        return cleanBase;
    }
    let counter = 2;
    while (taken.has(`${cleanBase}${counter}`)) {
        counter += 1;
    }
    return `${cleanBase}${counter}`;
}

/**
 * Generates a cryptographically random 6-digit numeric password ("100000"–"999999").
 */
export function generateRandomSixDigitPassword(): string {
    return crypto.randomInt(100000, 1000000).toString();
}

export function validateStaffNewPassword(password: string): { valid: boolean; error?: string } {
    const trimmed = typeof password === 'string' ? password.trim() : '';
    if (trimmed.length < 6) {
        return { valid: false, error: 'Password must be at least 6 characters long.' };
    }
    if (trimmed.length > 72) {
        return { valid: false, error: 'Password must be at most 72 characters long.' };
    }
    return { valid: true };
}
