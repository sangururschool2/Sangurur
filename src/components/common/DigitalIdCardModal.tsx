import React, { useEffect } from 'react';
import { Learner } from '../../types';
import { SchoolLogo } from './SchoolLogo';
import { generateDigitalIdCardPDF } from '../../services/pdfReportGenerator';
import { X, Printer, ShieldCheck, CheckCircle } from 'lucide-react';

interface DigitalIdCardModalProps {
  learner: Learner;
  cohortName: string;
  onClose: () => void;
}

export const DigitalIdCardModal: React.FC<DigitalIdCardModalProps> = ({
  learner,
  cohortName,
  onClose,
}) => {
  const digitalId = learner.digitalId || learner.learnerId || learner.username;

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs overflow-y-auto flex items-end sm:items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92dvh] my-auto">
        {/* Modal Top Controls */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center space-x-2 text-xs sm:text-sm font-extrabold text-slate-800 uppercase tracking-wider min-w-0">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="truncate">Official Digital Learner ID Card</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Digital ID Card"
            className="min-w-[44px] min-h-[44px] -mr-2 inline-flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 rounded-xl transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Printable ID Card Visual Preview */}
        <div className="p-3.5 sm:p-6 bg-slate-100/70 overflow-y-auto flex-1 min-h-0">
          <div className="bg-white rounded-2xl border-2 border-emerald-800 shadow-md overflow-hidden">
            {/* Top School Band with Unmodified Logo on Clean White Panel */}
            <div className="bg-white border-b-2 border-emerald-700 px-3.5 sm:px-4 py-3 flex items-center space-x-3">
              <SchoolLogo className="w-12 h-12 sm:w-14 sm:h-14 shrink-0" />
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-black text-slate-900 tracking-tight leading-tight">
                  SANGURUR COMPREHENSIVE SCHOOL
                </h3>
                <p className="text-xs font-bold text-emerald-800 uppercase tracking-wider mt-0.5">
                  Motto: Think, Code, Change the World
                </p>
                <p className="text-xs text-slate-600 font-semibold">
                  Sangurur Digital Learner Register (SDLR)
                </p>
              </div>
            </div>

            {/* Card Body */}
            <div className="p-3.5 sm:p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <span className="text-xs uppercase font-bold text-slate-600 tracking-wider block">
                    Learner Full Name
                  </span>
                  <p className="text-base sm:text-lg font-black text-slate-900 leading-snug break-words">
                    {learner.fullName}
                  </p>
                </div>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs inline-flex items-center space-x-1 shrink-0">
                  <CheckCircle className="w-3.5 h-3.5" />
                  <span>{learner.status || 'ACTIVE'}</span>
                </span>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-xs uppercase font-bold text-blue-800 tracking-wider block">
                    Official Digital ID (Username)
                  </span>
                  <span className="font-mono font-black text-sm sm:text-base text-slate-900 break-all">
                    {digitalId}
                  </span>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <span className="text-xs uppercase font-bold text-slate-600 tracking-wider block">
                    Role
                  </span>
                  <span className="text-sm font-bold text-emerald-800">LEARNER</span>
                </div>
              </div>

              <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-2 gap-3 text-sm pt-1">
                <div className="min-w-0">
                  <span className="text-xs uppercase font-bold text-slate-600 block">
                    Assigned Cohort
                  </span>
                  <span className="font-bold text-slate-900 break-words">{cohortName}</span>
                </div>
                <div className="min-w-0">
                  <span className="text-xs uppercase font-bold text-slate-600 block">
                    Gender / Age
                  </span>
                  <span className="font-semibold text-slate-800 capitalize">
                    {learner.gender || '—'} {learner.age ? `• ${learner.age} yrs` : ''}
                  </span>
                </div>
              </div>
            </div>

            {/* Bottom Accent Strip */}
            <div className="bg-emerald-800 text-white px-3.5 sm:px-4 py-1.5 flex items-center justify-between gap-2 text-xs font-semibold">
              <span className="truncate">OFFICIAL STUDENT CREDENTIAL</span>
              <span className="shrink-0">EAT (Africa/Nairobi)</span>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="px-4 sm:px-6 py-3 sm:py-4 bg-white border-t border-slate-200 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] py-2 px-4 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => generateDigitalIdCardPDF(learner, cohortName)}
            className="w-full sm:w-auto min-h-[44px] py-2 px-4 bg-blue-700 hover:bg-blue-800 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 shadow-sm transition cursor-pointer"
          >
            <Printer className="w-4 h-4 text-amber-300 shrink-0" />
            <span>Download ID Card (PDF)</span>
          </button>
        </div>
      </div>
    </div>
  );
};
