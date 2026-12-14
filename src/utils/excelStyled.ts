import * as XLSXNamespace from 'xlsx-js-style';
import type * as XLSXTypes from 'xlsx-js-style';
import { formatNominal, toCleanNumber } from './format';

/**
 * Resolve runtime `xlsx-js-style` export cleanly across Vite dev ESM and production builds.
 */
export const XLSXStyled: typeof XLSXNamespace =
  (XLSXNamespace as unknown as { default?: typeof XLSXNamespace }).default ?? XLSXNamespace;

export interface StyledExcelSheetSpec {
  /** Worksheet tab name (auto-sanitized to Excel's 31-char limit) */
  name: string;
  /** 2D array of rows (optional top banner rows + empty row + table header + data + optional total row) */
  data: (string | number | null | undefined)[][];
  /** Optional explicit 0-based index of the table header row (auto-detected if omitted) */
  headerRowIndex?: number;
  /** Optional explicit 0-based indices of total/summary rows (auto-detected if omitted) */
  totalRowIndices?: number[];
  /** Optional fallback minimum column widths (used when table has few/no data rows) */
  baseCols?: XLSXTypes.ColInfo[];
}

export interface ExportStyledExcelOptions {
  /** Output file name (e.g. `Export_Penjualan_2026-12-13.xlsx`) */
  fileName: string;
  /** One or more worksheets to include in the workbook */
  sheets: StyledExcelSheetSpec[];
}

const BORDER_COLOR = '94A3B8';
const TOTAL_TOP_BORDER_COLOR = '64748B';
const HEADER_FILL_RGB = 'D9E1F2';
const TOTAL_FILL_RGB = 'EEF2F9';
const TEXT_DARK_RGB = '0F172A';
const TITLE_BLUE_RGB = '1E3A8A';
const SUBTITLE_MUTED_RGB = '475569';

const FULL_THIN_BORDER = {
  top: { style: 'thin', color: { rgb: BORDER_COLOR } },
  bottom: { style: 'thin', color: { rgb: BORDER_COLOR } },
  left: { style: 'thin', color: { rgb: BORDER_COLOR } },
  right: { style: 'thin', color: { rgb: BORDER_COLOR } },
};

const TOTAL_ROW_BORDER = {
  top: { style: 'thin', color: { rgb: TOTAL_TOP_BORDER_COLOR } },
  bottom: { style: 'thin', color: { rgb: TOTAL_TOP_BORDER_COLOR } },
  left: { style: 'thin', color: { rgb: BORDER_COLOR } },
  right: { style: 'thin', color: { rgb: BORDER_COLOR } },
};

const SEQUENCE_HEADER_SET = new Set(['no', 'peringkat', 'no.']);
const CENTER_TEXT_HEADER_SET = new Set(['operasi']);

function sanitizeSheetName(raw: string, fallbackIndex: number): string {
  const cleaned = raw
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const sliced = cleaned.slice(0, 31).trim();
  return sliced || `Sheet${fallbackIndex + 1}`;
}

function isCellNonEmpty(cell: XLSXTypes.CellObject | undefined): boolean {
  if (!cell || cell.v === undefined || cell.v === null) return false;
  return String(cell.v).trim() !== '';
}

/**
 * Standard SKPPF styled worksheet post-processor:
 * 1. Light-blue header row (`#D9E1F2`), bold `#0F172A`, centered horizontally & vertically, `wrapText: true`.
 * 2. Complete thin solid borders (`#94A3B8`) on all 4 sides for every cell in the table
 *    (header row, all data rows including blank cells, and total/summary rows).
 * 3. Numeric cells stored as pure numeric `t: 'n'` with thousand separators (`#,##0` / `#,##0.00`)
 *    for direct Excel `SUM()` support (sequence columns like `No`/`Peringkat` formatted as `0` centered).
 * 4. Auto-fit column widths based on longest content in each column + 4 chars padding (and +5 for numbers)
 *    so text and large totals never clip or render as `###`.
 */
export function applyExcelTableStyling(
  ws: XLSXTypes.WorkSheet,
  options?: {
    baseCols?: XLSXTypes.ColInfo[];
    headerRowIndex?: number;
    totalRowIndices?: number[];
  }
): XLSXTypes.WorkSheet {
  const ref = ws['!ref'];
  if (!ref) {
    if (options?.baseCols) ws['!cols'] = options.baseCols;
    return ws;
  }

  const range = XLSXStyled.utils.decode_range(ref);
  const totalRows = range.e.r + 1;
  const colCount = range.e.c + 1;

  // 1. Detect table header row (first row with >= 2 populated cells) unless explicitly specified
  let tableHeaderRow =
    typeof options?.headerRowIndex === 'number' && options.headerRowIndex >= 0
      ? options.headerRowIndex
      : 0;

  if (typeof options?.headerRowIndex !== 'number') {
    for (let r = range.s.r; r <= range.e.r; r += 1) {
      let populatedCols = 0;
      for (let c = range.s.c; c <= range.e.c; c += 1) {
        const cell = ws[XLSXStyled.utils.encode_cell({ r, c })];
        if (isCellNonEmpty(cell)) populatedCols += 1;
      }
      if (populatedCols >= 2) {
        tableHeaderRow = r;
        break;
      }
    }
  }

  // Determine exact table column count from the header row and rows below it
  let tableColCount = 0;
  for (let r = tableHeaderRow; r <= range.e.r; r += 1) {
    for (let c = range.s.c; c <= range.e.c; c += 1) {
      const cell = ws[XLSXStyled.utils.encode_cell({ r, c })];
      if (isCellNonEmpty(cell) && c + 1 > tableColCount) {
        tableColCount = c + 1;
      }
    }
  }
  if (tableColCount === 0) tableColCount = colCount;

  // Read normalized header names per column to identify sequence & centered columns
  const headerLabels: string[] = Array.from({ length: tableColCount }, (_, c) => {
    const cell = ws[XLSXStyled.utils.encode_cell({ r: tableHeaderRow, c })];
    return cell && cell.v !== undefined && cell.v !== null
      ? String(cell.v).trim().toLowerCase()
      : '';
  });

  // Identify total/summary rows
  const explicitTotalSet = new Set(options?.totalRowIndices ?? []);
  const isTotalRow = (r: number): boolean => {
    if (r <= tableHeaderRow) return false;
    if (explicitTotalSet.size > 0) return explicitTotalSet.has(r);
    for (let c = 0; c < tableColCount; c += 1) {
      const cell = ws[XLSXStyled.utils.encode_cell({ r, c })];
      if (!cell || typeof cell.v !== 'string') continue;
      const trimmed = cell.v.trim();
      if (/^total\b/i.test(trimmed)) return true;
    }
    return false;
  };

  // Track auto-fit column widths computed from table content (+ 4 padding)
  const autoColWidths: number[] = Array.from({ length: Math.max(colCount, tableColCount) }, (_, idx) => {
    const base = options?.baseCols?.[idx]?.wch;
    // Keep a sensible minimum floor for empty/sparse sheets without overriding wide auto-fit
    return typeof base === 'number' && base > 0 ? Math.min(base, 14) : 10;
  });

  const rowInfos: XLSXTypes.RowInfo[] = Array.from({ length: totalRows }, () => ({}));

  // 2. Style top banner / metadata rows (above table header row — no borders)
  for (let r = range.s.r; r < tableHeaderRow; r += 1) {
    let hasBannerText = false;
    for (let c = range.s.c; c <= range.e.c; c += 1) {
      const addr = XLSXStyled.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (!isCellNonEmpty(cell)) continue;
      hasBannerText = true;

      if (r === 0) {
        cell.s = {
          font: { name: 'Calibri', sz: 13, bold: true, color: { rgb: TEXT_DARK_RGB } },
          alignment: { horizontal: 'left', vertical: 'center' },
        };
      } else if (r === 1) {
        cell.s = {
          font: { name: 'Calibri', sz: 11, bold: true, color: { rgb: TITLE_BLUE_RGB } },
          alignment: { horizontal: 'left', vertical: 'center' },
        };
      } else {
        cell.s = {
          font: { name: 'Calibri', sz: 10, bold: false, color: { rgb: SUBTITLE_MUTED_RGB } },
          alignment: { horizontal: 'left', vertical: 'center' },
        };
      }
    }

    if (r === 0 && hasBannerText) {
      rowInfos[r] = { hpt: 22 };
    } else if (r === 1 && hasBannerText) {
      rowInfos[r] = { hpt: 19 };
    } else if (hasBannerText) {
      rowInfos[r] = { hpt: 17 };
    } else {
      rowInfos[r] = { hpt: 10 };
    }
  }

  // 3. Style table rows: Header Row, Data Rows, and Total Rows (all with full grid borders)
  for (let r = tableHeaderRow; r <= range.e.r; r += 1) {
    // Check if the entire row is completely blank (e.g., spacer row between sections)
    let rowHasAnyContent = false;
    for (let c = 0; c < tableColCount; c += 1) {
      if (isCellNonEmpty(ws[XLSXStyled.utils.encode_cell({ r, c })])) {
        rowHasAnyContent = true;
        break;
      }
    }

    if (!rowHasAnyContent && r !== tableHeaderRow) {
      rowInfos[r] = { hpt: 10 };
      continue;
    }

    const isHeader = r === tableHeaderRow;
    const isTotal = !isHeader && isTotalRow(r);
    let maxWrappedLinesInRow = 1;

    for (let c = 0; c < tableColCount; c += 1) {
      const addr = XLSXStyled.utils.encode_cell({ r, c });
      let cell: XLSXTypes.CellObject | undefined = ws[addr];

      // Guarantee every cell in the table grid exists so borders form a complete unbroken box
      if (!cell || cell.v === undefined || cell.v === null) {
        cell = { t: 's', v: '' };
        ws[addr] = cell;
      }

      const colHeader = headerLabels[c] || '';
      const isSequenceCol = SEQUENCE_HEADER_SET.has(colHeader);
      const isCenterTextCol = CENTER_TEXT_HEADER_SET.has(colHeader);

      if (isHeader) {
        const headerText = String(cell.v ?? '').trim();
        cell.t = 's';
        cell.v = headerText;
        cell.s = {
          fill: { patternType: 'solid', fgColor: { rgb: HEADER_FILL_RGB } },
          font: { name: 'Calibri', sz: 11, bold: true, color: { rgb: TEXT_DARK_RGB } },
          alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
          border: FULL_THIN_BORDER,
        };

        const headerWidth = isSequenceCol
          ? Math.max(6, headerText.length + 4)
          : Math.min(34, headerText.length + 4);
        if (headerWidth > autoColWidths[c]) {
          autoColWidths[c] = headerWidth;
        }
        continue;
      }

      // Data or Total Row
      const isNumeric = cell.t === 'n' || typeof cell.v === 'number';

      if (isNumeric) {
        const cleanVal = toCleanNumber(cell.v);
        const hasFraction = Math.abs(cleanVal % 1) > 1e-6;
        const numFmt = isSequenceCol ? '0' : hasFraction ? '#,##0.00' : '#,##0';

        cell.t = 'n';
        cell.v = cleanVal;
        cell.z = numFmt;
        delete cell.w;

        cell.s = {
          ...(isTotal
            ? { fill: { patternType: 'solid', fgColor: { rgb: TOTAL_FILL_RGB } } }
            : {}),
          font: {
            name: 'Calibri',
            sz: 10,
            bold: isTotal,
            color: { rgb: TEXT_DARK_RGB },
          },
          alignment: {
            horizontal: isSequenceCol ? 'center' : 'right',
            vertical: 'center',
          },
          border: isTotal ? TOTAL_ROW_BORDER : FULL_THIN_BORDER,
          numFmt,
        };

        const formattedText = isSequenceCol
          ? String(Math.trunc(cleanVal))
          : hasFraction
            ? `${formatNominal(Math.trunc(cleanVal))},00`
            : formatNominal(cleanVal);
        const requiredWidth = isSequenceCol
          ? Math.max(7, formattedText.length + 4)
          : Math.max(13, formattedText.length + 5);
        if (requiredWidth > autoColWidths[c]) {
          autoColWidths[c] = requiredWidth;
        }
      } else {
        const rawText = String(cell.v ?? '');
        const trimmedText = rawText.trim();
        cell.t = 's';
        cell.v = rawText;

        const isTotalLabelCell = isTotal && /^total\b/i.test(trimmedText);
        const shouldWrap = trimmedText.length > 52 || trimmedText.includes('\n');

        cell.s = {
          ...(isTotal
            ? { fill: { patternType: 'solid', fgColor: { rgb: TOTAL_FILL_RGB } } }
            : {}),
          font: {
            name: 'Calibri',
            sz: 10,
            bold: isTotal,
            color: { rgb: TEXT_DARK_RGB },
          },
          alignment: {
            horizontal: isCenterTextCol
              ? 'center'
              : isTotalLabelCell && c > 0
                ? 'right'
                : 'left',
            vertical: 'center',
            wrapText: shouldWrap,
          },
          border: isTotal ? TOTAL_ROW_BORDER : FULL_THIN_BORDER,
        };

        if (trimmedText.length > 0) {
          const longestLine = trimmedText
            .split('\n')
            .reduce((max, line) => Math.max(max, line.length), 0);
          const paddedWidth = Math.min(58, longestLine + 4);
          if (paddedWidth > autoColWidths[c]) {
            autoColWidths[c] = paddedWidth;
          }
          if (shouldWrap) {
            const estLines = Math.min(5, Math.ceil(longestLine / 54));
            if (estLines > maxWrappedLinesInRow) {
              maxWrappedLinesInRow = estLines;
            }
          }
        }
      }
    }

    if (isHeader) {
      rowInfos[r] = { hpt: 28 };
    } else if (isTotal) {
      rowInfos[r] = { hpt: 22 };
    } else {
      rowInfos[r] = { hpt: maxWrappedLinesInRow > 1 ? 16 * maxWrappedLinesInRow + 4 : 20 };
    }
  }

  // Ensure worksheet !ref covers the entire table grid cleanly
  ws['!ref'] = XLSXStyled.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: Math.max(range.e.r, tableHeaderRow), c: Math.max(range.e.c, tableColCount - 1) },
  });

  ws['!cols'] = autoColWidths.map((wch) => ({ wch: Math.max(6, Math.min(Math.ceil(wch), 62)) }));
  ws['!rows'] = rowInfos;

  return ws;
}

/**
 * Build a fully styled worksheet from a 2D array specification.
 */
export function buildStyledWorksheet(
  spec: Omit<StyledExcelSheetSpec, 'name'>
): XLSXTypes.WorkSheet {
  const ws = XLSXStyled.utils.aoa_to_sheet(spec.data);
  return applyExcelTableStyling(ws, {
    baseCols: spec.baseCols,
    headerRowIndex: spec.headerRowIndex,
    totalRowIndices: spec.totalRowIndices,
  });
}

/**
 * Centralized styled Excel exporter used across all SKPPF modules.
 * Generates a `.xlsx` file with:
 * - Light-blue bold centered column headers (`#D9E1F2`, `#0F172A`, `wrapText: true`)
 * - Full thin solid grid borders (`#94A3B8`) across header, data, and total rows
 * - Pure numeric cells formatted with thousand separators (`#,##0`)
 * - Auto-fitted column widths (+ 4 chars padding)
 */
export function exportStyledExcel(options: ExportStyledExcelOptions): void {
  const wb = XLSXStyled.utils.book_new();
  const usedNames = new Set<string>();

  options.sheets.forEach((sheetSpec, idx) => {
    const ws = buildStyledWorksheet(sheetSpec);
    let safeName = sanitizeSheetName(sheetSpec.name, idx);
    if (usedNames.has(safeName)) {
      const suffix = ` ${idx + 1}`;
      safeName = `${safeName.slice(0, 31 - suffix.length).trim()}${suffix}`;
    }
    usedNames.add(safeName);
    XLSXStyled.utils.book_append_sheet(wb, ws, safeName);
  });

  XLSXStyled.writeFile(wb, options.fileName);
}
