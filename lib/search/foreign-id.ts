// Colons are allowed because Trackseerr discovery ids are provider-scoped
// ("deezer:album:161962"). Path separators, dot-runs and percent-encoding stay
// rejected, and upstream URLs encodeURIComponent these values anyway.
const FOREIGN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export const isValidForeignId = (value: string): boolean => FOREIGN_ID_PATTERN.test(value);
