const fs = require('fs');
const content = fs.readFileSync('server.ts', 'utf8');
const replaceStr = "const decoded = Buffer.from(key.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');";
const searchStr = "const decoded = Buffer.from(key, 'base64').toString('utf8');";

fs.writeFileSync('server.ts', content.replace(searchStr, replaceStr), 'utf8');

const seedContent = fs.readFileSync('scripts/seed.ts', 'utf8');
fs.writeFileSync('scripts/seed.ts', seedContent.replace(searchStr, replaceStr), 'utf8');

console.log("Replaced!");
