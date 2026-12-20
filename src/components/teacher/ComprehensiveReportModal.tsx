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
  StudentReaction,
  WeeklyTimetableEntry,
} from '../../types';
import { sortCohortsChronologically } from '../../utils/cohortUtils';
import {
  ComprehensiveReportSections,
  ComprehensiveScopeKey,
  DEFAULT_COMPREHENSIVE_SECTIONS,
  buildComprehensiveAnalyticsSnapshot,
  exportComprehensiveAnalyticsToCSV,
  exportComprehensiveAnalyticsToExcel,
  generateComprehensiveAnalyticsPDF,
} from '../../services/comprehensiveReportGenerator';

interface ComprehensiveReportModalProps {
  open: boolean;
  onClose: () => void;
  cohorts: Cohort[];
  cohortLevels?: CohortLevel[];
  cohortClasses?: CohortClass[];
  weeklyTimetables?: WeeklyTimetableEntry[];
  learners: Learner[];
  registers: DailyRegister[];
  studentReactions?: StudentReaction[];
  defaultScope?: ComprehensiveScopeKey;
  onOpenAprilAugustView?: () => void;
}

const SECTION_ITEMS: Array<{
  key: keyof ComprehensiveReportSections;
  label: string;
  desc: string;
}> = [
  {
    key: 'executiveSummary',
    label: 'Executive Summary & Key Findings',
    desc: 'KPI overview, cohort summary table, data insights, and recommended actions',
  },
  {
    key: 'attendanceCharts',
    label: 'Attendance Trends & Comparison Graphs',
    desc: 'Daily trend stacked bars, status breakdown, and registered vs. attended chart',
  },
  {
    key: 'learningAreas',
    label: 'All Learning Areas & Topics Covered',
    desc: 'Curriculum coverage chart, mastery %, and complete topics covered table',
  },
  {
    key: 'understandingAndSupport',
    label: 'Understanding Analytics & Support Needed',
    desc: 'Self-rating distribution graph and flagged learners intervention table',
  },
  {
    key: 'demographicsAndSchools',
    label: 'Demographics & Participating Schools',
    desc: 'Education level bands, gender balance, and school enrollment share',
  },
  {
    key: 'studentReactions',
    label: 'Student Bootcamp Reactions',
    desc: 'Experience rating graph and learner questionnaire responses summary',
  },
  {
    key: 'learnerMatrix',
    label: 'Complete Learner Attendance Matrix',
    desc: 'Full per-learner attendance rate, topics count, and understanding status',
  },
];

export const ComprehensiveReportModal: React.FC<ComprehensiveReportModalProps> = ({
  open,
  onClose,
  cohorts,
  cohortLevels = [],
  cohortClasses = [],
  weeklyTimetables = [],
  learners,
  registers,
  studentReactions = [],
  defaultScope = 'all',
  onOpenAprilAugustView,
}) => {
  const [scope, setScope] = useState<ComprehensiveScopeKey>(defaultScope);
  const [sections, setSections] = useState<ComprehensiveReportSections>(
    DEFAULT_COMPREHENSIVE_SECTIONS
  );
  const [busyFormat, setBusyFormat] = useState<'pdf' | 'excel' | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStatusMessage(null);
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
  }, [open, onClose]);

  const orderedCohorts = useMemo(() => sortCohortsChronologically(cohorts), [cohorts]);

  const previewSnapshot = useMemo(
    () =>
      open
        ? buildComprehensiveAnalyticsSnapshot({
            cohorts,
            cohortLevels,
            cohortClasses,
            weeklyTimetables,
            learners,
            registers,
            studentReactions,
            scope,
            sections,
          })
        : null,
    [
      open,
      cohorts,
      cohortLevels,
      cohortClasses,
      weeklyTimetables,
      learners,
      registers,
      studentReactions,
      scope,
      sections,
    ]
  );

  if (!open || !previewSnapshot) return null;

  const toggleSection = (key: keyof ComprehensiveReportSections) => {
    setSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const selectedSectionCount = Object.values(sections).filter(Boolean).length;
  const isAprilAugust = scope === 'april_august';

  const handleGeneratePdf = async () => {
    if (!isAprilAugust && selectedSectionCount === 0) {
      setStatusMessage('Select at least one section before generating the PDF.');
      return;
    }
    setBusyFormat('pdf');
    setStatusMessage(null);
    try {
      await generateComprehensiveAnalyticsPDF({
        cohorts,
        cohortLevels,
        cohortClasses,
        weeklyTimetables,
        learners,
        registers,
        studentReactions,
        scope,
        sections,
      });
      setStatusMessage(`Downloaded Comprehensive PDF Report for ${previewSnapshot.scopeLabel}.`);
    } finally {
      setBusyFormat(null);
    }
  };

  const handleGenerateExcel = async () => {
    setBusyFormat('excel');
    setStatusMessage(null);
    try {
      await exportComprehensiveAnalyticsToExcel({
        cohorts,
        cohortLevels,
        cohortClasses,
        weeklyTimetables,
        learners,
        registers,
        studentReactions,
        scope,
        sections,
      });
      setStatusMessage(`Downloaded Comprehensive Excel Workbook for ${previewSnapshot.scopeLabel}.`);
    } finally {
      setBusyFormat(null);
    }
  };

  const handleGenerateCsv = () => {
    setStatusMessage(null);
    exportComprehensiveAnalyticsToCSV({
      cohorts,
      cohortLevels,
      cohortClasses,
      weeklyTimetables,
      learners,
      registers,
      studentReactions,
      scope,
      sections,
    });
    setStatusMessage(`Downloaded CSV summary for ${previewSnapshot.scopeLabel}.`);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="comprehensive-report-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs font-semibold text-teal-800">
              Sangurur Digital Learner Register · Analytics Export
            </p>
            <h2
              id="comprehensive-report-title"
              className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight"
            >
              Generate Comprehensive Analytics Report
            </h2>
            <p className="text-xs sm:text-sm text-slate-600">
              Build a complete visualized PDF dossier, multi-sheet Excel workbook, or CSV export with embedded graphs.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report generator"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* Scope Picker */}
          <div className="space-y-2">
            <label
              htmlFor="comprehensive-report-scope"
              className="block text-xs font-semibold text-slate-700"
            >
              Report Scope
            </label>
            <select
              id="comprehensive-report-scope"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              <option value="all">All School Cohorts ({orderedCohorts.length} cohorts)</option>
              <option value="april_august">
                April to August Comparative Only (Nov/Dec Bootcamp Excluded)
              </option>
              {orderedCohorts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>

          {/* Live Metrics Preview */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums-sdlr">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-xs text-slate-500 block">Learners</span>
              <span className="text-lg font-bold text-slate-900">
                {previewSnapshot.kpi.totalLearners}
              </span>
              <span className="text-xs text-slate-500 block">
                {previewSnapshot.kpi.maleCount} M · {previewSnapshot.kpi.femaleCount} F
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-xs text-slate-500 block">Attendance Rate</span>
              <span className="text-lg font-bold text-emerald-700">
                {previewSnapshot.kpi.attendanceRatePct}%
              </span>
              <span className="text-xs text-slate-500 block">
                {previewSnapshot.kpi.totalRegisterEntries} logs · {previewSnapshot.distinctSessionsCount}d
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-xs text-slate-500 block">Curriculum</span>
              <span className="text-lg font-bold text-slate-900">
                {previewSnapshot.areas.length} areas
              </span>
              <span className="text-xs text-slate-500 block">
                {previewSnapshot.distinctTopicsCount} topics covered
              </span>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <span className="text-xs text-slate-500 block">Support Flags</span>
              <span className="text-lg font-bold text-rose-700">
                {previewSnapshot.supportLearners.length}
              </span>
              <span className="text-xs text-slate-500 block">
                {previewSnapshot.kpi.studentReactionsCount} reactions
              </span>
            </div>
          </div>

          {/* Section Checkboxes */}
          {isAprilAugust ? (
            <div className="p-4 rounded-xl bg-teal-50 border border-teal-200 space-y-2">
              <p className="text-sm font-semibold text-teal-900">
                Full April → August Comparative Analytics Package Selected
              </p>
              <p className="text-xs text-teal-800 leading-relaxed">
                Includes executive KPI comparison, retention and continuity analysis, understanding shifts, all learning areas covered, areas &amp; learners needing extra support, school breakdowns, and embedded graphs. Nov/Dec Bootcamp is automatically excluded.
              </p>
              {onOpenAprilAugustView && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAprilAugustView();
                  }}
                  className="text-xs font-bold text-teal-900 underline hover:text-teal-950 cursor-pointer"
                >
                  Open Interactive April → August View instead
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  Included Sections ({selectedSectionCount} of {SECTION_ITEMS.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const allChecked = selectedSectionCount === SECTION_ITEMS.length;
                    setSections({
                      executiveSummary: !allChecked,
                      attendanceCharts: !allChecked,
                      learningAreas: !allChecked,
                      understandingAndSupport: !allChecked,
                      demographicsAndSchools: !allChecked,
                      studentReactions: !allChecked,
                      learnerMatrix: !allChecked,
                    });
                  }}
                  className="text-xs font-semibold text-teal-700 hover:text-teal-900 cursor-pointer"
                >
                  {selectedSectionCount === SECTION_ITEMS.length ? 'Clear all' : 'Select all'}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {SECTION_ITEMS.map((item) => {
                  const checked = sections[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => toggleSection(item.key)}
                      className={`text-left p-3 rounded-lg border transition flex items-start gap-2.5 cursor-pointer ${
                        checked
                          ? 'bg-teal-50/60 border-teal-300 text-slate-900'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      {checked ? (
                        <CheckSquare className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                      ) : (
                        <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-slate-900">
                          {item.label}
                        </span>
                        <span className="block text-xs text-slate-500 mt-0.5 leading-snug">
                          {item.desc}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {statusMessage && (
            <p className="text-sm font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-3.5 py-2">
              {statusMessage}
            </p>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200 rounded-lg cursor-pointer order-2 sm:order-1"
          >
            Close
          </button>

          <div className="flex flex-wrap items-center gap-2 order-1 sm:order-2">
            <button
              type="button"
              onClick={handleGenerateCsv}
              className="min-h-[40px] px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded-lg text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>CSV</span>
            </button>

            <button
              type="button"
              disabled={busyFormat !== null}
              onClick={handleGenerateExcel}
              className="min-h-[40px] px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-400 text-white rounded-lg text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {busyFormat === 'excel' ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <FileSpreadsheet className="w-4 h-4 shrink-0" />
              )}
              <span>{busyFormat === 'excel' ? 'Generating…' : 'Excel (.xlsx)'}</span>
            </button>

            <button
              type="button"
              disabled={busyFormat !== null}
              onClick={handleGeneratePdf}
              className="min-h-[40px] px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white rounded-lg text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {busyFormat === 'pdf' ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <Printer className="w-4 h-4 text-amber-300 shrink-0" />
              )}
              <span>{busyFormat === 'pdf' ? 'Rendering PDF…' : 'Download PDF with Graphs'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
