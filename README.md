# aci-fingrid-proxy

Fingrid Open Data -proxy (Cloudflare Worker). Osoite: `https://aci-fingrid-proxy.ruotsalainen-marko.workers.dev/api`.

- `GET /api?ds=<id>&start=<ISO Z>&end=<ISO Z>&size=<n>`; `GET /health`
- Salaisuus: `FINGRID_KEY` (Cloudflare → Settings → Variables and Secrets)
- Käyttöohje ja ansat: ACI-Geno `tieto/PROXYOPAS.md`; yhteinen käytäntö: ACI-Geno `tieto/PROXYKAYTANTO.md`

Lähdekoodi siirretty hallintapaneelista repoon 15.12.2026 sellaisenaan.

Workers Builds kytketty 15.12.2026 (haara `main`, juuri `/`).
