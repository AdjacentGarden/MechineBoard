import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Machine, MachineInput, PublicMachine } from '../../../shared/types.js';
import { SecretCipher } from './crypto.js';

export const EndpointSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).max(60),
  host: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .regex(/^[a-zA-Z0-9._:-]+$/, 'Host contains invalid characters'),
  port: z.number().int().min(1).max(65535),
  network: z.enum(['lan', 'tailscale', 'public', 'forward']),
  priority: z.number().int().min(1).max(100),
});

export const MachineInputSchema = z.object({
  id: z.string().min(1).max(80).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  name: z.string().trim().min(1).max(120),
  hostname: z.string().trim().min(1).max(255),
  os: z.enum(['linux', 'windows', 'macos']),
  group: z.string().trim().min(1).max(60),
  tags: z.array(z.string().max(40)).optional().default([]),
  description: z.string().max(500).optional(),
  endpoints: z.array(EndpointSchema).min(1),
  username: z.string().trim().min(1).max(120),
  authType: z.enum(['password', 'privateKey']),
  password: z.string().optional(),
  privateKey: z.string().optional(),
  clearPassword: z.boolean().optional(),
  clearPrivateKey: z.boolean().optional(),
  isRelay: z.boolean().optional().default(false),
  isJumpHost: z.boolean().optional().default(false),
  routing: z.object({
    mode: z.enum(['auto', 'direct-only', 'custom']),
    preferredJumpIds: z.array(z.string()).optional(),
    relayIds: z.array(z.string()).optional(),
    customChain: z.array(z.string()).optional(),
  }),
  enabled: z.boolean().optional().default(true),
});

export const MachineUpdateSchema = MachineInputSchema.partial();

const StoredMachineSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  hostname: z.string().min(1),
  os: z.enum(['linux', 'windows', 'macos']),
  group: z.string().min(1),
  tags: z.array(z.string()).default([]),
  description: z.string().optional(),
  endpoints: z.array(EndpointSchema).min(1),
  username: z.string().min(1),
  authType: z.enum(['password', 'privateKey']),
  password: z.string().optional(),
  privateKey: z.string().optional(),
  isRelay: z.boolean().optional(),
  isJumpHost: z.boolean().optional(),
  routing: z.object({
    mode: z.enum(['auto', 'direct-only', 'custom']),
    preferredJumpIds: z.array(z.string()).optional(),
    relayIds: z.array(z.string()).optional(),
    customChain: z.array(z.string()).optional(),
  }),
  enabled: z.boolean().default(true),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export function toPublicMachine(machine: Machine): PublicMachine {
  const { password, privateKey, ...rest } = machine;
  return {
    ...rest,
    hasPassword: Boolean(password && password.length > 0),
    hasPrivateKey: Boolean(privateKey && privateKey.length > 0),
  };
}

function slugifyId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const suffix = crypto.randomBytes(3).toString('hex');
  return slug ? `${slug}-${suffix}` : `node-${suffix}`;
}

export class MachineStore {
  private filePath: string;
  private cipher: SecretCipher;
  private machines: Machine[] = [];

  constructor(options: { dataDir: string; fileName?: string; keyFileName?: string }) {
    fs.mkdirSync(options.dataDir, { recursive: true });
    this.filePath = path.join(options.dataDir, options.fileName ?? 'machines.json');
    this.cipher = new SecretCipher(path.join(options.dataDir, options.keyFileName ?? '.master.key'));
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.filePath)) {
      this.machines = [];
      this.saveEncrypted();
      return;
    }

    const raw = fs.readFileSync(this.filePath, 'utf8').trim();
    if (!raw) {
      this.machines = [];
      return;
    }

    const parsed = z.array(StoredMachineSchema).parse(JSON.parse(raw));
    let needsResave = false;

    this.machines = parsed.map((m) => {
      if ((m.password && !this.cipher.isEncrypted(m.password)) || (m.privateKey && !this.cipher.isEncrypted(m.privateKey))) {
        needsResave = true;
      }
      return {
        ...m,
        password: this.cipher.decrypt(m.password),
        privateKey: this.cipher.decrypt(m.privateKey),
      };
    });

    if (needsResave) {
      this.saveEncrypted();
    }
  }

  private saveEncrypted(): void {
    const serialized = this.machines.map((m) => ({
      ...m,
      password: this.cipher.encrypt(m.password),
      privateKey: this.cipher.encrypt(m.privateKey),
    }));
    const tmpPath = `${this.filePath}.tmp`;
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore if missing
    }
    fs.writeFileSync(tmpPath, JSON.stringify(serialized, null, 2) + '\n', { mode: 0o600 });
    try {
      fs.chmodSync(tmpPath, 0o600);
    } catch {
      // ignore on non-POSIX
    }
    fs.renameSync(tmpPath, this.filePath);
  }

  list(): Machine[] {
    return this.machines.map((m) => structuredClone(m));
  }

  listPublic(): PublicMachine[] {
    return this.machines.map(toPublicMachine);
  }

  getById(id: string): Machine | undefined {
    const found = this.machines.find((m) => m.id === id);
    return found ? structuredClone(found) : undefined;
  }

  create(input: MachineInput): Machine {
    const valid = MachineInputSchema.parse(input);
    const now = new Date().toISOString();
    let id: string;
    if (valid.id) {
      if (this.machines.some((m) => m.id === valid.id)) {
        throw new Error(`Machine with id "${valid.id}" already exists`);
      }
      id = valid.id;
    } else {
      id = slugifyId(valid.name);
    }

    const machine: Machine = {
      id,
      name: valid.name,
      hostname: valid.hostname,
      os: valid.os,
      group: valid.group,
      tags: valid.tags ?? [],
      description: valid.description,
      endpoints: valid.endpoints.map((ep) => ({ ...ep })),
      username: valid.username,
      authType: valid.authType,
      password: valid.password,
      privateKey: valid.privateKey,
      isRelay: Boolean(valid.isRelay),
      isJumpHost: Boolean(valid.isJumpHost),
      routing: {
        mode: valid.routing.mode,
        preferredJumpIds: valid.routing.preferredJumpIds?.filter((jid) => jid !== id),
        relayIds: valid.routing.relayIds?.filter((rid) => rid !== id),
        customChain: valid.routing.customChain?.filter((cid) => cid !== id),
      },
      enabled: valid.enabled ?? true,
      createdAt: now,
      updatedAt: now,
    };

    this.machines.push(machine);
    this.saveEncrypted();
    return structuredClone(machine);
  }

  update(id: string, rawInput: Partial<MachineInput>): Machine | undefined {
    const idx = this.machines.findIndex((m) => m.id === id);
    if (idx === -1) return undefined;

    const input = MachineUpdateSchema.parse(rawInput);
    const existing = this.machines[idx];

    const merged: MachineInput = {
      name: input.name ?? existing.name,
      hostname: input.hostname ?? existing.hostname,
      os: input.os ?? existing.os,
      group: input.group ?? existing.group,
      tags: input.tags ?? existing.tags,
      description: input.description !== undefined ? input.description : existing.description,
      endpoints: input.endpoints ?? existing.endpoints,
      username: input.username ?? existing.username,
      authType: input.authType ?? existing.authType,
      password: input.clearPassword
        ? undefined
        : input.password !== undefined && input.password.length > 0
          ? input.password
          : existing.password,
      privateKey: input.clearPrivateKey
        ? undefined
        : input.privateKey !== undefined && input.privateKey.length > 0
          ? input.privateKey
          : existing.privateKey,
      isRelay: input.isRelay ?? existing.isRelay,
      isJumpHost: input.isJumpHost ?? existing.isJumpHost,
      routing: input.routing ?? existing.routing,
      enabled: input.enabled ?? existing.enabled,
    };

    const valid = MachineInputSchema.parse(merged);
    const updated: Machine = {
      ...existing,
      name: valid.name,
      hostname: valid.hostname,
      os: valid.os,
      group: valid.group,
      tags: valid.tags ?? [],
      description: valid.description,
      endpoints: valid.endpoints.map((ep) => ({ ...ep })),
      username: valid.username,
      authType: valid.authType,
      password: merged.password,
      privateKey: merged.privateKey,
      isRelay: Boolean(valid.isRelay),
      isJumpHost: Boolean(valid.isJumpHost),
      routing: {
        mode: valid.routing.mode,
        preferredJumpIds: valid.routing.preferredJumpIds?.filter((jid) => jid !== id),
        relayIds: valid.routing.relayIds?.filter((rid) => rid !== id),
        customChain: valid.routing.customChain?.filter((cid) => cid !== id),
      },
      enabled: valid.enabled ?? true,
      updatedAt: new Date().toISOString(),
    };

    this.machines[idx] = updated;
    this.saveEncrypted();
    return structuredClone(updated);
  }

  delete(id: string): boolean {
    const before = this.machines.length;
    this.machines = this.machines.filter((m) => m.id !== id);
    if (this.machines.length === before) return false;

    this.machines = this.machines.map((m) => ({
      ...m,
      routing: {
        ...m.routing,
        preferredJumpIds: m.routing.preferredJumpIds?.filter((x) => x !== id),
        relayIds: m.routing.relayIds?.filter((x) => x !== id),
        customChain: m.routing.customChain?.filter((x) => x !== id),
      },
    }));

    this.saveEncrypted();
    return true;
  }

  exportSanitized(): PublicMachine[] {
    return this.listPublic();
  }
}
