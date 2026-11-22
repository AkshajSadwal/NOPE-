import { redirect } from "next/navigation";
import { database } from "../../../shared/db.js";
import { auth } from "../../server/auth.js";
import { adminIdentity } from "../../server/admin-identity.js";
import { AdminDashboard } from "../../components/admin-dashboard.js";
import "./admin.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Admin | NOPE!", robots: { index: false, follow: false } };

export default async function AdminPage() {
  const session = await auth();
  let admin;
  try { admin = await adminIdentity(session, database()); }
  catch { return <main className="shell"><p role="alert">Admin access is temporarily unavailable.</p></main>; }
  if (!admin) redirect("/");
  return <AdminDashboard />;
}
