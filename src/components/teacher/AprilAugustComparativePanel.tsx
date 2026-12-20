import React, { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  Cell,
} from 'recharts';
import {
  Download,
  FileImage,
  FileSpreadsheet,
  FileText,
  Loader2,
  Printer,
  Search,
  TrendingUp,
  TrendingDown,
  Minus,
} from 'lucide-react';
import {
  AprilAugustComparativeReport,
  LearnerCohortGroup,
} from '../../utils/aprilAugustComparativeUtils';
import {
  ComparativeChartId,
  COMPARATIVE_CHART_TITLES,
  downloadComparativeChartPDF,
  downloadComparativeChartPNG,
} from '../../services/comparativeReportExporter';

interface AprilAugustComparativePanelProps {
  report: AprilAugustComparativeReport;
  baselineCohortId: string;
  comparisonCohortId: string;
  onChangeBaselineCohort: (id: string) => void;
  onChangeComparisonCohort: (id: string) => void;
  onExportPDF: () => Promise<void> | void;
  onExportExcel: () => Promise<void> | void;
  onExportCSV: () => void;
  isExportingPdf?: boolean;
  isExportingExcel?: boolean;
}

type PanelTab = 'overview' | 'learners' | 'areas' | 'support';

const COLOR_APRIL = '#2563eb';
const COLOR_AUGUST = '#059669';
const COLOR_RETURNING = '#0f766e';
const COLOR_APRIL_ONLY = '#94a3b8';
const COLOR_SUPPORT_HIGH = '#e11d48';
const COLOR_SUPPORT_FAIR = '#d97706';

export const AprilAugustComparativePanel: React.FC<AprilAugustComparativePanelProps> = ({
  report,
  baselineCohortId,
  comparisonCohortId,
  onChangeBaselineCohort,
  onChangeComparisonCohort,
  onExportPDF,
  onExportExcel,
  onExportCSV,
  isExportingPdf = false,
  isExportingExcel = false,
}) => {
  const [activeTab, setActiveTab] = useState<PanelTab>('overview');
  const [learnerFilter, setLearnerFilter] = useState<'all' | LearnerCohortGroup | 'followup'>('all');
  const [learnerSearch, setLearnerSearch] = useState('');
  const [areasViewMode, setAreasViewMode] = useState<'areas' | 'topics'>('areas');
  const [areasSearch, setAreasSearch] = useState('');
  const [supportStatusFilter, setSupportStatusFilter] = useState<
    'all' | 'Still Needs Support' | 'Flagged in August' | 'Improved in August' | 'April Flag (Did Not Return)'
  >('all');
  const [busyChartId, setBusyChartId] = useState<ComparativeChartId | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const overviewChartData = useMemo(
    () => [
      { label: 'Enrolled', april: report.april.enrolledCount, august: report.august.enrolledCount },
      {
        label: 'Attended',
        april: report.april.attendedLearnersCount,
        august: report.august.attendedLearnersCount,
      },
      {
        label: 'Rate (%)',
        april: report.april.attendanceRatePct,
        august: report.august.attendanceRatePct,
      },
      {
        label: 'Topics',
        april: report.april.topicsCoveredCount,
        august: report.august.topicsCoveredCount,
      },
      {
        label: 'Mastery (%)',
        april: report.april.masteryPct,
        august: report.august.masteryPct,
      },
    ],
    [report]
  );

  const retentionChartData = useMemo(
    () => [
      { label: 'Returning (Both)', value: report.overlap.returningCount, color: COLOR_RETURNING },
      { label: 'New in August', value: report.overlap.augustNewCount, color: COLOR_AUGUST },
      { label: 'April Only', value: report.overlap.aprilOnlyCount, color: COLOR_APRIL_ONLY },
    ],
    [report]
  );

  const educationChartData = useMemo(
    () =>
      report.educationLevels
        .filter((l) => l.aprilEnrolled > 0 || l.augustEnrolled > 0)
        .map((l) => ({
          label: l.label.replace(' Primary', ' Pri.').replace(' School', ' Sch.'),
          fullLabel: l.label,
          april: l.aprilEnrolled,
          august: l.augustEnrolled,
        })),
    [report]
  );

  const filteredLearners = useMemo(() => {
    const q = learnerSearch.trim().toLowerCase();
    return report.learnerRows.filter((row) => {
      if (learnerFilter === 'followup') {
        if (row.verdict !== 'Needs Follow-Up') return false;
      } else if (learnerFilter !== 'all' && row.group !== learnerFilter) {
        return false;
      }
      if (!q) return true;
      return (
        row.fullName.toLowerCase().includes(q) ||
        row.digitalId.toLowerCase().includes(q) ||
        row.schoolName.toLowerCase().includes(q) ||
        row.grade.toLowerCase().includes(q)
      );
    });
  }, [report.learnerRows, learnerFilter, learnerSearch]);

  const filteredAreas = useMemo(() => {
    const q = areasSearch.trim().toLowerCase();
    if (!q) return report.learningAreas;
    return report.learningAreas.filter(
      (a) =>
        a.areaTitle.toLowerCase().includes(q) ||
        a.allTopics.some((t) => t.toLowerCase().includes(q))
    );
  }, [report.learningAreas, areasSearch]);

  const filteredTopics = useMemo(() => {
    const q = areasSearch.trim().toLowerCase();
    if (!q) return report.topics;
    return report.topics.filter(
      (t) =>
        t.topicTitle.toLowerCase().includes(q) ||
        t.learningAreaTitle.toLowerCase().includes(q)
    );
  }, [report.topics, areasSearch]);

  const filteredSupportLearners = useMemo(() => {
    if (supportStatusFilter === 'all') return report.supportLearners;
    return report.supportLearners.filter((l) => l.status === supportStatusFilter);
  }, [report.supportLearners, supportStatusFilter]);

  const handleChartPng = (chartId: ComparativeChartId) => {
    setNotice(null);
    downloadComparativeChartPNG(chartId, report);
    setNotice(`Downloaded "${COMPARATIVE_CHART_TITLES[chartId]}" as PNG.`);
  };

  const handleChartPdf = async (chartId: ComparativeChartId) => {
    setBusyChartId(chartId);
    setNotice(null);
    try {
      await downloadComparativeChartPDF(chartId, report);
      setNotice(`Downloaded "${COMPARATIVE_CHART_TITLES[chartId]}" as PDF.`);
    } finally {
      setBusyChartId(null);
    }
  };

  const renderChartButtons = (chartId: ComparativeChartId) => (
    <div className="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        onClick={() => handleChartPng(chartId)}
        title="Download chart as PNG"
        className="min-h-[34px] px-2.5 py-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
      >
        <FileImage className="w-3.5 h-3.5 text-teal-700 shrink-0" />
        <span>PNG</span>
      </button>
      <button
        type="button"
        disabled={busyChartId === chartId}
        onClick={() => handleChartPdf(chartId)}
        title="Download chart as PDF"
        className="min-h-[34px] px-2.5 py-1 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
      >
        {busyChartId === chartId ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700 shrink-0" />
        ) : (
          <FileText className="w-3.5 h-3.5 text-blue-700 shrink-0" />
        )}
        <span>PDF</span>
      </button>
    </div>
  );

  const renderDeltaIndicator = (delta: number, suffix = '') => {
    if (delta > 0) {
      return (
        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold tabular-nums-sdlr">
          <TrendingUp className="w-3.5 h-3.5 shrink-0" />
          <span>+{delta}{suffix}</span>
        </span>
      );
    }
    if (delta < 0) {
      return (
        <span className="inline-flex items-center gap-1 text-rose-700 font-semibold tabular-nums-sdlr">
          <TrendingDown className="w-3.5 h-3.5 shrink-0" />
          <span>{delta}{suffix}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-slate-600 font-semibold tabular-nums-sdlr">
        <Minus className="w-3.5 h-3.5 shrink-0" />
        <span>0{suffix}</span>
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Cohort Scope Toolbar */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-6 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-medium text-teal-800">
              Comparative Analytics · Nov/Dec Bootcamp Excluded
              {report.excludedNovDecCohorts.length > 0 && (
                <span className="text-slate-500">
                  {' '}({report.excludedNovDecCohorts.map((c) => c.name).join(', ')} excluded)
                </span>
              )}
            </p>
            <h3 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
              April to August Learner Comparative Report
            </h3>
            <p className="text-sm text-slate-600 max-w-3xl">
              Comprehensive progression, retention, all learning areas covered, and areas where learners needed additional support across{' '}
              <strong className="text-slate-900">{report.april.label}</strong> and{' '}
              <strong className="text-slate-900">{report.august.label}</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isExportingPdf}
              onClick={onExportPDF}
              className="min-h-[40px] px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white rounded-lg text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isExportingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <Printer className="w-4 h-4 text-amber-300 shrink-0" />
              )}
              <span>{isExportingPdf ? 'Rendering PDF…' : 'Download Visual PDF'}</span>
            </button>

            <button
              type="button"
              disabled={isExportingExcel}
              onClick={onExportExcel}
              className="min-h-[40px] px-4 py-2 bg-teal-700 hover:bg-teal-800 disabled:bg-teal-400 text-white rounded-lg text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isExportingExcel ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <FileSpreadsheet className="w-4 h-4 shrink-0" />
              )}
              <span>{isExportingExcel ? 'Building Excel…' : 'Excel Workbook'}</span>
            </button>

            <button
              type="button"
              onClick={onExportCSV}
              className="min-h-[40px] px-4 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-lg text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>CSV</span>
            </button>
          </div>
        </div>

        {/* Eligible Non-Nov/Dec Cohort Pickers */}
        <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label
              htmlFor="apr-aug-baseline"
              className="block text-xs font-semibold text-slate-600"
            >
              Baseline Cohort (April Session)
            </label>
            <select
              id="apr-aug-baseline"
              value={baselineCohortId || report.baselineCohort?.id || ''}
              onChange={(e) => onChangeBaselineCohort(e.target.value)}
              className="w-full min-h-[40px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              {report.eligibleCohorts.length === 0 ? (
                <option value="">No April/August cohorts available</option>
              ) : (
                report.eligibleCohorts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code}) · {c.startDate || 'Dates unset'}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="apr-aug-comparison"
              className="block text-xs font-semibold text-slate-600"
            >
              Comparison Cohort (August Session)
            </label>
            <select
              id="apr-aug-comparison"
              value={comparisonCohortId || report.comparisonCohort?.id || ''}
              onChange={(e) => onChangeComparisonCohort(e.target.value)}
              className="w-full min-h-[40px] px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              {report.eligibleCohorts.length <= 1 ? (
                <option value="">Add an August cohort to compare</option>
              ) : (
                report.eligibleCohorts.map((c) => (
                  <option key={c.id} value={c.id} disabled={c.id === report.baselineCohort?.id}>
                    {c.name} ({c.code}) · {c.startDate || 'Dates unset'}
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {notice && (
          <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3 text-sm text-teal-800 font-medium">
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs font-semibold underline hover:text-teal-950 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Executive KPI Strip (Single Flat Row) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 tabular-nums-sdlr">
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
          <p className="text-xs font-semibold text-slate-600">Unique Attended Learners</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold text-slate-900">
              {report.april.attendedLearnersCount} → {report.august.attendedLearnersCount}
            </span>
            {renderDeltaIndicator(report.deltas.attendedDelta)}
          </div>
          <p className="text-xs text-slate-500">
            Rate: {report.april.attendanceRatePct}% in April · {report.august.attendanceRatePct}% in August
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
          <p className="text-xs font-semibold text-slate-600">April to August Retention</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold text-teal-800">
              {report.overlap.retentionRatePct}%
            </span>
            <span className="text-xs font-semibold text-slate-600">
              {report.overlap.returningCount} returning
            </span>
          </div>
          <p className="text-xs text-slate-500">
            {report.overlap.augustNewCount} new in August · {report.overlap.aprilOnlyCount} April only
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
          <p className="text-xs font-semibold text-slate-600">Learning Areas &amp; Topics</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold text-slate-900">
              {report.learningAreas.length} areas
            </span>
            <span className="text-xs font-semibold text-slate-600">
              {report.topics.length} topics
            </span>
          </div>
          <p className="text-xs text-slate-500">
            {report.april.topicsCoveredCount} topics in April · {report.august.topicsCoveredCount} in August
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-1.5">
          <p className="text-xs font-semibold text-slate-600">Support Demand</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold text-rose-700">
              {report.supportLearners.length} learners
            </span>
            <span className="text-xs font-semibold text-rose-700">
              {report.supportAreas.length} areas
            </span>
          </div>
          <p className="text-xs text-slate-500">
            Mastery: {report.april.masteryPct}% Apr · {report.august.masteryPct}% Aug
          </p>
        </div>
      </div>

      {/* Section Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit max-w-full">
        {(
          [
            { id: 'overview', label: 'Overview & Graphs' },
            { id: 'learners', label: `Learner Comparison (${report.learnerRows.length})` },
            { id: 'areas', label: `Learning Areas (${report.learningAreas.length})` },
            { id: 'support', label: `Support Needed (${report.supportLearners.length})` },
          ] as Array<{ id: PanelTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
              activeTab === tab.id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Overview & Graphs */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {/* Narrative Findings & Action Plan */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5">
              <h4 className="text-sm font-bold text-slate-900">Key Analytical Findings</h4>
              <ul className="space-y-2 text-sm text-slate-700 leading-relaxed">
                {report.insights.map((line, i) => (
                  <li key={i} className="pb-2 border-b border-slate-100 last:border-b-0 last:pb-0">
                    {line}
                  </li>
                ))}
              </ul>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-2.5">
              <h4 className="text-sm font-bold text-slate-900">Recommended Action Plan</h4>
              <ul className="space-y-2 text-sm text-slate-700 leading-relaxed">
                {report.recommendations.map((line, i) => (
                  <li key={i} className="pb-2 border-b border-slate-100 last:border-b-0 last:pb-0">
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Graphs Grid */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Graph 1: Enrollment & Attendance Comparison */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900">
                    April vs. August Key Metrics
                  </h4>
                  <p className="text-xs text-slate-500">
                    Enrolled, attended, rate %, topics covered, and mastery %
                  </p>
                </div>
                {renderChartButtons('overview_enrollment')}
              </div>
              <div className="h-60 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={overviewChartData} margin={{ top: 10, right: 8, left: -12, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#334155' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} width={36} />
                    <Tooltip contentStyle={{ borderRadius: '0.5rem', fontSize: '12px', borderColor: '#e2e8f0' }} />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar dataKey="april" name={report.april.label} fill={COLOR_APRIL} radius={[4, 4, 0, 0]} />
                    <Bar dataKey="august" name={report.august.label} fill={COLOR_AUGUST} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Graph 2: Learner Retention & Continuity */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900">
                    Learner Retention &amp; Continuity
                  </h4>
                  <p className="text-xs text-slate-500 tabular-nums-sdlr">
                    {report.overlap.totalUniqueLearnersCount} total unique learners across April and August
                  </p>
                </div>
                {renderChartButtons('learner_retention')}
              </div>
              <div className="h-60 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={retentionChartData} margin={{ top: 10, right: 8, left: -12, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#334155' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} width={36} />
                    <Tooltip contentStyle={{ borderRadius: '0.5rem', fontSize: '12px', borderColor: '#e2e8f0' }} />
                    <Bar dataKey="value" name="Learners" radius={[6, 6, 0, 0]}>
                      {retentionChartData.map((entry, idx) => (
                        <Cell key={`ret-${idx}`} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Graph 3: Understanding Distribution Shift */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900">
                    Understanding Distribution (April vs. August)
                  </h4>
                  <p className="text-xs text-slate-500 tabular-nums-sdlr">
                    {report.april.ratedCount} rated in April · {report.august.ratedCount} rated in August
                  </p>
                </div>
                {renderChartButtons('understanding_shift')}
              </div>
              {report.april.ratedCount + report.august.ratedCount === 0 ? (
                <div className="h-60 flex items-center justify-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  No understanding ratings recorded in April or August yet.
                </div>
              ) : (
                <div className="h-60 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={report.understandingComparison}
                      margin={{ top: 10, right: 8, left: -12, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#334155' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} width={36} />
                      <Tooltip contentStyle={{ borderRadius: '0.5rem', fontSize: '12px', borderColor: '#e2e8f0' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar dataKey="aprilCount" name="April" fill={COLOR_APRIL} radius={[4, 4, 0, 0]} />
                      <Bar dataKey="augustCount" name="August" fill={COLOR_AUGUST} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Graph 4: Education Level Comparison */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900">
                    Enrollment by Education Level
                  </h4>
                  <p className="text-xs text-slate-500">
                    April vs. August learner distribution by CBC grade band
                  </p>
                </div>
                {renderChartButtons('education_levels')}
              </div>
              {educationChartData.length === 0 ? (
                <div className="h-60 flex items-center justify-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  No grade-level enrollment records available yet.
                </div>
              ) : (
                <div className="h-60 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={educationChartData} margin={{ top: 10, right: 8, left: -12, bottom: 4 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                      <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#334155' }} interval={0} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} width={36} />
                      <Tooltip contentStyle={{ borderRadius: '0.5rem', fontSize: '12px', borderColor: '#e2e8f0' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar dataKey="april" name="April Enrolled" fill={COLOR_APRIL} radius={[4, 4, 0, 0]} />
                      <Bar dataKey="august" name="August Enrolled" fill={COLOR_AUGUST} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Graph 5: All Learning Areas Covered */}
            <div className="xl:col-span-2 bg-white rounded-xl border border-slate-200 p-5 space-y-3 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900">
                    All Learning Areas Covered (April vs. August Session Logs)
                  </h4>
                  <p className="text-xs text-slate-500 tabular-nums-sdlr">
                    {report.learningAreas.length} learning areas · {report.topics.length} distinct topics
                  </p>
                </div>
                {renderChartButtons('learning_areas_covered')}
              </div>
              {report.learningAreas.length === 0 ? (
                <div className="h-56 flex items-center justify-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  No learning area coverage entries recorded yet in April or August.
                </div>
              ) : (
                <div className="h-72 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      layout="vertical"
                      data={report.learningAreas.slice(0, 10)}
                      margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis
                        type="category"
                        dataKey="areaTitle"
                        width={165}
                        tick={{ fontSize: 11, fill: '#1e293b' }}
                        tickFormatter={(v) => (String(v).length > 22 ? `${String(v).slice(0, 21)}…` : String(v))}
                      />
                      <Tooltip contentStyle={{ borderRadius: '0.5rem', fontSize: '12px', borderColor: '#e2e8f0' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar dataKey="aprilEntries" name="April Logs" fill={COLOR_APRIL} radius={[0, 4, 4, 0]} />
                      <Bar dataKey="augustEntries" name="August Logs" fill={COLOR_AUGUST} radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Graph 6: Areas Where Students Needed More Support */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900">
                    Areas Where Students Needed More Support
                  </h4>
                  <p className="text-xs text-slate-500">
                    Stacked count of Needs Support and Fair ratings by learning area
                  </p>
                </div>
                {renderChartButtons('support_needed_areas')}
              </div>
              {report.supportAreas.length === 0 ? (
                <div className="h-60 flex items-center justify-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  No Fair or Needs-Support flags recorded yet in April or August.
                </div>
              ) : (
                <div className="h-64 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      layout="vertical"
                      data={report.supportAreas.slice(0, 8)}
                      margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis
                        type="category"
                        dataKey="areaTitle"
                        width={145}
                        tick={{ fontSize: 11, fill: '#1e293b' }}
                        tickFormatter={(v) => (String(v).length > 19 ? `${String(v).slice(0, 18)}…` : String(v))}
                      />
                      <Tooltip contentStyle={{ borderRadius: '0.5rem', fontSize: '12px', borderColor: '#e2e8f0' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar
                        dataKey="needsSupportCount"
                        name="Needs Support"
                        stackId="sup"
                        fill={COLOR_SUPPORT_HIGH}
                      />
                      <Bar
                        dataKey="fairCount"
                        name="Fair (Review)"
                        stackId="sup"
                        fill={COLOR_SUPPORT_FAIR}
                        radius={[0, 4, 4, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Graph 7: Top Participating Schools */}
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-slate-900">
                    Top Participating Schools (April vs. August)
                  </h4>
                  <p className="text-xs text-slate-500 tabular-nums-sdlr">
                    {report.schools.length} participating schools represented
                  </p>
                </div>
                {renderChartButtons('top_schools')}
              </div>
              {report.schools.length === 0 ? (
                <div className="h-60 flex items-center justify-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  No participating school records found yet.
                </div>
              ) : (
                <div className="h-64 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      layout="vertical"
                      data={report.schools.slice(0, 8)}
                      margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                      <YAxis
                        type="category"
                        dataKey="schoolName"
                        width={145}
                        tick={{ fontSize: 11, fill: '#1e293b' }}
                        tickFormatter={(v) => (String(v).length > 19 ? `${String(v).slice(0, 18)}…` : String(v))}
                      />
                      <Tooltip contentStyle={{ borderRadius: '0.5rem', fontSize: '12px', borderColor: '#e2e8f0' }} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar dataKey="aprilCount" name="April" fill={COLOR_APRIL} radius={[0, 4, 4, 0]} />
                      <Bar dataKey="augustCount" name="August" fill={COLOR_AUGUST} radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Learner-by-Learner Comparison */}
      {activeTab === 'learners' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: `All (${report.learnerRows.length})` },
                  { id: 'returning', label: `Returning (${report.overlap.returningCount})` },
                  { id: 'august_only', label: `New Aug (${report.overlap.augustNewCount})` },
                  { id: 'april_only', label: `Apr Only (${report.overlap.aprilOnlyCount})` },
                  { id: 'followup', label: `Follow-Up (${report.overlap.needsFollowUpCount})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setLearnerFilter(f.id)}
                  className={`min-h-[34px] px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer transition ${
                    learnerFilter === f.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={learnerSearch}
                onChange={(e) => setLearnerSearch(e.target.value)}
                placeholder="Search learner, ID, school..."
                className="w-full min-h-[38px] pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>

          {filteredLearners.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No learners match the selected filter.
            </div>
          ) : (
            <div className="sdlr-scroll-x">
              <table className="w-full min-w-[980px] text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">Learner</th>
                    <th className="py-2.5 px-3">Level · Grade</th>
                    <th className="py-2.5 px-3">Continuity</th>
                    <th className="py-2.5 px-3 text-right">April Att.</th>
                    <th className="py-2.5 px-3">April Und.</th>
                    <th className="py-2.5 px-3 text-right">August Att.</th>
                    <th className="py-2.5 px-3">August Und.</th>
                    <th className="py-2.5 px-3 text-right">Delta</th>
                    <th className="py-2.5 px-3">Verdict</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums-sdlr text-slate-700">
                  {filteredLearners.map((l) => (
                    <tr key={l.learnerKey} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-3">
                        <p className="font-semibold text-slate-900">{l.fullName}</p>
                        <p className="text-xs text-slate-500 font-mono">
                          {l.digitalId} · {l.schoolName}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                        {l.levelLabel} · {l.grade}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-semibold whitespace-nowrap">
                        {l.group === 'returning' ? (
                          <span className="text-teal-800">Returning</span>
                        ) : l.group === 'august_only' ? (
                          <span className="text-emerald-700">New in August</span>
                        ) : (
                          <span className="text-slate-500">April Only</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap text-xs">
                        {l.aprilAttendancePct !== null
                          ? `${l.aprilAttendancePct}% (${l.aprilPresentOrLate}/${l.aprilTotalEntries})`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-xs whitespace-nowrap">{l.aprilUnderstandingLabel}</td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap text-xs">
                        {l.augustAttendancePct !== null
                          ? `${l.augustAttendancePct}% (${l.augustPresentOrLate}/${l.augustTotalEntries})`
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-xs whitespace-nowrap">{l.augustUnderstandingLabel}</td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap text-xs font-semibold">
                        {l.attendanceDeltaPct !== null ? (
                          <span
                            className={
                              l.attendanceDeltaPct > 0
                                ? 'text-emerald-700'
                                : l.attendanceDeltaPct < 0
                                ? 'text-rose-700'
                                : 'text-slate-600'
                            }
                          >
                            {l.attendanceDeltaPct > 0 ? '+' : ''}
                            {l.attendanceDeltaPct}%
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-semibold whitespace-nowrap">
                        <span
                          className={
                            l.verdict === 'Improved' || l.verdict === 'Maintained High'
                              ? 'text-emerald-700'
                              : l.verdict === 'Needs Follow-Up'
                              ? 'text-rose-700'
                              : 'text-slate-600'
                          }
                        >
                          {l.verdict}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: All Learning Areas & Topics Covered */}
      {activeTab === 'areas' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
              <button
                type="button"
                onClick={() => setAreasViewMode('areas')}
                className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  areasViewMode === 'areas' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                By Learning Area ({report.learningAreas.length})
              </button>
              <button
                type="button"
                onClick={() => setAreasViewMode('topics')}
                className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  areasViewMode === 'topics' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                By Topic ({report.topics.length})
              </button>
            </div>

            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={areasSearch}
                onChange={(e) => setAreasSearch(e.target.value)}
                placeholder="Search learning area or topic..."
                className="w-full min-h-[38px] pl-9 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>

          {areasViewMode === 'areas' ? (
            filteredAreas.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No learning areas recorded under the current search.
              </div>
            ) : (
              <div className="sdlr-scroll-x">
                <table className="w-full min-w-[940px] text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3">Learning Area</th>
                      <th className="py-2.5 px-3">Cohorts</th>
                      <th className="py-2.5 px-3 text-right">Apr Logs</th>
                      <th className="py-2.5 px-3 text-right">Aug Logs</th>
                      <th className="py-2.5 px-3 text-right">Learners</th>
                      <th className="py-2.5 px-3 text-right">Mastery</th>
                      <th className="py-2.5 px-3 text-right">Support Flags</th>
                      <th className="py-2.5 px-3">Topics Covered</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums-sdlr text-slate-700 align-top">
                    {filteredAreas.map((a) => (
                      <tr key={a.areaKey} className="hover:bg-slate-50/80">
                        <td className="py-2.5 px-3 font-semibold text-slate-900">{a.areaTitle}</td>
                        <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                          {a.presence === 'both'
                            ? 'April & August'
                            : a.presence === 'april'
                            ? 'April Only'
                            : 'August Only'}
                        </td>
                        <td className="py-2.5 px-3 text-right">{a.aprilEntries}</td>
                        <td className="py-2.5 px-3 text-right">{a.augustEntries}</td>
                        <td className="py-2.5 px-3 text-right font-semibold">{a.totalUniqueLearners}</td>
                        <td className="py-2.5 px-3 text-right font-semibold text-emerald-700">
                          {a.ratedCount > 0 ? `${a.masteryPct}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold text-rose-700">
                          {a.supportNeedCount}
                          {a.ratedCount > 0 ? ` (${a.supportNeedPct}%)` : ''}
                        </td>
                        <td className="py-2.5 px-3 text-xs max-w-md text-slate-600">
                          {a.allTopics.length > 0 ? a.allTopics.join(' · ') : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : filteredTopics.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No topics match the current search.
            </div>
          ) : (
            <div className="sdlr-scroll-x">
              <table className="w-full min-w-[920px] text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">Topic Title</th>
                    <th className="py-2.5 px-3">Learning Area</th>
                    <th className="py-2.5 px-3">Cohorts</th>
                    <th className="py-2.5 px-3 text-right">Apr Logs</th>
                    <th className="py-2.5 px-3 text-right">Aug Logs</th>
                    <th className="py-2.5 px-3 text-right">Learners</th>
                    <th className="py-2.5 px-3 text-right">Mastery</th>
                    <th className="py-2.5 px-3 text-right">Support Flags</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums-sdlr text-slate-700">
                  {filteredTopics.map((t) => (
                    <tr key={t.topicKey} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-3 font-semibold text-slate-900">{t.topicTitle}</td>
                      <td className="py-2.5 px-3 text-xs text-slate-600">{t.learningAreaTitle}</td>
                      <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                        {t.presence === 'both' ? 'Apr & Aug' : t.presence === 'april' ? 'April' : 'August'}
                      </td>
                      <td className="py-2.5 px-3 text-right">{t.aprilEntries}</td>
                      <td className="py-2.5 px-3 text-right">{t.augustEntries}</td>
                      <td className="py-2.5 px-3 text-right">{t.uniqueLearners}</td>
                      <td className="py-2.5 px-3 text-right font-semibold text-emerald-700">
                        {t.ratedCount > 0 ? `${t.masteryPct}%` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-rose-700">
                        {t.supportNeedCount}
                        {t.ratedCount > 0 ? ` (${t.supportNeedPct}%)` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Areas & Learners Needing More Support */}
      {activeTab === 'support' && (
        <div className="space-y-4">
          {/* Ranked Support Learning Areas */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Learning Areas Ranked by Support Demand
                </h4>
                <p className="text-xs text-slate-500">
                  Prioritized by Needs Support (weighted 2x) and Fair ratings across April and August
                </p>
              </div>
              {renderChartButtons('support_needed_areas')}
            </div>

            {report.supportAreas.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No areas have Fair or Needs-Support flags recorded yet.
              </div>
            ) : (
              <div className="sdlr-scroll-x">
                <table className="w-full min-w-[820px] text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3">Learning Area</th>
                      <th className="py-2.5 px-3 text-right">Needs Support</th>
                      <th className="py-2.5 px-3 text-right">Fair</th>
                      <th className="py-2.5 px-3 text-right">Apr Flags</th>
                      <th className="py-2.5 px-3 text-right">Aug Flags</th>
                      <th className="py-2.5 px-3 text-right">Support Rate</th>
                      <th className="py-2.5 px-3">Reported Challenges</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums-sdlr text-slate-700 align-top">
                    {report.supportAreas.map((a) => (
                      <tr key={a.areaKey} className="hover:bg-slate-50/80">
                        <td className="py-2.5 px-3 font-semibold text-slate-900">{a.areaTitle}</td>
                        <td className="py-2.5 px-3 text-right font-bold text-rose-700">
                          {a.needsSupportCount}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold text-amber-700">
                          {a.fairCount}
                        </td>
                        <td className="py-2.5 px-3 text-right">{a.aprilSupportCount}</td>
                        <td className="py-2.5 px-3 text-right">{a.augustSupportCount}</td>
                        <td className="py-2.5 px-3 text-right font-semibold text-rose-700">
                          {a.supportNeedPct}%
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600 max-w-sm">
                          {a.sampleDifficulties.length > 0
                            ? a.sampleDifficulties.join(' · ')
                            : 'No written difficulty notes'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Individual Flagged Learners */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  Learners Flagged for Additional Support ({filteredSupportLearners.length})
                </h4>
                <p className="text-xs text-slate-500">
                  Tracks whether flagged learners improved between April and August
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    'all',
                    'Still Needs Support',
                    'Flagged in August',
                    'Improved in August',
                    'April Flag (Did Not Return)',
                  ] as const
                ).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setSupportStatusFilter(st)}
                    className={`min-h-[32px] px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      supportStatusFilter === st
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st === 'all' ? 'All' : st === 'April Flag (Did Not Return)' ? 'April Only' : st}
                  </button>
                ))}
              </div>
            </div>

            {filteredSupportLearners.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No flagged learners match this status filter.
              </div>
            ) : (
              <div className="sdlr-scroll-x">
                <table className="w-full min-w-[920px] text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3">Learner</th>
                      <th className="py-2.5 px-3">Grade · Level</th>
                      <th className="py-2.5 px-3">Follow-Up Status</th>
                      <th className="py-2.5 px-3 text-right">Apr Flags</th>
                      <th className="py-2.5 px-3 text-right">Aug Flags</th>
                      <th className="py-2.5 px-3">Latest Rating</th>
                      <th className="py-2.5 px-3">Affected Areas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums-sdlr text-slate-700 align-top">
                    {filteredSupportLearners.map((sl) => (
                      <tr key={sl.learnerKey} className="hover:bg-slate-50/80">
                        <td className="py-2.5 px-3">
                          <p className="font-semibold text-slate-900">{sl.fullName}</p>
                          <p className="text-xs text-slate-500 font-mono">
                            {sl.digitalId} · {sl.schoolName}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                          {sl.grade} · {sl.levelLabel}
                        </td>
                        <td className="py-2.5 px-3 text-xs font-semibold whitespace-nowrap">
                          <span
                            className={
                              sl.status === 'Improved in August'
                                ? 'text-emerald-700'
                                : sl.status === 'Still Needs Support'
                                ? 'text-rose-700'
                                : sl.status === 'Flagged in August'
                                ? 'text-amber-700'
                                : 'text-slate-600'
                            }
                          >
                            {sl.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">{sl.aprilSupportFlags}</td>
                        <td className="py-2.5 px-3 text-right">{sl.augustSupportFlags}</td>
                        <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                          {sl.latestUnderstandingLabel}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600 max-w-xs">
                          {sl.affectedAreas.length > 0 ? sl.affectedAreas.join(' · ') : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
