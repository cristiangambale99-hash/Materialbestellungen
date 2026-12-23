// Meldet eine Bekleidungsausgabe per Mail: an die Personalabteilung mit der
// Bitte um Depot-Abzug oder -Rueckverguetung, und auf Wunsch als Kopie an die
// Mitarbeiterin oder den Mitarbeiter.
//
// Der Inhalt kommt aus der Datenbank, nicht vom Browser: Uebergeben werden nur
// die Nummer der Ausgabe und der Zugangscode. So laesst sich ueber diese
// Adresse keine frei erfundene Mail verschicken.
//
// Umgebungsvariablen:
//   RESEND_API_KEY   Schluessel fuer den Versand
//   MAIL_FROM        Absender (Standard materialbestellung@clean-service.ch)
//   MAIL_PERSONAL    Adresse der Personalabteilung. Fehlt sie, geht keine Mail
//                    ans Personal und die App meldet das.

import { erstelleBekleidungPdf } from "../lib/bekleidung-pdf.js";

const DB_URL = process.env.SUPABASE_URL || "https://yjnkaeplhxcsubwqpqkz.supabase.co";
const DB_KEY = process.env.SUPABASE_KEY || "sb_publishable_xm6JyL6wcaQ2A0ZacM4JMg_U_dNCOME";

const ART = {
  neu: "Neue Bekleidung",
  verlust: "Verlust der Bekleidung",
  austausch: "Austausch der Bekleidung",
  rueckgabe: "Rückgabe (ohne Austausch)",
  kuendigung: "Rückgabe (Kündigung)",
  ohne: "Mitarbeiter/in ohne Clean Service Bekleidung gearbeitet",
};
const ABT = { UH: "Unterhaltsreinigung", PFS: "Putzfrauenservice", SPEZ: "Spezialreinigung", HW: "Hauswartung" };

const esc = (s) => String(s ?? "").replace(/[&<>"]/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const chf = (n) => "CHF " + (Number(n) || 0).toFixed(2);
const menge = (n) => String(Math.round((Number(n) || 0) * 100) / 100);
const gueltig = (a) => /^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(String(a || ""));

async function rpc(name, args) {
  const r = await fetch(`${DB_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: DB_KEY, Authorization: `Bearer ${DB_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error((await r.text()).slice(0, 200));
  return r.json();
}

// Was die Personalabteilung mit dem Depot tun soll.
function auftrag(d) {
  if (d.art === "neu") return `Bitte Depot-Abzug von ${chf(d.depot)} mit dem nächsten Lohn.`;
  if (d.art === "verlust") return `Bekleidung verloren, das bisherige Depot verfällt. `
    + `Bitte Depot-Abzug von ${chf(d.depot)} für den Ersatz mit dem nächsten Lohn.`;
  if (d.art === "austausch") return "Kostenloser Austausch, kein Depot-Abzug nötig.";
  if (d.art === "rueckgabe") return `Bitte Depot-Rückvergütung von ${chf(d.depot)} mit dem nächsten Lohn.`;
  if (d.art === "kuendigung") return `Austritt: Bitte Depot-Rückvergütung von ${chf(d.depot)} mit der Schlussabrechnung.`;
  return "Zur Kenntnis: Die Person hat ohne Clean Service Bekleidung gearbeitet. Kein Depot betroffen.";
}

function datum(z) {
  try {
    return new Date(z).toLocaleString("de-CH", { timeZone: "Europe/Zurich",
      day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch { return String(z || ""); }
}

function zeilen(d) {
  return [
    ["Nummer", d.nummer],
    ["Datum", datum(d.zeit)],
    ["Mitarbeiter/in", `${d.name} (Personalnummer ${d.personalnummer})`],
    ["Abteilung", (d.abteilungen || []).map((a) => ABT[a] || a).join(", ") || "—"],
    ["Art des Auftrags", ART[d.art] || d.art],
    ["Herausgegeben von", d.herausgeber || "Hauptlager"],
    ["Lagerbestand", d.lager ? "vom Bekleidungslager abgezogen" : "unverändert"],
  ];
}

function text(d, anPersonal) {
  const pos = (d.positionen || []).map((p) => `- ${p.name} x ${menge(p.menge)}`).join("\n");
  return [
    anPersonal ? "Guten Tag" : `Guten Tag ${d.name}`,
    "",
    anPersonal ? auftrag(d) : "Hier ist die Zusammenfassung deiner Bekleidung vom Hauptlager.",
    "",
    ...zeilen(d).map(([a, b]) => `${a}: ${b}`),
    ...(pos ? ["", "Bekleidung:", pos] : []),
    "",
    `Depot: ${chf(d.depot)}`,
    "",
    "Der unterschriebene Beleg liegt als PDF bei.",
    "",
    "Clean Service Scaramuzzo AG, Hauptlager",
  ].join("\n");
}

function html(d, anPersonal) {
  const zelle = 'style="padding:6px 12px 6px 0;vertical-align:top;font-size:14px"';
  const pos = (d.positionen || []).map((p) =>
    `<tr><td ${zelle}>${esc(p.name)}</td><td ${zelle} align="right">${esc(menge(p.menge))}</td></tr>`).join("");
  return `<div style="font-family:Arial,Helvetica,sans-serif;color:#1c2b33;max-width:600px">
    <p style="font-size:14px">${anPersonal ? "Guten Tag" : "Guten Tag " + esc(d.name)}</p>
    <p style="font-size:15px;font-weight:bold;background:#e6f6f6;border-left:4px solid #2ab7b7;padding:12px 14px;margin:14px 0">
      ${esc(anPersonal ? auftrag(d) : "Hier ist die Zusammenfassung deiner Bekleidung vom Hauptlager.")}</p>
    <table cellpadding="0" cellspacing="0" style="border-collapse:collapse">
      ${zeilen(d).map(([a, b]) => `<tr><td ${zelle}><b>${esc(a)}</b></td><td ${zelle}>${esc(b)}</td></tr>`).join("")}
    </table>
    ${pos ? `<p style="font-size:14px;margin:16px 0 4px"><b>Bekleidung</b></p>
      <table cellpadding="0" cellspacing="0" style="border-collapse:collapse;min-width:300px">${pos}</table>` : ""}
    <p style="font-size:15px;margin-top:16px"><b>Depot: ${esc(chf(d.depot))}</b></p>
    <p style="font-size:13px;color:#5b6b73">Der unterschriebene Beleg liegt als PDF bei.</p>
    <p style="font-size:13px;color:#5b6b73">Clean Service Scaramuzzo AG, Hauptlager</p>
  </div>`;
}

async function senden(KEY, nachricht) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(nachricht),
  });
  if (!r.ok) { console.error("Resend-Fehler", r.status, (await r.text()).slice(0, 300)); return false; }
  return true;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ fehler: "Nur POST" });
  const KEY = process.env.RESEND_API_KEY;
  const FROM = process.env.MAIL_FROM || "materialbestellung@clean-service.ch";
  const PERSONAL = String(process.env.MAIL_PERSONAL || "").split(/[;,]/).map((a) => a.trim()).filter(gueltig);
  if (!KEY) return res.status(500).json({ fehler: "RESEND_API_KEY fehlt" });

  try {
    const { id, code } = req.body || {};
    if (!id || !code) return res.status(400).json({ fehler: "id oder code fehlt" });

    let d;
    try { d = await rpc("bekleidung_mail_daten", { p_code: String(code), p_id: Number(id) }); }
    catch (e) { return res.status(403).json({ fehler: "Kein Zugriff" }); }
    if (!d || !d.nummer) return res.status(404).json({ fehler: "Ausgabe nicht gefunden" });

    // Der unterschriebene Beleg geht als Anhang mit. Laesst er sich nicht
    // erzeugen, geht die Mail trotzdem raus, damit der Depot-Abzug ankommt.
    let anhang;
    try {
      const pdf = await erstelleBekleidungPdf(d);
      anhang = [{ filename: `Bekleidung_${d.nummer}.pdf`, content: pdf.toString("base64") }];
    } catch (e) { console.warn("Beleg nicht erzeugbar:", e && e.message); }

    const betreff = `Bekleidung ${d.nummer}: ${ART[d.art] || d.art}, ${d.name} (${d.personalnummer})`;

    let hr = "adresse_fehlt";
    if (PERSONAL.length) {
      hr = await senden(KEY, { from: FROM, to: PERSONAL, subject: betreff,
        text: text(d, true), html: html(d, true), ...(anhang ? { attachments: anhang } : {}) }) ? "gesendet" : "fehler";
    }

    let kopie = null;
    if (d.email) {
      kopie = !gueltig(d.email) ? "adresse_ungueltig"
        : await senden(KEY, { from: FROM, to: [d.email], subject: `Deine Bekleidung von Clean Service (${d.nummer})`,
            text: text(d, false), html: html(d, false), ...(anhang ? { attachments: anhang } : {}) }) ? "gesendet" : "fehler";
    }

    try { await rpc("bekleidung_mail_status", { p_code: String(code), p_id: Number(id), p_hr: hr, p_kopie: kopie }); }
    catch (e) { console.warn("Mailstatus nicht gespeichert:", e && e.message); }

    console.log("Bekleidungsmail", d.nummer, "Personal:", hr, "Kopie:", kopie || "keine");
    return res.status(200).json({ ok: true, hr, kopie, beleg: !!anhang });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ fehler: String(e?.message || e) });
  }
}
