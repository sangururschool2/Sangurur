import { Cohort, DailyRegister, Learner, WeeklyTimetableEntry, classifyEducationLevel } from '../types';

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

export function getNairobiTodayIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const year = parts.find((p) => p.type === 'year')?.value || '2026';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

function shiftIsoYmd(baseYmd: string, daysDelta: number): string {
  const [y, m, d] = baseYmd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + daysDelta)).toISOString().slice(0, 10);
}

export interface CohortTrainingWindow {
  startDate: string | null;
  endDate: string | null;
  hasEnded: boolean;
  maxAllowedRegisterDate: string;
  defaultPreviousRegisterDate: string;
}

/**
 * Resolves the effective training start/end window for a cohort.
 * Ensures the 2026 holiday cohorts (including NOV/DEC/2026: 2026-11-02 to 2026-12-11)
 * enforce their historical end dates so learners cannot mark a "today" register after training ends.
 */
export function getCohortTrainingWindow(
  cohort: Pick<Cohort, 'name' | 'code' | 'description' | 'startDate' | 'endDate'>,
  referenceDateYmd?: string
): CohortTrainingWindow {
  const today =
    referenceDateYmd && /^\d{4}-\d{2}-\d{2}$/.test(referenceDateYmd)
      ? referenceDateYmd
      : getNairobiTodayIso();

  const validIso = (val?: string | null): string | null =>
    val && /^\d{4}-\d{2}-\d{2}$/.test(val.trim()) ? val.trim() : null;

  let startDate = validIso(cohort.startDate);
  let endDate = validIso(cohort.endDate);

  const metaText = `${cohort.name || ''} ${cohort.code || ''}`;
  const hasFutureYear = /\b202[7-9]\b|\b203\d\b/.test(metaText) || Boolean(startDate && startDate >= '2027-01-01');

  if (!hasFutureYear) {
    if (matchesHolidayKeyword(cohort as Cohort, 'april')) {
      if (!startDate) startDate = '2026-04-06';
      if (!endDate) endDate = '2026-04-24';
    } else if (matchesHolidayKeyword(cohort as Cohort, 'august')) {
      if (!startDate) startDate = '2026-08-03';
      if (!endDate) endDate = '2026-08-28';
    } else if (matchesHolidayKeyword(cohort as Cohort, 'nov_dec')) {
      if (!startDate) startDate = '2026-11-02';
      if (!endDate || endDate > '2026-12-11') endDate = '2026-12-11';
    }
  }

  const yesterday = shiftIsoYmd(today, -1);
  const hasEnded = Boolean(endDate && endDate < today);
  const maxAllowedRegisterDate =
    endDate && endDate < yesterday ? endDate : yesterday;

  let defaultPreviousRegisterDate: string;
  if (hasEnded && endDate) {
    defaultPreviousRegisterDate =
      endDate <= maxAllowedRegisterDate ? endDate : maxAllowedRegisterDate;
  } else if (startDate && yesterday < startDate) {
    defaultPreviousRegisterDate = maxAllowedRegisterDate;
  } else {
    defaultPreviousRegisterDate = yesterday <= maxAllowedRegisterDate ? yesterday : maxAllowedRegisterDate;
  }

  return {
    startDate,
    endDate,
    hasEnded,
    maxAllowedRegisterDate,
    defaultPreviousRegisterDate,
  };
}

export function isPreviousHolidayCohort(cohort: Cohort, referenceDateYmd?: string): boolean {
  if (matchesHolidayKeyword(cohort, 'april') || matchesHolidayKeyword(cohort, 'august')) {
    return true;
  }
  return getCohortTrainingWindow(cohort, referenceDateYmd).hasEnded;
}

export function resolveHistoricalCohortDate(cohort: Cohort, nairobiToday: string): string {
  const window = getCohortTrainingWindow(cohort, nairobiToday);
  const yesterday = shiftIsoYmd(nairobiToday, -1);
  if (window.endDate && window.endDate < nairobiToday) {
    return window.endDate;
  }
  if (window.startDate && window.startDate < nairobiToday) {
    return window.startDate <= yesterday ? yesterday : window.startDate;
  }
  if (matchesHolidayKeyword(cohort, 'april')) {
    const yr = nairobiToday.slice(0, 4);
    const fallback = `${yr}-04-24`;
    return fallback < nairobiToday ? fallback : yesterday;
  }
  if (matchesHolidayKeyword(cohort, 'august')) {
    const yr = nairobiToday.slice(0, 4);
    const fallback = `${yr}-08-28`;
    return fallback < nairobiToday ? fallback : yesterday;
  }
  return yesterday;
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

export interface CohortClassLike {
  id: string;
  cohortId: string;
  levelId?: string;
  levelName?: string;
  name: string;
  gradeBand?: string;
}

export function matchCohortClassForGrade<T extends CohortClassLike>(
  grade: string | null | undefined,
  cohortClassesInCohort: T[],
  preferredClassId?: string | null
): T | null {
  if (preferredClassId) {
    const exact = cohortClassesInCohort.find((c) => c.id === preferredClassId);
    if (exact) return exact;
  }
  if (cohortClassesInCohort.length === 0) return null;
  const learnerTier = classifyEducationLevel(grade);
  if (learnerTier !== 'unspecified') {
    const matched = cohortClassesInCohort.find((cls) => {
      const clsTier = classifyEducationLevel(cls.gradeBand, cls.name);
      return clsTier === learnerTier;
    });
    if (matched) return matched;
  }
  return cohortClassesInCohort.length === 1 ? cohortClassesInCohort[0] : null;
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

export interface CohortTrainingDayItem {
  date: string;
  weekday: string;
  shortWeekday: string;
  isToday: boolean;
  isMarked: boolean;
  register?: DailyRegister;
  weekLabel?: string;
  scheduledTopic?: string;
  scheduledArea?: string;
}

export interface LearnerRegisterDaysSummary {
  startDate: string | null;
  endDate: string | null;
  totalTrainingDays: number;
  markedDaysCount: number;
  unmarkedDaysCount: number;
  markedDays: CohortTrainingDayItem[];
  unmarkedDays: CohortTrainingDayItem[];
}

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const SHORT_WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function computeLearnerRegisterDaysSummary(
  cohort: Pick<Cohort, 'id' | 'code' | 'name' | 'description' | 'startDate' | 'endDate'>,
  registers: DailyRegister[],
  timetableEntries: WeeklyTimetableEntry[] = [],
  referenceDateYmd?: string
): LearnerRegisterDaysSummary {
  const today =
    referenceDateYmd && /^\d{4}-\d{2}-\d{2}$/.test(referenceDateYmd)
      ? referenceDateYmd
      : getNairobiTodayIso();

  const win = getCohortTrainingWindow(cohort, today);
  const rangeEnd = win.maxAllowedRegisterDate;

  const regByDate = new Map<string, DailyRegister>();
  registers.forEach((r) => {
    const d = String(r.date || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      if (!regByDate.has(d)) {
        regByDate.set(d, r);
      }
    }
  });

  let rangeStart = win.startDate;
  if (!rangeStart) {
    const ttStarts = timetableEntries
      .map((e) => String(e.startDate || '').trim())
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= rangeEnd)
      .sort();
    if (ttStarts.length > 0) {
      rangeStart = ttStarts[0];
    }
  }
  if (!rangeStart) {
    const regDates = Array.from(regByDate.keys())
      .filter((d) => d <= rangeEnd)
      .sort();
    if (regDates.length > 0) {
      rangeStart = regDates[0];
    }
  }
  if (!rangeStart) {
    rangeStart = shiftIsoYmd(rangeEnd, -13);
  }

  if (rangeStart > rangeEnd) {
    return {
      startDate: rangeStart,
      endDate: rangeEnd,
      totalTrainingDays: 0,
      markedDaysCount: 0,
      unmarkedDaysCount: 0,
      markedDays: [],
      unmarkedDays: [],
    };
  }

  // Detect any explicitly scheduled weekend classes from timetable entries
  const scheduledWeekdays = new Set<string>(['monday', 'tuesday', 'wednesday', 'thursday', 'friday']);
  timetableEntries.forEach((entry) => {
    (entry.topics || []).forEach((slot) => {
      const wd = String(slot.dayOfWeek || '').trim().toLowerCase();
      if (wd) scheduledWeekdays.add(wd);
    });
  });

  // Bound iteration to max 180 calendar days to stay safe
  const [sy, sm, sd] = rangeStart.split('-').map(Number);
  const [ey, em, ed] = rangeEnd.split('-').map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  const totalCalendarDays = Math.min(180, Math.max(0, Math.floor((endMs - startMs) / 86400000) + 1));
  const effectiveStartMs =
    endMs - (totalCalendarDays - 1) * 86400000 > startMs
      ? endMs - (totalCalendarDays - 1) * 86400000
      : startMs;

  const markedDays: CohortTrainingDayItem[] = [];
  const unmarkedDays: CohortTrainingDayItem[] = [];

  for (let ms = effectiveStartMs; ms <= endMs; ms += 86400000) {
    const dt = new Date(ms);
    const ymd = dt.toISOString().slice(0, 10);
    const dayIdx = dt.getUTCDay();
    const weekday = WEEKDAY_NAMES[dayIdx];
    const shortWeekday = SHORT_WEEKDAY_NAMES[dayIdx];
    const existingReg = regByDate.get(ymd);

    const isScheduledWeekday = scheduledWeekdays.has(weekday.toLowerCase());
    if (!isScheduledWeekday && !existingReg) {
      continue;
    }

    const matchedWeek =
      timetableEntries.find((w) => w.startDate <= ymd && ymd <= w.endDate) || null;
    const matchedSlot = matchedWeek
      ? (matchedWeek.topics || []).find(
          (slot) => String(slot.dayOfWeek || '').trim().toLowerCase() === weekday.toLowerCase()
        )
      : undefined;

    const item: CohortTrainingDayItem = {
      date: ymd,
      weekday,
      shortWeekday,
      isToday: false,
      isMarked: Boolean(existingReg),
      ...(existingReg ? { register: existingReg } : {}),
      ...(matchedWeek?.weekLabel ? { weekLabel: matchedWeek.weekLabel } : {}),
      ...(matchedSlot?.topicTitle ? { scheduledTopic: matchedSlot.topicTitle } : {}),
      ...(matchedSlot?.learningArea ? { scheduledArea: matchedSlot.learningArea } : {}),
    };

    if (existingReg) {
      markedDays.push(item);
    } else {
      unmarkedDays.push(item);
    }
  }

  // Sort newest first so the most recent missed/marked days are at the top
  markedDays.sort((a, b) => b.date.localeCompare(a.date));
  unmarkedDays.sort((a, b) => b.date.localeCompare(a.date));

  return {
    startDate: new Date(effectiveStartMs).toISOString().slice(0, 10),
    endDate: rangeEnd,
    totalTrainingDays: markedDays.length + unmarkedDays.length,
    markedDaysCount: markedDays.length,
    unmarkedDaysCount: unmarkedDays.length,
    markedDays,
    unmarkedDays,
  };
}

