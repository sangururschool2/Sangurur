import {
  Cohort,
  CohortClass,
  CohortLevel,
  Learner,
  classifyEducationLevel,
} from '../types';
import { resolveCanonicalSchoolName } from './learnerMatchUtils';

function parseSingleGradeEligibility(raw?: string | null): boolean | null {
  const val = String(raw || '').trim().toLowerCase();
  if (!val) return null;

  if (
    /\b(play\s*group|baby\s*class|ecde|nursery|kindergarten|kg|pp\s*1|pp\s*2|pre[-\s]*primary|lower\s*primary)\b/.test(
      val
    )
  ) {
    return false;
  }

  if (/\b(junior\s*school|junior\s*secondary|jss|senior\s*school|senior\s*secondary|high\s*school)\b/.test(val)) {
    return true;
  }

  // Secondary Forms (Form 1 - Form 4)
  if (/\b(?:form|fm|f)\.?\s*[1-4]\b/.test(val)) {
    return true;
  }

  // Ignore multi-grade ranges like "Grade 4 - Grade 6" when evaluating single-grade strings
  const isRange = /(?:grade|gr|std|class)\s*\d+\s*[-–—to]+\s*(?:grade|gr|std|class)?\s*\d+/i.test(val);
  if (!isRange) {
    const gradeMatch = val.match(/\b(?:grade|std|standard|class|gr|gd|yr|year|g)\.?\s*(\d{1,2})\b/);
    if (gradeMatch) {
      return Number(gradeMatch[1]) >= 6;
    }

    const bareNumberMatch = val.match(/^(\d{1,2})(?:\s*[a-z]{1,12})?$/);
    if (bareNumberMatch) {
      return Number(bareNumberMatch[1]) >= 6;
    }
  }

  return null;
}

/**
 * Learners in Grade 6 and upwards (Grade 6–12, Form 1–4, Junior School, Senior School)
 * are eligible to view and download their certificates directly from their learner account.
 */
export function isLearnerEligibleForGrade6Certificate(
  learner?: Pick<Learner, 'grade' | 'className' | 'levelName'> | null,
  cohort?: Pick<Cohort, 'learningLevel' | 'name'> | null,
  cohortClass?: Pick<CohortClass, 'name' | 'gradeBand' | 'levelName'> | null,
  cohortLevel?: Pick<CohortLevel, 'name'> | null
): boolean {
  // 1. Check learner's explicit grade first (highest precedence)
  const explicitGradeResult = parseSingleGradeEligibility(learner?.grade);
  if (explicitGradeResult !== null) {
    return explicitGradeResult;
  }

  // 2. Fallback to class / level / cohort tier when grade is omitted
  const candidates = [
    cohortClass?.name,
    cohortClass?.gradeBand,
    learner?.className,
    cohortLevel?.name,
    learner?.levelName,
    cohort?.learningLevel,
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    const single = parseSingleGradeEligibility(candidate);
    if (single !== null) return single;

    const tier = classifyEducationLevel(candidate);
    if (tier === 'junior_school' || tier === 'senior_school') {
      return true;
    }
    if (tier === 'playgroup' || tier === 'lower_primary' || tier === 'upper_primary') {
      // Upper Primary includes Grade 4 & 5, so without an explicit Grade 6 on the learner, do not grant.
      return false;
    }
  }

  return false;
}

export function resolveCertificateLearnerName(
  learner?: Pick<Learner, 'fullName'> | null
): string {
  const cleaned = String(learner?.fullName || '').trim().replace(/\s+/g, ' ');
  return cleaned || 'Learner';
}

export function resolveCertificateSchoolName(
  learner?: Pick<Learner, 'schoolName'> | null,
  fallbackInstitutionName = 'Sangurur Comprehensive School'
): string {
  const raw = String(learner?.schoolName || '').trim().replace(/^of\s+/i, '');
  if (!raw) {
    return fallbackInstitutionName.trim() || 'Sangurur Comprehensive School';
  }
  return resolveCanonicalSchoolName(raw);
}

export function getOrdinalSuffix(day: number): 'st' | 'nd' | 'rd' | 'th' {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return 'th';
  switch (day % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

export function formatCertificateDateParts(dateInput?: Date | string | null): {
  day: string;
  suffix: string;
  rest: string;
  full: string;
} {
  if (typeof dateInput === 'string' && dateInput.trim()) {
    const trimmed = dateInput.trim();
    const match = trimmed.match(/^(\d{1,2})(st|nd|rd|th)?\s+(.+)$/i);
    if (match) {
      const dayNum = Number(match[1]);
      const suffix = match[2] ? match[2].toLowerCase() : getOrdinalSuffix(dayNum);
      const rest = match[3].trim();
      return {
        day: String(dayNum),
        suffix,
        rest,
        full: `${dayNum}${suffix} ${rest}`,
      };
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      dateInput = parsed;
    } else {
      return { day: '', suffix: '', rest: trimmed, full: trimmed };
    }
  }

  const target = dateInput instanceof Date && !Number.isNaN(dateInput.getTime()) ? dateInput : new Date();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Nairobi',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).formatToParts(target);

  const dayStr = parts.find((p) => p.type === 'day')?.value || '15';
  const monthStr = parts.find((p) => p.type === 'month')?.value || 'December';
  const yearStr = parts.find((p) => p.type === 'year')?.value || '2026';
  const dayNum = Number(dayStr) || 15;
  const suffix = getOrdinalSuffix(dayNum);
  const rest = `${monthStr} ${yearStr}`;
  return {
    day: String(dayNum),
    suffix,
    rest,
    full: `${dayNum}${suffix} ${rest}`,
  };
}

