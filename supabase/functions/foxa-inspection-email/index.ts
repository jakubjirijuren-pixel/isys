import { Buffer } from "node:buffer";
import nodemailer from "npm:nodemailer@6.10.1";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

Deno.serve(async (request) => {
  const reply = (body: Record<string, unknown>, status = 200) =>
    Response.json(body, { status, headers: cors });

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const authorization = request.headers.get("Authorization") ?? "";
  const token = authorization.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: "Unauthorized" }, 401);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);
  if (authError || !user?.email || !user.email_confirmed_at) {
    return reply({ error: "Verified email required" }, 401);
  }

  const payload = await request.json().catch(() => null);
  const path = payload?.path;
  if (typeof path !== "string" || !path.startsWith(user.id + "/") ||
      !/^[a-f0-9-]{36}\.pdf$/i.test(path.slice(user.id.length + 1))) {
    return reply({ error: "Invalid report path" }, 400);
  }

  const { data: report, error: reportError } = await supabase.from("temporary_reports")
    .select("filename").eq("user_id", user.id).eq("storage_path", path).maybeSingle();
  if (reportError || !report) return reply({ error: "Report unavailable" }, 404);
  if (!/^(Kontrola_objekt_|Technicka_kontrola_)[a-zA-Z0-9_-]+\.pdf$/.test(report.filename)) {
    return reply({ error: "Invalid report filename" }, 400);
  }

  const { data: pdf, error: downloadError } = await supabase.storage.from("temporary-reports").download(path);
  if (downloadError || !pdf) return reply({ error: "PDF unavailable" }, 404);
  const bytes = new Uint8Array(await pdf.arrayBuffer());
  if (bytes.length > 10 * 1024 * 1024 || new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
    return reply({ error: "Invalid PDF attachment" }, 400);
  }

  const host = Deno.env.get("FOXA_SMTP_HOST");
  const port = Number(Deno.env.get("FOXA_SMTP_PORT") || 587);
  const username = Deno.env.get("FOXA_SMTP_USER");
  const password = Deno.env.get("FOXA_SMTP_PASSWORD");
  const from = Deno.env.get("FOXA_SMTP_FROM");
  if (!host || !username || !password || !from) return reply({ error: "Email service unavailable" }, 503);

  try {
    const smtp = nodemailer.createTransport({
      host, port, secure: port === 465, requireTLS: port !== 465,
      auth: { user: username, pass: password },
      connectionTimeout: 12000, greetingTimeout: 12000, socketTimeout: 25000,
    });
    const { accepted } = await smtp.sendMail({
      from,
      to: { name: "", address: user.email },
      subject: "FOXA – výkaz dokončené kontroly",
      text: "Dobrý den,\n\nv příloze najdete PDF výkaz dokončené kontroly z aplikace FOXA.\n\nFOXA",
      attachments: [{ filename: report.filename, content: Buffer.from(bytes), contentType: "application/pdf" }],
    });
    if (!accepted.length) return reply({ error: "Email delivery failed" }, 502);
    return reply({ sent: true });
  } catch {
    return reply({ error: "Email delivery failed" }, 502);
  }
});
