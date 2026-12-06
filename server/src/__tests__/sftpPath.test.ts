import { describe, expect, it } from 'vitest';
import { getParentPath, isProtectedRootPath, validateAndNormalizeSftpPath } from '../files/sftpService.js';

describe('SFTP path normalization and safety', () => {
  it('normalizes unix and windows SFTP paths safely', () => {
    expect(validateAndNormalizeSftpPath('/home/demo/./docs/../logs/', 'linux')).toBe('/home/demo/logs');
    expect(validateAndNormalizeSftpPath('../../etc/passwd', 'linux')).toBe('/etc/passwd');
    expect(validateAndNormalizeSftpPath('C:\\Users\\demo\\Desktop\\', 'windows')).toBe('/C:/Users/demo/Desktop');
    expect(validateAndNormalizeSftpPath('/C:/', 'windows')).toBe('/C:');
  });

  it('rejects null bytes and drive-relative Windows paths', () => {
    expect(() => validateAndNormalizeSftpPath('/tmp/bad\0path', 'linux')).toThrow(/null byte/i);
    expect(() => validateAndNormalizeSftpPath('C:relative', 'windows')).toThrow(/missing slash/i);
  });

  it('protects unix root and windows drive roots from deletion', () => {
    expect(isProtectedRootPath('/', 'linux')).toBe(true);
    expect(isProtectedRootPath('/home/demo', 'linux')).toBe(false);
    expect(isProtectedRootPath('/', 'windows')).toBe(true);
    expect(isProtectedRootPath('/C:', 'windows')).toBe(true);
    expect(isProtectedRootPath('/C:/Users', 'windows')).toBe(false);
  });

  it('computes parent paths accurately across Linux and Windows', () => {
    expect(getParentPath('/home/demo', 'linux')).toBe('/home');
    expect(getParentPath('/', 'linux')).toBeNull();
    expect(getParentPath('/C:', 'windows')).toBe('/');
    expect(getParentPath('/C:/Users', 'windows')).toBe('/C:');
  });
});
