import {
  Cohort,
  CohortClass,
  CohortLevel,
  DailyRegister,
  EDUCATION_LEVEL_BANDS,
  EducationLevelKey,
  Learner,
  StudentReaction,
  UnderstandingLevel,
  WeeklyTimetableEntry,
  classifyEducationLevel,
} from '../types';
import {
  doesRegisterBelongToCohort,
  isLearnerInCohort,
  matchesHolidayKeyword,
  sortCohortsChronologically,
} from './cohortUtils';
import {
  formatCleanSchoolName,
  isCohortNovDec,
  normalizeSchoolLookup,
} from './learnerMatchUtils';
import {
  ReportLookupContext,
  findLearnerForRegister,
  resolveReportAreaOfStudy,
  resolveReportLearnerLevel,
} from './reportFieldUtils';
import {
  getRegisterCoveredTopics,
  normalizeTopicKey,
} from './syllabusCoverageUtils';

export type LearnerCohortGroup = 'returning' | 'april_only' | 'august_only';

export type LearnerProgressionVerdict =
  | 'Improved'
  | 'Maintained High'
  | 'Needs Follow-Up'
  | 'New in August'
  | 'Did Not Return'
  | 'Unrated';

export interface PeriodMetrics {
  cohort: Cohort | null;
  label: string;
  code: string;
  dateRange: string;
  enrolledCount: number;
  attendedLearnersCount: number;
  presentLearnersCount: number;
  lateLearnersCount: number;
  totalEntries: number;
  presentEntries: number;
  lateEntries: number;
  absentEntries: number;
  excusedEntries: number;
  distinctDatesCount: number;
  attendanceRatePct: number;
  maleCount: number;
  femaleCount: number;
  otherCount: number;
  topicsCoveredCount: number;
  learningAreasCount: number;
  ratedCount: number;
  excellentCount: number;
  goodCount: number;
  fairCount: number;
  needsSupportCount: number;
  masteryPct: number;
  supportNeedPct: number;
}

export interface LearnerComparativeRow {
  learnerKey: string;
  learnerDocId: string;
  digitalId: string;
  fullName: string;
  gender: 'Male' | 'Female' | 'Other / Unspecified';
  grade: string;
  levelLabel: string;
  schoolName: string;
  group: LearnerCohortGroup;
  aprilEnrolled: boolean;
  aprilAttended: boolean;
  aprilPresentOrLate: number;
  aprilTotalEntries: number;
  aprilAttendancePct: number | null;
  aprilAvgScore: number | null;
  aprilUnderstandingLabel: string;
  aprilSupportFlags: number;
  aprilTopicsCount: number;
  augustEnrolled: boolean;
  augustAttended: boolean;
  augustPresentOrLate: number;
  augustTotalEntries: number;
  augustAttendancePct: number | null;
  augustAvgScore: number | null;
  augustUnderstandingLabel: string;
  augustSupportFlags: number;
  augustTopicsCount: number;
  attendanceDeltaPct: number | null;
  understandingDeltaScore: number | null;
  verdict: LearnerProgressionVerdict;
  flaggedAreas: string[];
  difficultiesSample: string[];
}

export interface LearningAreaComparativeRow {
  areaKey: string;
  areaTitle: string;
  aprilTopics: string[];
  augustTopics: string[];
  allTopics: string[];
  presence: 'both' | 'april' | 'august';
  aprilEntries: number;
  augustEntries: number;
  totalEntries: number;
  aprilUniqueLearners: number;
  augustUniqueLearners: number;
  totalUniqueLearners: number;
  excellentCount: number;
  goodCount: number;
  fairCount: number;
  needsSupportCount: number;
  ratedCount: number;
  supportNeedCount: number;
  supportNeedPct: number;
  masteryPct: number;
  aprilSupportCount: number;
  augustSupportCount: number;
  aprilDates: string[];
  augustDates: string[];
  priorityScore: number;
  sampleDifficulties: string[];
}

export interface TopicComparativeRow {
  topicKey: string;
  topicTitle: string;
  learningAreaTitle: string;
  presence: 'both' | 'april' | 'august';
  aprilEntries: number;
  augustEntries: number;
  totalEntries: number;
  uniqueLearners: number;
  excellentCount: number;
  goodCount: number;
  fairCount: number;
  needsSupportCount: number;
  ratedCount: number;
  supportNeedCount: number;
  supportNeedPct: number;
  masteryPct: number;
  dates: string[];
  sampleDifficulties: string[];
}

export interface SupportLearnerRow {
  learnerKey: string;
  digitalId: string;
  fullName: string;
  grade: string;
  levelLabel: string;
  schoolName: string;
  group: LearnerCohortGroup;
  aprilSupportFlags: number;
  aprilNeedsSupportCount: number;
  aprilFairCount: number;
  augustSupportFlags: number;
  augustNeedsSupportCount: number;
  augustFairCount: number;
  totalSupportFlags: number;
  latestUnderstandingLabel: string;
  status: 'Still Needs Support' | 'Flagged in August' | 'Improved in August' | 'April Flag (Did Not Return)';
  affectedAreas: string[];
  affectedTopics: string[];
  difficultyNotes: string[];
}

export interface EducationLevelComparativeRow {
  key: EducationLevelKey;
  label: string;
  shortRange: string;
  aprilEnrolled: number;
  aprilAttended: number;
  augustEnrolled: number;
  augustAttended: number;
  aprilSupportCount: number;
  augustSupportCount: number;
}

export interface SchoolComparativeRow {
  schoolName: string;
  aprilCount: number;
  augustCount: number;
  totalUniqueCount: number;
  returningCount: number;
  delta: number;
}

export interface UnderstandingComparisonItem {
  level: UnderstandingLevel;
  label: string;
  color: string;
  aprilCount: number;
  aprilPct: number;
  augustCount: number;
  augustPct: number;
  delta: number;
}

export interface ReactionsComparativeSummary {
  aprilCount: number;
  augustCount: number;
  totalCount: number;
  aprilPositivePct: number;
  augustPositivePct: number;
  topFeelings: Array<{ tag: string; count: number }>;
}

export interface AprilAugustComparativeReport {
  generatedAt: string;
  eligibleCohorts: Cohort[];
  excludedNovDecCohorts: Cohort[];
  baselineCohort: Cohort | null;
  comparisonCohort: Cohort | null;
  hasAprilCohort: boolean;
  hasAugustCohort: boolean;
  april: PeriodMetrics;
  august: PeriodMetrics;
  deltas: {
    enrolledDelta: number;
    enrolledPctChange: number | null;
    attendedDelta: number;
    attendedPctChange: number | null;
    entriesDelta: number;
    attendanceRateDeltaPct: number;
    topicsDelta: number;
    areasDelta: number;
    masteryDeltaPct: number;
    supportNeedDeltaPct: number;
  };
  overlap: {
    returningCount: number;
    aprilOnlyCount: number;
    augustNewCount: number;
    totalUniqueLearnersCount: number;
    retentionRatePct: number;
    growthRatePct: number | null;
    improvedCount: number;
    maintainedHighCount: number;
    needsFollowUpCount: number;
  };
  learnerRows: LearnerComparativeRow[];
  learningAreas: LearningAreaComparativeRow[];
  topics: TopicComparativeRow[];
  supportAreas: LearningAreaComparativeRow[];
  supportTopics: TopicComparativeRow[];
  supportLearners: SupportLearnerRow[];
  educationLevels: EducationLevelComparativeRow[];
  schools: SchoolComparativeRow[];
  understandingComparison: UnderstandingComparisonItem[];
  reactions: ReactionsComparativeSummary;
  insights: string[];
  recommendations: string[];
}

const UNDERSTANDING_SCORE: Record<UnderstandingLevel, number> = {
  excellent: 4,
  good: 3,
  fair: 2,
  needs_support: 1,
};

function normalizeGenderLabel(gender?: Learner['gender']): 'Male' | 'Female' | 'Other / Unspecified' {
  const g = String(gender || '').trim().toLowerCase();
  if (g === 'male' || g === 'm' || g === 'boy') return 'Male';
  if (g === 'female' || g === 'f' || g === 'girl') return 'Female';
  return 'Other / Unspecified';
}

function understandingLabelFromScore(score: number | null): string {
  if (score === null) return 'Unrated';
  if (score >= 3.5) return 'Excellent';
  if (score >= 2.6) return 'Good';
  if (score >= 1.8) return 'Fair';
  return 'Needs Support';
}

function understandingLabelFromRaw(level?: UnderstandingLevel | null): string {
  switch (level) {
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

function safeAreaLabel(raw?: string | null): string {
  const clean = String(raw || '').trim();
  if (!clean) return 'General Digital Literacy & Computing';
  if (clean.toLowerCase() === 'all institutional programmes') return 'General Digital Literacy & Computing';
  return clean;
}

function normalizeAreaKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pctChange(baseline: number, comparison: number): number | null {
  if (baseline > 0) return Math.round(((comparison - baseline) / baseline) * 100);
  if (comparison > 0) return 100;
  return 0;
}

function isPositiveReactionRating(rating?: string): boolean {
  return rating === 'amazing' || rating === 'very_good' || rating === 'good';
}

function pushUniqueSample(arr: string[], raw?: string | null, limit = 4) {
  const clean = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!clean || clean.length < 3) return;
  const lower = clean.toLowerCase();
  if (arr.some((item) => item.toLowerCase() === lower)) return;
  if (arr.length < limit) arr.push(clean.slice(0, 140));
}

function buildPeriodDateRange(cohort: Cohort | null, regs: DailyRegister[]): string {
  if (cohort?.startDate && cohort?.endDate) return `${cohort.startDate} to ${cohort.endDate}`;
  const dates = regs
    .map((r) => String(r.date || '').trim())
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  if (dates.length > 0) return `${dates[0]} to ${dates[dates.length - 1]}`;
  return cohort?.startDate || 'No dates recorded';
}

export function getEligibleAprilAugustCohorts(cohorts: Cohort[]): {
  eligibleCohorts: Cohort[];
  excludedNovDecCohorts: Cohort[];
} {
  const ordered = sortCohortsChronologically(cohorts);
  const eligibleCohorts: Cohort[] = [];
  const excludedNovDecCohorts: Cohort[] = [];

  for (const c of ordered) {
    if (isCohortNovDec(c)) {
      excludedNovDecCohorts.push(c);
    } else {
      eligibleCohorts.push(c);
    }
  }
  return { eligibleCohorts, excludedNovDecCohorts };
}

export function pickDefaultAprilAugustPair(eligibleCohorts: Cohort[]): {
  baselineId: string;
  comparisonId: string;
} {
  if (eligibleCohorts.length === 0) return { baselineId: '', comparisonId: '' };

  const april = eligibleCohorts.find((c) => matchesHolidayKeyword(c, 'april')) || null;
  const august =
    eligibleCohorts.find((c) => matchesHolidayKeyword(c, 'august') && c.id !== april?.id) || null;

  if (april && august) {
    return { baselineId: april.id, comparisonId: august.id };
  }
  if (april) {
    const other = eligibleCohorts.find((c) => c.id !== april.id);
    return { baselineId: april.id, comparisonId: other?.id || '' };
  }
  if (august) {
    const other = eligibleCohorts.find((c) => c.id !== august.id);
    return { baselineId: other?.id || '', comparisonId: august.id };
  }
  return {
    baselineId: eligibleCohorts[0]?.id || '',
    comparisonId: eligibleCohorts[1]?.id || '',
  };
}

export function computeAprilAugustComparativeReport(params: {
  cohorts: Cohort[];
  cohortLevels?: CohortLevel[];
  cohortClasses?: CohortClass[];
  weeklyTimetables?: WeeklyTimetableEntry[];
  learners: Learner[];
  registers: DailyRegister[];
  studentReactions?: StudentReaction[];
  baselineCohortId?: string;
  comparisonCohortId?: string;
}): AprilAugustComparativeReport {
  const {
    cohorts,
    cohortLevels = [],
    cohortClasses = [],
    weeklyTimetables = [],
    learners,
    registers,
    studentReactions = [],
    baselineCohortId,
    comparisonCohortId,
  } = params;

  const { eligibleCohorts, excludedNovDecCohorts } = getEligibleAprilAugustCohorts(cohorts);
  const defaults = pickDefaultAprilAugustPair(eligibleCohorts);

  // Strictly refuse Nov/Dec cohorts even if caller accidentally passes one
  const baselineCohort =
    eligibleCohorts.find((c) => c.id === (baselineCohortId ?? defaults.baselineId)) ||
    eligibleCohorts.find((c) => c.id === defaults.baselineId) ||
    null;

  const comparisonCohortRaw =
    eligibleCohorts.find((c) => c.id === (comparisonCohortId ?? defaults.comparisonId)) ||
    eligibleCohorts.find((c) => c.id === defaults.comparisonId) ||
    null;
  const comparisonCohort =
    comparisonCohortRaw && comparisonCohortRaw.id !== baselineCohort?.id
      ? comparisonCohortRaw
      : null;

  const reportContext: ReportLookupContext = {
    learners,
    cohorts: eligibleCohorts,
    levels: cohortLevels,
    classes: cohortClasses,
    timetableEntries: weeklyTimetables.filter(
      (tt) => !excludedNovDecCohorts.some((ex) => ex.id === tt.cohortId)
    ),
  };

  const learnerLookup = new Map<string, Learner>();
  for (const lr of learners) {
    if (lr.id) learnerLookup.set(lr.id, lr);
    if (lr.digitalId) learnerLookup.set(lr.digitalId.toLowerCase(), lr);
    if (lr.learnerId) learnerLookup.set(lr.learnerId.toLowerCase(), lr);
  }

  const getCanonicalLearnerKey = (lr?: Learner | null, reg?: DailyRegister | null): string => {
    if (lr?.id) return lr.id;
    if (reg?.learnerDocId) {
      const matched = learnerLookup.get(reg.learnerDocId);
      if (matched?.id) return matched.id;
      return reg.learnerDocId;
    }
    if (reg?.learnerId) {
      const matched = learnerLookup.get(reg.learnerId.toLowerCase());
      if (matched?.id) return matched.id;
      return reg.learnerId.toLowerCase();
    }
    return `unknown_${String(reg?.learnerName || '').trim().toLowerCase()}`;
  };

  const aprilLearners = baselineCohort
    ? learners.filter((l) => isLearnerInCohort(l, baselineCohort))
    : [];
  const augustLearners = comparisonCohort
    ? learners.filter((l) => isLearnerInCohort(l, comparisonCohort))
    : [];

  const aprilRegisters = baselineCohort
    ? registers.filter((r) => doesRegisterBelongToCohort(r, baselineCohort))
    : [];
  const augustRegisters = comparisonCohort
    ? registers.filter((r) => doesRegisterBelongToCohort(r, comparisonCohort))
    : [];

  // Aggregate per-learner metrics
  interface LearnerPeriodAcc {
    enrolled: boolean;
    presentOrLate: number;
    totalEntries: number;
    scores: number[];
    latestDate: string;
    latestLevel: UnderstandingLevel | null;
    needsSupportCount: number;
    fairCount: number;
    topicKeys: Set<string>;
    flaggedAreas: Set<string>;
    flaggedTopics: Set<string>;
    difficulties: string[];
  }

  interface LearnerAcc {
    learnerKey: string;
    learnerDocId: string;
    digitalId: string;
    fullName: string;
    gender: 'Male' | 'Female' | 'Other / Unspecified';
    grade: string;
    levelLabel: string;
    schoolName: string;
    educationKey: EducationLevelKey;
    april: LearnerPeriodAcc;
    august: LearnerPeriodAcc;
  }

  const createEmptyPeriodAcc = (): LearnerPeriodAcc => ({
    enrolled: false,
    presentOrLate: 0,
    totalEntries: 0,
    scores: [],
    latestDate: '',
    latestLevel: null,
    needsSupportCount: 0,
    fairCount: 0,
    topicKeys: new Set(),
    flaggedAreas: new Set(),
    flaggedTopics: new Set(),
    difficulties: [],
  });

  const learnerAccMap = new Map<string, LearnerAcc>();

  const ensureLearnerAcc = (
    lr: Learner | undefined,
    reg: DailyRegister | undefined,
    cohortFallback: Cohort | null
  ): LearnerAcc => {
    const key = getCanonicalLearnerKey(lr, reg);
    let acc = learnerAccMap.get(key);
    if (!acc) {
      const eduKey = classifyEducationLevel(
        lr?.grade || reg?.className || '',
        cohortFallback?.learningLevel
      );
      const rawSchool = lr?.schoolName?.trim() || 'Unspecified School';
      acc = {
        learnerKey: key,
        learnerDocId: lr?.id || reg?.learnerDocId || key,
        digitalId: lr?.digitalId || lr?.learnerId || reg?.learnerId || '—',
        fullName: lr?.fullName || reg?.learnerName || 'Learner',
        gender: normalizeGenderLabel(lr?.gender),
        grade: lr?.grade || '—',
        levelLabel:
          reg && cohortFallback
            ? resolveReportLearnerLevel(reg, lr, cohortFallback, reportContext)
            : lr?.levelName ||
              EDUCATION_LEVEL_BANDS.find((b) => b.key === eduKey)?.label ||
              'Unspecified',
        schoolName: rawSchool,
        educationKey: eduKey,
        april: createEmptyPeriodAcc(),
        august: createEmptyPeriodAcc(),
      };
      learnerAccMap.set(key, acc);
    }
    return acc;
  };

  for (const lr of aprilLearners) {
    ensureLearnerAcc(lr, undefined, baselineCohort).april.enrolled = true;
  }
  for (const lr of augustLearners) {
    ensureLearnerAcc(lr, undefined, comparisonCohort).august.enrolled = true;
  }

  // Aggregate learning areas & topics
  interface AreaAcc {
    areaKey: string;
    areaTitle: string;
    aprilTopics: Set<string>;
    augustTopics: Set<string>;
    aprilEntries: number;
    augustEntries: number;
    aprilLearners: Set<string>;
    augustLearners: Set<string>;
    excellentCount: number;
    goodCount: number;
    fairCount: number;
    needsSupportCount: number;
    aprilSupportCount: number;
    augustSupportCount: number;
    aprilDates: Set<string>;
    augustDates: Set<string>;
    sampleDifficulties: string[];
  }

  interface TopicAcc {
    topicKey: string;
    topicTitle: string;
    learningAreaTitle: string;
    aprilEntries: number;
    augustEntries: number;
    learners: Set<string>;
    excellentCount: number;
    goodCount: number;
    fairCount: number;
    needsSupportCount: number;
    dates: Set<string>;
    sampleDifficulties: string[];
  }

  const areaMap = new Map<string, AreaAcc>();
  const topicMap = new Map<string, TopicAcc>();

  const ingestPeriodRegisters = (
    period: 'april' | 'august',
    regs: DailyRegister[],
    cohort: Cohort | null
  ): {
    attendedLearners: Set<string>;
    presentLearners: Set<string>;
    lateLearners: Set<string>;
    presentEntries: number;
    lateEntries: number;
    absentEntries: number;
    excusedEntries: number;
    distinctDates: Set<string>;
    topicsCovered: Set<string>;
    learningAreas: Set<string>;
    excellentCount: number;
    goodCount: number;
    fairCount: number;
    needsSupportCount: number;
  } => {
    const attendedLearners = new Set<string>();
    const presentLearners = new Set<string>();
    const lateLearners = new Set<string>();
    const distinctDates = new Set<string>();
    const topicsCovered = new Set<string>();
    const learningAreas = new Set<string>();

    let presentEntries = 0;
    let lateEntries = 0;
    let absentEntries = 0;
    let excusedEntries = 0;
    let excellentCount = 0;
    let goodCount = 0;
    let fairCount = 0;
    let needsSupportCount = 0;

    for (const reg of regs) {
      const lr = findLearnerForRegister(reg, learnerLookup);
      const lAcc = ensureLearnerAcc(lr, reg, cohort);
      const pAcc = lAcc[period];
      pAcc.totalEntries += 1;

      if (reg.date) distinctDates.add(reg.date);

      if (reg.status === 'present') {
        presentEntries += 1;
        pAcc.presentOrLate += 1;
        attendedLearners.add(lAcc.learnerKey);
        presentLearners.add(lAcc.learnerKey);
      } else if (reg.status === 'late') {
        lateEntries += 1;
        pAcc.presentOrLate += 1;
        attendedLearners.add(lAcc.learnerKey);
        lateLearners.add(lAcc.learnerKey);
      } else if (reg.status === 'absent') {
        absentEntries += 1;
      } else if (reg.status === 'excused') {
        excusedEntries += 1;
      }

      const regDidStudy =
        reg.didStudy !== false && reg.status !== 'absent' && reg.status !== 'excused';
      const uLevel = regDidStudy ? reg.understandingLevel || null : null;

      if (uLevel) {
        if (uLevel === 'excellent') excellentCount += 1;
        else if (uLevel === 'good') goodCount += 1;
        else if (uLevel === 'fair') {
          fairCount += 1;
          pAcc.fairCount += 1;
        } else if (uLevel === 'needs_support') {
          needsSupportCount += 1;
          pAcc.needsSupportCount += 1;
        }
        pAcc.scores.push(UNDERSTANDING_SCORE[uLevel]);
        if (!pAcc.latestDate || reg.date >= pAcc.latestDate) {
          pAcc.latestDate = reg.date;
          pAcc.latestLevel = uLevel;
        }
      }

      if (regDidStudy && reg.reflectionDifficult) {
        pushUniqueSample(pAcc.difficulties, reg.reflectionDifficult, 4);
      }

      // Extract learning areas & topics covered
      if (!regDidStudy) continue;

      const covered = getRegisterCoveredTopics(reg);
      const fallbackArea = safeAreaLabel(
        cohort ? resolveReportAreaOfStudy(reg, cohort, reportContext, lr) : reg.learningAreaTitle
      );

      const itemsToRecord =
        covered.length > 0
          ? covered.map((ct) => ({
              areaTitle: safeAreaLabel(ct.learningAreaTitle || fallbackArea),
              topicTitle: String(ct.topicTitle || reg.topicTitle || '').trim(),
              understanding: ct.understandingLevel ?? uLevel,
            }))
          : [
              {
                areaTitle: fallbackArea,
                topicTitle: String(reg.topicTitle || '').trim(),
                understanding: uLevel,
              },
            ];

      const countedAreaInReg = new Set<string>();
      for (const item of itemsToRecord) {
        const areaTitle = item.areaTitle;
        const areaKey = normalizeAreaKey(areaTitle) || 'general_computing';
        learningAreas.add(areaKey);

        let aAcc = areaMap.get(areaKey);
        if (!aAcc) {
          aAcc = {
            areaKey,
            areaTitle,
            aprilTopics: new Set(),
            augustTopics: new Set(),
            aprilEntries: 0,
            augustEntries: 0,
            aprilLearners: new Set(),
            augustLearners: new Set(),
            excellentCount: 0,
            goodCount: 0,
            fairCount: 0,
            needsSupportCount: 0,
            aprilSupportCount: 0,
            augustSupportCount: 0,
            aprilDates: new Set(),
            augustDates: new Set(),
            sampleDifficulties: [],
          };
          areaMap.set(areaKey, aAcc);
        }

        if (!countedAreaInReg.has(areaKey)) {
          countedAreaInReg.add(areaKey);
          if (period === 'april') aAcc.aprilEntries += 1;
          else aAcc.augustEntries += 1;
        }
        if (period === 'april') {
          aAcc.aprilLearners.add(lAcc.learnerKey);
          if (reg.date) aAcc.aprilDates.add(reg.date);
        } else {
          aAcc.augustLearners.add(lAcc.learnerKey);
          if (reg.date) aAcc.augustDates.add(reg.date);
        }

        const itemRating = item.understanding;
        if (itemRating === 'excellent') aAcc.excellentCount += 1;
        else if (itemRating === 'good') aAcc.goodCount += 1;
        else if (itemRating === 'fair') {
          aAcc.fairCount += 1;
          if (period === 'april') aAcc.aprilSupportCount += 1;
          else aAcc.augustSupportCount += 1;
          pAcc.flaggedAreas.add(aAcc.areaTitle);
        } else if (itemRating === 'needs_support') {
          aAcc.needsSupportCount += 1;
          if (period === 'april') aAcc.aprilSupportCount += 1;
          else aAcc.augustSupportCount += 1;
          pAcc.flaggedAreas.add(aAcc.areaTitle);
        }

        if (reg.reflectionDifficult && (itemRating === 'fair' || itemRating === 'needs_support')) {
          pushUniqueSample(aAcc.sampleDifficulties, reg.reflectionDifficult, 4);
        }

        if (item.topicTitle) {
          const tKey = normalizeTopicKey(item.topicTitle) || item.topicTitle.toLowerCase();
          topicsCovered.add(tKey);
          pAcc.topicKeys.add(tKey);
          if (period === 'april') aAcc.aprilTopics.add(item.topicTitle);
          else aAcc.augustTopics.add(item.topicTitle);

          let tAcc = topicMap.get(tKey);
          if (!tAcc) {
            tAcc = {
              topicKey: tKey,
              topicTitle: item.topicTitle,
              learningAreaTitle: aAcc.areaTitle,
              aprilEntries: 0,
              augustEntries: 0,
              learners: new Set(),
              excellentCount: 0,
              goodCount: 0,
              fairCount: 0,
              needsSupportCount: 0,
              dates: new Set(),
              sampleDifficulties: [],
            };
            topicMap.set(tKey, tAcc);
          }
          if (period === 'april') tAcc.aprilEntries += 1;
          else tAcc.augustEntries += 1;
          tAcc.learners.add(lAcc.learnerKey);
          if (reg.date) tAcc.dates.add(reg.date);
          if (itemRating === 'excellent') tAcc.excellentCount += 1;
          else if (itemRating === 'good') tAcc.goodCount += 1;
          else if (itemRating === 'fair') {
            tAcc.fairCount += 1;
            pAcc.flaggedTopics.add(tAcc.topicTitle);
          } else if (itemRating === 'needs_support') {
            tAcc.needsSupportCount += 1;
            pAcc.flaggedTopics.add(tAcc.topicTitle);
          }
          if (reg.reflectionDifficult && (itemRating === 'fair' || itemRating === 'needs_support')) {
            pushUniqueSample(tAcc.sampleDifficulties, reg.reflectionDifficult, 3);
          }
        }
      }
    }

    return {
      attendedLearners,
      presentLearners,
      lateLearners,
      presentEntries,
      lateEntries,
      absentEntries,
      excusedEntries,
      distinctDates,
      topicsCovered,
      learningAreas,
      excellentCount,
      goodCount,
      fairCount,
      needsSupportCount,
    };
  };

  const aprilStats = ingestPeriodRegisters('april', aprilRegisters, baselineCohort);
  const augustStats = ingestPeriodRegisters('august', augustRegisters, comparisonCohort);

  const buildPeriodMetrics = (
    cohort: Cohort | null,
    fallbackLabel: string,
    cohortLearners: Learner[],
    regs: DailyRegister[],
    stats: ReturnType<typeof ingestPeriodRegisters>
  ): PeriodMetrics => {
    const enrolledCount = cohortLearners.length;
    const attendedLearnersCount = stats.attendedLearners.size;
    const denom = enrolledCount > 0 ? enrolledCount : attendedLearnersCount;
    const attendanceRatePct =
      denom > 0 ? Math.min(100, Math.round((attendedLearnersCount / denom) * 100)) : 0;

    let maleCount = 0;
    let femaleCount = 0;
    let otherCount = 0;
    cohortLearners.forEach((lr) => {
      const g = normalizeGenderLabel(lr.gender);
      if (g === 'Male') maleCount += 1;
      else if (g === 'Female') femaleCount += 1;
      else otherCount += 1;
    });

    const ratedCount =
      stats.excellentCount + stats.goodCount + stats.fairCount + stats.needsSupportCount;
    const masteryPct =
      ratedCount > 0
        ? Math.round(((stats.excellentCount + stats.goodCount) / ratedCount) * 100)
        : 0;
    const supportNeedPct =
      ratedCount > 0
        ? Math.round(((stats.fairCount + stats.needsSupportCount) / ratedCount) * 100)
        : 0;

    return {
      cohort,
      label: cohort?.name || fallbackLabel,
      code: cohort?.code || 'N/A',
      dateRange: buildPeriodDateRange(cohort, regs),
      enrolledCount,
      attendedLearnersCount,
      presentLearnersCount: stats.presentLearners.size,
      lateLearnersCount: stats.lateLearners.size,
      totalEntries: regs.length,
      presentEntries: stats.presentEntries,
      lateEntries: stats.lateEntries,
      absentEntries: stats.absentEntries,
      excusedEntries: stats.excusedEntries,
      distinctDatesCount: stats.distinctDates.size,
      attendanceRatePct,
      maleCount,
      femaleCount,
      otherCount,
      topicsCoveredCount: stats.topicsCovered.size,
      learningAreasCount: stats.learningAreas.size,
      ratedCount,
      excellentCount: stats.excellentCount,
      goodCount: stats.goodCount,
      fairCount: stats.fairCount,
      needsSupportCount: stats.needsSupportCount,
      masteryPct,
      supportNeedPct,
    };
  };

  const april = buildPeriodMetrics(
    baselineCohort,
    'April Holiday Bootcamp',
    aprilLearners,
    aprilRegisters,
    aprilStats
  );
  const august = buildPeriodMetrics(
    comparisonCohort,
    'August Holiday Bootcamp',
    augustLearners,
    augustRegisters,
    augustStats
  );

  // Build learner comparative rows
  const learnerRows: LearnerComparativeRow[] = [];
  let returningCount = 0;
  let aprilOnlyCount = 0;
  let augustNewCount = 0;
  let improvedCount = 0;
  let maintainedHighCount = 0;
  let needsFollowUpCount = 0;

  for (const acc of learnerAccMap.values()) {
    const inApril = acc.april.enrolled || acc.april.totalEntries > 0;
    const inAugust = acc.august.enrolled || acc.august.totalEntries > 0;
    if (!inApril && !inAugust) continue;

    const group: LearnerCohortGroup =
      inApril && inAugust ? 'returning' : inApril ? 'april_only' : 'august_only';

    if (group === 'returning') returningCount += 1;
    else if (group === 'april_only') aprilOnlyCount += 1;
    else augustNewCount += 1;

    const aprilAttPct =
      acc.april.totalEntries > 0
        ? Math.round((acc.april.presentOrLate / acc.april.totalEntries) * 100)
        : acc.april.enrolled
        ? 0
        : null;
    const augustAttPct =
      acc.august.totalEntries > 0
        ? Math.round((acc.august.presentOrLate / acc.august.totalEntries) * 100)
        : acc.august.enrolled
        ? 0
        : null;

    const aprilAvg =
      acc.april.scores.length > 0
        ? Number((acc.april.scores.reduce((s, n) => s + n, 0) / acc.april.scores.length).toFixed(2))
        : null;
    const augustAvg =
      acc.august.scores.length > 0
        ? Number(
            (acc.august.scores.reduce((s, n) => s + n, 0) / acc.august.scores.length).toFixed(2)
          )
        : null;

    const attDelta =
      aprilAttPct !== null && augustAttPct !== null ? augustAttPct - aprilAttPct : null;
    const undDelta =
      aprilAvg !== null && augustAvg !== null ? Number((augustAvg - aprilAvg).toFixed(2)) : null;

    let verdict: LearnerProgressionVerdict = 'Unrated';
    if (group === 'april_only') {
      verdict = 'Did Not Return';
    } else if (group === 'august_only') {
      verdict =
        acc.august.needsSupportCount > 0 || (augustAvg !== null && augustAvg < 2.5)
          ? 'Needs Follow-Up'
          : 'New in August';
      if (verdict === 'Needs Follow-Up') needsFollowUpCount += 1;
    } else {
      if (
        (undDelta !== null && undDelta > 0.1) ||
        (attDelta !== null && attDelta >= 15 && acc.august.needsSupportCount === 0)
      ) {
        verdict = 'Improved';
        improvedCount += 1;
      } else if (acc.august.needsSupportCount > 0 || (augustAvg !== null && augustAvg < 2.5)) {
        verdict = 'Needs Follow-Up';
        needsFollowUpCount += 1;
      } else if (
        (augustAvg !== null && augustAvg >= 3) ||
        (augustAttPct !== null && augustAttPct >= 75)
      ) {
        verdict = 'Maintained High';
        maintainedHighCount += 1;
      }
    }

    const flaggedAreas = Array.from(
      new Set([...acc.april.flaggedAreas, ...acc.august.flaggedAreas])
    );

    learnerRows.push({
      learnerKey: acc.learnerKey,
      learnerDocId: acc.learnerDocId,
      digitalId: acc.digitalId,
      fullName: acc.fullName,
      gender: acc.gender,
      grade: acc.grade,
      levelLabel: acc.levelLabel,
      schoolName: acc.schoolName,
      group,
      aprilEnrolled: acc.april.enrolled,
      aprilAttended: acc.april.presentOrLate > 0,
      aprilPresentOrLate: acc.april.presentOrLate,
      aprilTotalEntries: acc.april.totalEntries,
      aprilAttendancePct: aprilAttPct,
      aprilAvgScore: aprilAvg,
      aprilUnderstandingLabel: understandingLabelFromScore(aprilAvg),
      aprilSupportFlags: acc.april.fairCount + acc.april.needsSupportCount,
      aprilTopicsCount: acc.april.topicKeys.size,
      augustEnrolled: acc.august.enrolled,
      augustAttended: acc.august.presentOrLate > 0,
      augustPresentOrLate: acc.august.presentOrLate,
      augustTotalEntries: acc.august.totalEntries,
      augustAttendancePct: augustAttPct,
      augustAvgScore: augustAvg,
      augustUnderstandingLabel: understandingLabelFromScore(augustAvg),
      augustSupportFlags: acc.august.fairCount + acc.august.needsSupportCount,
      augustTopicsCount: acc.august.topicKeys.size,
      attendanceDeltaPct: attDelta,
      understandingDeltaScore: undDelta,
      verdict,
      flaggedAreas,
      difficultiesSample: Array.from(
        new Set([...acc.april.difficulties, ...acc.august.difficulties])
      ).slice(0, 3),
    });
  }

  learnerRows.sort((a, b) => {
    const order: Record<LearnerCohortGroup, number> = {
      returning: 0,
      august_only: 1,
      april_only: 2,
    };
    if (order[a.group] !== order[b.group]) return order[a.group] - order[b.group];
    return a.fullName.localeCompare(b.fullName);
  });

  // Build learning areas comparative list
  const learningAreas: LearningAreaComparativeRow[] = Array.from(areaMap.values())
    .map((a) => {
      const aprilTopics = Array.from(a.aprilTopics).sort();
      const augustTopics = Array.from(a.augustTopics).sort();
      const allTopics = Array.from(new Set([...aprilTopics, ...augustTopics])).sort();
      const totalUnique = new Set([...a.aprilLearners, ...a.augustLearners]).size;
      const ratedCount =
        a.excellentCount + a.goodCount + a.fairCount + a.needsSupportCount;
      const supportNeedCount = a.fairCount + a.needsSupportCount;
      const supportNeedPct =
        ratedCount > 0 ? Math.round((supportNeedCount / ratedCount) * 100) : 0;
      const masteryPct =
        ratedCount > 0
          ? Math.round(((a.excellentCount + a.goodCount) / ratedCount) * 100)
          : 0;
      const presence: 'both' | 'april' | 'august' =
        a.aprilEntries > 0 && a.augustEntries > 0
          ? 'both'
          : a.aprilEntries > 0
          ? 'april'
          : 'august';

      return {
        areaKey: a.areaKey,
        areaTitle: a.areaTitle,
        aprilTopics,
        augustTopics,
        allTopics,
        presence,
        aprilEntries: a.aprilEntries,
        augustEntries: a.augustEntries,
        totalEntries: a.aprilEntries + a.augustEntries,
        aprilUniqueLearners: a.aprilLearners.size,
        augustUniqueLearners: a.augustLearners.size,
        totalUniqueLearners: totalUnique,
        excellentCount: a.excellentCount,
        goodCount: a.goodCount,
        fairCount: a.fairCount,
        needsSupportCount: a.needsSupportCount,
        ratedCount,
        supportNeedCount,
        supportNeedPct,
        masteryPct,
        aprilSupportCount: a.aprilSupportCount,
        augustSupportCount: a.augustSupportCount,
        aprilDates: Array.from(a.aprilDates).sort(),
        augustDates: Array.from(a.augustDates).sort(),
        priorityScore: a.needsSupportCount * 2 + a.fairCount,
        sampleDifficulties: a.sampleDifficulties,
      };
    })
    .sort((a, b) => b.totalEntries - a.totalEntries || a.areaTitle.localeCompare(b.areaTitle));

  // Build topic breakdown list
  const topics: TopicComparativeRow[] = Array.from(topicMap.values())
    .map((t) => {
      const ratedCount =
        t.excellentCount + t.goodCount + t.fairCount + t.needsSupportCount;
      const supportNeedCount = t.fairCount + t.needsSupportCount;
      const supportNeedPct =
        ratedCount > 0 ? Math.round((supportNeedCount / ratedCount) * 100) : 0;
      const masteryPct =
        ratedCount > 0
          ? Math.round(((t.excellentCount + t.goodCount) / ratedCount) * 100)
          : 0;
      const presence: 'both' | 'april' | 'august' =
        t.aprilEntries > 0 && t.augustEntries > 0
          ? 'both'
          : t.aprilEntries > 0
          ? 'april'
          : 'august';

      return {
        topicKey: t.topicKey,
        topicTitle: t.topicTitle,
        learningAreaTitle: t.learningAreaTitle,
        presence,
        aprilEntries: t.aprilEntries,
        augustEntries: t.augustEntries,
        totalEntries: t.aprilEntries + t.augustEntries,
        uniqueLearners: t.learners.size,
        excellentCount: t.excellentCount,
        goodCount: t.goodCount,
        fairCount: t.fairCount,
        needsSupportCount: t.needsSupportCount,
        ratedCount,
        supportNeedCount,
        supportNeedPct,
        masteryPct,
        dates: Array.from(t.dates).sort(),
        sampleDifficulties: t.sampleDifficulties,
      };
    })
    .sort((a, b) => b.totalEntries - a.totalEntries || a.topicTitle.localeCompare(b.topicTitle));

  const supportAreas = [...learningAreas]
    .filter((a) => a.supportNeedCount > 0)
    .sort((a, b) => b.priorityScore - a.priorityScore || b.supportNeedPct - a.supportNeedPct);

  const supportTopics = [...topics]
    .filter((t) => t.supportNeedCount > 0)
    .sort(
      (a, b) =>
        b.needsSupportCount * 2 +
        b.fairCount -
        (a.needsSupportCount * 2 + a.fairCount) || b.supportNeedPct - a.supportNeedPct
    );

  // Build individual learners needing support list
  const supportLearners: SupportLearnerRow[] = [];
  for (const acc of learnerAccMap.values()) {
    const aprilFlags = acc.april.needsSupportCount + acc.april.fairCount;
    const augustFlags = acc.august.needsSupportCount + acc.august.fairCount;
    if (aprilFlags + augustFlags === 0) continue;

    const inApril = acc.april.enrolled || acc.april.totalEntries > 0;
    const inAugust = acc.august.enrolled || acc.august.totalEntries > 0;
    const group: LearnerCohortGroup =
      inApril && inAugust ? 'returning' : inApril ? 'april_only' : 'august_only';

    let status: SupportLearnerRow['status'];
    if (group === 'april_only') {
      status = 'April Flag (Did Not Return)';
    } else if (group === 'august_only') {
      status = 'Flagged in August';
    } else if (augustFlags > 0) {
      status = 'Still Needs Support';
    } else {
      status = 'Improved in August';
    }

    const latestLevel = acc.august.latestLevel || acc.april.latestLevel;

    supportLearners.push({
      learnerKey: acc.learnerKey,
      digitalId: acc.digitalId,
      fullName: acc.fullName,
      grade: acc.grade,
      levelLabel: acc.levelLabel,
      schoolName: acc.schoolName,
      group,
      aprilSupportFlags: aprilFlags,
      aprilNeedsSupportCount: acc.april.needsSupportCount,
      aprilFairCount: acc.april.fairCount,
      augustSupportFlags: augustFlags,
      augustNeedsSupportCount: acc.august.needsSupportCount,
      augustFairCount: acc.august.fairCount,
      totalSupportFlags: aprilFlags + augustFlags,
      latestUnderstandingLabel: understandingLabelFromRaw(latestLevel),
      status,
      affectedAreas: Array.from(
        new Set([...acc.april.flaggedAreas, ...acc.august.flaggedAreas])
      ),
      affectedTopics: Array.from(
        new Set([...acc.april.flaggedTopics, ...acc.august.flaggedTopics])
      ),
      difficultyNotes: Array.from(
        new Set([...acc.april.difficulties, ...acc.august.difficulties])
      ).slice(0, 3),
    });
  }

  supportLearners.sort((a, b) => {
    const sevOrder = {
      'Still Needs Support': 0,
      'Flagged in August': 1,
      'April Flag (Did Not Return)': 2,
      'Improved in August': 3,
    };
    if (sevOrder[a.status] !== sevOrder[b.status]) return sevOrder[a.status] - sevOrder[b.status];
    return b.totalSupportFlags - a.totalSupportFlags || a.fullName.localeCompare(b.fullName);
  });

  // Education level comparative breakdown
  const educationLevels: EducationLevelComparativeRow[] = EDUCATION_LEVEL_BANDS.map((band) => {
    let aprilEnrolled = 0;
    let aprilAttended = 0;
    let augustEnrolled = 0;
    let augustAttended = 0;
    let aprilSupportCount = 0;
    let augustSupportCount = 0;

    for (const acc of learnerAccMap.values()) {
      if (acc.educationKey !== band.key) continue;
      if (acc.april.enrolled || acc.april.totalEntries > 0) aprilEnrolled += 1;
      if (acc.april.presentOrLate > 0) aprilAttended += 1;
      if (acc.august.enrolled || acc.august.totalEntries > 0) augustEnrolled += 1;
      if (acc.august.presentOrLate > 0) augustAttended += 1;
      aprilSupportCount += acc.april.needsSupportCount + acc.april.fairCount;
      augustSupportCount += acc.august.needsSupportCount + acc.august.fairCount;
    }

    return {
      key: band.key,
      label: band.label,
      shortRange: band.shortRange,
      aprilEnrolled,
      aprilAttended,
      augustEnrolled,
      augustAttended,
      aprilSupportCount,
      augustSupportCount,
    };
  });

  // School breakdown
  const schoolMap = new Map<
    string,
    { canonical: string; april: Set<string>; august: Set<string>; all: Set<string> }
  >();
  for (const acc of learnerAccMap.values()) {
    const norm = normalizeSchoolLookup(acc.schoolName) || 'unspecified school';
    const canonical =
      acc.schoolName && acc.schoolName !== 'Unspecified School'
        ? formatCleanSchoolName(acc.schoolName) || acc.schoolName.trim()
        : 'Unspecified School';
    let entry = schoolMap.get(norm);
    if (!entry) {
      entry = { canonical, april: new Set(), august: new Set(), all: new Set() };
      schoolMap.set(norm, entry);
    }
    if (acc.april.enrolled || acc.april.totalEntries > 0) {
      entry.april.add(acc.learnerKey);
      entry.all.add(acc.learnerKey);
    }
    if (acc.august.enrolled || acc.august.totalEntries > 0) {
      entry.august.add(acc.learnerKey);
      entry.all.add(acc.learnerKey);
    }
  }
  const schools: SchoolComparativeRow[] = Array.from(schoolMap.values())
    .map((s) => {
      let returningInSchool = 0;
      s.april.forEach((k) => {
        if (s.august.has(k)) returningInSchool += 1;
      });
      return {
        schoolName: s.canonical,
        aprilCount: s.april.size,
        augustCount: s.august.size,
        totalUniqueCount: s.all.size,
        returningCount: returningInSchool,
        delta: s.august.size - s.april.size,
      };
    })
    .sort((a, b) => b.totalUniqueCount - a.totalUniqueCount || a.schoolName.localeCompare(b.schoolName))
    .slice(0, 10);

  // Understanding comparison
  const makeUndItem = (
    level: UnderstandingLevel,
    label: string,
    color: string,
    aCount: number,
    gCount: number
  ): UnderstandingComparisonItem => ({
    level,
    label,
    color,
    aprilCount: aCount,
    aprilPct: april.ratedCount > 0 ? Math.round((aCount / april.ratedCount) * 100) : 0,
    augustCount: gCount,
    augustPct: august.ratedCount > 0 ? Math.round((gCount / august.ratedCount) * 100) : 0,
    delta: gCount - aCount,
  });

  const understandingComparison: UnderstandingComparisonItem[] = [
    makeUndItem('excellent', 'Excellent', '#0f766e', april.excellentCount, august.excellentCount),
    makeUndItem('good', 'Good', '#2563eb', april.goodCount, august.goodCount),
    makeUndItem('fair', 'Fair', '#d97706', april.fairCount, august.fairCount),
    makeUndItem('needs_support', 'Needs Support', '#e11d48', april.needsSupportCount, august.needsSupportCount),
  ];

  // Filter student reactions strictly to April & August cohorts (excluding Nov/Dec)
  const matchesCohortReaction = (sr: StudentReaction, cohort: Cohort | null) =>
    Boolean(
      cohort &&
        (sr.cohortId === cohort.id ||
          (cohort.code && sr.cohortCode && sr.cohortCode.toUpperCase() === cohort.code.toUpperCase()))
    );

  const aprilReactions = studentReactions.filter((sr) => matchesCohortReaction(sr, baselineCohort));
  const augustReactions = studentReactions.filter((sr) => matchesCohortReaction(sr, comparisonCohort));
  const feelingCounts = new Map<string, number>();
  [...aprilReactions, ...augustReactions].forEach((sr) => {
    (sr.feelingTags || []).forEach((tag) => {
      const clean = String(tag || '').trim();
      if (clean) feelingCounts.set(clean, (feelingCounts.get(clean) || 0) + 1);
    });
  });
  const topFeelings = Array.from(feelingCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([tag, count]) => ({ tag, count }));

  const reactions: ReactionsComparativeSummary = {
    aprilCount: aprilReactions.length,
    augustCount: augustReactions.length,
    totalCount: aprilReactions.length + augustReactions.length,
    aprilPositivePct:
      aprilReactions.length > 0
        ? Math.round(
            (aprilReactions.filter((r) => isPositiveReactionRating(r.bootcampRating)).length /
              aprilReactions.length) *
              100
          )
        : 0,
    augustPositivePct:
      augustReactions.length > 0
        ? Math.round(
            (augustReactions.filter((r) => isPositiveReactionRating(r.bootcampRating)).length /
              augustReactions.length) *
              100
          )
        : 0,
    topFeelings,
  };

  const aprilBaseForRetention = returningCount + aprilOnlyCount;
  const retentionRatePct =
    aprilBaseForRetention > 0 ? Math.round((returningCount / aprilBaseForRetention) * 100) : 0;

  const deltas = {
    enrolledDelta: august.enrolledCount - april.enrolledCount,
    enrolledPctChange: pctChange(april.enrolledCount, august.enrolledCount),
    attendedDelta: august.attendedLearnersCount - april.attendedLearnersCount,
    attendedPctChange: pctChange(april.attendedLearnersCount, august.attendedLearnersCount),
    entriesDelta: august.totalEntries - april.totalEntries,
    attendanceRateDeltaPct: august.attendanceRatePct - april.attendanceRatePct,
    topicsDelta: august.topicsCoveredCount - april.topicsCoveredCount,
    areasDelta: august.learningAreasCount - april.learningAreasCount,
    masteryDeltaPct: august.masteryPct - april.masteryPct,
    supportNeedDeltaPct: august.supportNeedPct - april.supportNeedPct,
  };

  // Generate factual, data-derived narrative insights & recommendations
  const insights: string[] = [];
  if (excludedNovDecCohorts.length > 0) {
    insights.push(
      `Scope strictly covers ${april.label} and ${august.label}. Excluded ${excludedNovDecCohorts
        .map((c) => c.name)
        .join(', ')} as requested.`
    );
  }
  if (baselineCohort && comparisonCohort) {
    const dir =
      deltas.attendedDelta > 0
        ? `grew by +${deltas.attendedDelta} learners (${deltas.attendedPctChange !== null ? `+${deltas.attendedPctChange}%` : 'new'})`
        : deltas.attendedDelta < 0
        ? `declined by ${Math.abs(deltas.attendedDelta)} learners (${deltas.attendedPctChange}%)`
        : 'remained unchanged';
    insights.push(
      `Active attendance ${dir} from April (${april.attendedLearnersCount}/${april.enrolledCount}, ${april.attendanceRatePct}%) to August (${august.attendedLearnersCount}/${august.enrolledCount}, ${august.attendanceRatePct}%).`
    );
    insights.push(
      `Learner retention: ${returningCount} of ${aprilBaseForRetention} April learners (${retentionRatePct}%) returned in August, joined by ${augustNewCount} new August learners (${aprilOnlyCount} did not return).`
    );
  }
  insights.push(
    `Curriculum exposure spans ${learningAreas.length} learning area${learningAreas.length === 1 ? '' : 's'} and ${topics.length} distinct topic${topics.length === 1 ? '' : 's'} (${april.topicsCoveredCount} in April vs. ${august.topicsCoveredCount} in August).`
  );
  if (supportAreas.length > 0) {
    const topSupport = supportAreas[0];
    insights.push(
      `Highest support demand occurred in "${topSupport.areaTitle}" with ${topSupport.supportNeedCount} Fair/Needs-Support ratings (${topSupport.supportNeedPct}% of ${topSupport.ratedCount} rated entries).`
    );
  } else {
    insights.push(
      'No Fair or Needs-Support flags have been recorded yet in the selected April–August registers.'
    );
  }

  const recommendations: string[] = [];
  if (supportAreas.length > 0) {
    const topTwo = supportAreas
      .slice(0, 2)
      .map((a) => `"${a.areaTitle}"`)
      .join(' and ');
    recommendations.push(
      `Schedule targeted revision clinics and hands-on guided labs for ${topTwo}, prioritizing learners with recurring Fair or Needs-Support ratings.`
    );
  }
  if (supportLearners.filter((l) => l.status === 'Still Needs Support').length > 0) {
    const count = supportLearners.filter((l) => l.status === 'Still Needs Support').length;
    recommendations.push(
      `Assign peer-buddy mentoring and one-on-one teacher check-ins for the ${count} continuing learner${count === 1 ? '' : 's'} flagged across both April and August.`
    );
  }
  if (aprilOnlyCount > 0) {
    recommendations.push(
      `Conduct guardian follow-up outreach for the ${aprilOnlyCount} April learner${aprilOnlyCount === 1 ? '' : 's'} who did not return in August to improve holiday retention.`
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      'Continue tracking learner understanding reflections after every session to surface curriculum bottlenecks early.'
    );
  }

  return {
    generatedAt: new Date().toISOString(),
    eligibleCohorts,
    excludedNovDecCohorts,
    baselineCohort,
    comparisonCohort,
    hasAprilCohort: Boolean(baselineCohort),
    hasAugustCohort: Boolean(comparisonCohort),
    april,
    august,
    deltas,
    overlap: {
      returningCount,
      aprilOnlyCount,
      augustNewCount,
      totalUniqueLearnersCount: learnerRows.length,
      retentionRatePct,
      growthRatePct: deltas.attendedPctChange,
      improvedCount,
      maintainedHighCount,
      needsFollowUpCount,
    },
    learnerRows,
    learningAreas,
    topics,
    supportAreas,
    supportTopics,
    supportLearners,
    educationLevels,
    schools,
    understandingComparison,
    reactions,
    insights,
    recommendations,
  };
}
