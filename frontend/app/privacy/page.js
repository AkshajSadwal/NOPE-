import Link from "next/link";

export const metadata = { title: "Privacy | NOPE!" };

export default function PrivacyPage() {
  return <main className="shell">
    <article className="panel account-panel">
      <Link href="/">Back to Word Survival</Link>
      <h1>Privacy and account data</h1>
      <h2>Playing as a guest</h2>
      <p>A browser cookie remembers your random guest name and ID for up to 30 days. You can clear it in your browser. A new guest identity cannot reclaim the old seat.</p>
      <h2>Playing with an account</h2>
      <p>NOPE stores your nickname, account ID, creation date, and match outcomes. Password accounts store a username and a password hash. If you use Google sign-in, Google processes that sign-in and NOPE stores your Google account identifier, verified email and profile name. Your nickname is visible to players in your room.</p>
      <h2>Rooms and operations</h2>
      <p>Chat stays in the room’s limited in-memory history. Room chat is visible to players in its audience. Private messages stay between their sender and recipient. You can mute messages from another player in your current room. Chat is separate from the game audit, which can store lobby activity and details such as selected answers and match or round outcomes. Account statistics are kept with the account. Audit retention is set by the server operator.</p>
      <h2>Exporting or deleting an account</h2>
      <p>Open your profile and choose Account data and security. Export includes your profile and own match results. Deletion removes your account, its sign-in record, and your personal statistics. Other players retain their own results. Previously recorded game audit entries or maintenance backups may remain under the operator’s retention policy.</p>
      <p>Password accounts use their current password for these actions. Google accounts require fresh verified authentication when the operator has enabled it.</p>
    </article>
  </main>;
}
