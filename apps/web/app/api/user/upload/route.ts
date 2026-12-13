import { NextResponse } from "next/server";
import { connectDB } from "@/server/db/connect";
import { User } from "@/server/db/models/User";
import { getAuthSession } from "@/lib/auth";
import { uploadImageToCloudinary } from "@/server/utils/cloudinary";

export const runtime = "nodejs";

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const DATA_IMAGE_REGEX = /^data:image\/(jpeg|jpg|png|webp|gif);base64,([A-Za-z0-9+/=]+)$/;

export async function POST(req: Request) {
  try {
    const session = await getAuthSession();
    const userId = (session?.user as any)?.id;
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const base64Image = body?.base64Image;

    if (typeof base64Image !== "string" || !base64Image) {
      return NextResponse.json({ error: "No image provided" }, { status: 400 });
    }

    let formattedPayload = base64Image.trim();
    if (!formattedPayload.startsWith("data:")) {
      // Normalize legacy raw base64 client payload only if strictly valid base64 chars
      if (!/^[A-Za-z0-9+/=]+$/.test(formattedPayload)) {
        return NextResponse.json({ error: "Invalid image payload format" }, { status: 400 });
      }
      formattedPayload = `data:image/jpeg;base64,${formattedPayload}`;
    }

    const match = formattedPayload.match(DATA_IMAGE_REGEX);
    if (!match) {
      return NextResponse.json(
        { error: "Only base64-encoded JPEG, PNG, WEBP, or GIF images are permitted" },
        { status: 400 }
      );
    }

    const decodedBytes = Buffer.from(match[2], "base64").byteLength;
    if (decodedBytes === 0 || decodedBytes > MAX_AVATAR_BYTES) {
      return NextResponse.json(
        { error: "Avatar image must be between 1 byte and 5 MB" },
        { status: 413 }
      );
    }

    await connectDB();
    const user = await User.findById(userId);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const secureUrl = await uploadImageToCloudinary(formattedPayload, "lifeos_avatars");
    user.avatar = secureUrl;
    await user.save();

    return NextResponse.json({ success: true, url: secureUrl });
  } catch (error: any) {
    console.error("Avatar upload error:", error);
    return NextResponse.json({ error: "Failed to upload avatar" }, { status: 500 });
  }
}
