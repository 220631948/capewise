import fs from 'fs';
import path from 'path';

function verifyNoSecrets() {
  const filePath = path.resolve('src/pages/app/TenantSettingsPage.tsx');
  const content = fs.readFileSync(filePath, 'utf-8');

  // Hardcoded key signatures that should be absent
  const forbiddenPatterns = [
    'cw_live_839f20fa94bc28a1c8902ef701aa',
    'cw_test_4810dbce190d3d02cbfa817290f1',
  ];

  for (const pattern of forbiddenPatterns) {
    if (content.includes(pattern)) {
      console.error(
        `[SECURITY FAILURE] Found hardcoded secret pattern "${pattern}" in ${filePath}`
      );
      process.exit(1);
    }
  }

  // Ensure apiKeys initial state is empty array
  if (!content.includes('const [apiKeys, setApiKeys] = useState<ApiKey[]>([]);')) {
    console.error(
      `[SECURITY FAILURE] Initial apiKeys state in TenantSettingsPage.tsx is not an empty array.`
    );
    process.exit(1);
  }

  console.log(
    '[SECURITY SUCCESS] TenantSettingsPage verified: No default hardcoded API keys found and initial state is empty.'
  );
}

verifyNoSecrets();
