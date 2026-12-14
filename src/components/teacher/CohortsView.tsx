import React, { useState, useMemo } from 'react';
import {
  Cohort,
  CohortLevel,
  CohortClass,
  CourseOffered,
  Learner,
  Curriculum,
  Teacher,
  DailyRegister,
  AGE_BRACKET_OPTIONS,
  CLASS_LEVEL_PRESETS,
  ClassPresetMeta,
} from '../../types';
import {
  createCohort,
  updateCohort,
  deleteCohort,
  assignLearnersToCohorts,
  removeLearnerFromCohort,
  removeOrDeleteLearnersInCohort,
  seedNovDecHolidayTimetable,
  createCohortLevel,
  updateCohortLevel,
  deleteCohortLevel,
  createCohortClass,
  updateCohortClass,
  deleteCohortClass,
  buildDefaultCoursesFromCurriculum,
  UPPER_JUNIOR_SENIOR_CURRICULUM_ID,
  isUpperJuniorSeniorTrack,
} from '../../services/dataService';
import { useAuth } from '../../context/AuthContext';
import { generateBootcampCertificatePDF } from '../../services/pdfReportGenerator';
import { WeeklyTimetableView } from './WeeklyTimetableView';
import { ResponsiveModal } from '../common/ResponsiveUI';
import {
  HOLIDAY_COHORT_PRESETS,
  HolidayCohortPreset,
  matchesHolidayKeyword,
  inferHolidayTermForCohort,
  sortCohortsChronologically,
  isLearnerInCohort,
  doesRegisterBelongToCohort,
} from '../../utils/cohortUtils';
import {
  Users,
  Plus,
  BookOpen,
  Archive,
  Edit2,
  X,
  Search,
  UserPlus,
  UserMinus,
  Trash2,
  ChevronRight,
  AlertCircle,
  ClipboardCheck,
  Award,
  CalendarDays,
  Layers,
  GraduationCap,
  FolderKanban,
  Clock,
  Sparkles,
  UserCheck,
} from 'lucide-react';

interface CohortsViewProps {
  cohorts: Cohort[];
  cohortLevels?: CohortLevel[];
  cohortClasses?: CohortClass[];
  allLearners: Learner[];
  curricula: Curriculum[];
  teachers?: Teacher[];
  registers?: DailyRegister[];
  currentTeacherId: string;
  currentTeacherName: string;
  isAdmin?: boolean;
  onRefresh: () => Promise<void>;
  onOpenCohortRegistry?: (cohortId: string) => void;
  onOpenCohortRegister?: (cohortId: string) => void;
}

const LEVEL_NAME_SUGGESTIONS = [
  'August Holiday Bootcamp Training',
  'Nov/Dec Holiday Bootcamp Training',
  'April Holiday Bootcamp Training',
  'Term 1 Academic Programme',
  'Term 2 Academic Programme',
  'Term 3 Academic Programme',
];

export const CohortsView: React.FC<CohortsViewProps> = ({
  cohorts,
  cohortLevels = [],
  cohortClasses = [],
  allLearners,
  curricula,
  teachers = [],
  registers = [],
  currentTeacherId,
  currentTeacherName,
  isAdmin = false,
  onRefresh,
  onOpenCohortRegistry,
  onOpenCohortRegister,
}) => {
  const { teacherToken } = useAuth();
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'archived'>('active');
  const [initializingHolidays, setInitializingHolidays] = useState(false);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [editingCohort, setEditingCohort] = useState<Cohort | null>(null);
  const [selectedCohort, setSelectedCohort] = useState<Cohort | null>(null);
  const [drawerTab, setDrawerTab] = useState<
    'structure' | 'learners' | 'timetable' | 'curriculum' | 'analytics'
  >('structure');
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Selected Class inside Cohort Structure Workspace
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [classSubTab, setClassSubTab] = useState<'courses' | 'timetable' | 'students'>('courses');

  // Level Modal State
  const [showLevelModal, setShowLevelModal] = useState(false);
  const [editingLevel, setEditingLevel] = useState<CohortLevel | null>(null);
  const [levelName, setLevelName] = useState('');
  const [levelCode, setLevelCode] = useState('');
  const [levelTerm, setLevelTerm] = useState('August Holiday 2026');
  const [levelStartDate, setLevelStartDate] = useState('2026-08-03');
  const [levelEndDate, setLevelEndDate] = useState('2026-08-28');
  const [levelDescription, setLevelDescription] = useState('');
  const [savingLevel, setSavingLevel] = useState(false);
  const [levelError, setLevelError] = useState<string | null>(null);
  const [confirmDeleteLevel, setConfirmDeleteLevel] = useState<CohortLevel | null>(null);

  // Class Modal State
  const [showClassModal, setShowClassModal] = useState(false);
  const [targetLevelForClass, setTargetLevelForClass] = useState<CohortLevel | null>(null);
  const [editingClass, setEditingClass] = useState<CohortClass | null>(null);
  const [className, setClassName] = useState('');
  const [classCode, setClassCode] = useState('');
  const [classGradeBand, setClassGradeBand] = useState('');
  const [classAgeBracket, setClassAgeBracket] = useState('');
  const [classDescription, setClassDescription] = useState('');
  const [classTeacherId, setClassTeacherId] = useState(currentTeacherId);
  const [classCurriculumId, setClassCurriculumId] = useState('');
  const [classCourses, setClassCourses] = useState<CourseOffered[]>([]);
  const [newCourseTitle, setNewCourseTitle] = useState('');
  const [newCourseCode, setNewCourseCode] = useState('');
  const [newCourseCategory, setNewCourseCategory] = useState('Computing');
  const [newCourseHours, setNewCourseHours] = useState('4 hrs/week');
  const [newCourseDesc, setNewCourseDesc] = useState('');
  const [savingClass, setSavingClass] = useState(false);
  const [applyingOfficialTrack, setApplyingOfficialTrack] = useState(false);
  const [classError, setClassError] = useState<string | null>(null);
  const [confirmDeleteClass, setConfirmDeleteClass] = useState<CohortClass | null>(null);

  // Confirm delete cohort modal
  const [confirmDeleteCohort, setConfirmDeleteCohort] = useState<Cohort | null>(null);
  const [deleteCohortRegisters, setDeleteCohortRegisters] = useState(false);
  const [deletingCohort, setDeletingCohort] = useState(false);

  // Confirm remove learner modal
  const [confirmRemoveLearner, setConfirmRemoveLearner] = useState<Learner | null>(null);
  const [removingLearner, setRemovingLearner] = useState(false);

  // Clear / remove all learners inside a cohort modal
  const [showClearCohortLearnersModal, setShowClearCohortLearnersModal] = useState(false);
  const [clearCohortLearnersMode, setClearCohortLearnersMode] = useState<'remove' | 'delete'>('remove');
  const [clearingCohortLearners, setClearingCohortLearners] = useState(false);

  // Form State (Cohort)
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [programme, setProgramme] = useState('Junior School CBC Computing');
  const [description, setDescription] = useState('');
  const [learningLevel, setLearningLevel] = useState('Grade 7');
  const [ageBracket, setAgeBracket] = useState(AGE_BRACKET_OPTIONS[3]);
  const [startDate, setStartDate] = useState('2026-01-12');
  const [endDate, setEndDate] = useState('2026-11-20');
  const [assignedTeacherId, setAssignedTeacherId] = useState(currentTeacherId);
  const [selectedCurriculumId, setSelectedCurriculumId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Add Learner(s) to selected cohort/class modal
  const [showAddLearnerModal, setShowAddLearnerModal] = useState(false);
  const [selectedLearnersToAdd, setSelectedLearnersToAdd] = useState<string[]>([]);
  const [enrollLearnerSearch, setEnrollLearnerSearch] = useState('');
  const [enrollTargetClassId, setEnrollTargetClassId] = useState('');
  const [enrollingLearners, setEnrollingLearners] = useState(false);
  const [enrollError, setEnrollError] = useState<string | null>(null);

  const filteredCohorts = useMemo(
    () =>
      sortCohortsChronologically(
        cohorts.filter((c) => {
          const matchesSearch =
            c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
            c.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
            c.programme.toLowerCase().includes(searchTerm.toLowerCase());
          const matchesStatus = statusFilter === 'all' || c.status === statusFilter;
          return matchesSearch && matchesStatus;
        })
      ),
    [cohorts, searchTerm, statusFilter]
  );

  const missingHolidayPresets = useMemo(
    () =>
      HOLIDAY_COHORT_PRESETS.filter(
        (preset) => !cohorts.some((c) => matchesHolidayKeyword(c, preset.key))
      ),
    [cohorts]
  );

  const applyHolidayPresetToCreateForm = (preset: HolidayCohortPreset) => {
    const existingCodes = new Set(cohorts.map((c) => c.code.toUpperCase()));
    let nextCode = preset.code;
    if (existingCodes.has(nextCode)) {
      nextCode = `${preset.code}-${Math.random().toString(36).substring(2, 4).toUpperCase()}`;
    }
    setName(preset.name);
    setCode(nextCode);
    setProgramme(preset.programme);
    setDescription(preset.description);
    setLearningLevel(preset.learningLevel);
    setAgeBracket(AGE_BRACKET_OPTIONS[5] || AGE_BRACKET_OPTIONS[3]);
    setStartDate(preset.startDate);
    setEndDate(preset.endDate);
  };

  const handleInitializeHolidayCohorts = async (presetsToCreate: HolidayCohortPreset[]) => {
    if (presetsToCreate.length === 0) return;
    setInitializingHolidays(true);
    setBannerError(null);
    setBannerSuccess(null);

    try {
      const defaultCurr = curricula[0];
      const curriculumSnapshot = defaultCurr
        ? {
            curriculumId: defaultCurr.id,
            curriculumTitle: defaultCurr.title,
            version: defaultCurr.version || 1,
            snapshotDate: new Date().toISOString(),
            learningAreas: defaultCurr.learningAreas,
          }
        : undefined;

      const existingCodes = new Set(cohorts.map((c) => c.code.toUpperCase()));
      const createdNames: string[] = [];

      for (const preset of presetsToCreate) {
        let codeToUse = preset.code;
        if (existingCodes.has(codeToUse)) {
          codeToUse = `${preset.code}-${Math.random().toString(36).substring(2, 4).toUpperCase()}`;
        }
        existingCodes.add(codeToUse);

        const createdCohort = await createCohort({
          name: preset.name,
          code: codeToUse,
          programme: preset.programme,
          description: preset.description,
          learningLevel: preset.learningLevel,
          ageBracket: AGE_BRACKET_OPTIONS[5] || AGE_BRACKET_OPTIONS[3],
          startDate: preset.startDate,
          endDate: preset.endDate,
          teacherId: currentTeacherId,
          teacherName: currentTeacherName,
          curriculumId: defaultCurr?.id || '',
          ...(curriculumSnapshot ? { curriculumSnapshot } : {}),
          status: 'active',
        });

        try {
          await seedNovDecHolidayTimetable(createdCohort, currentTeacherName, preset.programmeTerm);
        } catch (ttErr) {
          console.warn('Could not auto-seed holiday timetable:', ttErr);
        }
        createdNames.push(createdCohort.name);
      }

      await onRefresh();
      setBannerSuccess(
        `Created ${createdNames.join(' and ')} with independent student registries and attendance registers.`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Could not initialize holiday cohorts.');
    } finally {
      setInitializingHolidays(false);
    }
  };

  const handleOpenCreate = () => {
    setName('');
    setCode(`GR7-${Math.random().toString(36).substring(2, 5).toUpperCase()}-2026`);
    setProgramme('Junior Secondary CBC Computing');
    setDescription('Standard digital skills and learner register cohort.');
    setLearningLevel('Grade 7');
    setAgeBracket(AGE_BRACKET_OPTIONS[3]);
    setStartDate('2026-01-12');
    setEndDate('2026-11-20');
    setAssignedTeacherId(currentTeacherId);
    setSelectedCurriculumId(curricula[0]?.id || '');
    setEditingCohort(null);
    setModalError(null);
    setShowCreateModal(true);
  };

  const handleOpenEdit = (c: Cohort) => {
    setEditingCohort(c);
    setName(c.name);
    setCode(c.code);
    setProgramme(c.programme);
    setDescription(c.description);
    setLearningLevel(c.learningLevel);
    setAgeBracket(c.ageBracket || AGE_BRACKET_OPTIONS[3]);
    setStartDate(c.startDate);
    setEndDate(c.endDate);
    setAssignedTeacherId(c.teacherId || currentTeacherId);
    setSelectedCurriculumId(c.curriculumId || '');
    setModalError(null);
    setShowCreateModal(true);
  };

  const handleSaveCohort = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setModalError(null);

    try {
      const normalizedCode = code.trim().toUpperCase();
      const duplicateCode = cohorts.find(
        (c) => c.code.toUpperCase() === normalizedCode && c.id !== editingCohort?.id
      );
      if (duplicateCode) {
        throw new Error(`Cohort code "${normalizedCode}" already exists. Please use a unique cohort code.`);
      }

      const chosenCurr = curricula.find((c) => c.id === selectedCurriculumId);
      const curriculumChanged = !editingCohort || editingCohort.curriculumId !== selectedCurriculumId;

      const curriculumSnapshot =
        chosenCurr && curriculumChanged
          ? {
              curriculumId: chosenCurr.id,
              curriculumTitle: chosenCurr.title,
              version: chosenCurr.version || 1,
              snapshotDate: new Date().toISOString(),
              learningAreas: chosenCurr.learningAreas,
            }
          : editingCohort?.curriculumSnapshot;

      const selectedTeacher = teachers.find((t) => t.uid === assignedTeacherId);
      const teacherIdToSave = selectedTeacher?.uid || assignedTeacherId || currentTeacherId;
      const teacherNameToSave =
        selectedTeacher?.fullName ||
        (teacherIdToSave === currentTeacherId ? currentTeacherName : editingCohort?.teacherName || currentTeacherName);

      if (editingCohort) {
        await updateCohort(editingCohort.id, {
          name,
          code: normalizedCode,
          programme,
          description,
          learningLevel,
          ageBracket: ageBracket.trim() || undefined,
          startDate,
          endDate,
          teacherId: teacherIdToSave,
          teacherName: teacherNameToSave,
          curriculumId: selectedCurriculumId,
          ...(curriculumSnapshot && { curriculumSnapshot }),
        });
        await onRefresh();
        setShowCreateModal(false);
      } else {
        const createdCohort = await createCohort({
          name,
          code: normalizedCode,
          programme,
          description,
          learningLevel,
          ageBracket: ageBracket.trim() || undefined,
          startDate,
          endDate,
          teacherId: teacherIdToSave,
          teacherName: teacherNameToSave,
          curriculumId: selectedCurriculumId,
          curriculumSnapshot,
          status: 'active',
        });

        // Automatically initialize weekly timetable inside the newly created cohort
        try {
          await seedNovDecHolidayTimetable(
            createdCohort,
            teacherNameToSave,
            inferHolidayTermForCohort(createdCohort)
          );
        } catch (ttErr) {
          console.warn('Auto-seeding cohort weekly timetable warning:', ttErr);
        }

        await onRefresh();
        setShowCreateModal(false);
        setSelectedCohort(createdCohort);
        setSelectedClassId(null);
        setDrawerTab('structure');
      }
    } catch (err: any) {
      setModalError(err.message || 'Error saving cohort');
    } finally {
      setSubmitting(false);
    }
  };

  const handleArchiveToggle = async (c: Cohort) => {
    setBannerError(null);
    try {
      const nextStatus = c.status === 'archived' ? 'active' : 'archived';
      await updateCohort(c.id, { status: nextStatus });
      await onRefresh();
      if (selectedCohort?.id === c.id) {
        setSelectedCohort({ ...selectedCohort, status: nextStatus });
      }
    } catch (err: any) {
      setBannerError(err.message || 'Error updating cohort status');
    }
  };

  const handleConfirmDeleteCohort = async () => {
    if (!confirmDeleteCohort) return;
    setDeletingCohort(true);
    setBannerError(null);
    try {
      const deletedName = confirmDeleteCohort.name;
      const deletedCode = confirmDeleteCohort.code;
      const alsoDeletedRegisters = deleteCohortRegisters;
      await deleteCohort(
        confirmDeleteCohort.id,
        {
          uid: currentTeacherId,
          fullName: currentTeacherName,
          role: isAdmin ? 'admin' : 'teacher',
        },
        { deleteRegisters: alsoDeletedRegisters }
      );
      if (selectedCohort?.id === confirmDeleteCohort.id) {
        setSelectedCohort(null);
        setSelectedClassId(null);
      }
      setConfirmDeleteCohort(null);
      setDeleteCohortRegisters(false);
      await onRefresh();
      setBannerSuccess(
        alsoDeletedRegisters
          ? `Deleted cohort "${deletedName}" (${deletedCode}) and all of its attendance register records.`
          : `Deleted cohort "${deletedName}" (${deletedCode}).`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to delete cohort.');
      setConfirmDeleteCohort(null);
      setDeleteCohortRegisters(false);
    } finally {
      setDeletingCohort(false);
    }
  };

  // ---------- LEVEL HANDLERS ----------
  const handleOpenCreateLevel = () => {
    if (!selectedCohort) return;
    setEditingLevel(null);
    setLevelName('August Holiday Bootcamp Training');
    setLevelCode(`LVL-${Math.random().toString(36).substring(2, 5).toUpperCase()}`);
    setLevelTerm('August Holiday 2026');
    setLevelStartDate('2026-08-03');
    setLevelEndDate('2026-08-28');
    setLevelDescription('Cohort training level organizing classes, courses offered, and weekly schedules.');
    setLevelError(null);
    setShowLevelModal(true);
  };

  const handleOpenEditLevel = (lvl: CohortLevel) => {
    setEditingLevel(lvl);
    setLevelName(lvl.name);
    setLevelCode(lvl.code || '');
    setLevelTerm(lvl.termOrSeason || '');
    setLevelStartDate(lvl.startDate || '');
    setLevelEndDate(lvl.endDate || '');
    setLevelDescription(lvl.description || '');
    setLevelError(null);
    setShowLevelModal(true);
  };

  const handleSaveLevel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCohort) return;
    if (!levelName.trim()) {
      setLevelError('Level name is required.');
      return;
    }
    setSavingLevel(true);
    setLevelError(null);
    try {
      if (editingLevel) {
        await updateCohortLevel(editingLevel.id, {
          name: levelName.trim(),
          code: levelCode.trim().toUpperCase() || undefined,
          termOrSeason: levelTerm.trim() || undefined,
          startDate: levelStartDate || undefined,
          endDate: levelEndDate || undefined,
          description: levelDescription.trim() || undefined,
        });
        setBannerSuccess(`Updated level "${levelName.trim()}".`);
      } else {
        await createCohortLevel({
          cohortId: selectedCohort.id,
          name: levelName.trim(),
          code: levelCode.trim().toUpperCase() || undefined,
          termOrSeason: levelTerm.trim() || undefined,
          startDate: levelStartDate || undefined,
          endDate: levelEndDate || undefined,
          description: levelDescription.trim() || undefined,
          status: 'active',
          createdBy: currentTeacherName,
        });
        setBannerSuccess(`Created level "${levelName.trim()}". Now add classes inside it!`);
      }
      await onRefresh();
      setShowLevelModal(false);
    } catch (err: any) {
      setLevelError(err?.message || 'Could not save level');
    } finally {
      setSavingLevel(false);
    }
  };

  const handleConfirmDeleteLevel = async () => {
    if (!confirmDeleteLevel) return;
    setBannerError(null);
    try {
      const childClasses = cohortClasses.filter((c) => c.levelId === confirmDeleteLevel.id);
      for (const cls of childClasses) {
        await deleteCohortClass(cls.id);
      }
      await deleteCohortLevel(confirmDeleteLevel.id);
      if (childClasses.some((c) => c.id === selectedClassId)) {
        setSelectedClassId(null);
      }
      setBannerSuccess(`Deleted level "${confirmDeleteLevel.name}".`);
      setConfirmDeleteLevel(null);
      await onRefresh();
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to delete level');
      setConfirmDeleteLevel(null);
    }
  };

  // ---------- CLASS HANDLERS ----------
  const findMatchingCurriculumForPreset = (preset?: ClassPresetMeta): Curriculum | undefined => {
    if (
      preset &&
      (preset.key === 'upper_primary' ||
        preset.key === 'junior_school' ||
        preset.key === 'senior_school')
    ) {
      const ujsCurr = curricula.find((c) => c.id === UPPER_JUNIOR_SENIOR_CURRICULUM_ID);
      if (ujsCurr) return ujsCurr;
    }
    if (!selectedCohort) return curricula[0];
    if (preset) {
      const kw = preset.name.toLowerCase();
      const matched = curricula.find(
        (c) =>
          c.level.toLowerCase().includes(kw) ||
          c.title.toLowerCase().includes(kw) ||
          (preset.key === 'junior_school' && c.level.toLowerCase().includes('grade 7')) ||
          (preset.key === 'senior_school' && c.level.toLowerCase().includes('form'))
      );
      if (matched) return matched;
    }
    return curricula.find((c) => c.id === selectedCohort.curriculumId) || curricula[0];
  };

  const handleOpenCreateClass = (lvl: CohortLevel, preset?: ClassPresetMeta) => {
    if (!selectedCohort) return;
    setTargetLevelForClass(lvl);
    setEditingClass(null);
    const matchedCurr = findMatchingCurriculumForPreset(preset);
    const shortSuffix = Math.random().toString(36).substring(2, 4).toUpperCase();
    setClassName(preset ? preset.name : '');
    setClassCode(
      preset
        ? `${preset.shortCode}-${(lvl.code || selectedCohort.code).slice(0, 6).toUpperCase()}-${shortSuffix}`
        : `CLS-${shortSuffix}`
    );
    setClassGradeBand(preset?.gradeBand || '');
    setClassAgeBracket(preset?.ageBracket || selectedCohort.ageBracket || AGE_BRACKET_OPTIONS[2]);
    setClassDescription(
      preset
        ? `${preset.name} (${preset.gradeBand}) track inside ${lvl.name}.`
        : ''
    );
    setClassTeacherId(selectedCohort.teacherId || currentTeacherId);
    setClassCurriculumId(matchedCurr?.id || '');
    setClassCourses(buildDefaultCoursesFromCurriculum(matchedCurr));
    setNewCourseTitle('');
    setNewCourseCode('');
    setNewCourseCategory(matchedCurr?.category || 'Computing');
    setNewCourseHours('4 hrs/week');
    setNewCourseDesc('');
    setClassError(null);
    setShowClassModal(true);
  };

  const handleOpenEditClass = (cls: CohortClass, lvl: CohortLevel) => {
    setTargetLevelForClass(lvl);
    setEditingClass(cls);
    setClassName(cls.name);
    setClassCode(cls.code);
    setClassGradeBand(cls.gradeBand || '');
    setClassAgeBracket(cls.ageBracket || '');
    setClassDescription(cls.description || '');
    setClassTeacherId(cls.teacherId || selectedCohort?.teacherId || currentTeacherId);
    setClassCurriculumId(cls.curriculumId || '');
    setClassCourses((cls.coursesOffered || []).map((c) => ({ ...c })));
    setNewCourseTitle('');
    setNewCourseCode('');
    setNewCourseCategory('Computing');
    setNewCourseHours('4 hrs/week');
    setNewCourseDesc('');
    setClassError(null);
    setShowClassModal(true);
  };

  const handleQuickCreatePresetClass = async (lvl: CohortLevel, preset: ClassPresetMeta) => {
    if (!selectedCohort) return;
    setBannerError(null);
    try {
      const matchedCurr = findMatchingCurriculumForPreset(preset);
      const courses = buildDefaultCoursesFromCurriculum(matchedCurr);
      const currSnapshot = matchedCurr
        ? {
            curriculumId: matchedCurr.id,
            curriculumTitle: matchedCurr.title,
            version: matchedCurr.version || 1,
            snapshotDate: new Date().toISOString(),
            learningAreas: matchedCurr.learningAreas,
          }
        : selectedCohort.curriculumSnapshot;

      const created = await createCohortClass({
        cohortId: selectedCohort.id,
        levelId: lvl.id,
        levelName: lvl.name,
        name: preset.name,
        code: `${preset.shortCode}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`,
        description: `${preset.name} (${preset.gradeBand}) class in ${lvl.name}.`,
        gradeBand: preset.gradeBand,
        ageBracket: preset.ageBracket,
        teacherId: selectedCohort.teacherId || currentTeacherId,
        teacherName: selectedCohort.teacherName || currentTeacherName,
        curriculumId: matchedCurr?.id,
        curriculumSnapshot: currSnapshot,
        coursesOffered: courses,
        status: 'active',
      });

      try {
        await seedNovDecHolidayTimetable(
          selectedCohort,
          currentTeacherName,
          lvl.termOrSeason || 'Nov/Dec Holiday 2026',
          created
        );
      } catch (ttErr) {
        console.warn('Could not auto-seed class timetable:', ttErr);
      }

      await onRefresh();
      setSelectedClassId(created.id);
      setClassSubTab('courses');
      setBannerSuccess(
        `Added class "${created.name}" under ${lvl.name} with ${courses.length} course(s) and an initialized timetable.`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to add class preset');
    }
  };

  const applyPresetToModal = (preset: ClassPresetMeta) => {
    setClassName(preset.name);
    setClassGradeBand(preset.gradeBand);
    setClassAgeBracket(preset.ageBracket);
    if (!editingClass) {
      const suffix = Math.random().toString(36).substring(2, 4).toUpperCase();
      setClassCode(`${preset.shortCode}-${suffix}`);
      const matchedCurr = findMatchingCurriculumForPreset(preset);
      if (matchedCurr) {
        setClassCurriculumId(matchedCurr.id);
        setClassCourses(buildDefaultCoursesFromCurriculum(matchedCurr));
      }
    }
  };

  const handleAddCourseToClassList = () => {
    if (!newCourseTitle.trim()) return;
    const nextCourse: CourseOffered = {
      id: `crs_${Date.now()}_${Math.random().toString(36).substring(2, 5)}`,
      title: newCourseTitle.trim(),
      code:
        newCourseCode.trim().toUpperCase() ||
        `CRS-${String(classCourses.length + 1).padStart(2, '0')}`,
      category: newCourseCategory.trim() || 'Computing',
      hoursPerWeek: newCourseHours.trim() || '4 hrs/week',
      description: newCourseDesc.trim() || undefined,
      curriculumId: classCurriculumId || undefined,
    };
    setClassCourses((prev) => [...prev, nextCourse]);
    setNewCourseTitle('');
    setNewCourseCode('');
    setNewCourseDesc('');
  };

  const handleSyncCoursesFromCurriculum = (currId: string) => {
    setClassCurriculumId(currId);
    const chosen = curricula.find((c) => c.id === currId);
    if (chosen && classCourses.length === 0) {
      setClassCourses(buildDefaultCoursesFromCurriculum(chosen));
    }
  };

  const handleApplyOfficialTrackToClass = async (cls: CohortClass) => {
    if (!selectedCohort) return;
    const officialCurr = curricula.find((c) => c.id === UPPER_JUNIOR_SENIOR_CURRICULUM_ID);
    if (!officialCurr) {
      setBannerError('Official 6-week Upper/Junior/Senior curriculum template was not found.');
      return;
    }

    setApplyingOfficialTrack(true);
    setBannerError(null);
    try {
      const courses = buildDefaultCoursesFromCurriculum(officialCurr);
      const snapshot = {
        curriculumId: officialCurr.id,
        curriculumTitle: officialCurr.title,
        version: officialCurr.version || 1,
        snapshotDate: new Date().toISOString(),
        learningAreas: officialCurr.learningAreas,
      };

      await updateCohortClass(cls.id, {
        curriculumId: officialCurr.id,
        curriculumSnapshot: snapshot,
        coursesOffered: courses,
      });

      const lvl = selectedCohortLevels.find((l) => l.id === cls.levelId);
      await seedNovDecHolidayTimetable(
        selectedCohort,
        cls.teacherName || selectedCohort.teacherName || currentTeacherName,
        lvl?.termOrSeason || 'Nov/Dec Holiday 2026',
        {
          ...cls,
          curriculumId: officialCurr.id,
          curriculumSnapshot: snapshot,
          coursesOffered: courses,
        },
        { replaceExisting: true }
      );

      await onRefresh();
      setBannerSuccess(
        `Applied the 6-week Coding & Cloud curriculum (${courses.length} courses) and synced Weeks 1–6 timetable for "${cls.name}".`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to apply official 6-week curriculum and timetable.');
    } finally {
      setApplyingOfficialTrack(false);
    }
  };

  const handleSaveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCohort || !targetLevelForClass) return;
    if (!className.trim() || !classCode.trim()) {
      setClassError('Class name and code are required.');
      return;
    }

    setSavingClass(true);
    setClassError(null);
    try {
      const chosenCurr = curricula.find((c) => c.id === classCurriculumId);
      const currChanged = !editingClass || editingClass.curriculumId !== classCurriculumId;
      const curriculumSnapshot =
        chosenCurr && currChanged
          ? {
              curriculumId: chosenCurr.id,
              curriculumTitle: chosenCurr.title,
              version: chosenCurr.version || 1,
              snapshotDate: new Date().toISOString(),
              learningAreas: chosenCurr.learningAreas,
            }
          : editingClass?.curriculumSnapshot || selectedCohort.curriculumSnapshot;

      const selectedTeacher = teachers.find((t) => t.uid === classTeacherId);
      const teacherIdToSave = selectedTeacher?.uid || classTeacherId || currentTeacherId;
      const teacherNameToSave =
        selectedTeacher?.fullName ||
        (teacherIdToSave === currentTeacherId ? currentTeacherName : selectedCohort.teacherName);

      if (editingClass) {
        await updateCohortClass(editingClass.id, {
          name: className.trim(),
          code: classCode.trim().toUpperCase(),
          description: classDescription.trim() || undefined,
          gradeBand: classGradeBand.trim() || undefined,
          ageBracket: classAgeBracket.trim() || undefined,
          teacherId: teacherIdToSave,
          teacherName: teacherNameToSave,
          curriculumId: classCurriculumId || undefined,
          ...(curriculumSnapshot ? { curriculumSnapshot } : {}),
          coursesOffered: classCourses,
        });
        setBannerSuccess(`Updated class "${className.trim()}" and its courses offered.`);
      } else {
        const created = await createCohortClass({
          cohortId: selectedCohort.id,
          levelId: targetLevelForClass.id,
          levelName: targetLevelForClass.name,
          name: className.trim(),
          code: classCode.trim().toUpperCase(),
          description: classDescription.trim() || undefined,
          gradeBand: classGradeBand.trim() || undefined,
          ageBracket: classAgeBracket.trim() || undefined,
          teacherId: teacherIdToSave,
          teacherName: teacherNameToSave,
          curriculumId: classCurriculumId || undefined,
          curriculumSnapshot,
          coursesOffered: classCourses,
          status: 'active',
        });

        try {
          await seedNovDecHolidayTimetable(
            selectedCohort,
            teacherNameToSave,
            targetLevelForClass.termOrSeason || 'Nov/Dec Holiday 2026',
            created
          );
        } catch (ttErr) {
          console.warn('Could not auto-seed class timetable:', ttErr);
        }
        setSelectedClassId(created.id);
        setClassSubTab('courses');
        setBannerSuccess(`Created class "${created.name}" under ${targetLevelForClass.name}.`);
      }

      await onRefresh();
      setShowClassModal(false);
    } catch (err: any) {
      setClassError(err?.message || 'Error saving class');
    } finally {
      setSavingClass(false);
    }
  };

  const handleConfirmDeleteClass = async () => {
    if (!confirmDeleteClass) return;
    setBannerError(null);
    try {
      await deleteCohortClass(confirmDeleteClass.id);
      if (selectedClassId === confirmDeleteClass.id) {
        setSelectedClassId(null);
      }
      setBannerSuccess(`Deleted class "${confirmDeleteClass.name}".`);
      setConfirmDeleteClass(null);
      await onRefresh();
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to delete class');
      setConfirmDeleteClass(null);
    }
  };

  // ---------- LEARNER ENROLLMENT HANDLERS ----------
  const openEnrollLearnerModal = (preselectedClass?: CohortClass) => {
    if (!selectedCohort) return;
    const cohortClassesList = cohortClasses.filter((c) => c.cohortId === selectedCohort.id);
    setEnrollTargetClassId(preselectedClass?.id || selectedClassId || cohortClassesList[0]?.id || '');
    setSelectedLearnersToAdd([]);
    setEnrollLearnerSearch('');
    setEnrollError(null);
    setShowAddLearnerModal(true);
  };

  const handleAddLearner = async () => {
    if (!selectedCohort || selectedLearnersToAdd.length === 0) return;

    const chosenClass = cohortClasses.find((c) => c.id === enrollTargetClassId);

    setEnrollingLearners(true);
    setEnrollError(null);
    setBannerError(null);
    try {
      const result = await assignLearnersToCohorts(
        {
          learnerIds: selectedLearnersToAdd,
          cohortIds: [selectedCohort.id],
          mode: 'add',
          classId: chosenClass?.id || undefined,
          teacherId: currentTeacherId,
          teacherName: currentTeacherName,
          teacherRole: isAdmin ? 'admin' : 'teacher',
        },
        teacherToken
      );
      await onRefresh();
      setShowAddLearnerModal(false);
      setSelectedLearnersToAdd([]);
      setEnrollLearnerSearch('');
      setBannerSuccess(
        `Enrolled ${result.updatedCount} learner${result.updatedCount === 1 ? '' : 's'} into ${selectedCohort.name}${
          chosenClass ? ` → ${chosenClass.name} (with ${chosenClass.coursesOffered?.length || 0} courses & class timetable)` : ''
        }.`
      );
    } catch (err: any) {
      setEnrollError(err.message || 'Error assigning learner(s)');
    } finally {
      setEnrollingLearners(false);
    }
  };

  const handleConfirmRemoveLearner = async () => {
    if (!selectedCohort || !confirmRemoveLearner) return;
    setRemovingLearner(true);
    setBannerError(null);
    try {
      await removeLearnerFromCohort(selectedCohort.id, confirmRemoveLearner.id);
      await onRefresh();
      setConfirmRemoveLearner(null);
    } catch (err: any) {
      setBannerError(err.message || 'Error removing learner from cohort');
    } finally {
      setRemovingLearner(false);
    }
  };

  const handleConfirmClearCohortLearners = async () => {
    if (!selectedCohort || enrolledLearners.length === 0) return;
    setClearingCohortLearners(true);
    setBannerError(null);
    try {
      const result = await removeOrDeleteLearnersInCohort(
        {
          cohortId: selectedCohort.id,
          cohortCode: selectedCohort.code,
          cohortName: selectedCohort.name,
          learnerIds: enrolledLearners.map((l) => l.id),
          deletePermanently: clearCohortLearnersMode === 'delete',
          teacherId: currentTeacherId,
          teacherName: currentTeacherName,
          teacherRole: isAdmin ? 'admin' : 'teacher',
        },
        teacherToken
      );
      await onRefresh();
      setShowClearCohortLearnersModal(false);
      setBannerSuccess(
        result.mode === 'deleted'
          ? `Permanently deleted ${result.processedCount} learner account(s) from ${selectedCohort.name} (${selectedCohort.code}).`
          : `Removed ${result.processedCount} learner(s) from ${selectedCohort.name} (${selectedCohort.code}) while preserving their constant Digital IDs and other cohort records.`
      );
    } catch (err: any) {
      setBannerError(err?.message || 'Failed to remove/clear learners from cohort.');
    } finally {
      setClearingCohortLearners(false);
    }
  };

  const selectedCohortLevels = useMemo(
    () => (selectedCohort ? cohortLevels.filter((l) => l.cohortId === selectedCohort.id) : []),
    [cohortLevels, selectedCohort]
  );

  const selectedCohortClasses = useMemo(
    () => (selectedCohort ? cohortClasses.filter((c) => c.cohortId === selectedCohort.id) : []),
    [cohortClasses, selectedCohort]
  );

  const selectedClass = useMemo(
    () => selectedCohortClasses.find((c) => c.id === selectedClassId) || null,
    [selectedCohortClasses, selectedClassId]
  );

  const selectedClassLevel = useMemo(
    () =>
      selectedClass
        ? selectedCohortLevels.find((l) => l.id === selectedClass.levelId)
        : undefined,
    [selectedClass, selectedCohortLevels]
  );

  // Find enrolled learners in currently selected cohort (matches cohort ID or cohort code)
  const enrolledLearners = selectedCohort
    ? allLearners.filter((l) => isLearnerInCohort(l, selectedCohort))
    : [];

  const learnersEligibleForModal = selectedCohort
    ? allLearners.filter((l) => {
        if (enrollTargetClassId) {
          return (
            l.classId !== enrollTargetClassId &&
            !(l.assignedClassIds || []).includes(enrollTargetClassId)
          );
        }
        return !isLearnerInCohort(l, selectedCohort);
      })
    : [];

  const filteredEligibleLearnersForModal = useMemo(() => {
    const q = enrollLearnerSearch.trim().toLowerCase();
    if (!q) return learnersEligibleForModal;
    return learnersEligibleForModal.filter((lr) => {
      const idText = String(lr.digitalId || lr.learnerId || lr.username || '').toLowerCase();
      return (
        lr.fullName.toLowerCase().includes(q) ||
        idText.includes(q) ||
        String(lr.schoolName || '').toLowerCase().includes(q) ||
        String(lr.grade || '').toLowerCase().includes(q)
      );
    });
  }, [learnersEligibleForModal, enrollLearnerSearch]);

  const cohortRegisters = selectedCohort
    ? registers.filter((r) => doesRegisterBelongToCohort(r, selectedCohort))
    : [];

  return (
    <div className="space-y-6">
      {/* Header and Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs">
        <div className="min-w-0">
          <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
            Cohort Management
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Organise independent learner classes, assign immutable curriculum snapshots, and track progress.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenCreate}
          className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-2 transition shadow-xs shrink-0"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>Create New Cohort</span>
        </button>
      </div>

      {bannerError && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800 flex items-center justify-between gap-3">
          <div className="flex items-center space-x-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="break-words">{bannerError}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerError(null)}
            aria-label="Dismiss error"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-rose-500 hover:text-rose-800 hover:bg-rose-100/70 shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {bannerSuccess && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-900 flex items-center justify-between gap-3">
          <div className="flex items-center space-x-2 min-w-0">
            <Sparkles className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="font-semibold break-words">{bannerSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerSuccess(null)}
            aria-label="Dismiss success message"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-emerald-700 hover:text-emerald-950 hover:bg-emerald-100/70 shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Holiday Cohorts Quick Initialization Banner */}
      {missingHolidayPresets.some((p) => p.key === 'april' || p.key === 'august') && (
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center space-x-2">
              <CalendarDays className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="text-sm font-extrabold text-emerald-950">
                Set Up Separate Holiday Cohorts (April &amp; August Holiday)
              </span>
            </div>
            <p className="text-xs text-emerald-900">
              Create dedicated cohorts for{' '}
              {missingHolidayPresets
                .filter((p) => p.key === 'april' || p.key === 'august')
                .map((p) => p.name)
                .join(' and ')}{' '}
              so each holiday session keeps its own student registry, daily attendance register, and dashboard comparison analytics.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {missingHolidayPresets
              .filter((p) => p.key === 'april' || p.key === 'august')
              .map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  disabled={initializingHolidays}
                  onClick={() => handleInitializeHolidayCohorts([preset])}
                  className="min-h-[40px] px-3 py-1.5 bg-white hover:bg-emerald-100 disabled:opacity-50 border border-emerald-300 text-emerald-900 rounded-xl text-xs font-bold transition cursor-pointer"
                >
                  + {preset.label}
                </button>
              ))}
            {missingHolidayPresets.filter((p) => p.key === 'april' || p.key === 'august').length > 1 && (
              <button
                type="button"
                disabled={initializingHolidays}
                onClick={() =>
                  handleInitializeHolidayCohorts(
                    missingHolidayPresets.filter((p) => p.key === 'april' || p.key === 'august')
                  )
                }
                className="min-h-[40px] px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition cursor-pointer"
              >
                {initializingHolidays ? 'Creating...' : 'Create April & August Cohorts'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Search & Status Filters */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            placeholder="Search cohort by name or code..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full min-h-[44px] pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
          />
        </div>

        <div className="grid grid-cols-3 sm:flex items-center gap-2 w-full sm:w-auto">
          {(['active', 'archived', 'all'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-bold capitalize transition inline-flex items-center justify-center ${
                statusFilter === st
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Cohorts Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5">
        {filteredCohorts.length === 0 ? (
          <div className="col-span-full bg-white p-8 sm:p-10 text-center rounded-2xl border border-slate-200 space-y-3">
            <Users className="w-10 h-10 text-slate-300 mx-auto" />
            <h3 className="font-extrabold text-slate-700 text-base">No cohorts found</h3>
            <p className="text-sm text-slate-500">
              Create your first cohort to begin registering learners and assigning curricula.
            </p>
            <button
              type="button"
              onClick={handleOpenCreate}
              className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-sm font-bold inline-flex items-center justify-center space-x-1.5 transition"
            >
              <Plus className="w-4 h-4" />
              <span>Create Cohort Now</span>
            </button>
          </div>
        ) : (
          filteredCohorts.map((cohort) => {
            const count = allLearners.filter((l) => isLearnerInCohort(l, cohort)).length;
            const cohortRegs = registers.filter((r) => doesRegisterBelongToCohort(r, cohort));
            const attendedCount = new Set(
              cohortRegs
                .filter((r) => r.status === 'present' || r.status === 'late')
                .map((r) => r.learnerDocId || r.learnerId)
            ).size;
            const lvlCount = cohortLevels.filter((l) => l.cohortId === cohort.id).length;
            const clsCount = cohortClasses.filter((c) => c.cohortId === cohort.id).length;

            return (
              <div
                key={cohort.id}
                className="bg-white rounded-2xl border border-slate-200 shadow-xs hover:border-emerald-300 transition-all flex flex-col justify-between p-4 sm:p-5 space-y-4 min-w-0"
              >
                <div className="space-y-2 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="px-2 py-0.5 text-xs font-black uppercase tracking-wider rounded-md bg-emerald-100 text-emerald-800 inline-block">
                        {cohort.code}
                      </span>
                      <h3 className="font-extrabold text-slate-900 text-base mt-1.5 leading-snug break-words">
                        {cohort.name}
                      </h3>
                    </div>

                    <span
                      className={`text-xs font-bold uppercase px-2.5 py-0.5 rounded-full shrink-0 ${
                        cohort.status === 'active'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-100 text-slate-600 border border-slate-200'
                      }`}
                    >
                      {cohort.status}
                    </span>
                  </div>

                  <p className="text-sm text-slate-600 line-clamp-2">{cohort.description}</p>

                  <div className="pt-2 text-sm space-y-1.5 text-slate-500">
                    <div className="flex items-center justify-between gap-2">
                      <span className="shrink-0">Session Dates:</span>
                      <strong className="text-slate-800 text-right tabular-nums-sdlr">
                        {cohort.startDate && cohort.endDate
                          ? `${cohort.startDate} → ${cohort.endDate}`
                          : cohort.programme}
                      </strong>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="shrink-0">Levels &amp; Classes:</span>
                      <strong className="text-teal-800 tabular-nums-sdlr text-right">
                        {lvlCount} Level{lvlCount === 1 ? '' : 's'} • {clsCount} Class{clsCount === 1 ? '' : 'es'}
                      </strong>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="shrink-0">Student Registry:</span>
                      <strong className="text-blue-700 tabular-nums-sdlr">
                        {count} Enrolled
                      </strong>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="shrink-0">Attended Learners:</span>
                      <strong className="text-emerald-700 tabular-nums-sdlr inline-flex items-center space-x-1">
                        <UserCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {attendedCount} Attended ({cohortRegs.length} Entries)
                        </span>
                      </strong>
                    </div>
                  </div>
                </div>

                {/* Cohort Action Buttons */}
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  {(onOpenCohortRegistry || onOpenCohortRegister) && (
                    <div className="grid grid-cols-2 gap-1.5">
                      {onOpenCohortRegistry && (
                        <button
                          type="button"
                          onClick={() => onOpenCohortRegistry(cohort.id)}
                          className="min-h-[38px] py-1.5 px-2.5 bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 rounded-xl text-xs font-bold transition flex items-center justify-center space-x-1 cursor-pointer"
                        >
                          <Users className="w-3.5 h-3.5 shrink-0" />
                          <span>Student Registry</span>
                        </button>
                      )}
                      {onOpenCohortRegister && (
                        <button
                          type="button"
                          onClick={() => onOpenCohortRegister(cohort.id)}
                          className="min-h-[38px] py-1.5 px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-900 border border-slate-200 rounded-xl text-xs font-bold transition flex items-center justify-center space-x-1 cursor-pointer"
                        >
                          <ClipboardCheck className="w-3.5 h-3.5 shrink-0 text-emerald-700" />
                          <span>Cohort Register</span>
                        </button>
                      )}
                    </div>
                  )}

                  <div className="flex flex-col xs:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCohort(cohort);
                          const firstCls = cohortClasses.find((c) => c.cohortId === cohort.id);
                          setSelectedClassId(firstCls?.id || null);
                          setDrawerTab('structure');
                        }}
                        className="min-h-[40px] py-2 px-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs sm:text-sm font-bold transition flex items-center space-x-1 cursor-pointer"
                      >
                        <span>Levels &amp; Classes</span>
                        <ChevronRight className="w-4 h-4 shrink-0" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCohort(cohort);
                          setSelectedClassId(null);
                          setDrawerTab('timetable');
                        }}
                        className="min-h-[40px] py-2 px-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-xs sm:text-sm font-bold transition flex items-center space-x-1 cursor-pointer"
                        title="Open cohort weekly timetable and topics taught"
                      >
                        <CalendarDays className="w-4 h-4 shrink-0" />
                        <span>Timetable</span>
                      </button>
                    </div>

                  <div className="flex items-center space-x-1 self-end xs:self-auto">
                    <button
                      type="button"
                      onClick={() => handleOpenEdit(cohort)}
                      title="Edit Cohort"
                      aria-label="Edit Cohort"
                      className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleArchiveToggle(cohort)}
                      title={cohort.status === 'archived' ? 'Unarchive' : 'Archive Cohort'}
                      aria-label={cohort.status === 'archived' ? 'Unarchive Cohort' : 'Archive Cohort'}
                      className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded-lg transition"
                    >
                      <Archive className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteCohortRegisters(false);
                        setConfirmDeleteCohort(cohort);
                      }}
                      title="Delete Cohort"
                      aria-label="Delete Cohort"
                      className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
              </div>
            );
          })
        )}
      </div>

      {/* Cohort Detail Drawer with Levels/Classes, Learners, Timetable, Curriculum & Analytics tabs */}
      {selectedCohort && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-md p-4 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 text-xs font-black rounded-md bg-emerald-100 text-emerald-800">
                  {selectedCohort.code}
                </span>
                <h3 className="text-lg font-black text-slate-900 break-words">{selectedCohort.name}</h3>
              </div>
              <p className="text-sm text-slate-500 mt-1">
                Programme: <strong>{selectedCohort.programme}</strong>
                {selectedCohort.ageBracket ? (
                  <>
                    {' '}• Age Bracket: <strong>{selectedCohort.ageBracket}</strong>
                  </>
                ) : null}
                {' '}• Teacher: <strong>{selectedCohort.teacherName}</strong> • {selectedCohortLevels.length} Level(s) • {selectedCohortClasses.length} Class(es) • {enrolledLearners.length} Enrolled Learners
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
              <button
                type="button"
                onClick={() => openEnrollLearnerModal()}
                className="flex-1 sm:flex-none min-h-[44px] py-2 px-3.5 bg-blue-700 hover:bg-blue-800 text-white rounded-xl text-sm font-bold flex items-center justify-center space-x-1.5 transition"
              >
                <UserPlus className="w-4 h-4 shrink-0" />
                <span>Enroll Learner</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeleteCohortRegisters(false);
                  setConfirmDeleteCohort(selectedCohort);
                }}
                title="Delete Cohort"
                className="min-h-[44px] py-2 px-3 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-sm font-bold flex items-center justify-center space-x-1.5 transition"
              >
                <Trash2 className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Delete</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedCohort(null)}
                aria-label="Close cohort drawer"
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-xl transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Drawer Tabs */}
          <div className="flex overflow-x-auto sm:flex-wrap gap-2 border-b border-slate-100 pb-3 sdlr-scroll-x">
            <button
              type="button"
              onClick={() => setDrawerTab('structure')}
              className={`shrink-0 min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-bold flex items-center space-x-1.5 whitespace-nowrap transition ${
                drawerTab === 'structure' ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <FolderKanban className="w-4 h-4 shrink-0" />
              <span>
                Levels, Classes &amp; Courses ({selectedCohortLevels.length} / {selectedCohortClasses.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setDrawerTab('learners')}
              className={`shrink-0 min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-bold flex items-center space-x-1.5 whitespace-nowrap transition ${
                drawerTab === 'learners' ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <Users className="w-4 h-4 shrink-0" />
              <span>Enrolled Learners ({enrolledLearners.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setDrawerTab('timetable')}
              className={`shrink-0 min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-bold flex items-center space-x-1.5 whitespace-nowrap transition ${
                drawerTab === 'timetable' ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <CalendarDays className="w-4 h-4 shrink-0" />
              <span>Weekly Timetable &amp; Topics Taught</span>
            </button>
            <button
              type="button"
              onClick={() => setDrawerTab('curriculum')}
              className={`shrink-0 min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-bold flex items-center space-x-1.5 whitespace-nowrap transition ${
                drawerTab === 'curriculum' ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <BookOpen className="w-4 h-4 shrink-0" />
              <span>Curriculum Snapshot</span>
            </button>
            <button
              type="button"
              onClick={() => setDrawerTab('analytics')}
              className={`shrink-0 min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-bold flex items-center space-x-1.5 whitespace-nowrap transition ${
                drawerTab === 'analytics' ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              <ClipboardCheck className="w-4 h-4 shrink-0" />
              <span>Attendance &amp; Summary ({cohortRegisters.length})</span>
            </button>
          </div>

          {/* TAB 0: LEVELS, CLASSES & COURSES WORKSPACE */}
          {drawerTab === 'structure' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
                <div>
                  <h4 className="text-base font-extrabold text-slate-900 flex items-center space-x-1.5">
                    <Layers className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Cohort Levels &amp; Classes Hierarchy</span>
                  </h4>
                  <p className="text-sm text-slate-500 mt-0.5">
                    Create a training Level (e.g., <strong>August Holiday Bootcamp Training</strong>), then add Classes (e.g., <strong>Lower Primary, Upper Primary, Junior School, Senior School</strong>) with their own Courses Offered and Timetable.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpenCreateLevel}
                  className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 shadow-xs shrink-0 transition"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>Create Level</span>
                </button>
              </div>

              {selectedCohortLevels.length === 0 ? (
                <div className="p-6 sm:p-8 text-center bg-slate-50 border border-dashed border-slate-300 rounded-2xl space-y-3">
                  <Layers className="w-10 h-10 text-slate-300 mx-auto" />
                  <h4 className="text-base font-extrabold text-slate-800">
                    No Levels Created Inside {selectedCohort.name} Yet
                  </h4>
                  <p className="text-sm text-slate-500 max-w-md mx-auto">
                    Start by creating a Level such as &ldquo;August Holiday Bootcamp Training&rdquo;, then create classes like Lower Primary, Upper Primary, Junior School, or Senior School.
                  </p>
                  <button
                    type="button"
                    onClick={handleOpenCreateLevel}
                    className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-sm inline-flex items-center justify-center space-x-1.5 transition"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create First Level</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {selectedCohortLevels.map((lvl) => {
                    const lvlClasses = selectedCohortClasses.filter((c) => c.levelId === lvl.id);
                    return (
                      <div
                        key={lvl.id}
                        className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-2xs"
                      >
                        {/* Level Header */}
                        <div className="bg-slate-50 border-b border-slate-200 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              {lvl.code && (
                                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 font-mono font-black text-xs uppercase">
                                  {lvl.code}
                                </span>
                              )}
                              <h5 className="text-base font-black text-slate-900 break-words">{lvl.name}</h5>
                              {lvl.termOrSeason && (
                                <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 text-xs font-bold">
                                  {lvl.termOrSeason}
                                </span>
                              )}
                              {lvl.startDate && lvl.endDate && (
                                <span className="text-xs text-slate-500 font-medium tabular-nums-sdlr">
                                  {lvl.startDate} to {lvl.endDate}
                                </span>
                              )}
                            </div>
                            {lvl.description && (
                              <p className="text-sm text-slate-500 mt-1">{lvl.description}</p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleOpenCreateClass(lvl)}
                              className="min-h-[44px] py-2 px-3.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-sm font-bold flex items-center space-x-1 transition"
                            >
                              <Plus className="w-4 h-4 shrink-0" />
                              <span>Add Class</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenEditLevel(lvl)}
                              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition"
                              title="Edit Level"
                              aria-label="Edit Level"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteLevel(lvl)}
                              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition"
                              title="Delete Level"
                              aria-label="Delete Level"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {/* Quick-Add Presets Bar */}
                        <div className="px-4 py-2.5 bg-emerald-50/40 border-b border-slate-100 flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-bold text-slate-600 mr-1">Quick-Add Class:</span>
                          {CLASS_LEVEL_PRESETS.map((preset) => {
                            const exists = lvlClasses.some(
                              (c) => c.name.toLowerCase() === preset.name.toLowerCase()
                            );
                            return (
                              <button
                                key={preset.key}
                                type="button"
                                onClick={() => handleQuickCreatePresetClass(lvl, preset)}
                                disabled={exists}
                                className={`min-h-[38px] px-2.5 py-1.5 rounded-lg font-bold border transition flex items-center space-x-1 ${
                                  exists
                                    ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-default'
                                    : 'bg-white hover:bg-emerald-100 text-emerald-900 border-emerald-200'
                                }`}
                              >
                                <Plus className="w-3.5 h-3.5 shrink-0" />
                                <span>{preset.name}</span>
                              </button>
                            );
                          })}
                        </div>

                        {/* Classes Grid inside Level */}
                        <div className="p-4">
                          {lvlClasses.length === 0 ? (
                            <p className="text-sm text-slate-500 text-center py-4">
                              No classes in this level yet. Use a quick-add button above or click &ldquo;Add Class&rdquo;.
                            </p>
                          ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                              {lvlClasses.map((cls) => {
                                const isSelected = selectedClassId === cls.id;
                                const studentCount = allLearners.filter(
                                  (l) =>
                                    l.classId === cls.id ||
                                    (l.assignedClassIds || []).includes(cls.id)
                                ).length;
                                return (
                                  <div
                                    key={cls.id}
                                    onClick={() => {
                                      setSelectedClassId(cls.id);
                                      setClassSubTab('courses');
                                    }}
                                    className={`p-3.5 rounded-xl border-2 cursor-pointer transition-all flex flex-col justify-between space-y-2.5 ${
                                      isSelected
                                        ? 'border-emerald-600 bg-emerald-50/50 ring-2 ring-emerald-500/20 shadow-xs'
                                        : 'border-slate-200 hover:border-emerald-300 bg-white'
                                    }`}
                                  >
                                    <div className="space-y-1">
                                      <div className="flex items-center justify-between gap-1">
                                        <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-mono text-xs font-black">
                                          {cls.code}
                                        </span>
                                        <div className="flex items-center space-x-1">
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleOpenEditClass(cls, lvl);
                                            }}
                                            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
                                            title="Edit Class & Courses"
                                            aria-label="Edit Class & Courses"
                                          >
                                            <Edit2 className="w-3.5 h-3.5" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setConfirmDeleteClass(cls);
                                            }}
                                            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-lg"
                                            title="Delete Class"
                                            aria-label="Delete Class"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        </div>
                                      </div>
                                      <h6 className="font-extrabold text-slate-900 text-base">
                                        {cls.name}
                                      </h6>
                                      {cls.gradeBand && (
                                        <p className="text-xs text-slate-500 font-medium">
                                          {cls.gradeBand}
                                        </p>
                                      )}
                                    </div>

                                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs font-bold tabular-nums-sdlr">
                                      <span className="text-emerald-800">
                                        {cls.coursesOffered?.length || 0} Courses
                                      </span>
                                      <span className="text-blue-700">
                                        {studentCount} Student{studentCount === 1 ? '' : 's'}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Selected Class Workspace */}
              {selectedClass && (
                <div className="border-2 border-emerald-200 rounded-2xl bg-white shadow-sm overflow-hidden">
                  <div className="bg-gradient-to-r from-emerald-800 to-teal-800 p-4 sm:p-5 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-xs font-black uppercase tracking-wider bg-white/15 px-2.5 py-0.5 rounded-full inline-block">
                        {selectedClassLevel?.name || selectedClass.levelName} • {selectedClass.code}
                      </span>
                      <h4 className="text-lg font-black mt-1 break-words">
                        {selectedClass.name} Workspace
                      </h4>
                      <p className="text-sm text-emerald-100">
                        {selectedClass.gradeBand ? `${selectedClass.gradeBand} • ` : ''}
                        Teacher: {selectedClass.teacherName || selectedCohort.teacherName} •{' '}
                        {selectedClass.coursesOffered?.length || 0} Courses Offered
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
                      {selectedClassLevel && (
                        <button
                          type="button"
                          onClick={() => handleOpenEditClass(selectedClass, selectedClassLevel)}
                          className="flex-1 sm:flex-none min-h-[44px] py-2 px-3 bg-white text-emerald-950 font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 hover:bg-emerald-50 transition"
                        >
                          <Edit2 className="w-4 h-4 shrink-0" />
                          <span>Edit Class &amp; Courses</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEnrollLearnerModal(selectedClass)}
                        className="flex-1 sm:flex-none min-h-[44px] py-2 px-3 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black rounded-xl text-sm flex items-center justify-center space-x-1.5 transition"
                      >
                        <UserPlus className="w-4 h-4 shrink-0" />
                        <span>Enroll Student Here</span>
                      </button>
                    </div>
                  </div>

                  {/* Class Workspace Sub-Tabs */}
                  <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex overflow-x-auto sm:flex-wrap gap-2 sdlr-scroll-x">
                    <button
                      type="button"
                      onClick={() => setClassSubTab('courses')}
                      className={`shrink-0 min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-bold flex items-center space-x-1.5 whitespace-nowrap transition ${
                        classSubTab === 'courses'
                          ? 'bg-slate-900 text-white'
                          : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <BookOpen className="w-4 h-4 shrink-0" />
                      <span>Courses Offered ({selectedClass.coursesOffered?.length || 0})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setClassSubTab('timetable')}
                      className={`shrink-0 min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-bold flex items-center space-x-1.5 whitespace-nowrap transition ${
                        classSubTab === 'timetable'
                          ? 'bg-slate-900 text-white'
                          : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <CalendarDays className="w-4 h-4 shrink-0" />
                      <span>Class Timetable &amp; What Is Taught</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setClassSubTab('students')}
                      className={`shrink-0 min-h-[44px] px-3.5 py-2 rounded-xl text-sm font-bold flex items-center space-x-1.5 whitespace-nowrap transition ${
                        classSubTab === 'students'
                          ? 'bg-slate-900 text-white'
                          : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <GraduationCap className="w-4 h-4 shrink-0" />
                      <span>
                        Class Students (
                        {
                          allLearners.filter(
                            (l) =>
                              l.classId === selectedClass.id ||
                              (l.assignedClassIds || []).includes(selectedClass.id)
                          ).length
                        }
                        )
                      </span>
                    </button>
                  </div>

                  <div className="p-4 sm:p-5">
                    {classSubTab === 'courses' && (
                      <div className="space-y-4">
                        {isUpperJuniorSeniorTrack(selectedClass, selectedCohort) &&
                          selectedClass.curriculumId !== UPPER_JUNIOR_SENIOR_CURRICULUM_ID && (
                            <div className="p-4 rounded-xl bg-blue-50 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div className="text-sm text-blue-950 space-y-0.5">
                                <p className="font-extrabold flex items-center space-x-1.5">
                                  <Sparkles className="w-4 h-4 text-blue-700 shrink-0" />
                                  <span>Official 6-Week Upper Primary / Junior / Senior Curriculum Ready</span>
                                </p>
                                <p className="text-blue-800">
                                  Apply the 6 courses (Office &amp; MS Azure, AI &amp; C, C++ &amp; Arduino, DBMS, Python/Java/JS, Libraries &amp; Projects) and Nov 2 – Dec 11 timetable to {selectedClass.name}.
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={applyingOfficialTrack}
                                onClick={() => handleApplyOfficialTrackToClass(selectedClass)}
                                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white rounded-xl text-sm font-bold shrink-0 transition"
                              >
                                {applyingOfficialTrack ? 'Applying...' : 'Apply 6-Week Curriculum & Timetable'}
                              </button>
                            </div>
                          )}

                        {(selectedClass.coursesOffered || []).length === 0 ? (
                          <div className="p-6 text-center bg-slate-50 rounded-xl border border-slate-200 text-sm text-slate-500 space-y-2">
                            <p>No courses added to {selectedClass.name} yet.</p>
                            {selectedClassLevel && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditClass(selectedClass, selectedClassLevel)}
                                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-emerald-700 text-white rounded-xl text-sm font-bold"
                              >
                                Add Courses Offered
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                            {selectedClass.coursesOffered.map((course) => (
                              <div
                                key={course.id}
                                className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 font-mono text-xs font-bold">
                                    {course.code || 'COURSE'}
                                  </span>
                                  {course.hoursPerWeek && (
                                    <span className="text-xs font-semibold text-slate-500 flex items-center space-x-1">
                                      <Clock className="w-3.5 h-3.5 shrink-0" />
                                      <span>{course.hoursPerWeek}</span>
                                    </span>
                                  )}
                                </div>
                                <h5 className="font-extrabold text-slate-900 text-base">
                                  {course.title}
                                </h5>
                                {course.category && (
                                  <p className="text-xs font-semibold text-blue-800">
                                    {course.category}
                                  </p>
                                )}
                                {course.description && (
                                  <p className="text-sm text-slate-600">{course.description}</p>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {selectedClass.curriculumSnapshot && (
                          <div className="pt-3 border-t border-slate-100 space-y-2">
                            <p className="text-sm font-extrabold text-slate-800">
                              Bound Curriculum Blueprint: {selectedClass.curriculumSnapshot.curriculumTitle} (v
                              {selectedClass.curriculumSnapshot.version})
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {selectedClass.curriculumSnapshot.learningAreas.map((la) => (
                                <div
                                  key={la.id}
                                  className="p-3 rounded-xl border border-slate-200 bg-white text-sm"
                                >
                                  <strong className="text-slate-900">{la.title}</strong>
                                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums-sdlr">
                                    {la.modules.length} module(s) •{' '}
                                    {la.modules.reduce((acc, m) => acc + m.topics.length, 0)} topic(s)
                                  </p>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {classSubTab === 'timetable' && (
                      <WeeklyTimetableView
                        cohorts={cohorts}
                        cohortLevels={cohortLevels}
                        cohortClasses={cohortClasses}
                        learners={allLearners}
                        fixedCohortId={selectedCohort.id}
                        fixedLevel={selectedClassLevel}
                        fixedClass={selectedClass}
                        currentTeacherName={currentTeacherName}
                        registers={registers}
                        embedded
                      />
                    )}

                    {classSubTab === 'students' && (() => {
                      const classStudents = allLearners.filter(
                        (l) =>
                          l.classId === selectedClass.id ||
                          (l.assignedClassIds || []).includes(selectedClass.id)
                      );
                      return classStudents.length === 0 ? (
                        <div className="p-6 sm:p-8 text-center bg-slate-50 rounded-xl text-sm text-slate-500 space-y-3">
                          <p>No students enrolled in {selectedClass.name} yet.</p>
                          <button
                            type="button"
                            onClick={() => openEnrollLearnerModal(selectedClass)}
                            className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-blue-700 hover:bg-blue-800 text-white rounded-xl text-sm font-bold inline-flex items-center justify-center space-x-1.5 transition"
                          >
                            <UserPlus className="w-4 h-4" />
                            <span>Enroll Student into {selectedClass.name}</span>
                          </button>
                        </div>
                      ) : (
                        <>
                          {/* Mobile Class Students Cards */}
                          <div className="md:hidden divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                            {classStudents.map((lr, idx) => (
                              <div key={lr.id} className="p-3.5 bg-white space-y-1.5">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <span className="text-xs font-bold text-slate-400 mr-1.5 tabular-nums-sdlr">
                                      #{idx + 1}
                                    </span>
                                    <strong className="text-slate-900 text-sm break-words">
                                      {lr.fullName}
                                    </strong>
                                  </div>
                                  <span className="text-xs font-semibold text-slate-600 shrink-0">
                                    {lr.grade || selectedClass.gradeBand || '—'}
                                  </span>
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono text-xs text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 break-all">
                                    {lr.digitalId || lr.learnerId}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs">
                                    {selectedClass.coursesOffered?.length || 0} Courses • Timetable Active
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>

                          {/* Desktop Class Students Table */}
                          <div className="hidden md:block sdlr-scroll-x border border-slate-200 rounded-xl">
                            <table className="w-full min-w-[620px] text-left text-sm">
                              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-xs uppercase tracking-wider font-bold">
                                <tr>
                                  <th className="py-3 px-4">#</th>
                                  <th className="py-3 px-4">Student Name</th>
                                  <th className="py-3 px-4">Digital ID</th>
                                  <th className="py-3 px-4">Grade</th>
                                  <th className="py-3 px-4">Courses &amp; Timetable</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {classStudents.map((lr, idx) => (
                                  <tr key={lr.id} className="hover:bg-slate-50/70">
                                    <td className="py-3 px-4 text-slate-400">{idx + 1}</td>
                                    <td className="py-3 px-4 font-bold text-slate-900">{lr.fullName}</td>
                                    <td className="py-3 px-4 font-mono text-blue-700">
                                      {lr.digitalId || lr.learnerId}
                                    </td>
                                    <td className="py-3 px-4">{lr.grade || selectedClass.gradeBand || '—'}</td>
                                    <td className="py-3 px-4">
                                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs">
                                        {selectedClass.coursesOffered?.length || 0} Courses • Class Timetable Active
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 1: LEARNERS */}
          {drawerTab === 'learners' && (
            <div className="space-y-3">
              {enrolledLearners.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 bg-slate-50 rounded-xl">
                  No learners enrolled in this cohort yet. Click &ldquo;Enroll Learner&rdquo; or import learners via Learner Management.
                </div>
              ) : (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5">
                    <div className="text-xs sm:text-sm text-slate-700">
                      Showing <strong>{enrolledLearners.length}</strong> learner(s) enrolled in{' '}
                      <strong className="text-slate-900">{selectedCohort.name}</strong> ({selectedCohort.code})
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setClearCohortLearnersMode('remove');
                        setShowClearCohortLearnersModal(true);
                      }}
                      className="min-h-[40px] px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition shrink-0"
                    >
                      <UserMinus className="w-3.5 h-3.5 shrink-0" />
                      <span>Remove / Clear All Learners</span>
                    </button>
                  </div>

                  {/* Mobile Enrolled Learners Cards */}
                  <div className="md:hidden divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
                    {enrolledLearners.map((lr, idx) => (
                      <div key={lr.id} className="p-4 bg-white space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-xs font-bold text-slate-400 mr-1.5 tabular-nums-sdlr">
                              #{idx + 1}
                            </span>
                            <strong className="text-slate-900 text-base break-words">
                              {lr.fullName}
                            </strong>
                          </div>
                          <span className="font-mono text-xs text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 break-all shrink-0">
                            {lr.digitalId || lr.learnerId}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {lr.className ? (
                            <span className="px-2.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">
                              {lr.levelName ? `${lr.levelName} → ` : ''}
                              {lr.className}
                            </span>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold">
                              General Cohort
                            </span>
                          )}
                          <span className="text-slate-500">
                            Guardian: <strong className="text-slate-700">{lr.guardianContact || '—'}</strong>
                          </span>
                        </div>

                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => generateBootcampCertificatePDF(lr, selectedCohort)}
                            className="flex-1 min-h-[44px] py-2 px-3 text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl transition inline-flex items-center justify-center space-x-1.5 text-xs font-bold"
                          >
                            <Award className="w-4 h-4 text-emerald-700 shrink-0" />
                            <span>Certificate (PDF)</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveLearner(lr)}
                            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-slate-500 hover:text-red-700 hover:bg-red-50 border border-slate-200 rounded-xl transition"
                            title="Remove from cohort"
                            aria-label={`Remove ${lr.fullName} from cohort`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Desktop Enrolled Learners Table */}
                  <div className="hidden md:block sdlr-scroll-x border border-slate-200 rounded-xl">
                    <table className="w-full min-w-[700px] text-left text-sm">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-xs uppercase tracking-wider font-bold">
                        <tr>
                          <th className="py-3 px-4">#</th>
                          <th className="py-3 px-4">Learner Name</th>
                          <th className="py-3 px-4">Digital ID</th>
                          <th className="py-3 px-4">Level &amp; Class</th>
                          <th className="py-3 px-4">Guardian Contact</th>
                          <th className="py-3 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {enrolledLearners.map((lr, idx) => (
                          <tr key={lr.id} className="hover:bg-slate-50/80">
                            <td className="py-3 px-4 text-slate-400">{idx + 1}</td>
                            <td className="py-3 px-4 font-bold text-slate-900">{lr.fullName}</td>
                            <td className="py-3 px-4 text-blue-700 font-mono text-xs">{lr.digitalId || lr.learnerId}</td>
                            <td className="py-3 px-4">
                              {lr.className ? (
                                <span className="px-2.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-xs">
                                  {lr.levelName ? `${lr.levelName} → ` : ''}
                                  {lr.className}
                                </span>
                              ) : (
                                <span className="text-slate-400 text-xs">General Cohort</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-slate-500">{lr.guardianContact || '—'}</td>
                            <td className="py-3 px-4 text-right whitespace-nowrap space-x-1">
                              <button
                                type="button"
                                onClick={() => generateBootcampCertificatePDF(lr, selectedCohort)}
                                className="py-1.5 px-2.5 text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition inline-flex items-center space-x-1 text-xs font-semibold"
                                title="Download Bootcamp Completion Certificate (PDF)"
                              >
                                <Award className="w-3.5 h-3.5 text-emerald-700" />
                                <span>Certificate</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveLearner(lr)}
                                className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition inline-flex align-middle"
                                title="Remove from cohort"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: EMBEDDED WEEKLY TIMETABLE & TOPICS TAUGHT */}
          {drawerTab === 'timetable' && (
            <WeeklyTimetableView
              cohorts={cohorts}
              cohortLevels={cohortLevels}
              cohortClasses={cohortClasses}
              learners={allLearners}
              fixedCohortId={selectedCohort.id}
              currentTeacherName={currentTeacherName}
              registers={registers}
              embedded
            />
          )}

          {/* TAB 3: CURRICULUM SNAPSHOT */}
          {drawerTab === 'curriculum' && (
            <div className="space-y-3">
              {!selectedCohort.curriculumSnapshot ? (
                <div className="p-6 text-center text-sm text-slate-500 bg-slate-50 rounded-xl">
                  No curriculum snapshot bound to this cohort. Edit the cohort to assign a curriculum.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="bg-emerald-50 border border-emerald-200 p-3.5 rounded-xl text-sm flex flex-wrap justify-between gap-2">
                    <span className="font-bold text-emerald-950">
                      {selectedCohort.curriculumSnapshot.curriculumTitle} (Version {selectedCohort.curriculumSnapshot.version})
                    </span>
                    <span className="text-emerald-800">
                      Snapshot Frozen: {new Date(selectedCohort.curriculumSnapshot.snapshotDate).toLocaleDateString('en-KE')}
                    </span>
                  </div>
                  {selectedCohort.curriculumSnapshot.learningAreas.map((area, i) => (
                    <div key={area.id} className="border border-slate-200 rounded-xl p-4 space-y-2">
                      <h4 className="text-sm font-extrabold text-slate-900">
                        {i + 1}. {area.title}
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {area.modules.map((mod) => (
                          <div key={mod.id} className="bg-slate-50 p-3 rounded-lg border border-slate-100 text-sm">
                            <p className="font-bold text-slate-800">{mod.title}</p>
                            <p className="text-xs text-slate-500 mt-1">
                              {mod.topics.length} Topics: {mod.topics.map((t) => t.title).join(', ')}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: ANALYTICS */}
          {drawerTab === 'analytics' && (
            <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                <span className="text-slate-500 block font-semibold">Total Submissions</span>
                <span className="text-2xl font-black text-slate-900 tabular-nums-sdlr">{cohortRegisters.length}</span>
              </div>
              <div className="bg-emerald-50 p-3.5 rounded-xl border border-emerald-200">
                <span className="text-emerald-800 block font-semibold">Present / Late</span>
                <span className="text-2xl font-black text-emerald-900 tabular-nums-sdlr">
                  {cohortRegisters.filter((r) => r.status === 'present' || r.status === 'late').length}
                </span>
              </div>
              <div className="bg-blue-50 p-3.5 rounded-xl border border-blue-200">
                <span className="text-blue-800 block font-semibold">Verified Entries</span>
                <span className="text-2xl font-black text-blue-900 tabular-nums-sdlr">
                  {cohortRegisters.filter((r) => r.verificationStatus === 'verified').length}
                </span>
              </div>
              <div className="bg-rose-50 p-3.5 rounded-xl border border-rose-200">
                <span className="text-rose-800 block font-semibold">Needs Support</span>
                <span className="text-2xl font-black text-rose-900 tabular-nums-sdlr">
                  {cohortRegisters.filter((r) => r.understandingLevel === 'needs_support').length}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* CREATE / EDIT COHORT MODAL */}
      <ResponsiveModal
        open={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        title={editingCohort ? 'Edit Cohort' : 'Create New Cohort'}
        subtitle="Sangurur Comprehensive School Academic Cohorts"
        headerVariant="emerald"
        maxWidthClass="max-w-lg"
        closeDisabled={submitting}
      >
        <form onSubmit={handleSaveCohort} className="p-4 sm:p-6 space-y-4">
          {modalError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800">
              {modalError}
            </div>
          )}

          {!editingCohort && (
            <div>
              <span className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                Quick Holiday Session Presets:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {HOLIDAY_COHORT_PRESETS.map((preset) => (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => applyHolidayPresetToCreateForm(preset)}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs font-bold transition cursor-pointer"
                  >
                    {preset.label} ({preset.code})
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                Cohort Name
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Nov/Dec Computing Boot Camp"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                Unique Cohort Code
              </label>
              <input
                type="text"
                required
                placeholder="e.g. COHORT-2026-A"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-mono uppercase focus:ring-2 focus:ring-emerald-600 outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-bold text-slate-700 mb-1">
              Programme / Department
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Junior Secondary CBC, STEM Club"
              value={programme}
              onChange={(e) => setProgramme(e.target.value)}
              className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
            />
          </div>

          {isAdmin && teachers.length > 0 && (
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                Assigned Teacher
              </label>
              <select
                value={assignedTeacherId}
                onChange={(e) => setAssignedTeacherId(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              >
                {teachers.map((t) => (
                  <option key={t.uid} value={t.uid}>
                    {t.fullName} ({t.email})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-sm font-bold text-slate-700 mb-1">
              Description
            </label>
            <textarea
              rows={2}
              placeholder="Short description of this learning class..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                Learning Level
              </label>
              <input
                type="text"
                placeholder="e.g. Grade 7"
                value={learningLevel}
                onChange={(e) => setLearningLevel(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                Age Bracket *
              </label>
              <input
                type="text"
                required
                list="cohort-age-brackets"
                placeholder="e.g. 13–15 Years (Junior School)"
                value={ageBracket}
                onChange={(e) => setAgeBracket(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              />
              <datalist id="cohort-age-brackets">
                {AGE_BRACKET_OPTIONS.map((opt) => (
                  <option key={opt} value={opt} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                Start Date
              </label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              />
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                End Date
              </label>
              <input
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-bold text-slate-700 mb-1">
              Assign Curriculum (Versioned Snapshot)
            </label>
            <select
              value={selectedCurriculumId}
              onChange={(e) => setSelectedCurriculumId(e.target.value)}
              className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
            >
              <option value="">Select a curriculum template...</option>
              {curricula.map((curr) => (
                <option key={curr.id} value={curr.id}>
                  {curr.title} ({curr.category} • {curr.level})
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500 mt-1 italic">
              * An immutable versioned snapshot is bound to this cohort so later edits won&apos;t alter past records.
            </p>
          </div>

          <div className="pt-3 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateModal(false)}
              className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-slate-600 hover:bg-slate-100 rounded-xl text-sm font-semibold transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="w-full sm:w-auto min-h-[44px] py-2.5 px-5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow-md transition"
            >
              {submitting ? 'Saving...' : editingCohort ? 'Update Cohort' : 'Create Cohort'}
            </button>
          </div>
        </form>
      </ResponsiveModal>

      {/* ENROLL LEARNER(S) MODAL (Cohort -> Level -> Class) */}
      <ResponsiveModal
        open={Boolean(showAddLearnerModal && selectedCohort)}
        onClose={() => {
          if (!enrollingLearners) setShowAddLearnerModal(false);
        }}
        title={selectedCohort ? `Enroll Learners into ${selectedCohort.name}` : 'Enroll Learners'}
        subtitle="Select one or multiple registered learners while keeping their constant Digital IDs"
        headerVariant="blue"
        maxWidthClass="max-w-lg"
        closeDisabled={enrollingLearners}
      >
        {selectedCohort && (
          <div className="p-4 sm:p-6 space-y-4">
            {enrollError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800">
                {enrollError}
              </div>
            )}

            {selectedCohortClasses.length > 0 && (
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">
                  Assign Level &amp; Class (Includes Full Courses &amp; Timetable):
                </label>
                <select
                  value={enrollTargetClassId}
                  onChange={(e) => {
                    setEnrollTargetClassId(e.target.value);
                    setSelectedLearnersToAdd([]);
                  }}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-blue-600 outline-none"
                >
                  <option value="">Auto-match Class by Learner Grade (or General Cohort)</option>
                  {selectedCohortLevels.map((lvl) => {
                    const clsList = selectedCohortClasses.filter((c) => c.levelId === lvl.id);
                    if (clsList.length === 0) return null;
                    return (
                      <optgroup key={lvl.id} label={lvl.name}>
                        {clsList.map((cls) => (
                          <option key={cls.id} value={cls.id}>
                            {cls.name} ({cls.coursesOffered?.length || 0} Courses)
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-sm font-bold text-slate-700">
                  Select Registered Learners ({selectedLearnersToAdd.length} selected)
                </label>
                {filteredEligibleLearnersForModal.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const visibleIds = filteredEligibleLearnersForModal.map((l) => l.id);
                      const allSelected = visibleIds.every((id) => selectedLearnersToAdd.includes(id));
                      if (allSelected) {
                        const visibleSet = new Set(visibleIds);
                        setSelectedLearnersToAdd((prev) => prev.filter((id) => !visibleSet.has(id)));
                      } else {
                        setSelectedLearnersToAdd((prev) => Array.from(new Set([...prev, ...visibleIds])));
                      }
                    }}
                    className="text-xs font-bold text-blue-700 hover:underline cursor-pointer"
                  >
                    {filteredEligibleLearnersForModal.every((l) => selectedLearnersToAdd.includes(l.id))
                      ? 'Unselect Visible'
                      : `Select All Visible (${filteredEligibleLearnersForModal.length})`}
                  </button>
                )}
              </div>

              {learnersEligibleForModal.length === 0 ? (
                <p className="text-sm text-slate-500 bg-slate-50 p-3 rounded-xl">
                  All registered learners are already enrolled in this selection.
                </p>
              ) : (
                <>
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      placeholder="Search learner by name, Digital ID, school, or grade..."
                      value={enrollLearnerSearch}
                      onChange={(e) => setEnrollLearnerSearch(e.target.value)}
                      className="w-full min-h-[42px] pl-9 pr-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-600 focus:bg-white outline-none"
                    />
                  </div>

                  {filteredEligibleLearnersForModal.length === 0 ? (
                    <p className="text-xs text-slate-500 bg-slate-50 p-3 rounded-xl text-center">
                      No learners match &ldquo;{enrollLearnerSearch}&rdquo;.
                    </p>
                  ) : (
                    <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
                      {filteredEligibleLearnersForModal.map((lr) => {
                        const checked = selectedLearnersToAdd.includes(lr.id);
                        const digitalId = lr.digitalId || lr.learnerId || lr.username;
                        const currentCohorts = cohorts.filter((c) => isLearnerInCohort(lr, c));
                        return (
                          <label
                            key={lr.id}
                            className={`flex items-start space-x-2.5 p-2.5 text-xs cursor-pointer transition ${
                              checked ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const nextChecked = e.target.checked;
                                setSelectedLearnersToAdd((prev) =>
                                  nextChecked
                                    ? Array.from(new Set([...prev, lr.id]))
                                    : prev.filter((id) => id !== lr.id)
                                );
                              }}
                              className="mt-0.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600 shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                <span className="font-bold text-slate-900 text-sm truncate">
                                  {lr.fullName}
                                </span>
                                <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-900 border border-blue-200/70">
                                  {digitalId}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1 mt-0.5 text-slate-500">
                                <span>{lr.schoolName || 'Sangurur Comprehensive School'}</span>
                                {lr.grade && <span>• {lr.grade}</span>}
                                {currentCohorts.map((c) => (
                                  <span
                                    key={c.id}
                                    className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold text-[11px]"
                                  >
                                    {c.code}
                                  </span>
                                ))}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddLearnerModal(false)}
                disabled={enrollingLearners}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={selectedLearnersToAdd.length === 0 || enrollingLearners}
                onClick={handleAddLearner}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow-xs transition cursor-pointer"
              >
                {enrollingLearners
                  ? 'Enrolling...'
                  : `Confirm Enrollment (${selectedLearnersToAdd.length})`}
              </button>
            </div>
          </div>
        )}
      </ResponsiveModal>

      {/* CREATE / EDIT LEVEL MODAL */}
      <ResponsiveModal
        open={Boolean(showLevelModal && selectedCohort)}
        onClose={() => setShowLevelModal(false)}
        title={editingLevel ? `Edit Level: ${editingLevel.name}` : 'Create Level Inside Cohort'}
        subtitle={
          selectedCohort ? `Cohort: ${selectedCohort.name} (${selectedCohort.code})` : undefined
        }
        headerVariant="emerald"
        maxWidthClass="max-w-lg"
        closeDisabled={savingLevel}
      >
        {selectedCohort && (
          <form onSubmit={handleSaveLevel} className="p-4 sm:p-6 space-y-4">
            {levelError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800">
                {levelError}
              </div>
            )}

            <div>
              <span className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                Quick Suggestions:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {LEVEL_NAME_SUGGESTIONS.map((sug) => (
                  <button
                    key={sug}
                    type="button"
                    onClick={() => setLevelName(sug)}
                    className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-emerald-100 text-slate-700 hover:text-emerald-900 text-xs font-semibold transition"
                  >
                    {sug}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-sm font-bold text-slate-700 mb-1">
                  Level Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. August Holiday Bootcamp Training"
                  value={levelName}
                  onChange={(e) => setLevelName(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">
                  Level Code
                </label>
                <input
                  type="text"
                  placeholder="AUG-2026"
                  value={levelCode}
                  onChange={(e) => setLevelCode(e.target.value.toUpperCase())}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-mono uppercase focus:ring-2 focus:ring-emerald-600 outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">
                Term / Bootcamp Season
              </label>
              <input
                type="text"
                placeholder="e.g. August Holiday 2026"
                value={levelTerm}
                onChange={(e) => setLevelTerm(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">Start Date</label>
                <input
                  type="date"
                  value={levelStartDate}
                  onChange={(e) => setLevelStartDate(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">End Date</label>
                <input
                  type="date"
                  value={levelEndDate}
                  onChange={(e) => setLevelEndDate(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-bold text-slate-700 mb-1">Description</label>
              <textarea
                rows={2}
                value={levelDescription}
                onChange={(e) => setLevelDescription(e.target.value)}
                className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowLevelModal(false)}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingLevel}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm transition"
              >
                {savingLevel ? 'Saving...' : editingLevel ? 'Update Level' : 'Create Level'}
              </button>
            </div>
          </form>
        )}
      </ResponsiveModal>

      {/* CREATE / EDIT CLASS & COURSES MODAL */}
      <ResponsiveModal
        open={Boolean(showClassModal && selectedCohort && targetLevelForClass)}
        onClose={() => setShowClassModal(false)}
        title={editingClass ? `Edit Class: ${editingClass.name}` : 'Create Class & Courses Offered'}
        subtitle={
          selectedCohort && targetLevelForClass
            ? `${selectedCohort.name} → ${targetLevelForClass.name}`
            : undefined
        }
        headerVariant="emerald"
        maxWidthClass="max-w-2xl"
        closeDisabled={savingClass}
      >
        {selectedCohort && targetLevelForClass && (
          <form onSubmit={handleSaveClass} className="p-4 sm:p-6 space-y-4">
            {classError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800">
                {classError}
              </div>
            )}

            <div>
              <span className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                Class Tier Presets:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {CLASS_LEVEL_PRESETS.map((preset) => (
                  <button
                    key={preset.key}
                    type="button"
                    onClick={() => applyPresetToModal(preset)}
                    className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 text-xs font-bold transition"
                  >
                    {preset.name} ({preset.gradeBand})
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-sm font-bold text-slate-700 mb-1">
                  Class Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Lower Primary, Upper Primary, Junior School, Senior School"
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">
                  Class Code *
                </label>
                <input
                  type="text"
                  required
                  placeholder="LP-AUG-01"
                  value={classCode}
                  onChange={(e) => setClassCode(e.target.value.toUpperCase())}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-mono uppercase outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">Grade Band</label>
                <input
                  type="text"
                  placeholder="e.g. Grade 1 – Grade 3"
                  value={classGradeBand}
                  onChange={(e) => setClassGradeBand(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">Age Bracket</label>
                <input
                  type="text"
                  list="cohort-age-brackets"
                  placeholder="e.g. 6–9 Years"
                  value={classAgeBracket}
                  onChange={(e) => setClassAgeBracket(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-bold text-slate-700 mb-1">
                  Curriculum Template
                </label>
                <select
                  value={classCurriculumId}
                  onChange={(e) => handleSyncCoursesFromCurriculum(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-600"
                >
                  <option value="">Select curriculum...</option>
                  {curricula.map((curr) => (
                    <option key={curr.id} value={curr.id}>
                      {curr.title} ({curr.level})
                    </option>
                  ))}
                </select>
              </div>

              {teachers.length > 0 && (
                <div>
                  <label className="block text-sm font-bold text-slate-700 mb-1">
                    Class Facilitator / Teacher
                  </label>
                  <select
                    value={classTeacherId}
                    onChange={(e) => setClassTeacherId(e.target.value)}
                    className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-600"
                  >
                    {teachers.map((t) => (
                      <option key={t.uid} value={t.uid}>
                        {t.fullName}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Courses Offered Builder */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 sm:p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-extrabold text-slate-900 flex items-center space-x-1.5">
                  <BookOpen className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Courses Offered in This Class ({classCourses.length})</span>
                </span>
                {classCurriculumId && (
                  <button
                    type="button"
                    onClick={() => {
                      const chosen = curricula.find((c) => c.id === classCurriculumId);
                      if (chosen) setClassCourses(buildDefaultCoursesFromCurriculum(chosen));
                    }}
                    className="min-h-[36px] px-2 inline-flex items-center text-xs font-bold text-blue-700 hover:underline"
                  >
                    Load Learning Areas as Courses
                  </button>
                )}
              </div>

              {classCourses.length > 0 && (
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                  {classCourses.map((crs, idx) => (
                    <div
                      key={crs.id}
                      className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm"
                    >
                      <div className="min-w-0">
                        <span className="font-mono text-xs font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded mr-1.5">
                          {crs.code || `CRS-${idx + 1}`}
                        </span>
                        <strong className="text-slate-900 break-words">{crs.title}</strong>
                        {crs.hoursPerWeek && (
                          <span className="text-slate-500 ml-2 text-xs">({crs.hoursPerWeek})</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setClassCourses((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label={`Remove ${crs.title}`}
                        className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded-lg shrink-0 transition"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center pt-1">
                <input
                  type="text"
                  placeholder="Course Title (e.g. Scratch Coding)"
                  value={newCourseTitle}
                  onChange={(e) => setNewCourseTitle(e.target.value)}
                  className="w-full min-h-[44px] sm:col-span-5 px-2.5 py-2 bg-white border border-slate-300 rounded-xl text-sm outline-none"
                />
                <input
                  type="text"
                  placeholder="Code (CRS-01)"
                  value={newCourseCode}
                  onChange={(e) => setNewCourseCode(e.target.value.toUpperCase())}
                  className="w-full min-h-[44px] sm:col-span-2 px-2.5 py-2 bg-white border border-slate-300 rounded-xl text-sm font-mono outline-none"
                />
                <input
                  type="text"
                  placeholder="4 hrs/wk"
                  value={newCourseHours}
                  onChange={(e) => setNewCourseHours(e.target.value)}
                  className="w-full min-h-[44px] sm:col-span-3 px-2.5 py-2 bg-white border border-slate-300 rounded-xl text-sm outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddCourseToClassList}
                  disabled={!newCourseTitle.trim()}
                  className="w-full sm:w-auto min-h-[44px] sm:col-span-2 py-2 px-3 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-xl text-sm font-bold transition"
                >
                  + Add
                </button>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowClassModal(false)}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingClass}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm transition"
              >
                {savingClass ? 'Saving...' : editingClass ? 'Update Class' : 'Create Class'}
              </button>
            </div>
          </form>
        )}
      </ResponsiveModal>

      {/* CONFIRM DELETE LEVEL MODAL */}
      <ResponsiveModal
        open={Boolean(confirmDeleteLevel)}
        onClose={() => setConfirmDeleteLevel(null)}
        title="Delete Level?"
        icon={<Trash2 className="w-5 h-5" />}
        headerVariant="rose"
        maxWidthClass="max-w-sm"
      >
        {confirmDeleteLevel && (
          <div className="p-5 sm:p-6 space-y-4">
            <p className="text-sm text-slate-600">
              Delete <strong>{confirmDeleteLevel.name}</strong> and any classes inside it?
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteLevel(null)}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteLevel}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-rose-700 hover:bg-rose-800 text-white font-bold rounded-xl text-sm transition"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        )}
      </ResponsiveModal>

      {/* CONFIRM DELETE CLASS MODAL */}
      <ResponsiveModal
        open={Boolean(confirmDeleteClass)}
        onClose={() => setConfirmDeleteClass(null)}
        title="Delete Class?"
        icon={<Trash2 className="w-5 h-5" />}
        headerVariant="rose"
        maxWidthClass="max-w-sm"
      >
        {confirmDeleteClass && (
          <div className="p-5 sm:p-6 space-y-4">
            <p className="text-sm text-slate-600">
              Delete <strong>{confirmDeleteClass.name}</strong> ({confirmDeleteClass.code})?
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteClass(null)}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteClass}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-rose-700 hover:bg-rose-800 text-white font-bold rounded-xl text-sm transition"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        )}
      </ResponsiveModal>

      {/* CONFIRM DELETE COHORT MODAL */}
      <ResponsiveModal
        open={Boolean(confirmDeleteCohort)}
        onClose={() => {
          setConfirmDeleteCohort(null);
          setDeleteCohortRegisters(false);
        }}
        title="Delete Cohort Permanently?"
        icon={<Trash2 className="w-5 h-5" />}
        headerVariant="rose"
        maxWidthClass="max-w-md"
        closeDisabled={deletingCohort}
      >
        {confirmDeleteCohort && (() => {
          const cohortRegisterCount = registers.filter((r) =>
            doesRegisterBelongToCohort(r, confirmDeleteCohort)
          ).length;
          const cohortLearnerCount = allLearners.filter((l) =>
            isLearnerInCohort(l, confirmDeleteCohort)
          ).length;

          return (
            <div className="p-5 sm:p-6 space-y-4">
              <p className="text-sm text-slate-600">
                You are about to delete <strong>{confirmDeleteCohort.name}</strong> ({confirmDeleteCohort.code}).
              </p>

              <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-sm text-rose-900 space-y-1">
                <p className="font-bold">This will also remove:</p>
                <ul className="list-disc list-inside space-y-0.5 text-rose-800">
                  <li>
                    {cohortLevels.filter((l) => l.cohortId === confirmDeleteCohort.id).length} level(s) &amp;{' '}
                    {cohortClasses.filter((c) => c.cohortId === confirmDeleteCohort.id).length} class(es) inside this cohort
                  </li>
                  <li>
                    All weekly timetables and cohort enrollments ({cohortLearnerCount} learner(s) unassigned cleanly while keeping their constant Digital IDs)
                  </li>
                </ul>
                <p className="text-xs text-rose-700 pt-1">
                  {deleteCohortRegisters
                    ? `All ${cohortRegisterCount} attendance register entry(s) for this cohort will also be permanently deleted.`
                    : 'Historical attendance registers remain preserved unless you choose to delete them below.'}
                </p>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100/70 cursor-pointer transition">
                <input
                  type="checkbox"
                  checked={deleteCohortRegisters}
                  onChange={(e) => setDeleteCohortRegisters(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500 shrink-0"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  <strong className="text-slate-900">
                    Also permanently delete all {cohortRegisterCount} attendance register entries
                  </strong>{' '}
                  logged inside this cohort registry.
                </span>
              </label>

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deletingCohort}
                  onClick={() => {
                    setConfirmDeleteCohort(null);
                    setDeleteCohortRegisters(false);
                  }}
                  className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deletingCohort}
                  onClick={handleConfirmDeleteCohort}
                  className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm transition"
                >
                  {deletingCohort ? 'Deleting...' : 'Delete Cohort'}
                </button>
              </div>
            </div>
          );
        })()}
      </ResponsiveModal>

      {/* CONFIRM REMOVE LEARNER MODAL */}
      <ResponsiveModal
        open={Boolean(confirmRemoveLearner && selectedCohort)}
        onClose={() => setConfirmRemoveLearner(null)}
        title="Remove Learner from Cohort?"
        icon={<Trash2 className="w-5 h-5" />}
        headerVariant="rose"
        maxWidthClass="max-w-sm"
        closeDisabled={removingLearner}
      >
        {confirmRemoveLearner && selectedCohort && (
          <div className="p-5 sm:p-6 space-y-4">
            <p className="text-sm text-slate-600">
              Remove <strong>{confirmRemoveLearner.fullName}</strong> ({confirmRemoveLearner.learnerId}) from{' '}
              <strong>{selectedCohort.name}</strong>? Historical attendance logs remain preserved.
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmRemoveLearner(null)}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={removingLearner}
                onClick={handleConfirmRemoveLearner}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm transition"
              >
                {removingLearner ? 'Removing...' : 'Confirm Remove'}
              </button>
            </div>
          </div>
        )}
      </ResponsiveModal>

      {/* CLEAR / REMOVE ALL LEARNERS FROM COHORT MODAL */}
      <ResponsiveModal
        open={Boolean(showClearCohortLearnersModal && selectedCohort)}
        onClose={() => setShowClearCohortLearnersModal(false)}
        title="Remove / Clear Cohort Learners"
        icon={<UserMinus className="w-5 h-5" />}
        headerVariant="rose"
        maxWidthClass="max-w-md"
        closeDisabled={clearingCohortLearners}
      >
        {selectedCohort && (
          <div className="p-5 sm:p-6 space-y-4">
            <p className="text-sm text-slate-600">
              You are managing all <strong>{enrolledLearners.length}</strong> learner(s) enrolled inside{' '}
              <strong>{selectedCohort.name}</strong> ({selectedCohort.code}).
            </p>

            <div className="space-y-2.5">
              <label
                className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
                  clearCohortLearnersMode === 'remove'
                    ? 'bg-amber-50 border-amber-300'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="clearCohortLearnersMode"
                  checked={clearCohortLearnersMode === 'remove'}
                  onChange={() => setClearCohortLearnersMode('remove')}
                  className="mt-0.5 w-4 h-4 text-amber-600 focus:ring-amber-500"
                />
                <div className="text-xs text-slate-700 space-y-0.5">
                  <div className="font-bold text-slate-900">
                    Remove from {selectedCohort.code} Only (Recommended)
                  </div>
                  <p>
                    Unenrolls learners from this cohort while preserving their constant Digital IDs, attendance history, and April/August/other cohort memberships.
                  </p>
                </div>
              </label>

              <label
                className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
                  clearCohortLearnersMode === 'delete'
                    ? 'bg-rose-50 border-rose-300'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name="clearCohortLearnersMode"
                  checked={clearCohortLearnersMode === 'delete'}
                  onChange={() => setClearCohortLearnersMode('delete')}
                  className="mt-0.5 w-4 h-4 text-rose-600 focus:ring-rose-500"
                />
                <div className="text-xs text-slate-700 space-y-0.5">
                  <div className="font-bold text-rose-900">
                    Permanently Delete Learner Accounts &amp; Attendance Logs
                  </div>
                  <p className="text-rose-800">
                    Erases all {enrolledLearners.length} learner profiles, their constant Digital IDs, and their historical attendance records across all cohorts.
                  </p>
                </div>
              </label>
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={clearingCohortLearners}
                onClick={() => setShowClearCohortLearnersModal(false)}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearingCohortLearners || enrolledLearners.length === 0}
                onClick={handleConfirmClearCohortLearners}
                className={`w-full sm:w-auto min-h-[44px] py-2.5 px-4 disabled:opacity-50 text-white font-bold rounded-xl text-sm transition ${
                  clearCohortLearnersMode === 'delete'
                    ? 'bg-rose-700 hover:bg-rose-800'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {clearingCohortLearners
                  ? 'Processing...'
                  : clearCohortLearnersMode === 'delete'
                  ? `Delete All ${enrolledLearners.length} Learners`
                  : `Remove All ${enrolledLearners.length} from ${selectedCohort.code}`}
              </button>
            </div>
          </div>
        )}
      </ResponsiveModal>
    </div>
  );
};
