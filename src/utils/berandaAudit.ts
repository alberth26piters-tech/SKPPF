import { loadAuditNotesMap, loadCutoffAuditDate } from '../data/auditStorage';
import { loadDeliveryFromStorage } from '../data/deliveryStorage';
import { loadFakturPendingStatusMap } from '../data/fakturPendingStorage';
import { loadPenjualanFromStorage } from '../data/penjualanStorage';
import {
  getCreditInvoiceCandidates,
  loadSetoranPenagihanFromStorage,
} from '../data/setoranPenagihanStorage';
import { loadSetoranPengantaranFromStorage } from '../data/setoranPengantaranStorage';
import {
  AuditGapItem,
  AuditNoteRecord,
  BerandaDashboardSummary,
  makeAuditGapKey,
  OverdueDeliveryItem,
  PendingOverdueItem,
} from '../types/audit';
import { isKanvasParentDelivery } from '../types/delivery';
import { makeFakturPendingKey } from '../types/fakturPending';
import { computePelunasanTotal } from '../types/setoranPenagihan';
import { SetoranPengantaranItem } from '../types/setoranPengantaran';
import {
  FAKTUR_PENDING_AWAL_STORAGE_KEY,
  LIST_KREDIT_AWAL_STORAGE_KEY,
} from './laporanLK';
import {
  buildSetoranMuatanSummaries,
  createPenjualanDivisiLookup,
} from './setoranMuatan';

interface OpeningPendingRaw {
  id: string;
  divisi: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  tglFaktur: string;
  tglSetor: string;
  jumlah: number;
  keteranganPending: string;
  status: string;
}

interface OpeningKreditRaw {
  id: string;
  divisi: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  jumlah: number;
}

interface ParsedSequenceToken {
  raw: string;
  prefix: string;
  num: number;
  width: number;
}

const MAX_EXPANDED_GAP_ITEMS = 100;

function parseIsoDateToUtcMs(iso: string): number | null {
  const trimmed = iso.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return Date.UTC(year, month - 1, day);
}

function getTodayUtcMs(): number {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

export function calculateAgeDays(isoDate: string): number {
  const refMs = parseIsoDateToUtcMs(isoDate);
  if (refMs === null) return 0;
  const diffMs = getTodayUtcMs() - refMs;
  return Math.max(0, Math.floor(diffMs / 86_400_000));
}

function normKey(value: string): string {
  return value.trim().toLowerCase();
}

function parseSequenceToken(rawValue: string): ParsedSequenceToken | null {
  const trimmed = rawValue.trim();
  if (!trimmed || trimmed === '-') return null;
  const match = /^(.*?)(\d+)$/.exec(trimmed);
  if (!match) return null;

  const prefix = match[1];
  const digits = match[2];
  // Avoid treating gigantic numeric IDs (like timestamps > 12 digits) as sequential counters
  if (digits.length > 12) return null;

  const num = Number(digits);
  if (!Number.isSafeInteger(num)) return null;

  return {
    raw: trimmed,
    prefix,
    num,
    width: digits.length,
  };
}

function formatSequenceNumber(prefix: string, num: number, width: number): string {
  const padded = width > 1 ? String(num).padStart(width, '0') : String(num);
  return `${prefix}${padded}`;
}

export function loadOpeningPendingRaw(): OpeningPendingRaw[] {
  try {
    const raw = localStorage.getItem(FAKTUR_PENDING_AWAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const items: OpeningPendingRaw[] = [];
    parsed.forEach((entry: unknown, idx: number) => {
      if (!entry || typeof entry !== 'object') return;
      const r = entry as Record<string, unknown>;
      const noFaktur = String(r.noFaktur ?? '').trim();
      if (!noFaktur || noFaktur === '-') return;
      const jumlahRaw = r.jumlahPending ?? r.jumlah ?? r.nominal ?? 0;
      items.push({
        id: String(r.id ?? `fpa_${idx}`),
        divisi: String(r.divisi ?? '').trim() || '-',
        noRekap: String(r.noRekap ?? '').trim(),
        noFaktur,
        namaToko: String(r.namaToko ?? '').trim() || '-',
        area: String(r.area ?? '').trim() || '-',
        tglFaktur: String(r.tglFaktur ?? '').trim(),
        tglSetor: String(r.tglSetor ?? r.tglFaktur ?? '').trim(),
        jumlah: Math.max(0, Number(jumlahRaw) || 0),
        keteranganPending: String(r.keteranganPending ?? r.ketPending ?? '').trim(),
        status: String(r.status ?? 'Masih Pending').trim() || 'Masih Pending',
      });
    });
    return items;
  } catch {
    return [];
  }
}

export function loadOpeningKreditRaw(): OpeningKreditRaw[] {
  try {
    const raw = localStorage.getItem(LIST_KREDIT_AWAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const items: OpeningKreditRaw[] = [];
    parsed.forEach((entry: unknown, idx: number) => {
      if (!entry || typeof entry !== 'object') return;
      const r = entry as Record<string, unknown>;
      const noFaktur = String(r.noFaktur ?? '').trim();
      if (!noFaktur || noFaktur === '-') return;
      const jumlahRaw = r.sisaKredit ?? r.jumlahKredit ?? r.kredit ?? r.jumlah ?? r.nominal ?? 0;
      items.push({
        id: String(r.id ?? `lka_${idx}`),
        divisi: String(r.divisi ?? '').trim() || '-',
        noRekap: String(r.noRekap ?? '').trim(),
        noFaktur,
        namaToko: String(r.namaToko ?? '').trim() || '-',
        jumlah: Math.max(0, Number(jumlahRaw) || 0),
      });
    });
    return items;
  } catch {
    return [];
  }
}

export function buildBerandaSummary(overrideCutoffDate?: string): BerandaDashboardSummary {
  const cutoffDate =
    overrideCutoffDate !== undefined ? overrideCutoffDate.trim() : loadCutoffAuditDate();
  const auditNotesMap: Record<string, AuditNoteRecord> = loadAuditNotesMap();

  const penjualanList = loadPenjualanFromStorage();
  const deliveryList = loadDeliveryFromStorage();
  const setoranPengantaranList = loadSetoranPengantaranFromStorage();
  const setoranPenagihanList = loadSetoranPenagihanFromStorage();
  const pendingStatusMap = loadFakturPendingStatusMap();
  const openingPendingList = loadOpeningPendingRaw();
  const openingKreditList = loadOpeningKreditRaw();

  // Lookup maps from Penjualan & Delivery for Area and Tgl Faktur
  const areaByFaktur = new Map<string, string>();
  const tglFakturByFaktur = new Map<string, string>();

  deliveryList.forEach((dlv) => {
    if (isKanvasParentDelivery(dlv)) return;
    const key = normKey(dlv.noFaktur);
    if (!key || key === '-') return;
    if (dlv.area?.trim() && dlv.area.trim() !== '-') {
      areaByFaktur.set(key, dlv.area.trim());
    }
    if (dlv.tglFaktur?.trim()) {
      tglFakturByFaktur.set(key, dlv.tglFaktur.trim());
    }
  });

  penjualanList.forEach((inv) => {
    const key = normKey(inv.noFaktur);
    if (!key || key === '-') return;
    if (inv.area?.trim() && inv.area.trim() !== '-') {
      areaByFaktur.set(key, inv.area.trim());
    }
    if (inv.tglFaktur?.trim()) {
      tglFakturByFaktur.set(key, inv.tglFaktur.trim());
    }
  });

  // =========================================================================
  // 1 & 2. Total Faktur Masih Pending & Pending > 30 Hari
  // =========================================================================
  let totalPendingCount = 0;
  let totalPendingNominal = 0;
  const overduePendingItems: PendingOverdueItem[] = [];
  const seenPendingFakturKeys = new Set<string>();

  setoranPengantaranList.forEach((row) => {
    const pendingNominal = Number(row.pending) || 0;
    if (pendingNominal <= 0) return;

    const pendingKey = makeFakturPendingKey(row.noFaktur, row.tglSetor);
    const saved = pendingStatusMap[pendingKey];
    const status = saved ? saved.status : 'Masih Pending';
    if (status === 'Selesai') return;

    const normFaktur = normKey(row.noFaktur);
    if (normFaktur) seenPendingFakturKeys.add(normFaktur);

    totalPendingCount += 1;
    totalPendingNominal += pendingNominal;

    const refDate = tglFakturByFaktur.get(normFaktur) || row.tglSetor || '';
    const umurHari = calculateAgeDays(refDate);

    if (umurHari > 30) {
      overduePendingItems.push({
        key: pendingKey,
        divisi: row.divisi || '-',
        noFaktur: row.noFaktur,
        namaToko: row.namaToko,
        area: areaByFaktur.get(normFaktur) || '-',
        tglReferensi: refDate,
        tglSetor: row.tglSetor,
        umurHari,
        jumlah: pendingNominal,
        keteranganPending: saved ? saved.keteranganPending : row.ketPending || '',
        sumber: 'setoran',
      });
    }
  });

  // Also include opening-balance pending invoices (skppf_faktur_pending_awal)
  openingPendingList.forEach((rec) => {
    const normFaktur = normKey(rec.noFaktur);
    if (seenPendingFakturKeys.has(normFaktur)) return;

    const pendingKey = makeFakturPendingKey(rec.noFaktur, rec.tglSetor);
    const saved = pendingStatusMap[pendingKey];
    const status = saved ? saved.status : rec.status;
    if (status === 'Selesai') return;

    totalPendingCount += 1;
    totalPendingNominal += rec.jumlah;

    const refDate = rec.tglFaktur || rec.tglSetor || '';
    const umurHari = calculateAgeDays(refDate);

    if (umurHari > 30) {
      overduePendingItems.push({
        key: pendingKey,
        divisi: rec.divisi,
        noFaktur: rec.noFaktur,
        namaToko: rec.namaToko,
        area: rec.area || areaByFaktur.get(normFaktur) || '-',
        tglReferensi: refDate,
        tglSetor: rec.tglSetor,
        umurHari,
        jumlah: rec.jumlah,
        keteranganPending: saved ? saved.keteranganPending : rec.keteranganPending,
        sumber: 'saldo_awal',
      });
    }
  });

  // Sort oldest pending invoices first
  overduePendingItems.sort((a, b) => {
    if (b.umurHari !== a.umurHari) return b.umurHari - a.umurHari;
    return b.jumlah - a.jumlah;
  });

  const overduePendingCount = overduePendingItems.length;
  const overduePendingNominal = overduePendingItems.reduce((sum, item) => sum + item.jumlah, 0);

  // =========================================================================
  // 2B. Pengantaran Belum Setor (> 6 Hari sejak Tgl Muat & Sisa Saldo > 0)
  // =========================================================================
  const savedSetoranByDeliveryId = new Map<string, SetoranPengantaranItem>();
  setoranPengantaranList.forEach((sp) => {
    savedSetoranByDeliveryId.set(sp.deliveryId, sp);
  });
  const divisiLookup = createPenjualanDivisiLookup(penjualanList);
  const allMuatanGroups = buildSetoranMuatanSummaries(
    deliveryList,
    savedSetoranByDeliveryId,
    divisiLookup,
    penjualanList
  );

  const overdueDeliveryItems: OverdueDeliveryItem[] = [];
  allMuatanGroups.forEach((group) => {
    if (group.saldo <= 0) return;
    const umurHari = calculateAgeDays(group.tglMuat);
    if (umurHari <= 6) return;

    const sudahDisetor =
      group.pending +
      group.retur +
      group.kredit +
      group.tunai +
      group.transfer +
      group.cek +
      group.aje;

    overdueDeliveryItems.push({
      groupKey: group.groupKey,
      tglMuat: group.tglMuat,
      umurHari,
      pic: group.pic,
      dTeam: group.dTeam,
      rit: group.rit,
      divisi: group.divisi,
      invoiceCount: group.invoiceCount,
      totalMuatan: group.totalMuatan,
      sudahDisetor,
      sisaBelumSetor: group.saldo,
    });
  });

  overdueDeliveryItems.sort((a, b) => {
    if (b.umurHari !== a.umurHari) return b.umurHari - a.umurHari;
    return b.sisaBelumSetor - a.sisaBelumSetor;
  });

  const overdueDeliveryCount = overdueDeliveryItems.length;
  const overdueDeliveryNominal = overdueDeliveryItems.reduce(
    (sum, item) => sum + item.sisaBelumSetor,
    0
  );

  // =========================================================================
  // 4. Total Piutang / List Kredit Aktif
  // =========================================================================
  const creditCandidates = getCreditInvoiceCandidates(setoranPenagihanList);
  let activeKreditCount = 0;
  let activeKreditNominal = 0;
  const coveredKreditFakturs = new Set<string>();

  creditCandidates.forEach((cand) => {
    const normF = normKey(cand.noFaktur);
    if (normF) coveredKreditFakturs.add(normF);
    if (cand.sisaKredit > 0) {
      activeKreditCount += 1;
      activeKreditNominal += cand.sisaKredit;
    }
  });

  // Include opening-balance credit invoices (skppf_list_kredit_awal) minus any pelunasan in setoranPenagihan
  const paidByFaktur = new Map<string, number>();
  setoranPenagihanList.forEach((pg) => {
    const fKey = normKey(pg.noFaktur);
    if (fKey) {
      paidByFaktur.set(fKey, (paidByFaktur.get(fKey) ?? 0) + computePelunasanTotal(pg));
    }
  });

  openingKreditList.forEach((rec) => {
    const fKey = normKey(rec.noFaktur);
    if (!fKey || coveredKreditFakturs.has(fKey)) return;
    const paid = paidByFaktur.get(fKey) ?? 0;
    const sisa = Math.max(0, rec.jumlah - paid);
    if (sisa > 0) {
      activeKreditCount += 1;
      activeKreditNominal += sisa;
    }
  });

  // =========================================================================
  // 3. Sequence Gap Detection (No Rekap & No Faktur Loncat)
  // =========================================================================
  // Cross-check sets from opening balances (skppf_faktur_pending_awal & skppf_list_kredit_awal)
  const openingFakturSet = new Set<string>();
  const openingRekapSet = new Set<string>();

  openingPendingList.forEach((r) => {
    if (r.noFaktur) openingFakturSet.add(normKey(r.noFaktur));
    if (r.noRekap && r.noRekap !== '-') openingRekapSet.add(normKey(r.noRekap));
  });
  openingKreditList.forEach((r) => {
    if (r.noFaktur) openingFakturSet.add(normKey(r.noFaktur));
    if (r.noRekap && r.noRekap !== '-') openingRekapSet.add(normKey(r.noRekap));
  });

  // Filter skppf_penjualan strictly by cutoffDate (anti-false-alarm rule)
  let skippedBeforeCutoffCount = 0;
  const auditedPenjualan = penjualanList.filter((inv) => {
    // Also skip rows explicitly flagged as saldo awal if present
    const extra = inv as unknown as Record<string, unknown>;
    if (extra.isSaldoAwal === true || String(extra.sumber ?? '').toLowerCase() === 'saldo_awal') {
      skippedBeforeCutoffCount += 1;
      return false;
    }

    if (cutoffDate) {
      const tgl = (inv.tglFaktur || '').trim();
      if (!tgl || tgl < cutoffDate) {
        skippedBeforeCutoffCount += 1;
        return false;
      }
    }
    return true;
  });

  const gapMap = new Map<string, AuditGapItem>();

  const registerGap = (
    jenis: 'No Rekap' | 'No Faktur',
    divisi: string,
    referensiRekap: string,
    nomorHilang: string,
    rentangKonteks: string
  ) => {
    const key = makeAuditGapKey(jenis, divisi, referensiRekap, nomorHilang);
    if (gapMap.has(key)) return;
    const savedNote = auditNotesMap[key];
    const hasNote = Boolean(savedNote && savedNote.keterangan.trim().length > 0);

    gapMap.set(key, {
      key,
      jenis,
      divisi,
      referensiRekap,
      nomorHilang,
      rentangKonteks,
      statusAudit: hasNote ? 'Case Khusus / Valid' : 'Perlu Dicek',
      keterangan: savedNote?.keterangan ?? '',
      updatedAt: savedNote?.updatedAt,
    });
  };

  // --- A) Audit No Rekap per (Divisi + Prefix) ---
  // Also collect all valid No Rekap across full penjualan (in case a rekap exists right before cutoff)
  const allRekapSetByDivisi = new Map<string, Set<string>>();
  penjualanList.forEach((inv) => {
    const divKey = normKey(inv.divisi || '-');
    const rk = normKey(inv.noRekap || '');
    if (!rk || rk === '-') return;
    const set = allRekapSetByDivisi.get(divKey) ?? new Set<string>();
    set.add(rk);
    allRekapSetByDivisi.set(divKey, set);
  });

  interface RekapGroupEntry {
    divisi: string;
    prefix: string;
    tokens: Map<number, ParsedSequenceToken>;
  }

  const rekapGroups = new Map<string, RekapGroupEntry>();

  auditedPenjualan.forEach((inv) => {
    const divisi = (inv.divisi || '').trim() || '-';
    const token = parseSequenceToken(inv.noRekap || '');
    if (!token) return;

    const groupKey = `${normKey(divisi)}::${token.prefix.toLowerCase()}`;
    const existing = rekapGroups.get(groupKey) ?? {
      divisi,
      prefix: token.prefix,
      tokens: new Map<number, ParsedSequenceToken>(),
    };
    if (!existing.tokens.has(token.num)) {
      existing.tokens.set(token.num, token);
    }
    rekapGroups.set(groupKey, existing);
  });

  rekapGroups.forEach((group) => {
    const sortedNums = Array.from(group.tokens.keys()).sort((a, b) => a - b);
    if (sortedNums.length < 2) return;

    const divKey = normKey(group.divisi);
    const existingAllRekaps = allRekapSetByDivisi.get(divKey) ?? new Set<string>();

    for (let i = 0; i < sortedNums.length - 1; i++) {
      const curr = sortedNums[i];
      const next = sortedNums[i + 1];
      const diff = next - curr;
      if (diff <= 1) continue;

      const currTok = group.tokens.get(curr)!;
      const nextTok = group.tokens.get(next)!;
      const width = Math.max(currTok.width, nextTok.width);

      if (diff - 1 > MAX_EXPANDED_GAP_ITEMS) {
        const firstMissing = formatSequenceNumber(group.prefix, curr + 1, width);
        const lastMissing = formatSequenceNumber(group.prefix, next - 1, width);
        const rangeLabel = `${firstMissing} s/d ${lastMissing} (${diff - 1} nomor)`;
        registerGap(
          'No Rekap',
          group.divisi,
          `Seri ${group.prefix || 'Angka'} (${currTok.raw} → ${nextTok.raw})`,
          rangeLabel,
          `Antara ${currTok.raw} dan ${nextTok.raw}`
        );
        continue;
      }

      for (let missingNum = curr + 1; missingNum < next; missingNum++) {
        const candidate = formatSequenceNumber(group.prefix, missingNum, width);
        const normCand = normKey(candidate);

        // Skip if exists in opening balance or in earlier penjualan records
        if (openingRekapSet.has(normCand) || existingAllRekaps.has(normCand)) {
          continue;
        }

        registerGap(
          'No Rekap',
          group.divisi,
          `Seri ${group.prefix || 'Angka'} (${currTok.raw} → ${nextTok.raw})`,
          candidate,
          `Antara ${currTok.raw} dan ${nextTok.raw}`
        );
      }
    }
  });

  // --- B) Audit No Faktur per (Divisi + No Rekap + Prefix) ---
  const allFakturSetByDivisi = new Map<string, Set<string>>();
  penjualanList.forEach((inv) => {
    const divKey = normKey(inv.divisi || '-');
    const fk = normKey(inv.noFaktur || '');
    if (!fk || fk === '-') return;
    const set = allFakturSetByDivisi.get(divKey) ?? new Set<string>();
    set.add(fk);
    allFakturSetByDivisi.set(divKey, set);
  });

  interface FakturGroupEntry {
    divisi: string;
    noRekap: string;
    prefix: string;
    tokens: Map<number, ParsedSequenceToken>;
  }

  const fakturGroups = new Map<string, FakturGroupEntry>();

  auditedPenjualan.forEach((inv) => {
    const divisi = (inv.divisi || '').trim() || '-';
    const noRekap = (inv.noRekap || '').trim() || '-';
    const token = parseSequenceToken(inv.noFaktur || '');
    if (!token) return;

    const groupKey = `${normKey(divisi)}::${normKey(noRekap)}::${token.prefix.toLowerCase()}`;
    const existing = fakturGroups.get(groupKey) ?? {
      divisi,
      noRekap,
      prefix: token.prefix,
      tokens: new Map<number, ParsedSequenceToken>(),
    };
    if (!existing.tokens.has(token.num)) {
      existing.tokens.set(token.num, token);
    }
    fakturGroups.set(groupKey, existing);
  });

  fakturGroups.forEach((group) => {
    const sortedNums = Array.from(group.tokens.keys()).sort((a, b) => a - b);
    if (sortedNums.length < 2) return;

    const divKey = normKey(group.divisi);
    const existingAllFakturs = allFakturSetByDivisi.get(divKey) ?? new Set<string>();

    for (let i = 0; i < sortedNums.length - 1; i++) {
      const curr = sortedNums[i];
      const next = sortedNums[i + 1];
      const diff = next - curr;
      if (diff <= 1) continue;

      const currTok = group.tokens.get(curr)!;
      const nextTok = group.tokens.get(next)!;
      const width = Math.max(currTok.width, nextTok.width);

      if (diff - 1 > MAX_EXPANDED_GAP_ITEMS) {
        const firstMissing = formatSequenceNumber(group.prefix, curr + 1, width);
        const lastMissing = formatSequenceNumber(group.prefix, next - 1, width);
        const rangeLabel = `${firstMissing} s/d ${lastMissing} (${diff - 1} nomor)`;
        registerGap(
          'No Faktur',
          group.divisi,
          group.noRekap,
          rangeLabel,
          `Antara ${currTok.raw} dan ${nextTok.raw}`
        );
        continue;
      }

      for (let missingNum = curr + 1; missingNum < next; missingNum++) {
        const rawCandidate = formatSequenceNumber(group.prefix, missingNum, width);
        const normCand = normKey(rawCandidate);

        // Cross-check opening balance tables (skppf_faktur_pending_awal & skppf_list_kredit_awal)
        // and also full penjualan in case this invoice number exists on a different date
        if (openingFakturSet.has(normCand) || existingAllFakturs.has(normCand)) {
          continue;
        }

        const displayMissing = group.prefix ? rawCandidate : `No. ${rawCandidate}`;
        registerGap(
          'No Faktur',
          group.divisi,
          group.noRekap,
          displayMissing,
          `Antara ${currTok.raw} dan ${nextTok.raw}`
        );
      }
    }
  });

  const auditGaps = Array.from(gapMap.values()).sort((a, b) => {
    // Active unreviewed alerts first
    if (a.statusAudit !== b.statusAudit) {
      return a.statusAudit === 'Perlu Dicek' ? -1 : 1;
    }
    // No Rekap before No Faktur
    if (a.jenis !== b.jenis) {
      return a.jenis === 'No Rekap' ? -1 : 1;
    }
    const cmpDiv = a.divisi.localeCompare(b.divisi, 'id', { numeric: true });
    if (cmpDiv !== 0) return cmpDiv;
    const cmpRef = a.referensiRekap.localeCompare(b.referensiRekap, 'id', { numeric: true });
    if (cmpRef !== 0) return cmpRef;
    return a.nomorHilang.localeCompare(b.nomorHilang, 'id', { numeric: true });
  });

  let activeRekapGapCount = 0;
  let activeFakturGapCount = 0;
  let resolvedGapCount = 0;

  auditGaps.forEach((item) => {
    if (item.statusAudit === 'Perlu Dicek') {
      if (item.jenis === 'No Rekap') activeRekapGapCount += 1;
      else activeFakturGapCount += 1;
    } else {
      resolvedGapCount += 1;
    }
  });

  return {
    cutoffDate,
    evaluatedPenjualanCount: auditedPenjualan.length,
    skippedBeforeCutoffCount,

    totalPendingCount,
    totalPendingNominal,

    overduePendingItems,
    overduePendingCount,
    overduePendingNominal,

    overdueDeliveryItems,
    overdueDeliveryCount,
    overdueDeliveryNominal,

    auditGaps,
    activeGapCount: activeRekapGapCount + activeFakturGapCount,
    activeRekapGapCount,
    activeFakturGapCount,
    resolvedGapCount,

    activeKreditCount,
    activeKreditNominal,
  };
}
