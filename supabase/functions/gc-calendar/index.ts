// Fetches a team's GameChanger calendar (.ics) for the Dugout Manager.
// Browsers can't read another site's calendar directly, so the app asks this
// function to fetch it. Only signed-in users can call it (the platform checks
// the sign-in token), and it only fetches GameChanger addresses.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const ALLOWED = [/(^|\.)gc\.com$/i, /(^|\.)gamechanger\.io$/i, /(^|\.)gamechanger\.com$/i];
const MAX_BYTES = 2_000_000;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply(405, { error: "Use POST" });

  let raw = "";
  try { raw = String((await req.json()).url || "").trim(); } catch { return reply(400, { error: "Send { url }" }); }
  raw = raw.replace(/^webcals?:\/\//i, "https://");

  let url: URL;
  try { url = new URL(raw); } catch { return reply(400, { error: "That doesn't look like a link." }); }
  if (url.protocol !== "https:" && url.protocol !== "http:") return reply(400, { error: "That doesn't look like a web link." });
  if (!ALLOWED.some((r) => r.test(url.hostname))) {
    return reply(400, { error: `Only GameChanger calendar links work here (this one is from ${url.hostname}).`, host: url.hostname });
  }

  let res: Response;
  try {
    res = await fetch(url.toString(), { headers: { "User-Agent": "CrusadersDugout/1.0", Accept: "text/calendar,*/*" }, redirect: "follow" });
  } catch {
    return reply(502, { error: "Couldn't reach GameChanger. Try again in a minute." });
  }
  if (!res.ok) return reply(502, { error: `GameChanger answered ${res.status}. The link may be old: copy a fresh one from Schedule Sync.` });

  const text = await res.text();
  if (text.length > MAX_BYTES) return reply(413, { error: "That calendar is too big to read." });
  if (!/BEGIN:VCALENDAR/i.test(text)) return reply(422, { error: "That link didn't return a calendar." });
  return reply(200, { ics: text });
});
