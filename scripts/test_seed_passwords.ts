import { cryptoRandomPassword, resolveSeedPasswords } from '../src/server/functions/seedDatabase';

console.log('=== Testing Seed Password Generation & Resolution ===');

// 1. Test cryptoRandomPassword format & randomness
const pass1 = cryptoRandomPassword(20);
const pass2 = cryptoRandomPassword(20);

console.log('Sample generated password 1:', pass1);
console.log('Sample generated password 2:', pass2);

if (pass1 === pass2) {
  throw new Error('FAILED: Generated passwords are not unique!');
}

if (pass1.length !== 20) {
  throw new Error(`FAILED: Password length ${pass1.length} is not equal to requested length 20`);
}

// Check character set diversity (uppercase, lowercase, number, symbol)
const hasUpper = /[A-Z]/.test(pass1);
const hasLower = /[a-z]/.test(pass1);
const hasNumber = /[0-9]/.test(pass1);
const hasSymbol = /[!@#$%^&*()_+\-=\[\]{}|;:,.<>?]/.test(pass1);

if (!hasUpper || !hasLower || !hasNumber || !hasSymbol) {
  throw new Error(`FAILED: Password missing required character sets: ${pass1}`);
}
console.log('PASS: Password strength and character diversity requirements met.');

// 2. Test resolveSeedPasswords with env overrides
const customSuper = 'Custom_SuperAdmin_Pass_123!';
process.env.SUPER_ADMIN_PASSWORD = customSuper;
delete process.env.TENANT_ADMIN_PASSWORD;
delete process.env.STANDARD_USER_PASSWORD;

const resolved = resolveSeedPasswords();

if (resolved.superAdminPassword !== customSuper) {
  throw new Error(`FAILED: Expected superAdminPassword to be ${customSuper}, got ${resolved.superAdminPassword}`);
}

if (!resolved.tenantAdminPassword || resolved.tenantAdminPassword === customSuper) {
  throw new Error('FAILED: tenantAdminPassword should be randomly generated and unique');
}

if (!resolved.standardUserPassword || resolved.standardUserPassword === customSuper) {
  throw new Error('FAILED: standardUserPassword should be randomly generated and unique');
}

console.log('PASS: Environment overrides and secure random fallbacks working as expected.');
console.log('ALL TESTS PASSED SUCCESSFULLY!');
