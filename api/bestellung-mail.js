// Vercel Serverless Function: /api/bestellung-mail
//
// Nimmt eine abgeschickte Bestellung entgegen und verschickt sie per Resend.
// Zwei Empfaenger, zwei Tonlagen:
//
//   ziel = "lager"    Teams-Kanal des Lagers. Knapper Text, damit der
//                     Lagerist die Positionen im Kanal direkt lesen kann.
//                     Loest aus, sobald eine Mitarbeiterin absendet.
//   ziel = "kunde"    Kunde des Objekts. Lieferinformation oder Bitte um
//                     Besorgung, je nach art. Die Adresse kommt aus dem
//                     Objektdatensatz und wird hier auf Form geprueft.
//   ziel = "webstar"  Lieferant der Unterhaltsreinigung. Richtige
//                     Geschaeftsmail mit Positionstabelle und Lagerauftrag
//                     als PDF. Loest erst die Freigabe im Adminbereich aus.
//
// Der Browser nennt nur das Schluesselwort, nie eine Adresse. So kann von
// aussen niemand eine Bestellung an eine fremde Adresse schicken lassen.
//
// Benoetigte Environment Variables in Vercel:
//   RESEND_API_KEY   z.B. re_xxxxxxxxxxxx           (Pflicht)
//   MAIL_TO          cee2eda3.clean-service.ch@emea.teams.ms
//   MAIL_WEBSTAR     info@webstar.ch
//   MAIL_FROM        materialbestellung@clean-service.ch
//                    (Domain muss bei Resend verifiziert sein)
//   MAIL_ANTWORT     materialbestellung@clean-service.ch   (Reply-To, optional)

export const config = { api: { bodyParser: { sizeLimit: "10mb" } } };

const FIRMA = {
  name:    "Clean Service Scaramuzzo AG",
  strasse: "Industriestrasse 5",
  ort:     "8307 Effretikon",
  telefon: "0844 355 355",
  web:     "clean-service.ch",
  stelle:  "Materialdisposition",
};

const TUERKIS = "#1d8384";
const PETROL  = "#0e4344";
const HELL    = "#eaf6f6";
const LINIE   = "#d7e3e4";
const INK     = "#122a2d";
const GRAU    = "#5d7275";

const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

// 2026-09-25 -> 25.09.2026
const datum = (d) => {
  if (!d) return null;
  const m = String(d).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : String(d);
};

const MONATE = ["Januar","Februar","März","April","Mai","Juni",
                "Juli","August","September","Oktober","November","Dezember"];
const datumLang = (d) => {
  const m = String(d || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return datum(d) || "";
  return `${Number(m[3])}. ${MONATE[Number(m[2]) - 1]} ${m[1]}`;
};

// Alle Positionen flach, mit Kundenblock als Zwischentitel
function flach(kunden, positionen) {
  if (Array.isArray(kunden) && kunden.length) {
    // Bei nur einem Objekt steht es schon im Kopf der Mail, dann spart sich
    // die Tabelle den Zwischentitel.
    if (kunden.length === 1) return kunden[0].positionen || [];
    return kunden.flatMap((k) => [
      { titel: `${k.name || "Kunde"}${k.objektnummer ? " · " + k.objektnummer : ""}` },
      ...(k.positionen || []),
    ]);
  }
  return Array.isArray(positionen) ? positionen : [];
}

// ---------------------------------------------------------------- Lagerkanal
// Meldung an die Unterhaltsreinigung, sobald das Hauptlager eine Bestellung
// zusammengestellt hat: ab hier disponiert das Buero die Lieferung zum Objekt.
function dispoText(d) {
  const k = (Array.isArray(d.kunden) && d.kunden[0]) || {};
  const zeilen = [
    "Guten Tag",
    "",
    `das Hauptlager hat die Materialbestellung ${d.nummer} zusammengestellt. `
    + "Die Ware steht zur Lieferung an das Objekt bereit und kann disponiert werden.",
    "",
    `Objekt: ${k.name || d.lieferadresse || "–"}${k.objektnummer ? " · Objekt-Nr. " + k.objektnummer : ""}`,
    `Bestellt durch: ${d.mitarbeiter || "–"}`,
  ];
  if (d.lieferadresse) zeilen.push(`Lieferadresse: ${d.lieferadresse}`);
  zeilen.push("", "Positionen");
  const liste = (k.positionen && k.positionen.length) ? k.positionen : (d.positionen || []);
  if (liste.length) {
    liste.forEach((p) => zeilen.push(
      `  ${String(p.menge ?? "").padStart(4)} ×  ${p.code ? p.code + "  " : ""}${p.name || ""}`));
  } else {
    zeilen.push("  (keine Positionen übermittelt)");
  }
  zeilen.push("", "Freundliche Grüsse", "", FIRMA.name, "Hauptlager");
  return zeilen.join("\n");
}

// Vermerk fuer den Teams-Kanal: ist die Bestellung bei Webstar oder nicht.
function webstarVermerk(d) {
  const texte = {
    gesendet:   "An Webstar gesendet: JA, automatisch ausgelöst.",
    wartet:     "An Webstar gesendet: NEIN – die Bestellung wartet im Adminbereich auf die Freigabe.",
    fehler:     "An Webstar gesendet: NEIN – der Versand ist fehlgeschlagen. "
              + "Bitte im Adminbereich auslösen.",
    hauptlager: "An Webstar gesendet: NEIN – die Lieferung läuft über unser Hauptlager.",
    vorbereitung: "An Webstar gesendet: NEIN – das Hauptlager stellt die Bestellung bereit.",
    springer: "An Webstar gesendet: NEIN – das Material wird im Hauptlager "
      + "gerüstet und im Magazin zur Abholung bereitgestellt.",
    nurselbst:  "An Webstar gesendet: NEIN – alle Artikel besorgt der Kunde selbst.",
  };
  const zeile = texte[d.webstar];
  if (!zeile) return "";
  return d.grund ? `${zeile}\nGrund: ${d.grund}` : zeile;
}

function lagerText(d) {
  const zeilen = [
    `Bestellnummer: ${d.nummer}`,
    `Abteilung: ${d.abteilung || "–"}`,
    `Mitarbeiter/in: ${d.mitarbeiter || "–"} (Personalnr. ${d.personalnummer || "–"})`,
  ];
  if (d.fahrzeug) zeilen.push(`Fahrzeug: ${d.fahrzeug}`);
  if (d.lieferung) zeilen.push(`Lieferung: ${d.lieferung}`);
  if (datum(d.bestelldatum)) zeilen.push(`Bestellt am: ${datum(d.bestelldatum)}`);
  if (datum(d.bedarfsdatum)) zeilen.push(`Benötigt am: ${datum(d.bedarfsdatum)}`);
  // Die Person hat das Material schon selbst geholt: das Lager muss nichts ruesten.
  if (d.entnommen) zeilen.push("", "BEREITS ENTNOMMEN – nicht rüsten.",
    `Begründung: ${String(d.entnommen_grund || "–").slice(0, 400)}`);

  const pos = (liste) => (liste || []).map(
    (p) => `  ${String(p.menge ?? "").padStart(4)} ×  ${p.code ? p.code + "  " : ""}${p.name || ""}`);

  zeilen.push("", "Positionen");
  if (Array.isArray(d.kunden) && d.kunden.length) {
    d.kunden.forEach((k) => {
      zeilen.push("", `${k.name || "Kunde"}${k.objektnummer ? " · " + k.objektnummer : ""}`);
      // Bei einem einzigen Objekt haengen die Positionen an der Bestellung,
      // nicht am Kundenblock - sonst bliebe die Liste im Kanal leer.
      const roh = (k.positionen && k.positionen.length) ? k.positionen
                : (d.kunden.length === 1 ? (d.positionen || []) : []);
      zeilen.push(...pos(roh));
    });
  } else if (Array.isArray(d.positionen) && d.positionen.length) {
    zeilen.push(...pos(d.positionen));
  } else {
    zeilen.push("  (keine Positionen übermittelt)");
  }

  zeilen.push("", d.pdf
    ? "Der vollständige Lagerauftrag liegt als PDF bei."
    : "Hinweis: Das PDF konnte auf dem Gerät der bestellenden Person nicht erzeugt werden. Der Lagerauftrag lässt sich im Adminbereich der App ausdrucken.");
  return zeilen.join("\n");
}

// ------------------------------------------------------------------- Webstar
// Lieferadresse, wie sie Webstar sehen soll: zuoberst das Unternehmen,
// darunter Strasse und Ort, zuletzt die Objektnummer.
function lieferZeilen(d) {
  const o = (Array.isArray(d.kunden) && d.kunden[0]) || {};
  const adresse = String(d.lieferadresse || "").split(",").map((x) => x.trim()).filter(Boolean);
  return [o.name || "", ...adresse, o.objektnummer ? "Objekt-Nr. " + o.objektnummer : ""]
    .filter(Boolean);
}

function webstarText(d) {
  const objekt = (d.kunden && d.kunden[0]) || {};
  const z = [];
  z.push("Guten Tag");
  z.push("");
  z.push(`wir bestellen das nachstehende Material${objekt.name ? ` für unser Objekt ${objekt.name}` : ""}${objekt.objektnummer ? ` (Objekt-Nr. ${objekt.objektnummer})` : ""}.`);
  z.push("");
  z.push(`Bestellnummer:  ${d.nummer}`);
  if (datum(d.bestelldatum)) z.push(`Bestelldatum:   ${datum(d.bestelldatum)}`);
  const liefer = lieferZeilen(d);
  if (liefer.length) {
    z.push(`Lieferadresse:  ${liefer[0]}`);
    liefer.slice(1).forEach((l) => z.push(`                ${l}`));
  }
  z.push("");
  z.push("Positionen");
  flach(d.kunden, d.positionen).forEach((p) => {
    if (p.titel) { z.push("", p.titel); return; }
    z.push(`  ${String(p.menge ?? "").padStart(4)} ×  ${(p.code || "—").padEnd(11)}${p.name || ""}`);
  });
  z.push("");
  z.push("Bitte liefern Sie direkt an die oben genannte Adresse und vermerken Sie");
  z.push("unsere Bestellnummer auf Lieferschein und Rechnung.");
  z.push("");
  z.push("Den Bestellschein finden Sie im beiliegenden PDF.");
  z.push("");
  z.push(`Für Rückfragen erreichen Sie uns unter T ${FIRMA.telefon}.`);
  z.push("");
  z.push("Freundliche Grüsse");
  z.push("");
  z.push(FIRMA.name);
  z.push(FIRMA.stelle);
  z.push(`${FIRMA.strasse}, ${FIRMA.ort} · T ${FIRMA.telefon} · ${FIRMA.web}`);
  return z.join("\n");
}

/* ------------------------------------------------------------------ *
 * Mails an den Kunden
 *   art = "lieferung"   Material ist bestellt, Lieferung in 48 Stunden
 *   art = "besorgung"   Diese Artikel besorgt der Kunde laut Vereinbarung
 * ------------------------------------------------------------------ */
function kundeBetreff(d) {
  return d.art === "besorgung"
    ? "Bitte um Besorgung – Verbrauchsmaterial für Ihr Objekt"
    : "Materialbestellung für Ihr Objekt – Lieferung innerhalb von 48 Stunden";
}

function kundeText(d) {
  const o = (d.kunden && d.kunden[0]) || {};
  const wo = [o.name, d.lieferadresse].filter(Boolean).join(", ");
  const pos = (d.positionen || []).filter((p) => !p.titel);
  const z = ["Guten Tag", ""];
  if (d.art === "besorgung") {
    z.push(`unsere Mitarbeiterin hat heute für Ihr Objekt ${wo} gemeldet, dass folgendes`);
    z.push("Verbrauchsmaterial zur Neige geht:");
    z.push("");
    pos.forEach((p) => z.push(`  ${String(p.menge ?? "").padStart(3)} ×  ${p.name || ""}`));
    z.push("");
    z.push("Diese Artikel beschaffen Sie gemäss Vereinbarung selbst. Wir bestellen sie");
    z.push("deshalb nicht und bitten Sie, für Nachschub zu sorgen.");
    if (d.geliefert) {
      z.push("");
      z.push("Das übrige Material haben wir bestellt, es wird innerhalb der nächsten");
      z.push("48 Stunden direkt zum Objekt geliefert.");
    }
    z.push("");
    z.push(`Möchten Sie die Beschaffung künftig uns überlassen? Melden Sie sich unter`);
    z.push(`T ${FIRMA.telefon}, wir passen das für Ihr Objekt an.`);
  } else {
    z.push(`für Ihr Objekt ${wo} wurde heute Reinigungsmaterial bestellt. Die Lieferung`);
    z.push("erfolgt innerhalb der nächsten 48 Stunden direkt zum Objekt.");
    z.push("");
    pos.forEach((p) => z.push(`  ${String(p.menge ?? "").padStart(3)} ×  ${p.name || ""}`));
    z.push("");
    z.push("Sie müssen nichts veranlassen. Unsere Mitarbeiterin räumt das Material");
    z.push("beim nächsten Einsatz ein.");
    z.push("");
    z.push(`Bei Fragen zur Lieferung erreichen Sie uns unter T ${FIRMA.telefon}.`);
  }
  z.push("", "Freundliche Grüsse", "", FIRMA.name,
         `${FIRMA.strasse}, ${FIRMA.ort} · T ${FIRMA.telefon} · ${FIRMA.web}`);
  return z.join("\n");
}

function kundeHtml(d) {
  const o = (d.kunden && d.kunden[0]) || {};
  const wo = [o.name, d.lieferadresse].filter(Boolean).join(", ");
  const pos = (d.positionen || []).filter((p) => !p.titel);
  const besorgung = d.art === "besorgung";

  const titel = besorgung ? "Material geht zur Neige" : "Ihr Material ist unterwegs";
  const kennung = [o.name, o.objektnummer ? "Objekt " + o.objektnummer : ""]
    .filter(Boolean).join(" · ") || wo;

  const einleitung = besorgung
    ? `unsere Mitarbeiterin hat bei der heutigen Reinigung festgestellt, dass in Ihrem Objekt <b style="color:${INK}">${esc(wo)}</b> folgendes Verbrauchsmaterial zur Neige geht.`
    : `für Ihr Objekt <b style="color:${INK}">${esc(wo)}</b> wurde heute Reinigungsmaterial bestellt. Die Lieferung erfolgt innerhalb der nächsten 48 Stunden direkt zum Objekt.`;

  // "Handtuch Ultra (20 Stk.)" wird zu Name und Zusatzzeile getrennt,
  // damit die Liste ruhig bleibt.
  const teile = (name) => {
    const m = String(name || "").match(/^(.*?)\s*\(([^()]*)\)\s*$/);
    return m ? [m[1], m[2]] : [String(name || ""), ""];
  };

  const zeilen = pos.map((p) => {
    const [n, zusatz] = teile(p.name);
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="padding:16px 0 15px;border-top:1px solid ${LINIE};font:400 15px/1.45 Arial,Helvetica,sans-serif;color:${INK}">${esc(n)}${
        zusatz ? `<br><span style="font:400 11.5px/1.6 Arial,Helvetica,sans-serif;color:${GRAU};letter-spacing:.04em">${esc(zusatz)}</span>` : ""}</td>
      <td align="right" style="padding:16px 0 15px;border-top:1px solid ${LINIE};font:300 24px/1.2 Arial,Helvetica,sans-serif;color:${TUERKIS};white-space:nowrap">${esc(String(p.menge ?? ""))}</td>
    </tr></table>`;
  }).join("");

  const hinweis = besorgung
    ? "Diese Artikel beschaffen Sie gemäss Vereinbarung selbst. Wir bestellen sie deshalb nicht und bitten Sie, rechtzeitig für Nachschub zu sorgen."
    : "Sie müssen nichts veranlassen. Unsere Mitarbeiterin räumt das Material beim nächsten Einsatz ein.";

  const nachsatz = besorgung
    ? (d.geliefert
        ? `<p style="margin:16px 0 0;color:${GRAU}">Das übrige Material haben wir bestellt, es wird innerhalb der nächsten 48 Stunden direkt zum Objekt geliefert.</p>`
        : "")
      + `<p style="margin:16px 0 0;color:${GRAU}">Möchten Sie die Beschaffung künftig uns überlassen? Ein Anruf auf ${esc(FIRMA.telefon)} genügt, wir übernehmen das für Ihr Objekt.</p>`
    : `<p style="margin:16px 0 0;color:${GRAU}">Bei Fragen zur Lieferung erreichen Sie uns unter T ${esc(FIRMA.telefon)}.</p>`;

  return `<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#ffffff;padding:26px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:96%;background:#ffffff">

  ${d.logo ? `<tr><td style="padding:52px 44px 0">
    <img src="${d.logo}" alt="${esc(FIRMA.name)}" width="150" style="width:150px;max-width:52%;height:auto;display:block">
  </td></tr>` : ""}

  <tr><td style="padding:46px 44px 0">
    <div style="font:400 10px/1.4 Arial,Helvetica,sans-serif;letter-spacing:.26em;text-transform:uppercase;color:${TUERKIS}">${esc(kennung)}</div>
    <div style="font:300 30px/1.25 Arial,Helvetica,sans-serif;color:${PETROL};margin:18px 0 0">${titel}</div>
  </td></tr>

  <tr><td style="padding:30px 44px 0;font:400 14px/1.85 Arial,Helvetica,sans-serif;color:${INK}">
    <p style="margin:0">Guten Tag</p>
    <p style="margin:15px 0 0;color:${GRAU}">${einleitung}</p>
  </td></tr>

  <tr><td style="padding:34px 44px 0">
    ${zeilen}
    <div style="border-top:1px solid ${LINIE}"></div>
  </td></tr>

  <tr><td style="padding:30px 44px 0;font:400 13.5px/1.85 Arial,Helvetica,sans-serif;color:${INK}">
    <p style="margin:0">${hinweis}</p>
    ${nachsatz}
  </td></tr>

  <tr><td style="padding:40px 44px 56px">
    <div style="font:400 13.5px/1.8 Arial,Helvetica,sans-serif;color:${INK}">Freundliche Grüsse<br>${esc(FIRMA.name)}</div>
    <div style="height:1px;width:40px;background:${TUERKIS};margin:26px 0 16px;font-size:0;line-height:0">&nbsp;</div>
    <div style="font:400 10.5px/1.85 Arial,Helvetica,sans-serif;color:${GRAU};letter-spacing:.03em">
      ${esc(FIRMA.strasse)} · ${esc(FIRMA.ort)}<br>T ${esc(FIRMA.telefon)} · ${esc(FIRMA.web)}
    </div>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
}

function webstarHtml(d) {
  const objekt = (d.kunden && d.kunden[0]) || {};
  const eck = [
    ["Bestellnummer", d.nummer],
    ["Bestelldatum", datum(d.bestelldatum)],
    ["Objekt-Nr.", objekt.objektnummer],
    ["Abteilung", d.abteilung],
  ].filter(([, w]) => w);

  const zeilen = flach(d.kunden, d.positionen).map((p) => {
    if (p.titel) {
      return `<tr><td colspan="3" style="padding:14px 10px 6px;font:600 12px/1.4 Verdana,Geneva,sans-serif;color:${PETROL}">${esc(p.titel)}</td></tr>`;
    }
    return `<tr>
      <td style="padding:7px 10px;border-top:1px solid ${LINIE};font:11px/1.4 'Courier New',monospace;color:${GRAU};white-space:nowrap">${esc(p.code || "—")}</td>
      <td style="padding:7px 10px;border-top:1px solid ${LINIE};font:12px/1.5 Verdana,Geneva,sans-serif;color:${INK}">${esc(p.name || "")}</td>
      <td style="padding:7px 10px;border-top:1px solid ${LINIE};font:600 12px/1.4 Verdana,Geneva,sans-serif;color:${INK};text-align:right;white-space:nowrap">${esc(p.menge)}</td>
    </tr>`;
  }).join("");

  return `<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#f3f8f8">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid ${LINIE};border-radius:10px">
  <tr><td style="padding:26px 28px 0">
    <div style="font:600 11px/1.4 Verdana,Geneva,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:${TUERKIS}">${esc(FIRMA.name)}</div>
    <h1 style="margin:8px 0 0;font:700 21px/1.3 Verdana,Geneva,sans-serif;color:${PETROL}">Materialbestellung ${esc(d.nummer)}</h1>
    <div style="font:12px/1.5 Verdana,Geneva,sans-serif;color:${GRAU};margin-top:4px">${esc(FIRMA.ort.split(" ").slice(1).join(" ") || "Effretikon")}, ${esc(datumLang(d.bestelldatum))}</div>
  </td></tr>

  <tr><td style="padding:22px 28px 0;font:13px/1.65 Verdana,Geneva,sans-serif;color:${INK}">
    <p style="margin:0">Guten Tag</p>
    <p style="margin:12px 0 0">wir bestellen das nachstehende Material${objekt.name ? ` für unser Objekt <strong>${esc(objekt.name)}</strong>` : ""}. Bitte liefern Sie direkt an die unten genannte Adresse und vermerken Sie unsere Bestellnummer auf Lieferschein und Rechnung.</p>
  </td></tr>

  <tr><td style="padding:20px 28px 0">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${HELL};border-top:2px solid ${TUERKIS}">
      <tr>${eck.map(([l]) => `<td style="padding:10px 12px 2px;font:600 9px/1.3 Verdana,Geneva,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:${TUERKIS}">${esc(l)}</td>`).join("")}</tr>
      <tr>${eck.map(([, w]) => `<td style="padding:0 12px 11px;font:600 13px/1.3 Verdana,Geneva,sans-serif;color:${INK}">${esc(w)}</td>`).join("")}</tr>
    </table>
  </td></tr>

  <tr><td style="padding:24px 28px 0">
    <div style="font:600 13px/1.4 Verdana,Geneva,sans-serif;color:${PETROL};margin-bottom:8px">Bestellte Positionen</div>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
      <tr>
        <th align="left" style="padding:7px 10px;background:${TUERKIS};font:600 9px/1.3 Verdana,Geneva,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#ffffff">Artikelnummer</th>
        <th align="left" style="padding:7px 10px;background:${TUERKIS};font:600 9px/1.3 Verdana,Geneva,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#ffffff">Artikel</th>
        <th align="right" style="padding:7px 10px;background:${TUERKIS};font:600 9px/1.3 Verdana,Geneva,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#ffffff">Menge</th>
      </tr>
      ${zeilen || `<tr><td colspan="3" style="padding:10px;font:12px Verdana,Geneva,sans-serif;color:${GRAU}">Keine Positionen übermittelt</td></tr>`}
    </table>
  </td></tr>

  ${lieferZeilen(d).length ? `<tr><td style="padding:22px 28px 0">
    <div style="font:600 9px/1.3 Verdana,Geneva,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:${TUERKIS}">Lieferadresse</div>
    <div style="font:13px/1.6 Verdana,Geneva,sans-serif;color:${INK};margin-top:5px">${
      lieferZeilen(d).map((l, i) => i === 0
        ? `<strong>${esc(l)}</strong>` : esc(l)).join("<br>")}</div>
  </td></tr>` : ""}

  <tr><td style="padding:22px 28px 0;font:13px/1.65 Verdana,Geneva,sans-serif;color:${INK}">
    <p style="margin:0">${d.pdf
      ? "Den vollständigen Lagerauftrag finden Sie im beiliegenden PDF."
      : "Den vollständigen Lagerauftrag senden wir auf Wunsch gerne nach."}</p>
    <p style="margin:12px 0 0">Für Rückfragen erreichen Sie uns unter T ${esc(FIRMA.telefon)}.</p>
    <p style="margin:18px 0 0">Freundliche Grüsse</p>
    <p style="margin:10px 0 0"><strong>${esc(FIRMA.name)}</strong><br>${esc(FIRMA.stelle)}</p>
  </td></tr>

  <tr><td style="padding:22px 28px 26px">
    <div style="border-top:1px solid ${LINIE};padding-top:12px;font:11px/1.6 Verdana,Geneva,sans-serif;color:${GRAU}">
      ${esc(FIRMA.name)} · ${esc(FIRMA.strasse)} · ${esc(FIRMA.ort)}<br>
      T ${esc(FIRMA.telefon)} · ${esc(FIRMA.web)}
    </div>
  </td></tr>
</table>
</body></html>`;
}

/* ------------------------------------------------------------------ *
 * Mail an die Logistik: Ein von Hand erfasster Artikel wurde dreimal
 * bestellt und ist damit kein Einzelfall mehr. Die App hat ihn ins
 * Sortiment aufgenommen, im Aduna fehlt er noch.
 * ------------------------------------------------------------------ */
function logistikText(d) {
  const z = [];
  z.push("Guten Tag");
  z.push("");
  z.push(`der folgende Artikel wurde ${d.anzahl || 3} Mal von Hand mitbestellt und ist damit`);
  z.push("kein Einzelfall mehr. Die Materialbestellung hat ihn soeben ins Sortiment der");
  z.push("Unterhaltsreinigung aufgenommen. Im Aduna fehlt er noch.");
  z.push("");
  z.push("So wird er im Aduna erfasst");
  z.push("");
  z.push(`  Artikelnummer:        ${d.artikelnummer || ""}`);
  z.push(`  Warengruppe:          ${d.kategorie || ""}${d.kategorie_name ? " " + d.kategorie_name : ""}`);
  z.push(`  Bezeichnung:          ${d.artikelname || ""}`);
  z.push(`  Lieferant:            WEBSTAR (E. Weber & Cie AG)`);
  z.push(`  Externe ArtikelNr.:   ${d.webstar_nr || ""}`);
  z.push(`  Abteilung:            Unterhaltsreinigung`);
  z.push("");
  z.push(`Die Nummer setzt sich aus unserer Warengruppe ${d.kategorie || ""} und der`);
  z.push(`Artikelnummer ${d.webstar_nr || ""} von Webstar zusammen. Die Warengruppe hat die App`);
  z.push("aus der Bezeichnung erkannt - bitte kurz gegenprüfen.");
  if (d.bestellungen) {
    z.push("");
    z.push(`Bisher bestellt in:  ${d.bestellungen}`);
  }
  z.push("");
  z.push("Meldet euch, falls Nummer, Bezeichnung oder Warengruppe angepasst werden müssen,");
  z.push("dann korrigieren wir es in der App.");
  z.push("");
  z.push(`Für Rückfragen erreichen Sie uns unter T ${FIRMA.telefon}.`);
  z.push("");
  z.push("Freundliche Grüsse");
  z.push("");
  z.push(FIRMA.name);
  z.push(FIRMA.stelle);
  return z.join("\n");
}

function logistikHtml(d) {
  const felder = [
    ["Artikelnummer", d.artikelnummer],
    ["Warengruppe", [d.kategorie, d.kategorie_name].filter(Boolean).join(" ")],
    ["Bezeichnung", d.artikelname],
    ["Lieferant", "WEBSTAR (E. Weber & Cie AG)"],
    ["Externe ArtikelNr.", d.webstar_nr],
    ["Abteilung", "Unterhaltsreinigung"],
  ].filter(([, w]) => w);

  return `<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#f3f8f8">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid ${LINIE};border-radius:10px">

  <tr><td style="padding:28px 28px 0">
    <div style="font:600 11px/1.3 Verdana,Geneva,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:${TUERKIS}">${esc(FIRMA.name)}</div>
    <h1 style="margin:10px 0 0;font:700 21px/1.3 Verdana,Geneva,sans-serif;color:${PETROL}">Neuer Artikel fürs Aduna</h1>
    <div style="margin:6px 0 0;font:12px/1.5 Verdana,Geneva,sans-serif;color:${GRAU}">${esc(d.artikelnummer || "")} · ${esc(d.artikelname || "")}</div>
  </td></tr>

  <tr><td style="padding:22px 28px 0;font:13px/1.65 Verdana,Geneva,sans-serif;color:${INK}">
    <p style="margin:0">Guten Tag</p>
    <p style="margin:12px 0 0">dieser Artikel wurde <strong>${esc(d.anzahl || 3)} Mal</strong> von Hand
      mitbestellt und ist damit kein Einzelfall mehr. Die Materialbestellung hat ihn soeben
      ins Sortiment der Unterhaltsreinigung aufgenommen – im Aduna fehlt er noch.</p>
  </td></tr>

  <tr><td style="padding:20px 28px 0">
    <div style="font:600 13px/1.4 Verdana,Geneva,sans-serif;color:${PETROL};margin-bottom:8px">So wird er im Aduna erfasst</div>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${HELL};border-top:2px solid ${TUERKIS}">
      ${felder.map(([l, w], i) => `<tr>
        <td style="padding:${i === 0 ? "11px" : "4px"} 14px 4px;font:600 9px/1.3 Verdana,Geneva,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:${TUERKIS};white-space:nowrap;vertical-align:top;width:40%">${esc(l)}</td>
        <td style="padding:${i === 0 ? "11px" : "4px"} 14px 4px;font:600 13px/1.4 Verdana,Geneva,sans-serif;color:${INK}">${esc(w)}</td>
      </tr>`).join("")}
      <tr><td colspan="2" style="padding:6px 14px 12px"></td></tr>
    </table>
  </td></tr>

  <tr><td style="padding:16px 28px 0;font:13px/1.65 Verdana,Geneva,sans-serif;color:${INK}">
    <p style="margin:0">Die Nummer setzt sich aus unserer Warengruppe <strong>${esc(d.kategorie || "")}</strong>
      und der Artikelnummer <strong>${esc(d.webstar_nr || "")}</strong> von Webstar zusammen.
      Die Warengruppe hat die App aus der Bezeichnung erkannt – bitte kurz gegenprüfen.</p>
  </td></tr>

  ${d.bestellungen ? `<tr><td style="padding:18px 28px 0">
    <div style="font:600 9px/1.3 Verdana,Geneva,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:${TUERKIS}">Bisher bestellt in</div>
    <div style="font:13px/1.6 Verdana,Geneva,sans-serif;color:${INK};margin-top:5px">${esc(d.bestellungen)}</div>
  </td></tr>` : ""}

  <tr><td style="padding:18px 28px 0;font:13px/1.65 Verdana,Geneva,sans-serif;color:${INK}">
    <p style="margin:0">Meldet euch, falls Nummer, Bezeichnung oder Warengruppe angepasst
      werden müssen, dann korrigieren wir es in der App.</p>
    <p style="margin:12px 0 0">Für Rückfragen erreichen Sie uns unter T ${esc(FIRMA.telefon)}.</p>
    <p style="margin:18px 0 0">Freundliche Grüsse</p>
    <p style="margin:10px 0 0"><strong>${esc(FIRMA.name)}</strong><br>${esc(FIRMA.stelle)}</p>
  </td></tr>

  <tr><td style="padding:22px 28px 26px">
    <div style="border-top:1px solid ${LINIE};padding-top:12px;font:11px/1.6 Verdana,Geneva,sans-serif;color:${GRAU}">
      ${esc(FIRMA.name)} · ${esc(FIRMA.strasse)} · ${esc(FIRMA.ort)}<br>
      T ${esc(FIRMA.telefon)} · ${esc(FIRMA.web)}
    </div>
  </td></tr>
</table>
</body></html>`;
}

import { erstelleWebstarPdf, heuteLang } from "../lib/webstar-pdf.js";

// Sicherheitsnetz: Einzelne Personen lassen im Hauptlager vorbereiten, ihre
// Bestellungen duerfen Webstar nie erreichen. Die App haelt das schon zurueck,
// doch ein veraltet zwischengespeicherter Browser koennte die alte Regel
// kennen. Darum wird hier noch einmal nachgefragt, bevor etwas rausgeht.
const DB_URL = process.env.SUPABASE_URL || "https://yjnkaeplhxcsubwqpqkz.supabase.co";
const DB_KEY = process.env.SUPABASE_KEY || "sb_publishable_xm6JyL6wcaQ2A0ZacM4JMg_U_dNCOME";

async function laesstVorbereiten(personalnummer) {
  const pnr = String(personalnummer || "").trim();
  if (!pnr) return false;
  try {
    const r = await fetch(
      `${DB_URL}/rest/v1/mitarbeiter_login?personalnummer=eq.${encodeURIComponent(pnr)}`
        + "&select=ueber_hauptlager",
      { headers: { apikey: DB_KEY, Authorization: `Bearer ${DB_KEY}` } });
    if (!r.ok) return false;
    const z = await r.json();
    return !!(Array.isArray(z) && z[0] && z[0].ueber_hauptlager);
  } catch (e) {
    console.warn("Vorbereitungspruefung nicht moeglich:", e && e.message);
    return false;
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ fehler: "Nur POST" });
  }

  const KEY  = process.env.RESEND_API_KEY;
  const FROM = process.env.MAIL_FROM || "materialbestellung@clean-service.ch";
  const ANTWORT = process.env.MAIL_ANTWORT || FROM;
  const EMPFAENGER = {
    lager:   process.env.MAIL_TO      || "cee2eda3.clean-service.ch@emea.teams.ms",
    webstar: process.env.MAIL_WEBSTAR || "info@webstar.ch",
  };
  // Die Bestellung an Webstar geht in Kopie an die Logistik,
  // damit sie jede ausgeloeste Bestellung im Posteingang hat.
  const KOPIE_WEBSTAR = process.env.MAIL_WEBSTAR_CC || "logistik@clean-service.ch";
  // Teams-Kanal je Abteilung: jede Bestellung soll zusaetzlich im Kanal
  // der zustaendigen Abteilung erscheinen.
  const KANAL = {
    UH:  process.env.MAIL_KANAL_UH  || "73dafd23.clean-service.ch@emea.teams.ms",
    PFS: process.env.MAIL_KANAL_PFS || "4294af1a.clean-service.ch@emea.teams.ms",
  };
  // Ist die Ware im Hauptlager bereit, meldet die App das dem Buero.
  const DISPO = process.env.MAIL_DISPO || "unterhalt@clean-service.ch";
  // Neuer Artikel im Sortiment: Die Logistik erfasst ihn im Aduna.
  const LOGISTIK = process.env.MAIL_LOGISTIK || "logistik@clean-service.ch";
  // Antworten des Kunden sollen bei der Unterhaltsreinigung landen.
  const KUNDE_ANTWORT = process.env.MAIL_KUNDE_ANTWORT || "unterhalt@clean-service.ch";
  const KUNDE_ANTWORT_AKTIV = true;
  // Jede Mail an einen Kunden geht in Kopie an die Logistik,
  // damit sie sieht, was beim Kunden angekommen ist.
  const KOPIE_KUNDE = process.env.MAIL_KUNDE_CC || "logistik@clean-service.ch";

  if (!KEY) {
    return res.status(500).json({ fehler: "RESEND_API_KEY fehlt" });
  }

  try {
    const d = req.body || {};
    if (!d.nummer) {
      return res.status(400).json({ fehler: "nummer fehlt" });
    }

    const anWebstar = d.ziel === "webstar";
    if (anWebstar && await laesstVorbereiten(d.personalnummer)) {
      console.warn(`Bestellung ${d.nummer}: Versand an Webstar gestoppt, `
        + `Personalnummer ${d.personalnummer} bestellt zur Vorbereitung im Hauptlager.`);
      return res.status(409).json({
        fehler: "Diese Bestellung wird im Hauptlager vorbereitet und geht nicht an Webstar",
        vorbereitung: true,
      });
    }
    const anKunde   = d.ziel === "kunde";
    const anKanal   = d.ziel === "kanal";
    const anDispo   = d.ziel === "disposition";
    const anLogistik = d.ziel === "logistik";
    const kanal     = KANAL[String(d.abt || "").toUpperCase()] || null;

    let TO;
    // Bei manchen Kunden geht die Meldung an mehrere Personen. Mehrere
    // Adressen stehen in einem Feld, getrennt durch Komma oder Semikolon.
    let TO_LISTE = null;
    if (anKunde) {
      TO_LISTE = String(d.empfaenger || "")
        .split(/[;,]/).map(a => a.trim()).filter(Boolean);
      const gueltig = (a) => /^[^@\s]+@[^@\s.]+\.[^@\s]+$/.test(a);
      if (!TO_LISTE.length || !TO_LISTE.every(gueltig)) {
        return res.status(400).json({ fehler: "Kundenadresse fehlt oder ist ungültig" });
      }
      TO = TO_LISTE[0];
    } else if (anKanal) {
      if (!kanal) return res.status(400).json({ fehler: "Kein Kanal für diese Abteilung" });
      TO = kanal;
    } else if (anDispo) {
      TO = DISPO;
    } else if (anLogistik) {
      TO = LOGISTIK;
    } else {
      TO = EMPFAENGER[anWebstar ? "webstar" : "lager"];
    }

    const nachricht = { from: FROM, to: TO_LISTE || [TO],
      reply_to: KUNDE_ANTWORT_AKTIV && anKunde ? KUNDE_ANTWORT : ANTWORT };
    if (anWebstar && KOPIE_WEBSTAR) nachricht.cc = [KOPIE_WEBSTAR];
    if (anKunde && KOPIE_KUNDE && !(TO_LISTE || [TO]).includes(KOPIE_KUNDE))
      nachricht.cc = [KOPIE_KUNDE];
    // Die Mail ans Lager geht zusaetzlich in den Kanal der Abteilung.
    if (!anWebstar && !anKunde && !anKanal && !anDispo && !anLogistik && kanal && kanal !== TO) nachricht.cc = [kanal];

    if (anKanal) {
      const teile = ["Materialbestellung", d.abteilung || "", d.mitarbeiter || "", d.personalnummer || ""];
      if (d.fahrzeug) teile.push("Fahrzeug " + d.fahrzeug);
      nachricht.subject = teile.filter(Boolean).join(" · ");
      const vermerk = webstarVermerk(d);
      nachricht.text = vermerk ? vermerk + "\n\n" + lagerText(d) : lagerText(d);
    } else if (anKunde) {
      nachricht.subject = kundeBetreff(d);
      nachricht.text = kundeText(d);
      nachricht.html = kundeHtml(d);
    } else if (anLogistik) {
      nachricht.subject = `Neuer Artikel fürs Aduna · ${d.artikelnummer || ""} ${d.artikelname || ""}`.trim();
      nachricht.text = logistikText(d);
      nachricht.html = logistikHtml(d);
    } else if (anDispo) {
      const k = (Array.isArray(d.kunden) && d.kunden[0]) || {};
      nachricht.subject = ["Material vorbereitet", d.nummer,
        k.name || d.lieferadresse || "", k.objektnummer ? "Objekt-Nr. " + k.objektnummer : ""]
        .filter(Boolean).join(" · ");
      nachricht.text = dispoText(d);
    } else if (anWebstar) {
      nachricht.subject = `Materialbestellung ${d.nummer} · ${FIRMA.name}`;
      nachricht.text = webstarText(d);
      nachricht.html = webstarHtml(d);
    } else {
      // Betreff: Materialbestellung · SPEZ · Max Muster · 46481 · Fahrzeug 46
      const teile = ["Materialbestellung", d.abteilung || "", d.mitarbeiter || "", d.personalnummer || ""];
      if (d.fahrzeug) teile.push("Fahrzeug " + d.fahrzeug);
      nachricht.subject = teile.filter(Boolean).join(" · ");
      nachricht.text = lagerText(d);
    }

    if (anKunde || anLogistik) {
      // Kunde und Logistik bekommen kein PDF, alles steht im Mail.
    } else if (anKanal) {
      if (d.pdf) nachricht.attachments = [{ filename: `Bestellung_${d.nummer}.pdf`, content: d.pdf }];
    } else if (anWebstar) {
      // Der Bestellschein wird hier erzeugt, im selben Aufbau wie der
      // Bestellschein der Hauswartung, damit Webstar von uns immer
      // dasselbe Dokument erhaelt.
      try {
        const objekt = (d.kunden && d.kunden[0]) || {};
        const adresse = String(d.lieferadresse || objekt.adresse || "");
        const teil = adresse.split(",");
        const pdf = await erstelleWebstarPdf({
          nr: d.nummer,
          lieferant: { name: "WEBSTAR (E. Weber & Cie AG)", email: TO },
          heute: heuteLang(),
          lieferdatum: /^\d{4}-\d{2}-\d{2}$/.test(String(d.bedarfsdatum || "")) ? d.bedarfsdatum : null,
          positionen: flach(d.kunden, d.positionen)
            .filter((p) => !p.titel)
            .map((p) => ({ nr: p.code || "", name: p.name || "", menge: p.menge })),
          objekt: {
            kunde: objekt.name || "",
            strasse: (teil[0] || "").trim(),
            ort: teil.slice(1).join(",").trim(),
            nr: objekt.objektnummer || "",
          },
          besteller: d.mitarbeiter || "",
        });
        nachricht.attachments = [
          { filename: `Bestellung_${d.nummer}.pdf`, content: pdf.toString("base64") },
        ];
      } catch (e) {
        console.warn("Bestellschein nicht erzeugbar:", e && e.message);
        if (d.pdf) nachricht.attachments = [{ filename: `Lagerauftrag_${d.nummer}.pdf`, content: d.pdf }];
      }
    } else if (d.pdf) {
      nachricht.attachments = [{ filename: `Lagerauftrag_${d.nummer}.pdf`, content: d.pdf }];
    }

    const antwort = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(nachricht),
    });

    if (!antwort.ok) {
      const detail = await antwort.text();
      console.error("Resend-Fehler", antwort.status, detail);
      return res.status(502).json({ fehler: `Resend ${antwort.status}`, detail: detail.slice(0, 400) });
    }

    const daten = await antwort.json();
    console.log("Bestellmail versendet", d.nummer, daten.id,
                anLogistik ? "an die Logistik " + TO
                : anDispo ? "zur Disposition an " + TO
                : anKanal ? "in den Kanal " + TO
                        : anKunde ? "an den Kunden (" + (d.art || "lieferung") + ")"
                        : anWebstar ? "an Webstar" : "ans Lager",
                nachricht.attachments ? "mit PDF" : "ohne PDF");
    return res.status(200).json({ ok: true, id: daten.id });

  } catch (e) {
    console.error(e);
    return res.status(500).json({ fehler: String(e?.message || e) });
  }
}
