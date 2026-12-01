import nodemailer from "npm:nodemailer@6.10.1";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const body = await request.json().catch(() => null);
  const lease = body?.lease;
  if (typeof lease !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(lease)) {
    return new Response(null, { status: 404 });
  }

  const host = Deno.env.get("FOXA_SMTP_HOST");
  const port = Number(Deno.env.get("FOXA_SMTP_PORT") || 587);
  const user = Deno.env.get("FOXA_SMTP_USER");
  const pass = Deno.env.get("FOXA_SMTP_PASSWORD");
  const from = Deno.env.get("FOXA_SMTP_FROM");
  if (!host || !user || !pass || !from) return new Response(null, { status: 503 });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await db.rpc("foxa_take_vacation_outlook_mail", { p_lease: lease });
  if (error) return new Response(null, { status: 502 });
  if (!data) return new Response(null, { status: 404 });

  const { recipient, ...vacation } = data;
  try {
    const smtp = nodemailer.createTransport({
      host, port, secure: port === 465, requireTLS: port !== 465,
      auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
    });
    const result = await smtp.sendMail({
      from, to: recipient, subject: "[FOXA-DOVOLENE] " + vacation.action + " " + vacation.vacationId,
      text: JSON.stringify(vacation),
      attachments: [{
        filename: "foxa-dovolena.json",
        content: JSON.stringify(vacation),
        contentType: "application/json",
      }],
    });
    if (!result.accepted.length) return new Response(null, { status: 502 });
    const finished = await db.rpc("foxa_finish_vacation_outlook_mail", { p_lease: lease });
    return new Response(null, { status: finished.error ? 502 : 204 });
  } catch {
    return new Response(null, { status: 502 });
  }
});
