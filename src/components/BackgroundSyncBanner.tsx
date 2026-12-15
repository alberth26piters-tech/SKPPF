import { RefreshCw, X } from 'lucide-react';

interface BackgroundSyncBannerProps {
  visible?: boolean;
  /** Alias for `visible`. */
  show?: boolean;
  onReload: () => void;
  onDismiss?: () => void;
  message?: string;
  reloadLabel?: string;
  className?: string;
}

/**
 * Non-intrusive notice bar shown inside open forms, modals, or inline-edit sessions
 * when another computer/branch saves or imports data in the background.
 * Never resets draft input unless the admin explicitly clicks "Muat Ulang Data Form".
 */
export function BackgroundSyncBanner({
  visible,
  show,
  onReload,
  onDismiss,
  message = 'Ada pembaruan data baru di latar belakang. Draft input Anda tetap aman dan tidak direset.',
  reloadLabel = 'Muat Ulang Data Form',
  className = '',
}: BackgroundSyncBannerProps) {
  if (!(visible ?? show)) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-xs bg-amber-50 border border-amber-300 text-amber-950 rounded-md ${className}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />
        <span className="font-medium leading-snug">{message}</span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onReload}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-amber-950 bg-white hover:bg-amber-100 border border-amber-400 rounded transition-colors cursor-pointer whitespace-nowrap"
        >
          <RefreshCw className="w-3 h-3 shrink-0" />
          {reloadLabel}
        </button>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Tutup pemberitahuan pembaruan"
            title="Abaikan sementara"
            className="inline-flex items-center justify-center w-6 h-6 rounded text-amber-700 hover:bg-amber-100 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
