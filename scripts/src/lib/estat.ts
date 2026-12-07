export const FIRST_TOKYO_WARD_CODE = 13101;
export const LAST_TOKYO_WARD_CODE = 13123;

const ESTAT_API = "https://api.e-stat.go.jp/rest/3.0/app/json";

export interface EstatValue {
  "@cat01": string;
  "@area": string;
  $: string;
}

export function estatAppId(): string {
  const appId = process.env["ESTAT_APP_ID"];
  if (!appId)
    throw new Error("ESTAT_APP_ID is not set and no cached file exists in data/raw/estat");
  return appId;
}

export async function getEstatJson<T>(
  endpoint: string,
  params: Record<string, string>,
): Promise<T> {
  const url = new URL(`${ESTAT_API}/${endpoint}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`e-Stat ${endpoint}: HTTP ${String(response.status)}`);
  return (await response.json()) as T;
}
