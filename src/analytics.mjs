// A Measurement ID is public configuration. Treat an empty or malformed value as disabled.
export const ga4IdOf = analytics => {
  const id = String(analytics?.ga4Id || '').trim();
  return /^G-[A-Z0-9]{5,20}$/.test(id) ? id : '';
};
