import React, { useState, useEffect, useMemo } from 'react';
import {
  Cohort,
  CohortLevel,
  CohortClass,
  Learner,
  DailyRegister,
  WeeklyTimetableEntry,
  TimetableTopicSlot,
  TimetableDayOfWeek,
} from '../../types';
import {
  getWeeklyTimetable,
  createWeeklyTimetableEntry,
  updateWeeklyTimetableEntry,
  deleteWeeklyTimetableEntry,
  seedNovDecHolidayTimetable,
  getNairobiTodayYmd,
  isUpperJuniorSeniorTrack,
} from '../../services/dataService';
import { generateWeeklyTimetablePDF } from '../../services/pdfReportGenerator';
import { exportWeeklyTimetableToExcel } from '../../services/excelService';
import { ResponsiveModal } from '../common/ResponsiveUI';
import { getRegisterCoveredTopics } from '../../utils/syllabusCoverageUtils';
import {
  CalendarDays,
  Plus,
  Sparkles,
  FileDown,
  FileSpreadsheet,
  Edit3,
  Trash2,
  Clock,
  BookOpen,
  User,
  CheckCircle2,
  X,
  Loader2,
  AlertTriangle,
  Layers,
  Calendar,
  GraduationCap,
  RefreshCw,
} from 'lucide-react';

interface WeeklyTimetableViewProps {
  cohorts: Cohort[];
  cohortLevels?: CohortLevel[];
  cohortClasses?: CohortClass[];
  learners?: Learner[];
  currentTeacherName: string;
  fixedCohortId?: string;
  fixedLevel?: CohortLevel;
  fixedClass?: CohortClass;
  embedded?: boolean;
  registers?: DailyRegister[];
  onTimetableUpdated?: () => void;
}

const DAYS_OF_WEEK: TimetableDayOfWeek[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const PROGRAMME_TERMS = [
  'Nov/Dec Holiday 2026',
  'April Holiday 2026',
  'August Holiday 2026',
  'Term 1 2026',
  'Term 2 2026',
  'Term 3 2026',
];

export const WeeklyTimetableView: React.FC<WeeklyTimetableViewProps> = ({
  cohorts,
  cohortLevels = [],
  cohortClasses = [],
  learners = [],
  currentTeacherName,
  fixedCohortId,
  fixedLevel,
  fixedClass,
  embedded = false,
  registers = [],
  onTimetableUpdated,
}) => {
  const [selectedCohortId, setSelectedCohortId] = useState<string>(
    fixedCohortId || cohorts[0]?.id || ''
  );
  const [selectedClassId, setSelectedClassId] = useState<string>(fixedClass?.id || 'AUTO');
  const [termFilter, setTermFilter] = useState<string>('ALL');
  const [entries, setEntries] = useState<WeeklyTimetableEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [seeding, setSeeding] = useState<boolean>(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add / Edit Week Modal State
  const [showWeekModal, setShowWeekModal] = useState<boolean>(false);
  const [editingEntry, setEditingEntry] = useState<WeeklyTimetableEntry | null>(null);
  const [formTerm, setFormTerm] = useState<string>('Nov/Dec Holiday 2026');
  const [formCustomTerm, setFormCustomTerm] = useState<string>('');
  const [formWeekNumber, setFormWeekNumber] = useState<number>(1);
  const [formWeekLabel, setFormWeekLabel] = useState<string>('');
  const [formStartDate, setFormStartDate] = useState<string>('2026-11-16');
  const [formEndDate, setFormEndDate] = useState<string>('2026-11-20');
  const [formTheme, setFormTheme] = useState<string>('');
  const [formTopics, setFormTopics] = useState<TimetableTopicSlot[]>([]);
  const [savingWeek, setSavingWeek] = useState<boolean>(false);

  // Curriculum Quick-Pick Drawer State inside modal
  const [quickPickDay, setQuickPickDay] = useState<TimetableDayOfWeek>('Monday');
  const [quickPickTime, setQuickPickTime] = useState<string>('08:30 - 10:00');

  // Delete confirmation modal
  const [entryToDelete, setEntryToDelete] = useState<WeeklyTimetableEntry | null>(null);
  const [deleting, setDeleting] = useState<boolean>(false);

  const nairobiToday = getNairobiTodayYmd();

  useEffect(() => {
    if (fixedCohortId) {
      setSelectedCohortId(fixedCohortId);
    } else if (cohorts.length > 0 && !cohorts.some((c) => c.id === selectedCohortId)) {
      setSelectedCohortId(cohorts[0].id);
    }
  }, [fixedCohortId, cohorts, selectedCohortId]);

  const selectedCohort = useMemo(
    () => cohorts.find((c) => c.id === selectedCohortId) || cohorts[0],
    [cohorts, selectedCohortId]
  );

  const levelsForCohort = useMemo(
    () => cohortLevels.filter((l) => l.cohortId === selectedCohort?.id),
    [cohortLevels, selectedCohort?.id]
  );

  const classesForCohort = useMemo(
    () => cohortClasses.filter((c) => c.cohortId === selectedCohort?.id),
    [cohortClasses, selectedCohort?.id]
  );

  useEffect(() => {
    if (fixedClass) {
      setSelectedClassId(fixedClass.id);
      return;
    }
    if (selectedClassId === 'COHORT_WIDE') {
      return;
    }
    if (classesForCohort.length > 0) {
      if (!classesForCohort.some((c) => c.id === selectedClassId)) {
        setSelectedClassId(classesForCohort[0].id);
      }
    } else {
      setSelectedClassId('COHORT_WIDE');
    }
  }, [fixedClass, classesForCohort, selectedCohort?.id]);

  const activeClass: CohortClass | undefined = useMemo(() => {
    if (fixedClass) return fixedClass;
    if (selectedClassId === 'COHORT_WIDE' || selectedClassId === 'AUTO') return undefined;
    return classesForCohort.find((c) => c.id === selectedClassId);
  }, [fixedClass, selectedClassId, classesForCohort]);

  const activeLevel: CohortLevel | undefined = useMemo(() => {
    if (fixedLevel) return fixedLevel;
    if (!activeClass) return undefined;
    return levelsForCohort.find((l) => l.id === activeClass.levelId);
  }, [fixedLevel, activeClass, levelsForCohort]);

  // Flatten class/cohort curriculum topics & courses offered for quick insertion
  const cohortCurriculumTopics = useMemo(() => {
    const list: Array<{ id: string; title: string; learningArea: string; activity: string }> = [];
    const seenTitles = new Set<string>();
    const areas =
      activeClass?.curriculumSnapshot?.learningAreas ||
      selectedCohort?.curriculumSnapshot?.learningAreas ||
      [];
    areas.forEach((la) => {
      la.modules.forEach((mod) => {
        mod.topics.forEach((top) => {
          seenTitles.add(top.title.toLowerCase());
          list.push({
            id: top.id,
            title: top.title,
            learningArea: la.title,
            activity: top.practicalActivities || '',
          });
        });
      });
    });
    (activeClass?.coursesOffered || []).forEach((course) => {
      if (!seenTitles.has(course.title.toLowerCase())) {
        list.push({
          id: course.id,
          title: `${course.title} Session`,
          learningArea: course.title,
          activity: course.description || '',
        });
      }
    });
    return list;
  }, [selectedCohort, activeClass]);

  const loadTimetable = async (
    cohort: Cohort | undefined,
    cls: CohortClass | undefined,
    autoSeedIfEmpty = true
  ) => {
    if (!cohort) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      let data = await getWeeklyTimetable(cohort.id, cls?.id);
      if (!cls && classesForCohort.length > 0) {
        data = data.filter((e) => !e.classId);
      }
      if (data.length === 0 && autoSeedIfEmpty && (cls || classesForCohort.length === 0)) {
        data = await seedNovDecHolidayTimetable(
          cohort,
          currentTeacherName,
          'Nov/Dec Holiday 2026',
          cls
        );
        setStatusBanner(
          `Loaded the 6-week Nov/Dec Holiday 2026 timetable template for ${
            cls ? `${cohort.name} — ${cls.name}` : cohort.name
          }. You can edit any week or add custom terms below.`
        );
        onTimetableUpdated?.();
      }
      setEntries(data);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load weekly timetable.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedCohort && (fixedClass || selectedClassId !== 'AUTO')) {
      loadTimetable(selectedCohort, activeClass, true);
    }
  }, [selectedCohort?.id, activeClass?.id, selectedClassId]);

  const availableTerms = useMemo(() => {
    const terms = new Set<string>(entries.map((e) => e.programmeTerm).filter(Boolean));
    return Array.from(terms);
  }, [entries]);

  const filteredEntries = useMemo(() => {
    if (termFilter === 'ALL') return entries;
    return entries.filter((e) => e.programmeTerm === termFilter);
  }, [entries, termFilter]);

  const activeWeekEntry = useMemo(() => {
    return entries.find((e) => e.startDate <= nairobiToday && nairobiToday <= e.endDate) || null;
  }, [entries, nairobiToday]);

  // Compute distinct topics actually logged/taught during each week's date range for this cohort/class
  const taughtByWeekMap = useMemo(() => {
    const map: Record<
      string,
      Array<{ topicTitle: string; learningArea: string; learnersCount: number; lastDate: string }>
    > = {};
    if (!selectedCohort) return map;
    const learnerIdsInClass = new Set(
      activeClass
        ? learners
            .filter(
              (l) =>
                l.classId === activeClass.id ||
                (l.assignedClassIds || []).includes(activeClass.id)
            )
            .map((l) => l.id)
        : []
    );

    const cohortRegs = registers.filter((r) => {
      if (r.cohortId !== selectedCohort.id || r.didStudy === false) {
        return false;
      }
      if (getRegisterCoveredTopics(r).length === 0) {
        return false;
      }
      if (activeClass) {
        if (r.classId) return r.classId === activeClass.id;
        return learnerIdsInClass.has(r.learnerDocId);
      }
      return true;
    });
    entries.forEach((entry) => {
      const grouped = new Map<
        string,
        { topicTitle: string; learningArea: string; learnerIds: Set<string>; lastDate: string }
      >();
      cohortRegs.forEach((r) => {
        if (r.date >= entry.startDate && r.date <= entry.endDate) {
          const coveredEntries = getRegisterCoveredTopics(r);
          coveredEntries.forEach((entryTopic) => {
            const title = (entryTopic.topicTitle || '').trim();
            if (!title) return;
            const area =
              (entryTopic.learningAreaTitle || r.learningAreaTitle || '').trim() || 'Class Session';
            const key = `${area}::${title}`.toLowerCase();
            const cur = grouped.get(key) || {
              topicTitle: title,
              learningArea: area,
              learnerIds: new Set<string>(),
              lastDate: r.date,
            };
            cur.learnerIds.add(r.learnerDocId);
            if (r.date > cur.lastDate) cur.lastDate = r.date;
            grouped.set(key, cur);
          });
        }
      });
      map[entry.id] = Array.from(grouped.values()).map((g) => ({
        topicTitle: g.topicTitle,
        learningArea: g.learningArea,
        learnersCount: g.learnerIds.size,
        lastDate: g.lastDate,
      }));
    });
    return map;
  }, [entries, registers, selectedCohort, activeClass, learners]);

  const handleLoadNovDecTemplate = async (replaceExisting = false) => {
    if (!selectedCohort) return;
    setSeeding(true);
    setErrorMsg(null);
    try {
      const updated = await seedNovDecHolidayTimetable(
        selectedCohort,
        currentTeacherName,
        'Nov/Dec Holiday 2026',
        activeClass,
        { replaceExisting }
      );
      setEntries(updated);
      setTermFilter('Nov/Dec Holiday 2026');
      setStatusBanner(
        `${replaceExisting ? 'Replaced & synchronized' : 'Synchronized'} Nov/Dec Holiday 2026 weekly schedule for ${
          activeClass ? `${selectedCohort.name} — ${activeClass.name}` : selectedCohort.name
        } (Weeks 1–6).`
      );
      onTimetableUpdated?.();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to seed Nov/Dec Holiday timetable.');
    } finally {
      setSeeding(false);
    }
  };

  const openAddWeekModal = () => {
    const nextWeekNum =
      entries.length > 0 ? Math.max(...entries.map((e) => e.weekNumber || 0)) + 1 : 1;
    setEditingEntry(null);
    setFormTerm(termFilter !== 'ALL' ? termFilter : 'Nov/Dec Holiday 2026');
    setFormCustomTerm('');
    setFormWeekNumber(nextWeekNum);
    setFormWeekLabel(`Week ${nextWeekNum}: `);
    setFormStartDate(nairobiToday);
    setFormEndDate(nairobiToday);
    setFormTheme('');
    setFormTopics([
      {
        id: `slot_${Date.now()}_1`,
        dayOfWeek: 'Monday',
        timeSlot: '08:30 - 10:00',
        topicTitle: '',
        learningArea: selectedCohort?.programme || 'Computing',
        facilitator: currentTeacherName,
        practicalActivity: '',
      },
    ]);
    setShowWeekModal(true);
  };

  const openEditWeekModal = (entry: WeeklyTimetableEntry) => {
    setEditingEntry(entry);
    if (PROGRAMME_TERMS.includes(entry.programmeTerm)) {
      setFormTerm(entry.programmeTerm);
      setFormCustomTerm('');
    } else {
      setFormTerm('CUSTOM');
      setFormCustomTerm(entry.programmeTerm);
    }
    setFormWeekNumber(entry.weekNumber);
    setFormWeekLabel(entry.weekLabel);
    setFormStartDate(entry.startDate);
    setFormEndDate(entry.endDate);
    setFormTheme(entry.weeklyTheme || '');
    setFormTopics(entry.topics && entry.topics.length > 0 ? entry.topics.map((t) => ({ ...t })) : []);
    setShowWeekModal(true);
  };

  const addEmptyTopicSlot = () => {
    const nextDay = DAYS_OF_WEEK[formTopics.length % 5];
    setFormTopics((prev) => [
      ...prev,
      {
        id: `slot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        dayOfWeek: nextDay,
        timeSlot: '08:30 - 10:00',
        topicTitle: '',
        learningArea: selectedCohort?.programme || 'Computing',
        facilitator: currentTeacherName,
        practicalActivity: '',
      },
    ]);
  };

  const addCurriculumTopicSlot = (topic: {
    id: string;
    title: string;
    learningArea: string;
    activity: string;
  }) => {
    setFormTopics((prev) => [
      ...prev,
      {
        id: `slot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        dayOfWeek: quickPickDay,
        timeSlot: quickPickTime,
        topicTitle: topic.title,
        learningArea: topic.learningArea,
        facilitator: currentTeacherName,
        practicalActivity: topic.activity,
        curriculumTopicId: topic.id,
      },
    ]);
  };

  const updateTopicField = (
    idx: number,
    field: keyof TimetableTopicSlot,
    value: string
  ) => {
    setFormTopics((prev) =>
      prev.map((slot, i) => (i === idx ? { ...slot, [field]: value } : slot))
    );
  };

  const removeTopicSlot = (idx: number) => {
    setFormTopics((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSaveWeek = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCohort) return;
    const effectiveTerm = formTerm === 'CUSTOM' ? formCustomTerm.trim() : formTerm;
    if (!effectiveTerm) {
      setErrorMsg('Please specify a programme / term name.');
      return;
    }
    const cleanTopics = formTopics.filter((t) => t.topicTitle.trim().length > 0);
    if (cleanTopics.length === 0) {
      setErrorMsg('Please add at least one topic slot for this week.');
      return;
    }

    setSavingWeek(true);
    setErrorMsg(null);
    try {
      const payload = {
        cohortId: selectedCohort.id,
        cohortCode: selectedCohort.code,
        ...(activeClass
          ? {
              levelId: activeLevel?.id || activeClass.levelId,
              levelName: activeLevel?.name || activeClass.levelName,
              classId: activeClass.id,
              className: activeClass.name,
            }
          : {}),
        programmeTerm: effectiveTerm.slice(0, 128),
        weekNumber: Number(formWeekNumber) || 1,
        weekLabel: formWeekLabel.trim().slice(0, 128) || `Week ${formWeekNumber}`,
        startDate: formStartDate,
        endDate: formEndDate,
        weeklyTheme: formTheme.trim().slice(0, 256),
        topics: cleanTopics,
        createdBy: currentTeacherName,
      };

      if (editingEntry) {
        await updateWeeklyTimetableEntry(editingEntry.id, payload);
        setStatusBanner(`Updated ${payload.weekLabel} (${payload.programmeTerm}).`);
      } else {
        await createWeeklyTimetableEntry(payload);
        setStatusBanner(`Added ${payload.weekLabel} to ${payload.programmeTerm}.`);
      }
      setShowWeekModal(false);
      await loadTimetable(selectedCohort, activeClass, false);
      onTimetableUpdated?.();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not save weekly timetable.');
    } finally {
      setSavingWeek(false);
    }
  };

  const confirmDeleteWeek = async () => {
    if (!entryToDelete || !selectedCohort) return;
    setDeleting(true);
    try {
      await deleteWeeklyTimetableEntry(entryToDelete.id);
      setStatusBanner(`Deleted ${entryToDelete.weekLabel}.`);
      setEntryToDelete(null);
      await loadTimetable(selectedCohort, activeClass, false);
      onTimetableUpdated?.();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to delete week entry.');
    } finally {
      setDeleting(false);
    }
  };

  const handleExportPDF = async () => {
    if (!selectedCohort) return;
    const baseLabel = termFilter === 'ALL' ? 'All Scheduled Terms' : termFilter;
    const label = activeClass ? `${baseLabel} — ${activeClass.name}` : baseLabel;
    await generateWeeklyTimetablePDF(filteredEntries, selectedCohort, label);
  };

  const handleExportExcel = async () => {
    if (!selectedCohort) return;
    const baseLabel = termFilter === 'ALL' ? 'All Scheduled Terms' : termFilter;
    const label = activeClass ? `${baseLabel} — ${activeClass.name}` : baseLabel;
    await exportWeeklyTimetableToExcel(filteredEntries, selectedCohort, label);
  };

  return (
    <div className="space-y-6">
      {/* Page Title & Primary Actions */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h2 className={`${embedded ? 'text-base' : 'text-xl'} font-extrabold text-slate-900 tracking-tight flex items-center space-x-2`}>
            <CalendarDays className={`${embedded ? 'w-5 h-5' : 'w-6 h-6'} text-emerald-700`} />
            <span>
              {activeClass
                ? `Class Timetable & What Is Taught — ${activeClass.name}`
                : embedded && selectedCohort
                ? `Weekly Timetable & What Is Taught — ${selectedCohort.name}`
                : 'Weekly Programme Timetable'}
            </span>
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            {activeClass
              ? `Level: ${activeLevel?.name || activeClass.levelName} • Scheduled lessons and logged teaching topics specifically for ${activeClass.name}.`
              : 'Organize weekly schedules per cohort, level, and class with distinct topics every week and view what has been taught.'}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:flex xl:flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleLoadNovDecTemplate(false)}
            disabled={seeding || !selectedCohort}
            className="w-full xl:w-auto min-h-[44px] py-2 px-3.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition disabled:opacity-50 cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-blue-600 shrink-0" />
            <span>{seeding ? 'Syncing...' : 'Load Nov/Dec Holiday Template'}</span>
          </button>

          {entries.length > 0 && isUpperJuniorSeniorTrack(activeClass, selectedCohort) && (
            <button
              type="button"
              onClick={() => handleLoadNovDecTemplate(true)}
              disabled={seeding || !selectedCohort}
              title="Replace existing Nov/Dec Holiday 2026 weeks with the 6-week Office/Azure, AI/C, C++/Arduino, DBMS, Python/Java/JS, and Libraries/Projects schedule"
              className="w-full xl:w-auto min-h-[44px] py-2 px-3.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 text-amber-700 shrink-0 ${seeding ? 'animate-spin' : ''}`} />
              <span>{seeding ? 'Updating...' : 'Apply Official 6-Week Schedule'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportPDF}
            disabled={filteredEntries.length === 0 || !selectedCohort}
            className="w-full xl:w-auto min-h-[44px] py-2 px-3.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition disabled:opacity-50 cursor-pointer"
          >
            <FileDown className="w-4 h-4 text-rose-600 shrink-0" />
            <span>Export PDF</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredEntries.length === 0 || !selectedCohort}
            className="w-full xl:w-auto min-h-[44px] py-2 px-3.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition disabled:opacity-50 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>Export Excel</span>
          </button>

          <button
            type="button"
            onClick={openAddWeekModal}
            disabled={!selectedCohort}
            className="w-full sm:col-span-2 xl:col-span-1 xl:w-auto min-h-[44px] py-2 px-4 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 shadow-xs transition disabled:opacity-50 cursor-pointer"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Add Week</span>
          </button>
        </div>
      </div>

      {/* Filters Bar */}
      <div
        className={`bg-white rounded-2xl border border-slate-200 p-4 shadow-xs grid grid-cols-1 ${
          embedded
            ? fixedClass || classesForCohort.length === 0
              ? 'md:grid-cols-2'
              : 'md:grid-cols-3'
            : classesForCohort.length > 0
            ? 'md:grid-cols-4'
            : 'md:grid-cols-3'
        } gap-4 items-end`}
      >
        {!embedded && (
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
              Select Cohort
            </label>
            <select
              value={selectedCohort?.id || ''}
              onChange={(e) => {
                setSelectedCohortId(e.target.value);
                setSelectedClassId('AUTO');
              }}
              className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold bg-white outline-none focus:ring-2 focus:ring-emerald-600"
            >
              {cohorts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>
        )}

        {!fixedClass && classesForCohort.length > 0 && (
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
              Level & Class
            </label>
            <select
              value={activeClass?.id || 'COHORT_WIDE'}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold bg-white outline-none focus:ring-2 focus:ring-emerald-600"
            >
              {levelsForCohort.map((lvl) => {
                const lvlClasses = classesForCohort.filter((c) => c.levelId === lvl.id);
                if (lvlClasses.length === 0) return null;
                return (
                  <optgroup key={lvl.id} label={lvl.name}>
                    {lvlClasses.map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {cls.name} ({cls.code})
                      </option>
                    ))}
                  </optgroup>
                );
              })}
              {classesForCohort
                .filter((c) => !levelsForCohort.some((l) => l.id === c.levelId))
                .map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.levelName ? `${cls.levelName} — ` : ''}
                    {cls.name} ({cls.code})
                  </option>
                ))}
              <option value="COHORT_WIDE">Cohort-Wide / General Schedule</option>
            </select>
          </div>
        )}

        <div>
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
            Programme / Term Filter
          </label>
          <select
            value={termFilter}
            onChange={(e) => setTermFilter(e.target.value)}
            className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold bg-white outline-none focus:ring-2 focus:ring-emerald-600"
          >
            <option value="ALL">All Programmes & Terms ({entries.length} Weeks)</option>
            {availableTerms.map((term) => (
              <option key={term} value={term}>
                {term}
              </option>
            ))}
          </select>
        </div>

        <div className="min-h-[44px] flex items-center justify-between md:justify-end gap-3 text-sm bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2 tabular-nums-sdlr">
          <div>
            <span className="text-slate-500 block text-xs font-bold uppercase">Cohort Window</span>
            <span className="font-extrabold text-slate-900">
              {selectedCohort?.startDate && selectedCohort?.endDate
                ? `${selectedCohort.startDate} to ${selectedCohort.endDate}`
                : selectedCohort?.programme || 'Bootcamp'}
            </span>
          </div>
          <div className="h-7 w-px bg-slate-200" />
          <div>
            <span className="text-slate-500 block text-xs font-bold uppercase">Weeks Planned</span>
            <span className="font-extrabold text-emerald-700">
              {activeWeekEntry ? `Week ${activeWeekEntry.weekNumber}` : `${entries.length} Weeks`}
            </span>
          </div>
        </div>
      </div>

      {/* Active Class Courses Offered Strip */}
      {activeClass && (
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="flex items-center space-x-2">
            <GraduationCap className="w-4 h-4 text-emerald-700 shrink-0" />
            <div>
              <span className="font-extrabold text-emerald-950">
                {activeLevel?.name || activeClass.levelName} → {activeClass.name} ({activeClass.code})
              </span>
              {activeClass.gradeBand && (
                <span className="ml-2 text-emerald-800 font-semibold">• {activeClass.gradeBand}</span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-bold text-emerald-900 mr-1">Courses Offered:</span>
            {(activeClass.coursesOffered || []).length === 0 ? (
              <span className="text-xs text-slate-500 italic">No courses listed yet</span>
            ) : (
              activeClass.coursesOffered.map((course) => (
                <span
                  key={course.id}
                  className="px-2 py-0.5 rounded-md bg-white border border-emerald-200 text-emerald-900 font-bold text-xs"
                >
                  {course.title}
                </span>
              ))
            )}
          </div>
        </div>
      )}

      {/* Banners */}
      {statusBanner && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 text-sm text-emerald-900 flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="font-semibold">{statusBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-emerald-700 hover:text-emerald-950"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 text-sm text-rose-900 flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="font-semibold">{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-rose-700">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Active Current Week Highlight */}
      {activeWeekEntry && (
        <div className="bg-gradient-to-r from-emerald-800 via-teal-700 to-blue-800 rounded-2xl p-5 text-white shadow-sm space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <span className="inline-flex items-center space-x-1.5 px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-xs font-black uppercase tracking-wider">
                <Clock className="w-3.5 h-3.5" />
                <span>ACTIVE THIS WEEK • {activeWeekEntry.programmeTerm}</span>
              </span>
              <h3 className="text-lg font-black mt-1.5">{activeWeekEntry.weekLabel}</h3>
              <p className="text-sm text-emerald-100">
                {activeWeekEntry.startDate} to {activeWeekEntry.endDate} — {activeWeekEntry.weeklyTheme}
              </p>
            </div>
            <div className="text-sm bg-white/10 border border-white/20 rounded-xl px-3.5 py-2 shrink-0">
              <span className="block text-xs text-emerald-200 font-bold uppercase">Topics Scheduled</span>
              <span className="text-base font-black">{activeWeekEntry.topics?.length || 0} Sessions</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2.5 pt-1">
            {(activeWeekEntry.topics || []).map((slot) => (
              <div
                key={slot.id}
                className="bg-white/10 backdrop-blur-xs border border-white/20 rounded-xl p-3 text-sm space-y-1"
              >
                <div className="flex items-center justify-between text-xs font-bold text-amber-300 uppercase">
                  <span>{slot.dayOfWeek}</span>
                  <span>{slot.timeSlot}</span>
                </div>
                <p className="font-bold text-white leading-snug">{slot.topicTitle}</p>
                <p className="text-xs text-emerald-100">{slot.learningArea}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Weekly Breakdown Cards */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center text-slate-500 space-y-2">
          <Loader2 className="w-7 h-7 animate-spin text-emerald-700" />
          <span className="text-sm font-semibold">Loading weekly timetable schedules...</span>
        </div>
      ) : filteredEntries.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
          <Calendar className="w-10 h-10 text-slate-300 mx-auto" />
          <h3 className="text-base font-extrabold text-slate-800">No Weekly Timetable Entries Found</h3>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Load the 6-week Nov/Dec Holiday Bootcamp schedule or click "Add Week" to organize different topics week by week.
          </p>
          <div className="flex flex-col sm:flex-row justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => handleLoadNovDecTemplate(false)}
              className="w-full sm:w-auto min-h-[44px] py-2 px-4 bg-blue-700 hover:bg-blue-800 text-white font-bold rounded-xl text-sm cursor-pointer"
            >
              Load Nov/Dec Holiday Template
            </button>
            <button
              type="button"
              onClick={openAddWeekModal}
              className="w-full sm:w-auto min-h-[44px] py-2 px-4 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-sm cursor-pointer"
            >
              Create Custom Week
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {filteredEntries.map((entry) => {
            const isCurrentWeek = entry.startDate <= nairobiToday && nairobiToday <= entry.endDate;
            return (
              <div
                key={entry.id}
                className={`bg-white rounded-2xl border shadow-xs overflow-hidden transition ${
                  isCurrentWeek ? 'border-emerald-500 ring-2 ring-emerald-500/20' : 'border-slate-200'
                }`}
              >
                {/* Week Header */}
                <div className="p-4 sm:p-5 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-xs font-black uppercase">
                        Week {entry.weekNumber}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 text-xs font-bold">
                        {entry.programmeTerm}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-700 text-xs font-semibold tabular-nums-sdlr">
                        {entry.startDate} to {entry.endDate}
                      </span>
                      {isCurrentWeek && (
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-xs font-black uppercase tracking-wider">
                          Current Active Week
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-extrabold text-slate-900 break-words">{entry.weekLabel}</h3>
                    {entry.weeklyTheme && (
                      <p className="text-sm text-slate-600">{entry.weeklyTheme}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => openEditWeekModal(entry)}
                      className="flex-1 sm:flex-initial min-h-[44px] py-2 px-3 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl text-sm font-bold text-slate-700 flex items-center justify-center space-x-1 transition cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-blue-600" />
                      <span>Edit Week</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEntryToDelete(entry)}
                      className="flex-1 sm:flex-initial min-h-[44px] py-2 px-3 bg-white hover:bg-rose-50 border border-rose-200 rounded-xl text-sm font-bold text-rose-700 flex items-center justify-center space-x-1 transition cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>

                {/* Mobile Day-Slot Cards */}
                <div className="md:hidden divide-y divide-slate-100">
                  {(entry.topics || []).map((slot) => (
                    <div key={slot.id} className="p-4 space-y-2 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="px-2.5 py-0.5 rounded-md bg-slate-900 text-white text-xs font-extrabold uppercase">
                          {slot.dayOfWeek}
                        </span>
                        <span className="text-slate-600 font-mono text-xs tabular-nums-sdlr">
                          {slot.timeSlot}
                        </span>
                      </div>
                      <p className="font-extrabold text-emerald-900 text-sm break-words">
                        {slot.topicTitle}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">
                          {slot.learningArea || 'Computing'}
                        </span>
                        <span className="inline-flex items-center space-x-1 text-slate-600 font-medium">
                          <User className="w-3.5 h-3.5 text-slate-400" />
                          <span>{slot.facilitator || currentTeacherName}</span>
                        </span>
                      </div>
                      {slot.practicalActivity && (
                        <p className="text-xs text-slate-600 bg-slate-50 p-2 rounded-lg border border-slate-200/80">
                          <strong className="text-slate-700">Practical: </strong>
                          {slot.practicalActivity}
                        </p>
                      )}
                    </div>
                  ))}
                </div>

                {/* Desktop Week Topics Table */}
                <div className="hidden md:block sdlr-scroll-x">
                  <table className="w-full min-w-[760px] text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-white text-slate-500 font-bold border-b border-slate-200 uppercase text-xs tracking-wider">
                        <th className="py-2.5 px-4 w-28">Day</th>
                        <th className="py-2.5 px-4 w-32">Time Slot</th>
                        <th className="py-2.5 px-4">Scheduled Topic</th>
                        <th className="py-2.5 px-4 w-44">Learning Area</th>
                        <th className="py-2.5 px-4">Practical Activity</th>
                        <th className="py-2.5 px-4 w-40">Facilitator</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(entry.topics || []).map((slot) => (
                        <tr key={slot.id} className="hover:bg-slate-50/70 transition">
                          <td className="py-3 px-4 font-extrabold text-slate-900 whitespace-nowrap">
                            {slot.dayOfWeek}
                          </td>
                          <td className="py-3 px-4 text-slate-600 font-mono text-xs whitespace-nowrap tabular-nums-sdlr">
                            {slot.timeSlot}
                          </td>
                          <td className="py-3 px-4 font-bold text-emerald-900">
                            {slot.topicTitle}
                          </td>
                          <td className="py-3 px-4">
                            <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold text-xs">
                              {slot.learningArea || 'Computing'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-slate-600">
                            {slot.practicalActivity || '—'}
                          </td>
                          <td className="py-3 px-4 text-slate-700 font-medium whitespace-nowrap">
                            <span className="inline-flex items-center space-x-1">
                              <User className="w-3.5 h-3.5 text-slate-400" />
                              <span>{slot.facilitator || currentTeacherName}</span>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* What Is Taught During This Week (Daily Register Summary) */}
                <div className="px-4 py-3 bg-emerald-50/50 border-t border-slate-200 flex flex-col gap-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-900 flex items-center space-x-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                      <span>
                        What Was Taught During Week {entry.weekNumber} ({entry.startDate} to {entry.endDate})
                      </span>
                    </span>
                    <span className="text-xs font-bold text-slate-500 tabular-nums-sdlr">
                      {entry.topics?.length || 0} Planned • {(taughtByWeekMap[entry.id] || []).length} Logged in Registers
                    </span>
                  </div>
                  {(taughtByWeekMap[entry.id] || []).length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No learner daily register topic logs recorded for this week's date window yet — the {(entry.topics || []).length} scheduled topic(s) above define this week's teaching plan.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {(taughtByWeekMap[entry.id] || []).map((t, tIdx) => (
                        <span
                          key={`${entry.id}_taught_${tIdx}`}
                          className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-emerald-200 text-xs text-slate-800 shadow-2xs"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <strong className="text-emerald-900">{t.topicTitle}</strong>
                          <span className="text-slate-400">({t.learningArea})</span>
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-xs tabular-nums-sdlr">
                            {t.learnersCount} learner{t.learnersCount === 1 ? '' : 's'}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Week Modal */}
      <ResponsiveModal
        open={showWeekModal}
        onClose={() => setShowWeekModal(false)}
        maxWidthClass="max-w-4xl"
        headerVariant="emerald"
        icon={<CalendarDays className="w-5 h-5 text-amber-300" />}
        title={editingEntry ? `Edit ${editingEntry.weekLabel}` : 'Add Weekly Timetable Schedule'}
        subtitle={
          selectedCohort
            ? `Cohort: ${selectedCohort.name} (${selectedCohort.code})${
                activeClass ? ` • Class: ${activeClass.name} (${activeLevel?.name || activeClass.levelName})` : ''
              }`
            : undefined
        }
      >
        <form onSubmit={handleSaveWeek} className="p-4 sm:p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                Programme / Holiday Term *
              </label>
              <select
                value={formTerm}
                onChange={(e) => setFormTerm(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {PROGRAMME_TERMS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
                <option value="CUSTOM">Custom Term Name...</option>
              </select>
              {formTerm === 'CUSTOM' && (
                <input
                  type="text"
                  required
                  placeholder="e.g., Dec Coding Bootcamp"
                  value={formCustomTerm}
                  onChange={(e) => setFormCustomTerm(e.target.value)}
                  className="mt-2 w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-600"
                />
              )}
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                Week Number *
              </label>
              <input
                type="number"
                min={1}
                max={52}
                required
                value={formWeekNumber}
                onChange={(e) => setFormWeekNumber(Number(e.target.value))}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                Week Start Date *
              </label>
              <input
                type="date"
                required
                value={formStartDate}
                onChange={(e) => setFormStartDate(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                Week End Date *
              </label>
              <input
                type="date"
                required
                value={formEndDate}
                onChange={(e) => setFormEndDate(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                Week Title / Label *
              </label>
              <input
                type="text"
                required
                placeholder="e.g., Week 3: Web Design Mastery — HTML5 & CSS"
                value={formWeekLabel}
                onChange={(e) => setFormWeekLabel(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                Weekly Focus / Learning Theme
              </label>
              <input
                type="text"
                placeholder="e.g., Building responsive multi-page school club sites"
                value={formTheme}
                onChange={(e) => setFormTheme(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          {/* Curriculum Topic Quick-Insert */}
          {cohortCurriculumTopics.length > 0 && (
            <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-sm font-bold text-blue-950 flex items-center space-x-1.5">
                  <BookOpen className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>
                    Quick-Insert from{' '}
                    {activeClass?.curriculumSnapshot?.curriculumTitle ||
                      selectedCohort?.curriculumSnapshot?.curriculumTitle ||
                      (activeClass ? `${activeClass.name} Courses` : 'Curriculum')}
                    :
                  </span>
                </span>
                <div className="flex flex-col xs:flex-row items-stretch xs:items-center gap-2 text-sm">
                  <select
                    value={quickPickDay}
                    onChange={(e) => setQuickPickDay(e.target.value as TimetableDayOfWeek)}
                    className="w-full xs:w-auto min-h-[44px] px-2.5 py-2 border border-blue-200 rounded-lg bg-white text-sm font-semibold"
                  >
                    {DAYS_OF_WEEK.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={quickPickTime}
                    onChange={(e) => setQuickPickTime(e.target.value)}
                    className="w-full xs:w-32 min-h-[44px] px-2.5 py-2 border border-blue-200 rounded-lg bg-white text-sm font-mono"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {cohortCurriculumTopics.map((ct) => (
                  <button
                    key={ct.id}
                    type="button"
                    onClick={() => addCurriculumTopicSlot(ct)}
                    className="min-h-[38px] text-xs bg-white hover:bg-blue-100 text-blue-900 border border-blue-200 px-2.5 py-1.5 rounded-lg font-semibold transition flex items-center space-x-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span>{ct.title}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Topic Slots List */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 flex items-center space-x-1.5">
                <Layers className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Daily Topics for Week {formWeekNumber} ({formTopics.length})</span>
              </h4>
              <button
                type="button"
                onClick={addEmptyTopicSlot}
                className="w-full sm:w-auto min-h-[44px] py-2 px-3.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-sm font-bold flex items-center justify-center space-x-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add Topic Slot</span>
              </button>
            </div>

            <div className="space-y-2.5">
              {formTopics.map((slot, idx) => (
                <div
                  key={slot.id}
                  className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Day</label>
                      <select
                        value={slot.dayOfWeek}
                        onChange={(e) => updateTopicField(idx, 'dayOfWeek', e.target.value)}
                        className="w-full min-h-[44px] px-2.5 py-2 border border-slate-300 rounded-lg bg-white text-sm font-semibold"
                      >
                        {DAYS_OF_WEEK.map((d) => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Time</label>
                      <input
                        type="text"
                        value={slot.timeSlot}
                        onChange={(e) => updateTopicField(idx, 'timeSlot', e.target.value)}
                        placeholder="08:30 - 10:00"
                        className="w-full min-h-[44px] px-2.5 py-2 border border-slate-300 rounded-lg bg-white text-sm font-mono"
                      />
                    </div>

                    <div className="sm:col-span-5">
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Topic Title *</label>
                      <input
                        type="text"
                        required
                        value={slot.topicTitle}
                        onChange={(e) => updateTopicField(idx, 'topicTitle', e.target.value)}
                        placeholder="e.g., Conditional Branching: if, elif, else"
                        className="w-full min-h-[44px] px-2.5 py-2 border border-slate-300 rounded-lg bg-white text-sm font-semibold"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Learning Area</label>
                      <input
                        type="text"
                        value={slot.learningArea}
                        onChange={(e) => updateTopicField(idx, 'learningArea', e.target.value)}
                        placeholder="e.g., Python"
                        className="w-full min-h-[44px] px-2.5 py-2 border border-slate-300 rounded-lg bg-white text-sm"
                      />
                    </div>

                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => removeTopicSlot(idx)}
                        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-rose-600 hover:bg-rose-100 rounded-lg cursor-pointer"
                        title="Remove topic slot"
                        aria-label="Remove topic slot"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                        Practical Activity / Lab Exercise
                      </label>
                      <input
                        type="text"
                        value={slot.practicalActivity || ''}
                        onChange={(e) => updateTopicField(idx, 'practicalActivity', e.target.value)}
                        placeholder="e.g., Build a grade calculator program"
                        className="w-full min-h-[44px] px-2.5 py-2 border border-slate-300 rounded-lg bg-white text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
                        Facilitator
                      </label>
                      <input
                        type="text"
                        value={slot.facilitator || ''}
                        onChange={(e) => updateTopicField(idx, 'facilitator', e.target.value)}
                        placeholder={currentTeacherName}
                        className="w-full min-h-[44px] px-2.5 py-2 border border-slate-300 rounded-lg bg-white text-sm"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setShowWeekModal(false)}
              className="w-full sm:w-auto min-h-[44px] py-2 px-4 text-sm font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingWeek}
              className="w-full sm:w-auto min-h-[44px] py-2.5 px-6 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow-sm cursor-pointer"
            >
              {savingWeek ? 'Saving Week...' : editingEntry ? 'Update Week Schedule' : 'Save Week Schedule'}
            </button>
          </div>
        </form>
      </ResponsiveModal>

      {/* Delete Confirmation Modal */}
      <ResponsiveModal
        open={Boolean(entryToDelete)}
        onClose={() => setEntryToDelete(null)}
        maxWidthClass="max-w-md"
        headerVariant="rose"
        icon={<AlertTriangle className="w-5 h-5 text-white" />}
        title="Delete Week Entry?"
      >
        {entryToDelete && (
          <div className="p-4 sm:p-6 space-y-4">
            <p className="text-sm text-slate-600">
              Remove <strong>{entryToDelete.weekLabel}</strong> ({entryToDelete.programmeTerm}) from the timetable?
            </p>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEntryToDelete(null)}
                className="w-full sm:w-auto min-h-[44px] py-2 px-4 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={confirmDeleteWeek}
                className="w-full sm:w-auto min-h-[44px] py-2 px-4 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-sm cursor-pointer"
              >
                {deleting ? 'Deleting...' : 'Delete Week'}
              </button>
            </div>
          </div>
        )}
      </ResponsiveModal>
    </div>
  );
};
