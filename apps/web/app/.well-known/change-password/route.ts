// Goes through the sign-in page, which sends signed in users straight on and
// brings everyone else back here after signing in.
const CHANGE_PASSWORD_PATH = `/signin?redirectUrl=${encodeURIComponent("/settings/info#security")}`;

export function GET() {
  return new Response(null, {
    status: 302,
    headers: {
      "Cache-Control": "no-store",
      Location: CHANGE_PASSWORD_PATH,
    },
  });
}
