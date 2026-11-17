import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const token = process.env.DEMO_ACCESS_TOKEN;
  if (!token) {
    if (process.env.RENDER === "true") {
      return new NextResponse("El acceso a la demo todavía no está configurado.", { status: 503 });
    }
    return NextResponse.next();
  }

  const expected = Buffer.from(`Basic ${Buffer.from(`demo:${token}`).toString("base64")}`);
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  if (supplied.length === expected.length && timingSafeEqual(supplied, expected)) {
    return NextResponse.next();
  }

  return new NextResponse("Ingresa las credenciales de la demo.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Demo del gimnasio", charset="UTF-8"' },
  });
}

export const config = {
  matcher: ["/((?!api/stripe/webhook$|api/health$|_next/static|_next/image|favicon.ico).*)"],
};
