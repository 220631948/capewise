import fs from 'fs';

const serverFile = 'server.ts';
let content = fs.readFileSync(serverFile, 'utf8');

// Replace all occurrences of adminApp.auth() with getAuth(adminApp)
content = content.replace(/adminApp\.auth\(\)/g, 'getAuth(adminApp)');

// Write back
fs.writeFileSync(serverFile, content, 'utf8');
console.log('Successfully updated server.ts!');
