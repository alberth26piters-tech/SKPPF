import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  RotateCcw,
  Save,
  Search,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { removeAuditNote, upsertAuditNote } from '../../data/auditStorage';
import { AuditGapItem } from '../../types/audit';
import { exportAuditNomorLoncatToExcel } from '../../utils/excelExports';
import { formatDateDDMMYYYY } from '../../utils/format';

type ModalFilterTab = 'Perlu Dicek' | 'Case Khusus' | 'Semua';

interface AuditNomorModalProps {
  isOpen: boolean;
  onClose: () => void;
  gaps: AuditGapItem[];
  cutoffDate: string;
  onNotesUpdated: () => void;
}

export function AuditNomorModal({
  isOpen,
  onClose,
  gaps,
  cutoffDate,
  onNotesUpdated,
}: AuditNomorModalProps) {
  const { canEditOperational, canDeleteData } = useAuth();
  const [activeTab, setActiveTab] = useState<ModalFilterTab>('Perlu Dicek');
  const [searchQuery, setSearchQuery] = useState('');
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  // Sync draft inputs whenever modal opens or gaps list refreshes
  useEffect(() => {
    if (!isOpen) return;
    setDraftNotes((prev) => {
      const next: Record<string, string> = {};
      gaps.forEach((gap) => {
        next[gap.key] = prev[gap.key] !== undefined ? prev[gap.key] : gap.keterangan;
      });
      return next;
    });
  }, [isOpen, gaps]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const counts = useMemo(() => {
    let perluDicek = 0;
    let caseKhusus = 0;
    gaps.forEach((g) => {
      if (g.statusAudit === 'Perlu Dicek') perluDicek += 1;
      else caseKhusus += 1;
    });
    return {
      perluDicek,
      caseKhusus,
      semua: gaps.length,
    };
  }, [gaps]);

  const filteredGaps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return gaps.filter((item) => {
      if (activeTab === 'Perlu Dicek' && item.statusAudit !== 'Perlu Dicek') {
        return false;
      }
      if (activeTab === 'Case Khusus' && item.statusAudit !== 'Case Khusus / Valid') {
        return false;
      }
      if (q) {
        const matches =
          item.jenis.toLowerCase().includes(q) ||
          item.divisi.toLowerCase().includes(q) ||
          item.referensiRekap.toLowerCase().includes(q) ||
          item.nomorHilang.toLowerCase().includes(q) ||
          item.keterangan.toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [gaps, activeTab, searchQuery]);

  if (!isOpen) return null;

  const triggerNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
    }, 3000);
  };

  const handleSaveNote = (item: AuditGapItem) => {
    if (!canEditOperational) return;
    const noteText = (draftNotes[item.key] ?? item.keterangan ?? '').trim();
    if (!noteText) {
      setRowError((prev) => ({
        ...prev,
        [item.key]: 'Isi keterangan case khusus terlebih dahulu.',
      }));
      return;
    }

    setRowError((prev) => {
      const next = { ...prev };
      delete next[item.key];
      return next;
    });

    upsertAuditNote({
      key: item.key,
      jenis: item.jenis,
      divisi: item.divisi,
      referensiRekap: item.referensiRekap,
      nomorHilang: item.nomorHilang,
      keterangan: noteText,
      updatedAt: new Date().toISOString(),
    });

    onNotesUpdated();
    triggerNotice(`${item.jenis} ${item.nomorHilang} ditandai Case Khusus / Valid.`);
  };

  const handleRevertNote = (item: AuditGapItem) => {
    if (!canDeleteData) return;
    removeAuditNote(item.key);
    setDraftNotes((prev) => ({ ...prev, [item.key]: '' }));
    onNotesUpdated();
    triggerNotice(`${item.jenis} ${item.nomorHilang} dikembalikan ke status Perlu Dicek.`);
  };

  const handleExport = () => {
    if (filteredGaps.length === 0) return;
    const tabLabel =
      activeTab === 'Case Khusus' ? 'Case Khusus (Sudah Diberi Keterangan)' : activeTab;
    exportAuditNomorLoncatToExcel(filteredGaps, {
      filterTab: tabLabel,
      cutoffDate,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="audit-nomor-modal-title"
    >
      <div className="bg-white border border-slate-300 rounded-lg shadow-xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3
              id="audit-nomor-modal-title"
              className="text-base font-bold text-slate-900 tracking-tight"
            >
              List Rekap dan Faktur yang Diperingatkan
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {cutoffDate
                ? `Audit aktif mulai Tgl Faktur ${formatDateDDMMYYYY(cutoffDate)}`
                : 'Audit seluruh data Penjualan (belum diatur tanggal cutoff)'}
              <span aria-hidden="true" className="mx-1.5">·</span>
              {counts.perluDicek} perlu dicek
              <span aria-hidden="true" className="mx-1.5">·</span>
              {counts.caseKhusus} case khusus
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {notice && (
              <span className="hidden md:inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 mr-1">
                <Check className="w-3.5 h-3.5 shrink-0" />
                {notice}
              </span>
            )}

            <button
              type="button"
              onClick={handleExport}
              disabled={filteredGaps.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-white hover:bg-emerald-50 disabled:text-slate-400 disabled:hover:bg-white disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup modal audit nomor urut"
              className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filter Tabs & Search Bar */}
        <div className="px-5 py-3 border-b border-slate-200 bg-white flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
          <div
            role="tablist"
            aria-label="Filter status audit nomor urut"
            className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-md self-start"
          >
            {(
              [
                {
                  value: 'Perlu Dicek' as const,
                  label: `Perlu Dicek (${counts.perluDicek})`,
                },
                {
                  value: 'Case Khusus' as const,
                  label: `Case Khusus (Sudah Diberi Keterangan) (${counts.caseKhusus})`,
                },
                {
                  value: 'Semua' as const,
                  label: `Semua (${counts.semua})`,
                },
              ]
            ).map((tab) => {
              const isSelected = activeTab === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveTab(tab.value)}
                  className={`px-3 py-1.5 text-xs rounded transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                    isSelected
                      ? 'bg-white text-blue-800 font-semibold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 font-medium'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari Divisi, No Rekap, Nomor..."
              className="w-full pl-9 pr-8 py-1.5 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Hapus pencarian"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Table Content (Exact 7 Columns) */}
        <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-5 bg-slate-50/40">
          <div className="border border-slate-300 rounded-md overflow-auto bg-white">
            <table className="w-full text-xs border-collapse min-w-[1020px]">
              <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
                <tr className="font-semibold">
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                    Jenis
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                    Divisi
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-48">
                    Referensi / No Rekap Terkait
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-44">
                    Nomor Hilang / Loncat
                  </th>
                  <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                    Status Audit
                  </th>
                  <th
                    className={`px-3 py-2.5 text-left whitespace-nowrap min-w-[240px] ${
                      canEditOperational ? 'border-r border-slate-200' : ''
                    }`}
                  >
                    Keterangan Case Khusus
                  </th>
                  {canEditOperational && (
                    <th className="px-3 py-2.5 text-center whitespace-nowrap w-44">Aksi</th>
                  )}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200 text-[13px]">
                {filteredGaps.length === 0 ? (
                  <tr>
                    <td colSpan={canEditOperational ? 7 : 6} className="px-6 py-14 text-center text-slate-500">
                      <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto mb-2" />
                      <p className="text-sm font-semibold text-slate-800">
                        {activeTab === 'Perlu Dicek'
                          ? 'Tidak ada nomor urut loncat yang perlu dicek.'
                          : 'Tidak ada data yang cocok dengan filter ini.'}
                      </p>
                      <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                        {activeTab === 'Perlu Dicek'
                          ? 'Seluruh urutan No Rekap dan No Faktur pasca tanggal cutoff telah kontinu atau sudah diberi keterangan case khusus.'
                          : 'Coba ubah tab status atau kata kunci pencarian.'}
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredGaps.map((item, idx) => {
                    const isResolved = item.statusAudit === 'Case Khusus / Valid';
                    const draftValue =
                      draftNotes[item.key] !== undefined ? draftNotes[item.key] : item.keterangan;
                    const errMsg = rowError[item.key];

                    return (
                      <tr
                        key={item.key}
                        className={`${
                          isResolved
                            ? 'bg-emerald-50/25'
                            : idx % 2 === 1
                              ? 'bg-slate-50/40'
                              : 'bg-white'
                        } hover:bg-blue-50/30 transition-colors`}
                      >
                        {/* 1. Jenis */}
                        <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap font-semibold text-slate-800">
                          {item.jenis}
                        </td>

                        {/* 2. Divisi */}
                        <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap text-slate-800">
                          {item.divisi}
                        </td>

                        {/* 3. Referensi / No Rekap Terkait */}
                        <td className="px-3 py-2.5 border-r border-slate-200 font-mono text-xs text-slate-700">
                          {item.referensiRekap}
                        </td>

                        {/* 4. Nomor Hilang / Loncat */}
                        <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap">
                          <div className="font-mono font-bold text-red-700">{item.nomorHilang}</div>
                          <div className="text-[11px] text-slate-500">{item.rentangKonteks}</div>
                        </td>

                        {/* 5. Status Audit */}
                        <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap">
                          {isResolved ? (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              Case Khusus / Valid
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              Perlu Dicek
                            </span>
                          )}
                        </td>

                        {/* 6. Keterangan Case Khusus */}
                        <td
                          className={`px-2.5 py-2 ${canEditOperational ? 'border-r border-slate-200' : ''}`}
                        >
                          {canEditOperational ? (
                            <>
                              <input
                                type="text"
                                value={draftValue}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setDraftNotes((prev) => ({ ...prev, [item.key]: val }));
                                  if (rowError[item.key]) {
                                    setRowError((prev) => {
                                      const next = { ...prev };
                                      delete next[item.key];
                                      return next;
                                    });
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleSaveNote(item);
                                  }
                                }}
                                placeholder="Mis: Nota batal / salah cetak / pindah bulan..."
                                aria-label={`Keterangan case khusus untuk ${item.nomorHilang}`}
                                className={`w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border rounded focus:outline-none focus:ring-2 focus:ring-blue-600 ${
                                  errMsg ? 'border-red-400' : 'border-slate-300'
                                }`}
                              />
                              {errMsg && (
                                <p className="text-[11px] text-red-600 font-medium mt-1">
                                  {errMsg}
                                </p>
                              )}
                            </>
                          ) : (
                            <span className="text-xs text-slate-700">
                              {item.keterangan || '-'}
                            </span>
                          )}
                        </td>

                        {/* 7. Aksi (Operational edit; revert/delete Administrator only) */}
                        {canEditOperational && (
                          <td className="px-2.5 py-2 text-center whitespace-nowrap">
                            <div className="inline-flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleSaveNote(item)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded transition-colors cursor-pointer"
                              >
                                <Save className="w-3.5 h-3.5" />
                                Simpan Keterangan
                              </button>

                              {canDeleteData && isResolved && (
                                <button
                                  type="button"
                                  onClick={() => handleRevertNote(item)}
                                  title="Hapus keterangan & kembalikan ke Perlu Dicek"
                                  aria-label={`Kembalikan ${item.nomorHilang} ke Perlu Dicek`}
                                  className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 border border-slate-300 bg-white transition-colors cursor-pointer"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <p className="text-xs text-slate-500">
            Catatan case khusus tersimpan otomatis dan mengecualikan nomor tersebut dari jumlah
            peringatan aktif di Beranda.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
