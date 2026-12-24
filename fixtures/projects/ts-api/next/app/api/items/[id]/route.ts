export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({});
}

export const DELETE = async () => new Response(null, { status: 204 });

export function helper() {}
