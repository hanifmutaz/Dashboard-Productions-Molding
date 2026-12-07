/** RBAC permission catalogue (ADR-018). Deny by default: anything not granted is forbidden. */
export const PERMISSIONS = {
  viewProduction: 'monitoring.production.view',
  viewUtilization: 'monitoring.utilization.view',
  viewStopTime: 'monitoring.stoptime.view',
  viewMachineDetail: 'analysis.machinedetail.view',
  viewSales: 'monitoring.sales.view',
  viewScrap: 'monitoring.scrap.view',
  exportProduction: 'export.production',
  exportUtilization: 'export.utilization',
  exportStopTime: 'export.stoptime',
  exportSales: 'export.sales',
  viewMasterData: 'masterdata.view',
  editMasterData: 'masterdata.edit',
  editStopCategories: 'masterdata.stopcategories.edit',
  viewSettings: 'settings.view',
  editSettings: 'settings.edit',
  manageUsers: 'admin.users.manage',
  manageRoles: 'admin.roles.manage',
  viewAudit: 'admin.audit.view',
  manageKiosks: 'admin.kiosks.manage',
  viewFreshnessNotice: 'notice.freshness.view',
  viewDataQualityNotice: 'notice.dataquality.view',
} as const;
export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
export const ALL_PERMISSIONS = Object.values(PERMISSIONS) as Permission[];

export const PERMISSION_LABELS: Record<Permission, string> = {
  'monitoring.production.view': 'Lihat Production',
  'monitoring.utilization.view': 'Lihat Machine Utilization',
  'monitoring.stoptime.view': 'Lihat Stop Time',
  'analysis.machinedetail.view': 'Lihat Machine Detail',
  'monitoring.sales.view': 'Lihat Sales',
  'monitoring.scrap.view': 'Lihat Scrap',
  'export.production': 'Export Production',
  'export.utilization': 'Export Machine Utilization',
  'export.stoptime': 'Export Stop Time',
  'export.sales': 'Export Sales',
  'masterdata.view': 'Lihat Master Data',
  'masterdata.edit': 'Edit Master Data',
  'masterdata.stopcategories.edit': 'Edit Stop categories & details',
  'settings.view': 'Lihat Settings',
  'settings.edit': 'Edit Settings',
  'admin.users.manage': 'Kelola user',
  'admin.roles.manage': 'Kelola role & permission',
  'admin.audit.view': 'Lihat audit log',
  'admin.kiosks.manage': 'Provision / cabut kiosk',
  'notice.freshness.view': 'Lihat peringatan data terlambat',
  'notice.dataquality.view': 'Lihat catatan kualitas data',
};

const ALL_USERS: Permission[] = [PERMISSIONS.viewProduction, PERMISSIONS.viewUtilization, PERMISSIONS.viewStopTime, PERMISSIONS.viewMachineDetail, PERMISSIONS.viewSettings, PERMISSIONS.viewFreshnessNotice];
/** Default matrix (STATE §8). Super admin is the only role with role/permission, settings edit, audit and stop-category edit;
 *  stop-category edit can be granted to any custom role from Admin ▸ Roles & permissions. */
export const DEFAULT_ROLE_PERMISSIONS = {
  superAdmin: ALL_PERMISSIONS,
  admin: [
    ...ALL_USERS,
    PERMISSIONS.viewSales, PERMISSIONS.viewScrap,
    PERMISSIONS.exportProduction, PERMISSIONS.exportUtilization, PERMISSIONS.exportStopTime, PERMISSIONS.exportSales,
    PERMISSIONS.viewMasterData, PERMISSIONS.editMasterData,
    PERMISSIONS.manageUsers, PERMISSIONS.manageKiosks,
    PERMISSIONS.viewDataQualityNotice,
  ],
  user: ALL_USERS,
} satisfies Record<string, Permission[]>;

/** Admin MUST NOT grant beyond own permissions. */
export const isSubset = (wanted: readonly string[], held: readonly string[]): boolean => wanted.every((p) => held.includes(p));

/** Prerequisites (ADR-018): a permission is only usable together with the permissions it builds on.
 *  Enforced three ways: role save rejects a violating set, the UI selects/deselects dependants,
 *  and at request time `effectivePermissions` drops anything whose prerequisites are missing
 *  (so a row edited directly in the database cannot grant more than the matrix allows). */
export const PERMISSION_REQUIRES: Partial<Record<Permission, readonly Permission[]>> = {
  [PERMISSIONS.exportProduction]: [PERMISSIONS.viewProduction],
  [PERMISSIONS.exportUtilization]: [PERMISSIONS.viewUtilization],
  [PERMISSIONS.exportStopTime]: [PERMISSIONS.viewStopTime],
  [PERMISSIONS.exportSales]: [PERMISSIONS.viewSales],
  [PERMISSIONS.editMasterData]: [PERMISSIONS.viewMasterData],
  [PERMISSIONS.editStopCategories]: [PERMISSIONS.viewMasterData],
  [PERMISSIONS.editSettings]: [PERMISSIONS.viewSettings],
  [PERMISSIONS.manageRoles]: [PERMISSIONS.manageUsers],
  // The kiosk pairing form lists machines through /v1/machines.
  [PERMISSIONS.manageKiosks]: [PERMISSIONS.viewMachineDetail],
};

/** Direct prerequisites of one permission that are not in `held`. */
export const missingPrerequisites = (permission: string, held: readonly string[]): Permission[] =>
  (PERMISSION_REQUIRES[permission as Permission] ?? []).filter((r) => !held.includes(r));

/** Permissions that actually apply: those whose prerequisites are all (transitively) held. Unknown values are dropped. */
export function effectivePermissions(held: readonly string[]): Permission[] {
  let current = held.filter((p): p is Permission => (ALL_PERMISSIONS as readonly string[]).includes(p));
  for (;;) {
    const next = current.filter((p) => missingPrerequisites(p, current).length === 0);
    if (next.length === current.length) return next;
    current = next;
  }
}

/** Closure used by the role editor: selecting a permission also selects what it requires. */
export function withPrerequisites(selected: readonly string[]): Permission[] {
  const out = new Set<Permission>();
  const add = (p: Permission) => { if (out.has(p)) return; out.add(p); (PERMISSION_REQUIRES[p] ?? []).forEach(add); };
  selected.forEach((p) => { if ((ALL_PERMISSIONS as readonly string[]).includes(p)) add(p as Permission); });
  return [...out];
}

/** Closure used by the role editor: removing a permission also removes everything that depended on it. */
export const withoutDependants = (selected: readonly string[], removed: string): Permission[] =>
  effectivePermissions(selected.filter((p) => p !== removed));
