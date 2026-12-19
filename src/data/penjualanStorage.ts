import { PenjualanItem, PENJUALAN_STORAGE_KEY } from '../types/penjualan';
import { appStorageGetRaw, appStorageSetRaw } from '../services/appStorage';
import { notifySkppfStorageChange } from '../services/firestoreSync';

export { PENJUALAN_STORAGE_KEY };

export const INITIAL_PENJUALAN_DATA: PenjualanItem[] = [
  {
    id: 'pj-001',
    posoMw: 'Poso',
    divisi: 'Unicharm',
    tglFaktur: '2026-12-01',
    noRekap: 'RKP-2612-001',
    noFaktur: 'FJ-UNC-2612001',
    namaToko: 'Toko Sinar Poso',
    area: 'Poso Kota',
    jumlah: 4850000,
  },
  {
    id: 'pj-002',
    posoMw: 'Poso',
    divisi: 'Mayora',
    tglFaktur: '2026-12-01',
    noRekap: 'RKP-2612-001',
    noFaktur: 'FJ-MYR-2612002',
    namaToko: 'UD. Berkah Tentena',
    area: 'Tentena',
    jumlah: 6325000,
  },
  {
    id: 'pj-003',
    posoMw: 'MW',
    divisi: 'Nestle',
    tglFaktur: '2026-12-02',
    noRekap: 'RKP-2612-002',
    noFaktur: 'FJ-NST-2612003',
    namaToko: 'Minimarket Bahodopi Mart',
    area: 'Bahodopi',
    jumlah: 11400000,
  },
  {
    id: 'pj-004',
    posoMw: 'MW',
    divisi: 'ABC',
    tglFaktur: '2026-12-02',
    noRekap: 'RKP-2612-002',
    noFaktur: 'FJ-ABC-2612004',
    namaToko: 'Toko Jaya Abadi Bungku',
    area: 'Bungku',
    jumlah: 3780000,
  },
  {
    id: 'pj-005',
    posoMw: 'Poso',
    divisi: 'Unifam',
    tglFaktur: '2026-12-02',
    noRekap: 'RKP-2612-003',
    noFaktur: 'FJ-UNF-2612005',
    namaToko: 'Kios Sumber Rezeki',
    area: 'Poso Pesisir',
    jumlah: 2460000,
  },
  {
    id: 'pj-006',
    posoMw: 'Poso',
    divisi: 'Unicharm',
    tglFaktur: '2026-12-03',
    noRekap: 'RKP-2612-004',
    noFaktur: 'FJ-UNC-2612006',
    namaToko: 'Toko Mulia Kasintuwu',
    area: 'Poso Kota',
    jumlah: 5190000,
  },
  {
    id: 'pj-007',
    posoMw: 'MW',
    divisi: 'Mayora',
    tglFaktur: '2026-12-03',
    noRekap: 'RKP-2612-004',
    noFaktur: 'FJ-MYR-2612007',
    namaToko: 'UD. Bintang Timur',
    area: 'Kolonodale',
    jumlah: 8750000,
  },
  {
    id: 'pj-008',
    posoMw: 'Poso',
    divisi: 'Nestle',
    tglFaktur: '2026-12-03',
    noRekap: 'RKP-2612-005',
    noFaktur: 'FJ-NST-2612008',
    namaToko: 'Toko Mitra Sejahtera',
    area: 'Lage',
    jumlah: 4120000,
  },
];

export function loadPenjualanFromStorage(): PenjualanItem[] {
  try {
    const raw = appStorageGetRaw(PENJUALAN_STORAGE_KEY);
    if (raw === null) {
      appStorageSetRaw(PENJUALAN_STORAGE_KEY, JSON.stringify(INITIAL_PENJUALAN_DATA));
      return INITIAL_PENJUALAN_DATA;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed;
    }
    return INITIAL_PENJUALAN_DATA;
  } catch {
    return INITIAL_PENJUALAN_DATA;
  }
}

export function savePenjualanToStorage(items: PenjualanItem[]): void {
  try {
    appStorageSetRaw(PENJUALAN_STORAGE_KEY, JSON.stringify(items));
    notifySkppfStorageChange(PENJUALAN_STORAGE_KEY);
  } catch {
    // Ignore storage serialization errors cleanly
  }
}
