import React, { useState, useMemo, useEffect } from 'react';
import {
  Learner,
  Cohort,
  CohortLevel,
  CohortClass,
  DailyRegister,
  WeeklyTimetableEntry,
  CLASS_LEVEL_PRESETS,
  EDUCATION_LEVEL_BANDS,
  classifyEducationLevel,
} from '../../types';
import {
  sortCohortsChronologically,
  isLearnerInCohort,
  doesRegisterBelongToCohort,
} from '../../utils/cohortUtils';
import {
  parseLearnersExcel,
  downloadSampleLearnerTemplate,
  ParsedLearnerRow,
} from '../../services/excelService';
import {
  findMatchingExistingLearner,
  getConstantDigitalId,
  getLearnerCohortLabels,
  isCohortNovDec,
  normalizeDigitalIdLookup,
  areSchoolsSimilar,
  groupDuplicateSchools,
  resolveCanonicalSchoolName,
} from '../../utils/learnerMatchUtils';
import { normalizeGenderCategory } from '../../utils/weeklyReportSummaryUtils';
import {
  generatePrintableLoginSlipsPDF,
  generateSingleLoginSlipPDF,
} from '../../services/pdfReportGenerator';
import { useAuth } from '../../context/AuthContext';
import { teacherFetch } from '../../utils/authHeaders';
import { auth } from '../../services/firebase';
import {
  createLearnerDirect,
  bulkImportLearnersDirect,
  resetLearnerPasswordDirect,
  updateLearnerDirect,
  deleteLearnerDirect,
  removeOrDeleteLearnersInCohort,
  assignLearnersToCohorts,
  getWeeklyTimetable,
  invalidateLearnersCache,
} from '../../services/dataService';
import { SchoolLogo } from '../common/SchoolLogo';
import { DigitalIdCardModal } from '../common/DigitalIdCardModal';
import { ResponsiveModal } from '../common/ResponsiveUI';
import {
  UserPlus,
  Upload,
  Download,
  Printer,
  Search,
  KeyRound,
  ShieldCheck,
  CheckCircle,
  AlertCircle,
  X,
  FileSpreadsheet,
  Check,
  Layers,
  GraduationCap,
  CreditCard,
  BookOpen,
  CalendarDays,
  Pencil,
  Trash2,
  Users,
  UserMinus,
} from 'lucide-react';

interface LearnerManagementViewProps {
  learners: Learner[];
  cohorts: Cohort[];
  cohortLevels?: CohortLevel[];
  cohortClasses?: CohortClass[];
  registers?: DailyRegister[];
  onRefresh: () => Promise<void>;
  initialGradeFilter?: string;
  initialSchoolFilter?: string;
  initialCohortFilter?: string;
  initialGenderFilter?: string;
}

export const LearnerManagementView: React.FC<LearnerManagementViewProps> = ({
  learners,
  cohorts,
  cohortLevels = [],
  cohortClasses = [],
  registers = [],
  onRefresh,
  initialGradeFilter = 'all',
  initialSchoolFilter = 'all',
  initialCohortFilter = 'all',
  initialGenderFilter = 'all',
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [cohortFilter, setCohortFilter] = useState<string>(initialCohortFilter || 'all');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [schoolFilter, setSchoolFilter] = useState<string>(initialSchoolFilter || 'all');
  const [gradeFilter, setGradeFilter] = useState<string>(initialGradeFilter || 'all');
  const [genderFilter, setGenderFilter] = useState<string>(initialGenderFilter || 'all');

  const orderedCohorts = useMemo(() => sortCohortsChronologically(cohorts), [cohorts]);

  const novDecCohort = useMemo(
    () => orderedCohorts.find((c) => isCohortNovDec(c)) || null,
    [orderedCohorts]
  );

  const novDecRegistryCount = useMemo(() => {
    if (!novDecCohort) return 0;
    return learners.filter((l) => isLearnerInCohort(l, novDecCohort)).length;
  }, [learners, novDecCohort]);

  useEffect(() => {
    setGradeFilter(initialGradeFilter || 'all');
  }, [initialGradeFilter]);

  useEffect(() => {
    setSchoolFilter(initialSchoolFilter || 'all');
  }, [initialSchoolFilter]);

  useEffect(() => {
    setCohortFilter(initialCohortFilter || 'all');
    setClassFilter('all');
  }, [initialCohortFilter]);

  useEffect(() => {
    setGenderFilter(initialGenderFilter || 'all');
  }, [initialGenderFilter]);

  // Single Registration Modal
  const [showSingleModal, setShowSingleModal] = useState(false);
  const [singleName, setSingleName] = useState('');
  const [singleSchoolName, setSingleSchoolName] = useState('Sangurur Comprehensive School');
  const [singleGrade, setSingleGrade] = useState('Grade 7');
  const [singleCohortId, setSingleCohortId] = useState(novDecCohort?.id || orderedCohorts[0]?.id || '');
  const [singleAdditionalCohortIds, setSingleAdditionalCohortIds] = useState<string[]>([]);
  const [singleClassId, setSingleClassId] = useState('');
  const [singleClassTimetable, setSingleClassTimetable] = useState<WeeklyTimetableEntry[]>([]);
  const [singleGender, setSingleGender] = useState<'male' | 'female' | 'other'>('male');
  const [singleAge, setSingleAge] = useState<number | ''>(13);
  const [singleGuardian, setSingleGuardian] = useState('');
  const [singleCustomId, setSingleCustomId] = useState('');
  const [submittingSingle, setSubmittingSingle] = useState(false);
  const [singleError, setSingleError] = useState<string | null>(null);

  // Bulk Import Modal
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkCohortId, setBulkCohortId] = useState(novDecCohort?.id || orderedCohorts[0]?.id || '');
  const [bulkClassId, setBulkClassId] = useState('');
  const [bulkClassTimetable, setBulkClassTimetable] = useState<WeeklyTimetableEntry[]>([]);
  const [rawParsedRows, setRawParsedRows] = useState<ParsedLearnerRow[]>([]);
  const [bulkFile, setBulkFile] = useState<File | null>(null);
  const [bulkParsing, setBulkParsing] = useState(false);
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkSuccessMessage, setBulkSuccessMessage] = useState<string | null>(null);
  const [bulkCreatedLearners, setBulkCreatedLearners] = useState<Learner[]>([]);

  useEffect(() => {
    if (!bulkCohortId && (novDecCohort?.id || orderedCohorts[0]?.id)) {
      setBulkCohortId(novDecCohort?.id || orderedCohorts[0]?.id || '');
    }
  }, [bulkCohortId, novDecCohort, orderedCohorts]);

  useEffect(() => {
    if (!singleCohortId && (novDecCohort?.id || orderedCohorts[0]?.id)) {
      setSingleCohortId(novDecCohort?.id || orderedCohorts[0]?.id || '');
    }
  }, [singleCohortId, novDecCohort, orderedCohorts]);

  const { teacherProfile, teacherToken } = useAuth();

  // Password Reset, Edit & Delete Confirmation Modals
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [confirmResetTarget, setConfirmResetTarget] = useState<Learner | null>(null);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const [resetSuccessModal, setResetSuccessModal] = useState<{
    learner: Learner;
    learnerName: string;
    digitalId: string;
    newInitialPassword: string;
    cohortName: string;
  } | null>(null);

  // Edit Student Details Modal state
  const [editingLearner, setEditingLearner] = useState<Learner | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editSchoolName, setEditSchoolName] = useState('Sangurur Comprehensive School');
  const [editGrade, setEditGrade] = useState('Grade 7');
  const [editCohortId, setEditCohortId] = useState('');
  const [editCohortIds, setEditCohortIds] = useState<string[]>([]);
  const [editClassId, setEditClassId] = useState('');
  const [editGender, setEditGender] = useState<'male' | 'female' | 'other' | 'prefer_not_to_say' | ''>('male');
  const [editAge, setEditAge] = useState<number | ''>('');
  const [editGuardian, setEditGuardian] = useState('');
  const [editStatus, setEditStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Delete Student Confirmation Modal state
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<Learner | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Multi-select & Cohort Learner Removal/Deletion state
  const [selectedLearnerIds, setSelectedLearnerIds] = useState<string[]>([]);
  const [batchCohortActionModal, setBatchCohortActionModal] = useState<{
    cohort: Cohort | null;
    learnerIds: string[];
    mode: 'remove' | 'delete';
    label: string;
  } | null>(null);
  const [processingBatchCohortAction, setProcessingBatchCohortAction] = useState(false);

  // Assign Learner(s) to Various Cohorts Modal state
  const [cohortAssignModal, setCohortAssignModal] = useState<{
    learners: Learner[];
    mode: 'add' | 'sync';
  } | null>(null);
  const [assignModalCohortIds, setAssignModalCohortIds] = useState<string[]>([]);
  const [assignModalClassId, setAssignModalClassId] = useState<string>('');
  const [assigningCohorts, setAssigningCohorts] = useState(false);
  const [assignCohortsError, setAssignCohortsError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedLearnerIds([]);
  }, [cohortFilter, classFilter]);

  // Newly Created Learner Slip Modal
  const [newlyCreatedSlip, setNewlyCreatedSlip] = useState<{
    learner: Learner;
    cohortName: string;
    className?: string;
    levelName?: string;
    initialPassword: string;
    reusedExisting?: boolean;
  } | null>(null);

  // Digital Learner ID Card Modal
  const [idCardTarget, setIdCardTarget] = useState<{
    learner: Learner;
    cohortName: string;
  } | null>(null);

  // Stored password mapping for newly created learners
  const [newPasswordMap, setNewPasswordMap] = useState<Record<string, string>>({});

  const schoolClusters = useMemo(() => groupDuplicateSchools(learners), [learners]);

  const distinctSchools = useMemo(() => {
    const names = schoolClusters.map((c) => c.canonicalName);
    if (!names.some((n) => areSchoolsSimilar(n, 'Sangurur Comprehensive School'))) {
      names.push('Sangurur Comprehensive School');
    }
    return names.sort((a, b) => a.localeCompare(b));
  }, [schoolClusters]);

  const canonicalSchoolByLearnerId = useMemo(() => {
    const map = new Map<string, string>();
    for (const cluster of schoolClusters) {
      for (const v of cluster.variants) {
        for (const lid of v.learnerIds) {
          map.set(lid, cluster.canonicalName);
        }
      }
    }
    return map;
  }, [schoolClusters]);

  const editCohortClasses = useMemo(
    () => cohortClasses.filter((c) => c.cohortId === editCohortId),
    [cohortClasses, editCohortId]
  );

  const selectedEditClass = useMemo(
    () => editCohortClasses.find((c) => c.id === editClassId) || null,
    [editCohortClasses, editClassId]
  );

  const singleCohortClasses = useMemo(
    () => cohortClasses.filter((c) => c.cohortId === singleCohortId),
    [cohortClasses, singleCohortId]
  );

  const selectedSingleClass = useMemo(
    () => singleCohortClasses.find((c) => c.id === singleClassId) || null,
    [singleCohortClasses, singleClassId]
  );

  const bulkCohortClasses = useMemo(
    () => cohortClasses.filter((c) => c.cohortId === bulkCohortId),
    [cohortClasses, bulkCohortId]
  );

  const selectedBulkClass = useMemo(
    () => bulkCohortClasses.find((c) => c.id === bulkClassId) || null,
    [bulkCohortClasses, bulkClassId]
  );

  const filterBarClasses = useMemo(
    () =>
      cohortFilter === 'all'
        ? cohortClasses
        : cohortClasses.filter((c) => c.cohortId === cohortFilter),
    [cohortClasses, cohortFilter]
  );

  useEffect(() => {
    if (!showSingleModal) return;
    if (singleCohortClasses.length === 0) {
      setSingleClassId('');
      return;
    }
    if (!singleCohortClasses.some((c) => c.id === singleClassId)) {
      const firstCls = singleCohortClasses[0];
      setSingleClassId(firstCls.id);
      const preset = CLASS_LEVEL_PRESETS.find((p) =>
        firstCls.name.toLowerCase().includes(p.name.toLowerCase())
      );
      if (preset) setSingleGrade(preset.defaultGrade);
    }
  }, [showSingleModal, singleCohortId, singleCohortClasses, singleClassId]);

  useEffect(() => {
    if (!showBulkModal) return;
    if (bulkCohortClasses.length === 0) {
      setBulkClassId('');
      return;
    }
    if (!bulkCohortClasses.some((c) => c.id === bulkClassId)) {
      setBulkClassId(bulkCohortClasses[0].id);
    }
  }, [showBulkModal, bulkCohortId, bulkCohortClasses, bulkClassId]);

  useEffect(() => {
    if (!showSingleModal || !singleCohortId) return;
    let cancelled = false;
    getWeeklyTimetable(singleCohortId, singleClassId || undefined)
      .then((entries) => {
        if (!cancelled) setSingleClassTimetable(entries);
      })
      .catch(() => {
        if (!cancelled) setSingleClassTimetable([]);
      });
    return () => {
      cancelled = true;
    };
  }, [showSingleModal, singleCohortId, singleClassId]);

  useEffect(() => {
    if (!showBulkModal || !bulkCohortId) return;
    let cancelled = false;
    getWeeklyTimetable(bulkCohortId, bulkClassId || undefined)
      .then((entries) => {
        if (!cancelled) setBulkClassTimetable(entries);
      })
      .catch(() => {
        if (!cancelled) setBulkClassTimetable([]);
      });
    return () => {
      cancelled = true;
    };
  }, [showBulkModal, bulkCohortId, bulkClassId]);

  const activeCohortRegistry = useMemo(
    () => (cohortFilter === 'all' ? null : orderedCohorts.find((c) => c.id === cohortFilter) || null),
    [cohortFilter, orderedCohorts]
  );

  const activeCohortAttendedCount = useMemo(() => {
    if (!activeCohortRegistry) return 0;
    const attendedIds = new Set<string>();
    registers.forEach((r) => {
      if (
        doesRegisterBelongToCohort(r, activeCohortRegistry) &&
        (r.status === 'present' || r.status === 'late')
      ) {
        attendedIds.add(r.learnerDocId || r.learnerId);
      }
    });
    return attendedIds.size;
  }, [activeCohortRegistry, registers]);

  // Filter learners
  const filteredLearners = learners.filter((lr) => {
    const lrSchool =
      canonicalSchoolByLearnerId.get(lr.id) ||
      resolveCanonicalSchoolName(lr.schoolName, distinctSchools);
    const lrRawSchool = (lr.schoolName || 'Sangurur Comprehensive School').trim().replace(/\s+/g, ' ');
    const assignedCohort = cohorts.find((c) => isLearnerInCohort(lr, c));
    const lrTier = classifyEducationLevel(lr.grade, assignedCohort?.learningLevel);
    const matchesSearch =
      lr.fullName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      lr.learnerId.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (lr.digitalId && lr.digitalId.toLowerCase().includes(searchTerm.toLowerCase())) ||
      lr.username.toLowerCase().includes(searchTerm.toLowerCase()) ||
      lrSchool.toLowerCase().includes(searchTerm.toLowerCase()) ||
      lrRawSchool.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (lr.grade && lr.grade.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (lr.className && lr.className.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (lr.levelName && lr.levelName.toLowerCase().includes(searchTerm.toLowerCase()));
    const matchesCohort =
      cohortFilter === 'all' ||
      (activeCohortRegistry
        ? isLearnerInCohort(lr, activeCohortRegistry)
        : (lr.assignedCohortIds || []).includes(cohortFilter));
    const matchesClass =
      classFilter === 'all' ||
      lr.classId === classFilter ||
      (lr.assignedClassIds || []).includes(classFilter);
    const matchesSchool =
      schoolFilter === 'all' ||
      lrSchool.toLowerCase() === schoolFilter.trim().replace(/\s+/g, ' ').toLowerCase() ||
      areSchoolsSimilar(lrRawSchool, schoolFilter);
    const matchesGrade =
      gradeFilter === 'all' ||
      (gradeFilter.startsWith('level:')
        ? lrTier === gradeFilter.replace('level:', '')
        : (lr.grade || '').toLowerCase() === gradeFilter.toLowerCase());
    const lrGenderCat = normalizeGenderCategory(lr.gender);
    const matchesGender =
      genderFilter === 'all' ||
      (genderFilter === 'other'
        ? lrGenderCat === 'other' || lrGenderCat === 'unspecified'
        : lrGenderCat === genderFilter);
    return matchesSearch && matchesCohort && matchesClass && matchesSchool && matchesGrade && matchesGender;
  });

  // Handle Single Learner Submission
  const handleSingleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingSingle(true);
    setSingleError(null);

    const chosenClass = selectedSingleClass;
    const chosenLevel = chosenClass
      ? cohortLevels.find((l) => l.id === chosenClass.levelId)
      : undefined;

    const targetCohortIds = Array.from(
      new Set([singleCohortId, ...singleAdditionalCohortIds.filter((id) => id && id !== singleCohortId)])
    ).slice(0, 20);

    try {
      let createdLearner: Learner;
      let usedFallback = false;
      try {
        const res = await teacherFetch('/api/learners/create', teacherToken, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName: singleName,
            schoolName: singleSchoolName.trim() || 'Sangurur Comprehensive School',
            grade: singleGrade,
            cohortId: singleCohortId,
            assignedCohortIds: targetCohortIds,
            levelId: chosenClass?.levelId || chosenLevel?.id,
            levelName: chosenClass?.levelName || chosenLevel?.name,
            classId: chosenClass?.id,
            className: chosenClass?.name,
            gender: singleGender,
            age: singleAge || undefined,
            guardianContact: singleGuardian,
            customDigitalId: singleCustomId || undefined,
            teacherId: teacherProfile?.uid || 'teacher_staff',
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (res.ok && data.learner) {
          createdLearner = data.learner;
        } else if (
          (res.status === 503 ||
            data?.code === 'MISSING_ADMIN_SDK' ||
            data?.code === 'MISSING_SERVICE_ACCOUNT_JSON' ||
            data?.code === 'FIREBASE_ADMIN_AUTH_FAILED') &&
          auth.currentUser
        ) {
          usedFallback = true;
          createdLearner = await createLearnerDirect({
            fullName: singleName,
            schoolName: singleSchoolName.trim() || 'Sangurur Comprehensive School',
            grade: singleGrade,
            cohortId: singleCohortId,
            assignedCohortIds: targetCohortIds,
            levelId: chosenClass?.levelId || chosenLevel?.id,
            levelName: chosenClass?.levelName || chosenLevel?.name,
            classId: chosenClass?.id,
            className: chosenClass?.name,
            gender: singleGender,
            age: singleAge || undefined,
            guardianContact: singleGuardian,
            customDigitalId: singleCustomId || undefined,
            teacherId: teacherProfile?.uid || auth.currentUser.uid,
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
            teacherRole: teacherProfile?.role,
          });
        } else {
          throw new Error(data.error || 'Failed to create learner');
        }
      } catch (apiErr: any) {
        if (!usedFallback && apiErr instanceof TypeError && auth.currentUser) {
          createdLearner = await createLearnerDirect({
            fullName: singleName,
            schoolName: singleSchoolName.trim() || 'Sangurur Comprehensive School',
            grade: singleGrade,
            cohortId: singleCohortId,
            assignedCohortIds: targetCohortIds,
            levelId: chosenClass?.levelId || chosenLevel?.id,
            levelName: chosenClass?.levelName || chosenLevel?.name,
            classId: chosenClass?.id,
            className: chosenClass?.name,
            gender: singleGender,
            age: singleAge || undefined,
            guardianContact: singleGuardian,
            customDigitalId: singleCustomId || undefined,
            teacherId: teacherProfile?.uid || auth.currentUser.uid,
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
            teacherRole: teacherProfile?.role,
          });
        } else {
          throw apiErr;
        }
      }

      const enrolledCohortLabels = targetCohortIds
        .map((cid) => cohorts.find((c) => c.id === cid))
        .filter((c): c is Cohort => Boolean(c))
        .map((c) => `${c.name} (${c.code})`);
      const cohortName =
        enrolledCohortLabels.length > 0 ? enrolledCohortLabels.join(', ') : 'Class Cohort';
      const isReusedExisting = Boolean(createdLearner.reusedExisting);
      const effectiveInitialPassword = isReusedExisting
        ? 'Existing password retained'
        : createdLearner.initialPassword || '123456789';

      if (!isReusedExisting) {
        setNewPasswordMap((prev) => ({
          ...prev,
          [createdLearner.id]: effectiveInitialPassword,
        }));
      }

      setNewlyCreatedSlip({
        learner: createdLearner,
        cohortName,
        className: createdLearner.className || chosenClass?.name,
        levelName: createdLearner.levelName || chosenClass?.levelName,
        initialPassword: effectiveInitialPassword,
        reusedExisting: isReusedExisting,
      });

      invalidateLearnersCache();
      await onRefresh();
      setShowSingleModal(false);
      setSingleName('');
      setSingleGuardian('');
      setSingleCustomId('');
      setSingleAdditionalCohortIds([]);
    } catch (err: any) {
      setSingleError(err.message || 'Error registering learner');
    } finally {
      setSubmittingSingle(false);
    }
  };

  // Reactive match preview for Single Learner Modal
  const singleMatchPreview = useMemo(() => {
    if (!showSingleModal) return null;
    const trimmedName = singleName.trim();
    const trimmedId = singleCustomId.trim();
    if (trimmedName.length < 3 && !trimmedId) return null;
    return findMatchingExistingLearner({
      incoming: {
        fullName: trimmedName,
        digitalId: normalizeDigitalIdLookup(trimmedId) || undefined,
        schoolName: singleSchoolName.trim() || undefined,
        grade: singleGrade || undefined,
        guardianContact: singleGuardian.trim() || undefined,
      },
      existingLearners: learners,
      cohorts,
      targetCohortId: singleCohortId,
    });
  }, [
    showSingleModal,
    singleName,
    singleCustomId,
    singleSchoolName,
    singleGrade,
    singleGuardian,
    learners,
    cohorts,
    singleCohortId,
  ]);

  // Reactive preview matching for Bulk Upload (Target Cohort -> Nov/Dec Bootcamp Registry -> April/August -> Other Cohorts)
  const parsedRows = useMemo(() => {
    const workingLearners = learners.map((l) => ({
      ...l,
      assignedCohortIds: [...(l.assignedCohortIds || [])],
    }));

    return rawParsedRows.map((row) => {
      const errors = [...row.errors];
      if (!row.isValid) {
        return {
          ...row,
          errors,
          isValid: false,
          actionKind: 'error' as const,
          matchedDigitalId: row.digitalId || row.learnerId || '',
          actionLabel: errors[0] || 'Invalid row',
          matchedCohortLabels: [] as string[],
          inNovDecRegistry: false,
        };
      }

      const explicitId = normalizeDigitalIdLookup(row.digitalId || row.learnerId || '');
      const match = findMatchingExistingLearner({
        incoming: {
          fullName: row.fullName,
          digitalId: explicitId || undefined,
          username: row.username,
          schoolName: row.schoolName,
          grade: row.grade,
          guardianContact: row.guardianContact,
        },
        existingLearners: workingLearners,
        cohorts,
        targetCohortId: bulkCohortId,
      });

      if (match.idConflict && match.matchedLearner) {
        errors.push(
          `Digital ID '${explicitId}' belongs to '${match.matchedLearner.fullName}'`
        );
        return {
          ...row,
          errors,
          isValid: false,
          actionKind: 'error' as const,
          matchedDigitalId: explicitId,
          actionLabel: errors[0],
          matchedCohortLabels: match.matchedCohortLabels,
          inNovDecRegistry: match.inNovDecRegistry,
        };
      }

      if (match.matchedLearner) {
        const constantId = getConstantDigitalId(match.matchedLearner);
        if (
          bulkCohortId &&
          !match.matchedLearner.assignedCohortIds.includes(bulkCohortId)
        ) {
          match.matchedLearner.assignedCohortIds.push(bulkCohortId);
        }

        const isInTarget =
          match.matchReason === 'id_in_target_cohort' ||
          match.matchReason === 'name_in_target_cohort';
        const isAprilAug = match.matchReason === 'name_in_april_august';
        const inNovDec = match.inNovDecRegistry;

        const actionLabel = inNovDec
          ? isInTarget
            ? `Present in Nov/Dec Registry — Keep ${constantId} (No new ID)`
            : `In Nov/Dec Registry — Add to cohort & keep ${constantId}`
          : isInTarget
          ? `Present in target cohort — Keep ${constantId} (No new ID)`
          : isAprilAug
          ? `Found in April/August — Add to cohort & keep ${constantId}`
          : `Existing learner — Add to cohort & keep ${constantId}`;

        return {
          ...row,
          errors,
          isValid: true,
          actionKind: isInTarget ? ('update_target' as const) : ('enroll_existing' as const),
          matchedDigitalId: constantId,
          actionLabel,
          matchedCohortLabels: match.matchedCohortLabels,
          inNovDecRegistry: inNovDec,
        };
      }

      // Track newly queued learner in-memory so duplicate rows in same file don't get 2 IDs
      workingLearners.push({
        id: `pending_${row.fullName}`,
        fullName: row.fullName,
        digitalId: explicitId || '',
        learnerId: explicitId || '',
        username: explicitId || '',
        schoolName: row.schoolName || 'Sangurur Comprehensive School',
        grade: row.grade || undefined,
        guardianContact: row.guardianContact || undefined,
        assignedCohortIds: bulkCohortId ? [bulkCohortId] : [],
        mustChangePassword: true,
        isFirstLogin: true,
        status: 'ACTIVE',
        active: true,
        createdAt: '',
      });

      return {
        ...row,
        errors,
        isValid: true,
        actionKind: 'create' as const,
        matchedDigitalId: explicitId || 'Auto-Provision',
        actionLabel: explicitId
          ? `Not in Nov/Dec Registry — Use ID ${explicitId}`
          : 'Not in Nov/Dec Registry — Auto Digital ID',
        matchedCohortLabels: [] as string[],
        inNovDecRegistry: false,
      };
    });
  }, [rawParsedRows, learners, cohorts, bulkCohortId, novDecCohort]);

  const bulkPreviewCounts = useMemo(() => {
    let createCount = 0;
    let updateCount = 0;
    let inNovDecCount = 0;
    let inOtherCohortsCount = 0;
    let errorCount = 0;
    parsedRows.forEach((r) => {
      if (!r.isValid) errorCount += 1;
      else if (r.actionKind === 'create') createCount += 1;
      else {
        updateCount += 1;
        if (r.inNovDecRegistry) inNovDecCount += 1;
        else inOtherCohortsCount += 1;
      }
    });
    return {
      createCount,
      updateCount,
      inNovDecCount,
      inOtherCohortsCount,
      errorCount,
      validCount: createCount + updateCount,
    };
  }, [parsedRows]);

  // Handle File Upload for Bulk Import
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setBulkFile(file);
    setBulkParsing(true);
    setBulkError(null);
    setBulkSuccessMessage(null);
    setBulkCreatedLearners([]);

    try {
      const rows = await parseLearnersExcel(file);
      setRawParsedRows(rows);
    } catch {
      setBulkError('Failed to parse file. Please upload a valid .xlsx or .csv template.');
    } finally {
      setBulkParsing(false);
    }
  };

  // Submit Bulk Import
  const handleBulkSubmit = async () => {
    const validRows = parsedRows.filter((r) => r.isValid);
    if (validRows.length === 0) {
      setBulkError('No valid rows to import.');
      return;
    }

    setBulkSubmitting(true);
    setBulkError(null);

    const chosenBulkClass = selectedBulkClass;
    const chosenBulkLevel = chosenBulkClass
      ? cohortLevels.find((l) => l.id === chosenBulkClass.levelId)
      : undefined;

    try {
      let data: {
        createdCount: number;
        updatedCount?: number;
        novDecMatchedCount?: number;
        learners: Learner[];
        errors?: string[];
      };
      let usedFallback = false;
      try {
        const res = await teacherFetch('/api/learners/bulk-import', teacherToken, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cohortId: bulkCohortId,
            levelId: chosenBulkClass?.levelId || chosenBulkLevel?.id,
            levelName: chosenBulkClass?.levelName || chosenBulkLevel?.name,
            classId: chosenBulkClass?.id,
            className: chosenBulkClass?.name,
            learners: validRows,
            teacherId: teacherProfile?.uid || 'teacher_staff',
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
          }),
        });

        const json = await res.json().catch(() => ({}));
        if (res.ok) {
          data = json;
        } else if (
          (res.status === 503 ||
            json?.code === 'MISSING_ADMIN_SDK' ||
            json?.code === 'MISSING_SERVICE_ACCOUNT_JSON' ||
            json?.code === 'FIREBASE_ADMIN_AUTH_FAILED') &&
          auth.currentUser
        ) {
          usedFallback = true;
          data = await bulkImportLearnersDirect({
            cohortId: bulkCohortId,
            levelId: chosenBulkClass?.levelId || chosenBulkLevel?.id,
            levelName: chosenBulkClass?.levelName || chosenBulkLevel?.name,
            classId: chosenBulkClass?.id,
            className: chosenBulkClass?.name,
            learners: validRows,
            teacherId: teacherProfile?.uid || auth.currentUser.uid,
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
            teacherRole: teacherProfile?.role,
          });
        } else {
          throw new Error(json.error || 'Failed to import learners');
        }
      } catch (apiErr: any) {
        if (!usedFallback && apiErr instanceof TypeError && auth.currentUser) {
          data = await bulkImportLearnersDirect({
            cohortId: bulkCohortId,
            levelId: chosenBulkClass?.levelId || chosenBulkLevel?.id,
            levelName: chosenBulkClass?.levelName || chosenBulkLevel?.name,
            classId: chosenBulkClass?.id,
            className: chosenBulkClass?.name,
            learners: validRows,
            teacherId: teacherProfile?.uid || auth.currentUser.uid,
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
            teacherRole: teacherProfile?.role,
          });
        } else {
          throw apiErr;
        }
      }

      const pwdMap: Record<string, string> = { ...newPasswordMap };
      const newlyProvisionedOnly: Learner[] = [];
      (data.learners || []).forEach((lr: Learner) => {
        if (lr.initialPassword) {
          pwdMap[lr.id] = lr.initialPassword;
          newlyProvisionedOnly.push(lr);
        }
      });
      setNewPasswordMap(pwdMap);
      setBulkCreatedLearners(newlyProvisionedOnly);

      const createdNum = Number(data.createdCount || 0);
      const updatedNum = Number(data.updatedCount || 0);
      const novDecMatchedNum = Number(data.novDecMatchedCount || 0);

      invalidateLearnersCache();
      await onRefresh();
      const summaryParts: string[] = [];
      if (createdNum > 0) {
        summaryParts.push(
          `${createdNum} new learner${createdNum === 1 ? '' : 's'} provisioned with sequential Digital IDs (default password: 123456789)`
        );
      }
      if (updatedNum > 0) {
        const novDecSuffix =
          novDecMatchedNum > 0 ? ` (${novDecMatchedNum} verified in Nov/Dec Bootcamp registry)` : '';
        summaryParts.push(
          `${updatedNum} returning learner${updatedNum === 1 ? '' : 's'} updated automatically with their constant Digital ID preserved${novDecSuffix}`
        );
      }
      setBulkSuccessMessage(
        summaryParts.length > 0
          ? `Import complete: ${summaryParts.join(' and ')}.`
          : 'Import completed.'
      );
      if (data.errors && data.errors.length > 0) {
        setBulkError(data.errors.join(' | '));
      }
      setRawParsedRows([]);
      setBulkFile(null);
    } catch (err: any) {
      setBulkError(err.message || 'Import error');
    } finally {
      setBulkSubmitting(false);
    }
  };

  // Confirmed Reset Learner Password
  const executeResetPassword = async (learner: Learner) => {
    setResettingId(learner.id);
    setActionError(null);
    try {
      let data: { digitalId?: string; initialPassword?: string };
      let usedFallback = false;
      try {
        const res = await teacherFetch('/api/learners/reset-password', teacherToken, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            learnerId: learner.id,
            teacherId: teacherProfile?.uid || 'teacher_staff',
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (res.ok) {
          data = json;
        } else if (
          (res.status === 503 ||
            json?.code === 'MISSING_ADMIN_SDK' ||
            json?.code === 'MISSING_SERVICE_ACCOUNT_JSON' ||
            json?.code === 'FIREBASE_ADMIN_AUTH_FAILED') &&
          auth.currentUser
        ) {
          usedFallback = true;
          data = await resetLearnerPasswordDirect({
            learnerId: learner.id,
            teacherId: teacherProfile?.uid || auth.currentUser.uid,
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
            teacherRole: teacherProfile?.role,
          });
        } else {
          throw new Error(json.error || 'Failed to reset password');
        }
      } catch (apiErr: any) {
        if (!usedFallback && apiErr instanceof TypeError && auth.currentUser) {
          data = await resetLearnerPasswordDirect({
            learnerId: learner.id,
            teacherId: teacherProfile?.uid || auth.currentUser.uid,
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
            teacherRole: teacherProfile?.role,
          });
        } else {
          throw apiErr;
        }
      }

      const assignedCohort = cohorts.find((c) => (learner.assignedCohortIds || []).includes(c.id));
      const cohortName = assignedCohort ? `${assignedCohort.name} (${assignedCohort.code})` : 'Class Cohort';

      setNewPasswordMap((prev) => ({
        ...prev,
        [learner.id]: data.initialPassword || '123456789',
      }));

      setConfirmResetTarget(null);
      setResetSuccessModal({
        learner,
        learnerName: learner.fullName,
        digitalId: data.digitalId || learner.digitalId || learner.learnerId,
        newInitialPassword: data.initialPassword || '123456789',
        cohortName,
      });

      invalidateLearnersCache();
      await onRefresh();
    } catch (err: any) {
      setActionError(err.message || 'Error resetting password');
      setConfirmResetTarget(null);
    } finally {
      setResettingId(null);
    }
  };

  // Open Edit Student Details Modal
  const openEditModal = (learner: Learner) => {
    const existingAssigned = Array.isArray(learner.assignedCohortIds)
      ? learner.assignedCohortIds.filter(Boolean)
      : [];
    const primaryCohortId = existingAssigned[0] || cohorts[0]?.id || '';
    const classesForCohort = cohortClasses.filter((c) => c.cohortId === primaryCohortId);
    const matchedClassId =
      learner.classId && classesForCohort.some((c) => c.id === learner.classId)
        ? learner.classId
        : learner.assignedClassIds?.[0] && classesForCohort.some((c) => c.id === learner.assignedClassIds?.[0])
        ? learner.assignedClassIds[0]
        : '';

    setEditingLearner(learner);
    setEditFullName(learner.fullName || '');
    setEditSchoolName(learner.schoolName || 'Sangurur Comprehensive School');
    setEditGrade(learner.grade || 'Grade 7');
    setEditCohortId(primaryCohortId);
    setEditCohortIds(
      existingAssigned.length > 0 ? existingAssigned : primaryCohortId ? [primaryCohortId] : []
    );
    setEditClassId(matchedClassId);
    setEditGender(learner.gender || '');
    setEditAge(learner.age ?? '');
    setEditGuardian(learner.guardianContact || '');
    setEditStatus(learner.status === 'INACTIVE' || learner.active === false ? 'INACTIVE' : 'ACTIVE');
    setEditError(null);
  };

  // Save Edited Student Details
  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLearner) return;
    setSavingEdit(true);
    setEditError(null);
    setActionError(null);
    setActionSuccess(null);

    const chosenClass = selectedEditClass;
    const chosenLevel = chosenClass
      ? cohortLevels.find((l) => l.id === chosenClass.levelId)
      : undefined;
    const mergedCohortIds = Array.from(
      new Set([...(editCohortId ? [editCohortId] : []), ...editCohortIds])
    );

    try {
      let usedFallback = false;
      try {
        const res = await teacherFetch('/api/learners/update', teacherToken, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            learnerId: editingLearner.id,
            fullName: editFullName.trim(),
            schoolName: editSchoolName.trim() || 'Sangurur Comprehensive School',
            grade: editGrade.trim(),
            cohortId: editCohortId || undefined,
            assignedCohortIds: mergedCohortIds,
            levelId: chosenClass?.levelId || chosenLevel?.id || undefined,
            levelName: chosenClass?.levelName || chosenLevel?.name || undefined,
            classId: chosenClass?.id || undefined,
            className: chosenClass?.name || undefined,
            gender: editGender || null,
            age: editAge === '' ? null : Number(editAge),
            guardianContact: editGuardian.trim() || null,
            status: editStatus,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (res.ok && json.learner) {
          // updated via backend
        } else if (
          (res.status === 503 ||
            json?.code === 'MISSING_ADMIN_SDK' ||
            json?.code === 'MISSING_SERVICE_ACCOUNT_JSON' ||
            json?.code === 'FIREBASE_ADMIN_AUTH_FAILED') &&
          auth.currentUser
        ) {
          usedFallback = true;
          await updateLearnerDirect({
            learnerId: editingLearner.id,
            fullName: editFullName.trim(),
            schoolName: editSchoolName.trim() || 'Sangurur Comprehensive School',
            grade: editGrade.trim(),
            cohortId: editCohortId || undefined,
            assignedCohortIds: mergedCohortIds,
            levelId: chosenClass?.levelId || chosenLevel?.id || undefined,
            levelName: chosenClass?.levelName || chosenLevel?.name || undefined,
            classId: chosenClass?.id || undefined,
            className: chosenClass?.name || undefined,
            gender: editGender || '',
            age: editAge === '' ? null : Number(editAge),
            guardianContact: editGuardian.trim() || undefined,
            status: editStatus,
            teacherId: teacherProfile?.uid || auth.currentUser.uid,
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
            teacherRole: teacherProfile?.role,
          });
        } else {
          throw new Error(json.error || 'Failed to update student details');
        }
      } catch (apiErr: any) {
        if (!usedFallback && apiErr instanceof TypeError && auth.currentUser) {
          await updateLearnerDirect({
            learnerId: editingLearner.id,
            fullName: editFullName.trim(),
            schoolName: editSchoolName.trim() || 'Sangurur Comprehensive School',
            grade: editGrade.trim(),
            cohortId: editCohortId || undefined,
            assignedCohortIds: mergedCohortIds,
            levelId: chosenClass?.levelId || chosenLevel?.id || undefined,
            levelName: chosenClass?.levelName || chosenLevel?.name || undefined,
            classId: chosenClass?.id || undefined,
            className: chosenClass?.name || undefined,
            gender: editGender || '',
            age: editAge === '' ? null : Number(editAge),
            guardianContact: editGuardian.trim() || undefined,
            status: editStatus,
            teacherId: teacherProfile?.uid || auth.currentUser.uid,
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
            teacherRole: teacherProfile?.role,
          });
        } else {
          throw apiErr;
        }
      }

      const updatedName = editFullName.trim();
      setEditingLearner(null);
      setActionSuccess(`Student details updated for ${updatedName}.`);
      invalidateLearnersCache();
      await onRefresh();
    } catch (err: any) {
      setEditError(err.message || 'Error updating student details');
    } finally {
      setSavingEdit(false);
    }
  };

  // Confirmed Delete Student Record
  const executeDeleteLearner = async (learner: Learner) => {
    setDeletingId(learner.id);
    setActionError(null);
    setActionSuccess(null);
    try {
      let usedFallback = false;
      try {
        const res = await teacherFetch('/api/learners/delete', teacherToken, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ learnerId: learner.id }),
        });
        const json = await res.json().catch(() => ({}));
        if (res.ok) {
          // deleted via backend
        } else if (
          (res.status === 503 ||
            json?.code === 'MISSING_ADMIN_SDK' ||
            json?.code === 'MISSING_SERVICE_ACCOUNT_JSON' ||
            json?.code === 'FIREBASE_ADMIN_AUTH_FAILED') &&
          auth.currentUser
        ) {
          usedFallback = true;
          await deleteLearnerDirect({
            learnerId: learner.id,
            teacherId: teacherProfile?.uid || auth.currentUser.uid,
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
            teacherRole: teacherProfile?.role,
          });
        } else {
          throw new Error(json.error || 'Failed to delete student record');
        }
      } catch (apiErr: any) {
        if (!usedFallback && apiErr instanceof TypeError && auth.currentUser) {
          await deleteLearnerDirect({
            learnerId: learner.id,
            teacherId: teacherProfile?.uid || auth.currentUser.uid,
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
            teacherRole: teacherProfile?.role,
          });
        } else {
          throw apiErr;
        }
      }

      setConfirmDeleteTarget(null);
      setActionSuccess(`Removed ${learner.fullName} (${learner.digitalId || learner.learnerId}) from the register.`);
      invalidateLearnersCache();
      await onRefresh();
    } catch (err: any) {
      setActionError(err.message || 'Error deleting student record');
      setConfirmDeleteTarget(null);
    } finally {
      setDeletingId(null);
    }
  };

  const toggleSelectLearner = (learnerId: string) => {
    setSelectedLearnerIds((prev) =>
      prev.includes(learnerId) ? prev.filter((id) => id !== learnerId) : [...prev, learnerId]
    );
  };

  const visibleIds = filteredLearners.map((l) => l.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedLearnerIds.includes(id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedLearnerIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedLearnerIds(Array.from(new Set([...selectedLearnerIds, ...visibleIds])));
    }
  };

  const executeBatchCohortLearnerAction = async () => {
    if (!batchCohortActionModal || batchCohortActionModal.learnerIds.length === 0) return;
    setProcessingBatchCohortAction(true);
    setActionError(null);
    setActionSuccess(null);

    const { cohort, learnerIds, mode } = batchCohortActionModal;
    try {
      if (cohort) {
        const res = await removeOrDeleteLearnersInCohort(
          {
            cohortId: cohort.id,
            cohortCode: cohort.code,
            cohortName: cohort.name,
            learnerIds,
            deletePermanently: mode === 'delete',
            teacherId: teacherProfile?.uid || auth.currentUser?.uid || 'teacher_staff',
            teacherName: teacherProfile?.fullName || 'Staff Teacher',
            teacherRole: teacherProfile?.role,
          },
          teacherToken
        );
        setActionSuccess(
          mode === 'delete'
            ? `Permanently deleted ${res.processedCount} learner(s) and their associated register records.`
            : `Removed ${res.processedCount} learner(s) from ${cohort.name} (${cohort.code}). Their constant Digital IDs remain intact.`
        );
      } else {
        // No cohort selected -> permanent delete across selected learners
        let deletedCount = 0;
        for (const lid of learnerIds) {
          const lrObj = learners.find((l) => l.id === lid);
          if (!lrObj) continue;
          let usedFallback = false;
          try {
            const res = await teacherFetch('/api/learners/delete', teacherToken, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ learnerId: lid }),
            });
            const json = await res.json().catch(() => ({}));
            if (res.ok) {
              deletedCount++;
            } else if (
              (res.status === 503 ||
                json?.code === 'MISSING_ADMIN_SDK' ||
                json?.code === 'MISSING_SERVICE_ACCOUNT_JSON' ||
                json?.code === 'FIREBASE_ADMIN_AUTH_FAILED') &&
              auth.currentUser
            ) {
              usedFallback = true;
              await deleteLearnerDirect({
                learnerId: lid,
                teacherId: teacherProfile?.uid || auth.currentUser.uid,
                teacherName: teacherProfile?.fullName || 'Staff Teacher',
                teacherRole: teacherProfile?.role,
              });
              deletedCount++;
            } else {
              throw new Error(json.error || `Failed deleting ${lrObj.fullName}`);
            }
          } catch (apiErr: any) {
            if (!usedFallback && apiErr instanceof TypeError && auth.currentUser) {
              await deleteLearnerDirect({
                learnerId: lid,
                teacherId: teacherProfile?.uid || auth.currentUser.uid,
                teacherName: teacherProfile?.fullName || 'Staff Teacher',
                teacherRole: teacherProfile?.role,
              });
              deletedCount++;
            } else {
              throw apiErr;
            }
          }
        }
        setActionSuccess(`Permanently deleted ${deletedCount} selected learner(s).`);
      }

      setSelectedLearnerIds([]);
      setBatchCohortActionModal(null);
      invalidateLearnersCache();
      await onRefresh();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to process learner removal/deletion.');
      setBatchCohortActionModal(null);
    } finally {
      setProcessingBatchCohortAction(false);
    }
  };

  const openCohortAssignModal = (targets: Learner[], mode: 'add' | 'sync') => {
    setAssignCohortsError(null);
    if (mode === 'sync' && targets.length === 1) {
      const target = targets[0];
      const currentIds = orderedCohorts
        .filter((c) => isLearnerInCohort(target, c))
        .map((c) => c.id);
      setAssignModalCohortIds(currentIds);
      setAssignModalClassId(currentIds.length === 1 ? target.classId || '' : '');
    } else {
      setAssignModalCohortIds([]);
      setAssignModalClassId('');
    }
    setCohortAssignModal({ learners: targets, mode });
  };

  const executeCohortAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cohortAssignModal) return;
    if (cohortAssignModal.mode === 'add' && assignModalCohortIds.length === 0) {
      setAssignCohortsError('Select at least one cohort to add the selected learner(s) into.');
      return;
    }

    setAssigningCohorts(true);
    setAssignCohortsError(null);
    setActionError(null);
    setActionSuccess(null);

    try {
      const targetClassId = assignModalCohortIds.length === 1 ? assignModalClassId || undefined : undefined;
      const result = await assignLearnersToCohorts(
        {
          learnerIds: cohortAssignModal.learners.map((l) => l.id),
          cohortIds: assignModalCohortIds,
          mode: cohortAssignModal.mode,
          classId: targetClassId,
          teacherId: teacherProfile?.uid || auth.currentUser?.uid || 'teacher_staff',
          teacherName: teacherProfile?.fullName || 'Staff Teacher',
          teacherRole: teacherProfile?.role,
        },
        teacherToken
      );

      const cohortCodes = orderedCohorts
        .filter((c) => assignModalCohortIds.includes(c.id))
        .map((c) => c.code);
      const summaryCohorts = cohortCodes.length > 0 ? cohortCodes.join(', ') : `${assignModalCohortIds.length} cohort(s)`;

      if (cohortAssignModal.mode === 'sync' && cohortAssignModal.learners.length === 1) {
        setActionSuccess(
          `Updated cohort memberships for ${cohortAssignModal.learners[0].fullName}${
            cohortCodes.length > 0 ? ` (${summaryCohorts})` : ' (removed from selected cohorts)'
          }.`
        );
      } else {
        setActionSuccess(
          `Enrolled ${result.updatedCount} learner(s) into ${summaryCohorts} while keeping their constant Digital IDs.`
        );
        setSelectedLearnerIds([]);
      }

      setCohortAssignModal(null);
      await onRefresh();
    } catch (err: any) {
      setAssignCohortsError(err?.message || 'Could not update cohort memberships.');
    } finally {
      setAssigningCohorts(false);
    }
  };

  // Generate Printable Login Slips
  const handleGenerateSlips = () => {
    const targetCohort = cohorts.find((c) => c.id === cohortFilter);
    const cohortName = targetCohort ? targetCohort.name : 'Sangurur School Cohorts';

    generatePrintableLoginSlipsPDF(
      filteredLearners,
      cohortName,
      newPasswordMap
    );
  };

  return (
    <div className="space-y-6">
      {/* Header and Action Bar */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
            Learner Registration &amp; Credentials
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Register students individually or in bulk, generate secure credentials, and print access slips.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 lg:flex lg:flex-wrap items-center gap-2.5 w-full lg:w-auto shrink-0">
          <button
            type="button"
            onClick={() => {
              const targetCohortId =
                cohortFilter !== 'all' ? cohortFilter : orderedCohorts[0]?.id || '';
              setSingleCohortId(targetCohortId);
              setSingleAdditionalCohortIds([]);
              const firstCls = cohortClasses.find((c) => c.cohortId === targetCohortId);
              setSingleClassId(firstCls?.id || '');
              setSingleError(null);
              setShowSingleModal(true);
            }}
            className="w-full lg:w-auto min-h-[44px] py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition shadow-xs cursor-pointer"
          >
            <UserPlus className="w-4 h-4 shrink-0" />
            <span>
              {activeCohortRegistry
                ? `Add to ${activeCohortRegistry.code}`
                : 'Add Single Learner'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              const targetCohortId =
                cohortFilter !== 'all'
                  ? cohortFilter
                  : novDecCohort?.id || orderedCohorts[0]?.id || '';
              setBulkCohortId(targetCohortId);
              const firstCls = cohortClasses.find((c) => c.cohortId === targetCohortId);
              setBulkClassId(firstCls?.id || '');
              setRawParsedRows([]);
              setBulkFile(null);
              setBulkError(null);
              setBulkSuccessMessage(null);
              setShowBulkModal(true);
            }}
            className="w-full lg:w-auto min-h-[44px] py-2.5 px-4 bg-blue-700 hover:bg-blue-800 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition shadow-xs cursor-pointer"
          >
            <Upload className="w-4 h-4 shrink-0" />
            <span>Bulk Excel / CSV Import</span>
          </button>

          <button
            type="button"
            onClick={handleGenerateSlips}
            disabled={filteredLearners.length === 0}
            className="w-full lg:w-auto min-h-[44px] py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition shadow-xs cursor-pointer"
          >
            <Printer className="w-4 h-4 text-amber-300 shrink-0" />
            <span>Print Login Slips (PDF)</span>
          </button>
        </div>
      </div>

      {/* Cohort Student Registries Switcher */}
      {orderedCohorts.length > 0 && (
        <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center space-x-2">
              <Users className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                Cohort Student Registries
              </span>
            </div>
            <span className="text-xs text-slate-500">
              Select a cohort below to manage its separate student registry
            </span>
          </div>

          <div className="flex items-stretch gap-2 sdlr-scroll-x pb-1">
            <button
              type="button"
              onClick={() => {
                setCohortFilter('all');
                setClassFilter('all');
              }}
              className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-left transition shrink-0 cursor-pointer ${
                cohortFilter === 'all'
                  ? 'bg-slate-900 border-slate-900 text-white shadow-xs'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span className="block text-xs font-extrabold">All Registries</span>
              <span
                className={`text-xs tabular-nums-sdlr ${
                  cohortFilter === 'all' ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                {learners.length} Total Learners
              </span>
            </button>

            {orderedCohorts.map((c) => {
              const count = learners.filter((l) => isLearnerInCohort(l, c)).length;
              const isSelected = cohortFilter === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setCohortFilter(c.id);
                    setClassFilter('all');
                  }}
                  className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-left transition shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-700 border-emerald-700 text-white shadow-xs'
                      : 'bg-white border-slate-200 text-slate-800 hover:border-emerald-300 hover:bg-emerald-50/40'
                  }`}
                >
                  <span className="block text-xs font-extrabold whitespace-nowrap">
                    {c.name}
                  </span>
                  <span
                    className={`text-xs font-mono tabular-nums-sdlr whitespace-nowrap ${
                      isSelected ? 'text-emerald-100' : 'text-slate-500'
                    }`}
                  >
                    {c.code} • {count} {count === 1 ? 'Student' : 'Students'}
                  </span>
                </button>
              );
            })}
          </div>

          {activeCohortRegistry && (
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="space-y-0.5 min-w-0">
                <p className="font-extrabold text-emerald-950 text-sm">
                  Active Registry: {activeCohortRegistry.name} ({activeCohortRegistry.code})
                </p>
                <p className="text-emerald-800 tabular-nums-sdlr">
                  {activeCohortRegistry.programme}
                  {activeCohortRegistry.startDate && activeCohortRegistry.endDate
                    ? ` • ${activeCohortRegistry.startDate} to ${activeCohortRegistry.endDate}`
                    : ''}
                  {registers.length > 0 ? ` • ${activeCohortAttendedCount} Unique Attended` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {(() => {
                  const cohortIds = learners
                    .filter((l) => isLearnerInCohort(l, activeCohortRegistry))
                    .map((l) => l.id);
                  if (cohortIds.length === 0) return null;
                  return (
                    <button
                      type="button"
                      onClick={() =>
                        setBatchCohortActionModal({
                          cohort: activeCohortRegistry,
                          learnerIds: cohortIds,
                          mode: 'remove',
                          label: `All ${cohortIds.length} learners in ${activeCohortRegistry.name}`,
                        })
                      }
                      className="min-h-[36px] px-3 py-1 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 rounded-lg font-bold inline-flex items-center space-x-1.5 cursor-pointer transition"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                      <span>Clear / Delete {activeCohortRegistry.code} Learners ({cohortIds.length})</span>
                    </button>
                  );
                })()}
                <button
                  type="button"
                  onClick={() => {
                    setCohortFilter('all');
                    setClassFilter('all');
                  }}
                  className="min-h-[36px] px-3 py-1 bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-900 rounded-lg font-bold cursor-pointer"
                >
                  View All Cohorts
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {actionError && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800 flex items-center justify-between gap-3">
          <div className="flex items-center space-x-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="break-words">{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-rose-500 hover:text-rose-800 hover:bg-rose-100/70 shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {actionSuccess && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-800 flex items-center justify-between gap-3">
          <div className="flex items-center space-x-2 min-w-0">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="break-words">{actionSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            aria-label="Dismiss success message"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-emerald-600 hover:text-emerald-900 hover:bg-emerald-100/70 shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 items-end">
        <div className="w-full min-w-0 sm:col-span-2 lg:col-span-1">
          <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
            Search:
          </label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Search name, ID, class, grade..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full min-h-[44px] pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base sm:text-sm focus:ring-2 focus:ring-emerald-600 focus:bg-white outline-none"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1 min-w-0">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">School:</label>
          <select
            value={schoolFilter}
            onChange={(e) => setSchoolFilter(e.target.value)}
            className="w-full min-w-0 min-h-[44px] py-2 px-3 bg-white border border-slate-200 rounded-xl text-base sm:text-sm font-semibold text-slate-700 focus:ring-2 focus:ring-emerald-600 outline-none"
          >
            <option value="all">All Schools ({distinctSchools.length})</option>
            {distinctSchools.map((school) => (
              <option key={school} value={school}>
                {school}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1 min-w-0">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Grade:</label>
          <select
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            className="w-full min-w-0 min-h-[44px] py-2 px-3 bg-white border border-slate-200 rounded-xl text-base sm:text-sm font-semibold text-slate-700 focus:ring-2 focus:ring-emerald-600 outline-none"
          >
            <option value="all">All Grades &amp; Levels</option>
            <optgroup label="Education Levels">
              {EDUCATION_LEVEL_BANDS.map((band) => (
                <option key={`level:${band.key}`} value={`level:${band.key}`}>
                  {band.label} ({band.shortRange})
                </option>
              ))}
            </optgroup>
            {EDUCATION_LEVEL_BANDS.map((band) => (
              <optgroup key={band.key} label={`${band.label} Grades`}>
                {band.grades.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1 min-w-0">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Cohort:</label>
          <select
            value={cohortFilter}
            onChange={(e) => {
              setCohortFilter(e.target.value);
              setClassFilter('all');
            }}
            className="w-full min-w-0 min-h-[44px] py-2 px-3 bg-white border border-slate-200 rounded-xl text-base sm:text-sm font-semibold text-slate-700 focus:ring-2 focus:ring-emerald-600 outline-none"
          >
            <option value="all">All Cohorts ({learners.length})</option>
            {orderedCohorts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1 min-w-0">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Class:</label>
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="w-full min-w-0 min-h-[44px] py-2 px-3 bg-white border border-slate-200 rounded-xl text-base sm:text-sm font-semibold text-slate-700 focus:ring-2 focus:ring-emerald-600 outline-none"
          >
            <option value="all">All Classes ({filterBarClasses.length})</option>
            {filterBarClasses.map((cls) => (
              <option key={cls.id} value={cls.id}>
                {cls.levelName ? `${cls.levelName} → ` : ''}{cls.name} ({cls.code})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1 min-w-0">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Gender:</label>
          <select
            value={genderFilter}
            onChange={(e) => setGenderFilter(e.target.value)}
            className="w-full min-w-0 min-h-[44px] py-2 px-3 bg-white border border-slate-200 rounded-xl text-base sm:text-sm font-semibold text-slate-700 focus:ring-2 focus:ring-emerald-600 outline-none"
          >
            <option value="all">All Genders</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
            <option value="other">Other / Unspecified</option>
          </select>
        </div>
      </div>

      {/* Learners Data Display */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap justify-between items-center gap-2 bg-slate-50/60">
          <div className="flex flex-wrap items-center gap-3">
            {filteredLearners.length > 0 && (
              <label className="inline-flex items-center space-x-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                  className="w-4 h-4 accent-emerald-700 rounded"
                />
                <span className="text-xs font-bold text-slate-700">Select All</span>
              </label>
            )}
            <span className="text-sm font-bold text-slate-700 tabular-nums-sdlr">
              Showing {filteredLearners.length} Registered Learners
            </span>
            {(schoolFilter !== 'all' || gradeFilter !== 'all' || cohortFilter !== 'all' || classFilter !== 'all' || genderFilter !== 'all' || searchTerm) && (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setSchoolFilter('all');
                  setGradeFilter('all');
                  setCohortFilter('all');
                  setClassFilter('all');
                  setGenderFilter('all');
                }}
                className="min-h-[36px] px-2.5 inline-flex items-center rounded-lg text-xs font-bold text-emerald-700 hover:bg-emerald-50 hover:underline transition"
              >
                Clear filters
              </button>
            )}
          </div>
          <span className="text-xs text-slate-500">
            Passwords protected with server PBKDF2 hashing
          </span>
        </div>

        {/* Sticky/Inline Selected Learners Batch Bar */}
        {selectedLearnerIds.length > 0 && (
          <div className="px-4 py-3 bg-emerald-50/90 border-b border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <span className="text-xs sm:text-sm font-extrabold text-emerald-950 tabular-nums-sdlr">
              {selectedLearnerIds.length} learner{selectedLearnerIds.length === 1 ? '' : 's'} selected
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {orderedCohorts.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const selectedObjs = learners.filter((l) => selectedLearnerIds.includes(l.id));
                    openCohortAssignModal(
                      selectedObjs,
                      selectedObjs.length === 1 ? 'sync' : 'add'
                    );
                  }}
                  className="min-h-[38px] px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold inline-flex items-center space-x-1.5 cursor-pointer transition"
                >
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span>Add to Cohorts</span>
                </button>
              )}
              {activeCohortRegistry && (
                <button
                  type="button"
                  onClick={() =>
                    setBatchCohortActionModal({
                      cohort: activeCohortRegistry,
                      learnerIds: selectedLearnerIds,
                      mode: 'remove',
                      label: `${selectedLearnerIds.length} selected learner${
                        selectedLearnerIds.length === 1 ? '' : 's'
                      } in ${activeCohortRegistry.name}`,
                    })
                  }
                  className="min-h-[38px] px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold inline-flex items-center space-x-1.5 cursor-pointer transition"
                >
                  <UserMinus className="w-3.5 h-3.5 shrink-0" />
                  <span>Remove from {activeCohortRegistry.code}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  setBatchCohortActionModal({
                    cohort: activeCohortRegistry,
                    learnerIds: selectedLearnerIds,
                    mode: 'delete',
                    label: `${selectedLearnerIds.length} selected learner${
                      selectedLearnerIds.length === 1 ? '' : 's'
                    }`,
                  })
                }
                className="min-h-[38px] px-3 py-1.5 bg-rose-700 hover:bg-rose-800 text-white rounded-xl text-xs font-bold inline-flex items-center space-x-1.5 cursor-pointer transition"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Delete Selected Permanently</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedLearnerIds([])}
                className="min-h-[38px] px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer transition"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {filteredLearners.length === 0 ? (
          <div className="p-8 sm:p-10 text-center text-sm text-slate-500 space-y-2">
            <GraduationCap className="w-10 h-10 text-slate-300 mx-auto" />
            <p className="font-bold text-slate-700">No learners found matching these filters</p>
            <p>Adjust your school/grade filters or click &ldquo;Add Single Learner&rdquo; to register students.</p>
          </div>
        ) : (
          <>
            {/* Mobile & Tablet Learner Cards (< lg) */}
            <div className="lg:hidden grid grid-cols-1 md:grid-cols-2 gap-3 p-3 sm:p-4 bg-slate-50/40">
              {filteredLearners.map((lr, idx) => {
                const assignedCohortsList = orderedCohorts.filter((c) => isLearnerInCohort(lr, c));
                const assignedCohort = assignedCohortsList[0];
                const digitalId = lr.digitalId || lr.learnerId || lr.username;
                const lrSchool =
                  canonicalSchoolByLearnerId.get(lr.id) ||
                  resolveCanonicalSchoolName(lr.schoolName, distinctSchools);
                const tierKey = classifyEducationLevel(lr.grade, assignedCohort?.learningLevel);
                const tierMeta = EDUCATION_LEVEL_BANDS.find((b) => b.key === tierKey);
                const isInactive = lr.status === 'INACTIVE' || lr.active === false;

                return (
                  <div
                    key={lr.id}
                    className={`p-4 space-y-3 bg-white rounded-2xl border shadow-2xs flex flex-col justify-between transition ${
                      selectedLearnerIds.includes(lr.id)
                        ? 'border-emerald-500 ring-1 ring-emerald-400'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <input
                            type="checkbox"
                            checked={selectedLearnerIds.includes(lr.id)}
                            onChange={() => toggleSelectLearner(lr.id)}
                            aria-label={`Select ${lr.fullName}`}
                            className="w-4 h-4 accent-emerald-700 rounded shrink-0"
                          />
                          <span className="text-xs font-bold text-slate-400 tabular-nums-sdlr">
                            #{idx + 1}
                          </span>
                          <h3 className="font-extrabold text-slate-900 text-base leading-snug break-words">
                            {lr.fullName}
                          </h3>
                        </div>
                        <p className="text-xs text-slate-500 capitalize mt-0.5 tabular-nums-sdlr">
                          {lr.gender || 'Not specified'} • Age {lr.age || '—'}
                        </p>
                      </div>

                      {isInactive ? (
                        <span className="px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-700 font-bold text-xs inline-flex items-center space-x-1 shrink-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-500 inline-block" />
                          <span>INACTIVE</span>
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs inline-flex items-center space-x-1 shrink-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 inline-block" />
                          <span>{lr.status || 'ACTIVE'}</span>
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-bold text-xs bg-blue-50 text-blue-900 border border-blue-200/80 px-2.5 py-1 rounded-md break-all">
                        {digitalId}
                      </span>
                      {lr.mustChangePassword || lr.isFirstLogin ? (
                        <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold text-xs">
                          Must Change Password (123456789)
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-xs inline-flex items-center space-x-1">
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Personal Password</span>
                        </span>
                      )}
                    </div>

                    <div className="bg-slate-50 rounded-xl p-3 border border-slate-100 space-y-2 text-xs">
                      <div>
                        <span className="font-bold text-slate-500 uppercase tracking-wider text-[11px] block">
                          School &amp; Grade
                        </span>
                        <span className="font-semibold text-slate-800 block mt-0.5 break-words">
                          {lrSchool}
                        </span>
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-xs">
                            {lr.grade || assignedCohort?.learningLevel || 'Grade Unspecified'}
                          </span>
                          {tierMeta && (
                            <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-600 font-semibold text-xs">
                              {tierMeta.label}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="pt-1 border-t border-slate-200/70">
                        <span className="font-bold text-slate-500 uppercase tracking-wider text-[11px] block">
                          Cohort &amp; Class
                        </span>
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          {assignedCohortsList.length > 0 ? (
                            assignedCohortsList.map((c) => (
                              <span
                                key={c.id}
                                className="px-2 py-0.5 rounded-md bg-slate-200/70 text-slate-800 font-bold text-xs"
                                title={c.name}
                              >
                                {c.code}
                              </span>
                            ))
                          ) : (
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 font-bold text-xs">
                              No Cohort
                            </span>
                          )}
                          {lr.levelName && (
                            <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 text-xs font-semibold">
                              {lr.levelName}
                            </span>
                          )}
                          {lr.className && (
                            <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold">
                              {lr.className}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(lr)}
                        className="min-h-[44px] py-2 px-3 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold transition inline-flex items-center justify-center space-x-1.5"
                      >
                        <Pencil className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span>Edit</span>
                      </button>

                      {orderedCohorts.length > 0 && (
                        <button
                          type="button"
                          onClick={() => openCohortAssignModal([lr], 'sync')}
                          className="min-h-[44px] py-2 px-3 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 rounded-xl text-xs font-bold transition inline-flex items-center justify-center space-x-1.5"
                        >
                          <Layers className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                          <span>Cohorts</span>
                        </button>
                      )}

                      {activeCohortRegistry && (
                        <button
                          type="button"
                          onClick={() =>
                            setBatchCohortActionModal({
                              cohort: activeCohortRegistry,
                              learnerIds: [lr.id],
                              mode: 'remove',
                              label: `${lr.fullName} from ${activeCohortRegistry.name}`,
                            })
                          }
                          className="min-h-[44px] py-2 px-3 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-xl text-xs font-bold transition inline-flex items-center justify-center space-x-1.5"
                        >
                          <UserMinus className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                          <span>Unenroll</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setConfirmDeleteTarget(lr)}
                        disabled={deletingId === lr.id}
                        className="min-h-[44px] py-2 px-3 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded-xl text-xs font-bold transition inline-flex items-center justify-center space-x-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                        <span>{deletingId === lr.id ? 'Deleting...' : 'Delete'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setIdCardTarget({
                            learner: lr,
                            cohortName: assignedCohort
                              ? `${assignedCohort.name} (${assignedCohort.code})`
                              : 'Sangurur School Cohort',
                          })
                        }
                        className="min-h-[44px] py-2 px-3 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-xl text-xs font-bold transition inline-flex items-center justify-center space-x-1.5"
                      >
                        <CreditCard className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                        <span>ID Card</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          generateSingleLoginSlipPDF(
                            lr,
                            assignedCohort
                              ? `${assignedCohort.name} (${assignedCohort.code})`
                              : 'Sangurur School Cohort',
                            newPasswordMap[lr.id] || '123456789'
                          );
                        }}
                        className="min-h-[44px] py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition inline-flex items-center justify-center space-x-1.5"
                      >
                        <Printer className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                        <span>Print Slip</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setConfirmResetTarget(lr)}
                        disabled={resettingId === lr.id}
                        className="col-span-2 sm:col-span-1 min-h-[44px] py-2 px-3 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-xl text-xs font-bold transition inline-flex items-center justify-center space-x-1.5"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        <span>{resettingId === lr.id ? 'Resetting...' : 'Reset'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Learners Table (>= lg) */}
            <div className="hidden lg:block sdlr-scroll-x">
              <table className="w-full min-w-[960px] text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-xs uppercase tracking-wider font-bold">
                  <tr>
                    <th className="py-3 px-4 w-10">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        aria-label="Select all visible learners"
                        className="w-4 h-4 accent-emerald-700 rounded"
                      />
                    </th>
                    <th className="py-3 px-4">#</th>
                    <th className="py-3 px-4">Learner Name</th>
                    <th className="py-3 px-4">School &amp; Grade</th>
                    <th className="py-3 px-4">Digital ID (Login Username)</th>
                    <th className="py-3 px-4">Enrolled Cohort</th>
                    <th className="py-3 px-4">Account Status</th>
                    <th className="py-3 px-4">Security &amp; Password State</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                {filteredLearners.map((lr, idx) => {
                  const assignedCohortsList = orderedCohorts.filter((c) => isLearnerInCohort(lr, c));
                  const assignedCohort = assignedCohortsList[0];

                  const digitalId = lr.digitalId || lr.learnerId || lr.username;
                  const lrSchool =
                    canonicalSchoolByLearnerId.get(lr.id) ||
                    resolveCanonicalSchoolName(lr.schoolName, distinctSchools);
                  const tierKey = classifyEducationLevel(lr.grade, assignedCohort?.learningLevel);
                  const tierMeta = EDUCATION_LEVEL_BANDS.find((b) => b.key === tierKey);
                  const isChecked = selectedLearnerIds.includes(lr.id);

                  return (
                    <tr
                      key={lr.id}
                      className={`transition ${
                        isChecked ? 'bg-emerald-50/40' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="py-3 px-4">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectLearner(lr.id)}
                          aria-label={`Select ${lr.fullName}`}
                          className="w-4 h-4 accent-emerald-700 rounded"
                        />
                      </td>
                      <td className="py-3 px-4 text-slate-400">{idx + 1}</td>
                      <td className="py-3 px-4">
                        <strong className="text-slate-900 block">{lr.fullName}</strong>
                        <span className="text-xs text-slate-400 capitalize">
                          {lr.gender || 'Not specified'} • Age {lr.age || '—'}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-semibold text-slate-800 block text-sm">{lrSchool}</span>
                        <div className="flex flex-wrap items-center gap-1 mt-0.5">
                          <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-xs">
                            {lr.grade || assignedCohort?.learningLevel || 'Grade Unspecified'}
                          </span>
                          {tierMeta && (
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-semibold text-xs">
                              {tierMeta.label}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-mono font-bold text-xs bg-blue-50 text-blue-900 border border-blue-200/80 px-2.5 py-1 rounded-md inline-block shadow-2xs">
                          {digitalId}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1">
                            {assignedCohortsList.length > 0 ? (
                              assignedCohortsList.map((c) => (
                                <span
                                  key={c.id}
                                  className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 font-bold text-xs inline-block"
                                  title={c.name}
                                >
                                  {c.code}
                                </span>
                              ))
                            ) : (
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 font-bold text-xs inline-block">
                                No Cohort
                              </span>
                            )}
                          </div>
                          {(lr.levelName || lr.className) && (
                            <div className="flex flex-wrap items-center gap-1">
                              {lr.levelName && (
                                <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 text-xs font-semibold">
                                  {lr.levelName}
                                </span>
                              )}
                              {lr.className && (
                                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold">
                                  {lr.className}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        {lr.status === 'INACTIVE' || lr.active === false ? (
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-700 font-bold text-xs inline-flex items-center space-x-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-slate-500 inline-block"></span>
                            <span>INACTIVE</span>
                          </span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs inline-flex items-center space-x-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 inline-block"></span>
                            <span>{lr.status || 'ACTIVE'}</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {lr.mustChangePassword || lr.isFirstLogin ? (
                          <div className="space-y-0.5">
                            <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold text-xs inline-block">
                              Must Change Password
                            </span>
                            <span className="text-xs text-slate-500 block font-mono">
                              Default: 123456789
                            </span>
                          </div>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-xs inline-flex items-center space-x-1">
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Personal Password Active</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(lr)}
                            className="py-1.5 px-2.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-xs font-semibold transition inline-flex items-center space-x-1 shadow-2xs"
                            title="Edit student details"
                          >
                            <Pencil className="w-3.5 h-3.5 text-emerald-700" />
                            <span>Edit</span>
                          </button>

                          {orderedCohorts.length > 0 && (
                            <button
                              type="button"
                              onClick={() => openCohortAssignModal([lr], 'sync')}
                              className="py-1.5 px-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 rounded-lg text-xs font-semibold transition inline-flex items-center space-x-1 shadow-2xs"
                              title="Add or manage multiple cohorts for this learner"
                            >
                              <Layers className="w-3.5 h-3.5 text-indigo-700" />
                              <span>Cohorts</span>
                            </button>
                          )}

                          {activeCohortRegistry && (
                            <button
                              type="button"
                              onClick={() =>
                                setBatchCohortActionModal({
                                  cohort: activeCohortRegistry,
                                  learnerIds: [lr.id],
                                  mode: 'remove',
                                  label: `${lr.fullName} from ${activeCohortRegistry.name}`,
                                })
                              }
                              className="py-1.5 px-2.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-xs font-semibold transition inline-flex items-center space-x-1 shadow-2xs"
                              title={`Remove from ${activeCohortRegistry.name} (keeps Digital ID)`}
                            >
                              <UserMinus className="w-3.5 h-3.5 text-amber-700" />
                              <span>Remove</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTarget(lr)}
                            disabled={deletingId === lr.id}
                            className="py-1.5 px-2.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded-lg text-xs font-semibold transition inline-flex items-center space-x-1 shadow-2xs"
                            title="Delete student record permanently"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-700" />
                            <span>{deletingId === lr.id ? 'Deleting...' : 'Delete'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setIdCardTarget({
                                learner: lr,
                                cohortName: assignedCohort ? `${assignedCohort.name} (${assignedCohort.code})` : 'Sangurur School Cohort',
                              })
                            }
                            className="py-1.5 px-2.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-lg text-xs font-semibold transition inline-flex items-center space-x-1 shadow-2xs"
                            title="View & download official Digital ID Card"
                          >
                            <CreditCard className="w-3.5 h-3.5 text-blue-700" />
                            <span>ID Card</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              generateSingleLoginSlipPDF(
                                lr,
                                assignedCohort ? `${assignedCohort.name} (${assignedCohort.code})` : 'Sangurur School Cohort',
                                newPasswordMap[lr.id] || '123456789'
                              );
                            }}
                            className="py-1.5 px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold transition inline-flex items-center space-x-1 shadow-2xs"
                            title="Print official login slip with Digital ID"
                          >
                            <Printer className="w-3.5 h-3.5 text-slate-600" />
                            <span>Print Slip</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setConfirmResetTarget(lr)}
                            disabled={resettingId === lr.id}
                            className="py-1.5 px-2.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-xs font-semibold transition inline-flex items-center space-x-1 shadow-2xs"
                            title="Reset password to default (123456789)"
                          >
                            <KeyRound className="w-3.5 h-3.5 text-amber-700" />
                            <span>{resettingId === lr.id ? 'Resetting...' : 'Reset'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* SINGLE LEARNER REGISTRATION MODAL */}
      <ResponsiveModal
        open={showSingleModal}
        onClose={() => setShowSingleModal(false)}
        title="Register Individual Learner"
        subtitle="Sangurur Comprehensive School"
        headerVariant="emerald"
        maxWidthClass="max-w-md"
        closeDisabled={submittingSingle}
      >
        <form onSubmit={handleSingleSubmit} className="p-4 sm:p-6 space-y-4">
          {singleError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800">
              {singleError}
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Full Name *
            </label>
            <input
              type="text"
              required
              placeholder="Enter learner's full name"
              value={singleName}
              onChange={(e) => setSingleName(e.target.value)}
              className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
            />
          </div>

          {singleMatchPreview?.matchedLearner && (
            <div
              className={`p-3 rounded-xl border text-xs space-y-1 ${
                singleMatchPreview.idConflict
                  ? 'bg-rose-50 border-rose-200 text-rose-900'
                  : 'bg-blue-50 border-blue-200 text-blue-950'
              }`}
            >
              {singleMatchPreview.idConflict ? (
                <p className="font-bold">
                  Digital ID Conflict: That ID already belongs to {singleMatchPreview.matchedLearner.fullName}.
                </p>
              ) : (
                <>
                  <p className="font-bold flex items-center space-x-1.5">
                    <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                    <span>
                      Returning Learner Matched — Constant Digital ID{' '}
                      <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-blue-200">
                        {getConstantDigitalId(singleMatchPreview.matchedLearner)}
                      </code>
                    </span>
                  </p>
                  <p className="text-blue-900">
                    Previously registered in:{' '}
                    <strong>
                      {singleMatchPreview.matchedCohortLabels.length > 0
                        ? singleMatchPreview.matchedCohortLabels.join(', ')
                        : 'Existing cohort'}
                    </strong>
                    . Submitting will enroll and update this learner while keeping their Digital ID constant.
                  </p>
                </>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                School Name *
              </label>
              <input
                type="text"
                required
                list="registered-schools-list"
                placeholder="e.g. Sangurur Comprehensive School"
                value={singleSchoolName}
                onChange={(e) => setSingleSchoolName(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              />
              <datalist id="registered-schools-list">
                {distinctSchools.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Grade / Class *
              </label>
              <select
                required
                value={singleGrade}
                onChange={(e) => setSingleGrade(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-emerald-600 outline-none"
              >
                {EDUCATION_LEVEL_BANDS.map((band) => (
                  <optgroup key={band.key} label={`${band.label} (${band.shortRange})`}>
                    {band.grades.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Primary Cohort Assignment *
            </label>
            <select
              required
              value={singleCohortId}
              onChange={(e) => {
                const nextCohortId = e.target.value;
                setSingleCohortId(nextCohortId);
                setSingleAdditionalCohortIds((prev) => prev.filter((id) => id !== nextCohortId));
                const nextClasses = cohortClasses.filter((c) => c.cohortId === nextCohortId);
                const nextCls = nextClasses[0];
                setSingleClassId(nextCls?.id || '');
                if (nextCls) {
                  const preset = CLASS_LEVEL_PRESETS.find((p) =>
                    nextCls.name.toLowerCase().includes(p.name.toLowerCase())
                  );
                  if (preset) setSingleGrade(preset.defaultGrade);
                }
              }}
              className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
            >
              {orderedCohorts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>

          {orderedCohorts.length > 1 && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
              <span className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                Also Enroll in Additional Cohorts (Optional)
              </span>
              <p className="text-xs text-slate-500">
                Select extra cohorts to enroll this learner across multiple programmes using one constant Digital ID.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto pr-1">
                {orderedCohorts
                  .filter((c) => c.id !== singleCohortId)
                  .map((c) => {
                    const checked = singleAdditionalCohortIds.includes(c.id);
                    return (
                      <label
                        key={c.id}
                        className={`flex items-center space-x-2 p-2 rounded-lg border text-xs cursor-pointer transition ${
                          checked
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-950 font-semibold'
                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100/70'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const nextChecked = e.target.checked;
                            setSingleAdditionalCohortIds((prev) =>
                              nextChecked
                                ? Array.from(new Set([...prev, c.id]))
                                : prev.filter((id) => id !== c.id)
                            );
                          }}
                          className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 shrink-0"
                        />
                        <span className="truncate">
                          {c.name} ({c.code})
                        </span>
                      </label>
                    );
                  })}
              </div>
            </div>
          )}

          {singleCohortClasses.length > 0 && (
            <div className="space-y-2.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Level &amp; Class Assignment *
                </label>
                <select
                  value={singleClassId}
                  onChange={(e) => {
                    const cid = e.target.value;
                    setSingleClassId(cid);
                    const cls = singleCohortClasses.find((c) => c.id === cid);
                    if (cls) {
                      const preset = CLASS_LEVEL_PRESETS.find((p) =>
                        cls.name.toLowerCase().includes(p.name.toLowerCase())
                      );
                      if (preset) setSingleGrade(preset.defaultGrade);
                    }
                  }}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-emerald-600 outline-none"
                >
                  {cohortLevels
                    .filter((l) => l.cohortId === singleCohortId)
                    .map((lvl) => {
                      const classesInLvl = singleCohortClasses.filter((c) => c.levelId === lvl.id);
                      if (classesInLvl.length === 0) return null;
                      return (
                        <optgroup key={lvl.id} label={lvl.name}>
                          {classesInLvl.map((cls) => (
                            <option key={cls.id} value={cls.id}>
                              {cls.name} ({cls.code}) {cls.gradeBand ? `• ${cls.gradeBand}` : ''}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                  {singleCohortClasses
                    .filter((c) => !cohortLevels.some((l) => l.id === c.levelId))
                    .map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {cls.levelName ? `${cls.levelName} → ` : ''}{cls.name} ({cls.code})
                      </option>
                    ))}
                </select>
              </div>

              {selectedSingleClass && (
                <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-extrabold text-blue-950 flex items-center space-x-1">
                      <Layers className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                      <span>
                        Enrollment Package: {selectedSingleClass.levelName} → {selectedSingleClass.name}
                      </span>
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-white border border-blue-200 text-blue-900 font-bold text-xs">
                      {selectedSingleClass.coursesOffered?.length || 0} Courses
                    </span>
                  </div>

                  {selectedSingleClass.coursesOffered && selectedSingleClass.coursesOffered.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {selectedSingleClass.coursesOffered.map((crs) => (
                        <span
                          key={crs.id}
                          className="px-2 py-0.5 rounded-md bg-white border border-blue-200 text-slate-800 font-semibold text-xs inline-flex items-center space-x-1"
                        >
                          <BookOpen className="w-3 h-3 text-emerald-700 shrink-0" />
                          <span>{crs.title}</span>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex items-start space-x-1.5 text-blue-900 font-medium pt-0.5">
                    <CalendarDays className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                    <span>
                      {singleClassTimetable.length > 0
                        ? `Includes ${singleClassTimetable.length}-week class timetable (${singleClassTimetable[0].topics?.length || 0} scheduled sessions in Week 1)`
                        : 'Class timetable will automatically sync to this student once scheduled.'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Gender
              </label>
              <select
                value={singleGender}
                onChange={(e) => setSingleGender(e.target.value as any)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              >
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Age
              </label>
              <input
                type="number"
                min={3}
                max={25}
                value={singleAge}
                onChange={(e) => setSingleAge(Number(e.target.value) || '')}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Guardian Contact (Optional)
            </label>
            <input
              type="text"
              placeholder="+254 712 345 678"
              value={singleGuardian}
              onChange={(e) => setSingleGuardian(e.target.value)}
              className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
            />
          </div>

          <div className="bg-emerald-50 p-3.5 rounded-xl border border-emerald-200 text-sm text-emerald-950 space-y-1.5">
            <p className="font-bold flex items-center space-x-1.5 text-emerald-900">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Mandatory Security Credentials Protocol:</span>
            </p>
            <ul className="list-disc list-inside text-xs text-emerald-800 space-y-0.5 pl-1">
              <li><strong>Digital ID:</strong> Automatically generated sequential ID (e.g. <code className="font-mono bg-emerald-100/60 px-1 py-0.5 rounded">SG-LRN-2026-001</code>).</li>
              <li><strong>Username:</strong> Digital ID serves as the student&apos;s login username.</li>
              <li><strong>Initial Default Password:</strong> <code className="font-mono bg-emerald-100/60 px-1 py-0.5 rounded font-bold">123456789</code>.</li>
              <li><strong>Security Protocol:</strong> Status is ACTIVE with <code className="font-mono">mustChangePassword = true</code>. Immediate mandatory password rotation on first login.</li>
            </ul>
          </div>

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowSingleModal(false)}
              className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submittingSingle}
              className="w-full sm:w-auto min-h-[44px] py-2.5 px-5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow-md transition"
            >
              {submittingSingle ? 'Creating...' : 'Register Learner'}
            </button>
          </div>
        </form>
      </ResponsiveModal>

      {/* BULK IMPORT MODAL */}
      <ResponsiveModal
        open={showBulkModal}
        onClose={() => setShowBulkModal(false)}
        title="Bulk Learner Registration (Excel / CSV)"
        subtitle="Upload spreadsheet with preview, validation, and duplicate detection"
        headerVariant="blue"
        maxWidthClass="max-w-2xl"
        closeDisabled={bulkSubmitting}
        footer={
          <div className="flex flex-col-reverse sm:flex-row justify-between items-stretch sm:items-center gap-2">
            <button
              type="button"
              onClick={() => setShowBulkModal(false)}
              className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-200/70 rounded-xl transition"
            >
              Close
            </button>

            <button
              type="button"
              disabled={bulkSubmitting || bulkPreviewCounts.validCount === 0}
              onClick={handleBulkSubmit}
              className="w-full sm:w-auto min-h-[44px] py-2.5 px-6 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow-md transition"
            >
              {bulkSubmitting
                ? 'Importing Learners...'
                : `Confirm & Import (${bulkPreviewCounts.validCount} Learners)`}
            </button>
          </div>
        }
      >
        <div className="p-4 sm:p-6 space-y-5">
          {bulkError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800">
              {bulkError}
            </div>
          )}

          {bulkSuccessMessage && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center space-x-2">
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{bulkSuccessMessage}</span>
              </div>
              {bulkCreatedLearners.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const targetCohort = cohorts.find((c) => c.id === bulkCohortId);
                    generatePrintableLoginSlipsPDF(
                      bulkCreatedLearners,
                      targetCohort ? `${targetCohort.name} (${targetCohort.code})` : 'Sangurur School Cohort',
                      newPasswordMap
                    );
                  }}
                  className="w-full sm:w-auto min-h-[44px] py-2 px-3 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs flex items-center justify-center space-x-1.5 shrink-0 transition"
                >
                  <Printer className="w-3.5 h-3.5 text-amber-300" />
                  <span>Print New Learner Slips (PDF)</span>
                </button>
              )}
            </div>
          )}

          {/* Step 1: Cohort, Class & Official Template */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Assign to Cohort:
              </label>
              <select
                value={bulkCohortId}
                onChange={(e) => {
                  const nextCohortId = e.target.value;
                  setBulkCohortId(nextCohortId);
                  const firstCls = cohortClasses.find((c) => c.cohortId === nextCohortId);
                  setBulkClassId(firstCls?.id || '');
                }}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-blue-600 outline-none"
              >
                {orderedCohorts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Download Official Template:
              </label>
              <button
                type="button"
                onClick={downloadSampleLearnerTemplate}
                className="w-full min-h-[44px] py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-bold flex items-center justify-center space-x-1.5 transition border border-slate-200"
              >
                <Download className="w-4 h-4 text-blue-700 shrink-0" />
                <span>Download Excel Template (.xlsx)</span>
              </button>
            </div>
          </div>

          {bulkCohortClasses.length > 0 && (
            <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3.5 space-y-2">
              <div>
                <label className="block text-xs font-bold text-blue-950 uppercase tracking-wider mb-1">
                  Join Level &amp; Class (All Imported Learners Receive Courses &amp; Timetable):
                </label>
                <select
                  value={bulkClassId}
                  onChange={(e) => setBulkClassId(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-blue-300 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-blue-600 outline-none"
                >
                  {cohortLevels
                    .filter((l) => l.cohortId === bulkCohortId)
                    .map((lvl) => {
                      const classesInLvl = bulkCohortClasses.filter((c) => c.levelId === lvl.id);
                      if (classesInLvl.length === 0) return null;
                      return (
                        <optgroup key={lvl.id} label={lvl.name}>
                          {classesInLvl.map((cls) => (
                            <option key={cls.id} value={cls.id}>
                              {cls.name} ({cls.code}) {cls.gradeBand ? `• ${cls.gradeBand}` : ''}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                </select>
              </div>

              {selectedBulkClass && (
                <div className="text-xs text-blue-900 space-y-1">
                  <p className="font-bold">
                    Included Courses ({selectedBulkClass.coursesOffered?.length || 0}):{' '}
                    <span className="font-medium text-slate-700">
                      {(selectedBulkClass.coursesOffered || []).map((c) => c.title).join(', ') || 'Cohort curriculum'}
                    </span>
                  </p>
                  <p className="font-medium flex items-center space-x-1">
                    <CalendarDays className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>
                      Timetable linked: {bulkClassTimetable.length} scheduled weeks
                    </span>
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Nov/Dec Bootcamp Registry Check Banner */}
          <div className="p-3 bg-emerald-50/80 border border-emerald-200 rounded-xl text-xs text-emerald-950 flex items-start space-x-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">
                Automatic Check Against {novDecCohort ? novDecCohort.name : 'NOVEMBER/DECEMBER BOOTCAMP'} Student Registry
                {novDecCohort ? ` (${novDecRegistryCount} enrolled learners)` : ''}
              </p>
              <p className="text-emerald-800 mt-0.5">
                Every uploaded row is checked case-insensitively by Name, School, and Grade against the NOVEMBER/DECEMBER BOOTCAMP student registry (and April/August Holiday cohorts). Present learners keep their constant Digital ID; unregistered learners receive a new sequential Digital ID automatically.
              </p>
            </div>
          </div>

          {/* Step 2: File Upload */}
          <div className="border-2 border-dashed border-slate-300 hover:border-blue-500 rounded-2xl p-5 sm:p-6 text-center cursor-pointer bg-slate-50">
            <input
              type="file"
              id="excelFileInput"
              accept=".xlsx, .xls, .csv"
              onChange={handleFileUpload}
              className="hidden"
            />
            <label htmlFor="excelFileInput" className="cursor-pointer space-y-2 block">
              <FileSpreadsheet className="w-10 h-10 text-blue-600 mx-auto" />
              <p className="text-sm font-bold text-slate-800 break-words">
                {bulkFile ? bulkFile.name : 'Click to select spreadsheet (.xlsx or .csv)'}
              </p>
              <p className="text-xs text-slate-500">
                Required: Full Name. Recommended: School Name &amp; Grade. Digital ID is optional; learners missing from the Nov/Dec registry &amp; prior cohorts receive a new ID automatically.
              </p>
            </label>
          </div>

          {/* Step 3: Validation Preview Table */}
          {parsedRows.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap justify-between items-center text-sm gap-2">
                <span className="font-bold text-slate-700 tabular-nums-sdlr">
                  Registry Check Preview: {bulkPreviewCounts.inNovDecCount} In Nov/Dec Registry •{' '}
                  {bulkPreviewCounts.inOtherCohortsCount} In April/August/Other •{' '}
                  {bulkPreviewCounts.createCount} New (Auto ID) •{' '}
                  {bulkPreviewCounts.errorCount} Errors
                </span>
                {bulkParsing && (
                  <span className="text-xs text-blue-700 font-semibold">Parsing file...</span>
                )}
              </div>

              {bulkPreviewCounts.updateCount > 0 && (
                <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-900 flex items-start space-x-2">
                  <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                  <span>
                    {bulkPreviewCounts.inNovDecCount > 0
                      ? `${bulkPreviewCounts.inNovDecCount} learner${bulkPreviewCounts.inNovDecCount === 1 ? '' : 's'} verified in the NOVEMBER/DECEMBER BOOTCAMP registry`
                      : 'No uploaded rows were already in the NOVEMBER/DECEMBER BOOTCAMP registry'}
                    {bulkPreviewCounts.inOtherCohortsCount > 0
                      ? ` and ${bulkPreviewCounts.inOtherCohortsCount} matched in April/August or other cohorts`
                      : ''}
                    . Matched learners keep their constant Digital ID and login credentials.
                  </span>
                </div>
              )}

              <div className="max-h-56 overflow-y-auto sdlr-scroll-x border border-slate-200 rounded-xl">
                <table className="w-full min-w-[620px] text-left text-sm">
                  <thead className="bg-slate-100 border-b border-slate-200 text-slate-600 text-xs uppercase tracking-wider font-bold sticky top-0">
                    <tr>
                      <th className="py-2.5 px-3">#</th>
                      <th className="py-2.5 px-3">Learner Name</th>
                      <th className="py-2.5 px-3">School &amp; Grade</th>
                      <th className="py-2.5 px-3">Constant Digital ID</th>
                      <th className="py-2.5 px-3">Nov/Dec Check &amp; Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedRows.map((row, idx) => (
                      <tr
                        key={idx}
                        className={
                          !row.isValid
                            ? 'bg-rose-50/50'
                            : row.actionKind === 'create'
                            ? 'bg-white'
                            : row.inNovDecRegistry
                            ? 'bg-emerald-50/35'
                            : 'bg-blue-50/35'
                        }
                      >
                        <td className="py-2.5 px-3 text-slate-400">{idx + 1}</td>
                        <td className="py-2.5 px-3 font-bold text-slate-900">
                          {row.fullName}
                          {row.matchedCohortLabels.length > 0 && (
                            <span className="block text-[11px] font-medium text-blue-800 mt-0.5">
                              Registries: {row.matchedCohortLabels.join(', ')}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">
                          <span className="block font-semibold text-xs">{row.schoolName || 'Sangurur Comprehensive School'}</span>
                          {row.grade && (
                            <span className="text-xs text-emerald-700 font-bold">{row.grade}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-700 font-bold">
                          {row.matchedDigitalId}
                        </td>
                        <td className="py-2.5 px-3 text-xs">
                          {row.isValid ? (
                            <span
                              className={`font-semibold flex items-center space-x-1 ${
                                row.actionKind === 'create'
                                  ? 'text-amber-700'
                                  : row.inNovDecRegistry
                                  ? 'text-emerald-700'
                                  : 'text-blue-700'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5 shrink-0" />
                              <span>{row.actionLabel}</span>
                            </span>
                          ) : (
                            <span className="text-rose-700 font-medium">
                              {row.errors.join(', ')}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </ResponsiveModal>

      {/* NEWLY CREATED LEARNER ACCESS SLIP MODAL */}
      <ResponsiveModal
        open={Boolean(newlyCreatedSlip)}
        onClose={() => setNewlyCreatedSlip(null)}
        headerVariant="none"
        maxWidthClass="max-w-md"
      >
        {newlyCreatedSlip && (
          <div className="p-5 sm:p-6 text-center space-y-4">
            <div className="inline-flex bg-white p-1.5 rounded-2xl border border-slate-200 shadow-xs mx-auto">
              <SchoolLogo className="w-16 h-16" />
            </div>

            <div>
              <span
                className={`text-xs uppercase font-black tracking-widest px-2.5 py-0.5 rounded-full inline-block mb-1.5 ${
                  newlyCreatedSlip.reusedExisting
                    ? 'text-blue-800 bg-blue-100/70'
                    : 'text-emerald-800 bg-emerald-100/70'
                }`}
              >
                {newlyCreatedSlip.reusedExisting
                  ? 'Returning Learner Enrolled'
                  : 'Learner Registered Successfully'}
              </span>
              <h3 className="text-lg font-black text-slate-900">
                {newlyCreatedSlip.reusedExisting
                  ? 'Constant Digital ID Preserved'
                  : 'Official Digital ID Generated'}
              </h3>
              <p className="text-sm text-slate-500 mt-1">
                Student: <strong className="text-slate-800">{newlyCreatedSlip.learner.fullName}</strong>
              </p>
            </div>

            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 text-left space-y-3">
              <div className="flex flex-wrap justify-between items-center gap-1.5 pb-2 border-b border-slate-200">
                <span className="text-sm text-slate-500 font-semibold">Digital ID (Username):</span>
                <span className="text-sm font-mono font-black text-blue-900 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 break-all">
                  {newlyCreatedSlip.learner.digitalId || newlyCreatedSlip.learner.learnerId}
                </span>
              </div>

              <div className="flex flex-wrap justify-between items-center gap-1.5 pb-2 border-b border-slate-200">
                <span className="text-sm text-slate-500 font-semibold">
                  {newlyCreatedSlip.reusedExisting ? 'Password:' : 'Initial Default Password:'}
                </span>
                <span
                  className={`text-sm font-mono font-black px-2 py-0.5 rounded border ${
                    newlyCreatedSlip.reusedExisting
                      ? 'text-slate-700 bg-slate-100 border-slate-200'
                      : 'text-rose-700 bg-rose-50 border-rose-200'
                  }`}
                >
                  {newlyCreatedSlip.initialPassword}
                </span>
              </div>

              <div className="flex flex-wrap justify-between items-center gap-1.5 text-sm">
                <span className="text-slate-500 font-semibold">Assigned Cohort:</span>
                <span className="font-bold text-slate-800">{newlyCreatedSlip.cohortName}</span>
              </div>

              {(newlyCreatedSlip.levelName || newlyCreatedSlip.className) && (
                <div className="flex flex-wrap justify-between items-center gap-1.5 text-sm">
                  <span className="text-slate-500 font-semibold">Level &amp; Class:</span>
                  <span className="font-bold text-emerald-800">
                    {[newlyCreatedSlip.levelName, newlyCreatedSlip.className].filter(Boolean).join(' → ')}
                  </span>
                </div>
              )}

              <div className="flex flex-wrap justify-between items-center gap-1.5 text-sm">
                <span className="text-slate-500 font-semibold">Account Status:</span>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs">
                  {newlyCreatedSlip.reusedExisting ? 'ACTIVE (Constant ID Kept)' : 'ACTIVE (Must Change Password)'}
                </span>
              </div>
            </div>

            <p className="text-xs text-left bg-amber-50 p-3 rounded-xl border border-amber-200 text-amber-900">
              {newlyCreatedSlip.reusedExisting ? (
                <>
                  <strong>Multi-Cohort Continuity:</strong> This returning learner kept their existing Digital ID across cohorts and continues using their current password.
                </>
              ) : (
                <>
                  <strong>Mandatory Protocol:</strong> Upon first login with this Digital ID and default password (123456789), the learner will be blocked from the register until they configure their own private password.
                </>
              )}
            </p>

            <div className="space-y-2 pt-2">
              {!newlyCreatedSlip.reusedExisting && (
                <button
                  type="button"
                  onClick={() => {
                    generateSingleLoginSlipPDF(
                      newlyCreatedSlip.learner,
                      newlyCreatedSlip.cohortName,
                      newlyCreatedSlip.initialPassword
                    );
                  }}
                  className="w-full min-h-[44px] py-2.5 bg-blue-700 hover:bg-blue-800 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-2 shadow-md transition"
                >
                  <Printer className="w-4 h-4 text-amber-300" />
                  <span>Print Official Login Slip (PDF)</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setNewlyCreatedSlip(null)}
                className="w-full min-h-[44px] py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-sm transition"
              >
                Close &amp; Return
              </button>
            </div>
          </div>
        )}
      </ResponsiveModal>

      {/* PASSWORD RESET SUCCESS NOTIFICATION WITH PRINT SLIP */}
      <ResponsiveModal
        open={Boolean(resetSuccessModal)}
        onClose={() => setResetSuccessModal(null)}
        headerVariant="none"
        maxWidthClass="max-w-sm"
      >
        {resetSuccessModal && (
          <div className="p-5 sm:p-6 text-center space-y-4">
            <div className="inline-flex bg-white p-1.5 rounded-2xl border border-slate-200 shadow-xs mx-auto">
              <SchoolLogo className="w-14 h-14" />
            </div>

            <div>
              <span className="text-xs uppercase font-black tracking-widest text-emerald-800 bg-emerald-100/70 px-2.5 py-0.5 rounded-full inline-block mb-1.5">
                Authorised Password Reset
              </span>
              <h3 className="text-base font-black text-slate-900">
                Password Reset to Default
              </h3>
              <p className="text-sm text-slate-500 mt-1">
                Learner: <strong className="text-slate-800">{resetSuccessModal.learnerName}</strong>
              </p>
            </div>

            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-left space-y-2.5">
              <div className="flex flex-wrap justify-between items-center gap-1.5 text-sm pb-1.5 border-b border-slate-200">
                <span className="text-slate-500 font-semibold">Digital ID:</span>
                <span className="font-mono font-bold text-blue-900 bg-blue-50 px-2 py-0.5 rounded break-all">
                  {resetSuccessModal.digitalId}
                </span>
              </div>
              <div className="flex flex-wrap justify-between items-center gap-1.5 text-sm">
                <span className="text-slate-500 font-semibold">Default Password:</span>
                <span className="font-mono font-black text-emerald-800 text-sm">
                  {resetSuccessModal.newInitialPassword}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-500">
              The learner must change this default password upon their next login. This action has been recorded in the institution audit log.
            </p>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  generateSingleLoginSlipPDF(
                    resetSuccessModal.learner,
                    resetSuccessModal.cohortName,
                    resetSuccessModal.newInitialPassword
                  );
                }}
                className="w-full min-h-[44px] py-2.5 bg-blue-700 hover:bg-blue-800 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-2 shadow-md transition"
              >
                <Printer className="w-4 h-4 text-amber-300" />
                <span>Print Official Login Slip (PDF)</span>
              </button>

              <button
                type="button"
                onClick={() => setResetSuccessModal(null)}
                className="w-full min-h-[44px] py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-sm transition"
              >
                Done &amp; Return
              </button>
            </div>
          </div>
        )}
      </ResponsiveModal>

      {/* CONFIRM PASSWORD RESET MODAL */}
      <ResponsiveModal
        open={Boolean(confirmResetTarget)}
        onClose={() => setConfirmResetTarget(null)}
        title="Confirm Password Reset"
        icon={<KeyRound className="w-5 h-5" />}
        headerVariant="amber"
        maxWidthClass="max-w-sm"
        closeDisabled={Boolean(confirmResetTarget && resettingId === confirmResetTarget.id)}
      >
        {confirmResetTarget && (
          <div className="p-5 sm:p-6 space-y-4">
            <p className="text-sm text-slate-600">
              Reset password for <strong>{confirmResetTarget.fullName}</strong> (
              <span className="font-mono break-all">{confirmResetTarget.digitalId || confirmResetTarget.learnerId}</span>) back to default <code className="font-mono font-bold">123456789</code>?
            </p>
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
              The learner will be required to set a new personal password immediately upon their next login, and this reset will be logged in the audit trail.
            </p>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmResetTarget(null)}
                disabled={resettingId === confirmResetTarget.id}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => executeResetPassword(confirmResetTarget)}
                disabled={resettingId === confirmResetTarget.id}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-xl text-sm transition shadow-xs"
              >
                {resettingId === confirmResetTarget.id ? 'Resetting...' : 'Reset to 123456789'}
              </button>
            </div>
          </div>
        )}
      </ResponsiveModal>

      {/* EDIT STUDENT DETAILS MODAL */}
      <ResponsiveModal
        open={Boolean(editingLearner)}
        onClose={() => setEditingLearner(null)}
        title="Edit Student Details"
        subtitle={
          editingLearner
            ? `Digital ID: ${editingLearner.digitalId || editingLearner.learnerId}`
            : undefined
        }
        headerVariant="emerald"
        maxWidthClass="max-w-md"
        closeDisabled={savingEdit}
      >
        {editingLearner && (
          <form onSubmit={handleEditSubmit} className="p-4 sm:p-6 space-y-4">
            {editError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800">
                {editError}
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={editFullName}
                onChange={(e) => setEditFullName(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  School Name *
                </label>
                <input
                  type="text"
                  required
                  list="registered-schools-list"
                  value={editSchoolName}
                  onChange={(e) => setEditSchoolName(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Grade / Class *
                </label>
                <select
                  required
                  value={editGrade}
                  onChange={(e) => setEditGrade(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-emerald-600 outline-none"
                >
                  {!EDUCATION_LEVEL_BANDS.some((b) => b.grades.includes(editGrade)) && editGrade && (
                    <option value={editGrade}>{editGrade}</option>
                  )}
                  {EDUCATION_LEVEL_BANDS.map((band) => (
                    <optgroup key={band.key} label={`${band.label} (${band.shortRange})`}>
                      {band.grades.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Primary Cohort Assignment *
              </label>
              <select
                required
                value={editCohortId}
                onChange={(e) => {
                  const nextCohortId = e.target.value;
                  setEditCohortId(nextCohortId);
                  setEditCohortIds((prev) =>
                    prev.includes(nextCohortId) ? prev : [nextCohortId, ...prev]
                  );
                  const nextClasses = cohortClasses.filter((c) => c.cohortId === nextCohortId);
                  setEditClassId(nextClasses[0]?.id || '');
                }}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              >
                {cohorts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>

            {cohorts.length > 1 && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                <span className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Enrolled Cohorts (Constant Digital ID Preserved Across Bootcamps)
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {cohorts.map((c) => {
                    const isPrimary = c.id === editCohortId;
                    const checked = isPrimary || editCohortIds.includes(c.id);
                    return (
                      <label
                        key={c.id}
                        className={`flex items-center space-x-2 p-2 rounded-lg border text-xs cursor-pointer transition ${
                          checked
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-950 font-semibold'
                            : 'bg-white border-slate-200 text-slate-600'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isPrimary}
                          onChange={(e) => {
                            if (isPrimary) return;
                            const nextChecked = e.target.checked;
                            setEditCohortIds((prev) =>
                              nextChecked
                                ? Array.from(new Set([...prev, c.id]))
                                : prev.filter((id) => id !== c.id)
                            );
                          }}
                          className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                        />
                        <span className="truncate">
                          {c.name} ({c.code})
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {editCohortClasses.length > 0 && (
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Level &amp; Class Assignment
                </label>
                <select
                  value={editClassId}
                  onChange={(e) => setEditClassId(e.target.value)}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-emerald-600 outline-none"
                >
                  <option value="">No specific class selected</option>
                  {cohortLevels
                    .filter((l) => l.cohortId === editCohortId)
                    .map((lvl) => {
                      const classesInLvl = editCohortClasses.filter((c) => c.levelId === lvl.id);
                      if (classesInLvl.length === 0) return null;
                      return (
                        <optgroup key={lvl.id} label={lvl.name}>
                          {classesInLvl.map((cls) => (
                            <option key={cls.id} value={cls.id}>
                              {cls.name} ({cls.code}) {cls.gradeBand ? `• ${cls.gradeBand}` : ''}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                  {editCohortClasses
                    .filter((c) => !cohortLevels.some((l) => l.id === c.levelId))
                    .map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {cls.levelName ? `${cls.levelName} → ` : ''}{cls.name} ({cls.code})
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Gender
                </label>
                <select
                  value={editGender}
                  onChange={(e) => setEditGender(e.target.value as any)}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
                >
                  <option value="">Unspecified</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Age
                </label>
                <input
                  type="number"
                  min={3}
                  max={25}
                  value={editAge}
                  onChange={(e) => setEditAge(e.target.value ? Number(e.target.value) : '')}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Status
                </label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as 'ACTIVE' | 'INACTIVE')}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-emerald-600 outline-none"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Guardian Contact (Optional)
              </label>
              <input
                type="text"
                placeholder="+254 712 345 678"
                value={editGuardian}
                onChange={(e) => setEditGuardian(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-600 outline-none"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingLearner(null)}
                disabled={savingEdit}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow-md transition"
              >
                {savingEdit ? 'Saving Changes...' : 'Save Student Details'}
              </button>
            </div>
          </form>
        )}
      </ResponsiveModal>

      {/* CONFIRM DELETE STUDENT MODAL */}
      <ResponsiveModal
        open={Boolean(confirmDeleteTarget)}
        onClose={() => setConfirmDeleteTarget(null)}
        title="Delete Student Record"
        icon={<Trash2 className="w-5 h-5" />}
        headerVariant="rose"
        maxWidthClass="max-w-sm"
        closeDisabled={Boolean(confirmDeleteTarget && deletingId === confirmDeleteTarget.id)}
      >
        {confirmDeleteTarget && (
          <div className="p-5 sm:p-6 space-y-4">
            <div className="space-y-1.5">
              <p className="text-sm text-slate-600">
                Are you sure you want to permanently delete <strong>{confirmDeleteTarget.fullName}</strong> (
                <span className="font-mono break-all">{confirmDeleteTarget.digitalId || confirmDeleteTarget.learnerId}</span>)?
              </p>
              <p className="text-xs text-slate-500">
                School: <strong className="text-slate-700">{confirmDeleteTarget.schoolName || 'Sangurur Comprehensive School'}</strong>
              </p>
            </div>

            <p className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
              This permanently removes the student&apos;s account, cohort enrollments, and daily register history. This action cannot be undone.
            </p>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteTarget(null)}
                disabled={deletingId === confirmDeleteTarget.id}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => executeDeleteLearner(confirmDeleteTarget)}
                disabled={deletingId === confirmDeleteTarget.id}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold rounded-xl text-sm transition shadow-xs"
              >
                {deletingId === confirmDeleteTarget.id ? 'Deleting...' : 'Delete Student'}
              </button>
            </div>
          </div>
        )}
      </ResponsiveModal>

      {/* BATCH COHORT LEARNER REMOVAL / PERMANENT DELETION MODAL */}
      <ResponsiveModal
        open={Boolean(batchCohortActionModal)}
        onClose={() => setBatchCohortActionModal(null)}
        title={
          batchCohortActionModal?.mode === 'delete'
            ? 'Permanently Delete Learners?'
            : `Manage Learners in ${batchCohortActionModal?.cohort?.name || 'Registry'}`
        }
        icon={<Trash2 className="w-5 h-5" />}
        headerVariant="rose"
        maxWidthClass="max-w-md"
        closeDisabled={processingBatchCohortAction}
      >
        {batchCohortActionModal && (
          <div className="p-5 sm:p-6 space-y-4">
            <p className="text-sm text-slate-700">
              Action target: <strong>{batchCohortActionModal.label}</strong> (
              {batchCohortActionModal.learnerIds.length}{' '}
              {batchCohortActionModal.learnerIds.length === 1 ? 'learner' : 'learners'}).
            </p>

            {batchCohortActionModal.cohort && (
              <div className="space-y-2">
                <label
                  className={`flex items-start space-x-2.5 p-3 rounded-xl border cursor-pointer transition ${
                    batchCohortActionModal.mode === 'remove'
                      ? 'bg-amber-50 border-amber-400'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="batchCohortMode"
                    checked={batchCohortActionModal.mode === 'remove'}
                    onChange={() =>
                      setBatchCohortActionModal((prev) => (prev ? { ...prev, mode: 'remove' } : null))
                    }
                    className="mt-0.5 accent-amber-700"
                  />
                  <div className="text-xs">
                    <span className="font-bold text-slate-900 block">
                      Remove Only from {batchCohortActionModal.cohort.name} ({batchCohortActionModal.cohort.code})
                    </span>
                    <span className="text-slate-600">
                      Unenrolls these learners from this cohort while preserving their constant Digital IDs, April/August/other cohort memberships, and historical attendance logs.
                    </span>
                  </div>
                </label>

                <label
                  className={`flex items-start space-x-2.5 p-3 rounded-xl border cursor-pointer transition ${
                    batchCohortActionModal.mode === 'delete'
                      ? 'bg-rose-50 border-rose-400'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="batchCohortMode"
                    checked={batchCohortActionModal.mode === 'delete'}
                    onChange={() =>
                      setBatchCohortActionModal((prev) => (prev ? { ...prev, mode: 'delete' } : null))
                    }
                    className="mt-0.5 accent-rose-700"
                  />
                  <div className="text-xs">
                    <span className="font-bold text-rose-950 block">
                      Permanently Delete Learner Accounts &amp; Registers
                    </span>
                    <span className="text-rose-800">
                      Deletes these learner accounts, Digital IDs, all cohort memberships, and attendance records permanently. Cannot be undone.
                    </span>
                  </div>
                </label>
              </div>
            )}

            {!batchCohortActionModal.cohort && (
              <p className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg p-3">
                This permanently deletes the {batchCohortActionModal.learnerIds.length} selected learner account(s), all cohort memberships, and daily attendance records.
              </p>
            )}

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setBatchCohortActionModal(null)}
                disabled={processingBatchCohortAction}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeBatchCohortLearnerAction}
                disabled={processingBatchCohortAction}
                className={`w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-white font-bold rounded-xl text-sm transition cursor-pointer disabled:opacity-50 ${
                  batchCohortActionModal.mode === 'delete'
                    ? 'bg-rose-700 hover:bg-rose-800'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {processingBatchCohortAction
                  ? 'Processing...'
                  : batchCohortActionModal.mode === 'delete'
                  ? `Delete ${batchCohortActionModal.learnerIds.length} Permanently`
                  : `Remove ${batchCohortActionModal.learnerIds.length} from ${batchCohortActionModal.cohort?.code || 'Cohort'}`}
              </button>
            </div>
          </div>
        )}
      </ResponsiveModal>

      {/* ASSIGN LEARNER(S) TO VARIOUS COHORTS MODAL */}
      <ResponsiveModal
        open={Boolean(cohortAssignModal)}
        onClose={() => {
          if (!assigningCohorts) setCohortAssignModal(null);
        }}
        title={
          cohortAssignModal?.mode === 'sync' && cohortAssignModal.learners.length === 1
            ? `Manage Cohorts: ${cohortAssignModal.learners[0].fullName}`
            : `Add ${cohortAssignModal?.learners.length || 0} Learner${
                (cohortAssignModal?.learners.length || 0) === 1 ? '' : 's'
              } to Cohorts`
        }
        subtitle={
          cohortAssignModal?.learners.length === 1
            ? `Constant Digital ID: ${
                cohortAssignModal.learners[0].digitalId ||
                cohortAssignModal.learners[0].learnerId
              }`
            : 'Constant Digital IDs are preserved across every cohort'
        }
        icon={<Layers className="w-5 h-5" />}
        headerVariant="emerald"
        maxWidthClass="max-w-lg"
        closeDisabled={assigningCohorts}
      >
        {cohortAssignModal && (
          <form onSubmit={executeCohortAssignSubmit} className="p-4 sm:p-6 space-y-4">
            {assignCohortsError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800">
                {assignCohortsError}
              </div>
            )}

            <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3 text-xs text-blue-950 space-y-1">
              <p className="font-bold">
                {cohortAssignModal.mode === 'sync'
                  ? 'Check all cohorts where this learner should be enrolled:'
                  : `Adding ${cohortAssignModal.learners.length} selected learner${
                      cohortAssignModal.learners.length === 1 ? '' : 's'
                    } to the checked cohorts:`}
              </p>
              <p className="text-blue-800">
                Each learner keeps one permanent Digital ID and password while their class/level is automatically matched by grade per cohort.
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Select Cohorts ({assignModalCohortIds.length} selected)
                </label>
                {orderedCohorts.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (assignModalCohortIds.length === orderedCohorts.length) {
                        setAssignModalCohortIds([]);
                        setAssignModalClassId('');
                      } else {
                        setAssignModalCohortIds(orderedCohorts.map((c) => c.id).slice(0, 20));
                        setAssignModalClassId('');
                      }
                    }}
                    className="text-xs font-bold text-emerald-700 hover:underline cursor-pointer"
                  >
                    {assignModalCohortIds.length === orderedCohorts.length ? 'Clear All' : 'Select All'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-2 max-h-64 overflow-y-auto pr-1">
                {orderedCohorts.map((c) => {
                  const checked = assignModalCohortIds.includes(c.id);
                  const singleTarget =
                    cohortAssignModal.learners.length === 1 ? cohortAssignModal.learners[0] : null;
                  const alreadyEnrolledCount = cohortAssignModal.learners.filter((l) =>
                    isLearnerInCohort(l, c)
                  ).length;

                  return (
                    <label
                      key={c.id}
                      className={`flex items-start space-x-2.5 p-3 rounded-xl border text-xs cursor-pointer transition ${
                        checked
                          ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const nextChecked = e.target.checked;
                          setAssignModalCohortIds((prev) => {
                            const next = nextChecked
                              ? Array.from(new Set([...prev, c.id])).slice(0, 20)
                              : prev.filter((id) => id !== c.id);
                            if (next.length !== 1) setAssignModalClassId('');
                            return next;
                          });
                        }}
                        className="mt-0.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="font-extrabold text-sm text-slate-900">
                            {c.name}
                          </span>
                          <span className="font-mono text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                            {c.code}
                          </span>
                        </div>
                        <p className="text-slate-500 mt-0.5">
                          {c.programme}
                          {c.startDate && c.endDate ? ` • ${c.startDate} to ${c.endDate}` : ''}
                        </p>
                        {!singleTarget && alreadyEnrolledCount > 0 && (
                          <span className="inline-block mt-1 px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 font-semibold">
                            {alreadyEnrolledCount} of {cohortAssignModal.learners.length} already enrolled
                          </span>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {assignModalCohortIds.length === 1 && (() => {
              const singleTargetCohortId = assignModalCohortIds[0];
              const classesInTarget = cohortClasses.filter((cls) => cls.cohortId === singleTargetCohortId);
              if (classesInTarget.length === 0) return null;
              return (
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Class / Level inside Selected Cohort
                  </label>
                  <select
                    value={assignModalClassId}
                    onChange={(e) => setAssignModalClassId(e.target.value)}
                    className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-emerald-600 outline-none"
                  >
                    <option value="">Auto-match class by learner&apos;s grade</option>
                    {classesInTarget.map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {cls.levelName ? `${cls.levelName} → ` : ''}{cls.name} ({cls.code})
                      </option>
                    ))}
                  </select>
                </div>
              );
            })()}

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCohortAssignModal(null)}
                disabled={assigningCohorts}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={assigningCohorts || (cohortAssignModal.mode === 'add' && assignModalCohortIds.length === 0)}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow-md transition cursor-pointer"
              >
                {assigningCohorts
                  ? 'Saving Enrollments...'
                  : cohortAssignModal.mode === 'sync'
                  ? 'Save Cohort Enrollments'
                  : `Enroll in ${assignModalCohortIds.length} Cohort${assignModalCohortIds.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </form>
        )}
      </ResponsiveModal>

      {/* DIGITAL LEARNER ID CARD MODAL */}
      {idCardTarget && (
        <DigitalIdCardModal
          learner={idCardTarget.learner}
          cohortName={idCardTarget.cohortName}
          onClose={() => setIdCardTarget(null)}
        />
      )}
    </div>
  );
};
