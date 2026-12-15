/**
 * Outgoing email. It sends through Resend when RESEND_API_KEY and MAIL_FROM are set.
 * Outside production, MAIL_LOG=1 prints each message to the server log instead, for local testing.
 * With neither, mail is off and sign-up creates the account at once, as it did before verification existed.
 */
const devLog = () => process.env.NODE_ENV !== "production" && process.env.MAIL_LOG === "1";

export const mailConfigured = () => (!!process.env.RESEND_API_KEY && !!process.env.MAIL_FROM) || devLog();

export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  if (devLog()) {
    console.log(`[mail] to=${to} subject=${subject}\n${text}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.MAIL_FROM, to, subject, text }),
  });
  if (!res.ok) throw new Error(`mail provider answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
