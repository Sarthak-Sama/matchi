import { keyDirectory } from "@tokyo/shared/server/identity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const directory = await keyDirectory(new Date());
  if (!directory) return new Response(null, { status: 404 });
  return new Response(directory.body, { headers: directory.headers });
}
