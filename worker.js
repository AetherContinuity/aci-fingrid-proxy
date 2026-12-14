/**
 * ACI — Fingrid API Proxy
 * Cloudflare Worker
 *
 * Deploy osoitteeseen: https://fingrid-proxy.aethercontinuity.workers.dev
 *
 * Käyttö:
 *   GET /api?ds=193
 *   GET /api?ds=193&start=2026-03-06T16:00:00Z&end=2026-03-06T19:00:00Z
 *
 * API-avain asetetaan Cloudflare-ympäristömuuttujaan FINGRID_KEY
 * (Workers → Settings → Variables → Add variable)
 * EI kirjoiteta suoraan koodiin.
 */

export default {
  async fetch(request, env) {

    // ── CORS preflight ──────────────────────────────────────────────────────
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders()
      });
    }

    const url = new URL(request.url);

    // ── Health check ────────────────────────────────────────────────────────
    if (url.pathname === "/health") {
      return json({ status: "ok", proxy: "ACI Fingrid Proxy", version: "1.0" });
    }

    // ── Main proxy endpoint ─────────────────────────────────────────────────
    const ds    = url.searchParams.get("ds");
    const start = url.searchParams.get("start") || defaultStart();
    const end   = url.searchParams.get("end")   || defaultEnd();
    const size  = url.searchParams.get("size")  || "1";

    if (!ds) {
      return json({ error: "Missing parameter: ds" }, 400);
    }

    const fingridUrl =
      `https://data.fingrid.fi/api/datasets/${ds}/data` +
      `?startTime=${start}&endTime=${end}&pageSize=${size}`;

    let fingridRes;
    try {
      fingridRes = await fetch(fingridUrl, {
        method: "GET",
        headers: {
          "x-api-key":  env.FINGRID_KEY,
          "Accept":     "application/json"
        }
      });
    } catch (e) {
      return json({ error: "Upstream fetch failed", detail: e.message }, 502);
    }

    if (!fingridRes.ok) {
      return json(
        { error: `Fingrid returned ${fingridRes.status}` },
        fingridRes.status
      );
    }

    const body = await fingridRes.text();
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=60",
        ...corsHeaders()
      }
    });
  }
};

// ── Helpers ─────────────────────────────────────────────────────────────────
function corsHeaders() {
  return {
    "Access-Control-Allow-Origin":  "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, x-api-key"
  };
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders() }
  });
}

function defaultEnd() {
  return new Date().toISOString().slice(0, 19) + "Z";
}

function defaultStart() {
  return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 19) + "Z";
}
