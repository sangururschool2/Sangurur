import {
  Cohort,
  CohortClass,
  CohortLevel,
  DailyRegister,
  EDUCATION_LEVEL_BANDS,
  EducationLevelKey,
  Learner,
  TimetableTopicSlot,
  WeeklyTimetableEntry,
  classifyEducationLevel,
} from '../types';
import {
  LearnerLikeForAlignment,
  filterTimetableEntriesForLearner,
  resolveLearnerLevelAndClass,
  retrieveDayTimetableLesson,
} from './timetableAlignUtils';
import {
  buildNovDecHolidayWeekTemplates,
  buildUpperJuniorSeniorWeekTemplates,
  isUpperJuniorSeniorTrack,
} from './defaultTimetableTemplates';

export interface ReportLookupContext {
  learners?: Learner[];
  cohorts?: Cohort[];
  levels?: CohortLevel[];
  classes?: CohortClass[];
  timetableEntries?: WeeklyTimetableEntry[];
  fallbackCohort?: Cohort | null;
}

interface CachedContextLookups {
  learnerMap: Map<string, Learner>;
  cohortMap: Map<string, Cohort>;
  levelsByCohort: Map<string, CohortLevel[]>;
  classesByCohort: Map<string, CohortClass[]>;
  timetableByCohort: Map<string, WeeklyTimetableEntry[]>;
  virtualTemplatesByKey: Map<string, WeeklyTimetableEntry[]>;
}

const UPPER_TRACK_LEVEL_KEYS = new Set<EducationLevelKey>([
  'upper_primary',
  'junior_school',
  'senior_school',
]);

const LOWER_TRACK_LEVEL_KEYS = new Set<EducationLevelKey>(['playgroup', 'lower_primary']);

const contextCache = new WeakMap<ReportLookupContext, CachedContextLookups>();

function normalizeText(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function isGenericProgrammeName(programme?: string | null): boolean {
  const norm = normalizeText(programme);
  return (
    !norm ||
    norm === 'all institutional programmes' ||
    norm === 'general' ||
    norm === 'general ict' ||
    norm === 'programme'
  );
}

function getOrBuildContextLookups(context: ReportLookupContext): CachedContextLookups {
  const existing = contextCache.get(context);
  if (existing) return existing;

  const learnerMap = buildLearnerLookup(context.learners);
  const cohortMap = buildCohortLookup(context.cohorts);

  const levelsByCohort = new Map<string, CohortLevel[]>();
  for (const lvl of context.levels || []) {
    if (!lvl?.cohortId) continue;
    const arr = levelsByCohort.get(lvl.cohortId) || [];
    arr.push(lvl);
    levelsByCohort.set(lvl.cohortId, arr);
  }

  const classesByCohort = new Map<string, CohortClass[]>();
  for (const cls of context.classes || []) {
    if (!cls?.cohortId) continue;
    const arr = classesByCohort.get(cls.cohortId) || [];
    arr.push(cls);
    classesByCohort.set(cls.cohortId, arr);
  }

  const timetableByCohort = new Map<string, WeeklyTimetableEntry[]>();
  for (const tt of context.timetableEntries || []) {
    if (!tt) continue;
    if (tt.cohortId) {
      const arr = timetableByCohort.get(tt.cohortId) || [];
      arr.push(tt);
      timetableByCohort.set(tt.cohortId, arr);
    }
    if (tt.cohortCode) {
      const codeKey = `code:${String(tt.cohortCode).trim().toLowerCase()}`;
      const arr = timetableByCohort.get(codeKey) || [];
      arr.push(tt);
      timetableByCohort.set(codeKey, arr);
    }
  }

  const cached: CachedContextLookups = {
    learnerMap,
    cohortMap,
    levelsByCohort,
    classesByCohort,
    timetableByCohort,
    virtualTemplatesByKey: new Map(),
  };
  contextCache.set(context, cached);
  return cached;
}

export function buildLearnerLookup(learners: Learner[] = []): Map<string, Learner> {
  const map = new Map<string, Learner>();
  for (const l of learners) {
    if (!l) continue;
    if (l.id) map.set(String(l.id).trim(), l);
    if (l.learnerId) map.set(String(l.learnerId).trim().toLowerCase(), l);
    if (l.digitalId) map.set(String(l.digitalId).trim().toLowerCase(), l);
  }
  return map;
}

export function buildCohortLookup(cohorts: Cohort[] = []): Map<string, Cohort> {
  const map = new Map<string, Cohort>();
  for (const c of cohorts) {
    if (!c) continue;
    if (c.id) map.set(String(c.id).trim(), c);
    if (c.code) map.set(String(c.code).trim().toLowerCase(), c);
  }
  return map;
}

export function findLearnerForRegister(
  register: DailyRegister,
  learnerMap: Map<string, Learner>
): Learner | undefined {
  if (register.learnerDocId && learnerMap.has(register.learnerDocId)) {
    return learnerMap.get(register.learnerDocId);
  }
  const lid = String(register.learnerId || '').trim().toLowerCase();
  if (lid && learnerMap.has(lid)) {
    return learnerMap.get(lid);
  }
  return undefined;
}

export function findCohortForRegister(
  register: DailyRegister,
  cohortMap: Map<string, Cohort>,
  fallbackCohort?: Cohort | null
): Cohort | undefined {
  if (register.cohortId && cohortMap.has(register.cohortId)) {
    return cohortMap.get(register.cohortId);
  }
  const code = String(register.cohortCode || '').trim().toLowerCase();
  if (code && cohortMap.has(code)) {
    return cohortMap.get(code);
  }
  return fallbackCohort || undefined;
}

function getBandLabel(key: ReturnType<typeof classifyEducationLevel>): string {
  if (key === 'unspecified') return '';
  return EDUCATION_LEVEL_BANDS.find((b) => b.key === key)?.label || '';
}

function buildEffectiveAlignmentLearner(
  register?: Partial<DailyRegister> | null,
  learner?: Learner | null
): LearnerLikeForAlignment {
  return {
    id: learner?.id || register?.learnerDocId,
    grade: learner?.grade || null,
    levelId: learner?.levelId || register?.levelId || null,
    levelName: learner?.levelName || register?.levelName || null,
    classId: learner?.classId || register?.classId || null,
    className: learner?.className || register?.className || null,
    assignedClassIds: learner?.assignedClassIds || null,
  };
}

function buildVirtualTemplateEntries(params: {
  cohort?: Cohort | null;
  cohortId: string;
  cohortCode: string;
  resolvedClass: CohortClass | null;
  resolvedLevel: CohortLevel | null;
  useUpperTrack: boolean;
}): WeeklyTimetableEntry[] {
  const { cohort, cohortId, cohortCode, resolvedClass, resolvedLevel, useUpperTrack } = params;
  const facilitator = resolvedClass?.teacherName || cohort?.teacherName || 'Sangurur Staff';
  const templates = useUpperTrack
    ? buildUpperJuniorSeniorWeekTemplates(facilitator)
    : buildNovDecHolidayWeekTemplates(facilitator);
  const classCourses = resolvedClass?.coursesOffered || [];

  return templates.map((tmpl) => {
    const mappedTopics = useUpperTrack
      ? tmpl.topics
      : classCourses.length > 0
      ? tmpl.topics.map((slot, idx) => ({
          ...slot,
          learningArea: classCourses[idx % classCourses.length]?.title || slot.learningArea,
        }))
      : tmpl.topics;

    return {
      id: `virtual_${useUpperTrack ? 'ujs' : 'lpg'}_w${tmpl.weekNumber}_${resolvedClass?.id || cohortId || 'default'}`,
      cohortId,
      cohortCode,
      levelId: resolvedLevel?.id || resolvedClass?.levelId,
      levelName: resolvedLevel?.name || resolvedClass?.levelName,
      classId: resolvedClass?.id,
      className: resolvedClass?.name,
      programmeTerm: 'Nov/Dec Holiday 2026',
      weekNumber: tmpl.weekNumber,
      weekLabel: tmpl.weekLabel,
      startDate: tmpl.startDate,
      endDate: tmpl.endDate,
      weeklyTheme: tmpl.weeklyTheme,
      topics: mappedTopics,
      createdBy: 'system-template',
      createdAt: '',
    };
  });
}

function findMatchingSlotInList(
  slots: TimetableTopicSlot[],
  topicId?: string | null,
  topicTitle?: string | null
): TimetableTopicSlot | undefined {
  if (!slots || slots.length === 0) return undefined;
  const cleanId = String(topicId || '').trim();
  if (cleanId) {
    const byId = slots.find((s) => s.id === cleanId || s.curriculumTopicId === cleanId);
    if (byId) return byId;
  }
  const normTitle = normalizeText(topicTitle);
  if (normTitle) {
    const byExact = slots.find((s) => normalizeText(s.topicTitle) === normTitle);
    if (byExact) return byExact;
    const byPartial = slots.find(
      (s) =>
        normalizeText(s.topicTitle).includes(normTitle) ||
        normTitle.includes(normalizeText(s.topicTitle))
    );
    if (byPartial) return byPartial;
  }
  return undefined;
}

/**
 * Resolves a clear, human-readable Education Level / Class string for report exports.
 * Example: "Junior School (Grade 7)", "Upper Primary (Grade 5)", "Play Group (PP2)".
 */
export function resolveReportLearnerLevel(
  register?: Partial<DailyRegister> | null,
  learner?: Learner | null,
  cohort?: Cohort | null,
  context?: ReportLookupContext
): string {
  const grade = String(learner?.grade || '').trim();
  const effectiveLearner = buildEffectiveAlignmentLearner(register, learner);

  let resolvedClassName = String(learner?.className || register?.className || '').trim();
  let resolvedLevelName = String(learner?.levelName || register?.levelName || '').trim();

  if (context && (context.levels?.length || context.classes?.length)) {
    const cached = getOrBuildContextLookups(context);
    const targetCohortId = cohort?.id || register?.cohortId || '';
    const cohortLevels = targetCohortId
      ? cached.levelsByCohort.get(targetCohortId) || []
      : context.levels || [];
    const cohortClasses = targetCohortId
      ? cached.classesByCohort.get(targetCohortId) || []
      : context.classes || [];

    const res = resolveLearnerLevelAndClass({
      learner: effectiveLearner,
      cohort: cohort || null,
      levels: cohortLevels,
      classes: cohortClasses,
    });
    if (res.resolvedClass && res.matchedBy !== 'fallback') {
      resolvedClassName = res.resolvedClass.name;
    } else if (!resolvedClassName && res.tierKey !== 'unspecified') {
      resolvedClassName = res.tierLabel;
    }
    if (res.resolvedLevel?.name && !resolvedLevelName) {
      resolvedLevelName = res.resolvedLevel.name;
    }
  }

  const tierKey = classifyEducationLevel(
    grade || resolvedClassName || resolvedLevelName,
    resolvedClassName || resolvedLevelName || cohort?.learningLevel
  );
  const bandLabel = getBandLabel(tierKey);

  // Prefer concise education band or class stream name, paired with grade when helpful
  const primaryLabel =
    resolvedClassName ||
    bandLabel ||
    resolvedLevelName ||
    String(cohort?.learningLevel || '').trim();

  if (primaryLabel && grade) {
    if (primaryLabel.toLowerCase().includes(grade.toLowerCase())) {
      return primaryLabel;
    }
    return `${primaryLabel} (${grade})`;
  }

  return primaryLabel || grade || '—';
}

/**
 * Resolves the Area of Study for a DailyRegister entry, aligned with the level-specific
 * weekly timetable for the learner's education level/class on that session date.
 */
export function resolveReportAreaOfStudy(
  register: DailyRegister,
  cohort?: Cohort | null,
  context?: ReportLookupContext,
  preResolvedLearner?: Learner | null
): string {
  if (register.didStudy === false) {
    return `Did Not Study (${register.nonStudyReason || 'Reason recorded'})`;
  }

  const cached = context ? getOrBuildContextLookups(context) : null;
  const learner =
    preResolvedLearner !== undefined
      ? preResolvedLearner
      : cached
      ? findLearnerForRegister(register, cached.learnerMap)
      : undefined;
  const effectiveCohort =
    cohort ||
    (cached ? findCohortForRegister(register, cached.cohortMap, context?.fallbackCohort) : undefined) ||
    context?.fallbackCohort ||
    null;

  const effectiveLearner = buildEffectiveAlignmentLearner(register, learner);
  const targetCohortId = effectiveCohort?.id || register.cohortId || '';
  const targetCohortCode = effectiveCohort?.code || register.cohortCode || '';

  const cohortLevels = cached
    ? (targetCohortId ? cached.levelsByCohort.get(targetCohortId) : context?.levels) || []
    : context?.levels || [];
  const cohortClasses = cached
    ? (targetCohortId ? cached.classesByCohort.get(targetCohortId) : context?.classes) || []
    : context?.classes || [];

  const cohortTimetableEntries = cached
    ? (targetCohortId
        ? cached.timetableByCohort.get(targetCohortId)
        : targetCohortCode
        ? cached.timetableByCohort.get(`code:${targetCohortCode.trim().toLowerCase()}`)
        : context?.timetableEntries) || []
    : (context?.timetableEntries || []).filter(
        (e) =>
          (targetCohortId && e.cohortId === targetCohortId) ||
          (targetCohortCode && e.cohortCode === targetCohortCode)
      );

  const filtered = filterTimetableEntriesForLearner({
    entries: cohortTimetableEntries,
    learner: effectiveLearner,
    cohort: effectiveCohort,
    levels: cohortLevels,
    classes: cohortClasses,
  });

  const { entries: matchedEntries, resolution, matchedScope } = filtered;
  const registerDate = String(register.date || '').trim();

  // Check if we have a genuine level/class-matched timetable in Firestore,
  // or if we need to fall back to the built-in official level timetable templates.
  const hasSpecificMatch =
    matchedScope === 'class' ||
    matchedScope === 'tier' ||
    matchedScope === 'track' ||
    matchedScope === 'level' ||
    (matchedScope === 'cohort_wide' && resolution.tierKey === 'unspecified');

  let activeEntries = matchedEntries;
  let usingVirtualTemplate = false;

  if (!hasSpecificMatch && registerDate) {
    const useUpperTrack =
      UPPER_TRACK_LEVEL_KEYS.has(resolution.tierKey) ||
      (resolution.tierKey === 'unspecified' &&
        isUpperJuniorSeniorTrack(resolution.resolvedClass, effectiveCohort));
    const hasClearTrack =
      useUpperTrack ||
      LOWER_TRACK_LEVEL_KEYS.has(resolution.tierKey) ||
      Boolean(resolution.resolvedClass) ||
      Boolean(effectiveCohort);

    if (hasClearTrack) {
      const cacheKey = `${targetCohortId || 'none'}|${resolution.resolvedClass?.id || 'none'}|${useUpperTrack ? 'ujs' : 'lpg'}`;
      let virtualEntries = cached?.virtualTemplatesByKey.get(cacheKey);
      if (!virtualEntries) {
        virtualEntries = buildVirtualTemplateEntries({
          cohort: effectiveCohort,
          cohortId: targetCohortId,
          cohortCode: targetCohortCode,
          resolvedClass: resolution.resolvedClass,
          resolvedLevel: resolution.resolvedLevel,
          useUpperTrack,
        });
        cached?.virtualTemplatesByKey.set(cacheKey, virtualEntries);
      }
      const virtualAligned = retrieveDayTimetableLesson({
        entries: virtualEntries,
        dateYmd: registerDate,
      });
      if (virtualAligned.isExactDateWeekMatch) {
        activeEntries = virtualEntries;
        usingVirtualTemplate = true;
      }
    }
  }

  if (activeEntries.length > 0 && registerDate) {
    const aligned = retrieveDayTimetableLesson({
      entries: activeEntries,
      dateYmd: registerDate,
    });

    if (aligned.isExactDateWeekMatch) {
      // 1. Match recorded topic against the day's scheduled timetable slots for this level
      const matchedDaySlot = findMatchingSlotInList(
        aligned.matchingSlots,
        register.topicId,
        register.topicTitle
      );
      if (matchedDaySlot?.learningArea?.trim()) {
        return matchedDaySlot.learningArea.trim();
      }

      // 2. Use the primary scheduled slot for this level and weekday
      if (aligned.primarySlot?.learningArea?.trim()) {
        return aligned.primarySlot.learningArea.trim();
      }

      // 3. Match topic anywhere in that week's scheduled timetable for this level
      const weekTopics = aligned.matchedWeek?.topics || [];
      const matchedWeekSlot = findMatchingSlotInList(
        weekTopics,
        register.topicId,
        register.topicTitle
      );
      if (matchedWeekSlot?.learningArea?.trim()) {
        return matchedWeekSlot.learningArea.trim();
      }

      // 4. Preserve stored learningAreaTitle only if it belongs to this level's week timetable; else take week's area
      const recordedArea = String(register.learningAreaTitle || '').trim();
      const weekAreas = weekTopics
        .map((t) => String(t.learningArea || '').trim())
        .filter(Boolean);
      if (recordedArea && weekAreas.some((a) => normalizeText(a) === normalizeText(recordedArea))) {
        return recordedArea;
      }
      if (weekAreas[0]) {
        return weekAreas[0];
      }
    } else if (!usingVirtualTemplate) {
      // Outside exact week date range on real Firestore entries: check if topic matches a level slot
      const allLevelSlots = activeEntries.flatMap((w) => w.topics || []);
      const matchedAnySlot = findMatchingSlotInList(
        allLevelSlots,
        register.topicId,
        register.topicTitle
      );
      if (matchedAnySlot?.learningArea?.trim()) {
        return matchedAnySlot.learningArea.trim();
      }
    }
  }

  const area = String(register.learningAreaTitle || '').trim();
  if (area && !isGenericProgrammeName(area)) return area;

  const classCourseTitle = String(resolution.resolvedClass?.coursesOffered?.[0]?.title || '').trim();
  if (classCourseTitle) return classCourseTitle;

  const programme = String(effectiveCohort?.programme || '').trim();
  if (programme && !isGenericProgrammeName(programme)) {
    return programme;
  }

  if (area) return area;

  const modTitle = String(register.moduleTitle || '').trim();
  if (modTitle) return modTitle;

  return programme || '—';
}

/**
 * Resolves Learner Full Name for a DailyRegister entry.
 */
export function resolveReportLearnerName(
  register: DailyRegister,
  learner?: Learner | null
): string {
  return (
    String(register.learnerName || '').trim() ||
    String(learner?.fullName || '').trim() ||
    String(register.learnerId || '').trim() ||
    '—'
  );
}
