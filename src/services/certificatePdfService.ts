import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFRawStream,
  StandardFonts,
  decodePDFRawStream,
  rgb,
} from 'pdf-lib';
import { Cohort, Learner } from '../types';
import {
  resolveCertificateLearnerName,
  resolveCertificateSchoolName,
} from '../utils/certificateUtils';

export const UPDATED_CERTIFICATE_TEMPLATE_URL =
  '/assets/aistudio/Khyleen_c18983fe.pdf';

let cachedTemplateBytes: Promise<ArrayBuffer> | null = null;

async function loadCertificateTemplateBytes(): Promise<ArrayBuffer> {
  if (!cachedTemplateBytes) {
    cachedTemplateBytes = fetch(UPDATED_CERTIFICATE_TEMPLATE_URL).then(async (res) => {
      if (!res.ok) {
        cachedTemplateBytes = null;
        throw new Error(`Unable to load certificate template (HTTP ${res.status})`);
      }
      return res.arrayBuffer();
    });
  }
  return cachedTemplateBytes;
}

function sanitizePdfWinAnsiText(raw: string): string {
  return String(raw || '')
    .replace(/[‘’‚]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function latin1ToBytes(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function stripSampleRecipientFromContentStream(pdfDoc: PDFDocument): void {
  const page = pdfDoc.getPages()[0];
  if (!page) return;

  const contents = page.node.Contents();
  if (!contents) return;

  const latin1Decoder = new TextDecoder('latin1');
  const stripRegexes = [
    // Sample recipient name shadow (/x9) and vector text (MCID 8)
    /\/Artifact\s+BMC(?:(?!EMC)[\s\S])*?\/x9\b(?:(?!EMC)[\s\S])*?EMC/g,
    /\/P<<\/MCID\s*8>>BDC(?:(?!EMC)[\s\S])*?EMC/g,
    // Sample recipient school shadow (/x10) and vector text (MCID 9)
    /\/Artifact\s+BMC(?:(?!EMC)[\s\S])*?\/x10\b(?:(?!EMC)[\s\S])*?EMC/g,
    /\/P<<\/MCID\s*9>>BDC(?:(?!EMC)[\s\S])*?EMC/g,
  ];

  const cleanStreamObj = (refOrStream: any): boolean => {
    const resolved = pdfDoc.context.lookup(refOrStream);
    if (!(resolved instanceof PDFRawStream)) return false;
    const decoded = decodePDFRawStream(resolved).decode();
    const original = latin1Decoder.decode(decoded);
    let cleaned = original;
    for (const rx of stripRegexes) {
      cleaned = cleaned.replace(rx, '');
    }
    if (cleaned === original) return false;

    const newStream = pdfDoc.context.flateStream(latin1ToBytes(cleaned));
    if (refOrStream !== resolved) {
      pdfDoc.context.assign(refOrStream, newStream);
    } else {
      const newRef = pdfDoc.context.register(newStream);
      page.node.set(PDFName.of('Contents'), newRef);
    }
    return true;
  };

  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) {
      cleanStreamObj(contents.get(i));
    }
  } else {
    cleanStreamObj(contents);
  }
}

export interface CertificateBuildOptions {
  schoolName?: string;
  institutionName?: string;
  institutionMotto?: string;
}

/**
 * Generates personalized certificate PDF bytes using the official certificate design
 * (/assets/aistudio/Khyleen_c18983fe.pdf) with dynamic learner full name and school
 * name rendered cleanly over the watermark panel.
 */
export async function buildPersonalizedCertificatePdfBytes(
  learner: Learner,
  _cohort: Cohort,
  options?: CertificateBuildOptions
): Promise<Uint8Array> {
  const templateBuffer = await loadCertificateTemplateBytes();
  const pdfDoc = await PDFDocument.load(templateBuffer);

  stripSampleRecipientFromContentStream(pdfDoc);

  const page = pdfDoc.getPages()[0];
  const { width } = page.getSize();
  const centerX = width / 2;

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontBoldOblique = await pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique);
  const fontOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const institutionName = (options?.institutionName || 'Sangurur Comprehensive School').trim();
  const rawLearnerName = resolveCertificateLearnerName(learner);
  const rawSchoolName =
    String(options?.schoolName || '').trim().replace(/^of\s+/i, '') ||
    resolveCertificateSchoolName(learner, institutionName);

  const upperLearnerName =
    sanitizePdfWinAnsiText(rawLearnerName).toUpperCase() || 'LEARNER';
  let cleanSchoolName =
    sanitizePdfWinAnsiText(rawSchoolName) || 'Sangurur Comprehensive School';

  // Preserve county label on the host school line to match the official certificate design
  if (
    /^sangurur\s+comprehensive\s+school$/i.test(cleanSchoolName) &&
    !/elgeyo\s+marakwet/i.test(cleanSchoolName)
  ) {
    cleanSchoolName = `${cleanSchoolName}, Elgeyo Marakwet County`;
  }

  // 1. Dynamic Learner Full Name (royal blue bold-italic uppercase, matching MCID 8 baseline)
  let nameFontSize = 19.2;
  const maxNameWidth = 600;
  while (
    fontBoldOblique.widthOfTextAtSize(upperLearnerName, nameFontSize) > maxNameWidth &&
    nameFontSize > 11.5
  ) {
    nameFontSize -= 0.5;
  }
  const nameWidth = fontBoldOblique.widthOfTextAtSize(upperLearnerName, nameFontSize);
  page.drawText(upperLearnerName, {
    x: centerX - nameWidth / 2,
    y: 360.49,
    size: nameFontSize,
    font: fontBoldOblique,
    color: rgb(9 / 255, 59 / 255, 149 / 255), // #093B95
  });

  // 2. Dynamic School Line ("of <School Name>", matching MCID 9 baseline)
  const prefixText = 'of ';
  let schoolFontSize = 15.6;
  const maxSchoolWidth = 640;
  const measureSchool = (size: number) => {
    const prefixWidth = fontOblique.widthOfTextAtSize(prefixText, size);
    const schoolWidth = fontBold.widthOfTextAtSize(cleanSchoolName, size);
    return { prefixWidth, schoolWidth, totalWidth: prefixWidth + schoolWidth };
  };

  let schoolMetrics = measureSchool(schoolFontSize);
  while (schoolMetrics.totalWidth > maxSchoolWidth && schoolFontSize > 10) {
    schoolFontSize -= 0.5;
    schoolMetrics = measureSchool(schoolFontSize);
  }

  const schoolStartX = centerX - schoolMetrics.totalWidth / 2;
  const schoolBaselineY = 330.08;
  const darkInk = rgb(9 / 255, 9 / 255, 13 / 255); // #09090D

  page.drawText(prefixText, {
    x: schoolStartX,
    y: schoolBaselineY,
    size: schoolFontSize,
    font: fontOblique,
    color: darkInk,
  });

  page.drawText(cleanSchoolName, {
    x: schoolStartX + schoolMetrics.prefixWidth,
    y: schoolBaselineY,
    size: schoolFontSize,
    font: fontBold,
    color: darkInk,
  });

  return pdfDoc.save();
}
