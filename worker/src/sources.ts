import {
  SAMPLE_SITE_URL,
  sampleSite,
  type PhotoDisplay,
  type SourceDoor,
  type SourceKind,
} from "@tokyo/shared";
import type { Pool } from "pg";

type Permission =
  "none" | "no_ban_found" | "rights_reserved" | "says_yes" | "terms_allow" | "written";

interface Source {
  id: string;
  name: string;
  url: string;
  kind: Exclude<SourceKind, "sample" | "member">;
  door: SourceDoor;
  // What the terms are expected to allow. It counts only once their reading date is filled in.
  permission: Permission;
  permissionRef: string;
  termsCheckedAt: string | null;
  stillFree: number;
  keepHours: number | null;
  photoDisplay: PhotoDisplay;
  maxPagesADay: number;
}

type Row = Pick<Source, "id" | "name" | "url" | "permissionRef"> & Partial<Source>;

const owner = (row: Row): Source => ({
  kind: "owner",
  door: "stored",
  permission: "no_ban_found",
  termsCheckedAt: null,
  stillFree: 1,
  keepHours: null,
  photoDisplay: "owner",
  maxPagesADay: 5000,
  ...row,
});

// Looked up only for a person who is searching, and gone within a day.
const live = (row: Row): Source => ({
  ...owner(row),
  kind: "agent",
  door: "live",
  stillFree: 0.7,
  keepHours: 24,
  maxPagesADay: 200,
  ...row,
});

// The person opens these. Matchi never does.
const closed = (row: Row): Source => ({
  ...live(row),
  kind: "portal",
  door: "never",
  permission: "none",
  photoDisplay: "none",
  ...row,
});

const TOKYO_SHAREHOUSE_STILL_FREE = 0.74;

export const SOURCES: readonly Source[] = [
  owner({
    id: "oakhouse",
    termsCheckedAt: "2026-12-26",
    name: "Oakhouse",
    url: "https://www.oakhouse.jp/",
    permissionRef: "https://www.oakhouse.jp/robots.txt",
  }),
  owner({
    id: "couri",
    termsCheckedAt: "2026-12-26",
    name: "COURI",
    url: "https://couri-s.com/",
    permissionRef: "https://couri-s.com/",
  }),
  owner({
    id: "begood",
    termsCheckedAt: "2026-12-27",
    name: "BeGood",
    url: "https://bgj.co.jp/",
    permissionRef: "https://bgj.co.jp/robots.txt",
  }),
  owner({
    id: "social-apartment",
    termsCheckedAt: "2026-12-27",
    name: "Social Apartment",
    url: "https://www.social-apartment.com/",
    permissionRef: "https://www.social-apartment.com/robots.txt",
  }),
  owner({
    id: "april-moon",
    termsCheckedAt: "2026-12-27",
    name: "april moon",
    url: "https://aprilmoon.tokyo/",
    permissionRef: "https://aprilmoon.tokyo/robots.txt",
  }),
  owner({
    id: "modern-living-tokyo",
    termsCheckedAt: "2026-12-27",
    name: "Modern Living Tokyo",
    url: "https://modernlivingjapan.com/",
    permissionRef: "https://modernlivingjapan.com/en/terms",
  }),
  owner({
    id: "cross-house",
    termsCheckedAt: "2026-12-27",
    name: "Cross House",
    url: "https://x-house.co.jp/",
    permissionRef: "https://x-house.co.jp/robots.txt",
  }),
  owner({
    id: "interwhao",
    termsCheckedAt: "2026-12-27",
    name: "Interwhao",
    url: "https://www.interwhao.co.jp/",
    permissionRef: "https://www.interwhao.co.jp/robots.txt",
  }),
  owner({
    id: "jf-plaza",
    termsCheckedAt: "2026-12-27",
    name: "J&F Plaza",
    url: "https://jafplaza.com/",
    permissionRef: "https://jafplaza.com/policy/",
  }),
  owner({
    id: "zestshare",
    termsCheckedAt: "2026-12-27",
    name: "Zest share",
    url: "https://www.zestshare.jp/",
    permissionRef: "https://www.zestshare.jp/privacy/",
  }),
  owner({
    id: "r-share",
    termsCheckedAt: "2026-12-27",
    name: "R-Share",
    url: "https://r-share-house.com/",
    permissionRef: "https://r-share-house.com/privacy/",
  }),
  owner({
    id: "fineselect",
    termsCheckedAt: "2026-12-27",
    name: "FineSelect",
    url: "https://fineselect.jp/",
    permissionRef: "https://fineselect.jp/privacy/",
  }),
  owner({
    id: "share-place",
    termsCheckedAt: "2026-12-27",
    name: "Share Place",
    url: "https://rooms.rebita.co.jp/",
    permissionRef: "https://www.rebita.co.jp/policy/web/",
  }),

  live({
    id: "able",
    termsCheckedAt: "2026-12-26",
    name: "Able",
    url: "https://www.able.co.jp/",
    permissionRef: "https://www.able.co.jp/policy/",
  }),
  live({
    id: "housecom",
    termsCheckedAt: "2026-12-26",
    name: "Housecom",
    url: "https://www.housecom.jp/",
    permissionRef: "https://www.housecom.jp/robots.txt",
  }),
  live({
    id: "goodroom",
    termsCheckedAt: "2026-12-26",
    name: "goodroom",
    url: "https://www.goodrooms.jp/",
    permissionRef: "https://www.goodrooms.jp/robots.txt",
  }),
  live({
    id: "chintai",
    termsCheckedAt: "2026-12-26",
    name: "CHINTAI",
    url: "https://www.chintai.net/",
    kind: "portal",
    permission: "rights_reserved",
    permissionRef: "https://www.chintai.net/site_info/policy/",
  }),
  live({
    id: "tokyo-sharehouse",
    termsCheckedAt: "2026-12-26",
    name: "Tokyo Sharehouse",
    url: "https://tokyosharehouse.com/",
    kind: "portal",
    permission: "rights_reserved",
    permissionRef: "https://tokyosharehouse.com/jpn/pages/terms/",
    stillFree: TOKYO_SHAREHOUSE_STILL_FREE,
  }),
  live({
    id: "r-store",
    termsCheckedAt: "2026-12-26",
    name: "R-Store",
    url: "https://www.r-store.jp/",
    permission: "rights_reserved",
    permissionRef: "https://www.r-store.jp/privacy/",
  }),

  closed({
    id: "suumo",
    name: "SUUMO",
    url: "https://suumo.jp/",
    permissionRef: "https://cdn.p.recruit.co.jp/terms/suu-t-1003/index.html",
  }),
  closed({
    id: "homes-co-jp",
    name: "HOME'S",
    url: "https://www.homes.co.jp/",
    permissionRef: "https://www.homes.co.jp/kiyaku/",
  }),
  closed({
    id: "gaijinpot",
    name: "GaijinPot",
    url: "https://apartments.gaijinpot.com/",
    permissionRef: "Refused our requests",
  }),
  closed({
    id: "ur",
    name: "UR",
    url: "https://www.ur-net.go.jp/",
    kind: "owner",
    permissionRef: "https://www.ur-net.go.jp/site/guide.html",
  }),
  closed({
    id: "hituji",
    name: "Hituji",
    url: "https://www.hituji.jp/",
    permissionRef: "https://www.hituji.jp/about/terms",
  }),
  closed({
    id: "nifty",
    name: "Nifty 不動産",
    url: "https://myhome.nifty.com/",
    permissionRef: "https://niftylifestyle.co.jp/term/",
  }),
  closed({
    id: "come-on-up",
    termsCheckedAt: "2026-12-27",
    name: "Come on UP",
    url: "https://www.comeonup-house.com/",
    kind: "owner",
    permissionRef: "https://www.comeonup-house.com/privacypolicy",
  }),
];

const MIN_GAP_MS = 3000;

// A new row starts switched off, and an existing row keeps its switch, its pause and its dates.
// Until the terms have a reading date the permission stays 'none', so it cannot be switched on.
const REGISTER_SQL = `
  INSERT INTO public.listing_sources AS s
    (source_id, name, url, kind, door, permission, permission_ref, terms_checked_at, still_free,
     keep_hours, photo_display, max_pages_a_day, min_gap_ms, enabled)
  VALUES ($1, $2, $3, $4, $5, CASE WHEN $8::date IS NULL THEN 'none' ELSE $6 END, $7, $8, $9, $10,
    $11, $12, $13, false)
  ON CONFLICT (source_id) DO UPDATE SET
    name = excluded.name, url = excluded.url, kind = excluded.kind,
    door = excluded.door,
    permission = CASE WHEN coalesce(excluded.terms_checked_at, s.terms_checked_at) IS NULL
      THEN 'none' ELSE $6 END,
    permission_ref = excluded.permission_ref,
    terms_checked_at = coalesce(excluded.terms_checked_at, s.terms_checked_at),
    keep_hours = excluded.keep_hours, photo_display = excluded.photo_display,
    max_pages_a_day = excluded.max_pages_a_day,
    min_gap_ms = greatest(s.min_gap_ms, excluded.min_gap_ms),
    enabled = s.enabled AND excluded.door <> 'never'
      AND coalesce(excluded.terms_checked_at, s.terms_checked_at) IS NOT NULL AND $6 <> 'none'`;

export async function registerSources(pool: Pool): Promise<void> {
  for (const source of SOURCES) {
    await pool.query(REGISTER_SQL, [
      source.id,
      source.name,
      source.url,
      source.kind,
      source.door,
      source.permission,
      source.permissionRef,
      source.termsCheckedAt,
      source.stillFree,
      source.keepHours,
      source.photoDisplay,
      source.maxPagesADay,
      MIN_GAP_MS,
    ]);
  }
}

const SAMPLE_GAP_MS = 100;

// Invented homes on this computer. The API leaves out every source of kind 'sample' unless it is
// told to show them, and then labels each card.
export async function registerSampleSite(pool: Pool): Promise<void> {
  await pool.query(
    `INSERT INTO public.listing_sources
       (source_id, name, url, kind, door, permission, min_gap_ms, enabled)
     VALUES ($1, $2, $3, 'sample', 'stored', 'sample', $4, true)
     ON CONFLICT (source_id) DO UPDATE SET url = excluded.url, enabled = true`,
    [sampleSite.id, sampleSite.name, SAMPLE_SITE_URL, SAMPLE_GAP_MS],
  );
}
