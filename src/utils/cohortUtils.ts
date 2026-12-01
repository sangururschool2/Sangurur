import { Cohort, DailyRegister, Learner } from '../types';

export interface HolidayCohortPreset {
  key: 'april' | 'august' | 'nov_dec';
  label: string;
  name: string;
  code: string;
  programme: string;
  description: string;
  learningLevel: string;
  startDate: string;
  endDate: string;
  programmeTerm: string;
}

export const HOLIDAY_COHORT_PRESETS: HolidayCohortPreset[] = [
  {
    key: 'april',
    label: 'April Holiday',
    name: 'April Holiday Bootcamp',
    code: 'APR-HOL-2026',
    programme: 'Holiday Coding & Digital Literacy Bootcamp',
    description:
      'April school holiday intensive coding, digital literacy, and CBC computing register cohort.',
    learningLevel: 'Mixed Holiday Track',
    startDate: '2026-04-06',
    endDate: '2026-04-24',
    programmeTerm: 'April Holiday 2026',
  },
  {
    key: 'august',
    label: 'August Holiday',
    name: 'August Holiday Bootcamp',
    code: 'AUG-HOL-2026',
    programme: 'Holiday Coding & Digital Literacy Bootcamp',
    description:
      'August school holiday intensive coding, robotics/Arduino, AI literacy, and CBC computing cohort.',
    learningLevel: 'Mixed Holiday Track',
    startDate: '2026-08-03',
    endDate: '2026-08-28',
    programmeTerm: 'August Holiday 2026',
  },
  {
    key: 'nov_dec',
    label: 'Nov/Dec Holiday',
    name: 'Nov/Dec Holiday Bootcamp',
    code: 'NOV-HOL-2026',
    programme: 'Holiday Coding & Digital Literacy Bootcamp',
    description:
      'November/December long holiday digital skills, programming, cloud & capstone showcase cohort.',
    learningLevel: 'Mixed Holiday Track',
    startDate: '2026-11-02',
    endDate: '2026-12-11',
    programmeTerm: 'Nov/Dec Holiday 2026',
  },
];

export function matchesHolidayKeyword(cohort: Cohort, keyword: 'april' | 'august' | 'nov_dec'): boolean {
  const hay = `${cohort.name || ''} ${cohort.code || ''} ${cohort.description || ''}`.toLowerCase();
  if (keyword === 'april') {
    return /\bapril\b|\bapr\b|apr[-_ ]?hol/i.test(hay) || (cohort.startDate || '').includes('-04-');
  }
  if (keyword === 'august') {
    return /\baugust\b|\baug\b|aug[-_ ]?hol/i.test(hay) || (cohort.startDate || '').includes('-08-');
  }
  return (
    /\bnov(?:ember)?\b|\bdec(?:ember)?\b|nov[-_ ]?dec|nov[-_ ]?hol/i.test(hay) ||
    (cohort.startDate || '').includes('-11-') ||
    (cohort.startDate || '').includes('-12-')
  );
}

export function isPreviousHolidayCohort(cohort: Cohort): boolean {
  return matchesHolidayKeyword(cohort, 'april') || matchesHolidayKeyword(cohort, 'august');
}

export function resolveHistoricalCohortDate(cohort: Cohort, nairobiToday: string): string {
  const candidates = [cohort.endDate, cohort.startDate];
  for (const dt of candidates) {
    if (dt && /^\d{4}-\d{2}-\d{2}$/.test(dt) && dt <= nairobiToday) {
      return dt;
    }
  }
  if (matchesHolidayKeyword(cohort, 'april')) {
    const yr = nairobiToday.slice(0, 4);
    const fallback = `${yr}-04-24`;
    return fallback <= nairobiToday ? fallback : nairobiToday;
  }
  if (matchesHolidayKeyword(cohort, 'august')) {
    const yr = nairobiToday.slice(0, 4);
    const fallback = `${yr}-08-28`;
    return fallback <= nairobiToday ? fallback : nairobiToday;
  }
  return nairobiToday;
}

export function inferHolidayTermForCohort(cohort: Pick<Cohort, 'name' | 'code' | 'description' | 'startDate'>): string {
  const hay = `${cohort.name || ''} ${cohort.code || ''} ${cohort.description || ''}`.toLowerCase();
  if (/\bapril\b|\bapr\b/i.test(hay) || (cohort.startDate || '').includes('-04-')) {
    return 'April Holiday 2026';
  }
  if (/\baugust\b|\baug\b/i.test(hay) || (cohort.startDate || '').includes('-08-')) {
    return 'August Holiday 2026';
  }
  return 'Nov/Dec Holiday 2026';
}

function getCohortSortTimestamp(cohort: Cohort): string {
  if (cohort.startDate && /^\d{4}-\d{2}-\d{2}$/.test(cohort.startDate)) {
    return cohort.startDate;
  }
  if (matchesHolidayKeyword(cohort, 'april')) return '2026-04-01';
  if (matchesHolidayKeyword(cohort, 'august')) return '2026-08-01';
  if (matchesHolidayKeyword(cohort, 'nov_dec')) return '2026-11-01';
  return (cohort.createdAt || '').slice(0, 10) || '9999-12-31';
}

export function sortCohortsChronologically(cohorts: Cohort[]): Cohort[] {
  return [...cohorts].sort((a, b) => {
    const da = getCohortSortTimestamp(a);
    const db = getCohortSortTimestamp(b);
    if (da !== db) return da.localeCompare(db);
    return (a.name || '').localeCompare(b.name || '');
  });
}

export function isLearnerInCohort(learner: Learner, cohort: Cohort): boolean {
  const ids = (learner.assignedCohortIds || [])
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean);
  if (ids.length === 0) return false;
  const targetId = String(cohort.id || '').trim().toLowerCase();
  const targetCode = String(cohort.code || '').trim().toLowerCase();
  const targetName = String(cohort.name || '').trim().toLowerCase();
  return (
    (Boolean(targetId) && ids.includes(targetId)) ||
    (Boolean(targetCode) && ids.includes(targetCode)) ||
    (Boolean(targetName) && ids.includes(targetName))
  );
}

export function doesRegisterBelongToCohort(reg: DailyRegister, cohort: Cohort): boolean {
  return (
    reg.cohortId === cohort.id ||
    (Boolean(cohort.code) && Boolean(reg.cohortCode) && reg.cohortCode.toUpperCase() === cohort.code.toUpperCase())
  );
}

export interface CohortAttendanceSummary {
  cohort: Cohort;
  enrolledCount: number;
  attendedLearnersCount: number;
  presentLearnersCount: number;
  lateLearnersCount: number;
  presentOrLateEntriesCount: number;
  absentEntriesCount: number;
  excusedEntriesCount: number;
  totalEntriesCount: number;
  verifiedEntriesCount: number;
  distinctDatesCount: number;
  attendanceRate: number;
  latestDate: string | null;
}

export function computeCohortAttendanceStats(
  cohorts: Cohort[],
  learners: Learner[],
  registers: DailyRegister[]
): CohortAttendanceSummary[] {
  const ordered = sortCohortsChronologically(cohorts);

  return ordered.map((cohort) => {
    const cohortLearners = learners.filter((l) => isLearnerInCohort(l, cohort));
    const cohortRegisters = registers.filter((r) => doesRegisterBelongToCohort(r, cohort));

    const attendedLearnerIds = new Set<string>();
    const presentLearnerIds = new Set<string>();
    const lateLearnerIds = new Set<string>();
    const distinctDates = new Set<string>();

    let presentOrLateEntriesCount = 0;
    let absentEntriesCount = 0;
    let excusedEntriesCount = 0;
    let verifiedEntriesCount = 0;
    let latestDate: string | null = null;

    cohortRegisters.forEach((r) => {
      if (r.date) {
        distinctDates.add(r.date);
        if (!latestDate || r.date > latestDate) latestDate = r.date;
      }
      if (r.verificationStatus === 'verified' || r.verificationStatus === 'corrected') {
        verifiedEntriesCount += 1;
      }
      const learnerKey = r.learnerDocId || r.learnerId;
      if (r.status === 'present') {
        presentOrLateEntriesCount += 1;
        if (learnerKey) {
          attendedLearnerIds.add(learnerKey);
          presentLearnerIds.add(learnerKey);
        }
      } else if (r.status === 'late') {
        presentOrLateEntriesCount += 1;
        if (learnerKey) {
          attendedLearnerIds.add(learnerKey);
          lateLearnerIds.add(learnerKey);
        }
      } else if (r.status === 'absent') {
        absentEntriesCount += 1;
      } else if (r.status === 'excused') {
        excusedEntriesCount += 1;
      }
    });

    const enrolledCount = cohortLearners.length;
    const attendedLearnersCount = attendedLearnerIds.size;
    const denominator = enrolledCount > 0 ? enrolledCount : attendedLearnersCount;
    const attendanceRate =
      denominator > 0 ? Math.min(100, Math.round((attendedLearnersCount / denominator) * 100)) : 0;

    return {
      cohort,
      enrolledCount,
      attendedLearnersCount,
      presentLearnersCount: presentLearnerIds.size,
      lateLearnersCount: lateLearnerIds.size,
      presentOrLateEntriesCount,
      absentEntriesCount,
      excusedEntriesCount,
      totalEntriesCount: cohortRegisters.length,
      verifiedEntriesCount,
      distinctDatesCount: distinctDates.size,
      attendanceRate,
      latestDate,
    };
  });
}

export function pickDefaultComparisonPair(
  summaries: CohortAttendanceSummary[]
): { baselineId: string; comparisonId: string } {
  if (summaries.length === 0) return { baselineId: '', comparisonId: '' };
  if (summaries.length === 1) return { baselineId: summaries[0].cohort.id, comparisonId: '' };

  const aprilCohort = summaries.find((s) => matchesHolidayKeyword(s.cohort, 'april'));
  const augustCohort = summaries.find((s) => matchesHolidayKeyword(s.cohort, 'august'));

  if (aprilCohort && augustCohort && aprilCohort.cohort.id !== augustCohort.cohort.id) {
    return {
      baselineId: aprilCohort.cohort.id,
      comparisonId: augustCohort.cohort.id,
    };
  }

  return {
    baselineId: summaries[0].cohort.id,
    comparisonId: summaries[summaries.length - 1].cohort.id,
  };
}

export interface CohortComparisonResult {
  baseline: CohortAttendanceSummary;
  comparison: CohortAttendanceSummary;
  attendedDelta: number;
  attendedPctChange: number | null;
  enrolledDelta: number;
  entriesDelta: number;
  rateDelta: number;
  trend: 'increased' | 'decreased' | 'unchanged';
}

export function computeCohortComparison(
  baseline: CohortAttendanceSummary,
  comparison: CohortAttendanceSummary
): CohortComparisonResult {
  const attendedDelta = comparison.attendedLearnersCount - baseline.attendedLearnersCount;
  const enrolledDelta = comparison.enrolledCount - baseline.enrolledCount;
  const entriesDelta = comparison.presentOrLateEntriesCount - baseline.presentOrLateEntriesCount;
  const rateDelta = comparison.attendanceRate - baseline.attendanceRate;

  let attendedPctChange: number | null = null;
  if (baseline.attendedLearnersCount > 0) {
    attendedPctChange = Math.round((attendedDelta / baseline.attendedLearnersCount) * 100);
  } else if (comparison.attendedLearnersCount > 0) {
    attendedPctChange = 100;
  } else {
    attendedPctChange = 0;
  }

  const trend: 'increased' | 'decreased' | 'unchanged' =
    attendedDelta > 0 ? 'increased' : attendedDelta < 0 ? 'decreased' : 'unchanged';

  return {
    baseline,
    comparison,
    attendedDelta,
    attendedPctChange,
    enrolledDelta,
    entriesDelta,
    rateDelta,
    trend,
  };
}
