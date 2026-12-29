import { NextResponse } from "next/server";
import { loadNewsroomFeed } from "@/lib/newsroom/feed";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const feed = await loadNewsroomFeed();
    return NextResponse.json(feed);
  } catch (error) {
    console.error("Newsroom feed failed:", error);
    return NextResponse.json({ error: "Failed to load the newsroom" }, { status: 500 });
  }
}
