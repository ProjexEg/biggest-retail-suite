export type AttendanceProfile = { id: string; company_id: string; branch_id: string | null; role: string };
const UNASSIGNED_BRANCH = '00000000-0000-0000-0000-000000000000';
export function attendanceScope(profile: AttendanceProfile) {
  const admin = profile.role === 'super_admin' || profile.role === 'admin';
  const branch = profile.role === 'branch';
  return { admin, branch, branchId: branch ? profile.branch_id || UNASSIGNED_BRANCH : null };
}
export function scopeAttendancePeople<T extends { id: string; branch_id: string | null }>(people: T[], profile: AttendanceProfile) {
  const scope=attendanceScope(profile);
  return people.filter(row=>scope.admin || (scope.branch ? row.branch_id===scope.branchId : row.id===profile.id));
}
export function scopedAttendanceFilters(profile: AttendanceProfile): [string, 'eq', string][] {
  const scope=attendanceScope(profile);
  const base: [string, 'eq', string][]=[['company_id','eq',profile.company_id]];
  if(scope.branchId)base.push(['branch_id','eq',scope.branchId]);
  else if(!scope.admin)base.push(['employee_id','eq',profile.id]);
  return base;
}
