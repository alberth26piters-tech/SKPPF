import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  Building2,
  CalendarCheck,
  Check,
  Cloud,
  Database,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { loadCutoffAuditDate, saveCutoffAuditDate } from '../../data/auditStorage';
import {
  CabangWilayah,
  DivisiDefaultKasEntry,
  DivisiDefaultKasMap,
  getDualDefaultKasForDivisi,
  getWilayahForKas,
  KasWilayahMap,
  loadDivisiDefaultKasMap,
  loadKasWilayahMap,
  loadMasterDivisi,
  loadMasterKas,
  saveDivisiDefaultKasMap,
  saveKasWilayahMap,
  saveMasterDivisi,
  saveMasterKas,
} from '../../data/masterDataStorage';
import { recordAuditLog } from '../../services/auditLogService';
import {
  LegacyBranchSyncResult,
  syncAllLegacyDocumentBranches,
} from '../../services/branchSyncService';
import {
  PenjualanTTRecalculationResult,
  syncAllPenjualanStatusAndSaldoFromTandaTerima,
} from '../../services/konfirmasiSelesaiService';
import { CLOUD_SYNC_EVENT_NAME } from '../../services/firestoreSync';
import { MenuKey } from '../../types/navigation';
import { DEFAULT_COMPANY_NAME } from '../../types/penjualan';
import { getBackupReminderStatus, getLastBackupTimestamp } from '../../utils/backupRestore';
import { formatDateDDMMYYYY } from '../../utils/format';
import { UserManagementModule } from '../users/UserManagementModule';
import { BackupRestorePanel } from './BackupRestorePanel';
import { FirebaseSyncPanel } from './FirebaseSyncPanel';
import { FirebaseUsageCard } from './FirebaseUsageCard';

interface KasMasterSectionProps {
  items: string[];
  kasWilayahMap: KasWilayahMap;
  canDelete?: boolean;
  onAddKas: (kasName: string, wilayah: CabangWilayah) => void;
  onEditKas: (idx: number, nextName: string, nextWilayah: CabangWilayah) => void;
  onDeleteKas: (idx: number) => void;
}

function KasMasterSection({
  items,
  kasWilayahMap,
  canDelete = true,
  onAddKas,
  onEditKas,
  onDeleteKas,
}: KasMasterSectionProps) {
  const [isAdding, setIsAdding] = useState(false);
  const [newValue, setNewValue] = useState('');
  const [newWilayah, setNewWilayah] = useState<CabangWilayah>('PS');
  const [addError, setAddError] = useState('');

  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editWilayah, setEditWilayah] = useState<CabangWilayah>('PS');
  const [editError, setEditError] = useState('');

  const [confirmDeleteIndex, setConfirmDeleteIndex] = useState<number | null>(null);

  const addInputRef = useRef<HTMLInputElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isAdding) addInputRef.current?.focus();
  }, [isAdding]);

  useEffect(() => {
    if (editingIndex !== null) editInputRef.current?.focus();
  }, [editingIndex]);

  const handleOpenAdd = () => {
    setIsAdding(true);
    setNewValue('');
    setNewWilayah('PS');
    setAddError('');
    setEditingIndex(null);
    setConfirmDeleteIndex(null);
  };

  const handleAddSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newValue.trim();
    if (!trimmed) {
      setAddError('Nama Kas tidak boleh kosong.');
      return;
    }
    if (items.some((item) => item.toLowerCase() === trimmed.toLowerCase())) {
      setAddError(`Kas "${trimmed}" sudah ada dalam daftar.`);
      return;
    }
    onAddKas(trimmed, newWilayah);
    setNewValue('');
    setAddError('');
    setIsAdding(false);
  };

  const handleStartEdit = (idx: number) => {
    const kasName = items[idx];
    setEditingIndex(idx);
    setEditValue(kasName);
    setEditWilayah(getWilayahForKas(kasName, kasWilayahMap));
    setEditError('');
    setIsAdding(false);
    setConfirmDeleteIndex(null);
  };

  const handleSaveEdit = (idx: number) => {
    const trimmed = editValue.trim();
    if (!trimmed) {
      setEditError('Nama Kas tidak boleh kosong.');
      return;
    }
    if (items.some((item, i) => i !== idx && item.toLowerCase() === trimmed.toLowerCase())) {
      setEditError(`Kas "${trimmed}" sudah ada dalam daftar.`);
      return;
    }
    onEditKas(idx, trimmed, editWilayah);
    setEditingIndex(null);
    setEditValue('');
    setEditError('');
  };

  const handleDelete = (idx: number) => {
    if (!canDelete) return;
    onDeleteKas(idx);
    setConfirmDeleteIndex(null);
    if (editingIndex === idx) setEditingIndex(null);
  };

  const psCount = items.filter((k) => getWilayahForKas(k, kasWilayahMap) === 'PS').length;
  const mwCount = items.length - psCount;

  return (
    <section className="border border-slate-200 rounded-lg bg-white flex flex-col overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 bg-slate-50 border-b border-slate-200">
        <div className="flex items-baseline gap-2 flex-wrap">
          <h3 className="text-sm font-bold text-slate-900">Kas &amp; Kelompok Wilayah</h3>
          <span className="text-xs text-slate-500 tabular-nums">
            {items.length} data · {psCount} Poso (Seri 1) · {mwCount} Morowali (Seri 2)
          </span>
        </div>

        <button
          type="button"
          onClick={handleOpenAdd}
          title="Tambah Kas"
          aria-label="Tambah Kas"
          className="inline-flex items-center justify-center w-8 h-8 rounded-md text-white bg-blue-700 hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      {isAdding && (
        <form
          onSubmit={handleAddSubmit}
          className="px-4 py-3 bg-blue-50/50 border-b border-slate-200 space-y-2"
        >
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <input
              ref={addInputRef}
              type="text"
              value={newValue}
              onChange={(e) => {
                setNewValue(e.target.value);
                if (addError) setAddError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setIsAdding(false);
                  setAddError('');
                }
              }}
              placeholder="Ketik nama kas baru (misal: PS 1 / Mw 2)..."
              className="flex-1 min-w-0 px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
            <select
              value={newWilayah}
              onChange={(e) => setNewWilayah(e.target.value as CabangWilayah)}
              aria-label="Kelompok Wilayah Kas baru"
              className="w-full sm:w-48 px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="PS">Poso (PS) — Seri 1</option>
              <option value="MW">Morowali (MW) — Seri 2</option>
            </select>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="submit"
                title="Simpan"
                aria-label="Simpan Kas baru"
                className="inline-flex items-center justify-center w-8 h-8 rounded-md text-white bg-emerald-700 hover:bg-emerald-800 transition-colors cursor-pointer shrink-0"
              >
                <Check className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsAdding(false);
                  setAddError('');
                }}
                title="Batal"
                aria-label="Batal tambah"
                className="inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-600 bg-white hover:bg-slate-100 border border-slate-300 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          {addError && <p className="text-xs text-red-600 font-medium">{addError}</p>}
        </form>
      )}

      <div className="divide-y divide-slate-200">
        {items.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-slate-500">
            Belum ada data Kas. Klik tombol <strong>+</strong> di kanan atas untuk menambahkan.
          </div>
        ) : (
          items.map((item, idx) => {
            const isEditingRow = editingIndex === idx;
            const isConfirmingDelete = confirmDeleteIndex === idx;
            const wilayah = getWilayahForKas(item, kasWilayahMap);

            return (
              <div
                key={`${item}-${idx}`}
                className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/80 transition-colors"
              >
                {isEditingRow ? (
                  <div className="flex-1 space-y-1.5">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <span className="text-xs font-mono tabular-nums text-slate-400 w-6 shrink-0">
                          {idx + 1}.
                        </span>
                        <input
                          ref={editInputRef}
                          type="text"
                          value={editValue}
                          onChange={(e) => {
                            setEditValue(e.target.value);
                            if (editError) setEditError('');
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleSaveEdit(idx);
                            } else if (e.key === 'Escape') {
                              setEditingIndex(null);
                              setEditError('');
                            }
                          }}
                          aria-label="Ubah nama Kas"
                          className="flex-1 min-w-0 px-2.5 py-1 text-sm text-slate-900 bg-white border border-blue-500 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        />
                      </div>
                      <div className="flex items-center gap-1.5 pl-8 sm:pl-0 shrink-0">
                        <select
                          value={editWilayah}
                          onChange={(e) => setEditWilayah(e.target.value as CabangWilayah)}
                          aria-label={`Kelompok Wilayah untuk ${editValue || item}`}
                          className="w-44 px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        >
                          <option value="PS">Poso (PS) — Seri 1</option>
                          <option value="MW">Morowali (MW) — Seri 2</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(idx)}
                          title="Simpan perubahan"
                          aria-label="Simpan perubahan"
                          className="inline-flex items-center justify-center w-7 h-7 rounded text-white bg-emerald-700 hover:bg-emerald-800 transition-colors cursor-pointer shrink-0"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingIndex(null);
                            setEditError('');
                          }}
                          title="Batal"
                          aria-label="Batal ubah"
                          className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-600 bg-white hover:bg-slate-100 border border-slate-300 transition-colors cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {editError && (
                      <p className="text-xs text-red-600 font-medium pl-8">{editError}</p>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <span className="text-xs font-mono tabular-nums text-slate-400 w-6 shrink-0">
                        {idx + 1}.
                      </span>
                      <span className="text-sm font-medium text-slate-800 truncate">{item}</span>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded border whitespace-nowrap ${
                          wilayah === 'PS'
                            ? 'bg-sky-50 text-sky-800 border-sky-200'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {wilayah === 'PS' ? 'Poso (PS) · Seri 1' : 'Morowali (MW) · Seri 2'}
                      </span>
                    </div>

                    {canDelete && isConfirmingDelete ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-xs text-red-700 font-medium">Hapus?</span>
                        <button
                          type="button"
                          onClick={() => handleDelete(idx)}
                          className="px-2 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded transition-colors cursor-pointer"
                        >
                          Ya
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteIndex(null)}
                          className="px-2 py-1 text-xs font-medium text-slate-600 bg-white hover:bg-slate-100 border border-slate-300 rounded transition-colors cursor-pointer"
                        >
                          Batal
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(idx)}
                          title={`Edit ${item} & Wilayah Kas`}
                          aria-label={`Edit ${item}`}
                          className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-blue-700 hover:bg-blue-50 transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteIndex(idx);
                              setEditingIndex(null);
                            }}
                            title={`Hapus ${item}`}
                            aria-label={`Hapus ${item}`}
                            className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

interface DivisiMasterSectionProps {
  items: string[];
  kasList: string[];
  kasWilayahMap: KasWilayahMap;
  defaultKasMap: DivisiDefaultKasMap;
  canDelete?: boolean;
  onAddDivisi: (divisiName: string, dualKas: DivisiDefaultKasEntry) => void;
  onEditDivisi: (idx: number, nextName: string, nextDualKas: DivisiDefaultKasEntry) => void;
  onDeleteDivisi: (idx: number) => void;
}

function DivisiMasterSection({
  items,
  kasList,
  kasWilayahMap,
  defaultKasMap,
  canDelete = true,
  onAddDivisi,
  onEditDivisi,
  onDeleteDivisi,
}: DivisiMasterSectionProps) {
  const [isAdding, setIsAdding] = useState(false);
  const [newValue, setNewValue] = useState('');
  const [newDefaultKasPs, setNewDefaultKasPs] = useState('');
  const [newDefaultKasMw, setNewDefaultKasMw] = useState('');
  const [addError, setAddError] = useState('');

  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editDefaultKasPs, setEditDefaultKasPs] = useState('');
  const [editDefaultKasMw, setEditDefaultKasMw] = useState('');
  const [editError, setEditError] = useState('');

  const [confirmDeleteIndex, setConfirmDeleteIndex] = useState<number | null>(null);

  const addInputRef = useRef<HTMLInputElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isAdding) addInputRef.current?.focus();
  }, [isAdding]);

  useEffect(() => {
    if (editingIndex !== null) editInputRef.current?.focus();
  }, [editingIndex]);

  const psKasOptions = kasList.filter((k) => getWilayahForKas(k, kasWilayahMap) === 'PS');
  const mwKasOptions = kasList.filter((k) => getWilayahForKas(k, kasWilayahMap) === 'MW');

  const renderKasOptions = (preferred: string[], other: string[], currentValue: string) => (
    <>
      <option value="">- Tidak Ada -</option>
      {currentValue && !kasList.includes(currentValue) && (
        <option value={currentValue}>{currentValue}</option>
      )}
      {preferred.length > 0 && (
        <optgroup label="Kas Wilayah Utama">
          {preferred.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </optgroup>
      )}
      {other.length > 0 && (
        <optgroup label="Kas Wilayah Lainnya">
          {other.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );

  const handleOpenAdd = () => {
    setIsAdding(true);
    setNewValue('');
    setNewDefaultKasPs('');
    setNewDefaultKasMw('');
    setAddError('');
    setEditingIndex(null);
    setConfirmDeleteIndex(null);
  };

  const handleAddSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newValue.trim();
    if (!trimmed) {
      setAddError('Nama Divisi tidak boleh kosong.');
      return;
    }
    if (items.some((item) => item.toLowerCase() === trimmed.toLowerCase())) {
      setAddError(`Divisi "${trimmed}" sudah ada dalam daftar.`);
      return;
    }
    onAddDivisi(trimmed, {
      ps: newDefaultKasPs.trim() || undefined,
      mw: newDefaultKasMw.trim() || undefined,
    });
    setNewValue('');
    setNewDefaultKasPs('');
    setNewDefaultKasMw('');
    setAddError('');
    setIsAdding(false);
  };

  const handleStartEdit = (idx: number) => {
    const divName = items[idx];
    const dual = getDualDefaultKasForDivisi(divName, defaultKasMap);
    setEditingIndex(idx);
    setEditValue(divName);
    setEditDefaultKasPs(dual.ps || '');
    setEditDefaultKasMw(dual.mw || '');
    setEditError('');
    setIsAdding(false);
    setConfirmDeleteIndex(null);
  };

  const handleSaveEdit = (idx: number) => {
    const trimmed = editValue.trim();
    if (!trimmed) {
      setEditError('Nama Divisi tidak boleh kosong.');
      return;
    }
    if (items.some((item, i) => i !== idx && item.toLowerCase() === trimmed.toLowerCase())) {
      setEditError(`Divisi "${trimmed}" sudah ada dalam daftar.`);
      return;
    }
    onEditDivisi(idx, trimmed, {
      ps: editDefaultKasPs.trim() || undefined,
      mw: editDefaultKasMw.trim() || undefined,
    });
    setEditingIndex(null);
    setEditValue('');
    setEditDefaultKasPs('');
    setEditDefaultKasMw('');
    setEditError('');
  };

  const handleDelete = (idx: number) => {
    if (!canDelete) return;
    onDeleteDivisi(idx);
    setConfirmDeleteIndex(null);
    if (editingIndex === idx) setEditingIndex(null);
  };

  const mappedCount = items.filter((d) => {
    const dual = getDualDefaultKasForDivisi(d, defaultKasMap);
    return Boolean(dual.ps || dual.mw);
  }).length;

  return (
    <section className="border border-slate-200 rounded-lg bg-white flex flex-col overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 bg-slate-50 border-b border-slate-200">
        <div className="flex items-baseline gap-2 flex-wrap">
          <h3 className="text-sm font-bold text-slate-900">Divisi &amp; Kas Default Ganda</h3>
          <span className="text-xs text-slate-500 tabular-nums">
            {items.length} data
            {mappedCount > 0 && ` · ${mappedCount} terpetakan`}
          </span>
        </div>

        <button
          type="button"
          onClick={handleOpenAdd}
          title="Tambah Divisi"
          aria-label="Tambah Divisi"
          className="inline-flex items-center justify-center w-8 h-8 rounded-md text-white bg-blue-700 hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      {/* Inline Add Input + Dual Kas Default (PS & MW) */}
      {isAdding && (
        <form
          onSubmit={handleAddSubmit}
          className="px-4 py-3 bg-blue-50/50 border-b border-slate-200 space-y-2.5"
        >
          <div className="flex items-center gap-2">
            <input
              ref={addInputRef}
              type="text"
              value={newValue}
              onChange={(e) => {
                setNewValue(e.target.value);
                if (addError) setAddError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setIsAdding(false);
                  setAddError('');
                }
              }}
              placeholder="Ketik nama divisi baru (misal: ABC, UNICHARM, M1 MW)..."
              className="flex-1 min-w-0 px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
            <button
              type="submit"
              title="Simpan"
              aria-label="Simpan Divisi baru"
              className="inline-flex items-center justify-center w-8 h-8 rounded-md text-white bg-emerald-700 hover:bg-emerald-800 transition-colors cursor-pointer shrink-0"
            >
              <Check className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setIsAdding(false);
                setAddError('');
              }}
              title="Batal"
              aria-label="Batal tambah"
              className="inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-600 bg-white hover:bg-slate-100 border border-slate-300 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-sky-900">Kas Default Poso (PS)</span>
              <select
                value={newDefaultKasPs}
                onChange={(e) => setNewDefaultKasPs(e.target.value)}
                aria-label="Kas Default Poso (PS)"
                className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {renderKasOptions(psKasOptions, mwKasOptions, newDefaultKasPs)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-emerald-900">
                Kas Default Morowali (MW)
              </span>
              <select
                value={newDefaultKasMw}
                onChange={(e) => setNewDefaultKasMw(e.target.value)}
                aria-label="Kas Default Morowali (MW)"
                className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {renderKasOptions(mwKasOptions, psKasOptions, newDefaultKasMw)}
              </select>
            </label>
          </div>
          {addError && <p className="text-xs text-red-600 font-medium">{addError}</p>}
        </form>
      )}

      {/* Daftar Divisi */}
      <div className="divide-y divide-slate-200">
        {items.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-slate-500">
            Belum ada data Divisi. Klik tombol <strong>+</strong> di kanan atas untuk menambahkan.
          </div>
        ) : (
          items.map((item, idx) => {
            const isEditingRow = editingIndex === idx;
            const isConfirmingDelete = confirmDeleteIndex === idx;
            const dualKas = getDualDefaultKasForDivisi(item, defaultKasMap);

            return (
              <div
                key={`${item}-${idx}`}
                className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/80 transition-colors"
              >
                {isEditingRow ? (
                  <div className="flex-1 space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono tabular-nums text-slate-400 w-6 shrink-0">
                        {idx + 1}.
                      </span>
                      <input
                        ref={editInputRef}
                        type="text"
                        value={editValue}
                        onChange={(e) => {
                          setEditValue(e.target.value);
                          if (editError) setEditError('');
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSaveEdit(idx);
                          } else if (e.key === 'Escape') {
                            setEditingIndex(null);
                            setEditError('');
                          }
                        }}
                        aria-label="Ubah nama Divisi"
                        className="flex-1 min-w-0 px-2.5 py-1 text-sm text-slate-900 bg-white border border-blue-500 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveEdit(idx)}
                        title="Simpan perubahan"
                        aria-label="Simpan perubahan"
                        className="inline-flex items-center justify-center w-7 h-7 rounded text-white bg-emerald-700 hover:bg-emerald-800 transition-colors cursor-pointer shrink-0"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingIndex(null);
                          setEditError('');
                        }}
                        title="Batal"
                        aria-label="Batal ubah"
                        className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-600 bg-white hover:bg-slate-100 border border-slate-300 transition-colors cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-8">
                      <label className="flex flex-col gap-0.5">
                        <span className="text-[10px] font-semibold text-sky-900">
                          Kas Default Poso (PS)
                        </span>
                        <select
                          value={editDefaultKasPs}
                          onChange={(e) => setEditDefaultKasPs(e.target.value)}
                          aria-label={`Kas Default Poso untuk ${editValue || item}`}
                          className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        >
                          {renderKasOptions(psKasOptions, mwKasOptions, editDefaultKasPs)}
                        </select>
                      </label>
                      <label className="flex flex-col gap-0.5">
                        <span className="text-[10px] font-semibold text-emerald-900">
                          Kas Default Morowali (MW)
                        </span>
                        <select
                          value={editDefaultKasMw}
                          onChange={(e) => setEditDefaultKasMw(e.target.value)}
                          aria-label={`Kas Default Morowali untuk ${editValue || item}`}
                          className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                        >
                          {renderKasOptions(mwKasOptions, psKasOptions, editDefaultKasMw)}
                        </select>
                      </label>
                    </div>
                    {editError && (
                      <p className="text-xs text-red-600 font-medium pl-8">{editError}</p>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <span className="text-xs font-mono tabular-nums text-slate-400 w-6 shrink-0">
                        {idx + 1}.
                      </span>
                      <span className="text-sm font-medium text-slate-800 truncate mr-1">
                        {item}
                      </span>
                      {dualKas.ps && (
                        <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-medium text-sky-800 bg-sky-50 border border-sky-200 rounded whitespace-nowrap">
                          PS: {dualKas.ps}
                        </span>
                      )}
                      {dualKas.mw && (
                        <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded whitespace-nowrap">
                          MW: {dualKas.mw}
                        </span>
                      )}
                      {!dualKas.ps && !dualKas.mw && (
                        <span className="inline-flex items-center px-1.5 py-0.5 text-[11px] text-slate-400 bg-slate-50 border border-slate-200 rounded whitespace-nowrap">
                          Default: -
                        </span>
                      )}
                    </div>

                    {canDelete && isConfirmingDelete ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-xs text-red-700 font-medium">Hapus?</span>
                        <button
                          type="button"
                          onClick={() => handleDelete(idx)}
                          className="px-2 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded transition-colors cursor-pointer"
                        >
                          Ya
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteIndex(null)}
                          className="px-2 py-1 text-xs font-medium text-slate-600 bg-white hover:bg-slate-100 border border-slate-300 rounded transition-colors cursor-pointer"
                        >
                          Batal
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(idx)}
                          title={`Edit ${item} & Kas Default Ganda`}
                          aria-label={`Edit ${item}`}
                          className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-blue-700 hover:bg-blue-50 transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteIndex(idx);
                              setEditingIndex(null);
                            }}
                            title={`Hapus ${item}`}
                            aria-label={`Hapus ${item}`}
                            className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

type SetupTab = 'general' | 'users' | 'backup' | 'firebase';

interface SetupModuleProps {
  companyName: string;
  onUpdateCompanyName: (newName: string) => void;
  onDatabaseChanged?: () => void;
  onNavigateMenu?: (menu: MenuKey) => void;
}

export function SetupModule({
  companyName,
  onUpdateCompanyName,
  onDatabaseChanged,
  onNavigateMenu,
}: SetupModuleProps) {
  const { session, isAdministrator, canDeleteData, canManageUsers } = useAuth();
  const [activeTab, setActiveTab] = useState<SetupTab>('general');
  const [nameInput, setNameInput] = useState(companyName);
  const [companyError, setCompanyError] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [isSyncingBranches, setIsSyncingBranches] = useState(false);
  const [lastBranchSyncResult, setLastBranchSyncResult] =
    useState<LegacyBranchSyncResult | null>(null);
  const [isSyncingPenjualanStatus, setIsSyncingPenjualanStatus] = useState(false);
  const [lastPenjualanSyncResult, setLastPenjualanSyncResult] =
    useState<PenjualanTTRecalculationResult | null>(null);

  const [divisiList, setDivisiList] = useState<string[]>(() => loadMasterDivisi());
  const [kasList, setKasList] = useState<string[]>(() => loadMasterKas());
  const [kasWilayahMap, setKasWilayahMap] = useState<KasWilayahMap>(() => loadKasWilayahMap());
  const [divisiDefaultKasMap, setDivisiDefaultKasMap] = useState<DivisiDefaultKasMap>(() =>
    loadDivisiDefaultKasMap()
  );
  const [cutoffAuditDate, setCutoffAuditDate] = useState<string>(() => loadCutoffAuditDate());
  const [backupReminderDue, setBackupReminderDue] = useState<boolean>(
    () => getBackupReminderStatus(getLastBackupTimestamp()).isOverdue
  );

  useEffect(() => {
    if (!canDeleteData && activeTab === 'backup') {
      setActiveTab('general');
    }
    if (!canManageUsers && activeTab === 'users') {
      setActiveTab('general');
    }
  }, [canDeleteData, canManageUsers, activeTab]);

  useEffect(() => {
    setNameInput(companyName);
  }, [companyName]);

  useEffect(() => {
    const handleCloudSync = () => {
      setDivisiList(loadMasterDivisi());
      setKasList(loadMasterKas());
      setKasWilayahMap(loadKasWilayahMap());
      setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
      setCutoffAuditDate(loadCutoffAuditDate());
    };
    window.addEventListener(CLOUD_SYNC_EVENT_NAME, handleCloudSync);
    return () => window.removeEventListener(CLOUD_SYNC_EVENT_NAME, handleCloudSync);
  }, []);

  const handleDatabaseChanged = () => {
    setDivisiList(loadMasterDivisi());
    setKasList(loadMasterKas());
    setKasWilayahMap(loadKasWilayahMap());
    setDivisiDefaultKasMap(loadDivisiDefaultKasMap());
    setCutoffAuditDate(loadCutoffAuditDate());
    setBackupReminderDue(getBackupReminderStatus(getLastBackupTimestamp()).isOverdue);
    onDatabaseChanged?.();
  };

  const triggerNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((current) => (current === msg ? null : current));
    }, 3000);
  };

  const handleSaveCompany = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = nameInput.trim();
    if (!trimmed) {
      setCompanyError('Nama Perusahaan tidak boleh kosong.');
      return;
    }
    setCompanyError('');
    if (trimmed !== companyName) {
      void recordAuditLog({
        modul: 'Setup',
        aksi: 'EDIT',
        referensi: 'Identitas Perusahaan',
        ringkasanPerubahan: `Nama Perusahaan: ${companyName} → ${trimmed}`,
      });
    }
    onUpdateCompanyName(trimmed);
    triggerNotice('Nama Perusahaan berhasil diperbarui.');
  };

  const handleResetCompany = () => {
    setNameInput(DEFAULT_COMPANY_NAME);
    setCompanyError('');
    if (companyName !== DEFAULT_COMPANY_NAME) {
      void recordAuditLog({
        modul: 'Setup',
        aksi: 'EDIT',
        referensi: 'Identitas Perusahaan',
        ringkasanPerubahan: `Nama Perusahaan: ${companyName} → ${DEFAULT_COMPANY_NAME}`,
      });
    }
    onUpdateCompanyName(DEFAULT_COMPANY_NAME);
    triggerNotice('Nama Perusahaan dikembalikan ke default.');
  };

  const handleSaveCutoffDate = (e: FormEvent) => {
    e.preventDefault();
    const prevCutoff = loadCutoffAuditDate();
    saveCutoffAuditDate(cutoffAuditDate);
    if (prevCutoff !== cutoffAuditDate) {
      void recordAuditLog({
        modul: 'Setup',
        aksi: 'EDIT',
        referensi: 'Tanggal Cutoff Audit',
        ringkasanPerubahan: `Cutoff Audit: ${prevCutoff ? formatDateDDMMYYYY(prevCutoff) : '-'} → ${cutoffAuditDate ? formatDateDDMMYYYY(cutoffAuditDate) : '-'}`,
      });
    }
    triggerNotice(
      cutoffAuditDate
        ? `Tanggal mulai audit nomor urut ditetapkan: ${formatDateDDMMYYYY(cutoffAuditDate)}.`
        : 'Tanggal cutoff audit dikosongkan (seluruh data Penjualan dievaluasi).'
    );
  };

  const handleClearCutoffDate = () => {
    const prevCutoff = loadCutoffAuditDate();
    setCutoffAuditDate('');
    saveCutoffAuditDate('');
    if (prevCutoff) {
      void recordAuditLog({
        modul: 'Setup',
        aksi: 'EDIT',
        referensi: 'Tanggal Cutoff Audit',
        ringkasanPerubahan: `Cutoff Audit: ${formatDateDDMMYYYY(prevCutoff)} → -`,
      });
    }
    triggerNotice('Tanggal cutoff audit dikosongkan.');
  };

  const handleSyncLegacyBranches = () => {
    if (!isAdministrator || isSyncingBranches) return;
    setIsSyncingBranches(true);
    try {
      const result = syncAllLegacyDocumentBranches();
      setLastBranchSyncResult(result);

      const parts: string[] = [];
      if (result.penjualanFixed > 0) parts.push(`${result.penjualanFixed} Penjualan`);
      if (result.kanvasFixed > 0) parts.push(`${result.kanvasFixed} Muatan Kanvas`);
      if (result.tandaTerimaFixed > 0) parts.push(`${result.tandaTerimaFixed} Tanda Terima`);
      if (result.deliveryFixed > 0) parts.push(`${result.deliveryFixed} Delivery`);
      if (result.setoranFixed > 0) parts.push(`${result.setoranFixed} Setoran`);
      if (result.pendingFixed > 0) parts.push(`${result.pendingFixed} Pending`);
      if (result.kreditFixed > 0) parts.push(`${result.kreditFixed} Kredit`);

      if (result.totalFixed > 0) {
        void recordAuditLog({
          modul: 'Setup',
          aksi: 'EDIT',
          referensi: 'Sinkronisasi Cabang Dokumen Lama',
          ringkasanPerubahan: `Berhasil menyelaraskan cabang PS/MW pada ${result.totalFixed} dokumen (${parts.join(', ')})`,
        });
        handleDatabaseChanged();
        triggerNotice(
          `Sinkronisasi selesai: ${result.totalFixed} dokumen berhasil diselaraskan ke cabang yang sesuai.`
        );
      } else {
        triggerNotice('Seluruh data cabang dokumen sudah sinkron (0 dokumen perlu diperbaiki).');
      }
    } finally {
      setIsSyncingBranches(false);
    }
  };

  const handleSyncPenjualanStatusAndSaldo = () => {
    if (!isAdministrator || isSyncingPenjualanStatus) return;
    setIsSyncingPenjualanStatus(true);
    try {
      const result = syncAllPenjualanStatusAndSaldoFromTandaTerima({
        actor: session,
        logAudit: true,
      });
      setLastPenjualanSyncResult(result);
      if (result.totalPenjualanUpdated > 0 || result.normalizedTTStatusCount > 0) {
        handleDatabaseChanged();
        triggerNotice(
          `Sinkronisasi selesai: ${result.totalPenjualanUpdated} faktur Penjualan & ${result.normalizedTTStatusCount} Tanda Terima diperbarui.`
        );
      } else {
        triggerNotice(
          `Pemeriksaan selesai (${result.totalScanned} faktur) — seluruh status & saldo sudah sinkron.`
        );
      }
    } finally {
      setIsSyncingPenjualanStatus(false);
    }
  };

  const formatDualLabel = (entry: DivisiDefaultKasEntry): string => {
    const parts: string[] = [];
    if (entry.ps) parts.push(`PS: ${entry.ps}`);
    if (entry.mw) parts.push(`MW: ${entry.mw}`);
    return parts.length > 0 ? parts.join(' | ') : '-';
  };

  const handleAddDivisi = (divisiName: string, dualKas: DivisiDefaultKasEntry) => {
    const nextList = [...divisiList, divisiName];
    const nextMap: DivisiDefaultKasMap = { ...divisiDefaultKasMap };
    if (dualKas.ps || dualKas.mw) {
      nextMap[divisiName] = {
        ...(dualKas.ps ? { ps: dualKas.ps } : {}),
        ...(dualKas.mw ? { mw: dualKas.mw } : {}),
      };
    }
    setDivisiList(nextList);
    saveMasterDivisi(nextList);
    setDivisiDefaultKasMap(nextMap);
    saveDivisiDefaultKasMap(nextMap);
    void recordAuditLog({
      modul: 'Master Divisi',
      aksi: 'TAMBAH',
      referensi: divisiName,
      ringkasanPerubahan:
        dualKas.ps || dualKas.mw
          ? `Divisi baru ditambahkan: ${divisiName} (Kas Default ${formatDualLabel(dualKas)})`
          : `Divisi baru ditambahkan: ${divisiName}`,
    });
    triggerNotice(`Divisi "${divisiName}" berhasil ditambahkan.`);
  };

  const handleEditDivisi = (
    idx: number,
    nextName: string,
    nextDualKas: DivisiDefaultKasEntry
  ) => {
    const prevName = divisiList[idx];
    const prevDual = getDualDefaultKasForDivisi(prevName, divisiDefaultKasMap);
    const nextList = divisiList.map((item, i) => (i === idx ? nextName : item));

    const nextMap: DivisiDefaultKasMap = {};
    for (const [k, v] of Object.entries(divisiDefaultKasMap)) {
      if (k.trim().toLowerCase() === prevName.trim().toLowerCase()) continue;
      nextMap[k] = v;
    }
    if (nextDualKas.ps || nextDualKas.mw) {
      nextMap[nextName] = {
        ...(nextDualKas.ps ? { ps: nextDualKas.ps } : {}),
        ...(nextDualKas.mw ? { mw: nextDualKas.mw } : {}),
      };
    }

    setDivisiList(nextList);
    saveMasterDivisi(nextList);
    setDivisiDefaultKasMap(nextMap);
    saveDivisiDefaultKasMap(nextMap);

    const changes: string[] = [];
    if (prevName !== nextName) {
      changes.push(`Nama Divisi: ${prevName} → ${nextName}`);
    }
    if ((prevDual.ps || '') !== (nextDualKas.ps || '')) {
      changes.push(`Kas Default PS: ${prevDual.ps || '-'} → ${nextDualKas.ps || '-'}`);
    }
    if ((prevDual.mw || '') !== (nextDualKas.mw || '')) {
      changes.push(`Kas Default MW: ${prevDual.mw || '-'} → ${nextDualKas.mw || '-'}`);
    }
    if (changes.length > 0) {
      void recordAuditLog({
        modul: 'Master Divisi',
        aksi: 'EDIT',
        referensi: nextName,
        ringkasanPerubahan: changes.join('; '),
      });
    }
    triggerNotice(`Master Divisi "${nextName}" berhasil diperbarui.`);
  };

  const handleDeleteDivisi = (idx: number) => {
    const removed = divisiList[idx];
    const nextList = divisiList.filter((_, i) => i !== idx);
    const nextMap: DivisiDefaultKasMap = {};
    for (const [k, v] of Object.entries(divisiDefaultKasMap)) {
      if (k.trim().toLowerCase() === removed.trim().toLowerCase()) continue;
      nextMap[k] = v;
    }

    setDivisiList(nextList);
    saveMasterDivisi(nextList);
    setDivisiDefaultKasMap(nextMap);
    saveDivisiDefaultKasMap(nextMap);
    void recordAuditLog({
      modul: 'Master Divisi',
      aksi: 'HAPUS',
      referensi: removed,
      ringkasanPerubahan: `Divisi dihapus: ${removed}`,
    });
    triggerNotice(`Divisi "${removed}" dihapus dari Master Data.`);
  };

  const handleAddKas = (kasName: string, wilayah: CabangWilayah) => {
    const nextList = [...kasList, kasName];
    const nextWilayahMap: KasWilayahMap = { ...kasWilayahMap, [kasName]: wilayah };
    setKasList(nextList);
    saveMasterKas(nextList);
    setKasWilayahMap(nextWilayahMap);
    saveKasWilayahMap(nextWilayahMap);
    void recordAuditLog({
      modul: 'Master Kas',
      aksi: 'TAMBAH',
      referensi: kasName,
      ringkasanPerubahan: `Kas baru ditambahkan: ${kasName} (Wilayah: ${wilayah === 'PS' ? 'Poso Seri 1' : 'Morowali Seri 2'})`,
    });
    triggerNotice(`Kas "${kasName}" berhasil ditambahkan.`);
  };

  const handleEditKas = (idx: number, nextName: string, nextWilayah: CabangWilayah) => {
    const prevName = kasList[idx];
    const prevWilayah = getWilayahForKas(prevName, kasWilayahMap);
    const nextList = kasList.map((item, i) => (i === idx ? nextName : item));

    const nextWilayahMap: KasWilayahMap = {};
    for (const [k, v] of Object.entries(kasWilayahMap)) {
      if (k.trim().toLowerCase() === prevName.trim().toLowerCase()) continue;
      nextWilayahMap[k] = v;
    }
    nextWilayahMap[nextName] = nextWilayah;

    setKasList(nextList);
    saveMasterKas(nextList);
    setKasWilayahMap(nextWilayahMap);
    saveKasWilayahMap(nextWilayahMap);

    // Keep Divisi dual default Kas references synced if Kas was renamed
    if (prevName !== nextName) {
      const oldLower = prevName.trim().toLowerCase();
      let mapChanged = false;
      const nextMap: DivisiDefaultKasMap = {};
      for (const [divKey, dual] of Object.entries(divisiDefaultKasMap)) {
        const nextEntry: DivisiDefaultKasEntry = { ...dual };
        if (nextEntry.ps && nextEntry.ps.trim().toLowerCase() === oldLower) {
          nextEntry.ps = nextName;
          mapChanged = true;
        }
        if (nextEntry.mw && nextEntry.mw.trim().toLowerCase() === oldLower) {
          nextEntry.mw = nextName;
          mapChanged = true;
        }
        nextMap[divKey] = nextEntry;
      }
      if (mapChanged) {
        setDivisiDefaultKasMap(nextMap);
        saveDivisiDefaultKasMap(nextMap);
      }
    }

    const changes: string[] = [];
    if (prevName !== nextName) changes.push(`Nama Kas: ${prevName} → ${nextName}`);
    if (prevWilayah !== nextWilayah) {
      changes.push(
        `Wilayah: ${prevWilayah === 'PS' ? 'Poso (PS)' : 'Morowali (MW)'} → ${nextWilayah === 'PS' ? 'Poso (PS)' : 'Morowali (MW)'}`
      );
    }
    if (changes.length > 0) {
      void recordAuditLog({
        modul: 'Master Kas',
        aksi: 'EDIT',
        referensi: nextName,
        ringkasanPerubahan: changes.join('; '),
      });
    }
    triggerNotice(`Master Kas "${nextName}" berhasil diperbarui.`);
  };

  const handleDeleteKas = (idx: number) => {
    const removed = kasList[idx];
    const nextList = kasList.filter((_, i) => i !== idx);
    const nextWilayahMap: KasWilayahMap = {};
    for (const [k, v] of Object.entries(kasWilayahMap)) {
      if (k.trim().toLowerCase() === removed.trim().toLowerCase()) continue;
      nextWilayahMap[k] = v;
    }

    setKasList(nextList);
    saveMasterKas(nextList);
    setKasWilayahMap(nextWilayahMap);
    saveKasWilayahMap(nextWilayahMap);

    // Clean deleted Kas from Divisi Default Kas references
    const removedLower = removed.trim().toLowerCase();
    let mapChanged = false;
    const nextMap: DivisiDefaultKasMap = {};
    for (const [divKey, dual] of Object.entries(divisiDefaultKasMap)) {
      const nextEntry: DivisiDefaultKasEntry = { ...dual };
      if (nextEntry.ps && nextEntry.ps.trim().toLowerCase() === removedLower) {
        delete nextEntry.ps;
        mapChanged = true;
      }
      if (nextEntry.mw && nextEntry.mw.trim().toLowerCase() === removedLower) {
        delete nextEntry.mw;
        mapChanged = true;
      }
      if (nextEntry.ps || nextEntry.mw) {
        nextMap[divKey] = nextEntry;
      }
    }
    if (mapChanged) {
      setDivisiDefaultKasMap(nextMap);
      saveDivisiDefaultKasMap(nextMap);
    }

    void recordAuditLog({
      modul: 'Master Kas',
      aksi: 'HAPUS',
      referensi: removed,
      ringkasanPerubahan: `Kas dihapus: ${removed}`,
    });
    triggerNotice(`Kas "${removed}" dihapus dari Master Data.`);
  };

  return (
    <div className="flex flex-col h-full">
      {/* Page Title & Tabs */}
      <div className="px-5 sm:px-6 pt-4 pb-0 border-b border-slate-200 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">Setup</h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Identitas Perusahaan
              <span aria-hidden="true" className="mx-1.5">·</span>
              {divisiList.length} Divisi
              <span aria-hidden="true" className="mx-1.5">·</span>
              {kasList.length} Kas
            </p>
          </div>

          {notice && (
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <Check className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}
        </div>

        {/* Sub-navigation Tabs */}
        <div
          className="flex items-center gap-1 -mb-px overflow-x-auto"
          role="tablist"
          aria-label="Menu Setup"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'general'}
            onClick={() => setActiveTab('general')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'general'
                ? 'border-blue-700 text-blue-800'
                : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
            }`}
          >
            <Settings className="w-4 h-4 shrink-0" />
            Pengaturan Umum &amp; Master
          </button>

          {canManageUsers && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'users'}
              onClick={() => setActiveTab('users')}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'users'
                  ? 'border-blue-700 text-blue-800'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
              }`}
            >
              <Users className="w-4 h-4 shrink-0" />
              Manajemen User &amp; Hak Akses
            </button>
          )}

          {canDeleteData && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'backup'}
              onClick={() => {
                setActiveTab('backup');
                setBackupReminderDue(getBackupReminderStatus(getLastBackupTimestamp()).isOverdue);
              }}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'backup'
                  ? 'border-blue-700 text-blue-800'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
              }`}
            >
              <Database className="w-4 h-4 shrink-0" />
              Backup &amp; Restore Data
              {backupReminderDue && (
                <span
                  className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                  title="Disarankan melakukan Backup data berkala"
                />
              )}
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'firebase'}
            onClick={() => setActiveTab('firebase')}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'firebase'
                ? 'border-blue-700 text-blue-800'
                : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
            }`}
          >
            <Cloud className="w-4 h-4 shrink-0" />
            Cloud Sync (Firebase)
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-5 sm:px-6 py-5 space-y-6">
        {canManageUsers && activeTab === 'users' ? (
          <UserManagementModule embedded />
        ) : canDeleteData && activeTab === 'backup' ? (
          <BackupRestorePanel
            onNotify={(msg) => {
              triggerNotice(msg);
              setBackupReminderDue(getBackupReminderStatus(getLastBackupTimestamp()).isOverdue);
            }}
            onDatabaseChanged={handleDatabaseChanged}
          />
        ) : activeTab === 'firebase' ? (
          <FirebaseSyncPanel
            onNotify={triggerNotice}
            onDatabaseChanged={handleDatabaseChanged}
            onOpenTutupBuku={onNavigateMenu ? () => onNavigateMenu('tutup-buku') : undefined}
          />
        ) : (
          <>
            {/* 0. Status Penggunaan & Kapasitas Firebase */}
            <FirebaseUsageCard
              canOpenTutupBuku={canDeleteData}
              onOpenTutupBuku={onNavigateMenu ? () => onNavigateMenu('tutup-buku') : undefined}
              onNotify={triggerNotice}
            />

            {/* 1. Pengaturan Identitas Perusahaan */}
            <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
              <div className="flex items-center gap-2.5 px-4 py-3 bg-slate-50 border-b border-slate-200">
                <Building2 className="w-4 h-4 text-slate-600 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">Identitas Perusahaan</h3>
              </div>

              <form onSubmit={handleSaveCompany} className="p-4 sm:p-5">
                <div className="flex flex-col md:flex-row md:items-center gap-3 md:gap-6">
                  <label
                    htmlFor="company-name-input"
                    className="text-sm font-semibold text-slate-800 md:w-44 shrink-0"
                  >
                    Nama Perusahaan
                  </label>

                  <div className="flex-1 flex flex-col sm:flex-row sm:items-center gap-2.5">
                    <input
                      id="company-name-input"
                      type="text"
                      value={nameInput}
                      onChange={(e) => {
                        setNameInput(e.target.value);
                        if (companyError) setCompanyError('');
                      }}
                      placeholder="Masukkan Nama Perusahaan"
                      className="flex-1 min-w-0 px-3.5 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition-colors"
                    />

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Save className="w-4 h-4" />
                        Simpan
                      </button>

                      <button
                        type="button"
                        onClick={handleResetCompany}
                        title="Reset ke CV. Hero Sukses Makmur"
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4 text-slate-500" />
                        Default
                      </button>
                    </div>
                  </div>
                </div>

                {companyError && (
                  <p className="mt-2 md:pl-50 text-xs text-red-600 font-medium">{companyError}</p>
                )}
              </form>
            </section>

            {/* 2. Pengaturan Tanggal Mulai Audit Nomor Urut (Cutoff Saldo Awal) */}
            <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
              <div className="flex items-center gap-2.5 px-4 py-3 bg-slate-50 border-b border-slate-200">
                <CalendarCheck className="w-4 h-4 text-slate-600 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">
                  Pengaturan Audit Nomor Urut (Cutoff Saldo Awal)
                </h3>
              </div>

              <form onSubmit={handleSaveCutoffDate} className="p-4 sm:p-5 space-y-2.5">
                <div className="flex flex-col md:flex-row md:items-center gap-3 md:gap-6">
                  <label
                    htmlFor="cutoff-audit-date-input"
                    className="text-sm font-semibold text-slate-800 md:w-44 shrink-0"
                  >
                    Tgl Mulai Audit Nomor Urut
                  </label>

                  <div className="flex-1 flex flex-col sm:flex-row sm:items-center gap-2.5">
                    <input
                      id="cutoff-audit-date-input"
                      type="date"
                      value={cutoffAuditDate}
                      onChange={(e) => setCutoffAuditDate(e.target.value)}
                      className="w-full sm:w-56 px-3.5 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition-colors"
                    />

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Save className="w-4 h-4" />
                        Simpan
                      </button>

                      {cutoffAuditDate && (
                        <button
                          type="button"
                          onClick={handleClearCutoffDate}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <X className="w-4 h-4 text-slate-500" />
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <p className="text-xs text-slate-500 md:pl-50 leading-relaxed">
                  Deteksi nomor rekap &amp; nomor faktur loncat di menu <strong>Beranda</strong>{' '}
                  hanya memeriksa transaksi Penjualan dengan Tanggal Faktur{' '}
                  <span className="font-mono font-medium text-slate-700">&ge;</span> tanggal cutoff
                  ini agar saldo awal lama tidak memicu peringatan palsu.
                </p>
              </form>
            </section>

            {/* 2b. Utilitas Sinkronisasi Ulang Cabang Dokumen Lama (Khusus Administrator) */}
            {isAdministrator && (
              <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
                <div className="flex items-center justify-between gap-2.5 px-4 py-3 bg-slate-50 border-b border-slate-200">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <RefreshCw className="w-4 h-4 text-blue-700 shrink-0" />
                    <h3 className="text-sm font-bold text-slate-900">
                      Sinkronisasi Cabang Dokumen Lama (PS &harr; MW)
                    </h3>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-600 bg-slate-200/70 px-2 py-0.5 rounded shrink-0">
                    Khusus Administrator
                  </span>
                </div>

                <div className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
                      Memindai data tersimpan pada <strong>Penjualan</strong>,{' '}
                      <strong>Kanvas</strong>, <strong>Tanda Terima</strong>,{' '}
                      <strong>Delivery</strong>, <strong>Setoran</strong>,{' '}
                      <strong>Faktur Pending</strong>, dan <strong>List Kredit</strong> untuk
                      memperbaiki label cabang divisi <span className="font-mono font-semibold text-slate-800">MW</span>{' '}
                      (seperti <span className="font-mono">M3 MW</span>, <span className="font-mono">M1 MW</span>,{' '}
                      <span className="font-mono">NESTLE MW</span>, <span className="font-mono">UNIFAM</span>)
                      serta menyelaraskan Tanda Terima &amp; Delivery agar mengikuti perubahan cabang terbaru di Penjualan
                      (tetap menjaga Tanda Terima pecah lintas cabang).
                    </p>

                    <button
                      type="button"
                      onClick={handleSyncLegacyBranches}
                      disabled={isSyncingBranches}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-4 h-4 shrink-0 ${isSyncingBranches ? 'animate-spin' : ''}`}
                      />
                      {isSyncingBranches
                        ? 'Menyinkronkan...'
                        : 'Sinkronkan Ulang Cabang Dokumen Lama'}
                    </button>
                  </div>

                  {lastBranchSyncResult && (
                    <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                      {lastBranchSyncResult.totalFixed === 0 ? (
                        <span className="font-medium text-emerald-700">
                          Pemeriksaan selesai — seluruh dokumen sudah memiliki label cabang yang sesuai (0 perubahan).
                        </span>
                      ) : (
                        <div className="space-y-1">
                          <div className="font-semibold text-emerald-800">
                            {lastBranchSyncResult.totalFixed} dokumen diperbarui &amp; disinkronkan ke Firebase:
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                            <span>Penjualan: <strong>{lastBranchSyncResult.penjualanFixed}</strong></span>
                            <span>Kanvas: <strong>{lastBranchSyncResult.kanvasFixed}</strong></span>
                            <span>Tanda Terima: <strong>{lastBranchSyncResult.tandaTerimaFixed}</strong></span>
                            <span>Delivery: <strong>{lastBranchSyncResult.deliveryFixed}</strong></span>
                            <span>Setoran: <strong>{lastBranchSyncResult.setoranFixed}</strong></span>
                            <span>Pending: <strong>{lastBranchSyncResult.pendingFixed}</strong></span>
                            <span>Kredit: <strong>{lastBranchSyncResult.kreditFixed}</strong></span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* 2c. Utilitas Sinkronkan Ulang Status & Saldo Faktur (Penjualan <-> Tanda Terima) */}
            {isAdministrator && (
              <section className="border border-slate-200 rounded-lg bg-white overflow-hidden">
                <div className="flex items-center justify-between gap-2.5 px-4 py-3 bg-slate-50 border-b border-slate-200">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <RotateCcw className="w-4 h-4 text-emerald-700 shrink-0" />
                    <h3 className="text-sm font-bold text-slate-900">
                      Sinkronkan Ulang Status &amp; Saldo Faktur (Penjualan &harr; Tanda Terima)
                    </h3>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-600 bg-slate-200/70 px-2 py-0.5 rounded shrink-0">
                    Pemulihan Faktur Terkunci
                  </span>
                </div>

                <div className="p-4 sm:p-5 space-y-3">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
                      Memindai seluruh faktur <strong>Penjualan</strong> terhadap daftar{' '}
                      <strong>Tanda Terima</strong> aktif: mengembalikan faktur yang tidak lagi memiliki
                      Tanda Terima ke status <strong>Open</strong> (membuka kunci agar bisa ditarik ulang),
                      menjaga sisa saldo faktur tidak pernah minus ketika nominal manual TT lebih besar,
                      dan menormalisasi status Tanda Terima selesai menjadi{' '}
                      <strong>Final TT / Siap Kirim</strong> agar tetap muncul di antrean Delivery.
                    </p>

                    <button
                      type="button"
                      onClick={handleSyncPenjualanStatusAndSaldo}
                      disabled={isSyncingPenjualanStatus}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-4 h-4 shrink-0 ${isSyncingPenjualanStatus ? 'animate-spin' : ''}`}
                      />
                      {isSyncingPenjualanStatus
                        ? 'Menyinkronkan...'
                        : 'Sinkronkan Ulang Status & Saldo Faktur'}
                    </button>
                  </div>

                  {lastPenjualanSyncResult && (
                    <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                      {lastPenjualanSyncResult.totalPenjualanUpdated === 0 &&
                      lastPenjualanSyncResult.normalizedTTStatusCount === 0 ? (
                        <span className="font-medium text-emerald-700">
                          Pemeriksaan selesai ({lastPenjualanSyncResult.totalScanned} faktur dipindai) — seluruh status &amp; saldo faktur sudah sinkron (0 perubahan).
                        </span>
                      ) : (
                        <div className="space-y-1">
                          <div className="font-semibold text-emerald-800">
                            Sinkronisasi selesai ({lastPenjualanSyncResult.totalScanned} faktur dipindai):{' '}
                            {lastPenjualanSyncResult.totalPenjualanUpdated} faktur Penjualan &amp;{' '}
                            {lastPenjualanSyncResult.normalizedTTStatusCount} baris Tanda Terima diperbarui ke Firebase:
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                            <span>Dipulihkan ke Open: <strong>{lastPenjualanSyncResult.unlockedToOpen}</strong></span>
                            <span>Sebagian TT: <strong>{lastPenjualanSyncResult.updatedToPartial}</strong></span>
                            <span>Final TT / Siap Kirim: <strong>{lastPenjualanSyncResult.updatedToFinalTT}</strong></span>
                            <span>Aktif / Menunggu Centang: <strong>{lastPenjualanSyncResult.updatedToAktif}</strong></span>
                            <span>TT Dinormalisasi: <strong>{lastPenjualanSyncResult.normalizedTTStatusCount}</strong></span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* 3 & 4. Master Data Divisi (Kas Default Ganda) dan Kas (Kelompok Wilayah) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
              <DivisiMasterSection
                items={divisiList}
                kasList={kasList}
                kasWilayahMap={kasWilayahMap}
                defaultKasMap={divisiDefaultKasMap}
                canDelete={canDeleteData}
                onAddDivisi={handleAddDivisi}
                onEditDivisi={handleEditDivisi}
                onDeleteDivisi={handleDeleteDivisi}
              />

              <KasMasterSection
                items={kasList}
                kasWilayahMap={kasWilayahMap}
                canDelete={canDeleteData}
                onAddKas={handleAddKas}
                onEditKas={handleEditKas}
                onDeleteKas={handleDeleteKas}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
