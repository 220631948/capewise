const fs = require('fs');
const path = '/home/mr/.gemini/antigravity/brain/030e7222-d8ac-44fa-b2d1-7430fb30c01b/task.md';
let text = fs.readFileSync(path, 'utf8');
text = text.replace('- [ ] Unified Omni-Search Command Palette', '- [x] Unified Omni-Search Command Palette');
fs.writeFileSync(path, text);
