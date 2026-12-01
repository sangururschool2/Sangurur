import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Lock, ShieldAlert, KeyRound, ArrowRight, AlertCircle, CheckCircle2, Eye, EyeOff } from 'lucide-react';

interface FirstLoginModalProps {
  onSuccess: () => void;
}

export const FirstLoginModal: React.FC<FirstLoginModalProps> = ({ onSuccess }) => {
  const { learnerProfile, changeLearnerPassword } = useAuth();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanNew = newPassword.trim();
    const cleanConfirm = confirmPassword.trim();

    if (cleanNew === '123456789') {
      setError('You cannot use the default initial password (123456789). Please choose a private password.');
      return;
    }

    if (cleanNew.length < 6) {
      setError('Your new password must be at least 6 characters long.');
      return;
    }

    if (cleanNew !== cleanConfirm) {
      setError('Passwords do not match. Please retype carefully.');
      return;
    }

    setSaving(true);
    try {
      await changeLearnerPassword(cleanNew);
      onSuccess();
    } catch (err: any) {
      setError(err.message || 'Failed to update password');
    } finally {
      setSaving(false);
    }
  };

  const digitalId = learnerProfile?.digitalId || learnerProfile?.learnerId || learnerProfile?.username;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-md overflow-y-auto flex items-end sm:items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white rounded-2xl sm:rounded-3xl max-w-md w-full shadow-2xl border-2 border-emerald-600/30 overflow-hidden flex flex-col max-h-[92dvh] my-auto">
        {/* Header */}
        <div className="bg-gradient-to-r from-emerald-800 via-teal-700 to-blue-800 p-4 sm:p-6 text-white text-center shrink-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-white/10 mx-auto flex items-center justify-center mb-2 ring-1 ring-white/20">
            <KeyRound className="w-5 h-5 sm:w-6 sm:h-6 text-amber-300" />
          </div>
          <h3 className="font-black text-base sm:text-lg tracking-tight">
            Mandatory Security Setup
          </h3>
          <p className="text-emerald-100 text-xs sm:text-sm mt-0.5">
            Sangurur Comprehensive School • SDLR
          </p>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1 min-h-0">
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 text-sm text-amber-950 space-y-1.5">
            <div className="flex flex-wrap justify-between items-center gap-1.5 font-bold">
              <span className="break-words">Learner: {learnerProfile?.fullName}</span>
              <span className="font-mono text-xs text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-md shrink-0">
                {digitalId}
              </span>
            </div>
            <p className="text-slate-600 text-xs leading-relaxed">
              School policy requires all learners to replace the default password (<code className="font-bold">123456789</code>) with a private password before accessing the digital register.
            </p>
          </div>

          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800 flex items-start space-x-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span className="break-words">{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Create New Private Password
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Lock className="w-4 h-4 text-slate-400" />
              </div>
              <input
                type={showPasswords ? 'text' : 'password'}
                required
                autoFocus
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="new-password"
                placeholder="At least 6 characters"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full min-h-[44px] pl-9 pr-12 py-2.5 bg-white border border-slate-300 rounded-xl text-base sm:text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPasswords((prev) => !prev)}
                aria-label={showPasswords ? 'Hide password' : 'Show password'}
                className="absolute inset-y-0 right-0 w-11 flex items-center justify-center text-slate-500 hover:text-slate-700 cursor-pointer"
              >
                {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Confirm New Private Password
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <Lock className="w-4 h-4 text-slate-400" />
              </div>
              <input
                type={showPasswords ? 'text' : 'password'}
                required
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="new-password"
                placeholder="Retype your new password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full min-h-[44px] pl-9 pr-12 py-2.5 bg-white border border-slate-300 rounded-xl text-base sm:text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              />
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-[46px] py-3 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-extrabold rounded-xl shadow-lg transition-all flex items-center justify-center space-x-2 text-base cursor-pointer"
            >
              <span>{saving ? 'Saving Security Credentials...' : 'Save Password & Select Cohort'}</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          </div>

          <p className="text-xs text-center text-slate-500">
            * The default password (123456789) will become permanently invalid.
          </p>
        </form>
      </div>
    </div>
  );
};
