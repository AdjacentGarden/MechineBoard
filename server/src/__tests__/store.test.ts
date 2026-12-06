import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SecretCipher } from '../store/crypto.js';
import { MachineStore, toPublicMachine } from '../store/machineStore.js';

const tmpDirs: string[] = [];

function createTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mechineboard-test-'));
  tmpDirs.push(dir);
  return { dir, store: new MachineStore({ dataDir: dir }) };
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('MachineStore & SecretCipher', () => {
  it('encrypts secrets on disk and strips secrets from public views', () => {
    const { dir, store } = createTempStore();
    const created = store.create({
      id: 'node-1',
      name: 'Node 1',
      hostname: 'node-1.local',
      os: 'linux',
      group: 'Test',
      endpoints: [{ id: 'ep1', label: 'LAN', host: '10.0.0.5', port: 22, network: 'lan', priority: 1 }],
      username: 'demo',
      authType: 'password',
      password: 'super-secret-password',
      isJumpHost: true,
      routing: { mode: 'auto' },
    });

    const rawDisk = fs.readFileSync(path.join(dir, 'machines.json'), 'utf8');
    expect(rawDisk).not.toContain('super-secret-password');
    expect(rawDisk).toContain('enc:v1:');

    const pub = toPublicMachine(created);
    expect(pub.hasPassword).toBe(true);
    expect((pub as unknown as Record<string, unknown>).password).toBeUndefined();

    // Reload from disk and verify decryption works
    const reloaded = new MachineStore({ dataDir: dir });
    expect(reloaded.getById('node-1')?.password).toBe('super-secret-password');
  });

  it('cascades jump host cleanup when a jump host is deleted', () => {
    const { store } = createTempStore();
    store.create({
      id: 'jump-a',
      name: 'Jump A',
      hostname: 'jump-a',
      os: 'linux',
      group: 'Test',
      endpoints: [{ id: 'ep1', label: 'LAN', host: '10.0.0.1', port: 22, network: 'lan', priority: 1 }],
      username: 'demo',
      authType: 'password',
      password: 'pw',
      isJumpHost: true,
      routing: { mode: 'auto' },
    });

    store.create({
      id: 'worker-b',
      name: 'Worker B',
      hostname: 'worker-b',
      os: 'linux',
      group: 'Test',
      endpoints: [{ id: 'ep1', label: 'LAN', host: '10.0.0.2', port: 22, network: 'lan', priority: 1 }],
      username: 'demo',
      authType: 'password',
      password: 'pw',
      routing: { mode: 'auto', preferredJumpIds: ['jump-a'] },
    });

    expect(store.delete('jump-a')).toBe(true);
    expect(store.getById('worker-b')?.routing.preferredJumpIds).toEqual([]);
  });

  it('rejects short/tampered GCM auth tags in SecretCipher', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mechineboard-cipher-'));
    tmpDirs.push(dir);
    const cipher = new SecretCipher(path.join(dir, '.master.key'));
    const enc = cipher.encrypt('hello-world')!;
    const parts = enc.split(':');
    // Truncate GCM tag to 8 hex chars (4 bytes)
    const shortTagPayload = `${parts[0]}:${parts[1]}:${parts[2]}:${parts[3].slice(0, 8)}:${parts[4]}`;
    expect(() => cipher.decrypt(shortTagPayload)).toThrow(/auth tag length/i);
  });
});
