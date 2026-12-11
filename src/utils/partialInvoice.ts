import { PenjualanItem } from '../types/penjualan';
import { TandaTerimaItem } from '../types/tandaTerima';

export interface InvoiceAllocationInfo {
  penjualan: PenjualanItem;
  /** Original invoice amount from skppf_penjualan */
  jumlahFaktur: number;
  /** Sum of jumlahManual across all Tanda Terima records for this invoice */
  allocatedManual: number;
  /** Remaining un-receipted amount: Math.max(0, jumlahFaktur - allocatedManual) — never negative */
  sisaNominal: number;
  /** Positive excess when cumulative Tanda Terima exceeds jumlahFaktur: Math.max(0, allocatedManual - jumlahFaktur) */
  excessNominal: number;
  /** All Tanda Terima items linked to this invoice */
  entries: TandaTerimaItem[];
}

export function normInvoiceKey(value?: string | null): string {
  return (value ?? '').trim().toLowerCase();
}

/**
 * Compute allocated Tanda Terima manual totals, clamped remaining un-receipted amounts,
 * and any positive excess over jumlahFaktur for every Penjualan invoice without double-counting.
 */
export function buildInvoiceAllocationMap(
  penjualanList: PenjualanItem[],
  tandaTerimaList: TandaTerimaItem[]
): Map<string, InvoiceAllocationInfo> {
  const map = new Map<string, InvoiceAllocationInfo>();
  const idByFaktur = new Map<string, string>();

  penjualanList.forEach((inv) => {
    const jumlahFaktur = Math.max(0, Number(inv.jumlah) || 0);
    map.set(inv.id, {
      penjualan: inv,
      jumlahFaktur,
      allocatedManual: 0,
      sisaNominal: jumlahFaktur,
      excessNominal: 0,
      entries: [],
    });

    const fKey = normInvoiceKey(inv.noFaktur);
    if (fKey && fKey !== '-' && !idByFaktur.has(fKey)) {
      idByFaktur.set(fKey, inv.id);
    }
  });

  tandaTerimaList.forEach((tt) => {
    let targetId: string | undefined;
    if (tt.penjualanId && map.has(tt.penjualanId)) {
      targetId = tt.penjualanId;
    } else {
      const fKey = normInvoiceKey(tt.noFaktur);
      if (fKey && fKey !== '-') {
        targetId = idByFaktur.get(fKey);
      }
    }

    if (!targetId) return;
    const info = map.get(targetId);
    if (!info) return;

    const manualVal = Math.max(0, Number(tt.jumlahManual) || 0);
    info.allocatedManual += manualVal;
    info.sisaNominal = Math.max(0, info.jumlahFaktur - info.allocatedManual);
    info.excessNominal = Math.max(0, info.allocatedManual - info.jumlahFaktur);
    info.entries.push(tt);
  });

  return map;
}

/**
 * Format a list of invoice numbers into compact range notation when consecutive
 * (e.g. ["1","2","3","4","5"] -> "1-5", ["INV-001","INV-002","INV-003"] -> "INV-001-INV-003").
 */
export function formatGroupedNoFaktur(rawFakturs: string[]): string {
  const unique = Array.from(
    new Set(rawFakturs.map((f) => f.trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

  if (unique.length === 0) return '-';
  if (unique.length === 1) return unique[0];

  const parseTrailingNumber = (str: string): { prefix: string; num: number } | null => {
    const match = /^(.*?)(\d+)$/.exec(str);
    if (!match) return null;
    const num = Number(match[2]);
    if (!Number.isSafeInteger(num)) return null;
    return { prefix: match[1], num };
  };

  const segments: string[] = [];
  let runStart = unique[0];
  let runPrev = unique[0];
  let runLen = 1;

  const flushRun = () => {
    if (runLen === 1) {
      segments.push(runStart);
    } else if (runLen === 2) {
      segments.push(`${runStart}, ${runPrev}`);
    } else {
      segments.push(`${runStart}-${runPrev}`);
    }
  };

  for (let i = 1; i < unique.length; i += 1) {
    const curr = unique[i];
    const prevParsed = parseTrailingNumber(runPrev);
    const currParsed = parseTrailingNumber(curr);

    const isConsecutive =
      prevParsed !== null &&
      currParsed !== null &&
      prevParsed.prefix === currParsed.prefix &&
      currParsed.num === prevParsed.num + 1;

    if (isConsecutive) {
      runPrev = curr;
      runLen += 1;
    } else {
      flushRun();
      runStart = curr;
      runPrev = curr;
      runLen = 1;
    }
  }
  flushRun();

  return segments.join(', ');
}
