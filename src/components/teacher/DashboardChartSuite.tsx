import React, { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
  Legend,
} from 'recharts';
import {
  BarChart3,
  Download,
  FileImage,
  FileText,
  Loader2,
  ArrowUpRight,
} from 'lucide-react';
import {
  Cohort,
  Learner,
  DailyRegister,
  StudentReaction,
  EDUCATION_LEVEL_BANDS,
  BOOTCAMP_RATING_OPTIONS,
  classifyEducationLevel,
} from '../../types';
import { TeacherTab } from '../common/Sidebar';
import {
  sortCohortsChronologically,
  isLearnerInCohort,
  doesRegisterBelongToCohort,
  computeCohortAttendanceStats,
  getCohortTrainingWindow,
} from '../../utils/cohortUtils';
import { groupDuplicateSchools } from '../../utils/learnerMatchUtils';
import { computeGenderCounts } from '../../utils/weeklyReportSummaryUtils';
import {
  ChartSpec,
  VisualReportKpiSummary,
  downloadSingleChartPNG,
  downloadSingleChartPDF,
  downloadVisualizedDashboardReportPDF,
} from '../../services/chartReportExporter';

interface DashboardChartSuiteProps {
  id?: string;
  cohorts: Cohort[];
  learners: Learner[];
  registers: DailyRegister[];
  studentReactions: StudentReaction[];
  selectedCohortId: string; // 'all' or specific cohort ID
  onSelectCohortId: (cohortId: string) => void;
  onNavigate: (tab: TeacherTab) => void;
  nairobiToday: string;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatShortDateLabel(isoYmd: string): string {
  const parts = isoYmd.split('-');
  if (parts.length !== 3) return isoYmd;
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const month = SHORT_MONTHS[monthIdx] || parts[1];
  return `${month} ${String(day).padStart(2, '0')}`;
}

export const DashboardChartSuite: React.FC<DashboardChartSuiteProps> = ({
  id = 'dashboard-visual-analytics',
  cohorts,
  learners,
  registers,
  studentReactions,
  selectedCohortId,
  onSelectCohortId,
  onNavigate,
  nairobiToday,
}) => {
  const [exportingAll, setExportingAll] = useState(false);
  const [exportingChartId, setExportingChartId] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const orderedCohorts = useMemo(() => sortCohortsChronologically(cohorts), [cohorts]);

  const activeCohort = useMemo(
    () =>
      selectedCohortId && selectedCohortId !== 'all'
        ? orderedCohorts.find((c) => c.id === selectedCohortId) || null
        : null,
    [orderedCohorts, selectedCohortId]
  );

  const scopeLabel = activeCohort
    ? `${activeCohort.name} (${activeCohort.code})`
    : 'All School Cohorts';

  const scopedLearners = useMemo(
    () =>
      activeCohort ? learners.filter((l) => isLearnerInCohort(l, activeCohort)) : learners,
    [activeCohort, learners]
  );

  const scopedRegisters = useMemo(
    () =>
      activeCohort
        ? registers.filter((r) => doesRegisterBelongToCohort(r, activeCohort))
        : registers,
    [activeCohort, registers]
  );

  const scopedReactions = useMemo(
    () =>
      activeCohort
        ? studentReactions.filter(
            (sr) =>
              sr.cohortId === activeCohort.id ||
              (activeCohort.code &&
                sr.cohortCode &&
                sr.cohortCode.toUpperCase() === activeCohort.code.toUpperCase())
          )
        : studentReactions,
    [activeCohort, studentReactions]
  );

  const scopedGender = useMemo(() => computeGenderCounts(scopedLearners), [scopedLearners]);
  const scopedSchoolClusters = useMemo(
    () => groupDuplicateSchools(scopedLearners),
    [scopedLearners]
  );

  // 1. Daily Session Attendance Trend
  const dailyTrendSpec = useMemo<Extract<ChartSpec, { kind: 'daily_trend' }>>(() => {
    const byDate = new Map<
      string,
      { present: number; late: number; absentOrExcused: number; total: number }
    >();

    scopedRegisters.forEach((r) => {
      const date = String(r.date || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      const bucket = byDate.get(date) || {
        present: 0,
        late: 0,
        absentOrExcused: 0,
        total: 0,
      };
      if (r.status === 'present') bucket.present += 1;
      else if (r.status === 'late') bucket.late += 1;
      else bucket.absentOrExcused += 1;
      bucket.total += 1;
      byDate.set(date, bucket);
    });

    const points = Array.from(byDate.entries())
      .sort(([da], [db]) => da.localeCompare(db))
      .slice(-24)
      .map(([date, counts]) => ({
        date,
        label: formatShortDateLabel(date),
        ...counts,
      }));

    return {
      id: 'daily_trend',
      kind: 'daily_trend',
      title: 'Daily Session Attendance Trend',
      subtitle:
        points.length > 0
          ? `${points.length} recorded session day${points.length === 1 ? '' : 's'} (${points[0].label} – ${points[points.length - 1].label})`
          : 'Chronological daily attendance across recorded training dates',
      points,
    };
  }, [scopedRegisters]);

  // 2. Attendance Status Breakdown
  const attendanceStatusSpec = useMemo<Extract<ChartSpec, { kind: 'vertical_bar' }>>(() => {
    const present = scopedRegisters.filter((r) => r.status === 'present').length;
    const late = scopedRegisters.filter((r) => r.status === 'late').length;
    const absent = scopedRegisters.filter((r) => r.status === 'absent').length;
    const excused = scopedRegisters.filter((r) => r.status === 'excused').length;

    return {
      id: 'attendance_status',
      kind: 'vertical_bar',
      title: 'Attendance Status Breakdown',
      subtitle: `${scopedRegisters.length} total register entr${scopedRegisters.length === 1 ? 'y' : 'ies'}`,
      unitLabel: 'Register Entries',
      items: [
        { label: 'Present', value: present, color: '#059669' },
        { label: 'Late', value: late, color: '#d97706' },
        { label: 'Absent', value: absent, color: '#e11d48' },
        { label: 'Excused', value: excused, color: '#4f46e5' },
      ],
    };
  }, [scopedRegisters]);

  // 3. Learner Understanding Distribution
  const understandingSpec = useMemo<Extract<ChartSpec, { kind: 'vertical_bar' }>>(() => {
    const rated = scopedRegisters.filter(
      (r) => Boolean(r.understandingLevel) && r.didStudy !== false
    );
    const excellent = rated.filter((r) => r.understandingLevel === 'excellent').length;
    const good = rated.filter((r) => r.understandingLevel === 'good').length;
    const fair = rated.filter((r) => r.understandingLevel === 'fair').length;
    const needsSupport = rated.filter((r) => r.understandingLevel === 'needs_support').length;

    return {
      id: 'understanding_distribution',
      kind: 'vertical_bar',
      title: 'Learner Understanding Distribution',
      subtitle: `${rated.length} rated curriculum reflection${rated.length === 1 ? '' : 's'}`,
      unitLabel: 'Responses',
      items: [
        { label: 'Excellent', value: excellent, color: '#0f766e' },
        { label: 'Good', value: good, color: '#2563eb' },
        { label: 'Fair', value: fair, color: '#d97706' },
        { label: 'Needs Support', value: needsSupport, color: '#e11d48' },
      ],
    };
  }, [scopedRegisters]);

  // 4. Registered vs. Attended Learners by Cohort
  const cohortSummaries = useMemo(
    () => computeCohortAttendanceStats(orderedCohorts, learners, registers),
    [orderedCohorts, learners, registers]
  );

  const cohortComparisonSpec = useMemo<Extract<ChartSpec, { kind: 'grouped_bar' }>>(() => {
    const targetSummaries = activeCohort
      ? cohortSummaries.filter((s) => s.cohort.id === activeCohort.id)
      : cohortSummaries;

    return {
      id: 'cohort_comparison',
      kind: 'grouped_bar',
      title: 'Registered vs. Attended Learners by Cohort',
      subtitle: activeCohort
        ? `${activeCohort.name} enrollment vs. unique learners present/late`
        : `Across ${targetSummaries.length} chronological cohort${targetSummaries.length === 1 ? '' : 's'}`,
      points: targetSummaries.map((s) => ({
        label: s.cohort.name.length > 18 ? `${s.cohort.name.slice(0, 16)}…` : s.cohort.name,
        fullName: `${s.cohort.name} (${s.cohort.code})`,
        registered: s.enrolledCount,
        attended: s.attendedLearnersCount,
        ratePct: s.attendanceRate,
      })),
    };
  }, [cohortSummaries, activeCohort]);

  // 5. Enrollment by Education Level
  const educationLevelSpec = useMemo<Extract<ChartSpec, { kind: 'vertical_bar' }>>(() => {
    const counts: Record<string, number> = {
      playgroup: 0,
      lower_primary: 0,
      upper_primary: 0,
      junior_school: 0,
      senior_school: 0,
    };

    scopedLearners.forEach((lr) => {
      const primaryCohort =
        activeCohort || cohorts.find((c) => (lr.assignedCohortIds || []).includes(c.id));
      const tier = classifyEducationLevel(lr.grade, primaryCohort?.learningLevel);
      if (tier in counts) {
        counts[tier] += 1;
      }
    });

    const bandPalette: Record<string, string> = {
      playgroup: '#db2777',
      lower_primary: '#d97706',
      upper_primary: '#059669',
      junior_school: '#2563eb',
      senior_school: '#4f46e5',
    };

    return {
      id: 'education_levels',
      kind: 'vertical_bar',
      title: 'Enrollment by Education Level',
      subtitle: `${scopedLearners.length} learner${scopedLearners.length === 1 ? '' : 's'} · ${scopedGender.male} Male · ${scopedGender.female} Female`,
      unitLabel: 'Learners',
      items: EDUCATION_LEVEL_BANDS.map((band) => ({
        label: band.label,
        value: counts[band.key] || 0,
        color: bandPalette[band.key] || '#0f766e',
        secondaryNote: band.shortRange,
      })),
    };
  }, [scopedLearners, activeCohort, cohorts, scopedGender]);

  // 6. Top Participating Schools Enrollment Share
  const participatingSchoolsSpec = useMemo<Extract<ChartSpec, { kind: 'horizontal_bar' }>>(() => {
    const palette = [
      '#0f766e',
      '#0d9488',
      '#0284c7',
      '#2563eb',
      '#4f46e5',
      '#7c3aed',
      '#d97706',
      '#059669',
    ];
    const topClusters = scopedSchoolClusters.slice(0, 8);

    return {
      id: 'participating_schools',
      kind: 'horizontal_bar',
      title: 'Top Participating Schools Share',
      subtitle: `${scopedSchoolClusters.length} distinct school${scopedSchoolClusters.length === 1 ? '' : 's'} represented`,
      unitLabel: 'Learners',
      items: topClusters.map((cluster, idx) => ({
        label: cluster.canonicalName,
        value: cluster.totalCount,
        color: palette[idx % palette.length],
        secondaryNote: `${cluster.percentage}% of cohort`,
      })),
    };
  }, [scopedSchoolClusters]);

  // 7. Student Bootcamp Reactions Ratings
  const bootcampReactionsSpec = useMemo<Extract<ChartSpec, { kind: 'vertical_bar' }>>(() => {
    const ratingColors: Record<string, string> = {
      amazing: '#059669',
      very_good: '#0f766e',
      good: '#2563eb',
      fair: '#d97706',
      challenging: '#e11d48',
    };

    return {
      id: 'bootcamp_reactions',
      kind: 'vertical_bar',
      title: 'Student Bootcamp Experience Ratings',
      subtitle: `${scopedReactions.length} learner questionnaire submission${scopedReactions.length === 1 ? '' : 's'}`,
      unitLabel: 'Students',
      items: BOOTCAMP_RATING_OPTIONS.map((opt) => ({
        label: opt.label,
        value: scopedReactions.filter((r) => r.bootcampRating === opt.value).length,
        color: ratingColors[opt.value] || '#0f766e',
      })),
    };
  }, [scopedReactions]);

  // Overall scoped attendance rate (unique attended / enrolled)
  const scopedAttendanceRatePct = useMemo(() => {
    const uniqueAttended = new Set(
      scopedRegisters
        .filter((r) => r.status === 'present' || r.status === 'late')
        .map((r) => r.learnerDocId || r.learnerId)
    ).size;
    if (scopedLearners.length === 0) return 0;
    return Math.min(100, Math.round((uniqueAttended / scopedLearners.length) * 100));
  }, [scopedRegisters, scopedLearners]);

  const periodLabel = useMemo(() => {
    if (activeCohort) {
      const win = getCohortTrainingWindow(activeCohort, nairobiToday);
      if (win.startDate && win.endDate) return `${win.startDate} to ${win.endDate}`;
    }
    const dates = scopedRegisters
      .map((r) => r.date)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    if (dates.length > 0) return `${dates[0]} to ${dates[dates.length - 1]}`;
    return `Up to ${nairobiToday}`;
  }, [activeCohort, scopedRegisters, nairobiToday]);

  const allChartSpecs = useMemo<ChartSpec[]>(
    () => [
      dailyTrendSpec,
      attendanceStatusSpec,
      understandingSpec,
      cohortComparisonSpec,
      educationLevelSpec,
      participatingSchoolsSpec,
      bootcampReactionsSpec,
    ],
    [
      dailyTrendSpec,
      attendanceStatusSpec,
      understandingSpec,
      cohortComparisonSpec,
      educationLevelSpec,
      participatingSchoolsSpec,
      bootcampReactionsSpec,
    ]
  );

  const buildFileSlug = (suffix: string) => {
    const scopeSlug = activeCohort ? activeCohort.code : 'All_Cohorts';
    return `SDLR_${scopeSlug}_${suffix}_${nairobiToday}`;
  };

  const handleDownloadFullPdf = async () => {
    setExportingAll(true);
    setExportNotice(null);
    try {
      const kpiSummary: VisualReportKpiSummary = {
        scopeLabel,
        periodLabel,
        totalLearners: scopedLearners.length,
        maleCount: scopedGender.male,
        femaleCount: scopedGender.female,
        totalCohorts: activeCohort ? 1 : cohorts.length,
        activeCohorts: activeCohort
          ? activeCohort.status === 'active'
            ? 1
            : 0
          : cohorts.filter((c) => c.status === 'active').length,
        distinctSchools: scopedSchoolClusters.length,
        totalRegisterEntries: scopedRegisters.length,
        attendanceRatePct: scopedAttendanceRatePct,
        studentReactionsCount: scopedReactions.length,
      };
      await downloadVisualizedDashboardReportPDF(
        allChartSpecs,
        kpiSummary,
        buildFileSlug('Visual_Chart_Report')
      );
      setExportNotice(`Downloaded multi-page Visualized Chart Report PDF for ${scopeLabel}.`);
    } finally {
      setExportingAll(false);
    }
  };

  const handleDownloadSinglePng = (spec: ChartSpec) => {
    setExportNotice(null);
    downloadSingleChartPNG(spec, scopeLabel, buildFileSlug(`Chart_${spec.id}`));
    setExportNotice(`Downloaded "${spec.title}" as a high-resolution PNG image.`);
  };

  const handleDownloadSinglePdf = async (spec: ChartSpec) => {
    setExportingChartId(spec.id);
    setExportNotice(null);
    try {
      await downloadSingleChartPDF(spec, scopeLabel, buildFileSlug(`Chart_${spec.id}`));
      setExportNotice(`Downloaded "${spec.title}" visualized chart PDF report.`);
    } finally {
      setExportingChartId(null);
    }
  };

  const renderChartActions = (spec: ChartSpec) => {
    const isPdfBusy = exportingChartId === spec.id;
    return (
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => handleDownloadSinglePng(spec)}
          title={`Download ${spec.title} as PNG image`}
          className="min-h-[34px] px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-xs font-bold transition inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <FileImage className="w-3.5 h-3.5 text-teal-700 shrink-0" />
          <span>PNG</span>
        </button>
        <button
          type="button"
          disabled={isPdfBusy}
          onClick={() => handleDownloadSinglePdf(spec)}
          title={`Download ${spec.title} as PDF chart report`}
          className="min-h-[34px] px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-xs font-bold transition inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
        >
          {isPdfBusy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700 shrink-0" />
          ) : (
            <FileText className="w-3.5 h-3.5 text-blue-700 shrink-0" />
          )}
          <span>PDF</span>
        </button>
      </div>
    );
  };

  const attendanceTotal = attendanceStatusSpec.items.reduce((s, i) => s + i.value, 0);
  const understandingTotal = understandingSpec.items.reduce((s, i) => s + i.value, 0);
  const reactionsTotal = bootcampReactionsSpec.items.reduce((s, i) => s + i.value, 0);

  return (
    <section
      id={id}
      aria-label="Visual Analytics and Chart Reports"
      className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden scroll-mt-4"
    >
      {/* Top Toolbar */}
      <div className="p-4 sm:p-6 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 text-teal-800">
            <BarChart3 className="w-5 h-5 shrink-0" />
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
              Visual Analytics &amp; Downloadable Chart Reports
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 font-medium tabular-nums-sdlr">
            {scopeLabel} · {scopedLearners.length} learners · {scopedRegisters.length} register entries · {scopedAttendanceRatePct}% attendance rate · {scopedSchoolClusters.length} schools
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 shrink-0">
          <label className="sr-only" htmlFor="dashboard-visual-scope">
            Filter charts by cohort
          </label>
          <select
            id="dashboard-visual-scope"
            value={selectedCohortId || 'all'}
            onChange={(e) => onSelectCohortId(e.target.value)}
            className="min-h-[42px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600 cursor-pointer"
          >
            <option value="all">All School Cohorts ({cohorts.length})</option>
            {orderedCohorts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={exportingAll}
            onClick={handleDownloadFullPdf}
            className="min-h-[42px] px-4 py-2 bg-teal-700 hover:bg-teal-800 disabled:bg-teal-400 text-white rounded-xl text-sm font-bold transition inline-flex items-center justify-center gap-2 shadow-xs whitespace-nowrap shrink-0 cursor-pointer"
          >
            {exportingAll ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Download className="w-4 h-4 shrink-0" />
            )}
            <span>{exportingAll ? 'Rendering Report…' : 'Download Full Chart Report (PDF)'}</span>
          </button>
        </div>
      </div>

      {exportNotice && (
        <div className="px-4 sm:px-6 py-2.5 bg-teal-50 border-b border-teal-200 text-xs sm:text-sm font-semibold text-teal-900 flex items-center justify-between gap-3">
          <span>{exportNotice}</span>
          <button
            type="button"
            onClick={() => setExportNotice(null)}
            className="text-xs font-bold text-teal-800 hover:text-teal-950 underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Charts Grid */}
      <div className="p-4 sm:p-6 bg-slate-50/70 grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-5">
        {/* Chart 1: Full-width Daily Attendance Trend */}
        <div className="xl:col-span-2 bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-extrabold text-base text-slate-900">{dailyTrendSpec.title}</h3>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5 tabular-nums-sdlr">
                {dailyTrendSpec.subtitle}
              </p>
            </div>
            {renderChartActions(dailyTrendSpec)}
          </div>

          {dailyTrendSpec.points.length === 0 ? (
            <div className="h-56 rounded-xl bg-slate-50 border border-dashed border-slate-200 flex items-center justify-center px-4 text-center">
              <p className="text-sm text-slate-500 font-medium">
                No session attendance logs recorded yet for {scopeLabel}.
              </p>
            </div>
          ) : (
            <div className="h-60 sm:h-64 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={dailyTrendSpec.points}
                  margin={{ top: 10, right: 12, left: -10, bottom: 6 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#475569' }} minTickGap={16} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} width={38} />
                  <Tooltip
                    labelFormatter={(_, payload) => {
                      const row = payload?.[0]?.payload;
                      return row?.date ? `Session Date: ${row.date}` : 'Session';
                    }}
                    contentStyle={{ borderRadius: '0.75rem', fontSize: '13px', borderColor: '#e2e8f0' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }} />
                  <Bar dataKey="present" name="Present" stackId="daily" fill="#059669" />
                  <Bar dataKey="late" name="Late" stackId="daily" fill="#d97706" />
                  <Bar
                    dataKey="absentOrExcused"
                    name="Absent / Excused"
                    stackId="daily"
                    fill="#e11d48"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 2: Attendance Status Breakdown */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-extrabold text-base text-slate-900">
                {attendanceStatusSpec.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5 tabular-nums-sdlr">
                {attendanceStatusSpec.subtitle}
              </p>
            </div>
            {renderChartActions(attendanceStatusSpec)}
          </div>

          {attendanceTotal === 0 ? (
            <div className="h-52 rounded-xl bg-slate-50 border border-dashed border-slate-200 flex items-center justify-center px-4 text-center">
              <p className="text-sm text-slate-500 font-medium">
                No register entries recorded under this scope yet.
              </p>
            </div>
          ) : (
            <>
              <div className="h-48 sm:h-52 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={attendanceStatusSpec.items}
                    margin={{ top: 8, right: 8, left: -12, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#334155' }} interval={0} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} width={36} />
                    <Tooltip
                      formatter={(val: any) => [`${val} Entries`, 'Count']}
                      contentStyle={{ borderRadius: '0.75rem', fontSize: '13px', borderColor: '#e2e8f0' }}
                    />
                    <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                      {attendanceStatusSpec.items.map((entry, idx) => (
                        <Cell key={`att-cell-${idx}`} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="text-xs text-slate-600 font-medium tabular-nums-sdlr pt-1 border-t border-slate-100">
                {attendanceStatusSpec.items
                  .map(
                    (it) =>
                      `${it.label}: ${it.value} (${Math.round((it.value / attendanceTotal) * 100)}%)`
                  )
                  .join(' · ')}
              </p>
            </>
          )}
        </div>

        {/* Chart 3: Learner Understanding Distribution */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-extrabold text-base text-slate-900">
                {understandingSpec.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5 tabular-nums-sdlr">
                {understandingSpec.subtitle}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onNavigate('understanding')}
                className="min-h-[34px] text-xs font-bold text-teal-700 hover:text-teal-800 inline-flex items-center gap-0.5 whitespace-nowrap cursor-pointer"
              >
                <span>Full Analytics</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              {renderChartActions(understandingSpec)}
            </div>
          </div>

          {understandingTotal === 0 ? (
            <div className="h-52 rounded-xl bg-slate-50 border border-dashed border-slate-200 flex items-center justify-center px-4 text-center">
              <p className="text-sm text-slate-500 font-medium">
                No topic understanding ratings submitted yet.
              </p>
            </div>
          ) : (
            <>
              <div className="h-48 sm:h-52 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={understandingSpec.items}
                    margin={{ top: 8, right: 8, left: -12, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: '#334155' }}
                      interval={0}
                      tickFormatter={(v) => (String(v).length > 12 ? 'Needs Sup.' : String(v))}
                    />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} width={36} />
                    <Tooltip
                      formatter={(val: any) => [`${val} Responses`, 'Total']}
                      contentStyle={{ borderRadius: '0.75rem', fontSize: '13px', borderColor: '#e2e8f0' }}
                    />
                    <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                      {understandingSpec.items.map((entry, idx) => (
                        <Cell key={`und-cell-${idx}`} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="text-xs text-slate-600 font-medium tabular-nums-sdlr pt-1 border-t border-slate-100">
                {understandingSpec.items
                  .map(
                    (it) =>
                      `${it.label}: ${it.value} (${Math.round((it.value / understandingTotal) * 100)}%)`
                  )
                  .join(' · ')}
              </p>
            </>
          )}
        </div>

        {/* Chart 4: Registered vs. Attended Learners by Cohort */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-extrabold text-base text-slate-900">
                {cohortComparisonSpec.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                {cohortComparisonSpec.subtitle}
              </p>
            </div>
            {renderChartActions(cohortComparisonSpec)}
          </div>

          {cohortComparisonSpec.points.length === 0 ? (
            <div className="h-52 rounded-xl bg-slate-50 border border-dashed border-slate-200 flex items-center justify-center px-4 text-center">
              <p className="text-sm text-slate-500 font-medium">
                Create a cohort to compare registered vs. attended learners.
              </p>
            </div>
          ) : (
            <div className="h-56 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={cohortComparisonSpec.points}
                  margin={{ top: 8, right: 8, left: -12, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#334155' }} interval={0} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} width={36} />
                  <Tooltip
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullName || ''}
                    contentStyle={{ borderRadius: '0.75rem', fontSize: '13px', borderColor: '#e2e8f0' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="registered"
                    name="Registered"
                    fill="#94a3b8"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="attended"
                    name="Attended"
                    fill="#059669"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 5: Enrollment by Education Level */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-extrabold text-base text-slate-900">
                {educationLevelSpec.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5 tabular-nums-sdlr">
                {educationLevelSpec.subtitle}
              </p>
            </div>
            {renderChartActions(educationLevelSpec)}
          </div>

          {scopedLearners.length === 0 ? (
            <div className="h-52 rounded-xl bg-slate-50 border border-dashed border-slate-200 flex items-center justify-center px-4 text-center">
              <p className="text-sm text-slate-500 font-medium">
                No learners enrolled in this cohort filter yet.
              </p>
            </div>
          ) : (
            <div className="h-56 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={educationLevelSpec.items}
                  margin={{ top: 8, right: 8, left: -12, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: '#334155' }}
                    interval={0}
                    tickFormatter={(v) => String(v).replace(' Primary', ' Pri.').replace(' School', ' Sch.')}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} width={36} />
                  <Tooltip
                    formatter={(val: any) => [`${val} Learners`, 'Enrolled']}
                    contentStyle={{ borderRadius: '0.75rem', fontSize: '13px', borderColor: '#e2e8f0' }}
                  />
                  <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                    {educationLevelSpec.items.map((entry, idx) => (
                      <Cell key={`lvl-cell-${idx}`} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 6: Top Participating Schools Enrollment Share */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-extrabold text-base text-slate-900">
                {participatingSchoolsSpec.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5 tabular-nums-sdlr">
                {participatingSchoolsSpec.subtitle}
              </p>
            </div>
            {renderChartActions(participatingSchoolsSpec)}
          </div>

          {participatingSchoolsSpec.items.length === 0 ? (
            <div className="h-52 rounded-xl bg-slate-50 border border-dashed border-slate-200 flex items-center justify-center px-4 text-center">
              <p className="text-sm text-slate-500 font-medium">
                No school affiliations recorded for learners yet.
              </p>
            </div>
          ) : (
            <div className="h-60 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  layout="vertical"
                  data={participatingSchoolsSpec.items}
                  margin={{ top: 4, right: 18, left: 10, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                  />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={138}
                    tick={{ fontSize: 11, fill: '#1e293b' }}
                    tickFormatter={(v) =>
                      String(v).length > 18 ? `${String(v).slice(0, 17)}…` : String(v)
                    }
                  />
                  <Tooltip
                    formatter={(val: any) => [`${val} Learners`, 'Enrolled']}
                    contentStyle={{ borderRadius: '0.75rem', fontSize: '13px', borderColor: '#e2e8f0' }}
                  />
                  <Bar dataKey="value" radius={[0, 6, 6, 0]}>
                    {participatingSchoolsSpec.items.map((entry, idx) => (
                      <Cell key={`sch-cell-${idx}`} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Chart 7: Student Bootcamp Experience Ratings */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 space-y-3 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-extrabold text-base text-slate-900">
                {bootcampReactionsSpec.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5 tabular-nums-sdlr">
                {bootcampReactionsSpec.subtitle}
              </p>
            </div>
            {renderChartActions(bootcampReactionsSpec)}
          </div>

          {reactionsTotal === 0 ? (
            <div className="h-60 rounded-xl bg-slate-50 border border-dashed border-slate-200 flex items-center justify-center px-4 text-center">
              <p className="text-sm text-slate-500 font-medium">
                No student questionnaire reactions submitted for {scopeLabel} yet.
              </p>
            </div>
          ) : (
            <>
              <div className="h-52 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={bootcampReactionsSpec.items}
                    margin={{ top: 8, right: 8, left: -12, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#334155' }} interval={0} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} width={36} />
                    <Tooltip
                      formatter={(val: any) => [`${val} Students`, 'Responses']}
                      contentStyle={{ borderRadius: '0.75rem', fontSize: '13px', borderColor: '#e2e8f0' }}
                    />
                    <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                      {bootcampReactionsSpec.items.map((entry, idx) => (
                        <Cell key={`react-cell-${idx}`} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="text-xs text-slate-600 font-medium tabular-nums-sdlr pt-1 border-t border-slate-100">
                {bootcampReactionsSpec.items
                  .map(
                    (it) =>
                      `${it.label}: ${it.value} (${Math.round((it.value / reactionsTotal) * 100)}%)`
                  )
                  .join(' · ')}
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  );
};
