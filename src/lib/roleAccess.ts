import type { QubillOrgRole } from './qubillApi';

export interface RolePermissions {
  role: QubillOrgRole;
  homeRoute: '/' | '/kitchen';
  canAccessPos: boolean;
  canAccessKds: boolean;
  canAccessGuestQr: boolean;
  canAccessReports: boolean;
  canAccessAdmin: boolean;
  canEditOrgSettings: boolean;
  canViewBillingLinks: boolean;
}

const ROLE_PERMISSIONS_MAP: Record<QubillOrgRole, RolePermissions> = {
  owner: {
    role: 'owner',
    homeRoute: '/',
    canAccessPos: true,
    canAccessKds: true,
    canAccessGuestQr: true,
    canAccessReports: true,
    canAccessAdmin: true,
    canEditOrgSettings: true,
    canViewBillingLinks: true,
  },
  admin: {
    role: 'admin',
    homeRoute: '/',
    canAccessPos: true,
    canAccessKds: true,
    canAccessGuestQr: true,
    canAccessReports: true,
    canAccessAdmin: true,
    canEditOrgSettings: true,
    canViewBillingLinks: true,
  },
  manager: {
    role: 'manager',
    homeRoute: '/',
    canAccessPos: true,
    canAccessKds: true,
    canAccessGuestQr: true,
    canAccessReports: true,
    canAccessAdmin: true,
    canEditOrgSettings: false,
    canViewBillingLinks: false,
  },
  cashier: {
    role: 'cashier',
    homeRoute: '/',
    canAccessPos: true,
    canAccessKds: false,
    canAccessGuestQr: false,
    canAccessReports: false,
    canAccessAdmin: false,
    canEditOrgSettings: false,
    canViewBillingLinks: false,
  },
  kitchen: {
    role: 'kitchen',
    homeRoute: '/kitchen',
    canAccessPos: false,
    canAccessKds: true,
    canAccessGuestQr: false,
    canAccessReports: false,
    canAccessAdmin: false,
    canEditOrgSettings: false,
    canViewBillingLinks: false,
  },
  staff: {
    role: 'staff',
    homeRoute: '/',
    canAccessPos: true,
    canAccessKds: true,
    canAccessGuestQr: true,
    canAccessReports: false,
    canAccessAdmin: false,
    canEditOrgSettings: false,
    canViewBillingLinks: false,
  },
};

export function getRolePermissions(
  role?: string | null,
  isDemoEngine = false
): RolePermissions {
  if (isDemoEngine) {
    return ROLE_PERMISSIONS_MAP.owner;
  }
  const normalized = (role || '').toLowerCase() as QubillOrgRole;
  return ROLE_PERMISSIONS_MAP[normalized] || ROLE_PERMISSIONS_MAP.owner;
}
