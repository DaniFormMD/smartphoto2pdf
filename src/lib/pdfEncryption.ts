/**
 * Client-side PDF Password Protection module.
 *
 * Uses `@pdfsmaller/pdf-encrypt-lite` (~9 KB pure JS, zero WASM overhead) loaded
 * lazily only when the user sets a PDF password. Applies standard PDF RC4 128-bit
 * encryption (/Encrypt dictionary) compatible with iOS Preview, Android Drive/Adobe,
 * Chrome, Firefox, macOS Preview, and Windows Edge.
 */

export const PDF_ENCRYPTION_SUPPORTED = true;

export interface PdfEncryptionOptions {
  userPassword: string;
  ownerPassword?: string;
}

/**
 * Validate that the password uses characters supported by PDFDocEncoding (standard
 * ASCII + Latin-1 range supported by PDF R<=4 security handlers).
 */
export function validatePdfPassword(password: string): { valid: boolean; reason?: string } {
  if (!password) {
    return { valid: false, reason: 'Inserisci una password non vuota.' };
  }
  if (password.length > 32) {
    return { valid: false, reason: 'La password PDF supporta massimo 32 caratteri.' };
  }
  for (let i = 0; i < password.length; i++) {
    const code = password.charCodeAt(i);
    if (code < 0x20 || code > 0xff) {
      return {
        valid: false,
        reason: 'Usa solo caratteri standard ASCII o latini (senza emoji).',
      };
    }
  }
  return { valid: true };
}

/**
 * Encrypt raw PDF bytes with a user password on-device.
 */
export async function encryptPdfBytes(
  pdfBytes: Uint8Array,
  options: PdfEncryptionOptions,
): Promise<Uint8Array> {
  const check = validatePdfPassword(options.userPassword);
  if (!check.valid) {
    throw new Error(check.reason ?? 'Password PDF non valida');
  }

  const { encryptPDF } = await import('@pdfsmaller/pdf-encrypt-lite');
  return encryptPDF(pdfBytes, options.userPassword, {
    ownerPassword: options.ownerPassword ?? options.userPassword,
    allowPrinting: true,
    allowHighQualityPrint: true,
    allowCopying: true,
    allowExtraction: true,
    allowModifying: false,
    allowAnnotating: false,
    allowAssembly: false,
    allowFillingForms: false,
  });
}
