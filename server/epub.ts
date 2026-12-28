import { posix } from 'node:path';
import { DOMParser, type Document } from '@xmldom/xmldom';
import { fromBufferPromise } from 'yauzl';
import { invalid, Problem } from './validation.ts';

const MAX_UNPACKED = 60 * 1024 * 1024;
const MAX_TEXT = 8 * 1024 * 1024;
const MAX_IMAGES = 24 * 1024 * 1024;

// Read only into memory, with bounds on the actual decompressed stream as well
// as on the central directory. No publication path ever reaches the filesystem.
async function unpack(bytes: Buffer) {
  const zip = await fromBufferPromise(bytes, { strictFileNames: true });
  try {
    if (zip.entryCount > 4000) throw invalid('Too many files in this EPUB.');
    const files = new Map<string, Buffer>();
    let remaining = MAX_UNPACKED;
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName.endsWith('/')) continue;
      if (entry.isEncrypted()) throw invalid('Encrypted EPUBs are not supported.');
      if (entry.uncompressedSize > remaining) throw invalid('EPUB unpacks to over 60 MiB.');
      const chunks: Buffer[] = [];
      for await (const chunk of await zip.openReadStreamPromise(entry)) {
        remaining -= chunk.length;
        if (remaining < 0) throw invalid('EPUB unpacks to over 60 MiB.');
        chunks.push(chunk);
      }
      files.set(posix.normalize(entry.fileName), Buffer.concat(chunks));
    }
    return files;
  } finally {
    zip.close();
  }
}

export function internalPath(base: string, href: string) {
  if (/^(?:[a-z][\w+.-]*:|[\\/])/i.test(href)) return '';
  let path = href.split(/[?#]/, 1)[0];
  if (!path) return base;
  try {
    path = decodeURIComponent(path);
  } catch {
    return '';
  }
  return posix.normalize(posix.join(posix.dirname(base), path));
}

function readXml(bytes?: Buffer) {
  if (!bytes || bytes.length > 2_000_000) throw invalid('Missing or oversized EPUB metadata.');
  const xml = bytes.toString('utf8');
  if (/<!ENTITY/i.test(xml)) throw invalid('Unsupported XML declaration.');
  return new DOMParser({
    onError(level) {
      if (level !== 'warning') throw invalid('Invalid EPUB metadata.');
    },
  }).parseFromString(xml, 'application/xml');
}

function elements(doc: Document, name: string) {
  return Array.from(doc.getElementsByTagNameNS('*', name));
}

export interface Section {
  path: string;
  html: string;
}

export async function readEpub(bytes: Buffer) {
  try {
    const files = await unpack(bytes);
    const container = readXml(files.get('META-INF/container.xml'));
    const root = elements(container, 'rootfile')[0]?.getAttribute('full-path');
    if (!root) throw invalid('EPUB package not found.');
    const opf = readXml(files.get(root));
    const manifest = new Map<string, string>();
    let coverId = elements(opf, 'meta')
      .find((e) => e.getAttribute('name') === 'cover')
      ?.getAttribute('content');
    let imageBytes = 0;
    for (const item of elements(opf, 'item')) {
      const id = item.getAttribute('id');
      const href = item.getAttribute('href');
      if (!id || !href) continue;
      const path = internalPath(root, href);
      manifest.set(id, path);
      if (item.getAttribute('properties')?.split(/\s+/).includes('cover-image')) coverId = id;
      if (item.getAttribute('media-type')?.startsWith('image/'))
        imageBytes += files.get(path)?.length ?? 0;
    }
    if (imageBytes > MAX_IMAGES) throw invalid('EPUB images exceed 24 MiB.');
    const sections: Section[] = [];
    let size = 0;
    for (const item of elements(opf, 'itemref')) {
      const path = manifest.get(item.getAttribute('idref') ?? '');
      if (!path) continue;
      const body = files.get(path);
      if (!body) throw invalid('An EPUB chapter is missing.');
      size += body.length;
      if (size > MAX_TEXT) throw invalid('EPUB text exceeds 8 MiB.');
      sections.push({ path, html: body.toString('utf8') });
    }
    if (!sections.length) throw invalid('No readable chapters found in this EPUB.');
    const meta = (name: string) => elements(opf, name)[0]?.textContent?.trim().replace(/\s+/g, ' ');
    return {
      sections,
      files,
      cover: files.get(manifest.get(coverId ?? '') ?? ''),
      title: meta('title'),
      author: meta('creator'),
      language: meta('language'),
    };
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw invalid('Cannot open this EPUB. Choose an unencrypted EPUB 2 or 3 file.');
  }
}
