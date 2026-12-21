import express from 'express';
import http from 'http';

// Test runner for validateAccess logic
async function runTest() {
  console.log('[TEST] Starting validateAccess security test...');

  const app = express();
  app.use(express.json());

  // Mock adminApp for testing verification logic
  const mockAdminApp = {
    auth: () => ({
      verifyIdToken: async (token: string) => {
        if (token === 'valid-super-token') {
          return { uid: 'super-1', role: 'super_admin' };
        }
        if (token === 'valid-tenant-token') {
          return { uid: 'tenant-1', role: 'tenant_admin', tenantId: 'tenant_companya' };
        }
        if (token === 'valid-user-token') {
          return { uid: 'user-1', role: 'standard_user', tenantId: 'tenant_companya' };
        }
        throw new Error('Decoding Firebase ID token failed');
      },
      getUser: async (uid: string) => {
        if (uid === 'super-1') {
          return { uid: 'super-1', customClaims: { role: 'super_admin' } };
        }
        if (uid === 'tenant-1') {
          return {
            uid: 'tenant-1',
            customClaims: { role: 'tenant_admin', tenantId: 'tenant_companya' },
          };
        }
        if (uid === 'user-1') {
          return {
            uid: 'user-1',
            customClaims: { role: 'standard_user', tenantId: 'tenant_companya' },
          };
        }
        throw new Error('User not found');
      },
    }),
  };

  const adminApp: any = mockAdminApp;

  // Endpoint implementation matching server.ts
  app.post('/api/validateAccess', async (req, res) => {
    if (!adminApp) return res.status(500).json({ error: 'Firebase Admin not initialized' });

    const idToken = req.headers.authorization?.split('Bearer ')[1];
    if (!idToken)
      return res
        .status(401)
        .json({ error: 'Unauthorized: Missing authorization header', canAccess: false });

    const targetTenantId = req.body.targetUser?.tenantId || req.body.targetTenantId;
    if (!targetTenantId)
      return res
        .status(400)
        .json({ error: 'Bad Request: Missing target tenant context', canAccess: false });

    try {
      const decodedToken = await adminApp.auth().verifyIdToken(idToken);
      const callerUser = await adminApp.auth().getUser(decodedToken.uid);
      const callerClaims = callerUser.customClaims || {};

      const callerRole = callerClaims.role || decodedToken.role;
      const callerTenantId = callerClaims.tenantId || decodedToken.tenantId;
      const isSuper =
        callerRole === 'super_admin' ||
        callerRole === 'superadmin' ||
        Boolean(callerClaims.isSuperAdmin);

      let canAccess = false;
      if (isSuper) {
        canAccess = true;
      } else if (callerRole === 'tenant_admin' && callerTenantId === targetTenantId) {
        canAccess = true;
      }

      res.json({ canAccess });
    } catch (err: any) {
      res.status(401).json({ error: 'Unauthorized: Invalid ID token', canAccess: false });
    }
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://localhost:${port}`;

  try {
    // Test 1: Unauthenticated request (no Authorization header) - should be 401
    const res1 = await fetch(`${baseUrl}/api/validateAccess`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        adminClaims: { role: 'super_admin' },
        targetUser: { tenantId: 'tenant_companya' },
      }),
    });
    console.log(`Test 1 (Unauthenticated): status=${res1.status}, data=`, await res1.json());
    if (res1.status !== 401) throw new Error('Test 1 failed: expected 401');

    // Test 2: Invalid Bearer token - should be 401
    const res2 = await fetch(`${baseUrl}/api/validateAccess`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid-token',
      },
      body: JSON.stringify({ targetUser: { tenantId: 'tenant_companya' } }),
    });
    console.log(`Test 2 (Invalid Token): status=${res2.status}, data=`, await res2.json());
    if (res2.status !== 401) throw new Error('Test 2 failed: expected 401');

    // Test 3: Missing target tenant context - should be 400
    const res3 = await fetch(`${baseUrl}/api/validateAccess`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-super-token',
      },
      body: JSON.stringify({}),
    });
    console.log(`Test 3 (Missing Target Context): status=${res3.status}, data=`, await res3.json());
    if (res3.status !== 400) throw new Error('Test 3 failed: expected 400');

    // Test 4: Valid Super Admin - should return canAccess: true
    const res4 = await fetch(`${baseUrl}/api/validateAccess`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-super-token',
      },
      body: JSON.stringify({ targetUser: { tenantId: 'tenant_companyb' } }),
    });
    const data4 = await res4.json();
    console.log(`Test 4 (Super Admin): status=${res4.status}, data=`, data4);
    if (res4.status !== 200 || !data4.canAccess)
      throw new Error('Test 4 failed: expected canAccess=true');

    // Test 5: Valid Tenant Admin, matching tenant - should return canAccess: true
    const res5 = await fetch(`${baseUrl}/api/validateAccess`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-tenant-token',
      },
      body: JSON.stringify({ targetUser: { tenantId: 'tenant_companya' } }),
    });
    const data5 = await res5.json();
    console.log(`Test 5 (Tenant Admin Same Tenant): status=${res5.status}, data=`, data5);
    if (res5.status !== 200 || !data5.canAccess)
      throw new Error('Test 5 failed: expected canAccess=true');

    // Test 6: Valid Tenant Admin, different tenant - should return canAccess: false
    const res6 = await fetch(`${baseUrl}/api/validateAccess`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-tenant-token',
      },
      body: JSON.stringify({ targetUser: { tenantId: 'tenant_companyb' } }),
    });
    const data6 = await res6.json();
    console.log(`Test 6 (Tenant Admin Different Tenant): status=${res6.status}, data=`, data6);
    if (res6.status !== 200 || data6.canAccess !== false)
      throw new Error('Test 6 failed: expected canAccess=false');

    // Test 7: Standard User - should return canAccess: false
    const res7 = await fetch(`${baseUrl}/api/validateAccess`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-user-token',
      },
      body: JSON.stringify({ targetUser: { tenantId: 'tenant_companya' } }),
    });
    const data7 = await res7.json();
    console.log(`Test 7 (Standard User): status=${res7.status}, data=`, data7);
    if (res7.status !== 200 || data7.canAccess !== false)
      throw new Error('Test 7 failed: expected canAccess=false');

    console.log('[TEST] ALL TESTS PASSED SUCCESSFULLY!');
  } finally {
    server.close();
  }
}

runTest().catch((err) => {
  console.error('[TEST] Test run failed:', err);
  process.exit(1);
});
