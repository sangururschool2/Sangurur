export type UserRole = 'teacher' | 'admin' | 'super_admin' | 'learner';

export interface Teacher {
  uid: string;
  username?: string;
  email: string;
  fullName: string;
  role: 'teacher' | 'admin' | 'super_admin';
  phone?: string;
  active: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface Learner {
  id: string; // Firestore document ID
  fullName: string;
  digitalId: string; // Unique format e.g. SG-LRN-2026-001
  learnerId: string; // Same as digitalId
  username: string; // Same as digitalId for login
  gender?: 'male' | 'female' | 'other' | 'prefer_not_to_say';
  age?: number;
  schoolName?: string;
  grade?: string;
  guardianContact?: string;
  assignedCohortIds: string[];
  assignedClassIds?: string[];
  levelId?: string | null;
  levelName?: string | null;
  classId?: string | null;
  className?: string | null;
  mustChangePassword: boolean;
  isFirstLogin: boolean;
  status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
  active: boolean;
  createdAt: string;
  updatedAt?: string;
  initialPassword?: string; // transient for printable access slip
  reusedExisting?: boolean;
  importAction?: 'created' | 'updated_cohort' | 'enrolled_existing';
  matchReason?: string;
}

export interface CourseOffered {
  id: string;
  title: string;
  code?: string;
  category?: string;
  description?: string;
  hoursPerWeek?: string;
  curriculumId?: string;
}

export interface CohortLevel {
  id: string;
  cohortId: string;
  name: string; // e.g., "August Holiday Bootcamp Training"
  code?: string;
  description?: string;
  termOrSeason?: string;
  startDate?: string;
  endDate?: string;
  status: 'active' | 'archived';
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
}

export interface CohortClass {
  id: string;
  cohortId: string;
  levelId: string;
  levelName: string;
  name: string; // e.g., "Lower Primary", "Upper Primary", "Junior School", "Senior School"
  code: string;
  description?: string;
  gradeBand?: string;
  ageBracket?: string;
  teacherId?: string;
  teacherName?: string;
  curriculumId?: string;
  curriculumSnapshot?: CurriculumSnapshot;
  coursesOffered: CourseOffered[];
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt?: string;
}

export interface Cohort {
  id: string;
  name: string;
  code: string; // e.g. GR7-CBC-2026
  programme: string;
  description: string;
  learningLevel: string; // e.g., Grade 7, Form 1, Beginner
  ageBracket?: string; // e.g., 13–15 Years (Junior School: Grade 7–9)
  startDate: string;
  endDate: string;
  teacherId: string;
  teacherName: string;
  curriculumId?: string;
  curriculumSnapshot?: CurriculumSnapshot;
  status: 'active' | 'archived' | 'draft';
  learnerCount?: number;
  createdAt: string;
  updatedAt?: string;
}

export interface CohortMember {
  id: string;
  cohortId: string;
  learnerId: string;
  learnerName: string;
  learnerCode: string;
  levelId?: string;
  levelName?: string;
  classId?: string;
  className?: string;
  joinedAt: string;
  status: 'active' | 'transferred' | 'completed';
}

export interface Lesson {
  id: string;
  title: string;
  description: string;
  durationMinutes: number;
}

export interface Topic {
  id: string;
  title: string;
  description: string;
  learningObjectives: string[];
  expectedDuration: string; // e.g. "2 hours" or "1 week"
  resources?: string[];
  practicalActivities?: string;
  order: number;
}

export interface Module {
  id: string;
  title: string;
  description: string;
  topics: Topic[];
  order: number;
}

export interface LearningArea {
  id: string;
  title: string;
  description: string;
  modules: Module[];
  order: number;
}

export interface Curriculum {
  id: string;
  title: string;
  category: string;
  description: string;
  level: string;
  isTemplate: boolean;
  isPublished: boolean;
  version: number;
  createdBy: string;
  learningAreas: LearningArea[];
  createdAt: string;
  updatedAt?: string;
}

export interface CurriculumSnapshot {
  curriculumId: string;
  curriculumTitle: string;
  version: number;
  snapshotDate: string;
  learningAreas: LearningArea[];
}

export type AttendanceStatus = 'present' | 'late' | 'absent' | 'excused';
export type VerificationStatus = 'pending_verification' | 'verified' | 'corrected';
export type UnderstandingLevel = 'excellent' | 'good' | 'fair' | 'needs_support';

export interface CorrectionRecord {
  correctedBy: string;
  correctedByName: string;
  timestamp: string;
  previousStatus: AttendanceStatus;
  newStatus: AttendanceStatus;
  reason: string;
}

export interface CoveredTopicEntry {
  topicId: string;
  topicTitle: string;
  learningAreaId?: string;
  learningAreaTitle?: string;
  moduleId?: string;
  moduleTitle?: string;
  topicDescription?: string;
  understandingLevel?: UnderstandingLevel | null;
}

export interface DailyRegister {
  id: string; // Deterministic: reg_{cohortId}_{learnerDocId}_{date}
  cohortId: string;
  cohortCode: string;
  levelId?: string | null;
  levelName?: string | null;
  classId?: string | null;
  className?: string | null;
  learnerDocId: string;
  learnerId: string;
  learnerName: string;
  date: string; // YYYY-MM-DD local Nairobi
  timestamp: string; // ISO String
  status: AttendanceStatus;
  didStudy?: boolean;
  nonStudyReason?: string | null;
  verificationStatus: VerificationStatus;
  learningAreaId?: string;
  learningAreaTitle?: string;
  moduleId?: string;
  moduleTitle?: string;
  topicId?: string;
  topicTitle?: string;
  topicDescription?: string;
  coveredTopics?: CoveredTopicEntry[];
  understandingLevel?: UnderstandingLevel | null;
  reflectionLearned?: string;
  reflectionActivity?: string;
  reflectionDifficult?: string;
  reflectionTeacherExplain?: string;
  teacherNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  correctionHistory?: CorrectionRecord[];
}

export interface TeacherFeedback {
  id: string;
  teacherId: string;
  teacherName: string;
  learnerDocId: string;
  cohortId: string;
  topicId?: string;
  topicTitle?: string;
  message: string;
  supportType: 'encouragement' | 'revision' | 'intervention' | 'general';
  isRead: boolean;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  action: string;
  targetEntity: string;
  targetId: string;
  details: string;
  timestamp: string;
}

export interface SchoolSetting {
  id: string;
  schoolName: string;
  schoolMotto: string;
  timezone: string;
  allowLearnerReflections: boolean;
  lateCutoffTime: string;
  attendanceCutoffTime: string;
  contactEmail: string;
}

export type TimetableDayOfWeek = 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday';

export interface TimetableTopicSlot {
  id: string;
  dayOfWeek: TimetableDayOfWeek;
  timeSlot: string;
  topicTitle: string;
  learningArea: string;
  facilitator?: string;
  practicalActivity?: string;
  curriculumTopicId?: string;
}

export interface WeeklyTimetableEntry {
  id: string;
  cohortId: string;
  cohortCode: string;
  levelId?: string;
  levelName?: string;
  classId?: string;
  className?: string;
  programmeTerm: string;
  weekNumber: number;
  weekLabel: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  weeklyTheme: string;
  topics: TimetableTopicSlot[];
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ClassPresetMeta {
  key: string;
  name: string;
  shortCode: string;
  gradeBand: string;
  ageBracket: string;
  defaultGrade: string;
}

export const CLASS_LEVEL_PRESETS: ClassPresetMeta[] = [
  {
    key: 'lower_primary',
    name: 'Lower Primary',
    shortCode: 'LP',
    gradeBand: 'Grade 1 – Grade 3',
    ageBracket: '6–9 Years (Lower Primary: Grade 1–3)',
    defaultGrade: 'Grade 2',
  },
  {
    key: 'upper_primary',
    name: 'Upper Primary',
    shortCode: 'UP',
    gradeBand: 'Grade 4 – Grade 6',
    ageBracket: '10–12 Years (Upper Primary: Grade 4–6)',
    defaultGrade: 'Grade 5',
  },
  {
    key: 'junior_school',
    name: 'Junior School',
    shortCode: 'JS',
    gradeBand: 'Grade 7 – Grade 9',
    ageBracket: '13–15 Years (Junior School: Grade 7–9)',
    defaultGrade: 'Grade 7',
  },
  {
    key: 'senior_school',
    name: 'Senior School',
    shortCode: 'SS',
    gradeBand: 'Grade 10 – 12 / Form 1 – 4',
    ageBracket: '16–18 Years (Senior School: Grade 10–12 / Form 1–4)',
    defaultGrade: 'Form 1',
  },
  {
    key: 'playgroup',
    name: 'Play Group',
    shortCode: 'PG',
    gradeBand: 'Playgroup, PP1 – PP2',
    ageBracket: '3–5 Years (Play Group / PP1–PP2)',
    defaultGrade: 'PP1',
  },
];

export type EducationLevelKey =
  | 'playgroup'
  | 'lower_primary'
  | 'upper_primary'
  | 'junior_school'
  | 'senior_school'
  | 'unspecified';

export interface GradeBandMeta {
  key: Exclude<EducationLevelKey, 'unspecified'>;
  label: string;
  shortRange: string;
  grades: string[];
}

export const EDUCATION_LEVEL_BANDS: GradeBandMeta[] = [
  {
    key: 'playgroup',
    label: 'Play Group',
    shortRange: 'Playgroup, PP1 – PP2',
    grades: ['Playgroup', 'PP1', 'PP2'],
  },
  {
    key: 'lower_primary',
    label: 'Lower Primary',
    shortRange: 'Grade 1 – Grade 3',
    grades: ['Grade 1', 'Grade 2', 'Grade 3'],
  },
  {
    key: 'upper_primary',
    label: 'Upper Primary',
    shortRange: 'Grade 4 – Grade 6',
    grades: ['Grade 4', 'Grade 5', 'Grade 6'],
  },
  {
    key: 'junior_school',
    label: 'Junior School',
    shortRange: 'Grade 7 – Grade 9',
    grades: ['Grade 7', 'Grade 8', 'Grade 9'],
  },
  {
    key: 'senior_school',
    label: 'Senior School',
    shortRange: 'Grade 10 – 12 / Form 1 – 4',
    grades: ['Grade 10', 'Grade 11', 'Grade 12', 'Form 1', 'Form 2', 'Form 3', 'Form 4'],
  },
];

export const ALL_GRADE_OPTIONS: string[] = EDUCATION_LEVEL_BANDS.flatMap((b) => b.grades);

export const AGE_BRACKET_OPTIONS: string[] = [
  '3–5 Years (Play Group / PP1–PP2)',
  '6–9 Years (Lower Primary: Grade 1–3)',
  '10–12 Years (Upper Primary: Grade 4–6)',
  '13–15 Years (Junior School: Grade 7–9)',
  '16–18 Years (Senior School: Grade 10–12 / Form 1–4)',
  'Mixed Age Bootcamp (6–18 Years)',
];

export function classifyEducationLevel(
  grade?: string | null,
  fallbackLevel?: string | null
): EducationLevelKey {
  const candidates = [grade, fallbackLevel].filter(Boolean) as string[];
  for (const raw of candidates) {
    const val = raw.trim().toLowerCase();
    if (!val) continue;

    if (
      /\b(play\s*group|baby\s*class|ecde|nursery|kindergarten|kg|pp\s*1|pp\s*2|pre[-\s]*primary)\b/.test(
        val
      )
    ) {
      return 'playgroup';
    }

    if (/\blower\s*primary\b/.test(val)) return 'lower_primary';
    if (/\bupper\s*primary\b/.test(val)) return 'upper_primary';
    if (/\b(junior\s*school|junior\s*secondary|jss)\b/.test(val)) return 'junior_school';
    if (/\b(senior\s*school|senior\s*secondary|high\s*school)\b/.test(val)) return 'senior_school';

    const formMatch = val.match(/\b(?:form|fm|f)\.?\s*([1-4])\b/);
    if (formMatch) {
      const f = Number(formMatch[1]);
      if (f >= 1 && f <= 4) return 'senior_school';
    }

    const gradeMatch = val.match(/\b(?:grade|std|standard|class|gr|gd|yr|year|g)\.?\s*(\d{1,2})\b/);
    if (gradeMatch) {
      const g = Number(gradeMatch[1]);
      if (g >= 1 && g <= 3) return 'lower_primary';
      if (g >= 4 && g <= 6) return 'upper_primary';
      if (g >= 7 && g <= 9) return 'junior_school';
      if (g >= 10 && g <= 12) return 'senior_school';
    }

    // Bare grade or stream prefix like "7", "7A", "5 East", "10"
    const bareNumberMatch = val.match(/^(\d{1,2})(?:\s*[a-z]{1,12})?$/);
    if (bareNumberMatch) {
      const g = Number(bareNumberMatch[1]);
      if (g >= 1 && g <= 3) return 'lower_primary';
      if (g >= 4 && g <= 6) return 'upper_primary';
      if (g >= 7 && g <= 9) return 'junior_school';
      if (g >= 10 && g <= 12) return 'senior_school';
    }
  }
  return 'unspecified';
}

export type BootcampRating = 'amazing' | 'very_good' | 'good' | 'fair' | 'challenging';

export interface StudentReaction {
  id: string;
  learnerDocId: string;
  learnerId: string; // Constant Digital ID
  cohortId: string;
  cohortCode: string;
  cohortName: string;
  bootcampRating: BootcampRating;
  howBootcampWas: string;
  learnedHighlight?: string;
  feelingTags: string[];
  howLearnerFelt: string;
  // End-of-questionnaire learner-entered identification details
  fullName: string;
  grade: string;
  age: number;
  schoolName: string;
  submittedAt: string;
  updatedAt: string;
}

export const BOOTCAMP_RATING_OPTIONS: Array<{
  value: BootcampRating;
  label: string;
  description: string;
}> = [
  { value: 'amazing', label: 'Amazing', description: 'Loved every session and learned a lot' },
  { value: 'very_good', label: 'Very Good', description: 'Great activities, coding, and mentorship' },
  { value: 'good', label: 'Good', description: 'Helpful and enjoyable overall' },
  { value: 'fair', label: 'Fair', description: 'Okay experience, some parts were hard' },
  { value: 'challenging', label: 'Challenging', description: 'Found the lessons quite tough' },
];

export const BOOTCAMP_FEELING_TAGS: string[] = [
  'Excited',
  'Proud',
  'Inspired',
  'Confident',
  'Happy',
  'Curious',
  'Supported',
  'Challenged',
  'Grateful',
];


