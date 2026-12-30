// A stand-in for the OpenAI API, used only by the E2E suite.
//
// The app reaches OpenAI through the official SDK, which honours
// OPENAI_BASE_URL. Pointing that here keeps test runs deterministic, free, and
// off the network: no ministry data, real or fake, leaves the machine. Every
// reply is labelled as a fixture so it can never be mistaken for a real
// assessment if it is ever seen outside a test.
//
// It answers the two endpoints the app uses:
//   POST /v1/chat/completions  reviewer summary, Voice Alignment synthesis
//   POST /v1/responses         reputation web search, PDF document analysis
//
// A test can also make one kind of request go unanswered, to show that the app
// gives up on it in time:
//   POST /control/stall  {"endpoint": "responses.search"}  stop answering it
//   POST /control/reset                                     answer everything
// and can choose the Voice Alignment status the next syntheses report:
//   POST /control/alignment {"status": "misaligned"}        until reset
// A stalled call is recorded with `stalled: true`, and `abandoned: true` once
// the app closes the connection.

import { createServer } from "node:http";

const port = Number(process.env.MOCK_OPENAI_PORT ?? 3199);
const FIXTURE = "E2E fixture, not a real assessment.";

const reviewerSummary = {
  executive_summary: `${FIXTURE} The ministry answered every question.`,
  top_strengths: ["Clear statement of faith (fixture)"],
  top_risks: ["Small board (fixture)"],
  leadership_integrity: { assessment: FIXTURE, confidence: "medium" },
  doctrine: { assessment: FIXTURE, confidence: "medium" },
  governance: { assessment: FIXTURE, confidence: "medium" },
  financial_stewardship: { assessment: FIXTURE, confidence: "medium" },
  fruit: { assessment: FIXTURE, confidence: "medium" },
  follow_up_questions: ["How is the board recruited? (fixture)"],
  recommendation: "advance",
};

const voiceAlignment = {
  alignment_insight: FIXTURE,
  alignment_status: "aligned",
  internal_summary: {
    concerns: [],
    strengths: ["Consistent character (fixture)"],
    themes: ["Servant leadership (fixture)"],
  },
  external_summary: {
    concerns: [],
    strengths: ["Trusted locally (fixture)"],
    themes: ["Faithful presence (fixture)"],
  },
  follow_up_questions: [],
};

// One answer for both web searches: news, and ECFA accreditation.
const reputation = {
  ecfa_found: false,
  concerns_found: false,
  concern_summary: `${FIXTURE} No concerns found.`,
  watchdog_listed: false,
  watchdog_notes: FIXTURE,
  sources: [],
};

const documentAnalysis = {
  concerns: [],
  summary: FIXTURE,
  gospel_clear: true,
  scripture_position: "Inerrant",
  board_independence_clear: true,
  conflict_of_interest_mentioned: true,
  removal_process_defined: true,
  total_revenue: 250000,
  total_expenses: 240000,
  program_expenses: 200000,
  management_expenses: 25000,
  fundraising_expenses: 15000,
  program_ratio: 0.83,
  executive_compensation: 60000,
  year: 2025,
};

const calls = [];
const stalled = new Set();
const ALIGNMENT_STATUSES = new Set([
  "aligned",
  "partially_aligned",
  "misaligned",
  "insufficient_data",
]);
let alignmentStatus = voiceAlignment.alignment_status;

function chatCompletion(body) {
  const prompt = JSON.stringify(body.messages ?? "");
  // The reviewer summary's prompt asks for an executive_summary, and also
  // carries the Voice Alignment synthesis (with its alignment_status) as
  // evidence, so it is recognised first.
  const payload =
    !prompt.includes("executive_summary") && prompt.includes("alignment_status")
      ? { ...voiceAlignment, alignment_status: alignmentStatus }
      : reviewerSummary;

  return {
    id: `chatcmpl-e2e-${calls.length}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: body.model ?? "e2e-fixture",
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        logprobs: null,
        message: {
          role: "assistant",
          content: JSON.stringify(payload),
          refusal: null,
        },
      },
    ],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}

function response(body) {
  const isDocument = Array.isArray(body.input);
  const text = JSON.stringify(isDocument ? documentAnalysis : reputation);

  return {
    id: `resp-e2e-${calls.length}`,
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    model: body.model ?? "e2e-fixture",
    status: "completed",
    output: [
      {
        type: "message",
        id: `msg-e2e-${calls.length}`,
        status: "completed",
        role: "assistant",
        content: [{ type: "output_text", text, annotations: [] }],
      },
    ],
    output_text: text,
    usage: { input_tokens: 0, output_tokens: 0, total_tokens: 0 },
  };
}

const server = createServer((request, reply) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    const send = (status, value) => {
      reply.writeHead(status, { "content-type": "application/json" });
      reply.end(JSON.stringify(value));
    };

    if (request.method === "GET" && request.url === "/health") {
      return send(200, { ok: true });
    }

    // Lets a test confirm which AI features actually ran.
    if (request.method === "GET" && request.url === "/calls") {
      return send(200, calls);
    }

    let body = {};
    try {
      body = chunks.length
        ? JSON.parse(Buffer.concat(chunks).toString("utf8"))
        : {};
    } catch {
      return send(400, { error: { message: "Invalid JSON." } });
    }

    if (request.method === "POST" && request.url === "/control/stall") {
      stalled.add(body.endpoint);
      return send(200, { stalled: [...stalled] });
    }

    if (request.method === "POST" && request.url === "/control/reset") {
      stalled.clear();
      alignmentStatus = voiceAlignment.alignment_status;
      return send(200, { stalled: [] });
    }

    if (request.method === "POST" && request.url === "/control/alignment") {
      if (!ALIGNMENT_STATUSES.has(body.status)) {
        return send(400, { error: { message: "Unknown alignment status." } });
      }
      alignmentStatus = body.status;
      return send(200, { alignment_status: alignmentStatus });
    }

    // Holds the request open without answering until the app gives up on it.
    const stall = (endpoint) => {
      if (!stalled.has(endpoint)) {
        return false;
      }

      const call = { endpoint, at: new Date().toISOString(), stalled: true };
      calls.push(call);
      reply.on("close", () => {
        call.abandoned = true;
      });
      return true;
    };

    if (request.method === "POST" && request.url === "/v1/chat/completions") {
      if (stall("chat.completions")) return;
      calls.push({
        endpoint: "chat.completions",
        at: new Date().toISOString(),
      });
      return send(200, chatCompletion(body));
    }

    if (request.method === "POST" && request.url === "/v1/responses") {
      const endpoint = Array.isArray(body.input)
        ? "responses.document"
        : "responses.search";
      if (stall(endpoint)) return;
      calls.push({ endpoint, at: new Date().toISOString() });
      return send(200, response(body));
    }

    return send(404, {
      error: { message: `No fixture for ${request.method} ${request.url}` },
    });
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`mock OpenAI listening on http://127.0.0.1:${port}`);
});
