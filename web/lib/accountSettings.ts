export interface AccountSettings {
  google: boolean;
}

// Read by the site's server on every page, from the same names the API uses. Null while accounts
// are off.
export function accountSettings(): AccountSettings | null {
  if (process.env.ACCOUNTS_ENABLED !== "1") return null;
  return { google: Boolean(process.env.GOOGLE_CLIENT_ID?.trim()) };
}
