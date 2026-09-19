const fs = require('fs');

let seedContent = fs.readFileSync('scripts/seed.ts', 'utf8');

let newSeedContent = seedContent.replace(
  /console\.error\("Failed to initialize Firebase Admin:", err\.message\);\s+process\.exit\(1\);/,
  `console.error("Failed to parse Service Account, falling back to Default Application Credentials:", err.message);
    const projectId = firebaseConfig?.projectId || process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
    adminApp = admin.initializeApp({ projectId });
    console.log("Initialized via Default Application Credentials for project: " + projectId);`
);

fs.writeFileSync('scripts/seed.ts', newSeedContent, 'utf8');
console.log("Patched seed.ts");
