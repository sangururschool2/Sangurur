import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import ExcelJS from 'exceljs';
import {
  BOOTCAMP_RATING_OPTIONS,
  Cohort,
  CohortClass,
  CohortLevel,
  DailyRegister,
  EDUCATION_LEVEL_BANDS,
  Learner,
  StudentReaction,
  WeeklyTimetableEntry,
  classifyEducationLevel,
} from '../types';
import { getSchoolLogoDataUrl } from './logoAsset';
import {
  computeCohortAttendanceStats,
  doesRegisterBelongToCohort,
  getCohortTrainingWindow,
  getNairobiTodayIso,
  isLearnerInCohort,
  sortCohortsChronologically,
} from '../utils/cohortUtils';
import { groupDuplicateSchools, isCohortNovDec } from '../utils/learnerMatchUtils';
import { computeGenderCounts } from '../utils/weeklyReportSummaryUtils';
import {
  ReportLookupContext,
  findLearnerForRegister,
  resolveReportAreaOfStudy,
  resolveReportLearnerLevel,
} from '../utils/reportFieldUtils';
import { getRegisterCoveredTopics, normalizeTopicKey } from '../utils/syllabusCoverageUtils';
import {
  ChartSpec,
  VisualReportKpiSummary,
  renderChartSpecToDataUrl,
} from './chartReportExporter';
import { computeAprilAugustComparativeReport } from '../utils/aprilAugustComparativeUtils';
import {
  exportAprilAugustComparativeToCSV,
  exportAprilAugustComparativeToExcel,
  generateAprilAugustComparativePDF,
} from './comparativeReportExporter';

export type ComprehensiveScopeKey = 'all' | 'april_august' | string;

export interface ComprehensiveReportSections {
  executiveSummary: boolean;
  attendanceCharts: boolean;
  learningAreas: boolean;
  understandingAndSupport: boolean;
  demographicsAndSchools: boolean;
  studentReactions: boolean;
  learnerMatrix: boolean;
}

export const DEFAULT_COMPREHENSIVE_SECTIONS: ComprehensiveReportSections = {
  executiveSummary: true,
  attendanceCharts: true,
  learningAreas: true,
  understandingAndSupport: true,
  demographicsAndSchools: true,
  studentReactions: true,
  learnerMatrix: true,
};

export interface ComprehensiveReportInput {
  cohorts: Cohort[];
  cohortLevels?: CohortLevel[];
  cohortClasses?: CohortClass[];
  weeklyTimetables?: WeeklyTimetableEntry[];
  learners: Learner[];
  registers: DailyRegister[];
  studentReactions?: StudentReaction[];
  scope: ComprehensiveScopeKey;
  sections?: ComprehensiveReportSections;
}

export interface AreaSummaryRow {
  areaTitle: string;
  entries: number;
  uniqueLearners: number;
  topics: string[];
  excellent: number;
  good: number;
  fair: number;
  needsSupport: number;
  rated: number;
  masteryPct: number;
  supportPct: number;
}

export interface LearnerMatrixRow {
  digitalId: string;
  fullName: string;
  gender: string;
  grade: string;
  level: string;
  schoolName: string;
  cohortsLabel: string;
  presentOrLate: number;
  totalEntries: number;
  attendancePct: number;
  topicsCount: number;
  latestUnderstanding: string;
  supportFlags: number;
}

export interface SupportFlagRow {
  digitalId: string;
  fullName: string;
  grade: string;
  schoolName: string;
  needsSupportCount: number;
  fairCount: number;
  totalFlags: number;
  areas: string[];
  difficultyNote: string;
}

export interface ComprehensiveAnalyticsSnapshot {
  scope: ComprehensiveScopeKey;
  scopeLabel: string;
  periodLabel: string;
  generatedDate: string;
  scopedCohorts: Cohort[];
  scopedLearners: Learner[];
  scopedRegisters: DailyRegister[];
  scopedReactions: StudentReaction[];
  kpi: VisualReportKpiSummary;
  masteryPct: number;
  supportNeedPct: number;
  ratedCount: number;
  excellentCount: number;
  goodCount: number;
  fairCount: number;
  needsSupportCount: number;
  distinctTopicsCount: number;
  distinctSessionsCount: number;
  areas: AreaSummaryRow[];
  supportLearners: SupportFlagRow[];
  learnerMatrix: LearnerMatrixRow[];
  chartSpecs: ChartSpec[];
  insights: string[];
  recommendations: string[];
  cohortStats: ReturnType<typeof computeCohortAttendanceStats>;
  schoolClusters: ReturnType<typeof groupDuplicateSchools>;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatShortDate(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const m = Number(parts[1]) - 1;
  return `${SHORT_MONTHS[m] || parts[1]} ${parts[2]}`;
}

function niceUnderstandingLabel(val?: string | null): string {
  switch (val) {
    case 'excellent':
      return 'Excellent';
    case 'good':
      return 'Good';
    case 'fair':
      return 'Fair';
    case 'needs_support':
      return 'Needs Support';
    default:
      return 'Unrated';
  }
}

export function buildComprehensiveAnalyticsSnapshot(
  input: ComprehensiveReportInput
): ComprehensiveAnalyticsSnapshot {
  const {
    cohorts,
    cohortLevels = [],
    cohortClasses = [],
    weeklyTimetables = [],
    learners,
    registers,
    studentReactions = [],
    scope,
  } = input;

  const today = getNairobiTodayIso();
  const orderedCohorts = sortCohortsChronologically(cohorts);

  let scopedCohorts: Cohort[];
  let scopeLabel: string;
  if (scope === 'all') {
    scopedCohorts = orderedCohorts;
    scopeLabel = 'All School Cohorts';
  } else if (scope === 'april_august') {
    scopedCohorts = orderedCohorts.filter((c) => !isCohortNovDec(c));
    scopeLabel = 'April to August Cohorts (Nov/Dec Excluded)';
  } else {
    const found = orderedCohorts.find((c) => c.id === scope);
    scopedCohorts = found ? [found] : orderedCohorts;
    scopeLabel = found ? `${found.name} (${found.code})` : 'All School Cohorts';
  }

  const scopedCohortIdSet = new Set(scopedCohorts.map((c) => c.id));
  const scopedCohortCodeSet = new Set(
    scopedCohorts.map((c) => String(c.code || '').toUpperCase()).filter(Boolean)
  );

  const scopedLearners =
    scope === 'all'
      ? learners
      : learners.filter((lr) => scopedCohorts.some((c) => isLearnerInCohort(lr, c)));

  const scopedRegisters =
    scope === 'all'
      ? registers
      : registers.filter((r) => scopedCohorts.some((c) => doesRegisterBelongToCohort(r, c)));

  const scopedReactions =
    scope === 'all'
      ? studentReactions
      : studentReactions.filter(
          (sr) =>
            scopedCohortIdSet.has(sr.cohortId) ||
            (sr.cohortCode && scopedCohortCodeSet.has(sr.cohortCode.toUpperCase()))
        );

  const gender = computeGenderCounts(scopedLearners);
  const schoolClusters = groupDuplicateSchools(scopedLearners);
  const cohortStats = computeCohortAttendanceStats(scopedCohorts, learners, registers);

  // Date range
  let periodLabel = `Up to ${today}`;
  if (scopedCohorts.length === 1) {
    const win = getCohortTrainingWindow(scopedCohorts[0], today);
    if (win.startDate && win.endDate) periodLabel = `${win.startDate} to ${win.endDate}`;
  } else {
    const dates = scopedRegisters
      .map((r) => String(r.date || '').trim())
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    if (dates.length > 0) periodLabel = `${dates[0]} to ${dates[dates.length - 1]}`;
  }

  const learnerLookup = new Map<string, Learner>();
  learners.forEach((lr) => {
    if (lr.id) learnerLookup.set(lr.id, lr);
    if (lr.digitalId) learnerLookup.set(lr.digitalId.toLowerCase(), lr);
    if (lr.learnerId) learnerLookup.set(lr.learnerId.toLowerCase(), lr);
  });

  const cohortMap = new Map(cohorts.map((c) => [c.id, c]));
  const reportCtx: ReportLookupContext = {
    learners,
    cohorts: scopedCohorts,
    levels: cohortLevels,
    classes: cohortClasses,
    timetableEntries: weeklyTimetables,
  };

  // Aggregate metrics, areas, learner matrix, support flags
  const distinctDates = new Set<string>();
  const distinctTopics = new Set<string>();
  const uniqueAttendedLearners = new Set<string>();

  let presentTotal = 0;
  let lateTotal = 0;
  let absentTotal = 0;
  let excusedTotal = 0;
  let excellentCount = 0;
  let goodCount = 0;
  let fairCount = 0;
  let needsSupportCount = 0;

  interface AreaAcc {
    areaTitle: string;
    entries: number;
    learners: Set<string>;
    topics: Set<string>;
    excellent: number;
    good: number;
    fair: number;
    needsSupport: number;
  }
  const areaMap = new Map<string, AreaAcc>();

  interface LearnerAcc {
    learnerKey: string;
    digitalId: string;
    fullName: string;
    gender: string;
    grade: string;
    level: string;
    schoolName: string;
    cohortCodes: Set<string>;
    presentOrLate: number;
    totalEntries: number;
    topics: Set<string>;
    latestDate: string;
    latestLevel: string | null;
    needsSupportCount: number;
    fairCount: number;
    flaggedAreas: Set<string>;
    difficultyNote: string;
  }
  const learnerAccMap = new Map<string, LearnerAcc>();

  const ensureLearnerAcc = (lr: Learner | undefined, reg?: DailyRegister): LearnerAcc => {
    const key =
      lr?.id ||
      reg?.learnerDocId ||
      (reg?.learnerId ? reg.learnerId.toLowerCase() : '') ||
      `unknown_${reg?.learnerName || 'learner'}`;
    let acc = learnerAccMap.get(key);
    if (!acc) {
      const assignedCodes = (lr?.assignedCohortIds || [])
        .map((id) => cohortMap.get(id)?.code || '')
        .filter(Boolean);
      const cohortForLevel =
        (reg && cohortMap.get(reg.cohortId)) ||
        scopedCohorts.find((c) => (lr?.assignedCohortIds || []).includes(c.id)) ||
        scopedCohorts[0];
      acc = {
        learnerKey: key,
        digitalId: lr?.digitalId || lr?.learnerId || reg?.learnerId || '—',
        fullName: lr?.fullName || reg?.learnerName || 'Learner',
        gender: lr?.gender ? lr.gender.charAt(0).toUpperCase() + lr.gender.slice(1) : '—',
        grade: lr?.grade || '—',
        level:
          reg && cohortForLevel
            ? resolveReportLearnerLevel(reg, lr, cohortForLevel, reportCtx)
            : lr?.levelName ||
              EDUCATION_LEVEL_BANDS.find(
                (b) => b.key === classifyEducationLevel(lr?.grade, cohortForLevel?.learningLevel)
              )?.label ||
              '—',
        schoolName: lr?.schoolName?.trim() || 'Unspecified School',
        cohortCodes: new Set(assignedCodes),
        presentOrLate: 0,
        totalEntries: 0,
        topics: new Set(),
        latestDate: '',
        latestLevel: null,
        needsSupportCount: 0,
        fairCount: 0,
        flaggedAreas: new Set(),
        difficultyNote: '',
      };
      learnerAccMap.set(key, acc);
    }
    if (reg?.cohortCode) acc.cohortCodes.add(reg.cohortCode);
    return acc;
  };

  scopedLearners.forEach((lr) => ensureLearnerAcc(lr));

  const dailyBuckets = new Map<
    string,
    { present: number; late: number; absentOrExcused: number; total: number }
  >();

  scopedRegisters.forEach((reg) => {
    const lr = findLearnerForRegister(reg, learnerLookup);
    const lAcc = ensureLearnerAcc(lr, reg);
    lAcc.totalEntries += 1;

    if (reg.date) {
      distinctDates.add(reg.date);
      const b = dailyBuckets.get(reg.date) || {
        present: 0,
        late: 0,
        absentOrExcused: 0,
        total: 0,
      };
      if (reg.status === 'present') b.present += 1;
      else if (reg.status === 'late') b.late += 1;
      else b.absentOrExcused += 1;
      b.total += 1;
      dailyBuckets.set(reg.date, b);
    }

    if (reg.status === 'present') {
      presentTotal += 1;
      lAcc.presentOrLate += 1;
      uniqueAttendedLearners.add(lAcc.learnerKey);
    } else if (reg.status === 'late') {
      lateTotal += 1;
      lAcc.presentOrLate += 1;
      uniqueAttendedLearners.add(lAcc.learnerKey);
    } else if (reg.status === 'absent') {
      absentTotal += 1;
    } else if (reg.status === 'excused') {
      excusedTotal += 1;
    }

    const didStudy = reg.didStudy !== false && reg.status !== 'absent' && reg.status !== 'excused';
    if (!didStudy) return;

    const u = reg.understandingLevel || null;
    if (u) {
      if (u === 'excellent') excellentCount += 1;
      else if (u === 'good') goodCount += 1;
      else if (u === 'fair') {
        fairCount += 1;
        lAcc.fairCount += 1;
      } else if (u === 'needs_support') {
        needsSupportCount += 1;
        lAcc.needsSupportCount += 1;
      }
      if (!lAcc.latestDate || reg.date >= lAcc.latestDate) {
        lAcc.latestDate = reg.date;
        lAcc.latestLevel = u;
      }
    }
    if (reg.reflectionDifficult && !lAcc.difficultyNote) {
      lAcc.difficultyNote = reg.reflectionDifficult.trim().slice(0, 140);
    }

    const regCohort = cohortMap.get(reg.cohortId) || scopedCohorts[0];
    const fallbackArea =
      (regCohort ? resolveReportAreaOfStudy(reg, regCohort, reportCtx, lr) : reg.learningAreaTitle) ||
      'General Digital Literacy & Computing';

    const covered = getRegisterCoveredTopics(reg);
    const items =
      covered.length > 0
        ? covered.map((ct) => ({
            areaTitle: String(ct.learningAreaTitle || fallbackArea).trim() || 'General Computing',
            topicTitle: String(ct.topicTitle || reg.topicTitle || '').trim(),
            rating: ct.understandingLevel ?? u,
          }))
        : [
            {
              areaTitle: String(fallbackArea).trim() || 'General Computing',
              topicTitle: String(reg.topicTitle || '').trim(),
              rating: u,
            },
          ];

    const seenArea = new Set<string>();
    items.forEach((it) => {
      const aKey = it.areaTitle.toLowerCase();
      let aAcc = areaMap.get(aKey);
      if (!aAcc) {
        aAcc = {
          areaTitle: it.areaTitle,
          entries: 0,
          learners: new Set(),
          topics: new Set(),
          excellent: 0,
          good: 0,
          fair: 0,
          needsSupport: 0,
        };
        areaMap.set(aKey, aAcc);
      }
      if (!seenArea.has(aKey)) {
        seenArea.add(aKey);
        aAcc.entries += 1;
      }
      aAcc.learners.add(lAcc.learnerKey);
      if (it.topicTitle) {
        aAcc.topics.add(it.topicTitle);
        distinctTopics.add(normalizeTopicKey(it.topicTitle) || it.topicTitle.toLowerCase());
        lAcc.topics.add(normalizeTopicKey(it.topicTitle) || it.topicTitle.toLowerCase());
      }
      if (it.rating === 'excellent') aAcc.excellent += 1;
      else if (it.rating === 'good') aAcc.good += 1;
      else if (it.rating === 'fair') {
        aAcc.fair += 1;
        lAcc.flaggedAreas.add(aAcc.areaTitle);
      } else if (it.rating === 'needs_support') {
        aAcc.needsSupport += 1;
        lAcc.flaggedAreas.add(aAcc.areaTitle);
      }
    });
  });

  const ratedCount = excellentCount + goodCount + fairCount + needsSupportCount;
  const masteryPct =
    ratedCount > 0 ? Math.round(((excellentCount + goodCount) / ratedCount) * 100) : 0;
  const supportNeedPct =
    ratedCount > 0 ? Math.round(((fairCount + needsSupportCount) / ratedCount) * 100) : 0;

  const denom = scopedLearners.length > 0 ? scopedLearners.length : uniqueAttendedLearners.size;
  const attendanceRatePct =
    denom > 0 ? Math.min(100, Math.round((uniqueAttendedLearners.size / denom) * 100)) : 0;

  const areas: AreaSummaryRow[] = Array.from(areaMap.values())
    .map((a) => {
      const rated = a.excellent + a.good + a.fair + a.needsSupport;
      return {
        areaTitle: a.areaTitle,
        entries: a.entries,
        uniqueLearners: a.learners.size,
        topics: Array.from(a.topics).sort(),
        excellent: a.excellent,
        good: a.good,
        fair: a.fair,
        needsSupport: a.needsSupport,
        rated,
        masteryPct: rated > 0 ? Math.round(((a.excellent + a.good) / rated) * 100) : 0,
        supportPct: rated > 0 ? Math.round(((a.fair + a.needsSupport) / rated) * 100) : 0,
      };
    })
    .sort((a, b) => b.entries - a.entries || a.areaTitle.localeCompare(b.areaTitle));

  const supportLearners: SupportFlagRow[] = Array.from(learnerAccMap.values())
    .filter((l) => l.needsSupportCount + l.fairCount > 0)
    .map((l) => ({
      digitalId: l.digitalId,
      fullName: l.fullName,
      grade: l.grade,
      schoolName: l.schoolName,
      needsSupportCount: l.needsSupportCount,
      fairCount: l.fairCount,
      totalFlags: l.needsSupportCount + l.fairCount,
      areas: Array.from(l.flaggedAreas),
      difficultyNote: l.difficultyNote || '—',
    }))
    .sort(
      (a, b) =>
        b.needsSupportCount * 2 + b.fairCount - (a.needsSupportCount * 2 + a.fairCount) ||
        a.fullName.localeCompare(b.fullName)
    );

  const learnerMatrix: LearnerMatrixRow[] = Array.from(learnerAccMap.values())
    .map((l) => ({
      digitalId: l.digitalId,
      fullName: l.fullName,
      gender: l.gender,
      grade: l.grade,
      level: l.level,
      schoolName: l.schoolName,
      cohortsLabel: Array.from(l.cohortCodes).join(', ') || '—',
      presentOrLate: l.presentOrLate,
      totalEntries: l.totalEntries,
      attendancePct: l.totalEntries > 0 ? Math.round((l.presentOrLate / l.totalEntries) * 100) : 0,
      topicsCount: l.topics.size,
      latestUnderstanding: niceUnderstandingLabel(l.latestLevel),
      supportFlags: l.needsSupportCount + l.fairCount,
    }))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));

  // Education levels chart data
  const levelCounts: Record<string, number> = {
    playgroup: 0,
    lower_primary: 0,
    upper_primary: 0,
    junior_school: 0,
    senior_school: 0,
  };
  scopedLearners.forEach((lr) => {
    const c = scopedCohorts.find((ch) => (lr.assignedCohortIds || []).includes(ch.id));
    const tier = classifyEducationLevel(lr.grade, c?.learningLevel);
    if (tier in levelCounts) levelCounts[tier] += 1;
  });

  // Build reusable ChartSpecs for high-resolution PDF rendering
  const chartSpecs: ChartSpec[] = [
    {
      id: 'daily_trend',
      kind: 'daily_trend',
      title: 'Daily Session Attendance Trend',
      subtitle: `${distinctDates.size} recorded training day${distinctDates.size === 1 ? '' : 's'}`,
      points: Array.from(dailyBuckets.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-24)
        .map(([date, b]) => ({
          date,
          label: formatShortDate(date),
          ...b,
        })),
    },
    {
      id: 'cohort_comparison',
      kind: 'grouped_bar',
      title: 'Registered vs. Attended Learners by Cohort',
      subtitle: `${cohortStats.length} cohort${cohortStats.length === 1 ? '' : 's'} in scope`,
      points: cohortStats.map((s) => ({
        label: s.cohort.name.length > 18 ? `${s.cohort.name.slice(0, 16)}…` : s.cohort.name,
        fullName: `${s.cohort.name} (${s.cohort.code})`,
        registered: s.enrolledCount,
        attended: s.attendedLearnersCount,
        ratePct: s.attendanceRate,
      })),
    },
    {
      id: 'attendance_status',
      kind: 'vertical_bar',
      title: 'Attendance Status Breakdown',
      subtitle: `${scopedRegisters.length} register entr${scopedRegisters.length === 1 ? 'y' : 'ies'}`,
      unitLabel: 'Entries',
      items: [
        { label: 'Present', value: presentTotal, color: '#059669' },
        { label: 'Late', value: lateTotal, color: '#d97706' },
        { label: 'Absent', value: absentTotal, color: '#e11d48' },
        { label: 'Excused', value: excusedTotal, color: '#4f46e5' },
      ],
    },
    {
      id: 'understanding_distribution',
      kind: 'vertical_bar',
      title: 'Learner Understanding Distribution',
      subtitle: `${ratedCount} rated reflections (${masteryPct}% mastery)`,
      unitLabel: 'Responses',
      items: [
        { label: 'Excellent', value: excellentCount, color: '#0f766e' },
        { label: 'Good', value: goodCount, color: '#2563eb' },
        { label: 'Fair', value: fairCount, color: '#d97706' },
        { label: 'Needs Support', value: needsSupportCount, color: '#e11d48' },
      ],
    },
    {
      id: 'learning_areas',
      kind: 'horizontal_bar',
      title: 'Learning Areas Covered (by Session Logs)',
      subtitle: `${areas.length} learning area${areas.length === 1 ? '' : 's'} · ${distinctTopics.size} distinct topics`,
      unitLabel: 'Logs',
      items: areas.slice(0, 10).map((a, idx) => ({
        label: a.areaTitle,
        value: a.entries,
        color: idx % 2 === 0 ? '#0f766e' : '#2563eb',
        secondaryNote: `${a.topics.length} topics · ${a.masteryPct}% mastery`,
      })),
    },
    {
      id: 'education_levels',
      kind: 'vertical_bar',
      title: 'Enrollment by Education Level',
      subtitle: `${scopedLearners.length} learners · ${gender.male} Male · ${gender.female} Female`,
      unitLabel: 'Learners',
      items: EDUCATION_LEVEL_BANDS.map((band) => ({
        label: band.label,
        value: levelCounts[band.key] || 0,
        color:
          band.key === 'playgroup'
            ? '#db2777'
            : band.key === 'lower_primary'
            ? '#d97706'
            : band.key === 'upper_primary'
            ? '#059669'
            : band.key === 'junior_school'
            ? '#2563eb'
            : '#4f46e5',
        secondaryNote: band.shortRange,
      })),
    },
    {
      id: 'participating_schools',
      kind: 'horizontal_bar',
      title: 'Top Participating Schools Share',
      subtitle: `${schoolClusters.length} distinct school${schoolClusters.length === 1 ? '' : 's'} represented`,
      unitLabel: 'Learners',
      items: schoolClusters.slice(0, 8).map((c, idx) => ({
        label: c.canonicalName,
        value: c.totalCount,
        color: ['#0f766e', '#0284c7', '#2563eb', '#4f46e5', '#7c3aed', '#d97706', '#059669', '#0d9488'][idx % 8],
        secondaryNote: `${c.percentage}% share`,
      })),
    },
    {
      id: 'bootcamp_reactions',
      kind: 'vertical_bar',
      title: 'Student Bootcamp Experience Ratings',
      subtitle: `${scopedReactions.length} questionnaire submission${scopedReactions.length === 1 ? '' : 's'}`,
      unitLabel: 'Students',
      items: BOOTCAMP_RATING_OPTIONS.map((opt) => ({
        label: opt.label,
        value: scopedReactions.filter((r) => r.bootcampRating === opt.value).length,
        color:
          opt.value === 'amazing'
            ? '#059669'
            : opt.value === 'very_good'
            ? '#0f766e'
            : opt.value === 'good'
            ? '#2563eb'
            : opt.value === 'fair'
            ? '#d97706'
            : '#e11d48',
      })),
    },
  ];

  // Insights & recommendations grounded strictly in real metrics
  const insights: string[] = [
    `Scope covers ${scopedCohorts.length} cohort${scopedCohorts.length === 1 ? '' : 's'} with ${scopedLearners.length} enrolled learners (${gender.male} Male, ${gender.female} Female) across ${schoolClusters.length} participating school${schoolClusters.length === 1 ? '' : 's'}.`,
    `Overall unique learner attendance stands at ${uniqueAttendedLearners.size}/${denom} (${attendanceRatePct}%) across ${distinctDates.size} logged session day${distinctDates.size === 1 ? '' : 's'} (${scopedRegisters.length} total register entries).`,
    `Curriculum coverage spans ${areas.length} learning area${areas.length === 1 ? '' : 's'} and ${distinctTopics.size} distinct topic${distinctTopics.size === 1 ? '' : 's'}.`,
  ];
  if (ratedCount > 0) {
    insights.push(
      `Out of ${ratedCount} rated understanding reflections, ${masteryPct}% indicate mastery (Excellent or Good), while ${supportNeedPct}% (${fairCount + needsSupportCount}) indicate Fair or Needs Support.`
    );
  }
  const topSupportArea = [...areas]
    .filter((a) => a.fair + a.needsSupport > 0)
    .sort((a, b) => b.needsSupport * 2 + b.fair - (a.needsSupport * 2 + a.fair))[0];
  if (topSupportArea) {
    insights.push(
      `Highest support demand appears in "${topSupportArea.areaTitle}" with ${topSupportArea.needsSupport + topSupportArea.fair} flagged entries (${topSupportArea.supportPct}% of rated sessions).`
    );
  }

  const recommendations: string[] = [];
  if (supportLearners.length > 0) {
    recommendations.push(
      `Prioritize targeted revision support for the ${supportLearners.length} learner${supportLearners.length === 1 ? '' : 's'} with Fair or Needs-Support ratings.`
    );
  }
  if (topSupportArea) {
    recommendations.push(
      `Revisit practical exercises in "${topSupportArea.areaTitle}" during upcoming revision clinics before advancing to dependent modules.`
    );
  }
  if (attendanceRatePct < 80 && denom > 0) {
    recommendations.push(
      `Follow up with unrecorded or frequently absent learners to raise overall attendance above the 80% benchmark.`
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      'Maintain daily session logging and learner understanding reflections to preserve full academic reporting visibility.'
    );
  }

  const kpi: VisualReportKpiSummary = {
    scopeLabel,
    periodLabel,
    totalLearners: scopedLearners.length,
    maleCount: gender.male,
    femaleCount: gender.female,
    totalCohorts: scopedCohorts.length,
    activeCohorts: scopedCohorts.filter((c) => c.status === 'active').length,
    distinctSchools: schoolClusters.length,
    totalRegisterEntries: scopedRegisters.length,
    attendanceRatePct,
    studentReactionsCount: scopedReactions.length,
  };

  return {
    scope,
    scopeLabel,
    periodLabel,
    generatedDate: today,
    scopedCohorts,
    scopedLearners,
    scopedRegisters,
    scopedReactions,
    kpi,
    masteryPct,
    supportNeedPct,
    ratedCount,
    excellentCount,
    goodCount,
    fairCount,
    needsSupportCount,
    distinctTopicsCount: distinctTopics.size,
    distinctSessionsCount: distinctDates.size,
    areas,
    supportLearners,
    learnerMatrix,
    chartSpecs,
    insights,
    recommendations,
    cohortStats,
    schoolClusters,
  };
}

function drawPdfHeader(
  doc: jsPDF,
  title: string,
  subtitle: string,
  logoDataUrl: string | null
): number {
  const w = doc.internal.pageSize.getWidth();
  const right = w - 14;
  doc.setFillColor(15, 118, 110);
  doc.rect(0, 0, w, 6, 'F');
  doc.setFillColor(30, 58, 138);
  doc.rect(0, 6, w, 2, 'F');

  if (logoDataUrl) {
    doc.addImage(logoDataUrl, 'PNG', 14, 10, 14, 14);
  }
  const textX = logoDataUrl ? 32 : 14;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text('SANGURUR COMPREHENSIVE SCHOOL  —  COMPREHENSIVE ANALYTICS REPORT', textX, 15.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  doc.text(subtitle, textX, 21.5);
  doc.text(
    `Generated: ${new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })} (EAT)`,
    right,
    21.5,
    { align: 'right' }
  );

  doc.setDrawColor(203, 213, 225);
  doc.line(14, 26, right, 26);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(title, 14, 32.5);
  return 36.5;
}

function drawPdfFooter(doc: jsPDF) {
  const totalPages = (doc as any).internal.getNumberOfPages();
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.line(14, h - 10.5, w - 14, h - 10.5);
    doc.setFontSize(7.4);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Sangurur Comprehensive School • Think, Code, Change the World • Comprehensive Analytics Dossier (SDLR)',
      14,
      h - 5.5
    );
    doc.text(`Page ${i} of ${totalPages}`, w - 14, h - 5.5, { align: 'right' });
  }
}

export async function generateComprehensiveAnalyticsPDF(
  input: ComprehensiveReportInput,
  filenameBase?: string
) {
  const sections = input.sections || DEFAULT_COMPREHENSIVE_SECTIONS;

  // Delegate April → August scope directly to the dedicated comparative exporter
  if (input.scope === 'april_august') {
    const comp = computeAprilAugustComparativeReport({
      cohorts: input.cohorts,
      cohortLevels: input.cohortLevels,
      cohortClasses: input.cohortClasses,
      weeklyTimetables: input.weeklyTimetables,
      learners: input.learners,
      registers: input.registers,
      studentReactions: input.studentReactions,
    });
    await generateAprilAugustComparativePDF(
      comp,
      filenameBase || `SDLR_Comprehensive_April_to_August_${getNairobiTodayIso()}`
    );
    return;
  }

  const snap = buildComprehensiveAnalyticsSnapshot(input);
  const logoDataUrl = await getSchoolLogoDataUrl();
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let hasWrittenFirstPage = false;

  const startNewOrFirstPage = (title: string) => {
    if (hasWrittenFirstPage) doc.addPage('a4', 'landscape');
    hasWrittenFirstPage = true;
    return drawPdfHeader(
      doc,
      title,
      `Scope: ${snap.scopeLabel}  •  Period: ${snap.periodLabel}`,
      logoDataUrl
    );
  };

  // 1. Executive Summary
  if (sections.executiveSummary) {
    let y = startNewOrFirstPage('1. Executive Summary & Key Findings');
    autoTable(doc, {
      startY: y,
      head: [
        [
          'Enrolled Learners',
          'Male / Female',
          'Cohorts',
          'Schools',
          'Attendance %',
          'Learning Areas',
          'Topics Covered',
          'Mastery %',
          'Support Flags',
          'Reactions',
        ],
      ],
      body: [
        [
          snap.kpi.totalLearners,
          `${snap.kpi.maleCount} M / ${snap.kpi.femaleCount} F`,
          `${snap.kpi.totalCohorts} (${snap.kpi.activeCohorts} Act.)`,
          snap.kpi.distinctSchools,
          `${snap.kpi.attendanceRatePct}%`,
          snap.areas.length,
          snap.distinctTopicsCount,
          snap.ratedCount > 0 ? `${snap.masteryPct}%` : '—',
          snap.supportLearners.length,
          snap.kpi.studentReactionsCount,
        ],
      ],
      theme: 'grid',
      headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: 'bold' },
      styles: { fontSize: 7.8, cellPadding: 2.2, halign: 'center' },
      margin: { left: 14, right: 14 },
    });

    y = ((doc as any).lastAutoTable?.finalY || y + 20) + 5;
    autoTable(doc, {
      startY: y,
      head: [['Cohort', 'Code', 'Enrolled', 'Attended', 'Attendance %', 'Session Days', 'Log Entries']],
      body:
        snap.cohortStats.length > 0
          ? snap.cohortStats.map((s) => [
              s.cohort.name,
              s.cohort.code,
              s.enrolledCount,
              s.attendedLearnersCount,
              `${s.attendanceRate}%`,
              s.distinctDatesCount,
              s.totalEntriesCount,
            ])
          : [['No cohorts available', '—', 0, 0, '0%', 0, 0]],
      theme: 'grid',
      headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
      styles: { fontSize: 7.8, cellPadding: 2 },
      columnStyles: { 2: { halign: 'center' }, 3: { halign: 'center' }, 4: { halign: 'center' }, 5: { halign: 'center' }, 6: { halign: 'center' } },
      margin: { left: 14, right: 14 },
    });

    y = ((doc as any).lastAutoTable?.finalY || y + 36) + 7;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Key Analytical Findings', 14, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    snap.insights.forEach((line) => {
      const wrapped = doc.splitTextToSize(`• ${line}`, pageWidth - 28);
      doc.text(wrapped, 14, y);
      y += wrapped.length * 3.9 + 1;
    });

    y += 3;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Recommended Action Plan', 14, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    snap.recommendations.forEach((line) => {
      const wrapped = doc.splitTextToSize(`• ${line}`, pageWidth - 28);
      doc.text(wrapped, 14, y);
      y += wrapped.length * 3.9 + 1;
    });
  }

  // 2. Attendance Trend & Cohort Comparison Charts
  if (sections.attendanceCharts) {
    const y = startNewOrFirstPage('Attendance Trends & Cohort Comparison Visuals');
    const halfW = (pageWidth - 34) / 2;
    const imgH = halfW * (880 / 1600);
    const trendSpec = snap.chartSpecs.find((c) => c.id === 'daily_trend');
    const statusSpec = snap.chartSpecs.find((c) => c.id === 'attendance_status');
    const cohortSpec = snap.chartSpecs.find((c) => c.id === 'cohort_comparison');

    if (trendSpec) {
      const fullW = pageWidth - 28;
      const topH = Math.min(78, fullW * (880 / 1600));
      const img = renderChartSpecToDataUrl(trendSpec, snap.scopeLabel);
      if (img) {
        doc.setDrawColor(226, 232, 240);
        doc.rect(14, y, fullW, topH);
        doc.addImage(img, 'PNG', 14, y, fullW, topH);
      }
      const row2Y = y + topH + 5;
      const row2H = Math.min(imgH, 74);
      if (statusSpec) {
        const sImg = renderChartSpecToDataUrl(statusSpec, snap.scopeLabel);
        if (sImg) {
          doc.rect(14, row2Y, halfW, row2H);
          doc.addImage(sImg, 'PNG', 14, row2Y, halfW, row2H);
        }
      }
      if (cohortSpec) {
        const cImg = renderChartSpecToDataUrl(cohortSpec, snap.scopeLabel);
        if (cImg) {
          doc.rect(14 + halfW + 6, row2Y, halfW, row2H);
          doc.addImage(cImg, 'PNG', 14 + halfW + 6, row2Y, halfW, row2H);
        }
      }
    }
  }

  // 3. Learning Areas & Topics Covered
  if (sections.learningAreas) {
    const y = startNewOrFirstPage('Learning Areas & Curriculum Topics Covered');
    const areaSpec = snap.chartSpecs.find((c) => c.id === 'learning_areas');
    const fullW = pageWidth - 28;
    const imgH = Math.min(76, fullW * (880 / 1600));
    if (areaSpec) {
      const aImg = renderChartSpecToDataUrl(areaSpec, snap.scopeLabel);
      if (aImg) {
        doc.setDrawColor(226, 232, 240);
        doc.rect(14, y, fullW, imgH);
        doc.addImage(aImg, 'PNG', 14, y, fullW, imgH);
      }
    }
    autoTable(doc, {
      startY: y + imgH + 4,
      head: [['Learning Area', 'Logs', 'Learners', 'Mastery %', 'Support %', 'Topics Covered']],
      body:
        snap.areas.length > 0
          ? snap.areas.map((a) => [
              a.areaTitle,
              a.entries,
              a.uniqueLearners,
              a.rated > 0 ? `${a.masteryPct}%` : '—',
              a.rated > 0 ? `${a.supportPct}%` : '—',
              a.topics.slice(0, 8).join('; ') || '—',
            ])
          : [['No learning areas recorded yet', 0, 0, '—', '—', '—']],
      theme: 'grid',
      headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
      styles: { fontSize: 7.4, cellPadding: 1.8 },
      columnStyles: {
        1: { halign: 'center' },
        2: { halign: 'center' },
        3: { halign: 'center' },
        4: { halign: 'center' },
        5: { cellWidth: 105 },
      },
      margin: { left: 14, right: 14, bottom: 15 },
    });
  }

  // 4. Understanding & Learners Needing Support
  if (sections.understandingAndSupport) {
    const y = startNewOrFirstPage('Understanding Analytics & Learners Needing Support');
    const uSpec = snap.chartSpecs.find((c) => c.id === 'understanding_distribution');
    const fullW = pageWidth - 28;
    const imgH = Math.min(72, fullW * (880 / 1600));
    if (uSpec) {
      const uImg = renderChartSpecToDataUrl(uSpec, snap.scopeLabel);
      if (uImg) {
        doc.setDrawColor(226, 232, 240);
        doc.rect(14, y, fullW, imgH);
        doc.addImage(uImg, 'PNG', 14, y, fullW, imgH);
      }
    }
    autoTable(doc, {
      startY: y + imgH + 4,
      head: [['Learner Name', 'ID', 'Grade', 'School', 'Needs Support', 'Fair', 'Affected Areas', 'Difficulty Note']],
      body:
        snap.supportLearners.length > 0
          ? snap.supportLearners.slice(0, 35).map((s) => [
              s.fullName,
              s.digitalId,
              s.grade,
              s.schoolName,
              s.needsSupportCount,
              s.fairCount,
              s.areas.slice(0, 3).join(', ') || '—',
              s.difficultyNote,
            ])
          : [['No learners flagged for extra support', '—', '—', '—', 0, 0, '—', '—']],
      theme: 'grid',
      headStyles: { fillColor: [190, 18, 60], textColor: [255, 255, 255], fontStyle: 'bold' },
      styles: { fontSize: 7.2, cellPadding: 1.7 },
      columnStyles: {
        4: { halign: 'center', fontStyle: 'bold' },
        5: { halign: 'center' },
        7: { cellWidth: 64 },
      },
      margin: { left: 14, right: 14, bottom: 15 },
    });
  }

  // 5. Demographics & Participating Schools
  if (sections.demographicsAndSchools) {
    const y = startNewOrFirstPage('Demographics & Participating Schools Analysis');
    const halfW = (pageWidth - 34) / 2;
    const imgH = Math.min(82, halfW * (880 / 1600));
    const eduSpec = snap.chartSpecs.find((c) => c.id === 'education_levels');
    const schSpec = snap.chartSpecs.find((c) => c.id === 'participating_schools');
    if (eduSpec) {
      const eImg = renderChartSpecToDataUrl(eduSpec, snap.scopeLabel);
      if (eImg) {
        doc.setDrawColor(226, 232, 240);
        doc.rect(14, y, halfW, imgH);
        doc.addImage(eImg, 'PNG', 14, y, halfW, imgH);
      }
    }
    if (schSpec) {
      const scImg = renderChartSpecToDataUrl(schSpec, snap.scopeLabel);
      if (scImg) {
        doc.setDrawColor(226, 232, 240);
        doc.rect(14 + halfW + 6, y, halfW, imgH);
        doc.addImage(scImg, 'PNG', 14 + halfW + 6, y, halfW, imgH);
      }
    }
    autoTable(doc, {
      startY: y + imgH + 5,
      head: [['School Name', 'Learners Enrolled', 'Share (%)']],
      body:
        snap.schoolClusters.length > 0
          ? snap.schoolClusters.slice(0, 12).map((c) => [c.canonicalName, c.totalCount, `${c.percentage}%`])
          : [['No school data available', 0, '0%']],
      theme: 'grid',
      headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: 'bold' },
      styles: { fontSize: 7.8, cellPadding: 2 },
      columnStyles: { 1: { halign: 'center' }, 2: { halign: 'center' } },
      margin: { left: 14, right: 14, bottom: 15 },
    });
  }

  // 6. Student Bootcamp Reactions
  if (sections.studentReactions) {
    const y = startNewOrFirstPage('Student Bootcamp Questionnaire Reactions');
    const rSpec = snap.chartSpecs.find((c) => c.id === 'bootcamp_reactions');
    const fullW = pageWidth - 28;
    const imgH = Math.min(72, fullW * (880 / 1600));
    if (rSpec) {
      const rImg = renderChartSpecToDataUrl(rSpec, snap.scopeLabel);
      if (rImg) {
        doc.setDrawColor(226, 232, 240);
        doc.rect(14, y, fullW, imgH);
        doc.addImage(rImg, 'PNG', 14, y, fullW, imgH);
      }
    }
    autoTable(doc, {
      startY: y + imgH + 4,
      head: [['Learner Name', 'Grade & Age', 'School', 'Rating', 'How Bootcamp Was', 'How Learner Felt']],
      body:
        snap.scopedReactions.length > 0
          ? snap.scopedReactions.slice(0, 30).map((r) => [
              r.fullName,
              `${r.grade} · ${r.age} yrs`,
              r.schoolName,
              BOOTCAMP_RATING_OPTIONS.find((o) => o.value === r.bootcampRating)?.label || r.bootcampRating,
              (r.howBootcampWas || '').slice(0, 120),
              (r.howLearnerFelt || '').slice(0, 120),
            ])
          : [['No student questionnaire reactions submitted yet', '—', '—', '—', '—', '—']],
      theme: 'grid',
      headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
      styles: { fontSize: 7.2, cellPadding: 1.7 },
      margin: { left: 14, right: 14, bottom: 15 },
    });
  }

  // 7. Complete Learner Roster & Performance Matrix
  if (sections.learnerMatrix) {
    const y = startNewOrFirstPage('Complete Learner Attendance & Performance Matrix');
    autoTable(doc, {
      startY: y,
      head: [['#', 'Full Name', 'ID', 'Gender', 'Level / Grade', 'School', 'Cohorts', 'Attended', 'Rate %', 'Topics', 'Understanding']],
      body:
        snap.learnerMatrix.length > 0
          ? snap.learnerMatrix.map((l, idx) => [
              idx + 1,
              l.fullName,
              l.digitalId,
              l.gender === '—' ? '—' : l.gender[0],
              `${l.level} (${l.grade})`,
              l.schoolName,
              l.cohortsLabel,
              l.totalEntries > 0 ? `${l.presentOrLate}/${l.totalEntries}` : '—',
              l.totalEntries > 0 ? `${l.attendancePct}%` : '—',
              l.topicsCount,
              l.latestUnderstanding,
            ])
          : [['—', 'No learner records available', '—', '—', '—', '—', '—', '—', '—', 0, '—']],
      theme: 'grid',
      headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: 'bold' },
      styles: { fontSize: 6.8, cellPadding: 1.5 },
      columnStyles: {
        0: { halign: 'center', cellWidth: 8 },
        3: { halign: 'center', cellWidth: 10 },
        7: { halign: 'center' },
        8: { halign: 'center' },
        9: { halign: 'center' },
      },
      margin: { left: 14, right: 14, bottom: 15 },
    });
  }

  if (!hasWrittenFirstPage) {
    startNewOrFirstPage('Comprehensive Analytics Report');
    doc.setFontSize(10);
    doc.text('Select at least one report section to include analytics content.', 14, 50);
  }

  drawPdfFooter(doc);
  const safeName = (filenameBase || `SDLR_Comprehensive_Report_${snap.generatedDate}`).replace(
    /[^a-zA-Z0-9_-]+/g,
    '_'
  );
  doc.save(`${safeName}.pdf`);
}

export async function exportComprehensiveAnalyticsToExcel(
  input: ComprehensiveReportInput,
  filenameBase?: string
) {
  if (input.scope === 'april_august') {
    const comp = computeAprilAugustComparativeReport({
      cohorts: input.cohorts,
      cohortLevels: input.cohortLevels,
      cohortClasses: input.cohortClasses,
      weeklyTimetables: input.weeklyTimetables,
      learners: input.learners,
      registers: input.registers,
      studentReactions: input.studentReactions,
    });
    await exportAprilAugustComparativeToExcel(
      comp,
      filenameBase || `SDLR_Comprehensive_April_to_August_${getNairobiTodayIso()}`
    );
    return;
  }

  const snap = buildComprehensiveAnalyticsSnapshot(input);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Sangurur Comprehensive School - SDLR';
  wb.created = new Date();

  const styleHead = (row: ExcelJS.Row, hex = '0F766E') => {
    row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hex } };
    row.height = 22;
  };

  // Sheet 1: Executive Summary
  const s1 = wb.addWorksheet('Executive Summary');
  s1.addRow(['Sangurur Comprehensive School — Comprehensive Analytics Report']).font = {
    bold: true,
    size: 14,
  };
  s1.addRow([`Scope: ${snap.scopeLabel} | Period: ${snap.periodLabel}`]);
  s1.addRow([]);
  const h1 = s1.addRow(['Metric', 'Value']);
  styleHead(h1, '1E3A8A');
  [
    ['Enrolled Learners', snap.kpi.totalLearners],
    ['Male / Female', `${snap.kpi.maleCount} M / ${snap.kpi.femaleCount} F`],
    ['Cohorts (Active)', `${snap.kpi.totalCohorts} (${snap.kpi.activeCohorts})`],
    ['Participating Schools', snap.kpi.distinctSchools],
    ['Attendance Rate (%)', `${snap.kpi.attendanceRatePct}%`],
    ['Total Register Entries', snap.kpi.totalRegisterEntries],
    ['Distinct Session Days', snap.distinctSessionsCount],
    ['Learning Areas Covered', snap.areas.length],
    ['Distinct Topics Covered', snap.distinctTopicsCount],
    ['Mastery Rate (Exc+Good)', snap.ratedCount > 0 ? `${snap.masteryPct}%` : '—'],
    ['Support Need Rate (Fair+Support)', snap.ratedCount > 0 ? `${snap.supportNeedPct}%` : '—'],
    ['Learners Flagged for Support', snap.supportLearners.length],
    ['Student Reactions Submitted', snap.kpi.studentReactionsCount],
  ].forEach((r) => s1.addRow(r));
  s1.addRow([]);
  s1.addRow(['Key Findings']).font = { bold: true };
  snap.insights.forEach((line) => s1.addRow([line]));
  s1.addRow([]);
  s1.addRow(['Recommendations']).font = { bold: true };
  snap.recommendations.forEach((line) => s1.addRow([line]));
  s1.columns = [{ width: 34 }, { width: 36 }];

  // Sheet 2: Cohort Stats
  const s2 = wb.addWorksheet('Cohort Breakdown');
  styleHead(
    s2.addRow(['Cohort Name', 'Code', 'Enrolled', 'Attended', 'Attendance %', 'Session Days', 'Log Entries']),
    '0F766E'
  );
  snap.cohortStats.forEach((s) =>
    s2.addRow([
      s.cohort.name,
      s.cohort.code,
      s.enrolledCount,
      s.attendedLearnersCount,
      `${s.attendanceRate}%`,
      s.distinctDatesCount,
      s.totalEntriesCount,
    ])
  );
  s2.columns = [{ width: 30 }, { width: 16 }, { width: 12 }, { width: 12 }, { width: 14 }, { width: 14 }, { width: 14 }];

  // Sheet 3: Learning Areas
  const s3 = wb.addWorksheet('Learning Areas');
  styleHead(
    s3.addRow(['Learning Area', 'Logs', 'Learners', 'Excellent', 'Good', 'Fair', 'Needs Support', 'Mastery %', 'Support %', 'Topics']),
    '0F766E'
  );
  snap.areas.forEach((a) =>
    s3.addRow([
      a.areaTitle,
      a.entries,
      a.uniqueLearners,
      a.excellent,
      a.good,
      a.fair,
      a.needsSupport,
      a.rated > 0 ? `${a.masteryPct}%` : '—',
      a.rated > 0 ? `${a.supportPct}%` : '—',
      a.topics.join('; '),
    ])
  );
  s3.columns = [
    { width: 28 },
    { width: 10 },
    { width: 12 },
    { width: 11 },
    { width: 10 },
    { width: 10 },
    { width: 14 },
    { width: 12 },
    { width: 12 },
    { width: 46 },
  ];

  // Sheet 4: Learners Needing Support
  const s4 = wb.addWorksheet('Support Needed');
  styleHead(
    s4.addRow(['Learner Name', 'Digital ID', 'Grade', 'School', 'Needs Support', 'Fair', 'Total Flags', 'Affected Areas', 'Difficulty Note']),
    'BE123C'
  );
  snap.supportLearners.forEach((l) =>
    s4.addRow([
      l.fullName,
      l.digitalId,
      l.grade,
      l.schoolName,
      l.needsSupportCount,
      l.fairCount,
      l.totalFlags,
      l.areas.join('; '),
      l.difficultyNote,
    ])
  );
  s4.columns = [{ width: 26 }, { width: 18 }, { width: 12 }, { width: 24 }, { width: 14 }, { width: 10 }, { width: 12 }, { width: 28 }, { width: 34 }];

  // Sheet 5: Learner Matrix
  const s5 = wb.addWorksheet('Learner Matrix');
  styleHead(
    s5.addRow(['Full Name', 'Digital ID', 'Gender', 'Grade', 'Level', 'School', 'Cohorts', 'Attended', 'Total Logs', 'Attendance %', 'Topics', 'Understanding', 'Support Flags']),
    '1E3A8A'
  );
  snap.learnerMatrix.forEach((l) =>
    s5.addRow([
      l.fullName,
      l.digitalId,
      l.gender,
      l.grade,
      l.level,
      l.schoolName,
      l.cohortsLabel,
      l.presentOrLate,
      l.totalEntries,
      `${l.attendancePct}%`,
      l.topicsCount,
      l.latestUnderstanding,
      l.supportFlags,
    ])
  );
  s5.columns.forEach((col, i) => {
    col.width = i === 0 || i === 5 ? 26 : 15;
  });

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeName = (filenameBase || `SDLR_Comprehensive_Report_${snap.generatedDate}`).replace(
    /[^a-zA-Z0-9_-]+/g,
    '_'
  );
  link.href = url;
  link.download = `${safeName}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportComprehensiveAnalyticsToCSV(
  input: ComprehensiveReportInput,
  filenameBase?: string
) {
  if (input.scope === 'april_august') {
    const comp = computeAprilAugustComparativeReport({
      cohorts: input.cohorts,
      cohortLevels: input.cohortLevels,
      cohortClasses: input.cohortClasses,
      weeklyTimetables: input.weeklyTimetables,
      learners: input.learners,
      registers: input.registers,
      studentReactions: input.studentReactions,
    });
    exportAprilAugustComparativeToCSV(
      comp,
      filenameBase || `SDLR_Comprehensive_April_to_August_${getNairobiTodayIso()}`
    );
    return;
  }

  const snap = buildComprehensiveAnalyticsSnapshot(input);
  const esc = (v: string | number | null | undefined) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const headers = [
    'Full Name',
    'Digital ID',
    'Gender',
    'Grade',
    'Level',
    'School',
    'Cohorts',
    'Present/Late',
    'Total Logs',
    'Attendance %',
    'Topics Covered',
    'Latest Understanding',
    'Support Flags',
  ];
  const rows = snap.learnerMatrix.map((l) => [
    l.fullName,
    l.digitalId,
    l.gender,
    l.grade,
    l.level,
    l.schoolName,
    l.cohortsLabel,
    l.presentOrLate,
    l.totalEntries,
    `${l.attendancePct}%`,
    l.topicsCount,
    l.latestUnderstanding,
    l.supportFlags,
  ]);
  const csv = [headers, ...rows].map((row) => row.map(esc).join(',')).join('\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeName = (filenameBase || `SDLR_Comprehensive_Report_${snap.generatedDate}`).replace(
    /[^a-zA-Z0-9_-]+/g,
    '_'
  );
  link.href = url;
  link.download = `${safeName}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
