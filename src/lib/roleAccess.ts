import type { QubillOrgRole } from './qubillApi';

export interface RolePermissions {
  role: QubillOrgRole;
  label: string;
  homeRoute: '/' | '/kitchen';
  canAccessPos: boolean;
  canAccessKds: boolean;
  canAccessGuestQr: boolean;
  canAccessReports: boolean;
  canAccessAdmin: boolean;
  canEditOrgSettings: boolean;
  canManageMenuAndInventory: boolean;
  canManageOutlets: boolean;
  canManageStaff: boolean;
  canManageSubscription: boolean;
  canViewBillingLinks: boolean;
  canSettlePayments: boolean;
  canApplyDiscounts: boolean;
  canVoidBills: boolean;
  canManageReportBills: boolean;
}

const ROLE_PERMISSIONS_MAP: Record<QubillOrgRole, RolePermissions> = {
  owner: {
    role: 'owner',
    label: 'Owner',
    homeRoute: '/',
    canAccessPos: true,
    canAccessKds: true,
    canAccessGuestQr: true,
    canAccessReports: true,
    canAccessAdmin: true,
    canEditOrgSettings: true,
    canManageMenuAndInventory: true,
    canManageOutlets: true,
    canManageStaff: true,
    canManageSubscription: true,
    canViewBillingLinks: true,
    canSettlePayments: true,
    canApplyDiscounts: true,
    canVoidBills: true,
    canManageReportBills: true,
  },
  admin: {
    role: 'admin',
    label: 'Admin',
    homeRoute: '/',
    canAccessPos: true,
    canAccessKds: true,
    canAccessGuestQr: true,
    canAccessReports: true,
    canAccessAdmin: true,
    canEditOrgSettings: true,
    canManageMenuAndInventory: true,
    canManageOutlets: true,
    canManageStaff: true,
    canManageSubscription: true,
    canViewBillingLinks: true,
    canSettlePayments: true,
    canApplyDiscounts: true,
    canVoidBills: true,
    canManageReportBills: true,
  },
  manager: {
    role: 'manager',
    label: 'Manager',
    homeRoute: '/',
    canAccessPos: true,
    canAccessKds: true,
    canAccessGuestQr: true,
    canAccessReports: true,
    canAccessAdmin: true,
    canEditOrgSettings: false,
    canManageMenuAndInventory: true,
    canManageOutlets: false,
    canManageStaff: false,
    canManageSubscription: false,
    canViewBillingLinks: false,
    canSettlePayments: true,
    canApplyDiscounts: true,
    canVoidBills: true,
    canManageReportBills: false,
  },
  cashier: {
    role: 'cashier',
    label: 'Cashier',
    homeRoute: '/',
    canAccessPos: true,
    canAccessKds: false,
    canAccessGuestQr: false,
    canAccessReports: false,
    canAccessAdmin: false,
    canEditOrgSettings: false,
    canManageMenuAndInventory: false,
    canManageOutlets: false,
    canManageStaff: false,
    canManageSubscription: false,
    canViewBillingLinks: false,
    canSettlePayments: true,
    canApplyDiscounts: true,
    canVoidBills: false,
    canManageReportBills: false,
  },
  kitchen: {
    role: 'kitchen',
    label: 'Kitchen',
    homeRoute: '/kitchen',
    canAccessPos: false,
    canAccessKds: true,
    canAccessGuestQr: false,
    canAccessReports: false,
    canAccessAdmin: false,
    canEditOrgSettings: false,
    canManageMenuAndInventory: false,
    canManageOutlets: false,
    canManageStaff: false,
    canManageSubscription: false,
    canViewBillingLinks: false,
    canSettlePayments: false,
    canApplyDiscounts: false,
    canVoidBills: false,
    canManageReportBills: false,
  },
  staff: {
    role: 'staff',
    label: 'Staff',
    homeRoute: '/',
    canAccessPos: true,
    canAccessKds: true,
    canAccessGuestQr: true,
    canAccessReports: false,
    canAccessAdmin: false,
    canEditOrgSettings: false,
    canManageMenuAndInventory: false,
    canManageOutlets: false,
    canManageStaff: false,
    canManageSubscription: false,
    canViewBillingLinks: false,
    canSettlePayments: false,
    canApplyDiscounts: false,
    canVoidBills: false,
    canManageReportBills: false,
  },
};

export function getRolePermissions(
  role?: string | null,
  isDemoEngine = false
): RolePermissions {
  if (isDemoEngine) {
    return ROLE_PERMISSIONS_MAP.owner;
  }
  if (!role) {
    return ROLE_PERMISSIONS_MAP.staff;
  }
  const normalized = role.toLowerCase() as QubillOrgRole;
  return ROLE_PERMISSIONS_MAP[normalized] || ROLE_PERMISSIONS_MAP.staff;
}
