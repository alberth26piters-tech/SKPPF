import {
  FAKTUR_PENDING_AWAL_STORAGE_KEY,
  LIST_KREDIT_AWAL_STORAGE_KEY,
} from '../utils/laporanLK';
import { appStorageGetRaw, appStorageSetRaw } from '../services/appStorage';
import { notifySkppfStorageChange } from '../services/firestoreSync';

export interface OpeningPendingItem {
  id: string;
  posoMw: string;
  divisi: string;
  tglFaktur: string;
  tglSetor: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  jumlah: number;
  keteranganPending: string;
  keteranganBarang: string;
  ketJumlahPending: string;
  status: 'Masih Pending' | 'Selesai';
  source: 'Saldo Awal';
  import_batch_id?: string;
  saldoAwalPeriode?: string;
  tutupBukuAt?: string;
}

export interface OpeningKreditItem {
  id: string;
  tglKredit: string;
  tglSetor: string;
  pic: string;
  posoMw: string;
  divisi: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  area: string;
  jumlah: number;
  keterangan: string;
  source: 'Saldo Awal';
  import_batch_id?: string;
  saldoAwalPeriode?: string;
  tutupBukuAt?: string;
}

export function loadOpeningPendingItems(): OpeningPendingItem[] {
  try {
    const raw = appStorageGetRaw(FAKTUR_PENDING_AWAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const result: OpeningPendingItem[] = [];
    parsed.forEach((entry: unknown, idx: number) => {
      if (!entry || typeof entry !== 'object') return;
      const r = entry as Record<string, unknown>;
      const noFaktur = String(r.noFaktur ?? '').trim();
      if (!noFaktur || noFaktur === '-') return;

      const tglFaktur = String(r.tglFaktur ?? r.tglSetor ?? '').trim();
      const tglSetor = String(r.tglSetor ?? r.tglFaktur ?? '').trim();
      const jumlahRaw = r.jumlah ?? r.jumlahPending ?? r.nominal ?? 0;

      result.push({
        id: String(r.id ?? `fpa_${idx}`),
        posoMw: String(r.posoMw ?? r.wilayah ?? '').trim(),
        divisi: String(r.divisi ?? '').trim() || '-',
        tglFaktur,
        tglSetor,
        noRekap: String(r.noRekap ?? '').trim(),
        noFaktur,
        namaToko: String(r.namaToko ?? '').trim() || '-',
        area: String(r.area ?? '').trim() || '-',
        jumlah: Math.max(0, Number(jumlahRaw) || 0),
        keteranganPending: String(r.keteranganPending ?? r.ketPending ?? '').trim(),
        keteranganBarang: String(r.keteranganBarang ?? '').trim(),
        ketJumlahPending: String(r.ketJumlahPending ?? '').trim(),
        status: String(r.status ?? '').trim() === 'Selesai' ? 'Selesai' : 'Masih Pending',
        source: 'Saldo Awal',
        import_batch_id: r.import_batch_id ? String(r.import_batch_id).trim() : undefined,
        saldoAwalPeriode:
          typeof r.saldoAwalPeriode === 'string' && r.saldoAwalPeriode.trim()
            ? r.saldoAwalPeriode.trim()
            : undefined,
        tutupBukuAt:
          typeof r.tutupBukuAt === 'string' && r.tutupBukuAt.trim()
            ? r.tutupBukuAt.trim()
            : undefined,
      });
    });

    return result;
  } catch {
    return [];
  }
}

export function saveOpeningPendingItems(items: OpeningPendingItem[]): void {
  try {
    appStorageSetRaw(FAKTUR_PENDING_AWAL_STORAGE_KEY, JSON.stringify(items));
    notifySkppfStorageChange(FAKTUR_PENDING_AWAL_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}

export function updateOpeningPendingItem(
  id: string,
  patch: Partial<
    Pick<
      OpeningPendingItem,
      'keteranganPending' | 'keteranganBarang' | 'ketJumlahPending' | 'status'
    >
  >
): OpeningPendingItem[] {
  const existing = loadOpeningPendingItems();
  const next = existing.map((item) => (item.id === id ? { ...item, ...patch } : item));
  saveOpeningPendingItems(next);
  return next;
}

export function deleteOpeningPendingItem(id: string): OpeningPendingItem[] {
  const existing = loadOpeningPendingItems();
  const next = existing.filter((item) => item.id !== id);
  saveOpeningPendingItems(next);
  return next;
}

export function loadOpeningKreditItems(): OpeningKreditItem[] {
  try {
    const raw = appStorageGetRaw(LIST_KREDIT_AWAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const result: OpeningKreditItem[] = [];
    parsed.forEach((entry: unknown, idx: number) => {
      if (!entry || typeof entry !== 'object') return;
      const r = entry as Record<string, unknown>;
      const noFaktur = String(r.noFaktur ?? '').trim();
      if (!noFaktur || noFaktur === '-') return;

      const tglKredit = String(r.tglKredit ?? r.tglSetor ?? r.tglFaktur ?? '').trim();
      const jumlahRaw = r.jumlah ?? r.jumlahKredit ?? r.sisaKredit ?? r.nominal ?? 0;

      result.push({
        id: String(r.id ?? `lka_${idx}`),
        tglKredit,
        tglSetor: tglKredit,
        pic: String(r.pic ?? '').trim() || 'Saldo Awal',
        posoMw: String(r.posoMw ?? r.wilayah ?? '').trim(),
        divisi: String(r.divisi ?? '').trim() || '-',
        noRekap: String(r.noRekap ?? '').trim(),
        noFaktur,
        namaToko: String(r.namaToko ?? '').trim() || '-',
        area: String(r.area ?? '').trim(),
        jumlah: Math.max(0, Number(jumlahRaw) || 0),
        keterangan: String(r.keterangan ?? r.ketPending ?? '').trim(),
        source: 'Saldo Awal',
        import_batch_id: r.import_batch_id ? String(r.import_batch_id).trim() : undefined,
        saldoAwalPeriode:
          typeof r.saldoAwalPeriode === 'string' && r.saldoAwalPeriode.trim()
            ? r.saldoAwalPeriode.trim()
            : undefined,
        tutupBukuAt:
          typeof r.tutupBukuAt === 'string' && r.tutupBukuAt.trim()
            ? r.tutupBukuAt.trim()
            : undefined,
      });
    });

    return result;
  } catch {
    return [];
  }
}

export function saveOpeningKreditItems(items: OpeningKreditItem[]): void {
  try {
    appStorageSetRaw(LIST_KREDIT_AWAL_STORAGE_KEY, JSON.stringify(items));
    notifySkppfStorageChange(LIST_KREDIT_AWAL_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}

export function deleteOpeningKreditItem(id: string): OpeningKreditItem[] {
  const existing = loadOpeningKreditItems();
  const next = existing.filter((item) => item.id !== id);
  saveOpeningKreditItems(next);
  return next;
}
