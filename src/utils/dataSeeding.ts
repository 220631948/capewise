export async function checkAndSeedDatabase() {
  try {
    const response = await fetch('/api/auth/seed-if-empty', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    const result = await response.json();
    if (result.seeded) {
      console.log("[SEED] System successfully seeded.");
    } else {
      console.log("[SEED] Database already existed, no seeding needed.");
    }
  } catch (err) {
    console.error("[SEED] Error checking/seeding database:", err);
  }
}
