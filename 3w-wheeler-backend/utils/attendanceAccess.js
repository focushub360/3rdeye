/**
 * Dedicated attendance access helpers.
 * Grants cross-tenant (all-tenant) employee attendance view and edit/create/undo access
 * to superadmins and specifically authorized logins (e.g. Nishanth P).
 */
export const ALL_TENANTS_ATTENDANCE_EMAILS = new Set([
  'vickynishanth1212@gmail.com'
]);

/**
 * Returns true if the user can view/manage attendance across ALL tenants.
 */
export const hasAllTenantsAttendanceAccess = (user) => {
  if (!user) return false;
  if (user.role === 'superadmin') return true;
  if (user.granularPermissions?.canEditAllTenantsAttendance === true) return true;
  const email = String(user.email || '').trim().toLowerCase();
  return ALL_TENANTS_ATTENDANCE_EMAILS.has(email);
};

/**
 * Returns true if the user is allowed to edit/create/undo attendance times.
 */
export const canUserEditAttendanceTime = (user) => {
  if (!user) return false;
  if (user.role === 'superadmin') return true;
  if (user.role === 'admin' && user.granularPermissions?.canEditAttendanceTime === true) return true;
  return hasAllTenantsAttendanceAccess(user);
};
