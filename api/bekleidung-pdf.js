// Liefert den Beleg einer Bekleidungsausgabe als PDF.
//
// Der Aufruf braucht das Kennzeichen der Ausgabe: eine zufaellige, nicht
// erratbare Zeichenfolge, die nur im Link an die Mitarbeiterin oder den
// Mitarbeiter und in der Mail ans Personal steht. Ohne sie gibt es nichts.
import { erstelleBekleidungPdf } from "../lib/bekleidung-pdf.js";

const DB_URL = process.env.SUPABASE_URL || "https://yjnkaeplhxcsubwqpqkz.supabase.co";
const DB_KEY = process.env.SUPABASE_KEY || "sb_publishable_xm6JyL6wcaQ2A0ZacM4JMg_U_dNCOME";

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ fehler: "Nur GET" });
  const t = String((req.query && req.query.t) || "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) {
    return res.status(404).send("Beleg nicht gefunden");
  }
  try {
    const r = await fetch(`${DB_URL}/rest/v1/rpc/bekleidung_pdf_daten`, {
      method: "POST",
      headers: { apikey: DB_KEY, Authorization: `Bearer ${DB_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_token: t }),
    });
    const d = r.ok ? await r.json() : null;
    if (!d || !d.nummer) return res.status(404).send("Beleg nicht gefunden");
    const pdf = await erstelleBekleidungPdf(d);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="Bekleidung_${d.nummer}.pdf"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Robots-Tag", "noindex");
    return res.status(200).send(pdf);
  } catch (e) {
    console.error(e);
    return res.status(500).send("Beleg nicht verfügbar");
  }
}
