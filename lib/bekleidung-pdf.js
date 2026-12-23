// Beleg einer Bekleidungsausgabe oder -rueckgabe als PDF auf dem
// Clean-Service-Briefpapier (A4). Masse wie beim Bestellschein an Webstar:
// Text links 25 mm, Breite 140 mm, oben 50 mm.
//
// Der Beleg geht an die Personalabteilung (Mailanhang) und ist fuer die
// Mitarbeiterin oder den Mitarbeiter ueber einen eigenen Link abrufbar.
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { FONT_REGULAR, FONT_BOLD, BRIEFPAPIER_PNG } from './ressourcen.js';

const MM = 72 / 25.4;
const A4 = [210 * MM, 297 * MM];
const LINKS = 25 * MM, BREITE = 140 * MM, OBEN = 50 * MM, UNTEN = 265 * MM;
const SCHWARZ = rgb(0.06, 0.12, 0.12), GRAU = rgb(0.37, 0.45, 0.45), LINIE = rgb(0.85, 0.89, 0.89);
const TUERKIS = rgb(0.169, 0.714, 0.718), HELL = rgb(0.918, 0.965, 0.965);
const GROESSE = 9.5, ZEILE = GROESSE * 1.42;
const b64 = s => Uint8Array.from(Buffer.from(s, 'base64'));

export const BEK_ART = {
  neu: 'Neue Bekleidung',
  verlust: 'Verlust der Bekleidung',
  austausch: 'Austausch der Bekleidung',
  rueckgabe: 'Rückgabe (ohne Austausch)',
  kuendigung: 'Rückgabe (Kündigung)',
  ohne: 'Ohne Clean Service Bekleidung gearbeitet',
};
const ABT = { UH: 'Unterhaltsreinigung', PFS: 'Putzfrauenservice', SPEZ: 'Spezialreinigung', HW: 'Hauswartung' };

const chf = n => 'CHF ' + (Number(n) || 0).toFixed(2);
const zahl = n => String(Math.round((Number(n) || 0) * 100) / 100);

function datumZeit(z) {
  try {
    return new Date(z).toLocaleString('de-CH', { timeZone: 'Europe/Zurich',
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch { return String(z || ''); }
}

// Was mit dem Depot geschieht, in einem Satz.
export function depotSatz(d) {
  if (d.art === 'neu') return `Depot ${chf(d.depot)}: Abzug mit dem nächsten Lohn, Rückvergütung beim Austritt.`;
  if (d.art === 'verlust') return `Das bisherige Depot verfällt. Neues Depot ${chf(d.depot)}: Abzug mit dem nächsten Lohn.`;
  if (d.art === 'austausch') return 'Kostenloser Austausch, kein Depot.';
  if (d.art === 'rueckgabe') return `Depot-Rückvergütung ${chf(d.depot)} mit dem nächsten Lohn.`;
  if (d.art === 'kuendigung') return `Austritt: Depot-Rückvergütung ${chf(d.depot)} mit der Schlussabrechnung.`;
  return 'Kein Depot betroffen.';
}

// d: { nummer, zeit, personalnummer, name, abteilungen[], art, positionen[{code,name,menge,depot}],
//      depot, herausgeber, lager, signatur_ma, signatur_herausgeber }
export async function erstelleBekleidungPdf(d) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const f = await pdf.embedFont(b64(FONT_REGULAR), { subset: true });
  const fb = await pdf.embedFont(b64(FONT_BOLD), { subset: true });
  const hintergrund = await pdf.embedPng(b64(BRIEFPAPIER_PNG));
  const titel = `Bekleidung ${d.nummer}`;
  pdf.setTitle(titel);
  pdf.setAuthor('Clean Service Scaramuzzo AG');
  pdf.setSubject(BEK_ART[d.art] || 'Bekleidung');

  let seite = pdf.addPage(A4);
  seite.drawImage(hintergrund, { x: 0, y: 0, width: A4[0], height: A4[1] });
  let y = OBEN;

  const text = (t, x, yy, { font = f, size = GROESSE, color = SCHWARZ } = {}) =>
    seite.drawText(String(t), { x, y: A4[1] - yy - size * 0.8, size, font, color });
  const rechts = (t, xEnde, yy, o = {}) => {
    const font = o.font || f, size = o.size || GROESSE;
    text(t, xEnde - font.widthOfTextAtSize(String(t), size), yy, o);
  };
  const linie = (x1, x2, yy, { dicke = 0.5, color = LINIE } = {}) =>
    seite.drawLine({ start: { x: x1, y: A4[1] - yy }, end: { x: x2, y: A4[1] - yy }, thickness: dicke, color });
  const umbrechen = (t, font, size, breite) => {
    const zeilen = [];
    for (const abs of String(t || '').split(/\r?\n/)) {
      let z = '';
      for (const w of abs.split(/\s+/).filter(Boolean)) {
        const p = z ? z + ' ' + w : w;
        if (font.widthOfTextAtSize(p, size) <= breite) z = p; else { if (z) zeilen.push(z); z = w; }
      }
      zeilen.push(z);
    }
    return zeilen;
  };
  const neueSeite = () => {
    seite = pdf.addPage(A4);
    seite.drawImage(hintergrund, { x: 0, y: 0, width: A4[0], height: A4[1] });
    y = OBEN;
    text(`${titel} · Fortsetzung`, LINKS, y, { font: fb, size: 10 });
    y += 10 * MM;
  };
  const X_ENDE = LINKS + BREITE;

  /* ---- Kopf ---- */
  text('BEKLEIDUNG · HAUPTLAGER', LINKS, y, { size: 7.5, color: GRAU });
  y += 5 * MM;
  text(BEK_ART[d.art] || 'Bekleidung', LINKS, y, { font: fb, size: 15 });
  y += 9 * MM;
  text(`Beleg ${d.nummer} · ${datumZeit(d.zeit)}`, LINKS, y, { color: GRAU });
  y += 9 * MM;

  /* ---- Angaben ---- */
  const angaben = [
    ['MITARBEITER/IN', d.name],
    ['PERSONALNUMMER', d.personalnummer],
    ['ABTEILUNG', (d.abteilungen || []).map(a => ABT[a] || a).join(', ') || '—'],
    ['HERAUSGEGEBEN VON', d.herausgeber || 'Hauptlager'],
  ];
  const spalte = BREITE / 2;
  angaben.forEach(([a, b], i) => {
    const x = LINKS + (i % 2) * spalte, yy = y + Math.floor(i / 2) * 13 * MM;
    text(a, x, yy, { size: 7.5, color: GRAU });
    umbrechen(b, fb, 10.5, spalte - 6 * MM).slice(0, 2)
      .forEach((z, k) => text(z, x, yy + 4.2 * MM + k * 12.5, { font: fb, size: 10.5 }));
  });
  y += 2 * 13 * MM + 3 * MM;

  /* ---- Positionen ---- */
  const positionen = Array.isArray(d.positionen) ? d.positionen : [];
  if (positionen.length) {
    const X_NR = LINKS, X_TEXT = LINKS + 26 * MM, X_MENGE = LINKS + 108 * MM;
    text('ARTIKEL-NR.', X_NR, y, { size: 7.5, color: GRAU });
    text('BEKLEIDUNG', X_TEXT, y, { size: 7.5, color: GRAU });
    rechts('MENGE', X_MENGE, y, { size: 7.5, color: GRAU });
    rechts('DEPOT', X_ENDE, y, { size: 7.5, color: GRAU });
    y += 12; linie(LINKS, X_ENDE, y, { dicke: 0.8, color: TUERKIS }); y += 4.5 * MM;
    for (const p of positionen) {
      const zeilen = umbrechen(p.name, f, GROESSE, 66 * MM);
      const hoehe = zeilen.length * ZEILE + 3.2 * MM;
      if (y + hoehe > UNTEN - 70 * MM) neueSeite();
      text(p.code || '', X_NR, y, { color: GRAU });
      zeilen.forEach((z, k) => text(z, X_TEXT, y + k * ZEILE));
      rechts(zahl(p.menge), X_MENGE, y, { font: fb });
      const dep = (Number(p.depot) || 0) * (Number(p.menge) || 0);
      rechts(dep && d.art !== 'austausch' ? chf(dep) : '—', X_ENDE, y);
      y += hoehe; linie(LINKS, X_ENDE, y - 1.4 * MM);
    }
    y += 3 * MM;
  }

  /* ---- Depot ---- */
  if (y + 22 * MM > UNTEN) neueSeite();
  const h = 16 * MM;
  seite.drawRectangle({ x: LINKS, y: A4[1] - y - h, width: BREITE, height: h, color: HELL });
  seite.drawRectangle({ x: LINKS, y: A4[1] - y - h, width: 1.4 * MM, height: h, color: TUERKIS });
  const rueck = d.art === 'rueckgabe' || d.art === 'kuendigung';
  text(rueck ? 'DEPOT-RÜCKVERGÜTUNG' : 'TOTAL DEPOT', LINKS + 5 * MM, y + 4 * MM, { size: 7.5, color: GRAU });
  text(chf(d.depot), LINKS + 5 * MM, y + 7.8 * MM, { font: fb, size: 13 });
  umbrechen(depotSatz(d), f, 8.5, 82 * MM).slice(0, 3)
    .forEach((z, k) => text(z, LINKS + 52 * MM, y + 4.6 * MM + k * 11.5, { size: 8.5, color: GRAU }));
  y += h + 7 * MM;

  /* ---- Bestaetigung ---- */
  if (y + 60 * MM > UNTEN) neueSeite();
  text('BESTÄTIGUNG', LINKS, y, { size: 7.5, color: GRAU }); y += 4.5 * MM;
  const regel = d.art === 'ohne'
    ? 'Es wurde festgehalten, dass ohne Clean Service Bekleidung gearbeitet wurde. Bei jedem Einsatz ist die Arbeitskleidung zu tragen.'
    : 'Das Depot wird auf dem nächsten Lohn abgezogen und bei Austritt zurückvergütet. Beschädigte Bekleidung wird '
      + 'kostenlos ausgetauscht. Bei Verlust geht das Depot verloren.';
  umbrechen(regel, f, 9, BREITE).forEach(z => { text(z, LINKS, y, { size: 9 }); y += 9 * 1.42; });
  y += 1.5 * MM;
  umbrechen('Ich bestätige hiermit, dass mir die Voraussetzungen erklärt wurden und ich damit einverstanden bin.',
            fb, 9, BREITE).forEach(z => { text(z, LINKS, y, { font: fb, size: 9 }); y += 9 * 1.42; });
  y += 6 * MM;

  /* ---- Unterschriften ---- */
  const feld = async (x, dataUrl, wer, rolle) => {
    const b = 62 * MM, hh = 24 * MM;
    const m = /^data:image\/png;base64,(.+)$/.exec(String(dataUrl || ''));
    if (m) {
      try {
        const bild = await pdf.embedPng(b64(m[1]));
        const s = Math.min(b / bild.width, hh / bild.height);
        seite.drawImage(bild, { x, y: A4[1] - y - hh, width: bild.width * s, height: bild.height * s });
      } catch { /* ohne Bild bleibt die Linie zum Unterschreiben */ }
    }
    linie(x, x + b, y + hh + 1 * MM, { dicke: 0.6, color: SCHWARZ });
    text(wer, x, y + hh + 2.6 * MM, { font: fb, size: 9 });
    text(rolle, x, y + hh + 2.6 * MM + 12, { size: 8, color: GRAU });
  };
  await feld(LINKS, d.signatur_ma, d.name, 'Mitarbeiter/in');
  await feld(LINKS + BREITE - 62 * MM, d.signatur_herausgeber, d.herausgeber || 'Hauptlager', 'Herausgeber');

  return Buffer.from(await pdf.save());
}
