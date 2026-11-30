// Render each section independently so the report and photos have separate A4 pages.
export default async function renderInspectionPdf(pages) {
 const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
  import("html2canvas"),
  import("jspdf"),
 ]);
 const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
 const margin = 12;
 const maxWidth = pdf.internal.pageSize.getWidth() - 2 * margin;
 const maxHeight = pdf.internal.pageSize.getHeight() - 2 * margin;
 const scale = /iPhone|iPad|iPod/i.test(navigator.userAgent) ? 1 : 1.5;

 for (const [index, page] of pages.entries()) {
  const canvas = await html2canvas(page, {
   scale, backgroundColor: "#ffffff", scrollY: 0, logging: false, useCORS: true, windowWidth: 794,
  });
  if (!canvas.width || !canvas.height) throw new Error("Nepodařilo se vykreslit dokument.");

  const fit = Math.min(maxWidth / canvas.width, maxHeight / canvas.height);
  if (index > 0) pdf.addPage();
  pdf.addImage(canvas.toDataURL("image/jpeg", 0.88), "JPEG", margin, margin,
   canvas.width * fit, canvas.height * fit, undefined, "FAST");
  canvas.width = 0;
  canvas.height = 0;
 }

 return pdf.output("blob");
}
