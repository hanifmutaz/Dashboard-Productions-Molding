import { describe, expect, it } from 'vitest';
import { ChangePasswordSchema, LoginRequestSchema, MIN_PASSWORD_LENGTH, PasswordResetSchema, RegisterRequestSchema, UserCreateSchema, ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, DEFAULT_SETTINGS, PERMISSIONS, PERMISSION_REQUIRES, RangeQuerySchema, RoleUpsertSchema, SettingsBodySchema, effectivePermissions, hasSevereStale, isStatusNotice, isSubset, metric, withPrerequisites, withoutDependants } from '../src/index.js';

describe('contracts', () => {
  it('metric never turns null into 0', () => {
    expect(metric(null)).toEqual({ value: null, reason: 'Nilai tidak tersedia' });
    expect(metric(Number.NaN, 'x').value).toBeNull();
    expect(metric(0).value).toBe(0);
  });
  it('default settings are valid and freshness follows FINAL 15/60', () => {
    expect(SettingsBodySchema.parse(DEFAULT_SETTINGS).data).toMatchObject({ stale: 15, unavailable: 60 });
  });
  it('rejects unavailable threshold not above stale threshold', () => {
    expect(SettingsBodySchema.safeParse({ ...DEFAULT_SETTINGS, data: { stale: 30, unavailable: 30, refresh: 5 } }).success).toBe(false);
  });
  it('range query rejects inverted and oversized ranges', () => {
    expect(RangeQuerySchema.safeParse({ from: '2026-11-05', to: '2026-11-01' }).success).toBe(false);
    expect(RangeQuerySchema.safeParse({ from: '2026-01-01', to: '2026-12-31' }).success).toBe(false);
    expect(RangeQuerySchema.safeParse({ from: '2026-11-01', to: '2026-11-07', shift: '3' }).success).toBe(true);
  });
  it('default matrix: only super admin edits settings, manages roles and views audit', () => {
    for (const p of [PERMISSIONS.editSettings, PERMISSIONS.manageRoles, PERMISSIONS.viewAudit]) {
      expect(DEFAULT_ROLE_PERMISSIONS.admin).not.toContain(p);
      expect(DEFAULT_ROLE_PERMISSIONS.user).not.toContain(p);
    }
    expect(DEFAULT_ROLE_PERMISSIONS.user).not.toContain(PERMISSIONS.viewSales);
    expect(isSubset(DEFAULT_ROLE_PERMISSIONS.admin, DEFAULT_ROLE_PERMISSIONS.superAdmin)).toBe(true);
  });
});

import { PartPriceUpdateSchema } from '../src/masterData.js';
describe('Harga/PCS boleh desimal (maks 4 digit)', () => {
  const body = (pricePerPcs: number) => ({ items: [{ dpNo: 'X', pricePerPcs, version: null }] });
  it('menerima 364.39, menolak negatif dan >4 desimal', () => {
    expect(PartPriceUpdateSchema.safeParse(body(364.39)).success).toBe(true);
    expect(PartPriceUpdateSchema.safeParse(body(1250)).success).toBe(true);
    expect(PartPriceUpdateSchema.safeParse(body(-1)).success).toBe(false);
    expect(PartPriceUpdateSchema.safeParse(body(1.23456)).success).toBe(false);
  });
});

import { StopCategoryInputSchema } from '../src/masterData.js';
describe('stop category editing', () => {
  const ok = { id: null, short: 'A', name: 'A', group: 'setup', oeeBucket: 'A', infoOnly: false, color: 's-paint-64748b', aliases: [], details: [], notes: null, version: null };
  it('super admin only by default; new and existing records need consistent id/version', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.superAdmin).toContain(PERMISSIONS.editStopCategories);
    expect(DEFAULT_ROLE_PERMISSIONS.admin).not.toContain(PERMISSIONS.editStopCategories);
    expect(StopCategoryInputSchema.safeParse(ok).success).toBe(true);
    expect(StopCategoryInputSchema.safeParse({ ...ok, id: 'x' }).success).toBe(false);
    expect(StopCategoryInputSchema.safeParse({ ...ok, id: 'x', version: 2 }).success).toBe(true);
    expect(StopCategoryInputSchema.safeParse({ ...ok, group: 'unmapped' }).success).toBe(false);
  });
});

describe('permission prerequisites', () => {
  const role = (permissions: string[]) => ({ name: 'Finance', description: null, permissions, version: null });
  it('every prerequisite is a real permission and no permission requires itself', () => {
    for (const [p, reqs] of Object.entries(PERMISSION_REQUIRES)) {
      expect(ALL_PERMISSIONS).toContain(p);
      for (const r of reqs ?? []) { expect(ALL_PERMISSIONS).toContain(r); expect(r).not.toBe(p); }
    }
  });
  it('the built-in roles already satisfy every prerequisite (nothing is silently dropped)', () => {
    for (const perms of Object.values(DEFAULT_ROLE_PERMISSIONS)) expect(effectivePermissions(perms).sort()).toEqual([...perms].sort());
  });
  it('role save rejects a permission without its prerequisite, accepts the full set', () => {
    expect(RoleUpsertSchema.safeParse(role([PERMISSIONS.exportSales])).success).toBe(false);
    expect(RoleUpsertSchema.safeParse(role([PERMISSIONS.editMasterData])).success).toBe(false);
    expect(RoleUpsertSchema.safeParse(role([PERMISSIONS.manageRoles])).success).toBe(false);
    expect(RoleUpsertSchema.safeParse(role([PERMISSIONS.viewSales, PERMISSIONS.exportSales])).success).toBe(true);
    expect(RoleUpsertSchema.safeParse(role([PERMISSIONS.viewSales])).success).toBe(true); // "sales: view only" stays valid
  });
  it('effectivePermissions drops dependants of a missing prerequisite, transitively, and unknown values', () => {
    expect(effectivePermissions([PERMISSIONS.exportSales])).toEqual([]);
    expect(effectivePermissions([PERMISSIONS.manageRoles])).toEqual([]);
    expect(effectivePermissions([PERMISSIONS.viewSales, PERMISSIONS.exportSales, 'nope.unknown'])).toEqual([PERMISSIONS.viewSales, PERMISSIONS.exportSales]);
  });
  it('editor helpers: selecting adds prerequisites, deselecting removes dependants', () => {
    expect(withPrerequisites([PERMISSIONS.exportSales]).sort()).toEqual([PERMISSIONS.exportSales, PERMISSIONS.viewSales].sort());
    expect(withoutDependants([PERMISSIONS.viewSales, PERMISSIONS.exportSales], PERMISSIONS.viewSales)).toEqual([]);
  });
});

describe('notice permissions', () => {
  it('defaults: super admin and admin see everything, User sees the stale warning but not data-quality notes', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.superAdmin).toEqual(expect.arrayContaining([PERMISSIONS.viewFreshnessNotice, PERMISSIONS.viewDataQualityNotice]));
    expect(DEFAULT_ROLE_PERMISSIONS.admin).toEqual(expect.arrayContaining([PERMISSIONS.viewFreshnessNotice, PERMISSIONS.viewDataQualityNotice]));
    expect(DEFAULT_ROLE_PERMISSIONS.user).toContain(PERMISSIONS.viewFreshnessNotice);
    expect(DEFAULT_ROLE_PERMISSIONS.user).not.toContain(PERMISSIONS.viewDataQualityNotice);
  });
  it('the two notice permissions stand alone (no prerequisites) and survive effectivePermissions', () => {
    expect(effectivePermissions([PERMISSIONS.viewFreshnessNotice, PERMISSIONS.viewDataQualityNotice])).toEqual([PERMISSIONS.viewFreshnessNotice, PERMISSIONS.viewDataQualityNotice]);
  });
  it('classifies source/freshness vs data-quality notices, and what is always shown', () => {
    for (const code of ['STALE', 'TOO_OLD', 'NO_TODAY_RECORDS', 'FRESHNESS_UNKNOWN', 'PERSISTENT_SNAPSHOT', 'CONMAS_SCHEMA_DRIFT']) expect(isStatusNotice({ code, message: '' })).toBe(true);
    for (const code of ['DUPLICATE_ROWS', 'MISSING_OUTPUT', 'CALENDAR_MISSING']) expect(isStatusNotice({ code, message: '' })).toBe(false);
    expect(hasSevereStale([{ code: 'STALE', message: '' }])).toBe(false);
    expect(hasSevereStale([{ code: 'TOO_OLD', message: '' }])).toBe(true);
    expect(hasSevereStale([{ code: 'PERSISTENT_SNAPSHOT', message: '' }])).toBe(true);
  });
});

describe('password minimum length', () => {
  const pw = (n: number) => 'a'.repeat(n);
  const register = (password: string) => RegisterRequestSchema.safeParse({ email: 'budi@example.com', displayName: 'Budi', department: 'Molding', purpose: 'Butuh lihat Production', password });
  const create = (password: string) => UserCreateSchema.safeParse({ username: 'budi', email: 'budi@example.com', displayName: 'Budi', department: null, roleId: '3f2c8a52-6f0e-4a55-9a43-0d6a2f4d8a10', password });
  it('is 10', () => { expect(MIN_PASSWORD_LENGTH).toBe(10); });
  it('every way of setting a password rejects 9 characters and accepts exactly 10', () => {
    expect(register(pw(9)).success).toBe(false);
    expect(register(pw(10)).success).toBe(true);
    expect(create(pw(9)).success).toBe(false);
    expect(create(pw(10)).success).toBe(true);
    expect(PasswordResetSchema.safeParse({ password: pw(9) }).success).toBe(false);
    expect(PasswordResetSchema.safeParse({ password: pw(10) }).success).toBe(true);
    expect(ChangePasswordSchema.safeParse({ currentPassword: 'x', newPassword: pw(9) }).success).toBe(false);
    expect(ChangePasswordSchema.safeParse({ currentPassword: 'x', newPassword: pw(10) }).success).toBe(true);
  });
  it('keeps the upper bound and tells the user the real minimum', () => {
    expect(register(pw(257)).success).toBe(false);
    const r = register(pw(5));
    expect(r.success ? '' : r.error.issues[0]!.message).toBe('Password minimal 10 karakter.');
  });
  it('login never enforces a minimum, so existing longer passwords are unaffected', () => {
    expect(LoginRequestSchema.safeParse({ email: 'budi@example.com', password: 'x' }).success).toBe(true);
  });
});
