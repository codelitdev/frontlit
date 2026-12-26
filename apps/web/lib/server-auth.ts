import { redirect } from "next/navigation";
import { getServerSession } from "./server-session";

/** Server-side auth gate shared by the workspace and editor layouts.
 *
 * It only redirects people the API says are signed out. When the API can't
 * answer, the page still renders: it holds no data of its own, and every API
 * call it makes is authenticated by the API, whose 401 leads to login. */
export async function requireAuth() {
  if ((await getServerSession()) === "signed-out") redirect("/login");
}
