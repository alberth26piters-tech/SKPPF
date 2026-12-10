export const TUTUP_BUKU_META_STORAGE_KEY = 'skppf_tutup_buku_meta';

export interface TutupBukuModuleCountBreakdown {
  penjualan: number;
  delivery: number;
  tandaTerima: number;
  setoranPengantaran: number;
  setoranPenagihan: number;
  retur: number;
  pendingAwal: number;
  kreditAwal: number;
}

export interface ActiveInvoiceSummaryItem {
  noFaktur: string;
  namaToko: string;
  divisi: string;
  tglFaktur: string;
  statusLabel: string;
  sisaTagihan: number;
  hasSplitTandaTerima: boolean;
}

export interface FilteredDeliveryManifestSummary {
  manifestKey: string;
  tglMuat: string;
  pic: string;
  dTeam: string;
  rit: string;
  divisi: string;
  totalRowsBefore: number;
  keptRowsCount: number;
  deletedRowsCount: number;
  keptFakturs: string[];
  deletedFakturs: string[];
}

export interface TutupBukuPreviewResult {
  closingDate: string;
  newPeriodStartDate: string;
  periodTagLabel: string;

  /** Active unpaid invoices carried forward as Saldo Awal */
  activeUnpaidFakturCount: number;
  totalSisaTagihanSaldoAwal: number;
  /** Invoices dated after closingDate (kept untouched as new period) */
  futurePeriodFakturCount: number;
  /** Fully settled invoices on/before closingDate eligible for cleanup */
  settledFakturCount: number;

  /** Document counts kept (unpaid + future period) */
  keptCounts: TutupBukuModuleCountBreakdown;
  /** Document counts strictly for unpaid Saldo Awal history chain */
  saldoAwalHistoryCounts: TutupBukuModuleCountBreakdown;
  /** Document counts to be deleted (settled on/before closingDate) */
  deletedCounts: TutupBukuModuleCountBreakdown;
  totalDeletedDocs: number;

  /** Delivery manifest filtering breakdown */
  deliveryManifestsFullDeleted: number;
  deliveryManifestsFiltered: number;
  deliveryManifestsKeptIntact: number;
  filteredDeliveryManifests: FilteredDeliveryManifestSummary[];

  /** Sample / full list of unpaid invoices carried into new period */
  activeInvoices: ActiveInvoiceSummaryItem[];
}

export type TutupBukuStage =
  | 'idle'
  | 'verifying-connection'
  | 'stage-1-backup'
  | 'stage-2-tagging'
  | 'stage-3-batch-sync'
  | 'recording-audit'
  | 'completed'
  | 'error';

export interface TutupBukuProgressState {
  stage: TutupBukuStage;
  message: string;
  currentBatch: number;
  totalBatches: number;
  percent: number;
}

export interface TutupBukuMetadata {
  lastClosingDate: string;
  lastNewPeriodStartDate: string;
  lastPeriodTagLabel: string;
  lastExecutedAt: string;
  lastExecutedBy: string;
  lastBackupFileName: string;
  lastSettledFakturDeleted: number;
  lastDeliveryManifestsFiltered: number;
  lastSaldoAwalFakturCount: number;
  lastSaldoAwalNominal: number;
}

export interface TutupBukuExecutionResult {
  backupFileName: string;
  backupBytes: number;
  settledFakturDeleted: number;
  totalDocsDeleted: number;
  deliveryManifestsFiltered: number;
  deliveryManifestsFullDeleted: number;
  saldoAwalFakturCount: number;
  saldoAwalNominal: number;
  totalFirestoreBatches: number;
  totalFirestoreOps: number;
  metadata: TutupBukuMetadata;
}
