import {
  PENERIMAAN_LAINNYA_STORAGE_KEY,
  PenerimaanLainnyaItem,
  PENGELUARAN_STORAGE_KEY,
  PengeluaranItem,
} from '../types/kasTransaksi';
import { appStorageGetRaw, appStorageSetRaw } from '../services/appStorage';
import { notifySkppfStorageChange } from '../services/firestoreSync';

function normalizePenerimaanRecord(raw: unknown, index: number): PenerimaanLainnyaItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const tglRaw = obj.tglSetor ?? obj.tanggal ?? obj.tglTransaksi ?? obj.tgl ?? '';
  const divisiRaw = obj.divisi ?? '';
  const ketRaw = obj.keterangan ?? obj.deskripsi ?? obj.uraian ?? obj.kategori ?? '';
  const kasRaw = obj.kas ?? obj.posKas ?? '';

  let tunai = Math.max(0, Math.round(Number(obj.tunai) || 0));
  const transfer = Math.max(0, Math.round(Number(obj.transfer) || 0));
  const cek = Math.max(0, Math.round(Number(obj.cek) || 0));

  // Backward-compatible fallback if a legacy record stored only jumlah/nominal
  if (tunai === 0 && transfer === 0 && cek === 0) {
    const legacyJumlah = Math.max(0, Math.round(Number(obj.jumlah ?? obj.nominal ?? 0) || 0));
    if (legacyJumlah > 0) {
      tunai = legacyJumlah;
    }
  }

  const divisi = typeof divisiRaw === 'string' ? divisiRaw.trim() : '';

  return {
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id : `pl-${index}`,
    tglSetor: typeof tglRaw === 'string' ? tglRaw.trim() : '',
    ...(divisi ? { divisi } : {}),
    keterangan: typeof ketRaw === 'string' ? ketRaw.trim() : '',
    tunai,
    transfer,
    cek,
    kas: typeof kasRaw === 'string' ? kasRaw.trim() : '',
  };
}

function normalizePengeluaranRecord(raw: unknown, index: number): PengeluaranItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const tglRaw = obj.tglSetor ?? obj.tanggal ?? obj.tglTransaksi ?? obj.tgl ?? '';
  const ketRaw = obj.keterangan ?? obj.deskripsi ?? obj.uraian ?? obj.kategori ?? '';
  const kasRaw = obj.kas ?? obj.posKas ?? '';
  const jumlah = Math.max(0, Math.round(Number(obj.jumlah ?? obj.nominal ?? obj.total ?? 0) || 0));

  return {
    id: typeof obj.id === 'string' && obj.id.trim() ? obj.id : `pg-${index}`,
    tglSetor: typeof tglRaw === 'string' ? tglRaw.trim() : '',
    keterangan: typeof ketRaw === 'string' ? ketRaw.trim() : '',
    jumlah,
    kas: typeof kasRaw === 'string' ? kasRaw.trim() : '',
  };
}

export function loadPenerimaanLainnyaFromStorage(): PenerimaanLainnyaItem[] {
  try {
    const raw = appStorageGetRaw(PENERIMAAN_LAINNYA_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item, idx) => normalizePenerimaanRecord(item, idx))
      .filter((item): item is PenerimaanLainnyaItem => item !== null);
  } catch {
    return [];
  }
}

export function savePenerimaanLainnyaToStorage(items: PenerimaanLainnyaItem[]): void {
  try {
    appStorageSetRaw(PENERIMAAN_LAINNYA_STORAGE_KEY, JSON.stringify(items));
    notifySkppfStorageChange(PENERIMAAN_LAINNYA_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}

export function loadPengeluaranFromStorage(): PengeluaranItem[] {
  try {
    const raw = appStorageGetRaw(PENGELUARAN_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item, idx) => normalizePengeluaranRecord(item, idx))
      .filter((item): item is PengeluaranItem => item !== null);
  } catch {
    return [];
  }
}

export function savePengeluaranToStorage(items: PengeluaranItem[]): void {
  try {
    appStorageSetRaw(PENGELUARAN_STORAGE_KEY, JSON.stringify(items));
    notifySkppfStorageChange(PENGELUARAN_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}
