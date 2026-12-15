export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { migrate } = await import("./server/db");
  const { startWorker } = await import("./server/jobs");
  try {
    await migrate();
    startWorker();
  } catch (e) {
    console.error("startup: database not ready, will retry on first request", e);
  }
}
