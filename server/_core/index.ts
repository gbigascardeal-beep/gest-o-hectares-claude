import "dotenv/config";
import { recordAuditEvent } from "../auditLog";
import { streamSystemBackup } from "../systemBackup";
import express from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { checkConfig, ensureAdminUser } from "./bootstrap";
import { runMigrations } from "./migrate";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { sdk } from "./sdk";
import { getStoredFile } from "../db";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  checkConfig();
  await runMigrations();
  await ensureAdminUser();
  const server = createServer(app);
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  // Arquivos guardados no banco (anexos): só para quem está logado
  // Backup completo do sistema (somente administrador)
  app.get("/api/backup", async (req, res) => {
    let user;
    try {
      user = await sdk.authenticateRequest(req);
    } catch {
      res.status(401).send("Faça login para baixar o backup.");
      return;
    }
    if (user.role !== "admin") {
      res.status(403).send("Apenas o administrador pode baixar o backup completo.");
      return;
    }
    try {
      await recordAuditEvent({ userId: user.id, action: "system.backupDownload", success: true });
      await streamSystemBackup(res, { id: user.id, name: user.name ?? null });
    } catch (error) {
      console.error("[Backup] Falha ao gerar backup:", error);
      if (!res.headersSent) res.status(500).send("Não foi possível gerar o backup.");
      else res.end();
    }
  });

  app.get("/api/files/:id", async (req, res) => {
    try {
      await sdk.authenticateRequest(req);
    } catch {
      res.status(401).send("Faça login para ver este arquivo.");
      return;
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).send("Arquivo inválido");
      return;
    }
    const file = await getStoredFile(id);
    if (!file) {
      res.status(404).send("Arquivo não encontrado");
      return;
    }
    const safeName = file.fileName.replace(/[^\w.\- ()À-ÿ]/g, "_");
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Length", String(file.size));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader(
      "Content-Disposition",
      `${req.query.download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(safeName)}`
    );
    res.end(file.data);
  });

  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}

startServer().catch(console.error);
