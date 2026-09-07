export function grantsFor(req, investigations) {
  return req.user?.role === 'admin' ? investigations.openFor(req.user.id) : [];
}

export function grantOver(req, ownerId, grants) {
  if (ownerId === req.user.id) return null;
  return grants.find((grant) => grant.subject_user_id === ownerId) ?? null;
}

export function bannerFor(grant, ownerId, users) {
  if (!grant) return { investigation: null };
  return {
    investigation: {
      subject: users.findById(ownerId)?.email ?? 'another account',
      expiresAt: grant.expires_at,
    },
  };
}
