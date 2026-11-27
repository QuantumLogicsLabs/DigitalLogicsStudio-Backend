const mongoose = require("mongoose");
const { processPendingEmails } = require("./emailQueueService");
const { runInactivityCheck, runWeeklyDigest } = require("./notificationService");

function startLocalScheduler() {
  let stopped = false;
  function schedule(label, delay, job) {
    let busy = false;
    const timer = setInterval(async () => {
      if (stopped || busy || mongoose.connection.readyState !== 1) return;
      busy = true;
      try { await job(); }
      catch (err) { console.error(`[scheduler] ${label}: ${err.name || "Error"}`); }
      finally { busy = false; }
    }, delay);
    timer.unref();
    return timer;
  }
  const timers = [
    schedule("queue", 60000, () => processPendingEmails(20)),
    schedule("notifications", 3600000, async () => {
      await Promise.allSettled([runInactivityCheck(), runWeeklyDigest()]).then(results => {
        for (const result of results) if (result.status === "rejected") console.error("[scheduler] Notification job failed.");
      });
    }),
  ];
  return () => { stopped = true; timers.forEach(clearInterval); };
}

module.exports = { startLocalScheduler };
