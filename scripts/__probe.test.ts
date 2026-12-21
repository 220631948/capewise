import { test } from 'node:test';
test('probe alias+query import', async () => {
  const a: any = await import('@/utils/apiConfig?case=a');
  const b: any = await import('@/utils/apiConfig?case=b');
  console.log(
    'same instance?',
    a.getApiBaseUrl === b.getApiBaseUrl,
    'a keys',
    Object.keys(a).length
  );
});
