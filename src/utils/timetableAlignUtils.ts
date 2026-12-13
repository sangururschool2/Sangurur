import {
  Cohort,
  CohortClass,
  CohortLevel,
  EDUCATION_LEVEL_BANDS,
  EducationLevelKey,
  TimetableTopicSlot,
  WeeklyTimetableEntry,
  classifyEducationLevel,
} from '../types';

export interface LearnerLikeForAlignment {
  id?: string;
  grade?: string | null;
  levelId?: string | null;
  levelName?: string | null;
  classId?: string | null;
  className?: string | null;
  assignedClassIds?: string[] | null;
}

export interface CohortMembershipLike {
  cohortId?: string | null;
  levelId?: string | null;
  levelName?: string | null;
  classId?: string | null;
  className?: string | null;
  status?: string | null;
}

export interface ResolvedLevelAndClass {
  resolvedClass: CohortClass | null;
  resolvedLevel: CohortLevel | null;
  tierKey: EducationLevelKey;
  tierLabel: string;
  shortRange: string;
  matchedBy: 'explicit' | 'assigned_class' | 'class_name' | 'grade_level' | 'track_family' | 'fallback' | 'none';
}

export function mergeLearnerWithCohortMembership<T extends LearnerLikeForAlignment>(
  learner?: T | null,
  membership?: CohortMembershipLike | null
): LearnerLikeForAlignment | null {
  if (!learner && !membership) return null;
  if (!membership || membership.status === 'removed') return learner || null;
  const assignedClassIds = Array.from(
    new Set(
      [
        ...(membership.classId ? [String(membership.classId)] : []),
        ...(Array.isArray(learner?.assignedClassIds) ? learner!.assignedClassIds : []),
      ].filter(Boolean)
    )
  );
  return {
    ...(learner || {}),
    levelId: membership.levelId || learner?.levelId || null,
    levelName: membership.levelName || learner?.levelName || null,
    classId: membership.classId || learner?.classId || null,
    className: membership.className || learner?.className || null,
    assignedClassIds,
  };
}

function normalizeLabel(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\-_–—]+/g, ' ')
    .replace(/\s+/g, ' ');
}

export interface DayTimetableAlignment {
  matchedWeek: WeeklyTimetableEntry | null;
  isExactDateWeekMatch: boolean;
  weekday: string;
  matchingSlots: TimetableTopicSlot[];
  primarySlot: TimetableTopicSlot | null;
  hasScheduledClassForDay: boolean;
}

const UPPER_TRACK_KEYS = new Set<EducationLevelKey>([
  'upper_primary',
  'junior_school',
  'senior_school',
]);

const LOWER_TRACK_KEYS = new Set<EducationLevelKey>(['playgroup', 'lower_primary']);

const WEEKDAY_MAP: Record<string, string> = {
  mon: 'Monday',
  monday: 'Monday',
  tue: 'Tuesday',
  tues: 'Tuesday',
  tuesday: 'Tuesday',
  wed: 'Wednesday',
  wednesday: 'Wednesday',
  thu: 'Thursday',
  thur: 'Thursday',
  thurs: 'Thursday',
  thursday: 'Thursday',
  fri: 'Friday',
  friday: 'Friday',
  sat: 'Saturday',
  saturday: 'Saturday',
  sun: 'Sunday',
  sunday: 'Sunday',
};

export function normalizeWeekdayName(raw?: string | null): string {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return '';
  if (WEEKDAY_MAP[clean]) return WEEKDAY_MAP[clean];
  for (const [k, v] of Object.entries(WEEKDAY_MAP)) {
    if (clean.startsWith(k)) return v;
  }
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function getUtcWeekdayName(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function getEducationTierMeta(tierKey: EducationLevelKey): {
  tierKey: EducationLevelKey;
  tierLabel: string;
  shortRange: string;
} {
  const band = EDUCATION_LEVEL_BANDS.find((b) => b.key === tierKey);
  if (band) {
    return {
      tierKey,
      tierLabel: band.label,
      shortRange: band.shortRange,
    };
  }
  return {
    tierKey: 'unspecified',
    tierLabel: 'General Level',
    shortRange: '',
  };
}

export function getLearnerEducationTier(
  learner?: LearnerLikeForAlignment | null,
  cohort?: Pick<Cohort, 'learningLevel' | 'name'> | null,
  cohortClass?: Pick<CohortClass, 'name' | 'gradeBand' | 'levelName' | 'code'> | null,
  cohortLevel?: Pick<CohortLevel, 'name'> | null
): { tierKey: EducationLevelKey; tierLabel: string; shortRange: string } {
  const candidatePairs: Array<[string | null | undefined, string | null | undefined]> = [
    [learner?.grade, learner?.className || learner?.levelName],
    [cohortClass?.gradeBand || cohortClass?.name, cohortClass?.levelName || cohortClass?.code],
    [cohortLevel?.name, cohort?.learningLevel],
    [cohort?.learningLevel, cohort?.name],
  ];

  for (const [primary, fallback] of candidatePairs) {
    const key = classifyEducationLevel(primary, fallback);
    if (key !== 'unspecified') {
      return getEducationTierMeta(key);
    }
  }

  return {
    tierKey: 'unspecified',
    tierLabel: cohortClass?.name || learner?.className || learner?.levelName || cohort?.learningLevel || 'General Level',
    shortRange: cohortClass?.gradeBand || learner?.grade || '',
  };
}

function classifyCohortClassTier(cls: CohortClass): EducationLevelKey {
  const direct = classifyEducationLevel(cls.gradeBand || cls.name, cls.levelName || cls.code);
  if (direct !== 'unspecified') return direct;
  const code = String(cls.code || '').trim().toUpperCase();
  if (code === 'PG') return 'playgroup';
  if (code === 'LP') return 'lower_primary';
  if (code === 'UP') return 'upper_primary';
  if (code === 'JS' || code === 'JSS') return 'junior_school';
  if (code === 'SS') return 'senior_school';
  return 'unspecified';
}

function isSameTrackFamily(a: EducationLevelKey, b: EducationLevelKey): boolean {
  if (a === 'unspecified' || b === 'unspecified') return false;
  if (a === b) return true;
  if (UPPER_TRACK_KEYS.has(a) && UPPER_TRACK_KEYS.has(b)) return true;
  if (LOWER_TRACK_KEYS.has(a) && LOWER_TRACK_KEYS.has(b)) return true;
  return false;
}

export function resolveLearnerLevelAndClass(params: {
  learner?: LearnerLikeForAlignment | null;
  membership?: CohortMembershipLike | null;
  cohort?: Cohort | null;
  levels?: CohortLevel[];
  classes?: CohortClass[];
  preferredClassId?: string | null;
}): ResolvedLevelAndClass {
  const { cohort, levels = [], classes = [], preferredClassId } = params;
  const learner = mergeLearnerWithCohortMembership(params.learner, params.membership);
  const scopedClasses = cohort ? classes.filter((c) => c.cohortId === cohort.id) : classes;
  const scopedLevels = cohort ? levels.filter((l) => l.cohortId === cohort.id) : levels;

  // Resolve learner's assigned level within this cohort (by levelId or normalized levelName)
  const directLevel: CohortLevel | null = (() => {
    if (learner?.levelId) {
      const byId = scopedLevels.find((l) => l.id === learner.levelId);
      if (byId) return byId;
    }
    const targetLevelName = normalizeLabel(learner?.levelName);
    if (targetLevelName) {
      const byName = scopedLevels.find(
        (l) =>
          normalizeLabel(l.name) === targetLevelName ||
          normalizeLabel(l.code) === targetLevelName
      );
      if (byName) return byName;
    }
    return null;
  })();

  // Prefer classes inside the learner's assigned level when a cohort contains multiple levels
  const levelPreferredClasses = directLevel
    ? [
        ...scopedClasses.filter((c) => c.levelId === directLevel.id),
        ...scopedClasses.filter((c) => c.levelId !== directLevel.id),
      ]
    : scopedClasses;

  const pickLevelForClass = (cls: CohortClass | null): CohortLevel | null => {
    if (cls?.levelId) {
      const found = scopedLevels.find((l) => l.id === cls.levelId) || levels.find((l) => l.id === cls.levelId);
      if (found) return found;
    }
    if (directLevel) return directLevel;
    if (learner?.levelId) {
      const found = scopedLevels.find((l) => l.id === learner.levelId) || levels.find((l) => l.id === learner.levelId);
      if (found) return found;
    }
    return null;
  };

  // 1. Explicit class selection (only if valid in this cohort)
  if (preferredClassId) {
    const explicit = scopedClasses.find((c) => c.id === preferredClassId);
    if (explicit) {
      const lvl = pickLevelForClass(explicit);
      const tier = getLearnerEducationTier(learner, cohort, explicit, lvl);
      return {
        resolvedClass: explicit,
        resolvedLevel: lvl,
        ...tier,
        matchedBy: 'explicit',
      };
    }
  }

  // 2. Learner's assigned classId (from cohortMembers or learner profile) in this cohort
  if (learner?.classId) {
    const assigned = levelPreferredClasses.find((c) => c.id === learner.classId);
    if (assigned) {
      const lvl = pickLevelForClass(assigned);
      const tier = getLearnerEducationTier(learner, cohort, assigned, lvl);
      return {
        resolvedClass: assigned,
        resolvedLevel: lvl,
        ...tier,
        matchedBy: 'assigned_class',
      };
    }
  }

  if (Array.isArray(learner?.assignedClassIds) && learner.assignedClassIds.length > 0) {
    const fromArr = levelPreferredClasses.find((c) => learner.assignedClassIds!.includes(c.id));
    if (fromArr) {
      const lvl = pickLevelForClass(fromArr);
      const tier = getLearnerEducationTier(learner, cohort, fromArr, lvl);
      return {
        resolvedClass: fromArr,
        resolvedLevel: lvl,
        ...tier,
        matchedBy: 'assigned_class',
      };
    }
  }

  // 3. Match by Learner's explicit className (within assigned level first, then cohort)
  const targetClassName = normalizeLabel(learner?.className);
  if (targetClassName && levelPreferredClasses.length > 0) {
    const byClassName = levelPreferredClasses.find(
      (c) =>
        normalizeLabel(c.name) === targetClassName ||
        normalizeLabel(c.code) === targetClassName
    );
    if (byClassName) {
      const lvl = pickLevelForClass(byClassName);
      const tier = getLearnerEducationTier(learner, cohort, byClassName, lvl);
      return {
        resolvedClass: byClassName,
        resolvedLevel: lvl,
        ...tier,
        matchedBy: 'class_name',
      };
    }
  }

  // 4. Match by Learner's Grade / Level (preferring classes inside directLevel if set)
  const learnerTier = getLearnerEducationTier(learner, cohort, null, directLevel);
  if (learnerTier.tierKey !== 'unspecified' && levelPreferredClasses.length > 0) {
    const exactTierClass = levelPreferredClasses.find((c) => classifyCohortClassTier(c) === learnerTier.tierKey);
    if (exactTierClass) {
      const lvl = pickLevelForClass(exactTierClass);
      const tier = getLearnerEducationTier(learner, cohort, exactTierClass, lvl);
      return {
        resolvedClass: exactTierClass,
        resolvedLevel: lvl,
        ...tier,
        matchedBy: 'grade_level',
      };
    }

    // 5. Match same curriculum track family (Upper Primary / Junior / Senior vs Playgroup / Lower Primary)
    const trackFamilyClass = levelPreferredClasses.find((c) =>
      isSameTrackFamily(classifyCohortClassTier(c), learnerTier.tierKey)
    );
    if (trackFamilyClass) {
      const lvl = pickLevelForClass(trackFamilyClass);
      return {
        resolvedClass: trackFamilyClass,
        resolvedLevel: lvl,
        ...learnerTier,
        matchedBy: 'track_family',
      };
    }
  }

  // 6. Fallback to first class inside learner's level (or cohort)
  if (levelPreferredClasses.length > 0) {
    const first = levelPreferredClasses[0];
    const lvl = pickLevelForClass(first);
    const tier =
      learnerTier.tierKey !== 'unspecified'
        ? learnerTier
        : getLearnerEducationTier(learner, cohort, first, lvl);
    return {
      resolvedClass: first,
      resolvedLevel: lvl,
      ...tier,
      matchedBy: 'fallback',
    };
  }

  const fallbackLvl = pickLevelForClass(null);
  return {
    resolvedClass: null,
    resolvedLevel: fallbackLvl,
    ...getLearnerEducationTier(learner, cohort, null, fallbackLvl),
    matchedBy: 'none',
  };
}

export function sortTimetableEntries(entries: WeeklyTimetableEntry[]): WeeklyTimetableEntry[] {
  return [...entries].sort((a, b) => {
    if (a.startDate !== b.startDate) {
      return String(a.startDate || '').localeCompare(String(b.startDate || ''));
    }
    return (Number(a.weekNumber) || 0) - (Number(b.weekNumber) || 0);
  });
}

export type TimetableMatchScope =
  | 'class'
  | 'tier'
  | 'track'
  | 'level'
  | 'fallback_class'
  | 'cohort_wide'
  | 'all'
  | 'none';

export function filterTimetableEntriesForLearner(params: {
  entries: WeeklyTimetableEntry[];
  learner?: LearnerLikeForAlignment | null;
  membership?: CohortMembershipLike | null;
  cohort?: Cohort | null;
  levels?: CohortLevel[];
  classes?: CohortClass[];
  preferredClassId?: string | null;
}): {
  entries: WeeklyTimetableEntry[];
  resolution: ResolvedLevelAndClass;
  matchedScope: TimetableMatchScope;
} {
  const { entries, membership, cohort, levels = [], classes = [], preferredClassId } = params;
  const effectiveLearner = mergeLearnerWithCohortMembership(params.learner, membership);
  const resolution = resolveLearnerLevelAndClass({
    learner: effectiveLearner,
    cohort,
    levels,
    classes,
    preferredClassId,
  });

  if (!entries || entries.length === 0) {
    return { entries: [], resolution, matchedScope: 'none' };
  }

  const preferResolvedLevel = (pool: WeeklyTimetableEntry[]): WeeklyTimetableEntry[] => {
    if (pool.length <= 1) return pool;
    if (resolution.resolvedLevel) {
      const byLevelId = pool.filter((e) => e.levelId === resolution.resolvedLevel!.id);
      if (byLevelId.length > 0) return byLevelId;
      const lvlName = normalizeLabel(resolution.resolvedLevel.name);
      if (lvlName) {
        const byLevelName = pool.filter((e) => normalizeLabel(e.levelName) === lvlName);
        if (byLevelName.length > 0) return byLevelName;
      }
    }
    const learnerLevelName = normalizeLabel(effectiveLearner?.levelName);
    if (learnerLevelName) {
      const byLearnerLvl = pool.filter((e) => normalizeLabel(e.levelName) === learnerLevelName);
      if (byLearnerLvl.length > 0) return byLearnerLvl;
    }
    return pool;
  };

  const isEntryCompatibleWithTier = (e: WeeklyTimetableEntry): boolean => {
    if (resolution.tierKey === 'unspecified') return true;
    const entryTier = classifyEducationLevel(e.className || e.weekLabel, e.levelName);
    if (entryTier === 'unspecified') return true;
    return isSameTrackFamily(entryTier, resolution.tierKey);
  };

  // 1. Exact classId match if resolved class was matched directly (explicit, assigned, class_name, grade, or track family)
  if (resolution.resolvedClass && resolution.matchedBy !== 'fallback') {
    const exactClassEntries = entries.filter((e) => e.classId === resolution.resolvedClass!.id);
    if (exactClassEntries.length > 0) {
      return {
        entries: sortTimetableEntries(preferResolvedLevel(exactClassEntries)),
        resolution,
        matchedScope: 'class',
      };
    }
  }

  // 2. Exact className match (handles classes recreated or timetables imported with className)
  const targetClassNames = new Set(
    [
      resolution.matchedBy !== 'fallback' ? resolution.resolvedClass?.name : null,
      effectiveLearner?.className,
    ]
      .map((n) => normalizeLabel(n))
      .filter(Boolean)
  );
  if (targetClassNames.size > 0) {
    const classNameEntries = entries.filter((e) => targetClassNames.has(normalizeLabel(e.className)));
    if (classNameEntries.length > 0) {
      return {
        entries: sortTimetableEntries(preferResolvedLevel(classNameEntries)),
        resolution,
        matchedScope: 'class',
      };
    }
  }

  // 3. Match by exact education tier across className / levelName / weekLabel (preferring learner's level)
  if (resolution.tierKey !== 'unspecified') {
    const tierEntries = entries.filter((e) => {
      const entryTier = classifyEducationLevel(
        e.className || e.weekLabel,
        e.levelName
      );
      return entryTier === resolution.tierKey;
    });
    if (tierEntries.length > 0) {
      return {
        entries: sortTimetableEntries(preferResolvedLevel(tierEntries)),
        resolution,
        matchedScope: 'tier',
      };
    }

    // 4. Match by same track family (Upper/Junior/Senior vs Playgroup/Lower Primary)
    const familyEntries = entries.filter((e) => {
      const entryTier = classifyEducationLevel(
        e.className || e.weekLabel,
        e.levelName
      );
      return isSameTrackFamily(entryTier, resolution.tierKey);
    });
    if (familyEntries.length > 0) {
      return {
        entries: sortTimetableEntries(preferResolvedLevel(familyEntries)),
        resolution,
        matchedScope: 'track',
      };
    }
  }

  // 5. Match by levelId or levelName if set (guarding against picking another class from an incompatible track)
  if (resolution.resolvedLevel) {
    const levelEntries = entries.filter(
      (e) =>
        (e.levelId === resolution.resolvedLevel!.id ||
          (normalizeLabel(resolution.resolvedLevel!.name) &&
            normalizeLabel(e.levelName) === normalizeLabel(resolution.resolvedLevel!.name))) &&
        (!e.classId || isEntryCompatibleWithTier(e))
    );
    if (levelEntries.length > 0) {
      return { entries: sortTimetableEntries(levelEntries), resolution, matchedScope: 'level' };
    }
  }

  // 6. Fallback class match only if no tier/track/level entries matched
  if (resolution.resolvedClass) {
    const fallbackClassEntries = entries.filter((e) => e.classId === resolution.resolvedClass!.id);
    if (fallbackClassEntries.length > 0) {
      return {
        entries: sortTimetableEntries(fallbackClassEntries),
        resolution,
        matchedScope: 'fallback_class',
      };
    }
  }

  // 7. Cohort-wide entries (no classId)
  const cohortWide = entries.filter((e) => !e.classId);
  if (cohortWide.length > 0) {
    return { entries: sortTimetableEntries(cohortWide), resolution, matchedScope: 'cohort_wide' };
  }

  return { entries: sortTimetableEntries(entries), resolution, matchedScope: 'all' };
}

export function retrieveDayTimetableLesson(params: {
  entries: WeeklyTimetableEntry[];
  dateYmd: string;
}): DayTimetableAlignment {
  const { entries, dateYmd } = params;
  const weekday = getUtcWeekdayName(dateYmd);

  if (!entries || entries.length === 0) {
    return {
      matchedWeek: null,
      isExactDateWeekMatch: false,
      weekday,
      matchingSlots: [],
      primarySlot: null,
      hasScheduledClassForDay: false,
    };
  }

  const sorted = sortTimetableEntries(entries);
  const exactWeek = sorted.find(
    (w) => Boolean(w.startDate) && Boolean(w.endDate) && w.startDate <= dateYmd && dateYmd <= w.endDate
  );

  let matchedWeek: WeeklyTimetableEntry | null = exactWeek || null;
  const isExactDateWeekMatch = Boolean(exactWeek);

  if (!matchedWeek) {
    // Pick the most recent week that started on or before dateYmd, else the earliest upcoming week
    const pastOrCurrent = sorted.filter((w) => w.startDate && w.startDate <= dateYmd);
    matchedWeek =
      pastOrCurrent.length > 0 ? pastOrCurrent[pastOrCurrent.length - 1] : sorted[0];
  }

  const topics = Array.isArray(matchedWeek?.topics) ? matchedWeek.topics : [];
  const matchingSlots = weekday
    ? topics.filter((slot) => normalizeWeekdayName(slot.dayOfWeek) === weekday)
    : [];

  return {
    matchedWeek,
    isExactDateWeekMatch,
    weekday,
    matchingSlots,
    primarySlot: matchingSlots[0] || null,
    hasScheduledClassForDay: matchingSlots.length > 0,
  };
}
