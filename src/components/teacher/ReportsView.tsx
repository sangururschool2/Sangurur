import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cohort,
  CohortClass,
  CohortLevel,
  Learner,
  DailyRegister,
  WeeklyTimetableEntry,
  StudentReaction,
  BOOTCAMP_RATING_OPTIONS,
} from '../../types';
import {
  generateDailyAttendancePDF,
  generateWeeklyAttendancePDF,
  generateMonthlyAttendancePDF,
  generateIndividualAttendancePDF,
  generateCohortAttendancePDF,
  generateCurriculumCoveragePDF,
  generateLearnerUnderstandingPDF,
  generateIndividualProgressPDF,
  generateSupportNeededPDF,
  generateStudentReactionsPDF,
} from '../../services/pdfReportGenerator';
import {
  exportRegistersToExcel,
  exportRegistersToCSV,
  exportWeeklySummaryToExcel,
  exportWeeklySummaryToCSV,
  exportStudentReactionsToExcel,
  exportStudentReactionsToCSV,
} from '../../services/excelService';
import {
  buildCohortLookup,
  buildLearnerLookup,
  findCohortForRegister,
  findLearnerForRegister,
  resolveReportAreaOfStudy,
  resolveReportLearnerLevel,
  resolveReportLearnerName,
} from '../../utils/reportFieldUtils';
import { computeWeeklyReportSummary } from '../../utils/weeklyReportSummaryUtils';
import { doesRegisterBelongToCohort, isLearnerInCohort } from '../../utils/cohortUtils';
import {
  countUniqueCoveredTopicsFromRegisters,
  formatRegisterTopicsDisplay,
} from '../../utils/syllabusCoverageUtils';
import {
  computeAprilAugustComparativeReport,
  getEligibleAprilAugustCohorts,
  pickDefaultAprilAugustPair,
} from '../../utils/aprilAugustComparativeUtils';
import {
  generateAprilAugustComparativePDF,
  exportAprilAugustComparativeToExcel,
  exportAprilAugustComparativeToCSV,
} from '../../services/comparativeReportExporter';
import { AprilAugustComparativePanel } from './AprilAugustComparativePanel';
import { ComprehensiveReportModal } from './ComprehensiveReportModal';
import {
  AttendanceListGroupBy,
  buildAttendanceListDataset,
  exportAttendanceListByGradeToCSV,
  exportAttendanceListByGradeToExcel,
  generateAttendanceListByGradePDF,
} from '../../services/attendanceListExporter';
import { SchoolLogo } from '../common/SchoolLogo';
import {
  FileSpreadsheet,
  Printer,
  Download,
  Calendar,
  BookOpen,
  Award,
  Users,
} from 'lucide-react';

export type ReportType =
  | 'daily_attendance'
  | 'weekly_attendance'
  | 'monthly_attendance'
  | 'individual_attendance'
  | 'cohort_attendance'
  | 'curriculum_coverage'
  | 'learner_understanding'
  | 'individual_progress'
  | 'support_needed'
  | 'student_reactions'
  | 'april_august_comparative'
  | 'attendance_list_by_grade';

interface ReportsViewProps {
  cohorts: Cohort[];
  cohortLevels?: CohortLevel[];
  cohortClasses?: CohortClass[];
  weeklyTimetables?: WeeklyTimetableEntry[];
  learners: Learner[];
  registers: DailyRegister[];
  studentReactions?: StudentReaction[];
  initialReportType?: ReportType;
}

function shiftIsoDate(ymd: string, deltaDays: number): string {
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (Number.isNaN(ms)) return ymd;
  return new Date(ms + deltaDays * 86400000).toISOString().slice(0, 10);
}

function getMondayToSundayBounds(refYmd: string): { startStr: string; endStr: string } {
  const ms = Date.parse(`${refYmd}T00:00:00Z`);
  if (Number.isNaN(ms)) return { startStr: refYmd, endStr: refYmd };
  const day = new Date(ms).getUTCDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const startStr = new Date(ms + diffToMonday * 86400000).toISOString().slice(0, 10);
  const endStr = new Date(Date.parse(`${startStr}T00:00:00Z`) + 6 * 86400000)
    .toISOString()
    .slice(0, 10);
  return { startStr, endStr };
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  cohorts,
  cohortLevels = [],
  cohortClasses = [],
  weeklyTimetables = [],
  learners,
  registers,
  studentReactions = [],
  initialReportType,
}) => {
  const nairobiToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const nairobiYesterday = useMemo(() => shiftIsoDate(nairobiToday, -1), [nairobiToday]);

  const [selectedReport, setSelectedReport] = useState<ReportType>(
    initialReportType || 'weekly_attendance'
  );
  const [selectedCohortId, setSelectedCohortId] = useState<string>(cohorts[0]?.id || 'all');
  const [selectedLearnerId, setSelectedLearnerId] = useState<string>(learners[0]?.id || '');
  const [selectedDate, setSelectedDate] = useState<string>(() => shiftIsoDate(nairobiToday, -1));
  const [weekStartDate, setWeekStartDate] = useState<string>(() => shiftIsoDate(nairobiToday, -7));
  const [weekEndDate, setWeekEndDate] = useState<string>(() => shiftIsoDate(nairobiToday, -1));
  const [weeklyPreviewTab, setWeeklyPreviewTab] = useState<'summary' | 'learners' | 'raw'>('summary');
  const [aprAugBaselineId, setAprAugBaselineId] = useState<string>('');
  const [aprAugComparisonId, setAprAugComparisonId] = useState<string>('');
  const [isExportingComparativePdf, setIsExportingComparativePdf] = useState(false);
  const [isExportingComparativeExcel, setIsExportingComparativeExcel] = useState(false);
  const [showComprehensiveModal, setShowComprehensiveModal] = useState(false);
  const [attListGradeKey, setAttListGradeKey] = useState<string>('all');
  const [attListSchoolKey, setAttListSchoolKey] = useState<string>('all');
  const [attListSpecificDate, setAttListSpecificDate] = useState<string>('');
  const [attListGroupBy, setAttListGroupBy] = useState<AttendanceListGroupBy>('grade');
  const [attListIncludeSig, setAttListIncludeSig] = useState<boolean>(false);

  useEffect(() => {
    if (initialReportType) {
      setSelectedReport(initialReportType);
    }
  }, [initialReportType]);

  const eligibleAprAug = useMemo(() => getEligibleAprilAugustCohorts(cohorts), [cohorts]);

  useEffect(() => {
    const defaults = pickDefaultAprilAugustPair(eligibleAprAug.eligibleCohorts);
    if (
      !aprAugBaselineId ||
      !eligibleAprAug.eligibleCohorts.some((c) => c.id === aprAugBaselineId)
    ) {
      setAprAugBaselineId(defaults.baselineId);
    }
    if (
      !aprAugComparisonId ||
      !eligibleAprAug.eligibleCohorts.some((c) => c.id === aprAugComparisonId) ||
      aprAugComparisonId === aprAugBaselineId
    ) {
      setAprAugComparisonId(defaults.comparisonId);
    }
  }, [eligibleAprAug.eligibleCohorts, aprAugBaselineId, aprAugComparisonId]);

  const comparativeReport = useMemo(
    () =>
      computeAprilAugustComparativeReport({
        cohorts,
        cohortLevels,
        cohortClasses,
        weeklyTimetables,
        learners,
        registers,
        studentReactions,
        baselineCohortId: aprAugBaselineId || undefined,
        comparisonCohortId: aprAugComparisonId || undefined,
      }),
    [
      cohorts,
      cohortLevels,
      cohortClasses,
      weeklyTimetables,
      learners,
      registers,
      studentReactions,
      aprAugBaselineId,
      aprAugComparisonId,
    ]
  );

  const allCohortsPlaceholder: Cohort = {
    id: 'all',
    name: 'All School Cohorts',
    code: 'SCS-ALL',
    programme: 'All Institutional Programmes',
    description: 'School-wide cohort summary',
    learningLevel: 'All Grades',
    startDate: '',
    endDate: '',
    teacherId: '',
    teacherName: 'Sangurur Faculty',
    status: 'active',
    createdAt: '',
  };

  const activeCohort: Cohort =
    selectedCohortId === 'all'
      ? allCohortsPlaceholder
      : cohorts.find((c) => c.id === selectedCohortId) || allCohortsPlaceholder;

  const cohortFilteredLearners = learners.filter(
    (l) => selectedCohortId === 'all' || isLearnerInCohort(l, activeCohort)
  );
  const activeLearner =
    cohortFilteredLearners.find((l) => l.id === selectedLearnerId) || cohortFilteredLearners[0];

  const cohortRegisters = useMemo(
    () =>
      registers.filter(
        (r) => selectedCohortId === 'all' || doesRegisterBelongToCohort(r, activeCohort)
      ),
    [registers, selectedCohortId, activeCohort]
  );

  const cohortLoggedDatesDesc = useMemo(() => {
    const set = new Set<string>();
    cohortRegisters.forEach((r) => {
      const d = String(r.date || '').trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d < nairobiToday) {
        set.add(d);
      }
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [cohortRegisters, nairobiToday]);

  const latestActiveWeekBounds = useMemo(() => {
    if (cohortLoggedDatesDesc.length === 0) return null;
    const latestDate = cohortLoggedDatesDesc[0];
    const bounds = getMondayToSundayBounds(latestDate);
    return {
      startStr: bounds.startStr,
      endStr: bounds.endStr > nairobiYesterday ? nairobiYesterday : bounds.endStr,
    };
  }, [cohortLoggedDatesDesc, nairobiYesterday]);

  const lastSyncedCohortRef = useRef<string | null>(null);
  useEffect(() => {
    if (cohortLoggedDatesDesc.length === 0) return;
    if (lastSyncedCohortRef.current === selectedCohortId) return;
    lastSyncedCohortRef.current = selectedCohortId;
    setSelectedDate(cohortLoggedDatesDesc[0]);
    if (latestActiveWeekBounds) {
      setWeekStartDate(latestActiveWeekBounds.startStr);
      setWeekEndDate(latestActiveWeekBounds.endStr);
    }
  }, [selectedCohortId, cohortLoggedDatesDesc, latestActiveWeekBounds]);

  const normalizedWeekBounds = useMemo(() => {
    const start = weekStartDate <= weekEndDate ? weekStartDate : weekEndDate;
    const end = weekStartDate <= weekEndDate ? weekEndDate : weekStartDate;
    return { startStr: start, endStr: end };
  }, [weekStartDate, weekEndDate]);

  // Filter registers based on report type
  const reportData = useMemo((): DailyRegister[] => {
    switch (selectedReport) {
      case 'daily_attendance':
        return cohortRegisters.filter((r) => r.date === selectedDate);
      case 'weekly_attendance': {
        const { startStr, endStr } = normalizedWeekBounds;
        return cohortRegisters.filter((r) => r.date >= startStr && r.date <= endStr);
      }
      case 'monthly_attendance': {
        const monthPrefix = selectedDate.slice(0, 7);
        return cohortRegisters.filter((r) => r.date.startsWith(monthPrefix));
      }
      case 'individual_attendance':
      case 'individual_progress':
        return cohortRegisters.filter(
          (r) =>
            r.learnerDocId === activeLearner?.id ||
            (activeLearner?.digitalId && r.learnerId === activeLearner.digitalId)
        );
      case 'support_needed':
        return cohortRegisters.filter(
          (r) => r.understandingLevel === 'needs_support' || r.understandingLevel === 'fair'
        );
      case 'cohort_attendance':
      case 'curriculum_coverage':
      case 'learner_understanding':
      default:
        return cohortRegisters;
    }
  }, [selectedReport, cohortRegisters, selectedDate, normalizedWeekBounds, activeLearner]);

  const reportContext = useMemo(
    () => ({
      learners,
      cohorts,
      levels: cohortLevels,
      classes: cohortClasses,
      timetableEntries: weeklyTimetables,
    }),
    [learners, cohorts, cohortLevels, cohortClasses, weeklyTimetables]
  );
  const learnerMap = useMemo(() => buildLearnerLookup(learners), [learners]);
  const cohortMap = useMemo(() => buildCohortLookup(cohorts), [cohorts]);

  const filteredReactions = useMemo(
    () =>
      studentReactions.filter(
        (r) =>
          selectedCohortId === 'all' ||
          r.cohortId === selectedCohortId ||
          (activeCohort.code && r.cohortCode === activeCohort.code)
      ),
    [studentReactions, selectedCohortId, activeCohort.code]
  );

  const weeklySummary = useMemo(
    () =>
      selectedReport === 'weekly_attendance'
        ? computeWeeklyReportSummary(reportData, {
            ...reportContext,
            fallbackCohort: activeCohort,
          })
        : null,
    [selectedReport, reportData, reportContext, activeCohort]
  );

  const attendanceListParams = useMemo(
    () => ({
      cohorts,
      cohortLevels,
      cohortClasses,
      learners,
      registers,
      cohortId: selectedCohortId,
      gradeKey: attListGradeKey,
      schoolKey: attListSchoolKey,
      specificDate: attListSpecificDate,
      groupBy: attListGroupBy,
      sortBy: attListGroupBy === 'school' ? ('school_grade_name' as const) : ('grade_school_name' as const),
      includeSignatureColumn: attListIncludeSig,
    }),
    [
      cohorts,
      cohortLevels,
      cohortClasses,
      learners,
      registers,
      selectedCohortId,
      attListGradeKey,
      attListSchoolKey,
      attListSpecificDate,
      attListGroupBy,
      attListIncludeSig,
    ]
  );

  const attendanceListDataset = useMemo(
    () =>
      selectedReport === 'attendance_list_by_grade'
        ? buildAttendanceListDataset(attendanceListParams)
        : null,
    [selectedReport, attendanceListParams]
  );

  const handleExportComparativePDF = async () => {
    setIsExportingComparativePdf(true);
    try {
      await generateAprilAugustComparativePDF(
        comparativeReport,
        `SDLR_April_to_August_Comparative_Report_${nairobiToday}`
      );
    } finally {
      setIsExportingComparativePdf(false);
    }
  };

  const handleExportComparativeExcel = async () => {
    setIsExportingComparativeExcel(true);
    try {
      await exportAprilAugustComparativeToExcel(
        comparativeReport,
        `SDLR_April_to_August_Comparative_Report_${nairobiToday}`
      );
    } finally {
      setIsExportingComparativeExcel(false);
    }
  };

  const handleExportComparativeCSV = () => {
    exportAprilAugustComparativeToCSV(
      comparativeReport,
      `SDLR_April_to_August_Comparative_Report_${nairobiToday}`
    );
  };

  // Export PDF Dispatcher
  const handleExportPDF = () => {
    if (selectedReport === 'april_august_comparative') {
      void handleExportComparativePDF();
      return;
    }
    if (selectedReport === 'attendance_list_by_grade') {
      void generateAttendanceListByGradePDF(attendanceListParams);
      return;
    }
    switch (selectedReport) {
      case 'daily_attendance':
        generateDailyAttendancePDF(reportData, activeCohort, selectedDate, reportContext);
        break;
      case 'weekly_attendance': {
        const { startStr, endStr } = normalizedWeekBounds;
        generateWeeklyAttendancePDF(reportData, activeCohort, `${startStr} to ${endStr}`, reportContext);
        break;
      }
      case 'monthly_attendance':
        generateMonthlyAttendancePDF(reportData, activeCohort, `Month of ${selectedDate.slice(0, 7)}`, reportContext);
        break;
      case 'individual_attendance':
        if (activeLearner) {
          generateIndividualAttendancePDF(reportData, activeLearner, activeCohort.name, reportContext);
        }
        break;
      case 'cohort_attendance':
        generateCohortAttendancePDF(reportData, activeCohort, reportContext);
        break;
      case 'curriculum_coverage': {
        const totalTopics =
          selectedCohortId === 'all'
            ? cohorts.reduce(
                (cAcc, c) =>
                  cAcc +
                  (c.curriculumSnapshot?.learningAreas.reduce(
                    (acc, la) => acc + la.modules.reduce((mAcc, mod) => mAcc + mod.topics.length, 0),
                    0
                  ) || 0),
                0
              )
            : activeCohort?.curriculumSnapshot?.learningAreas.reduce(
                (acc, la) => acc + la.modules.reduce((mAcc, mod) => mAcc + mod.topics.length, 0),
                0
              ) || 0;
        const scopedTimetable =
          selectedCohortId === 'all'
            ? weeklyTimetables
            : weeklyTimetables.filter((w) => w.cohortId === activeCohort.id);
        const coveredCount = countUniqueCoveredTopicsFromRegisters(
          reportData,
          selectedCohortId === 'all' ? null : activeCohort?.curriculumSnapshot,
          scopedTimetable
        );
        generateCurriculumCoveragePDF(activeCohort, coveredCount, totalTopics, reportData, reportContext);
        break;
      }
      case 'learner_understanding':
        generateLearnerUnderstandingPDF(reportData, activeCohort, reportContext);
        break;
      case 'individual_progress':
        if (activeLearner) {
          generateIndividualProgressPDF(activeLearner, reportData, activeCohort.name, reportContext);
        }
        break;
      case 'support_needed':
        generateSupportNeededPDF(reportData, activeCohort, reportContext);
        break;
      case 'student_reactions':
        generateStudentReactionsPDF(filteredReactions, activeCohort);
        break;
    }
  };

  // Export Excel
  const handleExportExcel = () => {
    if (selectedReport === 'april_august_comparative') {
      void handleExportComparativeExcel();
      return;
    }
    if (selectedReport === 'attendance_list_by_grade') {
      void exportAttendanceListByGradeToExcel(attendanceListParams);
      return;
    }
    if (selectedReport === 'student_reactions') {
      exportStudentReactionsToExcel(
        filteredReactions,
        activeCohort,
        `SDLR_Student_Reactions_${activeCohort.code || selectedCohortId}`
      );
      return;
    }
    if (selectedReport === 'weekly_attendance') {
      const { startStr, endStr } = normalizedWeekBounds;
      exportWeeklySummaryToExcel(
        reportData,
        activeCohort,
        `${startStr} to ${endStr}`,
        `SDLR_Weekly_Summary_${activeCohort.code}_${startStr}_to_${endStr}`,
        { ...reportContext, fallbackCohort: activeCohort }
      );
      return;
    }
    exportRegistersToExcel(reportData, `SDLR_${selectedReport}_${selectedCohortId}`, {
      ...reportContext,
      fallbackCohort: activeCohort,
    });
  };

  // Export CSV
  const handleExportCSV = () => {
    if (selectedReport === 'april_august_comparative') {
      handleExportComparativeCSV();
      return;
    }
    if (selectedReport === 'attendance_list_by_grade') {
      exportAttendanceListByGradeToCSV(attendanceListParams);
      return;
    }
    if (selectedReport === 'student_reactions') {
      exportStudentReactionsToCSV(
        filteredReactions,
        `SDLR_Student_Reactions_${activeCohort.code || selectedCohortId}`
      );
      return;
    }
    if (selectedReport === 'weekly_attendance') {
      const { startStr, endStr } = normalizedWeekBounds;
      exportWeeklySummaryToCSV(
        reportData,
        `SDLR_Weekly_Summary_${activeCohort.code}_${startStr}_to_${endStr}`,
        { ...reportContext, fallbackCohort: activeCohort }
      );
      return;
    }
    exportRegistersToCSV(reportData, `SDLR_${selectedReport}_${selectedCohortId}`, {
      ...reportContext,
      fallbackCohort: activeCohort,
    });
  };

  const reportList = [
    {
      id: 'daily_attendance' as ReportType,
      title: '1. Daily Attendance Report',
      desc: 'Attendance statuses, topics, and timestamps for specific date.',
    },
    {
      id: 'weekly_attendance' as ReportType,
      title: '2. Weekly Summary Report',
      desc: 'Summarized 7-day dossier: what was taught, attendance & level of understanding.',
    },
    {
      id: 'monthly_attendance' as ReportType,
      title: '3. Monthly Attendance Report',
      desc: 'Comprehensive monthly attendance dossier.',
    },
    {
      id: 'individual_attendance' as ReportType,
      title: '4. Individual Learner Attendance Report',
      desc: 'Student-specific attendance rate and history.',
    },
    {
      id: 'cohort_attendance' as ReportType,
      title: '5. Cohort Attendance Report',
      desc: 'Master class attendance dossier across term.',
    },
    {
      id: 'curriculum_coverage' as ReportType,
      title: '6. Curriculum Coverage Report',
      desc: 'Learning areas, topics covered, and exposure %.',
    },
    {
      id: 'learner_understanding' as ReportType,
      title: '7. Learner Understanding Report',
      desc: 'Self-ratings: Excellent, Good, Fair, Support.',
    },
    {
      id: 'individual_progress' as ReportType,
      title: '8. Individual Learner Progress Report',
      desc: 'Student reflections, mastery, and teacher notes.',
    },
    {
      id: 'support_needed' as ReportType,
      title: '9. Learners Requiring Support Report',
      desc: 'Flagged students needing intervention.',
    },
    {
      id: 'student_reactions' as ReportType,
      title: '10. Student Bootcamp Reactions',
      desc: 'Questionnaire responses: how the bootcamp was, how learners felt, names, grade, age & school.',
    },
    {
      id: 'april_august_comparative' as ReportType,
      title: '11. April to August Comparative Analysis',
      desc: 'Comprehensive graphs, learner retention, all learning areas covered & support needs (Nov/Dec Bootcamp excluded).',
    },
    {
      id: 'attendance_list_by_grade' as ReportType,
      title: '12. Attendance List by Grade & School',
      desc: 'Complete cohort attendance list (e.g. Nov/Dec) with student school, grouped and tabulated by grade.',
    },
  ];

  const getUnderstandingPillClass = (label: string) => {
    const l = label.toLowerCase();
    if (l.includes('excellent')) return 'bg-emerald-100 text-emerald-900 border-emerald-200';
    if (l.includes('good')) return 'bg-blue-100 text-blue-900 border-blue-200';
    if (l.includes('fair')) return 'bg-amber-100 text-amber-900 border-amber-200';
    if (l.includes('support')) return 'bg-rose-100 text-rose-900 border-rose-200';
    return 'bg-slate-100 text-slate-700 border-slate-200';
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Top Header Card */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start space-x-3.5 min-w-0">
          <div className="bg-white p-0.5 rounded-xl border border-slate-200 shrink-0 hidden sm:block">
            <SchoolLogo className="w-12 h-12" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 text-xs font-bold rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                Official Reporting Dossier
              </span>
              <span className="text-sm text-slate-500 font-medium">Sangurur Comprehensive School</span>
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight mt-1">
              Reports &amp; Multi-Format Exports
            </h2>
            <p className="text-sm text-slate-500">
              Generate summarized weekly teaching &amp; understanding reports, print-ready PDFs with official branding, or summarized Excel/CSV workbooks.
            </p>
          </div>
        </div>

        {/* Export Buttons */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowComprehensiveModal(true)}
            className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-teal-700 hover:bg-teal-800 text-white font-bold rounded-xl text-sm inline-flex items-center justify-center space-x-1.5 transition shadow-xs whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-amber-300 shrink-0" />
            <span>Generate Comprehensive Report</span>
          </button>

          <button
            onClick={handleExportPDF}
            className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-sm inline-flex items-center justify-center space-x-1.5 transition shadow-xs cursor-pointer"
          >
            <Printer className="w-4 h-4 text-amber-300 shrink-0" />
            <span>
              {selectedReport === 'april_august_comparative'
                ? 'Download Visual PDF'
                : selectedReport === 'attendance_list_by_grade'
                ? 'Download Attendance PDF'
                : selectedReport === 'weekly_attendance'
                ? 'Generate Weekly Summary PDF'
                : selectedReport === 'student_reactions'
                ? 'Download Student Reactions'
                : 'Generate PDF Report'}
            </span>
          </button>

          <button
            onClick={handleExportExcel}
            className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-sm inline-flex items-center justify-center space-x-1.5 transition shadow-xs cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>
              {selectedReport === 'weekly_attendance'
                ? 'Export Weekly Excel (.xlsx)'
                : selectedReport === 'attendance_list_by_grade'
                ? 'Export List Excel (.xlsx)'
                : selectedReport === 'student_reactions'
                ? 'Export Reactions Excel (.xlsx)'
                : 'Export Excel (.xlsx)'}
            </span>
          </button>

          <button
            onClick={handleExportCSV}
            className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 font-bold rounded-xl text-sm inline-flex items-center justify-center space-x-1.5 transition shadow-xs cursor-pointer"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Report Selection Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {reportList.map((rep) => {
          const isSelected = selectedReport === rep.id;
          return (
            <button
              type="button"
              key={rep.id}
              onClick={() => setSelectedReport(rep.id)}
              className={`text-left min-h-[44px] p-3.5 rounded-xl border-2 cursor-pointer transition-all ${
                isSelected
                  ? 'border-emerald-700 bg-emerald-50/70 shadow-xs ring-1 ring-emerald-600'
                  : 'border-slate-200 hover:border-slate-300 bg-white'
              }`}
            >
              <h4 className="font-extrabold text-slate-900 text-sm">{rep.title}</h4>
              <p className="text-xs text-slate-500 mt-1">{rep.desc}</p>
            </button>
          );
        })}
      </div>

      {/* Filter Parameters OR Full Comparative Analytics View */}
      {selectedReport === 'april_august_comparative' ? (
        <AprilAugustComparativePanel
          report={comparativeReport}
          baselineCohortId={aprAugBaselineId}
          comparisonCohortId={aprAugComparisonId}
          onChangeBaselineCohort={setAprAugBaselineId}
          onChangeComparisonCohort={setAprAugComparisonId}
          onExportPDF={handleExportComparativePDF}
          onExportExcel={handleExportComparativeExcel}
          onExportCSV={handleExportComparativeCSV}
          isExportingPdf={isExportingComparativePdf}
          isExportingExcel={isExportingComparativeExcel}
        />
      ) : (
      <>
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3 text-sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
              Target Cohort:
            </label>
            <select
              value={selectedCohortId}
              onChange={(e) => {
                setSelectedCohortId(e.target.value);
                setAttListGradeKey('all');
                setAttListSchoolKey('all');
                setAttListSpecificDate('');
              }}
              className="w-full min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base sm:text-sm font-bold text-slate-800 outline-none"
            >
              <option value="all">All School Cohorts</option>
              {cohorts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>

          {(selectedReport === 'daily_attendance' || selectedReport === 'monthly_attendance') && (
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                Select Reference Date:
              </label>
              <input
                type="date"
                max={nairobiYesterday}
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base sm:text-sm font-bold text-slate-800 outline-none tabular-nums-sdlr"
              />
              {selectedReport === 'daily_attendance' && cohortLoggedDatesDesc.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                  <span className="text-[11px] font-bold text-slate-500">Logged dates:</span>
                  {cohortLoggedDatesDesc.slice(0, 5).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setSelectedDate(d)}
                      className={`px-2 py-1 rounded-lg text-[11px] font-bold tabular-nums-sdlr transition cursor-pointer ${
                        selectedDate === d
                          ? 'bg-emerald-700 text-white'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {selectedReport === 'weekly_attendance' && (
            <>
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Week Start Date:
                </label>
                <input
                  type="date"
                  max={nairobiYesterday}
                  value={weekStartDate}
                  onChange={(e) => setWeekStartDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base sm:text-sm font-bold text-slate-800 outline-none tabular-nums-sdlr"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Week End Date:
                </label>
                <input
                  type="date"
                  max={nairobiYesterday}
                  value={weekEndDate}
                  onChange={(e) => setWeekEndDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base sm:text-sm font-bold text-slate-800 outline-none tabular-nums-sdlr"
                />
              </div>
            </>
          )}

          {(selectedReport === 'individual_attendance' ||
            selectedReport === 'individual_progress') && (
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                Select Learner:
              </label>
              <select
                value={activeLearner?.id || ''}
                onChange={(e) => setSelectedLearnerId(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base sm:text-sm font-bold text-slate-800 outline-none"
              >
                {cohortFilteredLearners.length === 0 ? (
                  <option value="">No learners in cohort</option>
                ) : (
                  cohortFilteredLearners.map((lr) => (
                    <option key={lr.id} value={lr.id}>
                      {lr.fullName} ({lr.digitalId || lr.learnerId})
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          {selectedReport === 'attendance_list_by_grade' && attendanceListDataset && (
            <>
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Grade Filter:
                </label>
                <select
                  value={attListGradeKey}
                  onChange={(e) => setAttListGradeKey(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base sm:text-sm font-bold text-slate-800 outline-none"
                >
                  <option value="all">All Grades ({attendanceListDataset.availableGrades.length})</option>
                  {attendanceListDataset.availableGrades.map((g) => (
                    <option key={g.key} value={g.key}>
                      {g.label} ({g.count})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Student School:
                </label>
                <select
                  value={attListSchoolKey}
                  onChange={(e) => setAttListSchoolKey(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base sm:text-sm font-bold text-slate-800 outline-none"
                >
                  <option value="all">All Schools ({attendanceListDataset.availableSchools.length})</option>
                  {attendanceListDataset.availableSchools.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.label} ({s.count})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Session Scope:
                </label>
                <select
                  value={attListSpecificDate}
                  onChange={(e) => setAttListSpecificDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base sm:text-sm font-bold text-slate-800 outline-none tabular-nums-sdlr"
                >
                  <option value="">All Cohort Sessions (Totals &amp; %)</option>
                  {attendanceListDataset.availableDatesDesc.map((d) => (
                    <option key={d} value={d}>
                      Single Date: {d}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                  Group By:
                </label>
                <select
                  value={attListGroupBy}
                  onChange={(e) => setAttListGroupBy(e.target.value as AttendanceListGroupBy)}
                  className="w-full min-h-[44px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base sm:text-sm font-bold text-slate-800 outline-none"
                >
                  <option value="grade">Grade (with School column)</option>
                  <option value="school">Student School (with Grade column)</option>
                  <option value="none">Flat Master List</option>
                </select>
              </div>
              <div className="flex items-end">
                <label className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-2 cursor-pointer text-xs font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={attListIncludeSig}
                    onChange={(e) => setAttListIncludeSig(e.target.checked)}
                    className="w-4 h-4 accent-emerald-700"
                  />
                  <span>Include Signature Column</span>
                </label>
              </div>
            </>
          )}
        </div>

        {selectedReport === 'weekly_attendance' && (
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
            <span className="text-xs font-bold text-slate-500 inline-flex items-center space-x-1">
              <Calendar className="w-3.5 h-3.5" />
              <span>Quick Week Presets:</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setWeekStartDate(shiftIsoDate(nairobiToday, -6));
                setWeekEndDate(nairobiToday);
              }}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
            >
              Last 7 Days
            </button>
            <button
              type="button"
              onClick={() => {
                const b = getMondayToSundayBounds(nairobiToday);
                setWeekStartDate(b.startStr);
                setWeekEndDate(b.endStr);
              }}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer"
            >
              This Week (Mon–Sun)
            </button>
            {latestActiveWeekBounds &&
              (latestActiveWeekBounds.startStr !== normalizedWeekBounds.startStr ||
                latestActiveWeekBounds.endStr !== normalizedWeekBounds.endStr) && (
                <button
                  type="button"
                  onClick={() => {
                    setWeekStartDate(latestActiveWeekBounds.startStr);
                    setWeekEndDate(latestActiveWeekBounds.endStr);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-900 text-xs font-extrabold cursor-pointer tabular-nums-sdlr"
                >
                  Latest Active Week ({latestActiveWeekBounds.startStr} to {latestActiveWeekBounds.endStr})
                </button>
              )}
          </div>
        )}
      </div>

      {/* Live Table / Weekly Summary Preview */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/60">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="bg-white p-0.5 rounded-lg border border-slate-200 shrink-0">
              <SchoolLogo className="w-9 h-9" />
            </div>
            <div className="min-w-0">
              <span className="text-sm font-bold text-slate-800 block tabular-nums-sdlr">
                {selectedReport === 'weekly_attendance'
                  ? `Weekly Summary (${normalizedWeekBounds.startStr} to ${normalizedWeekBounds.endStr}) • ${reportData.length} Entries`
                  : selectedReport === 'attendance_list_by_grade' && attendanceListDataset
                  ? `Attendance List by Grade & School: ${attendanceListDataset.totalLearners} Learners · ${attendanceListDataset.distinctGradesCount} Grades · ${attendanceListDataset.distinctSchoolsCount} Schools`
                  : selectedReport === 'student_reactions'
                  ? `Student Bootcamp Reactions: ${filteredReactions.length} Submitted Response${filteredReactions.length === 1 ? '' : 's'}`
                  : `Live Preview: ${reportData.length} Records in Selection`}
              </span>
              <p className="text-xs text-slate-500 break-words">
                Institution: Sangurur Comprehensive School • Motto: THINK, CODE, CHANGE THE WORLD
              </p>
            </div>
          </div>

          {selectedReport === 'weekly_attendance' && reportData.length > 0 && (
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setWeeklyPreviewTab('summary')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition ${
                  weeklyPreviewTab === 'summary'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Taught &amp; Understanding
              </button>
              <button
                type="button"
                onClick={() => setWeeklyPreviewTab('learners')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition ${
                  weeklyPreviewTab === 'learners'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                By Learner ({weeklySummary?.learnerSummaries.length || 0})
              </button>
              <button
                type="button"
                onClick={() => setWeeklyPreviewTab('raw')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition ${
                  weeklyPreviewTab === 'raw'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Daily Entries ({reportData.length})
              </button>
            </div>
          )}
        </div>

        {selectedReport === 'attendance_list_by_grade' && attendanceListDataset ? (
          attendanceListDataset.totalLearners === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 space-y-2">
              <Users className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="font-bold text-slate-700">No learners match the selected filters</p>
              <p>Try choosing another cohort, grade, or school above.</p>
            </div>
          ) : (
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums-sdlr">
                <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                  <span className="text-xs font-bold uppercase text-slate-500 block">Enrolled</span>
                  <p className="text-xl font-black text-slate-900">{attendanceListDataset.totalLearners}</p>
                  <p className="text-xs text-slate-500">{attendanceListDataset.maleCount} Male · {attendanceListDataset.femaleCount} Female</p>
                </div>
                <div className="p-3 rounded-xl border border-blue-200 bg-blue-50/60">
                  <span className="text-xs font-bold uppercase text-blue-800 block">Grades</span>
                  <p className="text-xl font-black text-blue-900">{attendanceListDataset.distinctGradesCount}</p>
                  <p className="text-xs text-blue-700">Sorted in academic order</p>
                </div>
                <div className="p-3 rounded-xl border border-teal-200 bg-teal-50/60">
                  <span className="text-xs font-bold uppercase text-teal-800 block">Student Schools</span>
                  <p className="text-xl font-black text-teal-900">{attendanceListDataset.distinctSchoolsCount}</p>
                  <p className="text-xs text-teal-700">Schools represented</p>
                </div>
                <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50/60">
                  <span className="text-xs font-bold uppercase text-emerald-800 block">Attendance Rate</span>
                  <p className="text-xl font-black text-emerald-900">
                    {attendanceListDataset.totalLogged > 0 ? `${attendanceListDataset.overallAttendanceRatePct}%` : '—'}
                  </p>
                  <p className="text-xs text-emerald-700">{attendanceListDataset.attendedLearners} attended</p>
                </div>
              </div>

              {(attListGroupBy === 'school' ? attendanceListDataset.schoolGroups : attendanceListDataset.gradeGroups).map((group) => {
                const heading = 'gradeLabel' in group ? group.gradeLabel : group.schoolName;
                const subText =
                  'gradeLabel' in group
                    ? `${group.learnersCount} learner${group.learnersCount === 1 ? '' : 's'} · ${group.schoolsCount} school${group.schoolsCount === 1 ? '' : 's'}`
                    : `${group.learnersCount} learner${group.learnersCount === 1 ? '' : 's'} · Grades: ${group.gradesLabel}`;
                return (
                  <div key={heading} className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-3.5 py-2 bg-slate-100/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-extrabold text-slate-900">{heading}</span>
                      <span className="text-xs font-semibold text-slate-600 tabular-nums-sdlr">
                        {subText} · Rate: {group.totalLogged > 0 ? `${group.attendanceRatePct}%` : '—'}
                      </span>
                    </div>
                    <div className="sdlr-scroll-x">
                      <table className="w-full min-w-[760px] text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase">
                          <tr>
                            <th className="py-2 px-3">#</th>
                            <th className="py-2 px-3">Digital ID</th>
                            <th className="py-2 px-3">Learner Name</th>
                            <th className="py-2 px-3">Gender</th>
                            <th className="py-2 px-3">Grade</th>
                            <th className="py-2 px-3">Student School</th>
                            {attListSpecificDate ? (
                              <th className="py-2 px-3">Status ({attListSpecificDate})</th>
                            ) : (
                              <>
                                <th className="py-2 px-3 text-right">Present</th>
                                <th className="py-2 px-3 text-right">Late</th>
                                <th className="py-2 px-3 text-right">Absent</th>
                                <th className="py-2 px-3 text-right">Excused</th>
                                <th className="py-2 px-3 text-right">Rate</th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-slate-800 tabular-nums-sdlr">
                          {group.rows.slice(0, 50).map((row, idx) => (
                            <tr key={row.learner.id} className="hover:bg-slate-50">
                              <td className="py-1.5 px-3 text-slate-400">{idx + 1}</td>
                              <td className="py-1.5 px-3 font-mono text-[11px]">{row.digitalId}</td>
                              <td className="py-1.5 px-3 font-bold text-slate-900">{row.fullName}</td>
                              <td className="py-1.5 px-3">{row.gender}</td>
                              <td className="py-1.5 px-3 font-semibold text-blue-900">{row.gradeLabel}</td>
                              <td className="py-1.5 px-3 font-medium text-teal-900">{row.schoolName}</td>
                              {attListSpecificDate ? (
                                <td className="py-1.5 px-3 font-bold uppercase">{row.dateStatus}</td>
                              ) : (
                                <>
                                  <td className="py-1.5 px-3 text-right text-emerald-700 font-semibold">{row.presentCount}</td>
                                  <td className="py-1.5 px-3 text-right text-amber-700 font-semibold">{row.lateCount}</td>
                                  <td className="py-1.5 px-3 text-right text-rose-700 font-semibold">{row.absentCount}</td>
                                  <td className="py-1.5 px-3 text-right text-indigo-700 font-semibold">{row.excusedCount}</td>
                                  <td className="py-1.5 px-3 text-right font-bold">
                                    {row.totalLogged > 0 ? `${row.attendanceRatePct}%` : '—'}
                                  </td>
                                </>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {group.rows.length > 50 && (
                        <p className="px-3 py-2 text-xs text-slate-500 bg-slate-50 border-t border-slate-100">
                          Showing first 50 of {group.rows.length} learners in preview — full list is included in PDF, Excel, and CSV downloads.
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : selectedReport === 'student_reactions' ? (
          filteredReactions.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 space-y-2">
              <FileSpreadsheet className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="font-bold text-slate-700">No student questionnaire reactions submitted yet</p>
              <p>Learners can submit their bootcamp reactions from their individual accounts.</p>
            </div>
          ) : (
            <>
              {/* Mobile Reaction Cards */}
              <div className="md:hidden divide-y divide-slate-100">
                {filteredReactions.map((r, idx) => {
                  const ratingLabel =
                    BOOTCAMP_RATING_OPTIONS.find((o) => o.value === r.bootcampRating)?.label ||
                    r.bootcampRating;
                  return (
                    <div key={r.id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-xs text-slate-400 font-bold mr-1.5 tabular-nums-sdlr">
                            #{idx + 1}
                          </span>
                          <strong className="text-sm text-slate-900">{r.fullName}</strong>
                          <p className="text-xs text-slate-500">
                            {r.grade} &bull; Age {r.age} &bull; {r.schoolName}
                          </p>
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-teal-100 text-teal-900 text-xs font-bold shrink-0">
                          {ratingLabel}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 break-words">
                        <strong>How bootcamp was:</strong> {r.howBootcampWas}
                      </p>
                      <p className="text-xs text-slate-700 break-words">
                        <strong>How learner felt:</strong> {r.howLearnerFelt}
                      </p>
                      {r.feelingTags?.length > 0 && (
                        <p className="text-xs text-blue-700 font-semibold">
                          Feelings: {r.feelingTags.join(', ')}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Reactions Table */}
              <div className="hidden md:block sdlr-scroll-x">
                <table className="w-full min-w-[980px] text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                    <tr>
                      <th className="py-2.5 px-3">#</th>
                      <th className="py-2.5 px-3">Full Names</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Grade &amp; Age</th>
                      <th className="py-2.5 px-3">School</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Cohort</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Rating</th>
                      <th className="py-2.5 px-3">How Bootcamp Was</th>
                      <th className="py-2.5 px-3">Feelings &amp; How Learner Felt</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {filteredReactions.map((r, idx) => {
                      const ratingLabel =
                        BOOTCAMP_RATING_OPTIONS.find((o) => o.value === r.bootcampRating)?.label ||
                        r.bootcampRating;
                      return (
                        <tr key={r.id} className="hover:bg-slate-50/80 align-top">
                          <td className="py-2.5 px-3 text-slate-400 tabular-nums-sdlr">{idx + 1}</td>
                          <td className="py-2.5 px-3 font-bold text-slate-900">
                            {r.fullName}
                            <span className="block text-xs font-mono text-slate-400">{r.learnerId}</span>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-xs font-semibold">
                            {r.grade} &bull; {r.age} yrs
                          </td>
                          <td className="py-2.5 px-3 text-xs font-medium">{r.schoolName}</td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-xs">{r.cohortCode || r.cohortName}</td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded-full bg-teal-100 text-teal-900 text-xs font-bold">
                              {ratingLabel}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 max-w-xs text-xs">
                            <p>{r.howBootcampWas}</p>
                            {r.learnedHighlight && (
                              <p className="text-slate-500 mt-1">Highlight: {r.learnedHighlight}</p>
                            )}
                          </td>
                          <td className="py-2.5 px-3 max-w-xs text-xs">
                            {r.feelingTags?.length > 0 && (
                              <p className="font-bold text-blue-800 mb-0.5">{r.feelingTags.join(', ')}</p>
                            )}
                            <p>{r.howLearnerFelt}</p>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-xs tabular-nums-sdlr">
                            {(r.updatedAt || r.submittedAt || '').slice(0, 10) || '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )
        ) : reportData.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 space-y-2">
            <FileSpreadsheet className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="font-bold text-slate-700">No records found for current parameters</p>
            <p>
              {selectedReport === 'weekly_attendance' && latestActiveWeekBounds
                ? 'Try clicking "Latest Active Week" above or switching the cohort.'
                : 'Try switching date or cohort to preview records.'}
            </p>
          </div>
        ) : selectedReport === 'weekly_attendance' && weeklySummary && weeklyPreviewTab !== 'raw' ? (
          <div className="p-4 space-y-4">
            {/* Executive Weekly Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 tabular-nums-sdlr">
              <div className="p-3 rounded-xl border border-blue-200 bg-blue-50/60">
                <span className="text-xs font-bold text-blue-900 uppercase inline-flex items-center space-x-1">
                  <Users className="w-3.5 h-3.5" />
                  <span>Learners Reached</span>
                </span>
                <p className="text-xl font-black text-slate-900 mt-0.5">
                  {weeklySummary.overview.uniqueLearnersCount}
                </p>
                <p className="text-xs text-blue-800 font-semibold">
                  Male: {weeklySummary.overview.maleLearnersCount} • Female: {weeklySummary.overview.femaleLearnersCount}
                </p>
              </div>

              <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50/60">
                <span className="text-xs font-bold text-emerald-900 uppercase block">Weekly Attendance</span>
                <p className="text-xl font-black text-emerald-800 mt-0.5">
                  {weeklySummary.overview.attendanceRatePct}%
                </p>
                <p className="text-xs text-emerald-800 font-semibold">
                  {weeklySummary.overview.presentCount + weeklySummary.overview.lateCount}/{weeklySummary.overview.totalEntries} sessions ({weeklySummary.overview.distinctDatesCount}d)
                </p>
              </div>

              <div className="p-3 rounded-xl border border-teal-200 bg-teal-50/60">
                <span className="text-xs font-bold text-teal-900 uppercase inline-flex items-center space-x-1">
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>What Was Taught</span>
                </span>
                <p className="text-xl font-black text-slate-900 mt-0.5">
                  {weeklySummary.overview.topicsTaughtCount} Topics
                </p>
                <p className="text-xs text-teal-800 font-semibold">
                  Across {weeklySummary.overview.areasOfStudyCount} Area{weeklySummary.overview.areasOfStudyCount === 1 ? '' : 's'} of Study
                </p>
              </div>

              <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50/60">
                <span className="text-xs font-bold text-indigo-900 uppercase inline-flex items-center space-x-1">
                  <Award className="w-3.5 h-3.5" />
                  <span>Understanding</span>
                </span>
                <p className="text-xl font-black text-indigo-900 mt-0.5">
                  {weeklySummary.overview.overallUnderstandingLabel} ({weeklySummary.overview.positivePct}%)
                </p>
                <p className="text-xs text-indigo-800 font-semibold">
                  Exc: {weeklySummary.overview.excellentCount} • Good: {weeklySummary.overview.goodCount} • Fair: {weeklySummary.overview.fairCount} • Support: {weeklySummary.overview.needsSupportCount}
                </p>
              </div>
            </div>

            {weeklyPreviewTab === 'summary' ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Summary of What Was Taught &amp; Level of Understanding ({weeklySummary.taughtTopics.length})
                  </h3>
                </div>

                {/* Mobile Cards */}
                <div className="md:hidden divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {weeklySummary.taughtTopics.map((t, idx) => (
                    <div key={t.key} className="p-3.5 space-y-2 bg-white">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-slate-400 mr-1.5">#{idx + 1}</span>
                          <strong className="text-sm text-slate-900">{t.topicTaught}</strong>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {t.level} • {t.areaOfStudy}
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-bold border shrink-0 ${getUnderstandingPillClass(
                            t.dominantUnderstanding
                          )}`}
                        >
                          {t.dominantUnderstanding}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 flex flex-wrap gap-2 tabular-nums-sdlr">
                        <span>Dates: <strong>{t.dateRangeLabel}</strong></span>
                        <span>Learners: <strong>{t.learnerCount}</strong></span>
                        {t.didStudy && (
                          <span>
                            Exc: <strong>{t.excellentCount}</strong> | Good: <strong>{t.goodCount}</strong> | Fair: <strong>{t.fairCount}</strong> | Support: <strong>{t.needsSupportCount}</strong>
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block sdlr-scroll-x border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full min-w-[920px] text-left text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold text-xs uppercase">
                      <tr>
                        <th className="py-2.5 px-3">#</th>
                        <th className="py-2.5 px-3">Level</th>
                        <th className="py-2.5 px-3">Area of Study</th>
                        <th className="py-2.5 px-3">What Was Taught (Topic)</th>
                        <th className="py-2.5 px-3 whitespace-nowrap">Date(s)</th>
                        <th className="py-2.5 px-3 text-right">Learners</th>
                        <th className="py-2.5 px-3 text-right">Excellent</th>
                        <th className="py-2.5 px-3 text-right">Good</th>
                        <th className="py-2.5 px-3 text-right">Fair</th>
                        <th className="py-2.5 px-3 text-right">Support</th>
                        <th className="py-2.5 px-3">Level of Understanding</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700 tabular-nums-sdlr">
                      {weeklySummary.taughtTopics.map((t, idx) => (
                        <tr key={t.key} className="hover:bg-slate-50/80">
                          <td className="py-2 px-3 text-slate-400">{idx + 1}</td>
                          <td className="py-2 px-3 text-xs font-semibold text-slate-700 whitespace-nowrap">{t.level}</td>
                          <td className="py-2 px-3 font-medium text-emerald-900">{t.areaOfStudy}</td>
                          <td className="py-2 px-3 font-bold text-slate-900">{t.topicTaught}</td>
                          <td className="py-2 px-3 text-xs whitespace-nowrap">{t.dateRangeLabel}</td>
                          <td className="py-2 px-3 text-right font-bold">{t.learnerCount}</td>
                          <td className="py-2 px-3 text-right font-semibold text-emerald-700">
                            {t.didStudy ? t.excellentCount : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-semibold text-blue-700">
                            {t.didStudy ? t.goodCount : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-semibold text-amber-700">
                            {t.didStudy ? t.fairCount : '—'}
                          </td>
                          <td className="py-2 px-3 text-right font-semibold text-rose-700">
                            {t.didStudy ? t.needsSupportCount : '—'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-xs font-bold border ${getUnderstandingPillClass(
                                t.dominantUnderstanding
                              )}`}
                            >
                              {t.dominantUnderstanding}
                              {t.positivePct !== null ? ` (${t.positivePct}%)` : ''}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Learner Weekly Summary ({weeklySummary.learnerSummaries.length} Learners)
                </h3>
                <div className="sdlr-scroll-x border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full min-w-[860px] text-left text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold text-xs uppercase">
                      <tr>
                        <th className="py-2.5 px-3">#</th>
                        <th className="py-2.5 px-3">Learner Name</th>
                        <th className="py-2.5 px-3">Gender</th>
                        <th className="py-2.5 px-3">Level</th>
                        <th className="py-2.5 px-3 text-right">Attended</th>
                        <th className="py-2.5 px-3">Area(s) of Study</th>
                        <th className="py-2.5 px-3">Topics Taught</th>
                        <th className="py-2.5 px-3">Level of Understanding</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-slate-700 tabular-nums-sdlr">
                      {weeklySummary.learnerSummaries.map((l, idx) => (
                        <tr key={l.learnerKey} className="hover:bg-slate-50/80">
                          <td className="py-2 px-3 text-slate-400">{idx + 1}</td>
                          <td className="py-2 px-3 font-bold text-slate-900">
                            {l.learnerName}
                            <span className="block text-xs font-mono text-slate-400">{l.digitalId}</span>
                          </td>
                          <td className="py-2 px-3 text-xs font-semibold">{l.gender}</td>
                          <td className="py-2 px-3 text-xs font-semibold whitespace-nowrap">{l.level}</td>
                          <td className="py-2 px-3 text-right font-bold">
                            {l.presentOrLateCount}/{l.totalEntries}
                          </td>
                          <td className="py-2 px-3 text-xs text-emerald-900 font-medium">
                            {l.areasTaught.join(', ') || '—'}
                          </td>
                          <td className="py-2 px-3 text-xs max-w-xs">
                            {l.topicsTaught.join('; ') || '—'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-xs font-bold border ${getUnderstandingPillClass(
                                l.overallUnderstanding
                              )}`}
                            >
                              {l.overallUnderstanding}
                              {l.positivePct !== null ? ` (${l.positivePct}%)` : ''}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Preview Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {reportData.slice(0, 15).map((r, idx) => {
                const lr = findLearnerForRegister(r, learnerMap);
                const regCohort = findCohortForRegister(r, cohortMap, activeCohort);
                return (
                  <div key={r.id} className="p-4 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-xs text-slate-400 font-bold mr-1.5 tabular-nums-sdlr">
                          #{idx + 1}
                        </span>
                        <strong className="text-sm text-slate-900">{resolveReportLearnerName(r, lr)}</strong>
                        <p className="text-xs text-slate-500 tabular-nums-sdlr">
                          {r.date} • {r.cohortCode} • {resolveReportLearnerLevel(r, lr, regCohort, reportContext)}
                        </p>
                      </div>
                      <span className="font-bold uppercase text-xs text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full shrink-0">
                        {r.status}
                      </span>
                    </div>
                    <div className="text-xs text-slate-700 space-y-0.5">
                      <p className="break-words">
                        <strong>Area of Study:</strong> {resolveReportAreaOfStudy(r, regCohort, reportContext, lr)}
                      </p>
                      <p className="break-words">
                        <strong>Topic:</strong> {formatRegisterTopicsDisplay(r)}
                      </p>
                      <p>
                        <strong>Understanding:</strong>{' '}
                        <span className="font-bold text-blue-700 uppercase">
                          {r.understandingLevel ? r.understandingLevel.replace('_', ' ') : '—'}
                        </span>
                      </p>
                      {r.reflectionLearned && (
                        <p className="text-slate-500 break-words">{r.reflectionLearned}</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block sdlr-scroll-x">
              <table className="w-full min-w-[980px] text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                  <tr>
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Date</th>
                    <th className="py-2.5 px-3">Learner Name</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Level</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Cohort</th>
                    <th className="py-2.5 px-3">Attendance</th>
                    <th className="py-2.5 px-3">Area of Study</th>
                    <th className="py-2.5 px-3">Topic Covered</th>
                    <th className="py-2.5 px-3">Understanding</th>
                    <th className="py-2.5 px-3">Learner Reflection</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {reportData.slice(0, 15).map((r, idx) => {
                    const lr = findLearnerForRegister(r, learnerMap);
                    const regCohort = findCohortForRegister(r, cohortMap, activeCohort);
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/80">
                        <td className="py-2 px-3 text-slate-400 tabular-nums-sdlr">{idx + 1}</td>
                        <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap tabular-nums-sdlr">{r.date}</td>
                        <td className="py-2 px-3 font-bold text-slate-900">{resolveReportLearnerName(r, lr)}</td>
                        <td className="py-2 px-3 whitespace-nowrap text-xs font-semibold text-slate-700">
                          {resolveReportLearnerLevel(r, lr, regCohort, reportContext)}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">{r.cohortCode}</td>
                        <td className="py-2 px-3">
                          <span className="font-bold uppercase text-xs text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full">
                            {r.status}
                          </span>
                        </td>
                        <td className="py-2 px-3 max-w-[160px] truncate text-emerald-900 font-medium">
                          {resolveReportAreaOfStudy(r, regCohort, reportContext, lr)}
                        </td>
                        <td className="py-2 px-3 max-w-[200px] truncate" title={formatRegisterTopicsDisplay(r)}>
                          {formatRegisterTopicsDisplay(r)}
                        </td>
                        <td className="py-2 px-3 font-bold text-blue-700 uppercase whitespace-nowrap">
                          {r.understandingLevel ? r.understandingLevel.replace('_', ' ') : '—'}
                        </td>
                        <td className="py-2 px-3 max-w-xs truncate text-slate-500">
                          {r.reflectionLearned || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      </>
      )}

      <ComprehensiveReportModal
        open={showComprehensiveModal}
        onClose={() => setShowComprehensiveModal(false)}
        cohorts={cohorts}
        cohortLevels={cohortLevels}
        cohortClasses={cohortClasses}
        weeklyTimetables={weeklyTimetables}
        learners={learners}
        registers={registers}
        studentReactions={studentReactions}
        defaultScope={
          selectedReport === 'april_august_comparative'
            ? 'april_august'
            : selectedCohortId || 'all'
        }
        onOpenAprilAugustView={() => setSelectedReport('april_august_comparative')}
      />
    </div>
  );
};

