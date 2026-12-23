import path from 'node:path';
import multer from 'multer';
import { AppError } from '../errors.js';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const receiveDocument = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 10, fieldSize: 20_000 },
  defParamCharset: 'utf8',
}).single('document');

const startsWith = (bytes, ...magic) => magic.every((byte, i) => bytes[i] === byte);

function isPlainText(bytes) {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** Decide the type from the bytes, never from what the browser claims. */
function detect(bytes, extension) {
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', extensions: ['.pdf'] };
  if (startsWith(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { mime: 'image/png', extensions: ['.png'] };
  if (startsWith(bytes, 0xff, 0xd8, 0xff)) return { mime: 'image/jpeg', extensions: ['.jpg', '.jpeg'] };
  if (extension === '.txt' && isPlainText(bytes)) return { mime: 'text/plain', extensions: ['.txt'] };
  return null;
}

export function inspectUpload(file) {
  if (!file?.size) throw new AppError(400, 'no_document', 'Attach a document that is not empty.');
  const base = path.basename(file.originalname.replaceAll('\\', '/'));
  const extension = path.extname(base).toLowerCase();
  const type = detect(file.buffer, extension);
  if (!type || !type.extensions.includes(extension)) {
    throw new AppError(415, 'unsupported_document', 'Only PDF, PNG, JPEG and plain text files are accepted, and the content must match the file name.');
  }
  const stem = path.basename(base, path.extname(base)).replace(/[^\w .()-]/g, '_').replace(/^[. ]+/, '').slice(0, 80);
  return { filename: `${stem || 'document'}${extension}`, mime: type.mime, size: file.size, data: file.buffer };
}
