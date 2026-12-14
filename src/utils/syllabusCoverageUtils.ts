import {
  CoveredTopicEntry,
  CurriculumSnapshot,
  DailyRegister,
  UnderstandingLevel,
  WeeklyTimetableEntry,
} from '../types';
import { normalizeWeekdayName } from './timetableAlignUtils';

export interface SyllabusTopicCoverageItem {
  topicId: string;
  topicTitle: string;
  topicDescription: string;
  learningAreaId: string;
  learningAreaTitle: string;
  moduleId: string;
  moduleTitle: string;
  expectedDuration?: string;
  isCovered: boolean;
  coveredDates: string[];
  latestRegisterDate: string | null;
  latestRegisterId: string | null;
  understandingLevel: UnderstandingLevel | null;
  scheduledDate: string | null;
  weekLabel: string | null;
  dayOfWeek: string | null;
  matchingRegisterIds: string[];
}

export interface SyllabusCoverageSummary {
  topics: SyllabusTopicCoverageItem[];
  coveredTopics: SyllabusTopicCoverageItem[];
  uncoveredTopics: SyllabusTopicCoverageItem[];
  totalCount: number;
  coveredCount: number;
  uncoveredCount: number;
  coveragePct: number;
}

const DAY_OFFSETS: Record<string, number> = {
  Monday: 0,
  Tuesday: 1,
  Wednesday: 2,
  Thursday: 3,
  Friday: 4,
  Saturday: 5,
  Sunday: 6,
};

export function normalizeTopicKey(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\-_–—]+/g, ' ')
    .replace(/\s+/g, ' ');
}

function addDaysUtc(baseYmd: string, delta: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(baseYmd)) return null;
  const [y, m, d] = baseYmd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString().slice(0, 10);
}

/**
 * Formats a compact <=128 char summary for DailyRegister.topicTitle
 * so Firestore rules remain satisfied even when many topics are checked on one register.
 */
export function formatCompactTopicTitle(titles: string[]): string | null {
  const clean = titles.map((t) => String(t || '').trim()).filter(Boolean);
  if (clean.length === 0) return null;
  if (clean.length === 1) return clean[0].slice(0, 128);
  const joined = clean.join('; ');
  if (joined.length <= 128) return joined;
  const suffix = ` (+${clean.length - 1} more)`;
  const maxFirst = Math.max(12, 128 - suffix.length);
  return `${clean[0].slice(0, maxFirst)}${suffix}`.slice(0, 128);
}

/**
 * Returns the full human-readable topic list for a register (expanding coveredTopics when present).
 */
export function formatRegisterTopicsDisplay(reg: Pick<DailyRegister, 'coveredTopics' | 'topicTitle' | 'didStudy' | 'nonStudyReason'>): string {
  if (reg.didStudy === false) {
    return reg.nonStudyReason ? `Did Not Study (${reg.nonStudyReason})` : 'Did Not Study';
  }
  if (Array.isArray(reg.coveredTopics) && reg.coveredTopics.length > 0) {
    const titles = reg.coveredTopics
      .map((t) => String(t?.topicTitle || '').trim())
      .filter(Boolean);
    if (titles.length > 0) return titles.join('; ');
  }
  return String(reg.topicTitle || '').trim() || '—';
}

/**
 * Normalizes the covered topics recorded on a single DailyRegister.
 * Supports both new multi-topic `coveredTopics[]` entries and legacy single-topic fields.
 */
export function getRegisterCoveredTopics(reg: DailyRegister): CoveredTopicEntry[] {
  if (reg.didStudy === false || reg.status === 'absent' || reg.status === 'excused') {
    return [];
  }

  const out: CoveredTopicEntry[] = [];
  const seen = new Set<string>();

  if (Array.isArray(reg.coveredTopics) && reg.coveredTopics.length > 0) {
    for (const item of reg.coveredTopics) {
      if (!item) continue;
      const tid = String(item.topicId || '').trim();
      const title = String(item.topicTitle || '').trim();
      if (!tid && !title) continue;
      const dedupeKey = tid ? `id:${tid}` : `title:${normalizeTopicKey(title)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      out.push({
        topicId: tid || `topic_${normalizeTopicKey(title).replace(/\s+/g, '_')}`,
        topicTitle: title || tid,
        learningAreaId: item.learningAreaId || reg.learningAreaId || undefined,
        learningAreaTitle: item.learningAreaTitle || reg.learningAreaTitle || undefined,
        moduleId: item.moduleId || reg.moduleId || undefined,
        moduleTitle: item.moduleTitle || reg.moduleTitle || undefined,
        topicDescription: item.topicDescription || reg.topicDescription || undefined,
        understandingLevel: item.understandingLevel ?? reg.understandingLevel ?? null,
      });
    }
    if (out.length > 0) return out;
  }

  const singleId = String(reg.topicId || '').trim();
  const singleTitle = String(reg.topicTitle || '').trim();
  if (singleId || singleTitle) {
    out.push({
      topicId: singleId || `topic_${normalizeTopicKey(singleTitle).replace(/\s+/g, '_')}`,
      topicTitle: singleTitle || singleId,
      learningAreaId: reg.learningAreaId || undefined,
      learningAreaTitle: reg.learningAreaTitle || undefined,
      moduleId: reg.moduleId || undefined,
      moduleTitle: reg.moduleTitle || undefined,
      topicDescription: reg.topicDescription || undefined,
      understandingLevel: reg.understandingLevel ?? null,
    });
  }

  return out;
}

/**
 * Computes complete syllabus coverage across a cohort's curriculumSnapshot (or timetable fallback)
 * and the learner's (or cohort's) submitted registers, resolving timetable-vs-curriculum ID aliases.
 */
export function computeSyllabusCoverage(params: {
  curriculumSnapshot?: CurriculumSnapshot | null;
  timetableEntries?: WeeklyTimetableEntry[];
  registers: DailyRegister[];
  maxReferenceDate?: string;
}): SyllabusCoverageSummary {
  const { curriculumSnapshot, timetableEntries = [], registers = [], maxReferenceDate } = params;

  // Map timetable slot info by curriculumTopicId and normalized topic title
  interface SlotScheduleMeta {
    slotId: string;
    scheduledDate: string | null;
    weekLabel: string | null;
    dayOfWeek: string | null;
    learningArea: string;
    practicalActivity: string;
  }

  const slotMetaByTopicId = new Map<string, SlotScheduleMeta[]>();
  const slotMetaByTitle = new Map<string, SlotScheduleMeta[]>();

  const sortedEntries = [...timetableEntries].sort((a, b) => (a.weekNumber || 0) - (b.weekNumber || 0));
  for (const entry of sortedEntries) {
    for (const slot of entry.topics || []) {
      const normalizedDay = normalizeWeekdayName(slot.dayOfWeek);
      const offset = DAY_OFFSETS[normalizedDay];
      let scheduledDate =
        entry.startDate && typeof offset === 'number' ? addDaysUtc(entry.startDate, offset) : null;
      if (scheduledDate && entry.endDate && scheduledDate > entry.endDate) {
        scheduledDate = entry.endDate;
      }
      const meta: SlotScheduleMeta = {
        slotId: slot.id,
        scheduledDate,
        weekLabel: entry.weekLabel || `Week ${entry.weekNumber}`,
        dayOfWeek: normalizedDay || slot.dayOfWeek || null,
        learningArea: slot.learningArea || '',
        practicalActivity: slot.practicalActivity || '',
      };
      if (slot.curriculumTopicId) {
        const list = slotMetaByTopicId.get(slot.curriculumTopicId) || [];
        list.push(meta);
        slotMetaByTopicId.set(slot.curriculumTopicId, list);
      }
      const titleKey = normalizeTopicKey(slot.topicTitle);
      if (titleKey) {
        const list = slotMetaByTitle.get(titleKey) || [];
        list.push(meta);
        slotMetaByTitle.set(titleKey, list);
      }
    }
  }

  // Build canonical syllabus topics list
  interface RawSyllabusTopic {
    topicId: string;
    topicTitle: string;
    topicDescription: string;
    learningAreaId: string;
    learningAreaTitle: string;
    moduleId: string;
    moduleTitle: string;
    expectedDuration?: string;
    aliasIds: Set<string>;
    scheduleMeta: SlotScheduleMeta | null;
  }

  const rawTopics: RawSyllabusTopic[] = [];
  const seenTopicIds = new Set<string>();

  if (curriculumSnapshot?.learningAreas && curriculumSnapshot.learningAreas.length > 0) {
    for (const area of curriculumSnapshot.learningAreas) {
      for (const mod of area.modules || []) {
        for (const top of mod.topics || []) {
          if (!top?.id || seenTopicIds.has(top.id)) continue;
          seenTopicIds.add(top.id);

          const matchingMetas = [
            ...(slotMetaByTopicId.get(top.id) || []),
            ...(slotMetaByTitle.get(normalizeTopicKey(top.title)) || []),
          ];
          const aliasIds = new Set<string>([top.id]);
          for (const m of matchingMetas) {
            if (m.slotId) aliasIds.add(m.slotId);
          }
          const primaryMeta =
            matchingMetas.find(
              (m) => !maxReferenceDate || !m.scheduledDate || m.scheduledDate <= maxReferenceDate
            ) ||
            matchingMetas[0] ||
            null;

          rawTopics.push({
            topicId: top.id,
            topicTitle: top.title,
            topicDescription: top.description || primaryMeta?.practicalActivity || '',
            learningAreaId: area.id,
            learningAreaTitle: area.title,
            moduleId: mod.id,
            moduleTitle: mod.title,
            expectedDuration: top.expectedDuration,
            aliasIds,
            scheduleMeta: primaryMeta,
          });
        }
      }
    }
  } else {
    // Fallback to timetable slots if cohort has no curriculumSnapshot attached
    for (const entry of sortedEntries) {
      for (const slot of entry.topics || []) {
        const canonicalId = slot.curriculumTopicId || slot.id;
        if (!canonicalId || seenTopicIds.has(canonicalId)) continue;
        seenTopicIds.add(canonicalId);

        const normalizedDay = normalizeWeekdayName(slot.dayOfWeek);
        const offset = DAY_OFFSETS[normalizedDay];
        let scheduledDate =
          entry.startDate && typeof offset === 'number' ? addDaysUtc(entry.startDate, offset) : null;
        if (scheduledDate && entry.endDate && scheduledDate > entry.endDate) {
          scheduledDate = entry.endDate;
        }
        const aliasIds = new Set<string>([canonicalId]);
        if (slot.id) aliasIds.add(slot.id);

        rawTopics.push({
          topicId: canonicalId,
          topicTitle: slot.topicTitle,
          topicDescription: slot.practicalActivity || '',
          learningAreaId: `area_${normalizeTopicKey(slot.learningArea).replace(/\s+/g, '_')}`,
          learningAreaTitle: slot.learningArea || 'Weekly Timetable',
          moduleId: entry.id,
          moduleTitle: entry.weekLabel || `Week ${entry.weekNumber}`,
          aliasIds,
          scheduleMeta: {
            slotId: slot.id,
            scheduledDate,
            weekLabel: entry.weekLabel || `Week ${entry.weekNumber}`,
            dayOfWeek: normalizedDay || slot.dayOfWeek || null,
            learningArea: slot.learningArea || '',
            practicalActivity: slot.practicalActivity || '',
          },
        });
      }
    }
  }

  // Index registers' covered topics
  interface MatchedRegRecord {
    registerId: string;
    date: string;
    timestamp: string;
    understandingLevel: UnderstandingLevel | null;
  }

  const matchesByTopicId = new Map<string, MatchedRegRecord[]>();
  const matchesByTitle = new Map<string, MatchedRegRecord[]>();

  for (const reg of registers) {
    const entries = getRegisterCoveredTopics(reg);
    for (const entry of entries) {
      const rec: MatchedRegRecord = {
        registerId: reg.id,
        date: reg.date,
        timestamp: reg.timestamp || reg.date,
        understandingLevel: entry.understandingLevel ?? reg.understandingLevel ?? null,
      };
      if (entry.topicId) {
        const arr = matchesByTopicId.get(entry.topicId) || [];
        arr.push(rec);
        matchesByTopicId.set(entry.topicId, arr);
      }
      const normTitle = normalizeTopicKey(entry.topicTitle);
      if (normTitle) {
        const arr = matchesByTitle.get(normTitle) || [];
        arr.push(rec);
        matchesByTitle.set(normTitle, arr);
      }
    }
  }

  const topics: SyllabusTopicCoverageItem[] = rawTopics.map((raw) => {
    const matchedMap = new Map<string, MatchedRegRecord>();

    raw.aliasIds.forEach((alias) => {
      for (const rec of matchesByTopicId.get(alias) || []) {
        matchedMap.set(`${rec.registerId}::${rec.date}`, rec);
      }
    });

    const normTitle = normalizeTopicKey(raw.topicTitle);
    if (normTitle) {
      for (const rec of matchesByTitle.get(normTitle) || []) {
        matchedMap.set(`${rec.registerId}::${rec.date}`, rec);
      }
    }

    const matchedList = Array.from(matchedMap.values()).sort((a, b) => {
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      return b.timestamp.localeCompare(a.timestamp);
    });

    const coveredDates = Array.from(new Set(matchedList.map((m) => m.date).filter(Boolean))).sort();
    const latest = matchedList[0] || null;
    const latestWithUnderstanding = matchedList.find((m) => Boolean(m.understandingLevel)) || null;

    return {
      topicId: raw.topicId,
      topicTitle: raw.topicTitle,
      topicDescription: raw.topicDescription,
      learningAreaId: raw.learningAreaId,
      learningAreaTitle: raw.learningAreaTitle,
      moduleId: raw.moduleId,
      moduleTitle: raw.moduleTitle,
      expectedDuration: raw.expectedDuration,
      isCovered: matchedList.length > 0,
      coveredDates,
      latestRegisterDate: latest?.date || null,
      latestRegisterId: latest?.registerId || null,
      understandingLevel: latestWithUnderstanding?.understandingLevel || null,
      scheduledDate: raw.scheduleMeta?.scheduledDate || null,
      weekLabel: raw.scheduleMeta?.weekLabel || null,
      dayOfWeek: raw.scheduleMeta?.dayOfWeek || null,
      matchingRegisterIds: Array.from(new Set(matchedList.map((m) => m.registerId))),
    };
  });

  const coveredTopics = topics.filter((t) => t.isCovered);
  const uncoveredTopics = topics.filter((t) => !t.isCovered);
  const totalCount = topics.length;
  const coveredCount = coveredTopics.length;
  const uncoveredCount = uncoveredTopics.length;
  const coveragePct = totalCount > 0 ? Math.round((coveredCount / totalCount) * 100) : 0;

  return {
    topics,
    coveredTopics,
    uncoveredTopics,
    totalCount,
    coveredCount,
    uncoveredCount,
    coveragePct,
  };
}

/**
 * Counts unique syllabus topics covered across a set of registers (supporting multi-topic coveredTopics[]).
 */
export function countUniqueCoveredTopicsFromRegisters(
  registers: DailyRegister[],
  curriculumSnapshot?: CurriculumSnapshot | null,
  timetableEntries?: WeeklyTimetableEntry[]
): number {
  if (curriculumSnapshot?.learningAreas?.length || timetableEntries?.length) {
    return computeSyllabusCoverage({
      curriculumSnapshot,
      timetableEntries,
      registers,
    }).coveredCount;
  }

  const coveredKeys = new Set<string>();
  for (const reg of registers) {
    for (const item of getRegisterCoveredTopics(reg)) {
      const key = item.topicId || normalizeTopicKey(item.topicTitle);
      if (key) coveredKeys.add(key);
    }
  }
  return coveredKeys.size;
}
