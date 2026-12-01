import JsBarcode from "jsbarcode";
import { jsPDF } from "jspdf";
import { paperBallotCodes } from "./paperBallotCode.js";

const columns = 2;
const slotsPerSheet = 24;
const ticketWidth = 95;
const ticketHeight = 22;
const sheetLeft = 10;
const sheetTop = 24;

const ascii = value => String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "");

function ticketBarcode(text) {
  const target = {};
  JsBarcode(target, text, { format: "CODE128" });
  return { text, modules: target.encodings.map(encoding => encoding.data).join("") };
}

function drawPerforationGuides(pdf) {
  const rows = slotsPerSheet / columns;
  const right = sheetLeft + columns * ticketWidth;
  const bottom = sheetTop + rows * ticketHeight;
  pdf.setDrawColor(155);
  pdf.setLineWidth(0.16);
  pdf.setLineDashPattern([1.5, 1.1], 0);
  for (let column = 0; column <= columns; column++) {
    const x = sheetLeft + column * ticketWidth;
    pdf.line(x, sheetTop - 2, x, bottom + 2);
  }
  for (let row = 0; row <= rows; row++) {
    const y = sheetTop + row * ticketHeight;
    pdf.line(sheetLeft - 2, y, right + 2, y);
  }
  pdf.setLineDashPattern([], 0);
}

function drawTicket(pdf, slot, label, barcode) {
  const x = sheetLeft + (slot % columns) * ticketWidth;
  const y = sheetTop + Math.floor(slot / columns) * ticketHeight;
  pdf.setFontSize(8);
  pdf.text(pdf.splitTextToSize(label, ticketWidth - 8)[0], x + ticketWidth / 2, y + 4, { align: "center" });

  // The centered bars leave unprinted quiet zones on both sides of the symbol.
  const moduleWidth = Math.min(0.65, (ticketWidth - 14) / barcode.modules.length);
  const start = x + (ticketWidth - barcode.modules.length * moduleWidth) / 2;
  pdf.setFillColor(0);
  for (const run of barcode.modules.matchAll(/1+/g)) {
    pdf.rect(start + run.index * moduleWidth, y + 5.5, run[0].length * moduleWidth, 11, "F");
  }
  pdf.setFontSize(8);
  pdf.text(barcode.text, x + ticketWidth / 2, y + 19.5, { align: "center" });
}

export function createPaperBallotSheets(meeting, voters) {
  const codes = paperBallotCodes(voters);
  const groups = new Map();
  for (const voter of voters) {
    const unit = String(voter.unit ?? "").trim();
    const key = unit ? `unit:${unit}` : `voter:${voter.id}`;
    if (!groups.has(key)) groups.set(key, { unit, records: [] });
    groups.get(key).records.push(voter);
  }

  const pdf = new jsPDF({ format: "a4", compress: true });
  let page = 0;
  for (const { unit, records } of [...groups.values()].sort((a, b) => a.unit.localeCompare(b.unit, "cs", { numeric: true }))) {
    for (let offset = 0; offset < records.length; offset += slotsPerSheet) {
      const batch = records.slice(offset, offset + slotsPerSheet);
      if (page++) pdf.addPage();
      const title = unit ? `Jednotka ${unit}` : records[0].owner_name;
      pdf.setFontSize(13);
      pdf.text(pdf.splitTextToSize(ascii(`Hlasovaci listky | ${title}`), 190)[0], 10, 12);
      pdf.setFontSize(9);
      pdf.text(pdf.splitTextToSize(ascii(`${meeting.building_label || meeting.title} | ${meeting.meeting_date}`), 190)[0], 10, 18);

      drawPerforationGuides(pdf);
      let slot = 0;
      for (const [index, record] of batch.entries()) {
        const copies = Math.floor(slotsPerSheet / batch.length) + Number(index < slotsPerSheet % batch.length);
        const barcode = ticketBarcode(codes.print(record.id));
        const label = ascii(records.length > 1 ? `${title} | ${record.owner_name}` : title);
        for (let copy = 0; copy < copies; copy++) drawTicket(pdf, slot++, label, barcode);
      }
    }
  }
  return pdf;
}
