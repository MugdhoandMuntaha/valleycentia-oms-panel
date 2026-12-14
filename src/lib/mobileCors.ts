export const MOBILE_CORS_HEADERS: Record<string, string> = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
    'Access-Control-Max-Age': '86400',
};

export function mobileOptionsResponse(): Response {
    return new Response(null, {
        status: 204,
        headers: MOBILE_CORS_HEADERS,
    });
}

export function mobileJson(body: unknown, init?: ResponseInit): Response {
    const headers = new Headers(init?.headers);
    for (const [key, value] of Object.entries(MOBILE_CORS_HEADERS)) {
        headers.set(key, value);
    }

    return Response.json(body, {
        status: init?.status ?? 200,
        statusText: init?.statusText,
        headers,
    });
}
