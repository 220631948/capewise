import re

with open('src/backend/firebase.ts', 'r') as f:
    content = f.read()

# Define the old block - need to match exactly
old_block = '''============================================================
FILE: firebase.ts
PURPOSE:
  Provides lazy-initialized Firebase Admin SDK access for all
  backend services that need Firestore or other Admin capabilities.

RESPONSIBILITIES:
  - Initializes Firebase Admin app with applicationDefault credentials
  - Exposes singleton getAdminApp() for Admin SDK access
  - Exposes getDb() for direct Firestore database handle

ARCHITECTURE ROLE:
  Foundational dependency for the entire backend layer. Every module
  that reads or writes Firestore depends on this for initialization.

KEY ELEMENTS:
  - getAdminApp() — returns initialized admin.app.App (singleton)
  - getDb() — returns Firestore instance from the Admin app
  - adminApp — module-level singleton cache

DEPENDENCIES:
  - firebase-admin — Firebase Admin SDK for server-side access

DATA FLOW:
  Input: GOOGLE_APPLICATION_CREDENTIALS env var (implicit)
  Output: admin.app.App instance, Firestore database handle

CHANGE NOTES:
  - Catches initialization errors gracefully (logs warning, returns null)
  - getDb() throws if Admin is not initialized — callers must handle
  - Uses applicationDefault() credential — requires GCP service account
  - Lazy init pattern avoids crashes when credentials are absent

AI AGENT NOTES:
  - Never call admin.initializeApp() elsewhere — this module owns it
  - If credentials missing, getDb() will throw; check getAdminApp() first
  - This module does not export Firestore types — import firebase-admin directly
============================================================'''

# New block with both comprehensive and original content
new_block = '''/**
============================================================
FILE: src/backend/firebase.ts
PURPOSE:
  Provides lazy-initialized Firebase Admin SDK access for all backend services that need Firestore or other Admin capabilities. This module serves as the foundational dependency for the entire backend layer, ensuring consistent Firebase initialization across all server-side operations.

RESPONSIBILITIES:
  - Initializes Firebase Admin app with applicationDefault credentials
  - Exposes singleton getAdminApp() for Admin SDK access
  - Exposes getDb() for direct Firestore database handle
  - Implements lazy initialization pattern to avoid crashes when credentials are absent
  - Handles initialization errors gracefully with appropriate logging

ARCHITECTURE ROLE:
  Core backend dependency that every module reading or writing Firestore relies on. This module owns the Firebase Admin SDK initialization and provides the central access point for all backend Firebase operations.

KEY ELEMENTS:
  - getAdminApp() — returns initialized admin.app.App (singleton)
  - getDb() — returns Firestore instance from the Admin app
  - adminApp — module-level singleton cache for the Admin app instance

DEPENDENCIES:
  - firebase-admin — Firebase Admin SDK for server-side access
  - GOOGLE_APPLICATION_CREDENTIALS — Environment variable for authentication (implicit)

DATA FLOW:
  Input:
    - GOOGLE_APPLICATION_CREDENTIALS environment variable (implicit)
    - Application initialization requests

  Output:
    - admin.app.App instance from Firebase Admin SDK
    - Firestore database handle for data operations

CHANGE NOTES:
  - Catches initialization errors gracefully (logs warning, returns null)
  - getDb() throws if Admin is not initialized — callers must handle
  - Uses applicationDefault() credential — requires GCP service account
  - Lazy init pattern avoids crashes when credentials are absent

AI AGENT NOTES:
  - Never call admin.initializeApp() elsewhere — this module owns it
  - If credentials missing, getDb() will throw; check getAdminApp() first
  - This module does not export Firestore types — import firebase-admin directly
  - Critical for backend operations; ensure proper error handling in callers
============================================================
*/

============================================================
FILE: firebase.ts
PURPOSE:
  Provides lazy-initialized Firebase Admin SDK access for all
  backend services that need Firestore or other Admin capabilities.

RESPONSIBILITIES:
  - Initializes Firebase Admin app with applicationDefault credentials
  - Exposes singleton getAdminApp() for Admin SDK access
  - Exposes getDb() for direct Firestore database handle

ARCHITECTURE ROLE:
  Foundational dependency for the entire backend layer. Every module
  that reads or writes Firestore depends on this for initialization.

KEY ELEMENTS:
  - getAdminApp() — returns initialized admin.app.App (singleton)
  - getDb() — returns Firestore instance from the Admin app
  - adminApp — module-level singleton cache

DEPENDENCIES:
  - firebase-admin — Firebase Admin SDK for server-side access

DATA FLOW:
  Input: GOOGLE_APPLICATION_CREDENTIALS env var (implicit)
  Output: admin.app.App instance, Firestore database handle

CHANGE NOTES:
  - Catches initialization errors gracefully (logs warning, returns null)
  - getDb() throws if Admin is not initialized — callers must handle
  - Uses applicationDefault() credential — requires GCP service account
  - Lazy init pattern avoids crashes when credentials are absent

AI AGENT NOTES:
  - Never call admin.initializeApp() elsewhere — this module owns it
  - If credentials missing, getDb() will throw; check getAdminApp() first
  - This module does not export Firestore types — import firebase-admin directly
============================================================'''

# Replace the old block with new block
if old_block in content:
    new_content = content.replace(old_block, new_block)
    with open('src/backend/firebase.ts', 'w') as f:
        f.write(new_content)
    print("Successfully updated src/backend/firebase.ts")
else:
    print("Old block not found. Current content starts with:")
    print(repr(content[:500]))
