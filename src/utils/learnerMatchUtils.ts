export interface MatchableCohort {
  id: string;
  code?: string;
  name?: string;
  description?: string;
  startDate?: string;
}

export interface MatchableLearner {
  id: string;
  fullName: string;
  digitalId?: string;
  learnerId?: string;
  username?: string;
  schoolName?: string;
  grade?: string | null;
  gender?: string | null;
  age?: number | null;
  guardianContact?: string | null;
  assignedCohortIds?: string[];
  assignedClassIds?: string[];
  levelId?: string | null;
  levelName?: string | null;
  classId?: string | null;
  className?: string | null;
  status?: string;
  active?: boolean;
}

export interface IncomingLearnerCandidate {
  fullName: string;
  digitalId?: string;
  learnerId?: string;
  username?: string;
  schoolName?: string;
  grade?: string;
  guardianContact?: string;
}

export type LearnerMatchReason =
  | 'id_in_target_cohort'
  | 'id_in_other_cohort'
  | 'name_in_target_cohort'
  | 'name_in_april_august'
  | 'name_in_other_cohort'
  | 'none';

export interface LearnerMatchResult<T extends MatchableLearner = MatchableLearner> {
  matchedLearner: T | null;
  matchReason: LearnerMatchReason;
  matchedCohortLabels: string[];
  inNovDecRegistry: boolean;
  idConflict: boolean;
}

export function normalizePersonName(name: string | undefined | null): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sortedNameSignature(name: string | undefined | null): string {
  const norm = normalizePersonName(name);
  if (!norm) return '';
  const tokens = norm.split(' ').filter(Boolean);
  if (tokens.length < 2) return norm;
  return [...tokens].sort().join(' ');
}

function editDistanceWithinOne(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;

  // Adjacent swap check (same length)
  if (la === lb) {
    let diffs = 0;
    let firstIdx = -1;
    let secondIdx = -1;
    for (let i = 0; i < la; i++) {
      if (a[i] !== b[i]) {
        diffs++;
        if (firstIdx === -1) firstIdx = i;
        else secondIdx = i;
      }
    }
    if (diffs <= 1) return true;
    if (
      diffs === 2 &&
      secondIdx === firstIdx + 1 &&
      a[firstIdx] === b[secondIdx] &&
      a[secondIdx] === b[firstIdx]
    ) {
      return true;
    }
    return false;
  }

  // Length differs by 1: single insertion/deletion check
  const shorter = la < lb ? a : b;
  const longer = la < lb ? b : a;
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i++;
      j++;
    } else if (!skipped) {
      skipped = true;
      j++;
    } else {
      return false;
    }
  }
  return true;
}

function tokensLooselyMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4) {
    return editDistanceWithinOne(a, b);
  }
  return false;
}

export function areNamesSimilar(
  nameA: string | undefined | null,
  nameB: string | undefined | null
): boolean {
  const normA = normalizePersonName(nameA);
  const normB = normalizePersonName(nameB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  if (sortedNameSignature(normA) === sortedNameSignature(normB)) return true;

  const tokensA = normA.split(' ').filter(Boolean);
  const tokensB = normB.split(' ').filter(Boolean);
  const coreA = tokensA.filter((t) => t.length >= 2);
  const coreB = tokensB.filter((t) => t.length >= 2);

  if (tokensA.length === 1 && tokensB.length === 1) {
    return tokensA[0].length >= 5 && tokensB[0].length >= 5 && editDistanceWithinOne(tokensA[0], tokensB[0]);
  }

  const [shorterCore, longerCore, shorterAll] =
    coreA.length <= coreB.length ? [coreA, coreB, tokensA] : [coreB, coreA, tokensB];

  // Require at least 2 matching tokens (e.g. "Brian Kiprop" <-> "Brian Kiprop Bett" or "Brian K. Bett")
  if (shorterCore.length >= 2) {
    const used = new Set<number>();
    for (const sTok of shorterCore) {
      let foundIdx = -1;
      for (let i = 0; i < longerCore.length; i++) {
        if (!used.has(i) && tokensLooselyMatch(sTok, longerCore[i])) {
          foundIdx = i;
          break;
        }
      }
      if (foundIdx === -1) return false;
      used.add(foundIdx);
    }
    return true;
  }

  // Handle single full token + initial (e.g. "J. Kamau" <-> "John Kamau")
  if (shorterCore.length === 1 && shorterAll.length >= 2 && longerCore.length >= 2) {
    const singleWord = shorterCore[0];
    const initials = shorterAll.filter((t) => t.length === 1);
    const mainIdx = longerCore.findIndex((t) => tokensLooselyMatch(singleWord, t));
    if (mainIdx === -1 || initials.length === 0) return false;
    return longerCore.some(
      (t, idx) => idx !== mainIdx && initials.some((init) => t.startsWith(init))
    );
  }

  return false;
}

function hasSharedNameToken(a: string | undefined | null, b: string | undefined | null): boolean {
  const tokensA = new Set(normalizePersonName(a).split(' ').filter((t) => t.length >= 2));
  const tokensB = normalizePersonName(b).split(' ').filter((t) => t.length >= 2);
  return tokensB.some((t) => tokensA.has(t));
}

export function normalizeDigitalIdLookup(raw: string | undefined | null): string {
  const unified = String(raw || '')
    .trim()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, '')
    .toUpperCase();
  if (!unified) return '';
  const sglrnMatch = unified.match(/^SG-?LRN-?(\d{4})-?0*(\d+)$/);
  if (sglrnMatch) {
    return `SG-LRN-${sglrnMatch[1]}-${sglrnMatch[2].padStart(3, '0')}`;
  }
  return unified;
}

const GENERIC_EMPTY_VALUES = new Set([
  '',
  'na',
  'n a',
  'none',
  'unknown',
  'unspecified',
  'not specified',
  'grade unspecified',
]);

export function normalizeSchoolLookup(raw: string | undefined | null): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || GENERIC_EMPTY_VALUES.has(cleaned)) return '';

  const wordMap: Record<string, string> = {
    sch: 'school',
    pri: 'primary',
    pry: 'primary',
    sec: 'secondary',
    comp: 'comprehensive',
    compr: 'comprehensive',
    acad: 'academy',
    prep: 'preparatory',
    st: 'saint',
    jss: 'junior secondary school',
    js: 'junior school',
    jr: 'junior',
    sn: 'senior',
    elem: 'elementary',
    intl: 'international',
  };

  return cleaned
    .split(' ')
    .filter((w) => w !== 'the' && w !== 'of' && w !== 'at')
    .map((w) => wordMap[w] || w)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SCHOOL_GENERIC_SUFFIX_WORDS = new Set([
  'school',
  'schools',
  'comprehensive',
  'primary',
  'secondary',
  'junior',
  'senior',
  'high',
  'academy',
  'preparatory',
  'nursery',
  'ecde',
  'centre',
  'center',
  'day',
  'boarding',
  'mixed',
  'and',
]);

function extractDistinctiveSchoolTokens(normSchool: string): string[] {
  if (!normSchool) return [];
  return normSchool
    .split(' ')
    .filter((w) => w.length > 0 && !SCHOOL_GENERIC_SUFFIX_WORDS.has(w));
}

function stripTrailingSchoolWord(normSchool: string): string {
  if (!normSchool) return '';
  return normSchool.replace(/\s+school$/i, '').trim();
}

export function areSchoolsSimilar(
  schoolA: string | undefined | null,
  schoolB: string | undefined | null
): boolean {
  const normA = normalizeSchoolLookup(schoolA);
  const normB = normalizeSchoolLookup(schoolB);
  if (!normA || !normB) return true;
  if (normA === normB) return true;
  const coreStrA = stripTrailingSchoolWord(normA);
  const coreStrB = stripTrailingSchoolWord(normB);
  if (Boolean(coreStrA) && coreStrA === coreStrB) return true;

  // Compare distinctive school name tokens (e.g. "Sangurur Primary" <-> "Sangurur Comprehensive School" -> ["sangurur"])
  const tokensA = extractDistinctiveSchoolTokens(normA);
  const tokensB = extractDistinctiveSchoolTokens(normB);
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const [shorter, longer] =
    tokensA.length <= tokensB.length ? [tokensA, tokensB] : [tokensB, tokensA];

  const used = new Set<number>();
  for (const sTok of shorter) {
    let foundIdx = -1;
    for (let i = 0; i < longer.length; i++) {
      if (!used.has(i) && tokensLooselyMatch(sTok, longer[i])) {
        foundIdx = i;
        break;
      }
    }
    if (foundIdx === -1) return false;
    used.add(foundIdx);
  }
  return true;
}

const ROMAN_TO_NUM: Record<string, number> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
  xi: 11,
  xii: 12,
};

export function normalizeGradeLookup(raw: string | undefined | null): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || GENERIC_EMPTY_VALUES.has(cleaned)) return '';

  if (/^(play\s*group|playgroup|pg|baby\s*class|nursery|ecde|kg\s*1?)$/.test(cleaned)) {
    return 'playgroup';
  }
  if (/^(pp\s*1|pre\s*primary\s*1)$/.test(cleaned)) {
    return 'pp1';
  }
  if (/^(pp\s*2|pre\s*primary\s*2)$/.test(cleaned)) {
    return 'pp2';
  }

  // Kenya CBC JSS 1/2/3 -> Grade 7/8/9
  const jssMatch = cleaned.match(/^(?:jss|junior\s*(?:secondary|school)?)\s*0*([1-3])(?:\s+[a-z0-9]+)*$/);
  if (jssMatch) {
    return `grade ${6 + Number(jssMatch[1])}`;
  }

  const formMatch = cleaned.match(/^(?:form|fm|f)\s*0*(\d{1,2})(?:\s*[a-z]{1,10})?$/);
  if (formMatch) {
    return `form ${Number(formMatch[1])}`;
  }

  const formRoman = cleaned.match(/^(?:form|fm|f)\s*(xii|xi|ix|x|viii|vii|vi|iv|v|iii|ii|i)(?:\s+[a-z]+)?$/);
  if (formRoman && ROMAN_TO_NUM[formRoman[1]]) {
    return `form ${ROMAN_TO_NUM[formRoman[1]]}`;
  }

  // Grade 7, 7, Gr 7, Grade 7A, Grade 7 East, 7 Blue, Std 7 West
  const gradeMatch = cleaned.match(
    /^(?:grade|gr|grd|g|std|standard|class|cls)?\s*0*(\d{1,2})(?:\s*[a-z]{1,12})?$/
  );
  if (gradeMatch) {
    return `grade ${Number(gradeMatch[1])}`;
  }

  const gradeRoman = cleaned.match(
    /^(?:grade|gr|grd|g|std|standard|class|cls)\s*(xii|xi|ix|x|viii|vii|vi|iv|v|iii|ii|i)(?:\s+[a-z]+)?$/
  );
  if (gradeRoman && ROMAN_TO_NUM[gradeRoman[1]]) {
    return `grade ${ROMAN_TO_NUM[gradeRoman[1]]}`;
  }

  return cleaned;
}

export function areGradesSimilar(
  gradeA: string | undefined | null,
  gradeB: string | undefined | null
): boolean {
  const normA = normalizeGradeLookup(gradeA);
  const normB = normalizeGradeLookup(gradeB);
  if (!normA || !normB) return true;
  return normA === normB;
}

function isGenericSchool(raw: string | undefined | null): boolean {
  const norm = normalizeSchoolLookup(raw);
  return !norm || norm === 'sangurur comprehensive school';
}

function normalizePhoneDigits(raw: string | undefined | null): string {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length >= 9 ? digits.slice(-9) : digits;
}

export function isCohortAprilOrAugust(cohort: MatchableCohort): boolean {
  const hay = `${cohort.name || ''} ${cohort.code || ''} ${cohort.description || ''}`.toLowerCase();
  const startDate = cohort.startDate || '';
  const isApril = /\bapril\b|\bapr\b|apr[-_ ]?hol/i.test(hay) || startDate.includes('-04-');
  const isAugust = /\baugust\b|\baug\b|aug[-_ ]?hol/i.test(hay) || startDate.includes('-08-');
  return isApril || isAugust;
}

export function isCohortNovDec(cohort: MatchableCohort): boolean {
  const hay = `${cohort.name || ''} ${cohort.code || ''} ${cohort.description || ''}`.toLowerCase();
  const startDate = cohort.startDate || '';
  return (
    /\bnov(?:ember)?\b|\bdec(?:ember)?\b|nov[\s/_-]*dec|nov[\s/_-]*hol/i.test(hay) ||
    startDate.includes('-11-') ||
    startDate.includes('-12-')
  );
}

export function isLearnerMemberOfCohort(learner: MatchableLearner, cohort: MatchableCohort): boolean {
  const ids = (learner.assignedCohortIds || []).map((v) => String(v || '').trim().toLowerCase()).filter(Boolean);
  if (ids.length === 0) return false;
  const targetId = String(cohort.id || '').trim().toLowerCase();
  const targetCode = String(cohort.code || '').trim().toLowerCase();
  const targetName = String(cohort.name || '').trim().toLowerCase();
  return (
    (Boolean(targetId) && ids.includes(targetId)) ||
    (Boolean(targetCode) && ids.includes(targetCode)) ||
    (Boolean(targetName) && ids.includes(targetName))
  );
}

export function getLearnerCohortLabels(
  learner: MatchableLearner,
  cohorts: MatchableCohort[]
): string[] {
  const labels: string[] = [];
  const matchedIds = new Set<string>();

  for (const cohort of cohorts) {
    if (isLearnerMemberOfCohort(learner, cohort)) {
      matchedIds.add(cohort.id);
      labels.push(cohort.name ? `${cohort.name}${cohort.code ? ` (${cohort.code})` : ''}` : cohort.id);
    }
  }

  for (const rawId of learner.assignedCohortIds || []) {
    const clean = String(rawId || '').trim();
    if (!clean) continue;
    const alreadyMatched = cohorts.some(
      (c) =>
        matchedIds.has(c.id) &&
        (c.id.toLowerCase() === clean.toLowerCase() ||
          (c.code && c.code.toLowerCase() === clean.toLowerCase()) ||
          (c.name && c.name.toLowerCase() === clean.toLowerCase()))
    );
    if (!alreadyMatched) {
      labels.push(clean);
    }
  }

  return labels;
}

export function getConstantDigitalId(learner: MatchableLearner): string {
  return String(learner.digitalId || learner.learnerId || learner.username || learner.id || '').trim();
}

export function findMatchingExistingLearner<T extends MatchableLearner>(params: {
  incoming: IncomingLearnerCandidate;
  existingLearners: T[];
  cohorts: MatchableCohort[];
  targetCohortId: string;
}): LearnerMatchResult<T> {
  const { incoming, existingLearners, cohorts, targetCohortId } = params;

  const targetCohort = cohorts.find(
    (c) =>
      c.id === targetCohortId ||
      (c.code && c.code.toLowerCase() === targetCohortId.toLowerCase()) ||
      (c.name && c.name.toLowerCase() === targetCohortId.toLowerCase())
  ) || { id: targetCohortId };

  const novDecCohorts = cohorts.filter((c) => isCohortNovDec(c));
  const aprilOrAugustCohorts = cohorts.filter((c) => isCohortAprilOrAugust(c));

  const isInTarget = (lr: T) =>
    isLearnerMemberOfCohort(lr, targetCohort) ||
    (lr.assignedCohortIds || []).some(
      (id) => String(id).trim().toLowerCase() === targetCohortId.trim().toLowerCase()
    );

  const isInNovDec = (lr: T) =>
    novDecCohorts.some((c) => isLearnerMemberOfCohort(lr, c));

  const isInAprilOrAugust = (lr: T) =>
    aprilOrAugustCohorts.some((c) => isLearnerMemberOfCohort(lr, c));

  // Pass 1: Explicit Digital ID / Learner ID / Username match if supplied
  const explicitKeys = Array.from(
    new Set(
      [incoming.digitalId, incoming.learnerId, incoming.username]
        .map((k) => normalizeDigitalIdLookup(k))
        .filter(Boolean)
    )
  );

  if (explicitKeys.length > 0) {
    const byId = existingLearners.find((lr) => {
      const lrKeys = [lr.digitalId, lr.learnerId, lr.username]
        .map((k) => normalizeDigitalIdLookup(k))
        .filter(Boolean);
      return lrKeys.some((lk) => explicitKeys.includes(lk));
    });

    if (byId) {
      const normIncoming = normalizePersonName(incoming.fullName);
      const normExisting = normalizePersonName(byId.fullName);
      const nameCompatible =
        !normIncoming ||
        !normExisting ||
        areNamesSimilar(incoming.fullName, byId.fullName) ||
        hasSharedNameToken(incoming.fullName, byId.fullName);

      if (!nameCompatible) {
        return {
          matchedLearner: byId,
          matchReason: isInTarget(byId) ? 'id_in_target_cohort' : 'id_in_other_cohort',
          matchedCohortLabels: getLearnerCohortLabels(byId, cohorts),
          inNovDecRegistry: isInNovDec(byId),
          idConflict: true,
        };
      }

      return {
        matchedLearner: byId,
        matchReason: isInTarget(byId) ? 'id_in_target_cohort' : 'id_in_other_cohort',
        matchedCohortLabels: getLearnerCohortLabels(byId, cohorts),
        inNovDecRegistry: isInNovDec(byId),
        idConflict: false,
      };
    }
  }

  // Pass 2: Case-insensitive similarity matching on Name + School + Grade
  // Priority: Target Cohort -> Nov/Dec Bootcamp Registry -> April/August Holiday -> Other Cohorts
  const normIncomingName = normalizePersonName(incoming.fullName);
  if (!normIncomingName) {
    return {
      matchedLearner: null,
      matchReason: 'none',
      matchedCohortLabels: [],
      inNovDecRegistry: false,
      idConflict: false,
    };
  }

  const matchedCandidates = existingLearners.filter((lr) => {
    if (!areNamesSimilar(incoming.fullName, lr.fullName)) return false;
    if (!areSchoolsSimilar(incoming.schoolName, lr.schoolName)) return false;
    if (!areGradesSimilar(incoming.grade, lr.grade)) return false;
    return true;
  });

  if (matchedCandidates.length === 0) {
    return {
      matchedLearner: null,
      matchReason: 'none',
      matchedCohortLabels: [],
      inNovDecRegistry: false,
      idConflict: false,
    };
  }

  const incomingSchoolNorm = normalizeSchoolLookup(incoming.schoolName);
  const incomingGradeNorm = normalizeGradeLookup(incoming.grade);
  const incomingPhone = normalizePhoneDigits(incoming.guardianContact);

  const scoreCandidate = (lr: T): number => {
    let score = 0;
    if (isInTarget(lr)) score += 1000;
    else if (isInNovDec(lr)) score += 750;
    else if (isInAprilOrAugust(lr)) score += 500;
    else score += 100;

    if (normalizePersonName(lr.fullName) === normIncomingName) {
      score += 50;
    } else if (sortedNameSignature(lr.fullName) === sortedNameSignature(incoming.fullName)) {
      score += 40;
    }
    if (
      incomingSchoolNorm &&
      !isGenericSchool(incoming.schoolName) &&
      normalizeSchoolLookup(lr.schoolName) === incomingSchoolNorm
    ) {
      score += 35;
    } else if (incomingSchoolNorm && normalizeSchoolLookup(lr.schoolName) === incomingSchoolNorm) {
      score += 20;
    }
    if (incomingGradeNorm && normalizeGradeLookup(lr.grade) === incomingGradeNorm) {
      score += 30;
    }
    if (incomingPhone && normalizePhoneDigits(lr.guardianContact) === incomingPhone) {
      score += 25;
    }
    if (lr.status === 'ACTIVE' || lr.active !== false) {
      score += 5;
    }
    return score;
  };

  const sorted = [...matchedCandidates].sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
  const best = sorted[0];

  const matchReason: LearnerMatchReason = isInTarget(best)
    ? 'name_in_target_cohort'
    : isInAprilOrAugust(best)
    ? 'name_in_april_august'
    : 'name_in_other_cohort';

  return {
    matchedLearner: best,
    matchReason,
    matchedCohortLabels: getLearnerCohortLabels(best, cohorts),
    inNovDecRegistry: isInNovDec(best),
    idConflict: false,
  };
}
