import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Filter,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  checkImportBatchIntegrity,
  ImportBatchIntegrity,
  loadImportHistory,
  reimportMissingRowsForBatch,
  restoreImportBatchFromHistory,
  rollbackImportBatch,
} from '../../data/importHistoryStorage';
import { recordAuditLog } from '../../services/auditLogService';
import {
  CLOUD_SYNC_EVENT_NAME,
  CloudSyncState,
  getCloudSyncState,
  subscribeCloudSyncState,
} from '../../services/firestoreSync';
import { AuditLogModule } from '../../types/auditLog';
import {
  IMPORT_MODULE_LIST,
  ImportHistoryRecord,
  ImportModuleName,
} from '../../types/importHistory';
import { parseDeliveryFile } from '../../utils/excelDelivery';
import { parseKanvasFakturFile } from '../../utils/excelKanvasFaktur';
import {
  parseFakturPendingFile,
  parseListKreditFile,
} from '../../utils/excelOpeningBalance';
import { parsePenjualanFile } from '../../utils/excelPenjualan';
import { parseTandaTerimaFile } from '../../utils/excelTandaTerima';
import { formatDateDDMMYYYY, formatDateTimeID, formatNominal } from '../../utils/format';
import { parseReturFullFile } from '../retur-full/ImportReturFullModal';

type StatusFilter = 'all' | 'active' | 'missing' | 'rolled_back';
type ModuleFilter = 'all' | ImportModuleName;

const MODULE_BADGE_STYLES: Record<
  ImportModuleName,
  { badge: string; label: string }
> = {
  Penjualan: {
    badge: 'bg-blue-50 text-blue-800 border-blue-200',
    label: 'Penjualan',
  },
  'Retur Full': {
    badge: 'bg-rose-50 text-rose-800 border-rose-200',
    label: 'Retur Full',
  },
  'Tanda Terima': {
    badge: 'bg-teal-50 text-teal-800 border-teal-200',
    label: 'Tanda Terima',
  },
  Delivery: {
    badge: 'bg-amber-50 text-amber-800 border-amber-200',
    label: 'Delivery',
  },
  'Faktur Pending': {
    badge: 'bg-orange-50 text-orange-800 border-orange-200',
    label: 'Faktur Pending',
  },
  'List Kredit': {
    badge: 'bg-purple-50 text-purple-800 border-purple-200',
    label: 'List Kredit',
  },
  Kanvas: {
    badge: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    label: 'Kanvas',
  },
};

function renderModuleBadge(modul: ImportModuleName) {
  const style = MODULE_BADGE_STYLES[modul] ?? MODULE_BADGE_STYLES.Penjualan;
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold border rounded ${style.badge}`}
    >
      {style.label}
    </span>
  );
}

function safeStr(val: unknown, fallback = '-'): string {
  const s = String(val ?? '').trim();
  return s || fallback;
}

function safeDate(val: unknown): string {
  const s = String(val ?? '').trim();
  return s ? formatDateDDMMYYYY(s) : '-';
}

function safeNum(val: unknown): number {
  return Number(val) || 0;
}

export function ImportModule() {
  const { canEditOperational, canDeleteData } = useAuth();
  const [history, setHistory] = useState<ImportHistoryRecord[]>(() => loadImportHistory());
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncState>(() => getCloudSyncState());
  const [integrityTick, setIntegrityTick] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [moduleFilter, setModuleFilter] = useState<ModuleFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [detailRecord, setDetailRecord] = useState<ImportHistoryRecord | null>(null);
  const [rollbackTarget, setRollbackTarget] = useState<ImportHistoryRecord | null>(null);
  const [reimportTarget, setReimportTarget] = useState<ImportHistoryRecord | null>(null);
  const [reimportFileName, setReimportFileName] = useState('');
  const [reimportParsedRows, setReimportParsedRows] = useState<Array<Record<string, unknown>>>([]);
  const [isParsingReimport, setIsParsingReimport] = useState(false);
  const [isRecovering, setIsRecovering] = useState(false);
  const [recoveryProgress, setRecoveryProgress] = useState('');
  const [recoveryError, setRecoveryError] = useState('');
  const reimportFileInputRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const handleCloudSync = () => {
      setHistory(loadImportHistory());
      setIntegrityTick((t) => t + 1);
    };
    window.addEventListener(CLOUD_SYNC_EVENT_NAME, handleCloudSync);
    const unsubState = subscribeCloudSyncState((nextState) => {
      setCloudSyncState(nextState);
      if (nextState.status === 'connected') {
        setHistory(loadImportHistory());
        setIntegrityTick((t) => t + 1);
      }
    });
    return () => {
      window.removeEventListener(CLOUD_SYNC_EVENT_NAME, handleCloudSync);
      unsubState();
    };
  }, []);

  const isFirebaseSyncReady = cloudSyncState.status === 'connected';

  const triggerNotice = (message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? null : current));
    }, 5200);
  };

  // Cross-check active batches against physical collections only after Firebase sync completes,
  // excluding legacy logs without invoice lists and batches superseded by newer "Ganti Semua" imports.
  const integrityByBatchId = useMemo(() => {
    const map = new Map<string, ImportBatchIntegrity>();
    history.forEach((rec) => {
      map.set(
        rec.batch_id,
        checkImportBatchIntegrity(rec, {
          allHistory: history,
          isSyncReady: isFirebaseSyncReady,
        })
      );
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history, integrityTick, isFirebaseSyncReady]);

  const activeCount = useMemo(
    () => history.filter((item) => item.status === 'active').length,
    [history]
  );

  const missingBatchCount = useMemo(
    () =>
      history.filter((item) => {
        if (item.status !== 'active') return false;
        const info = integrityByBatchId.get(item.batch_id);
        return Boolean(info && (info.status === 'missing' || info.status === 'partial'));
      }).length,
    [history, integrityByBatchId]
  );

  useEffect(() => {
    if (statusFilter === 'missing' && missingBatchCount === 0) {
      setStatusFilter('all');
    }
  }, [statusFilter, missingBatchCount]);

  const rolledBackCount = useMemo(
    () => history.filter((item) => item.status === 'rolled_back').length,
    [history]
  );

  const moduleCounts = useMemo(() => {
    const counts: Partial<Record<ImportModuleName, number>> = {};
    history.forEach((rec) => {
      counts[rec.modul] = (counts[rec.modul] ?? 0) + 1;
    });
    return counts;
  }, [history]);

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return history.filter((record) => {
      if (moduleFilter !== 'all' && record.modul !== moduleFilter) {
        return false;
      }

      if (statusFilter === 'missing') {
        const info = integrityByBatchId.get(record.batch_id);
        if (
          record.status !== 'active' ||
          !info ||
          (info.status !== 'missing' && info.status !== 'partial')
        ) {
          return false;
        }
      } else if (statusFilter !== 'all' && record.status !== statusFilter) {
        return false;
      }

      if (q) {
        const matchesMeta =
          record.batch_id.toLowerCase().includes(q) ||
          record.nama_file.toLowerCase().includes(q) ||
          record.modul.toLowerCase().includes(q) ||
          (record.metaInfo ?? '').toLowerCase().includes(q);
        const matchesRow = record.importedItems.some((row) => {
          return (
            String(row.noFaktur ?? '').toLowerCase().includes(q) ||
            String(row.divisi ?? '').toLowerCase().includes(q) ||
            String(row.namaToko ?? '').toLowerCase().includes(q) ||
            String(row.noRekap ?? '').toLowerCase().includes(q) ||
            String(row.pic ?? '').toLowerCase().includes(q) ||
            String(row.noTandaTerima ?? '').toLowerCase().includes(q)
          );
        });
        if (!matchesMeta && !matchesRow) return false;
      }

      return true;
    });
  }, [history, integrityByBatchId, searchQuery, moduleFilter, statusFilter]);

  const openReimportModal = (record: ImportHistoryRecord) => {
    setReimportTarget(record);
    setReimportFileName('');
    setReimportParsedRows([]);
    setRecoveryError('');
    setRecoveryProgress('');
  };

  const closeReimportModal = () => {
    if (isRecovering) return;
    setReimportTarget(null);
    setReimportFileName('');
    setReimportParsedRows([]);
    setRecoveryError('');
    setRecoveryProgress('');
  };

  const handleRestoreFromLog = async () => {
    if (!reimportTarget || isRecovering) return;
    setRecoveryError('');
    setIsRecovering(true);
    setRecoveryProgress('Memulihkan data batch dari log ke Firebase...');

    try {
      const res = await restoreImportBatchFromHistory(reimportTarget.batch_id, (msg) =>
        setRecoveryProgress(msg)
      );
      if (!res.ok) {
        setRecoveryError(
          res.errorMessage || 'Gagal memulihkan data batch dari log. Coba upload ulang file Excel.'
        );
        return;
      }

      setHistory(res.history);
      setIntegrityTick((t) => t + 1);
      if (res.restoredCount > 0) {
        void recordAuditLog({
          modul: mapImportModuleToAuditModule(reimportTarget.modul),
          aksi: 'IMPORT',
          referensi: `${reimportTarget.batch_id} · ${reimportTarget.nama_file}`,
          ringkasanPerubahan: `Pemulihan batch dari log: ${res.restoredCount} baris dipulihkan${res.skippedExistingCount > 0 ? ` (${res.skippedExistingCount} faktur sudah ada dilewati)` : ''}`,
        });
      }
      const verifiedInfo = res.verifiedFromServer
        ? ` · Terverifikasi ${res.verifiedCount} baris di server`
        : '';
      triggerNotice(
        res.restoredCount > 0
          ? `Pemulihan ${reimportTarget.batch_id} berhasil: ${res.restoredCount} baris dikembalikan ke ${reimportTarget.modul}${verifiedInfo}.`
          : `Seluruh baris batch ${reimportTarget.batch_id} sudah tersedia di ${reimportTarget.modul} (0 duplikat ditambahkan).`
      );
      setReimportTarget(null);
    } catch (err) {
      setRecoveryError(
        err instanceof Error ? err.message : 'Gagal memulihkan batch import dari log.'
      );
    } finally {
      setIsRecovering(false);
      setRecoveryProgress('');
    }
  };

  const handleReimportFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !reimportTarget) return;
    setRecoveryError('');
    setReimportParsedRows([]);
    setReimportFileName(file.name);
    setIsParsingReimport(true);

    try {
      let rows: Array<Record<string, unknown>> = [];
      switch (reimportTarget.modul) {
        case 'Penjualan': {
          const parsed = await parsePenjualanFile(file);
          rows = parsed.items as unknown as Array<Record<string, unknown>>;
          break;
        }
        case 'Delivery': {
          const parsed = await parseDeliveryFile(file);
          rows = parsed.items as unknown as Array<Record<string, unknown>>;
          break;
        }
        case 'Tanda Terima': {
          const parsed = await parseTandaTerimaFile(file);
          rows = parsed.items as unknown as Array<Record<string, unknown>>;
          break;
        }
        case 'Retur Full': {
          const parsed = await parseReturFullFile(file);
          rows = parsed.items as unknown as Array<Record<string, unknown>>;
          break;
        }
        case 'Faktur Pending': {
          const parsed = await parseFakturPendingFile(file);
          rows = parsed.items as unknown as Array<Record<string, unknown>>;
          break;
        }
        case 'List Kredit': {
          const parsed = await parseListKreditFile(file);
          rows = parsed.items as unknown as Array<Record<string, unknown>>;
          break;
        }
        case 'Kanvas': {
          const firstRow = reimportTarget.importedItems[0] ?? {};
          const metaParts = (reimportTarget.metaInfo ?? '').split('·').map((s) => s.trim());
          const kanvasCode = String(firstRow.noRekap ?? metaParts[0] ?? '').trim() || '-';
          const divisi = String(firstRow.divisi ?? metaParts[1] ?? '').trim() || '-';
          const defaultPosoMw = String(firstRow.posoMw ?? '').trim() || 'Poso';
          const parsed = await parseKanvasFakturFile(file, {
            kanvasCode,
            divisi,
            defaultPosoMw,
          });
          rows = parsed.items as unknown as Array<Record<string, unknown>>;
          break;
        }
      }

      if (rows.length === 0) {
        setRecoveryError(
          `Tidak ditemukan baris data valid untuk modul ${reimportTarget.modul} pada file "${file.name}".`
        );
      } else {
        setReimportParsedRows(rows);
      }
    } catch (err) {
      setRecoveryError(
        err instanceof Error ? err.message : 'Gagal membaca file Excel/CSV untuk import ulang.'
      );
    } finally {
      setIsParsingReimport(false);
    }
  };

  const handleConfirmFileReimport = async () => {
    if (!reimportTarget || reimportParsedRows.length === 0 || isRecovering) return;
    setRecoveryError('');
    setIsRecovering(true);
    setRecoveryProgress('Menyimpan ulang & memverifikasi data ke Firebase...');

    try {
      const res = await reimportMissingRowsForBatch({
        batchId: reimportTarget.batch_id,
        parsedItems: reimportParsedRows,
        fileName: reimportFileName || reimportTarget.nama_file,
        onProgress: (msg) => setRecoveryProgress(msg),
      });

      if (!res.ok) {
        setRecoveryError(
          res.errorMessage || 'Gagal menyimpan & memverifikasi import ulang ke Firebase.'
        );
        return;
      }

      setHistory(res.history);
      setIntegrityTick((t) => t + 1);
      if (res.restoredCount > 0) {
        void recordAuditLog({
          modul: mapImportModuleToAuditModule(reimportTarget.modul),
          aksi: 'IMPORT',
          referensi: `${reimportTarget.batch_id} · ${reimportFileName || reimportTarget.nama_file}`,
          ringkasanPerubahan: `Import ulang file: ${res.restoredCount} baris masuk ke ${reimportTarget.modul}${res.skippedExistingCount > 0 ? ` (${res.skippedExistingCount} faktur sudah ada dilewati tanpa duplikat)` : ''}`,
        });
      }
      const verifiedInfo = res.verifiedFromServer
        ? ` · Terverifikasi ${res.verifiedCount} baris di server`
        : '';
      triggerNotice(
        res.restoredCount > 0
          ? `Import ulang ${reimportTarget.batch_id} selesai: ${res.restoredCount} baris masuk ke ${reimportTarget.modul}${res.skippedExistingCount > 0 ? ` (${res.skippedExistingCount} duplikat dilewati)` : ''}${verifiedInfo}.`
          : `Seluruh ${reimportParsedRows.length} baris dari file sudah ada di ${reimportTarget.modul} (tidak ada duplikat dibuat).`
      );
      setReimportTarget(null);
      setReimportParsedRows([]);
      setReimportFileName('');
    } catch (err) {
      setRecoveryError(
        err instanceof Error ? err.message : 'Gagal menjalankan import ulang file.'
      );
    } finally {
      setIsRecovering(false);
      setRecoveryProgress('');
    }
  };

  const mapImportModuleToAuditModule = (modul: ImportModuleName): AuditLogModule => {
    switch (modul) {
      case 'Retur Full':
        return 'Retur';
      case 'Faktur Pending':
        return 'Pending';
      case 'List Kredit':
        return 'Kredit';
      case 'Kanvas':
        return 'Penjualan';
      case 'Delivery':
      case 'Tanda Terima':
      case 'Penjualan':
        return modul;
    }
  };

  const handleConfirmRollback = () => {
    if (!canDeleteData || !rollbackTarget) return;
    const result = rollbackImportBatch(rollbackTarget.batch_id);
    setHistory(result.history);

    void recordAuditLog({
      modul: mapImportModuleToAuditModule(rollbackTarget.modul),
      aksi: 'HAPUS',
      referensi: `${rollbackTarget.batch_id} · ${rollbackTarget.nama_file}`,
      ringkasanPerubahan: `Rollback import: ${result.summaryMessage}`,
    });

    if (detailRecord?.batch_id === rollbackTarget.batch_id) {
      const updatedDetail =
        result.history.find((item) => item.batch_id === rollbackTarget.batch_id) ?? null;
      setDetailRecord(updatedDetail);
    }

    setRollbackTarget(null);
    setIntegrityTick((t) => t + 1);
    triggerNotice(result.summaryMessage);
  };

  const hasNewerActiveImportForReplace = useMemo(() => {
    if (!rollbackTarget || rollbackTarget.mode !== 'replace') return false;
    const sameModuleHistory = history.filter((r) => r.modul === rollbackTarget.modul);
    const targetIdx = sameModuleHistory.findIndex(
      (r) => r.batch_id === rollbackTarget.batch_id
    );
    if (targetIdx <= 0) return false;
    return sameModuleHistory.slice(0, targetIdx).some((r) => r.status === 'active');
  }, [history, rollbackTarget]);

  const hasActiveFilter = Boolean(
    searchQuery.trim() || moduleFilter !== 'all' || statusFilter !== 'all'
  );

  const handleResetFilters = () => {
    setSearchQuery('');
    setModuleFilter('all');
    setStatusFilter('all');
  };

  const renderDetailTable = (record: ImportHistoryRecord) => {
    const rows = record.importedItems;
    if (record.modul === 'Delivery') {
      return (
        <table className="w-full text-xs border-collapse min-w-[820px]">
          <thead className="bg-slate-100 text-slate-700 sticky top-0 border-b border-slate-200">
            <tr>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Tgl Muat</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">PIC</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">D Team</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Rit</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Divisi</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">No Faktur</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Nama Toko</th>
              <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Jumlah</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row, idx) => (
              <tr key={safeStr(row.id, `dlv_${idx}`)} className="hover:bg-slate-50">
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono tabular-nums text-slate-700">{safeDate(row.tglMuat)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap text-slate-800">{safeStr(row.pic)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap text-slate-700">{safeStr(row.dTeam)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap text-slate-700">{safeStr(row.rit)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap text-slate-800">{safeStr(row.divisi)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono font-medium text-slate-900">{safeStr(row.noFaktur)}</td>
                <td className="px-3 py-2 border-r border-slate-100 text-slate-900">{safeStr(row.namaToko)}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap font-mono tabular-nums font-medium text-slate-900">{formatNominal(safeNum(row.jumlah))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
            <tr>
              <td colSpan={7} className="px-3 py-2 text-right border-r border-slate-200">
                Total ({record.jumlah_baris} Baris)
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatNominal(record.totalNominal)}
              </td>
            </tr>
          </tfoot>
        </table>
      );
    }

    if (record.modul === 'Tanda Terima') {
      const totalManual = rows.reduce((sum, r) => sum + safeNum(r.jumlahManual), 0);
      return (
        <table className="w-full text-xs border-collapse min-w-[820px]">
          <thead className="bg-slate-100 text-slate-700 sticky top-0 border-b border-slate-200">
            <tr>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Tgl TT</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">No Tanda Terima</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Divisi</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">No Rekap</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">No Faktur</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Nama Toko</th>
              <th className="px-3 py-2 text-right font-semibold border-r border-slate-200 whitespace-nowrap">Jml Faktur</th>
              <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Jml Manual</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row, idx) => (
              <tr key={safeStr(row.id, `tt_${idx}`)} className="hover:bg-slate-50">
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono tabular-nums text-slate-700">{safeDate(row.tglTandaTerima)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono text-slate-800">{safeStr(row.noTandaTerima)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap text-slate-800">{safeStr(row.divisi)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono text-slate-700">{safeStr(row.noRekap)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono font-medium text-slate-900">{safeStr(row.noFaktur)}</td>
                <td className="px-3 py-2 border-r border-slate-100 text-slate-900">{safeStr(row.namaToko)}</td>
                <td className="px-3 py-2 border-r border-slate-100 text-right whitespace-nowrap font-mono tabular-nums text-slate-900">{formatNominal(safeNum(row.jumlahFaktur))}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap font-mono tabular-nums font-medium text-slate-900">{formatNominal(safeNum(row.jumlahManual))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
            <tr>
              <td colSpan={6} className="px-3 py-2 text-right border-r border-slate-200">
                Total ({record.jumlah_baris} Baris)
              </td>
              <td className="px-3 py-2 text-right border-r border-slate-200 font-mono tabular-nums">
                {formatNominal(record.totalNominal)}
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatNominal(totalManual)}
              </td>
            </tr>
          </tfoot>
        </table>
      );
    }

    if (record.modul === 'Retur Full') {
      return (
        <table className="w-full text-xs border-collapse min-w-[760px]">
          <thead className="bg-slate-100 text-slate-700 sticky top-0 border-b border-slate-200">
            <tr>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Tgl Retur</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Divisi</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">No Rekap</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">No Faktur</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Nama Toko</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Keterangan</th>
              <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Jumlah</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row, idx) => (
              <tr key={safeStr(row.id, `rf_${idx}`)} className="hover:bg-slate-50">
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono tabular-nums text-slate-700">{safeDate(row.tglRetur)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap text-slate-800">{safeStr(row.divisi)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono text-slate-700">{safeStr(row.noRekap)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono font-medium text-slate-900">{safeStr(row.noFaktur)}</td>
                <td className="px-3 py-2 border-r border-slate-100 text-slate-900">{safeStr(row.namaToko)}</td>
                <td className="px-3 py-2 border-r border-slate-100 text-slate-700">{safeStr(row.keterangan)}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap font-mono tabular-nums font-medium text-slate-900">{formatNominal(safeNum(row.jumlah))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
            <tr>
              <td colSpan={6} className="px-3 py-2 text-right border-r border-slate-200">
                Total ({record.jumlah_baris} Baris)
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatNominal(record.totalNominal)}
              </td>
            </tr>
          </tfoot>
        </table>
      );
    }

    if (record.modul === 'Faktur Pending') {
      return (
        <table className="w-full text-xs border-collapse min-w-[820px]">
          <thead className="bg-slate-100 text-slate-700 sticky top-0 border-b border-slate-200">
            <tr>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Poso/MW</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Divisi</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Tgl Faktur</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">No Faktur</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Nama Toko</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Ket. Pending</th>
              <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Jumlah</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row, idx) => (
              <tr key={safeStr(row.id, `fp_${idx}`)} className="hover:bg-slate-50">
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap text-slate-800">{safeStr(row.posoMw)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap text-slate-800">{safeStr(row.divisi)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono tabular-nums text-slate-700">{safeDate(row.tglFaktur)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono font-medium text-slate-900">{safeStr(row.noFaktur)}</td>
                <td className="px-3 py-2 border-r border-slate-100 text-slate-900">{safeStr(row.namaToko)}</td>
                <td className="px-3 py-2 border-r border-slate-100 text-slate-700">{safeStr(row.keteranganPending)}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap font-mono tabular-nums font-medium text-slate-900">{formatNominal(safeNum(row.jumlah))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
            <tr>
              <td colSpan={6} className="px-3 py-2 text-right border-r border-slate-200">
                Total ({record.jumlah_baris} Baris)
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatNominal(record.totalNominal)}
              </td>
            </tr>
          </tfoot>
        </table>
      );
    }

    if (record.modul === 'List Kredit') {
      return (
        <table className="w-full text-xs border-collapse min-w-[820px]">
          <thead className="bg-slate-100 text-slate-700 sticky top-0 border-b border-slate-200">
            <tr>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Tgl Kredit</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">PIC</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Divisi</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">No Rekap</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">No Faktur</th>
              <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Nama Toko</th>
              <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Jumlah</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((row, idx) => (
              <tr key={safeStr(row.id, `lk_${idx}`)} className="hover:bg-slate-50">
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono tabular-nums text-slate-700">{safeDate(row.tglKredit)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap text-slate-800">{safeStr(row.pic)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap text-slate-800">{safeStr(row.divisi)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono text-slate-700">{safeStr(row.noRekap)}</td>
                <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono font-medium text-slate-900">{safeStr(row.noFaktur)}</td>
                <td className="px-3 py-2 border-r border-slate-100 text-slate-900">{safeStr(row.namaToko)}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap font-mono tabular-nums font-medium text-slate-900">{formatNominal(safeNum(row.jumlah))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
            <tr>
              <td colSpan={6} className="px-3 py-2 text-right border-r border-slate-200">
                Total ({record.jumlah_baris} Baris)
              </td>
              <td className="px-3 py-2 text-right font-mono tabular-nums">
                {formatNominal(record.totalNominal)}
              </td>
            </tr>
          </tfoot>
        </table>
      );
    }

    // Default: Penjualan & Kanvas
    return (
      <table className="w-full text-xs border-collapse min-w-[760px]">
        <thead className="bg-slate-100 text-slate-700 sticky top-0 border-b border-slate-200">
          <tr>
            <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Poso/MW</th>
            <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Divisi</th>
            <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Tgl Faktur</th>
            <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">No Rekap</th>
            <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">No Faktur</th>
            <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Nama Toko</th>
            <th className="px-3 py-2 text-left font-semibold border-r border-slate-200 whitespace-nowrap">Area</th>
            <th className="px-3 py-2 text-right font-semibold whitespace-nowrap">Jumlah</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row, idx) => (
            <tr key={safeStr(row.id, `pj_${idx}`)} className="hover:bg-slate-50">
              <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap text-slate-800">{safeStr(row.posoMw)}</td>
              <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap text-slate-800">{safeStr(row.divisi)}</td>
              <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono tabular-nums text-slate-700">{safeDate(row.tglFaktur)}</td>
              <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono text-slate-700">{safeStr(row.noRekap)}</td>
              <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap font-mono font-medium text-slate-900">{safeStr(row.noFaktur)}</td>
              <td className="px-3 py-2 border-r border-slate-100 text-slate-900">{safeStr(row.namaToko)}</td>
              <td className="px-3 py-2 border-r border-slate-100 whitespace-nowrap text-slate-700">{safeStr(row.area)}</td>
              <td className="px-3 py-2 text-right whitespace-nowrap font-mono tabular-nums font-medium text-slate-900">{formatNominal(safeNum(row.jumlah))}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="bg-slate-100 border-t border-slate-300 font-bold text-slate-900">
          <tr>
            <td colSpan={7} className="px-3 py-2 text-right border-r border-slate-200">
              Total ({record.jumlah_baris} Baris)
            </td>
            <td className="px-3 py-2 text-right font-mono tabular-nums">
              {formatNominal(record.totalNominal)}
            </td>
          </tr>
        </tfoot>
      </table>
    );
  };

  return (
    <div className="flex flex-col flex-1 min-h-full">
      {/* Header Judul Halaman */}
      <div className="px-5 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div>
          <h2 className="text-lg font-bold text-slate-900 tracking-tight">
            History & Rollback Import
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {history.length} sesi import lintas modul
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span className="text-emerald-700 font-medium">{activeCount} aktif</span>
            {missingBatchCount > 0 && (
              <>
                <span aria-hidden="true" className="mx-1.5">·</span>
                <span className="text-red-700 font-semibold">
                  {missingBatchCount} perlu import ulang / pulihkan
                </span>
              </>
            )}
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span>{rolledBackCount} sudah di-rollback</span>
          </p>
        </div>

        {notice && (
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
            <Check className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* Workspace Content */}
      <div className="flex-1 flex flex-col min-h-0 px-5 sm:px-6 py-4 space-y-3.5">
        {missingBatchCount > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-3 text-xs text-red-900 bg-red-50 border border-red-200 rounded-md shrink-0">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-red-900">
                  Terdeteksi {missingBatchCount} batch import berstatus Aktif yang datanya tidak ditemukan / tidak lengkap di tabel modul tujuan.
                </p>
                <p className="text-red-800 mt-0.5">
                  Klik tombol <strong>Import Ulang File Ini</strong> pada baris yang bertanda peringatan untuk memulihkan baris yang hilang secara aman tanpa menduplikasi faktur yang sudah ada.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setStatusFilter('missing')}
              className="px-3 py-1.5 text-xs font-semibold text-red-800 bg-white hover:bg-red-100 border border-red-300 rounded-md whitespace-nowrap self-start sm:self-center cursor-pointer"
            >
              Tampilkan ({missingBatchCount})
            </button>
          </div>
        )}
        {/* Baris Filter Modul, Pencarian & Status */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200 shrink-0">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
            {/* Search Input */}
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari batch ID, file, faktur, PIC..."
                aria-label="Cari history import"
                className="w-full pl-9 pr-8 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition-colors"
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

            {/* Dropdown Filter Modul */}
            <div className="flex items-center gap-2">
              <label
                htmlFor="import-module-filter"
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 whitespace-nowrap"
              >
                <Filter className="w-3.5 h-3.5 text-slate-500" />
                Modul
              </label>
              <select
                id="import-module-filter"
                value={moduleFilter}
                onChange={(e) => setModuleFilter(e.target.value as ModuleFilter)}
                className="px-2.5 py-1.5 text-xs sm:text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              >
                <option value="all">Semua Modul ({history.length})</option>
                {IMPORT_MODULE_LIST.map((mod) => {
                  const count = moduleCounts[mod] ?? 0;
                  return (
                    <option key={mod} value={mod}>
                      {mod} ({count})
                    </option>
                  );
                })}
              </select>
            </div>

            {hasActiveFilter && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap self-start sm:self-auto cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                Reset
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Filter status import"
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md border border-slate-200 self-start lg:self-auto"
          >
            {(
              [
                { value: 'all', label: 'Semua' },
                { value: 'active', label: 'Aktif' },
                ...(missingBatchCount > 0
                  ? [{ value: 'missing' as const, label: `Perlu Pulihkan (${missingBatchCount})` }]
                  : []),
                { value: 'rolled_back', label: 'Sudah Di-Rollback' },
              ] as const
            ).map((tab) => {
              const isSelected = statusFilter === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setStatusFilter(tab.value)}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isSelected
                      ? tab.value === 'missing'
                        ? 'bg-red-600 text-white shadow-xs'
                        : 'bg-white text-slate-900 shadow-xs'
                      : tab.value === 'missing'
                        ? 'text-red-700 hover:text-red-900'
                        : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Sub-header Tabel */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 shrink-0">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
            <History className="w-3.5 h-3.5 text-slate-500" />
            Riwayat Batch Import Semua Modul (Pemeriksaan Integritas Otomatis)
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setHistory(loadImportHistory());
                setIntegrityTick((t) => t + 1);
                triggerNotice('Pemeriksaan integritas data seluruh batch import diperbarui.');
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Cek Ulang Integritas
            </button>
            <span className="tabular-nums text-slate-500">
              Menampilkan {filteredHistory.length} dari {history.length} sesi
            </span>
          </div>
        </div>

        {/* Tabel History Import */}
        <div className="flex-1 min-h-[380px] border border-slate-300 rounded-md overflow-auto bg-white">
          <table className="w-full text-sm border-collapse min-w-[1040px]">
            <thead className="bg-slate-100 text-slate-700 sticky top-0 z-10 border-b border-slate-300">
              <tr className="text-xs font-semibold">
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-44">
                  ID Batch
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-32">
                  Modul Asal
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-40">
                  Waktu Import
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap">
                  Nama File
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-28">
                  Mode
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-28">
                  Jumlah Data
                </th>
                <th className="px-3 py-2.5 text-right border-r border-slate-200 whitespace-nowrap w-36">
                  Total Nominal
                </th>
                <th className="px-3 py-2.5 text-left border-r border-slate-200 whitespace-nowrap w-36">
                  Status
                </th>
                <th className="px-3 py-2.5 text-center whitespace-nowrap w-64">Aksi</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-200 text-[13px]">
              {filteredHistory.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-6 py-14 text-center text-slate-500">
                    <div className="mx-auto w-10 h-10 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 mb-3">
                      <FileSpreadsheet className="w-5 h-5" />
                    </div>
                    <p className="text-sm font-medium text-slate-700 mb-1">
                      {history.length === 0
                        ? 'Belum ada riwayat import file.'
                        : 'Tidak ada sesi import yang sesuai filter.'}
                    </p>
                    <p className="text-xs text-slate-500 max-w-lg mx-auto">
                      {history.length === 0
                        ? 'Seluruh aktivitas import Excel/CSV dari Penjualan, Retur Full, Tanda Terima, Delivery, Faktur Pending, List Kredit, dan Faktur Kanvas akan otomatis tercatat di sini.'
                        : 'Ubah kata kunci pencarian, pilihan Modul, atau status filter untuk melihat sesi lainnya.'}
                    </p>
                    {history.length > 0 && hasActiveFilter && (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset Filter
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                filteredHistory.map((record, idx) => {
                  const isRolledBack = record.status === 'rolled_back';
                  const integrity = integrityByBatchId.get(record.batch_id);
                  const isMissingAll = !isRolledBack && integrity?.status === 'missing';
                  const isMissingPartial = !isRolledBack && integrity?.status === 'partial';
                  const needsReimport = isMissingAll || isMissingPartial;

                  return (
                    <tr
                      key={record.batch_id}
                      className={`${
                        isRolledBack
                          ? 'bg-slate-50/70 text-slate-500'
                          : isMissingAll
                            ? 'bg-red-50/50 hover:bg-red-50'
                            : isMissingPartial
                              ? 'bg-amber-50/50 hover:bg-amber-50'
                              : idx % 2 === 1
                                ? 'bg-slate-50/40 hover:bg-blue-50/40'
                                : 'bg-white hover:bg-blue-50/40'
                      } transition-colors`}
                    >
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums font-medium text-slate-800">
                        {record.batch_id}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap">
                        {renderModuleBadge(record.modul)}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap font-mono tabular-nums text-slate-700">
                        {formatDateTimeID(record.waktu_import)}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 font-medium text-slate-900">
                        <span className="block truncate max-w-[240px]" title={record.nama_file}>
                          {record.nama_file}
                        </span>
                        {record.metaInfo && (
                          <span className="block text-[11px] font-normal text-indigo-700 truncate max-w-[240px]">
                            {record.metaInfo}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap text-slate-700">
                        {record.mode === 'replace' ? 'Ganti Semua' : 'Tambah Data'}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums text-slate-800">
                        {record.jumlah_baris} baris
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 text-right whitespace-nowrap font-mono tabular-nums font-medium text-slate-900">
                        {formatNominal(record.totalNominal)}
                      </td>
                      <td className="px-3 py-2.5 border-r border-slate-200 whitespace-nowrap">
                        {isRolledBack ? (
                          <div>
                            <span className="font-medium text-slate-500">Sudah Di-Rollback</span>
                            {record.rolledBackAt && (
                              <span className="block text-[11px] font-mono tabular-nums text-slate-400">
                                {formatDateTimeID(record.rolledBackAt)}
                              </span>
                            )}
                          </div>
                        ) : isMissingAll ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold text-red-800 bg-red-100 border border-red-300 rounded">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              Data Tidak Ditemukan / Perlu Import Ulang
                            </span>
                            <span className="block text-[11px] text-red-700 font-mono tabular-nums">
                              0 / {integrity?.expectedCount ?? record.jumlah_baris} baris di {record.modul}
                            </span>
                          </div>
                        ) : isMissingPartial ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold text-amber-900 bg-amber-100 border border-amber-300 rounded">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              Sebagian Hilang ({integrity?.foundCount}/{integrity?.expectedCount})
                            </span>
                            <span className="block text-[11px] text-amber-800">
                              {integrity?.missingCount} baris perlu dipulihkan
                            </span>
                          </div>
                        ) : integrity?.status === 'superseded' ? (
                          <div>
                            <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                              Digantikan Ganti Semua
                            </span>
                            {integrity.supersededByBatchId && (
                              <span className="block text-[11px] font-mono text-slate-400">
                                oleh {integrity.supersededByBatchId}
                              </span>
                            )}
                          </div>
                        ) : integrity?.status === 'legacy_untracked' ? (
                          <div>
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              Aktif
                            </span>
                            <span className="block text-[11px] text-slate-400">
                              Log versi lama
                            </span>
                          </div>
                        ) : integrity?.status === 'pending_sync' ? (
                          <div>
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              Aktif
                            </span>
                            <span className="block text-[11px] text-slate-400">
                              Menunggu sinkronisasi...
                            </span>
                          </div>
                        ) : (
                          <div>
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              Aktif
                            </span>
                            {integrity && integrity.expectedCount > 0 && (
                              <span className="block text-[11px] font-mono tabular-nums text-slate-500">
                                {integrity.foundCount}/{integrity.expectedCount} baris ada
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        <div className="inline-flex flex-wrap items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDetailRecord(record)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5 text-slate-500" />
                            Lihat Detail
                          </button>

                          {needsReimport && canEditOperational && (
                            <button
                              type="button"
                              onClick={() => openReimportModal(record)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 border border-amber-700 rounded transition-colors cursor-pointer"
                            >
                              <Upload className="w-3.5 h-3.5" />
                              Import Ulang File Ini
                            </button>
                          )}

                          {!isRolledBack ? (
                            canDeleteData && (
                              <button
                                type="button"
                                onClick={() => setRollbackTarget(record)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-700 bg-white hover:bg-red-50 border border-red-300 rounded transition-colors cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Rollback / Batalkan Import
                              </button>
                            )
                          ) : (
                            <span className="px-2 py-1 text-xs text-slate-400 select-none">
                              Dibatalkan
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Lihat Detail Batch Import */}
      {detailRecord && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="detail-import-title"
        >
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3
                    id="detail-import-title"
                    className="text-base font-bold text-slate-900 truncate"
                  >
                    Detail Import · {detailRecord.batch_id}
                  </h3>
                  {renderModuleBadge(detailRecord.modul)}
                </div>
                <p className="text-xs text-slate-500 mt-1 tabular-nums">
                  {detailRecord.nama_file}
                  <span aria-hidden="true" className="mx-1.5">·</span>
                  {formatDateTimeID(detailRecord.waktu_import)}
                  <span aria-hidden="true" className="mx-1.5">·</span>
                  {detailRecord.mode === 'replace' ? 'Ganti Semua Data' : 'Tambahkan ke Data'}
                  <span aria-hidden="true" className="mx-1.5">·</span>
                  {detailRecord.status === 'active' ? 'Aktif' : 'Sudah Di-Rollback'}
                </p>
                {detailRecord.metaInfo && (
                  <p className="text-xs font-medium text-indigo-700 mt-0.5">
                    {detailRecord.metaInfo}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailRecord(null)}
                aria-label="Tutup detail import"
                className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-auto p-5 space-y-3">
              {detailRecord.rollbackSummary && (
                <div className="px-3.5 py-2.5 text-xs text-slate-700 bg-slate-100 border border-slate-200 rounded-md">
                  <strong>Catatan Rollback:</strong> {detailRecord.rollbackSummary}
                </div>
              )}

              <div className="border border-slate-200 rounded-md overflow-x-auto">
                {renderDetailTable(detailRecord)}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                {canEditOperational &&
                  detailRecord.status === 'active' &&
                  (() => {
                    const st = integrityByBatchId.get(detailRecord.batch_id)?.status;
                    return st === 'missing' || st === 'partial';
                  })() && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = detailRecord;
                        setDetailRecord(null);
                        openReimportModal(target);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-md transition-colors cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Import Ulang File Ini
                    </button>
                  )}
                {canDeleteData && detailRecord.status === 'active' && (
                  <button
                    type="button"
                    onClick={() => setRollbackTarget(detailRecord)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-white hover:bg-red-50 border border-red-300 rounded-md transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Rollback / Batalkan Import Ini
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetailRecord(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Rollback */}
      {canDeleteData && rollbackTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rollback-confirm-title"
        >
          <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-lg overflow-hidden">
            <div className="flex items-start gap-3 px-5 py-4 border-b border-slate-200 bg-red-50/60">
              <div className="w-9 h-9 rounded-md bg-red-100 text-red-700 flex items-center justify-center shrink-0 mt-0.5">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 id="rollback-confirm-title" className="text-base font-bold text-slate-900">
                    Konfirmasi Rollback Import
                  </h3>
                  {renderModuleBadge(rollbackTarget.modul)}
                </div>
                <p className="text-xs font-mono text-slate-600 mt-0.5">
                  {rollbackTarget.batch_id} · {rollbackTarget.nama_file}
                </p>
              </div>
            </div>

            <div className="p-5 space-y-3 text-sm text-slate-700 leading-relaxed">
              {rollbackTarget.mode === 'replace' ? (
                <p>
                  Import modul <strong>{rollbackTarget.modul}</strong> ini menggunakan mode{' '}
                  <strong>Ganti Semua Data</strong>. Melakukan rollback akan mengembalikan data
                  modul ke snapshot tepat sebelum file ini diimport (
                  <span className="font-mono tabular-nums font-semibold">
                    {rollbackTarget.previousSnapshot.length}
                  </span>{' '}
                  baris sebelumnya).
                </p>
              ) : (
                <p>
                  Tindakan ini akan menghapus seluruh baris data yang berasal dari batch{' '}
                  <strong className="font-mono">{rollbackTarget.batch_id}</strong> (
                  <span className="font-mono tabular-nums font-semibold">
                    {rollbackTarget.jumlah_baris}
                  </span>{' '}
                  baris · Total Rp{' '}
                  <span className="font-mono tabular-nums font-semibold">
                    {formatNominal(rollbackTarget.totalNominal)}
                  </span>
                  ) dari modul <strong>{rollbackTarget.modul}</strong> tanpa mengganggu data
                  lainnya.
                </p>
              )}

              {rollbackTarget.modul === 'Delivery' && (
                <div className="px-3.5 py-2.5 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md">
                  <strong>Sinkronisasi Lintas Modul:</strong> Catatan pelunasan terkait di{' '}
                  <strong>Setoran Pengantaran</strong> untuk baris Delivery pada batch ini juga akan
                  ikut dibersihkan otomatis agar tidak menyisakan data yatim.
                </div>
              )}

              {rollbackTarget.modul === 'Kanvas' && (
                <div className="px-3.5 py-2.5 text-xs text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-md">
                  <strong>Sinkronisasi Lintas Modul:</strong> Faktur Kanvas pada batch ini akan
                  dihapus dari <strong>Setoran Pengantaran</strong> sekaligus data otomatisnya pada
                  modul <strong>Penjualan</strong> sehingga Laporan LK &amp; saldo langsung kembali
                  normal.
                </div>
              )}

              {hasNewerActiveImportForReplace && (
                <div className="px-3.5 py-2.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md">
                  Perhatian: Terdapat import aktif yang lebih baru pada modul{' '}
                  <strong>{rollbackTarget.modul}</strong>. Mengembalikan snapshot dari mode Ganti
                  Semua akan menimpa perubahan setelah batch ini.
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 px-5 py-3.5 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={() => setRollbackTarget(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmRollback}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Ya, Rollback / Batalkan Import
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Pulihkan / Import Ulang File Ini */}
      {canEditOperational && reimportTarget && (() => {
        const integrity = integrityByBatchId.get(reimportTarget.batch_id);
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reimport-batch-title"
          >
            <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-xl overflow-hidden flex flex-col max-h-[90vh]">
              <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-amber-50/70 shrink-0">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-md bg-amber-100 text-amber-800 flex items-center justify-center shrink-0 mt-0.5">
                    <Upload className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3
                        id="reimport-batch-title"
                        className="text-base font-bold text-slate-900"
                      >
                        Pulihkan / Import Ulang Batch
                      </h3>
                      {renderModuleBadge(reimportTarget.modul)}
                    </div>
                    <p className="text-xs font-mono text-slate-600 mt-0.5 truncate">
                      {reimportTarget.batch_id} · {reimportTarget.nama_file}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isRecovering}
                  onClick={closeReimportModal}
                  aria-label="Tutup modal pemulihan"
                  className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 disabled:opacity-40 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4 overflow-y-auto text-xs text-slate-700">
                <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-md space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Status Integritas Fisik ({reimportTarget.modul}):</span>
                    <span className="font-mono font-bold text-red-700 tabular-nums">
                      {integrity?.foundCount ?? 0} / {integrity?.expectedCount ?? reimportTarget.jumlah_baris} baris ditemukan
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Baris Hilang / Perlu Dipulihkan:</span>
                    <span className="font-mono font-bold text-amber-800 tabular-nums">
                      {integrity?.missingCount ?? reimportTarget.jumlah_baris} baris
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 pt-1">
                    Sistem otomatis menormalisasi tanggal ke <span className="font-mono">YYYY-MM-DD</span>, menyimpan per batch ke Firebase, memverifikasi kelengkapan di server, dan melewati No Faktur yang sudah ada agar tidak terjadi duplikasi.
                  </p>
                </div>

                {recoveryError && (
                  <div className="flex items-start gap-2 px-3.5 py-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{recoveryError}</span>
                  </div>
                )}

                {/* Opsi 1: Pulihkan Langsung dari Salinan Log */}
                {integrity?.canRestoreDirectly && (
                  <div className="p-4 border border-emerald-200 bg-emerald-50/50 rounded-md space-y-2.5">
                    <div className="font-bold text-emerald-950 text-xs">
                      Opsi 1 — Pulihkan Langsung dari Salinan Log Batch (1 Klik)
                    </div>
                    <p className="text-xs text-emerald-900 leading-relaxed">
                      Log batch ini menyimpan salinan lengkap{' '}
                      <strong>{reimportTarget.importedItems.length} baris</strong>. Anda dapat langsung memulihkan{' '}
                      <strong>{integrity.missingCount} baris yang hilang</strong> tanpa perlu mencari file Excel lagi.
                    </p>
                    <button
                      type="button"
                      disabled={isRecovering}
                      onClick={() => void handleRestoreFromLog()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
                    >
                      {isRecovering ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Memulihkan &amp; Verifikasi...
                        </>
                      ) : (
                        <>
                          <RefreshCw className="w-3.5 h-3.5" />
                          Pulihkan {integrity.missingCount} Baris dari Log
                        </>
                      )}
                    </button>
                  </div>
                )}

                {/* Opsi 2: Upload Ulang File Excel Asli */}
                <div className="p-4 border border-slate-200 bg-white rounded-md space-y-3">
                  <div className="font-bold text-slate-900 text-xs">
                    {integrity?.canRestoreDirectly
                      ? 'Opsi 2 — Upload Ulang File Excel / CSV Asli'
                      : 'Upload Ulang File Excel / CSV untuk Memulihkan Data'}
                  </div>

                  <div
                    onClick={() => !isRecovering && reimportFileInputRef.current?.click()}
                    className="border-2 border-dashed border-slate-300 hover:border-blue-500 rounded-md p-4 text-center cursor-pointer transition-colors"
                  >
                    <input
                      ref={reimportFileInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={(e) => void handleReimportFileChange(e)}
                      className="hidden"
                    />
                    <FileSpreadsheet className="w-6 h-6 text-slate-400 mx-auto mb-1.5" />
                    <p className="text-xs font-semibold text-slate-800">
                      {isParsingReimport
                        ? 'Membaca & menormalisasi file...'
                        : reimportFileName
                          ? `File dipilih: ${reimportFileName}`
                          : `Klik untuk pilih ulang file "${reimportTarget.nama_file}"`}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Format .xlsx, .xls, atau .csv sesuai modul {reimportTarget.modul}
                    </p>
                  </div>

                  {reimportParsedRows.length > 0 && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 bg-blue-50 border border-blue-200 rounded text-blue-900">
                      <span className="font-medium tabular-nums">
                        {reimportParsedRows.length} baris terbaca siap diproses (faktur yang sudah ada otomatis dilewati).
                      </span>
                      <button
                        type="button"
                        disabled={isRecovering}
                        onClick={() => void handleConfirmFileReimport()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 rounded whitespace-nowrap cursor-pointer"
                      >
                        {isRecovering ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Menyimpan...
                          </>
                        ) : (
                          <>
                            <Upload className="w-3.5 h-3.5" />
                            Import Ulang Sekarang
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>

                {isRecovering && (
                  <div className="flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-md">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>{recoveryProgress || 'Menyimpan & memverifikasi ke Firebase...'}</span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end px-5 py-3 border-t border-slate-200 bg-slate-50 shrink-0">
                <button
                  type="button"
                  disabled={isRecovering}
                  onClick={closeReimportModal}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 rounded-md cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
