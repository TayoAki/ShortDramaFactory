import { handle } from "@/server/api";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Ctx = { params: Promise<{ path: string[] }> };
const h = async (req: Request, ctx: Ctx) => handle(req, (await ctx.params).path);

export { h as GET, h as POST, h as PATCH, h as DELETE };
