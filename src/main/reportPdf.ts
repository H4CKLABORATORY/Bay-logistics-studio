// Report PDF export (Phase 8, main process only): a simple clean table
// layout with pdf-lib — title, subtitle, header row, zebra rows, footer
// with page numbers. Reuses the BOL PDF's Letter default and Helvetica
// fonts; no company branding is drawn here beyond the brand name line.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { resolvePdfMarginsMm } from '../shared/pdf';

const BLACK = rgb(0.1, 0.1, 0.1);
const MUTED = rgb(0.36, 0.39, 0.44);
const GRID = rgb(0.85, 0.87, 0.89);
const HEADER_BG = rgb(0.94, 0.95, 0.96);
const ROW_ALT = rgb(0.97, 0.98, 0.99);

/** Standard Helvetica is WinAnsi-encoded: arrows, middots and other
 *  non-Latin-1 glyphs throw at draw time. Normalise them up front. */
export function safePdfText(text: string): string {
  return String(text ?? '')
    .replace(/→/g, '->')
    .replace(/·/g, '-')
    .replace(/…/g, '...')
    .replace(/—/g, '-')
    .replace(/–/g, '-')
    .replace(/[^\x00-\xFF]/g, '?');
}

export interface ReportPdfSection {
  heading: string;
  headers: string[];
  rows: string[][];
  /** Optional bold total row drawn directly under this section's
   *  rows (pieza bay-report-bols-pdf-customer-total). The BOLs PDF's
   *  By customer section sums to the same totals as its by-period
   *  table, and its CSV twin already closed the block with a TOTAL
   *  row — but the section generator had no totalRow slot, so the
   *  printed section carried no check figure. Absent or empty = the
   *  previous layout, byte for byte in structure; the row is
   *  furniture, not data, so the footer's row count does not
   *  include it. */
  totalRow?: string[];
}

export interface ReportPdfOptions {
  paperSize?: 'Letter' | 'A4';
  orientation?: 'portrait' | 'landscape';
  marginsMm?: { top: number; right: number; bottom: number; left: number };
  /** Extra tables drawn after the main one, each under its own heading
   *  (pieza bay-report-pdf-customer-section). The BOLs PDF route passes
   *  the By customer breakdown the Reports page and the BOLs CSV already
   *  carried; generateReportPdf used to draw exactly one table, so the
   *  PDF silently dropped that section. Absent or empty = the previous
   *  single-table layout, byte for byte in structure. */
  sections?: ReportPdfSection[];
  /** Optional bold total row drawn directly under the main table's
   *  rows (pieza bay-report-inventory-pdf-total). The inventory CSV
   *  export appends a TOTAL row (total units + distinct locations
   *  used) after its per-SKU rows, and the Reports page shows both
   *  numbers as stats — but the inventory PDF drew only the per-SKU
   *  rows and its subtitle never named locations, so the printed
   *  report carried neither total. Absent = the previous layout,
   *  byte for byte in structure; the row is furniture, not data, so
   *  the footer's row count does not include it. */
  totalRow?: string[];
}

const MM = 72 / 25.4;

/** Margin insets (points) for the report PDF (pieza
 *  bay-report-pdf-margins-consumer). The print margins were editable
 *  in Settings, gated by validatePrintSettings and already honoured
 *  by the BOL PDF (resolvePdfMarginsMm) and the Electron printout —
 *  but generateReportPdf used a fixed 40 pt margin on every side and
 *  the reports:export-pdf route never passed the settings, so a
 *  margins choice changed the BOL but never the report (probe
 *  measured against the real generator: a call carrying 25 mm on
 *  every side came out byte-for-byte identical, title at 40,736).
 *  The gate resolver of the BOL piece decides which sides survive
 *  (a finite number 0..50 mm; anything else resolves to 0 for that
 *  side); surviving sides inset the report content beyond its
 *  built-in 40 pt padding — top shifts the header block down, bottom
 *  raises the page-break floor, left/right narrow the table. Zero
 *  or absent margins resolve to zero insets, which is exactly the
 *  previous layout. The footer stays page furniture at y=28. */
export function resolveReportMargins(
  marginsMm: unknown,
): { top: number; right: number; bottom: number; left: number } {
  const mm = resolvePdfMarginsMm(marginsMm);
  return { top: mm.top * MM, right: mm.right * MM, bottom: mm.bottom * MM, left: mm.left * MM };
}

const REPORT_PAPER = {
  Letter: { w: 612, h: 792 },
  A4: { w: 595.28, h: 841.89 },
} as const;

/** Page resolver for the report PDF (pieza bay-report-pdf-paper-consumer).
 *  The print paperSize / orientation settings were editable in Settings,
 *  gated by validatePrintSettings and already honoured by the BOL PDF
 *  and the Electron printout — but generateReportPdf hardcoded Letter
 *  portrait and the reports:export-pdf route never passed the settings
 *  it already loaded, so an A4 or landscape choice never reached a
 *  report export (probe measured: a call carrying A4+landscape came out
 *  at the same 612x792 as the default). Only values the print gate
 *  itself accepts survive; anything else resolves to Letter portrait,
 *  which is exactly the previous layout. */
export function resolveReportPage(
  paperSize?: 'Letter' | 'A4',
  orientation?: 'portrait' | 'landscape',
): { width: number; height: number } {
  const paper = REPORT_PAPER[paperSize === 'A4' ? 'A4' : 'Letter'];
  return orientation === 'landscape'
    ? { width: paper.h, height: paper.w }
    : { width: paper.w, height: paper.h };
}

export async function generateReportPdf(
  title: string,
  subtitle: string,
  headers: string[],
  rows: string[][],
  brandName = 'Logistics Studio',
  opts: ReportPdfOptions = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pageSize = resolveReportPage(opts.paperSize, opts.orientation);
  const W = pageSize.width;
  const H = pageSize.height;
  const MARGIN = 40;
  const insets = resolveReportMargins(opts.marginsMm);
  const LEFT = MARGIN + insets.left;
  const RIGHT = MARGIN + insets.right;
  const TOP = insets.top;
  const BOTTOM = insets.bottom;
  const ROW_H = 20;
  const TITLE_SIZE = 18;
  const BODY = 10;

  const drawPageHeader = (page: ReturnType<typeof doc.addPage>, pageNo: number) => {
    page.drawText(safePdfText(title), { x: LEFT, y: H - 56 - TOP, size: TITLE_SIZE, font: bold, color: BLACK });
    page.drawText(safePdfText(subtitle), { x: LEFT, y: H - 74 - TOP, size: 11, font, color: MUTED });
    return H - 96 - TOP; // y for the table header
  };

  const drawTableHeader = (page: ReturnType<typeof doc.addPage>, y: number, hdrs: string[]) => {
    const colW = (W - LEFT - RIGHT) / hdrs.length;
    page.drawRectangle({ x: LEFT, y: y - ROW_H + 6, width: W - LEFT - RIGHT, height: ROW_H, color: HEADER_BG });
    hdrs.forEach((h, i) => {
      page.drawText(safePdfText(h), { x: LEFT + 6 + i * colW, y: y - 8, size: BODY, font: bold, color: BLACK, maxWidth: colW - 10 });
    });
    return y - ROW_H;
  };

  const drawSectionHeading = (page: ReturnType<typeof doc.addPage>, y: number, heading: string) => {
    page.drawText(safePdfText(heading), { x: LEFT, y: y - 8, size: 13, font: bold, color: BLACK });
    return y - 26;
  };

  let pageNo = 1;
  let page = doc.addPage([W, H]);
  let y = drawPageHeader(page, pageNo);
  y = drawTableHeader(page, y, headers);

  const cell = (text: string, maxWidth: number): string => {
    // Truncate with "..." so long values never overflow their column.
    const t0 = safePdfText(text);
    if (font.widthOfTextAtSize(t0, BODY) <= maxWidth) return t0;
    let t = t0;
    while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, BODY) > maxWidth) t = t.slice(0, -1);
    return `${t}...`;
  };

  const drawRows = (hdrs: string[], rws: string[][], heading?: string) => {
    const colW = (W - LEFT - RIGHT) / hdrs.length;
    rws.forEach((row, ri) => {
      if (y < 60 + BOTTOM) {
        pageNo += 1;
        page = doc.addPage([W, H]);
        y = drawPageHeader(page, pageNo);
        if (heading) y = drawSectionHeading(page, y, heading);
        y = drawTableHeader(page, y, hdrs);
      }
      if (ri % 2 === 1) {
        page.drawRectangle({ x: LEFT, y: y - ROW_H + 6, width: W - LEFT - RIGHT, height: ROW_H, color: ROW_ALT });
      }
      row.forEach((v, i) => {
        page.drawText(cell(String(v ?? ''), colW - 12), {
          x: LEFT + 6 + i * colW, y: y - 8, size: BODY, font, color: BLACK,
        });
      });
      // Row separator.
      page.drawLine({
        start: { x: LEFT, y: y - ROW_H + 6 }, end: { x: W - RIGHT, y: y - ROW_H + 6 },
        thickness: 0.5, color: GRID,
      });
      y -= ROW_H;
    });

    if (rws.length === 0) {
      page.drawText('No data in this period.', { x: LEFT, y: y - 8, size: BODY, font, color: MUTED });
    }
  };

  drawRows(headers, rows);

  if (opts.totalRow && opts.totalRow.length > 0) {
    const colW = (W - LEFT - RIGHT) / headers.length;
    if (y < 60 + BOTTOM) {
      pageNo += 1;
      page = doc.addPage([W, H]);
      y = drawPageHeader(page, pageNo);
      y = drawTableHeader(page, y, headers);
    }
    opts.totalRow.forEach((v, i) => {
      page.drawText(cell(String(v ?? ''), colW - 12), {
        x: LEFT + 6 + i * colW, y: y - 8, size: BODY, font: bold, color: BLACK,
      });
    });
    page.drawLine({
      start: { x: LEFT, y: y - ROW_H + 6 }, end: { x: W - RIGHT, y: y - ROW_H + 6 },
      thickness: 0.5, color: GRID,
    });
    y -= ROW_H;
  }

  for (const section of opts.sections ?? []) {
    // Keep the heading with its table: if heading + header + one row do
    // not fit above the page-break floor, start the section on a new page.
    if (y < 60 + BOTTOM + 66) {
      pageNo += 1;
      page = doc.addPage([W, H]);
      y = drawPageHeader(page, pageNo);
    } else {
      y -= 14;
    }
    y = drawSectionHeading(page, y, section.heading);
    y = drawTableHeader(page, y, section.headers);
    drawRows(section.headers, section.rows, section.heading);
    if (section.totalRow && section.totalRow.length > 0) {
      const colW = (W - LEFT - RIGHT) / section.headers.length;
      if (y < 60 + BOTTOM) {
        pageNo += 1;
        page = doc.addPage([W, H]);
        y = drawPageHeader(page, pageNo);
        y = drawSectionHeading(page, y, section.heading);
        y = drawTableHeader(page, y, section.headers);
      }
      section.totalRow.forEach((v, i) => {
        page.drawText(cell(String(v ?? ''), colW - 12), {
          x: LEFT + 6 + i * colW, y: y - 8, size: BODY, font: bold, color: BLACK,
        });
      });
      page.drawLine({
        start: { x: LEFT, y: y - ROW_H + 6 }, end: { x: W - RIGHT, y: y - ROW_H + 6 },
        thickness: 0.5, color: GRID,
      });
      y -= ROW_H;
    }
  }

  // Footers (brand + row count + page number) once the page count is known.
  const totalRows = rows.length + (opts.sections ?? []).reduce((s, sec) => s + sec.rows.length, 0);
  doc.getPages().forEach((p, i) => {
    p.drawText(safePdfText(`${brandName} - ${totalRows} row${totalRows === 1 ? '' : 's'}`), {
      x: LEFT, y: 28, size: 9, font, color: MUTED,
    });
    p.drawText(`Page ${i + 1}`, { x: W - RIGHT - 50, y: 28, size: 9, font, color: MUTED });
  });

  return doc.save();
}
