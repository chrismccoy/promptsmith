export function mayRead(user, ownerId) {
  if (!user || ownerId === null || ownerId === undefined) return false;
  return ownerId === user.id || user.role === 'admin';
}

export function mayInspect(user, ownerId, grants = []) {
  if (!user || ownerId === null || ownerId === undefined) return false;
  if (ownerId === user.id) return true;
  if (user.role !== 'admin') return false;
  return grants.some((grant) => grant.subject_user_id === ownerId);
}
