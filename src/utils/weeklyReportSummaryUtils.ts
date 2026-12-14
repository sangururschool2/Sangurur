import { Cohort, DailyRegister, Learner, UnderstandingLevel } from '../types';
import {
  ReportLookupContext,
  buildCohortLookup,
  buildLearnerLookup,
  findCohortForRegister,
  findLearnerForRegister,
  resolveReportAreaOfStudy,
  resolveReportLearnerLevel,
  resolveReportLearnerName,
} from './reportFieldUtils';
import { getRegisterCoveredTopics } from './syllabusCoverageUtils';

export type NormalizedGender = 'male' | 'female' | 'other' | 'unspecified';

export function normalizeGenderCategory(raw?: string | null): NormalizedGender {
  const val = String(raw || '')
    .trim()
    .toLowerCase();
  if (!val) return 'unspecified';
  if (val === 'male' || val === 'm' || val === 'boy' || val === 'boys') return 'male';
  if (val === 'female' || val === 'f' || val === 'girl' || val === 'girls') return 'female';
  if (val === 'other' || val === 'prefer_not_to_say') return 'other';
  return 'other';
}

export function formatGenderDisplay(raw?: string | null): string {
  const cat = normalizeGenderCategory(raw);
  if (cat === 'male') return 'Male';
  if (cat === 'female') return 'Female';
  if (cat === 'other') return 'Other';
  return 'Unspecified';
}

export function formatUnderstandingLabel(level?: UnderstandingLevel | string | null): string {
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
      return 'Not Rated';
  }
}

export interface GenderCounts {
  total: number;
  male: number;
  female: number;
  other: number;
  unspecified: number;
  otherOrUnspecified: number;
  malePct: number;
  femalePct: number;
  otherOrUnspecifiedPct: number;
}

export function computeGenderCounts(learners: Learner[]): GenderCounts {
  let male = 0;
  let female = 0;
  let other = 0;
  let unspecified = 0;

  for (const lr of learners) {
    const cat = normalizeGenderCategory(lr?.gender);
    if (cat === 'male') male++;
    else if (cat === 'female') female++;
    else if (cat === 'other') other++;
    else unspecified++;
  }

  const total = learners.length;
  const otherOrUnspecified = other + unspecified;
  return {
    total,
    male,
    female,
    other,
    unspecified,
    otherOrUnspecified,
    malePct: total > 0 ? Math.round((male / total) * 100) : 0,
    femalePct: total > 0 ? Math.round((female / total) * 100) : 0,
    otherOrUnspecifiedPct: total > 0 ? Math.round((otherOrUnspecified / total) * 100) : 0,
  };
}

export interface WeeklyTaughtTopicSummary {
  key: string;
  dates: string[];
  dateRangeLabel: string;
  level: string;
  areaOfStudy: string;
  topicTaught: string;
  didStudy: boolean;
  learnerCount: number;
  presentOrLateCount: number;
  absentOrExcusedCount: number;
  excellentCount: number;
  goodCount: number;
  fairCount: number;
  needsSupportCount: number;
  unratedCount: number;
  assessedCount: number;
  positivePct: number | null;
  dominantUnderstanding: string;
  understandingSummaryText: string;
}

export interface WeeklyLearnerSummaryRow {
  learnerKey: string;
  learnerName: string;
  digitalId: string;
  gender: string;
  level: string;
  totalEntries: number;
  presentOrLateCount: number;
  areasTaught: string[];
  topicsTaught: string[];
  excellentCount: number;
  goodCount: number;
  fairCount: number;
  needsSupportCount: number;
  assessedCount: number;
  positivePct: number | null;
  overallUnderstanding: string;
  supportNotes: string;
}

export interface WeeklyReportOverview {
  totalEntries: number;
  distinctDatesCount: number;
  uniqueLearnersCount: number;
  maleLearnersCount: number;
  femaleLearnersCount: number;
  otherGenderLearnersCount: number;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  excusedCount: number;
  attendanceRatePct: number;
  studiedCount: number;
  didNotStudyCount: number;
  assessedCount: number;
  excellentCount: number;
  goodCount: number;
  fairCount: number;
  needsSupportCount: number;
  excellentPct: number;
  goodPct: number;
  fairPct: number;
  needsSupportPct: number;
  positivePct: number;
  overallUnderstandingLabel: string;
  topicsTaughtCount: number;
  areasOfStudyCount: number;
}

export interface WeeklyReportSummary {
  overview: WeeklyReportOverview;
  taughtTopics: WeeklyTaughtTopicSummary[];
  learnerSummaries: WeeklyLearnerSummaryRow[];
}

function resolveDominantUnderstanding(counts: {
  excellent: number;
  good: number;
  fair: number;
  needs_support: number;
  didNotStudyOnly?: boolean;
}): { label: string; positivePct: number | null } {
  const assessed = counts.excellent + counts.good + counts.fair + counts.needs_support;
  if (assessed === 0) {
    return {
      label: counts.didNotStudyOnly ? 'Did Not Study' : 'Not Rated',
      positivePct: null,
    };
  }
  const weightedAvg =
    (counts.excellent * 4 + counts.good * 3 + counts.fair * 2 + counts.needs_support * 1) / assessed;
  const positivePct = Math.round(((counts.excellent + counts.good) / assessed) * 100);

  let label = 'Fair';
  if (weightedAvg >= 3.5) label = 'Excellent';
  else if (weightedAvg >= 2.6) label = 'Good';
  else if (weightedAvg >= 1.75) label = 'Fair';
  else label = 'Needs Support';

  return { label, positivePct };
}

export function computeWeeklyReportSummary(
  registers: DailyRegister[],
  context?: ReportLookupContext
): WeeklyReportSummary {
  const learnerMap = buildLearnerLookup(context?.learners);
  const cohortMap = buildCohortLookup(context?.cohorts);

  const uniqueDates = new Set<string>();
  const uniqueLearnerMap = new Map<string, NormalizedGender>();

  let presentCount = 0;
  let lateCount = 0;
  let absentCount = 0;
  let excusedCount = 0;
  let studiedCount = 0;
  let didNotStudyCount = 0;

  let excellentCount = 0;
  let goodCount = 0;
  let fairCount = 0;
  let needsSupportCount = 0;

  const uniqueTopics = new Set<string>();
  const uniqueAreas = new Set<string>();

  interface TopicAcc {
    key: string;
    dates: Set<string>;
    level: string;
    areaOfStudy: string;
    topicTaught: string;
    didStudy: boolean;
    learnerKeys: Set<string>;
    presentOrLateCount: number;
    absentOrExcusedCount: number;
    excellentCount: number;
    goodCount: number;
    fairCount: number;
    needsSupportCount: number;
    unratedCount: number;
  }

  interface LearnerAcc {
    learnerKey: string;
    learnerName: string;
    digitalId: string;
    gender: string;
    level: string;
    totalEntries: number;
    presentOrLateCount: number;
    areasTaught: Set<string>;
    topicsTaught: Set<string>;
    excellentCount: number;
    goodCount: number;
    fairCount: number;
    needsSupportCount: number;
    notes: Set<string>;
  }

  const topicAccMap = new Map<string, TopicAcc>();
  const learnerAccMap = new Map<string, LearnerAcc>();

  for (const r of registers) {
    if (r.date) uniqueDates.add(r.date);

    const lr = findLearnerForRegister(r, learnerMap);
    const cohort = findCohortForRegister(r, cohortMap, context?.fallbackCohort);

    const learnerKey = String(r.learnerDocId || r.learnerId || r.learnerName || r.id).trim();
    const learnerName = resolveReportLearnerName(r, lr);
    const digitalId = String(r.learnerId || lr?.digitalId || lr?.learnerId || '—').trim();
    const genderCat = normalizeGenderCategory(lr?.gender);
    const genderLabel = formatGenderDisplay(lr?.gender);
    const levelLabel = resolveReportLearnerLevel(r, lr, cohort, context);
    const areaOfStudy = resolveReportAreaOfStudy(r, cohort, context, lr);

    uniqueLearnerMap.set(learnerKey, genderCat);

    if (r.status === 'present') presentCount++;
    else if (r.status === 'late') lateCount++;
    else if (r.status === 'absent') absentCount++;
    else if (r.status === 'excused') excusedCount++;

    const didStudy = r.didStudy !== false;
    if (didStudy) studiedCount++;
    else didNotStudyCount++;

    if (didStudy) {
      if (r.understandingLevel === 'excellent') excellentCount++;
      else if (r.understandingLevel === 'good') goodCount++;
      else if (r.understandingLevel === 'fair') fairCount++;
      else if (r.understandingLevel === 'needs_support') needsSupportCount++;
    }

    const topicEntries = !didStudy
      ? [
          {
            topicTitle: `Did Not Study (${r.nonStudyReason || 'Reason recorded'})`,
            areaOfStudy,
            understandingLevel: null as UnderstandingLevel | null,
          },
        ]
      : (() => {
          const rawCovered = getRegisterCoveredTopics(r);
          if (rawCovered.length > 0) {
            return rawCovered.map((item) => ({
              topicTitle: String(item.topicTitle || '').trim() || 'General Session',
              areaOfStudy:
                String(item.learningAreaTitle || '').trim() ||
                areaOfStudy,
              understandingLevel: item.understandingLevel ?? r.understandingLevel ?? null,
            }));
          }
          const fallbackTitle =
            String(r.topicTitle || '').trim() ||
            String(r.moduleTitle || '').trim() ||
            (areaOfStudy !== '—' ? `${areaOfStudy} Session` : 'General Session');
          return [
            {
              topicTitle: fallbackTitle,
              areaOfStudy,
              understandingLevel: r.understandingLevel ?? null,
            },
          ];
        })();

    // 2. Group by Learner (once per register for attendance, all topics/areas added)
    let lAcc = learnerAccMap.get(learnerKey);
    if (!lAcc) {
      lAcc = {
        learnerKey,
        learnerName,
        digitalId,
        gender: genderLabel,
        level: levelLabel,
        totalEntries: 0,
        presentOrLateCount: 0,
        areasTaught: new Set<string>(),
        topicsTaught: new Set<string>(),
        excellentCount: 0,
        goodCount: 0,
        fairCount: 0,
        needsSupportCount: 0,
        notes: new Set<string>(),
      };
      learnerAccMap.set(learnerKey, lAcc);
    }

    lAcc.totalEntries++;
    if (r.status === 'present' || r.status === 'late') lAcc.presentOrLateCount++;
    if (didStudy) {
      if (r.understandingLevel === 'excellent') lAcc.excellentCount++;
      else if (r.understandingLevel === 'good') lAcc.goodCount++;
      else if (r.understandingLevel === 'fair') lAcc.fairCount++;
      else if (r.understandingLevel === 'needs_support') lAcc.needsSupportCount++;
    }
    const noteText =
      String(r.reflectionDifficult || '').trim() ||
      String(r.teacherNote || '').trim() ||
      (!didStudy && r.nonStudyReason ? `No study: ${r.nonStudyReason}` : '');
    if (noteText) lAcc.notes.add(noteText);

    // 1. Group by Level + Area of Study + Topic Taught + didStudy
    for (const te of topicEntries) {
      if (didStudy && te.topicTitle !== '—') uniqueTopics.add(te.topicTitle);
      if (didStudy && te.areaOfStudy && te.areaOfStudy !== '—') uniqueAreas.add(te.areaOfStudy);
      if (didStudy) {
        if (te.areaOfStudy && te.areaOfStudy !== '—') lAcc.areasTaught.add(te.areaOfStudy);
        if (te.topicTitle) lAcc.topicsTaught.add(te.topicTitle);
      }

      const topicKey = `${levelLabel.toLowerCase()}||${te.areaOfStudy.toLowerCase()}||${te.topicTitle.toLowerCase()}||${didStudy ? '1' : '0'}`;
      let tAcc = topicAccMap.get(topicKey);
      if (!tAcc) {
        tAcc = {
          key: topicKey,
          dates: new Set<string>(),
          level: levelLabel,
          areaOfStudy: te.areaOfStudy,
          topicTaught: te.topicTitle,
          didStudy,
          learnerKeys: new Set<string>(),
          presentOrLateCount: 0,
          absentOrExcusedCount: 0,
          excellentCount: 0,
          goodCount: 0,
          fairCount: 0,
          needsSupportCount: 0,
          unratedCount: 0,
        };
        topicAccMap.set(topicKey, tAcc);
      }

      if (r.date) tAcc.dates.add(r.date);
      tAcc.learnerKeys.add(learnerKey);
      if (r.status === 'present' || r.status === 'late') tAcc.presentOrLateCount++;
      else tAcc.absentOrExcusedCount++;

      if (!didStudy) {
        tAcc.unratedCount++;
      } else if (te.understandingLevel === 'excellent') {
        tAcc.excellentCount++;
      } else if (te.understandingLevel === 'good') {
        tAcc.goodCount++;
      } else if (te.understandingLevel === 'fair') {
        tAcc.fairCount++;
      } else if (te.understandingLevel === 'needs_support') {
        tAcc.needsSupportCount++;
      } else {
        tAcc.unratedCount++;
      }
    }
  }

  let maleLearnersCount = 0;
  let femaleLearnersCount = 0;
  let otherGenderLearnersCount = 0;
  uniqueLearnerMap.forEach((g) => {
    if (g === 'male') maleLearnersCount++;
    else if (g === 'female') femaleLearnersCount++;
    else otherGenderLearnersCount++;
  });

  const totalEntries = registers.length;
  const assessedCount = excellentCount + goodCount + fairCount + needsSupportCount;
  const overallDom = resolveDominantUnderstanding({
    excellent: excellentCount,
    good: goodCount,
    fair: fairCount,
    needs_support: needsSupportCount,
  });

  const taughtTopics: WeeklyTaughtTopicSummary[] = Array.from(topicAccMap.values())
    .map((t) => {
      const sortedDates = Array.from(t.dates).sort();
      const dateRangeLabel =
        sortedDates.length === 0
          ? '—'
          : sortedDates.length === 1
          ? sortedDates[0]
          : sortedDates.length <= 2
          ? sortedDates.join(', ')
          : `${sortedDates[0]} to ${sortedDates[sortedDates.length - 1]} (${sortedDates.length}d)`;

      const tAssessed = t.excellentCount + t.goodCount + t.fairCount + t.needsSupportCount;
      const dom = resolveDominantUnderstanding({
        excellent: t.excellentCount,
        good: t.goodCount,
        fair: t.fairCount,
        needs_support: t.needsSupportCount,
        didNotStudyOnly: !t.didStudy,
      });

      const parts: string[] = [];
      if (t.excellentCount > 0) parts.push(`${t.excellentCount} Exc`);
      if (t.goodCount > 0) parts.push(`${t.goodCount} Good`);
      if (t.fairCount > 0) parts.push(`${t.fairCount} Fair`);
      if (t.needsSupportCount > 0) parts.push(`${t.needsSupportCount} Support`);
      const understandingSummaryText = !t.didStudy
        ? 'No Study Logged'
        : tAssessed === 0
        ? 'Not Rated'
        : `${dom.label} (${dom.positivePct}% Positive • ${parts.join(', ')})`;

      return {
        key: t.key,
        dates: sortedDates,
        dateRangeLabel,
        level: t.level,
        areaOfStudy: t.areaOfStudy,
        topicTaught: t.topicTaught,
        didStudy: t.didStudy,
        learnerCount: t.learnerKeys.size,
        presentOrLateCount: t.presentOrLateCount,
        absentOrExcusedCount: t.absentOrExcusedCount,
        excellentCount: t.excellentCount,
        goodCount: t.goodCount,
        fairCount: t.fairCount,
        needsSupportCount: t.needsSupportCount,
        unratedCount: t.unratedCount,
        assessedCount: tAssessed,
        positivePct: dom.positivePct,
        dominantUnderstanding: dom.label,
        understandingSummaryText,
      };
    })
    .sort((a, b) => {
      if (a.didStudy !== b.didStudy) return a.didStudy ? -1 : 1;
      if (b.learnerCount !== a.learnerCount) return b.learnerCount - a.learnerCount;
      const dateA = a.dates[0] || '';
      const dateB = b.dates[0] || '';
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      return a.topicTaught.localeCompare(b.topicTaught);
    });

  const learnerSummaries: WeeklyLearnerSummaryRow[] = Array.from(learnerAccMap.values())
    .map((l) => {
      const lAssessed = l.excellentCount + l.goodCount + l.fairCount + l.needsSupportCount;
      const dom = resolveDominantUnderstanding({
        excellent: l.excellentCount,
        good: l.goodCount,
        fair: l.fairCount,
        needs_support: l.needsSupportCount,
      });
      return {
        learnerKey: l.learnerKey,
        learnerName: l.learnerName,
        digitalId: l.digitalId,
        gender: l.gender,
        level: l.level,
        totalEntries: l.totalEntries,
        presentOrLateCount: l.presentOrLateCount,
        areasTaught: Array.from(l.areasTaught),
        topicsTaught: Array.from(l.topicsTaught),
        excellentCount: l.excellentCount,
        goodCount: l.goodCount,
        fairCount: l.fairCount,
        needsSupportCount: l.needsSupportCount,
        assessedCount: lAssessed,
        positivePct: dom.positivePct,
        overallUnderstanding: dom.label,
        supportNotes: Array.from(l.notes).slice(0, 2).join('; ') || '—',
      };
    })
    .sort((a, b) => a.learnerName.localeCompare(b.learnerName));

  return {
    overview: {
      totalEntries,
      distinctDatesCount: uniqueDates.size,
      uniqueLearnersCount: uniqueLearnerMap.size,
      maleLearnersCount,
      femaleLearnersCount,
      otherGenderLearnersCount,
      presentCount,
      lateCount,
      absentCount,
      excusedCount,
      attendanceRatePct:
        totalEntries > 0 ? Math.round(((presentCount + lateCount) / totalEntries) * 100) : 0,
      studiedCount,
      didNotStudyCount,
      assessedCount,
      excellentCount,
      goodCount,
      fairCount,
      needsSupportCount,
      excellentPct: assessedCount > 0 ? Math.round((excellentCount / assessedCount) * 100) : 0,
      goodPct: assessedCount > 0 ? Math.round((goodCount / assessedCount) * 100) : 0,
      fairPct: assessedCount > 0 ? Math.round((fairCount / assessedCount) * 100) : 0,
      needsSupportPct:
        assessedCount > 0 ? Math.round((needsSupportCount / assessedCount) * 100) : 0,
      positivePct: overallDom.positivePct ?? 0,
      overallUnderstandingLabel: overallDom.label,
      topicsTaughtCount: uniqueTopics.size,
      areasOfStudyCount: uniqueAreas.size,
    },
    taughtTopics,
    learnerSummaries,
  };
}
