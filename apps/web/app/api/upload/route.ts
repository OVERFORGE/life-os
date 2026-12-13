import { NextResponse } from "next/server";
import { getAuthSession } from "@/lib/auth";
import { v2 as cloudinary } from "cloudinary";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export const runtime = "nodejs";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const DATA_IMAGE_REGEX = /^data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=]+)$/;
const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const ALLOWED_UPLOAD_FOLDERS = new Set([
  "life-os-uploads",
  "gym-routine-notes",
  "gym-live-session",
  "lifeos_nutrition",
]);

export async function POST(req: Request) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const contentType = req.headers.get("content-type") || "";
    let requestedFolder = "life-os-uploads";
    let uploadDataUri: string | null = null;

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData().catch(() => null);
      if (!formData) {
        return NextResponse.json({ error: "Invalid multipart form data" }, { status: 400 });
      }
      const folderField = formData.get("folder");
      if (typeof folderField === "string" && folderField.trim()) {
        requestedFolder = folderField.trim();
      }
      if (!ALLOWED_UPLOAD_FOLDERS.has(requestedFolder)) {
        return NextResponse.json({ error: "Invalid upload folder" }, { status: 400 });
      }

      const filePart = formData.get("file");
      if (!filePart || typeof filePart === "string") {
        return NextResponse.json({ error: "No binary file provided" }, { status: 400 });
      }
      const mimeType = (filePart.type || "image/jpeg").toLowerCase();
      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        return NextResponse.json(
          { error: "Only jpeg, png, webp, and gif images are allowed" },
          { status: 400 }
        );
      }

      const arrayBuf = await filePart.arrayBuffer();
      if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > MAX_IMAGE_BYTES) {
        return NextResponse.json(
          { error: "Image payload must be between 1 byte and 5 MB" },
          { status: 413 }
        );
      }

      const b64 = Buffer.from(arrayBuf).toString("base64");
      uploadDataUri = `data:${mimeType};base64,${b64}`;
    } else {
      const body = await req.json().catch(() => null);
      const file = body?.file;
      if (typeof body?.folder === "string" && body.folder.trim()) {
        requestedFolder = body.folder.trim();
      }

      if (typeof file !== "string" || !file) {
        return NextResponse.json({ error: "No file provided" }, { status: 400 });
      }

      if (!ALLOWED_UPLOAD_FOLDERS.has(requestedFolder)) {
        return NextResponse.json({ error: "Invalid upload folder" }, { status: 400 });
      }

      const trimmedFile = file.trim();
      const match = trimmedFile.match(DATA_IMAGE_REGEX);
      if (!match) {
        return NextResponse.json(
          { error: "Only base64-encoded image data URIs (jpeg, png, webp, gif) are allowed" },
          { status: 400 }
        );
      }

      const byteLength = Buffer.from(match[2], "base64").byteLength;
      if (byteLength === 0 || byteLength > MAX_IMAGE_BYTES) {
        return NextResponse.json(
          { error: "Image payload must be between 1 byte and 5 MB" },
          { status: 413 }
        );
      }
      uploadDataUri = trimmedFile;
    }

    const uploadResponse = await cloudinary.uploader.upload(uploadDataUri, {
      folder: requestedFolder,
      resource_type: "image",
    });

    return NextResponse.json({
      success: true,
      url: uploadResponse.secure_url,
    });
  } catch (error: any) {
    console.error("Upload Error:", error);
    return NextResponse.json({ error: error.message || "Upload failed" }, { status: 500 });
  }
}
