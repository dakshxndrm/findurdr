import crypto from "node:crypto";

export interface DocumentUploadInput {
  fileName: string;
  mimeType: string;
  bytes: Buffer;
  patientEmail: string;
  doctorEmail?: string | null;
  appointmentId: string;
}

export interface DocumentStorageResult {
  storageProvider: "google_drive" | "staged_db";
  driveFileId: string | null;
  driveWebViewLink: string | null;
  fileDataBase64: string | null;
}

interface GoogleServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export const MAX_HEALTH_DOCUMENT_BYTES = 4 * 1024 * 1024; // 4 MB cap
const ALLOWED_DOCUMENT_MIMES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

export function validateHealthDocumentUpload(
  mimeType: string,
  sizeBytes: number
): string | null {
  if (sizeBytes <= 0) {
    return "Please select a health file to upload.";
  }
  if (sizeBytes > MAX_HEALTH_DOCUMENT_BYTES) {
    return "File exceeds the 4 MB upload limit.";
  }
  const normalized = (mimeType || "").toLowerCase().split(";")[0].trim();
  if (!ALLOWED_DOCUMENT_MIMES.has(normalized)) {
    return "Supported formats: PDF, JPG, PNG, WEBP, DOC/DOCX, or TXT.";
  }
  return null;
}

export function isGoogleDriveConfigured(): boolean {
  return Boolean(process.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON?.trim());
}

async function getGoogleDriveAccessToken(): Promise<string | null> {
  const raw = process.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;

  let creds: GoogleServiceAccount;
  try {
    creds = JSON.parse(raw) as GoogleServiceAccount;
  } catch {
    return null;
  }
  if (!creds.client_email || !creds.private_key) return null;

  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const claimSet = Buffer.from(
    JSON.stringify({
      iss: creds.client_email,
      scope: "https://www.googleapis.com/auth/drive.file",
      aud: creds.token_uri || "https://oauth2.googleapis.com/token",
      exp: now + 3600,
      iat: now,
    })
  ).toString("base64url");

  const signingInput = `${header}.${claimSet}`;
  const signature = crypto
    .createSign("RSA-SHA256")
    .update(signingInput)
    .sign(creds.private_key, "base64url");
  const jwt = `${signingInput}.${signature}`;

  const tokenResp = await fetch(creds.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });

  if (!tokenResp.ok) return null;
  const json = (await tokenResp.json()) as { access_token?: string };
  return json.access_token ?? null;
}

async function grantDrivePermission(
  accessToken: string,
  fileId: string,
  emailAddress: string,
  role: "writer" | "reader"
): Promise<void> {
  await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?sendNotificationEmail=false`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        type: "user",
        role,
        emailAddress,
      }),
    }
  ).catch(() => undefined);
}

/**
 * Uploads to Google Drive when service-account credentials are configured.
 * Falls back transparently to database staging when Google Drive keys are unset.
 */
export async function storeHealthDocument(
  input: DocumentUploadInput
): Promise<DocumentStorageResult> {
  const accessToken = await getGoogleDriveAccessToken();
  if (!accessToken) {
    return {
      storageProvider: "staged_db",
      driveFileId: null,
      driveWebViewLink: null,
      fileDataBase64: input.bytes.toString("base64"),
    };
  }

  const boundary = `findurdr-${crypto.randomUUID()}`;
  const metadata: Record<string, unknown> = {
    name: `${input.appointmentId}_${input.fileName}`,
    description: `FindUrDr patient health document for appointment ${input.appointmentId}`,
  };
  if (process.env.GOOGLE_DRIVE_FOLDER_ID?.trim()) {
    metadata.parents = [process.env.GOOGLE_DRIVE_FOLDER_ID.trim()];
  }

  const prefix = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
      metadata
    )}\r\n--${boundary}\r\nContent-Type: ${input.mimeType}\r\n\r\n`,
    "utf8"
  );
  const suffix = Buffer.from(`\r\n--${boundary}--`, "utf8");
  const body = Buffer.concat([prefix, input.bytes, suffix]);

  const uploadResp = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body,
    }
  );

  if (!uploadResp.ok) {
    // Graceful fallback so patient care workflow does not block if Drive quota/API hiccups
    return {
      storageProvider: "staged_db",
      driveFileId: null,
      driveWebViewLink: null,
      fileDataBase64: input.bytes.toString("base64"),
    };
  }

  const uploaded = (await uploadResp.json()) as { id?: string; webViewLink?: string };
  if (!uploaded.id) {
    return {
      storageProvider: "staged_db",
      driveFileId: null,
      driveWebViewLink: null,
      fileDataBase64: input.bytes.toString("base64"),
    };
  }

  // Enforce role alignment on Google Drive too:
  // Patient gets writer (view + edit), Doctor gets strict reader (read-only).
  if (input.patientEmail.includes("@") && !input.patientEmail.endsWith(".local")) {
    await grantDrivePermission(accessToken, uploaded.id, input.patientEmail, "writer");
  }
  if (input.doctorEmail && input.doctorEmail.includes("@")) {
    await grantDrivePermission(accessToken, uploaded.id, input.doctorEmail, "reader");
  }

  return {
    storageProvider: "google_drive",
    driveFileId: uploaded.id,
    driveWebViewLink:
      uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
    fileDataBase64: null,
  };
}

export async function deleteFromGoogleDrive(driveFileId: string | null): Promise<void> {
  if (!driveFileId) return;
  const accessToken = await getGoogleDriveAccessToken();
  if (!accessToken) return;
  await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => undefined);
}

export async function downloadFromGoogleDrive(driveFileId: string): Promise<Buffer | null> {
  const accessToken = await getGoogleDriveAccessToken();
  if (!accessToken) return null;
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!resp.ok) return null;
  return Buffer.from(await resp.arrayBuffer());
}
