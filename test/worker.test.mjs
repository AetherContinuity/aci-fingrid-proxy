import test from "node:test";
import assert from "node:assert/strict";
import worker, { Tahdistin, VALI_MS, MAX_ODOTUS_MS } from "../worker.js";

const env = { FINGRID_KEY: "k" };
let kutsut = 0, viimeisin = null, tila = 200;
globalThis.fetch = async (u) => { kutsut++; viimeisin = u; return new Response(tila === 200 ? '{"data":[]}' : "x", { status: tila }); };
const req = (q, h = {}, m = "GET") => new Request("https://p/api" + q, { headers: h, method: m });
const S = "2026-12-01T00:00:00Z", E = "2026-12-02T00:00:00Z";

test("WEM-tyyppinen haku menee läpi ja parametrit välittyvät", async () => {
  const r = await worker.fetch(req(`?ds=124&start=${S}&end=${E}&size=380`), env);
  assert.equal(r.status, 200);
  assert.match(viimeisin, /datasets\/124\/data\?startTime=2026-12-01T00%3A00%3A00Z&endTime=2026-12-02T00%3A00%3A00Z&pageSize=380/);
});
test("oletusikkuna (3 h) ja size 1 toimivat kuten ennen", async () => {
  assert.equal((await worker.fetch(req("?ds=124"), env)).status, 200);
});
test("Origin: sallittu saa otsakkeen, vieras 403", async () => {
  const ok = await worker.fetch(req("?ds=124", { Origin: "https://aethercontinuity.org" }), env);
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://aethercontinuity.org");
  assert.equal((await worker.fetch(req("?ds=124", { Origin: "https://x.example" }), env)).status, 403);
});
test("katot eivät kutsu Fingridiä", async () => {
  const n = kutsut;
  assert.equal((await worker.fetch(req("?ds=124&size=20000"), env)).status, 400);
  assert.equal((await worker.fetch(req(`?ds=124&start=2025-01-01T00:00:00Z&end=${E}&size=10`), env)).status, 400);
  assert.equal((await worker.fetch(req("?ds=12a"), env)).status, 400);
  assert.equal((await worker.fetch(req("?ds=124", {}, "POST"), env)).status, 405);
  assert.equal(kutsut, n);
});
test("IP-raja 429", async () => {
  let i = 0;
  const e = { ...env, READ_LIMIT: { limit: async () => ({ success: ++i <= 1 }) } };
  assert.equal((await worker.fetch(req("?ds=124"), e)).status, 200);
  assert.equal((await worker.fetch(req("?ds=124"), e)).status, 429);
});
test("Fingridin 429 välittyy Retry-After-otsakkeella", async () => {
  tila = 429;
  const r = await worker.fetch(req("?ds=124"), env);
  assert.equal(r.status, 429); assert.equal(r.headers.get("retry-after"), "2");
  tila = 200;
});
test("health", async () => {
  const j = await (await worker.fetch(new Request("https://p/health"), env)).json();
  assert.equal(j.version, "1.3"); assert.equal(j.rajoitin, false);
});

test("Tahdistin: peräkkäiset vuorot ja täysi jono", async () => {
  const t = new Tahdistin({});
  const a = Date.now();
  const r = await Promise.all([t.fetch(), t.fetch()]);
  assert.deepEqual(r.map(x => x.status), [200, 200]);
  assert.ok(Date.now() - a >= VALI_MS - 50);
  t.seuraava = Date.now() + MAX_ODOTUS_MS + 5000;
  const z = await t.fetch();
  assert.equal(z.status, 429); assert.ok(Number(z.headers.get("retry-after")) > 20);
});
test("proxy palauttaa 429, kun tahdistin hylkää, eikä kutsu Fingridiä", async () => {
  const n = kutsut;
  const e = { ...env, TAHDISTIN: { idFromName: () => 1, get: () => ({ fetch: async () => new Response("", { status: 429, headers: { "Retry-After": "7" } }) }) } };
  const r = await worker.fetch(req("?ds=124"), e);
  assert.equal(r.status, 429); assert.equal(r.headers.get("retry-after"), "7"); assert.equal(kutsut, n);
});
