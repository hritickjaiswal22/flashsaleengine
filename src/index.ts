import "dotenv/config";
import app from "./app";
import { startReservationSweeperCron } from "./jobs/reservationSweeper";

const PORT = process.env.PORT || 5000;

const server = app.listen(PORT, () => {
  console.log(`Server running on ${PORT}`);
});
const jobTask = startReservationSweeperCron();

const shutdown = () => {
  jobTask.stop();
  server.close(() => process.exit(0));
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
