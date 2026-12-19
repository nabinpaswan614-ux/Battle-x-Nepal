import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import { initializeApp as initializeFrontendApp } from "firebase/app";
import {
  getFirestore as getFrontendFirestore,
  doc,
  getDoc,
  setLogLevel,
} from "firebase/firestore";
import { initializeApp, getApps, getApp } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import cors from "cors";
import crypto from "crypto";
import dotenv from "dotenv";
import fs from "fs";
import axios from "axios";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load Firebase Config
const firebaseConfig = JSON.parse(
  fs.readFileSync(path.join(__dirname, "firebase-applet-config.json"), "utf8")
);

// Set project ID in environment if not present
const preferredProjectId = firebaseConfig.projectId;
if (!process.env.GOOGLE_CLOUD_PROJECT && preferredProjectId) {
  process.env.GOOGLE_CLOUD_PROJECT = preferredProjectId;
}

// Initialize Firebase Admin
let app: any;
try {
  if (getApps().length === 0) {
    app = initializeApp({
      projectId: preferredProjectId,
    });
    console.log(`[Firebase Admin] Initialized with Project ID: ${preferredProjectId}`);
  } else {
    app = getApp();
  }
} catch (e: any) {
  console.warn("[Firebase Admin] Initialization failed, falling back to default:", e.message);
  try {
    app = initializeApp();
  } catch (e2: any) {
    console.error("[Firebase Admin] Critical: All initialization attempts failed:", e2.message);
  }
}

// Initialize Frontend/Client SDK as Fallback
setLogLevel("silent");
const frontendApp = initializeFrontendApp(firebaseConfig);
const frontendFirestore = getFrontendFirestore(frontendApp, firebaseConfig.firestoreDatabaseId);

// Get reference to the specific Firestore database
let firestore: any;
const databaseId = firebaseConfig.firestoreDatabaseId || "(default)";
try {
  firestore = getFirestore(app, databaseId);
  console.log(`[Firebase Admin] Firestore instance created for database: ${databaseId}`);
} catch (e: any) {
  console.error("[Firebase Admin] Critical Firestore Init Error:", e.message);
  try {
    firestore = getFirestore();
  } catch {
    console.error("[Firebase Admin] Firestore fallback failed");
  }
}

// Self-seeding Admins and Nepal Payment Gateways
async function seedInitialData() {
  if (!firestore) {
    console.warn("[Firebase Admin] Skipping seeding: Firestore not initialized");
    return;
  }

  try {
    console.log(`[Firebase Admin] Testing connectivity to database: ${databaseId}...`);
    await firestore.collection("paymentSettings").limit(1).get();
    console.log("[Firebase Admin] Connectivity successful.");
  } catch (err: any) {
    if (err.message.includes("PERMISSION_DENIED")) {
      console.info("[Firebase Admin] DB connectivity restricted (Permission Denied). Environment variable fallbacks will be used.");
    } else {
      console.warn("[Firebase Admin] Connectivity test suppressed:", err.message);
    }
    return;
  }

  try {
    const adminEmails = ["nabinpaswan614@gmail.com"];

    for (const email of adminEmails) {
      await firestore.collection("admins").doc(email).set(
        { role: "super_admin", updatedAt: FieldValue.serverTimestamp() },
        { merge: true }
      );
    }

    // Seed Nepal payment methods if missing
    const nepalDefaults = [
      {
        id: "esewa",
        name: "eSewa",
        isActive: true,
        isProduction: process.env.ESEWA_ENV === "PRODUCTION",
        merchantId: process.env.ESEWA_PRODUCT_CODE || "",
        secretKey: process.env.ESEWA_SECRET_KEY || "",
        walletId: process.env.NEPAL_ESEWA_ID || "",
      },
      {
        id: "khalti",
        name: "Khalti",
        isActive: false,
        isProduction: process.env.KHALTI_ENV === "PRODUCTION",
        secretKey: process.env.KHALTI_SECRET_KEY || "",
        walletId: process.env.NEPAL_KHALTI_ID || "",
      },
      {
        id: "imepay",
        name: "IME Pay",
        isActive: false,
        walletId: process.env.NEPAL_IMEPAY_ID || "",
      },
      {
        id: "fonepay",
        name: "Fonepay / Bank",
        isActive: false,
        walletId: process.env.NEPAL_FONEPAY_ID || "",
      },
    ];

    for (const gw of nepalDefaults) {
      const ref = firestore.collection("paymentSettings").doc(gw.id);
      const snap = await ref.get();
      if (!snap.exists) {
        await ref.set({ ...gw, updatedAt: FieldValue.serverTimestamp() });
      }
    }

    // Ensure any removed legacy gateways stay deactivated
    for (const legacyId of ["cashfree", "zapupi", "razorpay", "transupi"]) {
      await firestore
        .collection("paymentSettings")
        .doc(legacyId)
        .delete()
        .catch(() => {});
    }
  } catch (err) {
    console.error("[Firebase Admin] Seeding failed:", err);
  }
}

seedInitialData();

async function startServer() {
  const serverApp = express();
  const PORT = 3000;

  serverApp.use(cors());

  serverApp.use("/api/*", (req, _res, next) => {
    console.log(`[API Request] ${req.method} ${req.path}`);
    next();
  });

  // Ensure uploads directory exists
  const uploadsDir = path.join(process.cwd(), "public", "uploads");
  if (!fs.existsSync(uploadsDir)) {
    try {
      fs.mkdirSync(uploadsDir, { recursive: true });
    } catch (e) {
      console.warn("[Uploads] Could not create public/uploads folder:", e);
    }
  }

  serverApp.use("/uploads", express.static(uploadsDir));
  serverApp.use("/public/uploads", express.static(uploadsDir));

  serverApp.use(
    express.json({
      limit: "50mb",
      verify: (req: any, _res, buf) => {
        req.rawBody = buf.toString();
      },
    })
  );
  serverApp.use(express.urlencoded({ limit: "50mb", extended: true }));

  // Uncompressed Original-Quality Image Upload Endpoint
  serverApp.post("/api/upload-image", async (req, res) => {
    try {
      const { imageBase64, filename } = req.body;
      if (!imageBase64) {
        return res.status(400).json({ error: "Missing image data" });
      }

      const imgbbKey =
        process.env.IMGBB_API_KEY ||
        process.env.IMAGEBB_API_KEY ||
        process.env.VITE_IMGBB_API_KEY;
      if (imgbbKey) {
        try {
          const rawBase64 = imageBase64.includes(",")
            ? imageBase64.split(",")[1]
            : imageBase64;
          const formData = new URLSearchParams();
          formData.append("image", rawBase64);

          const imgbbRes = await axios.post(
            `https://api.imgbb.com/1/upload?key=${imgbbKey}`,
            formData.toString(),
            {
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
              timeout: 30000,
            }
          );
          if (imgbbRes.data?.data?.url) {
            return res.json({ url: imgbbRes.data.data.url });
          }
        } catch (imgbbErr: any) {
          console.warn(
            "[Upload] ImgBB upload failed, saving to local static storage:",
            imgbbErr.message
          );
        }
      }

      let ext = "png";
      let base64Data = imageBase64;
      if (imageBase64.startsWith("data:")) {
        const match = imageBase64.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
        if (match) {
          ext = match[1] === "jpeg" ? "jpg" : match[1];
          base64Data = match[2];
        }
      } else if (filename && filename.includes(".")) {
        ext = filename.split(".").pop().toLowerCase();
      }

      const safeName = `match_${Date.now()}_${Math.random().toString(36).substring(2, 7)}.${ext}`;
      const filePath = path.join(uploadsDir, safeName);

      fs.writeFileSync(filePath, Buffer.from(base64Data, "base64"));
      return res.json({ url: `/uploads/${safeName}` });
    } catch (error: any) {
      console.error("[Upload] Error saving uncompressed image:", error.message);
      return res.status(500).json({ error: "Failed to upload image" });
    }
  });

  // =========================================================================
  // Nepal Payment Methods (Native NPR: eSewa, Khalti, IME Pay, Fonepay)
  // =========================================================================
  async function getNepalGatewayDoc(id: "esewa" | "khalti" | "imepay" | "fonepay") {
    try {
      if (firestore) {
        const snap = await firestore.collection("paymentSettings").doc(id).get();
        if (snap.exists) {
          return { id, ...snap.data() } as any;
        }
      }
    } catch {
      // Fallback below
    }
    try {
      const snap = await getDoc(doc(frontendFirestore, "paymentSettings", id));
      if (snap.exists()) {
        return { id, ...snap.data() } as any;
      }
    } catch {
      // Env var fallback below
    }
    return null;
  }

  function getServerBaseUrl(req: express.Request): string {
    const host = req.get("host");
    const protocol = (req.headers["x-forwarded-proto"] as string) || req.protocol || "https";
    return (process.env.APP_URL || `${protocol}://${host}`).replace(/\/$/, "");
  }

  async function processNepalPaymentCredit(
    orderId: string,
    userId: string,
    amountNpr: number,
    gateway: string,
    referenceId: string
  ) {
    if (!firestore) {
      throw new Error("Firestore Admin is not initialized for automated credit");
    }
    const transRef = firestore.collection("transactions").doc(orderId);
    const userRef = firestore.collection("users").doc(userId);

    return firestore.runTransaction(async (t: any) => {
      const transDoc = await t.get(transRef);
      if (transDoc.exists && transDoc.data()?.status === "completed") {
        return { alreadyProcessed: true };
      }

      t.set(
        transRef,
        {
          userId,
          type: "deposit",
          amount: amountNpr,
          currency: "NPR",
          status: "completed",
          title: `Deposit via ${gateway}`,
          gateway: gateway.toLowerCase(),
          paymentMethod: gateway,
          referenceId,
          orderId,
          updatedAt: FieldValue.serverTimestamp(),
          createdAt: transDoc.exists
            ? transDoc.data()?.createdAt
            : FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      t.update(userRef, {
        "wallet.deposit": FieldValue.increment(amountNpr),
        "stats.totalDeposited": FieldValue.increment(amountNpr),
      });

      return { alreadyProcessed: false };
    });
  }

  // Public Nepal Payment Config (NO secret keys exposed)
  serverApp.get("/api/nepal/config", async (_req, res) => {
    try {
      const [esewaDoc, khaltiDoc, imepayDoc, fonepayDoc] = await Promise.all([
        getNepalGatewayDoc("esewa"),
        getNepalGatewayDoc("khalti"),
        getNepalGatewayDoc("imepay"),
        getNepalGatewayDoc("fonepay"),
      ]);

      const esewaProductCode = esewaDoc?.merchantId || process.env.ESEWA_PRODUCT_CODE || "";
      const esewaSecretKey = esewaDoc?.secretKey || process.env.ESEWA_SECRET_KEY || "";
      const esewaGatewayReady = Boolean(esewaProductCode && esewaSecretKey);

      const khaltiSecretKey =
        khaltiDoc?.secretKey || khaltiDoc?.apiKey || process.env.KHALTI_SECRET_KEY || "";
      const khaltiGatewayReady = Boolean(khaltiSecretKey);

      res.json({
        success: true,
        currency: "NPR",
        methods: {
          esewa: {
            id: "esewa",
            name: "eSewa",
            mode: esewaGatewayReady ? "gateway" : "manual",
            gatewayReady: esewaGatewayReady,
            walletId: esewaDoc?.walletId || process.env.NEPAL_ESEWA_ID || "",
            accountName: esewaDoc?.accountName || "",
            qrImageUrl: esewaDoc?.qrImageUrl || "",
          },
          khalti: {
            id: "khalti",
            name: "Khalti",
            mode: khaltiGatewayReady ? "gateway" : "manual",
            gatewayReady: khaltiGatewayReady,
            walletId: khaltiDoc?.walletId || process.env.NEPAL_KHALTI_ID || "",
            accountName: khaltiDoc?.accountName || "",
            qrImageUrl: khaltiDoc?.qrImageUrl || "",
          },
          imepay: {
            id: "imepay",
            name: "IME Pay",
            mode: "manual",
            gatewayReady: false,
            walletId: imepayDoc?.walletId || process.env.NEPAL_IMEPAY_ID || "",
            accountName: imepayDoc?.accountName || "",
            qrImageUrl: imepayDoc?.qrImageUrl || "",
          },
          fonepay: {
            id: "fonepay",
            name: "Fonepay / Bank",
            mode: "manual",
            gatewayReady: false,
            walletId: fonepayDoc?.walletId || process.env.NEPAL_FONEPAY_ID || "",
            accountName: fonepayDoc?.accountName || "",
            qrImageUrl: fonepayDoc?.qrImageUrl || "",
          },
        },
      });
    } catch (error: any) {
      console.error("[Nepal Config] Error:", error.message);
      res.status(500).json({ success: false, error: "Failed to load Nepal payment configuration" });
    }
  });

  // eSewa ePay v2 Order Creation (Native NPR)
  serverApp.post("/api/nepal/esewa/create-order", async (req, res) => {
    try {
      const amount = Number(req.body?.amount);
      const userId = String(req.body?.userId || "").trim();

      if (!userId || !Number.isFinite(amount) || amount < 10 || amount > 50000) {
        return res.status(400).json({
          success: false,
          error: "Valid userId and amount between NPR 10 and NPR 50,000 are required.",
        });
      }

      const esewaDoc = await getNepalGatewayDoc("esewa");
      const productCode = esewaDoc?.merchantId || process.env.ESEWA_PRODUCT_CODE || "";
      const secretKey = esewaDoc?.secretKey || process.env.ESEWA_SECRET_KEY || "";
      const isProd = esewaDoc?.isProduction ?? process.env.ESEWA_ENV === "PRODUCTION";

      if (!productCode || !secretKey) {
        return res.status(400).json({
          success: false,
          code: "NOT_CONFIGURED",
          error: "eSewa gateway API keys are not configured. Please use direct eSewa transfer.",
        });
      }

      const amountNpr = (Math.round(amount * 100) / 100).toFixed(2);
      const transactionUuid = `ESW_${userId.slice(0, 12)}_${Date.now()}`;
      const baseUrl = getServerBaseUrl(req);
      const formUrl = isProd
        ? "https://epay.esewa.com.np/api/epay/main/v2/form"
        : "https://rc-epay.esewa.com.np/api/epay/main/v2/form";

      const signedFieldNames = "total_amount,transaction_uuid,product_code";
      const signPayload = `total_amount=${amountNpr},transaction_uuid=${transactionUuid},product_code=${productCode}`;
      const signature = crypto
        .createHmac("sha256", secretKey)
        .update(signPayload)
        .digest("base64");

      if (firestore) {
        try {
          await firestore.collection("transactions").doc(transactionUuid).set({
            userId,
            type: "deposit",
            amount: Number(amountNpr),
            currency: "NPR",
            status: "pending",
            title: "Deposit via eSewa",
            gateway: "esewa",
            paymentMethod: "eSewa",
            orderId: transactionUuid,
            createdAt: FieldValue.serverTimestamp(),
          });
        } catch (err: any) {
          console.warn("[eSewa] Could not pre-create pending transaction:", err.message);
        }
      }

      res.json({
        success: true,
        order_id: transactionUuid,
        amount: Number(amountNpr),
        currency: "NPR",
        formUrl,
        fields: {
          amount: amountNpr,
          tax_amount: "0",
          total_amount: amountNpr,
          transaction_uuid: transactionUuid,
          product_code: productCode,
          product_service_charge: "0",
          product_delivery_charge: "0",
          success_url: `${baseUrl}/api/nepal/esewa/callback`,
          failure_url: `${baseUrl}/wallet?payment=failed&gateway=esewa&order_id=${encodeURIComponent(transactionUuid)}`,
          signed_field_names: signedFieldNames,
          signature,
        },
      });
    } catch (error: any) {
      console.error("[eSewa Create Order] Error:", error.message);
      res.status(500).json({ success: false, error: "Failed to initiate eSewa payment" });
    }
  });

  // eSewa Callback Verification
  serverApp.get("/api/nepal/esewa/callback", async (req, res) => {
    const baseUrl = getServerBaseUrl(req);
    try {
      const encodedData = String(req.query?.data || "");
      if (!encodedData) {
        return res.redirect(`${baseUrl}/wallet?payment=failed&gateway=esewa`);
      }

      const decoded = JSON.parse(Buffer.from(encodedData, "base64").toString("utf8"));
      const esewaDoc = await getNepalGatewayDoc("esewa");
      const productCode = esewaDoc?.merchantId || process.env.ESEWA_PRODUCT_CODE || "";
      const secretKey = esewaDoc?.secretKey || process.env.ESEWA_SECRET_KEY || "";
      const isProd = esewaDoc?.isProduction ?? process.env.ESEWA_ENV === "PRODUCTION";

      if (!productCode || !secretKey || !decoded.transaction_uuid || !decoded.total_amount) {
        return res.redirect(`${baseUrl}/wallet?payment=failed&gateway=esewa`);
      }

      const signedFields = String(decoded.signed_field_names || "")
        .split(",")
        .filter(Boolean);
      const message = signedFields.map((f) => `${f}=${decoded[f]}`).join(",");
      const expectedSig = crypto
        .createHmac("sha256", secretKey)
        .update(message)
        .digest("base64");

      if (decoded.signature !== expectedSig || decoded.status !== "COMPLETE") {
        return res.redirect(
          `${baseUrl}/wallet?payment=failed&gateway=esewa&order_id=${encodeURIComponent(decoded.transaction_uuid)}`
        );
      }

      const statusBase = isProd ? "https://esewa.com.np" : "https://rc.esewa.com.np";
      const totalAmountClean = String(decoded.total_amount).replace(/,/g, "");
      const statusRes = await axios.get(
        `${statusBase}/api/epay/transaction/status/?product_code=${encodeURIComponent(productCode)}&total_amount=${encodeURIComponent(totalAmountClean)}&transaction_uuid=${encodeURIComponent(decoded.transaction_uuid)}`,
        { timeout: 10000 }
      );

      if (statusRes.data?.status !== "COMPLETE") {
        return res.redirect(
          `${baseUrl}/wallet?payment=failed&gateway=esewa&order_id=${encodeURIComponent(decoded.transaction_uuid)}`
        );
      }

      const amountNpr = Number(totalAmountClean);

      let userId = "";
      if (firestore) {
        const pendingDoc = await firestore
          .collection("transactions")
          .doc(decoded.transaction_uuid)
          .get();
        if (pendingDoc.exists) {
          userId = pendingDoc.data()?.userId || "";
        }
      }

      if (userId) {
        await processNepalPaymentCredit(
          decoded.transaction_uuid,
          userId,
          amountNpr,
          "eSewa",
          decoded.transaction_code || decoded.transaction_uuid
        );
      }

      return res.redirect(
        `${baseUrl}/wallet?payment=success&gateway=esewa&order_id=${encodeURIComponent(decoded.transaction_uuid)}`
      );
    } catch (error: any) {
      console.error("[eSewa Callback] Error:", error.message);
      return res.redirect(`${baseUrl}/wallet?payment=failed&gateway=esewa`);
    }
  });

  // Khalti ePayment API v2 Order Creation (Native NPR)
  serverApp.post("/api/nepal/khalti/create-order", async (req, res) => {
    try {
      const amount = Number(req.body?.amount);
      const userId = String(req.body?.userId || "").trim();
      const customerName = String(req.body?.name || "Khel Galli Player").slice(0, 80);
      const customerPhone = String(req.body?.phone || "")
        .replace(/[^\d]/g, "")
        .slice(-10);

      if (!userId || !Number.isFinite(amount) || amount < 10 || amount > 50000) {
        return res.status(400).json({
          success: false,
          error: "Valid userId and amount between NPR 10 and NPR 50,000 are required.",
        });
      }

      const khaltiDoc = await getNepalGatewayDoc("khalti");
      const secretKey =
        khaltiDoc?.secretKey || khaltiDoc?.apiKey || process.env.KHALTI_SECRET_KEY || "";
      const isProd = khaltiDoc?.isProduction ?? process.env.KHALTI_ENV === "PRODUCTION";

      if (!secretKey) {
        return res.status(400).json({
          success: false,
          code: "NOT_CONFIGURED",
          error: "Khalti gateway API key is not configured. Please use direct Khalti transfer.",
        });
      }

      const amountNpr = Math.round(amount * 100) / 100;
      const amountPaisa = Math.round(amountNpr * 100);
      const orderId = `KHL_${userId.slice(0, 12)}_${Date.now()}`;
      const baseUrl = getServerBaseUrl(req);
      const khaltiBase = isProd ? "https://khalti.com" : "https://a.khalti.com";

      const khaltiPayload: any = {
        return_url: `${baseUrl}/api/nepal/khalti/callback`,
        website_url: baseUrl,
        amount: amountPaisa,
        purchase_order_id: orderId,
        purchase_order_name: `Khel Galli Wallet Top-up (NPR ${amountNpr})`,
        customer_info: {
          name: customerName,
          ...(customerPhone.length === 10 ? { phone: customerPhone } : {}),
        },
      };

      const khaltiRes = await axios.post(
        `${khaltiBase}/api/v2/epayment/initiate/`,
        khaltiPayload,
        {
          headers: {
            Authorization: `Key ${secretKey}`,
            "Content-Type": "application/json",
          },
          timeout: 15000,
        }
      );

      const { pidx, payment_url } = khaltiRes.data || {};
      if (!pidx || !payment_url) {
        return res.status(502).json({
          success: false,
          error: "Invalid response from Khalti gateway",
        });
      }

      if (firestore) {
        try {
          await firestore.collection("transactions").doc(orderId).set({
            userId,
            type: "deposit",
            amount: amountNpr,
            currency: "NPR",
            status: "pending",
            title: "Deposit via Khalti",
            gateway: "khalti",
            paymentMethod: "Khalti",
            orderId,
            referenceId: pidx,
            createdAt: FieldValue.serverTimestamp(),
          });
        } catch (err: any) {
          console.warn("[Khalti] Could not pre-create pending transaction:", err.message);
        }
      }

      res.json({
        success: true,
        order_id: orderId,
        pidx,
        payment_url,
        amount: amountNpr,
        currency: "NPR",
      });
    } catch (error: any) {
      const detail = error.response?.data?.detail || error.message;
      console.error("[Khalti Create Order] Error:", detail);
      res.status(502).json({ success: false, error: `Khalti initiation failed: ${detail}` });
    }
  });

  // Khalti Callback Verification
  serverApp.get("/api/nepal/khalti/callback", async (req, res) => {
    const baseUrl = getServerBaseUrl(req);
    try {
      const pidx = String(req.query?.pidx || "");
      const orderId = String(req.query?.purchase_order_id || "");
      if (!pidx || !orderId) {
        return res.redirect(`${baseUrl}/wallet?payment=failed&gateway=khalti`);
      }

      const khaltiDoc = await getNepalGatewayDoc("khalti");
      const secretKey =
        khaltiDoc?.secretKey || khaltiDoc?.apiKey || process.env.KHALTI_SECRET_KEY || "";
      const isProd = khaltiDoc?.isProduction ?? process.env.KHALTI_ENV === "PRODUCTION";

      if (!secretKey) {
        return res.redirect(
          `${baseUrl}/wallet?payment=failed&gateway=khalti&order_id=${encodeURIComponent(orderId)}`
        );
      }

      const khaltiBase = isProd ? "https://khalti.com" : "https://a.khalti.com";
      const lookupRes = await axios.post(
        `${khaltiBase}/api/v2/epayment/lookup/`,
        { pidx },
        {
          headers: {
            Authorization: `Key ${secretKey}`,
            "Content-Type": "application/json",
          },
          timeout: 15000,
        }
      );

      if (lookupRes.data?.status !== "Completed") {
        return res.redirect(
          `${baseUrl}/wallet?payment=failed&gateway=khalti&order_id=${encodeURIComponent(orderId)}`
        );
      }

      const amountNpr = Number(lookupRes.data.total_amount || 0) / 100;

      let userId = "";
      if (firestore) {
        const pendingDoc = await firestore.collection("transactions").doc(orderId).get();
        if (pendingDoc.exists) {
          userId = pendingDoc.data()?.userId || "";
        }
      }

      if (userId) {
        await processNepalPaymentCredit(
          orderId,
          userId,
          amountNpr,
          "Khalti",
          lookupRes.data?.transaction_id || pidx
        );
      }

      return res.redirect(
        `${baseUrl}/wallet?payment=success&gateway=khalti&order_id=${encodeURIComponent(orderId)}`
      );
    } catch (error: any) {
      console.error("[Khalti Callback] Error:", error.message);
      return res.redirect(`${baseUrl}/wallet?payment=failed&gateway=khalti`);
    }
  });

  // API Catch-all for undefined routes
  serverApp.all("/api/*", (req, res) => {
    res.status(404).json({
      success: false,
      error: `API route ${req.method} ${req.originalUrl} not found`,
    });
  });

  // Global error handler for API routes
  serverApp.use(
    (err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (req.path.startsWith("/api/")) {
        console.error(`[API Error] ${req.method} ${req.path}:`, err);
        return res.status(500).json({
          success: false,
          error: "Internal Server Error",
          message: err.message,
        });
      }
      next(err);
    }
  );

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    serverApp.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    serverApp.use(express.static(distPath));
    serverApp.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  serverApp.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
