import { NextResponse } from "next/server";

import { runStaffRoute } from "@/lib/staff-route";
import { readBoardAnswers } from "@/lib/voice-alignment";

/** Opens the board members' own answers. A POST, because it is recorded. */
export async function POST(
  _request: Request,
  { params }: { params: { id: string } },
) {
  return runStaffRoute("The answers could not be opened.", async () =>
    NextResponse.json({ answers: await readBoardAnswers(params.id) }),
  );
}
