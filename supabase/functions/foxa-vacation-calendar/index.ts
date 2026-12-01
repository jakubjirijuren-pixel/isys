type Vacation = {
  id: string;
  starts_on: string;
  ends_on: string;
  employee_name: string;
  created_at: string;
};

const encoder = new TextEncoder();
const dateValue = (date: string) => date.replaceAll("-", "");
const timestamp = (date: string) => new Date(date).toISOString().replace(/[-:]|\.\d{3}/g, "");

function nextDay(date: string) {
  const end = new Date(date + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + 1);
  return dateValue(end.toISOString().slice(0, 10));
}

function calendarText(value: string) {
  return value.replaceAll("\\", "\\\\").replace(/[\r\n]+/g, " ").replace(/[;,]/g, "\\$&");
}

function foldLine(line: string) {
  let result = "";
  let length = 0;
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (length + bytes > 75) {
      result += "\r\n ";
      length = 1;
    }
    result += character;
    length += bytes;
  }
  return result;
}

Deno.serve(async (request) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const url = new URL(request.url);
  const filename = url.pathname.split("/").at(-1) ?? "";
  const token = filename.endsWith(".ics") ? filename.slice(0, -4) : url.searchParams.get("token");
  if (!token || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(token)) {
    return new Response(null, { status: 404 });
  }

  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const response = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/foxa_vacation_feed", {
    method: "POST",
    headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json" },
    body: JSON.stringify({ p_token: token }),
  });
  if (!response.ok) return new Response(null, { status: 502 });
  const entries: Vacation[] | null = await response.json();
  if (!entries) return new Response(null, { status: 404 });

  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//FOXA//Dovolene//CS",
    "CALSCALE:GREGORIAN", "X-WR-CALNAME:FOXA – Dovolené",
    ...entries.flatMap(entry => [
      "BEGIN:VEVENT", "UID:" + entry.id + "@foxa-vacation",
      "DTSTAMP:" + timestamp(entry.created_at),
      "DTSTART;VALUE=DATE:" + dateValue(entry.starts_on),
      "DTEND;VALUE=DATE:" + nextDay(entry.ends_on),
      "SUMMARY:" + calendarText(entry.employee_name) + " – dovolená",
      "TRANSP:TRANSPARENT", "END:VEVENT",
    ]),
    "END:VCALENDAR", "",
  ];
  return new Response(request.method === "HEAD" ? null : lines.map(foldLine).join("\r\n"), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="foxa-dovolene.ics"',
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
});
