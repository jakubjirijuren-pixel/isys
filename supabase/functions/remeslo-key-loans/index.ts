import { createClient } from 'npm:@supabase/supabase-js@2.57.0';

const remesloApi = 'https://api-remeslo.juren-solutions.eu';
const uuids = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const headers = {
  'access-control-allow-origin': 'https://remeslo.juren-solutions.eu',
  'access-control-allow-methods': 'POST,OPTIONS',
  'access-control-allow-headers': 'authorization,content-type,x-remeslo-apikey,x-remeslo-session',
  'cache-control': 'no-store',
};
const json = (body: object, status = 200) => Response.json(body, { status, headers });

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  const token = request.headers.get('x-remeslo-session') ||
    request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  const apiKey = request.headers.get('x-remeslo-apikey');
  if (!token || !apiKey) return json({ error: 'login_required' }, 401);

  const body = await request.json().catch(() => null);
  const organizationId = body?.organizationId;
  const offset = body?.offset ?? 0;
  if (typeof organizationId !== 'string' || !uuids.test(organizationId) ||
      !Number.isSafeInteger(offset) || offset < 0) {
    return json({ error: 'invalid_request' }, 400);
  }

  try {
    const remeslo = createClient(remesloApi, apiKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: 'Bearer ' + token } },
    });
    const { data: { user }, error: authError } = await remeslo.auth.getUser(token);
    if (authError && ![400, 401, 403].includes(authError.status ?? 0)) {
      console.warn('Řemeslo authentication unavailable', authError.name, authError.status);
      return json({ error: 'authentication_unavailable' }, 502);
    }
    if (authError || !user || user.is_anonymous) return json({ error: 'login_required' }, 401);
    const { data: membership, error: membershipError } = await remeslo.from('memberships')
      .select('role').eq('user_id', user.id).eq('organization_id', organizationId).maybeSingle();
    if (membershipError) return json({ error: 'membership_unavailable' }, 502);
    if (!membership || !['owner', 'admin', 'manager', 'worker'].includes(membership.role)) {
      return json({ error: 'membership_required' }, 403);
    }

    const foxa = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data, error } = await foxa.rpc('foxa_remeslo_key_loans', {
      p_organization_id: organizationId,
      p_offset: offset,
    });
    if (error) return json({ error: 'foxa_unavailable' }, 502);
    return json({ loans: data });
  } catch {
    return json({ error: 'service_unavailable' }, 502);
  }
});
