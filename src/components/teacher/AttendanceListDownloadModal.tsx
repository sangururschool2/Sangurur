import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Download,
  FileSpreadsheet,
  Loader2,
  Printer,
  Square,
  X,
} from 'lucide-react';
import {
  Cohort,
  CohortClass,
  CohortLevel,
  DailyRegister,
  Learner,
} from '../../types';
import { sortCohortsChronologically } from '../../utils/cohortUtils';
import {
  AttendanceListGroupBy,
  AttendanceListSortBy,
  buildAttendanceListDataset,
  exportAttendanceListByGradeToCSV,
  exportAttendanceListByGradeToExcel,
  generateAttendanceListByGradePDF,
  pickDefaultAttendanceCohortId,
} from '../../services/attendanceListExporter';

interface AttendanceListDownloadModalProps {
  open: boolean;
  onClose: () => void;
  cohorts: Cohort[];
  cohortLevels?: CohortLevel[];
  cohortClasses?: CohortClass[];
  learners: Learner[];
  registers: DailyRegister[];
  defaultCohortId?: string;
}

export const AttendanceListDownloadModal: React.FC<AttendanceListDownloadModalProps> = ({
  open,
  onClose,
  cohorts,
  cohortLevels = [],
  cohortClasses = [],
  learners,
  registers,
  defaultCohortId,
}) => {
  const orderedCohorts = useMemo(() => sortCohortsChronologically(cohorts), [cohorts]);

  const [cohortId, setCohortId] = useState<string>(() =>
    defaultCohortId && defaultCohortId !== 'all'
      ? defaultCohortId
      : pickDefaultAttendanceCohortId(cohorts)
  );
  const [gradeKey, setGradeKey] = useState<string>('all');
  const [schoolKey, setSchoolKey] = useState<string>('all');
  const [specificDate, setSpecificDate] = useState<string>('');
  const [groupBy, setGroupBy] = useState<AttendanceListGroupBy>('grade');
  const [sortBy, setSortBy] = useState<AttendanceListSortBy>('grade_school_name');
  const [includeSignature, setIncludeSignature] = useState<boolean>(false);
  const [busyFormat, setBusyFormat] = useState<'pdf' | 'excel' | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStatusMessage(null);
    if (defaultCohortId && defaultCohortId !== 'all' && cohorts.some((c) => c.id === defaultCohortId)) {
      setCohortId(defaultCohortId);
    } else if (!cohortId || (cohortId !== 'all' && !cohorts.some((c) => c.id === cohortId))) {
      setCohortId(pickDefaultAttendanceCohortId(cohorts));
    }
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultCohortId, cohorts, onClose]);

  const dataset = useMemo(() => {
    if (!open) return null;
    return buildAttendanceListDataset({
      cohorts,
      cohortLevels,
      cohortClasses,
      learners,
      registers,
      cohortId,
      gradeKey,
      schoolKey,
      specificDate,
      groupBy,
      sortBy,
      includeSignatureColumn: includeSignature,
    });
  }, [
    open,
    cohorts,
    cohortLevels,
    cohortClasses,
    learners,
    registers,
    cohortId,
    gradeKey,
    schoolKey,
    specificDate,
    groupBy,
    sortBy,
    includeSignature,
  ]);

  if (!open || !dataset) return null;

  const filterParams = {
    cohorts,
    cohortLevels,
    cohortClasses,
    learners,
    registers,
    cohortId,
    gradeKey,
    schoolKey,
    specificDate,
    groupBy,
    sortBy,
    includeSignatureColumn: includeSignature,
  };

  const handleCohortChange = (nextId: string) => {
    setCohortId(nextId);
    setGradeKey('all');
    setSchoolKey('all');
    setSpecificDate('');
    setStatusMessage(null);
  };

  const handleDownloadPDF = async () => {
    setBusyFormat('pdf');
    setStatusMessage(null);
    try {
      await generateAttendanceListByGradePDF(filterParams);
      setStatusMessage(
        `Downloaded PDF Attendance List for ${dataset.cohortLabel} (${dataset.totalLearners} learners across ${dataset.distinctGradesCount} grades).`
      );
    } finally {
      setBusyFormat(null);
    }
  };

  const handleDownloadExcel = async () => {
    setBusyFormat('excel');
    setStatusMessage(null);
    try {
      await exportAttendanceListByGradeToExcel(filterParams);
      setStatusMessage(
        `Downloaded Excel workbook with Summary by Grade, Summary by School, Master List, and individual grade tabs.`
      );
    } finally {
      setBusyFormat(null);
    }
  };

  const handleDownloadCSV = () => {
    exportAttendanceListByGradeToCSV(filterParams);
    setStatusMessage(`Downloaded CSV attendance list (${dataset.totalLearners} learners).`);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="attendance-list-modal-title"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-slate-50">
          <div className="min-w-0">
            <h2
              id="attendance-list-modal-title"
              className="text-lg font-extrabold text-slate-900 tracking-tight"
            >
              Download Attendance List (By Grade &amp; Student School)
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              Export enrolled learners and attendance totals for any cohort (e.g. Nov/Dec), organized by grade and school.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Filters Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                Cohort
              </label>
              <select
                value={cohortId}
                onChange={(e) => handleCohortChange(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="all">All School Cohorts</option>
                {orderedCohorts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                Grade Filter
              </label>
              <select
                value={gradeKey}
                onChange={(e) => setGradeKey(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="all">All Grades ({dataset.availableGrades.length})</option>
                {dataset.availableGrades.map((g) => (
                  <option key={g.key} value={g.key}>
                    {g.label} ({g.count})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                Student School
              </label>
              <select
                value={schoolKey}
                onChange={(e) => setSchoolKey(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="all">All Schools ({dataset.availableSchools.length})</option>
                {dataset.availableSchools.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label} ({s.count})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                Session Scope
              </label>
              <select
                value={specificDate}
                onChange={(e) => setSpecificDate(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-teal-600 tabular-nums-sdlr"
              >
                <option value="">All Cohort Sessions (Totals &amp; %)</option>
                {dataset.availableDatesDesc.map((d) => (
                  <option key={d} value={d}>
                    Single Date: {d}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                Group PDF Sections By
              </label>
              <select
                value={groupBy}
                onChange={(e) => setGroupBy(e.target.value as AttendanceListGroupBy)}
                className="w-full min-h-[40px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="grade">Grade (with School column)</option>
                <option value="school">Student School (with Grade column)</option>
                <option value="none">Flat Master List</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                Sort Learners By
              </label>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as AttendanceListSortBy)}
                className="w-full min-h-[40px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="grade_school_name">Grade → School → Name</option>
                <option value="grade_name">Grade → Name</option>
                <option value="school_grade_name">School → Grade → Name</option>
              </select>
            </div>
          </div>

          {/* Printable signature toggle */}
          <button
            type="button"
            onClick={() => setIncludeSignature((v) => !v)}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-slate-100 text-left transition cursor-pointer"
          >
            {includeSignature ? (
              <CheckSquare className="w-4 h-4 text-teal-700 shrink-0" />
            ) : (
              <Square className="w-4 h-4 text-slate-400 shrink-0" />
            )}
            <span className="text-xs sm:text-sm font-semibold text-slate-800">
              Include blank Signature column for printed roll-call sheets
            </span>
          </button>

          {/* Compact Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums-sdlr">
            <div className="p-3 rounded-lg border border-slate-200 bg-white">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                Learners
              </span>
              <span className="text-xl font-black text-slate-900">{dataset.totalLearners}</span>
              <span className="text-xs text-slate-500 block">
                {dataset.maleCount} M · {dataset.femaleCount} F
              </span>
            </div>
            <div className="p-3 rounded-lg border border-slate-200 bg-white">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                Grades
              </span>
              <span className="text-xl font-black text-blue-800">{dataset.distinctGradesCount}</span>
              <span className="text-xs text-slate-500 block">Grouped in order</span>
            </div>
            <div className="p-3 rounded-lg border border-slate-200 bg-white">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                Schools
              </span>
              <span className="text-xl font-black text-teal-800">{dataset.distinctSchoolsCount}</span>
              <span className="text-xs text-slate-500 block">Student schools</span>
            </div>
            <div className="p-3 rounded-lg border border-slate-200 bg-white">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                Attendance
              </span>
              <span className="text-xl font-black text-emerald-700">
                {dataset.totalLogged > 0 ? `${dataset.overallAttendanceRatePct}%` : '—'}
              </span>
              <span className="text-xs text-slate-500 block">
                {dataset.attendedLearners} attended
              </span>
            </div>
          </div>

          {/* Grade Breakdown Preview */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Grade Breakdown Preview ({dataset.gradeGroups.length})
              </span>
              <span className="text-xs text-slate-500">
                Excel adds a separate sheet tab per grade
              </span>
            </div>
            {dataset.gradeGroups.length === 0 ? (
              <p className="p-4 text-sm text-slate-500 text-center">
                No learners match the selected filters.
              </p>
            ) : (
              <div className="max-h-48 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-bold sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Grade</th>
                      <th className="py-2 px-3 text-right">Learners</th>
                      <th className="py-2 px-3 text-right">Schools</th>
                      <th className="py-2 px-3 text-right">Attended</th>
                      <th className="py-2 px-3 text-right">Present</th>
                      <th className="py-2 px-3 text-right">Absent</th>
                      <th className="py-2 px-3 text-right">Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums-sdlr text-slate-800">
                    {dataset.gradeGroups.map((g) => (
                      <tr key={g.gradeKey} className="hover:bg-slate-50">
                        <td className="py-1.5 px-3 font-bold text-slate-900">{g.gradeLabel}</td>
                        <td className="py-1.5 px-3 text-right font-semibold">{g.learnersCount}</td>
                        <td className="py-1.5 px-3 text-right">{g.schoolsCount}</td>
                        <td className="py-1.5 px-3 text-right">{g.attendedLearnersCount}</td>
                        <td className="py-1.5 px-3 text-right text-emerald-700 font-semibold">{g.presentCount}</td>
                        <td className="py-1.5 px-3 text-right text-rose-700 font-semibold">{g.absentCount}</td>
                        <td className="py-1.5 px-3 text-right font-bold">
                          {g.totalLogged > 0 ? `${g.attendanceRatePct}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {statusMessage && (
            <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-semibold">
              {statusMessage}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-semibold cursor-pointer"
          >
            Close
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={dataset.totalLearners === 0 || busyFormat !== null}
              onClick={handleDownloadCSV}
              className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-800 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              disabled={dataset.totalLearners === 0 || busyFormat !== null}
              onClick={() => void handleDownloadExcel()}
              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {busyFormat === 'excel' ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <FileSpreadsheet className="w-4 h-4 shrink-0" />
              )}
              <span>Export Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={dataset.totalLearners === 0 || busyFormat !== null}
              onClick={() => void handleDownloadPDF()}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {busyFormat === 'pdf' ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <Printer className="w-4 h-4 text-amber-300 shrink-0" />
              )}
              <span>Download PDF (By Grade)</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
