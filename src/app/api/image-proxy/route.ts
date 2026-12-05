import { NextResponse } from "next/server";

export const maxDuration = 60;

const ALLOWED_ORIGIN = "https://image.pollinations.ai";

export async function GET(request: Request) {
  // Parse request URL outside try/catch so Next.js 16 cacheComponents bailout propagates cleanly.
  const { searchParams } = new URL(request.url);
  const targetUrl = searchParams.get("url");

  try {
    if (!targetUrl) {
      return NextResponse.json(
        { error: "Missing url query parameter." },
        { status: 400 }
      );
    }

    let parsedTarget: URL;
    try {
      parsedTarget = new URL(targetUrl);
    } catch {
      return NextResponse.json({ error: "Invalid URL." }, { status: 400 });
    }

    if (
      parsedTarget.origin !== ALLOWED_ORIGIN ||
      !parsedTarget.pathname.startsWith("/prompt/")
    ) {
      return NextResponse.json(
        { error: "Only Pollinations AI image URLs are allowed." },
        { status: 403 }
      );
    }

    const upstream = await fetch(parsedTarget.toString(), {
      headers: {
        Accept: "image/*,*/*;q=0.8",
      },
      cache: "force-cache",
    });

    if (!upstream.ok) {
      return NextResponse.json(
        { error: `Image upstream returned status ${upstream.status}.` },
        { status: upstream.status }
      );
    }

    const contentType =
      upstream.headers.get("content-type") ?? "image/jpeg";
    const buffer = await upstream.arrayBuffer();

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=86400",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch (err) {
    console.error("[/api/image-proxy] Error:", err);
    return NextResponse.json(
      { error: "Failed to load image from Pollinations AI." },
      { status: 502 }
    );
  }
}
