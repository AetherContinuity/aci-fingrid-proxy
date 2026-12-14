/**
 * ACI — Fingrid API Proxy
 * Cloudflare Worker
 *
 * Osoite: https://aci-fingrid-proxy.ruotsalainen-marko.workers.dev
 *
 * v1.1 (15.12.2026): ACI:n proxykäytäntö (ACI-Geno tieto/PROXYKAYTANTO.md):
 *   IP-raja (READ_LIMIT), selaimen Origin rajattu, ds kokonaisluku, size 1–2000, aikaikkuna ≤ 31 vrk, vain GET.
 * v1.2: avainkohtainen tahdistin (sääntö 5): Durable Object Tahdistin päästää Fingridiin yhden kutsun
 *   vähintään 6 s välein (Fingridin raja 10/min). Jos jonossa odotus ylittäisi 20 s, vastataan heti 429 + Retry-After.
 *
 * Käyttö:
 *   GET /api?ds=193
 *   GET /api?ds=193&start=2026-03-06T16:00:00Z&end=2026-03-06T19:00:00Z
 *
 * API-avain on Cloudflare-salaisuus FINGRID_KEY (Settings → Variables and Secrets).
 * EI kirjoiteta suoraan koodiin.
 */

export default {
  async fetch(request, env) {

    const cors = corsHeaders(request, env);
    if (cors === null) return json({ error: "origin not allowed" }, 403, {});

    // ── CORS preflight ──────────────────────────────────────────────────────
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== "GET") return json({ error: "method not allowed" }, 405, cors);

    const url = new URL(request.url);

    // ── Health check ────────────────────────────────────────────────────────
    if (url.pathname === "/health") {
      return json({ status: "ok", proxy: "ACI Fingrid Proxy", version: "1.3",
                    rajoitin: Boolean(env.READ_LIMIT), tahdistin: Boolean(env.TAHDISTIN), max_size: MAX_SIZE, max_window_days: 31 }, 200, cors);
    }

    if (env.READ_LIMIT) {
      const { success } = await env.READ_LIMIT.limit({ key: request.headers.get("cf-connecting-ip") || "tuntematon" });
      if (!success) return json({ error: "liikaa pyyntöjä", retry_after_s: 60 }, 429, { ...cors, "Retry-After": "60" });
    }

    // ── Main proxy endpoint ─────────────────────────────────────────────────
    const ds    = url.searchParams.get("ds");
    const start = url.searchParams.get("start") || defaultStart();
    const end   = url.searchParams.get("end")   || defaultEnd();
    const size  = url.searchParams.get("size")  || "1";

    if (!ds) {
      return json({ error: "Missing parameter: ds" }, 400, cors);
    }
    if (!/^[0-9]{1,5}$/.test(ds)) return json({ error: "ds must be a dataset id" }, 400, cors);
    if (!/^[0-9]{1,5}$/.test(size) || Number(size) < 1 || Number(size) > MAX_SIZE) {
      return json({ error: `size 1–${MAX_SIZE}` }, 400, cors);
    }
    const a = Date.parse(start), b = Date.parse(end);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) {
      return json({ error: "start/end: ISO 8601, start < end" }, 400, cors);
    }
    if (b - a > MAX_WINDOW_MS) return json({ error: "aikaikkuna enintään 31 vrk" }, 400, cors);

    const fingridUrl =
      `https://data.fingrid.fi/api/datasets/${ds}/data` +
      `?startTime=${encodeURIComponent(start)}&endTime=${encodeURIComponent(end)}&pageSize=${size}`;

    if (env.TAHDISTIN) {
      const lupa = await env.TAHDISTIN.get(env.TAHDISTIN.idFromName("fingrid-key")).fetch("https://tahdistin/lupa");
      if (lupa.status !== 200) {
        const odota = lupa.headers.get("Retry-After") || "5";
        return json({ error: "jono täynnä, yritä myöhemmin", retry_after_s: Number(odota) }, 429, { ...cors, "Retry-After": odota });
      }
    }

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
      return json({ error: "Upstream fetch failed", detail: e.message }, 502, cors);
    }

    if (!fingridRes.ok) {
      const extra = fingridRes.status === 429 ? { "Retry-After": "2" } : {};
      return json(
        { error: `Fingrid returned ${fingridRes.status}` },
        fingridRes.status, { ...cors, ...extra }
      );
    }

    const body = await fingridRes.text();
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=60",
        ...cors
      }
    });
  }
};

// ── Helpers ─────────────────────────────────────────────────────────────────
const MAX_SIZE = 2000;
const MAX_WINDOW_MS = 31 * 86400 * 1000;
const ALLOWED_ORIGINS_DEFAULT = "https://aethercontinuity.org,https://www.aethercontinuity.org,https://aethercontinuity.github.io";

// Palauttaa CORS-otsakkeet, tai null jos selaimen Origin ei ole sallittu.
// Pyynnöt ilman Originia (työtila, Actions) sallitaan IP-rajan puitteissa.
function corsHeaders(request, env) {
  const h = { "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Vary": "Origin" };
  const origin = request.headers.get("Origin");
  if (!origin) return h;
  const allowed = (env.ALLOWED_ORIGINS || ALLOWED_ORIGINS_DEFAULT).split(",").map(x => x.trim()).filter(Boolean);
  if (!allowed.includes(origin)) return null;
  h["Access-Control-Allow-Origin"] = origin;
  return h;
}

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", ...headers }
  });
}

function defaultEnd() {
  return new Date().toISOString().slice(0, 19) + "Z";
}

function defaultStart() {
  return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 19) + "Z";
}

// ── Tahdistin ───────────────────────────────────────────────────────────────
// Yksi instanssi (idFromName "fingrid-key") kaikille tämän avaimen kutsuille.
// Varaa seuraavan vapaan aikaikkunan muistissa: rinnakkaiset pyynnöt saavat peräkkäiset vuorot.
export const VALI_MS = 6000; // Fingrid: 10 kutsua/min ja 10 000/vrk per avain (data.fingrid.fi/en/instructions)
export const MAX_ODOTUS_MS = 20000;
export class Tahdistin {
  constructor(state) { this.state = state; this.seuraava = 0; }
  async fetch() {
    const nyt = Date.now();
    const vuoro = Math.max(nyt, this.seuraava);
    const odotus = vuoro - nyt;
    if (odotus > MAX_ODOTUS_MS) {
      return new Response("jono täynnä", { status: 429, headers: { "Retry-After": String(Math.ceil(odotus / 1000)) } });
    }
    this.seuraava = vuoro + VALI_MS;
    if (odotus > 0) await new Promise(r => setTimeout(r, odotus));
    return new Response("ok", { status: 200 });
  }
}
