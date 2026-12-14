import { FormEvent, KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, Plus, RotateCcw, Save, Search, Trash2, X, Zap } from 'lucide-react';
import {
  SelectedBulkMoveTarget,
  SelectedRowsBulkBar,
} from '../../components/SelectedRowsBulkBar';
import { SignedNumberInput } from '../../components/SignedNumberInput';
import { loadMasterKas } from '../../data/masterDataStorage';
import { getGroupedCreditCandidatesForPenagihan } from '../../data/setoranPenagihanStorage';
import {
  computePelunasanTotal,
  CreditInvoiceCandidate,
  PenagihanSettlementField,
  SetoranPenagihanItem,
} from '../../types/setoranPenagihan';
import { formatNominal, generateId, getTodayISO } from '../../utils/format';
import { distributeSetoranPenagihanToMembers } from '../../utils/tandaTerimaRekapSetoran';

interface AddSetoranPenagihanDrawerProps {
  open: boolean;
  existingItems: SetoranPenagihanItem[];
  onClose: () => void;
  onSave: (newItems: SetoranPenagihanItem[]) => void;
}

interface StagedPenagihanRow {
  tempId: string;
  deliveryId: string;
  divisi: string;
  noRekap: string;
  noFaktur: string;
  noTandaTerima?: string;
  tglFaktur?: string;
  namaToko: string;
  kreditAwal: number;
  sisaKredit: number;
  retur: number;
  tunai: number;
  transfer: number;
  cek: number;
  aje: number;
  kas: string;
  keterangan: string;
  isTTRekap?: boolean;
  fakturCount?: number;
  memberFakturs?: string[];
  memberCredits?: CreditInvoiceCandidate[];
}

interface InlineFeedback {
  tone: 'success' | 'warning' | 'error';
  message: string;
}

const SETTLEMENT_FIELDS: { key: PenagihanSettlementField; label: string }[] = [
  { key: 'retur', label: 'Retur' },
  { key: 'tunai', label: 'Tunai' },
  { key: 'transfer', label: 'Transfer' },
  { key: 'cek', label: 'Cek' },
  { key: 'aje', label: 'Aje' },
];

export function AddSetoranPenagihanDrawer({
  open,
  existingItems,
  onClose,
  onSave,
}: AddSetoranPenagihanDrawerProps) {
  const [masterKas, setMasterKas] = useState<string[]>([]);
  const [creditCandidates, setCreditCandidates] = useState<CreditInvoiceCandidate[]>([]);

  // Header Setoran fields
  const [tglSetor, setTglSetor] = useState<string>(getTodayISO());
  const [pic, setPic] = useState<string>('');
  const [kas, setKas] = useState<string>('');
  const [defaultKeterangan, setDefaultKeterangan] = useState<string>('');

  // Credit-only No Faktur autocomplete
  const [searchText, setSearchText] = useState<string>('');
  const [selectedCandidate, setSelectedCandidate] = useState<CreditInvoiceCandidate | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState<boolean>(false);
  const [highlightedIdx, setHighlightedIdx] = useState<number>(0);

  // Staged collection rows & bulk checkbox selection
  const [stagedRows, setStagedRows] = useState<StagedPenagihanRow[]>([]);
  const [smartTunaiIds, setSmartTunaiIds] = useState<Set<string>>(() => new Set());
  const [selectedTempIds, setSelectedTempIds] = useState<Set<string>>(() => new Set());
  const [feedback, setFeedback] = useState<InlineFeedback | null>(null);
  const [formError, setFormError] = useState<string>('');

  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const selectAllCheckboxRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const kasList = loadMasterKas();
    setMasterKas(kasList);
    setCreditCandidates(getGroupedCreditCandidatesForPenagihan(existingItems));
    setTglSetor(getTodayISO());
    setPic('');
    setKas(kasList[0] ?? '');
    setDefaultKeterangan('');
    setSearchText('');
    setSelectedCandidate(null);
    setDropdownOpen(false);
    setHighlightedIdx(0);
    setStagedRows([]);
    setSmartTunaiIds(new Set());
    setSelectedTempIds(new Set());
    setFeedback(null);
    setFormError('');
  }, [open, existingItems]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // PIC suggestions from prior collections & delivery credit rows
  const picSuggestions = useMemo(() => {
    const set = new Set<string>();
    existingItems.forEach((item) => {
      if (item.pic?.trim()) set.add(item.pic.trim());
    });
    creditCandidates.forEach((c) => {
      if (c.picPengantaran?.trim()) set.add(c.picPengantaran.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [existingItems, creditCandidates]);

  // ONLY credit invoices with Sisa Kredit > 0 are eligible
  const unpaidCreditInvoices = useMemo(
    () => creditCandidates.filter((c) => c.sisaKredit > 0),
    [creditCandidates]
  );

  const formatSuggestionLabel = (c: CreditInvoiceCandidate): string =>
    `${c.divisi} - ${c.noFaktur} - ${c.namaToko} (Sisa Kredit: Rp ${formatNominal(c.sisaKredit)})`;

  const filteredSuggestions = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return unpaidCreditInvoices.slice(0, 30);

    return unpaidCreditInvoices
      .filter((c) => {
        const formatted = formatSuggestionLabel(c).toLowerCase();
        return (
          formatted.includes(q) ||
          c.noFaktur.toLowerCase().includes(q) ||
          (c.noTandaTerima || '').toLowerCase().includes(q) ||
          c.namaToko.toLowerCase().includes(q) ||
          c.divisi.toLowerCase().includes(q) ||
          c.noRekap.toLowerCase().includes(q) ||
          (c.memberFakturs?.some((f) => f.toLowerCase().includes(q)) ?? false)
        );
      })
      .slice(0, 30);
  }, [unpaidCreditInvoices, searchText]);

  useEffect(() => {
    setHighlightedIdx(0);
  }, [searchText]);

  const stagedDeliveryIds = useMemo(
    () => new Set(stagedRows.map((r) => r.deliveryId)),
    [stagedRows]
  );

  // Selection summary & header checkbox indeterminate state
  const allTempIds = useMemo(() => stagedRows.map((r) => r.tempId), [stagedRows]);

  const { selectedCount, selectedTotalNominal } = useMemo(() => {
    if (selectedTempIds.size === 0) {
      return { selectedCount: 0, selectedTotalNominal: 0 };
    }
    let count = 0;
    let total = 0;
    stagedRows.forEach((row) => {
      if (!selectedTempIds.has(row.tempId)) return;
      count += 1;
      total += row.sisaKredit;
    });
    return { selectedCount: count, selectedTotalNominal: total };
  }, [stagedRows, selectedTempIds]);

  const isAllSelected = allTempIds.length > 0 && selectedCount === allTempIds.length;
  const isSomeSelected = selectedCount > 0 && selectedCount < allTempIds.length;

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = isSomeSelected;
    }
  }, [isSomeSelected]);

  const handleToggleSelectRow = (tempId: string) => {
    setSelectedTempIds((prev) => {
      const next = new Set(prev);
      if (next.has(tempId)) next.delete(tempId);
      else next.add(tempId);
      return next;
    });
  };

  const handleToggleSelectAll = () => {
    if (allTempIds.length === 0) return;
    if (isAllSelected) {
      setSelectedTempIds(new Set());
    } else {
      setSelectedTempIds(new Set(allTempIds));
    }
  };

  const handleClearSelection = () => {
    setSelectedTempIds(new Set());
  };

  const handleHeaderKasChange = (nextKas: string) => {
    const prevKas = kas;
    setKas(nextKas);
    setStagedRows((prev) =>
      prev.map((row) =>
        !row.kas.trim() || row.kas === prevKas ? { ...row, kas: nextKas } : row
      )
    );
    if (formError) setFormError('');
  };

  const commitCandidate = (candidate: CreditInvoiceCandidate) => {
    if (stagedDeliveryIds.has(candidate.deliveryId)) {
      setFeedback({
        tone: 'warning',
        message: `Faktur ${candidate.noFaktur} sudah ada di daftar setoran sementara.`,
      });
      setSearchText('');
      setSelectedCandidate(null);
      setDropdownOpen(false);
      searchInputRef.current?.focus();
      return;
    }

    const newRow: StagedPenagihanRow = {
      tempId: generateId('stg-p'),
      deliveryId: candidate.deliveryId,
      divisi: candidate.divisi,
      noRekap: candidate.noRekap,
      noFaktur: candidate.noFaktur,
      noTandaTerima: candidate.noTandaTerima,
      tglFaktur: candidate.tglFaktur || '',
      namaToko: candidate.namaToko,
      kreditAwal: candidate.nominalKredit,
      sisaKredit: candidate.sisaKredit,
      retur: 0,
      tunai: 0,
      transfer: 0,
      cek: 0,
      aje: 0,
      kas: kas.trim(),
      keterangan: defaultKeterangan.trim(),
      isTTRekap: candidate.isTTRekap,
      fakturCount: candidate.fakturCount,
      memberFakturs: candidate.memberFakturs,
      memberCredits: candidate.memberCredits,
    };

    setStagedRows((prev) => [...prev, newRow]);
    setFeedback({
      tone: 'success',
      message: `Faktur kredit ${candidate.noFaktur} (${candidate.namaToko}) ditambahkan. Double-click Tunai/Transfer atau centang baris untuk pindah massal.`,
    });
    setSearchText('');
    setSelectedCandidate(null);
    setDropdownOpen(false);
    setFormError('');
    searchInputRef.current?.focus();
  };

  const handleSelectSuggestion = (candidate: CreditInvoiceCandidate) => {
    setSelectedCandidate(candidate);
    setSearchText(formatSuggestionLabel(candidate));
    setDropdownOpen(false);
    setFeedback(null);
    searchInputRef.current?.focus();
  };

  const handleAddClick = () => {
    if (selectedCandidate) {
      commitCandidate(selectedCandidate);
      return;
    }

    const q = searchText.trim().toLowerCase();
    if (!q) {
      setFeedback({
        tone: 'error',
        message: 'Ketik atau pilih No Faktur kredit terlebih dahulu.',
      });
      searchInputRef.current?.focus();
      return;
    }

    // Strict check: only allow invoices present in unpaidCreditInvoices (Kredit > 0 && Sisa Kredit > 0)
    const exactMatch =
      unpaidCreditInvoices.find(
        (c) =>
          c.noFaktur.trim().toLowerCase() === q ||
          (c.noTandaTerima || '').trim().toLowerCase() === q ||
          formatSuggestionLabel(c).toLowerCase() === q
      ) ??
      (filteredSuggestions.length === 1 ? filteredSuggestions[0] : undefined);

    if (!exactMatch) {
      setFeedback({
        tone: 'error',
        message: 'Faktur tidak ditemukan dalam daftar Kredit atau sudah lunas.',
      });
      return;
    }

    commitCandidate(exactMatch);
  };

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!dropdownOpen) {
        setDropdownOpen(true);
      } else if (filteredSuggestions.length > 0) {
        setHighlightedIdx((prev) => (prev + 1) % filteredSuggestions.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (dropdownOpen && filteredSuggestions.length > 0) {
        setHighlightedIdx((prev) =>
          prev <= 0 ? filteredSuggestions.length - 1 : prev - 1
        );
      }
      return;
    }

    if (e.key === 'Escape') {
      setDropdownOpen(false);
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (selectedCandidate) {
        commitCandidate(selectedCandidate);
      } else if (dropdownOpen && filteredSuggestions[highlightedIdx]) {
        commitCandidate(filteredSuggestions[highlightedIdx]);
      } else {
        handleAddClick();
      }
    }
  };

  const handleSettlementChange = (
    tempId: string,
    field: PenagihanSettlementField,
    rawVal: string
  ) => {
    const parsed = Math.round(Number(rawVal) || 0);
    const num = field === 'aje' ? parsed : Math.max(0, parsed);

    if (field === 'tunai') {
      setSmartTunaiIds((prev) => {
        if (!prev.has(tempId)) return prev;
        const next = new Set(prev);
        next.delete(tempId);
        return next;
      });
    }

    const isExceptionField = field === 'retur' || field === 'transfer' || field === 'cek';
    const isSmartRow = smartTunaiIds.has(tempId);

    setStagedRows((prev) =>
      prev.map((row) => {
        if (row.tempId !== tempId) return row;
        const nextRow: StagedPenagihanRow = { ...row, [field]: num };

        if (isExceptionField) {
          const oldVal = Number(row[field]) || 0;
          const oldTunai = Number(row.tunai) || 0;
          const oldSaldo = row.sisaKredit - computePelunasanTotal(row);

          if (isSmartRow) {
            const otherSum =
              (Number(nextRow.retur) || 0) +
              (Number(nextRow.transfer) || 0) +
              (Number(nextRow.cek) || 0) +
              (Number(nextRow.aje) || 0);
            nextRow.tunai = Math.max(0, row.sisaKredit - otherSum);
          } else if (oldSaldo === 0 && oldTunai > 0 && num > oldVal) {
            nextRow.tunai = Math.max(0, oldTunai - (num - oldVal));
          }
        }

        return nextRow;
      })
    );
    if (formError) setFormError('');
  };

  // Double-click shortcut on Tunai or Transfer to fill remaining Saldo automatically
  const handleAutoFillSaldo = (tempId: string, field: 'tunai' | 'transfer') => {
    const defaultKas = kas.trim() || masterKas[0] || '';
    if (field === 'tunai') {
      setSmartTunaiIds((prev) => {
        const next = new Set(prev);
        next.add(tempId);
        return next;
      });
    }
    setStagedRows((prev) =>
      prev.map((row) => {
        if (row.tempId !== tempId) return row;
        const saldo = row.sisaKredit - computePelunasanTotal(row);
        const nextVal = Math.max(0, row[field] + saldo);
        return {
          ...row,
          [field]: nextVal,
          kas: row.kas.trim() || defaultKas,
        };
      })
    );
    if (formError) setFormError('');
  };

  const handleBulkSetAllTunai = () => {
    if (stagedRows.length === 0) return;
    const defaultKas = kas.trim() || masterKas[0] || '';
    if (!tglSetor) setTglSetor(getTodayISO());
    let filledCount = 0;
    const nextSmart = new Set(smartTunaiIds);

    const updated = stagedRows.map((row) => {
      const currentSaldo = row.sisaKredit - computePelunasanTotal(row);
      if (currentSaldo > 0) {
        filledCount += 1;
        nextSmart.add(row.tempId);
        return {
          ...row,
          tunai: Math.max(0, (Number(row.tunai) || 0) + currentSaldo),
          kas: row.kas.trim() || defaultKas,
        };
      }
      if ((Number(row.tunai) || 0) > 0 && currentSaldo === 0) {
        nextSmart.add(row.tempId);
      }
      return row;
    });

    setSmartTunaiIds(nextSmart);
    setStagedRows(updated);
    if (formError) setFormError('');
    setFeedback({
      tone: 'success',
      message:
        filledCount > 0
          ? `${filledCount} faktur kredit otomatis diisi lunas Tunai (Sisa Saldo = 0). Edit kolom Transfer/Retur/Cek untuk pengecualian.`
          : 'Seluruh faktur tagihan di daftar sudah lunas penuh (Saldo = 0).',
    });
  };

  const handleBulkResetZero = () => {
    if (stagedRows.length === 0) return;
    setSmartTunaiIds(new Set());
    setStagedRows((prev) =>
      prev.map((row) => ({
        ...row,
        retur: 0,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
      }))
    );
    if (formError) setFormError('');
    setFeedback({
      tone: 'warning',
      message: `Seluruh nominal pelunasan (${stagedRows.length} faktur) dikembalikan ke 0.`,
    });
  };

  const handleMoveSelectedRows = (target: SelectedBulkMoveTarget) => {
    if (selectedTempIds.size === 0) return;
    if (target === 'kredit' || target === 'pending') return;

    const defaultKas = kas.trim() || masterKas[0] || '';
    if (target !== 'reset' && !tglSetor) {
      setTglSetor(getTodayISO());
    }

    let affectedCount = 0;
    const nextSmart = new Set(smartTunaiIds);

    const updated = stagedRows.map((row) => {
      if (!selectedTempIds.has(row.tempId)) return row;
      affectedCount += 1;

      if (target === 'reset') {
        nextSmart.delete(row.tempId);
        return {
          ...row,
          retur: 0,
          tunai: 0,
          transfer: 0,
          cek: 0,
          aje: 0,
        };
      }

      const existingRetur = Math.max(0, Math.round(Number(row.retur) || 0));
      const moveAmount =
        target === 'aje'
          ? row.sisaKredit - existingRetur
          : Math.max(0, row.sisaKredit - existingRetur);

      if (target === 'tunai') nextSmart.add(row.tempId);
      else nextSmart.delete(row.tempId);

      return {
        ...row,
        retur: existingRetur,
        tunai: 0,
        transfer: 0,
        cek: 0,
        aje: 0,
        [target]: moveAmount,
        kas: row.kas.trim() || defaultKas,
      };
    });

    setSmartTunaiIds(nextSmart);
    setStagedRows(updated);
    if (formError) setFormError('');

    const labelMap: Record<string, string> = {
      tunai: 'Tunai',
      transfer: 'Transfer (TF)',
      cek: 'Cek',
      aje: 'Aje',
      reset: '0 (Reset)',
    };

    setFeedback({
      tone: target === 'reset' ? 'warning' : 'success',
      message:
        target === 'reset'
          ? `${affectedCount} faktur terpilih dikosongkan ke 0.`
          : `${affectedCount} faktur terpilih dipindahkan penuh ke ${labelMap[target]} (Saldo = 0).`,
    });
  };

  const handleSetKasSelectedRows = (kasValue: string) => {
    if (selectedTempIds.size === 0) return;
    let affectedCount = 0;
    setStagedRows((prev) =>
      prev.map((row) => {
        if (!selectedTempIds.has(row.tempId)) return row;
        affectedCount += 1;
        return { ...row, kas: kasValue };
      })
    );
    if (formError) setFormError('');
    setFeedback({
      tone: 'success',
      message: kasValue
        ? `Kas ${affectedCount} faktur terpilih diubah menjadi "${kasValue}".`
        : `Kas ${affectedCount} faktur terpilih dikosongkan (-).`,
    });
  };

  const handleRowKasChange = (tempId: string, kasValue: string) => {
    setStagedRows((prev) =>
      prev.map((row) => (row.tempId === tempId ? { ...row, kas: kasValue } : row))
    );
    if (formError) setFormError('');
  };

  const handleKeteranganChange = (tempId: string, value: string) => {
    setStagedRows((prev) =>
      prev.map((row) => (row.tempId === tempId ? { ...row, keterangan: value } : row))
    );
  };

  const handleRemoveRow = (tempId: string) => {
    setStagedRows((prev) => prev.filter((row) => row.tempId !== tempId));
    setSmartTunaiIds((prev) => {
      if (!prev.has(tempId)) return prev;
      const next = new Set(prev);
      next.delete(tempId);
      return next;
    });
    setSelectedTempIds((prev) => {
      if (!prev.has(tempId)) return prev;
      const next = new Set(prev);
      next.delete(tempId);
      return next;
    });
  };

  const totals = useMemo(() => {
    const acc = {
      sisaKredit: 0,
      retur: 0,
      tunai: 0,
      transfer: 0,
      cek: 0,
      aje: 0,
      disetor: 0,
      saldo: 0,
    };
    stagedRows.forEach((row) => {
      const disetor = computePelunasanTotal(row);
      acc.sisaKredit += row.sisaKredit;
      acc.retur += row.retur;
      acc.tunai += row.tunai;
      acc.transfer += row.transfer;
      acc.cek += row.cek;
      acc.aje += row.aje;
      acc.disetor += disetor;
      acc.saldo += row.sisaKredit - disetor;
    });
    return acc;
  }, [stagedRows]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();

    if (!tglSetor) {
      setFormError('Tgl Setor wajib diisi.');
      return;
    }
    if (!pic.trim()) {
      setFormError('PIC (nama kolektor / sales penagih) wajib diisi.');
      return;
    }
    if (stagedRows.length === 0) {
      setFormError('Tambahkan minimal satu faktur kredit ke daftar setoran sementara.');
      return;
    }

    for (const row of stagedRows) {
      const totalPaid = computePelunasanTotal(row);
      if (totalPaid <= 0) {
        setFormError(
          `Isi minimal satu nominal pelunasan (Retur/Tunai/Transfer/Cek/Aje) pada faktur ${row.noFaktur}.`
        );
        return;
      }
      if (totalPaid > row.sisaKredit) {
        setFormError(
          `Total pelunasan pada faktur ${row.noFaktur} (Rp ${formatNominal(totalPaid)}) melebihi Sisa Kredit (Rp ${formatNominal(row.sisaKredit)}).`
        );
        return;
      }
    }

    const created: SetoranPenagihanItem[] = [];
    stagedRows.forEach((row) => {
      if (row.isTTRekap && row.memberCredits && row.memberCredits.length > 0) {
        const distributed = distributeSetoranPenagihanToMembers({
          members: row.memberCredits.map((mc) => ({
            deliveryId: mc.deliveryId,
            divisi: mc.divisi,
            noRekap: mc.noRekap,
            noFaktur: mc.noFaktur,
            tglFaktur: mc.tglFaktur,
            namaToko: mc.namaToko,
            kreditAwal: mc.nominalKredit,
            sisaSebelumSetor: mc.sisaKredit,
          })),
          rekapGroupId: generateId('spg-grp'),
          noTandaTerima: (row.noTandaTerima || row.noFaktur).trim(),
          tglSetor,
          pic: pic.trim(),
          kas: row.kas.trim(),
          keterangan: (row.keterangan || defaultKeterangan).trim(),
          retur: row.retur,
          tunai: row.tunai,
          transfer: row.transfer,
          cek: row.cek,
          aje: row.aje,
        });
        created.push(...distributed);
        return;
      }

      const jumlahDisetor = computePelunasanTotal(row);
      created.push({
        id: generateId('spg'),
        deliveryId: row.deliveryId,
        divisi: row.divisi,
        tglSetor,
        tglFaktur: row.tglFaktur || '',
        pic: pic.trim(),
        kas: row.kas.trim(),
        noRekap: row.noRekap,
        noFaktur: row.noFaktur,
        noTandaTerima: row.noTandaTerima,
        namaToko: row.namaToko,
        kreditAwal: row.kreditAwal,
        sisaSebelumSetor: row.sisaKredit,
        retur: row.retur,
        tunai: row.tunai,
        transfer: row.transfer,
        cek: row.cek,
        aje: row.aje,
        jumlahDisetor,
        saldoAkhir: row.sisaKredit - jumlahDisetor,
        keterangan: (row.keterangan || defaultKeterangan).trim(),
      });
    });

    onSave(created);
    onClose();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-penagihan-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl max-h-[92vh] bg-white border border-slate-300 rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 bg-slate-50 shrink-0">
          <div>
            <h3 id="drawer-penagihan-title" className="text-base font-bold text-slate-900">
              Form Add — Setoran Penagihan
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Khusus pelunasan faktur Kredit dari Setoran Pengantaran · {unpaidCreditInvoices.length} faktur kredit belum lunas
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Form Add"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <datalist id="penagihan-pic-options">
            {picSuggestions.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>

          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {formError && (
              <div className="px-3.5 py-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md">
                {formError}
              </div>
            )}

            {/* Input Header Setoran (Tgl Setor, PIC, Kas Default, Keterangan/BKM) — Grid Ringkas */}
            <div className="border border-slate-200 rounded-md p-4 bg-slate-50/40">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-3">
                {/* 1. Tgl Setor */}
                <div>
                  <label
                    htmlFor="pg-tgl-setor"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    Tgl Setor <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="pg-tgl-setor"
                    type="date"
                    value={tglSetor}
                    onChange={(e) => setTglSetor(e.target.value)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>

                {/* 2. PIC */}
                <div>
                  <label
                    htmlFor="pg-pic"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    PIC <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="pg-pic"
                    type="text"
                    list="penagihan-pic-options"
                    value={pic}
                    onChange={(e) => {
                      setPic(e.target.value);
                      if (formError) setFormError('');
                    }}
                    placeholder="Nama kolektor / sales penagih"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>

                {/* 3. Kas Default (dari Master Data Setup skppf_master_kas) */}
                <div>
                  <label
                    htmlFor="pg-kas"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    Kas Default
                  </label>
                  <select
                    id="pg-kas"
                    value={kas}
                    onChange={(e) => handleHeaderKasChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  >
                    <option value="">-- Pilih Kas --</option>
                    {masterKas.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 4. Keterangan / BKM Default */}
                <div>
                  <label
                    htmlFor="pg-ket-default"
                    className="block text-xs font-semibold text-slate-800 mb-1"
                  >
                    Keterangan / BKM (Opsional)
                  </label>
                  <input
                    id="pg-ket-default"
                    type="text"
                    value={defaultKeterangan}
                    onChange={(e) => setDefaultKeterangan(e.target.value)}
                    placeholder="Misal: BKM-2026-001"
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>
              </div>
            </div>

            {/* Pencarian & Penambahan Faktur Khusus Kredit */}
            <div className="space-y-2">
              <label htmlFor="pg-no-faktur" className="block text-xs font-semibold text-slate-800">
                No Faktur (Daftar Kredit Belum Lunas)
              </label>

              <div ref={searchContainerRef} className="relative">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      ref={searchInputRef}
                      id="pg-no-faktur"
                      type="text"
                      value={searchText}
                      onFocus={() => setDropdownOpen(true)}
                      onChange={(e) => {
                        setSearchText(e.target.value);
                        setSelectedCandidate(null);
                        setDropdownOpen(true);
                        if (feedback) setFeedback(null);
                      }}
                      onKeyDown={handleSearchKeyDown}
                      autoComplete="off"
                      placeholder="Cari No TT / No Faktur kredit, Nama Toko, atau Divisi..."
                      className="w-full pl-9 pr-8 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 transition-colors"
                    />
                    {searchText && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchText('');
                          setSelectedCandidate(null);
                          setDropdownOpen(true);
                          searchInputRef.current?.focus();
                        }}
                        aria-label="Hapus pencarian faktur"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleAddClick}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Add
                  </button>
                </div>

                {/* Autocomplete Dropdown: ONLY Sisa Kredit > 0 */}
                {dropdownOpen && (
                  <div className="absolute z-40 mt-1 w-full bg-white border border-slate-300 rounded-md shadow-xl max-h-64 overflow-y-auto divide-y divide-slate-100">
                    {unpaidCreditInvoices.length === 0 ? (
                      <div className="px-3.5 py-4 text-xs text-slate-500 text-center">
                        Tidak ada faktur Kredit yang belum lunas pada Setoran Pengantaran.
                      </div>
                    ) : filteredSuggestions.length === 0 ? (
                      <div className="px-3.5 py-4 text-xs text-slate-500 text-center">
                        Faktur tidak ditemukan dalam daftar Kredit atau sudah lunas.
                      </div>
                    ) : (
                      filteredSuggestions.map((candidate, idx) => {
                        const isHighlighted = idx === highlightedIdx;
                        const alreadyStaged = stagedDeliveryIds.has(candidate.deliveryId);
                        const label = formatSuggestionLabel(candidate);

                        return (
                          <button
                            key={candidate.deliveryId}
                            type="button"
                            onMouseEnter={() => setHighlightedIdx(idx)}
                            onClick={() => handleSelectSuggestion(candidate)}
                            className={`w-full text-left px-3 py-2.5 transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                              isHighlighted ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium text-slate-900 font-mono truncate">
                                {label}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums flex flex-wrap items-center gap-1">
                                {candidate.isTTRekap ? (
                                  <span className="inline-block px-1.5 py-0.5 text-[10px] font-sans font-semibold rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                                    {candidate.fakturCount || candidate.memberFakturs?.length || 1} Faktur Rekap
                                  </span>
                                ) : candidate.noTandaTerima ? (
                                  <span className="font-mono font-semibold text-blue-700">
                                    TT: {candidate.noTandaTerima} ·
                                  </span>
                                ) : null}
                                <span>
                                  Rekap: {candidate.noRekap} · Kredit Awal: Rp {formatNominal(candidate.nominalKredit)}
                                </span>
                                {candidate.totalDilunasi > 0 && (
                                  <span>
                                    {' '}· Sudah dibayar: Rp {formatNominal(candidate.totalDilunasi)}
                                  </span>
                                )}
                                {alreadyStaged && (
                                  <span className="ml-2 text-amber-700 font-medium">
                                    · Sudah di daftar
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {feedback && (
                <div
                  className={`flex items-center gap-1.5 text-xs font-medium ${
                    feedback.tone === 'success'
                      ? 'text-emerald-700'
                      : feedback.tone === 'warning'
                        ? 'text-amber-700'
                        : 'text-red-700'
                  }`}
                >
                  {feedback.tone === 'success' ? (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{feedback.message}</span>
                </div>
              )}
            </div>

            {/* Tabel Rincian Pelunasan Sementara */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-800">
                    Rincian Setoran Tagihan ({stagedRows.length} Faktur)
                  </span>
                  <span className="text-slate-500 hidden sm:inline">
                    · Centang baris untuk pindah massal / set kas, atau double-click Tunai/Transfer.
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleBulkSetAllTunai}
                    disabled={stagedRows.length === 0}
                    title="Isi otomatis kolom Tunai = Sisa Kredit untuk semua faktur di daftar"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 disabled:text-slate-400 disabled:bg-slate-50 disabled:cursor-not-allowed border border-emerald-300 disabled:border-slate-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    Set Semua Tunai
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkResetZero}
                    disabled={stagedRows.length === 0}
                    title="Kembalikan seluruh nominal input ke 0"
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed border border-slate-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset 0
                  </button>
                </div>
              </div>

              {/* Bilah Aksi Massal Baris Terpilih (muncul saat minimal 1 faktur dicentang) */}
              {selectedCount > 0 && (
                <SelectedRowsBulkBar
                  mode="penagihan"
                  selectedCount={selectedCount}
                  selectedTotalNominal={selectedTotalNominal}
                  masterKas={masterKas}
                  onMoveSelected={handleMoveSelectedRows}
                  onSetKasSelected={handleSetKasSelectedRows}
                  onClearSelection={handleClearSelection}
                />
              )}

              <div className="border border-slate-300 rounded-md overflow-auto max-h-[48vh] bg-white">
                <table className="w-full text-xs border-collapse min-w-[1180px]">
                  <thead className="sticky top-0 z-10 border-b border-slate-300">
                    <tr className="font-semibold">
                      <th className="px-2 py-2.5 text-center bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-10">
                        <input
                          ref={selectAllCheckboxRef}
                          type="checkbox"
                          checked={isAllSelected}
                          disabled={allTempIds.length === 0}
                          onChange={handleToggleSelectAll}
                          aria-label="Pilih semua faktur di daftar setoran"
                          title="Pilih Semua"
                          className="w-4 h-4 rounded border-slate-400 text-blue-700 focus:ring-blue-600 cursor-pointer align-middle"
                        />
                      </th>
                      <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap">
                        Faktur &amp; Toko
                      </th>
                      <th className="px-2.5 py-2.5 text-right bg-slate-100 text-slate-700 border-r border-slate-300 whitespace-nowrap w-28">
                        Jumlah Faktur
                      </th>
                      {SETTLEMENT_FIELDS.map((col) => (
                        <th
                          key={col.key}
                          className="px-2 py-2.5 text-right bg-amber-200/85 text-amber-950 border-r border-amber-300/90 whitespace-nowrap w-24"
                        >
                          {col.label}
                        </th>
                      ))}
                      <th className="px-2.5 py-2.5 text-right bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-28">
                        Saldo
                      </th>
                      <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-32">
                        Kas
                      </th>
                      <th className="px-2.5 py-2.5 text-left bg-slate-100 text-slate-700 border-r border-slate-200 whitespace-nowrap w-40">
                        Keterangan / BKM
                      </th>
                      <th className="px-2 py-2.5 text-center bg-slate-100 text-slate-700 whitespace-nowrap w-12">
                        Hapus
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-200">
                    {stagedRows.length === 0 ? (
                      <tr>
                        <td colSpan={12} className="px-4 py-10 text-center text-slate-500">
                          <p className="font-medium text-slate-700 mb-0.5">
                            Belum ada faktur kredit yang ditambahkan
                          </p>
                          <p className="text-xs text-slate-500">
                            Pilih faktur dari dropdown No Faktur di atas lalu klik Add atau tekan Enter.
                          </p>
                        </td>
                      </tr>
                    ) : (
                      stagedRows.map((row) => {
                        const disetor = computePelunasanTotal(row);
                        const saldo = row.sisaKredit - disetor;
                        const isChecked = selectedTempIds.has(row.tempId);

                        return (
                          <tr
                            key={row.tempId}
                            className={`${
                              isChecked
                                ? 'bg-blue-50/75 hover:bg-blue-100/60'
                                : 'bg-white hover:bg-slate-50/60'
                            } transition-colors`}
                          >
                            <td className="px-2 py-2 text-center border-r border-slate-200 whitespace-nowrap">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => handleToggleSelectRow(row.tempId)}
                                aria-label={`Tandai faktur ${row.noFaktur}`}
                                className="w-4 h-4 rounded border-slate-400 text-blue-700 focus:ring-blue-600 cursor-pointer align-middle"
                              />
                            </td>

                            <td className="px-2.5 py-2 border-r border-slate-200">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`font-mono font-semibold whitespace-nowrap ${
                                    row.isTTRekap ? 'text-indigo-950' : 'text-slate-900'
                                  }`}
                                  title={
                                    row.memberFakturs?.length
                                      ? `Anggota Faktur (${row.memberFakturs.length}): ${row.memberFakturs.join(', ')}`
                                      : undefined
                                  }
                                >
                                  {row.noFaktur}
                                </span>
                                {row.isTTRekap && (
                                  <span className="inline-block px-1.5 py-0.5 text-[10px] font-sans font-semibold rounded bg-indigo-50 text-indigo-800 border border-indigo-200 whitespace-nowrap">
                                    {row.fakturCount || row.memberFakturs?.length || 1} Faktur Rekap
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate max-w-[220px]">
                                {!row.isTTRekap && row.noTandaTerima ? `TT: ${row.noTandaTerima} · ` : ''}
                                {row.divisi} · {row.namaToko}
                              </div>
                            </td>

                            <td className="px-2.5 py-2 text-right border-r border-slate-300 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {formatNominal(row.sisaKredit)}
                            </td>

                            {SETTLEMENT_FIELDS.map((col) => {
                              const canAutoFill = col.key === 'tunai' || col.key === 'transfer';
                              return (
                                <td
                                  key={col.key}
                                  onDoubleClick={
                                    canAutoFill
                                      ? () =>
                                          handleAutoFillSaldo(
                                            row.tempId,
                                            col.key as 'tunai' | 'transfer'
                                          )
                                      : undefined
                                  }
                                  title={
                                    canAutoFill
                                      ? 'Double-click untuk otomatis mengisi sisa Saldo'
                                      : undefined
                                  }
                                  className="px-1.5 py-1.5 border-r border-slate-200 bg-amber-50/40"
                                >
                                  {col.key === 'aje' ? (
                                    <SignedNumberInput
                                      value={row.aje}
                                      onChange={(nextNum) =>
                                        handleSettlementChange(
                                          row.tempId,
                                          'aje',
                                          String(nextNum)
                                        )
                                      }
                                      ariaLabel={`${col.label} untuk ${row.noFaktur}`}
                                      className="w-full px-1.5 py-1 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-amber-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                                    />
                                  ) : (
                                    <input
                                      type="number"
                                      min={0}
                                      value={row[col.key]}
                                      onWheel={(e) => e.currentTarget.blur()}
                                      onChange={(e) =>
                                        handleSettlementChange(row.tempId, col.key, e.target.value)
                                      }
                                      onDoubleClick={
                                        canAutoFill
                                          ? (e) => {
                                              e.stopPropagation();
                                              handleAutoFillSaldo(
                                                row.tempId,
                                                col.key as 'tunai' | 'transfer'
                                              );
                                            }
                                          : undefined
                                      }
                                      aria-label={`${col.label} untuk ${row.noFaktur}`}
                                      className="w-full px-1.5 py-1 text-xs font-mono tabular-nums text-right text-slate-900 bg-white border border-amber-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                                    />
                                  )}
                                </td>
                              );
                            })}

                            <td
                              className={`px-2.5 py-2 text-right border-r border-slate-200 font-mono tabular-nums font-bold whitespace-nowrap ${
                                saldo < 0
                                  ? 'text-red-700'
                                  : saldo === 0
                                    ? 'text-emerald-700'
                                    : 'text-amber-700'
                              }`}
                            >
                              {formatNominal(saldo)}
                            </td>

                            <td className="px-1.5 py-1.5 border-r border-slate-200">
                              <select
                                value={row.kas}
                                onChange={(e) => handleRowKasChange(row.tempId, e.target.value)}
                                aria-label={`Kas untuk ${row.noFaktur}`}
                                className="w-full px-1.5 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600"
                              >
                                <option value="">-- Kas --</option>
                                {row.kas && !masterKas.includes(row.kas) && (
                                  <option value={row.kas}>{row.kas}</option>
                                )}
                                {masterKas.map((kasOpt) => (
                                  <option key={kasOpt} value={kasOpt}>
                                    {kasOpt}
                                  </option>
                                ))}
                              </select>
                            </td>

                            <td className="px-1.5 py-1.5 border-r border-slate-200">
                              <input
                                type="text"
                                value={row.keterangan}
                                onChange={(e) =>
                                  handleKeteranganChange(row.tempId, e.target.value)
                                }
                                placeholder="Catatan / BKM..."
                                aria-label={`Keterangan untuk ${row.noFaktur}`}
                                className="w-full px-1.5 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
                              />
                            </td>

                            <td className="px-2 py-2 text-center">
                              <button
                                type="button"
                                onClick={() => handleRemoveRow(row.tempId)}
                                aria-label={`Hapus ${row.noFaktur}`}
                                title="Hapus baris"
                                className="inline-flex items-center justify-center w-7 h-7 rounded text-slate-500 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>

                  <tfoot className="sticky bottom-0 z-10 bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                    <tr>
                      <td colSpan={2} className="px-2.5 py-2.5 text-right border-r border-slate-200">
                        Total ({stagedRows.length})
                      </td>
                      <td className="px-2.5 py-2.5 text-right border-r border-slate-300 font-mono tabular-nums">
                        {formatNominal(totals.sisaKredit)}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums">
                        {formatNominal(totals.retur)}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums">
                        {formatNominal(totals.tunai)}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums">
                        {formatNominal(totals.transfer)}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums">
                        {formatNominal(totals.cek)}
                      </td>
                      <td className="px-2 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums">
                        {formatNominal(totals.aje)}
                      </td>
                      <td
                        className={`px-2.5 py-2.5 text-right border-r border-slate-200 font-mono tabular-nums ${
                          totals.saldo < 0
                            ? 'text-red-700'
                            : totals.saldo === 0
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {formatNominal(totals.saldo)}
                      </td>
                      <td className="border-r border-slate-200" />
                      <td className="border-r border-slate-200" />
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>

          {/* Drawer Footer */}
          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 shrink-0 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-700 tabular-nums">
              Total Disetor:{' '}
              <span className="font-mono font-bold text-slate-900">
                Rp {formatNominal(totals.disetor)}
              </span>
              {kas && (
                <span className="text-slate-500">
                  {' '}· Kas Default: <strong className="text-slate-800">{kas}</strong>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md transition-colors cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={stagedRows.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed rounded-md transition-colors cursor-pointer"
              >
                <Save className="w-4 h-4" />
                Simpan Setoran Tagihan
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
