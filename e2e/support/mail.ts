import { expect } from "@playwright/test";

/**
 * The local stack's mail catcher (Mailpit), so `supabase start` must not
 * exclude it. Nothing here leaves this machine.
 */
const MAILPIT = process.env.E2E_MAILPIT_URL ?? "http://127.0.0.1:54324";

type Summary = { ID: string; Subject: string; To: { Address: string }[] };

export async function messagesFor(email: string) {
  const response = await fetch(`${MAILPIT}/api/v1/messages?limit=50`);
  expect(
    response.ok,
    "Mailpit is reachable (do not exclude it from supabase start)",
  ).toBe(true);
  const { messages } = (await response.json()) as { messages: Summary[] };

  return messages.filter((message) =>
    message.To.some((to) => to.Address.toLowerCase() === email.toLowerCase()),
  );
}

/** The link in the newest email to `email`, waiting for it to arrive. */
export async function emailedLinkFor(email: string, subject = /./) {
  const deadline = Date.now() + 20_000;

  while (Date.now() < deadline) {
    const message = (await messagesFor(email)).find((item) =>
      subject.test(item.Subject),
    );

    if (message) {
      const full = (await (
        await fetch(`${MAILPIT}/api/v1/message/${message.ID}`)
      ).json()) as { HTML: string; Text: string };
      const href =
        /href="([^"]*verify[^"]*)"/.exec(full.HTML)?.[1] ??
        /(https?:\/\/\S*verify\S*)/.exec(full.Text)?.[1];
      expect(href, "the email carries a link").toBeTruthy();

      return href!.replace(/&amp;/g, "&");
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`No email reached ${email}`);
}
