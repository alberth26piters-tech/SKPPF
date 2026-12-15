import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  Building2,
  CalendarCheck,
  Check,
  Cloud,
  Database,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { loadCutoffAuditDate, saveCutoffAuditDate } from '../../data/auditStorage';
import {
  loadMasterDivisi,
  loadMasterKas,
  saveMasterDivisi,
  saveMasterKas,
} from '../../data/masterDataStorage';
import { recordAuditLog } from '../../services/auditLogService';
import { CLOUD_SYNC_EVENT_NAME } from '../../services/firestoreSync';
import { AuditLogModule } from '../../types/auditLog';
import { MenuKey } from '../../types/navigation';
import { DEFAULT_COMPANY_NAME } from '../../types/penjualan';
import { getBackupReminderStatus, getLastBackupTimestamp } from '../../utils/backupRestore';
import { formatDateDDMMYYYY } from '../../utils/format';
import { BackupRestorePanel } from './BackupRestorePanel';
import { FirebaseSyncPanel } from './FirebaseSyncPanel';
import { FirebaseUsageCard } from './FirebaseUsageCard';

interface MasterListSectionProps {
  title: string;
  itemLabel: string;
  placeholder: string;
  items: string[];
  canDelete?: boolean;
  onChangeItems: (next: string[]) => void;
}

function MasterListSection({
  title,
  itemLabel,
  placeholder,
  items,
  canDelete = true,
  onChangeItems,
}: MasterListSectionProps) {
  const [isAdding, setIsAdding] = useState(false);
  const [newValue, setNewValue] = useState('');
  const [addError, setAddError] = useState('');

  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editError, setEditError] = useState('');

  const [confirmDeleteIndex, setConfirmDeleteIndex] = useState<number | null>(null);

  const addInputRef = useRef<HTMLInputElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isAdding) {
      addInputRef.current?.focus();
    }
  }, [isAdding]);

  useEffect(() => {
    if (editingIndex !== null) {
      editInputRef.current?.focus();
    }
  }, [editingIndex]);

  const handleOpenAdd = () => {
    setIsAdding(true);
    setNewValue('');
    setAddError('');
    setEditingIndex(null);
    setConfirmDeleteIndex(null);
  };

  const handleAddSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newValue.trim();
    if (!trimmed) {
      setAddError(`Nama ${itemLabel} tidak boleh kosong.`);
      return;
    }
    const isDuplicate = items.some((item) => item.toLowerCase() === trimmed.toLowerCase());
    if (isDuplicate) {
      setAddError(`${itemLabel} "${trimmed}" sudah ada dalam daftar.`);
      return;
    }
    onChangeItems([...items, trimmed]);
    setNewValue('');
    setAddError('');
    setIsAdding(false);
  };

  const handleStartEdit = (idx: number) => {
    setEditingIndex(idx);
    setEditValue(items[idx]);
    setEditError('');
    setIsAdding(false);
    setConfirmDeleteIndex(null);
  };

  const handleSaveEdit = (idx: number) => {
    const trimmed = editValue.trim();
    if (!trimmed) {
      setEditError(`Nama ${itemLabel} tidak boleh kosong.`);
      return;
    }
    const isDuplicate = items.some(
      (item, i) => i !== idx && item.toLowerCase() === trimmed.toLowerCase()
    );
    if (isDuplicate) {
      setEditError(`${itemLabel} "${trimmed}" sudah ada dalam daftar.`);
      return;
    }
    const updated = items.map((item, i) => (i === idx ? trimmed : item));
    onChangeItems(updated);
    setEditingIndex(null);
    setEditValue('');
    setEditError('');
  };

  const handleDelete = (idx: number) => {
    if (!canDelete) return;
    const updated = items.filter((_, i) => i !== idx);
    onChangeItems(updated);
    setConfirmDeleteIndex(null);
    if (editingIndex === idx) {
      setEditingIndex(null);
    }
  };

  return (
    <section className="border border-slate-200 rounded-lg bg-white flex flex-col overflow-hidden">
      {/* Header bagian: Judul di kiri + Tombol ikon "+" di kanan */}
      <div className="flex items-center justify-between px-4 py-3 bg-slate-50 border-b border-slate-200">
        <div className="flex items-baseline gap-2">
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <span className="text-xs text-slate-500 tabular-nums">{items.length} data</span>
        </div>

        <button
          type="button"
          onClick={handleOpenAdd}
          title={`Tambah ${title}`}
          aria-label={`Tambah ${title}`}
          className="inline-flex items-center justify-center w-8 h-8 rounded-md text-white bg-blue-700 hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      {/* Inline Add Input */}
      {isAdding && (
        <form
          onSubmit={handleAddSubmit}
          className="px-4 py-3 bg-blue-50/50 border-b border-slate-200 space-y-1.5"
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
              placeholder={placeholder}
              className="flex-1 min-w-0 px-3 py-1.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
            <button
              type="submit"
              title="Simpan"
              aria-label={`Simpan ${itemLabel} baru`}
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
          {addError && <p className="text-xs text-red-600 font-medium">{addError}</p>}
        </form>
      )}

      {/* Daftar Item */}
      <div className="divide-y divide-slate-200">
        {items.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-slate-500">
            Belum ada data {title}. Klik tombol <strong>+</strong> di kanan atas untuk menambahkan.
          </div>
        ) : (
          items.map((item, idx) => {
            const isEditingRow = editingIndex === idx;
            const isConfirmingDelete = confirmDeleteIndex === idx;

            return (
              <div
                key={`${item}-${idx}`}
                className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50/80 transition-colors"
              >
                {isEditingRow ? (
                  <div className="flex-1 space-y-1">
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
                        aria-label={`Ubah nama ${itemLabel}`}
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
                    {editError && (
                      <p className="text-xs text-red-600 font-medium pl-8">{editError}</p>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-mono tabular-nums text-slate-400 w-6 shrink-0">
                        {idx + 1}.
                      </span>
                      <span className="text-sm font-medium text-slate-800 truncate">{item}</span>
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
                          title={`Edit ${item}`}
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

type SetupTab = 'general' | 'backup' | 'firebase';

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
  const { canDeleteData } = useAuth();
  const [activeTab, setActiveTab] = useState<SetupTab>('general');
  const [nameInput, setNameInput] = useState(companyName);
  const [companyError, setCompanyError] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const [divisiList, setDivisiList] = useState<string[]>(() => loadMasterDivisi());
  const [kasList, setKasList] = useState<string[]>(() => loadMasterKas());
  const [cutoffAuditDate, setCutoffAuditDate] = useState<string>(() => loadCutoffAuditDate());
  const [backupReminderDue, setBackupReminderDue] = useState<boolean>(
    () => getBackupReminderStatus(getLastBackupTimestamp()).isOverdue
  );

  useEffect(() => {
    if (!canDeleteData && activeTab === 'backup') {
      setActiveTab('general');
    }
  }, [canDeleteData, activeTab]);

  useEffect(() => {
    setNameInput(companyName);
  }, [companyName]);

  useEffect(() => {
    const handleCloudSync = () => {
      setDivisiList(loadMasterDivisi());
      setKasList(loadMasterKas());
      setCutoffAuditDate(loadCutoffAuditDate());
    };
    window.addEventListener(CLOUD_SYNC_EVENT_NAME, handleCloudSync);
    return () => window.removeEventListener(CLOUD_SYNC_EVENT_NAME, handleCloudSync);
  }, []);

  const handleDatabaseChanged = () => {
    setDivisiList(loadMasterDivisi());
    setKasList(loadMasterKas());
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

  const logMasterListChange = (
    modul: AuditLogModule,
    label: string,
    prev: string[],
    next: string[]
  ) => {
    if (next.length === prev.length + 1) {
      const added = next.find((item) => !prev.includes(item)) ?? next[next.length - 1];
      if (added) {
        void recordAuditLog({
          modul,
          aksi: 'TAMBAH',
          referensi: added,
          ringkasanPerubahan: `${label} baru ditambahkan: ${added}`,
        });
      }
      return;
    }

    if (next.length === prev.length - 1) {
      const removed = prev.find((item) => !next.includes(item));
      if (removed) {
        void recordAuditLog({
          modul,
          aksi: 'HAPUS',
          referensi: removed,
          ringkasanPerubahan: `${label} dihapus: ${removed}`,
        });
      }
      return;
    }

    if (next.length === prev.length) {
      for (let i = 0; i < prev.length; i += 1) {
        if (prev[i] !== next[i]) {
          void recordAuditLog({
            modul,
            aksi: 'EDIT',
            referensi: next[i],
            ringkasanPerubahan: `Nama ${label}: ${prev[i]} → ${next[i]}`,
          });
          return;
        }
      }
    }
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

  const handleUpdateDivisi = (next: string[]) => {
    logMasterListChange('Master Divisi', 'Divisi', divisiList, next);
    setDivisiList(next);
    saveMasterDivisi(next);
    triggerNotice('Master Data Divisi diperbarui.');
  };

  const handleUpdateKas = (next: string[]) => {
    logMasterListChange('Master Kas', 'Kas', kasList, next);
    setKasList(next);
    saveMasterKas(next);
    triggerNotice('Master Data Kas diperbarui.');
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
        <div className="flex items-center gap-1 -mb-px" role="tablist" aria-label="Menu Setup">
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
        {canDeleteData && activeTab === 'backup' ? (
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
              Deteksi nomor rekap &amp; nomor faktur loncat di menu <strong>Beranda</strong> hanya
              memeriksa transaksi Penjualan dengan Tanggal Faktur{' '}
              <span className="font-mono font-medium text-slate-700">&ge;</span> tanggal cutoff ini
              agar saldo awal lama tidak memicu peringatan palsu.
            </p>
          </form>
        </section>

        {/* 3 & 4. Master Data Divisi dan Kas */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <MasterListSection
            title="Divisi"
            itemLabel="Divisi"
            placeholder="Ketik nama divisi baru..."
            items={divisiList}
            canDelete={canDeleteData}
            onChangeItems={handleUpdateDivisi}
          />

          <MasterListSection
            title="Kas"
            itemLabel="Kas"
            placeholder="Ketik nama kas baru..."
            items={kasList}
            canDelete={canDeleteData}
            onChangeItems={handleUpdateKas}
          />
        </div>
          </>
        )}
      </div>
    </div>
  );
}
