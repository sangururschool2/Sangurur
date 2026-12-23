import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  Cohort,
  CohortClass,
  CohortLevel,
  Learner,
  DailyRegister,
  AttendanceStatus,
  WeeklyTimetableEntry,
  UnderstandingLevel,
} from '../../types';
import {
  verifyDailyRegister,
  correctAttendance,
  logTeacherAttendanceEntry,
  bulkUploadHistoricalAttendanceDirect,
  markBatchAttendance,
  deleteDailyRegister,
  clearCohortAttendanceRegister,
  invalidateDailyRegistersCache,
} from '../../services/dataService';
import {
  exportRegistersToExcel,
  parseAttendanceExcel,
  downloadAttendanceUploadTemplate,
  ParsedAttendanceRow,
} from '../../services/excelService';
import { generateDailyAttendancePDF } from '../../services/pdfReportGenerator';
import {
  sortCohortsChronologically,
  doesRegisterBelongToCohort,
  computeCohortAttendanceStats,
  isLearnerInCohort,
  isPreviousHolidayCohort,
  resolveHistoricalCohortDate,
  getCohortTrainingWindow,
} from '../../utils/cohortUtils';
import {
  formatRegisterTopicsDisplay,
} from '../../utils/syllabusCoverageUtils';
import {
  filterTimetableEntriesForLearner,
  retrieveDayTimetableLesson,
} from '../../utils/timetableAlignUtils';
import { SchoolLogo } from '../common/SchoolLogo';
import { useAuth } from '../../context/AuthContext';
import { auth } from '../../services/firebase';
import { teacherFetch } from '../../utils/authHeaders';
import { ResponsiveModal } from '../common/ResponsiveUI';
import { AttendanceListDownloadModal } from './AttendanceListDownloadModal';
import {
  ClipboardCheck,
  Search,
  CheckCircle,
  CheckSquare,
  UserX,
  FileSpreadsheet,
  Printer,
  Edit3,
  X,
  AlertCircle,
  Upload,
  Download,
  CalendarDays,
  Users,
  ZapOff,
  Trash2,
  Brain,
} from 'lucide-react';

const TEACHER_NON_STUDY_REASONS = [
  'Power blackout',
  'Internet / Network outage',
  'Teacher unavailable / Staff meeting',
  'Computer lab maintenance',
  'School assembly / Co-curricular event',
  'Heavy rain / Weather disruption',
  'Other reason',
];

type BatchChoice = AttendanceStatus | 'present_no_study' | '';
type CorrectionChoice = AttendanceStatus | 'present_no_study';
type ManualChoice = 'present' | 'present_no_study' | 'late' | 'absent' | 'excused';
type UnderstandingCountsMap = Record<UnderstandingLevel, number>;

const EMPTY_UNDERSTANDING_COUNTS: UnderstandingCountsMap = {
  excellent: 0,
  good: 0,
  fair: 0,
  needs_support: 0,
};

const UNDERSTANDING_LEVEL_OPTIONS: Array<{
  value: UnderstandingLevel;
  label: string;
  shortLabel: string;
  pillActive: string;
  cardBorder: string;
  labelColor: string;
}> = [
  {
    value: 'excellent',
    label: 'Excellent',
    shortLabel: 'Exc',
    pillActive: 'bg-emerald-700 text-white border-emerald-700',
    cardBorder: 'border-emerald-200 bg-emerald-50/70',
    labelColor: 'text-emerald-900',
  },
  {
    value: 'good',
    label: 'Good',
    shortLabel: 'Good',
    pillActive: 'bg-blue-700 text-white border-blue-700',
    cardBorder: 'border-blue-200 bg-blue-50/70',
    labelColor: 'text-blue-900',
  },
  {
    value: 'fair',
    label: 'Fair',
    shortLabel: 'Fair',
    pillActive: 'bg-amber-600 text-white border-amber-700',
    cardBorder: 'border-amber-200 bg-amber-50/70',
    labelColor: 'text-amber-900',
  },
  {
    value: 'needs_support',
    label: 'Needs Support',
    shortLabel: 'Support',
    pillActive: 'bg-rose-700 text-white border-rose-700',
    cardBorder: 'border-rose-200 bg-rose-50/70',
    labelColor: 'text-rose-900',
  },
];

function countUnderstandingAssignments(
  map: Record<string, UnderstandingLevel | ''>,
  studyingLearners: Learner[]
): UnderstandingCountsMap {
  const counts: UnderstandingCountsMap = {
    excellent: 0,
    good: 0,
    fair: 0,
    needs_support: 0,
  };
  studyingLearners.forEach((l) => {
    const level = map[l.id];
    if (level && level in counts) {
      counts[level] += 1;
    }
  });
  return counts;
}

function distributeUnderstandingCounts(
  counts: UnderstandingCountsMap,
  studyingLearners: Learner[]
): Record<string, UnderstandingLevel | ''> {
  const next: Record<string, UnderstandingLevel | ''> = {};
  let idx = 0;
  (['excellent', 'good', 'fair', 'needs_support'] as UnderstandingLevel[]).forEach((level) => {
    const target = Math.max(0, counts[level] || 0);
    for (let i = 0; i < target && idx < studyingLearners.length; i++) {
      next[studyingLearners[idx].id] = level;
      idx += 1;
    }
  });
  return next;
}

interface AttendanceRegisterViewProps {
  cohorts: Cohort[];
  cohortLevels?: CohortLevel[];
  cohortClasses?: CohortClass[];
  weeklyTimetables?: WeeklyTimetableEntry[];
  learners: Learner[];
  registers: DailyRegister[];
  currentTeacherId: string;
  currentTeacherName: string;
  onRefresh: () => Promise<void>;
  initialCohortFilter?: string;
}

export const AttendanceRegisterView: React.FC<AttendanceRegisterViewProps> = ({
  cohorts,
  cohortLevels = [],
  cohortClasses = [],
  weeklyTimetables = [],
  learners,
  registers,
  currentTeacherId,
  currentTeacherName,
  onRefresh,
  initialCohortFilter = 'all',
}) => {
  const { teacherToken } = useAuth();
  // Nairobi local date
  const nairobiToday = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const nairobiYesterday = useMemo(() => {
    const [y, m, d] = nairobiToday.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  }, [nairobiToday]);

  const [selectedDate, setSelectedDate] = useState<string>('');
  const [selectedCohortId, setSelectedCohortId] = useState<string>(initialCohortFilter || 'all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [showAttendanceListModal, setShowAttendanceListModal] = useState<boolean>(false);

  const orderedCohorts = useMemo(() => sortCohortsChronologically(cohorts), [cohorts]);
  const cohortSummaries = useMemo(
    () => computeCohortAttendanceStats(cohorts, learners, registers),
    [cohorts, learners, registers]
  );

  const previousHolidayActions = useMemo(() => {
    return cohortSummaries
      .filter((s) => isPreviousHolidayCohort(s.cohort, nairobiToday))
      .map((s) => {
        const cohortLearners = learners.filter((l) => isLearnerInCohort(l, s.cohort));
        const cohortRegs = registers.filter((r) => doesRegisterBelongToCohort(r, s.cohort));
        const loggedLearnerKeys = new Set<string>();
        cohortRegs.forEach((r) => {
          if (r.learnerDocId) loggedLearnerKeys.add(r.learnerDocId);
          if (r.learnerId) loggedLearnerKeys.add(r.learnerId);
        });
        const unmarkedLearners = cohortLearners.filter(
          (l) => !loggedLearnerKeys.has(l.id) && !loggedLearnerKeys.has(l.digitalId || l.learnerId)
        );
        return {
          cohort: s.cohort,
          enrolledLearners: cohortLearners,
          unmarkedLearners,
          targetDate: resolveHistoricalCohortDate(s.cohort, nairobiToday),
          attendedCount: s.attendedLearnersCount,
        };
      });
  }, [cohortSummaries, learners, registers, nairobiToday]);

  const [registerViewMode, setRegisterViewMode] = useState<'aligned' | 'logs'>(() =>
    initialCohortFilter && initialCohortFilter !== 'all' ? 'aligned' : 'logs'
  );
  const [inlineMarkingLearnerId, setInlineMarkingLearnerId] = useState<string | null>(null);

  const selectCohortRegister = useCallback(
    (nextCohortId: string) => {
      setSelectedCohortId(nextCohortId);
      setSelectedDate('');
      setRegisterViewMode(nextCohortId === 'all' ? 'logs' : 'aligned');
    },
    []
  );

  useEffect(() => {
    if (!initialCohortFilter || initialCohortFilter === 'all') {
      setSelectedCohortId('all');
      return;
    }
    selectCohortRegister(initialCohortFilter);
  }, [initialCohortFilter, selectCohortRegister]);

  // Correction Modal
  const [correctingRegister, setCorrectingRegister] = useState<DailyRegister | null>(null);
  const [newStatus, setNewStatus] = useState<CorrectionChoice>('present');
  const [correctionNonStudyChip, setCorrectionNonStudyChip] = useState<string>('Power blackout');
  const [correctionNonStudyReason, setCorrectionNonStudyReason] = useState<string>('Power blackout');
  const [correctionReason, setCorrectionReason] = useState<string>('');
  const [submittingCorrection, setSubmittingCorrection] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [correctionError, setCorrectionError] = useState<string | null>(null);

  // Manual Single-Entry Logging Modal (Present / Present - Did Not Study / Late / Absent / Excused)
  const [showManualModal, setShowManualModal] = useState(false);
  const [manualCohortId, setManualCohortId] = useState(cohorts[0]?.id || '');
  const [manualDate, setManualDate] = useState(nairobiYesterday);
  const [manualLearnerId, setManualLearnerId] = useState('');
  const [manualStatus, setManualStatus] = useState<ManualChoice>('present');
  const [manualUnderstanding, setManualUnderstanding] = useState<UnderstandingLevel | ''>('');
  const [manualNonStudyChip, setManualNonStudyChip] = useState<string>('Power blackout');
  const [manualNonStudyReason, setManualNonStudyReason] = useState<string>('Power blackout');
  const [manualReason, setManualReason] = useState('');
  const [submittingManual, setSubmittingManual] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);

  // Batch Roll-Call ("Mark Whole Register") Modal
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [batchCohortId, setBatchCohortId] = useState(cohorts[0]?.id || '');
  const [batchDate, setBatchDate] = useState(nairobiYesterday);
  const [batchTopic, setBatchTopic] = useState('');
  const [batchConflictMode, setBatchConflictMode] = useState<'skip' | 'overwrite'>('skip');
  const [batchSearch, setBatchSearch] = useState('');
  const [batchStatuses, setBatchStatuses] = useState<Record<string, BatchChoice>>({});
  const [batchUnderstandings, setBatchUnderstandings] = useState<Record<string, UnderstandingLevel | ''>>({});
  const [batchUnderstandingCounts, setBatchUnderstandingCounts] = useState<UnderstandingCountsMap>(
    EMPTY_UNDERSTANDING_COUNTS
  );
  const [batchNonStudyChip, setBatchNonStudyChip] = useState<string>('Power blackout');
  const [batchNonStudyReason, setBatchNonStudyReason] = useState<string>('Power blackout');
  const [batchLearnerReasons, setBatchLearnerReasons] = useState<Record<string, string>>({});
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchSuccessBanner, setBatchSuccessBanner] = useState<string | null>(null);
  const [markingAllCohortId, setMarkingAllCohortId] = useState<string | null>(null);

  // Historical / Previous Dates Excel Upload Modal
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadCohortId, setUploadCohortId] = useState(cohorts[0]?.id || '');
  const [uploadSessionLabel, setUploadSessionLabel] = useState('April Holiday Attendance');
  const [uploadConflictMode, setUploadConflictMode] = useState<'skip' | 'overwrite'>('skip');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadDetectedFormat, setUploadDetectedFormat] = useState<'row' | 'matrix' | null>(null);
  const [uploadParsedRows, setUploadParsedRows] = useState<ParsedAttendanceRow[]>([]);
  const [uploadParsing, setUploadParsing] = useState(false);
  const [uploadSubmitting, setUploadSubmitting] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadResult, setUploadResult] = useState<{
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    failedCount: number;
    errors: string[];
    uploadedDates: string[];
  } | null>(null);

  // Delete single entry / Delete cohort registry state
  const [confirmDeleteReg, setConfirmDeleteReg] = useState<DailyRegister | null>(null);
  const [deletingRegId, setDeletingRegId] = useState<string | null>(null);
  const [showDeleteRegistryModal, setShowDeleteRegistryModal] = useState<boolean>(false);
  const [deleteRegistryCohortId, setDeleteRegistryCohortId] = useState<string>('');
  const [deleteRegistryScope, setDeleteRegistryScope] = useState<'date' | 'all'>('all');
  const [deletingRegistry, setDeletingRegistry] = useState<boolean>(false);
  const [deleteRegistryError, setDeleteRegistryError] = useState<string | null>(null);

  const activeCohort = useMemo(
    () =>
      selectedCohortId === 'all'
        ? null
        : orderedCohorts.find((c) => c.id === selectedCohortId) || null,
    [selectedCohortId, orderedCohorts]
  );

  const activeCohortWindow = useMemo(
    () => (activeCohort ? getCohortTrainingWindow(activeCohort, nairobiToday) : null),
    [activeCohort, nairobiToday]
  );

  const manualTargetCohort = useMemo(
    () => orderedCohorts.find((c) => c.id === manualCohortId) || orderedCohorts[0] || null,
    [orderedCohorts, manualCohortId]
  );

  const manualCohortWindow = useMemo(
    () => (manualTargetCohort ? getCohortTrainingWindow(manualTargetCohort, nairobiToday) : null),
    [manualTargetCohort, nairobiToday]
  );

  const cohortScopedRegisters = useMemo(() => {
    if (selectedCohortId === 'all') return registers;
    if (activeCohort) {
      return registers.filter((r) => doesRegisterBelongToCohort(r, activeCohort));
    }
    return registers.filter((r) => r.cohortId === selectedCohortId);
  }, [registers, selectedCohortId, activeCohort]);

  const cohortLoggedDates = useMemo(() => {
    const dates = new Set<string>();
    cohortScopedRegisters.forEach((r) => {
      if (r.date) dates.add(r.date);
    });
    return Array.from(dates).sort((a, b) => b.localeCompare(a));
  }, [cohortScopedRegisters]);

  // Effective date used for Daily Cohort Alignment & 1-Click Cohort Marking
  const alignedSessionDate = useMemo(() => {
    if (selectedDate && /^\d{4}-\d{2}-\d{2}$/.test(selectedDate) && selectedDate < nairobiToday) {
      return selectedDate;
    }
    if (activeCohort) {
      return cohortLoggedDates[0] || activeCohortWindow?.defaultPreviousRegisterDate || nairobiYesterday;
    }
    return cohortLoggedDates[0] || nairobiYesterday;
  }, [selectedDate, nairobiToday, activeCohort, cohortLoggedDates, activeCohortWindow, nairobiYesterday]);

  // Aligned Daily Roster for the selected cohort on alignedSessionDate
  const alignedCohortRoster = useMemo(() => {
    if (!activeCohort) return [];
    const cohortTimetables = weeklyTimetables.filter((w) => w.cohortId === activeCohort.id);
    const cohortLevelsScoped = cohortLevels.filter((l) => l.cohortId === activeCohort.id);
    const cohortClassesScoped = cohortClasses.filter((c) => c.cohortId === activeCohort.id);
    const enrolled = learners
      .filter((l) => isLearnerInCohort(l, activeCohort))
      .sort((a, b) => (a.fullName || '').localeCompare(b.fullName || ''));

    const regByLearnerKey = new Map<string, DailyRegister>();
    cohortScopedRegisters.forEach((r) => {
      if (r.date !== alignedSessionDate) return;
      if (r.learnerDocId) regByLearnerKey.set(r.learnerDocId, r);
      if (r.learnerId) regByLearnerKey.set(r.learnerId, r);
    });

    return enrolled.map((learner) => {
      const reg =
        regByLearnerKey.get(learner.id) ||
        (learner.digitalId ? regByLearnerKey.get(learner.digitalId) : undefined) ||
        (learner.learnerId ? regByLearnerKey.get(learner.learnerId) : undefined) ||
        null;

      const { entries: alignedTtEntries, resolution } = filterTimetableEntriesForLearner({
        entries: cohortTimetables,
        learner,
        cohort: activeCohort,
        levels: cohortLevelsScoped,
        classes: cohortClassesScoped,
      });
      const dayLesson = retrieveDayTimetableLesson({
        entries: alignedTtEntries,
        dateYmd: alignedSessionDate,
      });

      return {
        learner,
        register: reg,
        classLabel:
          reg?.className ||
          resolution.resolvedClass?.name ||
          learner.className ||
          resolution.tierLabel ||
          learner.grade ||
          'General',
        levelLabel:
          reg?.levelName ||
          resolution.resolvedLevel?.name ||
          learner.levelName ||
          '',
        scheduledArea:
          reg?.learningAreaTitle || dayLesson.primarySlot?.learningArea || '',
        scheduledTopic:
          reg ? formatRegisterTopicsDisplay(reg) : dayLesson.primarySlot?.topicTitle || 'Scheduled Bootcamp Session',
      };
    });
  }, [
    activeCohort,
    weeklyTimetables,
    cohortLevels,
    cohortClasses,
    learners,
    cohortScopedRegisters,
    alignedSessionDate,
  ]);

  const filteredAlignedRoster = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return alignedCohortRoster.filter((row) => {
      const reg = row.register;
      const matchesStatus =
        selectedStatus === 'all'
          ? true
          : selectedStatus === 'unmarked'
          ? !reg
          : selectedStatus === 'present_no_study'
          ? reg?.status === 'present' && reg?.didStudy === false
          : reg?.status === selectedStatus;
      const matchesSearch =
        !q ||
        (row.learner.fullName || '').toLowerCase().includes(q) ||
        (row.learner.digitalId || '').toLowerCase().includes(q) ||
        (row.learner.learnerId || '').toLowerCase().includes(q) ||
        row.classLabel.toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [alignedCohortRoster, selectedStatus, searchTerm]);

  const alignedRosterSummary = useMemo(() => {
    const total = alignedCohortRoster.length;
    const marked = alignedCohortRoster.filter((r) => Boolean(r.register)).length;
    const unmarkedLearners = alignedCohortRoster.filter((r) => !r.register).map((r) => r.learner);
    const present = alignedCohortRoster.filter((r) => r.register?.status === 'present').length;
    const late = alignedCohortRoster.filter((r) => r.register?.status === 'late').length;
    const absent = alignedCohortRoster.filter((r) => r.register?.status === 'absent').length;
    const excused = alignedCohortRoster.filter((r) => r.register?.status === 'excused').length;
    return {
      total,
      marked,
      unmarkedCount: unmarkedLearners.length,
      unmarkedLearners,
      present,
      late,
      absent,
      excused,
    };
  }, [alignedCohortRoster]);

  // Filter registers
  const filteredRegisters = cohortScopedRegisters.filter((r) => {
    const matchesDate = !selectedDate || r.date === selectedDate;
    const matchesStatus =
      selectedStatus === 'all' || selectedStatus === 'unmarked'
        ? true
        : selectedStatus === 'present_no_study'
        ? r.status === 'present' && r.didStudy === false
        : r.status === selectedStatus;
    const matchesSearch =
      r.learnerName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      r.learnerId.toLowerCase().includes(searchTerm.toLowerCase());
    return matchesDate && matchesStatus && matchesSearch;
  });

  const activeRegisterStats = useMemo(() => {
    const uniqueAttended = new Set<string>();
    let present = 0;
    let late = 0;
    let absent = 0;
    let excused = 0;
    let pending = 0;
    filteredRegisters.forEach((r) => {
      if (r.status === 'present') {
        present += 1;
        uniqueAttended.add(r.learnerDocId || r.learnerId);
      } else if (r.status === 'late') {
        late += 1;
        uniqueAttended.add(r.learnerDocId || r.learnerId);
      } else if (r.status === 'absent') {
        absent += 1;
      } else if (r.status === 'excused') {
        excused += 1;
      }
      if (r.verificationStatus === 'pending_verification') {
        pending += 1;
      }
    });
    return {
      uniqueAttended: uniqueAttended.size,
      present,
      late,
      absent,
      excused,
      pending,
    };
  }, [filteredRegisters]);

  // Verify submission
  const handleVerify = async (r: DailyRegister) => {
    setActionError(null);
    try {
      await verifyDailyRegister(r.id, currentTeacherId, teacherToken);
      await onRefresh();
    } catch (err: any) {
      setActionError(err.message || 'Error verifying register');
    }
  };

  // Delete single attendance register entry
  const handleConfirmDeleteSingleRegister = async () => {
    if (!confirmDeleteReg) return;
    setDeletingRegId(confirmDeleteReg.id);
    setActionError(null);
    try {
      await deleteDailyRegister(
        {
          register: confirmDeleteReg,
          teacherId: currentTeacherId,
          teacherName: currentTeacherName,
        },
        teacherToken
      );
      const removedLabel = `${confirmDeleteReg.learnerName} (${confirmDeleteReg.date})`;
      setConfirmDeleteReg(null);
      setBatchSuccessBanner(`Deleted attendance entry for ${removedLabel}.`);
      await onRefresh();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to delete register entry');
      setConfirmDeleteReg(null);
    } finally {
      setDeletingRegId(null);
    }
  };

  const handleOpenDeleteRegistryModal = () => {
    const targetCohortId =
      selectedCohortId !== 'all' ? selectedCohortId : orderedCohorts[0]?.id || '';
    const targetCohortObj = orderedCohorts.find((c) => c.id === targetCohortId) || null;
    const hasDateEntries = Boolean(
      selectedDate &&
        targetCohortObj &&
        registers.some((r) => doesRegisterBelongToCohort(r, targetCohortObj) && r.date === selectedDate)
    );
    setDeleteRegistryCohortId(targetCohortId);
    setDeleteRegistryScope(hasDateEntries ? 'date' : 'all');
    setDeleteRegistryError(null);
    setShowDeleteRegistryModal(true);
  };

  const handleConfirmDeleteCohortRegistry = async () => {
    const targetCohortObj = orderedCohorts.find((c) => c.id === deleteRegistryCohortId);
    if (!targetCohortObj) {
      setDeleteRegistryError('Please select a cohort registry to delete.');
      return;
    }
    setDeletingRegistry(true);
    setDeleteRegistryError(null);
    setActionError(null);
    try {
      const dateToClear = deleteRegistryScope === 'date' && selectedDate ? selectedDate : undefined;
      const result = await clearCohortAttendanceRegister(
        {
          cohortId: targetCohortObj.id,
          cohortCode: targetCohortObj.code,
          cohortName: targetCohortObj.name,
          date: dateToClear,
          teacherId: currentTeacherId,
          teacherName: currentTeacherName,
        },
        teacherToken
      );
      setShowDeleteRegistryModal(false);
      setBatchSuccessBanner(
        `Deleted ${result.deletedCount} attendance ${
          result.deletedCount === 1 ? 'entry' : 'entries'
        } from ${targetCohortObj.name}${dateToClear ? ` (${dateToClear})` : ' (entire registry)'}.`
      );
      await onRefresh();
    } catch (err: any) {
      setDeleteRegistryError(err?.message || 'Failed to delete cohort attendance registry.');
    } finally {
      setDeletingRegistry(false);
    }
  };

  // Open correction modal
  const handleOpenCorrection = (r: DailyRegister) => {
    setCorrectingRegister(r);
    if (r.status === 'present' && r.didStudy === false) {
      setNewStatus('present_no_study');
      const existingReason = r.nonStudyReason || 'Power blackout';
      const isPreset = TEACHER_NON_STUDY_REASONS.includes(existingReason);
      setCorrectionNonStudyChip(isPreset ? existingReason : 'Other reason');
      setCorrectionNonStudyReason(existingReason);
    } else {
      setNewStatus(r.status);
      setCorrectionNonStudyChip('Power blackout');
      setCorrectionNonStudyReason('Power blackout');
    }
    setCorrectionReason('');
    setCorrectionError(null);
  };

  // Submit correction with audit trail
  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctingRegister) return;
    if (!correctionReason.trim()) {
      setCorrectionError('Please specify the pedagogical or administrative reason for this correction.');
      return;
    }

    const isNoStudyCorrection = newStatus === 'present_no_study';
    const statedNonStudyReason = correctionNonStudyReason.trim();
    if (isNoStudyCorrection && !statedNonStudyReason) {
      setCorrectionError('Please state the reason why the learner was present but did not study.');
      return;
    }

    const resolvedStatus: AttendanceStatus = isNoStudyCorrection ? 'present' : newStatus;
    const studyOptions =
      resolvedStatus === 'present' || resolvedStatus === 'late'
        ? {
            didStudy: !isNoStudyCorrection,
            nonStudyReason: isNoStudyCorrection ? statedNonStudyReason : null,
          }
        : undefined;

    setCorrectionError(null);
    setSubmittingCorrection(true);
    try {
      await correctAttendance(
        correctingRegister,
        resolvedStatus,
        correctionReason.trim(),
        currentTeacherId,
        currentTeacherName,
        teacherToken,
        studyOptions
      );
      await onRefresh();
      setCorrectingRegister(null);
    } catch (err: any) {
      setCorrectionError(err.message || 'Error correcting attendance');
    } finally {
      setSubmittingCorrection(false);
    }
  };

  // Submit single-learner manual entry (Present / Present - Did Not Study / Late / Absent / Excused)
  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cohort = cohorts.find((c) => c.id === manualCohortId);
    const learner = learners.find((l) => l.id === manualLearnerId);

    if (!cohort || !learner) {
      setManualError('Please select both a valid cohort and learner.');
      return;
    }
    const cohortWin = getCohortTrainingWindow(cohort, nairobiToday);
    const targetDate = manualDate || cohortWin.defaultPreviousRegisterDate;
    if (targetDate >= nairobiToday) {
      setManualError(`Today's attendance marking (${nairobiToday}) is disabled. Please choose a previous date before ${nairobiToday}.`);
      return;
    }
    if (cohortWin.startDate && targetDate < cohortWin.startDate) {
      setManualError(`Date ${targetDate} is before ${cohort.name}'s start date (${cohortWin.startDate}).`);
      return;
    }
    if (cohortWin.endDate && targetDate > cohortWin.maxAllowedRegisterDate) {
      setManualError(`Date ${targetDate} is after ${cohort.name}'s training end date (${cohortWin.maxAllowedRegisterDate}).`);
      return;
    }

    const isNoStudy = manualStatus === 'present_no_study';
    const isStudyingStatus = manualStatus === 'present' || manualStatus === 'late';
    const statedNoStudyReason = manualNonStudyReason.trim();
    if (isNoStudy && !statedNoStudyReason) {
      setManualError('Please state why the learner was present but did not study (e.g. Power blackout or other reason).');
      return;
    }

    setManualError(null);
    setSubmittingManual(true);
    try {
      await logTeacherAttendanceEntry(
        {
          cohortId: cohort.id,
          cohortCode: cohort.code,
          learnerDocId: learner.id,
          learnerId: learner.digitalId || learner.learnerId,
          learnerName: learner.fullName,
          date: targetDate,
          status: isNoStudy ? 'present' : manualStatus,
          didStudy: isNoStudy ? false : isStudyingStatus ? true : undefined,
          nonStudyReason: isNoStudy ? statedNoStudyReason : null,
          understandingLevel: isStudyingStatus && manualUnderstanding ? manualUnderstanding : null,
          teacherId: currentTeacherId,
          teacherName: currentTeacherName,
          reason:
            manualReason.trim() ||
            (isNoStudy
              ? `Present — Did not study (${statedNoStudyReason})`
              : `Teacher marked ${manualStatus}`),
        },
        teacherToken
      );
      await onRefresh();
      setSelectedCohortId(cohort.id);
      setSelectedDate(targetDate);
      setShowManualModal(false);
      setManualReason('');
      setManualLearnerId('');
      setManualUnderstanding('');
      setManualNonStudyChip('Power blackout');
      setManualNonStudyReason('Power blackout');
      setBatchSuccessBanner(
        `Recorded ${learner.fullName} (${isNoStudy ? 'Present — Did Not Study' : manualStatus}) for ${cohort.name} on ${targetDate}.`
      );
    } catch (err: any) {
      setManualError(err.message || 'Error logging entry');
    } finally {
      setSubmittingManual(false);
    }
  };

  // Export Daily Attendance PDF
  const handleExportPDF = () => {
    const targetCohort = cohorts.find((c) => c.id === selectedCohortId) || {
      id: 'all',
      name: 'All School Cohorts',
      code: 'SCS-ALL',
      programme: 'General',
    } as Cohort;

    generateDailyAttendancePDF(filteredRegisters, targetCohort, selectedDate || 'All Dates', {
      learners,
      cohorts,
      levels: cohortLevels,
      classes: cohortClasses,
      timetableEntries: weeklyTimetables,
    });
  };

  // Export Excel
  const handleExportExcel = () => {
    const cohortTag = activeCohort ? activeCohort.code : 'ALL';
    exportRegistersToExcel(
      filteredRegisters,
      `SDLR_Attendance_${cohortTag}_${selectedDate || 'all_dates'}`,
      {
        learners,
        cohorts,
        levels: cohortLevels,
        classes: cohortClasses,
        timetableEntries: weeklyTimetables,
        fallbackCohort: activeCohort,
      }
    );
  };

  // Batch Roll-Call ("Mark Whole Register") Helpers
  const batchTargetCohort = useMemo(
    () => orderedCohorts.find((c) => c.id === batchCohortId) || orderedCohorts[0] || null,
    [orderedCohorts, batchCohortId]
  );

  const batchCohortLearners = useMemo(() => {
    if (!batchTargetCohort) return [];
    return learners
      .filter((l) => isLearnerInCohort(l, batchTargetCohort))
      .sort((a, b) => (a.fullName || '').localeCompare(b.fullName || ''));
  }, [learners, batchTargetCohort]);

  const batchExistingByLearner = useMemo(() => {
    const map = new Map<string, DailyRegister>();
    if (!batchTargetCohort || !batchDate) return map;
    registers.forEach((r) => {
      if (doesRegisterBelongToCohort(r, batchTargetCohort) && r.date === batchDate) {
        map.set(r.learnerDocId, r);
      }
    });
    return map;
  }, [registers, batchTargetCohort, batchDate]);

  const filteredBatchLearners = useMemo(() => {
    const q = batchSearch.trim().toLowerCase();
    if (!q) return batchCohortLearners;
    return batchCohortLearners.filter(
      (l) =>
        (l.fullName || '').toLowerCase().includes(q) ||
        (l.learnerId || '').toLowerCase().includes(q) ||
        (l.digitalId || '').toLowerCase().includes(q)
    );
  }, [batchCohortLearners, batchSearch]);

  const batchCounts = useMemo(() => {
    let present = 0;
    let presentNoStudy = 0;
    let late = 0;
    let absent = 0;
    let excused = 0;
    let unmarked = 0;

    batchCohortLearners.forEach((l) => {
      const existing = batchExistingByLearner.get(l.id);
      const chosen = batchStatuses[l.id];
      const effective = chosen || (batchConflictMode === 'skip' && existing ? '' : '');
      if (chosen === 'present') present += 1;
      else if (chosen === 'present_no_study') presentNoStudy += 1;
      else if (chosen === 'late') late += 1;
      else if (chosen === 'absent') absent += 1;
      else if (chosen === 'excused') excused += 1;
      else if (!existing && !effective) unmarked += 1;
    });

    const pendingToSave = batchCohortLearners.filter((l) => {
      const chosen = batchStatuses[l.id];
      if (!chosen) return false;
      if (batchConflictMode === 'skip' && batchExistingByLearner.has(l.id)) return false;
      return true;
    }).length;

    return { present, presentNoStudy, late, absent, excused, unmarked, pendingToSave };
  }, [batchCohortLearners, batchExistingByLearner, batchStatuses, batchConflictMode]);

  const pendingStudyingLearners = useMemo(() => {
    return batchCohortLearners.filter((l) => {
      const chosen = batchStatuses[l.id];
      if (chosen !== 'present' && chosen !== 'late') return false;
      if (batchConflictMode === 'skip' && batchExistingByLearner.has(l.id)) return false;
      return true;
    });
  }, [batchCohortLearners, batchStatuses, batchConflictMode, batchExistingByLearner]);

  const totalEnteredUnderstandingCount =
    batchUnderstandingCounts.excellent +
    batchUnderstandingCounts.good +
    batchUnderstandingCounts.fair +
    batchUnderstandingCounts.needs_support;

  const understandingCountExceedsStudying =
    totalEnteredUnderstandingCount > pendingStudyingLearners.length;

  const syncUnderstandingsAfterAttendanceChange = useCallback(
    (
      nextStatuses: Record<string, BatchChoice>,
      nextConflictMode: 'skip' | 'overwrite'
    ) => {
      const nextStudying = batchCohortLearners.filter((l) => {
        const chosen = nextStatuses[l.id];
        if (chosen !== 'present' && chosen !== 'late') return false;
        if (nextConflictMode === 'skip' && batchExistingByLearner.has(l.id)) return false;
        return true;
      });

      const kept: Record<string, UnderstandingLevel | ''> = {};
      let keptAssignedCount = 0;
      nextStudying.forEach((l) => {
        const val = batchUnderstandings[l.id];
        if (val) {
          kept[l.id] = val;
          keptAssignedCount += 1;
        }
      });

      const draftTotal =
        batchUnderstandingCounts.excellent +
        batchUnderstandingCounts.good +
        batchUnderstandingCounts.fair +
        batchUnderstandingCounts.needs_support;

      if (keptAssignedCount === 0 && draftTotal > 0) {
        if (draftTotal <= nextStudying.length) {
          setBatchUnderstandings(distributeUnderstandingCounts(batchUnderstandingCounts, nextStudying));
        } else {
          setBatchUnderstandings({});
        }
        return;
      }

      setBatchUnderstandings(kept);
      setBatchUnderstandingCounts(countUnderstandingAssignments(kept, nextStudying));
    },
    [batchCohortLearners, batchExistingByLearner, batchUnderstandings, batchUnderstandingCounts]
  );

  const handleOpenBatchModal = () => {
    const defaultId = selectedCohortId !== 'all' ? selectedCohortId : orderedCohorts[0]?.id || '';
    const targetCohortObj = orderedCohorts.find((c) => c.id === defaultId);
    const defaultDate = targetCohortObj
      ? getCohortTrainingWindow(targetCohortObj, nairobiToday).defaultPreviousRegisterDate
      : selectedDate && selectedDate < nairobiToday
      ? selectedDate
      : nairobiYesterday;
    setBatchCohortId(defaultId);
    setBatchDate(defaultDate);
    setBatchTopic('');
    setBatchConflictMode('skip');
    setBatchSearch('');
    setBatchStatuses({});
    setBatchUnderstandings({});
    setBatchUnderstandingCounts({ ...EMPTY_UNDERSTANDING_COUNTS });
    setBatchNonStudyChip('Power blackout');
    setBatchNonStudyReason('Power blackout');
    setBatchLearnerReasons({});
    setBatchError(null);
    setShowBatchModal(true);
  };

  const handleOneTapMarkAllPresent = async (
    cohort: Cohort,
    learnersToMark: Learner[],
    targetDate: string
  ) => {
    if (learnersToMark.length === 0 || markingAllCohortId) return;
    setActionError(null);
    setBatchSuccessBanner(null);
    setMarkingAllCohortId(cohort.id);

    try {
      const entries = learnersToMark.map((l) => ({
        learnerDocId: l.id,
        learnerId: l.digitalId || l.learnerId || l.id,
        learnerName: l.fullName,
        status: 'present' as AttendanceStatus,
        didStudy: true,
        teacherNote: `Marked Present — ${cohort.name} register (${targetDate})`,
      }));

      let createdTotal = 0;
      let skippedTotal = 0;
      const chunkSize = 400;
      for (let i = 0; i < entries.length; i += chunkSize) {
        const chunk = entries.slice(i, i + chunkSize);
        const res = await markBatchAttendance(
          {
            cohortId: cohort.id,
            cohortCode: cohort.code,
            cohortName: cohort.name,
            date: targetDate,
            conflictMode: 'skip',
            entries: chunk,
            teacherId: currentTeacherId,
            teacherName: currentTeacherName,
          },
          teacherToken
        );
        createdTotal += res.createdCount;
        skippedTotal += res.skippedCount;
      }

      await onRefresh();
      setSelectedCohortId(cohort.id);
      setSelectedDate(targetDate);
      setRegisterViewMode('aligned');
      setBatchSuccessBanner(
        `${cohort.name}: Marked ${createdTotal} learner${createdTotal === 1 ? '' : 's'} Present (${targetDate}) in one click` +
          (skippedTotal > 0 ? ` (${skippedTotal} already recorded)` : '') +
          '.'
      );
    } catch (err: any) {
      setActionError(
        err?.message || `Unable to mark all ${cohort.name} learners present. Please try again.`
      );
    } finally {
      setMarkingAllCohortId(null);
    }
  };

  const handleInlineQuickMark = async (
    cohort: Cohort,
    learner: Learner,
    status: AttendanceStatus,
    targetDate: string
  ) => {
    if (inlineMarkingLearnerId || markingAllCohortId) return;
    setActionError(null);
    setBatchSuccessBanner(null);
    setInlineMarkingLearnerId(learner.id);
    try {
      const isStudying = status === 'present' || status === 'late';
      await logTeacherAttendanceEntry(
        {
          cohortId: cohort.id,
          cohortCode: cohort.code,
          learnerDocId: learner.id,
          learnerId: learner.digitalId || learner.learnerId || learner.id,
          learnerName: learner.fullName,
          date: targetDate,
          status,
          didStudy: isStudying ? true : undefined,
          teacherId: currentTeacherId,
          teacherName: currentTeacherName,
          reason: `Teacher marked ${status} on ${targetDate}`,
        },
        teacherToken
      );
      await onRefresh();
      setSelectedDate(targetDate);
      setBatchSuccessBanner(
        `Marked ${learner.fullName} as ${status.toUpperCase()} for ${cohort.name} (${targetDate}).`
      );
    } catch (err: any) {
      setActionError(err?.message || `Failed to mark ${learner.fullName}.`);
    } finally {
      setInlineMarkingLearnerId(null);
    }
  };

  const handleSetAllBatchStatus = (status: BatchChoice) => {
    const next = { ...batchStatuses };
    filteredBatchLearners.forEach((l) => {
      if (status === '') {
        delete next[l.id];
      } else {
        if (batchConflictMode === 'skip' && batchExistingByLearner.has(l.id)) {
          return;
        }
        next[l.id] = status;
      }
    });
    setBatchStatuses(next);
    syncUnderstandingsAfterAttendanceChange(next, batchConflictMode);
    setBatchError(null);
  };

  const handleToggleBatchLearnerStatus = (learnerId: string, optValue: BatchChoice) => {
    const next = {
      ...batchStatuses,
      [learnerId]: batchStatuses[learnerId] === optValue ? '' : optValue,
    };
    setBatchStatuses(next);
    syncUnderstandingsAfterAttendanceChange(next, batchConflictMode);
    setBatchError(null);
  };

  const handleBatchUnderstandingCountChange = (level: UnderstandingLevel, rawValue: string) => {
    const parsed = rawValue.trim() === '' ? 0 : Math.max(0, Math.floor(Number(rawValue) || 0));
    const nextCounts: UnderstandingCountsMap = {
      ...batchUnderstandingCounts,
      [level]: parsed,
    };
    setBatchUnderstandingCounts(nextCounts);
    setBatchError(null);

    const nextTotal =
      nextCounts.excellent +
      nextCounts.good +
      nextCounts.fair +
      nextCounts.needs_support;
    if (nextTotal <= pendingStudyingLearners.length) {
      setBatchUnderstandings(distributeUnderstandingCounts(nextCounts, pendingStudyingLearners));
    }
  };

  const handleClearBatchUnderstandings = () => {
    setBatchUnderstandingCounts({ ...EMPTY_UNDERSTANDING_COUNTS });
    setBatchUnderstandings({});
    setBatchError(null);
  };

  const handleSelectLearnerUnderstanding = (learnerId: string, level: UnderstandingLevel) => {
    const nextMap: Record<string, UnderstandingLevel | ''> = {
      ...batchUnderstandings,
      [learnerId]: batchUnderstandings[learnerId] === level ? '' : level,
    };
    setBatchUnderstandings(nextMap);
    setBatchUnderstandingCounts(countUnderstandingAssignments(nextMap, pendingStudyingLearners));
    setBatchError(null);
  };

  const handleSubmitBatchRegister = async () => {
    if (!batchTargetCohort) {
      setBatchError('Please select a target cohort.');
      return;
    }
    if (!batchDate || batchDate >= nairobiToday) {
      setBatchError(`Today's attendance marking (${nairobiToday}) is disabled. Please choose a previous register date before ${nairobiToday}.`);
      return;
    }

    if (understandingCountExceedsStudying) {
      setBatchError(
        `Understanding level counts total (${totalEnteredUnderstandingCount}) cannot exceed the ${pendingStudyingLearners.length} marked studying (Present / Late) ${
          pendingStudyingLearners.length === 1 ? 'learner' : 'learners'
        }.`
      );
      return;
    }

    const defaultNoStudyReason = batchNonStudyReason.trim();
    const missingReasonLearners: string[] = [];

    const entriesToSave = batchCohortLearners
      .map((l) => {
        const chosen = batchStatuses[l.id];
        if (!chosen) return null;
        if (batchConflictMode === 'skip' && batchExistingByLearner.has(l.id)) return null;

        if (chosen === 'present_no_study') {
          const learnerSpecificReason = (batchLearnerReasons[l.id] || '').trim() || defaultNoStudyReason;
          if (!learnerSpecificReason) {
            missingReasonLearners.push(l.fullName);
          }
          return {
            learnerDocId: l.id,
            learnerId: l.digitalId || l.learnerId || l.id,
            learnerName: l.fullName,
            status: 'present' as AttendanceStatus,
            didStudy: false,
            nonStudyReason: learnerSpecificReason,
          };
        }

        const isStudying = chosen === 'present' || chosen === 'late';
        return {
          learnerDocId: l.id,
          learnerId: l.digitalId || l.learnerId || l.id,
          learnerName: l.fullName,
          status: chosen,
          didStudy: isStudying ? true : undefined,
          understandingLevel: isStudying ? batchUnderstandings[l.id] || undefined : undefined,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (entriesToSave.length === 0) {
      setBatchError(
        batchConflictMode === 'skip'
          ? 'Mark at least one unmarked learner (or enable "Update existing entries") before saving.'
          : 'Select an attendance status for at least one learner before saving.'
      );
      return;
    }

    if (missingReasonLearners.length > 0) {
      setBatchError(
        `Please state the reason why ${
          missingReasonLearners.length === 1
            ? missingReasonLearners[0]
            : `${missingReasonLearners.length} learners`
        } were present but did not study (e.g., Power blackout or other reason).`
      );
      return;
    }

    setBatchError(null);
    setBatchSubmitting(true);
    try {
      let createdTotal = 0;
      let updatedTotal = 0;
      let skippedTotal = 0;
      const chunkSize = 400;
      for (let i = 0; i < entriesToSave.length; i += chunkSize) {
        const chunk = entriesToSave.slice(i, i + chunkSize);
        const res = await markBatchAttendance(
          {
            cohortId: batchTargetCohort.id,
            cohortCode: batchTargetCohort.code,
            cohortName: batchTargetCohort.name,
            date: batchDate,
            topicTitle: batchTopic.trim() || undefined,
            conflictMode: batchConflictMode,
            defaultNonStudyReason: defaultNoStudyReason || undefined,
            entries: chunk,
            teacherId: currentTeacherId,
            teacherName: currentTeacherName,
          },
          teacherToken
        );
        createdTotal += res.createdCount;
        updatedTotal += res.updatedCount;
        skippedTotal += res.skippedCount;
      }

      const understandingBannerSuffix =
        totalEnteredUnderstandingCount > 0
          ? ` · Understanding recorded: ${batchUnderstandingCounts.excellent} Excellent, ${batchUnderstandingCounts.good} Good, ${batchUnderstandingCounts.fair} Fair, ${batchUnderstandingCounts.needs_support} Needs Support`
          : '';

      await onRefresh();
      setSelectedCohortId(batchTargetCohort.id);
      setSelectedDate(batchDate);
      setRegisterViewMode('aligned');
      setShowBatchModal(false);
      setBatchSuccessBanner(
        `Saved register for ${batchTargetCohort.name} (${batchDate}): ${createdTotal} recorded` +
          (updatedTotal > 0 ? `, ${updatedTotal} updated` : '') +
          (skippedTotal > 0 ? `, ${skippedTotal} skipped` : '') +
          understandingBannerSuffix +
          '.'
      );
    } catch (err: any) {
      setBatchError(err?.message || 'Unable to save whole cohort register. Please try again.');
    } finally {
      setBatchSubmitting(false);
    }
  };

  // Historical Register Excel Upload Handlers
  const handleOpenUploadModal = () => {
    const targetId = selectedCohortId !== 'all' ? selectedCohortId : orderedCohorts[0]?.id || '';
    const targetCohort = orderedCohorts.find((c) => c.id === targetId);
    setUploadCohortId(targetId);
    if (targetCohort) {
      setUploadSessionLabel(`${targetCohort.name} Attendance`);
    }
    setUploadFile(null);
    setUploadDetectedFormat(null);
    setUploadParsedRows([]);
    setUploadError(null);
    setUploadResult(null);
    setShowUploadModal(true);
  };

  const handleDownloadAttendanceTemplate = async () => {
    const targetCohort = cohorts.find((c) => c.id === uploadCohortId);
    const cohortLearners = learners.filter((l) =>
      targetCohort ? isLearnerInCohort(l, targetCohort) : true
    );
    await downloadAttendanceUploadTemplate(cohortLearners, targetCohort?.code);
  };

  const handleUploadFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadFile(file);
    setUploadParsing(true);
    setUploadError(null);
    setUploadResult(null);

    try {
      const { rows, detectedFormat } = await parseAttendanceExcel(file);
      if (rows.length === 0) {
        setUploadError(
          'No attendance rows were found in that sheet. Download the template to check expected column names.'
        );
        setUploadParsedRows([]);
        setUploadDetectedFormat(null);
        return;
      }

      // Cross-check learner match and future-date bounds client-side for immediate preview
      const cohortLearners = learners;
      const annotated = rows.map((r) => {
        const errs = [...r.errors];
        if (r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.date >= nairobiToday) {
          errs.push(`Date ${r.date} is not allowed (today ${nairobiToday} and future dates are disabled)`);
        }
        const byId = r.learnerId
          ? cohortLearners.find(
              (l) =>
                (l.digitalId || '').toLowerCase() === r.learnerId!.toLowerCase() ||
                l.learnerId.toLowerCase() === r.learnerId!.toLowerCase() ||
                l.username.toLowerCase() === r.learnerId!.toLowerCase()
            )
          : undefined;
        const byName =
          !byId && r.learnerName
            ? cohortLearners.find(
                (l) => l.fullName.trim().toLowerCase() === r.learnerName!.trim().toLowerCase()
              )
            : undefined;

        if (!byId && !byName) {
          errs.push(`Unmatched learner (${r.learnerId || r.learnerName || 'missing ID/name'})`);
        }

        return {
          ...r,
          learnerName: byId?.fullName || byName?.fullName || r.learnerName,
          learnerId: byId?.digitalId || byId?.learnerId || byName?.digitalId || byName?.learnerId || r.learnerId,
          errors: errs,
          isValid: errs.length === 0,
        };
      });

      setUploadDetectedFormat(detectedFormat);
      setUploadParsedRows(annotated);
    } catch {
      setUploadError('Could not read Excel file. Please upload a valid .xlsx, .xls, or .csv workbook.');
      setUploadParsedRows([]);
    } finally {
      setUploadParsing(false);
    }
  };

  const handleSubmitHistoricalUpload = async () => {
    const validRows = uploadParsedRows.filter((r) => r.isValid);
    if (validRows.length === 0) {
      setUploadError('No valid attendance rows ready to upload.');
      return;
    }

    setUploadSubmitting(true);
    setUploadError(null);
    try {
      let data: {
        createdCount?: number;
        updatedCount?: number;
        skippedCount?: number;
        failedCount?: number;
        errors?: string[];
        uploadedDates?: string[];
      };

      if (!teacherToken && auth.currentUser) {
        data = await bulkUploadHistoricalAttendanceDirect({
          cohortId: uploadCohortId || undefined,
          entries: validRows,
          conflictMode: uploadConflictMode,
          sessionLabel: uploadSessionLabel.trim() || undefined,
          teacherId: currentTeacherId,
          teacherName: currentTeacherName,
        });
      } else {
        const res = await teacherFetch('/api/attendance/bulk-upload', teacherToken, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cohortId: uploadCohortId || undefined,
            entries: validRows,
            conflictMode: uploadConflictMode,
            sessionLabel: uploadSessionLabel.trim() || undefined,
            teacherId: currentTeacherId,
            teacherName: currentTeacherName,
          }),
        });

        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (
            (res.status === 503 ||
              json?.code === 'MISSING_ADMIN_SDK' ||
              json?.code === 'MISSING_SERVICE_ACCOUNT_JSON' ||
              json?.code === 'FIREBASE_ADMIN_AUTH_FAILED') &&
            auth.currentUser
          ) {
            data = await bulkUploadHistoricalAttendanceDirect({
              cohortId: uploadCohortId || undefined,
              entries: validRows,
              conflictMode: uploadConflictMode,
              sessionLabel: uploadSessionLabel.trim() || undefined,
              teacherId: currentTeacherId,
              teacherName: currentTeacherName,
            });
          } else {
            throw new Error(json.error || 'Failed to upload historical attendance register');
          }
        } else {
          data = json;
        }
      }

      setUploadResult({
        createdCount: data.createdCount || 0,
        updatedCount: data.updatedCount || 0,
        skippedCount: data.skippedCount || 0,
        failedCount: data.failedCount || 0,
        errors: data.errors || [],
        uploadedDates: data.uploadedDates || [],
      });

      const uploadedDates = data.uploadedDates || [];
      invalidateDailyRegistersCache();
      await onRefresh();
      if (uploadedDates.length === 1) {
        setSelectedDate(uploadedDates[0]);
      } else if (uploadedDates.length > 1) {
        setSelectedDate('');
      }
      if (uploadCohortId) {
        setSelectedCohortId(uploadCohortId);
      }
    } catch (err: any) {
      setUploadError(err.message || 'Error uploading attendance sheet');
    } finally {
      setUploadSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header Card */}
      <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start space-x-3.5 min-w-0">
          <div className="bg-white p-0.5 rounded-xl border border-slate-200 shrink-0 hidden sm:block">
            <SchoolLogo className="w-12 h-12" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 font-semibold">
              <span className="text-emerald-800 font-bold">Attendance Register</span>
              <span aria-hidden="true">·</span>
              <span>Sangurur Comprehensive School</span>
            </div>
            <h2 className="text-xl font-extrabold text-slate-900 tracking-tight mt-0.5">
              Daily Attendance &amp; Session Verification
            </h2>
            <p className="text-sm text-slate-500">
              Mark individual learners or an entire cohort in one click, align daily attendance with scheduled topics, and review audit logs.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap items-center gap-2 shrink-0">
          {activeCohort && alignedRosterSummary.unmarkedCount > 0 && (
            <button
              type="button"
              onClick={() =>
                handleOneTapMarkAllPresent(
                  activeCohort,
                  alignedRosterSummary.unmarkedLearners,
                  alignedSessionDate
                )
              }
              disabled={Boolean(markingAllCohortId)}
              className="w-full lg:w-auto min-h-[44px] py-2 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm inline-flex items-center justify-center space-x-1.5 transition cursor-pointer whitespace-nowrap shrink-0 tabular-nums-sdlr"
            >
              <CheckCircle className="w-4 h-4 shrink-0" />
              <span>
                {markingAllCohortId === activeCohort.id
                  ? 'Marking Cohort...'
                  : `Mark Entire Cohort Present (${alignedRosterSummary.unmarkedCount})`}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={handleOpenBatchModal}
            disabled={orderedCohorts.length === 0}
            className="w-full lg:w-auto min-h-[44px] py-2 px-3.5 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <CheckSquare className="w-4 h-4 shrink-0" />
            <span>Mark Whole Register</span>
          </button>

          <button
            type="button"
            onClick={handleOpenUploadModal}
            className="w-full lg:w-auto min-h-[44px] py-2 px-3.5 bg-blue-700 hover:bg-blue-800 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4 shrink-0" />
            <span>Upload Previous Register</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const targetCohortId =
                selectedCohortId !== 'all' ? selectedCohortId : orderedCohorts[0]?.id || '';
              const targetCohort = orderedCohorts.find((c) => c.id === targetCohortId);
              const win = targetCohort ? getCohortTrainingWindow(targetCohort, nairobiToday) : null;
              const defaultDt =
                selectedDate &&
                selectedDate < nairobiToday &&
                (!win?.startDate || selectedDate >= win.startDate) &&
                (!win?.maxAllowedRegisterDate || selectedDate <= win.maxAllowedRegisterDate)
                  ? selectedDate
                  : win?.defaultPreviousRegisterDate || nairobiYesterday;
              setManualCohortId(targetCohortId);
              setManualDate(defaultDt);
              setManualLearnerId('');
              setManualStatus('present');
              setManualUnderstanding('');
              setManualNonStudyChip('Power blackout');
              setManualNonStudyReason('Power blackout');
              setManualReason('');
              setManualError(null);
              setShowManualModal(true);
            }}
            className="w-full lg:w-auto min-h-[44px] py-2 px-3.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <UserX className="w-4 h-4 shrink-0" />
            <span>Mark Single Learner</span>
          </button>

          <button
            type="button"
            onClick={handleExportPDF}
            disabled={filteredRegisters.length === 0}
            className="w-full lg:w-auto min-h-[44px] py-2 px-3.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4 text-amber-300 shrink-0" />
            <span>Daily PDF Report</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filteredRegisters.length === 0}
            className="w-full lg:w-auto min-h-[44px] py-2 px-3.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>Export Excel</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAttendanceListModal(true)}
            className="w-full lg:w-auto min-h-[44px] py-2 px-3.5 bg-blue-700 hover:bg-blue-800 text-white font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Attendance List (Grade &amp; School)</span>
          </button>
        </div>
      </div>

      {batchSuccessBanner && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-900 flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <CheckCircle className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="font-semibold">{batchSuccessBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setBatchSuccessBanner(null)}
            aria-label="Dismiss confirmation"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-emerald-700 hover:text-emerald-950 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Separate Cohort Registers Switcher & 1-Click Cohort Marking */}
      {cohortSummaries.length > 0 && (
        <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center space-x-2">
              <CalendarDays className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                Cohort Attendance Registers
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500 hidden sm:inline">
                Each cohort maintains an independent daily attendance register
              </span>
              {registers.length > 0 && orderedCohorts.length > 0 && (
                <button
                  type="button"
                  onClick={handleOpenDeleteRegistryModal}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 text-xs font-bold inline-flex items-center space-x-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                  <span>
                    {activeCohort ? `Delete ${activeCohort.code} Registry` : 'Delete Registry'}
                  </span>
                </button>
              )}
            </div>
          </div>

          <div className="flex items-stretch gap-2 sdlr-scroll-x pb-1">
            <button
              type="button"
              onClick={() => selectCohortRegister('all')}
              className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-left transition shrink-0 cursor-pointer ${
                selectedCohortId === 'all'
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span className="block text-xs font-extrabold whitespace-nowrap">All Cohort Registers</span>
              <span
                className={`text-xs tabular-nums-sdlr whitespace-nowrap ${
                  selectedCohortId === 'all' ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                {registers.length} Total Entries
              </span>
            </button>

            {cohortSummaries.map((s) => {
              const isSelected = selectedCohortId === s.cohort.id;
              return (
                <button
                  key={s.cohort.id}
                  type="button"
                  onClick={() => selectCohortRegister(s.cohort.id)}
                  className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-left transition shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-700 border-emerald-700 text-white'
                      : 'bg-white border-slate-200 text-slate-800 hover:border-emerald-300 hover:bg-emerald-50/40'
                  }`}
                >
                  <span className="block text-xs font-extrabold whitespace-nowrap">
                    {s.cohort.name}
                  </span>
                  <span
                    className={`text-xs font-mono tabular-nums-sdlr whitespace-nowrap ${
                      isSelected ? 'text-emerald-100' : 'text-slate-500'
                    }`}
                  >
                    {s.attendedLearnersCount}/{s.enrolledCount || s.attendedLearnersCount} Attended · {s.totalEntriesCount} Entries
                  </span>
                </button>
              );
            })}
          </div>

          {/* Single-Click Whole Cohort Action Bar for Active Selected Cohort */}
          {activeCohort && (
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-emerald-900">
                  <span className="font-extrabold text-emerald-950">
                    {activeCohort.name} ({activeCohort.code})
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums-sdlr">
                    Session Date: {alignedSessionDate}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums-sdlr">
                    {alignedRosterSummary.marked} of {alignedRosterSummary.total} Marked
                  </span>
                </div>
                <p className="text-xs text-emerald-800">
                  {alignedRosterSummary.total === 0
                    ? 'No learners are enrolled in this cohort yet.'
                    : alignedRosterSummary.unmarkedCount === 0
                    ? `All ${alignedRosterSummary.total} enrolled learners are marked for ${alignedSessionDate}.`
                    : `${alignedRosterSummary.unmarkedCount} enrolled learner${alignedRosterSummary.unmarkedCount === 1 ? ' is' : 's are'} unmarked for ${alignedSessionDate}. Click once to mark all remaining learners Present and align their scheduled topic.`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <input
                  type="date"
                  aria-label="Cohort daily session date"
                  min={activeCohortWindow?.startDate || undefined}
                  max={activeCohortWindow?.maxAllowedRegisterDate || nairobiYesterday}
                  value={alignedSessionDate}
                  onChange={(e) => {
                    setSelectedDate(e.target.value);
                    setRegisterViewMode('aligned');
                  }}
                  className="min-h-[40px] px-2.5 py-1.5 bg-white border border-emerald-300 rounded-xl text-xs font-mono font-bold text-slate-900 outline-none focus:ring-2 focus:ring-emerald-600 tabular-nums-sdlr"
                />

                <button
                  type="button"
                  disabled={
                    Boolean(markingAllCohortId) ||
                    alignedRosterSummary.total === 0 ||
                    alignedRosterSummary.unmarkedCount === 0
                  }
                  onClick={() =>
                    handleOneTapMarkAllPresent(
                      activeCohort,
                      alignedRosterSummary.unmarkedLearners,
                      alignedSessionDate
                    )
                  }
                  className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-extrabold inline-flex items-center space-x-1.5 transition cursor-pointer whitespace-nowrap shrink-0 tabular-nums-sdlr ${
                    alignedRosterSummary.total > 0 && alignedRosterSummary.unmarkedCount === 0
                      ? 'bg-emerald-100 text-emerald-900 border border-emerald-300 cursor-default'
                      : 'bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white'
                  }`}
                >
                  <CheckCircle className="w-4 h-4 shrink-0" />
                  <span>
                    {markingAllCohortId === activeCohort.id
                      ? 'Marking Cohort...'
                      : alignedRosterSummary.total === 0
                      ? 'No Learners Enrolled'
                      : alignedRosterSummary.unmarkedCount === 0
                      ? `All ${alignedRosterSummary.total} Present ✓`
                      : `Mark Entire Cohort Present (${alignedRosterSummary.unmarkedCount})`}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* 1-Click Quick Register Bar for Ended / Holiday Cohorts when viewing All Cohorts */}
          {!activeCohort && previousHolidayActions.length > 0 && (
            <div className="bg-teal-50/80 border border-teal-200 rounded-xl p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
              <div className="min-w-0">
                <p className="text-xs font-extrabold uppercase tracking-wider text-teal-950">
                  One-Click Entire Cohort Register
                </p>
                <p className="text-xs text-teal-800 mt-0.5">
                  Click once to mark every unmarked learner in a cohort Present and auto-align daily timetable topics.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {previousHolidayActions.map((item) => {
                  const isBusy = markingAllCohortId === item.cohort.id;
                  const totalEnrolled = item.enrolledLearners.length;
                  const unmarkedCount = item.unmarkedLearners.length;
                  const allMarked = totalEnrolled > 0 && unmarkedCount === 0;
                  return (
                    <button
                      key={item.cohort.id}
                      type="button"
                      disabled={isBusy || totalEnrolled === 0 || allMarked || Boolean(markingAllCohortId)}
                      onClick={() =>
                        handleOneTapMarkAllPresent(
                          item.cohort,
                          item.unmarkedLearners,
                          item.targetDate
                        )
                      }
                      className={`min-h-[40px] w-full sm:w-auto justify-center text-center px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center space-x-1.5 transition cursor-pointer whitespace-nowrap shrink-0 tabular-nums-sdlr ${
                        allMarked
                          ? 'bg-emerald-100 text-emerald-900 border border-emerald-300 cursor-default'
                          : totalEnrolled === 0
                          ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                          : 'bg-teal-700 hover:bg-teal-800 text-white'
                      }`}
                    >
                      <CheckCircle className="w-4 h-4 shrink-0" />
                      <span>
                        {isBusy
                          ? `Marking ${item.cohort.name}...`
                          : totalEnrolled === 0
                          ? `${item.cohort.name}: No Learners`
                          : allMarked
                          ? `${item.cohort.name}: All ${totalEnrolled} Present ✓`
                          : `Mark Entire ${item.cohort.name} Present (${unmarkedCount})`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Active Cohort Register Stats & Logged Dates */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-1 tabular-nums-sdlr">
            <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl px-3 py-2">
              <span className="text-xs font-bold text-emerald-800 block">Attended</span>
              <strong className="text-base font-black text-emerald-950">
                {activeCohort && registerViewMode === 'aligned'
                  ? alignedRosterSummary.present + alignedRosterSummary.late
                  : activeRegisterStats.uniqueAttended}
              </strong>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
              <span className="text-xs font-bold text-slate-600 block">Present</span>
              <strong className="text-base font-black text-slate-900">
                {activeCohort && registerViewMode === 'aligned'
                  ? alignedRosterSummary.present
                  : activeRegisterStats.present}
              </strong>
            </div>
            <div className="bg-amber-50/80 border border-amber-200 rounded-xl px-3 py-2">
              <span className="text-xs font-bold text-amber-800 block">Late</span>
              <strong className="text-base font-black text-amber-950">
                {activeCohort && registerViewMode === 'aligned'
                  ? alignedRosterSummary.late
                  : activeRegisterStats.late}
              </strong>
            </div>
            <div className="bg-rose-50/80 border border-rose-200 rounded-xl px-3 py-2">
              <span className="text-xs font-bold text-rose-800 block">Absent</span>
              <strong className="text-base font-black text-rose-950">
                {activeCohort && registerViewMode === 'aligned'
                  ? alignedRosterSummary.absent
                  : activeRegisterStats.absent}
              </strong>
            </div>
            <div className="bg-indigo-50/80 border border-indigo-200 rounded-xl px-3 py-2">
              <span className="text-xs font-bold text-indigo-800 block">Excused</span>
              <strong className="text-base font-black text-indigo-950">
                {activeCohort && registerViewMode === 'aligned'
                  ? alignedRosterSummary.excused
                  : activeRegisterStats.excused}
              </strong>
            </div>
            <div className="bg-amber-50/50 border border-amber-200 rounded-xl px-3 py-2">
              <span className="text-xs font-bold text-amber-800 block">
                {activeCohort && registerViewMode === 'aligned' ? 'Unmarked' : 'Pending'}
              </span>
              <strong className="text-base font-black text-amber-900">
                {activeCohort && registerViewMode === 'aligned'
                  ? alignedRosterSummary.unmarkedCount
                  : activeRegisterStats.pending}
              </strong>
            </div>
          </div>

          {cohortLoggedDates.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-xs font-bold text-slate-500 mr-1">Logged Session Dates:</span>
              <button
                type="button"
                onClick={() => {
                  setSelectedDate('');
                  setRegisterViewMode('logs');
                }}
                className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                  selectedDate === '' && registerViewMode === 'logs'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                All Dates ({cohortScopedRegisters.length})
              </button>
              {cohortLoggedDates.slice(0, 10).map((dt) => (
                <button
                  key={dt}
                  type="button"
                  onClick={() => setSelectedDate(dt)}
                  className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-mono font-bold border transition cursor-pointer tabular-nums-sdlr ${
                    (registerViewMode === 'aligned' ? alignedSessionDate : selectedDate) === dt
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-300'
                  }`}
                >
                  {dt}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {actionError && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800 flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-rose-500 hover:text-rose-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter Bar: Date, Cohort, Status, Search */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 text-sm">
        {/* Date Filter */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider">
              Register Date:
            </label>
            {selectedDate ? (
              <button
                type="button"
                onClick={() => setSelectedDate('')}
                className="text-xs font-bold text-emerald-700 hover:underline py-1 cursor-pointer"
              >
                Show All Dates
              </button>
            ) : cohortLoggedDates.length > 0 ? (
              <button
                type="button"
                onClick={() => setSelectedDate(cohortLoggedDates[0])}
                className="text-xs font-bold text-emerald-700 hover:underline py-1 cursor-pointer"
              >
                Latest Date
              </button>
            ) : null}
          </div>
          <input
            type="date"
            min={activeCohortWindow?.startDate || undefined}
            max={activeCohortWindow?.maxAllowedRegisterDate || nairobiYesterday}
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="w-full min-h-[44px] p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-800 outline-none focus:ring-2 focus:ring-emerald-600 tabular-nums-sdlr"
          />
        </div>

        {/* Cohort Filter */}
        <div>
          <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
            Cohort:
          </label>
          <select
            value={selectedCohortId}
            onChange={(e) => selectCohortRegister(e.target.value)}
            className="w-full min-h-[44px] p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:ring-2 focus:ring-emerald-600"
          >
            <option value="all">All Cohorts</option>
            {orderedCohorts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
        </div>

        {/* Status Filter */}
        <div>
          <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
            Status:
          </label>
          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="w-full min-h-[44px] p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 outline-none focus:ring-2 focus:ring-emerald-600"
          >
            <option value="all">All Statuses</option>
            {activeCohort && registerViewMode === 'aligned' && (
              <option value="unmarked">Unmarked Only</option>
            )}
            <option value="present">Present</option>
            <option value="present_no_study">Present (Did Not Study)</option>
            <option value="late">Late</option>
            <option value="absent">Absent</option>
            <option value="excused">Excused</option>
          </select>
        </div>

        {/* Learner Name Search */}
        <div>
          <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">
            Learner Search:
          </label>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Search by learner name or ID..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full min-h-[44px] pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800 outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
        </div>
      </div>

      {/* Attendance Table (Aligned Daily Cohort Roster OR Logged Entries) */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap justify-between items-center gap-3 bg-slate-50/60">
          <div className="flex flex-wrap items-center gap-3">
            {activeCohort && (
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
                <button
                  type="button"
                  onClick={() => setRegisterViewMode('aligned')}
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0 ${
                    registerViewMode === 'aligned'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Daily Cohort Roster ({alignedCohortRoster.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRegisterViewMode('logs')}
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0 ${
                    registerViewMode === 'logs'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Register Log Entries ({filteredRegisters.length})
                </button>
              </div>
            )}
            <span className="text-sm font-bold text-slate-700 tabular-nums-sdlr">
              {activeCohort && registerViewMode === 'aligned'
                ? `${alignedSessionDate} · ${alignedRosterSummary.marked}/${alignedRosterSummary.total} Marked`
                : `${filteredRegisters.length} Attendance Entries Logged`}
            </span>
          </div>
          <span className="text-xs text-slate-500">
            Africa/Nairobi (EAT) Timestamps
          </span>
        </div>

        {activeCohort && registerViewMode === 'aligned' ? (
          filteredAlignedRoster.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 space-y-2">
              <Users className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="font-bold text-slate-700">
                {alignedCohortRoster.length === 0
                  ? `No learners are enrolled in ${activeCohort.name} yet`
                  : 'No learners match your filter'}
              </p>
              <p>
                {alignedCohortRoster.length === 0
                  ? 'Assign or register learners into this cohort from Learner Management first.'
                  : 'Clear your search or status filter to view all enrolled learners.'}
              </p>
            </div>
          ) : (
            <>
              {/* Aligned Daily Roster — Mobile */}
              <div className="md:hidden divide-y divide-slate-100">
                {filteredAlignedRoster.map((row) => {
                  const reg = row.register;
                  const isMarking = inlineMarkingLearnerId === row.learner.id;
                  return (
                    <div key={row.learner.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-extrabold text-slate-900 text-sm break-words">
                            {row.learner.fullName}
                          </p>
                          <p className="text-xs text-slate-500 font-mono break-all">
                            {row.learner.digitalId || row.learner.learnerId} ·{' '}
                            <span className="font-sans font-semibold text-slate-700">
                              {row.classLabel}
                            </span>
                          </p>
                        </div>
                        <span
                          className={`text-xs font-extrabold uppercase shrink-0 ${
                            !reg
                              ? 'text-slate-500'
                              : reg.status === 'present'
                              ? 'text-emerald-700'
                              : reg.status === 'late'
                              ? 'text-amber-700'
                              : reg.status === 'absent'
                              ? 'text-rose-700'
                              : 'text-indigo-700'
                          }`}
                        >
                          {!reg
                            ? 'Unmarked'
                            : reg.didStudy === false
                            ? 'Present (No Study)'
                            : reg.status}
                        </span>
                      </div>

                      <div className="bg-slate-50 rounded-xl p-2.5 border border-slate-200/80 text-xs space-y-1">
                        {row.scheduledArea && (
                          <span className="block font-bold text-emerald-700">
                            {row.scheduledArea}
                          </span>
                        )}
                        <p className="font-semibold text-slate-800">{row.scheduledTopic}</p>
                      </div>

                      {!reg ? (
                        <div className="grid grid-cols-4 gap-1.5">
                          {(['present', 'late', 'absent', 'excused'] as AttendanceStatus[]).map(
                            (st) => (
                              <button
                                key={st}
                                type="button"
                                disabled={isMarking || Boolean(markingAllCohortId)}
                                onClick={() =>
                                  handleInlineQuickMark(
                                    activeCohort,
                                    row.learner,
                                    st,
                                    alignedSessionDate
                                  )
                                }
                                className={`min-h-[38px] px-2 py-1.5 rounded-lg border text-xs font-bold capitalize transition cursor-pointer disabled:opacity-50 ${
                                  st === 'present'
                                    ? 'bg-emerald-50 hover:bg-emerald-700 text-emerald-800 hover:text-white border-emerald-200'
                                    : st === 'late'
                                    ? 'bg-amber-50 hover:bg-amber-600 text-amber-800 hover:text-white border-amber-200'
                                    : st === 'absent'
                                    ? 'bg-rose-50 hover:bg-rose-700 text-rose-800 hover:text-white border-rose-200'
                                    : 'bg-indigo-50 hover:bg-indigo-700 text-indigo-800 hover:text-white border-indigo-200'
                                }`}
                              >
                                {isMarking ? '...' : st}
                              </button>
                            )
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {reg.verificationStatus === 'pending_verification' && (
                            <button
                              type="button"
                              onClick={() => handleVerify(reg)}
                              className="flex-1 min-h-[38px] py-1.5 px-3 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 font-bold rounded-xl text-xs transition cursor-pointer"
                            >
                              Verify
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleOpenCorrection(reg)}
                            className="flex-1 min-h-[38px] py-1.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition cursor-pointer"
                          >
                            Correct
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteReg(reg)}
                            disabled={deletingRegId === reg.id}
                            className="min-h-[38px] py-1.5 px-3 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded-xl text-xs font-bold transition cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Aligned Daily Roster — Desktop Table */}
              <div className="hidden md:block sdlr-scroll-x">
                <table className="w-full min-w-[920px] text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold text-xs uppercase tracking-wider">
                    <tr>
                      <th className="py-3 px-4">#</th>
                      <th className="py-3 px-4">Learner</th>
                      <th className="py-3 px-4">Class / Level</th>
                      <th className="py-3 px-4">Aligned Session Topic ({alignedSessionDate})</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Understanding</th>
                      <th className="py-3 px-4 text-right">Quick Mark / Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {filteredAlignedRoster.map((row, idx) => {
                      const reg = row.register;
                      const isMarking = inlineMarkingLearnerId === row.learner.id;
                      return (
                        <tr key={row.learner.id} className="hover:bg-slate-50/80 transition">
                          <td className="py-3 px-4 text-slate-400 tabular-nums-sdlr">{idx + 1}</td>
                          <td className="py-3 px-4">
                            <strong className="text-slate-900 block">{row.learner.fullName}</strong>
                            <span className="text-xs text-slate-500 font-mono">
                              {row.learner.digitalId || row.learner.learnerId}
                              {row.learner.grade ? ` · ${row.learner.grade}` : ''}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <span className="font-semibold text-slate-800 block">{row.classLabel}</span>
                            {row.levelLabel && row.levelLabel !== row.classLabel && (
                              <span className="text-xs text-slate-500">{row.levelLabel}</span>
                            )}
                          </td>
                          <td className="py-3 px-4 max-w-[260px]">
                            {row.scheduledArea && (
                              <span className="block text-xs font-bold text-emerald-700">
                                {row.scheduledArea}
                              </span>
                            )}
                            <span className="truncate block font-medium text-slate-900" title={row.scheduledTopic}>
                              {row.scheduledTopic}
                            </span>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            {!reg ? (
                              <span className="text-xs font-bold text-slate-500">Unmarked</span>
                            ) : (
                              <div>
                                <span
                                  className={`text-xs font-extrabold uppercase ${
                                    reg.status === 'present'
                                      ? 'text-emerald-700'
                                      : reg.status === 'late'
                                      ? 'text-amber-700'
                                      : reg.status === 'absent'
                                      ? 'text-rose-700'
                                      : 'text-indigo-700'
                                  }`}
                                >
                                  {reg.status}
                                </span>
                                {reg.didStudy === false && (
                                  <span className="block text-xs font-semibold text-amber-800">
                                    Did Not Study
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            {reg?.didStudy === false ? (
                              <span className="text-xs text-slate-400">N/A</span>
                            ) : reg?.understandingLevel ? (
                              <span className="font-bold text-blue-700 uppercase text-xs">
                                {reg.understandingLevel.replace('_', ' ')}
                              </span>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {!reg ? (
                              <div className="inline-flex items-center gap-1">
                                {(['present', 'late', 'absent', 'excused'] as AttendanceStatus[]).map(
                                  (st) => (
                                    <button
                                      key={st}
                                      type="button"
                                      disabled={isMarking || Boolean(markingAllCohortId)}
                                      onClick={() =>
                                        handleInlineQuickMark(
                                          activeCohort,
                                          row.learner,
                                          st,
                                          alignedSessionDate
                                        )
                                      }
                                      className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-bold capitalize transition cursor-pointer disabled:opacity-50 ${
                                        st === 'present'
                                          ? 'bg-emerald-50 hover:bg-emerald-700 text-emerald-800 hover:text-white border-emerald-200'
                                          : st === 'late'
                                          ? 'bg-amber-50 hover:bg-amber-600 text-amber-800 hover:text-white border-amber-200'
                                          : st === 'absent'
                                          ? 'bg-rose-50 hover:bg-rose-700 text-rose-800 hover:text-white border-rose-200'
                                          : 'bg-indigo-50 hover:bg-indigo-700 text-indigo-800 hover:text-white border-indigo-200'
                                      }`}
                                    >
                                      {isMarking ? '...' : st}
                                    </button>
                                  )
                                )}
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                {reg.verificationStatus === 'pending_verification' && (
                                  <button
                                    type="button"
                                    onClick={() => handleVerify(reg)}
                                    className="min-h-[34px] py-1 px-2.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 font-bold rounded-lg text-xs transition cursor-pointer"
                                  >
                                    Verify
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleOpenCorrection(reg)}
                                  className="min-h-[34px] py-1 px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold transition cursor-pointer"
                                >
                                  Correct
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteReg(reg)}
                                  disabled={deletingRegId === reg.id}
                                  className="min-h-[34px] py-1 px-2.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded-lg text-xs font-semibold transition cursor-pointer"
                                >
                                  Delete
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )
        ) : filteredRegisters.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 space-y-2">
            <ClipboardCheck className="w-10 h-10 text-slate-300 mx-auto" />
            <p className="font-bold text-slate-700">No registers match your filter</p>
            <p>Select another date, switch to Daily Cohort Roster, or click &ldquo;Mark Single Learner&rdquo; to record attendance.</p>
          </div>
        ) : (
          <>
            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredRegisters.map((reg) => (
                <div key={reg.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-extrabold text-slate-900 text-sm break-words">{reg.learnerName}</p>
                      <p className="text-xs text-slate-500 font-mono break-all">
                        {reg.learnerId} • <span className="font-sans font-semibold text-slate-700">{reg.cohortCode}</span>
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full font-bold uppercase text-xs ${
                          reg.status === 'present'
                            ? 'bg-emerald-100 text-emerald-800'
                            : reg.status === 'late'
                            ? 'bg-amber-100 text-amber-800'
                            : reg.status === 'absent'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-indigo-100 text-indigo-800'
                        }`}
                      >
                        {reg.status}
                      </span>
                      {reg.didStudy === false && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900 font-bold text-xs">
                          Did Not Study
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="bg-slate-50 rounded-xl p-3 border border-slate-200/80 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600 tabular-nums-sdlr">
                      <span className="font-bold text-slate-800">
                        {reg.date}
                        {reg.timestamp
                          ? ` • ${new Date(reg.timestamp).toLocaleTimeString('en-KE', { timeZone: 'Africa/Nairobi' })}`
                          : ''}
                      </span>
                      {reg.verificationStatus === 'verified' ? (
                        <span className="text-emerald-700 font-bold inline-flex items-center space-x-1">
                          <CheckCircle className="w-3.5 h-3.5" />
                          <span>Verified</span>
                        </span>
                      ) : reg.verificationStatus === 'corrected' ? (
                        <span className="text-blue-700 font-bold">Corrected</span>
                      ) : (
                        <span className="text-amber-700 font-bold">Pending Verification</span>
                      )}
                    </div>

                    {reg.didStudy === false ? (
                      <p className="text-amber-800 font-bold">
                        Reason: {reg.nonStudyReason || 'Did not study'}
                      </p>
                    ) : (
                      <div className="space-y-0.5">
                        {reg.learningAreaTitle && (
                          <span className="block font-bold text-emerald-700 uppercase">
                            {reg.learningAreaTitle}
                          </span>
                        )}
                        <p className="font-semibold text-slate-900">{formatRegisterTopicsDisplay(reg)}</p>
                        <p className="text-blue-700 font-bold uppercase">
                          Understanding: {reg.understandingLevel ? reg.understandingLevel.replace('_', ' ') : '—'}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {reg.verificationStatus === 'pending_verification' && (
                      <button
                        type="button"
                        onClick={() => handleVerify(reg)}
                        className="flex-1 min-h-[44px] py-2 px-3 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 font-bold rounded-xl text-xs transition cursor-pointer"
                      >
                        Verify Entry
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleOpenCorrection(reg)}
                      className="flex-1 min-h-[44px] py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition inline-flex items-center justify-center space-x-1 cursor-pointer"
                      title="Correct attendance record"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Correct Record</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteReg(reg)}
                      disabled={deletingRegId === reg.id}
                      className="min-h-[44px] py-2 px-3 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded-xl text-xs font-bold transition inline-flex items-center justify-center space-x-1 cursor-pointer"
                      title="Delete this attendance entry"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-700" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block sdlr-scroll-x">
              <table className="w-full min-w-[880px] text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold text-xs uppercase tracking-wider">
                  <tr>
                    <th className="py-3 px-4">#</th>
                    <th className="py-3 px-4">Learner</th>
                    <th className="py-3 px-4">Cohort</th>
                    <th className="py-3 px-4">Date & Time</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Topic Covered</th>
                    <th className="py-3 px-4">Understanding</th>
                    <th className="py-3 px-4">Verification</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {filteredRegisters.map((reg, idx) => (
                    <tr key={reg.id} className="hover:bg-slate-50/80 transition">
                      <td className="py-3 px-4 text-slate-400 tabular-nums-sdlr">{idx + 1}</td>
                      <td className="py-3 px-4">
                        <strong className="text-slate-900 block">{reg.learnerName}</strong>
                        <span className="text-xs text-slate-500 font-mono">{reg.learnerId}</span>
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-800">
                        {reg.cohortCode}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap tabular-nums-sdlr">
                        <span className="font-bold block text-slate-800">{reg.date}</span>
                        <span className="text-xs text-slate-400">
                          {reg.timestamp ? new Date(reg.timestamp).toLocaleTimeString('en-KE', { timeZone: 'Africa/Nairobi' }) : '—'}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full font-bold uppercase text-xs ${
                            reg.status === 'present'
                              ? 'bg-emerald-100 text-emerald-800'
                              : reg.status === 'late'
                              ? 'bg-amber-100 text-amber-800'
                              : reg.status === 'absent'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-indigo-100 text-indigo-800'
                          }`}
                        >
                          {reg.status}
                        </span>
                        {reg.didStudy === false && (
                          <span className="mt-1 block px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-900 font-bold text-xs">
                            Did Not Study
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 max-w-[220px] font-medium text-slate-900">
                        {reg.didStudy === false ? (
                          <span className="text-amber-800 font-bold text-xs">
                            Reason: {reg.nonStudyReason || 'Did not study'}
                          </span>
                        ) : (
                          <div>
                            {reg.learningAreaTitle && (
                              <span className="block text-xs font-bold text-emerald-700 uppercase">
                                {reg.learningAreaTitle}
                              </span>
                            )}
                            <span className="truncate block" title={formatRegisterTopicsDisplay(reg)}>
                              {formatRegisterTopicsDisplay(reg)}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {reg.didStudy === false ? (
                          <span className="text-xs font-semibold text-slate-400">N/A (No Study)</span>
                        ) : (
                          <span className="font-bold text-blue-700 uppercase text-xs">
                            {reg.understandingLevel ? reg.understandingLevel.replace('_', ' ') : '—'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {reg.verificationStatus === 'verified' ? (
                          <span className="text-emerald-700 font-bold text-xs flex items-center space-x-1">
                            <CheckCircle className="w-3.5 h-3.5" />
                            <span>Verified</span>
                          </span>
                        ) : reg.verificationStatus === 'corrected' ? (
                          <span className="text-blue-700 font-bold text-xs">Corrected</span>
                        ) : (
                          <span className="text-amber-700 font-bold text-xs">Pending</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right space-x-1 whitespace-nowrap">
                        {reg.verificationStatus === 'pending_verification' && (
                          <button
                            type="button"
                            onClick={() => handleVerify(reg)}
                            className="py-1.5 px-2.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 font-bold rounded-lg text-xs transition cursor-pointer"
                          >
                            Verify
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleOpenCorrection(reg)}
                          className="py-1.5 px-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-semibold transition cursor-pointer"
                          title="Correct attendance record"
                        >
                          <Edit3 className="w-3.5 h-3.5 inline mr-1" />
                          <span>Correct</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteReg(reg)}
                          disabled={deletingRegId === reg.id}
                          className="py-1.5 px-2.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded-lg text-xs font-semibold transition cursor-pointer"
                          title="Delete this attendance entry"
                        >
                          <Trash2 className="w-3.5 h-3.5 inline mr-1 text-rose-700" />
                          <span>Delete</span>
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

      {/* CORRECTION MODAL WITH AUDIT TRAIL (Section 11 requirement) */}
      <ResponsiveModal
        open={Boolean(correctingRegister)}
        onClose={() => setCorrectingRegister(null)}
        maxWidthClass="max-w-md"
        headerVariant="slate"
        title="Correct Attendance Record"
        subtitle="Administrative Correction & Audit Trail"
      >
        {correctingRegister && (
          <form onSubmit={handleSubmitCorrection} className="p-4 sm:p-6 space-y-4">
            {correctionError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800 flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{correctionError}</span>
              </div>
            )}

            <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-sm space-y-1">
              <p className="break-words">
                <strong>Learner:</strong> {correctingRegister.learnerName} ({correctingRegister.learnerId})
              </p>
              <p>
                <strong>Session Date:</strong> {correctingRegister.date}
              </p>
              <p>
                <strong>Current Status:</strong>{' '}
                <span className="font-bold uppercase text-slate-900">
                  {correctingRegister.status}
                </span>
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                New Attendance Status *
              </label>
              <select
                value={newStatus}
                onChange={(e) => setNewStatus(e.target.value as CorrectionChoice)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-bold focus:ring-2 focus:ring-slate-900 outline-none"
              >
                <option value="present">Present (Studied)</option>
                <option value="present_no_study">Present — Did Not Study (Power blackout / Other)</option>
                <option value="late">Late</option>
                <option value="absent">Absent</option>
                <option value="excused">Excused</option>
              </select>
            </div>

            {newStatus === 'present_no_study' && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 space-y-2.5">
                <div className="flex items-center space-x-1.5 text-amber-950 font-extrabold text-xs uppercase tracking-wider">
                  <ZapOff className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>Reason Learner Did Not Study *</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {TEACHER_NON_STUDY_REASONS.map((r) => {
                    const active = correctionNonStudyChip === r;
                    return (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          setCorrectionNonStudyChip(r);
                          setCorrectionNonStudyReason(r === 'Other reason' ? '' : r);
                        }}
                        className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                          active
                            ? 'bg-amber-600 text-white border-amber-700'
                            : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100'
                        }`}
                      >
                        {r}
                      </button>
                    );
                  })}
                </div>
                <div>
                  <label className="block text-xs font-bold text-amber-900 mb-1">
                    State Exact Reason *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., Power blackout, generator fault, or other reason..."
                    value={correctionNonStudyReason}
                    onChange={(e) => setCorrectionNonStudyReason(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-amber-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-600"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Reason for Correction (Audit Log) *
              </label>
              <textarea
                rows={3}
                required
                placeholder="e.g. Student arrived at 08:35 due to school bus delay; or power blackout prevented class study..."
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-slate-900 outline-none"
              />
              <p className="text-xs text-slate-500 mt-1">
                * Note: Your name ({currentTeacherName}) and timestamp will be permanently stored in the audit history.
              </p>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCorrectingRegister(null)}
                className="w-full sm:w-auto min-h-[44px] py-2 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingCorrection}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-sm shadow-md transition cursor-pointer"
              >
                {submittingCorrection ? 'Logging Correction...' : 'Save Correction'}
              </button>
            </div>
          </form>
        )}
      </ResponsiveModal>

      {/* MANUAL SINGLE-LEARNER REGISTER MODAL (PRESENT / NO STUDY / LATE / ABSENT / EXCUSED) */}
      <ResponsiveModal
        open={showManualModal}
        onClose={() => setShowManualModal(false)}
        maxWidthClass="max-w-lg"
        headerVariant="amber"
        title="Record Learner Attendance Entry"
        subtitle="Mark Present, Late, Absent, Excused, or Present (Did Not Study)"
      >
        <form onSubmit={handleManualSubmit} className="p-4 sm:p-6 space-y-4">
          {manualError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800 flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{manualError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Cohort / Class *
              </label>
              <select
                value={manualCohortId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setManualCohortId(nextId);
                  setManualLearnerId('');
                  const nextCohort = orderedCohorts.find((c) => c.id === nextId);
                  if (nextCohort) {
                    setManualDate(
                      getCohortTrainingWindow(nextCohort, nairobiToday).defaultPreviousRegisterDate
                    );
                  }
                }}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-600 outline-none"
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
                Session Date *
              </label>
              <input
                type="date"
                required
                min={manualCohortWindow?.startDate || undefined}
                max={manualCohortWindow?.maxAllowedRegisterDate || nairobiYesterday}
                value={manualDate}
                onChange={(e) => setManualDate(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-bold focus:ring-2 focus:ring-amber-600 outline-none tabular-nums-sdlr"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Select Learner *
            </label>
            <select
              required
              value={manualLearnerId}
              onChange={(e) => setManualLearnerId(e.target.value)}
              className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-600 outline-none"
            >
              <option value="">Choose learner...</option>
              {learners
                .filter((l) => {
                  const targetCohort = cohorts.find((c) => c.id === manualCohortId);
                  return targetCohort ? isLearnerInCohort(l, targetCohort) : true;
                })
                .sort((a, b) => (a.fullName || '').localeCompare(b.fullName || ''))
                .map((lr) => (
                  <option key={lr.id} value={lr.id}>
                    {lr.fullName} ({lr.digitalId || lr.learnerId})
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Attendance &amp; Study Status *
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setManualStatus('present')}
                className={`min-h-[44px] py-2 px-3 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  manualStatus === 'present'
                    ? 'bg-emerald-700 border-emerald-700 text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                Present (Studied)
              </button>
              <button
                type="button"
                onClick={() => setManualStatus('late')}
                className={`min-h-[44px] py-2 px-3 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  manualStatus === 'late'
                    ? 'bg-blue-700 border-blue-700 text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                Late
              </button>
              <button
                type="button"
                onClick={() => setManualStatus('present_no_study')}
                className={`min-h-[44px] py-2 px-3 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  manualStatus === 'present_no_study'
                    ? 'bg-amber-50 border-amber-600 text-amber-950 ring-1 ring-amber-500'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                Present (No Study)
              </button>
              <button
                type="button"
                onClick={() => setManualStatus('absent')}
                className={`min-h-[44px] py-2 px-3 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  manualStatus === 'absent'
                    ? 'bg-rose-50 border-rose-500 text-rose-800 ring-1 ring-rose-400'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                Absent (Unexcused)
              </button>
              <button
                type="button"
                onClick={() => setManualStatus('excused')}
                className={`min-h-[44px] py-2 px-3 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  manualStatus === 'excused'
                    ? 'bg-indigo-50 border-indigo-500 text-indigo-800 ring-1 ring-indigo-400'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                Excused (Permission)
              </button>
            </div>
          </div>

          {(manualStatus === 'present' || manualStatus === 'late') && (
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Understanding Level (Optional)
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {UNDERSTANDING_LEVEL_OPTIONS.map((opt) => {
                  const active = manualUnderstanding === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        setManualUnderstanding(active ? '' : opt.value)
                      }
                      className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                        active
                          ? opt.pillActive
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {manualStatus === 'present_no_study' && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center space-x-1.5 text-amber-950 font-extrabold text-xs uppercase tracking-wider">
                <ZapOff className="w-4 h-4 text-amber-700 shrink-0" />
                <span>Why Could Learner Not Study? *</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {TEACHER_NON_STUDY_REASONS.map((r) => {
                  const active = manualNonStudyChip === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setManualNonStudyChip(r);
                        setManualNonStudyReason(r === 'Other reason' ? '' : r);
                      }}
                      className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                        active
                          ? 'bg-amber-600 text-white border-amber-700'
                          : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100'
                      }`}
                    >
                      {r}
                    </button>
                  );
                })}
              </div>
              <div>
                <label className="block text-xs font-bold text-amber-900 mb-1">
                  State Exact Reason *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g., Power blackout, computer fault, or state other reason..."
                  value={manualNonStudyReason}
                  onChange={(e) => setManualNonStudyReason(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-amber-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-amber-600"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
              Teacher Notes (Optional)
            </label>
            <textarea
              rows={2}
              placeholder={
                manualStatus === 'present_no_study'
                  ? 'Optional additional note about the session...'
                  : 'e.g. Guardian informed school of hospital appointment...'
              }
              value={manualReason}
              onChange={(e) => setManualReason(e.target.value)}
              className="w-full p-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-600 outline-none"
            />
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowManualModal(false)}
              className="w-full sm:w-auto min-h-[44px] py-2 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submittingManual || !manualLearnerId}
              className="w-full sm:w-auto min-h-[44px] py-2.5 px-5 bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow-md transition cursor-pointer"
            >
              {submittingManual ? 'Saving Entry...' : 'Record Attendance'}
            </button>
          </div>
        </form>
      </ResponsiveModal>

      {/* HISTORICAL / PREVIOUS DATES EXCEL REGISTER UPLOAD MODAL */}
      <ResponsiveModal
        open={showUploadModal}
        onClose={() => setShowUploadModal(false)}
        maxWidthClass="max-w-3xl"
        headerVariant="blue"
        title="Upload Previous Dates Attendance Register (Excel)"
        subtitle="Import past sessions such as April Holiday, August Holiday, or paper registers into Firestore"
        footer={
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              Uploaded historical records are marked verified and logged in the audit trail.
            </span>
            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowUploadModal(false)}
                className="w-full sm:w-auto min-h-[44px] py-2 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-200/70 rounded-xl transition cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleSubmitHistoricalUpload}
                disabled={
                  uploadSubmitting ||
                  uploadParsedRows.filter((r) => r.isValid).length === 0
                }
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-5 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow-md transition flex items-center justify-center space-x-1.5 cursor-pointer"
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span>
                  {uploadSubmitting
                    ? 'Uploading Register...'
                    : `Upload ${uploadParsedRows.filter((r) => r.isValid).length} Valid Entries`}
                </span>
              </button>
            </div>
          </div>
        }
      >
        <div className="p-4 sm:p-6 space-y-5 text-sm">
          {uploadError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-800 flex items-start space-x-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{uploadError}</span>
            </div>
          )}

          {uploadResult && (
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
              <div className="flex items-center space-x-2 text-emerald-900 font-extrabold text-base">
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Previous Dates Register Uploaded Successfully</span>
              </div>
              <p className="text-emerald-800">
                <strong>{uploadResult.createdCount}</strong> new entries created •{' '}
                <strong>{uploadResult.updatedCount}</strong> updated •{' '}
                <strong>{uploadResult.skippedCount}</strong> skipped (already existed)
                {uploadResult.failedCount > 0 ? ` • ${uploadResult.failedCount} failed` : ''}.
              </p>
              {uploadResult.uploadedDates.length > 0 && (
                <p className="text-xs text-emerald-700 font-mono break-words">
                  Dates synced: {uploadResult.uploadedDates.join(', ')}
                </p>
              )}
              {uploadResult.errors.length > 0 && (
                <div className="mt-2 p-2.5 bg-white border border-rose-200 rounded-lg text-xs text-rose-700 max-h-24 overflow-y-auto space-y-0.5">
                  {uploadResult.errors.map((errMsg, i) => (
                    <p key={i}>• {errMsg}</p>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Step 1: Cohort, Holiday/Session Label, Conflict Mode */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Default Target Cohort *
              </label>
              <select
                value={uploadCohortId}
                onChange={(e) => setUploadCohortId(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-blue-600 outline-none"
              >
                {cohorts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
              <p className="text-xs text-slate-500 mt-1">
                Used whenever a row does not specify a Cohort Code column.
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Session / Holiday Label
              </label>
              <input
                type="text"
                placeholder="e.g. April Holiday Attendance"
                value={uploadSessionLabel}
                onChange={(e) => setUploadSessionLabel(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold focus:ring-2 focus:ring-blue-600 outline-none"
              />
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {[
                  'April Holiday Attendance',
                  'August Holiday Attendance',
                  'December Holiday Bootcamp',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setUploadSessionLabel(preset)}
                    className={`min-h-[36px] px-2.5 py-1 rounded-md text-xs font-bold border transition cursor-pointer ${
                      uploadSessionLabel === preset
                        ? 'bg-blue-50 border-blue-400 text-blue-800'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {preset.replace(' Attendance', '')}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Duplicate Date Handling + Template Download */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="space-y-1.5">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block">
                If a learner already has a record on that date:
              </span>
              <div className="flex flex-col xs:flex-row xs:items-center gap-2 xs:gap-4 text-sm">
                <label className="flex items-center space-x-2 cursor-pointer font-semibold text-slate-700 min-h-[36px]">
                  <input
                    type="radio"
                    name="conflictMode"
                    checked={uploadConflictMode === 'skip'}
                    onChange={() => setUploadConflictMode('skip')}
                    className="w-4 h-4 accent-blue-700"
                  />
                  <span>Skip existing record</span>
                </label>
                <label className="flex items-center space-x-2 cursor-pointer font-semibold text-slate-700 min-h-[36px]">
                  <input
                    type="radio"
                    name="conflictMode"
                    checked={uploadConflictMode === 'overwrite'}
                    onChange={() => setUploadConflictMode('overwrite')}
                    className="w-4 h-4 accent-blue-700"
                  />
                  <span>Update existing (with audit log)</span>
                </label>
              </div>
            </div>

            <button
              type="button"
              onClick={handleDownloadAttendanceTemplate}
              className="w-full sm:w-auto min-h-[44px] py-2 px-3 bg-white hover:bg-emerald-50 border border-emerald-300 text-emerald-800 font-bold rounded-xl text-sm flex items-center justify-center space-x-1.5 transition shrink-0 shadow-xs cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>Download Excel Template</span>
            </button>
          </div>

          {/* Step 2: File Picker */}
          <div className="border-2 border-dashed border-slate-300 hover:border-blue-500 rounded-2xl p-5 text-center space-y-2.5 transition bg-slate-50/50">
            <FileSpreadsheet className="w-8 h-8 text-blue-700 mx-auto" />
            <div>
              <p className="font-bold text-slate-800 text-sm break-words">
                {uploadFile ? uploadFile.name : 'Select Previous Register Excel / CSV Workbook'}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                Supports row-by-row sheets (Date, Digital ID / Learner Name, Status) or multi-date attendance grids (date columns).
              </p>
            </div>
            <label className="inline-flex items-center justify-center space-x-1.5 min-h-[44px] py-2 px-4 bg-blue-700 hover:bg-blue-800 text-white font-bold rounded-xl text-sm cursor-pointer transition shadow-xs">
              <Upload className="w-4 h-4" />
              <span>{uploadParsing ? 'Reading Workbook...' : 'Choose Excel File (.xlsx, .xls, .csv)'}</span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleUploadFileChange}
                className="hidden"
              />
            </label>
          </div>

          {/* Step 3: Preview Parsed Rows */}
          {uploadParsedRows.length > 0 && (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-slate-800 text-sm">
                    Preview ({uploadParsedRows.length} entries
                    {uploadDetectedFormat === 'matrix' ? ' • Multi-Date Grid Detected' : ''})
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-xs">
                    {uploadParsedRows.filter((r) => r.isValid).length} Valid
                  </span>
                  {uploadParsedRows.some((r) => !r.isValid) && (
                    <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-xs">
                      {uploadParsedRows.filter((r) => !r.isValid).length} Invalid
                    </span>
                  )}
                </div>
                <span className="text-xs text-slate-500 font-mono tabular-nums-sdlr">
                  Unique Dates: {new Set(uploadParsedRows.filter((r) => r.isValid).map((r) => r.date)).size}
                </span>
              </div>

              <div className="sdlr-scroll-x max-h-56 overflow-y-auto">
                <table className="w-full min-w-[540px] text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Learner</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">Topic / Notes</th>
                      <th className="py-2 px-3">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {uploadParsedRows.slice(0, 100).map((row, idx) => (
                      <tr key={idx} className={row.isValid ? 'bg-white' : 'bg-rose-50/70'}>
                        <td className="py-2 px-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                          {row.date || '—'}
                        </td>
                        <td className="py-2 px-3">
                          <span className="font-bold text-slate-900 block">{row.learnerName || '—'}</span>
                          <span className="text-xs text-slate-500 font-mono">{row.learnerId || 'No ID'}</span>
                        </td>
                        <td className="py-2 px-3 uppercase font-bold text-slate-800">
                          {row.status || '—'}
                        </td>
                        <td className="py-2 px-3 text-slate-600 max-w-[200px] truncate">
                          {row.topicTitle || row.teacherNote || uploadSessionLabel || '—'}
                        </td>
                        <td className="py-2 px-3">
                          {row.isValid ? (
                            <span className="text-emerald-700 font-bold">Ready</span>
                          ) : (
                            <span className="text-rose-700 font-semibold">{row.errors.join('; ')}</span>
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

      {/* MARK WHOLE REGISTER (BATCH ROLL CALL) MODAL */}
      <ResponsiveModal
        open={showBatchModal}
        onClose={() => !batchSubmitting && setShowBatchModal(false)}
        closeDisabled={batchSubmitting}
        maxWidthClass="max-w-5xl"
        headerVariant="emerald"
        title="Mark Whole Cohort Register (Roll Call)"
        subtitle="Mark all individual learners at once — including Present (Did Not Study) for power blackouts or other disruptions"
        icon={<CheckSquare className="w-5 h-5" />}
        footer={
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold tabular-nums-sdlr">
              <span className="px-2 py-1 rounded-lg bg-emerald-100 text-emerald-900">
                Present: {batchCounts.present}
              </span>
              {batchCounts.presentNoStudy > 0 && (
                <span className="px-2 py-1 rounded-lg bg-amber-100 border border-amber-300 text-amber-950">
                  Present (No Study): {batchCounts.presentNoStudy}
                </span>
              )}
              <span className="px-2 py-1 rounded-lg bg-blue-100 text-blue-900">
                Late: {batchCounts.late}
              </span>
              <span className="px-2 py-1 rounded-lg bg-rose-100 text-rose-900">
                Absent: {batchCounts.absent}
              </span>
              <span className="px-2 py-1 rounded-lg bg-indigo-100 text-indigo-900">
                Excused: {batchCounts.excused}
              </span>
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={batchSubmitting}
                onClick={() => setShowBatchModal(false)}
                className="w-full sm:w-auto min-h-[44px] py-2 px-4 text-sm text-slate-700 font-semibold hover:bg-slate-200/70 rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSubmitBatchRegister}
                disabled={batchSubmitting || batchCounts.pendingToSave === 0 || understandingCountExceedsStudying}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow-md transition inline-flex items-center justify-center space-x-1.5 cursor-pointer"
              >
                <CheckCircle className="w-4 h-4 shrink-0" />
                <span>
                  {batchSubmitting
                    ? 'Saving Register...'
                    : `Save Register (${batchCounts.pendingToSave} ${
                        batchCounts.pendingToSave === 1 ? 'Learner' : 'Learners'
                      })`}
                </span>
              </button>
            </div>
          </div>
        }
      >
        <div className="p-4 sm:p-5 space-y-4">
          {batchError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-800 flex items-start space-x-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{batchError}</span>
            </div>
          )}

          {/* Cohort, Date, Topic & Existing Entry Policy */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Cohort Register *
              </label>
              <select
                value={batchTargetCohort?.id || ''}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setBatchCohortId(nextId);
                  const nextCohort = orderedCohorts.find((c) => c.id === nextId);
                  if (nextCohort) {
                    setBatchDate(getCohortTrainingWindow(nextCohort, nairobiToday).defaultPreviousRegisterDate);
                  }
                  setBatchStatuses({});
                  setBatchUnderstandings({});
                  setBatchUnderstandingCounts({ ...EMPTY_UNDERSTANDING_COUNTS });
                  setBatchLearnerReasons({});
                  setBatchError(null);
                }}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-bold text-slate-800 focus:ring-2 focus:ring-emerald-600 outline-none"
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
                Session Date *
              </label>
              <input
                type="date"
                min={
                  batchTargetCohort
                    ? getCohortTrainingWindow(batchTargetCohort, nairobiToday).startDate || undefined
                    : undefined
                }
                max={
                  batchTargetCohort
                    ? getCohortTrainingWindow(batchTargetCohort, nairobiToday).maxAllowedRegisterDate
                    : nairobiYesterday
                }
                value={batchDate}
                onChange={(e) => {
                  setBatchDate(e.target.value);
                  setBatchStatuses({});
                  setBatchUnderstandings({});
                  setBatchUnderstandingCounts({ ...EMPTY_UNDERSTANDING_COUNTS });
                  setBatchLearnerReasons({});
                  setBatchError(null);
                }}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-bold text-slate-800 focus:ring-2 focus:ring-emerald-600 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Lesson / Session Topic (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Introduction to Scratch"
                value={batchTopic}
                onChange={(e) => setBatchTopic(e.target.value)}
                className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-medium text-slate-800 focus:ring-2 focus:ring-emerald-600 outline-none"
              />
            </div>
          </div>

          {/* Search & Bulk Quick-Mark Toolbar */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Filter learners by name or ID..."
                  value={batchSearch}
                  onChange={(e) => setBatchSearch(e.target.value)}
                  className="w-full min-h-[40px] pl-9 pr-3 py-1.5 bg-white border border-slate-300 rounded-xl text-sm outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-slate-700">
                <label className="inline-flex items-center space-x-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="batchConflictMode"
                    checked={batchConflictMode === 'skip'}
                    onChange={() => {
                      setBatchConflictMode('skip');
                      syncUnderstandingsAfterAttendanceChange(batchStatuses, 'skip');
                    }}
                    className="accent-emerald-700"
                  />
                  <span>Skip already marked</span>
                </label>
                <label className="inline-flex items-center space-x-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="batchConflictMode"
                    checked={batchConflictMode === 'overwrite'}
                    onChange={() => {
                      setBatchConflictMode('overwrite');
                      syncUnderstandingsAfterAttendanceChange(batchStatuses, 'overwrite');
                    }}
                    className="accent-emerald-700"
                  />
                  <span>Update existing too</span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-slate-600 mr-1">Mark all visible:</span>
              <button
                type="button"
                onClick={() => handleSetAllBatchStatus('present')}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition cursor-pointer"
              >
                All Present
              </button>
              <button
                type="button"
                onClick={() => handleSetAllBatchStatus('present_no_study')}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition inline-flex items-center space-x-1 cursor-pointer"
              >
                <ZapOff className="w-3.5 h-3.5 shrink-0" />
                <span>All Present (Did Not Study)</span>
              </button>
              <button
                type="button"
                onClick={() => handleSetAllBatchStatus('late')}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold transition cursor-pointer"
              >
                All Late
              </button>
              <button
                type="button"
                onClick={() => handleSetAllBatchStatus('absent')}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold transition cursor-pointer"
              >
                All Absent
              </button>
              <button
                type="button"
                onClick={() => handleSetAllBatchStatus('excused')}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold transition cursor-pointer"
              >
                All Excused
              </button>
              <button
                type="button"
                onClick={() => handleSetAllBatchStatus('')}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-white hover:bg-slate-200 border border-slate-300 text-slate-700 text-xs font-bold transition cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>

          {/* Understanding Level Counts Panel */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center space-x-2 text-slate-900 font-extrabold text-xs uppercase tracking-wider">
                <Brain className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Understanding Level Counts (Learners per Level)</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold tabular-nums-sdlr border ${
                    understandingCountExceedsStudying
                      ? 'bg-rose-50 border-rose-300 text-rose-800'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  Categorized: {totalEnteredUnderstandingCount} / {pendingStudyingLearners.length} studying
                </span>
                {totalEnteredUnderstandingCount > 0 && (
                  <button
                    type="button"
                    onClick={handleClearBatchUnderstandings}
                    className="min-h-[30px] px-2.5 py-1 rounded-lg bg-white hover:bg-slate-200 border border-slate-300 text-slate-700 text-xs font-bold transition cursor-pointer"
                  >
                    Clear Counts
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {UNDERSTANDING_LEVEL_OPTIONS.map((opt) => (
                <div
                  key={opt.value}
                  className={`rounded-xl border p-2.5 space-y-1 ${opt.cardBorder}`}
                >
                  <label
                    htmlFor={`batch-understanding-${opt.value}`}
                    className={`block text-xs font-extrabold uppercase tracking-wide ${opt.labelColor}`}
                  >
                    {opt.label}
                  </label>
                  <input
                    id={`batch-understanding-${opt.value}`}
                    type="number"
                    min={0}
                    max={Math.max(pendingStudyingLearners.length, batchCohortLearners.length, 500)}
                    inputMode="numeric"
                    value={batchUnderstandingCounts[opt.value]}
                    onChange={(e) => handleBatchUnderstandingCountChange(opt.value, e.target.value)}
                    className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-sm font-extrabold text-slate-900 tabular-nums-sdlr outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              ))}
            </div>

            {understandingCountExceedsStudying ? (
              <p className="text-xs font-bold text-rose-700 flex items-center space-x-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Total entered ({totalEnteredUnderstandingCount}) exceeds studying learners marked Present or Late (
                  {pendingStudyingLearners.length}). Reduce counts by{' '}
                  {totalEnteredUnderstandingCount - pendingStudyingLearners.length} or mark more learners Present/Late.
                </span>
              </p>
            ) : (
              <p className="text-xs text-slate-600">
                Enter how many studying learners reached each level, or adjust any individual learner below.
                {pendingStudyingLearners.length > totalEnteredUnderstandingCount
                  ? ` (${pendingStudyingLearners.length - totalEnteredUnderstandingCount} unrated)`
                  : ''}
              </p>
            )}
          </div>

          {/* Reason Panel when any learner is marked Present — Did Not Study */}
          {batchCounts.presentNoStudy > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-2 text-amber-950 font-extrabold text-xs uppercase tracking-wider">
                  <ZapOff className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>Reason for &ldquo;Present — Did Not Study&rdquo; *</span>
                </div>
                <span className="text-xs font-semibold text-amber-900">
                  Applies to all Present (No Study) entries unless overridden per learner
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {TEACHER_NON_STUDY_REASONS.map((r) => {
                  const active = batchNonStudyChip === r;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setBatchNonStudyChip(r);
                        setBatchNonStudyReason(r === 'Other reason' ? '' : r);
                        setBatchError(null);
                      }}
                      className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                        active
                          ? 'bg-amber-600 text-white border-amber-700 shadow-2xs'
                          : 'bg-white text-slate-700 border-amber-200 hover:bg-amber-100'
                      }`}
                    >
                      {r}
                    </button>
                  );
                })}
              </div>

              <div>
                <label className="block text-xs font-bold text-amber-950 mb-1">
                  State Reason (e.g., Power blackout or other reason) *
                </label>
                <input
                  type="text"
                  placeholder="Type exact reason learners did not study (e.g., Power blackout from 9:00 AM)..."
                  value={batchNonStudyReason}
                  onChange={(e) => {
                    setBatchNonStudyReason(e.target.value);
                    setBatchError(null);
                  }}
                  className="w-full min-h-[40px] px-3 py-1.5 bg-white border border-amber-300 rounded-xl text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-amber-600"
                />
              </div>
            </div>
          )}

          {/* Individual Learners Roll-Call List */}
          {batchCohortLearners.length === 0 ? (
            <div className="p-6 text-center bg-slate-50 rounded-xl border border-slate-200 space-y-1.5">
              <Users className="w-7 h-7 text-slate-400 mx-auto" />
              <p className="text-sm font-bold text-slate-800">
                No learners enrolled in {batchTargetCohort?.name || 'this cohort'} yet
              </p>
              <p className="text-xs text-slate-600">
                Assign or register learners into this cohort from Learner Management first.
              </p>
            </div>
          ) : filteredBatchLearners.length === 0 ? (
            <div className="p-5 text-center text-sm text-slate-600 bg-slate-50 rounded-xl border border-slate-200">
              No learners match "{batchSearch}".
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-[44vh] overflow-y-auto">
              {filteredBatchLearners.map((learner, idx) => {
                const existing = batchExistingByLearner.get(learner.id);
                const isLockedBySkip = Boolean(existing && batchConflictMode === 'skip');
                const chosen = batchStatuses[learner.id] || '';
                const digitalId = learner.digitalId || learner.learnerId;

                return (
                  <div
                    key={learner.id}
                    className={`p-3 space-y-2 ${
                      isLockedBySkip
                        ? 'bg-slate-50/80'
                        : chosen === 'present_no_study'
                        ? 'bg-amber-50/40'
                        : 'bg-white hover:bg-slate-50/60'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-slate-500 tabular-nums-sdlr">
                            {idx + 1}.
                          </span>
                          <p className="text-sm font-extrabold text-slate-900 break-words">
                            {learner.fullName}
                          </p>
                          {existing && (
                            <span className="px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-900 text-xs font-bold uppercase">
                              Logged: {existing.status}
                              {existing.didStudy === false ? ' (No Study)' : ''}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 font-mono mt-0.5 break-all">
                          {digitalId}
                          {learner.grade ? (
                            <span className="font-sans font-semibold text-slate-600"> • {learner.grade}</span>
                          ) : null}
                        </p>
                      </div>

                      <div className="grid grid-cols-2 xs:grid-cols-3 md:grid-cols-5 gap-1.5 shrink-0">
                        {(
                          [
                            {
                              value: 'present' as BatchChoice,
                              label: 'Present',
                              active: 'bg-emerald-700 text-white border-emerald-700',
                            },
                            {
                              value: 'present_no_study' as BatchChoice,
                              label: 'Present (No Study)',
                              active: 'bg-amber-600 text-white border-amber-700',
                            },
                            {
                              value: 'late' as BatchChoice,
                              label: 'Late',
                              active: 'bg-blue-700 text-white border-blue-700',
                            },
                            {
                              value: 'absent' as BatchChoice,
                              label: 'Absent',
                              active: 'bg-rose-700 text-white border-rose-700',
                            },
                            {
                              value: 'excused' as BatchChoice,
                              label: 'Excused',
                              active: 'bg-indigo-700 text-white border-indigo-700',
                            },
                          ] as const
                        ).map((opt) => {
                          const isSelected = chosen === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              disabled={isLockedBySkip}
                              onClick={() => handleToggleBatchLearnerStatus(learner.id, opt.value)}
                              className={`min-h-[42px] px-2 py-1.5 rounded-xl border text-xs font-bold leading-tight text-center transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                                isSelected
                                  ? opt.active
                                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {(chosen === 'present' || chosen === 'late') && !isLockedBySkip && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pl-0 sm:pl-5 pt-1">
                        <span className="text-xs font-bold text-slate-600">Understanding:</span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {UNDERSTANDING_LEVEL_OPTIONS.map((uOpt) => {
                            const isUSelected = batchUnderstandings[learner.id] === uOpt.value;
                            return (
                              <button
                                key={uOpt.value}
                                type="button"
                                onClick={() => handleSelectLearnerUnderstanding(learner.id, uOpt.value)}
                                className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-bold transition cursor-pointer ${
                                  isUSelected
                                    ? uOpt.pillActive
                                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                {uOpt.shortLabel}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {chosen === 'present_no_study' && !isLockedBySkip && (
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2 pl-0 sm:pl-5">
                        <label className="text-xs font-bold text-amber-900 shrink-0">
                          Learner Reason:
                        </label>
                        <input
                          type="text"
                          placeholder={
                            batchNonStudyReason.trim()
                              ? `Uses "${batchNonStudyReason.trim()}" — or type a specific reason for ${learner.fullName}...`
                              : `State why ${learner.fullName} did not study (e.g., Power blackout or other reason)...`
                          }
                          value={batchLearnerReasons[learner.id] ?? ''}
                          onChange={(e) => {
                            setBatchLearnerReasons((prev) => ({
                              ...prev,
                              [learner.id]: e.target.value,
                            }));
                            setBatchError(null);
                          }}
                          className="flex-1 min-h-[36px] px-3 py-1 bg-white border border-amber-300 rounded-lg text-xs font-medium text-slate-900 outline-none focus:ring-2 focus:ring-amber-600"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </ResponsiveModal>

      {/* CONFIRM DELETE SINGLE REGISTER ENTRY MODAL */}
      <ResponsiveModal
        open={Boolean(confirmDeleteReg)}
        onClose={() => setConfirmDeleteReg(null)}
        title="Delete Attendance Entry?"
        icon={<Trash2 className="w-5 h-5" />}
        headerVariant="rose"
        maxWidthClass="max-w-sm"
        closeDisabled={Boolean(confirmDeleteReg && deletingRegId === confirmDeleteReg.id)}
      >
        {confirmDeleteReg && (
          <div className="p-5 sm:p-6 space-y-4">
            <p className="text-sm text-slate-600">
              Delete the attendance register entry for{' '}
              <strong>{confirmDeleteReg.learnerName}</strong> ({confirmDeleteReg.learnerId}) in{' '}
              <strong>{confirmDeleteReg.cohortCode}</strong> on{' '}
              <strong>{confirmDeleteReg.date}</strong>?
            </p>
            <p className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
              This removes the attendance entry permanently from this date&apos;s register. The learner&apos;s account and Digital ID remain intact.
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteReg(null)}
                disabled={deletingRegId === confirmDeleteReg.id}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteSingleRegister}
                disabled={deletingRegId === confirmDeleteReg.id}
                className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm transition cursor-pointer"
              >
                {deletingRegId === confirmDeleteReg.id ? 'Deleting...' : 'Delete Entry'}
              </button>
            </div>
          </div>
        )}
      </ResponsiveModal>

      {/* DELETE / CLEAR COHORT ATTENDANCE REGISTRY MODAL */}
      <ResponsiveModal
        open={showDeleteRegistryModal}
        onClose={() => setShowDeleteRegistryModal(false)}
        title="Delete Cohort Attendance Registry"
        subtitle="Clear attendance records for a cohort or specific session date"
        icon={<Trash2 className="w-5 h-5" />}
        headerVariant="rose"
        maxWidthClass="max-w-md"
        closeDisabled={deletingRegistry}
      >
        {(() => {
          const targetCohortObj = orderedCohorts.find((c) => c.id === deleteRegistryCohortId) || null;
          const totalInCohort = targetCohortObj
            ? registers.filter((r) => doesRegisterBelongToCohort(r, targetCohortObj)).length
            : 0;
          const dateInCohort =
            targetCohortObj && selectedDate
              ? registers.filter(
                  (r) => doesRegisterBelongToCohort(r, targetCohortObj) && r.date === selectedDate
                ).length
              : 0;

          return (
            <div className="p-5 sm:p-6 space-y-4">
              {deleteRegistryError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-medium">
                  {deleteRegistryError}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Target Cohort Registry *
                </label>
                <select
                  value={deleteRegistryCohortId}
                  onChange={(e) => {
                    setDeleteRegistryCohortId(e.target.value);
                    setDeleteRegistryError(null);
                  }}
                  className="w-full min-h-[44px] p-2.5 bg-white border border-slate-300 rounded-xl text-sm font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-rose-600"
                >
                  {orderedCohorts.map((c) => {
                    const cnt = registers.filter((r) => doesRegisterBelongToCohort(r, c)).length;
                    return (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.code}) — {cnt} {cnt === 1 ? 'Entry' : 'Entries'}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                  What to Delete
                </label>
                {selectedDate && (
                  <label
                    className={`flex items-start space-x-2.5 p-3 rounded-xl border cursor-pointer transition ${
                      deleteRegistryScope === 'date'
                        ? 'bg-rose-50 border-rose-400'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    } ${dateInCohort === 0 ? 'opacity-50 cursor-not-allowed' : ''}`}
                  >
                    <input
                      type="radio"
                      name="deleteRegistryScope"
                      checked={deleteRegistryScope === 'date'}
                      disabled={dateInCohort === 0}
                      onChange={() => setDeleteRegistryScope('date')}
                      className="mt-0.5 accent-rose-700"
                    />
                    <div className="text-xs">
                      <span className="font-bold text-slate-900 block">
                        Delete Only {selectedDate} ({dateInCohort}{' '}
                        {dateInCohort === 1 ? 'entry' : 'entries'})
                      </span>
                      <span className="text-slate-600">
                        Removes attendance logs for {selectedDate} while keeping other dates.
                      </span>
                    </div>
                  </label>
                )}

                <label
                  className={`flex items-start space-x-2.5 p-3 rounded-xl border cursor-pointer transition ${
                    deleteRegistryScope === 'all'
                      ? 'bg-rose-50 border-rose-400'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="deleteRegistryScope"
                    checked={deleteRegistryScope === 'all'}
                    onChange={() => setDeleteRegistryScope('all')}
                    className="mt-0.5 accent-rose-700"
                  />
                  <div className="text-xs">
                    <span className="font-bold text-slate-900 block">
                      Delete Entire {targetCohortObj?.name || 'Cohort'} Registry ({totalInCohort}{' '}
                      {totalInCohort === 1 ? 'entry' : 'entries'})
                    </span>
                    <span className="text-slate-600">
                      Deletes every attendance log across all dates in this cohort. Enrolled learner profiles and Digital IDs remain intact.
                    </span>
                  </div>
                </label>
              </div>

              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowDeleteRegistryModal(false)}
                  disabled={deletingRegistry}
                  className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 text-sm text-slate-600 font-semibold hover:bg-slate-100 rounded-xl transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteCohortRegistry}
                  disabled={
                    deletingRegistry ||
                    (deleteRegistryScope === 'date' ? dateInCohort === 0 : totalInCohort === 0)
                  }
                  className="w-full sm:w-auto min-h-[44px] py-2.5 px-4 bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white font-bold rounded-xl text-sm transition cursor-pointer"
                >
                  {deletingRegistry
                    ? 'Deleting Registry...'
                    : deleteRegistryScope === 'date'
                    ? `Delete ${dateInCohort} Entries (${selectedDate})`
                    : `Delete All ${totalInCohort} Entries`}
                </button>
              </div>
            </div>
          );
        })()}
      </ResponsiveModal>

      <AttendanceListDownloadModal
        open={showAttendanceListModal}
        onClose={() => setShowAttendanceListModal(false)}
        cohorts={cohorts}
        cohortLevels={cohortLevels}
        cohortClasses={cohortClasses}
        learners={learners}
        registers={registers}
        defaultCohortId={selectedCohortId !== 'all' ? selectedCohortId : undefined}
      />
    </div>
  );
};
