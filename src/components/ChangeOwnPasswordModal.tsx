import { FormEvent, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { AuthSession } from '../types/auth';

interface ChangeOwnPasswordModalProps {
  open: boolean;
  session: AuthSession;
  onClose: () => void;
  onSuccess: () => void;
}

export function ChangeOwnPasswordModal({
  open,
  session,
  onClose,
  onSuccess,
}: ChangeOwnPasswordModalProps) {
  const { changeOwnPassword } = useAuth();

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [showOld, setShowOld] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Reset sensitive form values whenever modal opens or closes
  useEffect(() => {
    if (!open) {
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowOld(false);
      setShowNew(false);
      setShowConfirm(false);
      setErrorMsg(null);
      setSubmitting(false);
    }
  }, [open]);

  // Close on Escape key when not submitting
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, onClose]);

  if (!open) {
    return null;
  }

  const handleClose = () => {
    if (submitting) return;
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);

    if (!oldPassword) {
      setErrorMsg('Password lama wajib diisi.');
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      setErrorMsg('Password baru minimal 6 karakter.');
      return;
    }
    if (newPassword === oldPassword) {
      setErrorMsg('Password baru tidak boleh sama dengan password lama.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Konfirmasi password baru tidak cocok.');
      return;
    }

    setSubmitting(true);
    try {
      await changeOwnPassword(oldPassword, newPassword);
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onSuccess();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memperbarui password.');
    } finally {
      setSubmitting(false);
    }
  };

  const isConfirmMismatch = confirmPassword.length > 0 && confirmPassword !== newPassword;
  const isNewSameAsOld = newPassword.length > 0 && oldPassword.length > 0 && newPassword === oldPassword;
  const isNewTooShort = newPassword.length > 0 && newPassword.length < 6;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="change-own-pwd-title"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-md bg-white border border-slate-300 rounded-xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-800 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3
                id="change-own-pwd-title"
                className="text-sm font-bold text-slate-900 leading-tight"
              >
                Ganti Password
              </h3>
              <p className="text-[11px] text-slate-500 truncate mt-0.5">
                {session.namaLengkap} · <span className="font-mono">@{session.username}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            aria-label="Tutup modal ganti password"
            className="w-8 h-8 inline-flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 px-3 py-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 1. Password Lama */}
          <div>
            <label
              htmlFor="self-old-password"
              className="block text-xs font-semibold text-slate-800 mb-1"
            >
              Password Lama <span className="text-red-600">*</span>
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="self-old-password"
                type={showOld ? 'text' : 'password'}
                autoComplete="current-password"
                autoFocus
                disabled={submitting}
                value={oldPassword}
                onChange={(e) => {
                  setOldPassword(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="Masukkan password saat ini"
                className="w-full pl-9 pr-10 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 disabled:bg-slate-50"
              />
              <button
                type="button"
                onClick={() => setShowOld((prev) => !prev)}
                disabled={submitting}
                aria-label={showOld ? 'Sembunyikan password lama' : 'Tampilkan password lama'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {showOld ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* 2. Password Baru */}
          <div>
            <label
              htmlFor="self-new-password"
              className="block text-xs font-semibold text-slate-800 mb-1"
            >
              Password Baru <span className="text-red-600">*</span>
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="self-new-password"
                type={showNew ? 'text' : 'password'}
                autoComplete="new-password"
                disabled={submitting}
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="Minimal 6 karakter"
                className={`w-full pl-9 pr-10 py-2 text-sm text-slate-900 bg-white border rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 disabled:bg-slate-50 ${
                  isNewTooShort || isNewSameAsOld
                    ? 'border-amber-400 focus:ring-amber-500 focus:border-amber-500'
                    : 'border-slate-300 focus:ring-blue-600 focus:border-blue-600'
                }`}
              />
              <button
                type="button"
                onClick={() => setShowNew((prev) => !prev)}
                disabled={submitting}
                aria-label={showNew ? 'Sembunyikan password baru' : 'Tampilkan password baru'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {isNewTooShort ? (
              <p className="mt-1 text-[11px] text-amber-700">
                Password baru harus minimal 6 karakter ({newPassword.length}/6).
              </p>
            ) : isNewSameAsOld ? (
              <p className="mt-1 text-[11px] text-amber-700">
                Password baru harus berbeda dari password lama.
              </p>
            ) : (
              <p className="mt-1 text-[11px] text-slate-500">
                Minimal 6 karakter dan berbeda dari password lama.
              </p>
            )}
          </div>

          {/* 3. Konfirmasi Password Baru */}
          <div>
            <label
              htmlFor="self-confirm-password"
              className="block text-xs font-semibold text-slate-800 mb-1"
            >
              Konfirmasi Password Baru <span className="text-red-600">*</span>
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="self-confirm-password"
                type={showConfirm ? 'text' : 'password'}
                autoComplete="new-password"
                disabled={submitting}
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="Ulangi password baru"
                className={`w-full pl-9 pr-10 py-2 text-sm text-slate-900 bg-white border rounded-md placeholder:text-slate-400 focus:outline-none focus:ring-2 disabled:bg-slate-50 ${
                  isConfirmMismatch
                    ? 'border-red-400 focus:ring-red-500 focus:border-red-500'
                    : 'border-slate-300 focus:ring-blue-600 focus:border-blue-600'
                }`}
              />
              <button
                type="button"
                onClick={() => setShowConfirm((prev) => !prev)}
                disabled={submitting}
                aria-label={
                  showConfirm
                    ? 'Sembunyikan konfirmasi password baru'
                    : 'Tampilkan konfirmasi password baru'
                }
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {isConfirmMismatch ? (
              <p className="mt-1 text-[11px] text-red-600">
                Konfirmasi password baru belum sesuai.
              </p>
            ) : confirmPassword.length >= 6 && confirmPassword === newPassword ? (
              <p className="mt-1 text-[11px] text-emerald-700 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />
                Konfirmasi password cocok.
              </p>
            ) : null}
          </div>

          <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleClose}
              disabled={submitting}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md disabled:opacity-50 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Menyimpan...
                </>
              ) : (
                <>
                  <KeyRound className="w-3.5 h-3.5" />
                  Simpan Password Baru
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
