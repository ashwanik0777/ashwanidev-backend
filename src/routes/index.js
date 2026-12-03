const express = require("express");
const authRoutes = require("../modules/auth/auth.routes");
const dashboardRoutes = require("../modules/dashboard/dashboard.routes");
const { successResponse } = require("../utils/response");
const bookingRoutes = require("../modules/booking");
const academicRoutes = require("../modules/academics");
const departmentRoutes = require("../modules/departments");
const programRoutes = require("../modules/programs");
const communicationsRoutes = require("../modules/communications");
const tendersRoutes = require("../modules/tenders");
const usersRoutes = require("../modules/users");
const facultyRoutes = require("../modules/faculty");
const facultyRegistrationRoutes = require("../modules/facultyRegistration");
const itcellRoutes = require("../modules/itcell");
const announcementRoutes = require("../modules/announcements");
const recruitmentsRoutes = require("../modules/recruitments");
const universityStatsRoutes = require("../modules/universityStats");
const tickerNoticesRoutes = require("../modules/tickerNotices");
const campusClubsRoutes = require("../modules/campusClubs");
const uploadRoutes = require("../modules/uploads");
const visitorsRoutes = require("../modules/visitors");
const subscribersRoutes = require("../modules/subscribers");
const backupRoutes = require("../modules/backup");
const analyticsRoutes = require("../modules/analytics");
const facultyPortalRoutes = require("../modules/facultyPortal"); // TEMPORARY — remove after faculty profiles collected
const { grievanceRoutes } = require("../modules/grievance");
const router = express.Router();
const v1Router = express.Router();

router.get("/health", (req, res) => {
  return successResponse(res, "Service is healthy", {
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

router.use("/auth", authRoutes);
router.use("/dashboard", dashboardRoutes);

v1Router.use("/bookings", bookingRoutes);
router.use("/academics", academicRoutes);

// Versioned API surface used by frontend integration.
v1Router.use("/", academicRoutes);
v1Router.use("/", departmentRoutes);
v1Router.use("/", programRoutes);
v1Router.use("/", communicationsRoutes);
v1Router.use("/", tendersRoutes);
v1Router.use("/", facultyRoutes);
v1Router.use("/", usersRoutes);
v1Router.use("/", facultyRegistrationRoutes);
v1Router.use("/", itcellRoutes);
v1Router.use("/", announcementRoutes);
// Also exposed at the root in app.js for older clients; the admin dashboard
// talks to the versioned surface like every other module.
v1Router.use("/", recruitmentsRoutes);
v1Router.use("/", universityStatsRoutes);
v1Router.use("/", tickerNoticesRoutes);
v1Router.use("/", campusClubsRoutes);
v1Router.use("/", uploadRoutes);
v1Router.use("/", visitorsRoutes);
v1Router.use("/", subscribersRoutes);
v1Router.use("/", backupRoutes);
v1Router.use("/", analyticsRoutes);
v1Router.use("/", facultyPortalRoutes); // TEMPORARY — remove after faculty profiles collected
v1Router.use("/grievances/maintenance", grievanceRoutes);
router.use("/v1", v1Router);
module.exports = router;
