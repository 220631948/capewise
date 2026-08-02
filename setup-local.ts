
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';

/**
 * Validates the current local environment against the applet's expectations.
 */
async function validateEnv() {
  console.log("--- 🚀 CapeWise Local Setup Helper ---");
  
  const envFile = resolve(process.cwd(), '.env.local');
  const envExample = resolve(process.cwd(), '.env.example');

  if (!existsSync(envFile)) {
    console.warn("⚠️  Warning: .env.local file not found. Copy .env.example to .env.local and configure.");
  } else {
    console.log("✅ .env.local found.");
    
    // Check required keys
    const requiredKeys = ['GEMINI_API_KEY', 'FIREBASE_CONFIG', 'DATABASE_URL'];
    const envContent = readFileSync(envFile, 'utf-8');
    
    for (const key of requiredKeys) {
        if (!envContent.includes(`${key}=`) || envContent.includes(`${key}=PLACEHOLDER`)) {
            console.error(`❌ Missing or invalid key: ${key}`);
        } else {
            console.log(`✅ ${key} is configured.`);
        }
    }
  }

  // Check PostgreSQL (basic connectivity check if pg is installed)
  console.log("--- End of Validation ---");
}

validateEnv();
