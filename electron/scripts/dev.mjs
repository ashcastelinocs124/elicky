import { spawn } from "node:child_process";

const vitePort = process.env.VITE_PORT || "5177";
const devServerUrl = `http://127.0.0.1:${vitePort}`;

const vite = spawn(
  process.platform === "win32" ? "npx.cmd" : "npx",
  ["vite", "--host", "127.0.0.1", "--port", vitePort],
  { stdio: "inherit", env: process.env }
);

let electron;
let hasStartedElectron = false;

const waitForServer = async () => {
  while (!hasStartedElectron) {
    try {
      const response = await fetch(devServerUrl);
      if (response.ok) {
        hasStartedElectron = true;
        electron = spawn(
          process.platform === "win32" ? "npx.cmd" : "npx",
          ["electron", "."],
          {
            stdio: "inherit",
            env: {
              ...process.env,
              VITE_DEV_SERVER_URL: devServerUrl
            }
          }
        );
        electron.on("exit", (code) => {
          vite.kill();
          process.exit(code ?? 0);
        });
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
};

process.on("SIGINT", () => {
  electron?.kill();
  vite.kill();
  process.exit(0);
});

process.on("SIGTERM", () => {
  electron?.kill();
  vite.kill();
  process.exit(0);
});

waitForServer();
