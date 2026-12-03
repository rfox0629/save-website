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

const reputation = {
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

function chatCompletion(body) {
  const prompt = JSON.stringify(body.messages ?? "");
  const payload = prompt.includes("alignment_status") ? voiceAlignment : reviewerSummary;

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
        message: { role: "assistant", content: JSON.stringify(payload), refusal: null },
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
      body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
    } catch {
      return send(400, { error: { message: "Invalid JSON." } });
    }

    if (request.method === "POST" && request.url === "/v1/chat/completions") {
      calls.push({ endpoint: "chat.completions", at: new Date().toISOString() });
      return send(200, chatCompletion(body));
    }

    if (request.method === "POST" && request.url === "/v1/responses") {
      calls.push({
        endpoint: Array.isArray(body.input) ? "responses.document" : "responses.search",
        at: new Date().toISOString(),
      });
      return send(200, response(body));
    }

    return send(404, { error: { message: `No fixture for ${request.method} ${request.url}` } });
  });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`mock OpenAI listening on http://127.0.0.1:${port}`);
});
