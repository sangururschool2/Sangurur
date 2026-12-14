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
  '/assets/aistudio/Certificate_of_Participation__3__a2553468.pdf';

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
    // Sample recipient name shadow (/x10) and vector text (MCID 10)
    /\/Artifact\s+BMC(?:(?!EMC)[\s\S])*?\/x10\b(?:(?!EMC)[\s\S])*?EMC/g,
    /\/P<<\/MCID\s*10>>BDC(?:(?!EMC)[\s\S])*?EMC/g,
    // Sample recipient school shadow (/x11) and vector text (MCID 11)
    /\/Artifact\s+BMC(?:(?!EMC)[\s\S])*?\/x11\b(?:(?!EMC)[\s\S])*?EMC/g,
    /\/P<<\/MCID\s*11>>BDC(?:(?!EMC)[\s\S])*?EMC/g,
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
 * Generates personalized certificate PDF bytes using the official updated template
 * (/assets/aistudio/Certificate_of_Participation__3__a2553468.pdf) with dynamic
 * learner full name and school name configured cleanly over the watermark panel.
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
  const fontOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const institutionName = (options?.institutionName || 'Sangurur Comprehensive School').trim();
  const rawLearnerName = resolveCertificateLearnerName(learner);
  const rawSchoolName =
    String(options?.schoolName || '').trim().replace(/^of\s+/i, '') ||
    resolveCertificateSchoolName(learner, institutionName);

  const upperLearnerName =
    sanitizePdfWinAnsiText(rawLearnerName).toUpperCase() || 'LEARNER';
  const cleanSchoolName =
    sanitizePdfWinAnsiText(rawSchoolName) || 'Sangurur Comprehensive School';

  // 1. Dynamic Learner Full Name (royal blue bold uppercase, matching MCID 10 baseline)
  let nameFontSize = 19.2;
  const maxNameWidth = 580;
  while (
    fontBold.widthOfTextAtSize(upperLearnerName, nameFontSize) > maxNameWidth &&
    nameFontSize > 11.5
  ) {
    nameFontSize -= 0.5;
  }
  const nameWidth = fontBold.widthOfTextAtSize(upperLearnerName, nameFontSize);
  page.drawText(upperLearnerName, {
    x: centerX - nameWidth / 2,
    y: 358.99,
    size: nameFontSize,
    font: fontBold,
    color: rgb(9 / 255, 59 / 255, 149 / 255), // #093B95
  });

  // 2. Dynamic School Line ("of <School Name>", matching MCID 11 baseline)
  const prefixText = 'of ';
  let schoolFontSize = 15.6;
  const maxSchoolWidth = 620;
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
