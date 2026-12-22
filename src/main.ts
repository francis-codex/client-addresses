import { fileURLToPath } from "node:url";
import { Freelancer } from "./freelancer.ts";
import { Payments } from "./payments.ts";
import { createApp } from "./server.ts";

const port = Number(process.env.PORT ?? 4000);
const freelancer = new Freelancer(process.env.DATA_DIR ?? fileURLToPath(new URL("../data", import.meta.url)));

createApp(freelancer, new Payments(freelancer)).listen(port, "127.0.0.1", () => {
  console.log(`client addresses is running: http://localhost:${port}`);
  void freelancer.start();
});
