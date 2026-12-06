import path from 'node:path';
import type { Request, Response } from 'express';
import Busboy from 'busboy';
import type { SFTPWrapper, Stats } from 'ssh2';
import type { DirectoryListing, FileEntry, FileReadResult, OSType } from '../../../shared/types.js';
import { MachineStore } from '../store/machineStore.js';
import { SshPool } from '../ssh/pool.js';
import { MetricsPoller } from '../metrics/poller.js';

const MAX_EDIT_READ_BYTES = 5 * 1024 * 1024; // 5MB
const MAX_UPLOAD_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2GB per file
const MAX_UPLOAD_FILES = 50;
const MAX_DELETE_DEPTH = 32;
const SFTP_OP_CONCURRENCY = 6;

const MIME_BY_EXT: Record<string, string> = {
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.toml': 'text/plain',
  '.ini': 'text/plain',
  '.conf': 'text/plain',
  '.env': 'text/plain',
  '.sh': 'text/x-shellscript',
  '.py': 'text/x-python',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.js': 'text/javascript',
  '.jsx': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.xml': 'application/xml',
  '.csv': 'text/csv',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
};

export function validateAndNormalizeSftpPath(rawPath: string, os: OSType): string {
  if (rawPath.includes('\0')) {
    throw new Error('Invalid path: null byte is not allowed');
  }
  let normalized = rawPath.replace(/\\/g, '/').trim();
  if (!normalized) {
    return '/';
  }

  // Reject Windows drive-relative paths like "C:foo" that don't specify a root slash
  if (os === 'windows' && /^[A-Za-z]:[^/]/.test(normalized)) {
    throw new Error('Invalid Windows path: missing slash after drive letter');
  }

  if (os === 'windows' && /^[A-Za-z]:($|\/)/.test(normalized)) {
    normalized = '/' + normalized;
  }

  // Prepend '/' before normalizing so relative '../' segments cannot escape '/'
  if (!normalized.startsWith('/')) {
    normalized = '/' + normalized;
  }

  const resolved = path.posix.normalize(normalized);
  if (resolved.length > 1 && resolved.endsWith('/')) {
    return resolved.slice(0, -1);
  }
  return resolved;
}

export function isProtectedRootPath(normalizedPath: string, os: OSType): boolean {
  if (normalizedPath === '/' || normalizedPath === '') return true;
  if (os === 'windows' && /^\/[A-Za-z]:\/?$/.test(normalizedPath)) {
    return true;
  }
  return false;
}

export function getParentPath(normalizedPath: string, os: OSType): string | null {
  if (normalizedPath === '/' || normalizedPath === '') return null;
  if (os === 'windows' && /^\/[A-Za-z]:$/.test(normalizedPath)) {
    return '/';
  }
  const parent = path.posix.dirname(normalizedPath);
  if (parent === normalizedPath) return null;
  return parent;
}

export function guessMimeType(filePath: string): string {
  const ext = path.posix.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

function formatPermissions(mode: number, isDir: boolean, isSymlink: boolean): string {
  const prefix = isSymlink ? 'l' : isDir ? 'd' : '-';
  const perms = mode & 0o777;
  const rwx = (bits: number) =>
    `${bits & 4 ? 'r' : '-'}${bits & 2 ? 'w' : '-'}${bits & 1 ? 'x' : '-'}`;
  return prefix + rwx((perms >> 6) & 7) + rwx((perms >> 3) & 7) + rwx(perms & 7);
}

async function runBounded<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        await worker(items[idx]);
      }
    })
  );
}

function sftpRealpath(sftp: SFTPWrapper, p: string): Promise<string> {
  return new Promise((resolve, reject) => {
    sftp.realpath(p, (err, absPath) => {
      if (err) reject(err);
      else resolve(absPath);
    });
  });
}

function sftpReaddir(sftp: SFTPWrapper, p: string): Promise<Array<{ filename: string; longname: string; attrs: Stats }>> {
  return new Promise((resolve, reject) => {
    sftp.readdir(p, (err, list) => {
      if (err) reject(err);
      else resolve(list as Array<{ filename: string; longname: string; attrs: Stats }>);
    });
  });
}

function sftpStat(sftp: SFTPWrapper, p: string): Promise<Stats> {
  return new Promise((resolve, reject) => {
    sftp.stat(p, (err, stats) => {
      if (err) reject(err);
      else resolve(stats);
    });
  });
}

function sftpLstat(sftp: SFTPWrapper, p: string): Promise<Stats> {
  return new Promise((resolve, reject) => {
    sftp.lstat(p, (err, stats) => {
      if (err) reject(err);
      else resolve(stats);
    });
  });
}

function sftpReadFileBuffer(sftp: SFTPWrapper, p: string, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const stream = sftp.createReadStream(p);
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    stream.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        stream.destroy();
        reject(new Error(`File exceeds max editable size (${Math.round(maxBytes / (1024 * 1024))}MB); use Download instead`));
        return;
      }
      chunks.push(chunk);
    });

    stream.on('error', finishErr);
    stream.on('close', () => {
      if (!settled) {
        finishErr(new Error('SFTP read stream closed unexpectedly before EOF'));
      }
    });

    stream.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks));
      }
    });
  });
}

function sftpWriteBuffer(sftp: SFTPWrapper, p: string, content: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    const stream = sftp.createWriteStream(p);
    let settled = false;
    stream.once('close', () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    });
    stream.once('error', (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    stream.end(content);
  });
}

export class SftpService {
  constructor(
    private store: MachineStore,
    private sshPool: SshPool,
    private poller: MetricsPoller
  ) {}

  private requireMachine(machineId: string) {
    const m = this.store.getById(machineId);
    if (!m) {
      throw new Error(`Machine "${machineId}" not found`);
    }
    return m;
  }

  private async resolveTargetPath(
    machineId: string,
    rawPath: string | undefined,
    os: OSType
  ): Promise<{ sftp: SFTPWrapper; targetPath: string }> {
    const { sftp } = await this.sshPool.getSftp(machineId);
    if (!rawPath || !rawPath.trim()) {
      const home = await sftpRealpath(sftp, '.');
      return { sftp, targetPath: validateAndNormalizeSftpPath(home, os) };
    }
    return { sftp, targetPath: validateAndNormalizeSftpPath(rawPath, os) };
  }

  private async listWindowsDrives(machineId: string): Promise<FileEntry[]> {
    try {
      const res = await this.sshPool.exec(
        machineId,
        'powershell -NoProfile -NonInteractive -Command "(Get-PSDrive -PSProvider FileSystem).Root"',
        8000
      );
      const drives = res.stdout
        .split(/\r?\n/)
        .map((s) => s.trim().replace(/[\\/]+$/, ''))
        .filter((s) => /^[A-Za-z]:$/.test(s));
      if (drives.length > 0) {
        return drives.map((drive) => ({
          name: drive,
          path: `/${drive}`,
          isDirectory: true,
          isSymlink: false,
          size: 0,
          mtime: Date.now(),
          permissions: 'drwxr-xr-x',
        }));
      }
    } catch {
      // Fall back to cached telemetry disks
    }

    const latest = this.poller.getMachineMetrics(machineId);
    if (latest && latest.disks.length > 0) {
      const seen = new Set<string>();
      const entries: FileEntry[] = [];
      for (const d of latest.disks) {
        const m = d.mount.match(/^([A-Za-z]:)/);
        if (!m) continue;
        const clean = m[1].toUpperCase();
        if (seen.has(clean)) continue;
        seen.add(clean);
        entries.push({
          name: clean,
          path: `/${clean}`,
          isDirectory: true,
          isSymlink: false,
          size: d.totalBytes,
          mtime: Date.now(),
          permissions: 'drwxr-xr-x',
        });
      }
      if (entries.length > 0) return entries;
    }

    return [
      {
        name: 'C:',
        path: '/C:',
        isDirectory: true,
        isSymlink: false,
        size: 0,
        mtime: Date.now(),
        permissions: 'drwxr-xr-x',
      },
    ];
  }

  async listDir(machineId: string, rawPath?: string): Promise<DirectoryListing> {
    const machine = this.requireMachine(machineId);
    const { sftp, targetPath } = await this.resolveTargetPath(machineId, rawPath, machine.os);

    if (machine.os === 'windows' && targetPath === '/') {
      const entries = await this.listWindowsDrives(machineId);
      return {
        path: '/',
        parentPath: null,
        isWindows: true,
        entries,
      };
    }

    const sftpReadTarget =
      machine.os === 'windows' && /^\/[A-Za-z]:$/.test(targetPath) ? `${targetPath}/` : targetPath;

    const rawEntries = await sftpReaddir(sftp, sftpReadTarget);
    const entries: FileEntry[] = [];
    const symlinkIndices: number[] = [];

    for (const item of rawEntries) {
      if (item.filename === '.' || item.filename === '..') continue;
      const childPath = targetPath === '/' ? `/${item.filename}` : `${targetPath}/${item.filename}`;
      const isSymlink = item.attrs.isSymbolicLink();
      const isDirectory = item.attrs.isDirectory();

      const idx = entries.length;
      entries.push({
        name: item.filename,
        path: childPath,
        isDirectory,
        isSymlink,
        size: item.attrs.size ?? 0,
        mtime: (item.attrs.mtime ?? 0) * 1000,
        permissions: formatPermissions(item.attrs.mode ?? 0, isDirectory, isSymlink),
      });

      if (isSymlink) {
        symlinkIndices.push(idx);
      }
    }

    // Resolve symlink targets with bounded concurrency instead of serial RTTs
    if (symlinkIndices.length > 0) {
      await runBounded(symlinkIndices, SFTP_OP_CONCURRENCY, async (idx) => {
        try {
          const st = await sftpStat(sftp, entries[idx].path);
          entries[idx].isDirectory = st.isDirectory();
          entries[idx].permissions = formatPermissions(st.mode ?? 0, entries[idx].isDirectory, true);
        } catch {
          // broken symlink
        }
      });
    }

    entries.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });

    return {
      path: targetPath,
      parentPath: getParentPath(targetPath, machine.os),
      isWindows: machine.os === 'windows',
      entries,
    };
  }

  async readFile(machineId: string, rawPath: string): Promise<FileReadResult> {
    const machine = this.requireMachine(machineId);
    const targetPath = validateAndNormalizeSftpPath(rawPath, machine.os);
    const { sftp } = await this.sshPool.getSftp(machineId);

    const stats = await sftpStat(sftp, targetPath);
    if (stats.isDirectory()) {
      throw new Error('Cannot read a directory as a file');
    }
    if (stats.size > MAX_EDIT_READ_BYTES) {
      throw new Error(`File (${Math.round(stats.size / (1024 * 1024))}MB) exceeds 5MB preview/edit limit; please download it.`);
    }

    const buf = await sftpReadFileBuffer(sftp, targetPath, MAX_EDIT_READ_BYTES);
    const sample = buf.subarray(0, Math.min(buf.length, 8192));
    const isBinary = sample.includes(0);

    return {
      path: targetPath,
      name: path.posix.basename(targetPath),
      size: stats.size,
      isBinary,
      mimeType: guessMimeType(targetPath),
      content: isBinary ? undefined : buf.toString('utf8'),
    };
  }

  async writeFile(machineId: string, rawPath: string, content: string): Promise<{ path: string; size: number }> {
    const machine = this.requireMachine(machineId);
    const targetPath = validateAndNormalizeSftpPath(rawPath, machine.os);
    if (isProtectedRootPath(targetPath, machine.os)) {
      throw new Error('Cannot overwrite root path');
    }

    const { sftp } = await this.sshPool.getSftp(machineId);
    const buf = Buffer.from(content, 'utf8');
    await sftpWriteBuffer(sftp, targetPath, buf);
    return { path: targetPath, size: buf.length };
  }

  async streamDownload(machineId: string, rawPath: string, res: Response, inline = false): Promise<void> {
    const machine = this.requireMachine(machineId);
    const targetPath = validateAndNormalizeSftpPath(rawPath, machine.os);
    const { sftp } = await this.sshPool.getSftp(machineId);

    const stats = await sftpStat(sftp, targetPath);
    if (stats.isDirectory()) {
      throw new Error('Cannot download a directory');
    }

    const fileName = path.posix.basename(targetPath);
    const encodedName = encodeURIComponent(fileName);
    const rawMime = guessMimeType(targetPath);
    // Never execute active content (HTML/SVG) inline on the MechineBoard origin
    const safeInline = inline && rawMime !== 'text/html' && rawMime !== 'image/svg+xml';
    const disposition = safeInline ? 'inline' : 'attachment';

    await new Promise<void>((resolve, reject) => {
      const stream = sftp.createReadStream(targetPath);
      let settled = false;

      const sendHeaders = () => {
        if (res.headersSent) return;
        res.setHeader('Content-Type', safeInline ? rawMime : 'application/octet-stream');
        res.setHeader('Content-Length', String(stats.size));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (safeInline) {
          res.setHeader('Content-Security-Policy', 'sandbox');
        }
        res.setHeader(
          'Content-Disposition',
          `${disposition}; filename="${fileName.replace(/["\r\n]/g, '_')}"; filename*=UTF-8''${encodedName}`
        );
      };

      // Wait until SFTP open succeeds before sending headers and piping so open errors return JSON
      stream.once('open', () => {
        if (settled) {
          stream.destroy();
          return;
        }
        sendHeaders();
        stream.pipe(res);
      });

      stream.on('error', (err: Error) => {
        if (settled) return;
        settled = true;
        if (!res.headersSent) {
          reject(err);
        } else {
          res.destroy(err);
          resolve();
        }
      });

      res.on('close', () => {
        if (!settled) {
          settled = true;
          stream.destroy();
          resolve();
        }
      });

      res.on('finish', () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      });
    });
  }

  async streamUpload(
    machineId: string,
    rawDirPath: string,
    req: Request
  ): Promise<{ uploaded: Array<{ name: string; path: string; size: number }> }> {
    const machine = this.requireMachine(machineId);
    const dirPath = validateAndNormalizeSftpPath(rawDirPath, machine.os);
    if (machine.os === 'windows' && dirPath === '/') {
      throw new Error('Please navigate into a drive (e.g. C:) before uploading files');
    }

    const { sftp } = await this.sshPool.getSftp(machineId);
    const uploaded: Array<{ name: string; path: string; size: number }> = [];

    await new Promise<void>((resolve, reject) => {
      const busboy = Busboy({
        headers: req.headers,
        limits: {
          fileSize: MAX_UPLOAD_FILE_BYTES,
          files: MAX_UPLOAD_FILES,
        },
      });
      const fileTasks: Array<Promise<void>> = [];
      const activeRemoteStreams = new Set<NodeJS.WritableStream>();
      let settled = false;

      const failAll = (err: Error) => {
        if (settled) return;
        settled = true;
        try {
          req.unpipe(busboy);
          busboy.destroy();
        } catch {
          // ignore
        }
        for (const rs of activeRemoteStreams) {
          try {
            (rs as unknown as { destroy?: (e?: Error) => void }).destroy?.(err);
          } catch {
            // ignore
          }
        }
        activeRemoteStreams.clear();
        reject(err);
      };

      busboy.on('file', (_fieldname, fileStream, info) => {
        if (settled) {
          fileStream.resume();
          return;
        }
        const rawFilename = info.filename || `upload-${Date.now()}`;
        const safeName = path.posix.basename(rawFilename.replace(/\\/g, '/')) || `upload-${Date.now()}`;
        if (safeName === '.' || safeName === '..' || safeName.includes('\0')) {
          fileStream.resume();
          return;
        }
        const destPath = dirPath === '/' ? `/${safeName}` : `${dirPath}/${safeName}`;

        const task = new Promise<void>((resTask, rejTask) => {
          const remoteStream = sftp.createWriteStream(destPath);
          activeRemoteStreams.add(remoteStream);
          let bytes = 0;
          let taskDone = false;

          const abortTask = (err: Error) => {
            if (taskDone) return;
            taskDone = true;
            activeRemoteStreams.delete(remoteStream);
            fileStream.resume();
            rejTask(err);
            failAll(err);
          };

          fileStream.on('data', (chunk: Buffer) => {
            bytes += chunk.length;
          });

          fileStream.on('limit', () => {
            abortTask(new Error(`Uploaded file "${safeName}" exceeds max size limit`));
          });

          fileStream.on('error', abortTask);
          remoteStream.on('error', abortTask);
          remoteStream.on('close', () => {
            if (taskDone) return;
            taskDone = true;
            activeRemoteStreams.delete(remoteStream);
            uploaded.push({ name: safeName, path: destPath, size: bytes });
            resTask();
          });

          fileStream.pipe(remoteStream);
        });

        // Attach immediate catch so fail-fast never triggers UnhandledPromiseRejection
        task.catch(() => {});
        fileTasks.push(task);
      });

      busboy.on('filesLimit', () => {
        failAll(new Error(`Exceeded max simultaneous files (${MAX_UPLOAD_FILES})`));
      });

      busboy.on('error', (err: Error) => failAll(err));
      req.on('aborted', () => failAll(new Error('Upload aborted by client')));
      req.on('error', (err: Error) => failAll(err));

      busboy.on('finish', async () => {
        if (settled) return;
        try {
          await Promise.all(fileTasks);
          if (!settled) {
            settled = true;
            resolve();
          }
        } catch (err) {
          failAll(err instanceof Error ? err : new Error(String(err)));
        }
      });

      req.pipe(busboy);
    });

    return { uploaded };
  }

  async mkdir(machineId: string, rawPath: string): Promise<{ path: string }> {
    const machine = this.requireMachine(machineId);
    const targetPath = validateAndNormalizeSftpPath(rawPath, machine.os);
    if (isProtectedRootPath(targetPath, machine.os)) {
      throw new Error('Cannot create root directory');
    }
    const { sftp } = await this.sshPool.getSftp(machineId);
    await new Promise<void>((resolve, reject) => {
      sftp.mkdir(targetPath, (err) => (err ? reject(err) : resolve()));
    });
    return { path: targetPath };
  }

  async rename(machineId: string, rawOldPath: string, rawNewPath: string): Promise<{ oldPath: string; newPath: string }> {
    const machine = this.requireMachine(machineId);
    const oldPath = validateAndNormalizeSftpPath(rawOldPath, machine.os);
    const newPath = validateAndNormalizeSftpPath(rawNewPath, machine.os);
    if (isProtectedRootPath(oldPath, machine.os) || isProtectedRootPath(newPath, machine.os)) {
      throw new Error('Cannot rename root path');
    }
    const { sftp } = await this.sshPool.getSftp(machineId);
    await new Promise<void>((resolve, reject) => {
      sftp.rename(oldPath, newPath, (err) => (err ? reject(err) : resolve()));
    });
    return { oldPath, newPath };
  }

  private async removeRecursive(sftp: SFTPWrapper, targetPath: string, depth: number): Promise<void> {
    if (depth > MAX_DELETE_DEPTH) {
      throw new Error(`Exceeded maximum recursion depth (${MAX_DELETE_DEPTH}) deleting ${targetPath}`);
    }
    const stats = await sftpLstat(sftp, targetPath);
    if (stats.isDirectory() && !stats.isSymbolicLink()) {
      const children = await sftpReaddir(sftp, targetPath);
      const validChildren = children.filter((c) => c.filename !== '.' && c.filename !== '..');
      await runBounded(validChildren, SFTP_OP_CONCURRENCY, async (child) => {
        await this.removeRecursive(sftp, `${targetPath}/${child.filename}`, depth + 1);
      });
      await new Promise<void>((resolve, reject) => {
        sftp.rmdir(targetPath, (err) => (err ? reject(err) : resolve()));
      });
    } else {
      await new Promise<void>((resolve, reject) => {
        sftp.unlink(targetPath, (err) => (err ? reject(err) : resolve()));
      });
    }
  }

  async remove(machineId: string, rawPath: string, recursive = false): Promise<{ deleted: string }> {
    const machine = this.requireMachine(machineId);
    const targetPath = validateAndNormalizeSftpPath(rawPath, machine.os);
    if (isProtectedRootPath(targetPath, machine.os)) {
      throw new Error(`Refusing to delete protected root path "${targetPath}"`);
    }
    const { sftp } = await this.sshPool.getSftp(machineId);

    if (recursive) {
      await this.removeRecursive(sftp, targetPath, 0);
    } else {
      const stats = await sftpLstat(sftp, targetPath);
      if (stats.isDirectory() && !stats.isSymbolicLink()) {
        await new Promise<void>((resolve, reject) => {
          sftp.rmdir(targetPath, (err) => (err ? reject(err) : resolve()));
        });
      } else {
        await new Promise<void>((resolve, reject) => {
          sftp.unlink(targetPath, (err) => (err ? reject(err) : resolve()));
        });
      }
    }

    return { deleted: targetPath };
  }
}
