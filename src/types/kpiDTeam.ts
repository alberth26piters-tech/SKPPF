export interface DTeamPendingDetail {
  deliveryId: string;
  tglMuat: string;
  tglSetor: string;
  rit: string;
  pic: string;
  divisi: string;
  noRekap: string;
  noFaktur: string;
  namaToko: string;
  jumlahFaktur: number;
  nominalPending: number;
  ketPending: string;
}

export interface DTeamKpiRow {
  dTeam: string;
  totalRit: number;
  totalFakturCount: number;
  totalFakturNominal: number;
  suksesCount: number;
  suksesNominal: number;
  pendingCount: number;
  pendingNominal: number;
  returCount: number;
  returNominal: number;
  belumSetorCount: number;
  /** null when (suksesCount + pendingCount === 0) */
  persenSuksesNota: number | null;
  /** null when (suksesNominal + pendingNominal === 0) */
  persenSuksesNominal: number | null;
  /** Average (tglSetor - tglMuat) in days; null when no settled deliveries */
  avgHariSetor: number | null;
  setorSampleCount: number;
  pendingDetails: DTeamPendingDetail[];
}

export interface DTeamKpiSummary {
  rows: DTeamKpiRow[];
  totalDTeam: number;
  totalRit: number;
  totalFakturCount: number;
  totalFakturNominal: number;
  totalSuksesCount: number;
  totalSuksesNominal: number;
  totalPendingCount: number;
  totalPendingNominal: number;
  totalReturCount: number;
  totalReturNominal: number;
  totalBelumSetorCount: number;
  overallPersenSuksesNota: number | null;
  overallPersenSuksesNominal: number | null;
  overallAvgHariSetor: number | null;
}
