const fs = require('fs');

function patch(file) {
  let content = fs.readFileSync(file, 'utf8');
  let newContent = content.replace(
    /const decoded = Buffer\.from\(key, 'base64'\)\.toString\('utf8'\);/g, 
    "const decoded = Buffer.from(key.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');"
  );
  if (content === newContent) {
    console.log("No match found in " + file + " with RegExp. Trying fallback...");
    // Fallback: If not found, look for JSON.parse(key) when it fails and just ignore or log instead of throw?
    // Let's replace the last ditch JSON.parse
    newContent = newContent.replace(
      /serviceAccount = JSON\.parse\(key\);/g,
      "serviceAccount = JSON.parse(key.replace(/\\\\n/g, '').trim());"
    );
  }
  fs.writeFileSync(file, newContent, 'utf8');
  console.log("Replaced in " + file);
}

patch('server.ts');
patch('scripts/seed.ts');
