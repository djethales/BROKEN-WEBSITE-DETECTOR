import { hashPassword, verifyPassword } from '../src/auth/password';

describe('password hashing', () => {
  it('verifies a password without storing it in plain text', async () => {
    const hash = await hashPassword('a-long-test-password');

    expect(hash).not.toContain('a-long-test-password');
    await expect(verifyPassword('a-long-test-password', hash)).resolves.toBe(true);
    await expect(verifyPassword('a-different-password', hash)).resolves.toBe(false);
  });

  it('rejects malformed or unsupported hashes', async () => {
    await expect(verifyPassword('password', 'plain-text')).resolves.toBe(false);
    await expect(
      verifyPassword('password', 'scrypt$16384$8$1$invalid$invalid'),
    ).resolves.toBe(false);
  });
});
