import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  FileSpreadsheet,
  FileText,
  Package,
  RotateCcw,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import {
  PageSizeOption,
  paginateItems,
  TablePagination,
} from '../../components/TablePagination';
import { loadDeliveryFromStorage } from '../../data/deliveryStorage';
import { loadPenjualanFromStorage } from '../../data/penjualanStorage';
import { loadSetoranPengantaranFromStorage } from '../../data/setoranPengantaranStorage';
import { loadTandaTerimaFromStorage } from '../../data/tandaTerimaStorage';
import { DeliveryItem } from '../../types/delivery';
import { PenjualanItem } from '../../types/penjualan';
import { SetoranPengantaranItem } from '../../types/setoranPengantaran';
import { TandaTerimaItem } from '../../types/tandaTerima';
import {
  exportLaporanPemuatanToExcel,
  LaporanPemuatanExportRow,
} from '../../utils/excelExports';
import { formatDateDDMMYYYY, formatNominal, toCleanNumber } from '../../utils/format';

interface PemuatanReportRow extends LaporanPemuatanExportRow {
  id: string;
  rawDTeam: string;
  rit: string;
}

function normalizeDateKey(raw?: string | null): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  const isoPrefix = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (isoPrefix) {
    return `${isoPrefix[1]}-${isoPrefix[2].padStart(2, '0')}-${isoPrefix[3].padStart(2, '0')}`;
  }
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return s;
}

function cleanText(raw?: string | null): string {
  const s = (raw ?? '').trim();
  return !s || s === '-' ? '' : s;
}

function formatDTeamWithRit(dTeam: string, rit: string): string {
  const cleanTeam = cleanText(dTeam);
  const cleanRit = cleanText(rit);
  if (cleanTeam && cleanRit) {
    if (cleanTeam.toLowerCase().includes(cleanRit.toLowerCase())) {
      return cleanTeam;
    }
    return `${cleanTeam} (${cleanRit})`;
  }
  if (cleanTeam) return cleanTeam;
  if (cleanRit) return cleanRit;
  return '-';
}

function buildPemuatanRows(
  deliveries: DeliveryItem[],
  penjualanList: PenjualanItem[],
  tandaTerimaList: TandaTerimaItem[],
  setoranList: SetoranPengantaranItem[]
): PemuatanReportRow[] {
  const penjualanById = new Map<string, PenjualanItem>();
  const penjualanByFaktur = new Map<string, PenjualanItem>();
  const areaByToko = new Map<string, string>();

  penjualanList.forEach((p) => {
    if (p.id) penjualanById.set(p.id, p);
    const fKey = cleanText(p.noFaktur).toLowerCase();
    if (fKey && !penjualanByFaktur.has(fKey)) {
      penjualanByFaktur.set(fKey, p);
    }
    const tokoKey = cleanText(p.namaToko).toLowerCase();
    const areaVal = cleanText(p.area);
    if (tokoKey && areaVal && !areaByToko.has(tokoKey)) {
      areaByToko.set(tokoKey, areaVal);
    }
  });

  const ttById = new Map<string, TandaTerimaItem>();
  const ttByFaktur = new Map<string, TandaTerimaItem>();
  tandaTerimaList.forEach((tt) => {
    if (tt.id) ttById.set(tt.id, tt);
    const fKey = cleanText(tt.noFaktur).toLowerCase();
    if (fKey && !ttByFaktur.has(fKey)) {
      ttByFaktur.set(fKey, tt);
    }
    const tokoKey = cleanText(tt.namaToko).toLowerCase();
    const areaVal = cleanText(tt.area);
    if (tokoKey && areaVal && !areaByToko.has(tokoKey)) {
      areaByToko.set(tokoKey, areaVal);
    }
  });

  const setoranByDeliveryId = new Map<string, SetoranPengantaranItem>();
  setoranList.forEach((sp) => {
    if (sp.deliveryId && !setoranByDeliveryId.has(sp.deliveryId)) {
      setoranByDeliveryId.set(sp.deliveryId, sp);
    }
  });

  const rows: PemuatanReportRow[] = deliveries.map((dlv, idx) => {
    const fKey = cleanText(dlv.noFaktur).toLowerCase();
    const matchedPenjualan =
      (dlv.penjualanId ? penjualanById.get(dlv.penjualanId) : undefined) ??
      (fKey ? penjualanByFaktur.get(fKey) : undefined);
    const matchedTT =
      (dlv.tandaTerimaId ? ttById.get(dlv.tandaTerimaId) : undefined) ??
      (fKey ? ttByFaktur.get(fKey) : undefined);
    const matchedSetoran = dlv.id ? setoranByDeliveryId.get(dlv.id) : undefined;

    const namaToko =
      cleanText(dlv.namaToko) ||
      cleanText(matchedPenjualan?.namaToko) ||
      cleanText(matchedTT?.namaToko) ||
      '-';
    const tokoKey = namaToko !== '-' ? namaToko.toLowerCase() : '';

    const divisi =
      cleanText(dlv.divisi) ||
      cleanText(matchedPenjualan?.divisi) ||
      cleanText(matchedTT?.divisi) ||
      cleanText(matchedSetoran?.divisi) ||
      '-';

    const area =
      cleanText(dlv.area) ||
      cleanText(matchedPenjualan?.area) ||
      cleanText(matchedTT?.area) ||
      (tokoKey ? areaByToko.get(tokoKey) || '' : '') ||
      '-';

    const rawDTeam = cleanText(dlv.dTeam) || '-';
    const rit = cleanText(dlv.rit);
    const dTeamDisplay = formatDTeamWithRit(dlv.dTeam || '', dlv.rit || '');

    const noRekap =
      cleanText(dlv.noRekap) ||
      cleanText(matchedPenjualan?.noRekap) ||
      cleanText(matchedTT?.noRekap) ||
      '-';

    const noFaktur = cleanText(dlv.noFaktur) || '-';
    const pic = cleanText(dlv.pic) || '-';

    // Preserve 0 for merged deliveries; otherwise use clean delivery jumlah
    const jumlah = dlv.is_merged_delivery
      ? 0
      : toCleanNumber(dlv.jumlah ?? matchedPenjualan?.jumlah ?? 0);

    // Combine Keterangan from delivery notes / barang dikirim / fallback catatan faktur
    const noteParts: string[] = [];
    const dlvKet = cleanText(dlv.keterangan);
    const ketBarang = cleanText(dlv.ketBarangDikirim);
    const ketPending = cleanText(matchedSetoran?.ketPending);
    const ttKet = cleanText(matchedTT?.keterangan);

    if (dlvKet) noteParts.push(dlvKet);
    if (ketBarang && !dlvKet.toLowerCase().includes(ketBarang.toLowerCase())) {
      noteParts.push(ketBarang);
    }
    if (noteParts.length === 0) {
      if (ketPending) noteParts.push(ketPending);
      else if (ttKet) noteParts.push(ttKet);
    }

    const keterangan = noteParts.length > 0 ? noteParts.join(' · ') : '-';

    return {
      id: dlv.id || `pmt-${idx}`,
      tglMuat: normalizeDateKey(dlv.tglMuat),
      divisi,
      pic,
      rawDTeam,
      rit,
      dTeamDisplay,
      noRekap,
      noFaktur,
      namaToko,
      area,
      jumlah,
      keterangan,
    };
  });

  // Sort newest Tgl Muat first, then Divisi, PIC, No Rekap, No Faktur
  rows.sort((a, b) => {
    const dateCmp = b.tglMuat.localeCompare(a.tglMuat);
    if (dateCmp !== 0) return dateCmp;
    const divCmp = a.divisi.localeCompare(b.divisi, 'id');
    if (divCmp !== 0) return divCmp;
    const picCmp = a.pic.localeCompare(b.pic, 'id');
    if (picCmp !== 0) return picCmp;
    const rkpCmp = a.noRekap.localeCompare(b.noRekap, 'id', { numeric: true });
    if (rkpCmp !== 0) return rkpCmp;
    return a.noFaktur.localeCompare(b.noFaktur, 'id', { numeric: true });
  });

  return rows;
}

function loadAllPemuatanData(): PemuatanReportRow[] {
  return buildPemuatanRows(
    loadDeliveryFromStorage(),
    loadPenjualanFromStorage(),
    loadTandaTerimaFromStorage(),
    loadSetoranPengantaranFromStorage()
  );
}

export function LaporanPemuatanModule() {
  const [allRows, setAllRows] = useState<PemuatanReportRow[]>(() => loadAllPemuatanData());

  // Filter states
  const [tglMuatStart, setTglMuatStart] = useState('');
  const [tglMuatEnd, setTglMuatEnd] = useState('');
  const [selectedDivisi, setSelectedDivisi] = useState('');
  const [selectedPic, setSelectedPic] = useState('');
  const [selectedDTeam, setSelectedDTeam] = useState('');
  const [selectedArea, setSelectedArea] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSizeOption>(25);

  const [notice, setNotice] = useState<string | null>(null);

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((curr) => (curr === message ? null : curr));
    }, 3200);
  };

  // Step 1: Filter rows by active Tgl Muat (Dari - S/d) range first
  const dateFilteredRows = useMemo(() => {
    return allRows.filter((row) => {
      if (tglMuatStart && (!row.tglMuat || row.tglMuat < tglMuatStart)) return false;
      if (tglMuatEnd && (!row.tglMuat || row.tglMuat > tglMuatEnd)) return false;
      return true;
    });
  }, [allRows, tglMuatStart, tglMuatEnd]);

  // Step 2: Build Divisi, PIC, and Area options strictly from dateFilteredRows (sorted A-Z)
  const { divisiOptions, picOptions, areaOptions } = useMemo(() => {
    const divMap = new Map<string, string>();
    const picMap = new Map<string, string>();
    const areaMap = new Map<string, string>();

    dateFilteredRows.forEach((row) => {
      if (row.divisi && row.divisi !== '-') {
        const key = row.divisi.trim().toLowerCase();
        if (!divMap.has(key)) divMap.set(key, row.divisi.trim());
      }
      if (row.pic && row.pic !== '-') {
        const key = row.pic.trim().toLowerCase();
        if (!picMap.has(key)) picMap.set(key, row.pic.trim());
      }
      if (row.area && row.area !== '-') {
        const key = row.area.trim().toLowerCase();
        if (!areaMap.has(key)) areaMap.set(key, row.area.trim());
      }
    });

    const sortId = (a: string, b: string) => a.localeCompare(b, 'id', { sensitivity: 'base' });
    return {
      divisiOptions: Array.from(divMap.values()).sort(sortId),
      picOptions: Array.from(picMap.values()).sort(sortId),
      areaOptions: Array.from(areaMap.values()).sort(sortId),
    };
  }, [dateFilteredRows]);

  // Resolve effective Divisi, PIC, Area so stale selections never yield empty frames
  const effectiveDivisi = useMemo(() => {
    if (!selectedDivisi) return '';
    const norm = selectedDivisi.trim().toLowerCase();
    return divisiOptions.find((opt) => opt.toLowerCase() === norm) ?? '';
  }, [selectedDivisi, divisiOptions]);

  const effectivePic = useMemo(() => {
    if (!selectedPic) return '';
    const norm = selectedPic.trim().toLowerCase();
    return picOptions.find((opt) => opt.toLowerCase() === norm) ?? '';
  }, [selectedPic, picOptions]);

  const effectiveArea = useMemo(() => {
    if (!selectedArea) return '';
    const norm = selectedArea.trim().toLowerCase();
    return areaOptions.find((opt) => opt.toLowerCase() === norm) ?? '';
  }, [selectedArea, areaOptions]);

  // Step 3: Build D Team options from dateFilteredRows (and narrow by active PIC if selected)
  const dTeamOptions = useMemo(() => {
    const teamMap = new Map<string, string>();
    const normPic = effectivePic.trim().toLowerCase();

    dateFilteredRows.forEach((row) => {
      if (normPic && row.pic.trim().toLowerCase() !== normPic) return;
      if (row.rawDTeam && row.rawDTeam !== '-') {
        const key = row.rawDTeam.trim().toLowerCase();
        if (!teamMap.has(key)) teamMap.set(key, row.rawDTeam.trim());
      }
    });

    return Array.from(teamMap.values()).sort((a, b) =>
      a.localeCompare(b, 'id', { sensitivity: 'base' })
    );
  }, [dateFilteredRows, effectivePic]);

  const effectiveDTeam = useMemo(() => {
    if (!selectedDTeam) return '';
    const norm = selectedDTeam.trim().toLowerCase();
    return dTeamOptions.find((opt) => opt.toLowerCase() === norm) ?? '';
  }, [selectedDTeam, dTeamOptions]);

  // Step 4: Auto-reset any dropdown filter whose value no longer exists in the active date/PIC options
  useEffect(() => {
    if (selectedDivisi && !effectiveDivisi) {
      setSelectedDivisi('');
    }
  }, [selectedDivisi, effectiveDivisi]);

  useEffect(() => {
    if (selectedPic && !effectivePic) {
      setSelectedPic('');
    }
  }, [selectedPic, effectivePic]);

  useEffect(() => {
    if (selectedDTeam && !effectiveDTeam) {
      setSelectedDTeam('');
    }
  }, [selectedDTeam, effectiveDTeam]);

  useEffect(() => {
    if (selectedArea && !effectiveArea) {
      setSelectedArea('');
    }
  }, [selectedArea, effectiveArea]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const normDiv = effectiveDivisi.trim().toLowerCase();
    const normPic = effectivePic.trim().toLowerCase();
    const normTeam = effectiveDTeam.trim().toLowerCase();
    const normArea = effectiveArea.trim().toLowerCase();

    return dateFilteredRows.filter((row) => {
      if (normDiv && row.divisi.trim().toLowerCase() !== normDiv) return false;
      if (normPic && row.pic.trim().toLowerCase() !== normPic) return false;
      if (normTeam && row.rawDTeam.trim().toLowerCase() !== normTeam) return false;
      if (normArea && row.area.trim().toLowerCase() !== normArea) return false;

      if (q) {
        const matches =
          row.noRekap.toLowerCase().includes(q) ||
          row.noFaktur.toLowerCase().includes(q) ||
          row.namaToko.toLowerCase().includes(q) ||
          row.keterangan.toLowerCase().includes(q) ||
          row.divisi.toLowerCase().includes(q) ||
          row.pic.toLowerCase().includes(q) ||
          row.dTeamDisplay.toLowerCase().includes(q) ||
          row.area.toLowerCase().includes(q);
        if (!matches) return false;
      }

      return true;
    });
  }, [
    dateFilteredRows,
    effectiveDivisi,
    effectivePic,
    effectiveDTeam,
    effectiveArea,
    searchQuery,
  ]);

  const paginatedRows = useMemo(
    () => paginateItems(filteredRows, currentPage, pageSize),
    [filteredRows, currentPage, pageSize]
  );

  // Summary metrics
  const { totalNominal, uniqueRekapCount } = useMemo(() => {
    let nominal = 0;
    const rekapSet = new Set<string>();
    filteredRows.forEach((row) => {
      nominal += toCleanNumber(row.jumlah);
      const rkp = cleanText(row.noRekap).toLowerCase();
      if (rkp) rekapSet.add(rkp);
    });
    return {
      totalNominal: nominal,
      uniqueRekapCount: rekapSet.size,
    };
  }, [filteredRows]);

  const hasActiveFilter = Boolean(
    tglMuatStart ||
      tglMuatEnd ||
      effectiveDivisi ||
      effectivePic ||
      effectiveDTeam ||
      effectiveArea ||
      searchQuery.trim()
  );

  const handleSearchRefresh = () => {
    const fresh = loadAllPemuatanData();
    setAllRows(fresh);
    setCurrentPage(1);
    triggerNotice(`Data pemuatan diperbarui (${fresh.length} total faktur termuat).`);
  };

  const handleResetFilters = () => {
    setTglMuatStart('');
    setTglMuatEnd('');
    setSelectedDivisi('');
    setSelectedPic('');
    setSelectedDTeam('');
    setSelectedArea('');
    setSearchQuery('');
    setCurrentPage(1);
  };

  const handleExportExcel = () => {
    exportLaporanPemuatanToExcel(filteredRows, {
      tglMuatStart,
      tglMuatEnd,
      divisi: effectiveDivisi,
      pic: effectivePic,
      dTeam: effectiveDTeam,
      area: effectiveArea,
      searchQuery,
    });
    triggerNotice(`${filteredRows.length} baris Laporan Pemuatan berhasil diekspor ke Excel (.xlsx).`);
  };

  return (
    <div className="flex flex-col flex-1 min-h-full w-full max-w-full overflow-x-hidden">
      {/* Header Judul Halaman */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">Laporan Pemuatan</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Seluruh rincian faktur/muatan Delivery (sudah maupun belum disetor)
          </p>
        </div>

        {notice && (
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <Check className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* Konten Utama */}
      <div className="flex-1 flex flex-col min-h-0 min-w-0 w-full px-5 sm:px-6 py-4 space-y-3.5">
        {/* Bilah Filter Pencarian Ringkas */}
        <section className="border border-slate-200 rounded-md bg-slate-50/70 p-3.5 space-y-2.5 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-2.5">
            {/* Rentang Tgl Muat (Dari - S/d) */}
            <div className="sm:col-span-2 lg:col-span-2 xl:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Tgl Muat (Dari – S/d)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={tglMuatStart}
                  onChange={(e) => {
                    setTglMuatStart(e.target.value);
                    setCurrentPage(1);
                  }}
                  aria-label="Tgl Muat Dari"
                  className="w-full min-w-0 px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
                <span className="text-xs text-slate-500 shrink-0">S/d</span>
                <input
                  type="date"
                  value={tglMuatEnd}
                  onChange={(e) => {
                    setTglMuatEnd(e.target.value);
                    setCurrentPage(1);
                  }}
                  aria-label="Tgl Muat Sampai"
                  className="w-full min-w-0 px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
              </div>
            </div>

            {/* Dropdown Divisi */}
            <div>
              <label
                htmlFor="lp-divisi"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Divisi
              </label>
              <select
                id="lp-divisi"
                value={effectiveDivisi}
                onChange={(e) => {
                  setSelectedDivisi(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="">Semua Divisi</option>
                {divisiOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            {/* Dropdown PIC */}
            <div>
              <label
                htmlFor="lp-pic"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                PIC
              </label>
              <select
                id="lp-pic"
                value={effectivePic}
                onChange={(e) => {
                  setSelectedPic(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="">Semua PIC</option>
                {picOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            {/* Dropdown D Team */}
            <div>
              <label
                htmlFor="lp-dteam"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                D Team
              </label>
              <select
                id="lp-dteam"
                value={effectiveDTeam}
                onChange={(e) => {
                  setSelectedDTeam(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="">Semua D Team</option>
                {dTeamOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            {/* Dropdown Area */}
            <div>
              <label
                htmlFor="lp-area"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Area
              </label>
              <select
                id="lp-area"
                value={effectiveArea}
                onChange={(e) => {
                  setSelectedArea(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="">Semua Area</option>
                {areaOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Baris Pencarian Cepat + Search + Reset Filter */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSearchRefresh();
                }}
                placeholder="Cari No Rekap / No Faktur / Nama Toko / Keterangan"
                aria-label="Cari No Rekap, No Faktur, Nama Toko, atau Keterangan"
                className="w-full pl-9 pr-8 py-1.5 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCurrentPage(1);
                  }}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSearchRefresh}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
                Search
              </button>

              <button
                type="button"
                onClick={handleResetFilters}
                disabled={!hasActiveFilter}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:text-slate-400 disabled:hover:bg-white disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Filter
              </button>
            </div>
          </div>
        </section>

        {/* Ringkasan Singkat di Atas Tabel */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 shrink-0">
          <div className="px-4 py-3 rounded-md border border-slate-200 bg-white flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Total Muatan
              </div>
              <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                {formatNominal(filteredRows.length)}{' '}
                <span className="text-xs font-medium text-slate-500">faktur</span>
              </div>
            </div>
            <div className="w-9 h-9 rounded-md bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
              <Package className="w-4 h-4" />
            </div>
          </div>

          <div className="px-4 py-3 rounded-md border border-slate-200 bg-white flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Total Rekap Unik
              </div>
              <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                {formatNominal(uniqueRekapCount)}{' '}
                <span className="text-xs font-medium text-slate-500">rekap</span>
              </div>
            </div>
            <div className="w-9 h-9 rounded-md bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" />
            </div>
          </div>

          <div className="px-4 py-3 rounded-md border border-slate-200 bg-white flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Total Nominal Muatan
              </div>
              <div className="text-lg font-bold text-slate-950 font-mono tabular-nums mt-0.5 truncate">
                Rp {formatNominal(totalNominal)}
              </div>
            </div>
            <div className="w-9 h-9 rounded-md bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4" />
            </div>
          </div>
        </div>

        {/* Bilah Aksi Tabel (Kiri: Info Jumlah | Kanan: Tombol Export Hijau) */}
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="text-xs text-slate-600 tabular-nums">
            Menampilkan <strong className="text-slate-900">{filteredRows.length}</strong> dari{' '}
            <strong className="text-slate-900">{allRows.length}</strong> faktur muatan
            {hasActiveFilter ? ' (terfilter)' : ''}
          </div>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredRows.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export
          </button>
        </div>

        {/* Tabel Rincian Laporan Pemuatan (10 Kolom + Baris Total) */}
        <div className="flex-1 min-h-[380px] w-full max-w-full border border-slate-300 rounded-md overflow-x-auto overflow-y-auto bg-white">
          <table className="w-max min-w-full text-sm border-collapse">
            <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
              <tr className="text-xs font-semibold">
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[108px]">
                  Tgl Muat
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[110px]">
                  Divisi
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[140px]">
                  PIC
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[170px]">
                  D Team
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[130px]">
                  No Rekap
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[180px]">
                  No Faktur
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[240px]">
                  Nama Toko
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap min-w-[130px]">
                  Area
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap min-w-[140px]">
                  Jumlah
                </th>
                <th className="px-3 py-2.5 text-left whitespace-nowrap min-w-[220px]">
                  Keterangan
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 text-[13px]">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-6 py-14 text-center text-slate-500">
                    <Package className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                    <p className="text-sm font-medium text-slate-700 mb-1">
                      {hasActiveFilter
                        ? 'Tidak ada data pemuatan yang sesuai dengan filter.'
                        : 'Belum ada data muatan Delivery.'}
                    </p>
                    <p className="text-xs text-slate-500">
                      {hasActiveFilter
                        ? 'Ubah rentang tanggal atau kriteria filter untuk melihat muatan lainnya.'
                        : 'Tambahkan atau import data di menu Delivery agar rincian pemuatan tampil di sini.'}
                    </p>
                  </td>
                </tr>
              ) : (
                paginatedRows.map((row, idx) => (
                  <tr
                    key={row.id}
                    className={`${
                      idx % 2 === 1
                        ? 'bg-slate-50/50 hover:bg-blue-50/40'
                        : 'bg-white hover:bg-blue-50/40'
                    } transition-colors`}
                  >
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {row.tglMuat ? formatDateDDMMYYYY(row.tglMuat) : '-'}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                      {row.divisi}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                      {row.pic}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-800">
                      {row.dTeamDisplay}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                      {row.noRekap}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 min-w-[180px] whitespace-nowrap font-mono font-semibold text-slate-900">
                      {row.noFaktur}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 min-w-[240px] whitespace-nowrap font-medium text-slate-900">
                      {row.namaToko}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 whitespace-nowrap text-slate-700">
                      {row.area}
                    </td>
                    <td className="px-3 py-2 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-semibold text-slate-900">
                      {formatNominal(row.jumlah)}
                    </td>
                    <td className="px-3 py-2 min-w-[220px] whitespace-nowrap text-slate-700">
                      {row.keterangan}
                    </td>
                  </tr>
                ))
              )}
            </tbody>

            <tfoot className="bg-slate-100 sticky bottom-0 border-t-2 border-slate-300">
              <tr className="text-xs sm:text-sm font-bold text-slate-900">
                <td colSpan={8} className="px-3 py-2.5 text-right border-r border-slate-200">
                  Total ({filteredRows.length} faktur)
                </td>
                <td className="px-3 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums whitespace-nowrap text-slate-950">
                  {formatNominal(totalNominal)}
                </td>
                <td className="px-3 py-2.5" />
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Pagination */}
        <TablePagination
          totalItems={filteredRows.length}
          currentPage={currentPage}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setCurrentPage(1);
          }}
        />
      </div>
    </div>
  );
}
