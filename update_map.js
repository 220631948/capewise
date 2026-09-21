const fs = require('fs');
const file = '/home/mr/Desktop/firebase-project/src/pages/app/MapPage.tsx';
let content = fs.readFileSync(file, 'utf8');

// Replace Similar Parcels HUD
content = content.replace(
  'className="absolute top-16 left-1/2 -translate-x-1/2 z-40 bg-surface-950/95 backdrop-blur-md border border-amber-500/50 rounded-2xl shadow-2xl p-3 text-white max-w-xl w-[92%] sm:w-auto animate-in fade-in slide-in-from-top-4 duration-300"',
  'className="absolute bottom-20 left-1/2 -translate-x-1/2 z-40 bg-surface-950/95 backdrop-blur-md border border-amber-500/50 rounded-2xl shadow-2xl p-3 text-white max-w-xl w-[92%] sm:w-auto animate-in fade-in slide-in-from-bottom-4 duration-300"'
);

// Replace Context Toast
content = content.replace(
  'className="absolute top-24 left-1/2 -translate-x-1/2 z-[1000] bg-surface-950 border border-surface-800 rounded-full px-4 py-2 flex items-center gap-2 shadow-[0_12px_24px_rgba(0,0,0,0.4)] text-xs text-surface-100 font-semibold"',
  'className="absolute bottom-24 left-1/2 -translate-x-1/2 z-[1000] bg-surface-950 border border-surface-800 rounded-full px-4 py-2 flex items-center gap-2 shadow-[0_12px_24px_rgba(0,0,0,0.4)] text-xs text-surface-100 font-semibold"'
);

// Add Change Note
const changeNote = ` *   - 2026-09-21 (Task 2): Relocated similarParcelsState HUD and context toast from\n *     top-center to bottom-center to free map canvas center from occlusion.\n`;

// Find CHANGE NOTES section
if (content.includes('CHANGE NOTES:')) {
  content = content.replace('CHANGE NOTES:', 'CHANGE NOTES:\n' + changeNote);
} else if (content.includes('CHANGE NOTES')) {
  content = content.replace('CHANGE NOTES', 'CHANGE NOTES\n' + changeNote);
}

fs.writeFileSync(file, content);
console.log('File updated');
