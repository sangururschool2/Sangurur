import React, { useState, useEffect, useMemo, useRef } from 'react';
import confetti from 'canvas-confetti';
import { doc, runTransaction } from 'firebase/firestore';
import { auth, db } from '../../services/firebase';
import { getWeeklyTimetable } from '../../services/dataService';
import { useAuth } from '../../context/AuthContext';
import { learnerFetch } from '../../utils/authHeaders';
import {
  CohortMembershipLike,
  filterTimetableEntriesForLearner,
  getLearnerEducationTier,
  mergeLearnerWithCohortMembership,
  retrieveDayTimetableLesson,
} from '../../utils/timetableAlignUtils';
import {
  getCohortTrainingWindow,
  computeLearnerRegisterDaysSummary,
} from '../../utils/cohortUtils';
import {
  formatCompactTopicTitle,
  formatRegisterTopicsDisplay,
  getRegisterCoveredTopics,
  normalizeTopicKey,
} from '../../utils/syllabusCoverageUtils';
import {
  Cohort,
  CohortLevel,
  CohortClass,
  CoveredTopicEntry,
  Learner,
  DailyRegister,
  AttendanceStatus,
  UnderstandingLevel,
  Topic,
  LearningArea,
  Module,
  WeeklyTimetableEntry,
} from '../../types';
import {
  Calendar,
  Clock,
  Smile,
  Meh,
  Frown,
  CheckCircle,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  X,
  FileCheck,
  Sparkles,
  BookOpen,
  ZapOff,
  History,
} from 'lucide-react';

interface DailyRegisterModalProps {
  cohort: Cohort;
  cohortLevel?: CohortLevel | null;
  cohortClass?: CohortClass | null;
  cohortMembership?: CohortMembershipLike | null;
  learner: Learner;
  existingSubmission?: DailyRegister | null;
  allRegisters?: DailyRegister[];
  initialDate?: string;
  onClose: () => void;
  onSuccess: (savedRegister: DailyRegister) => void;
  onOpenSyllabusChecker?: () => void;
}

const NON_STUDY_REASONS = [
  'Power blackout',
  'Internet / Network outage',
  'Teacher unavailable / Staff meeting',
  'Computer lab maintenance',
  'School assembly / Co-curricular event',
  'Heavy rain / Weather disruption',
  'Illness while at school',
  'Other reason',
];

function getNairobiTodayString(): string {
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

function getPreviousNairobiDate(baseYmd: string, daysBack = 1): string {
  const [y, m, d] = baseYmd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - daysBack));
  return dt.toISOString().slice(0, 10);
}

async function safeReadJson(res: Response): Promise<any> {
  const raw = await res.text();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {
      error: raw.trim().startsWith('<')
        ? `Server returned an unexpected response (HTTP ${res.status}). Please try again.`
        : `Invalid response from server (HTTP ${res.status}).`,
    };
  }
}

export const DailyRegisterModal: React.FC<DailyRegisterModalProps> = ({
  cohort,
  cohortLevel,
  cohortClass,
  cohortMembership,
  learner,
  existingSubmission,
  allRegisters = [],
  initialDate,
  onClose,
  onSuccess,
  onOpenSyllabusChecker,
}) => {
  const { learnerToken } = useAuth();
  const [allowReflections, setAllowReflections] = useState<boolean>(true);

  useEffect(() => {
    if (!learnerToken && !auth.currentUser) return;
    learnerFetch('/api/learner/settings', learnerToken)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (json?.settings) {
          setAllowReflections(json.settings.allowLearnerReflections !== false);
        }
      })
      .catch(() => setAllowReflections(true));
  }, [learnerToken]);

  // Nairobi local date & cohort training window
  const nairobiToday = useMemo(() => getNairobiTodayString(), []);
  const nairobiYesterday = useMemo(() => getPreviousNairobiDate(nairobiToday, 1), [nairobiToday]);
  const cohortWindow = useMemo(
    () => getCohortTrainingWindow(cohort, nairobiToday),
    [cohort, nairobiToday]
  );
  const unmarkedDays = useMemo(
    () =>
      computeLearnerRegisterDaysSummary(
        cohort,
        allRegisters,
        [],
        nairobiToday
      ).unmarkedDays,
    [cohort, allRegisters, nairobiToday]
  );
  const modalBodyRef = useRef<HTMLDivElement | null>(null);
  const userModifiedTopicRef = useRef<boolean>(false);

  const [selectedDate, setSelectedDate] = useState<string>(() => {
    const win = getCohortTrainingWindow(cohort, getNairobiTodayString());
    if (
      initialDate &&
      initialDate <= win.maxAllowedRegisterDate &&
      (!win.startDate || initialDate >= win.startDate)
    ) {
      return initialDate;
    }
    return win.hasEnded ? win.defaultPreviousRegisterDate : initialDate || getNairobiTodayString();
  });
  const [step, setStep] = useState<number>(1); // 1: Date & Attendance/Study Status, 2: Area & Topic, 3: Understanding, 4: Reflection, 5: Review
  const [status, setStatus] = useState<AttendanceStatus>('present');
  const [didStudy, setDidStudy] = useState<boolean>(true);
  const [selectedReasonChip, setSelectedReasonChip] = useState<string>('Power blackout');
  const [customReasonText, setCustomReasonText] = useState<string>('');

  // Extract all topics from cohort curriculum snapshot + weekly timetable for selectedDate
  const [timetableEntries, setTimetableEntries] = useState<WeeklyTimetableEntry[]>([]);
  const [timetableLoading, setTimetableLoading] = useState<boolean>(false);
  const [apiResolvedClass, setApiResolvedClass] = useState<CohortClass | null>(null);
  const [apiResolvedLevel, setApiResolvedLevel] = useState<CohortLevel | null>(null);
  const [apiResolvedLevelLabel, setApiResolvedLevelLabel] = useState<string>('');
  const [allTopics, setAllTopics] = useState<
    {
      topic: Topic;
      learningArea: LearningArea;
      module: Module;
      source: 'timetable' | 'curriculum';
      scheduleLabel?: string;
    }[]
  >([]);
  const [activeTimetableWeek, setActiveTimetableWeek] = useState<WeeklyTimetableEntry | null>(null);

  const [selectedAreaFilter, setSelectedAreaFilter] = useState<string>('ALL');
  const [selectedTopicId, setSelectedTopicId] = useState<string>('');
  const [extraTopicIds, setExtraTopicIds] = useState<string[]>([]);
  const [useCustomTopic, setUseCustomTopic] = useState<boolean>(false);
  const [customAreaTitle, setCustomAreaTitle] = useState<string>('');
  const [customTopicTitle, setCustomTopicTitle] = useState<string>('');

  const [understandingLevel, setUnderstandingLevel] = useState<UnderstandingLevel>('good');

  // Reflections
  const [reflectionLearned, setReflectionLearned] = useState<string>('');
  const [reflectionActivity, setReflectionActivity] = useState<string>('');
  const [reflectionDifficult, setReflectionDifficult] = useState<string>('');
  const [reflectionTeacherExplain, setReflectionTeacherExplain] = useState<string>('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    userModifiedTopicRef.current = false;
    setExtraTopicIds([]);
  }, [selectedDate]);

  useEffect(() => {
    if (errorMessage && modalBodyRef.current) {
      modalBodyRef.current.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [errorMessage]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const isToday = !cohortWindow.hasEnded && selectedDate === nairobiToday;

  // Lookup existing register for the currently selectedDate
  const existingForSelectedDate = useMemo(() => {
    const match = allRegisters.find((r) => r.date === selectedDate);
    if (match) return match;
    if (!cohortWindow.hasEnded && selectedDate === nairobiToday && existingSubmission) {
      return existingSubmission;
    }
    return null;
  }, [allRegisters, selectedDate, nairobiToday, existingSubmission, cohortWindow.hasEnded]);

  const effectiveCohortClass = cohortClass || apiResolvedClass || null;
  const effectiveCohortLevel = cohortLevel || apiResolvedLevel || null;
  const mergedLearnerForLevel = useMemo(
    () => mergeLearnerWithCohortMembership(learner, cohortMembership) || learner,
    [learner, cohortMembership]
  );
  const levelMeta = useMemo(
    () => getLearnerEducationTier(mergedLearnerForLevel, cohort, effectiveCohortClass, effectiveCohortLevel),
    [mergedLearnerForLevel, cohort, effectiveCohortClass, effectiveCohortLevel]
  );
  const detectedLevelName =
    effectiveCohortLevel?.name ||
    effectiveCohortClass?.levelName ||
    cohortMembership?.levelName ||
    apiResolvedLevelLabel ||
    levelMeta.tierLabel;
  const detectedClassName =
    effectiveCohortClass?.name ||
    cohortMembership?.className ||
    learner.className ||
    '';
  const detectedLevelDisplay =
    detectedClassName &&
    detectedClassName.trim().toLowerCase() !== detectedLevelName.trim().toLowerCase()
      ? `${detectedLevelName} → ${detectedClassName}`
      : detectedClassName || detectedLevelName;

  const dayAlignment = useMemo(
    () => retrieveDayTimetableLesson({ entries: timetableEntries, dateYmd: selectedDate }),
    [timetableEntries, selectedDate]
  );

  // Load weekly timetable entries scoped to cohort + learner level/class via authenticated learner API
  useEffect(() => {
    if (!learnerToken && !auth.currentUser) return;
    let cancelled = false;
    setTimetableLoading(true);
    const classQuery = cohortClass?.id ? `&classId=${encodeURIComponent(cohortClass.id)}` : '';
    learnerFetch(`/api/learner/timetable?cohortId=${encodeURIComponent(cohort.id)}${classQuery}`, learnerToken)
      .then(async (res) => {
        if (res.ok) {
          return res.json();
        }
        if (res.status === 503 && auth.currentUser) {
          const rawEntries = await getWeeklyTimetable(cohort.id);
          const filtered = filterTimetableEntriesForLearner({
            entries: rawEntries,
            learner,
            membership: cohortMembership,
            cohort,
            levels: cohortLevel ? [cohortLevel] : [],
            classes: cohortClass ? [cohortClass] : [],
            preferredClassId: cohortClass?.id || null,
          });
          return {
            entries: filtered.entries,
            resolvedClass: filtered.resolution.resolvedClass,
            resolvedLevel: filtered.resolution.resolvedLevel,
            resolvedLevelLabel: filtered.resolution.tierLabel,
          };
        }
        return { entries: [] };
      })
      .then((json) => {
        if (cancelled) return;
        setTimetableEntries(json.entries || []);
        if (json.resolvedClass) setApiResolvedClass(json.resolvedClass);
        if (json.resolvedLevel) setApiResolvedLevel(json.resolvedLevel);
        if (json.resolvedLevelLabel) setApiResolvedLevelLabel(json.resolvedLevelLabel);
      })
      .catch(() => {
        if (!cancelled) setTimetableEntries([]);
      })
      .finally(() => {
        if (!cancelled) setTimetableLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cohort, cohortClass, cohortLevel, cohortMembership, learner, learnerToken]);

  // Build topic list tailored to selectedDate's timetable week + curriculum snapshot
  useEffect(() => {
    const matchedWeek = dayAlignment.matchedWeek;
    setActiveTimetableWeek(matchedWeek);

    const timetableItems: {
      topic: Topic;
      learningArea: LearningArea;
      module: Module;
      source: 'timetable' | 'curriculum';
      scheduleLabel?: string;
    }[] = [];

    if (matchedWeek && Array.isArray(matchedWeek.topics) && matchedWeek.topics.length > 0) {
      matchedWeek.topics.forEach((slot, idx) => {
        const termFallback = matchedWeek.programmeTerm || cohort.programme || 'Programme';
        const areaTitle = slot.learningArea || termFallback;
        const syntheticTopic: Topic = {
          id: slot.id || `slot_${matchedWeek.id}_${idx}`,
          title: slot.topicTitle || `Session ${idx + 1}`,
          description: slot.practicalActivity || matchedWeek.weeklyTheme || matchedWeek.weekLabel || '',
          learningObjectives: slot.practicalActivity ? [slot.practicalActivity] : [],
          expectedDuration: slot.timeSlot || '2 hours',
          order: idx + 1,
        };
        const syntheticArea: LearningArea = {
          id: `area_${areaTitle.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
          title: areaTitle,
          description: matchedWeek.weeklyTheme || '',
          modules: [],
          order: 1,
        };
        const syntheticModule: Module = {
          id: matchedWeek.id,
          title: `Week ${matchedWeek.weekNumber || 1}: ${slot.dayOfWeek || 'Day'} (${slot.timeSlot || 'Session'})`,
          description: matchedWeek.weekLabel || '',
          topics: [syntheticTopic],
          order: 1,
        };
        timetableItems.push({
          topic: syntheticTopic,
          learningArea: syntheticArea,
          module: syntheticModule,
          source: 'timetable',
          scheduleLabel: `${slot.dayOfWeek || 'Session'} • ${slot.timeSlot || ''}`.trim(),
        });
      });

      // Float lessons scheduled for selectedDate's weekday to the top so Thursday/Friday lessons are immediately visible
      if (dayAlignment.weekday) {
        const wdLower = dayAlignment.weekday.toLowerCase();
        timetableItems.sort((a, b) => {
          const aMatch =
            (dayAlignment.primarySlot?.id && a.topic.id === dayAlignment.primarySlot.id) ||
            Boolean(a.scheduleLabel?.toLowerCase().startsWith(wdLower));
          const bMatch =
            (dayAlignment.primarySlot?.id && b.topic.id === dayAlignment.primarySlot.id) ||
            Boolean(b.scheduleLabel?.toLowerCase().startsWith(wdLower));
          if (aMatch && !bMatch) return -1;
          if (!aMatch && bMatch) return 1;
          return 0;
        });
      }
    }

    const curriculumItems: {
      topic: Topic;
      learningArea: LearningArea;
      module: Module;
      source: 'timetable' | 'curriculum';
      scheduleLabel?: string;
    }[] = [];

    const classAreas = effectiveCohortClass?.curriculumSnapshot?.learningAreas;
    const cohortAreas = cohort.curriculumSnapshot?.learningAreas;
    const areas =
      Array.isArray(classAreas) && classAreas.length > 0
        ? classAreas
        : Array.isArray(cohortAreas)
        ? cohortAreas
        : [];
    areas.forEach((area) => {
      (area?.modules || []).forEach((mod) => {
        (mod?.topics || []).forEach((top) => {
          curriculumItems.push({
            topic: top,
            learningArea: area,
            module: mod,
            source: 'curriculum',
          });
        });
      });
    });

    const existingAreaTitles = new Set(
      areas.map((a) => String(a?.title || '').trim().toLowerCase()).filter(Boolean)
    );
    (effectiveCohortClass?.coursesOffered || []).forEach((course, idx) => {
      const courseTitle = String(course?.title || '').trim();
      if (!courseTitle || existingAreaTitles.has(courseTitle.toLowerCase())) return;
      const syntheticTopic: Topic = {
        id: `course_topic_${course.id || idx}`,
        title: `${courseTitle} — Guided Class Session`,
        description: course.description || `${effectiveCohortClass?.name || ''} course session`,
        learningObjectives: [],
        expectedDuration: course.hoursPerWeek || '2 hours',
        order: idx + 1,
      };
      const syntheticArea: LearningArea = {
        id: course.id || `course_area_${idx}`,
        title: courseTitle,
        description: course.description || '',
        modules: [],
        order: 1,
      };
      const syntheticModule: Module = {
        id: `course_mod_${course.id || idx}`,
        title: course.code ? `${course.code} • Course Offered` : 'Class Course Offered',
        description: course.description || '',
        topics: [syntheticTopic],
        order: 1,
      };
      curriculumItems.push({
        topic: syntheticTopic,
        learningArea: syntheticArea,
        module: syntheticModule,
        source: 'curriculum',
      });
    });

    const merged = [...timetableItems, ...curriculumItems];
    setAllTopics(merged);

    // Do not clobber explicit learner selections when timetableEntries finishes loading asynchronously
    if (userModifiedTopicRef.current) {
      return;
    }

    const alignedPrimarySlotId = dayAlignment.primarySlot?.id;
    const dayMatchedItem = alignedPrimarySlotId
      ? timetableItems.find((item) => item.topic.id === alignedPrimarySlotId)
      : timetableItems.find(
          (item) =>
            dayAlignment.weekday &&
            item.scheduleLabel?.toLowerCase().startsWith(dayAlignment.weekday.toLowerCase())
        );

    // If prefilling from existing previous day submission, preserve explicit topic if already logged;
    // otherwise auto-align to what was taught on selectedDate per the learner's level timetable.
    if (existingForSelectedDate && existingForSelectedDate.date < nairobiToday) {
      if (existingForSelectedDate.status === 'present' || existingForSelectedDate.status === 'late') {
        setStatus(existingForSelectedDate.status);
      }
      const prevStudied = existingForSelectedDate.didStudy !== false;
      setDidStudy(prevStudied);
      if (!prevStudied && existingForSelectedDate.nonStudyReason) {
        if (NON_STUDY_REASONS.includes(existingForSelectedDate.nonStudyReason)) {
          setSelectedReasonChip(existingForSelectedDate.nonStudyReason);
          setCustomReasonText('');
        } else {
          setSelectedReasonChip('Other reason');
          setCustomReasonText(existingForSelectedDate.nonStudyReason);
        }
      }
      if (existingForSelectedDate.understandingLevel) {
        setUnderstandingLevel(existingForSelectedDate.understandingLevel);
      }
      setReflectionLearned(existingForSelectedDate.reflectionLearned || '');
      setReflectionActivity(existingForSelectedDate.reflectionActivity || '');
      setReflectionDifficult(existingForSelectedDate.reflectionDifficult || '');
      setReflectionTeacherExplain(existingForSelectedDate.reflectionTeacherExplain || '');

      const matchedExistingTopic = merged.find(
        (m) =>
          (existingForSelectedDate.topicId && m.topic.id === existingForSelectedDate.topicId) ||
          (existingForSelectedDate.topicTitle &&
            m.topic.title.toLowerCase() === existingForSelectedDate.topicTitle.toLowerCase())
      );

      if (matchedExistingTopic) {
        setUseCustomTopic(false);
        setSelectedTopicId(matchedExistingTopic.topic.id);
        setSelectedAreaFilter(matchedExistingTopic.learningArea.title);
      } else if (existingForSelectedDate.topicTitle) {
        setUseCustomTopic(true);
        setCustomAreaTitle(existingForSelectedDate.learningAreaTitle || cohort.programme || '');
        setCustomTopicTitle(existingForSelectedDate.topicTitle);
      } else if (dayMatchedItem) {
        setUseCustomTopic(false);
        setSelectedAreaFilter('ALL');
        setSelectedTopicId(dayMatchedItem.topic.id);
      } else if (merged.length > 0) {
        setUseCustomTopic(false);
        setSelectedTopicId(merged[0].topic.id);
      } else {
        setUseCustomTopic(true);
        setCustomAreaTitle(
          existingForSelectedDate.learningAreaTitle ||
            effectiveCohortClass?.coursesOffered?.[0]?.title ||
            cohort.programme ||
            'General ICT'
        );
      }
      return;
    }

    // Auto-select the lesson matching selectedDate's weekday & learner's level timetable
    setSelectedAreaFilter('ALL');
    if (dayMatchedItem) {
      setUseCustomTopic(false);
      setSelectedTopicId(dayMatchedItem.topic.id);
    } else if (timetableItems.length > 0) {
      setUseCustomTopic(false);
      setSelectedTopicId(timetableItems[0].topic.id);
    } else if (curriculumItems.length > 0) {
      setUseCustomTopic(false);
      setSelectedTopicId(curriculumItems[0].topic.id);
    } else {
      setUseCustomTopic(true);
      setSelectedTopicId('');
      setCustomAreaTitle((prev) => prev || cohort.programme || 'General ICT');
    }
  }, [
    cohort,
    effectiveCohortClass,
    dayAlignment,
    selectedDate,
    existingForSelectedDate,
    nairobiToday,
  ]);

  // Available unique learning areas for the learner to pick from
  const availableAreas = useMemo(() => {
    const set = new Set<string>();
    allTopics.forEach((t) => {
      if (t.learningArea?.title) set.add(t.learningArea.title);
    });
    return Array.from(set);
  }, [allTopics]);

  const filteredTopics = useMemo(() => {
    if (selectedAreaFilter === 'ALL') return allTopics;
    return allTopics.filter((t) => t.learningArea.title === selectedAreaFilter);
  }, [allTopics, selectedAreaFilter]);

  const activeTopicItem = allTopics.find((t) => t.topic.id === selectedTopicId);

  const coveredTopicLookup = useMemo(() => {
    const idSet = new Set<string>();
    const titleSet = new Set<string>();
    for (const r of allRegisters) {
      for (const entry of getRegisterCoveredTopics(r)) {
        if (entry.topicId) idSet.add(entry.topicId);
        const norm = normalizeTopicKey(entry.topicTitle);
        if (norm) titleSet.add(norm);
      }
    }
    return { idSet, titleSet };
  }, [allRegisters]);

  const isCatalogTopicCovered = (topicId: string, topicTitle: string): boolean => {
    if (coveredTopicLookup.idSet.has(topicId)) return true;
    const norm = normalizeTopicKey(topicTitle);
    return Boolean(norm && coveredTopicLookup.titleSet.has(norm));
  };

  const selectedExtraItems = useMemo(
    () =>
      allTopics.filter(
        (t) => t.topic.id !== selectedTopicId && extraTopicIds.includes(t.topic.id)
      ),
    [allTopics, selectedTopicId, extraTopicIds]
  );

  const combinedSelectedItems = useMemo(
    () => (activeTopicItem ? [activeTopicItem, ...selectedExtraItems] : selectedExtraItems),
    [activeTopicItem, selectedExtraItems]
  );

  const effectiveNonStudyReason =
    selectedReasonChip === 'Other reason' ? customReasonText.trim() : selectedReasonChip;

  const resolvedAreaTitle = useCustomTopic
    ? customAreaTitle.trim() || cohort.programme
    : activeTopicItem?.learningArea.title || (selectedAreaFilter !== 'ALL' ? selectedAreaFilter : cohort.programme);

  const resolvedTopicTitle = useCustomTopic
    ? customTopicTitle.trim()
    : combinedSelectedItems.map((i) => i.topic.title).join('; ') || '';

  // Strict Duplicate Lock ONLY when selectedDate is TODAY and today is already submitted
  if (isToday && existingForSelectedDate) {
    return (
      <div
        className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs overflow-y-auto flex items-end sm:items-center justify-center p-2 sm:p-4"
        role="dialog"
        aria-modal="true"
      >
        <div className="bg-white rounded-2xl max-w-md w-full p-5 sm:p-6 text-center shadow-2xl border border-slate-200 max-h-[92dvh] overflow-y-auto my-auto">
          <div className="w-14 h-14 sm:w-16 sm:h-16 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center mx-auto mb-3 sm:mb-4 ring-8 ring-emerald-50">
            <CheckCircle className="w-8 h-8 sm:w-9 sm:h-9" />
          </div>
          <h3 className="text-lg sm:text-xl font-black text-slate-900">Today’s Register Completed!</h3>
          <p className="text-sm font-semibold text-emerald-800 mt-2 bg-emerald-50 p-2.5 rounded-xl border border-emerald-200">
            Your register for today ({nairobiToday}) has already been submitted.
          </p>

          <div className="mt-4 text-left bg-slate-50 p-3.5 sm:p-4 rounded-xl text-sm space-y-2 border border-slate-200">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="text-slate-500">Date:</span>
              <span className="font-bold text-slate-800">{existingForSelectedDate.date} (EAT)</span>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <span className="text-slate-500">Attendance:</span>
              <span className="font-bold uppercase text-emerald-700">
                {existingForSelectedDate.status}
                {existingForSelectedDate.didStudy === false ? ' (Did Not Study)' : ''}
              </span>
            </div>
            {existingForSelectedDate.didStudy === false ? (
              <div className="flex flex-wrap justify-between gap-2">
                <span className="text-slate-500">Reason:</span>
                <span className="font-bold text-amber-800 break-words text-right">
                  {existingForSelectedDate.nonStudyReason || 'Did not study'}
                </span>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">Area Learned:</span>
                  <span className="font-bold text-slate-800 break-words text-right">
                    {existingForSelectedDate.learningAreaTitle || '—'}
                  </span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">Topic Covered:</span>
                  <span className="font-bold text-slate-800 break-words text-right">
                    {formatRegisterTopicsDisplay(existingForSelectedDate)}
                  </span>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-slate-500">Understanding:</span>
                  <span className="font-bold uppercase text-blue-700">
                    {existingForSelectedDate.understandingLevel?.replace('_', ' ') || 'GOOD'}
                  </span>
                </div>
              </>
            )}
          </div>

          <div className="mt-5 space-y-2">
            {onOpenSyllabusChecker && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSyllabusChecker();
                }}
                className="w-full min-h-[44px] py-2.5 px-4 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition cursor-pointer"
              >
                <BookOpen className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Check Syllabus Coverage / Update Understanding</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSelectedDate(nairobiYesterday);
                setStep(1);
                setErrorMessage(null);
              }}
              className="w-full min-h-[44px] py-2.5 px-4 bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition cursor-pointer"
            >
              <History className="w-4 h-4 text-blue-700 shrink-0" />
              <span>Mark or Update a Previous Day</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] py-2.5 px-4 bg-slate-800 text-white font-bold rounded-xl text-sm hover:bg-slate-900 transition cursor-pointer"
            >
              Close & Return to Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleNextStep = () => {
    setErrorMessage(null);

    if (step === 1) {
      if (!selectedDate || selectedDate > cohortWindow.maxAllowedRegisterDate) {
        setErrorMessage(
          cohortWindow.hasEnded
            ? `No register is available for today (${nairobiToday}) because ${cohort.name} ended on ${cohortWindow.endDate}. Please select a previous training date on or before ${cohortWindow.endDate}.`
            : `Please select a valid date on or before ${nairobiToday}.`
        );
        return;
      }
      if (cohortWindow.startDate && selectedDate < cohortWindow.startDate) {
        setErrorMessage(
          `Please select a training date on or after ${cohortWindow.startDate}, when ${cohort.name} started.`
        );
        return;
      }
      if (
        existingForSelectedDate &&
        ['absent', 'excused'].includes(existingForSelectedDate.status)
      ) {
        setErrorMessage(
          `A teacher marked you ${existingForSelectedDate.status.toUpperCase()} on ${selectedDate}. Contact your teacher to change attendance.`
        );
        return;
      }
      if (!didStudy) {
        if (!effectiveNonStudyReason) {
          setErrorMessage('Please choose or specify why you did not study (e.g., Power blackout).');
          return;
        }
        // Skip Topic & Understanding steps when learner was present and did not study
        setStep(allowReflections ? 4 : 5);
        return;
      }
      setStep(2);
      return;
    }

    if (step === 2) {
      if (useCustomTopic && !customTopicTitle.trim()) {
        setErrorMessage(
          allTopics.length > 0
            ? 'Please enter the topic covered or switch back to select a listed topic.'
            : 'Please enter the specific topic you studied on this date.'
        );
        return;
      }
      if (!useCustomTopic && !activeTopicItem) {
        setErrorMessage('Please select the area & topic learned on this date, or switch to "+ Enter Other Area / Topic".');
        return;
      }
      setStep(3);
      return;
    }

    if (step < 5) {
      setStep(step + 1);
    }
  };

  const handlePrevStep = () => {
    setErrorMessage(null);
    if (!didStudy && (step === 4 || step === 5)) {
      setStep(step === 5 && allowReflections ? 4 : 1);
      return;
    }
    if (step > 1) {
      setStep(step - 1);
    }
  };

  const handleSubmit = async () => {
    if (!selectedDate || selectedDate > cohortWindow.maxAllowedRegisterDate) {
      setErrorMessage(
        cohortWindow.hasEnded
          ? `No register is available for today (${nairobiToday}) because ${cohort.name} ended on ${cohortWindow.endDate}. Please select a previous date on or before ${cohortWindow.endDate}.`
          : `Please select a valid date on or before ${nairobiToday}.`
      );
      return;
    }
    if (cohortWindow.startDate && selectedDate < cohortWindow.startDate) {
      setErrorMessage(
        `Please select a training date on or after ${cohortWindow.startDate}, when ${cohort.name} started.`
      );
      return;
    }
    if (didStudy && useCustomTopic && !customTopicTitle.trim()) {
      setErrorMessage('Please go back to Section B and enter the topic covered.');
      return;
    }
    if (didStudy && !useCustomTopic && !activeTopicItem) {
      setErrorMessage('Please go back to Section B and select or enter the topic covered.');
      return;
    }
    if (!didStudy && !effectiveNonStudyReason) {
      setErrorMessage('Please go back to Section A and select or enter why you did not study.');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    const coveredTopicsPayload: CoveredTopicEntry[] | undefined = didStudy
      ? useCustomTopic
        ? [
            {
              topicId: `custom_${Date.now()}`,
              topicTitle: customTopicTitle.trim().slice(0, 128),
              learningAreaId: 'custom_area',
              learningAreaTitle: resolvedAreaTitle.slice(0, 128),
              moduleTitle: 'Self-Logged Session',
              topicDescription: `Area: ${resolvedAreaTitle}`.slice(0, 512),
              understandingLevel,
            },
          ]
        : combinedSelectedItems.slice(0, 30).map((item) => ({
            topicId: String(item.topic.id).slice(0, 128),
            topicTitle: String(item.topic.title).trim().slice(0, 128),
            learningAreaId: item.learningArea?.id ? String(item.learningArea.id).slice(0, 128) : undefined,
            learningAreaTitle: item.learningArea?.title ? String(item.learningArea.title).slice(0, 128) : undefined,
            moduleId: item.module?.id ? String(item.module.id).slice(0, 128) : undefined,
            moduleTitle: item.module?.title ? String(item.module.title).slice(0, 128) : undefined,
            topicDescription: item.topic.description ? String(item.topic.description).slice(0, 512) : undefined,
            understandingLevel,
          }))
      : undefined;

    const compactTitleForRegister = didStudy
      ? useCustomTopic
        ? customTopicTitle.trim().slice(0, 128) || null
        : formatCompactTopicTitle(combinedSelectedItems.map((i) => i.topic.title))
      : null;

    const payload = {
      cohortId: cohort.id,
      cohortCode: cohort.code || 'COHORT',
      levelId: effectiveCohortLevel?.id || effectiveCohortClass?.levelId || cohortMembership?.levelId || learner.levelId || null,
      levelName: detectedLevelName || null,
      classId: effectiveCohortClass?.id || cohortMembership?.classId || learner.classId || null,
      className: detectedClassName || detectedLevelName || null,
      learnerDocId: learner.id,
      learnerId: learner.digitalId || learner.learnerId || learner.username || learner.id,
      learnerName: learner.fullName || 'Learner',
      date: selectedDate,
      status,
      didStudy,
      nonStudyReason: didStudy ? null : effectiveNonStudyReason,
      topicId: didStudy
        ? useCustomTopic
          ? `custom_${Date.now()}`
          : activeTopicItem?.topic.id || `topic_${Date.now()}`
        : null,
      topicTitle: compactTitleForRegister,
      topicDescription: didStudy
        ? useCustomTopic
          ? `Area: ${resolvedAreaTitle}`
          : activeTopicItem?.topic.description || null
        : null,
      ...(coveredTopicsPayload && coveredTopicsPayload.length > 0
        ? { coveredTopics: coveredTopicsPayload }
        : {}),
      learningAreaId: didStudy
        ? useCustomTopic
          ? 'custom_area'
          : activeTopicItem?.learningArea.id || null
        : null,
      learningAreaTitle: didStudy ? resolvedAreaTitle || null : null,
      moduleId: didStudy ? (useCustomTopic ? null : activeTopicItem?.module.id || null) : null,
      moduleTitle: didStudy
        ? useCustomTopic
          ? 'Self-Logged Session'
          : activeTopicItem?.module.title || null
        : null,
      understandingLevel: didStudy ? understandingLevel : null,
      reflectionLearned: allowReflections ? reflectionLearned : '',
      reflectionActivity: allowReflections ? reflectionActivity : '',
      reflectionDifficult: allowReflections ? reflectionDifficult : '',
      reflectionTeacherExplain: allowReflections ? reflectionTeacherExplain : '',
    };

    try {
      const res = await learnerFetch('/api/attendance/submit', learnerToken, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const data = await safeReadJson(res);

      // Direct Firestore fallback ONLY if server Admin SDK is unavailable (503) and learner is signed in to Firebase Auth
      if (res.status === 503 && auth.currentUser && auth.currentUser.uid === learner.id) {
        const docId = `reg_${cohort.id}_${learner.id}_${selectedDate}`;
        const isPrevDay = selectedDate < nairobiToday;
        const savedRecord = await runTransaction(db, async (tx) => {
          const ref = doc(db, 'dailyRegisters', docId);
          const snap = await tx.get(ref);
          if (snap.exists()) {
            const existing = snap.data() as DailyRegister;
            if (!isPrevDay) {
              throw new Error('Your register for today has already been submitted.');
            }
            if (existing.status === 'absent' || existing.status === 'excused') {
              throw new Error(
                `A teacher marked you ${existing.status.toUpperCase()} on ${selectedDate}. Please contact your teacher to correct attendance.`
              );
            }
            const mergedFirestoreDoc: Record<string, any> = {
              ...existing,
              status: existing.verificationStatus === 'corrected' ? existing.status : status,
              didStudy,
              nonStudyReason: payload.nonStudyReason ?? null,
              learningAreaId: payload.learningAreaId ?? null,
              learningAreaTitle: payload.learningAreaTitle ?? null,
              moduleId: payload.moduleId ?? null,
              moduleTitle: payload.moduleTitle ?? null,
              topicId: payload.topicId ?? null,
              topicTitle: payload.topicTitle ?? null,
              topicDescription: payload.topicDescription ?? null,
              ...(coveredTopicsPayload && coveredTopicsPayload.length > 0
                ? { coveredTopics: coveredTopicsPayload }
                : {}),
              understandingLevel: payload.understandingLevel ?? null,
              reflectionLearned: payload.reflectionLearned || existing.reflectionLearned || null,
              reflectionActivity: payload.reflectionActivity || existing.reflectionActivity || null,
              reflectionDifficult: payload.reflectionDifficult || existing.reflectionDifficult || null,
              reflectionTeacherExplain:
                payload.reflectionTeacherExplain || existing.reflectionTeacherExplain || null,
              timestamp: existing.timestamp || new Date().toISOString(),
            };
            tx.set(ref, mergedFirestoreDoc);
            return mergedFirestoreDoc as DailyRegister;
          }
          const newFirestoreDoc: Record<string, any> = {
            ...payload,
            id: docId,
            timestamp: new Date().toISOString(),
            verificationStatus: 'pending_verification',
            reflectionLearned: payload.reflectionLearned || null,
            reflectionActivity: payload.reflectionActivity || null,
            reflectionDifficult: payload.reflectionDifficult || null,
            reflectionTeacherExplain: payload.reflectionTeacherExplain || null,
            correctionHistory: [],
          };
          tx.set(ref, newFirestoreDoc);
          return newFirestoreDoc as DailyRegister;
        });

        try {
          confetti({ particleCount: 80, spread: 70, origin: { y: 0.6 } });
        } catch {
          // Confetti is optional visual polish
        }
        onSuccess(savedRecord);
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || `Failed to submit daily register (HTTP ${res.status})`);
      }

      try {
        confetti({
          particleCount: 80,
          spread: 70,
          origin: { y: 0.6 },
        });
      } catch {
        // Confetti is optional visual polish
      }

      onSuccess(data.register);
    } catch (err: any) {
      setErrorMessage(err.message || 'Submission error. Please check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs overflow-y-auto flex items-end sm:items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92dvh] my-auto">
        {/* Top Header */}
        <div className="bg-gradient-to-r from-emerald-800 via-teal-700 to-blue-800 px-4 py-3.5 sm:p-5 text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center ring-1 ring-white/20 shrink-0">
              <FileCheck className="w-5 h-5 sm:w-6 sm:h-6 text-emerald-200" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-sm sm:text-base tracking-tight truncate">
                {isToday ? 'Daily Digital Register' : `Previous Day Register (${selectedDate})`}
              </h3>
              <p className="text-emerald-100 text-xs truncate">
                Sangurur Comprehensive School • {cohort.name} ({cohort.code}) • {detectedLevelDisplay}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close register modal"
            className="min-w-[44px] min-h-[44px] -mr-2 inline-flex items-center justify-center rounded-xl text-white/80 hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Multi-Step Progress Tracker */}
        <div className="bg-slate-100 px-4 py-2.5 border-b border-slate-200 flex flex-col xs:flex-row xs:items-center sm:flex-row sm:items-center justify-between gap-2 text-xs font-bold text-slate-600 shrink-0">
          <div className="flex items-center space-x-2">
            {[1, 2, 3, 4, 5].map((s) => {
              const skipped = !didStudy && (s === 2 || s === 3);
              return (
                <span
                  key={s}
                  className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-black transition-all ${
                    skipped
                      ? 'bg-slate-200 text-slate-400 line-through'
                      : step === s
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : step > s
                      ? 'bg-emerald-200 text-emerald-800'
                      : 'bg-slate-200 text-slate-500'
                  }`}
                >
                  {s}
                </span>
              );
            })}
          </div>
          <span className="text-emerald-800 font-bold uppercase tracking-wider text-xs leading-snug">
            {step === 1 && 'Section A: Date, Attendance & Study Status'}
            {step === 2 && 'Section B: Area & Topic Learned'}
            {step === 3 && 'Section C: Understanding Level'}
            {step === 4 && 'Section D: Daily Reflection'}
            {step === 5 && 'Section E: Review & Confirm'}
          </span>
        </div>

        {/* Modal Body */}
        <div ref={modalBodyRef} className="p-4 sm:p-6 flex-1 min-h-0 overflow-y-auto space-y-5">
          {errorMessage && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800 flex items-center space-x-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* SECTION A: DATE, ATTENDANCE & STUDY STATUS */}
          {step === 1 && (
            <div className="space-y-4">
              {/* Learner Metadata */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                <div className="min-w-0">
                  <span className="text-slate-500 text-xs block font-semibold">Learner</span>
                  <span className="font-bold text-slate-900 break-words">{learner.fullName}</span>
                </div>
                <div className="min-w-0">
                  <span className="text-slate-500 text-xs block font-semibold">Digital ID</span>
                  <span className="font-bold font-mono text-slate-900 break-all">{learner.learnerId}</span>
                </div>
                <div className="min-w-0">
                  <span className="text-slate-500 text-xs block font-semibold">Cohort, Level &amp; Class</span>
                  <span className="font-bold text-slate-900 break-words">
                    {cohort.name} • {detectedLevelDisplay}
                    {learner.grade ? ` (${learner.grade})` : ''}
                  </span>
                </div>
              </div>

              {/* Register Date Picker (Today or Previous Day, or Previous Training Dates Only when ended) */}
              <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3.5 sm:p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-blue-950 uppercase tracking-wider flex items-center space-x-1.5">
                    <Calendar className="w-4 h-4 text-blue-700 shrink-0" />
                    <span>
                      {cohortWindow.hasEnded
                        ? `Select Previous Training Date (${cohortWindow.startDate || 'Start'} to ${cohortWindow.endDate})`
                        : 'Select Register Date (Today or Previous Day)'}
                    </span>
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
                    {cohortWindow.hasEnded ? (
                      <>
                        {cohortWindow.endDate && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDate(cohortWindow.endDate!);
                              setErrorMessage(null);
                            }}
                            className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                              selectedDate === cohortWindow.endDate
                                ? 'bg-blue-700 text-white border-blue-700'
                                : 'bg-white text-blue-800 border-blue-200 hover:bg-blue-100'
                            }`}
                          >
                            Final Session ({cohortWindow.endDate})
                          </button>
                        )}
                        {cohortWindow.startDate && cohortWindow.startDate !== cohortWindow.endDate && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDate(cohortWindow.startDate!);
                              setErrorMessage(null);
                            }}
                            className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                              selectedDate === cohortWindow.startDate
                                ? 'bg-blue-700 text-white border-blue-700'
                                : 'bg-white text-blue-800 border-blue-200 hover:bg-blue-100'
                            }`}
                          >
                            First Session ({cohortWindow.startDate})
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDate(nairobiToday);
                            setErrorMessage(null);
                          }}
                          className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                            selectedDate === nairobiToday
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-white text-blue-800 border-blue-200 hover:bg-blue-100'
                          }`}
                        >
                          Today ({nairobiToday})
                        </button>
                        {(!cohortWindow.startDate || nairobiYesterday >= cohortWindow.startDate) && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDate(nairobiYesterday);
                              setErrorMessage(null);
                            }}
                            className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                              selectedDate === nairobiYesterday
                                ? 'bg-blue-700 text-white border-blue-700'
                                : 'bg-white text-blue-800 border-blue-200 hover:bg-blue-100'
                            }`}
                          >
                            Yesterday ({nairobiYesterday})
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <input
                    type="date"
                    max={cohortWindow.maxAllowedRegisterDate}
                    min={cohortWindow.startDate || '2024-01-01'}
                    value={selectedDate}
                    onChange={(e) => {
                      if (e.target.value) {
                        setSelectedDate(e.target.value);
                        setErrorMessage(null);
                      }
                    }}
                    className="w-full sm:w-auto min-h-[44px] px-3 py-2 bg-white border border-blue-300 rounded-xl text-base sm:text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <span className="text-xs text-blue-900 font-medium">
                    {cohortWindow.hasEnded
                      ? `Training for ${cohort.name} ran from ${cohortWindow.startDate || 'start'} to ${cohortWindow.endDate}. There is no today register (${nairobiToday}); you can only mark or update previous training dates.`
                      : isToday
                      ? 'Submitting today’s attendance register (Africa/Nairobi).'
                      : existingForSelectedDate
                      ? `Updating previous day record (${selectedDate}) — you can log or update what area you learned and your understanding level.`
                      : `Marking missed previous day register (${selectedDate}).`}
                  </span>
                </div>

                {unmarkedDays.length > 0 && (
                  <div className="pt-2 border-t border-blue-200/80 space-y-1.5">
                    <p className="text-xs font-extrabold text-amber-900">
                      Unmarked Register Days ({unmarkedDays.length}) — tap any day to mark it:
                    </p>
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pr-1">
                      {unmarkedDays.map((d) => {
                        const isPicked = selectedDate === d.date;
                        return (
                          <button
                            key={d.date}
                            type="button"
                            onClick={() => {
                              setSelectedDate(d.date);
                              setErrorMessage(null);
                            }}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer tabular-nums-sdlr ${
                              isPicked
                                ? 'bg-amber-400 text-slate-950 border-amber-500 shadow-2xs'
                                : 'bg-white text-slate-800 border-blue-200 hover:bg-amber-50 hover:border-amber-300'
                            }`}
                          >
                            {d.shortWeekday} {d.date}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Auto-Aligned Level & Daily Timetable Lesson Card */}
              <div className="bg-emerald-50/90 border border-emerald-200 rounded-xl p-3.5 sm:p-4 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-900 flex items-center space-x-1.5">
                    <Sparkles className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>
                      Auto-Aligned Timetable ({detectedLevelDisplay}
                      {dayAlignment.weekday ? ` • ${dayAlignment.weekday}` : ''})
                    </span>
                  </span>
                  {dayAlignment.primarySlot && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-700 text-white text-[11px] font-bold">
                      Auto-Selected for {selectedDate}
                    </span>
                  )}
                </div>

                {timetableLoading ? (
                  <p className="text-xs text-emerald-800">
                    Retrieving what was taught on {selectedDate} for {detectedLevelDisplay}...
                  </p>
                ) : dayAlignment.primarySlot ? (
                  <div className="text-xs text-emerald-950 space-y-1">
                    <p className="font-extrabold text-sm text-slate-900">
                      {dayAlignment.primarySlot.topicTitle}
                    </p>
                    <p className="font-semibold text-emerald-800">
                      Area: {dayAlignment.primarySlot.learningArea}
                      {dayAlignment.primarySlot.timeSlot ? ` • ${dayAlignment.primarySlot.timeSlot}` : ''}
                      {dayAlignment.matchedWeek ? ` • ${dayAlignment.matchedWeek.weekLabel}` : ''}
                    </p>
                    {dayAlignment.primarySlot.practicalActivity && (
                      <p className="text-slate-700">
                        Activity: {dayAlignment.primarySlot.practicalActivity}
                      </p>
                    )}
                    {dayAlignment.matchingSlots.length > 1 && (
                      <p className="text-emerald-800 font-semibold">
                        +{dayAlignment.matchingSlots.length - 1} more {dayAlignment.weekday} session(s) available in Section B.
                      </p>
                    )}
                    {!dayAlignment.isExactDateWeekMatch && dayAlignment.matchedWeek && (
                      <p className="text-amber-800 font-medium pt-0.5">
                        Note: Showing closest timetable week ({dayAlignment.matchedWeek.startDate} to {dayAlignment.matchedWeek.endDate}) for {dayAlignment.weekday}.
                      </p>
                    )}
                  </div>
                ) : timetableEntries.length > 0 ? (
                  <p className="text-xs text-emerald-900">
                    No regular timetable class is scheduled on {dayAlignment.weekday} for {detectedLevelDisplay}. You can select or enter a makeup topic in Section B.
                  </p>
                ) : (
                  <p className="text-xs text-emerald-900">
                    No weekly timetable published yet for {detectedLevelDisplay}; curriculum topics will be shown in Section B.
                  </p>
                )}
              </div>

              {/* Attendance & Study Choice */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                  Attendance & Session Study Status *
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* 1. PRESENT & STUDIED */}
                  <button
                    type="button"
                    onClick={() => {
                      setStatus('present');
                      setDidStudy(true);
                    }}
                    className={`p-3.5 rounded-xl border-2 text-left transition-all ${
                      status === 'present' && didStudy
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-950 ring-2 ring-emerald-500'
                        : 'border-slate-200 hover:border-slate-300 text-slate-700 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-black text-sm">PRESENT — STUDIED</span>
                      <CheckCircle
                        className={`w-5 h-5 ${
                          status === 'present' && didStudy ? 'text-emerald-600' : 'text-slate-300'
                        }`}
                      />
                    </div>
                    <p className="text-xs text-slate-600">
                      I attended on time and learned a topic in class.
                    </p>
                  </button>

                  {/* 2. PRESENT & DID NOT STUDY */}
                  <button
                    type="button"
                    onClick={() => {
                      setStatus('present');
                      setDidStudy(false);
                    }}
                    className={`p-3.5 rounded-xl border-2 text-left transition-all ${
                      status === 'present' && !didStudy
                        ? 'border-amber-600 bg-amber-50 text-amber-950 ring-2 ring-amber-400'
                        : 'border-slate-200 hover:border-slate-300 text-slate-700 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-black text-sm text-amber-900">
                        PRESENT — DID NOT STUDY
                      </span>
                      <ZapOff
                        className={`w-5 h-5 ${
                          status === 'present' && !didStudy ? 'text-amber-600' : 'text-slate-300'
                        }`}
                      />
                    </div>
                    <p className="text-xs text-slate-600">
                      I was present, but we could not study (e.g., power blackout).
                    </p>
                  </button>

                  {/* 3. LATE & STUDIED */}
                  <button
                    type="button"
                    onClick={() => {
                      setStatus('late');
                      setDidStudy(true);
                    }}
                    className={`p-3.5 rounded-xl border-2 text-left transition-all ${
                      status === 'late' && didStudy
                        ? 'border-blue-600 bg-blue-50 text-blue-950 ring-2 ring-blue-400'
                        : 'border-slate-200 hover:border-slate-300 text-slate-700 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-black text-sm text-blue-900">LATE — STUDIED</span>
                      <Clock
                        className={`w-5 h-5 ${
                          status === 'late' && didStudy ? 'text-blue-600' : 'text-slate-300'
                        }`}
                      />
                    </div>
                    <p className="text-xs text-slate-600">
                      I arrived after class started and joined the study session.
                    </p>
                  </button>

                  {/* 4. LATE & DID NOT STUDY */}
                  <button
                    type="button"
                    onClick={() => {
                      setStatus('late');
                      setDidStudy(false);
                    }}
                    className={`p-3.5 rounded-xl border-2 text-left transition-all ${
                      status === 'late' && !didStudy
                        ? 'border-orange-600 bg-orange-50 text-orange-950 ring-2 ring-orange-400'
                        : 'border-slate-200 hover:border-slate-300 text-slate-700 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-black text-sm text-orange-900">
                        LATE — DID NOT STUDY
                      </span>
                      <ZapOff
                        className={`w-5 h-5 ${
                          status === 'late' && !didStudy ? 'text-orange-600' : 'text-slate-300'
                        }`}
                      />
                    </div>
                    <p className="text-xs text-slate-600">
                      I arrived late and no study lesson took place.
                    </p>
                  </button>
                </div>

                {/* NON-STUDY REASONS PANEL */}
                {!didStudy && (
                  <div className="mt-4 bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
                    <div>
                      <span className="block text-xs font-extrabold text-amber-950 uppercase tracking-wider">
                        Reason Why You Did Not Study on {selectedDate} *
                      </span>
                      <p className="text-xs text-amber-800">
                        Select the cause so your teacher records why no topic was covered.
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {NON_STUDY_REASONS.map((reason) => {
                        const active = selectedReasonChip === reason;
                        return (
                          <button
                            key={reason}
                            type="button"
                            onClick={() => setSelectedReasonChip(reason)}
                            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs sm:text-sm font-bold border transition cursor-pointer ${
                              active
                                ? 'bg-amber-600 text-white border-amber-700 shadow-xs'
                                : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100'
                            }`}
                          >
                            {reason}
                          </button>
                        );
                      })}
                    </div>

                    {selectedReasonChip === 'Other reason' && (
                      <div>
                        <label className="block text-xs font-bold text-amber-900 mb-1">
                          Specify Reason *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="e.g., Projector fault / Lab locked for exams..."
                          value={customReasonText}
                          onChange={(e) => setCustomReasonText(e.target.value)}
                          className="w-full min-h-[44px] px-3 py-2 bg-white border border-amber-300 rounded-xl text-base sm:text-sm outline-none focus:ring-2 focus:ring-amber-600"
                        />
                      </div>
                    )}
                  </div>
                )}

                <p className="text-xs text-slate-500 mt-2 italic">
                  * Note: Absent and Excused statuses are officially recorded by your class teacher.
                </p>
              </div>
            </div>
          )}

          {/* SECTION B: AREA LEARNED & CURRICULUM TOPIC */}
          {step === 2 && didStudy && (
            <div className="space-y-4">
              <div className="bg-emerald-50 border border-emerald-200 p-3.5 rounded-xl text-sm text-emerald-900 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold">Logging Learning For: </span>
                    <span className="font-extrabold">{selectedDate}</span>
                    {dayAlignment.weekday ? ` (${dayAlignment.weekday})` : ''} •{' '}
                    <span className="font-semibold">
                      {detectedLevelDisplay}
                      {learner.grade ? ` (${learner.grade})` : ''} •{' '}
                      {effectiveCohortClass?.curriculumSnapshot?.curriculumTitle ||
                        cohort.curriculumSnapshot?.curriculumTitle ||
                        cohort.programme}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      userModifiedTopicRef.current = true;
                      setUseCustomTopic((prev) => !prev);
                      setErrorMessage(null);
                    }}
                    className="text-xs font-bold text-blue-800 hover:underline"
                  >
                    {useCustomTopic ? 'Choose from Curriculum / Timetable' : '+ Enter Other Area / Topic'}
                  </button>
                </div>
                {dayAlignment.primarySlot && !useCustomTopic && (
                  <div className="text-xs text-emerald-800 flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>
                        Auto-retrieved from your <strong>{detectedLevelDisplay}</strong> timetable:{' '}
                        <strong>{dayAlignment.primarySlot.topicTitle}</strong> ({dayAlignment.primarySlot.learningArea}) for {dayAlignment.weekday}.
                      </span>
                    </div>
                    {activeTopicItem?.topic.title !== dayAlignment.primarySlot.topicTitle && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = allTopics.find(
                            (t) =>
                              t.source === 'timetable' &&
                              ((dayAlignment.primarySlot?.id && t.topic.id === dayAlignment.primarySlot.id) ||
                                t.topic.title === dayAlignment.primarySlot?.topicTitle)
                          );
                          if (target) {
                            setSelectedAreaFilter('ALL');
                            setSelectedTopicId(target.topic.id);
                          }
                        }}
                        className="px-2 py-0.5 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-[11px] shrink-0 cursor-pointer"
                      >
                        Reset to {dayAlignment.weekday} Lesson
                      </button>
                    )}
                  </div>
                )}
              </div>

              {useCustomTopic ? (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                  <div>
                    <label className="block text-sm font-bold text-slate-700 mb-1">
                      Area Learned on {selectedDate} *
                    </label>
                    <input
                      type="text"
                      placeholder="e.g., Web Technology, Scratch Programming, Computer Fundamentals"
                      value={customAreaTitle}
                      onChange={(e) => {
                        userModifiedTopicRef.current = true;
                        setCustomAreaTitle(e.target.value);
                      }}
                      className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-base sm:text-sm font-semibold outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-bold text-slate-700 mb-1">
                      Specific Topic Learned on {selectedDate} *
                    </label>
                    <input
                      type="text"
                      placeholder="e.g., Flexbox Layout Cards / Keyboard Typing Practice"
                      value={customTopicTitle}
                      onChange={(e) => {
                        userModifiedTopicRef.current = true;
                        setCustomTopicTitle(e.target.value);
                      }}
                      className="w-full min-h-[44px] px-3 py-2 bg-white border border-slate-300 rounded-xl text-base sm:text-sm font-semibold outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                </div>
              ) : (
                <>
                  {/* Area Filter / Selector */}
                  {availableAreas.length > 0 && (
                    <div>
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                        1. Choose Area Learned on {selectedDate}
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            userModifiedTopicRef.current = true;
                            setSelectedAreaFilter('ALL');
                          }}
                          className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                            selectedAreaFilter === 'ALL'
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          All Areas ({allTopics.length})
                        </button>
                        {availableAreas.map((area) => (
                          <button
                            key={area}
                            type="button"
                            onClick={() => {
                              userModifiedTopicRef.current = true;
                              setSelectedAreaFilter(area);
                              const firstInArea = allTopics.find(
                                (t) => t.learningArea.title === area
                              );
                              if (firstInArea) setSelectedTopicId(firstInArea.topic.id);
                            }}
                            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                              selectedAreaFilter === area
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            {area}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Topic Selector */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                      2. Select Topic Covered on {selectedDate}
                    </label>

                    {filteredTopics.length === 0 ? (
                      <p className="text-sm text-slate-500 p-4 bg-slate-50 rounded-xl">
                        No topics found for this filter. Click "+ Enter Other Area / Topic" above to type what you studied.
                      </p>
                    ) : (
                      <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                        {activeTimetableWeek &&
                          filteredTopics.some((t) => t.source === 'timetable') && (
                            <div className="space-y-2">
                              <div className="text-xs font-extrabold uppercase tracking-wider text-blue-800 bg-blue-50 border border-blue-200 px-3 py-1.5 rounded-lg">
                                Scheduled Timetable ({activeTimetableWeek.weekLabel})
                              </div>
                                {filteredTopics
                                .filter((t) => t.source === 'timetable')
                                .map((item) => {
                                  const isPrimary = selectedTopicId === item.topic.id;
                                  const isExtra = extraTopicIds.includes(item.topic.id);
                                  const isSelected = isPrimary || isExtra;
                                  const isCoveredAlready = isCatalogTopicCovered(item.topic.id, item.topic.title);
                                  const isAutoDayMatch =
                                    dayAlignment.matchingSlots.some(
                                      (s) =>
                                        (s.id && s.id === item.topic.id) ||
                                        (s.topicTitle === item.topic.title &&
                                          Boolean(
                                            dayAlignment.weekday &&
                                              item.scheduleLabel?.toLowerCase().startsWith(dayAlignment.weekday.toLowerCase())
                                          ))
                                    );
                                  return (
                                    <div
                                      key={item.topic.id}
                                      onClick={() => {
                                        userModifiedTopicRef.current = true;
                                        setSelectedTopicId(item.topic.id);
                                      }}
                                      className={`p-3.5 rounded-xl border-2 cursor-pointer transition-all ${
                                        isSelected
                                          ? 'border-emerald-600 bg-emerald-50/70 shadow-xs ring-1 ring-emerald-500'
                                          : isAutoDayMatch
                                          ? 'border-emerald-300 bg-emerald-50/30 hover:border-emerald-400'
                                          : 'border-slate-200 hover:border-slate-300 bg-white'
                                      }`}
                                    >
                                      <div className="flex items-start justify-between gap-2">
                                        <div>
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="text-xs font-bold uppercase tracking-wider text-blue-800 bg-blue-100/80 px-2 py-0.5 rounded-md">
                                              {item.scheduleLabel} • {item.learningArea.title}
                                            </span>
                                            <span
                                              className={`text-[11px] font-bold uppercase px-2 py-0.5 rounded-md ${
                                                isCoveredAlready
                                                  ? 'bg-emerald-100 text-emerald-800'
                                                  : 'bg-amber-100 text-amber-900'
                                              }`}
                                            >
                                              {isCoveredAlready ? 'Covered' : 'Uncovered'}
                                            </span>
                                            {isAutoDayMatch && (
                                              <span className="text-[11px] font-extrabold uppercase tracking-wider text-white bg-emerald-700 px-2 py-0.5 rounded-md">
                                                {isToday ? `Today's Lesson (${dayAlignment.weekday})` : `${dayAlignment.weekday} Lesson`}
                                              </span>
                                            )}
                                          </div>
                                          <h4 className="font-bold text-slate-900 text-base mt-1">
                                            {item.topic.title}
                                          </h4>
                                          <p className="text-sm text-slate-600 mt-1">
                                            {item.topic.description}
                                          </p>
                                          {!isPrimary && (
                                            <label
                                              onClick={(e) => e.stopPropagation()}
                                              className="mt-2 inline-flex items-center gap-1.5 text-xs font-bold text-blue-800 cursor-pointer"
                                            >
                                              <input
                                                type="checkbox"
                                                checked={isExtra}
                                                onChange={(e) => {
                                                  userModifiedTopicRef.current = true;
                                                  setExtraTopicIds((prev) =>
                                                    e.target.checked
                                                      ? [...prev, item.topic.id]
                                                      : prev.filter((id) => id !== item.topic.id)
                                                  );
                                                }}
                                                className="w-3.5 h-3.5 rounded border-slate-300 text-blue-700"
                                              />
                                              <span>Also include this topic on {selectedDate}</span>
                                            </label>
                                          )}
                                        </div>
                                        <div className="shrink-0 ml-2 mt-1">
                                          {isSelected ? (
                                            <CheckCircle className="w-5 h-5 text-emerald-600" />
                                          ) : (
                                            <div className="w-5 h-5 rounded-full border border-slate-300" />
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  );
                                })}
                            </div>
                          )}

                        {filteredTopics.some((t) => t.source === 'curriculum') && (
                          <div className="space-y-2">
                            {activeTimetableWeek && (
                              <div className="text-xs font-extrabold uppercase tracking-wider text-slate-600 bg-slate-100 px-3 py-1.5 rounded-lg">
                                Assigned Curriculum Topics
                              </div>
                            )}
                            {filteredTopics
                              .filter((t) => t.source === 'curriculum')
                              .map((item) => {
                                const isPrimary = selectedTopicId === item.topic.id;
                                const isExtra = extraTopicIds.includes(item.topic.id);
                                const isSelected = isPrimary || isExtra;
                                const isCoveredAlready = isCatalogTopicCovered(item.topic.id, item.topic.title);
                                return (
                                  <div
                                    key={item.topic.id}
                                    onClick={() => {
                                      userModifiedTopicRef.current = true;
                                      setSelectedTopicId(item.topic.id);
                                    }}
                                    className={`p-3.5 rounded-xl border-2 cursor-pointer transition-all ${
                                      isSelected
                                        ? 'border-emerald-600 bg-emerald-50/70 shadow-xs ring-1 ring-emerald-500'
                                        : 'border-slate-200 hover:border-slate-300 bg-white'
                                    }`}
                                  >
                                    <div className="flex items-start justify-between gap-2">
                                      <div>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span className="text-xs font-bold uppercase tracking-wider text-emerald-800 bg-emerald-100/80 px-2 py-0.5 rounded-md">
                                            {item.learningArea.title} • {item.module.title}
                                          </span>
                                          <span
                                            className={`text-[11px] font-bold uppercase px-2 py-0.5 rounded-md ${
                                              isCoveredAlready
                                                ? 'bg-emerald-100 text-emerald-800'
                                                : 'bg-amber-100 text-amber-900'
                                            }`}
                                          >
                                            {isCoveredAlready ? 'Covered' : 'Uncovered'}
                                          </span>
                                        </div>
                                        <h4 className="font-bold text-slate-900 text-base mt-1">
                                          {item.topic.title}
                                        </h4>
                                        <p className="text-sm text-slate-600 mt-1">
                                          {item.topic.description}
                                        </p>
                                        {!isPrimary && (
                                          <label
                                            onClick={(e) => e.stopPropagation()}
                                            className="mt-2 inline-flex items-center gap-1.5 text-xs font-bold text-blue-800 cursor-pointer"
                                          >
                                            <input
                                              type="checkbox"
                                              checked={isExtra}
                                              onChange={(e) => {
                                                userModifiedTopicRef.current = true;
                                                setExtraTopicIds((prev) =>
                                                  e.target.checked
                                                    ? [...prev, item.topic.id]
                                                    : prev.filter((id) => id !== item.topic.id)
                                                );
                                              }}
                                              className="w-3.5 h-3.5 rounded border-slate-300 text-blue-700"
                                            />
                                            <span>Also include this topic on {selectedDate}</span>
                                          </label>
                                        )}
                                      </div>
                                      <div className="shrink-0 ml-2 mt-1">
                                        {isSelected ? (
                                          <CheckCircle className="w-5 h-5 text-emerald-600" />
                                        ) : (
                                          <div className="w-5 h-5 rounded-full border border-slate-300" />
                                        )}
                                      </div>
                                    </div>

                                    {isSelected && item.topic.learningObjectives?.length > 0 && (
                                      <div className="mt-2.5 pt-2 border-t border-emerald-200/60 text-xs">
                                        <span className="font-bold text-slate-700">Objectives: </span>
                                        <span className="text-slate-600">
                                          {item.topic.learningObjectives.join(' • ')}
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* SECTION C: UNDERSTANDING ASSESSMENT */}
          {step === 3 && didStudy && (
            <div className="space-y-4">
              <div className="text-center">
                <h4 className="text-base font-extrabold text-slate-900">
                  How well did you understand the lesson on {selectedDate}?
                </h4>
                <p className="text-sm text-slate-500 mt-0.5">
                  Area: <strong className="text-emerald-800">{resolvedAreaTitle}</strong> • Topic:{' '}
                  <strong className="text-slate-800">{resolvedTopicTitle || 'Selected lesson'}</strong>
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <button
                  type="button"
                  onClick={() => setUnderstandingLevel('excellent')}
                  className={`p-4 rounded-2xl border-3 text-left transition-all ${
                    understandingLevel === 'excellent'
                      ? 'border-emerald-600 bg-emerald-50 ring-2 ring-emerald-500 shadow-sm'
                      : 'border-slate-200 hover:border-emerald-300 bg-white'
                  }`}
                >
                  <div className="flex items-center space-x-3 mb-2">
                    <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold">
                      <Smile className="w-6 h-6" />
                    </div>
                    <div>
                      <span className="font-black text-emerald-900 text-base block">EXCELLENT</span>
                      <span className="text-xs font-bold text-emerald-700">Level 1</span>
                    </div>
                  </div>
                  <p className="text-sm text-slate-700 font-medium">
                    I understand very well and can teach someone else or do the practical work easily.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setUnderstandingLevel('good')}
                  className={`p-4 rounded-2xl border-3 text-left transition-all ${
                    understandingLevel === 'good'
                      ? 'border-blue-600 bg-blue-50 ring-2 ring-blue-500 shadow-sm'
                      : 'border-slate-200 hover:border-blue-300 bg-white'
                  }`}
                >
                  <div className="flex items-center space-x-3 mb-2">
                    <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold">
                      <CheckCircle className="w-6 h-6" />
                    </div>
                    <div>
                      <span className="font-black text-blue-900 text-base block">GOOD</span>
                      <span className="text-xs font-bold text-blue-700">Level 2</span>
                    </div>
                  </div>
                  <p className="text-sm text-slate-700 font-medium">
                    I understand the main ideas and can follow the class exercises.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setUnderstandingLevel('fair')}
                  className={`p-4 rounded-2xl border-3 text-left transition-all ${
                    understandingLevel === 'fair'
                      ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-400 shadow-sm'
                      : 'border-slate-200 hover:border-amber-300 bg-white'
                  }`}
                >
                  <div className="flex items-center space-x-3 mb-2">
                    <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center font-bold">
                      <Meh className="w-6 h-6" />
                    </div>
                    <div>
                      <span className="font-black text-amber-900 text-base block">FAIR</span>
                      <span className="text-xs font-bold text-amber-700">Level 3</span>
                    </div>
                  </div>
                  <p className="text-sm text-slate-700 font-medium">
                    I need more practice. Some concepts were a bit confusing for me.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setUnderstandingLevel('needs_support')}
                  className={`p-4 rounded-2xl border-3 text-left transition-all ${
                    understandingLevel === 'needs_support'
                      ? 'border-rose-600 bg-rose-50 ring-2 ring-rose-500 shadow-sm'
                      : 'border-slate-200 hover:border-rose-300 bg-white'
                  }`}
                >
                  <div className="flex items-center space-x-3 mb-2">
                    <div className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center font-bold">
                      <Frown className="w-6 h-6" />
                    </div>
                    <div>
                      <span className="font-black text-rose-900 text-base block">NEEDS SUPPORT</span>
                      <span className="text-xs font-bold text-rose-700">
                        Level 4 (Teacher Alert)
                      </span>
                    </div>
                  </div>
                  <p className="text-sm text-slate-700 font-medium">
                    I need the teacher’s help and 1-on-1 explanation to understand this topic.
                  </p>
                </button>
              </div>
            </div>
          )}

          {/* SECTION D: DAILY REFLECTION */}
          {step === 4 && (
            <div className="space-y-4">
              {!allowReflections ? (
                <div className="bg-amber-50 border border-amber-200 p-4 rounded-xl text-sm text-amber-900">
                  <p className="font-bold">Daily Reflections Disabled by School Policy</p>
                  <p className="mt-1 text-amber-800">
                    Your school administrator has disabled learner reflection prompts. Click Continue to review and submit your register.
                  </p>
                </div>
              ) : (
                <>
                  <div className="bg-slate-50 border border-slate-200 p-3 rounded-xl text-sm text-slate-700">
                    <span className="font-bold text-slate-900">
                      {didStudy ? 'Personal Reflection: ' : 'Session Note (Optional): '}
                    </span>
                    {didStudy
                      ? 'Share your thoughts to help your teacher support your learning journey.'
                      : `Optionally add any note regarding "${effectiveNonStudyReason}" on ${selectedDate}.`}
                  </div>

                  <div>
                    <label className="block text-sm font-bold text-slate-700 mb-1">
                      {didStudy
                        ? '1. What did you learn?'
                        : '1. Any details on what happened while at school?'}
                    </label>
                    <textarea
                      rows={2}
                      placeholder={
                        didStudy
                          ? 'e.g., I learned how Flexbox aligns navigation bars...'
                          : 'e.g., Power went out at 08:40 AM so we revised notebooks instead...'
                      }
                      value={reflectionLearned}
                      onChange={(e) => setReflectionLearned(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-base sm:text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
                    />
                  </div>

                  {didStudy && (
                    <>
                      <div>
                        <label className="block text-sm font-bold text-slate-700 mb-1">
                          2. What activity did you complete?
                        </label>
                        <textarea
                          rows={2}
                          placeholder="e.g., Created my responsive holiday portfolio page..."
                          value={reflectionActivity}
                          onChange={(e) => setReflectionActivity(e.target.value)}
                          className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-base sm:text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-sm font-bold text-slate-700 mb-1">
                          3. What was difficult?
                        </label>
                        <textarea
                          rows={2}
                          placeholder="e.g., Positioning cards cleanly on small screens..."
                          value={reflectionDifficult}
                          onChange={(e) => setReflectionDifficult(e.target.value)}
                          className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-base sm:text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-sm font-bold text-slate-700 mb-1">
                          4. What would you like the teacher to explain again?
                        </label>
                        <textarea
                          rows={2}
                          placeholder="e.g., Please demonstrate media queries once more..."
                          value={reflectionTeacherExplain}
                          onChange={(e) => setReflectionTeacherExplain(e.target.value)}
                          className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-base sm:text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
                        />
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {/* SECTION E: REVIEW & CONFIRM */}
          {step === 5 && (
            <div className="space-y-4">
              <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-xl text-center">
                <Sparkles className="w-8 h-8 text-emerald-600 mx-auto mb-1" />
                <h4 className="font-extrabold text-slate-900 text-base">
                  {existingForSelectedDate && !isToday
                    ? `Confirm Previous Day Update (${selectedDate})`
                    : `Review Your Register (${selectedDate})`}
                </h4>
                <p className="text-sm text-emerald-800">
                  {isToday
                    ? 'Please verify before final submission. Only one entry is allowed per day.'
                    : 'This record will be saved under the selected previous date with full audit logging.'}
                </p>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100 text-sm">
                <div className="p-3 flex flex-wrap justify-between items-center gap-2">
                  <span className="text-slate-500 font-medium">Register Date:</span>
                  <span className="font-bold text-slate-900">{selectedDate} (EAT)</span>
                </div>
                <div className="p-3 flex flex-wrap justify-between items-center gap-2">
                  <span className="text-slate-500 font-medium">Learner:</span>
                  <span className="font-bold text-slate-900 break-words text-right">
                    {learner.fullName} ({learner.learnerId})
                  </span>
                </div>
                <div className="p-3 flex flex-wrap justify-between items-center gap-2">
                  <span className="text-slate-500 font-medium">Cohort, Level &amp; Class:</span>
                  <span className="font-bold text-slate-900 break-words text-right">
                    {cohort.name} ({cohort.code}) • {detectedLevelDisplay}
                    {learner.grade ? ` (${learner.grade})` : ''}
                  </span>
                </div>
                <div className="p-3 flex flex-wrap justify-between items-center gap-2">
                  <span className="text-slate-500 font-medium">Attendance & Study:</span>
                  <span
                    className={`font-black uppercase px-2.5 py-0.5 rounded-full text-xs ${
                      !didStudy
                        ? 'bg-amber-100 text-amber-900'
                        : status === 'present'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-blue-100 text-blue-800'
                    }`}
                  >
                    {status} {!didStudy ? '— DID NOT STUDY' : '— STUDIED'}
                  </span>
                </div>

                {!didStudy ? (
                  <div className="p-3 flex flex-wrap justify-between items-center gap-2 bg-amber-50/50">
                    <span className="text-slate-500 font-medium">Reason Did Not Study:</span>
                    <span className="font-bold text-amber-900 break-words text-right">{effectiveNonStudyReason}</span>
                  </div>
                ) : (
                  <>
                    <div className="p-3 flex flex-wrap justify-between items-center gap-2">
                      <span className="text-slate-500 font-medium flex items-center space-x-1">
                        <BookOpen className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span>Area Learned:</span>
                      </span>
                      <span className="font-bold text-emerald-900 break-words text-right">{resolvedAreaTitle}</span>
                    </div>
                    <div className="p-3 flex flex-wrap justify-between items-center gap-2">
                      <span className="text-slate-500 font-medium">Topic Covered:</span>
                      <span className="font-bold text-slate-900 break-words text-right">{resolvedTopicTitle || 'N/A'}</span>
                    </div>
                    <div className="p-3 flex flex-wrap justify-between items-center gap-2">
                      <span className="text-slate-500 font-medium">Understanding Level:</span>
                      <span className="font-black uppercase text-xs text-blue-800 bg-blue-100 px-2.5 py-0.5 rounded-full">
                        {understandingLevel.replace('_', ' ')}
                      </span>
                    </div>
                  </>
                )}

                {reflectionLearned && (
                  <div className="p-3">
                    <span className="text-slate-500 font-medium block">Notes / What you learned:</span>
                    <span className="text-slate-800 italic mt-0.5 block break-words">{reflectionLearned}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Sticky Error Feedback Above Footer */}
        {errorMessage && (
          <div className="px-4 py-2.5 bg-rose-50 border-t border-rose-200 text-xs sm:text-sm text-rose-800 font-semibold flex items-center space-x-2 shrink-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="break-words">{errorMessage}</span>
          </div>
        )}

        {/* Modal Footer Controls */}
        <div className="bg-slate-50 p-3.5 sm:p-4 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
          {step > 1 ? (
            <button
              type="button"
              onClick={handlePrevStep}
              className="min-h-[44px] py-2 px-3.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold rounded-xl text-sm flex items-center space-x-1.5 transition cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>Back</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] py-2 px-3.5 text-slate-600 hover:text-slate-800 hover:bg-slate-200/50 rounded-xl text-sm font-semibold cursor-pointer"
            >
              Cancel
            </button>
          )}

          {step < 5 ? (
            <button
              type="button"
              onClick={handleNextStep}
              className="min-h-[44px] py-2.5 px-4 sm:px-5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-sm flex items-center space-x-1.5 transition shadow-xs cursor-pointer"
            >
              <span>{step === 1 && !didStudy ? 'Continue to Review' : 'Continue'}</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="min-h-[44px] py-2.5 px-4 sm:px-6 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm flex items-center space-x-1.5 transition shadow-md cursor-pointer"
            >
              <span>
                {submitting
                  ? 'Saving Register...'
                  : existingForSelectedDate && !isToday
                  ? `Update (${selectedDate})`
                  : isToday
                  ? 'Submit Today’s Register'
                  : `Submit (${selectedDate})`}
              </span>
              <CheckCircle className="w-4 h-4 text-emerald-200 shrink-0" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
